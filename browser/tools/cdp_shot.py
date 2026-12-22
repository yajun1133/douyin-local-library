#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""无头 Edge/Chrome + CDP：打开本地页面 → 执行一段 JS → 截图。界面自测用。

为什么有这个脚本（2026-11-28）：
    `.workbuddy/shot_size.py` 和 `shot.py` 都 `import websocket`（websocket-client），
    那天 3.12 / 3.13 两个解释器里都没有这个包，直接 ModuleNotFoundError，界面没法验。
    装包虽然已经补上（3.13 装了 1.9.2），但**换机器/重装 Python 后还会复现**。
    这个版本只用标准库手写 WebSocket 握手与帧编解码，任何 Python 3.8+ 拿来就能跑，
    所以约定：**日常界面自测优先用这个**，`shot_size.py` 当备选。

用法（位置参数与 shot_size.py 一致，方便互换）：
    python tools/cdp_shot.py <url> [js] [out.png] [wait_fn]

    # 只截图，不执行 JS
    python tools/cdp_shot.py "http://127.0.0.1:8723/"

    # 打开文件管理页并取回一段数据，同时截图
    python tools/cdp_shot.py "http://127.0.0.1:8723/" ^
        "(async function(){await openFilesView();await new Promise(r=>setTimeout(r,2000));return document.querySelectorAll('.pc-col').length;})()" ^
        tmp/shot.png openFilesView

环境变量（都可选）：
    SHOT_W / SHOT_H   视口 CSS 像素（如 1600 / 980）。不设就用窗口默认 1700x1000
    SHOT_DPR          像素密度（只影响清晰度，不改布局），默认 1
    SHOT_CLIP         "x,y,w,h[,scale]" 局部放大截图
    SHOT_HOVER        "x,y"：截图前把鼠标真实移到该点（验 :hover 效果时必须用，
                      用 JS 伪造 MouseEvent 不会触发 CSS :hover）
    SHOT_BROWSER      浏览器 exe 全路径（默认自动找 Edge，再找 Chrome）

注意：
- JS 必须包成 IIFE（`(function(){...})()` 或 `(async function(){...})()`），裸 return 会 SyntaxError。
- 返回 Promise 会自动 await（awaitPromise），所以可以直接写 async 函数拿异步结果。
- `wait_fn` 是页面上的函数名，脚本会等它变成 function 再继续（等 app.js 加载完）。
- 无头环境验视频要另外带 `--autoplay-policy=no-user-gesture-required`，且必须用 CDP 真鼠标事件
  （`el.click()` 不算用户手势）—— 需要时在本文件 BROWSER_ARGS 里加。
