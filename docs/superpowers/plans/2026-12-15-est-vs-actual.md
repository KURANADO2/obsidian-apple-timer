# 估算 vs 实际（est:: 字段 + 估/实对比 + 校准统计）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 右键任务写 `(est:: N)`，任务行尾徽章显示估/实对比，apple-stats 新视图 `calibration` 在 ≥20 个追踪时段后给出校准结论

**Architecture:** 估算写入与解析是 taskLine.ts 的纯函数；估/实对比复用现有徽章管线（badges.ts 聚合 + badgeEditor/badgeReading 渲染）；校准 = 新的任务事实扫描（TaskFactIndex，mtime 缓存，只回读有记录锚定的文件）+ 纯模型 buildCalibrationModel + stats 视图族新分支。记录行与任务子行格式零改动

**Tech Stack:** TypeScript、Obsidian API 1.14.4、CodeMirror 6、vitest（obsidian 包由 tests/obsidian-stub.ts 顶替）

**Spec:** `docs/superpowers/specs/2026-12-15-est-vs-actual-design.md`（实现者评审已通过、用户已确认；口径与文案以 spec 为准）

## Global Constraints

- 用户可见字符串禁止 pomodoro（品牌规则，项目 CLAUDE.md）；UI 文案英文，与现有插件一致
- 纯逻辑模块（src/anchor/taskLine.ts、src/records/badges.ts、src/records/taskFacts.ts、src/records/calibration.ts）零 obsidian import；obsidian 胶水层走 build + GUI 验证
- 记录行与任务子行格式零改动：tests/recordFormat.test.ts 现有用例必须原样全绿，不许改该文件来「让测试过」
- dataview 契约：字段空格分隔；est 写在任务行、` ^blockId` 之前
- `.npmrc` 的 legacy-peer-deps 与 vitest.config.ts 的 env.TZ='Asia/Shanghai' 不许删
- 门禁：`npm test` 全绿 + `TZ=UTC npm test` 复跑同绿 + `npm run lint` 0 errors + `npm run build` 绿
- 永不 push；收尾按用户级约定合入 main（主仓 pull → merge → 门禁复跑 → ExitWorktree）
- 工作树：`.claude/worktrees/est-vs-actual`（分支 worktree-est-vs-actual）；node_modules 未装，开工先 `npm ci`
- 中文文档全角标点、段末不落句号；列举用阿拉伯数字

## Review Focus

spec 隐含、最可能咬到真实用户的五类输入（每类已在归属任务的测试里钉住）：

1. 用户手写非法 est（`(est:: abc)` / 0 / 负数 / 小数 / 一行多个 est）→ 解析取首个合法值否则 null，写入规范化为一行一个，不崩不报错——Task 1、Task 3 测试
2. 代码围栏里的假任务行带 est → 不出徽章、不进校准样本（collectTaskLines 跳围栏；菜单已有 inCodeFence 守卫）——Task 3 测试
3. 任务文件不可读 / 已消失 → 校准视图照常渲染其余任务，单文件失败不炸整体（RecordIndex 先例）——Task 6 测试
4. 同伴复制记录 / abandoned / break 行 → 一律不算实际（isOwnDoneFocus 同源过滤）——Task 7 测试
5. 有 est 但无块引用（autoBlockId 关闭）→ 徽章只显示 `est N`，校准样本排除该任务——Task 3、Task 6 测试

---

### Task 1: taskLine 纯函数（parse / set / strip）

**Files:**
- Modify: `src/anchor/taskLine.ts`（文件尾追加）
- Test: `tests/taskLine.test.ts`（追加 describe）

**Interfaces:**
- Consumes: 现有 `parseTaskLine(line): ParsedTaskLine | null`
- Produces:
  - `parseTaskEstimate(text: string): number | null`——首个合法 `(est:: N)`（N 为 ≥1 整数），否则 null
  - `setTaskEstimate(line: string, n: number | null): { line: string; changed: boolean }`——非任务行原样返回；n 非正整数按 null 处理；清除所有 `(est:: …)`（含非法值）后按需插入
  - `stripTaskEstimate(text: string): string`——剥掉所有 `(est:: …)` 及其前导空格，trimEnd；其他内联字段不动

- [ ] **Step 0: 环境就绪**：工作树内 `npm ci`（.npmrc 的 legacy-peer-deps 生效）→ `npm test` 基线全绿，确认起点干净
- [ ] **Step 1: 写失败测试**（tests/taskLine.test.ts 追加，断言逐条如下）

