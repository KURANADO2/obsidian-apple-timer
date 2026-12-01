# Apple Timer 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从零实现 Obsidian 插件 Apple Timer（id `apple-timer`）v1：番茄计时 + 声音提醒 + markdown 记录 + 任务锚点 + 侧边栏/状态栏 UI，达到可提交插件市场的状态

**Architecture:** 纯逻辑（计时状态机、记录格式化、任务行解析）与 Obsidian API 胶水层严格分离：纯模块零 obsidian import、vitest 单测走 TDD；API 层（写文件、声音、UI）薄封装、手动验证。main.ts 只做事件接线。所有跨模块类型集中在 `src/types.ts`，一次定死

**Tech Stack:** TypeScript 5、esbuild（单文件 main.js）、vitest、原生 DOM/SVG/CSS（无 UI 框架）、WebAudio、Obsidian API（minAppVersion 1.5.0）

**Spec:** `docs/superpowers/specs/2026-12-01-apple-timer-design.md`（已获用户批准；计划与规格冲突时以规格为准并上报）

**执行环境说明：**

1. 本计划在目录改名后执行：仓库目录应为 `obsidian-apple-timer`（git 历史里已有设计文档提交）。按用户全局约定：写代码前 EnterWorktree（此时 main 已有 HEAD），完成后合入 main，不 push
2. 需要 Node ≥ 20、npm、桌面版 Obsidian（手动验证用）
3. 手动验证步骤需要 GUI 交互：执行会话无法点击 Obsidian 界面时，把该步骤攒到任务 12 的清单里请用户配合执行，不要跳过不记

## Global Constraints

以下约束来自 spec，逐条硬性，任何任务的实现都隐含遵守：

1. 单文件 main.js（esbuild 打包）、运行时零第三方依赖、只用 Obsidian API + Web API、不使用 Node 专属模块（禁 `fs`/`path`/`child_process` 等 import），`isDesktopOnly: false`（spec §5.1）
2. 记录文件写入必须追加式（`adapter.append`），禁止全文件重写；唯一例外是任务子行插入，允许对目标笔记做一次 `modify`（spec §5.2）
3. 无遥测、无任何网络请求（spec §4.2）
4. 不修改用户任务行原文文本：只允许行尾追加 `^pomo-xxxxxx` 块引用、任务下方插入缩进子行（spec §4.3）
5. UI 文案一律英文；数据键名符号一律 🍎；块引用前缀固定 `^pomo-`；记录文件一级标题 `# Apple Timer Log ...`（英文）（spec §7、§8.4、§13.6）
6. CSS 全部基于 Obsidian 主题变量，适配明暗主题与 Minimal；自有类名前缀 `at-`（spec §5.3）
7. 时间显示与记录格式：本地时区 `YYYY-MM-DD HH:mm`；`dur` 字段为纯数字分钟；子行时长 `25m` 带 m 后缀（spec §8.4）
8. 市场描述 ≤250 字符、句号结尾、无 emoji（spec §11.4，精确文案见任务 13）

## Review Focus

spec 暗示但没有被各任务单测天然覆盖、最可能咬到真实用户的 5 类输入/故障，已逐条钉到所属任务：

