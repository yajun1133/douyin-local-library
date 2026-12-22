# AGENTS.md

给 AI 开发助手的作业规则。**冲突时以代码现状 + 用户最近一次确认的口径为准**，并立即把两边改一致。
技术细节 → `browser/docs/PROJECT.md` · 用户操作 → `GUIDE.md` · 配置与命令 → `CONFIG.md` · 接手现状 → `HANDOVER.md`。

---

## 1. 项目概览与技术栈（Context）

### 1.1 是什么

把硬盘上**已经下载好**的抖音作品（`UID<uid>_<昵称>_发布作品/日期-昵称-描述.mp4`）变成可浏览、可检索、可标注、可播放的本地网页，并提供按作者自动追更。

**不是**下载器、不是 SDK、不做云端与多用户。下载主力是 DouK；项目只做「组织 + 呈现 + 增量补新」。

### 1.2 技术栈

| 项 | 事实 |
|---|---|
| 服务 | Python 标准库 `ThreadingHTTPServer`，端口 **8723** |
| 前端 | 原生 HTML/CSS/JS，**无框架、无构建、无 npm**。`index.html` + `app.js`(~1.2 万行) + `style.css` |
| 解释器 | 服务跑 **3.13**；下载器相关子进程必须 **3.12**（`curl_cffi` 是 3.12 编译的） |
| 存储 | `data.json`（扫描产物）+ `user_data.json`（标注，唯一不可再生）+ `download_log.db`（SQLite） |
| 媒体 | ffmpeg **LGPL，无 libx264**；本机已装 HEVC 扩展，正常播原片，转码是兜底 |
| 扩展 | MV3 + `bridge.py`，端口 **8790**，只认 SEC_UID |
| 规模 | 1900+ 作者 / 28 万+ 作品 / 38 万+ 文件，`data.json` 几十 MB。**数字现查 `/api/meta`，不写死** |

### 1.3 目录结构与职责

```
browser/src/                    ← 核心业务逻辑（全部服务端代码）
├─ server.py        8723 服务；HTTP 层 + 全部 API 路由 + 内存索引 CACHE
├─ scanner.py       扫下载目录 → data.json（stdout 两行进度协议）
├─ watcher.py       监听下载目录，落盘即收录（替代轮询）
├─ watch_core.py    追更内核：六档判定 / 判重 / 直连下载 / 号池
├─ watch.py         追更 CLI 与常驻进程（--loop）
├─ newcheck.py      新作品判定（纯函数，四类结论，无 IO）
├─ download_db.py   下载记录 SQLite（常驻单连接）
├─ user_data_store.py  标注的合并写 + 锁（唯一写入口）
├─ paths.py         唯一路径来源（换机只改这里）
├─ latest_helper.py / profile_helper.py   3.12 常驻子进程
└─ web/             index.html / app.js / style.css / annotate.*

browser/tools/                  ← 自测与一次性脚本（legacy/ 已归档不维护）
browser/docs/                   ← GUIDE / PROJECT / CONFIG / HANDOVER + archive/（只读）
douyin-author-marker/           ← extension/（MV3）+ local-service/bridge.py（8790）
```

**公共能力只在这几处，别新造轮子：**

| 能力 | 唯一入口 |
|---|---|
| 路径 / 解释器 / 媒体根目录 | `paths.py`（不要自己 `dirname(__file__)`） |
| 写标注 | `user_data_store.merge_save_user_data()` |
| 写其它 JSON | `watch_core._write_json()`（临时文件 + 重试 `os.replace`） |
| 下载记录 / 最后下载时间 | `download_db.py` |
| 追更判定与下载 | `watch_core.py`（`server.py` / `watch.py` / tools 共用） |
| 新作品结论 | `newcheck.py`（纯函数，服务端与自测共用） |
| 前端转义 / 媒体 URL / 提示 | `escapeHtml()` / `mediaUrl()` / `showToast()` |

新增文件去处：活代码 `src/`，一次性脚本 `tools/`，过期报告 `docs/archive/`（并在 `archive/README.md` 登记）。
**不入库**：`data/ backup/ export/ cache/ recycle-bin/ _archive/ .workbuddy/`。

### 1.4 API 路由怎么组织

