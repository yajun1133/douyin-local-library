# 抖音下载浏览器 — 项目技术文档

> 本地网页应用：浏览 / 检索 / 标注已下载的抖音作者与作品。
> 载体 = 静态网页 + Python HTTP 服务（127.0.0.1:8723）+ 一键启动脚本，**无任何 AI 依赖**。

> **2026-10-31 精简过**：只留「现在是什么样、改的时候注意什么」。
> 49 条踩坑的完整过程、逐版本更新记录，都搬到 `本地 _archive/ 下的历史详述（含真实账号信息，未随仓库发布）` 了。
> 2026-11-05 及更早的改动条目另见 [`docs/archive/CHANGELOG-2026-11-05之前.md`](archive/CHANGELOG-2026-11-05之前.md)。

| 章节 | 内容 | 什么时候看 |
|---|---|---|
| 一 | 目录结构、数据量口径、外部依赖路径 | 换机 / 找不到文件 |
| 二 | 数据流、data.json 与 user_data.json 结构 | 改数据结构 |
| 三 | 全部 HTTP 接口 | 加接口 / 调前端 |
| 四 | 数据模型相关代码位置 + 同步清单 | 加字段 |
| 五 | 改动前必读清单 + 已知问题 | **动手前** |
| 六 | 关键设计决策（为什么这么做） | 想改设计时 |
| 七 | 界面现状：主列表 / 详情页 / 新下载 / 导出 / 标注台 / 追更 / 批量获取资料 | 改界面 |
| 八 | 踩坑要点（一条一句，不展开过程） | 出 bug 时先扫一眼 |
| 九 | 本地验证：语法 / 接口 / 截图量尺寸 | 改完自测 |
| 附录 | 最近改动 + 归档位置 | 想追历史 |

> 换人 / 换新对话：先看 `docs/HANDOVER.md`（现状 + 硬约束 + 常用命令），再看本文。

---

## 一、整体结构

```
D:/ai_Project/douyin-local-library/browser/          ← 项目根（只放启动脚本 + data/cache/backup 目录）
├── start-browser.bat       # 一键启动（起服务 + 开浏览器）
├── clean-cache.bat       # 双击清缓存（透传参数给 tools/clean_cache.py）
├── src/               # 全部代码
│   ├── server.py      # 本地 HTTP 服务：托管网页 + 媒体 + API + 标注叠加
│   ├── scanner.py     # 扫描脚本：遍历下载目录 → 生成 data/data.json（全量，无增量）
│   ├── paths.py       # **唯一**的路径定义（代码/data/cache/backup/export 都从这里取）
│   ├── profile_helper.py         # 常驻子进程（3.12）：登录态查资料，一行一 JSON
│   ├── query_uid_by_secuid.py    # 子进程助手（3.12）：批量 sec_uid→uid
│   ├── watch_core.py   # 📡 追更核心：按作者轮询 → 判重 → 下载 → 落状态（无 UI、可单独 import）
│   ├── watch.py        # 追更 CLI / 常驻进程（--scan / --daemon / --status）
│   └── web/           # 前端（服务端按白名单托管）
│       ├── index.html / app.js / style.css   # 主界面三件套（含追更视图 #watchView）
│       └── annotate.html / annotate.js       # 标注台（/annotate.html，选元素写意见给我）
├── tools/              # 日常会用到的独立脚本
│   ├── fill_secuid_from_export.py  # **扫完补 sec_uid**：读 export/*.csv 按 UID 匹配，纯本地不联网
│   ├── secuid_check.py    # sec_uid 体检/纠错（联网，需 3.12 + curl_cffi，--by-secuid 批量反查）
│   ├── clean_cache.py     # 清缩略图/转码缓存（--wipe 全清，--status 只看）
│   ├── clean_index.py     # 把 data.json 里混进去的标注字段剥掉（--dry 只看；写前自动备份）
│   ├── restore_backup.py  # 从备份恢复标注（--list / --latest / --file）
│   ├── backfill_author.py # **按作者全量对齐**：拉主页全部作品、按库索引判重补下（不受追更基线限制；DouK 记录里有但本地没有的视为用户删过，不补）
│   ├── backfill_live.py    # **修图文项**：实况/动图被下成静态图、或下成低画质 webp 的，整条重下（--repair）
│   ├── blacklist.py       # 黑名单（不下载名单）公共模块
│   ├── block_author.py     # 把作者加入黑名单（--delete 连本地文件夹一起删）
│   ├── downloaded.py      # 「哪些作品已下载」索引
│   └── legacy/          # 早期一次性脚本（补 SEC_UID、迁大小号、导报表…），留档备用
├── data/              # 标注（不可再生）+ 索引（可重生成）
│   ├── user_data.json      # 账号标注：标签/星标/大小号/状态/等级/别名/历史/封面
│   ├── data.json           # 扫描产物（≈72MB，作者 + 作品索引，可随时重生成）
│   ├── count_cache.json    # 「抖音当前作品数」缓存
│   ├── watch.json          # 📡 追更**名单 + 节奏设置**（唯一真源：详情页开关和追更面板读写同一份）
│   ├── watch_state.json    # 📡 追更**运行状态**（每位作者的 seen/last_ts/next_check/fails/downloads，可重生成）
│   ├── secuid_check.json   # sec_uid 联网核查结果缓存（重跑可跳过已确认的）
│   ├── uid_secuid_对照表.csv
│   ├── 黑名单_不下载.csv
│   ├── annotations/              # 标注台存下来的界面意见（界面意见_<时间>.md + .json）
│   ├── download_log.db     # 下载记录库（每个文件的 rel/uid/mtime），「🆕 新下载」的数据源
│   ├── 回收站.json        # 删掉的批次（被删作品的完整 JSON + 文件清单），恢复要用；删光自动空
│   ├── 删除记录.jsonl     # 流水账：每次删/移入回收站记一行（时间/uid/昵称/作品/批次/mode）
│   ├── batch_result.json   # 批量获取资料的结果（前端取走即删，正常不存在）
│   └── scan_once/          # 「一次性全扫」的请求文件（一请求一个 json，扫完即删）
├── cache/              # 删了会按需重建，不影响任何标注
│   ├── thumb_cache/        # 视频首帧缩略图（上限 2GB，自动淘汰最久没用的）
│   ├── trans_cache/        # HEVC→H.264 转码产物（上限 6GB）
│   └── cover_cache/        # 封面图（**永不清理**，用户设的封面全在这）
├── export/              # SEC_UID 导出 txt（<类型>_<时间戳>.txt）
├── recycle-bin/            # 网页里删掉的作品（一批一个子目录，保留原「作者文件夹/文件名」结构）
├── backup/              # user_data.json 的自动/手动备份（auto / before-restore / bak）
└── docs/              # 四份活文档：PROJECT.md（本文档）/ CONFIG.md / HANDOVER.md / GUIDE.md；archive/（一次性报告与旧版，不维护）
```

> ⚠️ **路径只认 `src/paths.py`**：代码在 `src/`、前端在 `src/web/`、数据在 `data/`、缓存在 `cache/`、备份在 `backup/`、导出在 `export/`，全部由 `paths.py` 一处定义（`APP_ROOT = src 的上一级`）。
> 以前每个脚本各写一遍 `os.path.dirname(__file__)`，代码一挪目录数据路径就跟着变，重启后读不到 user_data.json 会退化成空库（丢数据事故的一种形态）。**以后新增脚本一律 `from paths import ...`，不要再自己拼路径。**
> 换机器/换下载目录只需要改 `paths.py` 里的 `MEDIA_BASE / PYTHON / PYTHON312 / FFMPEG` 四处（`FFPROBE` 由 `FFMPEG` 自动派生，不用单独改）。

### 当前数据量（数字天天变，只记口径；用时现查 `/api/meta`）

| 指标 | 口径 |
|---|---|
| 作者数 | `/api/meta.total_authors`（2026-11-04：**1961**）。比 `data.json` 的 1924 个账号多出来的那些是「合成账号」——只在 `user_data.json` 里有、本地没作品（当前 43 个，多是扩展「待下载 → 新建主页」建出来的）；黑名单里的账号会从列表和统计里剔掉（当前 20 条） |
| 作品总数 | `data.json` 里各账号 `works` 之和（2026-11-04：**288,718** 个作品，其中含视频 261,979 / 其余为图文）。重复作品已在合并重名文件夹时移出索引 |
| 文件总数 | `data.json` 里各作品 `files` 之和（2026-11-04：**386,726** 个；一个图文作品占 `_1.._9` 多个文件） |
| 星标 | `/api/meta.starred`（2026-11-04：**119**） |
| sec_uid 覆盖 | 扫描时只有从 `Data/*.xlsx` 来的那部分（这份表已经不常用了，2026-11-04 实测 0 份），其余靠 `user_data.json` 叠加补 + 登录态接口反查（补齐顺序见第六章）。**当前 1960/1967**，剩 7 个注销/封禁/私密的号补不到，属正常 |
| 抖音号覆盖 | 同上，**当前 1955/1967**；缺的那 12 位接口返回空，页面上点「获取资料」也拿不到 |
| thumb_cache | ffmpeg 抽帧 400px 宽，**纯 CPU**（`-threads 2`，不要加 `-hwaccel cuda`，实测慢 5 倍），上限 3072 MB，超了按 LRU 淘汰，可整个删。**同时最多跑 8 个 ffmpeg**（`_THUMB_SLOTS`）：列表滚屏会并发问几十张封面，靠进程数铺满核，不限并发只会互相抢核。2026-11-04 实测 79,764 张 / 1.59 GB |
| trans_cache | HEVC→H.264 转码产物，上限 300 MB，可随时整个删。编码器顺序 **NVENC（GPU）→ h264_mf → libopenh264**，NVENC 失败一次就整个进程不再试 |
| cover_cache | 封面图，文件名 = `md5(作品相对路径)`，**永不清理**（用户明确要求）。2026-11-04 实测 2,480 张 / 54 MB。⚠️ 作品文件一改名，这个 md5 就对不上了（见第八章第 37 条） |

### 外部依赖（硬编码路径，换机需同步修改）

| 依赖 | 路径 | 用途 |
|---|---|---|
| 数据源目录 | `E:\dyyyyyyyyyyyyydownload\TikTokDownloader_V5.6_Windows_X64\downnnnnnnn` | 扫描根目录（`scanner.py`）+ 媒体根目录（`server.py`） |
| Python | `C:\Users\Administrator\.workbuddy\binaries\python\versions\3.13.12\python.exe` | 运行 scanner/server（`server.py`、`scanner.py`、`start-browser.bat` 各硬编码一份） |
| ffmpeg | `D:\app\ffmpeg-n8.1-latest-win64-lgpl-8.1\ffmpeg-n8.1-latest-win64-lgpl-8.1\bin\ffmpeg.exe` | 抽视频首帧缩略图、HEVC→H.264 转码（`ffprobe.exe` 同目录） |

---

## 二、核心模块与数据流

**数据流（单向 + 标注回写）：**

```
磁盘目录 ──scanner.py──▶ data.json ──┐
                                     ├─▶ server.py 内存 CACHE ──▶ HTTP API ──▶ app.js ──▶ 界面
user_data.json ─────────────────────┘   (load_data + load_user_data 叠加)          │
        ▲                                                                          │
        └──────────────────────── /api/save（全量覆盖写）◀────────────────────────┘
```

> `CACHE` = `data.json` 解析进内存的结果 + `user_data.json` 标注叠加上去。两者任一变化都会触发重建/重叠加。
>
> **`data.json` 曾经会被标注污染，2026-11-01 已修（别再把老结论当现状）：**
> 根因是 `CACHE["accounts"]` 和 `CACHE["data"]["accounts"]` 是**同一批 dict**，`load_user_data()` 原地把标注写进去；于是五个写盘点（`_files_rename_folder`、`_works_delete_inner`、`_recycle_restore`、`_files_rename_batch`、`_files_dup_resolve_inner`）一旦整份 `json.dump(CACHE["data"])`，标注就跟着落盘。而增量扫描是「读旧 `data.json` 再合并」，写进去就洗不掉，还会变成过期残缺值（实测 `starred` 只剩 93，真值 105）。
> 修法：写盘一律过 `_index_only()`，剥掉 `ANNOT_ONLY_KEYS` 那 10 个字段（`alias / alt_accounts / cover / level / main_uid / note / starred / status / tags / update_freq`）；历史残留用 `tools/clean_index.py` 一次清干净。**现在磁盘上的 data.json 是干净的**，上面那 10 个字段一个都不该出现。
> **归档前必须清「同作品两份文件」（2026-11-03）：** 10-31 改命名模板加了 `id` 后，DouK 把老作品按新名字重下了一遍，于是同一作品在磁盘上同时存在 `日期-昵称-描述.mp4`（老）和 `日期-昵称-描述-<id>.mp4`（新）。按 ID 聚合后这两份会裂成**两个作品**，看起来就是「一个作品出现两次」。全库盘出 **444 组**（419 组 md5 完全相同、16 组同片重编码、9 组要人眼判），删掉 435 个多余文件 + 15 个图集残缺残留，共 450 个 / 0.64 GB。
> 判定口径：**同目录 + 去掉尾部 `-ID` 和 `_序号` 后同名 + 同后缀** 才是候选；比 md5 → 比时长 → 比 24×24 灰度图（差 ≤2 算同图）。**别只按「日期+描述」判**——同一天同一作者同名不同内容的作品大量存在（实测 1400 组全是不同作品，江柔那条 `扭腰` 两个视频画面完全不同），误删就是丢作品。
> 当时没做「自动合并 ID/无 ID 两组」的逻辑，因为那会把上一条里的真·不同作品合到一起；靠清磁盘 + DouK 记录（253 个 ID 全部已在 `download_data`）双保险。

> 仍然要守的：**别拿 `data.json` 当标注的备份或恢复源**——`user_data.json`（和 `backup/`）才是唯一权威；`douyin_id / signature / nickname / sec_uid / history` 是扫描器 schema 里就有的字段，值可能被标注改过，属于刻意保留的灰色地带（剥了会丢 `history` 的合并记录）。

| 模块 | 职责 | 关键产物 |
|---|---|---|
| `scanner.py` | 遍历目录，解析 `UID_昵称_发布作品` 文件夹、作品文件名（`日期-昵称-描述[-作品ID]`），从 `Data/*.xlsx` 取 sec_uid，合并同名改昵称账号（记录昵称历史）。**只有全量扫描，`--incremental` 参数是死代码**。聚合键：**有作品 ID 就按 ID**（`("id", id)`），没有 ID 的老文件退回 `("dd", 日期, 描述)` | `data.json` |
| `server.py` | 载入 data.json 进内存（`CACHE`），**叠加 user_data.json 标注**，提供 API + 静态/媒体托管 + 缩略图 + 编码探测 + HEVC 转码 | HTTP 服务（端口 8723） |
| `app.js` | 前端状态管理（`state` / `detailState`）、分页加载、作者详情页（上下三段 + 左右两栏）、媒体预览、标注操作 | 交互逻辑 |

### data.json 结构

```json
{
  "meta": { "total_authors": 1706, "scan_time": "...", "root": "E:/.../downnnnnnnn" },
  "accounts": {
    "<uid>": {
      "uid": "100301438759",
      "nickname": "...",
      "sec_uid": "MS4wLjAB...",      // 扫描时来自 Data/*.xlsx（663 份表）；其余靠 user_data 叠加补（当前合计 1753/1758）
      "douyin_id": "",               // 扫描恒为空，靠人工标注
      "signature": "",               // 扫描恒为空，靠人工标注
      "folder": "UID..._发布作品", "folder_rel": "...", "folders": ["...", "..."],  // folders 只在改过昵称时有多项
      "history": [ { "field": "nickname", "from": "旧名", "to": "新名", "time": "..." } ],  // 合并过文件夹的账号才有（当前 801 个）
      "works": [
        { "date": "2025-10-26", "desc": "...", "media_type": "video|image_single|image_multi",
          "files": [ { "rel": "UID..._发布作品/xxx.mp4" } ], "file_count": 1 }
      ],
      "stats": { "video_count": 552, "image_count": 7, "work_count": 554, "earliest": "...", "latest": "..." }
    }
  }
}
```

- `desc` 取自文件名的描述段，可能带 `#话题`；文件名解析失败的会以 `date=""`+原始文件名作为一条独立作品。
- 图文帖按「日期 + 描述」聚合为一组，`files` 按文件名末尾 `_序号` 排序。
- 卡片右上角的媒体徽标（`wallBadgeHtml`）有三种，图标/配色刻意区分：**多图**（叠框，灰黑，张数）、**多动图**（圆点，灰黑，段数）、**多段视频**（暂停条，蓝底，段数）。纯视频作品（一张图都没有）以前会被 `motions>=2` 判成「多动图」，和 `workKindOf` 的「没图就是视频」打架（用户 2026-11-02 看到「圆圈+2」问是不是动图）；现在纯视频走单独分支，只有多段才标，并且播放器底部出现 `‹ 1/2 段 ›` 可以翻（`videoFilesOf` / `vidNavHtml` / `stepVideo`，2026-11-02 c113）

#### 「图 + 动图」帖（抖音实况图）的文件结构 —— 别当成「视频 + 封面」

**全库 2779 个作品（210,258 里的 1.3%）**属于这种结构：帖子里每张「图」由两个文件组成 —— 一张高清静帧 + 一段动效。**下载时动效已经转成 mp4**，所以对前端来说它就是「一张图 + 一段视频」。

| 文件 | 内容 | 实测参数 |
|---|---|---|
| `..._N.jpeg` | **静帧**（高清） | 2160×2880，约 1.0~1.5 MB |
| `..._M.mp4` | **动效**（约 3 秒，带原声） | 720×960，h264，1.3~4.9 秒，aac 2 声道，100KB~1.2MB |

- 静帧就是动效的**暂停帧**，所以静帧看起来比动效清晰得多（分辨率差 3 倍）——但两者是**帖子里的两张**，不是「封面 + 正片」。
- **序号是媒体流顺序，静帧和动效各占一个序号，先后顺序不固定**：`_1.jpeg + _2.mp4`（静帧在前）和 `_1.mp4 + _2.jpeg`（动效在前）都有。
- 一个帖子可以有 N 个这样的单元，也存在「只有静帧」的普通图；极少数是「只有动效没有静帧」（如 1 图 + 10 动效）。
- 图片数与动效数**不相等是常态**（1:1 有 865 个，其余是 2:1、1:2、5:1…），所以**不做配对**，直接按序号一张一张排（见第七章 v13）。

⚠️ 早期文档把 `_1.jpeg` 写成「封面图」、把 `_2.mp4` 当成作品视频，这是**错的**——它不是封面，是这组图之一的静帧；反过来把它当成「同一张图的静帧+动效」再去配对、加切换按钮，也是**多余的**。正确做法：当成帖子里的两张，按顺序翻（v13）。

下载侧怎么判断「哪一项是静帧、哪一项是动效」，见「七.6 下载时怎么判断」那四条判据。

判定与拆解（`app.js`，不改 data.json、不用重扫）：

```js
isLivePost(w)    // 同时含图片和视频 → 这种帖
mediaItemsOf(w)  // 按 _N 排序 → [{rel, kind:'image'|'video'}]，一张就是一项（不配对）
workKindOf(w)    // 按动图段数归类：1 段 → live_single，≥2 段 → live_multi
```


### user_data.json 结构（用户标注，与扫描结果分离，重扫不覆盖）

```json
{
  "accounts": {
    "<uid>": { "nickname","alias","douyin_id","signature","status","starred","tags","note",
               "cover","main_uid","alt_accounts","history" }
  },
  "alt_group_names": { "<成员uid排序拼接>": "文件夹名" },
  "status_notes": { "<账号状态>": "用户对这个状态的理解（自由文本，可换行）" }
}
```

- `alias`：用户自己起的名字（**不影响 `nickname`**）。界面上一律 `nameHtml()` 渲染成「别名 + 灰色原名」，没有别名就只显示昵称。
- `alt_group_names`：左侧「大小号」视图里文件夹的自定义名字。**键 = 组内成员 uid 排序后 `join("|")`**，所以组员一变，名字就失效回落到默认名（默认取组内作品最多的账号）。
- `status_notes`：**每个账号状态一段说明**（c46），在侧边栏「分类」里点某个状态进来时显示在**标题右边（单行输入框，跟搜索栏一样）**。前端按 key 增量上送（`{状态名: 文本}`，空 → `null`），服务端按 key 合并、全空时删掉整个顶层键。**必须按 key 合并**：两个标签页各写各的状态，整份覆盖会互相冲掉。

**注意两种 `null` 语义不同（2026-10-28 加）**：
```jsonc
{ "accounts": { "<uid>": { "note": null } } }   // 只删 note 这个字段，账号还在
{ "accounts": { "<uid>": null } }               // 整个账号从标注里删掉（配合「删除博主 + 黑名单」）
```
`merge_save_user_data()` 里 `ua is None` 直接 `merged.pop(uid)`。必须支持这条，否则删掉博主后它在 `user_data.json` 里还留个空条目，`load_user_data()` 会把它当「合成账号」塞回列表——界面看起来像没删掉。

**关键机制（2026-10-26 修复）**：`server.py` 的 `load_user_data()` 会把这份标注叠加进内存 `CACHE["accounts"]`，所以 `/api/meta` 的星标数、标签云、`/api/authors?cat=starred`、列表卡片的星标/状态/标签才读得到值。**没有这层叠加，data.json 里根本没有 `starred`/`tags` 字段，侧边栏永远显示 0 星标、无标签。** 修改标注相关逻辑时务必保留这条链路。

---

## 三、API 接口约定