1. **跨重启/关机的过期 focus**：Obsidian 关闭期间番茄到期 → 必须弹框让用户裁定 done/abandoned，不得静默丢记录、不得重复补记 → 任务 11 `resolveRestart` 三分支单测 + 任务 12 手动清单第 1 条
2. **代码块里的假任务行**：` ``` ` 围栏内的 `- [ ]` 不得触发右键菜单、不得被追加块引用 → 任务 6 `isInsideCodeFence` 单测 + 任务 7 菜单显示条件步骤
3. **记录目录缺失/写入失败**（iCloud 未同步、路径手滑填错）：目录不存在时自动创建；写入抛错必须以 Notice 浮出，不得静默丢记录 → 任务 5 fake-IO 单测（mkdir 被调用、append 抛错向上传播）
4. **标题含特殊字符**（`::`、括号、`[[`）：不得破坏记录行的 dataview 字段解析 → 任务 4 sanitize + format→parse round-trip 单测
5. **移动端 API 缺位**（无 `Notification`、AudioContext 前缀差异）：typeof 守卫、功能降级不崩溃 → 任务 8 守卫实现步骤 + 任务 13 构建产物 Node API grep 检查

---

### Task 1：脚手架与工具链

**Files:**
- Create: `package.json`、`tsconfig.json`、`esbuild.config.mjs`、`vitest.config.ts`、`.gitignore`、`LICENSE`、`manifest.json`、`versions.json`、`src/main.ts`、`src/types.ts`、`tests/smoke.test.ts`、`dev-vault/`（gitignored）

**Interfaces:**
- Consumes: 无
- Produces: `src/types.ts` 全部共享类型（下游所有任务 import）；npm scripts `build`/`dev`/`test`/`lint`；可加载的最小插件

- [ ] **步骤 1：初始化 npm 工程与工具链配置**

`package.json`：name `obsidian-apple-timer`，private，scripts：`dev`（esbuild watch）、`build`（NODE_ENV=production esbuild minify）、`test`（vitest run）、`lint`（eslint src tests）。devDependencies 参照 obsidian-sample-plugin 当前版本安装：typescript、esbuild、vitest、obsidian、builtin-modules、@types/node、eslint、@typescript-eslint/*。`tsconfig.json`：target ES2020、module ESNext、moduleResolution node、strict、isolatedModules、lib [DOM, ES2020]、skipLibCheck。`esbuild.config.mjs`：entry `src/main.ts` → `main.js`，format cjs，platform browser，external：`obsidian`、`electron` + builtin-modules 列表，production 时 minify。`.gitignore`：node_modules、main.js、*.js.map、dev-vault、data.json、dist。`LICENSE`：MIT，Copyright (c) 2026 Xinling Jing

- [ ] **步骤 2：写 manifest.json 与 versions.json**

```json
{
  "id": "apple-timer",
  "name": "Apple Timer",
  "version": "1.0.0",
  "minAppVersion": "1.5.0",
  "description": "A beautiful Pomodoro Technique timer with sound alerts, optional session titles, markdown logs, and task anchors.",
  "author": "Xinling Jing",
  "isDesktopOnly": false
}
```

`versions.json`：`{"1.0.0": "1.5.0"}`。description 已按市场规则写好（≤250 字符、句号结尾、无 emoji），不得改动措辞除非用户要求

- [ ] **步骤 3：写 src/types.ts（全部共享类型，逐字采用）**

```ts
export type Phase = 'idle' | 'focus' | 'shortBreak' | 'longBreak'

export interface Anchor {
  kind: 'task' | 'note'
  path: string          // vault 相对路径，含 .md，如 'Projects/ProjectX.md'
  blockId?: string      // 仅 kind==='task'，不含 ^ 前缀，如 'pomo-a1b2c3'
  display: string       // 任务文本或笔记名，面板展示用
}

export interface TimerSnapshot {
  phase: Phase
  running: boolean           // true=倒计时中；false 且 phase!=='idle' 表示暂停或休息待开始
  endsAtMs: number | null    // running 时的绝对结束时刻
  remainingMs: number | null // 非 running 时的剩余毫秒（休息待开始 = 完整休息时长）
  startedAtMs: number | null // 当前 focus 的开始时刻
  cycleIndex: number         // 当前周期内已完成 focus 数，0..longBreakInterval-1，长休完成后归 0
  title: string
  anchor: Anchor | null
  interruptions: number
}

export interface TimerConfig {
  focusMinutes: number
  shortBreakMinutes: number
  longBreakMinutes: number
  longBreakInterval: number
  autoStartBreak: boolean
  autoStartFocus: boolean
  author: string
}

export interface SessionRecord {
  title: string              // 可空串
  startMs: number
  endMs: number
  durationMinutes: number    // 整数分钟
  status: 'done' | 'abandoned'
  interruptions: number
  taskPath: string | null    // 任意锚点的 path；无锚点为 null
  taskBlockId: string | null // 仅任务级锚点；笔记级为 null
  author: string             // 可空串（空则不写字段）
}

export type TimerEventType =
  | 'focus-started' | 'focus-completed' | 'focus-abandoned'
  | 'break-started' | 'break-completed' | 'break-skipped'
  | 'paused' | 'resumed' | 'interruption' | 'tick'

export interface TimerEvent {
  type: TimerEventType
  snapshot: TimerSnapshot
  record?: SessionRecord     // 仅 focus-completed / focus-abandoned 携带
}

export type RestartResolution =
  | { action: 'none' }                                       // 无快照或 idle
  | { action: 'restored' }                                   // 暂停态原样恢复，或未过期 running 继续走
  | { action: 'prompt-expired-focus'; record: SessionRecord } // focus 已完整到期，待用户裁定
  | { action: 'silent-idle' }                                // 休息已过期，静默回 idle
```

- [ ] **步骤 4：写最小 src/main.ts 与冒烟测试**

`src/main.ts`：`export default class AppleTimerPlugin extends Plugin`，`onload` 里 `this.addRibbonIcon('timer', 'Apple Timer', () => {})` 占位。`tests/smoke.test.ts`：`import type { TimerSnapshot } from '../src/types'` + 一个恒真断言，验证 vitest 能解析 TS 路径

- [ ] **步骤 5：跑通构建与测试**

Run: `npm install && npm run build && npx vitest run`
Expected: 生成 main.js（cjs、external 只有 obsidian/electron/node 内建）；vitest 绿

- [ ] **步骤 6：搭 dev-vault 手动冒烟**

```bash
mkdir -p dev-vault/.obsidian/plugins
ln -s "$(pwd)" dev-vault/.obsidian/plugins/apple-timer
echo '["apple-timer"]' > dev-vault/.obsidian/community-plugins.json
```

在 Obsidian 中「打开其他仓库」选 `dev-vault` 绝对路径，确认设置→第三方插件里 Apple Timer 可启用、左侧出现 timer 丝带图标、控制台无报错（GUI 步骤，执行会话点不了就记入任务 12 清单）

- [ ] **步骤 7：Commit**

```bash
git add -A && git commit -m "chore: scaffold apple-timer plugin toolchain"
```

---

### Task 2：设置模块

**Files:**
- Create: `src/settings.ts`、`tests/settings.test.ts`
- Modify: `src/main.ts`（注册 SettingsTab、loadData/saveData）

**Interfaces:**
- Consumes: 无（不依赖 types.ts）
- Produces: `Rotation`、`Settings`、`DEFAULT_SETTINGS`、`AppleTimerSettingTab`、`listAudioFiles`；main.ts 中 `getSettings(): Settings` 与 `saveSettings(): Promise<void>` 模式（后续所有任务的设置读取都走这两个函数）

- [ ] **步骤 1：写失败测试——默认值与 spec §9 表逐项一致**

```ts
// tests/settings.test.ts
import { DEFAULT_SETTINGS } from '../src/settings'
test('defaults match spec section 9', () => {
  expect(DEFAULT_SETTINGS).toMatchObject({
    focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakInterval: 4,
    autoStartBreak: false, autoStartFocus: false,
    enableLogging: true, recordFolder: 'Pomodoro', rotation: 'monthly',
    writeTaskChildLine: true, autoBlockId: true,
    enableSound: true, sound: 'chime', volume: 70, notifyBreakEnd: true, systemNotification: false,
    showStatusBar: true, author: '',
  })
})
```

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/settings.test.ts` → FAIL（模块不存在）

- [ ] **步骤 3：实现 src/settings.ts**

```ts
export type Rotation = 'none' | 'daily' | 'monthly' | 'yearly'
export interface Settings { /* 与 DEFAULT_SETTINGS 键一一对应，类型：4 个 number 时长、2 个 boolean 自动、boolean+string+Rotation 记录、2 个 boolean 任务、boolean+string+number+boolean+boolean 声音、boolean 外观、string author */ }
export const DEFAULT_SETTINGS: Settings = { /* 步骤 1 测试里的值 */ }
export class AppleTimerSettingTab extends PluginSettingTab { /* display() 按 spec §9 分 6 组渲染 */ }
export function listAudioFiles(vault: Vault): TFile[]  // getFiles().filter 扩展名 ∈ AUDIO_EXTENSIONS（从 sound 模块 import；任务 8 前先在本文件临时定义并导出，任务 8 改为 re-export）
```

设置 UI 组件用法：时长/间隔 `addSlider`（focus 5–60 步 5；break 1–30 步 1；interval 2–8 步 1）+ `setDynamicTooltip`；轮换 `addDropdown`（none/daily/monthly/yearly → No rotation/Daily/Monthly/Yearly）；提示音 `addDropdown`（5 个内置 + listAudioFiles 的 vault 相对路径，显示文件名）+ 旁边 `addButton` 试听（试听逻辑任务 8 接线，先留空 onClick）；音量 `addSlider` 0–100；recordFolder `addText` placeholder `Pomodoro`；author `addText`。所有 onChange → 更新 this.plugin.settings → `await saveSettings()`。UI 文案英文（Global Constraint 5）

- [ ] **步骤 4：跑测试确认通过**

Run: `npx vitest run tests/settings.test.ts` → PASS

- [ ] **步骤 5：main.ts 接线设置持久化**

```ts
// main.ts 内
settings: Settings = DEFAULT_SETTINGS
async getSettings(): Promise<Settings> — onload 中：this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData())?.settings ?? {})
async saveSettings(): Promise<void> — const d = await this.loadData() ?? {}; d.settings = this.settings; await this.saveData(d)
onload: this.addSettingTab(new AppleTimerSettingTab(this.app, this))
```

注意 loadData/saveData 是整个 data.json 的读写，快照持久化（任务 11）也要共存于同一对象——统一约定：data.json 形如 `{ settings, snapshot }`，读写都走「load 整个对象、改一个键、save 回去」

- [ ] **步骤 6：手动验证 + Commit**

dev-vault 中打开设置页确认 6 组设置渲染、修改后 data.json 落盘、重启 Obsidian 设置保留。`git add -A && git commit -m "feat: settings module with spec-default values"`

---

### Task 3：计时状态机（纯逻辑，TDD）

**Files:**
- Create: `src/timer/engine.ts`、`tests/engine.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` 的 Phase/Anchor/TimerSnapshot/TimerConfig/TimerEvent/SessionRecord/RestartResolution
- Produces: `class TimerEngine`——`constructor(config: TimerConfig, now?: () => number)`；`on(cb: (e: TimerEvent) => void): () => void`；`startFocus(opts: { title?: string; anchor?: Anchor | null }): void`；`start(): void`（恢复暂停/开始待开始的休息）；`pause(): void`；`abandon(): void`；`skipBreak(): void`；`registerInterruption(): void`；`setTitle(t: string): void`；`setConfig(c: TimerConfig): void`（只影响后续阶段）；`tick(): void`（每秒由 main 调用，内部用 now() 判断到期并触发阶段完成）；`getSnapshot(): TimerSnapshot`；`static restore(snap: TimerSnapshot | null, config: TimerConfig, nowMs: number): { engine: TimerEngine; resolution: RestartResolution }`

**行为规格（测试逐条钉死）：**

1. `startFocus` 仅在 idle 有效：endsAtMs = now + focusMinutes×60000，running=true，startedAtMs=now，interruptions 清零，触发 `focus-started`
2. `pause`/`start` 互逆：pause 时 remainingMs = endsAtMs − now、running=false、触发 `paused`；start 时 endsAtMs = now + remainingMs、remainingMs=null、running=true、触发 `resumed`
3. `tick` 到期判定（running && now ≥ endsAtMs）：
   - focus 到期 → 构造 SessionRecord{ status:'done', durationMinutes=config.focusMinutes, title/anchor/interruptions 取当前值, startMs=startedAtMs, endMs=endsAtMs, taskPath=anchor?.path??null, taskBlockId=anchor?.blockId??null, author=config.author }，触发 `focus-completed`（带 record）；cycleIndex+1；进入对应休息的「待开始」态：phase = cycleIndex % longBreakInterval === 0 ? 'longBreak' : 'shortBreak'，running=false，remainingMs=休息时长×60000；记住 lastCompleted={title,anchor}；若 autoStartBreak 则立即 start() 并触发 `break-started`
   - break 到期 → 触发 `break-completed`；phase='idle'（若刚才是 longBreak 则 cycleIndex=0）；若 autoStartFocus 则自动 startFocus({ title: lastCompleted.title, anchor: lastCompleted.anchor })（spec §8.1.6 沿用规则）
4. `abandon` 仅 focus 阶段（running 或暂停）有效：构造 record（status:'abandoned'，durationMinutes = 已进行分钟向下取整，endMs=now）触发 `focus-abandoned`；phase='idle'，cycleIndex 不变（spec §8.1.3）；不更新 lastCompleted
5. `skipBreak` 仅休息阶段（待开始/running/暂停）有效：触发 `break-skipped`，phase='idle'（longBreak 则 cycleIndex=0）；若 autoStartFocus 则同 3 的自动沿用逻辑
6. `registerInterruption` 仅 focus running/暂停时 interruptions+1 并触发 `interruption`
7. `restore`：snap 为 null 或 phase idle → 新 idle 引擎 + `{action:'none'}`；running=false（暂停/休息待开始）→ 原样装载 + `{action:'restored'}`；running=true 且 endsAtMs > nowMs → 原样装载继续走 + `{action:'restored'}`；running=true 且 endsAtMs ≤ nowMs 且 phase='focus' → 构造过期 record（status 先置 'done'，endMs=endsAtMs，durationMinutes=config.focusMinutes）+ `{action:'prompt-expired-focus', record}`，引擎回 idle；phase 为休息 → `{action:'silent-idle'}`，引擎回 idle（spec §8.1.7）

- [ ] **步骤 1：按行为规格 1–7 写失败测试**

测试用假时钟：`let t = 1_700_000_000_000; const now = () => t`，推进用 `t += ms` 后 `engine.tick()`。每条行为至少一个 test；restore 三分支各一个 test；autoStartFocus 沿用标题/锚点单独一个 test（断言新快照 title/anchor 与上一个完成的相同）；事件断言用收集数组 `const events: TimerEvent[] = []; engine.on(e => events.push(e))`

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/engine.test.ts` → FAIL（模块不存在）

- [ ] **步骤 3：实现 src/timer/engine.ts**

零 obsidian import。内部状态即 TimerSnapshot 字段 + lastCompleted；所有公开方法先校验阶段合法性（非法调用静默 no-op，不抛错）；每次状态变更后统一 `emit(type, record?)`（快照深拷贝进事件）。record 构造抽私有方法 `buildRecord(status, endMs, durationMinutes)`

- [ ] **步骤 4：跑测试确认通过**

Run: `npx vitest run tests/engine.test.ts` → PASS（全绿）

- [ ] **步骤 5：Commit**

```bash
git add src/timer tests/engine.test.ts && git commit -m "feat: pure timer state machine with cycle, auto-start inheritance and restart resolution"
```

---

### Task 4：时间与记录格式化（纯逻辑，TDD）

**Files:**
- Create: `src/format/time.ts`、`src/records/format.ts`、`src/records/stats.ts`、`tests/time.test.ts`、`tests/recordFormat.test.ts`、`tests/stats.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` 的 SessionRecord；`src/settings.ts` 的 Rotation
- Produces:
  - `src/format/time.ts`: `formatDateTime(ms: number): string`（本地 `YYYY-MM-DD HH:mm`）、`formatClock(ms: number): string`（`MM:SS`，超 60 分钟为 `M:SS` 不截断）、`dayKey(ms: number): string`（本地 `YYYY-MM-DD`）
  - `src/records/format.ts`: `rotationFilePath(folder: string, rotation: Rotation, dateMs: number): string`、`fileHeaderLine(rotation: Rotation, dateMs: number): string`、`formatRecordLine(r: SessionRecord): string`、`formatTaskChildLine(r: SessionRecord): string`、`parseRecordLines(content: string): SessionRecord[]`、`sanitizeTitle(t: string): string`、`taskLink(path: string, blockId: string | null): string`（`Projects/X.md` → `Projects/X`；块非空 → `Projects/X#^pomo-xxx`）
  - `src/records/stats.ts`: `todayStats(records: SessionRecord[], nowMs: number): { count: number; minutes: number }`

**精确格式规格：**

1. `rotationFilePath('Pomodoro','monthly',D)` → `Pomodoro/2026-12.md`；daily → `Pomodoro/2026-12-01.md`；yearly → `Pomodoro/2026.md`；none → `Pomodoro/pomodoro-log.md`（日期取 dateMs 本地时区）
2. `fileHeaderLine` → `# Apple Timer Log 2026-12` / `... 2026-12-01` / `... 2026` / `# Apple Timer Log`（none）
3. `formatRecordLine` 模板（字段顺序固定，可选字段按条件省略）：
   `- 🍎{标题非空则 ' '+标题} (start:: {formatDateTime(startMs)})(end:: {formatDateTime(endMs)})(dur:: {durationMinutes})(status:: {status}){interruptions>0 ? '(interruptions:: N)' : ''}{taskPath ? '(task:: [[{链接}]]' + ')' : ''}{author ? '(author:: X)' : ''}`
   链接规则：经 `taskLink(taskPath, taskBlockId)` 生成（去 `.md` 后缀；块非空则 `路径#^块id`，否则裸路径，spec §8.4 字段规则 5）
4. `sanitizeTitle`：`::` 替换为 `: `（防 dataview 误认字段），首尾 trim；formatRecordLine 内部对 title 调用（Review Focus 4）
5. `formatTaskChildLine` → `\t- [🍎:: {durationMinutes}m] (from:: {start}) - (to:: {end})`（tab 缩进开头）
6. `parseRecordLines`：逐行正则匹配 `- 🍎` 开头的记录行，提取全部字段还原 SessionRecord（时间用 `YYYY-MM-DD HH:mm` 本地解析回 ms）；不匹配的行跳过；含可选字段缺失的还原为 0/null/空串。要求 formatRecordLine 输出 → parseRecordLines round-trip 等价（durationMinutes/status/interruptions/taskPath/taskBlockId/author/标题文本精确一致，startMs/endMs 精确到分钟）
7. `todayStats`：只统计 `status==='done'` 且 `dayKey(startMs)===dayKey(nowMs)` 的记录，count 计数、minutes 求和 durationMinutes

- [ ] **步骤 1：按规格 1–7 写失败测试**

固定时间戳造数据（如 `new Date(2026,11,1,10,0).getTime()`），round-trip 测试覆盖：无标题、有标题、标题含 `::` 与括号、任务级锚点、笔记级锚点、interruptions=3、author 空/非空、abandoned

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/time.test.ts tests/recordFormat.test.ts tests/stats.test.ts` → FAIL

- [ ] **步骤 3：实现三个模块**

时间格式化手写 Date 运算（不引 moment，保纯逻辑可测）；parseRecordLines 用单一主正则 + 可选字段逐个探测

- [ ] **步骤 4：跑测试确认通过**

Run: 同上 → PASS

- [ ] **步骤 5：Commit**

```bash
git add src/format src/records tests/time.test.ts tests/recordFormat.test.ts tests/stats.test.ts && git commit -m "feat: rotation paths, dataview record line formatting and parsing, today stats"
```

---

### Task 5：记录写入 RecordStore（Obsidian API 层）

**Files:**
- Create: `src/records/store.ts`、`tests/store.test.ts`

**Interfaces:**
- Consumes: 任务 2 `Settings`；任务 4 `rotationFilePath`/`fileHeaderLine`/`formatRecordLine`/`formatTaskChildLine`
- Produces:

```ts
export interface VaultIO {           // 可注入 fake 测试；生产包装 obsidian Vault/DataAdapter
  exists(path: string): Promise<boolean>
  mkdir(path: string): Promise<void>
  append(path: string, text: string): Promise<void>
  read(path: string): Promise<string | null>          // null = 不存在
  modify(path: string, fn: (content: string) => string): Promise<boolean>  // false = 文件不存在
}
export function obsidianVaultIO(vault: Vault): VaultIO
export class RecordStore {
  constructor(io: VaultIO, getSettings: () => Settings)
  write(r: SessionRecord): Promise<void>              // 按 r.startMs 归档文件；enableLogging=false 时跳过记录文件但仍按开关写任务子行
  insertTaskChildLine(taskPath: string, blockId: string, childLine: string): Promise<boolean>
  readToday(nowMs: number): Promise<string>           // 今日记录文件内容，不存在返回 ''
}
```

**行为规格：**

1. `write`：记录文件路径 = `rotationFilePath(settings.recordFolder, settings.rotation, r.startMs)`（按番茄开始时刻归档，跨午夜属于开始那天）；目录不存在 → `mkdir`（Review Focus 3）；文件不存在 → 先 append `fileHeaderLine(...) + '\n\n'`；然后 append `formatRecordLine(r) + '\n'`
2. `write` 的子行部分：`settings.writeTaskChildLine && r.taskPath && r.taskBlockId && r.status === 'done'` 时调用 `insertTaskChildLine`（abandoned 不写子行，spec §8.5.5）
3. `insertTaskChildLine`：`modify(taskPath, content => ...)` —— 找到以 `^${blockId}` 结尾的行（正则 `new RegExp('^(.*\\^' + blockId + ')\\s*$', 'm')`），在其后插入 `'\n' + childLine`；找不到块引用行则原样返回并整体返回 false（不抛错）
4. 任何 IO 抛错不在 store 内吞掉：向上传播，由调用方（main 接线）catch 后 `new Notice('Apple Timer: failed to save record — ' + message)`（Review Focus 3）

- [ ] **步骤 1：写失败测试（fake VaultIO：内存 Map 记录 exists/mkdir/append/read/modify 调用与内容）**

覆盖：新目录新文件（mkdir + header + 记录行顺序）、已有文件纯追加（不再写 header）、enableLogging=false 跳过记录文件、done+任务锚点写子行、abandoned 不写子行、insertTaskChildLine 命中/未命中块引用、append 抛错时 write 的 Promise reject

- [ ] **步骤 2：跑测试确认失败** → Run: `npx vitest run tests/store.test.ts` → FAIL

- [ ] **步骤 3：实现 store.ts**

`obsidianVaultIO`：exists→adapter.exists；mkdir→adapter.mkdir；append→adapter.append；read→exists 后 adapter.read 否则 null；modify→getAbstractFileByPath 为 TFile 时 read+fn+vault.modify 返回 true，否则 false

- [ ] **步骤 4：跑测试确认通过** → PASS

- [ ] **步骤 5：dataview 实测（spec §8.4 字段规则 6，Review Focus 4 的实地验证）**

dev-vault 装 dataview（从用户 vault `/Users/jing/Library/Mobile Documents/iCloud~md~obsidian/Documents/Note/.obsidian/plugins/dataview` 整目录复制到 `dev-vault/.obsidian/plugins/`，在 dev-vault 设置里启用）。手写一条含冒号时间的记录行进任意笔记：`- 🍎 测试 (start:: 2026-12-01 10:00)(end:: 2026-12-01 10:25)(dur:: 25)(status:: done)`，再加一个 dataview 代码块查询 `TASK` 或 `dv.pages().file.lists.where(i => i.start)` 验证 start 被解析为 datetime。解析失败 → 按 spec 备选格式改 formatRecordLine 并回改任务 4 测试（此变更要在完成报告里显式说明）

- [ ] **步骤 6：Commit**

```bash
git add src/records tests/store.test.ts && git commit -m "feat: record store with append-only writes and task child line insertion"
```

---

### Task 6：任务行解析（纯逻辑，TDD）

**Files:**
- Create: `src/anchor/taskLine.ts`、`tests/taskLine.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:

```ts
export interface ParsedTaskLine { indent: string; bullet: string; checked: boolean; text: string; blockId: string | null }
export function parseTaskLine(line: string): ParsedTaskLine | null
export function isInsideCodeFence(linesBefore: string[]): boolean
export function newBlockId(rng?: () => number): string        // 'pomo-' + 6 位 [a-z0-9]
export function ensureBlockId(line: string, genId: () => string): { line: string; blockId: string; changed: boolean }
```

**行为规格：**

1. `parseTaskLine` 正则：`/^(\s*)([-*+])\s+\[([ xX])\]\s+(.*?)(?:\s+\^([a-zA-Z0-9-]+))?\s*$/`；不匹配返回 null；text 不含块引用；checked = 括号内非空格
2. 已有块引用的行：blockId 提取、changed=false、ensureBlockId 原样返回
3. `ensureBlockId` 无块引用时：行尾（去掉尾随空格后）追加 ` ^${genId()}`，changed=true
4. `isInsideCodeFence`：统计 linesBefore 中匹配 `/^\s*(```|~~~)/` 的行数，奇数 → true（Review Focus 2）
5. `newBlockId`：charset `abcdefghijklmnopqrstuvwxyz0123456789`，6 位，rng 可注入（测试用固定序列）

- [ ] **步骤 1：写失败测试**

覆盖：标准行、缩进行、`*`/`+` 项目符号、`[X]` 大写、已勾选、带已有 `^pomo-abc123`、带其他块引用 `^custom-id`、尾随空格、非任务行（普通列表/标题/无内容 checkbox `- []`）返回 null、围栏奇偶、newBlockId 固定 rng 输出确定

- [ ] **步骤 2：跑测试确认失败** → Run: `npx vitest run tests/taskLine.test.ts` → FAIL
- [ ] **步骤 3：实现 taskLine.ts**（零依赖纯函数）
- [ ] **步骤 4：跑测试确认通过** → PASS
- [ ] **步骤 5：Commit**

```bash
git add src/anchor tests/taskLine.test.ts && git commit -m "feat: task line parsing, code fence detection and block id helpers"
```

---

### Task 7：锚点编辑操作 + 右键菜单 + 任务级命令

**Files:**
- Create: `src/anchor/editor.ts`
- Modify: `src/main.ts`（editor-menu 监听、命令、引擎实例化接线的前半部分）

**Interfaces:**
- Consumes: 任务 3 `TimerEngine`；任务 6 全部；任务 2 `getSettings`
- Produces:

```ts
// src/anchor/editor.ts
export function getTaskContextAtCursor(editor: Editor): { lineNo: number; parsed: ParsedTaskLine; inCodeFence: boolean } | null
export function anchorFromTask(path: string, parsed: ParsedTaskLine, blockId: string | null): Anchor
export function anchorFromActiveFile(app: App): Anchor | null     // 活动 markdown 文件 → note 锚点，display 为文件名（无 .md）
export function appendBlockIdViaVault(vault: Vault, path: string, lineNo: number, blockId: string): Promise<boolean>  // 面板任务选择器用（文件可能没开编辑器）
```

**行为规格：**

1. `getTaskContextAtCursor`：cursor('from').line 取行文本 → parseTaskLine；inCodeFence = isInsideCodeFence(该行之前的所有行)；parse 失败返回 null
2. editor-menu 监听：`this.registerEvent(this.workspace.on('editor-menu', (menu, editor) => {...}))`——仅当 getTaskContextAtCursor 非 null 且 **!inCodeFence**（Review Focus 2）时 `menu.addItem`，文案 `🍎 Start a pomodoro for this task`
3. 菜单点击逻辑：`sound.unlock()`（借用户手势解锁 AudioContext）；若 parsed.blockId 为 null 且 settings.autoBlockId → `newBlockId()` + `editor.setLine(lineNo, ensureBlockId(...).line)`；`engine.startFocus({ anchor: anchorFromTask(当前文件路径, parsed, blockId) })`；打开面板（复用任务 9 的 activateTimerView，此时可先留 TODO 注释，任务 9 补上）
4. 命令 `apple-timer-start-task`（name: `Start a pomodoro for the current task`）：对活动编辑器执行与菜单点击相同逻辑；无任务上下文时 Notice 提示
5. 当前文件路径获取：`workspace.getActiveFile()?.path`

- [ ] **步骤 1：main.ts 建引擎与设置映射**

`onload` 中：`this.engine = new TimerEngine(settingsToTimerConfig(this.settings))`；写 `settingsToTimerConfig(s: Settings): TimerConfig` 纯映射函数；设置页 onChange 后同步 `engine.setConfig`

- [ ] **步骤 2：实现 editor.ts 四个函数 + editor-menu 监听 + 命令注册**

- [ ] **步骤 3：手动验证（dev-vault，GUI）**

准备笔记：普通任务、缩进任务、代码块内假任务、带已有块引用的任务。验证：任务行右键出现菜单项且开始后行尾多了 `^pomo-xxxxxx`、代码块内右键**没有**菜单项、已有块引用不重复追加、命令面板可触发。GUI 步骤执行不了就记入任务 12 清单

- [ ] **步骤 4：Commit**

```bash
git add src/anchor src/main.ts && git commit -m "feat: editor context menu and command to start anchored pomodoro from task line"
```

---

### Task 8：声音引擎

**Files:**
- Create: `src/sound/sound.ts`
- Modify: `src/main.ts`（实例化 SoundPlayer）、`src/settings.ts`（试听按钮接 SoundPlayer.preview；AUDIO_EXTENSIONS 移到 sound.ts 并由 settings re-import）

**Interfaces:**
- Consumes: 任务 2 Settings
- Produces:

```ts
export type BuiltinSoundId = 'chime' | 'bell' | 'marimba' | 'digital' | 'soft'
export const BUILTIN_SOUNDS: { id: BuiltinSoundId; label: string }[]   // 标签 'Chime'|'Bell'|'Marimba'|'Digital'|'Soft'
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'webm']
export function listAudioFiles(vault: Vault): TFile[]
export class SoundPlayer {
  constructor(private app: App)
  unlock(): void                                        // 幂等；用户手势中调用；创建/resume AudioContext（含 webkitAudioContext 回退）
  playBuiltin(id: BuiltinSoundId, volumePct: number): Promise<void>
  playFile(path: string, volumePct: number): Promise<void>   // adapter.readBinary → decodeAudioData → BufferSource
  playSettingSound(s: Settings): Promise<void>          // s.enableSound=false 直接返回；s.sound ∈ BuiltinSoundId ? playBuiltin : playFile
  preview(s: Settings): Promise<void>                   // = playSettingSound 但不看 enableSound
}
```

**行为规格：**

1. 5 种内置音用 OscillatorNode + GainNode 包络合成，时长 0.5–2 秒、可区分、不刺耳（具体波形参数实现者定，spec §13.1）；音量 = volumePct/100 × GainNode
2. 守卫（Review Focus 5）：AudioContext 与 webkitAudioContext 都不存在 → 所有 play 静默 no-op 不抛错；`unlock` 在 context 已 running 时 no-op
3. `playFile` 失败（文件被删/格式不支持）→ console.warn + 不抛到调用方
4. 系统通知（spec §8.6.4）：`src/sound/sound.ts` 内 `export function notifySystem(title: string, body: string): void`——`typeof Notification === 'undefined'` 直接返回；permission 为 'granted' 才 new Notification；设置页 systemNotification 打开时请求权限（`Notification.requestPermission()`，typeof 守卫）

- [ ] **步骤 1：实现 sound.ts**（本任务无可单测的纯逻辑，跳过 TDD；AudioContext 在 vitest node 环境不可用，不做单测）
- [ ] **步骤 2：接线**：main.ts `this.sound = new SoundPlayer(this.app)`；settings.ts 试听按钮 `onClick: () => this.plugin.sound.preview(this.plugin.settings)`
- [ ] **步骤 3：手动验证（GUI）**：设置页逐个试听 5 种内置音、音量滑块生效、放一个 mp3 进 dev-vault 后下拉可选并可播、试听按钮在没开提示音总开关时也能响
- [ ] **步骤 4：Commit**

```bash
git add src/sound src/main.ts src/settings.ts && git commit -m "feat: webaudio sound engine with builtin synths, vault file playback and system notification guard"
```

---

### Task 9：侧边栏面板 UI

**Files:**
- Create: `src/ui/timerView.ts`、`src/ui/taskPicker.ts`、`styles.css`
- Modify: `src/main.ts`（registerView、ribbon 点击、面板相关命令、补上任务 7 的 activateTimerView TODO）

**Interfaces:**
- Consumes: 任务 3 TimerEngine；任务 4 formatClock；任务 6 parseTaskLine/isInsideCodeFence；任务 7 anchor 函数；任务 8 SoundPlayer
- Produces:

```ts
export const VIEW_TYPE = 'apple-timer-view'
export interface TimerViewCtx {
  engine: TimerEngine
  sound: SoundPlayer
  getSettings: () => Settings
  getTodayStats: () => { count: number; minutes: number }
  pickTaskAnchor(): Promise<Anchor | null>
  getActiveFileAnchor(): Anchor | null
}
export class TimerView extends ItemView { constructor(leaf: WorkspaceLeaf, private ctx: TimerViewCtx) }
export async function activateTimerView(app: App): Promise<void>   // 已开则聚焦，未开则 getRightLeaf(false) 打开
export class TaskSuggestModal extends FuzzySuggestModal<{ lineNo: number; parsed: ParsedTaskLine }> // 活动 MarkdownView 的 checkbox 行（跳过代码围栏内），getItemText = parsed.text
```

**行为规格（对照 spec §8.2 自上而下）：**

1. 环形进度：SVG circle r=54，`stroke-dasharray = 2πr`，dashoffset 按 remaining/total；总时长取当前阶段配置值（focus 用 focusMinutes，休息用对应值）；中心 `formatClock(剩余)`，暂停/待开始态加 `.at-dimmed` 类
2. 阶段标签英文：`Focus` / `Short break` / `Long break` / `Ready`（idle），环与标签颜色：focus 用 `--at-focus`（默认 `#e35d6a` 番茄红系），break 用 `--at-break`（绿色系），CSS 变量定义在 styles.css 并回退 Obsidian 变量；暗色主题下用 `body.theme-dark` 微调亮度
3. 锚点摘要：有锚点显示 display 文本（CSS 截断）+ 点击跳转（`workspace.openLinkText` 或 getLeaf().openFile 定位到块）；无锚点显示活动笔记名或 `No anchor`；**running 期间锚点区的更换入口（任务选择器）禁用置灰，只显示与跳转**（spec §8.5.4：番茄进行中锚点不可更换）
4. 标题输入框：`placeholder="What are you working on? (optional)"`；focus 进行中可改（onChange → engine.setTitle）；非 idle 且非 focus 时禁用
5. 按钮行（英文文案）：idle → `Start`（调 startFocus，title 取输入框，anchor 取 getActiveFileAnchor()）；running → `Pause`；暂停/休息待开始 → `Resume`/`Start break`（都调 engine.start()）；focus 中另有 `Abandon` 与 `Interrupted +1`；break 中另有 `Skip break`。开始类按钮点击时先 `sound.unlock()`
6. 苹果串：4 格圆点（longBreakInterval 实际值），cycleIndex 决定实心数；当前 running focus 的那格脉冲动画；长休后归零
7. 今日小结：`{count} done · {minutes} min today`，数据来自 ctx.getTodayStats()；本任务接线时 main 先返回内存统计对象（初值 `{count:0, minutes:0}`），事件增量与启动基线加载在任务 11 落地——面板此时显示 0 属预期，不是 bug
8. 视图生命周期：`getViewType()` 返回 VIEW_TYPE；onOpen 构建 DOM 并订阅 engine.on（存储退订函数，onClose 调用）；刷新走「引擎事件 + 每秒 tick」双触发，render() 全量重绘（面板小，无需 diff）
9. `TaskSuggestModal`：活动视图非 MarkdownView 时 Notice `Open a note first` 并返回 null；选中任务后若需块引用且设置开启 → 用该 view 的 editor（文件已打开）执行 ensureBlockId + setLine，返回 anchorFromTask
10. main.ts：`registerView(VIEW_TYPE, leaf => new TimerView(leaf, ctx))`；ribbon 点击 → activateTimerView；命令 `apple-timer-open-panel`（`Open timer panel`）、`apple-timer-toggle`（`Start or pause`：idle → startFocus（无标题 + 活动笔记锚点）；running → pause；否则 start）、`apple-timer-abandon`（`Abandon current session`）、`apple-timer-skip-break`（`Skip break`）
11. styles.css：全部类名 `at-` 前缀；布局在 300px 宽侧栏与手机宽度下不破（flex + max-width）；只用 Obsidian CSS 变量（--background-secondary、--text-normal、--interactive-accent 等）+ 两个自有变量 --at-focus/--at-break（Global Constraint 6）

