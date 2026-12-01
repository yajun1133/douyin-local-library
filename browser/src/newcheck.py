#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""新作品检测：把「抖音主页第一页作品」和「本地已有作品」比一比，分出四类。

    有更新 / 没更新 / 没作品 / 没查到

**纯逻辑模块**：不联网、不读 data.json —— 取数据的事交给服务端的
`newcheck_worker`（它调 3.12 子进程拿第一页），这里只负责「怎么算」。
这么切是为了能被 `tools/selftest_newcheck.py` 直接 import 跑用例：
判新口径是这一版最容易错的地方（时间只有天、文件名会撞、置顶会把顺序打乱），
不能只靠打开网页肉眼看。

三条口径（和追更 `is_known()` 保持一致，别自己另立一套）：
  1. **ID 优先**：第一页每条作品的 `aweme_id` 只要不在「已下载 ID 全集」里就是新的。
     这是最硬的一条 —— 作者改昵称、改文案、换封面都不影响。
  2. **没 ID 账本时退回日期**：只有第一页最新那条的发布日 > 本地最新发布日才算有更新。
     同一天内判不出来（本地 works 只有「年-月-日」），会标明 `method="date"`。
  3. **没作品 ≠ 没查到**：抖音上一条公开作品都没有（aweme_count == 0，私密/封禁/清空）
     归「没作品」；接口报错、SEC_UID 失效、被风控挡了归「没查到」。
     这两类在追更那边也是分开的（见 `latest_helper.py` 的 empty / dead），
     混在一起会让一拨私密号看起来像「被限流」。
"""

import time

KIND_NEW = "new"
KIND_SAME = "same"
KIND_EMPTY = "empty"
KIND_FAIL = "fail"

KIND_LABEL = {
    KIND_NEW: "有更新",
    KIND_SAME: "没更新",
    KIND_EMPTY: "没作品",
    KIND_FAIL: "没查到",
}

# 这些状态下「扫到新作品」基本等于解封了（用户 2026-11-18 的原话：
# 「我选禁言/封号的就可以检测作者解封了没有」）
BANNED_STATUSES = ("禁言/封号", "注销")
# 标着「私密账号」却扫到新作品 = 又转公开了（和「解封」是两件事，标签分开）
PRIVATE_STATUSES = ("私密账号",)


def fmt_ts(ts):
    """epoch 秒 → 'YYYY-MM-DD HH:MM'（0 / 非法值 → 空串）。"""
    try:
        ts = int(ts or 0)
    except (TypeError, ValueError):
        return ""
    if ts <= 0:
        return ""
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ts))


def local_of(works):
    """本地这一侧：作品数 + 最新发布日期。

    `works` 就是 data.json 里 `accounts[uid]["works"]`，每条只有 `date`
    （年-月-日），没有秒级时间 —— 所以本地「最新」只能精确到天。
    """
    n = 0
    latest = ""
    for w in works or ():
        n += 1
        d = str((w or {}).get("date") or "")
        if d > latest:
            latest = d
    return {"count": n, "latest": latest}


def classify(page, local, known_ids=None, aweme_count=None,
             dead=False, empty=False, err="", status="", page_size=18):
    """给一位作者下结论。

    参数：
        page        第一页作品 `[{"id": "...", "ct": 1700000000}, ...]`（服务端已按时间倒序）
        local       `local_of()` 的返回：`{"count": N, "latest": "YYYY-MM-DD"}`
        known_ids   已下载作品 ID 全集（DouK 下载记录 + 追更明细）；空集时退回按日期判
        aweme_count 抖音对外可见的作品数（None = 没拿到）
        dead        这个 sec_uid 已失效（注销/换号）
        empty       接口明确说「一条公开作品都没有」
        err         请求失败的原因（非空表示这次没查到）
        status      本地给这个号标的状态（用来判「疑似解封」）
    返回 dict，字段见文件头；`kind` 是四选一。
    """
    local = local or {}
    out = {
        "kind": KIND_SAME,
        "new_n": 0,
        "page_n": 0,
        "page_full": False,
        "douyin_latest": "",
        "douyin_ts": 0,
        "douyin_count": aweme_count if isinstance(aweme_count, int) and aweme_count >= 0 else None,
        "local_count": int(local.get("count") or 0),
        "local_latest": str(local.get("latest") or ""),
        "method": "",
        "reason": "",
        "unban": False,
        "revealed": False,      # 标着「私密账号」却又公开了新作品
    }

    page = [p for p in (page or ()) if isinstance(p, dict) and str(p.get("id") or "")]

    if not page:
        # ── 没有第一页：分清「真没作品」和「没查到」 ──────────────────────
        if dead:
            out["kind"] = KIND_FAIL
            out["reason"] = "SEC_UID 已失效（可能注销或换了号），要重新补"
        elif err:
            out["kind"] = KIND_FAIL
            out["reason"] = str(err)
        elif empty or out["douyin_count"] == 0:
            out["kind"] = KIND_EMPTY
            out["reason"] = "抖音上没有公开作品"
        else:
            # 主页明明有作品却返回空列表 → 多半是被风控挡了，别当成「没作品」
            out["kind"] = KIND_FAIL
            if out["douyin_count"]:
                out["reason"] = ("主页显示有 %d 个公开作品，但接口返回空列表，"
                                 "可能被风控挡了，过一会儿再试" % out["douyin_count"])
                if str(status or "").strip() in BANNED_STATUSES:
                    # 封禁的号经常是「作品数还挂在主页上、内容已经看不到了」
                    out["reason"] += "（这个号标着禁言/封号，多半还没解封）"
            else:
                out["reason"] = "接口没返回作品（可能私密 / 被限流）"
        return out

    # ── 有第一页 ────────────────────────────────────────────────────────
    out["page_n"] = len(page)
    cts = [int(p.get("ct") or 0) for p in page]
    out["douyin_ts"] = max(cts) if cts else 0
    out["douyin_latest"] = fmt_ts(out["douyin_ts"])

    known = {str(x) for x in (known_ids or ()) if str(x)}
    if known:
        out["method"] = "id"
        new = [p for p in page if str(p["id"]) not in known]
        out["new_n"] = len(new)
        # 整页都是新的 = 说明更新的可能不止这些，老作品还没翻到
        out["page_full"] = bool(new) and len(new) == len(page) and len(page) >= min(page_size, 10)
        out["kind"] = KIND_NEW if new else KIND_SAME
    else:
        # 没有 ID 账本（DouK 的库读不出来 / 从没用过下载器）：只能按日期粗判
        out["method"] = "date"
        d_day = (out["douyin_latest"] or "")[:10]
        out["kind"] = KIND_NEW if (d_day and d_day > out["local_latest"]) else KIND_SAME
        if d_day and d_day == out["local_latest"]:
            out["reason"] = "同一天发布，只能按日期判：不能确定有没有新的"

    st_name = str(status or "").strip()
    if out["kind"] == KIND_NEW and st_name in BANNED_STATUSES:
        # 本地标着禁言/封号（或注销），这次却扫到了新作品 → 大概率已经解封
        out["unban"] = True
    if out["kind"] == KIND_NEW and st_name in PRIVATE_STATUSES:
        # 标着「私密账号」却又能在主页扫到新作品 → 重新公开了
        out["revealed"] = True
    return out


def summarize(results):
    """按类别数一数：面板上那排筛选按钮的角标用它。"""
    out = {KIND_NEW: 0, KIND_SAME: 0, KIND_EMPTY: 0, KIND_FAIL: 0}
    for r in results or ():
        k = (r or {}).get("kind")
        if k in out:
            out[k] += 1
    out["total"] = sum(out.values())
    return out