- 只有两个入口：`do_GET → _dispatch_get`（先分流静态/媒体/API，再进 `_handle_api_get`）、`do_POST → _dispatch_post`。
- **约 60 个 `/api/` 路由是线性的 `if path == "/api/xxx"` 分发**，没有框架、没有蓝图。新增路由照这个写法加在同一段里。
- 命名约定：资源用单数名词（`/api/author`、`/api/meta`）；子资源用斜杠（`/api/files/rename`、`/api/recycle/list`）；**同一入口多动作就在 body 里带 `action`**（`/api/watch` 的 `mark` / `toggle` / `scan_now` / `settings` / `account_*`）。
- 长任务必须成对出现：`/api/rescan` + `/api/rescan_status`、`/api/transcode` + `/api/transcode_status`、`/api/batch_profile` + `/api/batch_status`。**返回任务句柄，前端轮询，绝不在请求里同步等。**
- 加/改路由要同时看四处：前端调用点、`selftest_ui.js` 的断言、`CONFIG.md` 的 curl 示例、任务清理路径（前端切走时要不要中止）。

---

## 2. 常用开发与验证命令（Commands）

### 2.1 运行

```bash
# 全量（两个服务一起）
start-all.bat
stop-all.bat

# 只跑后台（在 browser/ 下；三个环境变量必须带）
PYTHONPATH= CODEBUDDY_SAFE_DELETE_ENABLED=0 \
NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost \
  "<python3.13.exe>" -u src/server.py

# 是否活着（端口有僵尸，别只看 netstat）
netstat -ano | grep ":8723 " | grep -i listening
curl -s --noproxy 127.0.0.1 http://127.0.0.1:8723/api/meta
```

- 改 `server.py` **必须重启**；改前端只需升版本号 + 用户 Ctrl+F5；改 `watch_core.py` 还要重启 `watch.py`（面板「停/开」一次或重启服务）。
- 重启前先杀干净 8723 上的旧进程，否则新代码不生效。
- 后台起的进程会随会话结束消失，**每天开工先确认服务在跑**。

### 2.2 代码检查（改完必跑）

```bash
node --check src/web/app.js
python -m py_compile src/server.py src/watch_core.py
```

### 2.3 自测（改逻辑必跑，三份都是离线的）

```bash
PYTHONPATH= C:/Python312/python.exe tools/selftest_watch.py   # 追更：分档/额度/判重/一次性全扫
node tools/selftest_ui.js                                     # 前端模板冒烟（vm + DOM 打桩）
python tools/selftest_newcheck.py                             # 新作品判定口径
```

结论只有「全部通过 / 有失败」两种，**有失败不许交付**。新增口径顺手补一项（历史做法：在 `selftest_watch.py` 补 `[N]`）。

### 2.4 接口自测

```bash
# 本机有 http_proxy：必须 --noproxy，否则 000/502
curl -s --noproxy 127.0.0.1 http://127.0.0.1:8723/api/meta

# 中文参数必须 urlencode，直接拼 URL 会乱码（看着像功能坏了）
curl -s --noproxy 127.0.0.1 -G "http://127.0.0.1:8723/api/authors" \
  --data-urlencode "q=关键词" --data "limit=5"

# 写接口卡住时二分：不存在的 action 秒回 → 不是全站挂，是某把锁被占
curl -s --noproxy 127.0.0.1 -X POST http://127.0.0.1:8723/api/watch \
  -H "Content-Type: application/json" -d '{"action":"__probe"}'
```

### 2.5 界面验证（别靠肉眼估）

`browser/tools/cdp_shot.py` 走 CDP 驱动真浏览器，可指定视口并回传 JS 结果。
**只用标准库**（WS 帧自己编解码），不装任何包就能跑 —— 老脚本 `.workbuddy/shot_size.py`
依赖 `websocket-client`，2026-11-28 就因为这个包缺失整条验证链路瘫掉，现在只当备选。

```bash
# 第二参数是 JS 本体，必须包成 IIFE（裸 return 会 SyntaxError）；返回 Promise 会自动 await
SHOT_W=1600 SHOT_H=980 "$PY" tools/cdp_shot.py "http://127.0.0.1:8723/" \
  "(function(){var r=document.querySelector('.detail-grid').getBoundingClientRect();return JSON.stringify({w:r.width});})()" \
  out.png openAuthor
```

无头环境验视频要带 `--autoplay-policy=no-user-gesture-required`，且用 **CDP 真鼠标事件**（`el.click()` 不算用户手势）。

验 **:hover / 悬停效果**必须用 `SHOT_HOVER="x,y"`（走 CDP `Input.dispatchMouseEvent`）——
JS 伪造 `new MouseEvent('mouseover')` 不会触发 CSS `:hover`，截图也拍不到。悬停生效后要读
计算值（如 `strokeWidth`、`el.matches(':hover')`）用 `SHOT_AFTER_JS`，它在移完鼠标之后才执行：