"""

import base64
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request

BROWSER_ARGS = []

CANDIDATES = [
    os.environ.get("SHOT_BROWSER", ""),
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8723/"
JS = sys.argv[2] if len(sys.argv) > 2 else ""
OUT = sys.argv[3] if len(sys.argv) > 3 else "shot.png"
WAIT_FN = sys.argv[4] if len(sys.argv) > 4 else ""
# 固定复用同一个 profile 目录：按 pid 每次新建会在 %TEMP% 里堆几十 MB，
# 而这里删目录会撞上「一次删超过 50 个文件就 abort」的保护（见 AGENTS.md）。
PROFILE = os.path.join(tempfile.gettempdir(), "dyweb-cdp-profile")
PORT = 9600 + (os.getpid() % 200)


class WS:
    """最小 WebSocket 客户端：只做到「发一条文本、收一条文本」够用。"""

    def __init__(self, url, timeout=30):
        rest = url[5:] if url.startswith("ws://") else url
        hostport, path = rest.split("/", 1)
        host, port = hostport.rsplit(":", 1)
        self.s = socket.create_connection((host, int(port)), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        req = ("GET /%s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\n"
               "Connection: Upgrade\r\nSec-WebSocket-Key: %s\r\n"
               "Sec-WebSocket-Version: 13\r\n\r\n") % (path, hostport, key)
        self.s.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.s.recv(4096)
        head, self.buf = buf.split(b"\r\n\r\n", 1)
        if b"101" not in head.split(b"\r\n")[0]:
            raise RuntimeError("WebSocket 握手失败：%s" % head[:200].decode("latin-1"))

    def send_text(self, text):
        data = text.encode("utf-8")
        hdr = bytearray([0x81])
        n = len(data)
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126)
            hdr += struct.pack(">H", n)
        else:
            hdr.append(0x80 | 127)
            hdr += struct.pack(">Q", n)
        mask = os.urandom(4)
        hdr += mask
        hdr += bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        self.s.sendall(bytes(hdr))

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise ConnectionError("CDP 连接被关掉")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def recv_text(self):
        while True:
            b1, b2 = self._read(2)
            op = b1 & 0x0F
            ln = b2 & 0x7F
            if ln == 126:
                ln = struct.unpack(">H", self._read(2))[0]
            elif ln == 127:
                ln = struct.unpack(">Q", self._read(8))[0]
            mask = self._read(4) if (b2 & 0x80) else None
            data = self._read(ln)
            if mask:
                data = bytes(c ^ mask[i % 4] for i, c in enumerate(data))
            if op == 0x8:
                raise ConnectionError("CDP 发了 close 帧")
            if op in (0x1, 0x2, 0x0):
                return data.decode("utf-8", "replace")
            # ping/pong 及续帧直接跳过（CDP 基本不用分片）


def find_browser():
    for p in CANDIDATES:
        if p and os.path.isfile(p):
            return p
    return ""


def main():
    browser = find_browser()
    if not browser:
        print("找不到 Edge / Chrome，可设环境变量 SHOT_BROWSER 指定 exe 路径")
        return 2
    proc = subprocess.Popen([
        browser, "--headless=new", "--disable-gpu", "--no-first-run",
        "--no-default-browser-check", "--remote-debugging-port=%d" % PORT,
        "--user-data-dir=%s" % PROFILE, "--window-size=1700,1000",
    ] + BROWSER_ARGS + [URL],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    ws_url = ""
    for _ in range(80):
        try:
            data = json.loads(urllib.request.urlopen(
                "http://127.0.0.1:%d/json" % PORT, timeout=1).read())
            pages = [t for t in data if t.get("type") == "page" and t.get("webSocketDebuggerUrl")]
            hit = [p for p in pages if "127.0.0.1" in (p.get("url") or "")] or pages
            if hit:
                ws_url = hit[0]["webSocketDebuggerUrl"]
                break
        except Exception:
            pass
        time.sleep(0.25)
    if not ws_url:
        print("连不上调试端口 %d（浏览器可能没起来，或端口被占）" % PORT)
        proc.terminate()
        return 3

    ws = WS(ws_url)
    mid = [0]

    def send(method, params=None):
        mid[0] += 1
        ws.send_text(json.dumps({"id": mid[0], "method": method, "params": params or {}}))
        while True:
            msg = json.loads(ws.recv_text())
            if msg.get("id") == mid[0]:
                return msg.get("result", {})

    send("Page.enable")
    send("Runtime.enable")

    w = int(os.environ.get("SHOT_W", "0") or 0)
    h = int(os.environ.get("SHOT_H", "0") or 0)
    dpr = float(os.environ.get("SHOT_DPR", "1") or 1)
    if w and h:
        send("Emulation.setDeviceMetricsOverride",
             {"width": w, "height": h, "deviceScaleFactor": dpr, "mobile": False})

    send("Page.navigate", {"url": URL})
    time.sleep(1.5)

    if WAIT_FN:
        for _ in range(120):
            r = send("Runtime.evaluate", {"expression": "typeof %s" % WAIT_FN, "returnByValue": True})
            if r.get("result", {}).get("value") == "function":
                break
            time.sleep(0.25)
        time.sleep(1.2)

    if JS:
        r = send("Runtime.evaluate", {"expression": JS, "awaitPromise": True, "returnByValue": True})
        print("JS 结果:", json.dumps(r.get("result", {}).get("value"), ensure_ascii=False)[:2000])
        if r.get("exceptionDetails"):
            print("JS 异常:", json.dumps(r["exceptionDetails"], ensure_ascii=False)[:800])
        time.sleep(0.8)

    # SHOT_HOVER="x,y"：在截图前把鼠标真实移到页面坐标 (x, y) 上。
    # 为什么需要它（2026-11-30）：验「鼠标放到环形图某一块上，那一块突出」这类悬停效果时，
    # JS 的 el.dispatchEvent(new MouseEvent(...)) 不会触发 CSS :hover（浏览器只认真实指针），
    # 必须走 Input.dispatchMouseEvent 才能让 :hover 生效，截图才拍得到。
    hover = os.environ.get("SHOT_HOVER", "")
    if hover:
        try:
            hx, hy = [float(v) for v in hover.split(",")[:2]]
            send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": hx, "y": hy,
                                              "buttons": 0, "pointerType": "mouse"})
            time.sleep(0.45)
        except (ValueError, TypeError) as e:  # noqa: BLE001
            print("SHOT_HOVER 解析失败（要写成 x,y）：%s" % e)

    # SHOT_AFTER_JS：悬停之后再执行一段 JS 并打印结果（验 :hover 的实际计算值）。
    # 顺序必须是「先移鼠标、再读样式」，否则读到的是悬停前的值。
    after = os.environ.get("SHOT_AFTER_JS", "")
    if after:
        ra = send("Runtime.evaluate", {"expression": after, "awaitPromise": True, "returnByValue": True})
        print("JS 结果（悬停后）:", json.dumps(ra.get("result", {}).get("value"), ensure_ascii=False)[:2000])
        if ra.get("exceptionDetails"):
            print("JS 异常（悬停后）:", json.dumps(ra["exceptionDetails"], ensure_ascii=False)[:800])
        time.sleep(0.35)

    shot_params = {"format": "png", "captureBeyondViewport": False}
    clip = os.environ.get("SHOT_CLIP", "")
    if clip:
        parts = [float(v) for v in clip.split(",")]
        shot_params["clip"] = {"x": parts[0], "y": parts[1], "width": parts[2],
                               "height": parts[3],
                               "scale": parts[4] if len(parts) > 4 else 2}
    shot = send("Page.captureScreenshot", shot_params)
    out_dir = os.path.dirname(os.path.abspath(OUT))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(OUT, "wb") as f:
        f.write(base64.b64decode(shot["data"]))
    print("截图:", os.path.abspath(OUT))
    try:
        ws.s.close()
    except Exception:
        pass
    proc.terminate()
    return 0


if __name__ == "__main__":
    sys.exit(main())