```typescript
describe('parseTaskEstimate', () => {
	// '写周报 (est:: 2)' → 2；'写周报' → null
	// '(est:: abc)' / '(est:: 0)' / '(est:: -1)' / '(est:: 2.5)' → null
	// '(est:: 1) x (est:: 3)' → 1（首个）；'(est:: 0) (est:: 3)' → 3（首个合法）
})
describe('setTaskEstimate', () => {
	// '- [ ] 写周报' n=2 → '- [ ] 写周报 (est:: 2)'，changed=true
	// '- [ ] 写周报 ^apple-abc123' n=3 → '- [ ] 写周报 (est:: 3) ^apple-abc123'
	// '- [ ] t (est:: 2) ^apple-x' n=5 → '- [ ] t (est:: 5) ^apple-x'（替换）
	// '- [ ] t (est:: 2) ^apple-x' n=null → '- [ ] t ^apple-x'（清除）
	// '- [ ] t (est:: abc)' n=null → '- [ ] t'（非法值也清）
	// '- [ ] t (est:: 2)' n=2 → changed=false（幂等）
	// '- [ ] t   ' n=2 → '- [ ] t (est:: 2)'（尾空白修剪，ensureBlockId 同惯例）
	// '- [X] t (est:: 1)' n=2 → '- [X] t (est:: 2)'（大写 X 保留：字符串手术，不重建行）
	// 'plain text' n=2 → 原样，changed=false
})
describe('stripTaskEstimate', () => {
	// '写周报 (est:: 2)' → '写周报'
	// '写周报 (est:: 2) (due:: 周五)' → '写周报 (due:: 周五)'
	// '写周报 (est:: abc)' → '写周报'；'写周报' → '写周报'
})
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run tests/taskLine.test.ts`，预期新用例 FAIL（函数未定义）
- [ ] **Step 3: 实现**：三个导出函数。实现取向：`EST_VALID_RE = /\(est:: (\d+)\)/g` 取首个 ≥1 匹配；清除用 `/\s*\(est:: [^)]*\)/g` 全局替换；插入用字符串手术——先清除、trimEnd，有块引用时 `replace(/\s*\^([a-zA-Z0-9-]+)$/, ' (est:: N) ^$1')`，无块引用直接追加；`changed = 结果 !== 原行`
- [ ] **Step 4: 跑测试确认通过**：`npx vitest run tests/taskLine.test.ts`，预期全 PASS
- [ ] **Step 5: Commit**：`git add src/anchor/taskLine.ts tests/taskLine.test.ts && git commit -m "feat(est): task-line estimate parse/set/strip pure functions"`

### Task 2: 显示层剥离（anchorFromTask + taskPicker）

**Files:**
- Modify: `src/anchor/editor.ts:26-28`（anchorFromTask）
- Modify: `src/ui/taskPicker.ts:45-47`（getItemText）
- Test: `tests/editor.test.ts`（anchorFromTask describe 追加）

**Interfaces:**
- Consumes: Task 1 的 `stripTaskEstimate`
- Produces: `anchorFromTask` 的 display 与 `TaskSuggestModal.getItemText` 均不含 `(est:: …)`；presence 共享文字经 display 源头自动干净（wire 格式零改动）

- [ ] **Step 1: 写失败测试**（tests/editor.test.ts）

```typescript
test('strips the estimate field from the anchor display', () => {
	const parsed = parseTaskLine('- [ ] Write docs (est:: 3)')!
	expect(anchorFromTask('Projects/X.md', parsed, null).display).toBe('Write docs')
})
test('picker list text strips the estimate field', () => {
	const item = { lineNo: 0, parsed: parseTaskLine('- [ ] Write docs (est:: 3) (due:: Fri)')! }
	// getItemText 不依赖 this，原型直调即可，不必构造 Modal
	expect(TaskSuggestModal.prototype.getItemText.call(null as never, item))
		.toBe('Write docs (due:: Fri)')
})
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run tests/editor.test.ts`，预期新用例 FAIL
- [ ] **Step 3: 实现**：anchorFromTask 的 `display: stripTaskEstimate(parsed.text)`；getItemText 的 `return stripTaskEstimate(item.parsed.text)`；两处 import 自 '../anchor/taskLine'（editor.ts 已有该 import 行，追加符号即可）
- [ ] **Step 4: 跑测试确认通过**：`npx vitest run tests/editor.test.ts`，预期全 PASS（含现有 anchorFromTask 用例——无 est 时行为不变）
- [ ] **Step 5: Commit**：`git add src/anchor/editor.ts src/ui/taskPicker.ts tests/editor.test.ts && git commit -m "feat(est): strip estimate field from anchor display and picker text"`