```bash
SHOT_HOVER="1003,273" SHOT_AFTER_JS="(function(){var s=document.querySelector('.dash-ring-seg:hover');return s?getComputedStyle(s).strokeWidth:'none';})()" \
  "$PY" tools/cdp_shot.py "http://127.0.0.1:8723/" "(async function(){await openDashboardView();await new Promise(r=>setTimeout(r,1800));return 'ready';})()" out.png openDashboardView
```

### 2.6 「改好了」的判据

语法过 → 相关自测过 → **真接口/真界面跑过一次**（返回值抄进交付说明）→ 想清影响面（有没有第二处同名逻辑）→ 现象确实变了。
**不许用「应该好了」「可能是缓存」交付。**

---

## 3. 代码风格与开发规范（Code Style & Conventions）

### 3.1 命名

| 范围 | 约定 |
|---|---|
| Python 函数/变量 | `snake_case`；内部函数 `_` 前缀；常量 `UPPER_SNAKE` |
| 模块别名 | 大写缩写：`WC`=watch_core、`NC`=newcheck、`_BL`=blacklist |
| 前端函数 | `camelCase`，**模块前缀是硬约定**：`wv*`（追更视图）、`nd*`（新下载）、`nc*`（新作品检测）、`row*`（每作者一行）、`render*` / `open*` / `close*` / `paint*` 表动作 |
| 前端状态 | 每个视图一个 `xxxState` 对象（`state` / `detailState` / `wvState` / `newDlState`），不散落全局变量 |
| CSS 类 | 短横线 + **模块前缀**：`wv-` `nd-` `ar-` `rp-` `dm-` `detail-` `side-` `export-` `wall-` `douk-`；状态类用 `.on` / `.off` / `.active` / `.hidden` |
| API | 见 1.4；`/api/<资源>`、`/api/<动词>_<对象>`、状态接口 `<x>_status` |
| 文件 | `tools/selftest_*.py` 为自测；一次性脚本 `probe_*.py`（已在 .gitignore） |

### 3.2 注释与文案

- **注释写「为什么」，带日期与现象**。本项目注释是资产，格式照抄现有风格：`2026-11-22 事故：… 根因：… 所以这里…`。
- 不写「显然」型注释，不留无信息 `TODO`。
- 中文注释、中文界面文案；标识符英文。
- **错误信息必须给可行动的下一步**（「重启服务」优于「操作失败」），并把技术原因留在日志里。

### 3.3 偏好

- **小步**：一处改动先验证再生效下一处；不在未验证的改动上叠加第二处改动。
- **复用优先**：做新功能前先查已有的搜索/筛选/分页/合并写能力，别让用户手抄 19 位 ID。
- **显式**：状态、单位、时间戳来源都写清；同一口径只允许一处实现。
- **可诊断**：关键链路留日志或 `*_status`；服务非终端 stdout 落 `data/server.log`。
- 改一处先 grep 同名概念，确认没有第二份（本项目有大量「同一口径两处实现」的历史）。

### 3.4 禁忌（技术层面）

- 常驻代码**裸 `print`**：stdout 是没人读的管道时写满 64 KB 会**永久阻塞**，若该线程持锁则整块功能静默装死（2026-11-22 追更全线卡死即此）。走 `log()`（仅 `isatty()` 时打印）或写文件。
- 写锁里做 IO、等进程、等网络、`sleep`。锁只包「读改写 JSON」。
- 无限 `acquire()`。共享锁一律 `acquire(timeout=)` 并回明确错误。
- 在 HTTP 请求里同步跑长任务。
- 循环里 `connect()/close()` SQLite（会堆回收站、拖慢；用常驻单连接）。
- `except Exception` 兜批处理循环（用 `except BaseException` + `failed` 计数，否则一个文件被占用就让整个请求变空响应）。
- `curl_cffi` 请求漏 `**NO_PROXY_OPTS`（会话代理端口每会话都变，常驻进程会继承到死端口）。
- 跨进程传中文用 `ensure_ascii=False`（Windows 管道会写坏；必须 `True` + `PYTHONIOENCODING=utf-8`）。
- 新增设置项在 `load_settings()` 里手写 `if`（只改 `DEFAULT_SETTINGS` 一行）。

### 3.5 UI 与样式

