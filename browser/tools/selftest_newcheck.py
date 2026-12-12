#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""新作品检测的判定自测（纯逻辑，不联网）。

    C:\\Python312\\python.exe tools\\selftest_newcheck.py
    （或任意 python 3.13 跑都行：newcheck.py 不 import 3.12 的组件）

守的是这一版最容易错的口径：
  · 「有更新」按 **作品 ID** 判，不是按日期 —— 本地 works 只有年-月-日，同一天发两条分不出来；
  · 「没作品」和「没查到」必须分开，否则一拨私密/封号会把风控熔断带崩；
  · 本地标着禁言/封号却扫到新作品 → 标「疑似解封」（用户原话：检测解封了没有）。
"""

import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))
import newcheck as NC  # noqa: E402


def ts(txt):
    """'2026-11-18 09:09' → epoch 秒（写死数字太容易错年份，这里现算）。"""
    return int(time.mktime(time.strptime(txt, "%Y-%m-%d %H:%M")))

FAIL = []


def chk(name, cond, extra=""):
    print(("  OK   " if cond else "  FAIL ") + name + ("" if cond else "  <- " + str(extra)))
    if not cond:
        FAIL.append(name)


def page(ids_cts):
    return [{"id": str(a), "ct": int(c)} for a, c in ids_cts]


print("\n[1] 按作品 ID 认旧（认得出就一定是旧）")
local = NC.local_of([{"date": "2026-11-17"}, {"date": "2026-11-10"}])
known = {"1001", "1002", "1003"}
r = NC.classify(page([("2001", ts("2026-11-18 09:09")), ("2002", ts("2026-11-17 20:17")),
                      ("1001", ts("2026-11-16 11:00"))]),
                local, known, aweme_count=3, status="正常")
chk("只有发布日更晚的那条算新 → 有更新 +1", r["kind"] == NC.KIND_NEW and r["new_n"] == 1, r)
chk("同日那条不算新，记进 unclear_n", r["unclear_n"] == 1, r)
chk("ID 认出的条数记下来", r["by_id"] == 1, r)
chk("判定方式记的是 id", r["method"] == "id", r["method"])
chk("抖音最新时间是整页最大值（不是第一条）", r["douyin_latest"].startswith("2026-11-18"), r["douyin_latest"])

r = NC.classify(page([("1001", ts("2026-11-16 11:00")), ("1002", ts("2026-11-15 09:00"))]),
                local, known)
chk("全是本地已有的 → 没更新", r["kind"] == NC.KIND_SAME and r["new_n"] == 0, r)
chk("没更新不带疑似解封", r["unban"] is False, r["unban"])

print("\n[1b] 2026-11-26 事故回归：本地文件名不带作品 ID，不能一律判新")
# 用户实况：某作者本地 240 条作品、两边最新发布日完全一致，第一页 18 条里 16 条
# 的 aweme_id 不在 DouK 记录里（老文件名没有 ID）→ 旧逻辑报「有更新 +16」。
loc240 = NC.local_of([{"date": "2026-05-24", "desc": "#穿搭"},
                      {"date": "2026-05-24", "desc": ""},
                      {"date": "2026-03-31", "desc": "#简约穿搭 #日常穿搭"}])
p18 = ([{"id": "5000", "ct": ts("2026-05-24 19:13"), "desc": "#穿搭"}]
       + [{"id": str(5000 + i), "ct": ts("2026-05-24 19:13") - i * 3600, "desc": "别的文案"}
          for i in range(1, 16)]
       + [{"id": "5000x", "ct": ts("2026-03-31 10:00"), "desc": "#简约穿搭 #日常穿搭"},
          {"id": "5001x", "ct": ts("2026-03-30 10:00"), "desc": "认不出的文案"}])
# 描述认亲桩：只认「本地那天确实有这条文案」的
KNOWN_DESC = {("2026-05-24", "#穿搭"), ("2026-03-31", "#简约穿搭 #日常穿搭")}


def desc_hit(date, desc):
    return (date, desc) in KNOWN_DESC


r = NC.classify(p18, loc240, set(), desc_known=desc_hit)
chk("ID 一个都认不出，但同日同文案认得出 → 没更新", r["kind"] == NC.KIND_SAME, r)
chk("按描述认出的条数记下来", r["by_desc"] == 2, r["by_desc"])
chk("其余认不出的走 unclear，不算新", r["new_n"] == 0 and r["unclear_n"] == 16, r)
chk("说明里写清「认不出来但日期不晚于本地最新」", "认不出" in (r["reason"] or ""), r["reason"])

r = NC.classify(page([("6001", ts("2026-05-25 08:00"))]), loc240, set(), desc_known=desc_hit)
chk("发布日比本地最新一天更晚 → 有更新 +1", r["kind"] == NC.KIND_NEW and r["new_n"] == 1, r)

print("\n[1c] 本地 works 里的作品 ID 也算已知（比下载记录更贴近实际盘上有什么）")
r = NC.classify(page([("8888", ts("2026-05-24 19:13"))]),
                NC.local_of([{"date": "2026-05-24", "aid": "8888"}]), set())
chk("文件名里的 ID 直接认成旧 → 没更新", r["kind"] == NC.KIND_SAME and r["by_id"] == 1, r)

print("\n[2] 整页都是新的 → 标「还有更早的没翻到」")
full = page([(str(9000 + i), ts("2026-11-18 09:09") - i * 60) for i in range(18)])
r = NC.classify(full, local, known)
chk("page_full=True", r["page_full"] is True, r)
chk("new_n=18", r["new_n"] == 18, r["new_n"])

print("\n[3] 没有 ID 账本时退回按日期（并明说是按日期）")
r = NC.classify(page([("777", ts("2026-11-18 09:09"))]), local, set())
chk("抖音 11-18 > 本地 11-17 → 有更新", r["kind"] == NC.KIND_NEW, r)
chk("method=date", r["method"] == "date", r["method"])
r = NC.classify(page([("777", ts("2026-11-17 08:00"))]), NC.local_of([{"date": "2026-11-17"}]), set())
chk("同一天 → 只按日期判不了，算没更新但留一句说明",
    r["kind"] == NC.KIND_SAME and "同一天" in (r["reason"] or ""), r)

print("\n[4] 没作品 / 没查到 必须分开")
r = NC.classify([], NC.local_of([{"date": "2026-03-27"}]), known, aweme_count=0)
chk("作品数 0 → 没作品", r["kind"] == NC.KIND_EMPTY, r)
r = NC.classify([], NC.local_of([]), known, aweme_count=None, dead=True)
chk("SEC_UID 失效 → 没查到（不是没作品）", r["kind"] == NC.KIND_FAIL and "SEC_UID" in r["reason"], r)
r = NC.classify([], NC.local_of([]), known, aweme_count=12)
chk("主页有 12 个作品却返回空 → 没查到（像被风控）",
    r["kind"] == NC.KIND_FAIL and "12" in r["reason"], r)
r = NC.classify([], NC.local_of([]), known, aweme_count=None, err="HTTP 444")
chk("接口报错 → 没查到，原因带出来", r["kind"] == NC.KIND_FAIL and "444" in r["reason"], r)

print("\n[5] 禁言/封号扫到新作品 = 疑似解封")
r = NC.classify(page([("555", ts("2026-11-18 09:09"))]), local, known, status="禁言/封号")
chk("禁言/封号 + 有更新 → unban", r["unban"] is True, r["unban"])
r = NC.classify(page([("555", ts("2026-11-18 09:09"))]), local, known, status="注销")
chk("注销 + 有更新 → 也算疑似解封", r["unban"] is True, r["unban"])
r = NC.classify(page([("555", ts("2026-11-18 09:09"))]), local, known, status="正常")
chk("正常账号不标解封", r["unban"] is False, r["unban"])
r = NC.classify([], local, known, aweme_count=0, status="禁言/封号")
chk("还是没作品的封号不标解封", r["unban"] is False and r["kind"] == NC.KIND_EMPTY, r)

print("\n[5b] 私密账号扫到新作品 = 已转公开（和解封分开）")
r = NC.classify(page([("666", ts("2026-11-18 09:09"))]), local, known, status="私密账号")
chk("私密账号 + 有更新 → revealed", r["revealed"] is True, r)
chk("私密账号不标解封", r["unban"] is False, r["unban"])
r = NC.classify(page([("666", ts("2026-11-18 09:09"))]), local, known, status="正常")
chk("正常账号不标已转公开", r["revealed"] is False, r)

print("\n[6] 归类计数（面板那排筛选的角标）")
s = NC.summarize([
    {"kind": NC.KIND_NEW}, {"kind": NC.KIND_NEW}, {"kind": NC.KIND_SAME},
    {"kind": NC.KIND_EMPTY}, {"kind": NC.KIND_FAIL}, {"kind": "??"},
])
chk("有更新 2", s[NC.KIND_NEW] == 2, s)
chk("没更新 1 / 没作品 1 / 没查到 1",
    s[NC.KIND_SAME] == 1 and s[NC.KIND_EMPTY] == 1 and s[NC.KIND_FAIL] == 1, s)
chk("total 只数认识的类别", s["total"] == 5, s)

print("\n[7] local_of：作品数 / 最新日期 / 本地文件名里的作品 ID")
lo = NC.local_of([{"date": "2026-01-02"}, {"date": "2026-11-17", "aid": "777"},
                  {"date": ""}])
chk("count=3", lo["count"] == 3, lo)
chk("latest 取最大日期", lo["latest"] == "2026-11-17", lo)
chk("本地文件名里带 ID 的收进 ids", lo["ids"] == {"777"}, lo)
chk("空列表不炸", NC.local_of(None) == {"count": 0, "latest": "", "ids": set()}, NC.local_of(None))

print("\n========================")
if FAIL:
    print("失败 %d 项：%s" % (len(FAIL), "；".join(FAIL)))
    sys.exit(1)
print("全部通过")
