# 果园年视图（apple-stats `view: orchard`）—— 设计（2026-12-13）

注意力地图三单的第 3 单（热力图 → 徽章 → 果园）。本单只做「年树」一个画面；面板小树枝、周果园留后续单。复用第 1 单数据层（RecordIndex / isOwnDoneFocus / StatsBlockRegistry / 四条弄脏链路）

## 1. 意图与背景

用户原话（2026-12-11）：「每个完成时段在树上结一颗苹果，放弃的时段是落果。面板里是当前循环的小树枝，仪表盘是本周果园，年视图是一整棵树。比通用的『连续打卡 N 天』更贴苹果钟的身份，而且落果不惩罚人——树照样长，只是果子少几颗」

账本已能变热力图、贴回笔记（徽章）；本单把「一年的专注」画成一棵会结果、会落果、会随岁月长大的卡通果树，是品牌身份感最重的一画面

视觉方向经浏览器效果图多轮对齐（2026-12-13）：用户否掉格子果园与月枝树（「好丑」），选定**浓郁绘本**画风（参考卡通苹果树图：云片状描边树冠、带柄带叶带高光的苹果、弯曲露枝树干、草地落果、太阳小花草地装饰）

## 2. 目标 / 非目标 / 反目标

### 2.1 目标

1. `apple-stats` 块 `view: orchard` 在阅读视图与实时预览渲染一棵绘本风果树，年份由块参数 `year` 指定（缺省当前本地年）
2. 该年每颗「自己的 done focus」结一颗苹果；超过清晰上限（120）后聚合：每果代表 ×k，摘要与 hover 恒写明真实总数
3. 该年「自己的 abandoned focus」为落果，分前后两排：树后排更小、被树干遮挡；树前排更大、带地面阴影（透视）
4. 树的生长＝离散四阶段（幼苗/小树/成树/茂树），按**全部历史**自己的 done 总数换形态；树上挂的果＝所选年份——老用户看一月不退化成幼苗
5. 苹果有大小透视（树冠上部远而小略暗、下部近而大亮）与多种形态（3 种红×单/双叶×微旋转），按记录哈希定死、跨刷新不变；大小与形态**不编码数据**
6. 新增苹果渐入弹跳、新增落果坠地动画；**只给新增播**，既有果不重播；尊重 `prefers-reduced-motion`
7. 聚合与布局为纯函数（零 obsidian import），vitest TDD；布局确定性（同输入同坐标）
8. 复用 RecordIndex、StatsBlockRegistry 与四条弄脏链路；不新增设置开关（贴块即 opt-in）
9. hover tooltip（日期＋标题＋×k）与点击跳当日日志，复用热力图 provenance 回退

### 2.2 非目标

1. 不做面板小树枝、周果园（后续单）
2. 不做交互式年份选择器/缩放（year 写在块参数，与热力图 range 同哲学）
3. 不改记录行格式（对外契约不动）
4. 不聚合 peer 行（作者过滤规则 A）
5. 不打 tag、不发 release：合入 main 即止
6. 不做连续缩放树（离散阶段；连续放大描边变粗发糊）
7. 不做常驻_idle 动画（仅新增果播动画，避免笔记里持续晃动）

### 2.3 反目标（技术跑通也不算合格）

1. 苹果长到树冠外（用户在效果图实测抓到的 bug）：布局必须永不越界；装不下时自适应降间距/缩果或聚合，绝不挂到冠外
2. 落果使树缩水或惩罚（生长只认 done）
3. 每次刷新全树重播动画（闪成圣诞树）：只给新增 key 播
4. 果园与热力图对同一年 done 数出两个数字（共用 isOwnDoneFocus）
5. 打开带块笔记可感知卡顿（异步＋mtime 缓存兜底）
6. 聚合掩盖真实数字（摘要恒显示真实 done 总数与 ×k）

## 3. 约束

1. 品牌规则（仓库 CLAUDE.md 最高优先）：用户可见字符串禁 pomodoro
2. vitest 钉 `TZ=Asia/Shanghai`；CI 前 `TZ=UTC npm test` 复跑
3. 样式进 styles.css，类名前缀 `at-orchard-`；深浅主题用 CSS 变量（`--at-orchard-*`）各一组默认
4. minAppVersion 与 versions.json 不动：复用 `registerMarkdownCodeBlockProcessor`/`MarkdownRenderChild` 老 API；SVG 全内联（createElementNS），零外部图片资源
5. 布局与形态确定性：种子由 (year, stage) 与记录 key 派生，不用 Math.random——跨刷新、跨 CI 同坐标