- 改任何 html/js/css **必须** `python tools/bump_version.py` 升 `?v=`，并提示用户 Ctrl+F5。
- 新样式**追加到 `style.css` 末尾**（文件尾部有 `!important` 覆盖层，写在前面会被盖掉，媒体查询同理）。
- CSS 修饰类**组合写** `.btn.btn-primary`，单写会被后面的 `.btn` 覆盖成白底白字。
- 滚动容器是 `.content` / `#wallScroll`，不是 `window`（scroll 不冒泡）。
- 媒体 URL 一律 `mediaUrl()`（逐段 `encodeURIComponent`，文件名含 `#` 和空格）。
- 保存字段必须 `markDirty(uid, '字段名')`；不传字段名会退回整条上送 = 旧快照覆盖新数据。
- 加新视图要改四处互相隐藏（`showAuthorsView` / `openAltView` / `openAuthor` / `closeDetail`）+ `returnView` 分支，并 A→B→C→A 走一遍。
- **每个写请求都必须带超时**（`AbortController`，35 秒）；超时要放开按钮并说明原因，不留永久转圈的按钮。
- 文案不啰嗦：解释性长句挂 `title` 悬停，不常驻占行；数字/口径别在界面写死。

---

## 4. 架构边界与安全红线（Boundaries & Guardrails）

### 4.1 可以自由改

`web/` 的样式与交互细节、新增只读接口、`tools/` 下的脚本、文档、自测项。

### 4.2 谨慎改（先看影响面，必要时先问）

- `server.py` 的 `CACHE` 与 `load_data()`：内存缓存与 `data.json` 错位会导致「作品数一直是 0」。
- `scanner.py` / `watcher.py`：进度协议、增量判据（mtime）改错会漏扫。
- `watch_core.py` 的判重与分档：直接决定会不会重复下载 / 白打接口。
- `user_data_store.py`、`alt_accounts`（整组写）、`paths.py`、`DEFAULT_SETTINGS`。

### 4.3 绝对不能碰

**数据**

- 直接 `open(user_data.json, "w")` 或整份覆盖。**只能** `merge_save_user_data()`（合并 + 锁 + `mkstemp`/`os.replace`）。
- 用「键不存在」表达删除字段（合并写会保留磁盘旧值）；删除字段发 `[]`/`null`，删账号发 `{uid: null}`。
- 加载失败时用空对象兜底（一次保存就清库）；失败必须进 fatalBar / toast。
- 把标注字段写回 `data.json`；把 `data.json` 当标注的备份或恢复源。
- 清理逻辑碰 `cover_cache/`（封面是数据不是缓存）；把用户数据放进会被淘汰的 `cache/`。
- 常驻进程整份回写别的进程可能改过的文件（典型症状：界面改了，一秒后变回原样）；落盘前直读磁盘、按字段合并，且只读要走无副作用的读函数。

**已确认业务口径（改动 = 改需求，必须先问）**

1. 六档：沸 24h / 热 3天 / 温 7天 / 凉 30天 / 寒 3月 / 冻 3月+；「沸」必须带密度证据（24h≥2 或 72h≥3），不能只看时间。
2. 定档（`interval>0`）是独立体系，界面显示「定档」，不贴追更标签。
3. 按**作品 ID** 判重，不按日期、不按文件名长度这类间接指标。
4. 认人只认 SEC_UID / uid，**昵称不参与判定**。
5. 「扫不到」只停用不移出名单；7 天后自动回探，探到即恢复。
6. 分档看作品**发布时间**，不看下载时间。
7. 作品排序到秒：`(date, post_ts, aid, mtime)`，前后端同一套键。
8. 每作者一行 = 固定列数 grid，**绝不左右滑动**；列表卡片不显示 UID。
9. 界面文案简洁，长解释挂 `title`。
10. 「⚡ 立即全扫」不要求作者在追更名单里（扫完不留痕）。
11. 「账号池」= 用户自己的查询号池，不是作者账号。
12. 切换类按钮送「目标状态」，不拿按钮文案反推。

**范围**

- 不做账号体系 / 云端 / 多用户；不引框架、构建链、npm、pip 运行时依赖。
- 不改 DouK 源码；改 `Volume/settings.json` 前必须确认 DouK 进程已退出（退出时会整份回写）。
- 不做未要求的重构、重命名、批量格式化；视觉大改先做一小块给用户看。
- 不把真实 UID、昵称、cookie、本机绝对路径写进仓库任何文件或提交信息（仓库是公开的）。

### 4.4 高危操作