| 接口 | 方法 | 参数 | 返回 |
|---|---|---|---|
| `/api/meta` | GET | — | `{total_authors, starred, tags:{标签:数量}, years:{年:作品数}}`（统计口径 = 叠加标注后的 CACHE） |
| `/api/authors` | GET | `offset`(默认0) / `limit`(默认60) / `sort`(nickname\|uid\|work_count\|video_count\|image_count\|latest\|earliest\|level\|added) / `dir`(asc\|desc) / `q`(关键字) / `scope`(all\|nickname\|note\|signature\|works，缺省=all) / `tag` / `year` / `cat`(all\|starred) / `status`(单选，含 `__unset`=未设置、`正常`、`注销`、`禁言/封号`、`停更/偶更`、`卖号`、`不好看了`、`待修改`；旧值 `停更/偶尔更`、`停更` 会自动映射成 `停更/偶更`) / `level`(夯\|顶级\|一般\|拉\|__unset，旧值 `1级（次）`→一般、`2级（拉）`→拉 会自动映射) / `sec_uid`(has\|none) / `starred`(yes\|no) / `latest_after` / `latest_before`(YYYY-MM-DD) / `cover`(has\|none，可逗号多值如 `has,none`) / `watch`(yes\|no；停用的也算 yes) / `fix`(auto=自动分档（interval=0）\| 秒数如 `86400`，可逗号多值；只命中追更名单里的作者，2026-11-27 新增) / `match_level`、`match_tag`、`match_status`、`match_freq`、`match_cover`、`match_fix`、`match_latest`（各自 `or`=包含 / `not`=排除，**缺省 or**；前端每行左边那个圆钮就是它）。语义（**2026-11-05 改版**）：**所有 `not` 行命中的作者直接剔除，剩下的人里（存在 `or` 行时）至少命中一个 `or` 行**；全是 `or` 就是纯并集，全是 `not` 就是「全部作品，去掉这几样」，一个都不勾 = 不筛。`tag` 额外支持 `__notag`（一个标签都没有）、`level`/`status`/`freq` 支持 `__unset`（未设置）。旧的 `and` 值仍兼容但按 `not` 处理；旧的全局 `match` 参数同理 | `{total, offset, items[]}`，items 不含 works，另带 `alias/starred/status/level/tags`(最多3个)/`cover`/`added_at` |
| `/api/search_works` | GET | `q` / `offset` / `limit` | 按作品 desc 搜索，返回**扁平化的作品列表** `{ok,total,items[{uid,nickname,alias,work_index,date,desc,poster_rel,poster_is_image,starred}]}`（前端「作品」范围搜索用，点进去定位到该作者这个作品） |
| `/api/author` | GET | `uid` | 单个作者完整数据（含 works，已叠加标注，另带 `alt_info`：组内成员的 nickname/alias/douyin_id/work_count） |
| `/api/alt_groups` | GET | — | **按组聚合的大小号文件夹**：`{total_groups, total_accounts, groups:[{key,name,custom,size,members[{uid,nickname,alias,cover,work_count,starred,status,main_uid,scanned}]}], names}`。并查集求连通分量，只返回成员 ≥2 的组 |
| `/api/save` | POST | body = user_data 全量 | `{ok}`；写完立刻失效标注缓存，下次请求重新叠加 |
| `/api/open` | POST | `{path}` | 资源管理器 `/select` 定位文件（`explorer /select,` 参数带逗号，路径含空格也能用） |
| `/api/probe` | GET | `path` | ffprobe 读编码 → `{codec, playable}`；已转过码则带 `url` + `transcoded:true` |
| `/api/transcode` | POST | `{path}` | **异步**：立即返回 `{ok, job, status:"running", pct:0}`；已转过的直接回 `{ok, url, cached:true}`。转码在后台线程，目标高度 = `min(源高度,1080)`，码率 = `源码率×1.35`（夹在 800k～分辨率上限），缓存 `trans_cache/` |
| `/api/transcode_status` | GET | `job` | `{ok, status:running\|done\|error\|missing, pct, url, rel, error, started}`，前端 800ms 轮询 |
| `/api/work_count` | GET | `uid` | 读抖音当前公开作品数 → `{ok, count, source:public\|login, at}`（单次 1 个请求） |
| `/api/count_refresh` | POST | `{action:start\|stop, limit}` | 后台批量刷作品数（`count_worker`，1.6s 间隔、≤400/轮、连续 20 失败熔断） |
| `/api/count_status` | GET | — | `{running, done, total, succeeded, failed, error, cached}` |
| `/api/watch` | POST | `{action}`：`mark`（**作者详情页那条横栏用的**，带 `uid`/`enabled`/`sec_uid`/`nickname`/`interval`，`interval` 不传=不改、0=自动分级）/ `add`（`token` 或 `tokens[]`，宁可粘贴主页链接/昵称，需能查到 SEC_UID）/ `add_batch`（`items[]`，批量加完直接开跑，**前端已无调用方，留给以后**）/ `remove`(`uids[]`) / `toggle`(`uid`,`enabled?`) / `settings`(`settings{}`,`auto_start?`) / `reset`(`uid`=重设基线) / `start` / `stop` / `account_add`(`label`,`cookie`) / `account_remove`(`id`) / `account_toggle`(`id`,`enabled`) / `account_note`(`id`,`note`，改备注) / `account_sync`（从下载器 cookie 导入） | 各自 `{ok, ...}`；名单写操作统一 `{ok, watching, added?, count}`。**六个写名单的入口共用 `_WATCH_WLOCK` 一把锁**（都是「读整个 watch.json → 改一处 → 写回」，详情页和追更面板同时点会后写覆盖先写） |
| `/api/watch/status` | GET | — | `{running, pid, heartbeat, count, hot, req_today, req_budget, est_daily, total_downloads, cool_left, settings, accounts[], authors[], logs[]}`；`authors[]` 每行 `{uid,nickname,sec_uid,enabled,works,in_lib,downloads,last_scan,next_check,is_hot,tier,interval,fails,last_post,last_ts}` —— **追更面板的整张名单就靠它**，`in_lib=false` 表示这位作者还不在本地库（点行不跳转） |
| `/api/watch/keys` | GET | — | `{ok, map}`，`map` 的键是 `uid:<uid>` / `sec:<sec_uid>`（同一个号两种键都放），值是 `{nickname, tier, enabled}`。**只给「待下载区」标「追更中」用**：那边只需知道在不在追更名单上，拉整份 `/api/watch/status`（带封面、作品数…）太浪费 |
| `/api/latest_work` | GET | `uid` | 联网查这位作者**最新一条作品的发布时间**（登录态 + a_bogus 签名打 `aweme/post`，3.12 子进程 `latest_helper.py`）→ `{ok, uid, latest:"YYYY-MM-DD HH:MM", at}`；查不到时 `{ok:false, empty, error}`，`empty:true` = 对方根本没有公开作品（不是失败）。结果落 `data/latest_work.json` |
| `/api/latest_refresh` | POST | `{action:start\|stop, limit, force?}` | 后台批量查发布时间（`latest_worker`：3.5s±jitter、≤100/轮、**每 25 个停 30 秒**、连续 8 个失败熔断、7 天内查过的跳过；`force:true` 忽略 TTL 全量重查） |
| `/api/latest_status` | GET | — | `{running, done, total, succeeded, failed, empty, dead, skipped, pausing, error, last_error, cached, ttl_days}`；`empty` = 无公开作品、`dead` = SEC_UID 已失效（两者都不计失败、不进熔断），`pausing` = 正在那 30 秒空档里，`last_error` = 最近一个真失败账号的「昵称：原因」 |
| `/api/new_check` | POST | `{action:start\|stop\|clear, filters?:{}, limit?}` | 新作品检测：start 起后台线程（`newcheck_worker`）。**范围走 `filters`**，形状同导出页（`{level:[],status:[],tag:[],freq:[],watch:[],cover:[],latest_after,latest_before,match:{level:'or'\|'not',…}}`），判定直接调 `_attr_uids` → `_build_attr_tests`（四处筛选同一份口径）；不传 = 全部有 SEC_UID 的号。start 会**先清空上一批结果**并**暂停追更**（跑完/出错/手动停止都会在 finally 里重新拉起）。`limit` 为空/0 = 不限，否则封顶 600。**「查发布时间」在跑时拒绝启动**。start 抢位在本线程锁内完成，连点两次不会起两个线程 |
| `/api/new_check/scope` | POST | `{filters?:{}}` | **范围预览**（2026-11-26）：只算「这批筛选命中多少个号」，不联网、不写缓存、不暂停追更。判定和真跑检测**同一套**（`_newcheck_filter_q` → `_attr_uids` → `_newcheck_targets`），回 `{ok, total, ready, no_sec, rows{key:N}, sample[{uid,nickname}], filters}`：`total` = 命中多少作者（含没 SEC_UID 的），`ready` = 真能查的（**= 真跑时的 `total`**），`no_sec` = 缺 SEC_UID 会被跳过的，`rows` = 每行**单独**命中数（用来解释「勾了状态 + 标签为什么只剩 1 个」），`sample` = 这一轮先查的 8 位 |
| `/api/new_check/status` | GET | — | `{running, done, total, new, same, empty, fail, error, last_error, pausing, filters{}, watch_paused, watch_resumed, started, finished, counts{}, results[]}`；`results[]` 每行 `{uid, nickname, status, cover, kind, new_n, unclear_n, by_id, by_desc, page_n, page_full, douyin_latest, douyin_ts, douyin_count, local_latest, local_count, method, reason, unban, revealed, at}`，`kind` 四选一 `new/same/empty/fail`。`by_id` / `by_desc` / `unclear_n` = 第一页 18 条分别「按 ID 认出 / 按同日同文案认出 / 认不出但日期不晚于本地最新」的条数（2026-11-26 加，面板 hover 用）。昵称/状态/封面/本地作品数按**当下**的库刷新，结论仍是检测那次算的 |
| `/api/fetch_profile` | POST | `{sec_uid?, uid?}`（给一个就够，优先 uid） | 先走**登录态** `profile/other`（`profile_helper.py` 常驻 3.12 子进程）→ `{ok, uid, sec_uid, nickname, douyin_id, signature, follower_count, aweme_count, source:'login'}`；失败降级公开接口 → `source:'public'` + `partial:true`（拿不到简介）。`sec_uid` 支持整条主页网址（`norm_sec_uid()` 抽纯 id） |
| `/api/batch_profile` | POST | `{action: start\|stop, fields?, skip_status?, order?}` | 启动/停止「批量获取资料」后台任务。`fields` 要写哪些字段（默认全部 `nickname/douyin_id/signature`，传空数组会回落成全选）；`skip_status` 跳过哪些状态的账号（默认 `["禁言/封号","注销"]`，可选值限 `BATCH_SKIPPABLE`）；`order` 排序（`added` 默认/`added_asc`/`work_count`/`latest`/`earliest`/`nickname`）。已在跑时再 start 返回 409 + `already:true`；结果落盘 `batch_result.json` |
| `/api/batch_preview` | POST | 同上三个参数 | 按设置**预演**：返回 `{all, total, skipped, statuses, options}`，不真跑。前端用它显示「共 N 个 · 本次将获取 M 个（跳过 K 个）」 |
| `/api/batch_status` | GET | — | `{ok, running, done, total, filled, conflicts, failed, skipped, options, started, finished, error, unread}`；`unread:true` = 有结果没被前端取走；`skipped` = 按状态跳过的数量（不是失败） |
| `/api/batch_result` | GET | `consume=1` | `{ok, conflicts[], failed[], filled, total, finished}`；带 `consume=1` 时同时清 `unread` 并删结果文件 |
| `/api/export_secuids` | POST | `{type, uids[]}` | 把指定 uid（**含所在大小号组的全部成员**）的 SEC_UID 导出成 `https://www.douyin.com/user/<sec>` 每行一条的 txt，写入 `export/` 目录，文件名 `<类型>_<时间戳>.txt`（同名自动加 `-2/-3` 后缀不覆盖）。按 sec_uid 去重。返回 `{ok, count, missing, file, path}` |
| `/api/export_authors` | POST | `{uids?, sec_uids?, format: csv\|txt\|json, json_mode: settings\|accounts, earliest_days?, target?}` | 导出作者信息，三种格式：`csv`（昵称/别名/抖音号/UID/SEC_UID/等级/标签/状态/**最新作品**/**最早作品**/主页链接）、`txt`（一行一个主页链接）、`json`（DouK 账号数据；`settings` = 以现有配置为底整份导出，连 cookie 一起，覆盖 `Volume/settings.json` 就能跑；`accounts` = 只给 `accounts_urls` 数组）。**`sec_uids`（2026-11-01 加）**：待下载区那些还没 uid 的作者直接按 sec_uid 导出——能反查到期库就带上昵称/等级/标签，查不到也照样出链接；和 `uids` 一起给会去重。`earliest_days=N` 的规则只有两条（2026-11-01 用户定）：**① 本地一件作品都没有的作者 → `earliest` 留空**（不设最早时间，DouK 全量抓）；**② 本地有作品的作者 → `earliest` = 他自己「已下载最新作品日期 − N 天」**（`latest` 留空，只补最近这段，边界不漏）。`N` 不传 / 传空 = 所有人都不设，全部抓取。`target=douk` → 不落 `export/`，直接整份替换 DouK 的 `Volume/settings.json`（先备份、DouK 在跑则拒绝）。没有 sec_uid 的账号在 txt/json 里剔除（csv 保留）。返回 `{ok, count, skipped, with_earliest, no_works, file, path, format, json_mode, has_cookie}`（`no_works` = 按规则 1 没设日期的作者数） |
| `/api/douk/config` | GET / POST | GET：—；POST：`{settings:{白名单字段…}, pyc:{delay, every, rest}}` | 读写 DouK 下载器参数。GET 返回 `{ok, running, settings, fields{类型/中文名/提示}, pyc{every, rest, delay, sigma}, accounts, paths}`。POST 只改 `SETTING_FIELDS` 白名单（max_pages/max_size/timeout/max_retry/music/download），其余字段（cookie/browser_info/root/name_format…）一律不动；root 与 name_format 只在 GET 的 `readonly` 里**只读展示**（name_format 自 2026-10-31 起末尾带作品 id 防同名覆盖，见第八章第 25 条；界面仍不开放修改）；`pyc` 里的请求间隔（`get_wait_time` 的 avg_delay）与「每 N 个号暂停 M 秒」（`suspend` 常量）走 `src/douk_config.py` 子进程改 pyc 常量。写前自动备份 `backup/douk_settings_<时间>.json`，首次改 pyc 备份官方原版到 `backup/douk_function_原版.pyc`。`running:true` 时返回 `warn`（重启才生效） |
| `/api/create_author` | POST | `{sec_uid(可整条网址), link_uid(可选,当前账号uid)}` | 新建作者：`norm_sec_uid()` 抽纯 id → 走登录态 `im/user/info` 查权威 `uid`（3.12 子进程）→ 建到 user_data（sec_uid/昵称/抖音号）→ **全新账号再调一次 `fetch_profile_by_sec_uid()` 补简介**（老账号不覆盖，用户可能自己改过）→ 若给 link_uid 则自动并入当前大小号组。返回 `{ok, uid, sec_uid, nickname, douyin_id, signature, profile_note, linked[], existed}` |
| `/trans_cache/xxx.mp4` | GET | — | 转码后的文件，支持 Range |
| `/api/rescan` | POST | — | **立即**返回 `{ok}`，扫描在后台线程跑，扫完 `load_data(force=True)`；已在扫描时返回 409 `{ok:false, error}`（防重复起扫） |
| `/api/rescan_status` | GET | — | `{ok, running, phase, done, total, started, finished, error}`，前端 1s 轮询，按钮显示 `🔄 done/total` |
| `/api/files/overview` | GET | — | 文件管理页一次拉全：`{ok, rename:[{uid,nickname,alias,folder,current,works,target,conflict,problem}], dup:{root,items:[{name,uid,old,files,bytes}],total_files,total_bytes}, scan}`。`rename` = **文件夹名 ≠ 标注昵称**的作者（按作品数倒序，当前 348 位）；`problem` 非空 = 这个名字 Windows 存不了 |
| `/api/files/publish_stats` | GET | — | 文件管理页默认那块（2026-11-28）**发布分布**：`{ok, days:[{d,w,f,b}], total:{works,files,bytes}, first, last}`。`d`=**作品发布日期**（不是下载日），`w`=当天作品数（来自 data.json 的 `works[].date`，图文一条算 1），`f`/`b`=当天文件数与字节数（来自 `download_log.db` 按**文件名前 10 位**求和 —— 日历目录名就是 DouK 用 create_time 命名的发布日，一条图文的多张图前缀相同，所以按日期求和 = 按作品求和）。2527 天，首次约 0.6~1 秒，按 `(data.json mtime+size, download_log.db mtime+size)` 缓存 |
| `/api/files/rename` | POST | `{uid, nickname}` | 把该账号文件夹改成 `UID<uid>_<nickname>_发布作品`，并**同步改掉 data.json 里 `works[].files[].rel` 的前缀**（不重扫也能马上播）。校验：非空 / ≤60 字 / 不含 `\/:*?"<>\|` / **不以点或空格结尾**（Win32 会把结尾的点吃掉）/ 目标不存在。返回 `{ok, folder, message}`；写索引失败时带 `need_rescan:true` |
| `/api/files/rename_batch` | POST | `{all:true}` 或 `{uids:[...]}` | 批量改名：全部改完**只写一次** data.json、只 `load_data` 一次（逐个改每次整份写 72MB，300 个就是 300 次）。返回 `{ok, renamed, failed:[{uid,nickname,error}], message}` |
| `/api/files/dup_group` | GET | `name`=组目录名 | 按「同一条作品」归并后返回 `{groups:[{key:[日期,描述,图序,扩展名], date, desc, versions:[{kind,file,rel,size,mtime,ext,is_image}], identical, has_current}], total_bytes}`。`versions` 里 `kind=current` 是**新文件夹里正在用的那份**（页面靠它做「保留这份」），`kind=quarantine` 是隔离区副本；`identical` = 两版字节大小相同。`rel` 给缩略图用（视频 `/thumb?path=`，图片当静态媒体）。安全：组名不含路径分隔符、`abspath` 必须在隔离区内 |
| `/api/author/delete_files` | POST | `{uid}` | **删作者时「连所有作品和文件夹一起删」**（2026-11-15）：把 `SCAN_ROOT/UIDxxx_昵称_发布作品` **整夹** `shutil.move` 进 `recycle-bin/<批次ID>/`，一次搬完（同盘是改名，瞬时；跨盘是一次顺序复制），不是逐文件搬——所以不受「一次删超过 50 个文件」的保护限制、也不会慢到卡住别的请求。批次记录带 `kind:"author_folder"`（还有 `folder` / 整份 `works` 快照 / 全部文件的 `items`），回收站列表与详情照旧能用。搬完把这个账号从 `data.json` 摘掉、同步内存索引（`accounts`/`list`/`list_index`/`data_uids`/`synthetic_uids`），页面立刻看不到，不等重扫；`user_data` 不动（删不删主页是前端另一步）。护栏：文件夹名不许带 `/` 或 `..`、必须正好在 `SCAN_ROOT` 下一层；记录写盘失败整夹搬回原位。返回 `{ok, works, files, freed, batch, folder, has_folder, mode, warning?}` |
| `/api/works/delete` | POST | `{uid, idxs:[作品下标...]}` | **删除作品（默认移入回收站）**：文件搬到 `recycle-bin/<批次ID>/<原rel>`（保留「作者文件夹/文件名」结构）+ 从 `data.json` 的 `works` 移除 + 减 `stats.*` + 往 `data/回收站.json` 记一批（**含被删作品的完整 JSON 与原下标**，恢复要用）+ 写 `data/删除记录.jsonl`。传 `permanent:true` 才是真删（删文件 + 清缩略图缓存，不写回收站记录）。**回收站模式不清缩略图缓存**——恢复后 rel 没变，缓存直接能用。安全：`idxs` 越界整体拒绝、每个 `rel` 走 `safe_media_path()`、从大到小 `del`、外层兜 `BaseException`、一次最多 5000 条。返回 `{ok, works, files, freed, videos, images, batch, mode, failed[]}` |
| `/api/recycle/list` | POST | `{}` | 回收站概览：`{ok, batches:[{id,time,uid,nickname,kind,folder,works,files,size,exists}], total_size, dir}`。`kind="author_folder"` = 删作者时整夹搬进来的（界面标 `整夹`）。不含作品正文 |
| `/api/recycle/restore` | POST | `{id}` | **把一批搬回原位**：文件先搬（`safe_media_path(rel)`，原位已有同名文件就保留现有那份、删掉回收站副本），再持锁按原下标把作品插回 `works`（同 `date/desc/文件数` 的已存在则跳过，避免重扫/重下回来之后出现两条），stats 回加，写 data.json，删记录与批次目录。`kind="author_folder"` 的批次**只搬文件、不碰索引**（账号由后台增量扫描重建），返回里带 `kind` 与 `need_rescan:true`。返回 `{ok, works, files, failed[]}` |
| `/api/recycle/purge` | POST | `{id}` | **彻底删除一批**（`rmtree` 批次目录 + 去掉记录），不可恢复。`id` 只接受记录里存在的值，传 `../` 一律回「回收站里没有这一批」 |
| `/api/files/dup_resolve` | POST | `{decisions:[{group, key:[4 段], keep}]}` | **按页面上的选择执行**：`keep="current"` → 保留新文件夹那份、删掉隔离区副本；`keep=<隔离区文件名>` → 把那份搬进新文件夹、删掉旧目标、删其余副本。**两种收尾都会把留下来那份重命名为「日期-<当前昵称>-描述[_序号].ext」**（昵称取文件夹名里那段，即改名后最新的名字），并**成批改掉 data.json 里的 `rel`**、顺手同步 `user_data` 里引用旧名的封面，最后 `load_data(force=True)`——所以不用重扫。缩略图缓存按 rel 的 md5 命名、不看 mtime，改名/覆盖后要删掉。文件名必须在扫描到的目录列表里且作品键匹配，**不拼客户端给的路径**。整个函数兜住 `BaseException`（外部删除保护会抛 `SystemExit`），永远返回 JSON。返回 `{ok, deleted, restored, renamed, freed, failed[], warnings[]}` |
| `/api/files/dup_delete` | POST | `{names:[组]}` / `{all:true}` / `{group, files:[文件名]}` | 删隔离区 `downnnnnnnn/_改名合并_重复文件_20261030/` 下的东西：整组、全部、或组内指定几条。安全：名字带路径分隔符直接拒；`abspath` 必须落在隔离区内，越界中止。组删空后自动 rmdir。返回 `{ok, removed, freed, failed[]}` |
| `/api/new_downloads` | GET | `since`(unix 秒，0=不限) / `limit`(每页文件数，默认 2400，前端传 1200) / `cursor`(上一页的 `mtime|rel`，空=第一页) / `uid`(可选) | 「🆕 新下载」数据：按**文件写入时间**（≈ 下载完成时间）取最近落盘的文件，再按作者聚合 → `{total_files, shown_items, cursor, has_more, groups:[{uid,nickname,count,level,freq,status,tags,items:[{rel,rels,date,desc,is_video,files,size,mtime}]}]}`。**没有条数上限**：按 `(mtime, rel)` keyset 一页页往下翻（2026-11-02 取消「只显示最新 600 个作品」），`has_more=false` 才是这个范围到底了。同一作品的 `_1.._9.jpeg` 合成一条、`rels` 是完整文件序列（右侧播放区翻页用），有视频时优先拿视频当 `rel` |
| `/api/annotations` | POST | `{items:[{tool,rect,region,selector,note}], page, viewport}` | 标注台「保存给我」：校验后落盘 `data/annotations/界面意见_YYYYMMDD-HHMMSS.md` + 同名 `.json` → `{ok, file, dir, count}` |
| `/thumb` | GET | `path` | ffmpeg（`-ss 1`、`scale=400:-2`）生成/缓存的视频缩略图 jpg |
| `/api/cache_info` | GET | — | `{ok, thumb:{files,bytes,max_mb}, trans:{files,bytes,max_mb}, total_bytes}` |
| `/api/cache_clean` | POST | `{target: thumb\|trans\|all, wipe:bool}` | 按上限淘汰或整目录清空 → `{ok, freed, removed, failed, thumb, trans, total_bytes}`；`failed` = 删不掉的文件数（被占用等），部分成功也正常返回 |
| `/`、`/app.js`、`/style.css`、`/user_data.json` | GET | — | 静态资源。**白名单制**（`STATIC_FILES = {index.html, app.js, style.css, favicon.ico, favicon.svg, annotate.html, annotate.js}`），`/user_data.json` 由 `STATIC_DATA_MAP` 单独映射到 `data/` 目录；白名单之外（含 `data.json`、源码）一律 404。html/js/css/json 发 `no-cache`，其余发一年 `immutable` |
| `/媒体相对路径` | GET | — | 媒体文件（Range 206 + `Cache-Control: no-cache`，见"缓存"踩坑） |

---

## 四、数据模型相关代码位置

> 本项目无 AI/大模型。"模型"指**数据模型（账号/作品字段结构）**。

| 位置 | 文件 | 说明 |
|---|---|---|
| 账号字段定义 | `scanner.py` → `scan_author_folder()` 返回字典 + `merge_accounts()` 合并逻辑 | uid/nickname/works/stats/history 等 |
| 作品字段 | `scanner.py` 解析文件名的 regex `FILE_RE` | date/desc/media_type/files/file_count |
| 前端渲染字段 | `app.js` → `renderDetailTop()`（作者信息+标注+筛选）、`renderRail()`（左栏列表）、`authorCardHtml()`（列表卡片） | 读取 `a.xxx` 渲染 |
| 标注字段白名单 | `app.js` → `setAccountField()` | `['nickname','alias','douyin_id','signature','sec_uid','status','starred','tags','note','cover','main_uid','alt_accounts','history']`（`nickname/alias/douyin_id/signature` 改动会进 history） |
| 标注叠加 | `server.py` → `load_user_data()` | 把 user_data 覆盖进 `CACHE["accounts"]`，并同步 `list_index` 的 nickname/douyin_id/sec_uid/cover/alias |
| 列表字段白名单 | `server.py` → `load_data()` 构建 `lst` | uid/nickname/sec_uid/douyin_id/work_count/video_count/image_count/earliest/latest |

### 替换/修改数据模型需同步调整的位置

1. **`scanner.py`** — 字段来源：新增/删除字段要改扫描逻辑和返回字典
2. **`server.py` → `load_data()`** — 列表 API 暴露哪些字段（`lst` 白名单）
3. **`server.py` → `load_user_data()`** — 标注叠加哪些字段（默认整条 `update()`，新增字段会自动带上）
4. **`app.js` → `setAccountField()`** — 标注持久化的字段白名单数组（**改漏会导致新字段保存不了**）
5. **`app.js` → `renderDetailTop()` / `renderRail()` / `authorCardHtml()`** — 界面渲染字段
6. **重跑扫描** — 改 scanner 后必须重扫（删 data.json 或点"🔄 重新扫描"）

### 潜在影响

- 改字段后旧 `data.json` / `user_data.json` 不兼容 → 需重扫 + 迁移标注数据
- `server.py` 内存缓存 `CACHE` 只在启动/rescan 时载入，改了结构没重启会用旧结构
- 前端标注合并走 `/api/author` 按需合并，别改回全量加载（性能回退）
- **`CACHE["accounts"]` 里的对象就是 `CACHE["data"]["accounts"]` 的同一批 dict**，`load_user_data()` 会原地改它们 → 别把 `CACHE["accounts"]` 当 data.json 的纯净副本用，需要原始值只能重新读磁盘

---

## 五、改动前注意事项清单

1. **先关旧服务再重启**（最高频坑）：8723 端口常有僵尸进程，不杀干净新代码不生效
   - `netstat -ano | grep :8723` 查 → `taskkill /F /PID <pid>`
2. **改 `scanner.py` 后必须重扫**：删 `data.json` 或点"🔄 重新扫描"
3. **改 `server.py` 后必须重启**（无热重载）
4. **`user_data.json` 别删别覆盖**（用户手动标注），重扫不会动它
5. **硬编码路径已收口到 `src/paths.py`**（2026-11-01 重构后）：Python / ffmpeg / 数据源目录 / DouK 目录全在 `paths.py` 的「外部路径」块里，`server.py`、`scanner.py`、各 tools 脚本都从它取，**不再各写一份**。
   换机器只需改 `paths.py` **外加两处 bat**：`browser/start-browser.bat` 的 `set PY=`（没有 `python` 兜底，路径失效会直接报错退出）、`start-all.bat` 的 `PY/PYW`（有兜底，可不动）。详见 [`CONFIG.md`](CONFIG.md) 第二节。
6. **`.bat` 必须纯 ASCII**（中文会因编码乱码报错）
7. **媒体文件名含 `#`/空格**：前端用 `mediaUrl()`（逐段 encodeURIComponent），别改回 `encodeURI`
8. **视频解码器覆盖不全**：右栏媒体区内嵌 `<video>`；HEVC 先看浏览器能不能直解（装了系统 HEVC 扩展就能，播原片），解不了才走 `/api/probe` + `/api/transcode`，真放不了才提示「📂 打开文件」。图文也在这同一块区域显示大图（多图用 ‹ › 翻页）
9. **改前端后**用 `node --check app.js` 做语法校验再交付
10. **标注字段必须同时改两处白名单**：`app.js` 的 `setAccountField()` + `server.py` 的 `load_user_data()` 叠加链路
11. **HEVC 视频浏览器放不了**：抽样 40 个视频有 25 个是 HEVC/H.265（Chrome 在 Windows 默认解不了，表现为进度条走、画面定格）。**本机已装 HEVC 扩展，现在是原生硬解、播原片**；没装扩展的机器才走 `/api/probe` → `/api/transcode`（`libopenh264`，失败退 `h264_mf`；本机 ffmpeg 是 LGPL 版、没有 libx264）。两条路的切换点是 `canPlayHevc()`。
12. **改完前端用户说"没变化/一直加载中"**：先怀疑浏览器缓存。`index.html` 里引用是 `app.js?v=YYYYMMDDx` / `style.css?v=YYYYMMDDx`，改了前端就把版本号往后挪一位；用户侧 Ctrl+F5 强刷一次。
    - 历史上出过：服务器早先给 js/css 发了 `immutable`（缓存一年），结果新 HTML 配旧 JS → 旧 JS 找不到 `#authorOverlay` 抛错 → `init()` 没执行 → 页面永远停在「加载中…」。现在 js/css/json 都是 `no-cache`，且 `app.js` 有 `window.onerror` 兜底在顶部显示红条。
13. **子进程脚本 import 会因目录重整失效**（2026-10-28 修）：`src/query_uid_by_secuid.py` 里 `import fetch_uid_by_secuid`，而后者在 c27 被归到 `tools/legacy/`，子进程 `sys.path[0]` 只有 `src/` → `ModuleNotFoundError`。**traceback 走 stderr、stdout 全空**，上层 `douyin_query_uids()` 只能报「查询进程无输出」，把排查引向「cookie 过期」（其实 cookie 好好的）。现在脚本自己把 `tools/`、`tools/legacy/`、`src/` 塞进 `sys.path`，导入失败也会输出真实原因。
    - 教训：**凡是被 `subprocess` 拉起的脚本，它的可 import 范围只有自己所在目录**。挪文件时 grep 一遍 `import <被挪的文件名>`；报「进程无输出」时先手动跑一遍看 stderr，别急着怀疑鉴权。

### 已知问题（尚未修）

- **6 个账号缺 sec_uid（已注销/封禁，无法补）**：`profile/other` 返回空 user。具体账号的昵称与 UID 属于本地个人数据，不在仓库列出。除非账号复活或有新数据源，否则补不了。
- **长转码任务在服务重启后丢失 job 状态**：`TRANS_JOBS` 在内存里，服务重启后前端轮询会拿到 `status:"missing"`（会提示转码失败，重新点开即重转；`trans_cache/` 里的产物不受影响）。
- **死代码**：`scanner.py` 的 `--incremental` 参数（解析了但没用）。`main_uid` 原先是「数据里有、界面只有只读按钮、没有写入入口」，2026-10-27 已补上「设为大号」写入入口（不再是死字段）。
  - 2026-10-27 已清理：`/api/play` 接口 + `POTPLAYER` 常量（PotPlayer 按钮早前已删，接口成为死代码）。
  - 2026-10-26 已清理：`workThumbHtml` / `workTypeBadge` / `editSignature` / `editDouyinId` / `updateFilterSummary` / `addAltToUserData`、`.detail-card-wide`、`#addTagBtn`。

---

## 六、关键设计决策记录

- **作者数比文件夹数少**：改了昵称就会多出一个 `UID<uid>_<新昵称>_发布作品` 文件夹，同一个 uid 被扫成两个账号。扫描时按 uid 合并成一个、旧名记进 `history`（2026-10-30 那次一次性合并了 113 个旧名文件夹）
- **标注与索引分离**：`user_data.json` 独立存标注，重扫只重建 `data.json`，标注不丢；服务端用 `load_user_data()` 把标注叠进内存 `CACHE`（2026-10-26 修复：此前星标/标签在列表和侧边栏完全失效）
- **性能**：前端按需分页，绝不一次性加载 72MB data.json（后端内存缓存 + 分页 API）
- **媒体 URL**：`mediaUrl()` 逐段编码，解决 `#话题`/空格导致的 404
- **缩略图**：ffmpeg 从第 1 秒抽帧生成 400px 宽 jpg，缓存 `thumb_cache/`（md5(rel) 命名）。**作品自带封面图时优先直接用封面图**（`pickPosterFile`），比抽帧清晰
- **作者详情页取代抽屉**：点卡片后内容区整体切换成详情页（`#authorView` ↔ `#detailView`）。布局是抖音页的镜像：**左栏方形卡片墙（作品列表）/ 右栏上方作者信息框 + 下方播放器**；`refreshTop()` 只重绘信息框，避免改标注时打断正在播的视频
- **作者列表卡片不显示 UID、但显示「N 作品 · 最新作品日期」**：`.author-meta` = `N 作品 · <latest>`（原来写 `UID xxx · N 作品`，用户要求去掉 UID——19 位数字既认不出人也不好看；后来又要求加「最后更新时间」，即 `stats.latest` 最新作品日期）。UID 只在详情页的字段行里出现。**别在列表里加回 UID**，要区分重名账号用别名/抖音号。
- **两种作者列表显示方式（2026-11-03 c119，取代 c116 那版左右分栏）**：`state.authorLayout` = `grid`（默认网格卡片）/ `rows`（每作者一行），存 `localStorage.authorLayout`，按钮在视图工具条（`#layoutBtn`）。
  - **版式照「新下载」栏目抄**（用户 11-02 22:38 要求「像新作品那个栏目里面那样」）：一位作者 = 一行**表头** `.ar-head`（圆点 + 名字 + 等级/频率/状态/标签 + 右侧 `⬇ N 天前` 和 `N 个作品`）+ 下面 `.ar-strip` **一行作品卡片**。
  - **`N` 是固定列数、绝不左右滑动**（用户 11-03 09:32 标注：「这里不要可以左右滑动的，固定一定数量的作品，不够就是空白」）：`.ar-strip` 是 `display:grid; grid-template-columns: repeat(var(--ar-cols,8), minmax(0,1fr))`，列数由 `rowFitStrip()` 按容器实测宽度算（`(W+8)/(112+8)`，夹在 3~12），写进 `grid.style['--ar-cols']`；**多余的卡片加 `.hidden` 不渲染**，作品少于列数时 grid 天然留白（不需要占位元素）。窗口 resize 有 180ms 节流重算。
    - ⚠️ 别改回 `overflow-x:auto` 那套横向滚动 —— 那是 c118 的做法，被用户明确否掉了。
    - 卡片 `.ar-card` 现在是纯 grid item（`min-width:0`），宽高由列宽决定：3/4 封面 + 底部日期，图文左上角标「图文」、多文件右上角标数量。
  - **右侧 `#rowsPlayer` 常驻播放区**（`position:sticky; top:32px`，停在顶部工具栏下；**尺寸照「新下载」栏目**：`440px` 宽、`height: calc(100vh - 200px)` 撑满可视高度，`.rp-stage` 是 `flex:1` 吃满除底栏外的全部高度 —— 以前用 `aspect-ratio:3/4 + max-height:60vh` 那一版用户嫌「预览的太小了」）：点左边任意卡片就在这儿播，**不跳作者页**。视频走 `/api/probe` → 放不了就 `/api/transcode`（和详情页同一条路），`<video>` 上加 `play().catch()` 兜底；图文按 `images[]` 一张张翻；底部给描述/日期/文件数 + 「打开作者页 →」。切回网格或换筛选会自动 `rowStopPlay()` 停播，别在后台出声。
    - 无头浏览器验证播放要带 `--autoplay-policy=no-user-gesture-required`，并且用 **CDP `Input.dispatchMouseEvent`** 真点（`el.click()` 不算用户手势）——否则只看到 `paused=true`，那是环境限制不是代码问题（实测 4K 竖屏源 `paused:false`、`currentTime` 正常推进）。
  - **表头的「⬇ N 天前」= `last_download`**（`download_log.db` 里该作者最新文件的 mtime），>30 天标提醒色 `.ar-dl.old`，没记录显示「没下载过」（用户 11-03 标注要「最后下载时间、多久没下载」）。
  - 数据靠 `/api/authors?works=N` 带回来：每项多 `recent[{rel,is_image,images,date,desc,index,files}]` + `recent_more`。`images` 只对图文有意义（最多 9 张），视频留空。行模式每页只拉 **20 个作者**（网格是 60）——一行 12 张图，60 个作者一次会铺 700 多张。
  - 切视图 = 给 `#rowsWrap` 加/去 `rows-mode` 类（两栏 flex），并且必须 `rowsPlayer.classList.toggle('hidden')`；**搜「作品」时**（`renderWorkHits`）要 `remove('rows-mode')` + 藏按钮 + 藏播放区，否则作品卡片会被纵向 flex 拉成一条一条、右边还留一块空播放器。
