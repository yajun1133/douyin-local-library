# AGENTS.md — 给 AI 开发助手的作业规则

> 这份文件是**约束**，不是介绍。动手前先读完第 8 节（红线）和第 9 节（固定动作）。
> 技术细节查 `browser/docs/PROJECT.md`，用户操作查 `GUIDE.md`，配置与命令查 `CONFIG.md`，接手现状查 `HANDOVER.md`。
> 本文件只写「必须怎么做 / 不许怎么做」；四份活文档负责「具体是什么」。
>
> 最后更新：2026-11-22（起因：追更「加不进去」事故，根因是裸 `print` 把写锁拖死）

---

## 0. 三十秒定位

| | |
|---|---|
| 这是什么 | 硬盘上**已经下载好**的抖音作品，套一层可浏览 / 可检索 / 可标注 / 可播放的**本地网页**，外加自动追更 |
| 不是什么 | 不是下载器（下载主力是 DouK），不是 SDK，不做云端，不做多用户 |
| 两个部件 | `browser/`（本地网页，端口 **8723**）· `douyin-author-marker/`（Chrome/Edge 扩展 + 查询服务，端口 **8790**） |
| 技术栈 | Python `ThreadingHTTPServer` + 原生 HTML/CSS/JS。**无框架、无构建、无数据库服务、无 AI 依赖** |
| 关键前提 | 服务用 **Python 3.13**，下载器相关子进程用 **Python 3.12**（`lib/curl_cffi` 是 3.12 编译的） |
| 唯一不可再生的数据 | `browser/data/user_data.json`（星标 / 标签 / 状态 / 备注 / 大小号 / 封面指针）。其余全可重建 |
| 代码量级 | 服务端约 1.3 万行（`server.py` 近 8000 行）、前端 `app.js` 约 1.2 万行。**任何改动都要先在 grep 里确认影响面** |

---

## 1. 功能目标

### 1.1 产品定位

把「一堆 `UID<uid>_<昵称>_发布作品` 文件夹」变成能按人、按作品、按标注来用的资料库。**重心永远是「本地已有内容的组织和呈现」**，不是抓取。

### 1.2 必须保住的能力（改动时不许回退）

| 模块 | 能力 | 关键位置 |
|---|---|---|
| 作者列表 | 网格卡片 / 每作者一行两种版式；星标、等级、频率、状态、标签、最后下载时间 | `app.js`、`/api/authors` |
| 作者详情页 | 左栏作品墙 + 右栏常驻播放区；五格信息卡；标注即时生效；进页不自动播放 | `#authorView`、`refreshTop()` |
| 新下载 | 按**文件写入时间**（`download_log.db` 的 mtime）看「这一次真下了什么」 | `#newView` |
| 待下载区 | 从抖音页面推来的作品排队、按 SEC_UID 认人、可批量追更 | `#queueView`、`/api/watch/keys` |
| 导出作者信息 | 按属性筛选后导出；「🤖 自动追更」批量入名单 | `#exportView` |
| 批量获取资料 | 只走**登录态** `profile_helper.py`；后台任务 + 轮询 | `/api/batch_profile` |
| 新作品检测 | 按**作品 ID** 判「有更新 / 没更新 / 没作品 / 没查到」四类 | `src/newcheck.py` |
| 追更 | 六档节奏、定档、`⚡ 立即全扫`、账号池、累计下载流水 | `src/watch_core.py` + `app.js` 末段 |
| 标注台 | `annotate.html` 独立页，批量改状态/标签/等级/频率 | `annotate.js` |
| 浏览器扩展 | 抖音页面浮一张「本地存了多少」小卡片，只认 SEC_UID | `douyin-author-marker/` |

### 1.3 用户当面定过、**不许自行推翻**的口径

这些是反复确认过的业务规则，改它们等于改需求，必须重新确认：