删作品文件 / 清回收站 / 清缓存 / 迁移目录 / 改 `paths.py`：**先列清单 → 说明影响 → 等确认 → 小批量执行 → 每批校验**。
注意本机 `os.remove()` 可能被重定向进回收站（`CODEBUDDY_SAFE_DELETE_ENABLED=0` 不一定生效），真删需 `DeleteFileW`；清回收站时 `$R` 与 `$I` 必须成对删。

---

## 5. 特定工作流与 Git 规范（Workflows）

### 5.1 修 bug

1. **复现**：先看是 GET 正常还是 POST 卡、带锁还是不带锁；再做最小复现（curl / 单测）。
2. **取证**：日志、`/api/*_status`、`py-spy dump --pid` 看持锁线程。**没有证据不下结论。**
3. **定根因**：区分「数据坏了 / 环境问题 / 代码缺陷」。环境类（代理、编码、安全删除钩子）不要去「修」。
4. **最小改动**：只改根因那一处；顺手发现的其他问题记下来，不混进同一个 commit。
5. **回归**：语法 + 自测 + 真跑，并确认原来失败的那条路径现在通过。

### 5.2 加功能

先读 `PROJECT.md` 对应章节 → grep 现有同类能力 → 服务端接口 + 前端视图 + 自测项一起做 → 同步 `CONFIG.md` 的接口清单。

### 5.3 改界面

先量现状尺寸（`.workbuddy/shot_size.py`）→ 改 → 同一视口再量一次对比 → 升 `?v=` → 提示用户强刷。布局类改动要说清「为什么这样排」（用户会按截图逐条核对）。

### 5.4 Git

- **commit 由助手做，push 由用户做。** 不代推、不 `--force`、不跳 hook。
- 一份自洽的改动一个 commit，不攒；提交信息 `类型：中文描述`，类型沿用现状：`feat` / `fix` / `docs` / `style` / `refactor` / `chore`。
- 正文列要点（改了什么、为什么、验证结果）；不写「更新代码」这类无信息内容。
- 已推送的提交不 `--amend`；未推送的可以（如提交信息写错）。
- 不提交运行时数据、个人数据、`_archive/`、`.workbuddy/`。

### 5.5 收尾清单（每次改完固定动作）

1. `bump_version`（改了前端）；
2. 重启服务 / 追更常驻（改了对应后端）；
3. 同步 `README.md` / `PROJECT.md`（第八节踩坑 + 附录 A）/ `HANDOVER.md`（状态与基准）；
4. commit；
5. 有长期价值的根因或口径写进 `.workbuddy/memory/YYYY-MM-DD.md`，铁律提炼进 `MEMORY.md`。

### 5.6 交付说明格式

`结论` → `根因（带证据）` → `改了什么（文件+要点）` → `验证结果（真跑的命令与返回值）` → `用户要做什么（刷新/重启/注意）`。控制在 50 行内，不确定的地方明确标注。

### 5.7 症状速查

| 症状 | 先查 |
|---|---|
| 点了没反应 / 按钮一直转 | GET 是否正常 → POST 是否卡 → `py-spy dump` 看谁持锁 |
| 改了什么都没变化 | `?v=` 升没升、浏览器缓存、服务是否重启 |
| 作品数 / 星标数不对 | `/api/meta` 与 `data.json.meta` 对账；是否被当成合成账号 |
| 追更重复下载 | 判重三层（ID 账本 / 日期+描述 / 文件名）；`missing_of_author.py` 对账 |
| 追更「抖音连续失败」 | 先看 `watch.log` 是否 `over proxy 127.0.0.1`（环境，不是账号） |
| 卡在「加载中…」 | JS 报错红条；HTML 与 JS 版本是否错配 |
| 图片 / 视频 404 | `mediaUrl()` 编码、文件是否被移走、缩略图缓存是否过期 |
| 删了文件空间没释放 | 是否被重定向进回收站 |

---

## 6. 文档索引

| 想知道 | 读 |
|---|---|
| 怎么用、出问题怎么办 | `browser/docs/GUIDE.md` |
| 目录 / 接口 / 数据结构 / 踩坑 / 设计决策 | `browser/docs/PROJECT.md` |
| 配置项大全、模块清单、curl 示例 | `browser/docs/CONFIG.md` |
| 接手项目（现状、硬约束、常用命令） | `browser/docs/HANDOVER.md` |
| 一次性报告、旧版文档（只读） | `browser/docs/archive/` |
| 扩展怎么装 | `douyin-author-marker/INSTALL.md` |
| 历史事故与铁律 | `.workbuddy/memory/MEMORY.md` |