- [ ] **步骤 1：实现 timerView.ts + taskPicker.ts + styles.css + main.ts 接线**（UI 无单测；render 逻辑里可抽出的纯函数——环 dashoffset 计算、苹果串格数——抽成导出纯函数并各配 2–3 个断言放入 `tests/viewHelpers.test.ts`，TDD 先行）
- [ ] **步骤 2：跑单测** → Run: `npx vitest run tests/viewHelpers.test.ts` → PASS
- [ ] **步骤 3：手动验证（GUI）**：面板打开/聚焦、开始→环走动→暂停→恢复、标题输入与修改、锚点显示与跳转、任务选择器（含代码块内任务不出现在列表）、四个命令、明暗主题切换、300px 窄栏不破版
- [ ] **步骤 4：Commit**

```bash
git add src/ui styles.css src/main.ts tests/viewHelpers.test.ts && git commit -m "feat: sidebar timer panel with ring progress, task picker and commands"
```

---

### Task 10：状态栏

**Files:**
- Create: `src/ui/statusBar.ts`
- Modify: `src/main.ts`（实例化 + 每秒更新 + 设置联动）

**Interfaces:**
- Consumes: 任务 3 TimerEngine（getSnapshot）；任务 4 formatClock；任务 2 Settings.showStatusBar
- Produces: `export class StatusBarDisplay { constructor(el: HTMLElement, private engine: TimerEngine); update(): void; setVisible(v: boolean): void }`