## 4. 方案取舍

### 4.1 形态（2026-12-13 用户选 1）

1. **选中——apple-stats 加 `view: orchard`**：复用块语法/注册表/弄脏链路/生命周期，胶水近零；可贴「果园」笔记与热力图并排成仪表盘。代价：宽度受笔记约束（SVG viewBox 自适应缩放）
2. 弃选——独立 ItemView：要新写视图注册/命令/生命周期/弄脏接线整套胶水，且做不到贴笔记并排

### 4.2 视觉语言（浏览器效果图多轮，用户定）

1. 弃选——格子果园/月枝树：用户评「好丑」，树身份弱
2. 弃选——写意果树初版（红圆圈苹果）：用户评单调
3. 三卡通候选（明快/浓郁绘本/蚂蚁森林风）中**用户选浓郁绘本**：深绿描边云片冠、果密、太阳小花草地、落果带叶
4. 苹果非圆圈：带柄＋叶＋高光的 apple path；云片冠用「描边圆并集再覆填充」技巧得单一外轮廓

### 4.3 密度策略（2026-12-13 用户选 2）

1. 弃选——一果一会话·允许叠压：420 颗密到发红、被压果 hover 不到
2. **选中——封顶 120·超出聚合**：≤120 一果一会话不变；>120 每果 ×k=ceil(count/120)，挂 ceil(count/k) 颗；摘要与 hover 写明 ×k 与真实总数。轻中度用户永远字面语义
3. 弃选——一果一会话·缩到装下：果缩成 3px 点，卡通感与 hover 目标没了

### 4.4 生长（我拍板，随本文档请用户确认）

1. **选中——离散四阶段**：阈值暂定 done 总数 <20 / 20–79 / 80–199 / ≥200 → 幼苗/小树/成树/茂树；换形态时短交叉淡入
2. 弃选——连续缩放：描边随缩放变粗发糊，且蚂蚁森林亦离散
3. 生长计量＝**全部历史** done（非所选年），保证老用户年初不退化

## 5. 块语法与参数

````markdown
```apple-stats
view: orchard
year: 2026
```
````

1. 扩展 `parseStatsBlockParams`：`view` 认 `heatmap`|`orchard`（缺省 heatmap，未知值回退 heatmap＋警示，现状不变）；新增 `year`：四位数字 YYYY，缺省＝当前本地年；非法（非四位/超范围）回退缺省＋警示
2. orchard 忽略 `range`（若出现给一行警示「range ignored for orchard」）；未知键警示复用现状宽容解析
3. 返回形状扩为 `{ view, rangeDays, year, warnings }`；heatmap 路径行为不变（既有测试守着）

## 6. 统计口径

1. done 谓词：`isOwnDoneFocus(r, settings.author)`（stats.ts 共享，与热力图/面板同函数）
2. 落果谓词：新增 `isOwnAbandonedFocus(r, ownAuthor)`＝kind focus && status abandoned && 作者规则 A；与 done 谓词同址导出防漂移
3. 归年：按 `startMs` 的本地日历年（`new Date(startMs).getFullYear()`）
4. 生长：全部历史 own done 计数（不滤年）→ §4.4 阈值 → stage 0..3
5. 苹果：该年 own done；count≤120 → per=1、displayed=count；count>120 → per=ceil(count/120)、displayed=ceil(count/per)
6. 落果：该年 own abandoned；displayed=min(count,60)，count>60 时 fallenPer=ceil(count/60)（罕见，口径与苹果一致）；前后排比例约 4:6
7. 摘要：`{year} · {doneCount} 🍎 · {formatHeatmapTotal(totalMinutes)} · {fallenCount} fallen`；per>1 追加 ` · each 🍎 = ×{per}`；fallenPer>1 追加 ` · each fallen = ×{fallenPer}`
8. 空态：该年 done=0 且 fallen=0 → 树照常按全历史 stage 渲染但无果，头下一行 `No focus sessions in {year}`；全历史亦 0 → 幼苗