### Task 3: 徽章 est 扩展（纯逻辑）

**Files:**
- Modify: `src/records/badges.ts`
- Test: `tests/badges.test.ts`（追加）

**Interfaces:**
- Consumes: Task 1 的 `parseTaskEstimate`；现有 `buildBadgeModel` / `TaskBadge` / `TaskAppleStyle`
- Produces:
  - `taskBadgeText(t: TaskBadge, style?: TaskAppleStyle, est?: number | null): string`——est null/缺省照旧；est 有值且 count>0 → `est ${est} · ${照旧文案}`；est 有值且 count=0 → `est ${est}`
  - `taskBadgeTooltip(t: TaskBadge, est?: number | null): string`——est 有值 → `Estimated ${est} · ${count} sessions · ${minutes}m`；否则照旧
  - `BadgeTaskLine` 改为 `{ lineNo: number; blockId: string | null; badge: TaskBadge; est: number | null }`
  - `collectBadgeTasks(lines, model, path)` 放宽：est 非 null 的任务即使无记录/无块引用也产出条目（badge 缺省 {count:0, minutes:0}）

- [ ] **Step 1: 写失败测试**（tests/badges.test.ts 追加）

```typescript
// taskBadgeText：
// ({count:3,minutes:75}, 'multiplier', 2) → 'est 2 · 🍎×3'
// ({count:3,minutes:75}, 'repeat', 2) → 'est 2 · 🍎🍎🍎'
// ({count:0,minutes:0}, 'multiplier', 2) → 'est 2'
// ({count:3,minutes:75}, 'multiplier', null) → '🍎×3'（现有用例不许改，原样全绿）
// taskBadgeTooltip：({count:3,minutes:75}, 2) → 'Estimated 2 · 3 sessions · 75m'
// collectBadgeTasks：
// 任务行 '- [ ] t (est:: 2) ^apple-x' 无记录 → [{lineNo, blockId:'apple-x', badge:{count:0,minutes:0}, est:2}]
// 任务行 '- [ ] t (est:: 2)'（无块引用）→ 条目 blockId=null、est=2
// 有记录有 est → badge 为真实聚合、est 并存
// 围栏内假任务行带 est → 不产出（collectTaskLines 跳围栏）
// 无 est 无记录 → 不产出（现状不变）
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run tests/badges.test.ts`，预期新用例 FAIL
- [ ] **Step 3: 实现**：badges.ts 顶部 import parseTaskEstimate；taskBadgeText/taskBadgeTooltip 加第三/第二可选参；collectBadgeTasks 循环体改为「est 与 badge 任一非空即产出」；BadgeTaskLine.blockId 类型放宽
- [ ] **Step 4: 跑测试确认通过**：`npx vitest run tests/badges.test.ts`，预期全 PASS
- [ ] **Step 5: Commit**：`git add src/records/badges.ts tests/badges.test.ts && git commit -m "feat(est): estimate-aware task badge text, tooltip and collection"`

### Task 4: 徽章渲染接线（badgeEditor + badgeReading，胶水）

**Files:**
- Modify: `src/ui/badgeEditor.ts:100-108`（build 的 hits 循环）
- Modify: `src/ui/badgeReading.ts:23-63`（setTaskBadge / annotateItems）

**Interfaces:**
- Consumes: Task 3 的 `taskBadgeText(badge, style, est)` / `taskBadgeTooltip(badge, est)` / 新 `BadgeTaskLine`
- Produces: live preview 与阅读视图徽章三形态一致；开关归属不变（showAttentionBadges && showTaskApples）