**行为规格：**

1. focus 阶段（running/暂停）→ `🍎 MM:SS`；休息阶段 → `🍏 MM:SS`；idle → `🍎`（待命）；暂停时文本加 `.at-dimmed`
2. 点击 → activateTimerView
3. showStatusBar 设置切换即时生效（setVisible）；main 每秒 tick 后调用 update()

- [ ] **步骤 1：实现 + 接线**（main：`new StatusBarDisplay(this.addStatusBarItem(), this.engine)`）
- [ ] **步骤 2：手动验证（GUI）**：三种状态显示、点击开面板、设置开关即时隐藏/显示
- [ ] **步骤 3：Commit**

```bash
git add src/ui/statusBar.ts src/main.ts && git commit -m "feat: status bar mini timer"
```

---

### Task 11：持久化与重启恢复

**Files:**
- Create: `src/ui/restartModal.ts`、`tests/restore.test.ts`
- Modify: `src/main.ts`（快照存取、启动恢复流程、引擎事件→写记录/声音/通知的完整接线）

**Interfaces:**
- Consumes: 任务 3 `TimerEngine.restore`/`getSnapshot`/`on`；任务 4 格式化；任务 5 RecordStore；任务 8 SoundPlayer/notifySystem；任务 9/10 UI 刷新入口
- Produces:

