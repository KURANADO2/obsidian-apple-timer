# 果园年视图（apple-stats `view: orchard`）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `apple-stats` 代码块新增 `view: orchard`，把所选年份的自有专注画成一棵浓郁绘本风卡通果树（完成结果、放弃落果、树随全历史生长、落果不惩罚）

**Architecture:** 纯模型 `src/records/orchard.ts`（零 obsidian import：聚合/生长阶段/聚合桶/确定性布局）＋薄胶水 `src/ui/orchardBlock.ts`（createElementNS 建 SVG、动画 diff）＋复用 `StatsBlockRegistry` 按 view 分支与四条弄脏链路；数据来自共享 `RecordIndex`

**Tech Stack:** TypeScript、vitest（node 环境，纯逻辑 TDD）、内联 SVG、Obsidian 老 API（registerMarkdownCodeBlockProcessor/MarkdownRenderChild）、CDP GUI 验证（/tmp/at-gui/cdp.mjs）

**Spec:** docs/superpowers/specs/2026-12-13-orchard-year-view-design.md

## Global Constraints

- 品牌：一切用户可见字符串禁 pomodoro（manifest description 与 README 首句豁免除外）；内部标识符新代码避开 pomo/pomodoro
- 记录行格式对外契约不动（本功能只读）
- 纯逻辑零 obsidian import；vitest 钉 `TZ=Asia/Shanghai`，合入前 `TZ=UTC npm test` 复跑
- 样式进 styles.css，类名前缀 `at-orchard-`；深浅主题用 CSS 变量；禁 inline style 赋值（obsidianmd/no-static-styles-assignment）
- minAppVersion 与 versions.json 不动；SVG 全内联零外部资源
- 布局/形态确定性：种子 mulberry32(hash(year,stage))＋记录 key 哈希，不用 Math.random
- 作者过滤规则 A：`author==='' || author===settings.author` 才算我的
- 不打 tag、不发 release；合入 main 不 push
- 工作树：开工先 EnterWorktree（baseRef=head）；收尾主仓 `git pull origin main`→merge→本地验证→ExitWorktree；`.npmrc` 的 legacy-peer-deps 不删
- lint 基线：0 error、warning ≤ 现状基线（2 条）

## Review Focus

1. 跨年/时区边界：`2025-12-31T23:59+08:00` 与 `2026-01-01T00:00+08:00` 必须归不同年（TZ 敏感）→ Task 2 归年测试＋Task 8 `TZ=UTC` 复跑
2. 空/全 peer 输入：recordFolder 空、该年零自有行、全 peer 行 → 空态不炸、stage 仍按全历史、摘要 0 → Task 2 空态测试
3. 聚合跨阈值 per 变化：不得把整树重排误当「新增」全树弹跳 → Task 4 diffNewKeys(perChanged) 测试＋Task 6 GUI
4. 装满/自适应越界：任何 n 与 stage 下苹果中心不得出树冠（用户实测抓过的 bug）→ Task 3 永不越界性质测试（含 stage0 强塞 120）
5. 设置中途变更 author：saveSettings 因果园重算作者过滤（peer 行进出）→ Task 2 author 过滤测试＋Task 6 GUI 改 author 活体

## 常量表（spec 钉死，施工不得自改）

- CAP=120（苹果清晰上限）；FALLEN_CAP=60；STAGE_THRESHOLDS=[20,80,200]（<20→0, 20–79→1, 80–199→2, ≥200→3）
- STAGE_SCALE=[0.45,0.7,1.0,1.1]；STAGE_BLOBS=[3,5,7,9]
- 几何（mature 坐标）：CX=180, CY=148, RX=96, RY=82, GY=334；viewBox `0 0 360 360`
- 布局：margin=14（叶尖余量）；spacingReject=169（13²）；装不下自适应降 spacing/降 kFactor 重试（仍冠内），极端退 phyllotaxis（仍冠内）
- 深度：depth=(y−(CY−RY))/(2·RY)；k=(0.72+0.45·depth)·kFactor；depth<0.35 略暗（opacity 0.88）
- 落果：back 占 40%，y∈[GY−8,GY−2]、k≈0.62–0.72；front y∈[GY+3,GY+12]、k≈0.92–1.04；back 先于树干绘制
- 聚合：per=ceil(doneCount/CAP)；displayed=ceil(doneCount/per)；桶＝时间序（startMs 升序、同毫秒 endMs 决序）第 [i·per,(i+1)·per) 条；key/provenance/title 取桶首条；fallenPer=ceil(fallenCount/FALLEN_CAP) 同构
- year 合法范围 1970–2100，缺省当前本地年
- 摘要：`{year} · {doneCount} 🍎 · {formatHeatmapTotal(totalMinutes)} · {fallenCount} fallen`；per>1 追 ` · each 🍎 = ×{per}`；fallenPer>1 追 ` · each fallen = ×{fallenPer}`；空态行 `No focus sessions in {year}`

