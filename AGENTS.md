# AGENTS.md

本地抖音作品库的 AI 作业规则。**只写约束，不写背景**；细节查 `browser/docs/`。
冲突时以**代码现状 + 用户最近一次确认的口径**为准，并立即把两边改一致。

## 1. 项目

| | |
|---|---|
| 是什么 | 硬盘上**已下载**的抖音作品 → 可浏览/检索/标注/播放的本地网页 + 自动追更 |
| 不是什么 | 下载器（DouK 负责）、SDK、云端、多用户 |
| 部件 | `browser/`（8723）· `douyin-author-marker/`（8790） |
| 栈 | Python `ThreadingHTTPServer` + 原生 HTML/CSS/JS。无框架、无构建、无 pip 运行时依赖 |
| 解释器 | 服务 3.13；下载器相关子进程 3.12（`curl_cffi` 是 3.12 编译的） |
| 不可再生数据 | 只有 `browser/data/user_data.json`（标注）。其余可重建 |

## 2. 已确认口径（改动 = 改需求，先问）

1. 六档：沸 24h / 热 3天 / 温 7天 / 凉 30天 / 寒 3月 / 冻 3月+；「沸」必须带密度证据。
2. 定档（`interval>0`）是独立体系，界面显示「定档」不是「追更中」。
3. 按**作品 ID** 判重，不按日期、不按文件名长度。
4. 认人只认 SEC_UID / uid；**昵称不参与判定**。
5. 「扫不到」只停用不移出名单，7 天后自动回探。
6. 分档看作品发布时间，不看下载时间。
7. 作品排序到秒：`(date, post_ts, aid, mtime)`，前后端同键。
8. 每作者一行 = 固定列数 grid，**绝不左右滑动**。
9. 界面文案不啰嗦，长解释挂 `title`。
10. 「⚡ 立即全扫」不要求作者在追更名单里。
11. 「账号池」= 用户自己的查询号池，不是作者账号。
12. 切换类按钮送「目标状态」，不拿按钮文案反推。

## 3. 边界

**不做**：改造成下载器 · 动 DouK 源码/配置 · 引框架/构建链 · 账号体系与云端 · 视觉大改（先做一小块给看） · 未要求的重构/重命名/格式化 · 把真实 UID、昵称、cookie、本机路径写进仓库。

**先问**：改 `user_data.json` 结构 · 改分档边界/频率/口径 · 删磁盘文件/清缓存 · 改 `paths.py` 外部路径 · 改 `watch.py` 写盘策略。

## 4. 硬约束

**数据**

- 写标注**只能**走 `merge_save_user_data()`：合并 + 锁 + `mkstemp`/`os.replace`。
- 删字段发显式空值（`[]`/`null`），删账号是 `{uid: null}`；不能靠「键不存在」。
- 其它 JSON 一律 `_write_json()`（临时文件 + 重试 replace）。
- 常驻进程不许整份回写别的进程可能改过的文件；落盘前直读磁盘、按字段合并。
- `cover_cache/` 是数据，任何清理都不许碰。

**进程**

- 禁止裸 `print`：stdout 是没人读的管道时写满 64KB 会**永久阻塞**（2026-11-22 追更全线卡死的原因）。走 `log()` 或写文件。
- 写锁只包「读改写 JSON」；起进程/等心跳/网络/`sleep` 放锁外。
- 共享锁必须 `acquire(timeout=)` 并回明确错误。
- 长任务一律「起任务 + 轮询」，禁止在 HTTP 请求里同步等。
- 批处理兜底用 `except BaseException` + `failed` 计数。
- 所有 `curl_cffi` 请求带 `**NO_PROXY_OPTS`；跨进程中文走 `ensure_ascii=True`。
- 加设置项只改 `DEFAULT_SETTINGS` 一行。
- SQLite 用常驻单连接，不在循环里 connect/close。

**前端**

- 改 html/js/css **必须** `python tools/bump_version.py`，并提示 Ctrl+F5。
- 媒体 URL 用 `mediaUrl()`；保存字段用 `markDirty(uid, 字段)`。
- 新样式追加到 `style.css` 末尾；CSS 修饰类组合写 `.btn.btn-primary`。
- 滚动容器是 `.content`/`#wallScroll`，不是 `window`。
- 写请求必须带超时（35s），超时要放开按钮并说明。
- 加新视图要改四处互相隐藏 + `returnView` 分支，并 A→B→C→A 走一遍。