```ts
// src/ui/restartModal.ts
export class ExpiredSessionModal extends Modal {
  constructor(app: App, record: SessionRecord, private onResolve: (status: 'done' | 'abandoned') => void)
}
// main.ts 内
export function shouldNotifySystem(type: TimerEventType, s: Settings): boolean  // 纯函数可测：focus-completed → s.systemNotification；break-completed → s.systemNotification && s.notifyBreakEnd
```

**行为规格：**

1. data.json 形状 `{ settings, snapshot }`；引擎每个事件后 + tick 中每秒（节流 ≥2s）saveData 快照；phase 回 idle 且无残留时 snapshot 存 null
2. 启动流程：loadData → `TimerEngine.restore(snapshot, config, Date.now())` → 按 resolution：`none/restored` → 引擎直接用；`prompt-expired-focus` → ExpiredSessionModal（英文文案：标题 `Unfinished pomodoro found`，正文含 start/end 时间与标题：`A focus session ({title or 'untitled'}) ran from {start} to {end} while Obsidian was closed. Did you complete it?`，按钮 `Completed` / `Abandoned`；onClose 未选 → 按 abandoned）→ 用户裁定后 `record.status = 选择` → `store.write(record)` → 引擎 idle；`silent-idle` → 引擎 idle、快照清空
3. 引擎事件接线（main）：
   - `focus-completed` / `focus-abandoned` → `store.write(record).catch(e => new Notice('Apple Timer: failed to save record — ' + e.message))`；今日统计内存 +1（仅 done）
   - `focus-completed` → enableSound 时 `sound.playSettingSound(settings)`；shouldNotifySystem → notifySystem('Apple Timer', 'Focus session completed')
   - `break-completed` / `break-skipped` → notifyBreakEnd && enableSound 时播声；通知同理
   - 所有事件 → 面板与状态栏刷新（view.requestRender?.() / statusBar.update()）