## 7. 纯模型 `src/records/orchard.ts`（零 obsidian import）

1. `buildOrchardModel(params, records, settings, nowMs)` → `{ year, stage, growthCount, per, fallenPer, apples: AppleSpec[], fallen: FallenSpec[], summaryText, warnings, empty }`
2. `AppleSpec = { key, x, y, k, rot, variant, depth, dayKey, sourcePath, represents, dayRange, title }`；key＝**桶内首条记录**的 `startMs|endMs`（非桶序号，见 §7.1），供渲染层 diff 出「新增」播动画；represents＝桶内记录数；dayRange＝桶首末日；title＝首条标题（单果 tooltip 用）
3. `FallenSpec = { key, x, y, k, rot, row: 'back'|'front', represents, dayKey, sourcePath, dayRange, title }`（provenance 与苹果同构，见 §7.1／§8.2）
4. 树冠几何：stage 决定 scale 与 blob 数（幼苗 3 / 小树 5 / 成树 7 / 茂树 9）；blob 并集定义可挂区域
5. **布局永不越界**：rejection 采样在 blob 并集内（留叶尖余量 margin≈14）＋最小间距；若预算内装不下全部 displayed，自适应降间距/降 k 因子重试（仍限冠内），直至全挂——这是越界 bug 的广义修复；极端仍装不下才退 phyllotaxis 均布（仍冠内）
6. 深度：depth=(y−冠顶)/(冠高)；k=(0.72+0.45·depth)·kFactor；depth<0.35 略暗
7. 形态：variant 由 key 哈希定（3 红×单/双叶×rot∈±9°），跨刷新稳定
8. 落果两排：back y∈[GY−8,GY−2]、k≈0.65；front y∈[GY+3,GY+12]、k≈1.0；渲染层 back 先于树干画（被遮挡）
9. 种子：mulberry32(hash(year,stage))；同输入同坐标（单测断言）
10. **聚合桶语义（评审 Q1 定案，我拍板）**：该年 own done 按 startMs 升序（同毫秒用 endMs 决序）排成时间序；per=ceil(count/120)；桶 i＝第 [i·per, (i+1)·per) 条（末桶可不足）。**前缀稳定**：追加新记录只改末桶，先前桶成员与首条不变 → 动画 diff 不错位。AppleSpec.key＝桶内**首条**记录 key；dayKey/sourcePath＝首条（点击跳首条当日日志，provenance 回退同热力图）；dayRange＝桶首末日；tooltip＝`{firstDay}–{lastDay} · ×{represents}`（同日则单日期）。per 变化（跨阈值）视为整树重排：该次渲染不播动画、重置缓存（避免重排被误当「新增」全树弹跳）。落果同构（fallenPer、首条 provenance）

## 8. 渲染层 `src/ui/orchardBlock.ts`（obsidian 胶水最薄）

1. `renderOrchardDom(el, model, lastKeys, onAppleClick)` → 返回新 keys；SVG 用 createElementNS 构建，类名 `at-orchard-*`，色走 CSS 变量
2. 层序：草地/装饰（太阳/小花）→ **back 落果** → 树干/枝桠 → 树冠并集＋高光/阴影 → 苹果（depth 升序）→ **front 落果**
3. 苹果组：apple path＋柄＋叶（双叶变体）＋高光＋描边；`<title>` tooltip；click→onAppleClick（跳日志）
4. 动画：model.apple.key ∉ lastKeys → 内层 g 加 `.at-pop`（CSS keyframes 弹跳渐入）；新落果内层 g 用 WAAPI 坠地；`matchMedia('(prefers-reduced-motion: reduce)')` 时跳过；既有 key 不播
5. 响应式：viewBox 0 0 360 360，width 100%、max-width≈420px 居中，随笔记宽度缩放
6. 主题：`.theme-dark` 下冠/草略深沉、苹果略降饱和，靠 CSS 变量切换
7. **动画生命周期（评审 Q2 定案，我拍板）**：「新增」＝缓存已存在且 key 不在缓存中。首次打开（缓存空）→ 全树**立即完整渲染、不播逐果弹跳**（种子缓存），第一印象是一棵长成的树而非圣诞树；活体刷新出现新 key → 仅该果播 `.at-pop`／落果坠地；CM 编辑重挂载（缓存命中、key 不变）→ 不重播。per/fallenPer 变化或首次打开 → 该次不播、重置缓存。`prefers-reduced-motion` 全跳过
8. **落果交互（评审 Q4 定案，我拍板）**：落果与苹果同等交互——hover tooltip（`{dayRange} · abandoned · ×{represents}`）＋点击跳首条当日日志；provenance 字段见 §7.3。落果动画 key 同苹果（首条记录 key）