- [ ] **Step 1: badgeEditor**：hits 循环传 `h.est`——`new BadgeWidget(taskBadgeText(h.badge, style, h.est), taskBadgeTooltip(h.badge, h.est), style === 'repeat')`；BadgeWidget 本身不动
- [ ] **Step 2: badgeReading**：`setTaskBadge(li, badge, style, est: number | null)` 加参并透传给两个文案函数；annotateItems 里 `const est = enabled ? parseTaskEstimate(parsed.text) : null`，badge 解析保持 blockId 非空前提，est 与 badge 任一非空即渲染（badge 缺省 {count:0,minutes:0}），两者皆空传 null 移除；enabled=false 路径 est 恒 null（现有 removeReadingBadges 不变）
- [ ] **Step 3: 验证**：`npm run build` 绿 + `npx vitest run`（全量）绿——本任务无新单测（CM/DOM 胶水），活体确认在 Task 11
- [ ] **Step 4: Commit**：`git add src/ui/badgeEditor.ts src/ui/badgeReading.ts && git commit -m "feat(est): wire estimate into editor and reading badge rendering"`

### Task 5: parseStatsBlockParams 接受 calibration

**Files:**
- Modify: `src/records/heatmap.ts:33-96`
- Test: `tests/heatmap.test.ts`（parseStatsBlockParams describe 追加）

**Interfaces:**
- Consumes: 现有 StatsBlockParams（view: string，不改类型）
- Produces: `view: calibration` 合法；calibration 下 range/year 出现即警告（week 同款）

- [ ] **Step 1: 写失败测试**

```typescript
// parseStatsBlockParams('view: calibration').view === 'calibration'，warnings []
// 'view: calibration\nrange: 90d' → warnings 含 'range ignored for calibration'
// 'view: calibration\nyear: 2025' → warnings 含 'year ignored for calibration'
// 'view: banana' 仍回落 heatmap（现有用例不改）
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run tests/heatmap.test.ts`
- [ ] **Step 3: 实现**：合法值列表加 'calibration'；尾部警告区加 `if (view === 'calibration') { rangePresent → …; yearPresent → … }`
- [ ] **Step 4: 跑测试确认通过**：`npx vitest run tests/heatmap.test.ts`
- [ ] **Step 5: Commit**：`git add src/records/heatmap.ts tests/heatmap.test.ts && git commit -m "feat(est): accept calibration view in stats block params"`

### Task 6: 任务事实扫描（anchorPaths + TaskFactIndex）

**Files:**
- Create: `src/records/taskFacts.ts`
- Test: `tests/taskFacts.test.ts`（新；FakeIndexIO 照抄 tests/recordIndex.test.ts 的 in-memory 模式）

**Interfaces:**
- Consumes: `VaultIO`（src/records/store.ts）、`collectTaskLines` / `parseTaskEstimate`（taskLine.ts）、`SessionRecord`（types.ts）
- Produces:
  - `TaskFact { path: string; blockId: string; est: number; checked: boolean }`
  - `anchorPaths(records: SessionRecord[]): string[]`——taskBlockId 非 null 的 taskPath 去重，字典序
  - `class TaskFactIndex { constructor(io: VaultIO); getFacts(paths: string[]): Promise<TaskFact[]>; invalidateAll(): void }`——逐文件 stat-only mtime 缓存；文件消失剔除；读失败 console.warn 跳过不缓存；同文件同 blockId 取首个；只收「有块引用且 est 合法」的任务行（checked 原样携带，未勾选也要）

- [ ] **Step 1: 写失败测试**

```typescript
// anchorPaths：混入 taskBlockId=null / taskPath=null 的行 → 只留有块引用的路径，去重且排序
// getFacts 基础：'- [x] t (est:: 2) ^apple-a' 与 '- [ ] u (est:: 3) ^apple-b' →
//   [{path, blockId:'apple-a', est:2, checked:true}, {…'apple-b', est:3, checked:false}]
// 无块引用 '- [ ] t (est:: 2)' → 不收；非法 est '(est:: abc)' → 不收；无 est → 不收
// 围栏内假任务行 → 不收
// 同文件两行同 ^apple-a（est 不同）→ 只收首个
// mtime 缓存：两次 getFacts 同 mtime → read 只发生一次（readCalls 计数）；改 mtime → 重读
// 文件消失（stat null）→ 该文件事实剔除，其余照常
// 读错误（readErrors）→ 跳过该文件不抛错，下次 getFacts 重试
// 缓存剔除：paths 不再含某文件 → 其缓存条目清掉（重新加入且 mtime 旧也重读）
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run tests/taskFacts.test.ts`
- [ ] **Step 3: 实现**：结构照 RecordIndex（src/records/index.ts）——cache Map + stat 命中 + 读失败不缓存 + 尾部按 paths 剔除缓存；无 inflight 合并需求（调用方单一），不做
- [ ] **Step 4: 跑测试确认通过**：`npx vitest run tests/taskFacts.test.ts`
- [ ] **Step 5: Commit**：`git add src/records/taskFacts.ts tests/taskFacts.test.ts && git commit -m "feat(est): task-fact scan with mtime cache over anchored files"`