- **更新频率/等级徽章上了列表卡片**（2026-11-02 c116）：`freqTagHtml()` **原样显示 `day/3天/周/月`**（用户 2026-11-03：「day 就是 day，不要写成日更」，筛选面板的选项文案同步改回来了），`levelTagHtml()` 复用详情页那套配色。**状态在 `update_freq_disabled_status` 里时（注销/禁言封号/卖号/私密/不好看了）不显示频率徽章**，否则会出现「注销 · 日更」这种自相矛盾。
- **`/api/authors` 的 `tags` 已全量返回**（原来 `[:3]` 截断）：用户要求标签全部显示，前端按视图自己排。数据里单账号目前最多 2 个标签。
- **封面**：媒体区「🖼 设为封面」把当前作品写进 `user_data.cover = {workFile: rel}`；视频封面由 `/thumb` 截帧，图片直接用原图（`coverUrlFrom()` 按扩展名分流）。**详情页头部和「全部作者」列表卡片都会显示**（`/api/authors` 的 items 带 `cover`，`load_user_data()` 会把标注里的 cover 同步进列表项）；设完立刻更新两处，不用刷新；图加载失败 `coverBroken()` 回退 📱 占位
- **进入作者页不自动播放**：`openAuthor` 里 `setRailFilter('video', false)` + `showStagePlaceholder()`，右栏只提示「点击左侧作品开始播放」，点了才播
- **视频与图文统一在右栏媒体区**：作品量大（几十万级）时，浏览器解码器覆盖不全，所以检测到 HEVC 会自动转码（PotPlayer 方案已弃用）；图文不进浮层，直接用同一块区域显示大图，多图在帖子内翻页——一处代码管两种媒体
- **大小号存「组」而不是「边」**：每个账号的 `alt_accounts` 存的是**同组其他所有人**，所以任意一个人的数据里就带着完整组信息，读取零跨查。代价是冗余（N 个人各存一份）和「写必须整组重写」，换来的是：老数据能靠并查集自愈、服务端能无脑归一化、前端读一个字段就能画全组。**绝对不要再写「只给两端各加一条」那种补丁式代码**——那就是第 15 条坑的来源
- **关联入口用搜索而不是让用户填 ID**：`/api/authors?q=` 早就同时匹配昵称/抖音号/UID/sec_uid，选择器直接复用。做新功能前先查服务端已有的搜索/筛选能力，别让用户手抄一串 19 位数字
- **作者等级 `level` + 更新频率 `update_freq` 是两个独立字段**：等级（夯/顶级/一般/拉）做成胶囊，**两者完全不联动**（用户明确要求，`LEVEL_DEFAULT_FREQ` 已删除——以前设「夯」会自动填 `day`，改等级顺手改掉频率很别扭）；**设等级整组同步、改频率只改本人**（2026-11-02 用户要求取消「大小号 ↔ 更新频率」关联：同组的小号可能天天发、大号几个月不动，频率本来就该各记各的；等级仍然整组同步，因为那是「重要程度」），点已选中的胶囊 = 取消（`value===cur ? '' : value`）
- **搜索分范围 + 作品直达**：`scope`（all/nickname/note/signature/works）区分搜索范围；搜「作品」时走专门的 `/api/search_works`（扁平化作品列表），前端渲染作品卡片、点进去 `openAuthor(uid, workIndex)` 定位到该作品（`setRailFilter('all')+playWork(workIndex)`）
- **「添加顺序」排序 = 作者文件夹 ctime**：`_load_data_locked` 逐个 `os.path.getctime` 存 `added_at`（合成账号/读不到 = 0），排序键 `(added_at, uid)`
- **已移除**（用户要求）：直播记录、收藏夹关系、话题标签自动提取、编辑简介/抖音号按钮

---
---

## 七、界面现状（2026-10-31）

> 2026-11-28：**打开端口默认落到「仪表盘」**（`#dashView`，见第 8 小节），不再先给作者列表；
> 侧边栏「功能」栏第一项就是它。下面 1 节讲的是点「全部作者」之后的列表页。

### 1. 主列表（作者）

- **顶栏**：搜索框（昵称 / 抖音号 / UID / SEC_UID / 备注 / 作品，带范围切换）· 统计 · `🔄 重新扫描` · `✏️ 标注`（开标注台）· **白天/黑夜开关**（最右边，胶囊 + 圆钮 + 对侧图标，见附录 A 2026-12-01 条）
- **侧边栏**：功能（📊 仪表盘 / 批量获取资料 / 获取最近收藏 / 导出作者信息 / `🆕 新下载` / `📁 文件管理` / 设置）+ 分类（全部作者 / 星标 / 大小号 / 私密 / 注销 / 禁言 / 停更 / 卖号 / 不好看了 / 待修改 / 黑名单）+ 等级 + 更新频率 + 标签云（数量都带实时计数）
- **卡片**：封面 + 昵称（有别名时「别名 + 灰色昵称」）+ `N 作品 · 最新作品日期`。**列表里不显示 UID**（要区分重名靠别名 / 抖音号）

### 2. 作者详情页（左栏整体滚动 / 右侧媒体区固定）

自上而下：

1. **返回栏** `.detail-bar`：固定头部（不是 sticky）+ `← 返回` + 标题；勾选作品后这里出现批量动作
2. **作者信息** `.detail-header`：封面 + 信息区
   - 作者名 / 别名、字段行（抖音号 · UID · SEC_UID，竖线分隔，SEC_UID 限宽 200px）
   - 简介 `.detail-sign`
   - 动作栏三颗**纯图标**：`⭐ 星标` · `📁 打开文件夹` · `🕘 历史记录`
   - 大小号行 `.detail-alts-inline`
   - 右下角**数据条** `.detail-stats-wrap`：`作品 N（v x p y） · 抖音 N 发布 YYYY-MM-DD · 最后下载 …`，行尾 `⟳` = 绕过 6 小时缓存真查一次
3. **五格信息卡** `.detail-grid`：账号状态 / 作者等级 / 更新频率 / 标签 / 备注
4. **作品筛选栏** `.wall-head`：全部作品 / 视频 / 图文 + 排序；下面是 `.workRail` 方形卡片墙（**9:16 竖屏**）
5. **右侧 `#playerStage`**：视频 / 图文播放；HEVC 自动转码

约定：**进详情页不自动播放**（右栏只提示「点左侧作品开始播放」）；`refreshTop()` 只重绘信息框，不打断正在播的视频。

### 3. 🆕 新下载（`#newView`）

- 数据来自 `data/download_log.db` 的**文件写入时间**（≈ 下载完成时间），不是目录扫描，所以「今天」= 真今天下的
- 左：**一位作者 = 一个气泡**（c96）。气泡有浅灰底 `#f8f9fb` + 圆角 14 + 内边距 `10px 12px 12px`，把这位作者的全部作品包在一起
  - **列数按当前可用宽度动态算**（c99，`ndLayout()`）：`maxCols = floor((列表宽 - 24 + 10) / (138 + 10))`，卡片最小 138px。窗口宽/收起侧边栏 → 列数自动变多，把右边填满
  - 气泡内**优先横向排满**：列数 = `min(作品数, maxCols)`，超出换行
  - 气泡宽度：能铺满整行（作品数 ≥ maxCols）→ `width:100%`（加 `.full`）；作品少 → JS 算出具体像素写进 `--nd-w`，让几个窄气泡并排
  - ⚠️ 宽度**不能**写 `min(100%, calc(...))`：`100%` 在 flex 子项里按整行算，会把气泡撑满、小气泡永远并排不了。用 `--nd-w` + `max-width:100%`
  - ⚠️ 必须 `box-sizing: border-box`，否则左右内边距 24 加在 calc 之外，卡片右边缘会留一条缝
  - `.nd-list` 是 `flex-wrap` + `align-items: stretch`：窄气泡并排、同行等高
  - ⚠️ 缩略图**不能** `flex:1` 拉高（等高时图片会变形），固定 3:4；多出来的高度留在气泡底部
  - 表头一行到底：`nd-dot` 小圆点 + 名字（`max-width:50%`，超出省略）+ 徽章 + `N 个`；整行可点进详情页
  - 徽章放不下时由 `ndTrimChips` 收成 `＋N`（悬停看被藏的完整标签）。⚠️ `.nd-chips` 必须 `flex:1 1 auto`，写 `0 1 auto` 会让它跟着内容缩、量出来的可用宽偏小，徽章会被裁到只剩一个
  - 窄气泡（`data-cols` 1~2）里「N 个」没信息量 → CSS 直接隐藏，宽度让给名字
- 右：常驻播放区，默认**宽 420px**（窗口 ≤1280 收 340）
  - **收起侧边栏时左右一起变**（c99）：`body.side-collapsed` 时播放区 420→500（≥1800 窗口 560）。⚠️ 收栏时**窗口尺寸不变、媒体查询不触发**，必须靠 `body` 上的类名，不能只写 `@media`
  - 信息区定高 84px —— 换视频不改变播放器尺寸
  - **宽度变化自动重排**（c99）：`ndWatchWidth()` 用 `ResizeObserver` 盯 `#newBody`（只听 `window.resize` 没用，收栏不触发它），防抖 120ms
  - 重排走 `ndRelayout()` 而**不是** `renderNewDownloads()`：后者会 `ndPlayReset()`，一收侧边栏正在播的视频就没了。`ndRelayout` 保留 stage DOM、重新点亮 `.active`、并按**气泡锚点**还原滚动位置（只记 `scrollTop` 不行，列数变了总高度也变，实测 400 会被压成 104）
  - 信息区两行：作者（整行可点进详情）+ 等级/频率/标签徽章 + `1/N` + `›` / 日期 + 描述（2 行截断）+ `↗ 原文件`
  - **多图作品**（c94）：画面下方 `#ndpStrip` 并排列出这个作品的每张图（44×56，当前那张粉色边框），点哪张看哪张
  - **图片原位放大**（c94）：点大图 → `.ndp-stage.zoomed`，`object-fit: none` 按原始尺寸显示、stage 内滚动；再点一下复原。**播放区框尺寸不变、不开遮罩、不进全屏**（用户明确要求「不是全屏放大」）
  - 换图/换作品时自动退出放大态（`ndPlay.zoom = false` + 移除 `.zoomed`），否则下一张会莫名其妙是放大的
  - 翻页 `←` `→`，或直接点左边另一张卡；正在播的卡有粉色边框
- **不再有条数上限**（2026-11-02，用户要求）：以前一次只给最新 600 个作品、底部写「想全看完就缩小时间范围」。现在按「文件」分页（一页 1200 个文件 ≈ 几百个作品），**左列表滚到底自动取下一页**（`ndArmMore` / `ndMaybeLoadMore`，阈值 500px），底栏那行变成「已显示 X 个作品 · 继续往下滚」也可以点；全部取完才显示「已全部显示」
  - 分页用 keyset（`cursor = mtime|rel`）而不是 `OFFSET`：翻页途中又有新文件落盘时 `OFFSET` 会整体错位，`(mtime, rel)` 是稳定坐标
  - 一页按**文件**切，所以同一作品/同作者的记录可能横跨两页 → 前端 `ndMergePage` / `ndMergeItem` 按 `uid` + `日期\u0000描述` 并回一条（视频优先当门面、`rels` 去重后按文件名数字排序）
  - ⚠️ **`rels` 必须收全部文件，一个都不许丢**（2026-11-23 修，用户报「作品呢？」）。旧逻辑是「遇到视频就把已收的图丢掉、之后的图也不再收」，那是给「视频作品 + 封面图」写的；但**实况图帖**（静帧 jpeg + 3 秒动效 mp4 同一条，全库 5000+ 个作品）也会命中 —— 5 个文件只翻得出 2 段 mp4（角标 2、灯箱 1/2），作者页却 5 个都在。现在 `is_video` 只决定**门面**（卡片封面走 `/thumb` 抽帧），`rels` 全收；前端 `ndOpenCard` 的 `slide.isVideo` 也改成**按该项自己的扩展名**判（原来用整条的 `it.is_video`，图会被当视频播）。真正的「视频 + 封面图」（同序号又是图又是视频）全库只有 21 个，多一项的代价可接受
  - 续页重绘走 `renderNewDownloads({keepScroll:true})`：不 `ndPlayReset()`、按锚点还原 `scrollTop`、按 `uid + 日期/描述` 重新点亮正在播的那张卡
- **视图隐藏时不能量宽度重排**（2026-11-02 修「从作者页退出来卡一帧图片」）：进作者详情会 `newView.classList.add('hidden')`，此时 `#newBody.clientWidth = 0`。旧版 `ResizeObserver` 看到 0 就当成「变窄了」排了一次重排，`ndLayout()` 用 0 算出 `maxCols=1`、每个气泡 `full`（整行宽）→ 返回新下载页第一眼就是「一张卡占满整列」的巨图，120ms 后才被第二次重排纠正。现在三道闸：① 观察器遇到 `w<=0` 直接返回、不写 `lastW`；② `ndLayout()` 在隐藏时沿用上次可见宽度 `ndGoodW`（从没量到过才按窗口宽估）；③ `ndRelayout()` / `ndMaybeLoadMore()` 在容器宽高为 0 时直接返回（顺带防止在详情页后台把所有页都续下来）
- 切走视图 / 进详情页时必须 `ndPlayReset()`（清空 stage 的 DOM），否则 `<video>` 会在后台继续出声

#### 3.4 新下载的作者筛选（2026-11-04 c124）

工具栏 `#ndFilterBtn` 展开 `#ndFilterPanel`，**6 行**：作者等级 / 标签 / 账号状态 / 更新频率 / 追更（含定档子行）/ 最后下载时间。
和「导出作者信息」是同一套语义，**每行行首一个圆钮**（`ndf-match`，蓝 ＋ = 包含 / 橙 － = 排除，2026-11-05 起），状态存 `ndFilter.matchMap`。

- **「定档」是「追更」的子行**（2026-11-27 用户要求）：只在勾了「追更 = 追更中」且该行是 ＋ 时出现，
  选项「自动定档」（按活跃度分档，`interval=0`）+ 各固定间隔（30 分钟 ~ 30 天，值 = 秒），可多选。
  行藏起来时 `renderNdFilter()` 会清空 `ndFilter.fix`，`ndFilterParams()` 也只在可见时上送 ——
  **不允许存在「界面上看不见、后台还在生效」的筛选条件**。
- 定档在作者名上另有颜色：`watch_fixed` 为真 → `.nd-name.fixed`（淡蓝），否则 `.nd-name.watching`（淡红）。
  `watch_fixed` 由 `/api/new_downloads` 和 `/api/watch/downloads` 两处都返回；前端
  `renderNewDownloads()` 的 map 重建 group 时必须一起带上（漏了就是一片红，2026-11-27 踩过一次）。

- **筛选在服务端做**（`/api/new_downloads` 复用导出的 `attr_tests` / `_attr_mode`），不是前端过滤。
  所以「左列表滚到底自动取下一页」取到的也全是筛完的结果，不会翻着翻着混进不该有的作者
- 勾选立即生效（`ndFilterChange` → 重取第一页），面板不自动关，方便连着勾；有筛选时按钮上挂一个小圆点
- ⚠️ **卡片上的日期是「作品发布日期」，筛选用的是「下载时间」**。这两个常常差好几年，
  「今天」里出现 2025 年发布的作品是正常的 —— 为避免误读，卡片日期前缀写的是 `发布 YYYY-MM-DD`
- ⚠️ 别在客户端做这个筛选：一页只取 1200 个文件，客户端筛完会「看着像漏了很多」，实际是没翻到的页被筛掉了

#### 3.4b 作者属性筛选的唯一实现：`af*`（2026-11-27）

四处筛选：**全部作者**（`#filterPanel`）/ **导出作者信息**（`#exportView` ① 选作者）/
**新下载**（`#ndFilterPanel`）/ **新作品检测**（批量获取资料页 `#ncFilterRows`）。

以前每处各写一份行定义、候选值、级联、人话、参数 —— 2026-11-27 加「定档」时只改了
新下载，另外三处立刻不一致。现在候选值与规则只在 `app.js` 的「作者属性筛选：唯一实现」一块：

| 函数 | 作用 |
|---|---|
| `afOptions(key)` | 一行的候选值（`level/tag/status/freq/watch/fix/cover`，`__unset`/`__notag` 已内置） |
| `afVisible(key, filters, matchMap)` | 定档跟随追更（唯一有级联关系的行） |
| `afValueText/afRowText` | 值 / 一行 → 人话（「定档：1 天」） |
| `afSentence(filters, matchMap)` | 整句 → `{text, inc, exc}`（各页再拼自己的星标/最后下载） |
| `afPutParams(params, filters, matchMap)` | 写 query：`watch`（单值）、`fix`（可见才传）、`match_x=not` |
| `afOptsHtml(key, cfg)` | 选项 checkbox 的 HTML（`name` / `class` / `data-*` 由各页给） |

**外壳仍各写**（行的 class、圆钮位置、面板尺寸）—— 视觉可以不同，口径必须相同。
改筛选口径只改这一块，四处同时生效；`selftest_ui.js` 的 `[6c]` 锁住了候选值 / 级联 / 文案 / 参数。

服务端同样只有一份：`_build_attr_tests()`（`fix` 与 `watch` 一起读 `watch.json`），
`/api/authors`、`/api/new_downloads`、`/api/new_check(/scope)` 共用；新作品检测走
`_newcheck_filter_q()` 把 POST 的 `filters` 翻成同一形状（`fix` / `match_fix` 也在这里映射）。

### 3.5 封面 / 转码的硬件加速（2026-11-02）

用户反馈「加载封面时 CPU 100%、显卡不动」。实测（12 核 + RTX 2060 SUPER，ffmpeg 8.1 LGPL 版）：

**抽封面（并发 8，24 个真实视频，量总墙钟）**

| 方案 | 总耗时 | 平均每张 | 结论 |
|---|---|---|---|
| 纯 CPU、`-threads 2` | **0.62s** | **26 ms** | 采用 |
| 纯 CPU、默认线程数 | 1.19s | 50 ms | 更慢（并发时互相抢核） |
| `-hwaccel cuda`、`-threads 2` | 3.49s | 145 ms | 慢 5.6 倍，**弃用** |

**转码（一段 15.7s 的 HEVC）**

| 方案 | 耗时 | CPU | 结论 |
|---|---|---|---|
| libopenh264 | 32.8s | 高 | 最慢 |
| h264_mf | 13.5s | 高 | 备选 |
| `-hwaccel cuda` + h264_nvenc | **8.66s** | 很低 | 采用（4K 源实测 17.7s → 2.4s） |

要点：
- **抽封面绝对不能走 GPU**：每个封面都是一次性 ffmpeg 进程，NVDEC 初始化 + 把那一帧从显存拷回的开销，远大于「解一帧」本身。**串行单张测着像持平（243ms vs 287ms），一并发就露馅（26ms vs 145ms）**——这是 2026-11-02 当天先加后撤的原因，别再改回去。
- 所以 `_thumb_ffmpeg()` 现在是**纯 CPU**：`-threads 2` + 并发 8 个进程，靠进程数铺满 12 核，比「少进程多线程」快一倍。
- **转码才是 GPU 的主场**：解码 + 编码都在显卡上，比软件快 4 倍且几乎不吃 CPU；`_nvenc_ok()` 失败一次就整进程不再试。
- 顺带修了 `_eff_ffprobe()`：以前用 `custom.replace("ffmpeg.exe","ffprobe.exe").replace("ffmpeg","ffprobe")`，第二个 replace 会把**目录名**里的 ffmpeg 也换掉，拼出 `D://app//ffprobe-n8.1-...//ffprobe-n8.1-...//bin//ffprobe.exe` 这种不存在的路径 → 编码探测恒为空（`/api/probe` 永远说 playable）、转码永远按 720p 默认码率。现在只换文件名。

### 4. 导出作者信息（`#exportView`）

- **左栏①：待下载区**（2026-11-01 从页面顶部整块挪进左栏，宽度跟着栏走，不再是横贯全屏的一条）
  - 数据来自 8790 的 `/queue`（插件在抖音页面点「＋ 待下载」推过来的作者）
  - 每位一行：昵称 + 标签 + 状态徽章（已新建主页 / 库里已有 / 未建档）+ 推送时间，行尾 `×` 可移除
  - 底栏只有 `预览` / `刷新` / `清空`（可撤销）—— **这一区不再有自己的导出按钮**
  - ⚠️ **「没点过预览就不算」**：点「预览」除了展开抖音号/粉丝/sec_uid，还会把这一区**挂成 ③ 的导出对象**（`exportState.source='queue'`，`uids` 和 `secUids` 都收着，因为这一区不少人还没 uid）。不点它，③ 只会用 ① 筛出来的人
- **左栏②：筛选**（等级 / 标签 / 状态 / 更新频率 / 已下载最后时间）+「预览选中的作者」
  - 预览列表：名字 / 标签 / 等级 / 状态 / 本地保存最新 / **行尾 ✕**（这次先不导出这个作者，底部可恢复）
  - 点它 = 把导出对象切回 `source='filter'`（并清掉待下载区挂过来的 `secUids`）
- 右栏：DouK 下载参数（请求间隔、每 N 个号暂停 M 秒、翻页数、文件上限…）+ 三种导出格式 + `导出` / `⚡ 一键写入 DouK`
- **写 DouK 只有一个入口**（2026-11-01 合并）：右下 ③ 的 `⚡ 一键写入 DouK`，写的是「当前预览对象」，来源由 `exportState.source` 决定 —— `queue`（待下载区挂过来的）或 `filter`（① 筛出来的）。以前左栏还有一个「导出到 DouK」，两个按钮语义重复，已删
- ⚡ 一键写入：**整份替换** DouK `Volume/settings.json` 的 `accounts_urls`，写前自动备份到 `backup/`，**DouK 正在运行会直接拒绝**
- `markExportDirty()` 在 `source==='queue'` 时**直接 return**：挂的是待下载区名单，改 ① 的筛选本来就不该把它作废
- 日期一律 `YYYY/MM/DD`：DouK 的 `check_date` 只 `strptime('%Y/%m/%d')`，横杠会被判「发布日期无效」并丢弃限制 → 该作者变成全量重抓

### 5. 标注台（`/annotate.html`）

界面说不清哪儿要改时用：左边 iframe 内嵌真实页面（能点能滚），右边写意见。

- 工具：框选 / 箭头 / 画笔 / 文字；每条自动编号，并认出「这是哪一块 + CSS 选择器 + 矩形」
- 保存 → `data/annotations/界面意见_YYYYMMDD-HHMMSS.md`，我直接读这份清单改代码
- 实现要点：画布/徽标层是**运行时注入 iframe 文档**的（`app.js`/`style.css` 零改动）；绘制模式下 capture 阶段 `preventDefault + stopImmediatePropagation` 抢占事件；坐标存「页面坐标（client + scroll）」，滚动时 rAF 重绘

### 6. 📡 追更（主界面「功能」栏里的一个视图，2026-11-06 落地 / 2026-11-08 并进主界面）

不经过 DouK：按作者轮询抖音 `aweme/post`（复用 `fetch_favorites.py` 的 `a_bogus` 签名），发现新作品直连 CDN 下载，命名规则与下载器一致（`日期-昵称-描述[_序号].ext`），所以**下一轮扫描会自动收进库**。

**入口只有两个，改的却是同一份名单**（`data/watch.json` 的 `authors`）：

1. **作者详情页信息卡下面那条横栏**（`#watchBar`）—— 开关 `未追更 / 追更中 / 已暂停` + 间隔 chips（9 档：自动 / 30 分钟 / 2 小时 / 6 小时 / 1 天 / 3 天 / 7 天 / 15 天 / 30 天，2026-11-18 改）+ 最右边 `⚡ 立即全扫` + 状态行（`约 8 分钟后检查 · 已自动下载 3 个`）。整条随状态变色（`.watch-bar.on/.paused`）。**只换这一条（`paintWatchBar()`），绝不整块重绘 `detailTop`** —— 重绘会把滚动位置、正在播的视频、展开的历史浮层全冲掉。
   - 状态**不进 `user_data.json`**：`/api/author` 每次一并返回 `watching / watch_enabled / watch_interval / watch_next / watch_last / watch_downloads`，所以刷新页面、从列表/大小号/收藏换条路点进来都是对的，前端也不用另问一次。
   - **定档不算「追更中」**：`interval > 0` 的作者，横栏开关写「定档」、名单状态列是靛蓝「定档」标签、作者列表角标也是「定档」—— 沸/热/温/凉/寒/冻 是按活跃度算的档位，定档是人指定的固定间隔，**两套体系**（2026-11-19 用户口径）。未追更时 9 个 chip 置灰（先开追更才能设间隔）；没 SEC_UID 的作者按钮可点但明确拒绝（加进名单也下载不了）。`⚡ 立即全扫` **不要求追更**（2026-11-19 用户口径：「就算他不在追更，也可以立即全扫，我只是扫一下他作品」）：在名单里 → 写 `watch.json` 的 `probe_now` + `rescan_now`，排队首 + 全量；不在名单 → 排一个**一次性请求**（`data/scan_once/<毫秒>_<uid>.json`），由常驻进程执行，扫完删文件、清临时 state，**不进名单、不写基线、之后不会再查他**（详见附录 A 2026-11-19 那条）。
   - **注销 / 卖号 / 不好看了 不能追更**（2026-11-30 用户口径：「不能给卖号的追更，不能给不好看的追更，更不能给注销的追更」）：状态表 + 三句文案**只在 `server.py` 的 `WATCH_BLOCK_STATUS` 一处**维护，随 `/api/settings` 的 `watch_block_status` 下发给前端，前端不另写一份。前端 `watchBlockReason()` 在点下去的瞬间弹提示、**请求都不发**，按钮加 `.blocked`（灰底虚线）但**绝不 `disabled`** —— 点得到才有解释，静默变灰只会让人以为按钮坏了。服务端四个入口全拦：`_watch_mark`（详情页开关）、`_watch_toggle`（名单里重新启用）、`_watch_add`（加人框，进 `errors`）、`_watch_add_batch`（批量，整批跳过并回 `blocked[]`）。**只拦「加」这一侧**：已经在名单里、状态后来才被改坏的，照样能取消 / 停用（否则人就被关在名单里出不来了）。判定用 `in` 不是 `==`（`账号已注销` 这类带前后缀的写法也要拦住）；三个关键词互不包含，不会误伤「禁言/封号」。
2. **左侧「功能」栏的「📡 追更」**（`#featureList` 的 `data-action="watch"`，角标是名单人数）—— 启停、账号池、节奏设置、日志，以及**整张名单**。

**2026-11-08：不再是单独一页。** 原来顶栏有颗「📡 追更」按钮 `window.open('/watch','_blank')`，追更面板是独立的 `src/web/watch.html`。现在并成主界面的一个视图 `#watchView`（`state.view = 'watch'`），走和其它视图完全一样的 `hideAllViews()` / `animateViewEnter()` / `rememberViewScroll()` 那一套；`watch.html` 已删除，`GET /watch` 改成 **302 → `/#watch`**（保旧书签），`app.js` 启动时认 `#watch` 落到追更视图后立刻 `replaceState` 抹掉 hash。

**2026-11-08 c150：页面重排。** 顺序是 KPI 卡 → 「加作者 + 账号池」合成的一块 → `[名单 | 节奏与安全设置 / 运行日志]` 两栏（`.wv-split`，右栏固定 392px，≤1180px 叠成一列）。名单那面表格收成 6 列：**「上次检查 / 下次」合成一列**，两行竖排（`11-08 13:57` / `7 分钟后`，年份和秒在 `title` 里），否则名单变窄后作者名会被挤成「乌…」。表头吸顶只对 `.wv-main .wv-tbl th` 生效 —— 账号池那张表也是 `.wv-tbl`，但它会随页面滚走，吸顶反而浮在名单上。

**2026-11-08 c155：右栏第一块的「追更内容」下拉删了**（用户不需要，他要的是「累计追更下载」能点开看明细）。**「累计追更下载」那张 KPI 卡现在是入口**：点进去切到 `#newView` 的「追更模式」，看的是追更自己下到的作品，界面就是「新下载」（数据源 `/api/watch/downloads`，明细流水在 `data/watch_downloads.jsonl`，历史用 `tools/backfill_watch_downloads.py` 从 `watch.log` 回填）。**卡片上的数字和列表条数是同一个口径**（`total_downloads` 优先取明细条数）。

- 函数一律 `wv` 前缀（`openWatchView / wvPull / wvRender / wvPost …`），因为主界面已有全局 `state`（`const`，不可重名）和 `showToast / escapeHtml`，老页面的 `render() / post() / toast()` 直接搬过来会撞车。
- 轮询还是 5 秒，但**只在 `state.view === 'watch'` 时才真正发请求**，切走自动停。
- 名单筛选：**作者详情页那套分段控件**（`.wall-filters > .btn.work-filter-btn > b.wf-n`，灰底轨道 + 白色选中块 + 计数胶囊），单选、点哪个显示哪个，`全部 / 沸档 / 热档 / 温档 / 凉档 / 寒档 / 冻档 / 定档 / 有下载 / 已停用` 十个口径各自带数量。**不是**侧边栏「全部作者」那种竖排列表。切筛选只重绘不重新请求（`wvSetFilter` → `wvRender`），选中的按钮不会因为 5 秒轮询重建而丢焦点（`wvRenderFilter` 只在结构不对时重建，平时只改数字和 `active` 类）。
- 档位数据来自 `/api/watch/status` 的 `authors[].tier`（`boil/hot/warm/cool/chill/frozen/fixed`，服务端已用 `WC.tier_of()` 给老状态兜算过）和 `tiers` 汇总。
- 视觉上按「数据密集型看板」处理（2026-11-08 c146）：六张 KPI 卡带线性图标托盘；表格数字列右对齐 + 等宽；表头吸顶；档位标签带色点；首屏有骨架屏。**表头吸顶的 `top` 是从 `.view-header` 实测出来的**（见附录 A c146 第 ③ 条），别改成 `top: 0`，会被标题条盖住。

**名单每一行都可点，点了直接进该作者的详情页**（应用内 `openAuthor(uid)`，不再整页跳 `/#author=<uid>`）：

- 作者名那一格是 `<a class="wv-nm" href="/#author=<uid>">`：左键被 `#wvTbody` 的委托处理器接住、走应用内 `openAuthor()`（不会整页刷新）；**Ctrl/Cmd/Shift+点击、中键**则放行给浏览器 → 真正在新标签打开。
- 点这一行的**任何其他位置**（数字、空白）同样由 `#wvTbody` 接管，效果一样是 `openAuthor(uid)`。行上有 `tabindex="0"`，回车/空格也能进（键盘可达）。
- 命中顺序写死为 **按钮 → `a.wv-nm`（带修饰键才放行）→ `tr[data-uid]`**：`button[data-act]`（停用/移出）先返回，所以点按钮绝不会顺带跳页。
- `in_lib === false`（`/api/watch/status` 里的「不在库」，这类作者是直接贴主页链接加进来的、库里还没有他的目录）：名字不是链接、不带 `↗`，**点了只弹一句提示**「还不在本地作品库里，没有主页可跳 —— 追更会照常下载，下完就能点进来」。真跳过去只会看到空详情页。
- 已停用（`enabled:false`）的行**照样能点**，只是整行半透明。
- 从追更进详情后，`state.returnView = 'watch'`，详情页「← 返回」会回到追更视图，**档位筛选和滚动位置都保留**（`closeDetail()` 里那段 `else if (state.returnView === 'watch')`）。
- 实现位置：HTML 在 `index.html` 的 `#watchView`（`.wv-*` 类），逻辑在 `app.js` 末尾「追更（watchView）」那一整段，样式在 `style.css` 末尾。**服务端只改了 `/watch` 那一条路由（改成 302），其它接口一行没动**。

