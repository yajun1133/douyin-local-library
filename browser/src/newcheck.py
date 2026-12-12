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
  1. **ID 认得出就是旧**：第一页每条作品的 `aweme_id` 在「已下载 ID 全集」里 → 这条本地有。
     但**反过来不成立**（2026-11-26 事故）：ID 不在全集里 ≠ 新作品。本地 28 万条里大量是
     DouK 老格式文件名 `日期-昵称-描述`（不含作品 ID），DouK 的 download_data 也没记它们
     —— 实测某作者本地 240 条作品只有 2 条能按 ID 认出来，于是第一页 18 条被记成「有更新 +16」，
     而两边最新发布日期其实一模一样。用户当场质疑「明明没更新」。
  2. **ID 认不出就按描述认**（`desc_known` 回调 → 追更的 `is_known()`，口径只有一份）：
     同一天、描述能对上（容忍省略号 / 表情 / 昵称前缀），照样算本地已有。
  3. **还认不出才看日期**：只有发布日期**晚于本地最新发布日**才算新。同一天或更早的一律不算
     新（本地 works 只有「年-月-日」，同一天里分不出是哪条），只记进 `unclear_n` 并在
     `reason` 里说明 —— 误报「有更新」比漏报更糟：漏的下次追更会补上，误报会让人白跑一遍。
  4. **没作品 ≠ 没查到**：抖音上一条公开作品都没有（aweme_count == 0，私密/封禁/清空）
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
    另有 `ids`：本地文件名里带作品 ID 的那些（scanner 的 `aid`），
    是判新时最硬的一层证据（比 DouK 下载记录更贴近「本地实际有什么」）。
    """
    n = 0
    latest = ""
    ids = set()
    for w in works or ():
        n += 1
        d = str((w or {}).get("date") or "")
        if d > latest:
            latest = d
        aid = str((w or {}).get("aid") or "")
        if aid:
            ids.add(aid)
    return {"count": n, "latest": latest, "ids": ids}


def classify(page, local, known_ids=None, aweme_count=None,
             dead=False, empty=False, err="", status="", page_size=18,
             desc_known=None):
    """给一位作者下结论。

    参数：
        page        第一页作品 `[{"id": "...", "ct": 1700000000, "desc": "..."}, ...]`
                    （服务端已按时间倒序；`desc` 可以缺，缺了就只能按 ID + 日期判）
        local       `local_of()` 的返回：`{"count": N, "latest": "YYYY-MM-DD", "ids": {...}}`
        known_ids   已下载作品 ID 全集（DouK 下载记录 + 追更明细）
        aweme_count 抖音对外可见的作品数（None = 没拿到）
        dead        这个 sec_uid 已失效（注销/换号）
        empty       接口明确说「一条公开作品都没有」
        err         请求失败的原因（非空表示这次没查到）
        status      本地给这个号标的状态（用来判「疑似解封」）
        desc_known  回调 `(date, desc) -> bool`：这一天这一条本地有没有（走追更的
                    `is_known()`，容忍省略号/表情/昵称前缀）。None = 不做描述认亲
    返回 dict，字段见文件头；`kind` 是四选一。
    """
    local = local or {}
    out = {
        "kind": KIND_SAME,
        "new_n": 0,
        "unclear_n": 0,
        "by_id": 0,
        "by_desc": 0,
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
    known |= {str(x) for x in (local.get("ids") or ()) if str(x)}
    out["method"] = "id" if known else ("desc" if desc_known else "date")

    new, unclear, by_id, by_desc, no_day = [], 0, 0, 0, 0
    for p in page:
        pid = str(p["id"])
        day = fmt_ts(p.get("ct"))[:10]
        if pid in known:
            by_id += 1
            continue
        desc = str(p.get("desc") or "")
        if desc_known is not None and desc and day:
            try:
                if desc_known(day, desc):
                    by_desc += 1
                    continue
            except Exception:
                pass                      # 认亲函数出错不能把整次检测带崩
        if not day:
            no_day += 1
            unclear += 1
            continue
        # 日期不晚于本地最新一天 → 不能算新（同一里分不出是哪条，见文件头口径 3）
        if out["local_latest"] and day <= out["local_latest"]:
            unclear += 1
            continue
        new.append(p)

    out["by_id"] = by_id
    out["by_desc"] = by_desc
    out["new_n"] = len(new)
    out["unclear_n"] = unclear
    # 整页都是新的 = 说明更新的可能不止这些，老作品还没翻到
    out["page_full"] = bool(new) and len(new) == len(page) and len(page) >= min(page_size, 10)
    out["kind"] = KIND_NEW if new else KIND_SAME

    if not new and unclear:
        out["reason"] = ("第一页 %d 条里有 %d 条认不出来（本地文件名没带作品 ID、"
                         "文案也对不上），但发布日期都不晚于本地最新一天，按「没更新」算"
                         % (len(page), unclear))
        if out["local_latest"] and any(fmt_ts(p.get("ct"))[:10] == out["local_latest"] for p in page):
            out["reason"] += "（同一天发布，只能按天判：不能确定有没有新的）"
    elif new and unclear:
        out["reason"] = ("另有 %d 条认不出来但发布日期不晚于本地最新一天，没算进 +%d"
                         % (unclear, len(new)))
    if no_day:
        out["reason"] = (out["reason"] + "；" if out["reason"] else "") + \
            "%d 条没有发布时间（接口没给 create_time），判断不了" % no_day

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