1. **追更六档**：沸 24h / 热 3 天 / 温 7 天 / 凉 30 天 / 寒 3 月 / 冻 3 月+；频率 15 分 / 30 分 / 1 时 / 4 时 / 12 时 / 3 天。**「沸」必须带密度证据**（24h≥2 条或 72h≥3 条），不能只看时间。
2. **定档是独立体系**（`interval > 0`），不属于追更标签，界面显示「定档」而不是「追更中」。两者不是同一维度。
3. **按作品 ID 判重，不按日期**。同一天同文案的两条是两条作品；文件名里没有 ID 就没有身份。
4. **认人只认 SEC_UID / uid，昵称一律不参与判定**（同名太多、会改名）。
5. **「扫不到」只停用，不移出名单**（连查 3 次接口空才停用；7 天后自动回探，探到就恢复）。
6. **分档看作品发布时间**（`post_ts`），不是我们下载它的时间。
7. **作品排序到秒**：`(date, post_ts, aid, mtime)`，前后端同一套键。
8. **每作者一行是「固定列数 grid，绝不左右滑动」**（按容器宽度算列数，多余隐藏、不够留白）。
9. **界面文案不啰嗦**：解释性长句挂 `title` 悬停显示，不常驻占行。
10. **「⚡ 立即全扫」不要求作者在追更名单里**（只扫这一次、扫完不留痕）。
11. **账号池 = 用户自己的查询号**（cookie / 今日请求 / 停用），不是作者账号。说「账号」先分清是哪一边。
12. **切换类按钮必须送「目标状态」**，不能把按钮文案当数据源反推。

---

## 2. 范围边界

### 2.1 不做（除非用户明确要求）

- **不改成下载器**：批量下载是 DouK 的活。追更是**唯一**例外（`watch_core` 直连下载，且要不经过 DouK 也能跑）。
- **不动 DouK 的源码和配置**。`Volume/settings.json` 属于用户数据，改前必须确认 DouK 进程已退出。
- **不引入前端框架 / 打包工具 / npm 依赖**，不引 pip 依赖（排查工具如 `py-spy` 除外，且不入代码依赖）。
- **不做账号体系、多用户、鉴权、云端同步**。这是纯本机单用户工具。
- **不改视觉大方向**。外观类大改先做一小块给用户看效果（历史上整站改版被否过一次）。
- **不做未要求的重构 / 顺手重命名 / 批量格式化**。改动范围以需求为界。
- **不把真实 UID、昵称、cookie、下载目录里的个人数据写进仓库**（README、文档、注释、提交信息都算）。

### 2.2 先问再做

- 动 `user_data.json` 的**结构**（加字段/改语义/迁移）。
- 动追更的**分档边界、频率、判定口径**。
- 删磁盘上的作品文件 / 清回收站 / 清缓存目录。
- 改 `paths.py` 里的外部路径。
- 改 `watch.py` 常驻进程的写盘策略。

---

## 3. 技术约束

### 3.1 运行环境（硬事实）

- 服务：`python src/server.py`，端口 8723，`ThreadingHTTPServer`（**多线程**，但锁只在进程内）。
- 子进程：`PYTHON312`（3.12）跑 `douk_config.py` / `profile_helper.py` / `fetch_favorites.py` / `watch.py` 常驻循环；**3.13 缺 DouK 的签名组件**。
- 扩展服务：`bridge.py`，端口 8790。
- ffmpeg 是 **LGPL 构建，没有 libx264**；转码走 `libopenh264`，失败退 `h264_mf`。本机装了 HEVC 扩展，正常情况播原片，转码是兜底。
- 所有外部路径只在 `src/paths.py` 一处（换机改这一段 + `browser/start-browser.bat` 的 `set PY=`）。

### 3.2 数据与规模

- 作者 1900+、作品 28 万+、文件 38 万+，`data.json` 几十 MB。**前端永远不许直接 fetch `data.json`**，`data.json` 不进仓库。
- `user_data.json` 是标注的唯一权威；`data.json` 里**没有** starred / tags / cover / alt_accounts / history / status / level。
- SQLite（`download_log.db`）走**常驻单连接**，不要在循环里 connect/close（WAL 反复开关会堆回收站）。
- 数字天天变，**文档里不写死**，用时现查 `/api/meta`。

### 3.3 本机环境「不是 bug，别去修」

- Git Bash 里调 PowerShell 会被拦截 → 用 PowerShell 工具，别绕。
- 本机有 `http_proxy`：curl 必须 `--noproxy 127.0.0.1`，否则 000/502。
- 启动器会注入 `PYTHONPATH` 和安全删除钩子：启动命令必须带 `PYTHONPATH=`、`CODEBUDDY_SAFE_DELETE_ENABLED=0`、`NO_PROXY=127.0.0.1,localhost`。
- `os.remove()` 可能被重定向进回收站（`CODEBUDDY_SAFE_DELETE_ENABLED=0` 不一定生效）。
- `.bat` 必须**纯 ASCII**，中文会乱码报错。

---

## 4. 代码规范

### 4.1 通用