4. 今日统计基线：启动时 `store.readToday(now)` → `parseRecordLines` → `todayStats` 作为内存初值；内存记 `statsDay = dayKey(now)`，getTodayStats 发现 dayKey 变了就重新走基线加载（跨日归零）
5. `restore` 逻辑单测已在任务 3 覆盖引擎侧；本任务补 main 侧纯函数 `shouldNotifySystem` 的小测试 + 启动裁定流程的集成单测：把「resolution → 写记录状态」抽成可注入依赖的纯编排函数 `handleRestart(resolution, deps): Promise<void>`（deps = { write, showModal }），fake 依赖断言三分支行为

- [ ] **步骤 1：写失败测试**（`tests/restore.test.ts`：handleRestart 三分支——prompt 且用户选 done → write(status done)；选 abandoned → write(status abandoned)；silent-idle → 不 write；shouldNotifySystem 四组断言）
- [ ] **步骤 2：跑测试确认失败** → FAIL
- [ ] **步骤 3：实现 restartModal.ts + main.ts 持久化/恢复/事件接线 + handleRestart**
- [ ] **步骤 4：跑测试确认通过** → PASS（含全量回归 `npx vitest run`）
- [ ] **步骤 5：手动验证（GUI）**：开始番茄 → 完全退出 Obsidian → 2 分钟后重开（把专注时长临时调 1 分钟）→ 弹框出现、选 Completed 后记录文件出现 done 行；再来一次选 Abandoned → abandoned 行；休息中退出重开 → 静默 idle 无弹框
- [ ] **步骤 6：Commit**