## 9. main.ts 与注册表接线

1. `StatsBlockRegistry.render` 按 `params.view` 分支：heatmap→现状；orchard→buildOrchardModel＋renderOrchardDom；注册表为每块缓存 lastAppleKeys/lastFallenKeys 供 diff
2. main.ts **零改动**：注册表已接四条弄脏链路（写记录 689/744/768、vault 347/355/363/371、设置 455、跨日 820）——orchard 免费获得；跨日弄脏覆盖跨年滚动
3. 不新增设置项；块存在即 opt-in
4. **动画缓存身份与清理（评审 Q2 架构定案，我拍板）**：注册表持 `Map<sourceHash, {appleKeys, fallenKeys, per, fallenPer}>`；键＝块 source 文本哈希（跨 CM 重挂载稳定；同文两块共享缓存——同源同年同模型，无害；无需笔记路径，main.ts 保持零改动）。mount 时命中→按 §8.7 判定新增；未命中→种子不播。清理：registry.dispose 清空；LRU 上限 64 条逐最旧（防长会话泄漏）

## 10. 测试与验证

1. TDD `tests/orchard.test.ts`：year 解析/缺省/非法；done/fallen 作者过滤（peer 排除）；归年；生长阈值与「全历史 vs 所选年」；聚合 per/displayed/摘要真实数；空态；布局确定性（同输入同坐标）；**布局永不越界**（性质断言：所有 apple 中心在冠并集内，含装满/自适应降间距路径）；落果两排；variant 确定性
2. `tests/stats.test.ts` 增 isOwnAbandonedFocus 用例；heatmap 既有测试原样通过（view 扩展不回归）
3. GUI（dev-vault + /tmp/at-gui/cdp.mjs）：阅读＋实时预览渲染；独立脚本对账（复刻 RecordIndex 跨文件去重）；活体刷新新果渐入；放弃落果坠地；点击跳日志；year 参数切换；>120 聚合用例（种子数据）；空年；深浅主题截图；reduced-motion；验证完用户普通方式重启 Obsidian
4. `npm test` 全绿＋`TZ=UTC npm test`、`npm run build`、`npm run lint` 0 error 且 warning 不超基线
5. README 三语各加 orchard 小节（块语法、口径、聚合 ×k、生长阶段、落果不惩罚）；链接绝对 URL
6. GUI logistics：dev-vault 插件符号链接 GUI 阶段临时指向本 worktree、验证后还原主仓（仿徽章单）

## 11. 留给施工方的裁量

绘本配色具体 hex、阶段阈值微调、间距/margin 常数、装饰（太阳/小花）取舍、tooltip 措辞、max-width、交叉淡入时长

## 12. 已拍板决策记录

1. 用户（2026-12-11）：三单顺序、逐单完整流程、实现方式委托
2. 用户（2026-12-13 brainstorm）：分期＝年树先行；形态＝apple-stats `view: orchard`；画风＝浓郁绘本；密度＝封顶 120 超出聚合
3. 用户（2026-12-13 效果图反馈）：落果需前后透视（后排更小被遮挡）；苹果不得越界；新果需渐入动画；苹果需大小透视与多形态
4. 我拍板（随本文档请用户确认）：生长＝全历史 done 离散四阶段（阈值 20/80/200）；深度/形态不编码数据；动画只给新增＋reduced-motion；落果两排 4:6；不新增设置开关；year 缺省当前年；hover/点击复用热力图；自适应布局永不越界
5. 我拍板（施工评审 2026-12-13 后定案，属施工方可自决语义）：聚合桶＝时间序前缀稳定切块、key/provenance 取桶首条（§7.10）；动画「新增」以跨挂载缓存为界、首次打开不播逐果弹跳（§8.7／§9.4）；落果与苹果同等 hover/点击交互（§8.8）