- **注释写「为什么」，并且带日期与现象**。本项目的注释历史价值极高（每条坑都是真事故），新增注释照这个风格写：`2026-11-22 事故：… 根因：… 所以这里…`。
- 中文注释、中文界面文案；代码标识符英文。
- 不写「显然」型注释；不写无信息的 `# TODO`。
- 错误信息必须给用户**可行动的下一步**（「重启服务」比「操作失败」有用）。
- 改一处先 grep 全库同名概念，确认没有第二份（本项目大量「同一口径两处实现」的历史债）。

### 4.2 数据写盘（违反就丢用户数据）

- 写 `user_data.json` **只能**走 `merge_save_user_data()`：合并 + `_WRITE_LOCK` + `mkstemp`/`os.replace`。
- 删除字段要发**显式空值**（`[]` / `null`），不能靠「键不存在」——合并写遇到缺键会保留磁盘旧值；删整个账号是 `{uid: null}`。
- 其它 JSON（`watch.json` / `watch_state.json` / `watch_accounts.json`）一律 `_write_json()`（临时文件 + 重试 `os.replace`）。
- **跨进程的任务标记写 `watch.json`，消费状态写 `state`**；扫描进程绝不回头改 `watch.json`。
- 常驻进程（`watch.py` / `latest_helper` / `profile_helper`）**不许整份回写**别的进程可能改过的文件：落盘前直读磁盘、按字段合并（档案以磁盘为准、运行时计数以内存为准），且只读必须走无副作用的读函数。
- 封面是**数据**不是缓存：`cover_cache/` 任何清理逻辑都不许碰。

### 4.3 前端

- 改任何 html/js/css **必须** `python tools/bump_version.py` 升 `?v=`，然后提示用户 Ctrl+F5。
- 媒体 URL 一律 `mediaUrl()` 逐段 `encodeURIComponent`（文件名含 `#`、空格）。
- 新样式**追加到 `style.css` 末尾**（文件尾部有 `!important` 覆盖层）。
- 保存字段必须 `markDirty(uid, '字段名')`；不传字段名会退回整条账号上送 = 旧快照覆盖新数据。
- 滚动容器是 `.content` / `#wallScroll`，不是 `window`。
- 加新视图要同时改 `showAuthorsView()` / `openAltView()` / `openAuthor()` / `closeDetail()` 的互相隐藏与 `returnView` 分支，并 A→B→C→A 来回点一遍。
- **写操作一律带超时**（`AbortController`，35 秒），超时要放开按钮并说明白——不要留一个永久转圈的按钮。

### 4.4 服务端与常驻进程

- **禁止裸 `print`**。stdout 是没人读的管道时，缓冲写满（约 64 KB）`print(flush=True)` 会**永久阻塞**且不抛异常。要么走 `log()`（只在 `isatty()` 时打印），要么写文件。**这一条是 2026-11-22 追更全线卡死的原因。**
- **锁里不做 IO、不等进程、不等网络、不 `sleep`**。写锁只包「读改写 JSON」那几行；起进程、等心跳、抓接口放到锁外。
- 任何共享写锁都必须 `acquire(timeout=…)` 并返回明确错误，永不无限等。
- 长耗时操作一律「起任务 + 轮询」，禁止在 HTTP 请求里同步等（重扫、转码、批量资料都是这个模型）。
- 批处理循环的异常兜底用 `except BaseException` 并返回 `failed` 计数，否则一个文件被占用就让整个请求变空响应。
- 所有 `curl_cffi` 请求带 `**NO_PROXY_OPTS`（会话代理端口每会话都变，常驻进程会继承到死端口）。
- 子进程的可 import 范围只有自己所在目录；跨进程传中文走 `ensure_ascii=True` + `PYTHONIOENCODING=utf-8`。
- 加设置项只改 `DEFAULT_SETTINGS` 一行，不要在 `load_settings()` 里手写 `if`。
- 新写常驻逻辑默认假设：**它会跑几个小时，且 stdout 可能没人看**。

### 4.5 可观测性

- 关键链路（追更、扫描、转码、批量）每次改动都要留下能查的证据：日志、`/api/*_status`、或 `data/*.log`。
- 服务进程的非终端 stdout 落 `data/server.log`（8 MB 轮转），这是排查「卡住」的第一现场。
- 排查卡死首选 `py-spy dump --pid <PID>` 看持锁线程，不要靠猜。

---

## 5. 目录结构