```bash
git add src/ui/restartModal.ts src/main.ts tests/restore.test.ts && git commit -m "feat: snapshot persistence, restart resolution modal and full event wiring"
```

---

### Task 12：端到端集成验证

**Files:**
- Modify: 无新功能；发现的 bug 就地修复（修复须补对应单测再改代码）

**Interfaces:**
- Consumes: 全部前序任务
- Produces: 通过完整手动清单的可发布候选版本

- [ ] **步骤 1：全量单测 + 构建**

Run: `npx vitest run && npm run build` → 全绿、main.js 生成

- [ ] **步骤 2：dev-vault 手动清单（GUI，逐项打勾；执行会话点不了的项请用户配合并记录结果）**

1. 调短时长（focus 1 分钟）跑完整周期 ×4 → 第 4 个后进长休息；记录文件按月命名、H1 正确、4 条 done 行字段完整（Review Focus 1 的活体验证）
2. 右键任务开始 → 任务行尾追加 ^pomo-、完成后任务下出现 `[🍎:: 1m]` 子行、记录行 task 字段链接在阅读视图可点击跳转
3. 无标题 + 笔记锚点开始 → 记录行 🍎 后直接接字段、task 字段为笔记链接
4. 标题输入 `测试:: (特殊) [[字符]]` → 记录行 `::` 被净化、dataview 查询仍能解析 start 字段（Review Focus 4）
5. 代码块内假任务无右键菜单项（Review Focus 2）
6. focus 中点 Interrupted +1 两次 → 记录 interruptions:: 2；abandon → abandoned 行、无子行、周期计数不变
7. 暂停后重启 Obsidian → 恢复暂停态剩余时间正确
8. 设置：关记录 → 不写文件；关子行 → 只写记录文件；关状态栏 → 消失；轮换改 daily → 新文件名按日；author 填名字 → 记录行出现 author 字段
9. 声音：两种内置音可闻、音量生效、休息结束提醒开关生效、系统通知（桌面）出现
10. 自动开始两个开关：开 autoStartBreak → focus 完自动进休息倒计时；开 autoStartFocus → 休息完自动开始新 focus 且标题/锚点沿用上一个
11. 记录目录填一个不存在的路径 → 自动创建；把路径改成非法值（如以 / 开头）→ Notice 报错不崩溃（Review Focus 3）
12. 明暗主题 + 窄侧栏（300px）下面板不破版
13. 今日小结数字与记录文件行数一致；跨日后归零