### Task 7: 校准模型（纯逻辑）

**Files:**
- Create: `src/records/calibration.ts`
- Test: `tests/calibration.test.ts`（新）

**Interfaces:**
- Consumes: Task 6 的 `TaskFact`；现有 `buildBadgeModel`（badges.ts）、`SessionRecord`
- Produces:
  - `CALIBRATION_THRESHOLD = 20`
  - `CalibrationModel { empty: boolean; ready: boolean; taskCount: number; totalEst: number; totalActual: number; remaining: number; headline: string; detail: string }`
  - `buildCalibrationModel(records: SessionRecord[], facts: TaskFact[], ownAuthor: string): CalibrationModel`

模型规则（spec §7，文案逐字钉死）：
1. 样本 = facts 中 checked 者（facts 已保证 est≥1、blockId 非空）；实际 = buildBadgeModel(records, ownAuthor) 里 (path, blockId) 的 count，缺省 0
2. ready = totalActual ≥ 20；remaining = ready ? 0 : 20 - totalActual
3. ratio = totalActual / totalEst；显示值 = ratio.toFixed(1)；保守档倍数 = (totalEst / totalActual).toFixed(1)——**先取倒数再舍入**
4. headline：
   - empty（样本为空）：`No estimated tasks yet — right-click a task and pick an estimate`
   - !ready：`Calibration needs 20 tracked sessions on checked, estimated tasks — ${remaining} to go`
   - 显示值 > 1.0：`Your estimates run ${x}× optimistic — tasks take about ${x}× the apples you plan`
   - 显示值 < 1.0：`Your estimates run ${y}× conservative — you plan about ${y}× the apples tasks take`（y 为倒数）
   - 显示值 = 1.0：`Your estimates are well calibrated — planned and actual apples match`
5. detail：`${taskCount} ${taskCount === 1 ? 'task' : 'tasks'} · estimated ${totalEst} 🍎 · actual ${totalActual} 🍎`；empty 时 ''

- [ ] **Step 1: 写失败测试**

```typescript
// 样本筛选：checked:false 的 fact 不计入 taskCount/totalEst
// 实际同源：peer（author:'someone-else'）/ abandoned / break 行不计；本人 done focus 计
// 阈值边界：totalActual=19 → ready=false、remaining=1、headline 进度文案；20 → ready=true
// 乐观：est 总 20、实总 32 → 'Your estimates run 1.6× optimistic — tasks take about 1.6× the apples you plan'
// 保守倒数舍入：est 总 267、实总 200 → ratio 0.749… → '…1.3× conservative…'（先倒数 1.335 再舍入，不是 1.4）
// 校准良好：est 21、实 20 → ratio 0.952 舍入 1.0 → well calibrated 文案
// 整数倍显示：est 10、实 30 → '3.0× optimistic'（toFixed(1) 钉死）
// 空态：facts=[] → empty=true、headline 空态文案、detail ''
// 有样本零实际：est 5、实 0 → remaining 20、进度文案
// detail：8 任务 est 20 实 32 → '8 tasks · estimated 20 🍎 · actual 32 🍎'；单任务 → '1 task …'
// 无记录锚定的 fact（badgeModel 无条目）→ 实际 0 但样本仍计入
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run tests/calibration.test.ts`
- [ ] **Step 3: 实现**：单函数 + 常量，复用 buildBadgeModel，不新建聚合逻辑
- [ ] **Step 4: 跑测试确认通过**：`npx vitest run tests/calibration.test.ts`
- [ ] **Step 5: Commit**：`git add src/records/calibration.ts tests/calibration.test.ts && git commit -m "feat(est): calibration model with threshold, reciprocal rounding and copy"`

### Task 8: 校准视图渲染 + statsBlock 接线（胶水）

**Files:**
- Create: `src/ui/calibrationBlock.ts`
- Modify: `src/ui/statsBlock.ts`（StatsBlockDeps + render 分支）
- Modify: `src/main.ts`（TaskFactIndex 实例化，紧随 RecordIndex 构造处；StatsBlockRegistry deps 传入）
- Modify: `styles.css`（at-cal- 前缀新类）