```
douyin-local-library/
├─ AGENTS.md                     ← 本文件（AI 作业规则）
├─ start-all.bat / stop-all.bat  一次拉起 / 停掉两个服务
├─ browser/
│  ├─ src/                       服务端（全部 Python）
│  │  ├─ server.py               本地 HTTP 服务（8723），接口与路由都在这里
│  │  ├─ scanner.py              扫下载目录 → data.json（stdout 两行进度协议）
│  │  ├─ watcher.py              监听下载目录，落盘即收录
│  │  ├─ watch_core.py           追更内核：分档 / 判重 / 直连下载 / 号池
│  │  ├─ watch.py                追更 CLI 与常驻进程（--loop）
│  │  ├─ newcheck.py             新作品判定（纯函数，四类结论）
│  │  ├─ download_db.py          下载记录 SQLite（常驻单连接）
│  │  ├─ user_data_store.py      标注的合并写 + 锁（唯一写入口）
│  │  ├─ paths.py                唯一的路径来源
│  │  ├─ latest_helper.py        3.12 常驻子进程：发布时间 / 首页 ID
│  │  ├─ profile_helper.py       3.12 常驻子进程：登录态查资料
│  │  └─ web/                    index.html / app.js / style.css / annotate.*
│  ├─ tools/                     独立脚本（自测、补齐、清理、体检）；legacy/ 不维护
│  ├─ docs/                      GUIDE / PROJECT / CONFIG / HANDOVER；archive/ 只读
│  └─ data/ cache/ backup/ export/ recycle-bin/    运行时生成，**不入库**
├─ douyin-author-marker/
│  ├─ extension/                 Chrome MV3 扩展
│  └─ local-service/             bridge.py（8790）+ 启停脚本
└─ _archive/                     个人过程记录，**不入库**
```

规则：

- 新增文件先问自己「这是活代码还是一次性脚本」：活代码进 `src/`，一次性进 `tools/`，过期报告进 `docs/archive/`。
- **顶层 `docs/` 只放四份活文档**（会随代码更新的那种）。审查报告、旧版 README → `docs/archive/`，并在 `archive/README.md` 登记「是什么 / 为什么归档 / 现在看哪份」。
- `data/`、`backup/`、`export/`、`cache/`、`recycle-bin/`、`_archive/`、`.workbuddy/` 都不进 git。

---

## 6. 测试与运行

### 6.1 启动 / 重启 / 停止

```bash
# 全量（两个服务）
start-all.bat
stop-all.bat

# 只起后台（在 browser/ 下）
PYTHONPATH= CODEBUDDY_SAFE_DELETE_ENABLED=0 NO_PROXY=127.0.0.1,localhost \
  no_proxy=127.0.0.1,localhost "<python3.13.exe>" -u src/server.py

# 是否活着（不要只看端口，端口有僵尸）
netstat -ano | grep ":8723 " | grep -i listening
curl -s --noproxy 127.0.0.1 http://127.0.0.1:8723/api/meta
```

- 改了 `server.py` / `watch_core.py` **必须重启**（无热重载）；改前端只需升版本号 + 用户强刷。
- 起服务前先杀干净 8723 上的旧进程，否则新代码不生效。
- 改了 `watch_core.py` 还要重启 `watch.py` 常驻进程（面板「停/开」一次，或重启服务）。
- 后台启动的进程会随会话结束消失，**每天开工第一件事是确认服务在跑**。

### 6.2 改完必跑（语法）

```bash
node --check src/web/app.js
python -m py_compile src/server.py src/watch_core.py
```

### 6.3 接口自测

```bash
# 本机有代理：必须 --noproxy
curl -s --noproxy 127.0.0.1 http://127.0.0.1:8723/api/meta

# 中文参数必须 urlencode，直接拼 URL 会乱码（看着像功能坏了）
curl -s --noproxy 127.0.0.1 -G "http://127.0.0.1:8723/api/authors" \
  --data-urlencode "q=关键词" --data "limit=5"

# 写接口要按「GET 正常 / POST 卡」二分：先打一个不存在的 action，秒回说明不是全站挂
curl -s --noproxy 127.0.0.1 -X POST http://127.0.0.1:8723/api/watch \
  -H "Content-Type: application/json" -d '{"action":"__probe"}'
```

### 6.4 自测三件套（改逻辑必跑）

```bash
PYTHONPATH= C:/Python312/python.exe tools/selftest_watch.py     # 追更：分档/额度/判重/一次性全扫
node tools/selftest_ui.js                                        # 前端模板冒烟（vm + DOM 打桩）
python tools/selftest_newcheck.py                                # 新作品判定口径
```