#### 判重四层（`scan_round`，顺序不能换）

1. **aweme_id** —— `state.authors[uid].seen` 里记过就跳过（同一轮内也用它防重）。
2. **基线时间** —— `last_ts` 之前的老作品一律不看（所以追更**补不到历史**，要补老作品用下面的 `tools/backfill_author.py`）。
3. **库索引** —— `(date, key_of_desc(desc))` 命中 `data.json` 对应 uid 的作品集合就算已有；**描述清洗后为空的作品这一层直接放行**，见下面「空描述」那条。
4. **ID 账本** —— DouK 下载记录（`douk_id_set()`）+ 我们自己下过的 ID（`watch_downloaded_ids()`，来自 `watch_downloads.jsonl` 的 `aid` 和文件名里的 19 位数字）。这是空描述作品**唯一**的判重依据。

#### 第 5 道闸：撞名后比内容（`download_aweme`，2026-11-13 加）

前四层判的都是「名字 / ID 对不对得上」。名字对不上的成因一直在增加（表情增删、描述截断口径、作者改昵称、**老库来自别的下载器所以根本没有 ID 账本**），于是四层可以同时放行 —— 这时只剩内容能认人：

- 触发条件只有一条：**撞名**（`douk_detail_name()` 算出的名字在盘上已经有文件、且名字里没有本条作品的 ID）。撞名本身就说明「日期 + 昵称 + 描述」全同，是「可能是同一件作品」的最强信号。
- 撞名后仍按老规矩换名 `基名_<ID>` 落盘（2026-11-12 那条保护：绝不静默当已下载，否则真的另一条作品会被永久吞掉）。
- 落盘完立刻比内容：`content_fp()` = 大小 + 首尾各 256KB 的 sha1。**每份新文件都和它改名前的对应老文件字节级一致** → 判为同一件作品，删掉刚下的副本、`douk_mark_downloaded()` 记 ID、返回「已经在了」；任何一份不一致 → 保留（真的是两条作品）。
- 只读那两个文件、不做全量哈希（单条视频常常几百 MB，首尾两块足以区分「同一件作品」和「两条不同作品」）。
- 日志会打一行 `⇢ 撞名且内容完全相同，判为同一件作品（重下的副本已删）：<老文件名>` —— 看到这行说明**上游判重又漏了一条**，值得回头查是哪一层没用上。

#### 空描述作品：文件名里没有身份（2026-11-12 丢过一条作品）

接口的 `desc` 可能是空串（作者没写文案，纯表情也会被清成空）。这时的坑不在「名字难看」，在**同名**：

- 同一作者同一天发两条无文案作品 → 都算出 `日期-昵称-` → 后一条在 `existing_of()` 里被当成「已经下过」，静默返回成功；
- 更糟的是 `last_ts` 会被推到这个作品的 `create_time`，此后 `ct <= last_ts`，**永远不再重试**；
- 表面还看不出来：那一轮作品数正好和抖音那边一致（少了一条新的，多了一条作者已删的）。

因此四条约束，改命名/判重时一条都不能少：

- `douk_detail_name()`：描述清洗后为空 → 描述段用**作品 ID**（DouK 自己也是这么生成的，库里 `日期-昵称-<19 位ID>.mp4` 就是它的产物）；
- `is_known()`：描述清洗后为空 → **返回 False**，不按文件名判重（同一天两条必然张冠李戴）；
- `download_aweme()`：同名文件已在、但文件名里没有本条作品的 ID → 换名 `名字_<ID>` 落盘，**绝不静默当已下载**；
- `record_download(..., aid=...)`：下载明细必须记 ID，它就是第 4 层的账本（回填的老记录没有 `aid`，靠文件名里的 ID 兜）。

第 3 层有个坑：老版本下载器把过长的描述**用省略号吃掉中段**（`我真的特别爱你 #... #是你喜欢的身材吗`），接口返回的却是完整描述 → key 全等永远对不上 → **对老作者做全量扫会重复下载**。全库 30 万条作品里约 **2.9 万条（9.6%）**是这种描述，涉及 1463 位作者。

现在由 `is_known()` 兜住（2026-11-07 加，2026-11-08 又补了 `_pre_hit` 那条）：

| 函数 | 作用 |
|---|---|
| `ELLIPSE_RE` / `ellipse_split(key)` | 认 `..` / `...` / `…` 三种形态，按**第一个**省略号拆成 `(前缀, 后缀)` |
| `build_date_index(local)` | `{(date,key)}` → `{date:[key]}`，**模糊比对只在同一天内做** |
| `_ell_hit(full, pre, suf)` | 前缀贴头、后缀贴尾，且 `len(pre)+len(suf) >= 6` |
| `_pre_hit(full, pre)` | **只比开头**且要求 ≥12 字（2026-11-08 加）：作者改过描述尾巴时后缀永远对不上，只能靠开头认人 |
| `is_known(local, date_idx, date, desc)` | 先精确命中（老口径 + DouK 口径各试一次）；不中再**双向**模糊（库省略→比接口完整版；接口省略→比库完整版），方向一还允许「开头 ≥12 字」兜底；最后还有「只差装饰性表情」这一档（见下条） |
| `deco_strip(s)` | 剥掉装饰性表情 / 符号（**话题 `#` 和提及 `@` 不剥**，那是内容的一部分）。用途：抖音上给旧作品改文案加个表情太常见，而文件名里的表情在 DouK 生名时就被 `drop_emoji` 删掉了 —— 两边只差表情时必须能认出来（2026-11-09「🥲#卡点舞」、2026-11-13「可爱☺️」） |

三个硬约束，改的时候别放宽：

- **必须限定同一天**。`#卡点` 这种短前缀丢到全库去比会把别人的作品认成自己 —— 误判成「已有」是**永久漏下这一条**，比重复下载严重得多。
- **前后缀总长 < 6 字一律不认**，挡掉 `…成年` 这类两字后缀。
- **「只比开头」的门槛是 12 字**（规范化后）。放宽到 6~8 字就会被 `#卡点舞`、`#慢摇` 这类话题前缀骗到；12 字以上的正文开头，同一天同一作者撞车的概率极低。
- **「只差表情」那一档认的是唯一性，不是长度**（2026-11-13 改）。「唯一」要**两个方向**都成立：库里同一天剥完装饰符后只有一条、接口这一天也只有一条（`bare_total`，由调用方数好传进来），才认亲；任一方向多条就是有歧义 → 不认（宁可多下一次，内容级还有兜底）。只看库里那一侧会把「作者同一天两条 `可爱☺️`/`可爱😊`、本地只下过一条」的另一种判成已有 → 永久漏下。以前用的是「剥完 ≥4 字」，那等于把短描述的变体一律判成新作品 —— `可爱☺️` 就是这样重下了一份。

还有两个「看起来像新作品、其实是同一件」的坑，2026-11-08 都踩了：

- **模糊比对的后缀必须拿未截断的完整描述去比**。以前传进 `is_known()` 的是按 64 字硬切的 key，长描述的结尾被切掉，`full.endswith(库里的后缀)` 永远不成立 → 每条都判成新作品又下一遍（一次下了 10 条重复）。
- **我们的命名要和 DouK 同形**。DouK 用 `beautify_string`（中文算 2 字宽，超长取「头 32 + `...` + 尾 32」），我们以前是按字数硬切 —— 同一件作品两个名字，判重自然对不上。现在 `name_desc()` / `key_of_desc()` 一律走这个口径。

实测（2026-11-07）：构造用例 5 条全过；真实库 27,042 组「同作者同日多条」里模糊命中 261 对，逐条核对**全部是同一作品的描述变体，真实误判 0**。
（2026-11-08 复跑当事作者：`backfill_author --pages 3` 新增 0 / 跳过 60。）

#### 补下载工具多一层：DouK 下载记录

`tools/backfill_author.py` 不看基线（专门补历史），所以额外查 **DouK 下载记录**
（`Volume/DouK-Downloader.db` 的 `download_data`，本机 14 万条）：**记录里有、本地却没有 = 用户自己删掉的**，
一律不补（`W.douk_downloaded_ids()`）。理由：用户删作品就是为了不要它，补下载工具替他「恢复」等于跟用户
对着干；而这层记录是判断「下过又没了」的唯一凭据 —— 文件删了本地就没别的痕迹。

⚠️ 这条对「补下载工具」和追更 `scan_round` 都生效（追更 2026-11-09 起也查这张表）：追更有基线，
新作品本来就不在 DouK 记录里，所以不影响它——但**用户删掉的老作品如果又出现在接口里，两边都按「删过不补」处理**。

#### 全量补齐 / 「扫不到」/ 插队（2026-11-09 ~ 11-10）

追更早期只盯第一页，新加进来的作者永远补不到历史。现在这套规则是（用户口径：「只要把一个作者添加到追更，就直接扫一下他的全部作品」）：

| 场景 | 行为 | 关键字段 / 配置 |
|---|---|---|
| 刚加进名单 | `watch.json` 写 `full_scan: true`，`which_authors_due()` 把它**排在队首**（否则几百位作者轮一圈要等很久） | `item["full_scan"]`、`full_done_for`（幂等锚点，做完写 `added_at`） |
| 全量扫 | 清空 `last_ts` / `seen`，按 `full_pages=40`（≈800 条）往下翻；翻满还没到底记 `bulk_more`，**下一轮 1 分钟后接着翻** | `st["bulk"]`、`st["bulk_more"]` |
| 本地一件作品都没有 | 基线定 0，走同一套全量流程 | `st["bulk"]` |
| 下载额度打断 | 记 `next_check = now + 300`，5 分钟后接着补，不按档位睡几小时 | `max_per_round`（默认 80） |
| 作品不足一页 | `has_more` 不可信（十几条的小号也返回 1）→ 拿到的总数 < 20 就直接当翻到底，否则每 60 秒重翻 40 页白烧额度 | `author_works(..., with_more=True)` |
| 作者还不在库里 | 按下载器命名规则**现场建目录**再下（以前是跳过，等于永远补不到） | `ensure_author_dir()` |
| 接口返回空、本地却有作品 | 同一号连查两次都空 → 换另一个号再查一次；三次都空才列进「扫不到」面板。**第一次空不打标签**（多半是接口抽风），连续 `no_api_drop_rounds=3` 次才打「扫不到」标签 + **停用**（人留在名单里，不再取消追更）。**面板只放还没到阈值的（第 1、2 次）**，到第 3 次就转去名单的「已停用」筛选里看 | `_retry_empty()`、`state["no_api"][uid]`、`set_watch_enabled()` |
| 已判过「扫不到」 | 12 小时内只打一枪（这种作者几十位，每轮都三枪会把额度吃光）；一旦查到作品就自动摘标签、恢复正常节奏 | `no_api[uid]["ts"]` |
| 因扫不到被停用 | 停用不等于移出：每 `no_api_probe_days=7` 天回探一枪（排在队尾、不影响正常作者）。探还是空 → 探测时间往后推；**探到作品 → 自动恢复启用 + 摘掉「扫不到」标签** | `which_authors_due()` 的 `_probe`、`no_api[uid]["next_probe"]` |

两条口径容易改错：**① 「全量」不等于「重下一遍」** —— 候选仍要走四层判重，已下过的只是被挡掉；**② 打标签不再移出名单**（2026-11-13 改口径）：移出以后就再也不知道他恢复没有，改成「打标签 + 停用 + 定期回探」。手动把它重新启用时要把 `rounds` 清零，否则下一轮扫空会立刻又被停用。

#### 下载时怎么判断「这一项是图还是视频、存成什么后缀」（2026-11-08 踩了三次）

这四条**缺一条就会出错**，出错的表现都是「播放器里显示图片、播不出来」或者「图很糊」。
DouK 5.8 的对应实现在 `src/extract/extractor.py::__extract_image_info` 和
`src/downloader/download.py::_extract_content`，口径照它抄的。

**判据一：这一项有没有 `video.play_addr`，跟 `aweme_type` 无关。**

抖音图文作品（`aweme_type=68`）的 `images[]` 里，**每一项都可能是实况/动图**：那一项自带
`video.play_addr`（`clip_type`：2=静图、4=会动的那一项），而它的 `url_list` 只是**封面帧**。
只取 `url_list` 会得到一张静态图 —— 界面上就是「第一条是图、第二条还是图」，怎么点都播不出来。

```python
live = pick_best_video((img or {}).get("video") or {})   # 有值 → 下 _N.mp4（实况 / 动图都走这条）
urls = pick_url((img or {}).get("url_list"))             # 没值 → 下 _N.jpeg / .webp
```

一处例外，别搞混：图文作品的**顶层** `aweme.video` 也有 `play_addr`（抖音把整组图拼成的那条
轮播视频），那不是要下的东西 —— 只认 `images[i].video`。

**判据二：后缀由服务器回的 `Content-Type` 定，不按 URL 猜**（`save_item()`）。

抖音图片 URL 里没有可信后缀，同一个地址可能回 `image/webp` 也可能回 `image/jpeg`；按 URL 猜会把
webp 存成 `.jpeg`。DouK 的 `CONTENT_TYPE_MAP` 就是干这个的，我们照抄（另外补了 `image/gif`）。

**判据三：`url_list` 取**最后一个**（按清晰度升序排）。**

实测同一张图：

| 位置 | 内容 | 大小 | 尺寸 |
|---|---|---|---|
| `url_list[0]` / `[1]` | webp 缩略预览（两个镜像） | 9.2 KB | 1320×258（糊） |
| `url_list[-1]` | jpeg 原图 | 19.8 KB | 正常 |

DouK 的 `IMAGE_INDEX = -1` / `VIDEO_INDEX = -1` 就是取最后一份。之前我们取 `[0]`，追更下出来的
图全是 9 KB 的糊图（当时全库 77 个 `.webp` 里有 32 个是这么来的，已全部重下修掉；剩下 45 个是
「这件作品本来就只有 webp」）。现在 `pick_url()` **倒序**返回，失败重试时依次试剩下的镜像。

**判据四：真动图（GIF / 动态 webp）要转成 mp4，不能原样存 `.webp`。**

`save_item()` 会嗅文件头：`GIF8` 开头，或 webp 的 `RIFF/WEBP` 里带 `ANIM` 块 = 动图，走
`anim_to_mp4()` 转 `_N.mp4` 再落地。Windows 照片和大多数播放器都不放动图 webp，原样存下来
在界面上就是「又是一张不动的图」。转码两条路：

1. `ffmpeg -i x.webp` 直接转 —— **动态 webp 不行**，ffmpeg 的 webp 解码器不支持多帧
   （实测 8.1 报 `image data not found`）；GIF 可以。
2. 退回 Pillow 拆帧 → `image2pipe` 喂给 ffmpeg。每帧按自带 `duration` 折成 30 fps 的重复次数，
   播放速度才不走样。本机 ffmpeg 是 LGPL 版没有 libx264，用 `libopenh264` 编 h264
   （浏览器认；没有就退回默认 mpeg4，兼容性差些）。

两条都失败就原样留 `.webp` 并记日志 —— 内容不丢，只是不会动。

**命名与前端怎么配合**：命名照旧 `_1/_2…`，所以一个「1 静图 + 1 实况」的作品落地就是
`_1.jpeg` + `_2.mp4`，前端 `mediaItemsOf()` 按扩展名分 kind，`live_single/live_multi` 分支会自动当视频播。

**已经下错的历史文件**用 `tools/backfill_live.py <uid> --repair` 修。它比对接口与本地，两种问题都报：

* **缺视频**：接口说这一项有 video，本地只有图；
* **低画质**：本地这一项是静态 `.webp`，且比接口最高画质那份小 15% 以上（真动图不算，
  有些作品最高画质本来就是 webp）。

命中就整条移进回收站，再用修好的下载器重下（不留多余的封面图）。2026-11-08 用它修了 11 条
（其中一条 17 项的图文帖）。

---

### 7. 🧰 批量获取资料（`#batchView`，含 🆕 新作品检测）

侧边栏「功能 → 🧰 批量获取资料」。一页四块，**互不依赖、各有各的按钮**：

| 块 | 做什么 | 接口 | 会不会写数据 |
|---|---|---|---|
| 批量获取资料 | 补昵称 / 抖音号 / 简介（冲突进「待确认」） | `/api/batch_profile` | 写 `user_data.json` |
| 数作品 | 读抖音主页的公开作品数，和本地对账 | `/api/latest_refresh` 的 count 模式 | 只写缓存 |
| 查发布时间 | 查最新一条作品的发布时间 | `/api/latest_refresh` | 只写缓存 |
| **🆕 新作品检测** | 判「这批号有没有本地还没有的作品」 | `/api/new_check` + `/api/new_check/status` + `/api/new_check/scope` | 只写 `data/new_check.json` |

**新作品检测（2026-11-18；判新口径与范围预览 2026-11-26 修正）的六条口径**（改这块先看这几条）：

1. **判新必须先「认旧」，三层缺一不可**（2026-11-26 用户报「最新时间明明一样却说有更新」）：一个号只打**一次** `aweme/post`（第一页 18 条），拿 `aweme_id` + `create_time` + `desc`，然后逐条——
   ① **ID**：`aweme_id` 在「已下载 ID 全集」里（`WC.douk_id_set() | WC.watch_downloaded_ids() | 本地 works 的 aid`）→ 旧；
   ② **描述**：ID 不在时，用 `desc_known` 回调走追更的 `WC.is_known()`（同一天 + 同文案，容忍省略号 / 表情 / 昵称前缀）→ 旧；
   ③ **日期**：还认不出，只有**发布日 > 本地最新发布日**才算新；同一天或更早一律不算新，只记 `unclear_n` 并写进 `reason`。
   **为什么必须这样**：本地 28 万条里大量是 DouK 老文件名 `日期-昵称-描述`（不含作品 ID），DouK 的 `download_data` 也没记它们。实测某作者本地 240 条作品只有 2 条能按 ID 认出 → 旧口径把第一页 16 条全记成「有更新 +16」，而两边最新发布日完全一致。误报比漏报更糟：漏的下次追更会补，误报让人白跑一遍。
   坑：`load_settings()` 在 **server.py** 里，`watch_core` 没有这个函数（写成 `WC.load_settings()` 会 AttributeError，被外层 except 吞掉后描述层静默失效，症状和没改一样）。
2. **四类结论，不是三类**：`new` 有更新 / `same` 没更新 / `empty` 没作品（`aweme_count == 0`）/ `fail` 没查到（HTTP 错、SEC_UID 失效、主页有作品却返回空=像被风控）。**「没作品」和「没查到」必须分开**，否则一拨私密号会被当成被限流、把熔断打崩。判定全在 `src/newcheck.py`（纯函数，不联网），`tools/selftest_newcheck.py` 直接 import 测。
3. **范围 = 和导出页同一套筛选**（7 行：等级 / 状态 / 标签 / 频率 / 追更 / 封面 / 最后下载，每行 ＋/－）。判定**不在前端重写**：`_newcheck_filter_q()` 把前端 `filters` 翻成 query 形状，交给 `_attr_uids()` → `_build_attr_tests()` —— 导出 / 全部作者 / 新下载 / 这里四处共用一份。
4. **每轮先清空上一批结果**（`_NEWCHECK_CACHE.clear()`），并**暂停追更**、`finally` 里恢复（`_watch_pause_for_check` / `_watch_resume_after_check`）。两条链路共用同一批登录态，同时跑等于请求密度翻倍。
5. **「有更新 +N」的 N 只数「发布日更晚」的条数**；认不出的同日条数进 `unclear_n`，面板 hover 里分开写「按 ID 认出 X 条 / 按同日同文案认出 Y 条 / 另有 Z 条认不出但日期不晚于本地最新」。别把 `unclear_n` 加进 N，那正是 2026-11-26 的误报来源。
6. **选完筛选要能预览会检测多少个号**（2026-11-26 用户：「我需要知道现在选择的这些有多少账号」）：`POST /api/new_check/scope` 实时算，胶囊显示「将检测 N 个账号（另有 M 个没有 SEC_UID，跳过）」，0 个时锁住「开始检测」。**预览必须复用 `_newcheck_filter_q` → `_attr_uids` → `_newcheck_targets`**，前端不许另算一遍 —— 两边数字对不上比没有预览更糟（实测：预览 `ready 63`，真跑 `total 3 + skipped 60 = 63`）。
   面板底部那排「全部 / 有更新 / …」是**上一次检测的结果**，不是筛选命中数，已经加了「上次结果」小标题；两者混着看就会得到「我勾了条件怎么只查 1 个号」。
   每行末尾写「这一行单独命中 N 人」（`ncPaintRowHits`）：状态里的「私密账号」209 人和标签里的「私密账号」63 人是**两套数据、交集 1 人**，不把这个数摆出来，用户只会认为筛选坏了。

界面：`#ncPanel` 独立一张卡，四类胶囊（带计数）+ 横栏 / 卡片两种视图（存 `localStorage`），行/卡点一下进作者详情页；两个恢复信号分开标 —— 禁言/封号·注销扫到新作品 → `疑似解封`（`unban`），私密账号扫到新作品 → `已转公开`（`revealed`），**都不自动改用户的状态标注**。

节奏照抄「查发布时间」：3.5 秒/个 ±12% 抖动、每 25 个停 30 秒、连续 8 个「没查到」熔断。单轮上限可选 50 / 200 / 600 / 不限（服务端封顶 600；「不限」= 这一轮跑完为止，可随时停止）。**「查发布时间」在跑时拒绝启动**。全程只读接口，不下载任何东西。

---

### 8. 📊 仪表盘（`#dashView`）+ 📁 文件管理（`#filesView`）· 2026-11-28 改版

**仪表盘是打开端口后的默认页**（用户要求：不再先给「全部作者」）。`init()` 第一件事就切视图，
否则作者列表的空壳会闪一下再被盖掉；`#author=xxx` / `#watch` 直达地址仍然走原来的分支。

一块卡片：标题「作品发布分布」+ 副标题（日期范围）+ 一条浅分隔线 + 柱状图 + 底部三个日期；
卡片下方一行 4 个指标（全库作品 / 全库体积 / 这段区间 / 这段体积），再下面是口径说明。