---

### Task 1: 共享落果谓词＋块参数扩展（view/year）

**Files:**
- Modify: `src/records/stats.ts`（加 isOwnAbandonedFocus）
- Modify: `src/records/heatmap.ts`（parseStatsBlockParams 扩 view/year；StatsBlockParams 加 year）
- Test: `tests/stats.test.ts`、`tests/heatmap.test.ts`

**Interfaces:**
- Produces: `isOwnAbandonedFocus(r: SessionRecord, ownAuthor: string): boolean`；`StatsBlockParams = { view: string; rangeDays: number; year: number; warnings: string[] }`；`parseStatsBlockParams(source): StatsBlockParams`（view 认 heatmap|orchard，缺省 heatmap；year 四位 1970–2100 缺省当前本地年；orchard 且出现 range → warning `range ignored for orchard`）

- [ ] **Step 1: 写失败测试**（stats.test.ts 加）：isOwnAbandonedFocus 对 `{kind:'focus',status:'abandoned',author:''}`/`author===own` 为 true；`author==='peer'`、`status:'done'`、`kind:'break'` 为 false
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/stats.test.ts`（isOwnAbandonedFocus 未定义）
- [ ] **Step 3: 实现** stats.ts 加谓词（kind focus && status abandoned && 作者规则 A，与 isOwnDoneFocus 同址）
- [ ] **Step 4: 写失败测试**（heatmap.test.ts 加）：`parse('view: orchard\nyear: 2025')`→view orchard/year 2025；`parse('view: orchard')`→year=`new Date().getFullYear()`；`year: abc`/`year: 123`/`year: 2200`→缺省＋warning；`view: orchard\nrange: 90d`→warnings 含 `range ignored for orchard`；`view: heatmap\nrange: 90d`→无该 warning、rangeDays 90（不回归）
- [ ] **Step 5: 跑确认失败**：`npx vitest run tests/heatmap.test.ts`
- [ ] **Step 6: 实现** heatmap.ts：StatsBlockParams 加 year；解析循环加 `year` 键（/^\d{4}$/ 且 1970–2100 否则缺省＋warning）；view 认 orchard；记 rangePresent，循环后若 view orchard 且 rangePresent push warning；未知 view 回退 heatmap 现状不变
- [ ] **Step 7: 跑确认通过**：`npx vitest run tests/stats.test.ts tests/heatmap.test.ts`（含既有 heatmap 用例不回归）
- [ ] **Step 8: Commit**：`git add src/records/stats.ts src/records/heatmap.ts tests/stats.test.ts tests/heatmap.test.ts && git commit -m "feat(orchard): shared abandoned predicate + orchard/year block params"`

### Task 2: 果园聚合纯模型（生长/归年/聚合桶/摘要/空态）

**Files:**
- Create: `src/records/orchard.ts`
- Test: `tests/orchard.test.ts`

**Interfaces:**
- Consumes: `isOwnDoneFocus`/`isOwnAbandonedFocus`（stats.ts）、`formatHeatmapTotal`（heatmap.ts）、`IndexedRecord`（index.ts）、`StatsBlockParams`（heatmap.ts）
- Produces: `growthStage(allTimeDone: number): 0|1|2|3`；`OrchardSettings = Pick<Settings,'author'>`；`buildOrchardAggregate(records: readonly IndexedRecord[], settings: OrchardSettings, nowMs: number, year: number)` 返回 `{ year, stage, growthCount, doneCount, fallenCount, totalMinutes, per, fallenPer, doneBuckets: IndexedRecord[][], fallenBuckets: IndexedRecord[][], summaryText, empty, warnings }`；常量 ORCHARD_CAP/FALLEN_CAP/STAGE_THRESHOLDS 导出

- [ ] **Step 1: 写失败测试**：growthStage 边界 0/19→0、20/79→1、80/199→2、200→3；归年（2025-12-31T23:59+08:00 归 2025、2026-01-01T00:00+08:00 归 2026，params.year 2025 只含前者）；peer done/abandoned 排除；doneCount/totalMinutes/fallenCount 求和；130 done→per 2/displayed 65/summary 含 `130 🍎` 与 `×2`；120 done→per 1/120 桶；61 fallen→fallenPer 2/31 桶；空年→empty true/summary `0 🍎`/doneBuckets 空，但全历史有他年记录时 stage>0；author 变更（ownAuthor 换值）peer 行进出
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/orchard.test.ts`
- [ ] **Step 3: 实现** orchard.ts 聚合：growthCount=全历史 isOwnDoneFocus 计数（不滤年）→growthStage；该年 done/abandoned 分别过滤→时间序排序→按 per/fallenPer 切前缀稳定桶；summaryText 按常量表拼接（复用 formatHeatmapTotal）；empty=doneCount===0&&fallenCount===0
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/orchard.test.ts`
- [ ] **Step 5: Commit**：`git add src/records/orchard.ts tests/orchard.test.ts && git commit -m "feat(orchard): pure aggregate model (growth stages, year bucket, aggregate buckets, summary)"`

### Task 3: 确定性布局＋组装 buildOrchardModel（永不越界/深度/形态/落果两排）

**Files:**
- Modify: `src/records/orchard.ts`
- Test: `tests/orchard.test.ts`

**Interfaces:**
- Consumes: Task 2 buildOrchardAggregate
- Produces: `AppleSpec`/`FallenSpec`/`OrchardModel`（形状见 spec §7.2/7.3，含 title/dayRange/represents）；`orchardCanopy(stage): { scale, blobs: [cx,cy,rx,ry][] }`；`insideCanopy(blobs, x, y, margin): boolean`；`buildOrchardModel(params: StatsBlockParams, records: readonly IndexedRecord[], settings: OrchardSettings, nowMs: number): OrchardModel`

- [ ] **Step 1: 写失败测试**：确定性（同输入两次 build deep-equal apples 坐标）；**永不越界**（n∈{1,60,120} 各 stage，及 stage0 强塞 120 的自适应路径：所有 apple 中心 insideCanopy(blobs,x,y,0) 为 true）；深度（较高 y 的 apple k 大于较低 y）；形态确定（同 key 跨 build variant/rot 不变）；落果两排（存在 row back 且 k<0.8 且 y<GY；存在 front 且 k≥0.9 且 y>GY）；前缀稳定（N 条与 N+1 条追加晚 startMs，per 不变时先前桶 key 不变）
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/orchard.test.ts`
- [ ] **Step 3: 实现** orchard.ts 布局：orchardCanopy 按 STAGE_SCALE/STAGE_BLOBS 生成 blob 并集（中心 blob＋环布）；placeApples rejection（margin 14、spacing 169）装不下自适应降 spacing/kFactor 重试、极端 phyllotaxis（均冠内）；depth/k/opacity 按常量表；variant/rot 由 key 哈希；落果 back 40% 前排 60% 按常量表 y/k；buildOrchardModel=aggregate→桶映射 AppleSpec/FallenSpec（key/provenance/title/dayRange 取桶首条）→布局填坐标→组装 summary/warnings/empty
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/orchard.test.ts`
- [ ] **Step 5: Commit**：`git add src/records/orchard.ts tests/orchard.test.ts && git commit -m "feat(orchard): deterministic never-outside layout, depth/variant, two-row fallen, model assembly"`

### Task 4: 渲染层 SVG＋动画 diff＋样式

**Files:**
- Create: `src/ui/orchardBlock.ts`
- Modify: `src/records/orchard.ts`（加纯 diffNewKeys）
- Modify: `styles.css`（at-orchard- 类＋CSS 变量 light/dark＋.at-pop keyframes）
- Test: `tests/orchard.test.ts`（diffNewKeys 纯逻辑）

**Interfaces:**
- Consumes: OrchardModel/AppleSpec/FallenSpec（Task 3）
- Produces: `diffNewKeys(prev: ReadonlySet<string>|null, next: readonly string[], perChanged: boolean): string[]`；`OrchardPrev = { appleKeys: Set<string>; fallenKeys: Set<string>; per: number; fallenPer: number }`；`renderOrchardDom(el: HTMLElement, model: OrchardModel, prev: OrchardPrev|null, onPick: (dayKey: string, sourcePath: string|null)=>void): OrchardPrev`

- [ ] **Step 1: 写失败测试**（diffNewKeys）：prev null→[]；perChanged true→[]；prev{a} next[a,b]→[b]；prev{a} next[a]→[]
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/orchard.test.ts`
- [ ] **Step 3: 实现** orchard.ts diffNewKeys（prev null 或 perChanged 返回 []，否则 next 中不在 prev 者）
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/orchard.test.ts`
- [ ] **Step 5: 实现渲染层** orchardBlock.ts renderOrchardDom：createElementNS 建 SVG（viewBox 360、width 100%、max-width 420 居中靠 CSS 类）；层序 草地/装饰→back 落果→树干/枝桠→树冠并集（描边圆并集再覆填充得单外轮廓）＋高光/阴影→苹果（depth 升序）→front 落果；苹果组＝apple path＋柄＋叶（双叶变体）＋高光＋描边，`<title>` tooltip（单果 `{dayKey} · 🍎 · {title}`，聚合 `{firstDay}–{lastDay} · ×{represents}`），click→onPick(dayKey,sourcePath)；**落果同等交互**：`<title>`（`{dayRange} · abandoned · ×{represents}`）＋click→onPick；动画判定在函数内：perChanged=prev&&(prev.per!==model.per||prev.fallenPer!==model.fallenPer)，新增 key=diffNewKeys(prev?.appleKeys??null, keys, perChanged||prev===null)——prev null（首次打开）或 perChanged 时 diffNewKeys 返回 [] 故不播；仅新增果内层 g 加 `.at-pop`、新落果 WAAPI 坠地；`matchMedia('(prefers-reduced-motion: reduce)')` 跳过；色走 CSS 变量；返回新 OrchardPrev
- [ ] **Step 6: 加样式** styles.css：`--at-orchard-can/hi/lo/line/trunk/grass/apple-1..3/hl/leaf` light 默认＋`body.theme-dark` 覆盖；`.at-orchard` max-width/居中；`.at-pop` keyframes 弹跳渐入＋reduced-motion 关闭；类名全 at-orchard- 前缀、无 inline style
- [ ] **Step 7: 验证**：`npm run build`（tsc 通过）；DOM 行为留 Task 6 GUI
- [ ] **Step 8: Commit**：`git add src/ui/orchardBlock.ts src/records/orchard.ts styles.css tests/orchard.test.ts && git commit -m "feat(orchard): storybook SVG renderer, new-only animation diff, themed styles"`

### Task 5: 注册表按 view 分支＋动画缓存＋跳日志复用

**Files:**
- Modify: `src/ui/statsBlock.ts`（render 分支、animCache、openDayLogAt 重构）
- Test: 无新增单测（胶水，GUI 验证）；既有 statsBlock 行为不回归靠 build＋GUI

**Interfaces:**
- Consumes: parseStatsBlockParams（Task 1）、buildOrchardModel（Task 3）、renderOrchardDom/OrchardPrev/diffNewKeys（Task 4）、rotationFilePath（format.ts）
- Produces: `openDayLogAt(deps: StatsBlockDeps, dayKey: string, sourcePath: string|null): Promise<void>`（canonical rotation 路径优先、不存在回退 sourcePath）；StatsBlockRegistry 内部 `animCache: Map<string, OrchardPrev>`（键＝block.source，LRU 64，dispose 清空）

- [ ] **Step 1: 重构跳日志**：抽 openDayLogAt(deps,dayKey,sourcePath)（dateMs=new Date(dayKey+'T00:00:00').getTime()→rotationFilePath→不存在回退 sourcePath→openFile）；现 openDayLog 守卫后改调它（heatmap 行为不变）
- [ ] **Step 2: render 分支**：params.view==='orchard'→buildOrchardModel→prev=animCache.get(source)??null→renderOrchardDom(el,model,prev,(dayKey,src)=>void openDayLogAt(deps,dayKey,src))→animCache.set(source,newPrev)＋LRU 逐最旧；else 走现 heatmap 路径不变
- [ ] **Step 3: dispose 清 animCache**
- [ ] **Step 4: 验证**：`npm run build`；`npx vitest run`（全量不回归）
- [ ] **Step 5: Commit**：`git add src/ui/statsBlock.ts && git commit -m "feat(orchard): registry view branch, cross-mount animation cache, shared day-log jump"`

### Task 6: GUI 活体验证与独立对账（dev-vault + CDP）

**Files:**
- 临时: `/tmp/at-gui/orchard-reconcile.mjs`（独立对账脚本，不入库）
- 验证产物: 截图 /tmp/at-gui/orchard-*.png（不入库）

**Interfaces:**
- Consumes: /tmp/at-gui/cdp.mjs（eval/evalfile/shot）；dev-vault（插件符号链接 GUI 阶段临时指向本 worktree build 产物、验证后还原主仓）

- [ ] **Step 1: 准备**：确认 /tmp/at-gui/cdp.mjs 存在（不在则重建工具链）；dev-vault 符号链接临时指向 worktree；`npm run build`；Obsidian --remote-debugging-port=9222 开 dev-vault 并置前台
- [ ] **Step 2: 独立对账脚本**：自行解析 dev-vault/Apple/*.md、复刻 RecordIndex 跨文件去重（键 startMs|endMs|kind|author、路径序首留）＋作者过滤＋归年＋聚合 per，输出该年 done/fallen/stage/summary；与插件 orchard DOM 的摘要文本及苹果/落果计数比对一致（不许只信插件输出）
- [ ] **Step 3: 渲染清单**：阅读视图＋实时预览各渲染一棵绘本树；空年块显示空态行；`year: 2025` 切换正确；>120 聚合用例（种子数据）摘要含 ×k 且真实总数对；hover tooltip 单果/聚合文案；点击苹果/落果跳当日日志
- [ ] **Step 4: 活体刷新**：store.write 直驱新增一条 done（不触碰用户引擎）→ 新果渐入弹跳、既有果不重播；新增 abandoned → 落果坠地且分前后排；改 author 设置→peer 行进出重算；跨日/跨年心跳弄脏重渲染
- [ ] **Step 5: 动画边界**：首次打开不播逐果弹跳；CM 编辑重挂载不重播；per 跨阈值变化不整树弹跳；reduced-motion 模拟下无动画
- [ ] **Step 6: 主题截图**：深浅主题各截一张校准配色；窄栏（300px）缩放不溢出不越界
- [ ] **Step 7: 还原**：dev-vault 符号链接还原主仓；请用户以普通方式重启 Obsidian 关闭调试端口
- [ ] **Step 8: 记录**：把对账数字与截图路径写入会话结论（不 commit 产物）

### Task 7: 三语 README orchard 小节

**Files:**
- Modify: `README.md`、`README-CN.md`、`README-JP.md`

**Interfaces:**
- Consumes: 块语法/口径/聚合/生长/落果语义（spec §5/§6）

- [ ] **Step 1: 三语各加 orchard 小节**（紧跟 Stats code block 节）：块语法 `view: orchard`＋`year`；口径（只计自有 done、落果＝自有 abandoned、peer 不进）；聚合 ×k 与摘要恒真实数；生长四阶段按全历史；落果不惩罚；链接一律绝对 URL；首句 Pomodoro 豁免不动
- [ ] **Step 2: 验证**：三语措辞同步、无相对链接、无 pomodoro 越豁免
- [ ] **Step 3: Commit**：`git add README.md README-CN.md README-JP.md && git commit -m "docs: orchard year-view section in three READMEs"`

### Task 8: 全门禁＋合入 main＋销单

**Files:**
- Modify: `~/.claude/followups/obsidian-apple-timer.md`（果园条目 [handed-off(build-orchard-view)]→[done]）

- [ ] **Step 1: 全门禁**：`npm test`、`TZ=UTC npm test`、`npm run build`、`npm run lint`（0 error、warning≤基线）
- [ ] **Step 2: 合入**：主仓 `git pull origin main`→`git merge <分支>`→冲突当场解→复跑 Step 1；**不 push**
- [ ] **Step 3: 清理**：ExitWorktree（remove，确认无未提交遗留）；dev-vault 链接已还原（Task 6）
- [ ] **Step 4: 销单**：登记簿果园条目改 [done]，附 spec/plan 路径、commit 范围、测试数、GUI 结论
- [ ] **Step 5: Commit**（登记簿在仓库外，无需 git commit；若主仓有收尾改动则提交）