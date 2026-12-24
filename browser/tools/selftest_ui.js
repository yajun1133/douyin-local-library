/* 前端模板的离线冒烟测试：把 app.js 丢进 vm 里跑（DOM 全打桩），
   直接调生成 HTML 的函数看输出。目的是抓「显示项开关没接上」「拼接出 undefined」
   这类只有打开页面才看得见的问题 —— 这台机器上浏览器截图通道不可用。

   跑法：node tools/selftest_ui.js
*/
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'web', 'app.js'), 'utf8');

function el() {
    const e = {
        style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        children: [], value: '', textContent: '', innerHTML: '', checked: false,
        addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
        querySelector() { return null; }, querySelectorAll() { return []; },
        setAttribute() {}, getAttribute() { return null; }, focus() {}, click() {},
        getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0 }; },
        closest() { return null; }, matches() { return false; },
    };
    return e;
}

const store = {};
const sandbox = {
    console,
    Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, isNaN, isFinite,
    parseInt, parseFloat, encodeURIComponent, decodeURIComponent, Promise, Set, Map,
    URLSearchParams,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: () => 0,
    localStorage: {
        getItem: (k) => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; },
    },
    location: { href: '', hash: '', reload() {} },
    navigator: { userAgent: 'node' },
    fetch: () => new Promise(() => {}),
    document: {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => el(),
        createDocumentFragment: () => el(),
        addEventListener() {},
        body: el(),
        documentElement: el(),
        activeElement: null,
    },
};
sandbox.window = sandbox;
sandbox.window.addEventListener = () => {};
sandbox.window.matchMedia = () => ({ matches: false, addEventListener() {} });
sandbox.globalThis = sandbox;