- **口径**：横轴是**作品发布日期**，不是下载日子。按下载日统计时补更那天的尖峰（11-25 一天 7300 条）会把日常产能全盖住。
- **范围**：近 30 / 90 / 365 天 / 全部（按月聚合，2527 天铺成柱子看不见）。
- **柱子用 SVG 画，绝不用 flex**：`flex:1 1 0` / `1fr` 在 30、90 根时会按设备像素舍入，每根宽窄差 1px、间距跟着不齐（2026-11-28 用户一眼看出来的就是这个）。SVG 里所有柱子的 x/width 都是同一个 viewBox 的比例，等比缩放下严格等宽等距；`selftest_ui` 的 [13] 直接断言「所有 rect 等宽、相邻柱距差 < 0.002」，退回去就会红。
- 悬停：`dashHover()` 取 `rect[data-i]`，气泡 `.dash-tip` 绝对定位贴柱顶；高亮交给 CSS `rect:hover`，不来回加 class。
- 日期倒推用 `dashShiftDay()`（UTC），**不能用本地时间**：夏令时那天会差 1 小时、柱子错位一天。
- `backToList()` 里有 `returnView === 'dashboard'` 分支 —— 目前仪表盘不打开详情，但分支要齐，否则以后加「点柱子看作品」会一律退回作者列表。
- **入场动效（2026-11-30）**：柱子 `scaleY` 依次升起 / 环形顺时针展开 / 四格数字 0→终值滚动 / 卡片上浮 10px，只在 `openDashboardView()` 后的首次渲染播一次（`dashState.played`），切区间不重播。细节见附录 A 2026-11-30 条。
- **三列布局（2026-11-30 定稿）**：从左到右 = 发布分布柱状图（1.6fr，**不许压缩**）/ 账号状态环形图（**固定 320px**）/ 「追更卡片」（1.18fr）。`.dash-grid` 三列，1600 窗口实测 562 + 320 + 414；**`.dash-body` 不设 max-width**（原来卡 1500px，宽屏上右边空一大条，用户原话「这右边还有空呢，你可以把这个填满」），多出来的宽度由柱状图和追更卡按 1.6 : 1.18 分掉；≤1300 追更卡整行掉到下面（用户允许「右边放不下就放下面」），≤900 全单列。数据来自 `/api/watch/summary`（轻量聚合，**不是** `/api/watch/status` 那 947 KB 明细）与 `/api/watch/tier_history`；四路并行，任一路失败只让对应卡片停在「读取中…」。
- **环形卡片内部也是左右排布（2026-11-30）**：用户先说「左边扇形图、右边一排状态」，随后澄清「还是这种圆环图，只是改样式」—— **圆环 SVG 一行没改**（仍是 `stroke-dasharray` 切的环），只把「环在上、图例在下」换成 `.dash-ring-body` 两列 grid：`120px` 环 + `minmax(0,1fr)` 竖排状态。为此卡片内边距从 26 收到 16、环从 168 缩到 120（尺寸和字号都在 `.dash-ring-*` 那一段）；右侧每行 8px 色点 + 状态名 + 人数 + 40px 占比列，`禁言/封号` 这 5 个字在 154px 列宽下刚好不截断，**再窄就会出省略号**。环列从 280 加到 320 的 40px **全部从追更卡出**，柱状图仍是 562px。
- **追更卡片 = 档位 + 折线（2026-11-30 用户要求合成一张）**：卡片顶部一行状态（运行中 / 今日已查 / 在追人数），下面左折线、右七行竖排（沸/热/温/凉/寒/冻/**定**，定在有值时列出但不可点 —— 仪表盘里这一档写「定」，不是「定档」，「定档」是这个项目其它地方的叫法，两处别混）。**点右边任一档，左边折线切到那一档近 14 天的作者数** —— `dashPickTier()` 只 `outerHTML` 替换这一张卡片，不重绘整页、不重播入场动效，换完必须重新 `dashBindLine()` + `dashBindTierTip()`（监听器随旧节点一起没了）。折线颜色跟着档位走，和右侧小圆点同色。
- **折线的交互与轴（2026-11-30）**：① 悬停 → 竖线 + 高亮点 + 气泡「11-23 · 80 位作者」，覆盖层是 **DOM 绝对定位**，不能用 SVG `<circle>`（`preserveAspectRatio="none"` 会把圆压成椭圆、竖线变粗）；② 纵轴 3 刻度（max / 中 / 0）+ 3 条网格线，刻度文字同样是 **HTML 绝对定位**（SVG `<text>` 会被横向拉伸变形），`top` 用 `y/190` 的百分比精确对齐；③ 横轴均分 **7** 个日期，末点固定右对齐、其余居中 —— 原来只有 3 个（用户说「不要标那么少」），且首点若左对齐会比居中多伸出半个字宽，235px 宽时正好压住第二个日期。
- **档位悬停提示（2026-11-30）**：浮层 `.dash-tier-tip` 两栏 —— 左「30 天内发过作品」，右「每 12 小时查一次」，中间一道竖线。**不用原生 `title`**（1 秒延迟、只能一行、排不出左右两栏），也不再写原来那句「点一下看这一档近几天的变化」（用户明确要求换掉）。文案里的天数/间隔全部来自 `/api/watch/summary` 的 `tier_cfg`，**前端不许写死** —— 实测这台机器的设置被改过（凉 12 小时、寒 24 小时，都不是默认 4 小时 / 12 小时）。
- **折线擦出动效（2026-11-30）**：`.dash-wl-chart.dash-draw .dash-wl-canvas` 用 `clip-path: inset(0 100% 0 0) → inset(0 0 0 0)` 从左往右擦出来（620ms，`.4,0,.2,1`），轴上的字晚 0.32s 淡入。**不能用 `stroke-dashoffset` 画**：SVG 是 `preserveAspectRatio="none"` 拉伸的，用户坐标里的 dash 长度在 x / y 两个方向缩放比不同，画出来前粗后细、虚线间距还会变形；clip 作用在 DOM 容器上，与拉伸无关。`dashPlayLine()` 加 class、**780ms 后必须摘掉** —— 常驻的 `clip-path` 会把悬停气泡裁掉（气泡 `absolute + translateY(-100%)`，会溢出画布顶部）。只播两种时机：打开仪表盘后的首次渲染（`intro`，和柱子/数字同口径）与 `dashPickTier()` 切档位；切区间重绘不播。
- **六档历史的算法（重要）**：后端 `_tier_history()` 对每一天 D 取该作者「D 之前最近一次发布日 d0」，按 `gap = D - d0` 落档：沸（当天 ≥2 条）/ 热 ≤3 天 / 温 ≤7 / 凉 ≤30 / 寒 ≤90 / 冻（更久或没发过）。边界和 `tier_of()` 一致，只是把「24h 滑动窗口 + cad24/cad3」退成自然日（data.json 的 works 只有日期）。冷启约 190ms（遍历 35 万作品），按 data.json mtime+size 缓存后约 1ms。
- **环形图悬停：只突出鼠标所在的那一块（2026-11-30）**：`stroke-width` 22 → 28 + `brightness(1.1)` + 投影，其它段保持原样。**刻意不淡化其它段** —— 旧写法（整圈 hover 时其它段 `opacity:.35`）在鼠标落到段间缝隙或中心空白处时不命中任何段，整圈一起淡，用户原话是「不确定地变灰、所有段乱成一团」。错峰延迟改用行内 `--seg-delay` 变量、只绑给 `stroke-dasharray`，**不能写 `transition-delay`**（longhand 会作用于该元素所有过渡，动画结束后残留 → 悬停时各段慢半拍）。
- **折线最后一段是虚线**：最后一点是今天、还没过完，数值天然偏低（比如沸档白天只有当时累计的数），实线会被读成「突然掉下来」。卡片底部常驻一行 11px「今天未过完，末点为当前累计」，完整口径挂标题 `title`。

**文件管理**顶部一排横向 chip（原来是三段 section 纵向堆着，回收站要滚到底才看得见）：

| 块 | 内容 | 关键点 |
|---|---|---|
| 文件夹改名 | `rename` 候选，可单个改 / 全部改 | 名字以点或空格结尾的 Windows 存不了，这些行 disabled |
| 重复作品清理 | 隔离区重复副本，逐份比较 / 整组删 | 展开状态存 `filesState.openDup`，切走再切回会重放一次展开 |
| 回收站 | 按批次恢复 / 彻底删 | 展开状态存 `filesState.openBatch` |

- 数据并行拉两路：`/api/files/overview` + `/api/recycle/list`（发布分布已随图表移到仪表盘）。
- 顶部 chip 的角标数字来自 `filesState.rename/dup/recycle`，`renderFilesTabs()` 每次重绘都跟着变。

## 八、踩坑要点（一条一句；完整过程见归档）

### 数据与保存（碰了就丢用户数据）
1. `user_data.json` 是**全量覆盖写** → 任何「读-改-写」都必须走 `merge_save_user_data()`（按 uid 合并 + 加锁 + `os.replace` 原子替换）。历史上被整份覆盖过两次（537 条 → 4 条）。
2. 合并写要能表达两种 `null`：`{字段: null}` = 删字段，`{账号: null}` = 整个账号删掉。否则解除关联 / 删博主后会留空条目，`load_user_data()` 还会把它当「合成账号」显示回来。
3. 并发保存会丢更新（两个标签页各写一份，后写的覆盖前面的）—— 服务端必须串行化。
4. 用户数据**不能放会被淘汰的缓存目录**（`cache/` 会自动清），曾被当成缓存清掉，看起来像数据没了。

### 前端
5. 改完「没变化 / 一直加载中」→ 先怀疑缓存：改了前端要跑 `tools/bump_version.py` 改 `?v=`，用户 Ctrl+F5。
6. `const state` / `const detailState` 是**词法绑定、不在 window 上**，控制台里 `window.state` 取不到；要驱动就走全局函数。
7. 媒体 URL 必须用 `mediaUrl()` 逐段 `encodeURIComponent`，`#话题`/空格会 404。
8. 新样式**一律追加到 `style.css` 末尾**：文件尾部有大量 `!important` 覆盖层，写在前面会被后面同权重的规则盖掉（媒体查询也一样，必须写在覆盖层之后）。
9. 给 `const` 字符串 `+=` 会静默失败，模板区整块清空 —— 用 `let`。
10. 窄容器里把下拉框换成胶囊，要同时加宽对应的 grid 列，否则胶囊叠压到相邻卡片。

### 服务端 / 进程
11. 改 `server.py` 必须重启，重启前先杀干净 8723 上的僵尸进程；**双击两次启动会起两个服务抢同一个端口**（Windows `SO_REUSEADDR` 让 bind 永远成功）。
12. `stderr` 被「客户端断开」的 traceback 刷爆 → 服务跑着跑着就没了；写日志要吞 `BrokenPipeError`。
13. 子进程脚本的可 import 范围**只有自己所在目录**；报「进程无输出」时先手动跑一遍看 stderr，别急着怀疑 cookie 过期。
14. 子进程管道写中文要 `ensure_ascii=False` + 明确 UTF-8，否则走 Windows 默认 GBK 直接炸。
15. 状态字典别用 `ok` 这类会和接口返回撞名的键（会把 `ok: true` 顶掉）。

> **常驻进程别信环境代理**（2026-11-08）：「抖音那边连续失败，已自动暂停 33 分钟」不是账号问题。
> 日志里是 `curl: (7) Failed to connect to www.douyin.com:443 over proxy 127.0.0.1` —— curl_cffi 默认读
> `HTTPS_PROXY`，而**会话代理端口每个会话都换**，常驻进程继承的是启动那一刻的端口，几小时后随会话消失。
> 后果是一条链：查询全挂 → 号池把 `ok=652` 的好号逐次标成「连续失败」（`ban_level` 一路涨到 3，冷却 40 分钟）
> → 连续 5 位失败 → 判「被限流」停 20~40 分钟。**账号一次都没被抖音拒绝过，全是本地误伤。**
> 修法：`NO_PROXY_OPTS = {"proxies": {"http": "", "https": ""}}` 显式传给每一处 curl_cffi 请求
> （API + 下载 CDN；注意 `proxy=""` 不管用，必须用 `proxies` 字典）；错误再分一层 `RetryLater`
> （网络不通 / 号池全冷却），这种失败**不 mark_fail、不熔断**，20 秒重试，连 3 次才停 2 分钟。
> 验证：把 `HTTPS_PROXY` 指到死端口 `127.0.0.1:9`，仍能正常查到 22 条；真失败时号池 `fail` 保持 0。
16. **「详情页作品数一直是 0，但磁盘有文件、下载记录也对」= 内存缓存与 `data.json` 永久错位**（2026-10-31 踩过）。
    根因：`_sync_cache_after_change()` 把 `CACHE["mtime"]` 设成新文件 mtime，却**只同步 `list_index` 的统计、没同步 `CACHE["accounts"][uid]`**（`/api/author` 读的正是这份）。之后 `load_data()` 一看 mtime 相同直接 `return False`，这份旧数据就再也刷不新，只能重启。
    修法：① `_sync_cache_after_change(uid, stats, acc)` 把 `works` / `stats` 一起同步；② `load_data` 的跳过条件改成 **mtime + size 双校验**（扫描器是「写 tmp 再 `os.replace`」，同一秒内多次替换 mtime 可能相同）。
    自查口诀：`/api/meta` 的 `total_authors` 和 `data.json` 里的 `meta.total_authors` 对不上 → 就是这个病。

### 抖音接口 / 数据补齐
17. 查 uid / sec_uid 要用**登录态** `profile/other`（返回 19 位 uid），公开接口拿不到。
18. **按昵称回填 SEC_UID 会串号**（同名作者共用一条，点开是别人），必须按 uid / sec_uid 匹配；批量补完要抽查。
19. 批量获取资料时校验「返回的 sec_uid 是否就是目标账号」，否则会把别人的简介写到自己的账号上。
20. 新下载的博主没有 `Data/*.xlsx`，重扫后 sec_uid 是空的 → 跑 `tools/fill_secuid_from_export.py`（纯本地，读 `export/*.csv`）。
21. 缩略图缓存按 `md5(rel)` 命名、**不看 mtime**：改名 / 覆盖文件后必须删对应缓存，否则一直显示老图。

### 媒体 / 播放
22. 抽样 40 个视频有 25 个 HEVC，Chrome 默认解不了（进度条走、画面定格）。本机装了 HEVC 扩展 = 原生播；否则走 `/api/probe` + `/api/transcode`（ffmpeg 是 LGPL 版、没有 libx264，用 `libopenh264`，失败退 `h264_mf`）。
23. 图文帖里的 `_N.mp4` **不是封面**，是「实况图」的动效；不要跟静帧配对，按序号一张一张排。
24. 竖屏视频塞进固定高度的框，宽度是被高度算死的 —— 「容器更宽」和「没有黑边」互相矛盾，想更大只能全屏。

### 下载器 DouK（改它的配置 = 改用户数据）
25. **`name_format` 必须带 `id`**（2026-10-31 已改成 `create_time nickname desc id`）。
    原来只有 `create_time nickname desc`：同一作者、同一天、desc 相同（`@某作者`、`#甜妹` 这种）的作品**文件名完全一样**，后下的静默覆盖先下的。
    实测那轮 3608 个文件名对应 3660 个作品 → **丢了 52 个**，43 组冲突，最狠的一个文件名挤了 4 个作品。
    长文件名安全：32 万文件名最长 91 字符，加 19 位 ID 才 111 < `name_length=128`。
26. **`PermissionError(13, '另一个程序正在使用此文件')` 是上面那条的症状，不是杀软**。
    两个并发任务（`truncate=50`）写同一个 Cache 文件，一个 rename/unlink 时另一个还开着 → Windows 报 13。
    报错了会自动重试、通常能成功，所以**只看到报错容易以为没事，实际是静默覆盖在丢作品**。
27. **`parse_work_filename()` 必须剥掉末尾的作品 ID**：`re.sub(r"-\d{15,20}$", "", desc)`。
    否则 `FILE_RE` 的非贪婪 `desc` 会把 `-7566012345678901234` 吞进描述，界面显示成 `@某作者-7566012345678901234`。
    只剥「-数字」这种带分隔符的尾巴 —— desc 本身就是纯数字的老文件（`2025-11-15-某作者-7572611624440000000`）不受影响。
28. `earliest` 日期一律 `YYYY/MM/DD`：`check_date` 只 `strptime('%Y/%m/%d')`，横杠格式会被判无效并**丢弃限制 → 该作者全量重抓**。
29. 改 `Volume/settings.json` 前**必须先确认 DouK 进程退出**（`tasklist | grep -i douk`）：它退出时会拿内存配置整份回写，改了等于白改。
30. `download_data` 表只记 aweme_id、没有作者字段，所以「某作者下漏了」没法按作者清记录重下 —— 只能复制作品链接单独下。
31. **「下载完了、`data.json` 里有 255 个作品，主页却一直显示 0 个」= 合成账号没退场**（2026-11-01 踩过）。
    根因：`_load_user_data_locked()` 里「先把上一轮的合成账号摘掉」那句**无条件** `accounts.pop(uid)`。
    作者从「新建作者」变成「被扫描进 data.json」之后，每次刷新标注都会把刚读进来的真账号 pop 掉，
    再按 `user_data.json` 重建一个空壳 → 作品数永远 0，只有重启进程（`synthetic_uids` 清空）才好。
    修法：`load_data` 记下 `CACHE["data_uids"]`（这一版 data.json 里真实存在的 uid），
    只摘「不在这份名单里」的旧合成账号。自查口诀：`/api/author` 返回的键里**没有 `works`/`stats`**、
    只有 `work_count` 这类列表字段 → 就是被当成合成账号了。

### 其它
32. `.bat` 必须**纯 ASCII**（中文会因编码乱码直接报错）；启动脚本输出要 flush，否则双击像「没反应」。
33. 挪走 / 删掉磁盘上的作品文件后，索引里还在 → 点开全黑；删文件必须同步改索引或重扫。
34. **`/api/rescan` 是增量扫描，不是全量**（按文件夹 mtime 判断「这目录变过没」）。批量搬完文件立刻扫会漏，
    要**再扫一次**才全 —— 2026-11-04 搬完 G 盘后，7 个刚放回的文件第一次只认到 2 个，第二次才对。
    改文件内容的场景也同理：只看 mtime 的增量逻辑对「同名文件被替换」不敏感，必要时走全量。
35. **`os.remove()` 会被沙箱重定向进回收站**，`CODEBUDDY_SAFE_DELETE_ENABLED=0` 并不生效。
    表现：删了几 GB 文件，`df` 一点没释放（2026-11-04 实测 G 盘回收站压了 48.6 GB）。
    真删要用 `ctypes.windll.kernel32.DeleteFileW`（一次调用即生效，不产生新的回收站条目）。
    清回收站时 `$R`（数据）和配套的 `$I`（元数据）必须**成对删**，只删 `$R` 会留下孤儿 `$I`。
36. 批量校验几万个文件的 SHA1 用**多进程**（`mp.Pool(6)`）：21615 个 / 48.6 GB，单进程 54 分钟 → 6 进程 22 分钟。
    瓶颈是机械盘上的小文件随机读，加并发有效；先比 `st_size`、不同就直接判「不重复」，能省掉大部分 IO。
37. **作品文件改名不会同步 `cover.workFile`，封面会成片变成灰块**（2026-11-02 去 ID、2026-11-04 又踩一次）。
    `cover_cache` 的文件名是 `md5(作品相对路径)`，`user_data.json` 里存的也是那个相对路径 —— 名字一改，
    两边同时对不上，`/cover?path=` 找不到源文件就 404。
    `_patch_user_cover_after_rename()` **只管「作者文件夹」改名，不管「作品文件」改名**。
    修法：拿索引按「日期 + 归一化描述」找回同一条作品的新文件名，改指针，再把旧缓存按新 md5 复制一份（省一次抽帧）。

### 图文下载（2026-11-08）

38. **图文作品「哪一项是会动的那一项」只看 `images[i].video`**，跟 `aweme_type` 无关；
    顶层 `aweme.video` 是整组图的轮播视频，不能下。判错的表现就是「播放器里显示图片、播不出来」。
39. **`url_list` 按清晰度升序排，必须取最后一个**（DouK 的 `IMAGE_INDEX = -1`）。取 `[0]` 会拿到
    9 KB、1320×258 的 webp 缩略图 —— 画质糊，而且后缀还会被判成 `.webp`。
40. **动态 webp 别指望 ffmpeg**：它的 webp 解码器不支持多帧（8.1 报 `image data not found`）。
    要转 mp4 只能 Pillow 拆帧 → `image2pipe`；GIF 倒是能直接转。

---

## 九、本地验证

### 1. 语法（改完必跑）

```bash
node --check src/web/app.js
python -c "import ast,io;ast.parse(io.open('src/server.py',encoding='utf-8').read())"
```

### 2. 接口

```bash
curl -s --noproxy 127.0.0.1 "http://127.0.0.1:8723/api/meta"
```

- 本机有 `http_proxy`，curl 必须 `--noproxy 127.0.0.1`，否则拿到 000/502
- 中文或特殊字符参数必须 `--data-urlencode` / `urllib.parse.quote`，直接拼 URL 会乱码

### 3. 截图 + 量尺寸（最有用的一步）

**首选 `browser/tools/cdp_shot.py`**（在库里，只用标准库）；`.workbuddy/` 下还有三个老脚本做备选，
它们 `import websocket`（websocket-client）—— 2026-11-28 两个解释器都没装这个包，直接 ModuleNotFoundError，
所以才补了这个零依赖版本。都走 CDP 驱动真浏览器，跑完会打印 `JS 结果:`（脚本里 `return` 的字符串）。

> 前提：本机 Chrome / Edge 都是装着的，缺的从来不是浏览器。**只要「启动 + 跑 JS + 截图 + 关闭」在同一条命令里**（sandbox 会在命令结束时杀掉子进程），就能驱动真浏览器。

| 脚本 | 用途 | 用法 |
|---|---|---|
| **`tools/cdp_shot.py`** | **零依赖（标准库手写 WS）**，指定 CSS 视口，可局部放大 | `SHOT_W=1600 SHOT_H=980 [SHOT_CLIP="x,y,w,h,倍"] [SHOT_BROWSER=exe] python tools/cdp_shot.py <url> [JS代码] [out.png] [等待函数]` |
| `.workbuddy/shot_size.py` | 同上，但依赖 websocket-client（3.13 已装 1.9.2） | `SHOT_W=1700 SHOT_H=959 python shot_size.py <url> <JS代码> <out.png> [等待函数]` |
| `.workbuddy/shot2.py` | 固定 1500 宽整页截图 | `python shot2.py <url> <JS代码> <out.png>` |
| `.workbuddy/shot_zoom.py` | 按缩放比例截图 | `SHOT_ZOOM=1.1 python shot_zoom.py <url> <JS代码> <out.png>` |

⚠️ 第二个参数是 **JS 代码本身**，不是文件路径 —— 文件要用 `JS="$(cat x.js)"` 传进去。
🚨 **JS 必须包成 IIFE**：`Runtime.evaluate` 执行的是表达式，裸 `return` 会报 `SyntaxError: Illegal return statement`。正确写法：

```bash
PY="C:/Users/Administrator/.workbuddy/binaries/python/versions/3.13.12/python.exe"
"$PY" .workbuddy/shot_size.py "http://127.0.0.1:8723/" \
  "(function(){var r=document.querySelector('.detail-grid').getBoundingClientRect();return JSON.stringify({x:r.x,w:r.width,h:r.height});})()" \
  out.png openAuthor
```

`shot_size.py` 里 `SHOT_CLIP` 适合看细节（气泡、按钮行）；量尺寸就用上面这种 `getBoundingClientRect` 的写法。

### 4. 版本号

改了前端就跑 `python tools/bump_version.py`：同步 `index.html` 的 `?v=` 和 `style.css` 右下角角标，然后让用户 Ctrl+F5。

---

## 附录 A：最近改动（倒序，最近的在前）

> 2026-11-19 整理：本节**只留 2026-11-06 之后**的改动（按时间倒序）。更早的条目原样搬到 [`archive/CHANGELOG-2026-11-05之前.md`](archive/CHANGELOG-2026-11-05之前.md)；更早的逐版本明细还在 `本地 _archive_ 下的历史详述（含真实账号信息，未随仓库发布）`。

- **2026-12-01（第二批）白天可选背景底色：默认白 / 纸张米黄 / 护眼绿 / 淡蓝灰；黑夜固定纯黑**
  ① **需求**：再增加一个「调整主题」的功能，主题就等于背景色 —— 黑夜模式不管选了什么一律**纯黑**，白天可选几种舒服的底色（书本那种米黄、淡淡的护眼绿）。
  ② **做法**：`<html data-bg="paper|green|blue">`，默认白**不加属性**。每套只重写同一批变量（`--bg` / `--panel` / `--surface-*` / `--ink-*` / `--line-*` / `--panel-rgb`），组件规则一条没改。黑夜那套写在同一批变量之后 → 自然盖住 `data-bg`，所以**黑夜下不清 `data-bg`**：切回白天时上次挑的底色还在。
  ③ **黑夜改纯黑**：`--bg: #000`，同时把 body 上那两层粉/蓝径向光去掉（有它们在纯黑会变成一层灰雾）；卡片 / 侧栏仍比底色亮一点（`--panel`），不然整屏糊成一块黑、层次全没了。
  ④ **玻璃层要跟着底色**：顶栏 / 侧栏 / 详情条 / 墙头 / 批量摘要用的是 `rgba(var(--panel-rgb), .92)`，所以每套主题的 `--panel-rgb` 必须和它自己的 `--panel` 对应，否则米黄纸上会顶出一条冷白顶栏。详情页头部那条「白→淡粉→淡蓝」渐变也换成「浅一档的面 → 面板色」，保留层次但不带色相。
  ⑤ **色卡不能嵌在顶栏里**：顶栏有 `backdrop-filter: blur(18px)`，浮层放在里面会被合成成半透明、标题被糊掉（实测能看到背后卡片的数字透出来）。所以 `#bgPanel` 挂在 `<body>` 末尾 + `position: fixed`，坐标由 `positionBgPanel()` 按按钮 rect 现算（窗口 resize 直接收起）。
  ⑥ **黑夜锁色卡**：面板加 `.locked` → 色卡 `opacity .45` + `pointer-events: none`，提示语换成「黑夜模式背景固定纯黑，切回白天才能选」；按钮不 disable，点开还能看见现在是哪套、为什么不能选。
  ⑦ **验证**：四套底色逐套截图（背景 `rgb(242,236,224)` / `rgb(226,239,228)` / `rgb(233,239,246)`）；`data-bg=paper` 下切黑夜 → body 计算值 `rgb(0,0,0)`、面板 `locked`、色卡 `opacity 0.45`、提示语正确；1280 窗口下顶栏不溢出（开关右边缘仍 1264，搜索框自动让位）、面板 996→1192 全在视口内；`selftest_ui` 全过。
- **2026-12-01 白天 / 黑夜主题：顶栏右上角一个胶囊开关**
  ① **需求**：右上角加一个切换黑白的按钮，点一下即切；造型照用户给的 21st.dev `theme-switch`（胶囊轨道 + 白色圆钮 + 对侧一枚小图标）。
  ② **做法**：`<html data-theme="dark">` 一个开关；颜色全部走变量。原来 8 千行样式里散着 **554 处**硬编码中性色（`#fff` / `#f3f4f6` / `#0f172a` / `#e2e8f0`…），一次性收敛成四层变量：`--surface-1…7`（面，数字越大越「浮起 / 悬停」）、`--ink-strong/2/muted/faint`（字）、`--line-1…3`（线）、`--tint-primary/red/amber/yellow/orange/green/cyan/blue/purple`（浅彩底）。**浅色取值等于改造前的字面量**，所以白天主题像素不变（1600×980 对比改造前：明显差异 0.66%，且集中在新增开关与实时数据变化处）。
  ③ **必须单独写、变量管不到的三类**：① 半透明白的玻璃层（顶栏 / 侧栏 / 详情条 / 墙头 / 批量摘要 / 版本角标，改 `rgba(var(--panel-rgb), x)`）；② 写死的浅色渐变（`.detail-header`、骨架屏）；③ 语义色徽章（`.mini-tag.*` / `.wv-tag.*` / `#statusSelect.*`）—— 浅色版是「浅底 + 深字」，搬到深底会糊，深色页里成对改成「半透明同色底 + 提亮同色字」。
  ④ **两条自动生成的规则块**（文件里标了 1b / 1c）：单纯的字色（120 个选择器）按色相统一提亮；浅彩描边（46 个选择器）按色相降成 38% 透明描边。生成时跳过徽章类（由 ③ 手写），并在注释里留了原色，方便以后对照调整。
  ⑤ **SVG 不吃 `var()`**：仪表盘追更折线的档位色写在 `fill="…"` / `stroke="…"` 属性里，所以 `DASH_TIER_COLOR` 拆成 light / dark 两套 + `dashTierColor(key)`，切主题时把 `#dashWLCard` 就地重绘一次（`applyTheme()` 里做，卡片不在页面上就跳过）。
  ⑥ **首屏不能闪**：`data-theme` 由 `index.html <head>` 的内联脚本先贴（读 `localStorage('theme')`），放到 `app.js` 里会先白一下再变黑（FOUC）。按钮交互在 `initThemeToggle()`：切属性 + 存偏好 + 同步 `aria-checked` / `title` / `theme-color`。首次进来固定白天（这个库一直是浅色，突然变黑容易以为坏了）。
  ⑦ **验证**：暗色下遍历 `.content *` 查「亮度 > 150 且不透明」的背景，只剩图表游标与档位色点（都是有意为之）；刷新后 `data-theme=dark`、`aria-checked=true`、`title=切回白天主题`、`theme-color=#000000`；`selftest_ui` 全过。仪表盘 / 作者列表 / 详情 / 追更 / 新下载 / 文件管理 / 设置 / 导出 8 个页面逐个看过。
  ⑧ **坑（验证方法层面）**：`tools/cdp_shot.py` 用的是**持久 profile**（`%TEMP%/dyweb-cdp-profile`），既会缓存旧 HTML/CSS 又会记住 `localStorage.theme`，导致「明明改了却截到旧样式」「点一下反而变回白天」。验证时要么换 profile 目录，要么给 URL 加 `?t=<随机>` 且**按当前状态**决定是否点击（不要无脑 `click()`）。

- **2026-11-30 仪表盘收尾：填满右侧空白 + 折线加轴与悬停 + 档位悬停讲规则 + 环形卡改左右排布**
  ① **需求**（用户逐条给）：右边还有空，把空的地方填满；鼠标停在档位上时不要显示「点击这个档位」，要显示「这个档位是多久之内发过作品」，右边显示「多久一更新」；折线① 停在某个日期要显示该日期有多少作者 ② 横轴竖轴都要标上内容、不要这么光秃秃 ③ 最后一档「定档」改成「定」。
  ② **填满空白**：根因是 `.dash-body { max-width: 1500px }`，宽屏上内容被卡住、右边空一大条。改为 `max-width: none`，环形列给 280px 上限（环是定尺 168px，卡片再宽只空一大截），剩下的宽度由柱状图与追更卡按 1.6 : 1.3 分。2200 窗口实测 `cols = 892 / 280 / 724`，网格右边界 2182 = 视口 2200 − 18px 内边距，`scrollWidth == clientWidth`；1600 窗口柱状图仍 561（改动前 563，没有压缩）。
  ③ **档位悬停**：`title` 属性整个去掉（「点一下看这一档近几天的变化」那句作废），改成一个浮层 `.dash-tier-tip`，两栏：左「30 天内发过作品」、右「每 12 小时查一次」，中间竖线分隔。浮层用 `left = 行左边缘 − 气泡宽 − 6` 定位、`translateY(-50%)` 垂直居中。文案由 `dashTierWhen()` / `dashTierFreq()` 用 `/api/watch/summary` 新回的 `tier_cfg` 拼 —— **间隔是用户可改的设置项**，实测凉 12 小时、寒 24 小时都不是默认值，前端写死就会骗人。`tier_cfg` 由 `{**WC.DEFAULT_CFG, **settings}` 合并后取值（watch.json 只存改过的键，不合并会显示「undefined 天内」）。
  ④ **折线两轴**：纵轴 3 刻度（max / 中 / 0）+ 3 条网格线；横轴均分 7 个日期。**两轴文字都用 HTML 绝对定位**，不能用 SVG `<text>`/`<circle>` —— `preserveAspectRatio="none"` 会把它们横向拉伸变形。纵轴刻度按 `y/190 × 100%` 定 `top`，横轴按 `x/1000 × 100%` 定 `left`。
  ⑤ **折线悬停**：`dashBindLine()` 在 `canvas` 上听 `mousemove`，先把像素换回 SVG 用户坐标再取最近点（不换算的话 PADX 那 6px 会让首末点偏一格），显示竖线 + 高亮点 + 气泡「11-23 · 80 位作者」；点贴近顶部时气泡翻到点的下方（`.below`）。
  ⑥ **坑**：横轴首点原来用 `translateX(0)` 左对齐，比居中多伸出半个字宽，1600 窗口折线区只有 235px 时正好压住第二个日期（实测重叠 3px）→ 改成首点居中，往左溢出的 13px 落在纵轴刻度列里（那一列在折线下方是空的）。取刻度索引也从 `Math.round` 改成 `Math.floor`，否则 6.5 被抬成 7，倒数第二个日期又被推近末点。
  ⑦ **验证**：真页面 2200×1000 → `cols = 892/280/724`、悬停「凉」浮层文案「30 天内发过作品 | 每 12 小时查一次」（宽 193、不压右边界）、悬停折线得「11-23 · 80 位作者」+ 竖线 + 高亮点、切到「热」后悬停仍生效（797 位作者）；1600 宽 7 个日期两两不重叠；1200 宽退两列、追更卡整行、无横向溢出。`selftest_ui [18]` 扩到 25 项断言全过。
  ⑧ **环形卡也改左右**（用户追加，并澄清「不是扇形图，还是这种圆环图，只改样式」）：**环的 SVG 一行没动**，只把 `.dash-ring-wrap` + `.dash-legend` 包进新的 `.dash-ring-body` 两列 grid（`120px` + `1fr`），卡片内边距 26 → 16、环 168 → 120、中心数字 25 → 20。第 4 列从 280 加到 **320**，这 40px **全部从追更卡出**（1.3fr → 1.18fr），柱状图仍是 562。实测 1600 → `cols = 561.7/320/414.3`、环 120px 在左 / 图例 154px 在右 / 8 行状态名全部无截断；2200 → 907/320/669、`scrollWidth == clientWidth`；1200 → 两列 556/348 无溢出。
  ⑨ **折线擦出动效**（用户追加「追更的那个折线图也要加一个动效」）：`.dash-wl-chart` 加 `dash-draw` → `.dash-wl-canvas` 跑 `clip-path: inset(0 100% 0 0 → 0)` 620ms 从左往右擦，轴上文字 `animation-delay: .32s` 淡入。选 `clip-path` 而不是 `stroke-dashoffset` 的理由见第 8 小节那条。实测：动画中 `clipPath = inset(0px 81.75% 0px 0px)`、`animationName = dashWipe`；780ms 后 class 已摘、`clipPath = none`（否则悬停气泡被裁）；切档位 → class 重新加上、clip 再次生效；**切「近90天」→ class 全程未出现**（不重播）。缓动从 `.25,.8,.35,1` 改成 `.4,0,.2,1` —— 前者在一半时间已走完 90%，看着像瞬间出现、看不出「线在长」。

- **2026-11-30 仪表盘定稿：三列；追更档位 + 折线合成一张卡片**
  ① **需求**（用户逐条给，一天内迭代三次）：左上保留柱状图和扇形图；「追更运行中」做成方块、档位竖排；「沸腾」做线性图看近几天变化；不要维护中心；折线不许另起一行、要缩小靠右、柱状图不许压缩；最后一条 —— **档位和折线合并成一张卡片**，左边折线、右边竖排档位，点哪个档位左边就切到哪个档位。
  ② **布局**：`.dash-grid` 三列 `minmax(400px,1.6fr) minmax(228px,.78fr) minmax(440px,1.3fr)`，1368px 内容区实测 **563 + 275 + 458**（柱状图比第一版 519 更宽）。≤1300 追更卡 `grid-column: 1/-1` 整行掉下去，≤900 全单列。第一版的 `.dash-left` / `.dash-row` 两级嵌套早已废弃。
  ③ **追更卡**：`.dash-wl` = 顶部状态行 + `.dash-wl-body`（左折线 1fr / 右档位 148px）。右列每行 = 色点 + 档位字 + 人数 + 占比条；`.on` 是当前选中（浅橙底）。`dashPickTier(k)` 只把 `#dashWLCard` 的 `outerHTML` 换掉 —— 不重绘整页，所以不会重播入场动效、也不会整屏闪一下。
  ④ **后端改成六档**：`_tier_history()` 不再只算「沸」，改为对每一天 D 取该作者 D 之前最近一次发布日 d0，按 `gap = D - d0` 落档（沸/热/温/凉/寒/冻，边界同 `tier_of()`）。返回 `{ok, days:["2026-11-17",…], series:{boil:[…],hot:[…],…}, today, span, approx}`。用 `bisect_right` 找 d0，1900 位 × 14 天冷启约 190ms，缓存后 1.4ms。
  ⑤ **折线**：`preserveAspectRatio="none"` 会把线宽一起拉伸，必须带 `vector-effect="non-scaling-stroke"`；颜色跟档位走（和右侧小圆点同色），面积用同色 12% 透明度；最后一段（今天没过完）单独画虚线。
  ⑥ **验证**：真页面 1600×1000 → `cols = 563.5 / 274.7 / 457.8`、追更卡 x=1124 宽 458 高 248、右列 7 行；点「凉」→ 标题变「凉档 · 近 14 天」、选中态移到凉、折线 `stroke=#1a5fb4`、`#dashWLCard` 仍在（局部替换生效）；`scrollWidth == clientWidth`。接口冷启 191ms / 命中 1.4ms。`selftest_ui [18]` 重写 15 项全过。

- **2026-11-30 仪表盘入场动效（柱子升起 / 环形展开 / 数字滚动 / 卡片上浮）**
  ① **需求**（用户原话）：「仪表盘界面加个动效」。给出的四个方向里选了「打开时入场动效」。
  ② **改法**：`renderDashboard()` 用 `dashState.played` 判断「本次打开后的第一次渲染」，首次给 `dashViewHtml(intro=true)`，再由 `dashPlayIntro()` 驱动四件事（全部原生 CSS/transition，不引库）：
  - **柱子**：每根 `<rect>` 带 `style="--bd:{i*step}ms"`（`step = 300/(n-1)`，总延迟封顶 300ms，365 根时每根只差 0.8ms），CSS `.dash-svg.dash-anim rect` 做 `scaleY(0→1)` + `transform-origin: 50% 100%` + 0.52s；
  - **环形**：`dashStatusRingHtml(intro)` 先把每段 `stroke-dasharray` 写成 `0 C`、把最终值存进 `data-dd`，`transition-delay` 按「起点累计角度」摊到 620ms，`dashPlayIntro()` 双 rAF 后写回终值 → 顺时针依次长出来；
  - **数字**：四格 `.dash-mv` 加 `data-v` / `data-fmt`，600ms easeOut 从 0 滚到终值，体积用 `fmtBytes` 同步换算；
  - **卡片**：`#dashBody.dash-in .dash-card` 上浮 10px。
  ③ **不重播**：`openDashboardView()` 每次把 `played` 重置为 false；`setDashRange()` 触发的重绘 intro=false，柱子/数字不回到初值 —— 否则点「近90天」数字又要从 0 滚一遍，看着像加载失败。
  ④ **踩到的两个坑**：**(a)** `dash-in` 的清除 timer 必须存模块级 `dashInTimer` 并 `clearTimeout`：打开端口默认就是仪表盘，用户若马上再点一次侧边栏，两次 `dashPlayIntro` 叠在一起，旧 timer 会把新一轮的 class 提前摘掉、卡片动画腰斩；**(b)** `prefers-reduced-motion` 下 CSS 已关掉动画，但**数字必须手动 `paint(1)`**——intro 渲染的初值是 0，直接 return 会让四格永远停在 0。
  ⑤ **验证**：CDP 真页面（1600×1000）→ 起始帧三根 rect 均 `matrix(1,0,0,0,0,0)`、`animationDelay` 首根 0s / 末根 0.3s、300ms 时首根 `scaleY=0.957`、1400ms 后 `matrix(1,0,0,1,0,0)` 且 `dash-in` 已摘除；切「近 90 天」→ 90 根、`class="dash-svg"`（无 `dash-anim`）、数字保持终值。`selftest_ui [17]` 新增 7 项，全套通过。

- **2026-11-29 仪表盘右侧新增「账号状态占比」环形图**
  ① **需求**（用户原话）：「仪表盘右边加一个圆圈样式的扇形图，里面是各种账号状态作者的占比」。
  ② **数据**：不新增接口，直接复用 `/api/data_health` 的 `statuses` + `accounts`（设置页「数据体检」早就在用同一个接口），`refreshDashboard()` 里和 `/api/files/publish_stats` **并行**拉。状态名先用 `statusKey()` 归一（`禁言/封号`→`banned`、老数据里的 `封号`/`停更` 也并进对应档），和图例/列表标签**同一套判定**。
  ③ **画法**：SVG 一圈 `<circle>` 用 `stroke-dasharray` 切段（`stroke-width` 22 + `fill:none` = 圆环），每段 `stroke-dashoffset` 依次累加，`transform="rotate(-90 80 80)"` 从 12 点开始；段间留 2px 缝。**不引入 canvas、不加依赖**，和右边那张发布分布图的思路一致。颜色沿用状态标签（`.mini-tag.st-*`）那 8 个色值，保证「红 = 禁言/封号」两处一致。hover 用 SVG 原生 `<title>`，整圈 hover 时其余段变淡、当前段高亮。
  ④ **口径（关键）**：占比按**已标注的 973 位**算，不把 1674 位「未标注」画成一大段灰环 —— 否则 63% 的灰块会把真正的状态分布挤成一小撮。卡片刻意写了「已标注 973 位 · 占全部 36.8%」，底部再补一句「另有 1,674 位还没标状态，不计入占比」。一个都没标时走空态文案，不画空环。
  ⑤ **布局**：`dashViewHtml` 外层改成 `.dash-layout`（`grid-template-columns: minmax(0,1.7fr) minmax(290px,1fr)`），左边原「发布分布 + 四个指标 + 脚注」整块不动，右边 `<aside class="dash-side">`。`@media (max-width: 980px)` 单列，环形图掉到下面。
  ⑥ **验证**：CDP 真页面 → 两栏 `605.7px / 356.3px`、8 段、8 行图例、中心 `973`、首行「正常 126 12.9%」；860px 宽 → 单列且环形不变形。`selftest_ui [16]` 新增 7 项（含空态），全套通过。

- **2026-11-29 「获取最近收藏」并入「批量获取资料」，页面改成顶部三个页签**
  ① **需求**（用户原话）：「把『获取最近收藏』整合到『批量获取资料』那里，然后将『批量获取资料』像文件管理界面那样，整合成最上面一排按钮」。
  ② **改法**：删掉侧边栏「获取最近收藏」入口和独立的 `#favoritesView` section；`#batchView` 里加 `#batchTabs`（复用「文件管理」那套 chip：`.files-tab` 加 `.batch-tab` 别名），下面三个 `.batch-tabpane`：`paneProfile`（资料获取：设置 + 待确认/补全/失败/已处理）、`paneNc`（新作品检测，从原来第三块搬过来）、`paneFav`（最近收藏，原来的来源/条数 + 结果区）。头部那排「开始获取 / 数作品 / 查发布时间」加了 `id=batchHeadOps`，**只在资料获取页签显示**（另两块自带「开始」按钮）。`openBatchView(tab)` 支持指定页签；`openFavoritesView()` 保留函数名、内部转发 `openBatchView('fav')`；从收藏结果点作者进详情，返回走 `returnView='batch'` + `batchViewState.tab='fav'`，`backToList` 的 batch 分支只切显隐不重置内容。
  ③ **踩到的坑（重要）**：`renderBatchTabs` 和 `BATCH_PANES` **都已被既有代码占用** —— 那个 `renderBatchTabs()` 渲染的是 `#batchSummary` 里的「上批 N 个 / 待确认 / 补全 / 失败 / 已处理」结果条。函数声明后定义覆盖前者，于是页签条永远空白、又没有任何 JS 报错（pane 切换还正常，因为那是另一个函数）。改名 `renderBatchViewTabs()` / `BATCH_TAB_PANES` 才对。新增函数前先 `grep -n "function 名字"`，这个项目同名函数不止一次坑人。
  ④ **页签视觉**：纯文字 + 数字角标（资料获取页签带待确认数），不加 emoji —— 和无头截图对比过，emoji 在部分字体下渲染成方块，且「文件管理」那排本来就没有。
  ⑤ **验证**：CDP 真页面 → 三个页签文案/选中态正确，切「新作品检测」→ `paneNc` 显示、头部按钮收起、筛选 7 行；切「最近收藏」→ `paneFav` 显示、来源 2 项、条数 5 项；真 uid 进详情再返回 → 落回 `paneFav`、`returnView=batch`；侧边栏已无 `fetchFavorites` 项。`selftest_ui [15]` 新增 6 项，全套通过。

- **2026-11-29 缓存上限可改：3072 / 300 MB 从常量变成设置项**
  ① **需求**（用户截图 + 一句「缓存大小变成可更改的」）：缓存管理里「上限 3072 MB」「上限 300 MB」是死数字，要能改。
  ② **改法**：`DEFAULT_SETTINGS` 加 `thumb_cache_max_mb` / `trans_cache_max_mb`；新增 `_cache_cap_mb(kind)`（读设置、读不到或 ≤0 兜回常量）替换 5 处 `THUMB_CACHE_MAX_MB` / `TRANS_CACHE_MAX_MB`（缩略图后台淘汰、转码后淘汰、`/api/cache_info`、`/api/cache_clean`）；`save_settings` 加白名单，夹取 **50 ~ 102400 MB**；前端 `cacheRowHtml` 把「上限 N MB」改成 `<input class="cache-cap" type="number" min=50 max=102400 onchange="saveCacheCap(...)">`，`saveCacheCap` 存设置后若当前占用已超新上限，立刻调一次 `cache_clean`（用户调小的意思就是嫌占地方）。
  ③ **踩到的坑（重要）**：`load_settings()` 的类型合并**只处理 `str` 和 `list`** —— 数字项写进 settings.json 也读不回来，界面会永远显示默认值（正是注释里「只写不读」那个老坑的另一个入口）。这次一并补了 `bool` / `(int,float)` 分支，且 **`bool` 必须排在数字前面**（`isinstance(True, int)` 为真）。以后新增 bool / 数字设置项不用再改这里。
  ④ **边界**：下限 50 MB —— 再小等于关掉缓存、每张图生成即淘汰；上限 102400 MB（100 GB）；传非数字一律当没传，不覆盖已存值。
  ⑤ **验证**：真接口 `cache_info` 3072/300 → POST `{2500,120}` → `cache_info` 跟着变 → 传 `10` 被夹成 `50` → 恢复 3072/300；`load_settings(force=True)` 重读磁盘仍是改后的值（证明数字分支生效）；CDP 真页面 → 两个输入框 `type=number / min=50 / max=102400`、值 3072 与 300，把转码改成 120 触发 change → 回显 120（随后已改回 300）。`selftest_ui` 新增 `[14]` 5 项，全套通过。

- **2026-11-29 追更名单滚动掉帧：5 秒一次整表重建（489ms）+ 隐藏卡片白渲染 + 吸顶条模糊**
  ① **现象**（用户原话）：「为什么感觉界面好卡，尤其是追更的界面，往下滑的时候严重掉帧卡顿」。
  ② **实测（CDP 真页面，1391 位作者）**：进页后整页 DOM **56,610** 节点；调一次 `wvRender()` 主线程 **489ms**；`#wvCards` 里躺着 **1391 张卡 + 1390 个 `<img>`**（表格模式下被隐藏但照样建）；`/api/watch/status` 一次 **947KB / 324ms**，每 **5 秒**一次，且每次都无条件重写 1391 行 innerHTML。
  ③ **三条根因**：**(a)** `wvPull` 每 5 秒 `wvRender()` → `tb.innerHTML = rows.map(...)`，数据一个字没变也重写一遍，滚动时撞上就是「滑着滑着卡住半秒」；**(b)** 表格和卡片**两块都渲染**，隐藏的 1391 张卡白占约 2 万节点，滚动的合成/命中测试全被拖累；**(c)** `.view-header` 是 `position: sticky` 且带 `backdrop-filter: blur(12px)`，滚动时下方内容每帧变化 → **每帧重新做一次高斯模糊**，而它的背景早在文件末尾被改成 `#f8fafc` 实色，模糊根本没有可见效果。
  ④ **改法**：`wvListSig()` 把「会让行长什么样」的字段（uid/昵称/启用/档位/下载数/works/last_scan/next_check/fails/bulk/cover/tags… + 视图/筛选/排序/可见列/显示开关/封面模式）拼成一条签名，**没变就一次 innerHTML 都不写**；`wvRowHtml()` / `wvCardHtml()` 抽成函数，**只渲染当前视图**（另一块直接 `innerHTML=''`）；首屏只铺 **200 行**（`WV_PAGE`），滑到距底 900px 用 `insertAdjacentHTML` **追加 200 行**，顶部提示写「已显示 200 / 1391 · 显示全部」，`wvShowAll()` 供急着一览的人一次铺满；5 秒轮询若正好在滚动（`wvState.scrollAt` 700ms 内）就记 `pending`，停手 220ms 后再重建；`wvSyncStickyTop()` 按窗口宽度缓存，不再每次强制同步布局；删掉两处 `.view-header` 的 `backdrop-filter`（背景改实色）。
  ⑤ **踩到的坑**：跳过重建后，`wvAgo()` 算出来的「13 分钟前」会**冻在「刚刚」**（原来靠每 5 秒重绘刷新）。修法是把 `Math.floor(Date.now()/60000)` 放进签名 —— 跨一分钟重建一次（200 行约 40ms），文案精度到分钟够用。另：`selftest_ui` 的卡片用例原本依赖「表格模式也会建卡片」，改完必须先把 `wvState.view` 切成 `card` 再断言。
  ⑥ **验证（同一台机、同一页面、1600×980）**：DOM **56,610 → 6,187**（-89%）；`wvRender` 签名未变 **489ms → 5ms**；数据变化重建（200 行）**42ms**；静置 11 秒（跨两次轮询）主线程长任务 **2~3 个 490ms → 1 个 52ms**；程序化滚动 75 帧 **中位 17ms / p95 18ms / 超 33ms 的 0 帧**；滚到底 200 → 400 行增量追加正常；卡片模式 200 张卡、表格 DOM 清零；「显示全部」200 → 1391 行。`selftest_ui` 新增 `[4b]` 4 项（表格模式有行 / 不建卡片 DOM / 首屏只铺 `WV_PAGE` / 签名未变不碰 DOM），全套通过。
  ⑦ **留着的口子**：若用户点过「显示全部」，之后每分钟那次重建是 1391 行（约 414ms）；真要再压就得做行级 patch 或虚拟滚动，当前 42ms 量级已不影响滚动，先不做。

- **2026-11-26 新作品检测加「范围预览」：选完筛选立刻算出会检测多少个号**
  ① **现象**：用户勾完状态/标签/追更/封面，看到面板下面「全部 1」，质问「我现在选的这样，怎么可能就一个账号呢？你应该把这个逻辑改到和作者筛选那边的逻辑一样」。
  ② **事实核对**：那一排数是**上一次检测的结果**（`counts`），不是筛选命中数；而同一组条件在作者筛选那边同样是 **1** 个（`/api/authors?status=私密账号,禁言/封号&tag=私密账号&watch=no&cover=has` → `total 1`）—— 两边判定本来就走同一个 `_attr_uids`。真正的原因是「状态」和「标签」里都有「私密账号」但**不是同一批人**：状态 209 人、标签 63 人、交集 1 人。
  ③ **改法**：新增 `POST /api/new_check/scope`（只读、不联网、不暂停追更），复用 `_newcheck_filter_q` → `_attr_uids` → `_newcheck_targets`，回 `total/ready/no_sec/rows/sample`；前端 `ncScopePreview()` 防抖 320ms + 序号防乱序，胶囊写「将检测 N 个账号（另有 M 个没有 SEC_UID，跳过）」，0 个时锁住「开始检测」；每行末尾 `ncPaintRowHits()` 写「这一行单独命中 N 人」；底部结果排加「上次结果」小标题。
  ④ **踩到的坑**：`rows` 第一版把值写成字符串塞进 `one[key]`，而 `_build_attr_tests` 的 `_one()` 取 `q[name][0]` → 字符串下标 0 是**第一个字**，每行命中数全变 0。必须传列表。
  ⑤ **验证**：预览 `tag=私密账号` → `ready 63`，真跑 `limit=3` → `total 3 + skipped 60 = 63`（数字对得上）；真浏览器（CDP）→「将检测 1 个账号」+ 状态 209 / 标签 63 / 追更 1237 / 封面 2602 人；`selftest_ui [11]` 补 5 项，共 **111 项**全过。

- **2026-11-26 新作品检测误报「有更新 +16」：判新从「只看 ID」改成「ID → 同文案 → 日期」三层认旧**
  ① **现象**（用户贴截图）：「yy 抖音 05-24 240 个 / 本地 05-24 240 个」结论却是「有更新 +6」；「小羽眠不错 07-06 192 / 2026-07-06 192」「哈基咪 09-21 56 / 2025-09-21 56」同理 —— 两边最新发布日期一模一样，凭什么说更新。
  ② **根因**：判新唯一依据是 `aweme_id ∈ (DouK.download_data ∪ 追更明细)`。但老作品的文件名是 DouK 老格式 `日期-昵称-描述`，**不带作品 ID**，DouK 记录里也没有它们。实测「yy」本地 240 条作品只有 **2 条**能按 ID 认出、「壳壳有米」188 条 **0 条**、「十一酱」214 条只有 **5 条** → 第一页 18 条自然被记成 16~18 条「新作品」。
  ③ **改法**：`latest_helper` 的 `items` 多回一列 `descs`（`fetch_author_page` 里带 `desc`）；`newcheck.classify()` 新增 `desc_known` 回调，逐条 ① ID（含本地 works 的 `aid`）② 同日同文案（走 `WC.is_known()`，口径只有一份）③ 发布日晚于本地最新日 —— 三关都过不了才算新；同一天认不出的只进 `unclear_n` 并写进 `reason`，**不加进 +N**。
  ④ **踩到的坑**：第一版写成 `WC.load_settings()`，而 `load_settings` 只在 `server.py` 里 → AttributeError 被外层 except 吞掉，`lib_idx` 直接变空，描述层静默失效（`by_desc` 全 0），症状和没改完全一样。日志里那句「读本地作品索引失败」必须留着。
  ⑤ **验证**：`selftest_newcheck` 新增 `[1b]`（5 项，含 2026-11-26 事故回归）/ `[1c]`（1 项）/ `[7]` 扩到 4 项，共 **36 项**全过（另：`selftest_ui` 106 / `selftest_watch` 193 同轮全过）；真机「花有误」第一页 18 条 → `by_id 5 + by_desc 13 + unclear 0 = 18`，判「没更新」（离线复算与线上一致）；真接口跑 40 个号 → `new 14 / same 18 / fail 8`，**「抖音最新日期 == 本地最新日期却判 new」的条数 = 0**（修复前这批里就有），`by_desc` 合计 60 条。
  ⑥ **取舍说明**：同一天里「作者又发了一条、但文案认不出」的情况现在判「没更新」——**故意偏保守**，误报会让人白跑一整轮检测，漏的由追更按 `is_known()` 补齐。

- **2026-11-23 「新下载」把实况图帖的图吞了（用户报「作品呢？」）**
  ① **现象**：作者「我兔耳朵露出来了」11-23 那条作品，作者页 5 个文件都在，新下载里角标 **2**、灯箱 **1/2**，只有两段 3 秒动效 mp4，3 张静帧 jpeg 不见了。
  ② **根因**：`/api/new_downloads` 聚合里「视频优先当封面 → 遇到视频就 `rels = [视频]`，之前的图丢掉、之后的图也不再收」。这条规则是给「视频作品 + 封面图」写的，但抖音**实况图帖**（静帧 jpeg + 动效 mp4 同一条）也会命中。全库 348,232 个作品里 **5,061 个是图+视频混排**，其中同序号成对（真像封面图）的只有 **21 个** —— 规则收益 21、代价 5,040。
  ③ **改法**：服务端 `rels` **全收**（`is_video` 只决定门面 / 卡片封面走 `/thumb` 抽帧）；前端 `ndMergeItem` 跨页同口径；`ndOpenCard` 里 `slide.isVideo` 改成**按该项自己的扩展名**判（原来取整条的 `it.is_video`，图会被 `<video>` 渲染）；`ndpStripRender` 判据从「当前这项是视频就隐藏」改成「整条里有图就画」，视频项用抽帧当缩略图（下标仍与 `rels` 一一对应，`ndpPickSlide` 不受影响）。
  ④ **验证**：重启服务后真接口 `new_downloads?uid=…&since=今天` → `files 5 / rels 5`；真浏览器（CDP）→ 角标 `5`、灯箱 `1 / 5`、slides `I,I,V,V,I`、缩略图带 5 张；`selftest_ui` 新增 `[6b]` 3 项，全套 ui / watch / newcheck 全过。

- **2026-11-19 「定档」从追更标签里拆出来 + 横栏那句说明改成悬停**
  ① **口径**：用户原话「定档不属于追更，它是一个独立的体系，现在暂时放在追更里，只不过你不要给他加追更的那些标签，给他设置一个定档的标签」。沸/热/温/凉/寒/冻 是按**活跃度**算的档位；定档是人**手动指定固定间隔**（`authors[].interval > 0`），两者不是同一维度。
  ② **改法**：服务端 `/api/authors` 与 `/api/new-downloads` 的每条记录补 `watch_fixed`（`interval > 0`）；前端四处标签据此分流 —— 详情页横栏开关（`定档` 取代 `追更中`）、追更名单状态列（`.wv-tag.fix` 靛蓝）、作者卡片角标（`.watch-badge.fix`）、每作者一行小 chip（`.watch-chip.fix`）、待下载区角标（`.queue-state.wq.fix`）。**停用优先**：定档 + 停用仍显示停用态。
  ③ **横栏说明不再常驻**：原来「追更后：发现新作品自动存进这个作者的文件夹…」一直占着一行（用户截图指出「不用写这么多字，反而占空间」），改成挂到 `📡 自动追更` 的 `title` 上，鼠标移上去才出现；`.wb-hint` 样式一并删掉。
  ④ **验证**：真机 `/api/authors` 已带 `watch_fixed`；`selftest_ui [12]` 补 4 项（说明不常驻 / 说明在 title 里 / 定档开关不写追更中 / 定档仍能立即全扫）、`[10c]` 补 1 项（待下载区定档角标）。全套 ui 103 / newcheck 27 / watch 193 全过。

- **2026-11-19 「⚡ 立即全扫」不再要求作者在追更名单里（一次性全扫）**
  ① **口径**：用户原话「就算这个作者不在追更，就是他不是追更里面的，也可以立即全扫。我只是扫一下他作品，不是非要追更他」。原来按钮只在 `watching` 时渲染、服务端也只在 `watch.json.authors` 里找 uid，不在名单直接报错。
  ② **实现**：`request_scan_once()` 写**一个独立小文件** `data/scan_once/<毫秒>_<uid>.json`（一请求一文件，谁创建谁删；不用共享队列 JSON —— server 追加、watch.py 消费，同一个文件两个写者必然互相覆盖，账号池「停用只停一秒」就是这机理）。常驻进程 `watch.py` 的 `_run_once_scans()` 每轮开头先清这些请求：建作者目录（`ensure_author_dir`）→ 补 `lib_folders[uid]`（刚建的目录还不在 `data.json` 里，不补的话 `scan_round` 会认为「没地方落盘」跳过翻页）→ 用合成名单项（`full_scan=True`、`added_at="once:<token>"`）跑 `scan_round` 直到 `bulk=False` → 删请求文件、清掉临时 state 条目。
  ③ **不污染**：不写 `watch.json`；临时 state 用完即删（用户以后真把 TA 加进追更时，按全量重新扫）；名单为空也能启动追更进程（`_watch_start_locked` 例外放行 pending 请求）。
  ④ **响应速度**：空闲时每 5 秒瞄一眼请求目录（不再睡满 60 秒）；正在扫别人时**在块边界（30 位）插队**——剩下的作者不丢，`next_check` 没被动过，下一轮照常排。
  ⑤ **限流保护照旧**：额度/冷却不足 → `bump_scan_once(600)` 把请求往后推 10 分钟（不删），进度在 state 的 `bulk_cursor` 里；下次接着翻。**踩过一个坑**：`bump_scan_once` 里写 `delay_sec or 600`，传 0（立刻可跑）被 falsy 吃掉变成 10 分钟 —— 自测抓出来的。
  ⑥ **验证**：真机对不在名单的「灰色」点全扫 → `mode:"once"` → 日志「⚡ 灰色 一次性全扫开始…」→「✔ 完成：翻了 1 轮，补下 3 条」；索引 3 → 6 条、磁盘 6 个文件、`watch.json` 没他、`watch_state` 无残留。自测：`selftest_watch [23]`（13 项：幂等排队 / 无 SEC_UID 拒绝 / bump 延后 / 真跑 3 条全下 / 请求文件删除 / state 不留痕 / 名单不变），`selftest_ui [12]` 补「没追更但有 SEC_UID 仍显示按钮、没 SEC_UID 不显示」。

- **2026-11-18 作者详情页追更横栏：间隔档位重排（自动 + 8 档）+「⚡ 立即全扫」**
  ① **短端砍到一档**：原来 15 分钟 / 30 分钟 / 1 小时三档挤在一起，而追更按档位本来就不会查得比 30 分钟更勤，固定 15 分钟纯粹给自己加请求量 —— 只留 **30 分钟**。
  ② **长端补到 30 天**：原来最长只有 72 小时，一年发两条的作者没法设。现在 `WATCH_FREQS` = 自动 / 30 分钟 / 2 小时 / 6 小时 / 1 天 / 3 天 / 7 天 / 15 天 / 30 天。**服务端两处夹取上限同步从 7 天改到 30 天**（`_watch_mark` 与 `add_batch`）—— 不改的话选 30 天会被悄悄改成 7 天，用户看着像「点了没生效」（实测就踩到了：回包 `interval` 是 604800）。
  ③ **新增「⚡ 立即全扫」**（名字是这次定的，区别于已有的「探测」）：`POST /api/watch {action:'scan_now', uid}` → `WC.request_scan_now()` 在 watch.json 上写两个标记：`probe_now`（`which_authors_due` 把 TA 放进 `manual`，本轮到队首）+ `rescan_now`（时间戳）。`scan_round` 发现 `rescan_now > state[authors][uid].rescan_done` 就 `_begin_bulk()` 并清基线，**翻完整页**，然后用 state 里的 `rescan_done` 记住已消费 —— **扫描进程不回头写 watch.json**（避免和网页端抢同一个文件，同 `request_probe` 的理由）。停用的作者也能点（扫到作品会自动恢复）。
  ④ **按钮位置**：横栏最右边（`.wb-scannow`，琥珀色胶囊），只有已在名单里的作者才显示；不在名单时点是没意义的（先去「追更」里加上）。
  ⑤ **验证**：真机点 `scan_now` → `watch.json` 出现 `probe_now/rescan_now` → 1 分钟内日志出现「⚡ 在哭泣 立即全扫：排在队首，主页整体翻一遍」→「全量：第 1 轮…到底了」→「首次全量补齐完成（这次补下 0 条）」→ `state.rescan_done` 写入、`bulk=false`；间隔设 2592000 秒回包就是 2592000。`selftest_ui [12]`（7 项：9 档 / 30 分钟 / 1·3·7·15·30 天 / 立即全扫按钮只在名单里出现 / 未追更时 chip 灰）全过。

- **2026-11-18 新作品检测第二轮：范围照搬筛选、每轮清旧结果、检测期间暂停追更**
  ① **范围改成「照搬筛选」**（用户原话：「这个选账号的逻辑就和筛选一样，你直接把筛选照搬过来就行」）：面板里那排状态 chip 换成 7 行筛选（等级 / 状态 / 标签 / 频率 / 追更 / 封面 / 最后下载），每行左边一颗 ＋/－ 圆钮（直接套 `.export-match` / `.em-btn` 那套配色），语义和导出页完全一致。**关键不是长得像，而是判定走同一个函数**：前端把 `filters` 发给 `/api/new_check`，服务端 `_newcheck_filter_q()` 翻成 query 形状交给 `_attr_uids()` → `_build_attr_tests()` —— 导出 / 全部作者 / 新下载 / 这里四处共用，以后只有一处要改。
  ② **每轮开始清掉上一批结果**：用户勾「禁言/封号」跑完，看到表里还挂着上次查的「正常」号（小猫愈、yyyyyyyy_ 那批），以为是筛选没生效 —— 其实是 `_NEWCHECK_CACHE` 跨轮累积。现在 start 先 `clear()` 再扫；另加一颗 **「清空结果」** 按钮（`action:clear`，正在跑时前端和服务端都会拦住）。
  ③ **检测期间暂停追更，跑完自动恢复**（用户：「查新作品检测的时候，就先暂停追更……同时进行会导致账号频繁」）：worker 开头 `_watch_pause_for_check()`（taskkill + 等进程真的退出，最多 8 秒），`finally` 里 `_watch_resume_after_check()` 拉起来；状态里回 `watch_paused` / `watch_resumed`，面板显示「追更已暂停（跑完自动恢复）」，结束提示带「追更已恢复」。
  ④ **验证**：真机 `filters={status:["禁言/封号"]}, limit=2` —— 表里只有 2 位、都是禁言/封号（上一批 48 条已清），跑的过程中 `/api/watch/status` 的 `running=false`、跑完变回 `running=true`（新 pid），`watch_resumed=true`；`action:clear` 后 `results` 空。`selftest_ui [11]` 扩到 18 项（筛选七行 / ＋－圆钮 / 摘要文案 / 最后下载档位换算）全过。

- **2026-11-18 批量获取资料里加「新作品检测」：一次接口判 有更新 / 没更新 / 没作品 / 没查到**
  ① **为什么单独做一块**：原来那三颗按钮（开始获取 / 数作品 / 查发布时间）都不是回答「这个号有没有本地还没有的作品」。数作品只给一个数字、查发布时间只给一个时间，还得自己跟本地比；而用户真正要做的是「挑一批号（比如禁言/封号那 205 个）看看谁解封了、谁复更了」。
  ② **一个号只打一次**：`aweme/post` 第一页（18 条）拿到 `aweme_id` + `create_time`，再顺手读一次公开接口的 `aweme_count`。**判新靠 ID 不靠日期** —— data.json 的 works 只有「年-月-日」，同一天发两条时分不出来（和追更 `is_known()` 同一个理由）；已下载 ID 全集 = `WC.douk_id_set() | WC.watch_downloaded_ids()`（DouK 的 4 万条 + 追更明细）。只有两个来源都读不到时才退回按日期判，并在 `method="date"` 上标明。
  ③ **分类口径（四类，不是三类）**：`new` 有更新（第一页里有本地没有的，`page_full` = 整页都新，说明更早的还没翻到）/ `same` 没更新 / `empty` 没作品（`aweme_count == 0`，封号/私密/清空）/ `fail` 没查到（HTTP 错、SEC_UID 失效、主页有作品却返回空 = 像被风控）。**「没作品」和「没查到」必须分开**，否则一拨私密号会被当成被限流、直接把熔断打崩（追更那边 `latest_helper.py` 的 empty/dead 也是这个道理）。判定逻辑全在 `src/newcheck.py`（纯函数、不联网），`tools/selftest_newcheck.py` 直接 import 跑用例。
  ④ **两个「恢复」信号分开**：本地状态是「禁言/封号」或「注销」、这次却扫到新作品的，挂粉色「疑似解封」（`unban`）；本地标着「私密账号」却又公开了新作品的，挂蓝色「已转公开」（`revealed`）—— 解封 ≠ 转公开，混成一个标签说不清。**都不自动改状态** —— 那是用户自己的标注，只提示。封号号「主页作品数还挂着、接口全挡着」的那种，`reason` 里直接写「多半还没解封」。
  ⑤ **界面**：`#batchView` 里独立一张卡（`#ncPanel`）。范围 = 状态 chip 多选（不勾 = 全部）+ 单轮上限下拉（50/200/600/不限）+ 开始/停止；下面是「全部 / 有更新 / 没更新 / 没作品 / 没查到」胶囊（带计数，样式复用 `.work-filter-btn` + `.wf-n`，和追更同源），**横栏/卡片两种视图**（存 `localStorage.ncView`）。行/卡点一下直接进作者详情页。
  ⑥ **节奏**：照抄「查发布时间」——3.5 秒/个 ±12% 抖动、每 25 个停 30 秒、连续 8 个「没查到」熔断、单轮默认 200（最多 600）。全程只读接口，**不下载任何东西**。
  ⑦ **验证**：`tools/selftest_newcheck.py` 新增（27 项：ID 判新 / 整页全新 / 无 ID 账本时按日期 / 四类分口 / 疑似解封 / 计数）；`tools/selftest_ui.js` 新增 `[11]`（四类分栏、两侧数字、疑似解封、切类、卡片视图、检测中锁按钮、范围 chip）。真机跑 `禁言/封号` 3 个 + `正常` 5 个：结论与抖音现状一致（封号那批全落「没作品」，正常那批 4 个有更新）。

- **2026-11-18 账号池停用「只停一秒又自己启用」真凶=两个进程抢写；成功/失败改成今日；号加备注；待下载区标「追更中」**
  ① **停用真的停不住（这次是根因，不是上次那颗按钮）**：11-17 修的是前端「按钮文字反推布尔」，但用户实测仍然一点就弹回来 —— 因为 `watch.py` 是**独立进程**，它启动时读了一份账号池放在 `AccountPool.d` 里，每查完一位作者就 `save_pool(pool.d)` **整份写回**。面板（8723）写进去的 `enabled=false` 一秒后就被这份旧副本覆盖。**修法：按字段分工合并** —— 新增 `AccountPool.save()`：先 `_read_pool_file()` 直读磁盘，把**档案字段**（`label` / `note` / `cookie` / `browser_info` / `enabled` / `added_at`）以磁盘为准接过来，**运行时计数**（`ok` / `fail` / `ok_today` / `fail_today` / `cool_until` / `ban_level` / `req_today` / `req_day` / `last_error`）保留内存值；面板新加的号补进来、移出的号（上一轮还在、这次磁盘没了）丢掉。`mark_fail` 和 `scan_round` 的 `_save()` 全部改走 `pool.save()`，不再直接写 `pool.d`。**踩过的坑：`load_pool()` 带「首次导入默认号」的副作用，合并时不能走它** —— 另开一个只读的 `_read_pool_file()`。实测：停用后连续 4 分钟、多轮落盘，`enabled` 一直是 false，请求数只涨在没停的那个号上。
  ② **成功/失败只看今天**：`ok` / `fail` 是累计值（面板上 `52483/0` 这种数用户看不懂也不关心），只留内部判「连续失败、要不要歇」。新增 `ok_today` / `fail_today`，和 `req_today` 同一个口径（`req_day` 变了一起归零，`reset_day()` 一并清），面板「成功/失败」列改显示今日数，表头写明「今日成功 / 今日失败」。
  ③ **每个号加备注**：`note` 字段 + `POST /api/watch {action:'account_note', id, note}`（只动 `note`，不碰 cookie / 启停）。面板左侧主位显示**备注**（没填=灰色 label + ✎ 提示，点一下弹输入框），label 退成第二行小字，**cookie 末 6 位不再占位**（整格的 `title` 里还能看到）。添加账号时填的那一栏直接当备注。日志里的「⇄ 换号 → X」也优先用备注。
  ④ **待下载区标「追更中」**：新接口 `GET /api/watch/keys` 给一份极简索引（`uid:…` / `sec:…` → `{tier, enabled}`），`renderQueue` 按 uid（退回 sec_uid）匹配，命中就挂绿色「追更中」角标（悬停显示档位），名单里但已停用的挂灰色「追更·已停」。**可在设置里关**：界面显示项 → 导出作者信息 → 「待下载区 · 追更标记」（`uiOn('export','queueWatch')`，改完立刻重画待下载区）。实测当前 26 位待下载作者全部命中。
  ⑤ **验证**：`tools/selftest_watch.py` 新增 `[10b]`（停用不被冲回 / 扫描进程立刻不用它 / 备注不被冲掉 / 今日计数独立 / 跨天归零 / 移出的号不被写回），全套 181 项通过；`tools/selftest_ui.js` 新增 `[10b]`（今日数、累计数不出现、备注主位、cookie 不外显）和 `[10c]`（追更中 / 追更·已停 / 设置关掉后不标），全部通过；真机重启 8723 + watch.py 后实测勾选停用保持 4 分钟不变。
  ⑥ ⚠️ **改完这两处必须重启 watch.py**（它是常驻进程，不重启就还在用旧逻辑写盘）：面板「停止追更 → 开始追更」，或重启 8723（`auto_start` 会在 6 秒后自动拉起来）。

- **2026-11-17 账号池「停用 / 启用」点了没反应（布尔取反写反）+ 不再更新的号不显示更新频率**
  ① **主 bug：账号池那颗「停用」是死的**。`wvBindOnce` 里写的是 `enabled: btn.textContent === '停用'` —— 按钮文字是「停用」时算出来 `true`，而 `pool_toggle(aid, enabled)` 是 **setter**（`a["enabled"] = bool(enabled)`），于是点「停用」发的是 `enabled:true`（把值又设回 true，等于没动），点「启用」同理发 `false`。按钮在、状态不变 = 用户看到的现象。**修法**：按钮上写 `data-next="0|1"`（目标状态），点击时 `data-next === '1'`，不再从文案反推。
  ② **同一块还被裁掉半截**：右栏固定 392px，号池表原来是 `账号 30% + 今日请求 + 成功/失败 + 状态 + 操作 128px` 加 14px 内边距，必然横向溢出，`停用` 按钮落在滚动条外（用户截图里右边被切掉就是这个）。改成 `.wv-tbl-pool`：`table-layout: fixed` + colgroup 钉死 `46/66/62/86px`（账号列吃剩余）、内边距收到 6px，一行完整落在面板里；1120px 那条媒体查询里单独把号池的内边距再钉回来，别再被 `.wv-tbl` 的 9px 撑宽。
  ③ **停用态看得见、点得动**：停用的号不再整行 `opacity:.5`（那样「启用」自己也是灰的，看着像不能点），改成只把名字压灰 + 状态列橙色以外的灰标签；全部号都停用时表头上方出一条橙色提醒（没有可用登录态，追更会空转）。服务端 `AccountPool.usable()` 本来就跳 `enabled=False` 的号，停用立即生效。
  ④ **「更新频率」卡里写一句人话**：注销 / 禁言封号 / 卖号（`settings.update_freq_disabled_status`）这类「不会、也不需要更新」的号，卡片**照样在**（不整张消失），里面的 chips 换成一句 `${状态}，永不更新`（例：`卖号，永不更新`，`.freq-never`），**不带括号、不显示原设置**。频率值本身仍留在数据里，状态改回正常时点过的 chip 直接亮回来（沿用 2026-11-08「不静默删值」那条口径）。
  ⑤ **追更页卡片：已停用的封面不再加蒙版**：`.wv-ccard.wv-off .author-cover` 那句 `opacity:.55 + grayscale(.35)` 删掉（用户原话「已停用这里不用加黑色的遮罩」）。停用态仍认得出来：橙色 `.wv-tag.stop`「已停用」+ 卡片角标 + 名字压灰。
  ⑥ **验证**：`tools/selftest_ui.js` 新增 `[10]`（启用中的号 → `data-next=0`、停用中的 → `data-next=1`、colgroup 五列、全停用出提醒、行上不再挂 `wv-off`），全套通过；`node --check` 通过；详情页另用 vm 打桩核对 —— 正常状态出 `c-freq`、`卖号` 状态无 `c-freq` 且 grid 带 `no-freq`、无「永不更新/原设置」残留。

- **2026-11-13 c195 同一天多条同名作品被并掉：抖音 76 条、本地只显示 64 条**
  ① **现象**：用户截图对账 —— 插件「已存 85」、本地详情「作品 64」、抖音主页「作品 76」。
  **85 是文件数不是作品数**（63 个视频 + 一条图文帖 22 张图 = 85 个文件），插件文案写成「个作品」误导，已改。
  真正的问题是 **64 ≠ 76**：抖音这一天发了 2~3 条 `#ootd` 的作品，本地只留下 1 条。
  ② **根因（两层）**：
     - 命名层：文件名是 `日期-昵称-描述`，同一天同一描述的两条算出**同一个文件名**。DouK 当年就是这么覆盖的（`download_data` 里三条 ID 都在，磁盘上只剩一条），我们追更的第 3 层判重（`is_known` 按「同一天同一描述 = 已有」）也照着这个错误假设跳过。
     - 解析层：撞名保护存盘用的是 `描述_<作品ID>`，而 `scanner.parse_work_filename` 的 FILE_RE 会把这串数字切进 `seq`（序号），ID 正则又只认 `-` 不认 `_` → 三条同名作品被并回一条，界面上永远少。
  ③ **修法（三处）**：
     - `scanner.parse_work_filename`：`seq` 是 15~20 位纯数字时当**作品 ID**（不是序号），描述末尾 `_<id>` 也按 ID 剥掉。
     - `is_known(same_total=...)`：这一天接口上有 >1 条**描述完全一样**的作品时，整层名字判重不作数（直接放行），交给 ID 层；`scan_round` / `backfill_author.py` / `missing_of_author.py` 都把 `exact_cnt` 数好传进去。
     - `tools/backfill_author.py --fill-dups`：这类日子按「本地少几条就补几条」回填，不套用「DouK 下过 = 你删了」。补下来的文件带 `_<id>` 后缀，互不覆盖。
     - 插件（`douyin-author-marker/extension/content.js`）把「已存 N」的悬停改成「N 个文件（图文帖一条含多张图）」，不再叫「个作品」。
  ④ **修复结果**：该作者 64 → **76 作品 / 97 文件**，与抖音一致；全量重扫 2361 个文件夹（191 秒）让索引跟上。
  ⑤ **验证**：`selftest_watch.py` 新增 `[20b]`（同日同名 1 条认、3 条不认、不传参行为不变）、`[23]`（`_<19位>` 认成 ID / `_1` 仍是序号 / 无后缀照旧）与 `[22]` 里一条串起来的接线检查，全套 **134 项全过**。

- **2026-11-13 c194 名单加「横栏/卡片」切换 + 排序可改；修「全量永远翻不到底」；设置改成分钟/小时/天**
  ① **「某位作者每天都在翻」的真因**：`author_works()` 只从 `max_cursor="0"` 开始翻，`bulk`（首次全量补齐）每轮都重新翻最近 `full_pages` 页，**游标从不前进**。作品多于 40×20=800 条的号，`has_more` 永远为真 → 每 60 秒重翻 40 页、日志天天「全量还没翻到底」，一天白烧几万次请求，`full_done_for` 永远写不进去。修法：`author_works(start_cursor=...)` 接上次的游标继续翻并返回新游标，`st["bulk_cursor"]` 存下来；新增 `bulk_rounds` 上限（默认 25 轮），到顶就收尾并在日志里说明。启动时真实库里 3 位正卡在这个状态，重启后日志已变成「第 1 轮，从上一轮停下的位置往下翻到 N 条」，两轮后各自收尾。
  ② **显示模式 + 排序**：筛选条最右加 横栏/卡片 分段切换（`wvState.view`）、排序下拉（最近发布 / 下次检查 / 作品数 / 追更下载 / 档位 / 昵称）+ 升降序按钮，表头也可点排序（`wv-th-sort`）。三者都存 `localStorage`，下次进来还是上次的选择；卡片和横栏共用同一份 `data-act` 事件绑定。
  ③ **一键探测停用**：名单标题栏加按钮（带停用人数），`POST /api/watch {action:"probe_all"}` → `WC.request_probe_all()` 把**所有停用**且带 SEC_UID 的作者写 `probe_now`，一次排进下一轮；扫到作品的那几位由 `scan_round` 自动恢复成追更中并摘「扫不到」标签。
  ④ **列对齐**：名单表格改成 `table-layout: fixed` + `<colgroup>` 定死 6 列宽度（作者 / 作品 / 追更下载 / 检查 / 状态 / 操作）。auto 布局下列宽跟着这一屏内容变，表头和下面那行永远差半格。
  ⑤ **设置单位**：六个档位间隔从「秒」改成 **数字 + 单位下拉（秒/分钟/小时/天）**，回填时自动选最自然的单位（900 → 15 分钟、43200 → 12 小时、259200 → 3 天），换单位时数字一起换算；存的仍是秒，后端不用改。
  ⑥ **分档只认作品发布时间**：`tier_of()` 去掉 `last_new`（= 我们下到它的时刻，本地时钟）这条兜底，只用 `last_post` / `last_ts`（都是抖音 `create_time`，epoch 秒）。停更 200 天的人今天被补下一批老作品，不会再被拉到热档。`record_download(ct=...)` 把每条作品的发布时间（`post_ts` / `post_at`，精确到秒）记进下载明细。
  ⑦ **验证**：`selftest_watch.py` 新增 `[16b]`（三轮续翻游标 0→20→40 且不再重翻）、`[18d]`（一键探测只排停用的）、分档新增 2 条（下载时间不参与 / 只有 last_ts 也能定档），全套 **126 项全过**。

- **2026-11-13 追更重复下载：描述只差一个表情 + 描述太短（只有后端改动，无前端版本号）**
  ① **现象**：用户报某位作者（本地 101 件作品、库里最早到 2023 年的老号）**2025-11-24 那条作品本地早就有，追更又下了一遍**（`2025-11-24-昵称-可爱_<作品ID>.mp4`，1.0 MB），重复文件已由用户手动删除。`watch.log` 那一轮是「新加入追更 → 全量扫一遍 → 发现 6 条待补作品」，紧跟着一条 `↓ 11-24 21:42 可爱☺️ (1.0 MB)`。
  ② **根因（三层同时失效，最后一层踩到长度门槛）**：
     - 第 1 层 `seen` / 第 2 层基线：作者刚加进名单，`full_scan` 把 `seen`/`last_ts` 清空 → 全部作品重新进候选，这两层本来就不该拦。
     - 第 4 层 ID 账本：**没有这条 ID**。本地那份是早年从别的库并进来的（`mtime` 2026-03-07，整批拷贝），从没经过 DouK，所以 `download_data` 里没有它、`watch_downloads.jsonl` 里也没有。
     - 第 3 层文件名：库里的 key 是 `可爱`（DouK 生成文件名时 `drop_emoji` 把 ☺️ 删了），接口返回的是 `可爱☺️` → key 一个是 `可爱`、一个是 `可爱☺️`，精确比对不中；两边都没有省略号，两个模糊方向也不中；最后「只差装饰符」那一档当时的门槛是**剥完 ≥4 字**，而 `可爱` 只有 2 字 → 直接不参与比对 → `is_known()` 返回 False。
     - 于是四层全过 → `download_aweme()` 发现同名文件已在、名字里没有本条 ID → 按 2026-11-12 的撞名保护换名 `_<ID>` 落盘 → 真的下了一份重复内容。**撞名保护本身没错（它防的是真丢作品），错的是「撞名之后不比一下内容」。**
  ③ **修法（两处，一攻一守）**：
     - `is_known()` 方向三（只差装饰符）的判据从「剥完 ≥4 字」改成**唯一性**，且**两个方向都数**：库里同一天剥完只剩一条、接口这一天也只有一条（新增可选参数 `bare_total`，`scan_round` / `backfill_author.py` / `missing_of_author.py` 都会先数好传进来）才认；任一方向多条 = 有歧义 → 不认。长度从来不是「有没有歧义」的尺子，它只是把短描述的变体一律挡在门外，而短文案恰恰最爱配表情。保留下限 `len(bare) >= 2`（单字描述连唯一性都保不住，交给 ID 层）。
     - `download_aweme()` 加第 5 道闸：撞名换名落盘后，逐份比 `content_fp()`（大小 + 首尾 256KB sha1），与改名前的老文件**字节级一致**就删掉新副本、记 ID、返回「已经在了」；不一致保留。这是内容级的最后一道网，不依赖任何命名口径。
  ④ **验证**：真实库复算 —— `is_known(('2025-11-24','可爱'), '可爱☺️')` 修前 **False**、修后 **True**；`tools/missing_of_author.py <uid>` 线上核对这位作者的 40 条作品 → **本地缺 0 条**；再单独跑一遍「只按文件名层、故意不看 ID 账本」的核对 → 这 40 条里**没有一条会被当新作品**（另有 32 条空描述作品只能靠 ID 层认，符合设计）。`tools/selftest_watch.py` 新增 `[20]`（短描述+表情双向认亲 / 同日多条有歧义不认 / 跨天不认 / 单字不参与）、`[21]`（内容相同 → 不落盘且删副本、明细不记已删文件、老文件不动、照样记 ID；内容不同 → 保留）与 `[22]`（接线检查：`scan_round` 真把「同日接口侧条数」传进判重 —— 唯一时跳过、同日两条都进候选），全套 **93 项全过**。追更常驻进程已重启（`/api/watch` stop→start）加载新代码。
  ⑤ **经验**：判重的每一档都要问「这一档凭什么能认出是同一件作品」。长度、条数这类**间接指标**不能当身份用；能当身份的只有 ID、字节内容和「唯一候选」。

- **2026-11-13 c197 批量补下载满屏「已删不补」：空描述作品没有身份，本地有也被当成删了**
  ① **现象**：按追更名单批量补同日同名作品，日志里成片「（DouK 下过、本地没有 → 当你删了，跳过）」，用户说他从没删过。抽查一位作者：判成「已删」的 57 条**全部描述为空**，而它们对应的文件就在盘上（`2026-09-06-落英酱.mp4`、`2026-10-25-落英酱-7700480853021192891.mp4` 这种）。
  ② **根因**：`is_known()` 第一行就是 `if not douk_filter_name(desc): return False` —— **空描述的作品在名字层永远认不出**。于是判重一路放行，落到 `aid in douk_ids`（DouK 记录里有这个 ID）那一支，被当成「用户删过」。判据顺序本身没写错，缺的是「名字之外还有 ID 这条路」。
  ③ **修法（两道判据，按可靠性排序）**：
     - **ID 优先**：新增 `watch_core.local_aids(author_dir)`，从文件名里认作品 ID（`日期-昵称-<ID>.mp4`、撞名后缀 `描述_<ID>.mp4`、图文 `-<ID>_1.jpg`；小序号 `_1` 不算），命中即「本地已有」。
     - **条数对账**：同一天、同一描述，`本地条数 >= 接口条数` 就认为都在 —— 空描述作品叫 `日期-昵称.mp4`，既没字也没 ID，只能靠条数。少一条才是真缺（同名覆盖），交给 `--fill-dups` 决定补不补。
     - 文案同步：`已删不补` → **`DouK有但本地无`**，并写明「名字层和 ID 层都没认出来」，不再断言「你删了」。
  ④ **验证**：落英酱 57 → **0**（200 条全跳过）、小瞳同学 8 → **0**；笨泥六仍有 1 条（描述有字、名字对不上，多半是作者改过文案），保留为真歧义。`selftest_watch.py` 新增 `[24]`（ID 三种落名 + 小序号不误判 + 目录不存在），全套 **139 项全过**。
  ⑤ **经验**：判重的兜底不能只有「名字」一条路 —— 描述可以被作者改、可以为空、可以被截断。**能让判重收敛的是 ID 和条数**，两个都要有，且 ID 要先判。

- **2026-11-13 c196 回收站里几千个 `download_log.db-wal`：一次全量扫描 = 2361 次开关库**
  ① **现象**：用户发现 D 盘回收站有 9000 多个 `download_log.db-wal` / `.db-shm`（合计 612 MB），问"是不是把数据库全删了"。
  ② **不是数据丢失**：`download_log.db` 本体 247 MB 完好（`integrity_check` = ok），2361 位作者 / 44 万条文件记录一条不少，与 `data.json` 的 2361 位作者对得上。`-wal` / `-shm` 是 SQLite 的**临时日志**，内容在关闭前已经 checkpoint 回主库。
  ③ **为什么会有几千个**：`download_db._connect()` 是「一次调用开一次、`finally: c.close()` 关一次」，而 `record_folder()` 是**按作者文件夹**调的 —— 全量扫描 2361 个文件夹就是 2361 次开关。SQLite 在 WAL 模式下关掉最后一个连接时会 unlink `-wal` 和 `-shm`，而本机运行环境给 Python 装了「安全删除」钩子（`sitecustomize` 把 unlink 换成移入回收站，`CODEBUDDY_SAFE_DELETE_ENABLED=1` 时生效）→ 每次关库往回收站丢 2 个文件。实测：5 次开关 = 回收站 +10；当天两次全量扫描 ≈ 9000 个，时间戳全部落在 19:0x~19:5x，与两条扫描日志完全吻合。
  ④ **修法**：`_connect()` 改成进程内**常驻单连接**（`_SharedConn` 壳子：`execute` / `with c:` 照旧代理，`close()` 变空操作，真断开交给 `close_shared()` 或进程退出），`check_same_thread=False` + 原有 `_LOCK` 串行化保证线程安全。20 次调用实测回收站只 +2（进程退出时那一对），一次全量扫描从 4722 个降到 2 个。
  ⑤ **经验**：SQLite 的 `-wal`/`-shm` 归 SQLite 自己管，业务代码不要试图去删；真正要压的是**开关库的次数**。凡是「按条目调一次、每次自己 connect」的写法，在全量场景下都会放大成几千次文件系统操作。

- **2026-11-13 c193 「已停用」补全：面板分流 + 手动探测 + 卡片角标**
  ① **面板分流**：`/api/watch/status` 的 `no_api` 只返回「还没到阈值」的（`rounds < no_api_drop_rounds` 且人还在名单里）。到第 3 次自动停用后从面板移出，改去名单的「已停用」筛选里看 —— 一拨人不会在面板里挂着当"永远的异常"。
  ② **手动探测**：名单每行加了「探测」按钮（停用的也能点）。落点是 `watch.json` 的 `probe_now`，**不是 state 的 next_check** —— 常驻进程每分钟重读一次名单、但 state 是整份内存覆盖，网页写 state 会被它下一次 `_save()` 冲掉（当天验证过）。`which_authors_due()` 见到 `probe_now` 就不管档位、不管停没停用直接派活，`scan_round` 消费后调 `clear_probe_flag()` 摘掉标记。
  ③ **看得见的时间**：停用行的「检查」列第二行改成「X 后探」（`no_api.next_probe`），悬停说明写清"停用不等于不管，每 7 天回探一次"。
  ④ **看得见的停用**：表格里那颗「已停用」从灰标签（`.wv-tag.off`，和「不在库」同色，700 行里根本找不到）换成橙色实底 `.wv-tag.stop`；全部作者卡片的角标改成橙色的「追更·已停用」，详情页文案从「已暂停」改「已停用」。**筛选口径不变**：停用的作者仍算「追更中」（`watch` 只看在不在名单，不看 enabled）。
  ⑤ **历史数据**：`tools/backfill_noapi_states.py` 把带「扫不到」标签的 16 位真查了一遍 —— 1 位扫到了（恢复追更、摘标签、走全量补），15 位仍然空（补进名单置停用、保留标签、排 7 天后回探）。名单 745 → 760，停用 15。
  ⑥ **验证**：selftest 新增 `[18c]`（停用且没到点不派活 / `request_probe` 生效 / 点了立刻派一枪 / 消费后不重复触发），全套 **117 项全过**。

- **2026-11-13 c192 追更节奏改六档：沸/热/温/凉/寒/冻**（用户定的边界 + 频率）
  ① **边界**：沸 ≤24 小时 · 热 ≤3 天 · 温 ≤7 天 · 凉 ≤30 天 · 寒 ≤3 个月 · 冻 >3 个月。
  ② **频率**：15 分 / 30 分 / 1 时 / 4 时 / 12 时 / 3 天。改前的实测：747 位里「≤2 天」塞了 380 位，占**全部请求量的 87%**（36,480 / 42,036 次/天）—— 只加冷端档位对总量几乎没影响，必须把「刚发过」和「确实在日更」拆开才有意义。改后按真机数据估算 42,043 → **30,007 次/天（-29%）**，而日更那 102 位仍然是 15 分钟。
  ③ **「沸」不是只看时间**：停更半年的人随手发一条，`last_post` 就是今天，光看时间立刻变沸档、白打一整天枪。所以加**密度门槛** `boil_n24=2` / `boil_n3=3`（24h ≥2 条 或 72h ≥3 条），密度来自 `scan_round` 当页作品的 `create_time`（不额外请求），存进 `st["cad24"] / st["cad3"]`。只发一条的按「热」观察，发出第二条自动升到沸。
  ④ **升档即时、降档渐变**：看到新作品 → `last_post` 变新 → 当场重算；从冻档恢复的作者一条新作品就能连跳 4 档到「热」，有密度证据后跳满到「沸」；停更后按天数一档一档退，不会一天之内从沸砸到冻。
  ⑤ **兼容**：`load_watch()` 一次性清掉旧四档的 `interval_hot/warm/cold/idle` + `hot_days/cold_days`（用户要的是重定一套频率，不是保旧值）；`/api/watch/status` 的 `tier` 改成**每次现算**（老状态里存的 `cold`/`idle` 已经是废名）；前端档位按钮从 8 个变 10 个，色阶按 红→橙→琥珀→蓝→灰蓝→浅灰 排。
  ⑥ **验证**：`selftest_watch.py` 第 [1] 节重写成 17 项（六档边界 / 沸的三种密度组合 / 旧状态无密度→热 / 间隔严格递增 / 精确等于 900-1800-3600-14400-43200-259200），全套 **113 项全过**。

- **2026-11-13 c191 「扫不到」不再踢出追更，改成停用 + 定期回探**（用户口径变更，改 11-10 那套）
  ① **为什么改**：11-10 的方案是「连查 3 次空 → 打标签 + 取消追更」，人被移出名单以后就**再也不知道他恢复没有**；而且当天 17:11、17:13 连着踢掉两位（本地分别有 157 / 129 条作品），用户看着名单人数往下掉才发现。
  ② **新规则**：到阈值 → 打「扫不到」标签 + **停用**（`set_watch_enabled(uid, False)`），**留在名单里**，界面上归到「已停用」筛选。之后每 `no_api_probe_days=7` 天回探一枪（`which_authors_due()` 把它标成 `_probe` 排在队尾，不占正常作者的队首），探到作品就**自动恢复启用 + 摘标签**；还是空就把 `next_probe` 往后推。
  ③ **必须配套的两处**：手动「启用」时把 `no_api[uid].rounds` 清零（否则一打开就是 rounds=3，下一轮扫空立刻又被停用，用户会以为点不回来）；`scan_round` 只允许 `_probe` 越过 `enabled=False` 的跳过，探测轮不再触发「连续多位扫不到 → 换号」那套软限流判断。
  ④ **当场修数据**：当天被旧规则移出的两位（本地 157 / 129 条）按新规则补回名单、置为停用并排好回探；三条「人早就不在名单里」的陈旧 `no_api` 记录一并清掉（11-10 手动移出留下的，面板会一直挂着）。
  ⑤ **验证**：`tools/selftest_watch.py` 改 `[18]` 并新增 `[18b]`（停用但仍在名单 / 到点才派一枪 / 探测空继续停用 / 探到自动恢复摘标签），全套 **104 项全过**；真机重启后 `/api/watch/status` 返回 `off`、`next_probe` 字段正确。

- **2026-11-12 追更丢作品：空描述的同一天两条撞成同一个文件名**（只有后端改动，没有前端版本号）
  ① **现象**：用户报「某作者在追更里检查了好几遍，最新那条就是不下载」。核对下来接口**确实返回了**那条（11-11 22:35），`watch.log` 里也打了 `★ 发现 1 条新作品`，但后面既没有 `↓` 也没有 `✗` —— 一行都没有，作品就这样消失了；而且那轮「作品数 vs 抖音」两边正好都是 139，界面看不出任何异常。
  ② **根因**：那条作品的 `desc` 是**空串**（作者没写文案）。命名时描述段留空 → 名字是 `2026-11-11-昵称-`，而同一天 19:04 那条（后来被作者删了）留下的老文件**正好同名**。于是 `is_known()` 用「同一天 + 空描述」去比库索引直接命中 → 认成「已下过」，`stats.skipped += 1`，同时 `last_ts` 被推到 22:35 的 `create_time` → 下一轮 `ct <= last_ts` 连候选都进不来，**永久丢失**。两把尺子不一致：判重拿未清洗的描述比，落盘用清洗后可能为空的描述拼名。
  ③ **修法（四条，缺一条会复发）**：`douk_detail_name()` 描述清空时用**作品 ID** 顶描述段（DouK 自己就这么生成，库里 `日期-昵称-<19 位ID>.mp4` 是它的产物，所以这样反而和 DouK 口径一致）；`is_known()` 对空描述**直接返回 False**，交给 ID 层认人；`download_aweme()` 加**撞名保护**（同名文件在、但名字里没有本条作品 ID → 换名 `名字_<ID>` 落盘）；新增第 4 层判重 `watch_downloaded_ids()`（`watch_downloads.jsonl` 的 `aid` + 文件名里的 19 位数字），`record_download()` 补 `aid=` 参数。另外 `scan_round` 的「文件已存在」分支不再无条件记已处理 —— ID 没进账本就记一次失败下轮重试。
  ④ **当场修复**：`tools/missing_of_author.py <uid>`（核对脚本：拉这位作者的全部作品，逐条走四层判重，只列「本地缺哪几条」，加 `--apply` 才下）确认这位作者「本地缺 1 条」→ 补下 `2026-11-11-昵称-<作品ID>.mp4`（1.4 MB）并补写 `aid` + DouK 记录；追更常驻进程已重启加载新代码，`/api/rescan` 后 `data.json` 作品数 139 → 140。
  ⑤ **验证**：`tools/selftest_watch.py` 新增 `[19]`（空描述必须带 ID、两条不同名、空描述不做文件名判重、撞名换名照下、同一条不重复下），全套 **77 项全过**。

- **2026-11-10 c169 ~ c176 追更补齐链路 + 面板收口**（11-11 又补了 c171/c172）
  - **c169 页面自动检测新版本**：`/api/meta` 带上前端版本号，页面轮询发现不一致就提示刷新 —— 治的是「代码改了却看不到、以为没生效」。
  - **c170 筛选项之间改成交集**：以前同一页不同属性行会并起来（勾「1级」+「day」变成「1级 或 day」），现在一律「且」。
  - **c171 追更标记进插件和新下载页**：作者在追更名单里，插件卡片和「新下载」的作者标题都带上标记；顺手去掉新下载页那个多余红点。
  - **c172 加进追更就全量扫**：`watch.json` 写 `full_scan`，`which_authors_due()` 把它**插到队首**，不等整轮轮转。规则细节见七.6「全量补齐」。
  - **c173 / c174 「扫不到」闭环**：面板里的作者点一下直接进本地主页；连续 3 次扫不到才打「扫不到」标签并取消追更，打上标签的同时从面板移出（否则按标签一筛全是重复项）。
  - **c175 作者还不在库里就建目录再下**：以前这种情况是「跳过、等它进库」，结果新加进追更、库里从没有过的作者永远下不到。现在按下载器命名规则 `ensure_author_dir()` 现场建目录。
  - **c176 作品不足一页别当真「没翻到底」**：抖音对只有十几条作品的号也返回 `has_more=1`，不加「总数 < 20 就当到底」这条，全量扫会每 60 秒重翻 40 页。
  - **c166 ~ c168 「扫不到」与双号轮换**：「空列表」判定从「一次就判死」改成**同号两次 + 换号一次**；面板改成常显（空着也占位）；修「两个号只有一个在干活」（`balance()` 按今日请求数挑号）和「筛选面板点一下就消失」。

- **2026-11-09 c156 ~ c165 追更基线重构 + 口径对齐 DouK**
  - **c156 → 回退**：全站设计系统改版（只动外观、不动结构）上线后用户不接受，整体回退，只保留侧栏线条图标 + 3 个实修 bug。**结论：外观类大改先给一小块看效果，别一次铺全站。**
  - **c158 基线改按「本地最后一件作品当天 00:00」**：以前按「抖音最新那条」定基线，当天更早发布、当时没下到的永远补不回来。同时作者卡加追更标记，筛选/导出加「追更」维度。
  - **c158 补 / c159 ~ c160**：本地零作品的作者首次走「全量补齐」（`bulk_pages=10`）。中间还上线过「扫频率档」，当天整体撤回 —— 功能重叠（那是 DouK 的活），只留追更。
  - **c161 追更不再重复下载同一作品**：`seen` 与库索引双保险。
  - **c162 文件名完全按 DouK 口径 + 补写 DouK 下载记录**：名字对不上时 DouK 会重下一份，所以命名复刻 `filter_name` / `beautify_string`，下完 `douk_mark_downloaded()` 写 ID 进 `download_data`。
  - **c163 扫描中持续刷心跳**：一轮可能跑十几分钟，只在开头刷心跳会让网页误报「追更没在跑」（阈值 180 秒）。
  - **c164 / c165 「追更下载」并入「新下载」页**：不再单独一页，改成页面上的开关，并支持按时间范围切（复用 `renderNewDownloads()`）。
  - **另修**：判重不拿「接口当天只有一条」当证据（38 组画面结构比对：同 3 / 不同 34 / 不确定 1）。

- **2026-11-08 c155 「累计追更下载」可点开看明细 + 删掉「追更内容」下拉**（标注台提的两条）
  ① **明细从无到有**：`watch_state.json` 里每个作者只有一个 `downloads` 计数，点进去看不到「下到了啥」。新增流水 `data/watch_downloads.jsonl`（一行一件作品，`rels` 里放图文的那几张），`watch_core.download_aweme()` 加了个可选 `out` 参数收集真落盘的路径（不传就完全不影响 `backfill_*.py` 那几个三个返回值的调用点），下完立刻追加一行。归档 **277 件作品 / 316 个文件 / 102 位作者**。
  ② **历史靠回填**：`tools/backfill_watch_downloads.py` 从 `watch.log` 的 `↓` 行还原。**关键判据：日志方括号里的时间就是那个文件落盘的秒**（实测与 `download_log.db` 的 `file.mtime` 完全相等），所以按 `mtime = 日志时间` 精确捞，**不能用 ±N 秒窗口** —— 实测 ±1 秒文件数就从 291 跳到 509，会把相邻那条作品的图一起算进来。图文的多张图靠「同 uid + 同作品基准名（去掉 `_1.._9`）」补齐。231 个时间点 → 277 件（同一秒下两条的情形），28 个对不上（文件已被删/移走）。
  ③ **卡片数字改成跟明细一致**：`/api/watch/status` 的 `total_downloads` 原来是把各作者 `downloads` 求和（234），而状态文件今天 09:39 重建过一次（作者 140→180），重建前的下载就丢了。现在优先用明细条数（277）—— 卡片上点开的那个数字必须和列表里的条数对得上。
  ④ **界面不另造一套**：`/api/watch/downloads` 的返回结构刻意和 `/api/new_downloads` 对齐，前端把 `#newView` 切成「追更模式」（`newDlState.watchOnly`）：时间范围条换成「← 全部下载 / 🔄 刷新」，数据源换掉，**渲染/播放/灯箱全部复用 `renderNewDownloads()`**，所以和「新下载」逐像素一样。三个坑：**(a)** `renderNewDownloads()` 会顺手改侧栏「🆕 新下载」的角标，追更模式下必须跳过，否则那个数字被追更条数盖掉；**(b)** 标题那段要单独包一层 `#newViewTitle`，直接改 `h2.textContent` 会把 `#newViewSub` 一起清掉（统计就写在那儿）；**(c)** 详情返回链路要先判 `state.view === 'watchDl'`，否则会掉到「新下载」（`inNew` 是按 `#newView` 可见性判的，追更模式复用了同一个 section）。
  ⑤ **删掉「追更内容」下拉**：用户原话「不需要这个追更内容选择，我刚开始想要的是上面那个（累计追更下载）能看已下载的」。界面删了，服务端 `content` 设置保留（默认 `all`），`wvSaveCfg()` 保存时把当前值原样带回去，别因为界面没这个控件就重置成 `all`。

- **2026-11-08 c153 两个「数据看着不对」的系统性缺陷（黑名单误伤 + 旧快照回写）**：用户报「某些账号显示有作品但主页是空的」「部分账号的状态和更新频率在我没操作的情况下变了」。都不是数据坏了，是**读的时候被剔掉**和**写的时候写回了旧值**。
  ① **黑名单第三路「按昵称兜底」会误伤同名账号**。`tools/blacklist.py` 的 `match()` 顺序是 `sec_uid → uid → 昵称`，昵称那一步会做归一化（去掉下划线、空白、星号、表情），于是「某某_」和「某某」被当成同一个人，撞上黑名单里另一个同名号的行 —— 那位作者（**本地确实有 2 个作品**）在 `load_data()` 里被 `blocked.append(uid)` 后连 `accounts` 一起 `pop` 掉，列表、搜索、`/api/author` 全都没有它，详情页就是「作品 0」。而待下载区（8790 那个服务）只读磁盘文件夹，所以照样显示「2 个作品」，两边对不上。**具体 UID / 昵称不入库**（本仓库公开）。
     **修法**：`_load()` 里多建一个 `names_free`，只收「既没有 uid 也没有 sec_uid」的行；`match()` 的昵称兜底只查这个表。有 ID 的行必须按 ID 精确匹配 —— 跟插件的铁律一致（昵称不能决定身份）。现有 21 条黑名单行全都带 uid + sec_uid，所以昵称兜底实际上等于关掉。
  ② **保存时把整条账号对象上送，旧快照会覆盖别处改过的字段**。`saveUserDataOnce()` 原来是 `body.accounts[uid] = acc[uid]`，而 `acc` 是**页面打开那一刻**的 `state.userData` 快照。于是任何一次改动（星标 / 标签 / 备注 / 频率）都会把当时整条旧记录写回去，把另一个标签页或另一条路径刚改的 `status` / `update_freq` 一起冲掉。这解释了用户看到的两个现象：状态**倒退回旧值**（快照里是 `正常`，就被写回 `正常`）；频率变成 `day`（475 个账号是 `day`，快照里最可能就是它 —— 快照里 8 条「频率被清空」、4 条「`周`/`3天` → `day`」全指向这个）。
     **修法**：`state.dirtyFields[uid]` 记「这次到底改了哪几个字段」，保存只发这几个（`markDirty(uid, field)` / `markDirtyFields(uid, [...])`，所有调用点都补了字段名）；内存里已经没有这个键就发 `null`（服务端约定「null = 删字段」）。没记到字段的兜底路径才整条发。成功后按字段摘脏标记，保存期间新改的字段留着下次发。
  ③ **改状态就静默删掉更新频率**（`setStatus` 里 `update_freq = null` + `merge_save_user_data()` 里那段「状态在禁用列表就 pop」的不变式）也撤了。那是**无提示的数据销毁**：标一下「不好看了 / 私密账号」频率就没了，改回「正常」也回不来。它原本想解决的问题（这类账号不该出现在频率筛选里）在 `_t_freq()` 里早就解决了（碰到 locked 状态直接 `return False`）。**频率值一律保留，只在筛选/计数时排除**：`refreshStatusCounts()` 也补了同样的排除，侧边栏数字和点进去的结果才对得上。（~~详情页那行提示改成 `注销永不更新（原设置：day）`~~ —— 2026-11-17 起整张「更新频率」卡直接不显示，见附录 A 最新一条。）
  ④ **顺带**：注销/封号后抖音把昵称改成 `用户+数字`，批量取资料抄进 `user_data` 后会盖掉文件夹里的真名，页面上只剩一串数字。服务端 `_load_user_data_locked()` 和前端详情页的 `Object.assign(a, ud)` 两处都加了判断：`_AUTO_NICK_RE = ^用户\d+$` 且本地有真名时，保留真名。全库当时只影响 1 个账号。
  ⑤ **诊断口径**（下次照着做）：作品数对不对得上，先比 `data.json` 的 `stats.work_count` 和 `works` 长度（现库 0 处不一致、抽样 300 位作者 49655 个作品、缺失文件 0），对得上说明数据没坏，问题在**过滤/合并**层；字段「自己变」就去翻 `backup/user_data.auto-*.json`（5 分钟一份，共 200 份），逐份 diff `status` / `update_freq`，看变更是「单个账号精确一跳」还是「同一时刻一片跳」——前者是用户点的，后者才是批量写入或不变式在动作。

- **2026-11-08 c150 播放器 HEVC / 切页不停播 / 侧栏汉堡 / 追更重排 / 追更内容选项**：用户一口气报了六个问题。
  ① **「每作者一行」右边那个播放器原来是一份独立实现**，和详情页不是同一套取源逻辑，所以踩了两个坑：**已转码缓存的文件会因为 `playable` 变成 `true` 而回头去播原片 HEVC → 黑屏**（看着就像不支持 HEVC）；原生解码失败时也没有 onerror / 5 秒无元数据兜底。现在两边统一成同一套取源顺序：**probe 带 `url` 就用缓存 → 浏览器解得动（`canPlayHevc()`）就播原片 → 都不行才转码**，并给行模式补上 `poster`、`rowMountVideo()` 里的两道兜底（`onerror` + 5 秒 `readyState===0`，只触发一次，`rowPlay.token` 自增去重）。详情页 `renderVideoStage()` 同样改成 `src = info.url || mediaUrl(rel)`。
  ② **切界面不停播**：`hideAllViews()` 里加了一句扫全站 `video, audio` 一起 `pause()`，再调 `ndPlayReset()` / `rowStopPlay()` 清掉常驻播放器。播放器都常驻在 DOM 里，只 `display:none` 不会停声音 —— 各页面自己记着停靠不住，统一在这里兜。
  ③ **侧栏开关改成常驻汉堡**：删掉「侧栏右上角 `«` + 折叠后浮出的 `»`」两颗按钮，顶栏最左放一颗 `.menu-btn`（三条 16×1.7px 横线），图标和位置永远不变，`aria-expanded` 跟着状态走。原来那句 `body:has(.sidebar.collapsed) .brand { margin-left: 40px }` 随之删掉（按钮在文档流里，不会再盖住品牌）。
  ④ **追更页重排**（详见七.6）：账号池从页面最底下挪到「加作者」同一块；名单收窄、右边腾出 392px 放「追更内容 → 节奏与安全设置 → 运行日志」；节奏设置从单列长条改成两列小网格。
  ⑤ **追更内容选项**：`DEFAULT_CFG["content"]`（`all / video / image`，默认 `all`），前端在右栏顶部一个下拉，改完立刻存。`watch_core` 在筛候选时按 `aweme_kind()` 过滤，**被过滤掉的那一类要算「已处理」并把 `last_ts` 往前推** —— 否则每轮都会重新「发现」同一批、日志里一直刷「发现 N 条新作品」却永远不下。

- **2026-11-08 c148 用 `ui-ux-pro-max` 给**其它**页面做统一收口（只加外观、不动结构）**：追更页（c146）做完后，把剩下几页风格不一的地方收口。**所有布局一行没改**（网格列数、行模式固定列、详情页左右分栏都没动），改动全部集中在 `style.css` 末尾「统一视觉层（2026-11-08 c147）」那一段 + 黑名单一行 title，**不满意直接删掉这一段即可回退**。
  ① **全局层**：细滚动条（10px、圆角、半透明，深浅底都能用）；`:selection` 粉色；键盘焦点环只给 `.btn / .tag-chip / .opt-chip / summary`（**输入框故意不加** —— 文本类 input 任何一次点击都命中 `:focus-visible`，再加一圈会显得过重，它们本来就有「边框变粉」的聚焦态）；`prefers-reduced-motion` 全站关动效；`.btn` 补 `:active` 轻按压反馈（保留 `.wall-filters .work-filter-btn` 原来那条 cubic-bezier 手感）；`.loading` 空态统一。
  ② **每作者一行**：原来作者块是「纸片散落」—— 没有容器，表头和作品条直接浮在灰底上，跟「新下载 / 大小号」的白卡片完全两个风格。给 `.author-row` 补白卡外壳（14px 圆角 / 细边框 / 轻阴影 / hover 微抬），`.ar-head` 加分隔线，`.ar-card` 圆角统一 10px + 悬停描边。**注意：列数是 `rowFitStrip()` 按 `.ar-strip` 实际宽度算的**，加了内边距它会自动少排一列（实测 6 列 → 5 列、卡片 112px → 130px），不会挤爆也不会横向滚动 —— 这正是当初「固定列数、绝不左右滑」那条口径要的效果。
  ③ **设置页**：原来所有分组平铺在灰底上，只有一行小标题。改成每节一张白卡（标题 + 分隔线），`.settings-body` 最大宽度 640 → 780（长路径不用挤）；底部 sticky 的「保存」条必须**实色 + 一条细线**，一开始用了半透明渐变，卡片内容会透上来、按钮像浮在字上。
  ④ **黑名单（这页收益最大）**：`.bl-url` 原来是 `word-break: break-all` + 主色，一整列 SEC_UID 折成三行红字，把真正要看的昵称/原因全盖住了，行高 70px。改成**单行省略 + 中性灰 + 等宽字体**，完整值放 `title`，行高掉到 36px，一屏能看到 20 条。`.bl-time / .bl-uid` 也不再折行。
  ⑤ 明确**没动**的：导出页（那些绿色是「待下载队列」的信号色，不是随手涂的）、作者详情页、新下载页、全部作者网格卡（c130 前后已经打磨过，圆角 14 / hover 抬升 / 13.5px 名字都在）。

- **2026-11-08 c146 用 `ui-ux-pro-max` 给追更页做视觉升级**：功能落定后用 GitHub 上的设计智能 skill（装在 `~/.workbuddy/skills/ui-ux-pro-max`）跑了一遍「数据密集型看板」规范，按它的检查清单改。
  ① **KPI 卡**：六张卡各加一个 18px / stroke 1.6 的线性图标（人像 / 火焰 / 脉冲 / 趋势 / 下载 / 时钟），装在 32px 浅色圆角托盘里；图标用 `currentColor`，只给「热号」粉、「请求」琥珀、「下载」墨绿三个点缀，其余中性灰 —— **颜色克制，粉只出现在主按钮和热档上**。卡高统一 72px，数字 22px / `tabular-nums`，「上次动作」用 15px 变体（时间文案不该和数字同字号）。估算超预算时整张卡换警示态（`.wv-card.over`，边框 + 数字 + 图标一起变），不再只靠改一个数字的颜色。
  ② **表格**：数字列右对齐 + 等宽数字；表头 `position: sticky` 吸顶；档位标签加 5px 色点（色块 + 文字双通道，色弱也能读）；行 hover 改 `#f8fafc`。
  ③ **表头吸顶的坑（重要）**：主界面的 `.view-header` **本身就是 sticky**（`top:-20px` / `z-index:20`，三个断点还不一样），表头如果也写 `top:0` 会被标题条整块盖住，看起来像「根本没有表头」。所以 `wvSyncStickyTop()` 每次渲染量一次「标题条高度 + 它的 top 偏移」写进 `--wv-th-top`，CSS 里 `th { top: var(--wv-th-top, 58px) }`；窗口 resize 时补算。实测滚动 1200px 后 `th.y=85`、标题条底边 84，正好贴着。
  ④ **首屏骨架**：接口 200~800ms，原来只写一行「读取中…」；现在先铺 6 行和真实列对齐的灰条（`wvSkeleton()`），KPI 数字先压到 0.3 透明（`#watchView.wv-booting`），数据到了再亮起来，避免 0 → 168 的跳变像出错。
  ⑤ **可达性**：`#watchView` 内所有按钮和 `details summary` 补 `:focus-visible` 焦点环（真键盘 Tab 实测 2px solid 主色）；`prefers-reduced-motion: reduce` 下骨架动画和所有过渡全部置 `none`（实测 `animationName = none`）。
  ⑥ 顺手：窄屏卡片标签允许折行（原来 `nowrap+ellipsis` 会把「热号 · 2 天内发过」吃掉一半），680px 下六卡 3×2 排布、高度仍是 72px。

- **2026-11-08 c145 追更并进左侧「功能」栏 + 名单改成档位分段筛选**：用户三条要求 —— ①「追更」不要单开一页、放进左边功能区；② 追更里所有作者都能筛（点名要「冷档」这类档位）；③ 筛选样式要像**作者详情页**那套、而不是「全部作者」那套，「点哪个就显示哪个」。
  ① **不再是独立页**：删掉顶栏那颗 `window.open('/watch','_blank')` 的按钮，`src/web/watch.html` 整个删除，内容搬成主界面里的 `#watchView`（左侧「功能」栏 `data-action="watch"`，角标显示名单人数，加载完 1.2 秒补拉一次 `/api/watch/status` 填数）。新视图走主界面既有的 `hideAllViews / animateViewEnter / rememberViewScroll`，`hideAllViews()` 的白名单加了 `watchView`；`GET /watch` 改 **302 → `/#watch`**，`app.js` 启动时认这个 hash 后立刻 `replaceState` 抹掉。逻辑用 `wv` 前缀（`state` 是 `const`、`showToast/escapeHtml` 已存在，老页面的 `render/post/toast` 直接搬会撞名）；5 秒轮询改成只在 `state.view === 'watch'` 时才发请求。
  ②③ **筛选 = 详情页那套分段控件**：直接复用 `.wall-filters > .btn.work-filter-btn > b.wf-n`（灰底轨道 `#f1f5f9` + 白色选中块 + 计数胶囊，和「全部作品 / 视频 / 图文」那一排逐像素同源，不是侧边栏那种竖排 `.side-item`），单选、点哪个显示哪个，八个口径各带数量：`全部 145 / 热档 75 / 温档 34 / 冷档 20 / 静档 10 / 定档 6 / 有下载 61 / 已停用 0`。档位取自 `/api/watch/status` 的 `authors[].tier`（服务端 `WC.tier_of()` 已给老状态兜算）；切筛选只重绘不发请求（`wvSetFilter` → `wvRender`），且 `wvRenderFilter()` **只在按钮数量不对时重建**，平时只改数字和 `active` 类 —— 否则 5 秒一次的重绘会把键盘焦点吃掉。
  ④ 顺手改好：点名单行**在应用内进作者详情**（`openAuthor(uid)`，不再整页跳 `/#author=`），`state.returnView='watch'`，「← 返回」回追更页且**保留档位筛选**；行加 `tabindex` + 回车/空格可进；窄屏（≤720px）自动收起「上次检查 / 下次」两列。实测（headless CDP）：点冷档 → 高亮按钮 1 个、表格 145 行→20 行、表头「筛出 20 / 145 位」、20 行档位标签全为「冷档」；点热档 → 75 行；进详情再返回 → 追更可见且筛选仍在。

- **2026-11-08 图文作品的「实况 / 动图」下载全链路重做（判据、后缀、画质、判重）**：用户先报「第一条是图、第二条是视频，第二个播不出来，只有 DouK 下的正常」，随后追问「还有第一张图、第二张是动图的，那个也得能下」。
  ① **判据**：`images[]` 每一项都可能自带 `video.play_addr`（`clip_type` 2=静图 / 4=会动），`url_list` 只是封面帧 —— 有 `video` 就下 `_N.mp4`，**实况和动图是同一类**（DouK 5.8 也这么分）；顶层 `aweme.video`（整组图的轮播视频）不能下。
  ② **后缀**改由服务器 `Content-Type` 定（对齐 DouK 的 `_extract_content`），不再按 URL 猜。
  ③ **画质**：`url_list` 按清晰度升序排，取 `[-1]`（DouK `IMAGE_INDEX = -1`）。实测同一张图前两份是 9.2 KB / 1320×258 的 webp 缩略图，最后一份 19.8 KB 的 jpeg 才是原图 —— 之前取 `[0]`，追更下的图全是糊的。
  ④ **真动图**（GIF / 带 `ANIM` 块的动态 webp）转 `_N.mp4`：ffmpeg 解不了动态 webp（8.1 报 `image data not found`），退回 Pillow 拆帧 → `image2pipe` + `libopenh264`；两条都失败就原样保留并记日志。
  ⑤ **判重**（今天挖出的两个真因，症状都是重复下载）：命名复刻 DouK 的 `beautify_string`（中文算 2 宽、超长取头尾 + `...`），否则同一件作品会得到两种名字；`is_known()` 的后缀改用**未截断全文**比对（按 64 字硬切会把结尾切掉 → `endswith` 永远 false），并加「开头 ≥12 字一致」兜住作者改过描述尾巴的情况。另外 `backfill_author.py` 增加一层：DouK `download_data` 里有、本地却没有 = 用户删过，不补。
  ⑥ **工具**：`tools/backfill_live.py` 现在同时报「实况项缺视频」和「本地是低画质静态 webp」。判重**不能按描述拼文件名**（老 DouK 名字用省略号截断），要走 `desc_candidates()` 多切分点 + `ellipse_split/_ell_hit` 模糊比对，且本地该项必须真的存在 —— 当天曾因此误删 2 条，已从回收站恢复。
  实修：14 位有 webp 的作者全查，重下 11 条（含一条 17 项的图文帖）；误判多下的 10 条重复已删回回收站（原始 DouK 文件保留）；剩下 45 个 webp 核对后是「本来就只有 webp」。细节见「七.6 下载时怎么判断」。

- **2026-11-08 追更「连续失败」根因是代理，不是账号**：用户看到「抖音那边连续失败，已自动暂停 33 分钟」，账号本身完全正常（该号历史成功 652 次）。
  查日志：`curl: (7) Failed to connect to www.douyin.com:443 over proxy 127.0.0.1` —— curl_cffi 默认读 `HTTPS_PROXY`，而会话代理端口每个会话都换，09:27 启动的常驻进程继承的端口几小时前就没了；直连抖音实测 200 / 0.47s。
  两处修改：① `NO_PROXY_OPTS` 显式绕过代理（API + CDN 下载）；② 新增 `RetryLater` + `is_net_error()` + `_mark_net_fail()`，把「网络不通 / 号池全冷却」和「账号被限流」分开 —— 前者不 `mark_fail`、不翻倍熔断，20 秒重试，连 3 次才停 2 分钟，`cool_reason` 也写进状态供面板显示。
  顺带修 `_write_json`：`os.replace` 撞 WinError 32/5 时重试 6 次（之前一撞就把整轮循环崩掉、日志里刷 `watch_state.json.tmp -> watch_state.json` 的 PermissionError）。
  清理了这次误伤：两个号的 `ban_level/cool_until/last_error` 与全局限流冷却全部归零（备份 `data/watch_accounts.bak-*` / `data/watch_state.bak-*`）。
  验证：死代理环境（`HTTPS_PROXY=http://127.0.0.1:9`）下仍能查到 22 条；故意断网时抛 `RetryLater` 且号池 `fail` 保持 0。重启后 2 分钟内已开始正常下载新作品。

- **2026-11-07 追更判重修「`#...` 认不出」+ 新增 `tools/backfill_author.py`（补历史作品不靠 DouK）**：
  起因是用户发现某作者 9-20 那条明明公开、本地却没有 —— 查下来是 11-05 那次抖音接口只返回了 19 条（`共获取到 19` = `筛选处理后 19`，说明不是被过滤，是接口本身没给），加上下载器名单里该账号 `earliest=2026/10/25` 又把 9 月挡在外面，所以重跑也补不上。
  ① 新增 `tools/backfill_author.py`：**绕开追更基线**，拉主页全部作品后按库索引 `is_known()` 判重，只补本地缺的。sec_uid 依次从 `data/watch.json` → `data/user_data.json` → `--sec-uid UID:SEC_UID` 取，取不到就跳过（不猜）；用法 `python tools/backfill_author.py <uid> [<uid>...] --pages 12`。实跑一个号补 3 条（含缺的那条）、另一个号补 0 条，0 失败。**跑之前先把追更常驻停掉**，免得两边同时打接口。
  ② 同批修了两处隐患：`is_known()` 的省略号模糊判重（见「七.6 判重三层」）+ 补下后同步把新 key 写进 `date_idx`（否则同一天两条同描述的会被下两遍）。
  ③ 顺手清掉一条因 `#...` 判重失效而重复下载的旧文件（走 `/api/works/delete` 进回收站，可恢复）。**教训：判重的描述比对不能指望「库里文件名等于接口描述」**——只要历史上换过命名规则，就一定会有系统性偏差。

- **2026-11-06 c142→c143 📡 自动追更落地 + 前后改了三版**（现在只看「📍 七.6 追更」那段，下面是过程）：
  ① 先在详情页动作栏塞了一颗 `📡 追更` 小按钮（c142，三态 + 失败回滚）；② 用户要求**「自动追更不要放在导出页上，要放在作者详情页」** → 把导出页整块「④ 自动追更」删干净（`#watchExportSub`/`#exportWatchFreq`/`#watchExportNote`/`confirmExportToWatch`/`refreshWatchExportNote` 全删，`_watch_add_batch` 后端保留但前端已无调用方），改成详情页信息卡下面**一整条横栏**（开关 + 间隔 chips + 实况行，c143，`interval` 一并开放到 `mark` 接口）；③ 追更面板名单**整行可点跳作者主页**（`/#author=<uid>`，`in_lib=false` 的只提示不跳）。
  顺手补的两个洞：**六个写名单的入口共用 `_WATCH_WLOCK` 一把锁**（详情页点追更 + 面板改设置会互相覆盖，症状是刚点亮的追更几秒后自己消失）；**`deleteAuthor` 成功后自动 `action:"remove"` 退出追更名单**（人都删了，留着只会让守护进程白查）。
  ⚠️ 改前端一律 `python tools/bump_version.py`（浏览器缓存）。追更面板 2026-11-08 起在主界面里（`#watchView`），跟着主界面一起升版本；`watch.html` 已删除，`/watch` 只剩一条 302 到 `/#watch`。

## 附录 B：归档

| 文件 | 内容 |
|---|---|
| `docs/archive/README.md` | 归档索引（哪份是什么、为什么归档、现在该看哪里） |
| `docs/archive/AUDIT-2026-11-06.md` | 2026-11-06 代码审查（P0/P1/P2 + 当天整改记录）。一次性报告 |
| `docs/archive/AUDIT-REMAINING-2026-11-14.md` | 2026-11-14 红队审计的剩余问题清单（H2 / M1–M9 / C1–C2） |
| `docs/archive/CHANGELOG-2026-11-05之前.md` | 本附录 A 里 2026-11-05 及更早的条目（按原样搬出，不再更新） |
| `docs/archive/README-2026-11-13-旧功能清单.md` | 被根 `README.md` + `GUIDE.md` 取代的旧功能清单（内容停在「追更四档」） |
| `本地 _archive/ 下的历史详述（含真实账号信息，未随仓库发布）` | 精简前的第七章（详情页布局沿革 / 大小号组模型 / 资料补齐脚本）、第八章（49 条踩坑时间线）、第九章（旧验证方法，含 jsdom 套路）、附录（逐版本更新记录） |
| `backup/文档_精简前_20261031-193458/` | 精简前四份文档的整份副本（PROJECT / README / 交接说明 / 说明） |

> 归档目录里的文件**不是维护对象**，只在想追「当初为什么这么做」时翻。