- 三份都是**离线**的，不联网、不碰真实状态文件。
- 结论只有「全部通过 / 有失败」两种；有失败**不许交付**。
- 新增口径要顺手补一项自测（历史做法：每次踩坑都在 `selftest_watch.py` 补 `[N]`）。

### 6.5 界面验证（能用真浏览器就别猜）

`.workbuddy/` 下有 `shot_size.py`（可指定视口 + 局部放大）、`shot2.py`、`shot_zoom.py`，走 CDP 驱动真浏览器并回传 JS 结果。

```bash
# 第二个参数是 JS 代码本身，不是文件路径；必须包成 IIFE（裸 return 会 SyntaxError）
"$PY" .workbuddy/shot_size.py "http://127.0.0.1:8723/" \
  "(function(){var r=document.querySelector('.detail-grid').getBoundingClientRect();return JSON.stringify({x:r.x,w:r.width});})()" \
  out.png openAuthor
```

- 量尺寸用 `getBoundingClientRect`，别靠肉眼估。
- 无头环境验证视频播放要带 `--autoplay-policy=no-user-gesture-required`，并且用 **CDP 真鼠标事件**（`el.click()` 不算用户手势）。

### 6.6 「改好了」的判定标准

必须同时满足：

1. 语法检查通过；
2. 相关自测全过；
3. **真实接口/真实界面**跑过一次，并把关键返回值抄进交付说明（不是「应该好了」）；
4. 影响面想清楚了：有没有第二处同名逻辑、要不要重启、要不要升版本号；
5. 用户能看到的现象确实改变了。

---

## 7. 交付格式

### 7.1 代码提交

- **本地 `git commit` 由助手做；`git push` 由用户自己做。** 不代推、不 `--amend` 已推的提交、不跳 hook。
- **一份自洽的改动一个 commit**，不攒、不等提醒；提交信息中文，首行说清「改了什么」，正文列要点。
- 不提交运行时数据与个人数据（见 `.gitignore`）。
- 不提交 `_archive/`、`data/`、`.workbuddy/` 下的任何东西。

### 7.2 文档同步

改完固定三件事：

1. 改前端 → `python tools/bump_version.py`；
2. 改 `server.py` → 重启服务；
3. 同步文档：`README.md`（用户视角）、`browser/docs/PROJECT.md`（技术 + 第八节踩坑 + 附录 A 改动）、`HANDOVER.md`（状态与硬约束）。

其余文档规则：

- 顶层 `docs/` 只留四份活文档，过期内容搬 `archive/` 并登记。
- **写进文档的数字和自测项数必须是刚跑过的**；「最近改动」只留近两周，更早的原样搬 `archive/CHANGELOG-*.md`，不改写。
- 改完任何一份活文档，扫一遍相对链接和「几档 / 几个 chip / c1xx」这类**会过期的具体值**——它们在别的段落往往还有第二份。

### 7.3 交付说明（回给用户的话）

按这个顺序写，控制在 50 行内：

1. **结论**（能不能用 / 问题是什么，一两句）；
2. **根因**（有证据：日志、进程栈、接口返回，不写「可能」）；
3. **改了什么**（文件 + 要点，表格更好）；
4. **验证结果**（真跑的命令与返回值）；
5. **用户要做什么**（刷新 / 重启 / 注意什么）。

不要用「应该是」「我猜」代替验证；不确定的地方明确标注不确定。

### 7.4 工作记录

- 有长期价值的（事故根因、口径变更、架构决策）追加到 `.workbuddy/memory/YYYY-MM-DD.md`，并视情况提炼进 `.workbuddy/memory/MEMORY.md` 的「铁律」段。
- 不记录临时信息（搜索结果、临时路径、一次性的工具报错）。

---

## 8. 明确禁止（红线）

按后果排序，违反任一条都视为严重缺陷：

**数据安全**

1. 直接 `open(user_data.json, "w")` 或整份覆盖写。**只能** `merge_save_user_data()`。
2. 用「键不存在」表达删除字段；用空对象兜底加载失败（会把库清空）。
3. 把标注字段写进 `data.json`；把 `data.json` 当标注备份/恢复源。
4. 清理逻辑碰 `cover_cache/`；把用户数据放进会被淘汰的 `cache/`。
5. 在 `watch.py` 等常驻进程里整份回写别的进程可能改过的文件（会「一秒后改回原样」）。

**进程与并发**