## 5. 目录

```
browser/src/        server.py(8723) scanner.py watcher.py watch_core.py watch.py
                    newcheck.py download_db.py user_data_store.py paths.py
                    latest_helper.py profile_helper.py  web/
browser/tools/      自测与一次性脚本（legacy/ 不维护）
browser/docs/       GUIDE PROJECT CONFIG HANDOVER + archive/（只读）
douyin-author-marker/  extension/ + local-service/bridge.py(8790)
```
`data/ backup/ export/ cache/ recycle-bin/ _archive/ .workbuddy/` 均不入库。
新增文件去处：活代码 `src/`、一次性脚本 `tools/`、过期报告 `docs/archive/`（在 `archive/README.md` 登记）。

## 6. 改完必做

```bash
node --check src/web/app.js
python -m py_compile src/server.py src/watch_core.py

PYTHONPATH= C:/Python312/python.exe tools/selftest_watch.py   # 追更
node tools/selftest_ui.js                                     # 前端模板
python tools/selftest_newcheck.py                             # 新作品判定

curl -s --noproxy 127.0.0.1 http://127.0.0.1:8723/api/meta
```

1. 语法 + 相关自测全过；
2. **真接口/真界面**跑一次，返回值抄进交付说明；
3. 改前端升版本号；改 `server.py` / `watch_core.py` 重启（`watch_core` 还要重启 `watch.py`）；
4. 想清影响面：有没有第二处同名逻辑；
5. 同步 `README.md` / `PROJECT.md`（含第八节踩坑）/ `HANDOVER.md`。

启动：`start-all.bat`；单独跑服务要带 `PYTHONPATH= CODEBUDDY_SAFE_DELETE_ENABLED=0 NO_PROXY=127.0.0.1,localhost`。
本机有 `http_proxy`：curl 必须 `--noproxy 127.0.0.1`；中文参数必须 urlencode。
真浏览器验证：`.workbuddy/shot_size.py`（第二参数是 JS 本体、必须包 IIFE）。

**「改好了」= 语法过 + 自测过 + 真跑过 + 现象确实变了。** 不许用「应该好了」「可能是缓存」。

## 7. 交付

- **commit 我做，push 用户做。** 一份自洽改动一个 commit，中文信息，不攒、不 amend 已推提交。
- 回复用户按：结论 → 根因（带证据）→ 改了什么 → 验证结果 → 用户要做什么。50 行内。
- 有长期价值的根因/口径追加到 `.workbuddy/memory/YYYY-MM-DD.md`，铁律进 `MEMORY.md`。

## 8. 红线

数据：整份覆盖 `user_data.json` · 空对象兜底加载失败 · 标注写进 `data.json` · 清理碰 `cover_cache`。
进程：常驻代码裸 `print` · 锁内等进程/网络/sleep · 无限 `acquire()` · HTTP 里跑长任务 · 循环里开关 SQLite。
口径：按昵称认人/回填 · 用间接指标判「同一件作品」 · 混同「没作品」与「没查到」 · 自改六档与定档语义。
前端：fetch `data.json` · 用 `encodeURI` · 不升 `?v=` 就说改好了 · 新 CSS 写在覆盖层前 · 保存不 `markDirty` · 每作者一行改回横滑 · 列表加回 UID。
纪律：未要求就重构/整站改版 · 改 DouK 配置不先确认其进程退出 · 引框架/构建链 · 个人数据入库 · 代 push 或攒 commit · 破坏性操作不列清单不等确认 · 「应该好了」式交付。

## 9. 文档

`GUIDE.md` 怎么用 · `PROJECT.md` 结构与踩坑 · `CONFIG.md` 配置与 curl · `HANDOVER.md` 接手 · `archive/` 只读 · `.workbuddy/memory/MEMORY.md` 历史铁律。

症状速查：点了没反应 → GET 是否正常、POST 是否卡、`py-spy dump` 看持锁 · 改了没变化 → `?v=` 与缓存 · 追更重复下载 → 判重三层 · 追更「连续失败」→ 先看 `watch.log` 是不是 `over proxy 127.0.0.1`。