- [ ] **步骤 3：清单全过后 Commit**

```bash
git add -A && git commit -m "test: end-to-end manual verification pass, fixes included"
```

---

### Task 13：发布准备

**Files:**
- Create: `README.md`、`.github/workflows/release.yml`、`.eslintrc`（或 eslint.config.js）
- Modify: `package.json`（lint script 落地）

**Interfaces:**
- Consumes: 全部
- Produces: 可提 PR 到 obsidianmd/obsidian-releases 的仓库状态

- [ ] **步骤 1：README.md（英文为主，可附中文简介节）**

必含章节：Features / Installation / Usage（右键任务、面板、命令表）/ **Data format**（记录行与子行格式说明 + 一段可复制的 dataviewjs 统计代码，🍎 键名版，功能对标 eatgrass gist：按任务汇总番茄数——spec §11.4 硬性要求）/ Settings 一览 / **Disclaimer**：`Apple Timer is an independent open-source plugin playing on the pomodoro (tomato) metaphor. It is not affiliated with, endorsed by, or related to Apple Inc.`（spec §11.7 缓解措施）

- [ ] **步骤 2：GitHub Actions release 工作流**

`.github/workflows/release.yml`：on push tag `v*` → npm ci → npm run build → npm test → 创建 GitHub Release 上传 `main.js`、`manifest.json`、`styles.css`（tag 去掉 v 前缀须与 manifest version 一致，工作流里校验）

- [ ] **步骤 3：ESLint 配置 + 全仓 lint**

参照 obsidian-sample-plugin 的 eslint 配置（@typescript-eslint、no-unused-vars 等）；`npm run lint` 零 error

- [ ] **步骤 4：合规自查（Global Constraints 复验，Review Focus 5）**

```bash
npm run build
grep -nE "require\(|from '(fs|path|child_process|http|https|net|os|electron)'" src -r   # 期望：无输出
grep -c "obsidian" main.js   # 期望 ≥1（external 生效）
node -e "const m=require('./manifest.json'); if(m.description.length>250 || !m.description.endsWith('.') || m.id!=='apple-timer') throw new Error('manifest non-compliant')"
```

三条全过 → 构建产物合规

- [ ] **步骤 5：打 tag（不 push，等用户指令）**

```bash
git add -A && git commit -m "chore: release preparation — README, CI workflow, lint, compliance checks"
git tag v1.0.0
```

push 与提 PR 到 obsidian-releases 属于外发动作，留给用户明确指令后执行（用户全局规则：永不自动 push）

---

## 里程碑划分（供执行会话分批）

- M1 = 任务 1–6（工具链 + 全部纯逻辑，单测全绿，无 GUI 依赖）
- M2 = 任务 7–11（Obsidian 集成，GUI 验证开始密集）
- M3 = 任务 12–13（端到端 + 发布准备）

每个里程碑结束跑一次全量 `npx vitest run && npm run build` 再提交
