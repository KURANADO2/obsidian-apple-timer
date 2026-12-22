# 果园「空绿边」修复（均匀铺满整片树冠）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 放宽树冠边距，让均匀采样把苹果铺到外圈带子，消除「内部挤满红、外圈空绿边」的假观感

**Architecture:** 单点改边距常量（年 `CANOPY_MARGIN`、周 `WEEK_CANOPY_MARGIN`）及螺旋兜底的 inset/clearance，分布算法/苹果画法/聚合语义全部不动；用「外圈带子有果且不过密」与「叶尖不越 viewBox」两类测试钉住新行为

**Tech Stack:** TypeScript（纯逻辑，零 obsidian import）、vitest（TDD）、Obsidian SVG 渲染层（不改）

**Spec:** `docs/superpowers/specs/2026-12-22-orchard-even-coverage-design.md`

## Global Constraints

- 纯逻辑文件（src/records/*）零 obsidian import；vitest 单测 TDD
- 坐标稳定性：候选池按 (canopy, seed) 固定、取前 n；加苹果不挪旧果
- 苹果总数、×k 聚合、点击/tooltip、记录格式、三语 README 文案均不改
- 不越 viewBox：年 0..360×360、周 0..420×150（含边缘微鼓叶尖）
- 仓库 `.npmrc` legacy-peer-deps=true 与 vitest `env.TZ='Asia/Shanghai'` 钉子不动
- 收尾 `npm test && npm run build` 全绿；合并入 main 不 push（用户级约定）

## Review Focus

- 满档（120 颗）年树外圈带子必须有果且密度与内部同量级（不空边、也不密成鼓包圈）
- 低密度（≤12 颗/周树）放宽边距后仍不越 viewBox、不出现 lone 果贴边出界
- 螺旋兜底（极小树冠）放宽 clearance 后仍全部落在树冠内且 fit 满 CAP
- 各阶段满档树苹果叶尖微鼓后仍留在 viewBox 四边内
- 升级一次性重排不破坏 prefix-stable bucket keys（加一颗不挪旧果键）

---

### Task 1: 年视图边距放宽 + 外圈覆盖/越界测试

**Files:**
- Modify: `src/records/orchard.ts:135`（CANOPY_MARGIN）、`:252-269`（螺旋兜底 inset/clearance 与 C③ 注释）
- Test: `tests/orchard.test.ts`（新增外圈覆盖 describe、viewBox 守卫 describe；改写 :359-367 兜底 describe）

**Interfaces:**
- Consumes: `placeApples(blobs, n, seed) -> { pts, kFactor }`、`buildOrchardModel(params, records, settings)`、`insideCanopy(blobs, x, y, margin)`、`orchardCanopy(stage) -> { scale, blobs }`（均已存在，签名不变）
- Produces: 无新导出；仅常量语义变化（CANOPY_MARGIN 0）

- [ ] **Step 1: 写失败测试「满档外圈带子有果且不过密」**

在 `tests/orchard.test.ts` 追加：

```ts
describe('full-cap layout reaches the canopy edge (no empty green rim)', () => {
	test('outer band is populated at interior-like density, not a dense ring', () => {
		const { blobs } = orchardCanopy(3)
		const { pts } = placeApples(blobs, ORCHARD_CAP, 7)
		const edge = pts.filter(([x, y]) => !insideCanopy(blobs, x, y, 10)).length
		expect(edge).toBeGreaterThanOrEqual(8)   // 空绿边时为 0 → 失败
		expect(edge).toBeLessThanOrEqual(60)     // 防回归成「密鼓包圈」
	})
})
```

- [ ] **Step 2: 跑测确认失败**

Run: `npx vitest run tests/orchard.test.ts -t 'outer band'`
Expected: FAIL（edge=0，因 CANOPY_MARGIN=14 使所有中心 ≥14 内）

- [ ] **Step 3: 放宽年边距与兜底**

`src/records/orchard.ts:135`：`const CANOPY_MARGIN = 14` → `0`，注释改为「允许中心贴边/微鼓，果在表面；均匀采样覆盖整片绿」。
螺旋兜底（:252-269）：`(ORCHARD_RX - 12)`/`(ORCHARD_RY - 12)` → `- 0`；`insideCanopy(blobs, x, y, 9)` → `0`；C③ 注释同步改为与主路径一致的 0 边距。

- [ ] **Step 4: 跑测确认通过**

Run: `npx vitest run tests/orchard.test.ts -t 'outer band'`
Expected: PASS

- [ ] **Step 5: 改写兜底测试（放宽后原树冠不再逼出兜底）**

替换 `tests/orchard.test.ts:359-367` 的 describe 为：

```ts
describe('phyllotaxis fallback stays inside the canopy (C③, relaxed margin)', () => {
	test('tiny canopy forces the fallback; every point inside union', () => {
		const blobs: [number, number, number, number][] = [[180, 148, 7, 7]]
		const { pts, kFactor } = placeApples(blobs, ORCHARD_CAP, 42)
		expect(kFactor).toBe(0.5)
		expect(pts).toHaveLength(ORCHARD_CAP)
		for (const [x, y] of pts) expect(insideCanopy(blobs, x, y, 0)).toBe(true)
	})
})
```

- [ ] **Step 6: 跑兜底测试确认通过**

Run: `npx vitest run tests/orchard.test.ts -t 'phyllotaxis'`
Expected: PASS（若 rx7 仍不逼出兜底则再缩到 rx5，以 kFactor===0.5 为准）

- [ ] **Step 7: 写 viewBox 微鼓守卫测试**

补 import：在既有 `../src/records/orchard` import 块加入 `ORCHARD_CY, ORCHARD_RY`。追加（复用 fallen 的 worst-case leaf extent 12.5）：

```ts
describe('edge-bulging apples stay inside the viewBox at every stage', () => {
	test.each([0, 1, 2, 3] as const)('stage %i full cap leaf tips within 0..360', (stage) => {
		const { scale, blobs } = orchardCanopy(stage)
		const { pts, kFactor } = placeApples(blobs, ORCHARD_CAP, 7)
		for (const [x, y] of pts) {
			const depth = (y - (ORCHARD_CY - ORCHARD_RY)) / (2 * ORCHARD_RY)
			const k = (0.72 + 0.45 * depth) * kFactor
			const cx = 180 + (x - 180) * scale, cy = 334 + (y - 334) * scale
			const tip = 12.5 * k * scale
			expect(cx - tip).toBeGreaterThanOrEqual(0)
			expect(cx + tip).toBeLessThanOrEqual(360)
			expect(cy - tip).toBeGreaterThanOrEqual(0)
			expect(cy + tip).toBeLessThanOrEqual(360)
		}
	})
})
```

- [ ] **Step 8: 跑守卫 + 全量年测试**

Run: `npx vitest run tests/orchard.test.ts`
Expected: 全 PASS（含既有 margin0「never outside」、prefix-stable、fallen viewBox）

- [ ] **Step 9: Commit**

```bash
git add src/records/orchard.ts tests/orchard.test.ts
git commit -m "fix(orchard): relax canopy margin so fruit covers the outer band evenly"
```

---

### Task 2: 周视图边距放宽 + 外圈覆盖/越界测试

**Files:**
- Modify: `src/records/weekOrchard.ts:52`（WEEK_CANOPY_MARGIN）、`:169-184`（螺旋兜底 inset/clearance）
- Test: `tests/weekOrchard.test.ts`（新增外圈覆盖 + viewBox 守卫 describe）

**Interfaces:**
- Consumes: `placeWeekApples(blobs, n, seed, scale) -> { pts, kFactor }`、`weekCanopy(stage) -> { scale, blobs }`、`buildWeekOrchardModel(records, settings, nowMs)`、`insideCanopy`（均已存在）
- Produces: 无新导出；WEEK_CANOPY_MARGIN 0

- [ ] **Step 1: 写失败测试「周满档外圈有果」**

```ts
describe('week full-day layout reaches the compact canopy edge', () => {
	test('outer band populated at 12-apple day, not a dense ring', () => {
		const { scale, blobs } = weekCanopy(3)
		const { pts } = placeWeekApples(blobs, WEEK_DAY_CAP, 7, scale)
		const edge = pts.filter(([x, y]) => !insideCanopy(blobs, x, y, 10 * scale)).length
		expect(edge).toBeGreaterThanOrEqual(1)
		expect(edge).toBeLessThanOrEqual(8)
	})
})
```

- [ ] **Step 2: 跑测确认失败**

Run: `npx vitest run tests/weekOrchard.test.ts -t 'outer band'`
Expected: FAIL（edge=0）

- [ ] **Step 3: 放宽周边距与兜底**

`src/records/weekOrchard.ts:52`：`WEEK_CANOPY_MARGIN = 14` → `0`。
螺旋兜底（:169-184）：`(ORCHARD_RX - 12) * s`/`(ORCHARD_RY - 12) * s` → `- 0`；`insideCanopy(blobs, x, y, 6 * s)` → `0`。

- [ ] **Step 4: 跑测确认通过**

Run: `npx vitest run tests/weekOrchard.test.ts -t 'outer band'`
Expected: PASS

- [ ] **Step 5: 写周 viewBox 微鼓守卫**

补 import：orchard 块加 `ORCHARD_CY, ORCHARD_RY`；weekOrchard 块加 `WEEK_SLOT_W`。追加：

```ts
describe('week edge-bulbing apples stay inside the 420x150 viewBox', () => {
	test.each([0, 1, 2, 3] as const)('stage %i full 12-apple day tips in bounds', (stage) => {
		const { scale, blobs } = weekCanopy(stage)
		const { pts, kFactor } = placeWeekApples(blobs, WEEK_DAY_CAP, 7, scale)
		const glyph = (k: number): number => stage <= 1 ? Math.max(k * scale, 1.12 * scale) : k * scale
		for (let day = 0; day < 7; day++) {
			for (const [x, y] of pts) {
				const depth = (y - (108 + (ORCHARD_CY - ORCHARD_GROUND_Y) * scale - ORCHARD_RY * scale)) / (2 * ORCHARD_RY * scale)
				const k = (0.72 + 0.45 * depth) * kFactor
				const tip = 12.5 * glyph(k)
				const cx = day * WEEK_SLOT_W + x
				expect(cx - tip).toBeGreaterThanOrEqual(0)
				expect(cx + tip).toBeLessThanOrEqual(420)
				expect(y - tip).toBeGreaterThanOrEqual(0)
				expect(y + tip).toBeLessThanOrEqual(150)
			}
		}
	})
})
```

（`108 + (ORCHARD_CY - ORCHARD_GROUND_Y) * scale` 即 weekCy；若测试文件已 import weekCy 等价常量则复用，否则按此式内联）

- [ ] **Step 6: 跑守卫 + 全量周测试**

Run: `npx vitest run tests/weekOrchard.test.ts`
Expected: 全 PASS（含既有 compact margin0、trunk-top）

- [ ] **Step 7: Commit**

```bash
git add src/records/weekOrchard.ts tests/weekOrchard.test.ts
git commit -m "fix(orchard): relax week canopy margin to match year edge coverage"
```

---

### Task 3: 全量验证 + 活体看一眼 + 收尾合并

**Files:**
- 无新增；验证与合并

**Interfaces:**
- Consumes: Task 1/2 的常量与测试
- Produces: 全绿 build/test、合并入 main 的分支

- [ ] **Step 1: 全量测试 + 构建**

Run: `npm test && npm run build`
Expected: 全 PASS、build 成功（CI 门禁同款）

- [ ] **Step 2: 活体看年/周满档与低密度**

用 /tmp/at-gui/cdp.mjs 工具链（若已被清理则按记忆重写最小 CDP 驱动）开 dev-vault，看年视图满档（外圈有果、无空绿边、无密鼓包）与周视图低密度各一眼；截图对比 mockup E。用完让用户以普通方式重启 Obsidian 关调试端口

- [ ] **Step 3: 收尾合并（用户级约定：自动合 main、不 push）**

主仓库工作目录：`git pull origin main` → `git merge worktree-orchard-even-coverage` → 解冲突（如有）→ 复跑 `npm test && npm run build` → ExitWorktree(remove)。不 push

- [ ] **Step 4: Commit（若合并产生 merge commit 则自带；否则无额外提交）**

确认 `git log --oneline -3` 含 Task 1/2 提交与 merge