**Interfaces:**
- Consumes: Task 5 的 view 参数、Task 6 的 `anchorPaths` / `TaskFactIndex`、Task 7 的 `buildCalibrationModel` / `CalibrationModel`
- Produces: `renderCalibrationDom(el: HTMLElement, model: CalibrationModel, warnings: string[]): void`；`StatsBlockDeps` 增 `taskFacts: TaskFactIndex`

- [ ] **Step 1: renderCalibrationDom**：结构照 renderStatsDom（statsBlock.ts:154-204）——root `at-stats at-cal`；warnings 逐条 `at-stats-warn`；headline 用 `at-stats-head`；detail 非空时 `at-cal-detail`；只用 class，无内联样式（lint 规则）；无点击交互、无动画缓存
- [ ] **Step 2: statsBlock render 分支**：在 week 分支后加 `if (params.view === 'calibration')`——`const facts = await this.deps.taskFacts.getFacts(anchorPaths(records))`；await 后复查 `block.el.isConnected`（现有惯例）；`buildCalibrationModel(records, facts, this.deps.getSettings().author)`；renderCalibrationDom(block.el, model, params.warnings)；失败走现有 quiet-line 兜底（catch 已覆盖）
- [ ] **Step 3: main.ts 实例化**：找到 RecordIndex 构造处，同款 VaultIO 建 TaskFactIndex，传进 StatsBlockRegistry deps
- [ ] **Step 4: styles.css**：`.at-cal-detail`（muted 小字，参照 at-stats-head 的既有变量）
- [ ] **Step 5: 验证**：`npm run build` 绿 + `npm run lint` 0 errors + `npx vitest run` 全绿；活体在 Task 11
- [ ] **Step 6: Commit**：`git add src/ui/calibrationBlock.ts src/ui/statsBlock.ts src/main.ts styles.css && git commit -m "feat(est): calibration view rendering and stats block wiring"`

### Task 9: 右键菜单 + EstimateModal + 写入 + 脏传播（胶水）

**Files:**
- Create: `src/ui/estimateModal.ts`
- Modify: `src/main.ts:328-341`（editor-menu）、`src/main.ts:358-365`（modify 监听）、私有方法 writeEstimate

**Interfaces:**
- Consumes: Task 1 的 `setTaskEstimate` / `parseTaskEstimate`；现有 `getTaskContextAtCursor` / `ensureBlockId` / `newBlockId`
- Produces: `EstimateModal(app: App, current: number | null, onResult: (n: number | null) => void)`——数字输入预填 current；OK：空输入 → onResult(null)（清除），合法 ≥1 整数 → onResult(n)，非法 → Notice 'Enter a whole number of apples (1 or more)' 且不关框；Cancel/直接关闭 → 不回调（PromptTextModal 的 resolved 模式，main.ts:971）

- [ ] **Step 1: EstimateModal**：结构照 PromptTextModal——titleEl 'Estimate this task'；input type=text inputmode=numeric（不用 type=number，避免滚轮误改）；按钮行 OK（mod-cta）/ Cancel；onClose 清 contentEl
- [ ] **Step 2: editor-menu 追加**（现有 start 项之后，同一 ctx 守卫内）：

```typescript
for (const n of [1, 3, 5]) {
	menu.addItem((item) => item.setTitle(`🍎 Estimate ${n}`).onClick(() => this.writeEstimate(editor, n)))
}
menu.addItem((item) => item.setTitle('🍎 Estimate custom…').onClick(() => {
	new EstimateModal(this.app, parseTaskEstimate(ctx.parsed.text), (n) => this.writeEstimate(editor, n)).open()
}))
```