6. 常驻代码里裸 `print` 到 stdout（管道写满 → 永久阻塞 → 连带锁死一大片功能）。
7. 在写锁里等进程、等网络、`sleep`、做重 IO。
8. 用无限等待的 `acquire()`；用「按钮文案」反推目标状态。
9. 在 HTTP 请求里同步跑长任务（重扫 / 转码 / 批量 / 全量补齐）。
10. 在循环里 `connect()/close()` SQLite。

**判定口径**

11. 按昵称认人 / 按昵称回填 SEC_UID（会串号）。
12. 按日期或文件名长度这类间接指标判「是不是同一件作品」（必须能回答「凭什么证明是同一件」）。
13. 把「没作品」（`aweme_count == 0`）和「没查到」（报错 / 风控）混为一类。
14. 用下载时间代替作品发布时间定档；用 `last_new` 当 `last_ts`。
15. 自行改动六档边界、频率、定档语义、「扫不到只停用」这几条已确认口径。

**前端**

16. 让前端 fetch `data.json`；用 `encodeURI` 代替 `mediaUrl()`。
17. 不升 `?v=` 就宣称改好了。
18. 把新 CSS 写在 `style.css` 的覆盖层之前；用 `.btn-primary` 这种单类写法。
19. 保存时不 `markDirty(uid, 字段)`（等于把「旧快照覆盖新数据」的坑挖回来）。
20. 把「每作者一行」改回横向滚动；在列表卡片加回 UID。
21. 留一个没有超时的写请求 / 永久转圈的按钮。

**工程纪律**

22. 未要求就重构、重命名、批量格式化、整站改版。
23. 改 DouK 源码或 `Volume/settings.json` 而不先确认其进程已退出。
24. 引入框架、构建链、pip 运行时依赖。
25. 把真实 UID / 昵称 / cookie / 本机路径写进仓库文件或提交信息。
26. 代用户 `git push`，或把多件事攒成一个 commit。
27. 破坏性操作（删文件 / 清回收站 / 清缓存）不给清单、不等确认。
28. 用「应该好了」「可能是缓存」交付，而不去跑验证。

---

## 9. 动手前的固定动作

1. **定位**：`git status` 看有没有别人的未提交改动；`curl /api/meta` 看服务是否活着、数据量级。
2. **读权威**：涉及哪个模块就读 `PROJECT.md` 对应章节（尤其第八节踩坑），别凭印象改。
3. **grep 影响面**：同一口径往往有第二处实现（前端 + 服务端 + 自测）。
4. **改小步**：先让一处生效并验证，再扩展；不要在未验证的改动上叠加第二处改动。
5. **收尾**：语法 → 自测 → 真接口/真界面 → 升版本号 → 重启 → 同步文档 → commit → 写记录。

### 症状速查（先查这个，别猜）

| 症状 | 先查 |
|---|---|
| 界面点了没反应 / 按钮一直转 | GET 是否正常？POST 是否卡？→ `py-spy dump` 看谁持锁 |
| 「改了什么都没变化」 | `?v=` 升没升；浏览器缓存；服务重启没 |
| 作品数 / 星标数不对 | `/api/meta` 与 `data.json.meta` 对账；是否合成账号 |
| 追更重复下载 | 判重三层（ID 账本 / 日期+描述 / 文件名）；`missing_of_author.py` 对账 |
| 追更「抖音连续失败」 | 先看 `watch.log` 是不是 `over proxy 127.0.0.1`（环境问题，不是账号） |
| 界面卡在「加载中…」 | `app.js` 是否有 JS 报错（顶部红条）；HTML 与 JS 版本是否错配 |
| 图片 / 视频 404 | `mediaUrl()` 编码；文件是否被移走；缩略图缓存是否过期 |
| 删了文件空间没释放 | 是否被重定向进回收站 |

---

## 10. 权威文档索引

| 想知道 | 读 |
|---|---|
| 怎么用、出问题怎么办 | `browser/docs/GUIDE.md` |
| 目录 / 接口 / 数据结构 / 踩坑 / 设计决策 | `browser/docs/PROJECT.md` |
| 配置项大全、模块清单、curl 示例 | `browser/docs/CONFIG.md` |
| 接手项目（现状、硬约束、常用命令） | `browser/docs/HANDOVER.md` |
| 一次性报告、旧版文档（只读） | `browser/docs/archive/` |
| 扩展怎么装 | `douyin-author-marker/INSTALL.md` |
| 历史事故与铁律 | `.workbuddy/memory/MEMORY.md` |

**冲突处理**：本文件与四份活文档冲突时，以**代码现状 + 用户最近一次确认的口径**为准，并立即把两边改一致——不允许「两份文档各说一套」长期存在。