const FAIL = [];
function chk(name, cond, extra) {
    console.log((cond ? '  OK   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + String(extra)));
    if (!cond) FAIL.push(name);
}

vm.createContext(sandbox);
try {
    // 顶层 const / let 不会挂到 vm 的全局对象上，追加一行把它们交出来给测试用
    const EXPORTS = '\n;globalThis.__t = { uiFields, state, previewRowHtml, ndAuthorHead, ndCard,'
        + ' altSortedGroups, authorCardHtml, authorRowHtml, wvRenderTable, uiFieldsSectionHtml,'
        + ' uiToggleField, uiSaveFields, wvRenderAccounts, queueState, renderQueue,'
        + ' ncState, ncRender, ncRenderFilterRows, ncUpdateScopeSum, ncLatestRange,'
        + ' ncSetView, ncSetFilter, ncBadge, ncRowHtml, ncCardHtml, ncRenderScope,'
        + ' watchBarHtml, WATCH_FREQS, ndMergeItem, afOptions, afVisible, afRowText,'
        + ' watchBlockReason, authorStatusText,'
        + ' afPutParams, afSentence, watchFixOptions, watchFixVisible,'
        + ' filesState, renderFilesTabs, dashState, dashViewHtml, dashSkeletonHtml, dashSeries, dashShiftDay,'
        + ' dashStatusRingHtml, dashWatchLineHtml, dashTierLineSvg, dashPickTier, DASH_TIERS,'
        + ' dashTierWhen, dashTierFreq, dashDur, dashBindLine, dashBindTierTip, dashPlayLine,'
        + ' wvState, wvCardHtml, wvRowHtml, wvListSig, WV_PAGE, wvAppendRows,'
        + ' cacheRowHtml, saveCacheCap, BATCH_TABS, BATCH_TAB_PANES, batchViewState,'
        + ' renderBatchViewTabs };';
    vm.runInContext(SRC + EXPORTS, sandbox, { filename: 'app.js' });
} catch (e) {
    console.log('  FAIL app.js 在打桩环境里跑不起来：' + e.message);
    process.exit(1);
}

const T = sandbox.__t;
const A = { uid: 'u1', nickname: '测试作者', work_count: 12, latest: '2026-11-14 12:00',
    status: '正常', level: '夯', update_freq: '周', tags: ['纹身', '舞蹈'],
    last_download: Math.floor(Date.now() / 1000) - 3 * 86400, watch: true, starred: true };

console.log('\n[1] 全部作者卡片：默认全显示');
let h = T.authorCardHtml(A);
chk('带账号状态徽章', /class="mini-tag st-/.test(h), h.slice(0, 200));
chk('带等级徽章', /lv-hang/.test(h), '');
chk('带更新频率', /freq-tag/.test(h), '');
chk('带标签', h.indexOf('纹身') >= 0, '');
chk('带追更角标', /watch-badge/.test(h), '');
chk('带最后下载', /dl-ago/.test(h), '');
chk('没有 undefined', h.indexOf('undefined') < 0, h.match(/.{20}undefined.{20}/));

console.log('\n[2] 全部作者卡片：关掉 状态 / 标签 / 追更 / 最后下载');
T.uiFields.authors.status = false;
T.uiFields.authors.tags = false;
T.uiFields.authors.watch = false;
T.uiFields.authors.lastdl = false;
h = T.authorCardHtml(A);
chk('状态徽章没了', !/class="mini-tag st-/.test(h), '');
chk('标签没了', h.indexOf('纹身') < 0, '');
chk('追更角标没了', !/watch-badge/.test(h), '');
chk('最后下载没了', !/dl-ago/.test(h), '');
chk('等级 / 频率还在（只关了四项）', /lv-hang/.test(h) && /freq-tag/.test(h), '');
chk('作品数仍在', h.indexOf('12 作品') >= 0, '');

console.log('\n[3] 每作者一行：同一套开关');
T.uiFields.authors.level = false;
let r = T.authorRowHtml(Object.assign({}, A, { recent: [], recent_more: 0 }));
chk('等级关了就不出现', !/lv-hang/.test(r), '');
chk('频率还在', /freq-tag/.test(r), '');
chk('最后下载关了 → 不显示 ⬇', r.indexOf('⬇') < 0, '');
chk('没有 undefined', r.indexOf('undefined') < 0, r.match(/.{20}undefined.{20}/));

// 复原，后面的用例按默认来
Object.keys(T.uiFields.authors).forEach((k) => { T.uiFields.authors[k] = true; });

console.log('\n[4] 追更卡片：作者封面 + 徽章 + 状态');
// 2026-11-29：卡片和表格改成「只渲染当前视图」，测卡片必须先把显示模式切到 card，
// 否则 #wvCards 是空的（表格模式下故意不建卡片 DOM）。
T.wvState.view = 'card';
T.wvState.rendered = 0;
T.wvState.listSig = '';
const W = { uid: 'u2', nickname: '追更作者', enabled: true, works: 88, downloads: 5,
    last_post: Math.floor(Date.now() / 1000) - 3600, next_check: Date.now() / 1000 + 600,
    tier: 'hot', last_scan: '2026-11-15 12:00:00', in_lib: true, fails: 0, bulk: false,
    cover: { workFile: 'UIDx_某作者_发布作品/2026-10-01-某作者-标题.mp4' },
    level: '顶级', freq: 'day', status: '正常', tags: ['可爱'], starred: true };
// wvRenderTable 需要整套 DOM，这里只测它用到的那几个渲染片段：先造一个最小 DOM
const cells = {};
sandbox.document.getElementById = (id) => (cells[id] = cells[id] || el());
sandbox.document.querySelector = (sel) => (sel.indexOf('table') >= 0 ? null : el());
T.wvRenderTable([W]);
const cardHtml = (cells['wvCards'] || {}).innerHTML || '';
chk('卡片复用了主页作者卡结构', /author-card/.test(cardHtml), cardHtml.slice(0, 160));
chk('卡片带封面图', /author-cover/.test(cardHtml) && /UIDx_/.test(cardHtml), '');
chk('卡片带追更角标', /watch-badge/.test(cardHtml), '');
chk('卡片带作品数 / 追更数', cardHtml.indexOf('88 作品') >= 0 && cardHtml.indexOf('追更 5') >= 0, '');
chk('卡片带档位', /wv-tag/.test(cardHtml), '');

console.log('\n[5] 追更卡片：档位 / 追更标记 / 状态 / 频率 / 标签逐项关（2026-11-15 拆分后）');
T.uiFields.watch.tier = false;
T.wvRenderTable([W]);
let c5 = (cells['wvCards'] || {}).innerHTML || '';
chk('档位关掉后卡片上没有档位标签', !/wv-tag/.test(c5), '');
chk('追更标记还在', /watch-badge/.test(c5), '');
T.uiFields.watch.watchBadge = false;
T.uiFields.watch.freq = false;
T.uiFields.watch.tags = false;
T.uiFields.watch.status = false;
T.wvRenderTable([W]);
c5 = (cells['wvCards'] || {}).innerHTML || '';
chk('追更标记关掉后没有角标', !/watch-badge/.test(c5), '');
chk('频率关掉后没有 freq-tag', !/freq-tag/.test(c5), '');
chk('标签关掉后没有「可爱」', c5.indexOf('可爱') < 0, '');
chk('等级没关 → 还在', /lv-top/.test(c5), '');
T.uiFields.watch.works = false;
T.uiFields.watch.dl = false;
T.uiFields.watch.when = false;
T.uiFields.watch.stopTag = false;
T.wvRenderTable([W]);
const card2 = (cells['wvCards'] || {}).innerHTML || '';
chk('作品数没了', card2.indexOf('88 作品') < 0, '');
chk('追更下载数没了', card2.indexOf('追更 5') < 0, '');
chk('「下次 …」没了', card2.indexOf('下次') < 0, '');
chk('封面 / 名字还在', /author-cover/.test(card2) && card2.indexOf('追更作者') >= 0, '');
Object.keys(T.uiFields.watch).forEach((k) => { T.uiFields.watch[k] = true; });

console.log('\n[4b] 追更名单：只渲染当前视图 + 分片首屏（2026-11-29 滚动性能）');
T.wvState.view = 'table';
T.wvState.rendered = 0;
T.wvState.listSig = '';
T.wvRenderTable([W]);
const tblHtml = (cells['wvTbody'] || {}).innerHTML || '';
const cardHtmlTab = (cells['wvCards'] || {}).innerHTML || '';
chk('表格模式：表格有行', /wv-link/.test(tblHtml), tblHtml.slice(0, 120));
chk('表格模式：不建卡片 DOM（省约 2 万节点）', cardHtmlTab === '', cardHtmlTab.slice(0, 120));
// 450 位作者：首屏只该铺 WV_PAGE 行，剩下的等滚动追加
const many = [];
for (let i = 0; i < 450; i++) many.push(Object.assign({}, W, { uid: 'n' + i, nickname: '作者' + i }));
T.wvState.rendered = 0;
T.wvState.listSig = '';
T.wvRenderTable(many);
const manyHtml = (cells['wvTbody'] || {}).innerHTML || '';
chk('首屏只铺 ' + T.WV_PAGE + ' 行（不是 450）',
    (manyHtml.match(/wv-link/g) || []).length === T.WV_PAGE,
    (manyHtml.match(/wv-link/g) || []).length);
// 同一份数据再渲染一次：签名没变就该一次 innerHTML 都不写（5 秒轮询的常态）
cells['wvTbody'].innerHTML = 'SENTINEL';
T.wvRenderTable(many);
chk('签名没变时根本不碰 DOM（5 秒轮询不再重写整表）',
    cells['wvTbody'].innerHTML === 'SENTINEL', String(cells['wvTbody'].innerHTML).slice(0, 40));

console.log('\n[5b] 老版本键迁移：chips / state 拆成新粒度');
// 模拟「今天早些时候那版」存下来的 localStorage
store['uiFields'] = JSON.stringify({ watch: { chips: false, state: false } });
// 重新求值一遍那段初始化（uiFields 是 const，只能新开一个 vm 实例）
const vm2 = require('vm');
const sb2 = Object.assign({}, sandbox);
// document 要给一份干净的：上面 [4] 为了让 wvRenderTable 跑起来改过共享的那份，
// 直接复用会让版本自检那段拿到一个没有 src 的假节点
sb2.document = Object.assign({}, sandbox.document,
    { querySelector: () => null, getElementById: () => null });
sb2.globalThis = sb2;   // 第 1 个 vm 里 globalThis 指回自己的沙箱，这里也得指回自己
vm2.createContext(sb2);
const EXPORTS2 = '\n;globalThis.__t2 = { uiFields };';
vm2.runInContext(SRC + EXPORTS2, sb2, { filename: 'app2.js' });
const f2 = sb2.__t2.uiFields.watch;
chk('chips=false → 状态/等级/频率/标签 都关',
    f2.status === false && f2.level === false && f2.freq === false && f2.tags === false,
    JSON.stringify(f2));
chk('state=false → 档位/停用标签 都关', f2.tier === false && f2.stopTag === false,
    JSON.stringify(f2));
chk('其余项仍默认打开', f2.works === true && f2.dl === true && f2.when === true, '');
delete store['uiFields'];

console.log('\n[6] 新下载页：徽章 / 发布时间 / 每组数量');
const G = { uid: 'u3', nickname: 'ND作者', watch: true, watch_enabled: true,
    level: '一般', freq: '3天', status: '停更/偶更', tags: ['美食'],
    items: [{ rel: 'a', rels: ['a'], date: '2026-11-14', desc: 'd', is_video: true, files: 1, size: 1, mtime: 1 }] };
let nd = T.ndAuthorHead(G, 0);
chk('表头有等级/频率/状态/标签', /mini-tag/.test(nd) && nd.indexOf('美食') >= 0, '');
chk('表头有每组数量', /nd-cnt/.test(nd), '');
// 定档的名字底色必须和「追更」分开（2026-11-27 用户要求：定档淡蓝、追更红）。
// 两个字段都要从 /api/new_downloads 一路带到表头，漏一个就又变回一片红。
const ndFix = T.ndAuthorHead({ ...G, watch: true, watch_fixed: true }, 0);
chk('定档作者：名字用 fixed 类（淡蓝）', ndFix.indexOf('nd-name fixed') >= 0, ndFix.slice(0, 160));
chk('定档作者：不再套 watching 红底', ndFix.indexOf('nd-name watching') < 0, '');
chk('定档作者：悬停说明写明「定档追更」', ndFix.indexOf('定档追更') >= 0, '');
chk('普通追更作者：仍是 watching', T.ndAuthorHead({ ...G, watch_fixed: false }, 0)
    .indexOf('nd-name watching') >= 0, '');
let cardN = T.ndCard(G.items[0], 'ND作者', 0, 0);
chk('卡片有发布时间', /nd-time/.test(cardN), '');
T.uiFields.newdl.tags = false;
T.uiFields.newdl.cnt = false;
T.uiFields.newdl.post = false;
nd = T.ndAuthorHead(G, 0);
cardN = T.ndCard(G.items[0], 'ND作者', 0, 0);
chk('标签关了', nd.indexOf('美食') < 0, '');
chk('每组数量关了', !/nd-cnt/.test(nd), '');
chk('发布时间关了', !/nd-time/.test(cardN), '');
chk('等级还在', /mini-tag/.test(nd), '');
Object.keys(T.uiFields.newdl).forEach((k) => { T.uiFields.newdl[k] = true; });

// 2026-11-27：四处筛选（全部作者 / 导出 / 新下载 / 新作品检测）收敛成一份核心，
// 这里锁住「候选值 / 级联 / 文案 / 参数」—— 以后任何一个页面改歪了，这里会先红。
console.log('\n[6c] 作者属性筛选：四处共用一份核心');
const afFix = T.afOptions('fix');
chk('定档候选 = 自动 + 8 个固定间隔', afFix.length === 9 && afFix[0][0] === 'auto', JSON.stringify(afFix));
chk('定档第一项写「自动定档」', afFix[0][1] === '自动定档', afFix[0][1]);
chk('追更候选只有 追更中 / 不追更', T.afOptions('watch').map((x) => x[0]).join() === 'yes,no', '');
chk('定档：追更中才可见', T.afVisible('fix', { watch: ['yes'] }, { watch: 'or' }) === true, '');
chk('定档：不追更时隐藏', T.afVisible('fix', { watch: ['no'] }, { watch: 'or' }) === false, '');
chk('定档：追更行切 － 时隐藏', T.afVisible('fix', { watch: ['yes'] }, { watch: 'not' }) === false, '');
chk('一行文案：定档 1 天', T.afRowText('fix', ['86400']) === '定档：1 天', T.afRowText('fix', ['86400']));
const afP1 = new URLSearchParams();
T.afPutParams(afP1, { watch: ['yes'], fix: ['86400'] }, {});
chk('参数：watch=yes&fix=86400', afP1.toString() === 'watch=yes&fix=86400', afP1.toString());
const afP2 = new URLSearchParams();
T.afPutParams(afP2, { watch: ['yes', 'no'], fix: ['86400'] }, {});
chk('追更两个都勾 → 不传 watch，只传 fix',
    afP2.get('watch') === null && afP2.get('fix') === '86400', afP2.toString());
const afP3 = new URLSearchParams();
T.afPutParams(afP3, { watch: ['no'], fix: ['86400'] }, {});
chk('不追更时不传 fix（级联兜底）', afP3.get('fix') === null, afP3.toString());

// 2026-11-23 用户报「作品呢？」：实况图帖（静帧 jpeg + 3 秒动效 mp4 同一条）在新下载里
// 只翻得出 2 段 mp4，3 张图被聚合逻辑吞了。口径：**一个文件都不许丢**，
// is_video 只决定卡片封面走抽帧、不再影响 rels。
console.log('\n[6b] 新下载页：图 + 动效混排的作品，文件一个都不许丢');
const live = { rel: 'x/2026-11-23-a-你这样_4.mp4',
    rels: ['x/2026-11-23-a-你这样_1.jpeg', 'x/2026-11-23-a-你这样_2.jpeg',
        'x/2026-11-23-a-你这样_3.mp4', 'x/2026-11-23-a-你这样_4.mp4',
        'x/2026-11-23-a-你这样_5.jpeg'],
    date: '2026-11-23', desc: '你这样', is_video: true, files: 5, size: 1, mtime: 1 };
let liveCard = T.ndCard(live, '实况作者', 0, 0);
chk('角标写 5 个文件（不是 2）', liveCard.indexOf('<span class="nd-multi">5</span>') >= 0,
    liveCard.slice(liveCard.indexOf('nd-multi') - 40, liveCard.indexOf('nd-multi') + 40));
const gm = { uid: 'um', nickname: '跨页', items: [] };
T.ndMergeItem(gm, { rel: 'x/a_1.jpeg', rels: ['x/a_1.jpeg', 'x/a_2.jpeg'],
    date: '2026-11-23', desc: 'x', is_video: false, files: 2, mtime: 2 });
T.ndMergeItem(gm, { rel: 'x/a_3.mp4', rels: ['x/a_3.mp4'],
    date: '2026-11-23', desc: 'x', is_video: true, files: 1, mtime: 3 });
chk('跨页合并后 rels = 3（图没被视频顶掉）', gm.items[0].rels.length === 3,
    JSON.stringify(gm.items[0].rels));
chk('门面仍是视频', gm.items[0].is_video === true && /\.mp4$/.test(gm.items[0].rel),
    gm.items[0].rel);

console.log('\n[7] 导出预览行：四个字段都在（隐藏交给 CSS）');
const rowHtml = T.previewRowHtml({ uid: 'u4', nickname: '预览作者', alias: '', level: '夯',
    tags: ['标签A'], status: '正常', latest: '2026-11-10' });
chk('四个字段齐全', /ep-f-tag/.test(rowHtml) && /ep-f-level/.test(rowHtml)
    && /ep-f-status/.test(rowHtml) && /ep-f-latest/.test(rowHtml), '');

console.log('\n[8] 大小号置顶排序');
T.state.altGroups = [{ key: 'a', size: 3 }, { key: 'b', size: 2 }, { key: 'c', size: 1 },
    { key: 'd', size: 9 }];
T.state.altGroupPins = ['c', 'b'];
let order = T.altSortedGroups().map((g) => g.key).join('');
chk('置顶的按置顶顺序在前，其余保持原序', order === 'cbad', order);
T.state.altGroupPins = [];
order = T.altSortedGroups().map((g) => g.key).join('');
chk('没置顶就原样', order === 'abcd', order);
T.state.altGroupPins = ['nope', 'a'];
order = T.altSortedGroups().map((g) => g.key).join('');
chk('置顶里失效的 key 不影响结果', order === 'abcd', order);

console.log('\n[9] 设置里的「界面显示项」：分组、勾选状态、切换生效');
const sec = T.uiFieldsSectionHtml();
chk('四个界面各一组', (sec.match(/ui-field-group/g) || []).length === 4,
    (sec.match(/ui-field-group/g) || []).length);
chk('默认都是勾上的', (sec.match(/checked/g) || []).length ===
    (sec.match(/type="checkbox"/g) || []).length, '');
chk('每个勾选框都带视图/字段标记', (sec.match(/data-uiview=/g) || []).length ===
    (sec.match(/type="checkbox"/g) || []).length, '');
const fakeEl = { checked: false, getAttribute: (k) => (k === 'data-uiview' ? 'newdl' : 'post') };
T.uiToggleField(fakeEl);
chk('取消勾选 → 内存里变成 false', T.uiFields.newdl.post === false, T.uiFields.newdl.post);
chk('同时写进了 localStorage', JSON.parse(store['uiFields'] || '{}').newdl.post === false,
    store['uiFields']);
fakeEl.checked = true;
T.uiToggleField(fakeEl);
chk('再勾上 → 恢复 true', T.uiFields.newdl.post === true, T.uiFields.newdl.post);

console.log('\n[10] 账号池：停用/启用按钮带的是「目标状态」，不是按钮文字');
// 这一格原来靠 `btn.textContent === '停用'` 反推，逻辑是反的：点「停用」发出去的是
// enabled:true，服务端把值又设回 true = 什么都没发生（2026-11-17 用户报「停不掉」）。
// 现在改成读 data-next（1=启用 / 0=停用），这里把两种行都过一遍。
// [4] 那段把 getElementById 换成了 cells 缓存，这里直接复用同一份节点
const accBox = sandbox.document.getElementById('wvAccBody');
T.wvRenderAccounts({ accounts: [
    { id: 'a1', label: '下载器账号', enabled: true, logged_in: true, sid_tail: 'f2133b',
      ok: 49455, fail: 0, req_today: 4586, cool_left: 0, last_error: '' },
    { id: 'a2', label: '小号', enabled: false, logged_in: true, sid_tail: '2c57c2',
      ok: 0, fail: 0, req_today: 0, cool_left: 0, last_error: '' },
] });
const accHtml = accBox.innerHTML || '';
const btnOf = (id) => (accHtml.match(new RegExp('data-aact="toggle" data-aid="' + id +
    '" data-next="(\\d)"')) || [])[1];
chk('启用中的号 → 按钮是停用（data-next=0）', btnOf('a1') === '0', btnOf('a1'));
chk('停用中的号 → 按钮是启用（data-next=1）', btnOf('a2') === '1', btnOf('a2'));
chk('五列都写死在 colgroup 里（不再靠 30% 撑）',
    (accHtml.match(/<col[ >]/g) || []).length === 5, (accHtml.match(/<col[ >]/g) || []).length);
chk('有可用号时不弹「全都停用」提醒', accHtml.indexOf('wv-acc-warn') < 0, '');
T.wvRenderAccounts({ accounts: [
    { id: 'a2', label: '小号', enabled: false, logged_in: true, sid_tail: '2c57c2',
      ok: 0, fail: 0, req_today: 0, cool_left: 0, last_error: '' },
] });
chk('全停用 → 提醒条出现', (accBox.innerHTML || '').indexOf('wv-acc-warn') >= 0, '');
chk('停用态不再整行压透明（wv-off 不套在号池行上）',
    (accBox.innerHTML || '').indexOf('class="wv-off"') < 0, '');

console.log('\n[10b] 账号池：只显示「今日成功/失败」，备注顶在左边，cookie 不外显');
// 2026-11-18 用户口径：
//   ① 累计 52483/0 那种数没意义 → 只看今天成没成（ok_today / fail_today）
//   ② 每个号要有备注（「这是哪个号」），备注显示在左边；cookie 认不出人，别占位。
T.wvRenderAccounts({ accounts: [
    { id: 'b1', label: '下载器账号（默认）', note: '主号', enabled: true, logged_in: true,
      sid_tail: 'f2133b', ok: 49455, fail: 0, ok_today: 1287, fail_today: 6,
      req_today: 1300, cool_left: 0, last_error: '' },
    { id: 'b2', label: '账号', note: '', enabled: true, logged_in: true,
      sid_tail: '2c57c2', ok: 50000, fail: 3, ok_today: 0, fail_today: 0,
      req_today: 0, cool_left: 0, last_error: '' },
] });
const accHtml2 = accBox.innerHTML || '';
chk('「成功/失败」用的是今天的数（1287/6）', accHtml2.indexOf('>1287/6<') >= 0, '');
chk('累计数（49455 / 50000）不再出现在表里',
    accHtml2.indexOf('49455') < 0 && accHtml2.indexOf('50000') < 0, '');
chk('表头写明是今日成功/失败', accHtml2.indexOf('今日成功 / 今日失败') >= 0, '');
chk('有备注的号：备注顶在主位', accHtml2.indexOf('>主号</b>') >= 0, '');
chk('备注可点（data-aact="note" 指向这个号）',
    /data-aact="note" data-aid="b1"/.test(accHtml2), '');
chk('没备注的号：退回 label + ✎ 提示',
    accHtml2.indexOf('is-empty') >= 0 && accHtml2.indexOf('wv-pool-pen') >= 0, '');
chk('cookie 末 6 位不作为可见文字（只在 title 里）',
    accHtml2.indexOf('>…f2133b<') < 0, '');
chk('cookie 末 6 位在 title 里还查得到', accHtml2.indexOf('…f2133b') >= 0, '');

console.log('\n[10c] 待下载区：在追更的作者带「追更中」标记，且能在设置里关掉');
// 2026-11-18 用户要求：待下载区里已经在自己追更名单上的人要能一眼看出来。
// 追更索引来自 /api/watch/keys（`uid:xxx` / `sec:xxx` → {tier, enabled}）。
const qels = {};
['queueBody', 'queueSub', 'queueUndoBtn', 'queuePreviewBtn'].forEach((id) => { qels[id] = el(); });
const prevGetById = sandbox.document.getElementById;
sandbox.document.getElementById = (id) => qels[id] || prevGetById(id);
T.queueState.err = '';
T.queueState.preview = false;
T.queueState.clearedAt = '';
T.queueState.items = [
    { uid: 'u-watch', nickname: '在追的作者', tags: [], in_lib: true, created: true },
    { uid: 'u-plain', nickname: '没在追的作者', tags: [], in_lib: true, created: true },
];
T.queueState.watch = { 'uid:u-watch': { tier: 'boil', enabled: true } };
T.renderQueue();
const qHtml = qels.queueBody.innerHTML || '';
chk('在追更的那一行带「追更中」', qHtml.indexOf('追更中') >= 0, '');
chk('只标在追更的那一行', (qHtml.match(/queue-state wq/g) || []).length === 1,
    (qHtml.match(/queue-state wq/g) || []).length);
chk('标记里带档位（沸档）', qHtml.indexOf('沸档') >= 0, '');
chk('定档作者在待下载区写「定档」，不写「追更中」',
    (function () {
        T.queueState.watch = { 'uid:u-watch': { tier: 'fixed', enabled: true } };
        T.renderQueue();
        const h = qels.queueBody.innerHTML || '';
        return h.indexOf('>定档</span>') >= 0 && h.indexOf('>追更中</span>') < 0;
    })(), '');
chk('追更已停用的显示「追更·已停」',
    (function () {
        T.queueState.watch = { 'uid:u-watch': { tier: 'hot', enabled: false } };
        T.renderQueue();
        return (qels.queueBody.innerHTML || '').indexOf('追更·已停') >= 0;
    })(), '');
chk('设置里关掉追更标记 → 一行都不标',
    (function () {
        T.uiFields.export.queueWatch = false;
        T.queueState.watch = { 'uid:u-watch': { tier: 'boil', enabled: true } };
        T.renderQueue();
        const off = (qels.queueBody.innerHTML || '').indexOf('queue-state wq') < 0;
        T.uiFields.export.queueWatch = true;
        return off;
    })(), '');
sandbox.document.getElementById = prevGetById;

console.log('\n[11] 新作品检测：四类分栏 + 横栏/卡片两种视图 + 疑似解封标记');
// 2026-11-18 用户要求：「扫完之后把作者列在下面并分好类：有更新/没作品/没更新，
// 列成一个横栏可以让我点击切换类（类似追更那边的样式），也要横栏和卡片两种」。
const ncEls = {};
['ncBody', 'ncFilters', 'ncSub', 'ncRunBtn', 'ncStopBtn', 'ncViewBtns', 'ncFilterRows', 'ncScopeSum',
    'ncScopeCount']
    .forEach((id) => { ncEls[id] = el(); });
const prevGet2 = sandbox.document.getElementById;
sandbox.document.getElementById = (id) => ncEls[id] || prevGet2(id);
const ncRows = [
    { uid: 'n1', nickname: '解封的号', status: '禁言/封号', kind: 'new', new_n: 4, page_n: 18,
      page_full: false, douyin_latest: '2026-11-18 09:09', douyin_count: 401,
      local_latest: '2026-11-17', local_count: 391, method: 'id', reason: '', unban: true },
    { uid: 'n2', nickname: '没啥新的', status: '正常', kind: 'same', new_n: 0, page_n: 18,
      page_full: false, douyin_latest: '2026-11-17 21:36', douyin_count: 26,
      local_latest: '2026-11-17', local_count: 43, method: 'id', reason: '', unban: false },
    { uid: 'n3', nickname: '真没作品', status: '禁言/封号', kind: 'empty', new_n: 0, page_n: 0,
      page_full: false, douyin_latest: '', douyin_count: 0,
      local_latest: '2026-03-27', local_count: 63, method: '', reason: '抖音上没有公开作品', unban: false },
    { uid: 'n5', nickname: '转公开了', status: '私密账号', kind: 'new', new_n: 3, page_n: 3,
      page_full: false, douyin_latest: '2026-11-17 22:42', douyin_count: 3,
      local_latest: '2025-08-31', local_count: 1030, method: 'id', reason: '', unban: false,
      revealed: true },
    { uid: 'n4', nickname: '查不到', status: '正常', kind: 'fail', new_n: 0, page_n: 0,
      page_full: false, douyin_latest: '', douyin_count: null,
      local_latest: '2026-01-02', local_count: 8, method: '', reason: 'HTTP 444', unban: false },
];
T.ncState.data = { results: ncRows, running: false, finished: '2026-11-18 16:30:00',
    counts: { new: 2, same: 1, empty: 1, fail: 1, total: 5 }, error: '' };
T.ncState.view = 'table';
T.ncState.filter = 'all';
sandbox.document.getElementById('ncBody').innerHTML = '';
T.ncRender();
const ncHtml = ncEls.ncBody.innerHTML || '';
chk('横栏：四类结论都画出来了',
    ncHtml.indexOf('有更新 +4') >= 0 && ncHtml.indexOf('没更新') >= 0
    && ncHtml.indexOf('没作品') >= 0 && ncHtml.indexOf('没查到') >= 0, '');
chk('横栏：抖音 / 本地两侧数字都在',
    ncHtml.indexOf('11-18 09:09') >= 0 && ncHtml.indexOf('· 401 个') >= 0
    && ncHtml.indexOf('· 391 个') >= 0, '');
chk('禁言/封号的号扫到新作品 → 标「疑似解封」', ncHtml.indexOf('疑似解封') >= 0, '');
chk('私密账号扫到新作品 → 标「已转公开」（和解封分开）', ncHtml.indexOf('已转公开') >= 0, '');
chk('「已转公开」不误标成解封',
    ncHtml.indexOf('n5') >= 0 && (ncHtml.match(/疑似解封/g) || []).length === 1,
    (ncHtml.match(/疑似解封/g) || []).length);
chk('筛选按钮带四类计数', (ncEls.ncFilters.innerHTML || '').indexOf('wf-n">2<') >= 0,
    ncEls.ncFilters.innerHTML);
T.ncSetFilter('new');
chk('切到「有更新」只剩那两位',
    (ncEls.ncBody.innerHTML.match(/data-uid="/g) || []).length === 2,
    (ncEls.ncBody.innerHTML.match(/data-uid="/g) || []).length);
T.ncSetView('card');
const ncCardHtmlStr = ncEls.ncBody.innerHTML || '';
chk('卡片视图：出 .nc-card 且带徽章', ncCardHtmlStr.indexOf('nc-card') >= 0
    && ncCardHtmlStr.indexOf('有更新 +4') >= 0, '');
T.ncSetFilter('all');
T.ncSetView('table');
T.ncState.data = { results: [], running: true, done: 3, total: 10, counts: { new: 1, same: 2, empty: 0, fail: 0 } };
T.ncRender();
chk('检测中：头部显示进度', String(ncEls.ncSub.textContent || '').indexOf('检测中 3/10') >= 0,
    ncEls.ncSub.textContent);
chk('检测中：开始按钮锁住', ncEls.ncRunBtn.disabled === true, ncEls.ncRunBtn.disabled);
// 范围 = 照搬筛选（2026-11-18）：7 行，每行一个 ＋/－ 圆钮 + 值
sandbox.document.getElementById('ncFilterRows').innerHTML = '';
T.ncRenderFilterRows();
const frows = ncEls.ncFilterRows.innerHTML || '';
chk('筛选七行都在（等级/状态/标签/频率/追更/封面/最后下载）',
    ['等级', '状态', '标签', '频率', '追更', '封面', '最后下载'].every((t) => frows.indexOf('>' + t + '<') >= 0), frows.slice(0, 200));
chk('每行带 ＋/－ 圆钮（和导出页同一套 .export-match）',
    (frows.match(/class="export-match"/g) || []).length === 6,
    (frows.match(/class="export-match"/g) || []).length);
chk('状态行里能勾「禁言/封号」', frows.indexOf('value="禁言/封号"') >= 0, '');
chk('范围摘要默认写「全部账号」', (ncEls.ncScopeSum.textContent || '') === '全部账号', ncEls.ncScopeSum.textContent);
// 勾一个状态 → 摘要要跟着变，并且带上「去掉」/纯值
T.ncState.filters = { status: ['禁言/封号'] };
T.ncState.match = { status: 'or' };
T.ncUpdateScopeSum();
chk('勾了状态 → 摘要写「状态：禁言/封号」',
    (ncEls.ncScopeSum.textContent || '').indexOf('状态：禁言/封号') >= 0, ncEls.ncScopeSum.textContent);
T.ncState.match = { status: 'not' };
T.ncUpdateScopeSum();
chk('切成 － → 摘要写「去掉 状态：…」',
    (ncEls.ncScopeSum.textContent || '').indexOf('去掉 状态：') >= 0, ncEls.ncScopeSum.textContent);
T.ncState.match = {}; T.ncState.filters = {};
// 最后下载档位 → 日期（服务端只认 latest_after / latest_before）
T.ncState.latest = 'today';
const rgToday = T.ncLatestRange();
chk('最后下载=今天 → latest_after 是今天的日期、before 空',
    /^\d{4}-\d{2}-\d{2}$/.test(rgToday.after) && rgToday.before === '', rgToday);
T.ncState.latest = 'old';
const rgOld = T.ncLatestRange();
chk('最后下载=30 天前 → before 有值、after 空', !!rgOld.before && !rgOld.after, rgOld);
T.ncState.latest = '';
// 范围预览（2026-11-26 用户：「选完标签要预览一下，我需要知道现在选择的这些有多少账号」）
// 数字由后端算（/api/new_check/scope），这里只验前端把总数和「没有 SEC_UID 的」写出来。
T.ncRenderScope({ ok: true, total: 5, ready: 3, no_sec: 2,
    rows: { status: 209, tag: 63 }, sample: [{ uid: 'a', nickname: '甲' }], filters: {} });
const ncCnt = ncEls.ncScopeCount.innerHTML || '';
chk('范围预览：写「将检测 N 个账号」',
    ncCnt.indexOf('将检测') >= 0 && ncCnt.indexOf('<b>3</b>') >= 0, ncCnt);
chk('范围预览：没有 SEC_UID 的单独说明', ncCnt.indexOf('没有 SEC_UID') >= 0, ncCnt);
chk('范围预览：tooltip 摊开每行单独命中（否则「勾两行只剩 1 个」说不清）',
    (ncEls.ncScopeCount.title || '').indexOf('状态 209') >= 0
    && (ncEls.ncScopeCount.title || '').indexOf('标签 63') >= 0, ncEls.ncScopeCount.title);
chk('范围预览：算出来的数记进 ncState.scopeReady', T.ncState.scopeReady === 3, T.ncState.scopeReady);
T.ncRenderScope({ ok: true, total: 0, ready: 0, no_sec: 0, rows: {}, sample: [], filters: {} });
chk('范围预览：0 个 → 开始按钮锁住', ncEls.ncRunBtn.disabled === true, ncEls.ncRunBtn.disabled);
T.ncState.scopeReady = null;
sandbox.document.getElementById = prevGet2;

console.log('\n[12] 作者详情页的追更横栏：间隔档位重排 + ⚡ 立即全扫');
// 2026-11-18 用户要求：短的三档（15 分钟/30 分钟/1 小时）只留一两个，
// 长的要加（原来最长 72 小时）；最右边加一颗「立即全扫」（排队首 + 全量翻主页）。
const wbOn = T.watchBarHtml({ uid: 'uw', sec_uid: 'MS4wLjABxxxx', nickname: '测试',
    watching: true, watch_enabled: true, watch_interval: 0, watch_next: 0, watch_downloads: 3 });
chk('间隔 chip 一共 9 个（自动 + 8 档）', (wbOn.match(/class="wf-chip/g) || []).length === 9,
    (wbOn.match(/class="wf-chip/g) || []).length);
chk('短端只留 30 分钟（不再有 15 分钟）',
    wbOn.indexOf('30 分钟') >= 0 && wbOn.indexOf('15 分钟') < 0, '');
chk('长端补到 1/3/7/15/30 天',
    ['1 天', '3 天', '7 天', '15 天', '30 天'].every((t) => wbOn.indexOf(t) >= 0), '');
chk('追更中 → 有「⚡ 立即全扫」按钮', wbOn.indexOf('立即全扫') >= 0 && wbOn.indexOf('scanWatchNow') >= 0, '');
chk('自动档默认亮着', /class="wf-chip active"[^>]*data-iv="0"/.test(wbOn), '');
const wbOff = T.watchBarHtml({ uid: 'uw2', sec_uid: 'MS4wLjAByyyy', nickname: '没追的',
    watching: false, watch_enabled: false, watch_interval: 0, watch_next: 0 });
// 2026-11-19 用户口径改了：「就算他不在追更，也可以立即全扫，我只是扫一下他作品」
chk('没追更但**有 SEC_UID** → 仍然显示「⚡ 立即全扫」', wbOff.indexOf('立即全扫') >= 0, '');
chk('没追更时按钮提示写明「只扫这一次、不会加入追更」',
    wbOff.indexOf('不会把 TA 加入追更') >= 0, '');
chk('没追更 → 间隔 chip 是灰的（disabled）', wbOff.indexOf('wf-chip disabled') >= 0, '');
const wbNoSec = T.watchBarHtml({ uid: 'uw3', sec_uid: '', nickname: '没SEC',
    watching: false, watch_enabled: false, watch_interval: 0, watch_next: 0 });
chk('没 SEC_UID → 不显示「立即全扫」（点了也查不了）', wbNoSec.indexOf('立即全扫') < 0, '');
// 2026-11-19：那句说明不再常驻占地方，改成鼠标放到「📡 自动追更」上才显示
chk('说明不再常驻（没有 .wb-hint 那一行）', wbOff.indexOf('class="wb-hint"') < 0, '');
chk('说明挂到标题的 title 上（悬停可见）',
    wbOff.indexOf('title="追更后：发现新作品自动存进') >= 0, '');
// 定档 ≠ 追更：固定间隔的作者标签是「定档」，不是「追更中」
const wbFix = T.watchBarHtml({ uid: 'uw4', sec_uid: 'MS4wLjABzzzz', nickname: '定档的',
    watching: true, watch_enabled: true, watch_interval: 86400, watch_next: 0 });
chk('定档作者：开关写「定档」而不是「追更中」',
    wbFix.indexOf('定档</button>') >= 0 && wbFix.indexOf('追更中</button>') < 0,
    wbFix.slice(wbFix.indexOf('watch-switch'), wbFix.indexOf('watch-switch') + 120));
chk('定档作者的按钮仍在（照样能立刻全扫）', wbFix.indexOf('立即全扫') >= 0, '');

// 2026-11-30 用户要求：注销 / 卖号 / 不好看了 一律不许追更。
// 状态表 + 文案由服务端 /api/settings 的 watch_block_status 下发，前端只负责显示与拦截。
T.state.watchBlockStatus = [
    { status: '注销', reason: '不能给注销的账号追更：这个号已经注销，查不到任何新作品' },
    { status: '卖号', reason: '不能给卖号的账号追更：号已经换过人，追到的是别人的作品' },
    { status: '不好看了', reason: '不能给「不好看了」的账号追更：你已把它标成不再要，改回正常状态再追' },
];
const wbGone = T.watchBarHtml({ uid: 'uw_block_x1', sec_uid: 'MS4wLjABgggg', nickname: '注销的',
    watching: false, watch_enabled: false, watch_interval: 0, watch_next: 0, status: '注销' });
chk('注销号：追更开关带 blocked（看着不能按）', /watch-switch blocked/.test(wbGone),
    (wbGone.match(/<button class="watch-switch[^>]*>/) || [''])[0]);
const _gb = (wbGone.match(/<button class="watch-switch[^>]*>/) || [''])[0];
chk('注销号：按钮**没有** disabled（点下去要能弹原因）', _gb.indexOf('disabled') < 0, _gb);
chk('注销号：title 直接写明不能追更', wbGone.indexOf('不能给注销的账号追更') >= 0, '');
const wbBad = T.watchBarHtml({ uid: 'uw_block_x2', sec_uid: 'MS4wLjABhhhh', nickname: '不好看了的',
    watching: false, watch_enabled: false, watch_interval: 0, watch_next: 0, status: '不好看了' });
chk('「不好看了」同样被拦', /watch-switch blocked/.test(wbBad) && wbBad.indexOf('不能给「不好看了」') >= 0, '');
const wbNormal = T.watchBarHtml({ uid: 'uw_block_x3', sec_uid: 'MS4wLjABiiii', nickname: '正常的',
    watching: false, watch_enabled: false, watch_interval: 0, watch_next: 0, status: '正常' });
chk('正常号不误伤（没有 blocked）', wbNormal.indexOf('watch-switch blocked') < 0, '');
// 已经在追更、状态后来才被改坏：不改名单，只在横栏里提醒
const wbOnGone = T.watchBarHtml({ uid: 'uw_block_x4', sec_uid: 'MS4wLjABjjjj', nickname: '追更中的注销号',
    watching: true, watch_enabled: true, watch_interval: 0, watch_next: 0, status: '注销' });
chk('已追更+状态注销：按钮仍是「追更中」（能点掉退出）+ 一行提醒',
    /watch-switch on/.test(wbOnGone) && wbOnGone.indexOf('建议取消追更') >= 0, '');
chk('前端判定与下发状态表同口径', T.watchBlockReason('账号已注销').length > 0 && T.watchBlockReason('禁言/封号') === '', '');
T.state.watchBlockStatus = [];

console.log('\n[13] 文件管理三块 + 仪表盘发布分布（2026-11-28）');
// 90 天假数据，跨 3 个自然月（8/9/10），用来验「按日补齐」和「全部按月聚合」两种口径
const pd = [];
for (let i = 0; i < 90; i += 1) {
    const d = new Date(Date.UTC(2026, 7, 1) + i * 86400000);
    pd.push({ d: d.toISOString().slice(0, 10), w: 10 + (i % 7), f: 12, b: 1048576 });
}
T.dashState.data = { ok: true, days: pd, total: { works: 5000, files: 6000, bytes: 5e9 },
    first: pd[0].d, last: pd[pd.length - 1].d };
T.dashState.range = 30;
const rectsOf = (h2) => [...h2.matchAll(/<rect[^>]*>/g)].map((m) => m[0]);
let ph = T.dashViewHtml();
chk('卡片头：标题 + 副标题（参考图那种）', /dash-title/.test(ph) && /每天发布的作品数/.test(ph), '');
chk('近 30 天 → 30 根柱子', rectsOf(ph).length === 30, rectsOf(ph).length);
// 2026-11-30：原来这里查的是 `ph.indexOf('dash-grid') < 0`，而新增的三块布局容器
// 正好叫 .dash-grid（无头注：布局类名和「网格线」不是一回事）。网格线一定是 <line>，
// 直接查标签更准，也不会被布局类名绊住。
chk('没有纵轴刻度、没有网格线（参考图口径）',
    ph.indexOf('dash-yaxis') < 0 && !/<line\b/.test(ph), '');
chk('底部只有 3 个日期', (ph.match(/dash-x[\s\S]*?<\/div>/)[0].match(/<span/g) || []).length === 3, '');
chk('带悬停气泡', ph.indexOf('id="dashTip"') >= 0 && ph.indexOf('dashHover') >= 0, '');
chk('口径写明「作品发布的日子」（不是下载日）', ph.indexOf('作品发布的日子') >= 0, '');
chk('没有 undefined', ph.indexOf('undefined') < 0, ph.match(/.{20}undefined.{20}/));

// 2026-11-28 用户报「柱子不等宽、柱子之间距离也不相等」——根因是 flex 的 1fr
// 按设备像素舍入（30/90 根时每根差 1px）。现在改 SVG：每根 rect 的 width 必须
// 一模一样，相邻柱心的间距也必须一模一样，否则就是又退回去了。
const rs = rectsOf(ph);
const ws = rs.map((r) => Number((r.match(/width="([\d.]+)"/) || [])[1]).toFixed(3));
const xs = rs.map((r) => Number((r.match(/x="([\d.]+)"/) || [])[1]).toFixed(3));
chk('每根柱子等宽', new Set(ws).size === 1, ws.slice(0, 4).join(','));
const gaps = xs.slice(1).map((v, i) => v - xs[i]);
chk('相邻柱距完全相等（误差 < 0.002）',
    Math.max.apply(null, gaps) - Math.min.apply(null, gaps) < 0.002,
    Math.max.apply(null, gaps) - Math.min.apply(null, gaps));
chk('柱子确有宽度', (ws[0] || 0) > 0, ws[0]);
chk('高度按数据不同（不是一刀切）',
    new Set(rs.map((r) => (r.match(/height="([\d.]+)"/) || [])[1])).size > 1, '');

T.dashState.range = 0;
ph = T.dashViewHtml();
const rs3 = rectsOf(ph);
chk('全部 → 按月聚合（90 天 = 3 个月 = 3 根柱）', rs3.length === 3, rs3.length);
chk('月视图同样等宽', new Set(rs3.map((r) => Number((r.match(/width="([\d.]+)"/) || [])[1]).toFixed(3))).size === 1, '');
T.dashState.range = 30;
// 日期倒推不能依赖本地时区（夏令时差一小时会让柱子错位一天）
chk('日期倒推正确（11-28 往前 29 天 = 10-30）', T.dashShiftDay('2026-11-28', -29) === '2026-10-30',
    T.dashShiftDay('2026-11-28', -29));

// 文件管理顶部横排 chip：发布分布挪去仪表盘后只剩三块
T.filesState.rename = new Array(5).fill({ uid: 'u' });
T.filesState.dup = { items: [], total_files: 3, total_bytes: 1024 };
T.filesState.recycle = [{}, {}];
T.filesState.tab = 'rename';
const tabEl = el();
const prevGet3 = sandbox.document.getElementById;
sandbox.document.getElementById = (id) => (id === 'filesTabs' ? tabEl : null);
T.renderFilesTabs();
const tabsHtml = tabEl.innerHTML;
chk('顶部三块横向排列', (tabsHtml.match(/class="files-tab[ "]/g) || []).length === 3,
    (tabsHtml.match(/class="files-tab[ "]/g) || []).length);
chk('三块名字齐全（改名/重复/回收站）',
    ['文件夹改名', '重复作品清理', '回收站'].every((t) => tabsHtml.indexOf(t) >= 0), '');
chk('发布分布已从文件管理挪走', tabsHtml.indexOf('发布分布') < 0, tabsHtml);
chk('角标数字跟着状态走（5 位 / 3 份 / 2 批）',
    tabsHtml.indexOf('5 位') >= 0 && tabsHtml.indexOf('3 份') >= 0 && tabsHtml.indexOf('2 批') >= 0, tabsHtml);
chk('当前块高亮（rename）', /class="files-tab active" data-tab="rename"/.test(tabsHtml), '');
sandbox.document.getElementById = prevGet3;

console.log('\n[14] 缓存上限可编辑（2026-11-29）：上限是输入框，改值走 saveCacheCap');
const capH = T.cacheRowHtml('thumb', '🖼 缩略图缓存', '', { files: 10, bytes: 1048576, max_mb: 3072 });
chk('上限是输入框而不是死文字', /<input[^>]*class="cache-cap"/.test(capH), capH.slice(0, 200));
chk('输入框带当前上限值', /value="3072"/.test(capH), '');
chk('输入框带范围 50 ~ 102400', /min="50"/.test(capH) && /max="102400"/.test(capH), '');
chk('改值走 saveCacheCap 且带上目标', /onchange="saveCacheCap\('thumb'/.test(capH), '');
chk('两个按钮还在（清理超额 / 全部清空）',
    capH.indexOf('清理超额') >= 0 && capH.indexOf('全部清空') >= 0, '');

console.log('\n[15] 批量页三个页签（2026-11-29：最近收藏并入 + 顶部一排）');
chk('三个页签齐全（资料获取 / 新作品检测 / 最近收藏）',
    T.BATCH_TABS.length === 3 && T.BATCH_TABS[2][0] === 'fav', JSON.stringify(T.BATCH_TABS));
chk('默认落在「资料获取」', T.batchViewState.tab === 'profile', T.batchViewState.tab);
chk('三个 pane 容器对得上',
    T.BATCH_TAB_PANES.profile === 'paneProfile' && T.BATCH_TAB_PANES.nc === 'paneNc'
    && T.BATCH_TAB_PANES.fav === 'paneFav', '');
// renderBatchViewTabs 写 #batchTabs（打桩取 DOM）
const cellsT = {};
const prevGetT = sandbox.document.getElementById;
const prevQsaT = sandbox.document.querySelectorAll;
sandbox.document.getElementById = (id) => (cellsT[id] = cellsT[id] || el());
sandbox.document.querySelectorAll = () => [];
T.renderBatchViewTabs();
const tabHtml = (cellsT['batchTabs'] || {}).innerHTML || '';
chk('页签是按钮且带 data-tab', /class="batch-tab[^"]*"[^>]*data-tab="fav"/.test(tabHtml), tabHtml.slice(0, 200));
chk('当前页签带 active', /class="batch-tab active"[^>]*data-tab="profile"/.test(tabHtml), '');
chk('页签文案不带 emoji（和文件管理一致）', !/[\u{1F300}-\u{1FAFF}]/u.test(tabHtml), '');
sandbox.document.getElementById = prevGetT;
sandbox.document.querySelectorAll = prevQsaT;

console.log('\n[16] 仪表盘右边的账号状态环形图（2026-11-29）');
T.dashState.health = { accounts: 100, statuses: { '正常': 30, '禁言/封号': 20, '停更/偶更': 10, '私密账号': 5 } };
const ring = T.dashStatusRingHtml();
chk('画出了圆环（SVG 圆）', /class="dash-ring"/.test(ring) && /<circle/.test(ring), ring.slice(0, 160));
chk('段数 = 有数据的状态数（4）',
    (ring.match(/dash-ring-seg/g) || []).length === 4, (ring.match(/dash-ring-seg/g) || []).length);
chk('中心写已标注总数 65', /<b>65<\/b>/.test(ring), '');
chk('图例 4 行', (ring.match(/dash-lg-row/g) || []).length === 4, '');
chk('未标注数量单独提示（35 位）', /另有 <b>35<\/b>/.test(ring), '');
// 2026-11-30 用户要求改成左右排布，并澄清「不是扇形图，还是这种圆环图，只改样式」
chk('左右排布：环和状态列表都装在 .dash-ring-body 里',
    /class="dash-ring-body"[\s\S]*class="dash-ring"[\s\S]*class="dash-legend"[\s\S]*<\/div>\s*<p class="dash-ring-foot"/.test(ring), '');
chk('还是圆环，没有退化成饼图（有 dash-ring-seg，没有 path 扇区）',
    /dash-ring-seg/.test(ring) && ring.indexOf('dash-pie') < 0, '');
chk('没有 undefined / NaN', !/undefined|NaN/.test(ring), '');
// 一段都没有时给的是空态，不是空环
T.dashState.health = { accounts: 100, statuses: {} };
chk('全都没标状态 → 空态文案', /还没有标过状态/.test(T.dashStatusRingHtml()), '');

console.log('\n[17] 仪表盘入场动效（2026-11-30）');
// 口径：intro=true 时柱子带 --bd 延迟（总时长封顶 300ms）、指标从 0 起、环形从 0 长度起；
// intro=false（切换区间重绘）不许带这些初值，否则每次点「近90天」都要重播一遍。
T.dashState.health = { accounts: 100, statuses: { '正常': 30, '禁言/封号': 20 } };
T.dashState.range = 30;
const pi = T.dashViewHtml(true);
const ris2 = rectsOf(pi);
chk('intro：每根柱子都带升起延迟 --bd', ris2.length === 30 && ris2.every((r) => /--bd:/.test(r)), ris2[0]);
const lastBd = Number((ris2[29].match(/--bd:([\d.]+)ms/) || [])[1]);
chk('intro：最后一根延迟 300ms（总时长封顶）', Math.abs(lastBd - 300) < 1, lastBd);
chk('intro：指标初值从 0 起，并带 data-v / data-fmt',
    (pi.match(/class="dash-mv" data-v="\d+" data-fmt="num">0</g) || []).length === 2
    && /data-fmt="bytes">0 B</.test(pi), '');
const ri = T.dashStatusRingHtml(true);
chk('intro：环形段从 0 长度起', /stroke-dasharray="0 [\d.]+"/.test(ri), ri.slice(0, 220));
chk('intro：环形段带最终长度 data-dd',
    (ri.match(/data-dd="[\d.]+ [\d.]+"/g) || []).length === 2, '');
// 2026-11-30：错峰延迟必须写在 --seg-delay 变量上，不能写 transition-delay。
// 后者是 longhand，会作用于该元素所有 transition，动画结束后残留 → 悬停时各段慢半拍。
chk('intro：错峰延迟走 --seg-delay，不写 transition-delay',
    /--seg-delay:\d+ms/.test(ri) && !/transition-delay/.test(ri), '');
const rn2 = T.dashStatusRingHtml();
chk('非 intro：环形直接给最终长度（不重播）',
    !/stroke-dasharray="0 /.test(rn2) && /data-dd=/.test(rn2), '');
chk('非 intro：不写错峰变量（切换区间不该再等一段段展开）',
    !/--seg-delay/.test(rn2), '');
const pn2 = T.dashViewHtml();
chk('非 intro：指标直接写终值（不再从 0 滚）',
    (pn2.match(/class="dash-mv" data-v="\d+" data-fmt="num">0</g) || []).length === 0,
    (pn2.match(/class="dash-mv"[^>]*>([^<]*)</g) || []).join(' | '));

// 2026-12-01：进仪表盘先用骨架顶住（用户报「动效加载两遍」——旧成品会先整块出现，
// 数据回来再归零重播）。骨架绝不能读 dashState 里的旧数据，否则等于没换。
const sk = T.dashSkeletonHtml();
chk('骨架：不带上一轮的柱子（没有 dashSvg）', !/id="dashSvg"/.test(sk), '');
chk('骨架：三块都写「读取中…」', (sk.match(/读取中…/g) || []).length >= 2, '');
chk('骨架：不带上一轮的数字（没有 dash-mv/data-v）', !/dash-mv|data-v=/.test(sk), '');
const skErr = T.dashSkeletonHtml('读取失败：<b>超时</b>');
chk('骨架：错误文案走 escapeHtml', /读取失败/.test(skErr) && /&lt;b&gt;/.test(skErr), skErr.slice(0, 160));
// 无数据时 dashViewHtml 必须走骨架（临时清空，随后原样还回去，别影响后面的用例）
const savedDashData = T.dashState.data;
T.dashState.data = null;
chk('无数据时 dashViewHtml 直接给骨架',
    /读取中…|读取失败/.test(T.dashViewHtml()) && !/id="dashSvg"/.test(T.dashViewHtml()), '');
T.dashState.data = savedDashData;

console.log('\n[18] 仪表盘追更卡片：左折线 + 右档位（2026-11-30）');
// 新数据结构：days 是日期数组，series 是六档各自的每日人数（后端按发布时间推算）
T.dashState.watch = {
    ok: true, running: true, count: 1400, enabled: 1390,
    tiers: { boil: 190, hot: 517, warm: 271, cool: 321, chill: 85, frozen: 27, fixed: 18 },
    req_today: 4244,
    // 真实接口会回这一组（数字取自线上：这位用户把「凉」改成 12 小时、「寒」改成 24 小时），
    // 用它来证明悬停文案是跟着设置走的，不是前端写死 4 小时 / 12 小时。
    tier_cfg: {
        boil_hours: 24, hot_days: 3, warm_days: 7, cool_days: 30, chill_days: 90,
        boil_n24: 2, boil_n3: 3,
        interval_boil: 900, interval_hot: 1800, interval_warm: 3600,
        interval_cool: 43200, interval_chill: 86400, interval_frozen: 259200,
    },
};
const hist = {
    ok: true, span: 14, today: '2026-11-30',
    days: [], series: { boil: [], hot: [], warm: [], cool: [], chill: [], frozen: [] },
};
for (let i = 0; i < 14; i += 1) {
    hist.days.push('2026-11-' + String(17 + i).padStart(2, '0'));
    hist.series.boil.push(70 + (i % 5) * 3);
    hist.series.hot.push(800 + i);
    hist.series.warm.push(160 + i);
    hist.series.cool.push(780 - i);
    hist.series.chill.push(230 + i * 2);
    hist.series.frozen.push(570 + i);
}
T.dashState.tierHist = hist;
T.dashState.tierSel = 'boil';
let wl = T.dashWatchLineHtml();
chk('追更卡片：运行中绿点 + 今日次数 + 在追人数',
    /dash-bar-dot on/.test(wl) && /4,244/.test(wl) && /1,390/.test(wl), '');
chk('追更卡片：右侧竖排七行（六档 + 定档），每行带数字和占比条',
    (wl.match(/class="dash-wl-tier[ "]/g) || []).length === 7
    && (wl.match(/class="dash-wl-bar"/g) || []).length === 7,
    (wl.match(/class="dash-wl-tier[ "]/g) || []).length);
chk('追更卡片：默认选中沸档，标题写「沸档 · 近 14 天」',
    /class="dash-wl-tier on"/.test(wl) && /沸档<\/span>\s*· 近 14 天/.test(wl), '');
chk('追更卡片：折线两段（今天是虚线）',
    (wl.match(/<polyline/g) || []).length === 2, (wl.match(/<polyline/g) || []).length);
// 切到「冻」：标题、选中态、折线颜色都要跟着变
T.dashState.tierSel = 'frozen';
wl = T.dashWatchLineHtml();
chk('切换档位：标题变成「冻档」', /冻档<\/span>\s*· 近 14 天/.test(wl), '');
chk('切换档位：选中态只有一个', (wl.match(/dash-wl-tier on/g) || []).length === 1, '');
chk('切换档位：折线换成冻档的颜色', /stroke="#8090a8"/.test(wl), '');
T.dashState.tierSel = 'boil';
// 六个追更档都能点；定档是手动设的固定间隔、没有历史，只显示不可点
chk('六个追更档都带 dashPickTier',
    ['boil', 'hot', 'warm', 'cool', 'chill', 'frozen']
        .every((k) => wl.indexOf(`dashPickTier('${k}')`) >= 0), '');
chk('定档不可点（没有 dashPickTier(fixed)）', wl.indexOf("dashPickTier('fixed')") < 0, '');

// —— 2026-11-30 用户三点要求：悬停看「多久发过 / 多久查一次」、横纵轴都要标、定档写「定」 ——
chk('档位最后一行写「定」而不是「定档」',
    /<span class="dash-wl-kind">定<\/span>/.test(wl) && wl.indexOf('定档</span>') < 0, '');
chk('七档都带 data-tier（悬停时要按档位取说明）',
    (wl.match(/data-tier="(boil|hot|warm|cool|chill|frozen|fixed)"/g) || []).length === 7,
    (wl.match(/data-tier="/g) || []).length);
chk('悬停提示不再是「点一下看变化」',
    wl.indexOf('点一下看这一档近几天的变化') < 0, '');
chk('档位说明用后端 tier_cfg：凉 = 30 天内发过 / 每 12 小时查一次（不是默认的 4 小时）',
    T.dashTierWhen('cool', T.dashState.watch.tier_cfg) === '30 天内发过作品'
    && T.dashTierFreq('cool', T.dashState.watch.tier_cfg) === '每 12 小时查一次',
    T.dashTierFreq('cool', T.dashState.watch.tier_cfg));
chk('档位说明：沸写明密度条件、寒按 3 个月说',
    /24h 内发过 ≥2 条/.test(T.dashTierWhen('boil', T.dashState.watch.tier_cfg))
    && T.dashTierWhen('chill', T.dashState.watch.tier_cfg) === '3 个月内发过作品', '');
chk('间隔换成秒数能正确读成 15 分钟 / 1 小时 / 3 天',
    T.dashDur(900) === '15 分钟' && T.dashDur(3600) === '1 小时' && T.dashDur(259200) === '3 天',
    [T.dashDur(900), T.dashDur(3600), T.dashDur(259200)].join(' / '));
const yaxHtml = (/class="dash-wl-yax"[\s\S]*?<\/div>/.exec(wl) || [''])[0];
const xaxHtml = (/class="dash-wl-x"[\s\S]*?<\/div>/.exec(wl) || [''])[0];
chk('纵轴 3 个刻度（max / 中 / 0）+ 3 条网格线',
    (yaxHtml.match(/<span/g) || []).length === 3
    && (wl.match(/class="dash-wl-grid"/g) || []).length === 3,
    (yaxHtml.match(/<span/g) || []).length);
chk('横轴日期不止 3 个（14 天均分 7 个刻度，末点是今天）',
    (xaxHtml.match(/<span/g) || []).length === 7,
    (xaxHtml.match(/<span/g) || []).length);
chk('横轴末点右对齐（translateX(-100%)），其余居中',
    /translateX\(-100%\)/.test(xaxHtml)
    && (xaxHtml.match(/translateX\(-50%\)/g) || []).length === 6, '');
chk('折线区带悬停用的竖线 / 高亮点 / 气泡',
    /class="dash-wl-cursor"/.test(wl) && /class="dash-wl-point"/.test(wl)
    && /dash-wl-tip/.test(wl), '');
chk('档位悬停浮层挂在卡片里（.dash-tier-tip）', /class="dash-tier-tip"/.test(wl), '');
// 折线擦出动效：卡片不在时（打桩环境 querySelector 返回 null）必须安静返回，不能炸
chk('折线动效 dashPlayLine 在卡片不存在时不抛错', (() => {
    try { T.dashPlayLine(); return true; } catch (e) { return false; }
})(), '');
// 降级：没有历史数据时折线区给文案，不崩
T.dashState.tierHist = null;
chk('没有历史数据 → 折线区写「没有这一档的历史」', /没有这一档的历史/.test(T.dashWatchLineHtml()), '');
T.dashState.tierHist = hist;
chk('追更卡片：没有 undefined / NaN', !/undefined|NaN/.test(T.dashWatchLineHtml()), '');

// 整体布局：三列（柱状图 / 环形图 / 追更卡），维护中心已移除
T.dashState.tierSel = 'boil';
T.dashState.range = 30;
const full = T.dashViewHtml();
chk('布局：三列并排（柱 / 环 / 追更卡），没有中间嵌套层',
    /class="dash-main"/.test(full) && /class="dash-side"/.test(full)
    && /id="dashWLCard"/.test(full)
    && full.indexOf('dash-left') < 0 && full.indexOf('dash-row') < 0, '');
chk('布局：追更和折线在同一张卡片里（只有一个 dash-wl，没有单独的折线卡）',
    (full.match(/id="dashWLCard"/g) || []).length === 1
    && full.indexOf('dash-line-card') < 0, '');
chk('布局：维护中心已彻底移除',
    full.indexOf('维护中心') < 0 && full.indexOf('dash-maint') < 0, '');

console.log('\n========================');
if (FAIL.length) {
    console.log('失败 %d 项：', FAIL.length);
    FAIL.forEach((f) => console.log('  - ' + f));
    process.exit(1);
}
console.log('全部通过');