- [ ] **Step 3: writeEstimate(editor, n)**：重取 ctx（弹框期间光标可能移动）；不在任务行/围栏内 → Notice 退出（startTaskSession 同款守卫文案）；`setTaskEstimate(editor.getLine(ctx.lineNo), n)`；n 非 null 且 settings.autoBlockId 且无块引用 → 对结果行再跑 ensureBlockId（est 在前、^id 在后）；changed 才 editor.setLine；写入后 `this.badges.markDirty()`（阅读视图通路；live preview 由 docChanged 自动重建）
- [ ] **Step 4: modify 监听扩展**：`if (inRecordFolder(file.path)) {…现有…} else if (file.path.endsWith('.md')) { this.statsBlocks.markDirty(); this.badges.markDirty() }`——任务文件勾选/改 est 驱动校准与阅读徽章刷新；create/delete/rename 监听不动（任务文件增删改名在下次记录事件时刷新，TaskFactIndex 对消失文件已优雅剔除）
- [ ] **Step 5: 验证**：`npm run build` 绿 + `npm run lint` 0 errors + `npx vitest run` 全绿；活体在 Task 11
- [ ] **Step 6: Commit**：`git add src/ui/estimateModal.ts src/main.ts && git commit -m "feat(est): estimate menu entries, custom modal, write path and task-file dirty propagation"`

### Task 10: 三语 README

**Files:**
- Modify: `README.md` / `README-CN.md` / `README-JP.md`

**Interfaces:**
- Consumes: Task 9 的菜单文案、Task 7 的结论文案、Task 8 的块参数
- Produces: 功能区新小节「Estimate vs actual / 估算 vs 实际 / 見積もりと実績」（各语言自然措辞）：右键入口、徽章三形态、calibration 块示例（```apple-stats view: calibration```）、阈值 20 与口径一句话（已勾选且写过 est 的任务、总实÷总估、勾选后继续跑的也算）；Data format 节补任务行 `(est:: N)` 字段说明（位置、正整数、dataview 可查）

- [ ] **Step 1: 三语同步改写**：记录行样例与任务子行样例**不动**；所有链接绝对 URL（目录渲染契约）；中文版全角标点、段末不落句号；用户可见文案无 pomodoro
- [ ] **Step 2: 验证**：`grep -n "](\.\./\|](README\|](LICENSE" README*.md` 无相对链接残留；三语小节结构对照一致
- [ ] **Step 3: Commit**：`git add README.md README-CN.md README-JP.md && git commit -m "docs: estimate vs actual in three READMEs (feature + data format)"`

### Task 11: GUI/CDP 活体验证 + 全门禁

**Files:**
- 不改产品代码；验证工具 /tmp/at-gui/cdp.mjs（被 /tmp 清理抹掉则按项目惯例重建：Obsidian --remote-debugging-port=9222 + 原生 CDP）

- [ ] **Step 1: 全门禁**：`npm test` 全绿 → `TZ=UTC npm test` 同绿 → `npm run lint` 0 errors → `npm run build` 绿；tests/recordFormat.test.ts 未被本分支修改（`git diff main -- tests/recordFormat.test.ts` 为空）
- [ ] **Step 2: GUI 场景**（spec §8 清单）：右键写 est → 字段位置正确、徽章立即 `est N`；跑完一个锚定时段 → `est N · 🍎×1`，阅读视图一致；面板锚定行与任务选择器无 `(est:: …)`；custom 弹框改估/清空；calibration 块样本不足显示进度、构造 ≥20 时段样本显示结论；勾选/取消勾选任务后校准数字随之变化
- [ ] **Step 3: dataview 活体**：est chip 在阅读视图渲染；dataviewjs `file.lists` FLATTEN 可查 est 值
- [ ] **Step 4: 收尾**：请用户以普通方式重启 Obsidian 关闭 9222 端口（必须，项目约定）
- [ ] **Step 5: 验证中发现的缺陷**：回到对应 Task 修复并复跑门禁；小缺陷当场修，定义级问题停下问用户

### Task 12: 合入 main + 销单

**Files:**
- Modify: `~/.claude/followups/obsidian-apple-timer.md`（登记簿销单）

- [ ] **Step 1: 主仓合并**（主仓工作目录，非工作树）：`git pull origin main` → `git merge worktree-est-vs-actual`；冲突当场解决；主仓若有其他会话未提交改动阻碍合并 → 停下向用户说明，禁止删除/回滚/覆盖
- [ ] **Step 2: 合并结果门禁复跑**：主仓 `npm test && TZ=UTC npm test && npm run lint && npm run build` 全绿
- [ ] **Step 3: ExitWorktree**：action=remove（分支已合并，工作树清理）
- [ ] **Step 4: 销单**：登记簿中「2.3 估算 vs 实际」条目（[handed-off(add-est-vs-actual)]）改为 [done]；本单若产生新的 deferred 结论，先追加 [open] 条目再汇报
- [ ] **Step 5: 永不 push**：合并停在本地，除非用户本次对话明确允许