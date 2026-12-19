# 设置页声明式迁移实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 781 行命令式设置页迁到 Obsidian 1.13.0+ 声明式 API（32 control＋6 render 兜底），删除 display()，设置搜索可命中，版本抬 1.16.0/1.13.0

**Architecture:** key↔settings 映射抽零 obsidian import 纯函数模块（TDD）；tab 覆写 getControlValue/setControlValue 读写 host.settings，保存仍走 host.saveSettings() 即时生效链路；复杂行（Alert sound/Room token/成员行/空态/配对/Restore）用 render(setting, group) 原样保留命令式代码；6 处 display() 全换 update()

**Tech Stack:** TypeScript、Obsidian API（SettingDefinition* 类型族）、vitest（obsidian 别名到 tests/obsidian-stub.ts）、esbuild

**Spec:** `docs/superpowers/specs/2026-12-19-settings-declarative-design.md`（实施者必读，含 46 项审计表与逐项特殊处理）

## Global Constraints

- minAppVersion 钉死 **1.13.0**；version 三处同步 **1.16.0**；versions.json 补 `"1.16.0": "1.13.0"`，**旧条目逐字节不动**
- 用户可见字符串禁 pomodoro；新内部标识符避开 pomo/pomodoro
- 命令 ID 不动；**设置项 name/desc 文案一字不改**（零改动 → 三语 README 不动）
- `.npmrc` legacy-peer-deps=true 与 vitest.config.ts env.TZ='Asia/Shanghai' 不删
- 记录行格式对外契约不触碰；纯逻辑模块零 obsidian import
- 文件边界：src/settings.ts、src/settings/（新）、src/main.ts（仅接口需要时）、manifest.json、package.json、versions.json、tests/、styles.css（如需）、docs/superpowers/；dev-vault 符号链接只临时重指、验完还原
- 测试基线 1121+3 只增不减；门禁 `npm test` → `TZ=UTC npm test` → `npm run build` → `npm run lint` 0 error/0 warning
- 不 push、不打 tag；合并入本地 main 即止
- 全部 7 个 slider `displayFormat: () => ''`（1.13.0 上失效为已接受的纯观感差异，spec §5.1）
- 配对行/空态行 `name: ''`；配对行带 aliases（spec §5.2）

## Review Focus

1. **真实框架行为与 stub 假设的落差**：render 是否预置 name/desc、update() 重渲染是否吞点击、group 包裹层是否破坏窄栏换行——stub 测不出，Task 6 GUI 实证兜底（spec §9.1/9.8）
2. **设置搜索命中与索引刷新**：control 行、render 行、aliases、update() 后新增成员能否被搜到——Task 6 GUI 实证（spec §9.6），不命中配对行则记录已知限制
3. **legacy data.json**：soundRepeat/soundGapSec 缺失或越界、sound 悬空选择、secondsMode 残留值——Task 1 钳制测试＋Task 3 悬空选择测试钉住
4. **即时生效链路不被声明式框架短路**：每次 setControlValue 必须走 host.saveSettings()（invalidateAll/markDirty/setConfig/presence hot-restart/refreshUI）——Task 3 spy 测试＋Task 6 GUI 第 7 项
5. **DEFAULT_SETTINGS 污染**：writeControlValue 只写标量、绝不触碰四个 Record 字段；成员 opt-in 的 delete 语义——Task 1 引用不变测试＋Task 4 成员 onChange 测试

---

### Task 1: 纯映射模块 controlValues

**Files:**
- Create: `src/settings/controlValues.ts`
- Create: `tests/settingsControls.test.ts`
- Modify: `src/settings.ts`（sliderToMinutes/minutesToSlider 移入新模块，原位 re-export，沿用 durationSliderSpec 的既有迁移模式）

**Interfaces:**
- Consumes: `clampRepeat/clampGap`（src/sound/schedule.ts，纯）；`Settings/Rotation/PanelCycleStyle` 类型（src/settings.ts，**import type**，无运行时依赖）；`TaskAppleStyle` 类型（src/records/badges，import type）
- Produces:
  - `export type ControlKey`＝32 个字面量联合：secondsMode, focusMinutes, shortBreakMinutes, longBreakMinutes, longBreakInterval, autoStartBreak, autoStartFocus, enableLogging, recordFolder, rotation, askWrapUpNote, writeTaskChildLine, autoBlockId, enableSound, volume, soundRepeat, soundGapSec, notifyBreakEnd, systemNotification, showStatusBar, showAttentionBadges, showTaskApples, taskAppleStyle, panelCycleStyle, author, enablePresence, relayUrl, presenceName, broadcastMyPresence, watchPeers, receiveInvites, pollIntervalSec
  - `export function readControlValue(s: Settings, key: ControlKey): unknown`
  - `export function writeControlValue(s: Settings, key: ControlKey, value: unknown): void`（原地 mutate，无 IO 无副作用）
  - `export function sliderToMinutes(secondsMode: boolean, value: number): number` / `minutesToSlider(secondsMode: boolean, minutes: number): number`（从 settings.ts 移入，逻辑不变；settings.ts re-export 保旧 import 路径）

- [ ] **Step 1: 写失败测试** `tests/settingsControls.test.ts`

```ts
import { describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import { readControlValue, writeControlValue, sliderToMinutes, minutesToSlider } from '../src/settings/controlValues'

const fresh = (): Settings => structuredClone(DEFAULT_SETTINGS)

test('duration sliders convert units on both sides (secondsMode on/off)', () => {
  const s = fresh()
  writeControlValue(s, 'focusMinutes', 90)
  expect(s.focusMinutes).toBe(90)            // minutes mode: passthrough
  expect(readControlValue(s, 'focusMinutes')).toBe(90)
  s.secondsMode = true
  writeControlValue(s, 'focusMinutes', 90)
  expect(s.focusMinutes).toBe(1.5)           // 90s = 1.5min
  expect(readControlValue(s, 'focusMinutes')).toBe(90)
  // shortBreakMinutes / longBreakMinutes 同断言（各写一遍）
})

test('repeat/gap reads clamp legacy out-of-range values', () => {
  const s = fresh()
  s.soundRepeat = 99; expect(readControlValue(s, 'soundRepeat')).toBe(5)
  s.soundRepeat = Number.NaN; expect(readControlValue(s, 'soundRepeat')).toBe(1)
  s.soundGapSec = 9; expect(readControlValue(s, 'soundGapSec')).toBe(2)
  s.soundGapSec = 0.05; expect(readControlValue(s, 'soundGapSec')).toBe(0.2)
  writeControlValue(s, 'soundRepeat', 3); expect(s.soundRepeat).toBe(3) // write 不钳制，与现状 onChange 直写一致
})

test('pollIntervalSec bridges dropdown string and stored number', () => {
  const s = fresh()
  expect(readControlValue(s, 'pollIntervalSec')).toBe('3')
  writeControlValue(s, 'pollIntervalSec', '10')
  expect(s.pollIntervalSec).toBe(10)
})

test('relayUrl trims on write; rotation/style cast through', () => {
  const s = fresh()
  writeControlValue(s, 'relayUrl', '  https://x  ')
  expect(s.relayUrl).toBe('https://x')
  writeControlValue(s, 'rotation', 'daily'); expect(s.rotation).toBe('daily')
  writeControlValue(s, 'taskAppleStyle', 'repeat'); expect(s.taskAppleStyle).toBe('repeat')
  writeControlValue(s, 'panelCycleStyle', 'twig'); expect(s.panelCycleStyle).toBe('twig')
})

test('every simple key round-trips and mutates in place without touching Records', () => {
  const s = fresh()
  const records = [s.shareTitleWith, s.shareRecordsWith, s.copyPeerLogFrom, s.knownContacts]
  const simple: Array<[Parameters<typeof writeControlValue>[1], unknown]> = [
    ['secondsMode', true], ['longBreakInterval', 6], ['autoStartBreak', true], ['autoStartFocus', true],
    ['enableLogging', false], ['recordFolder', 'MyLogs'], ['askWrapUpNote', false],
    ['writeTaskChildLine', false], ['autoBlockId', false], ['enableSound', false],
    ['volume', 40], ['notifyBreakEnd', false], ['systemNotification', true],
    ['showStatusBar', false], ['showAttentionBadges', false], ['showTaskApples', false],
    ['author', 'Jing'], ['enablePresence', true], ['presenceName', '阿晶'],
    ['broadcastMyPresence', false], ['watchPeers', false], ['receiveInvites', false],
  ]
  for (const [key, value] of simple) {
    writeControlValue(s, key, value)
    expect(readControlValue(s, key)).toBe(value)
  }
  const after = [s.shareTitleWith, s.shareRecordsWith, s.copyPeerLogFrom, s.knownContacts]
  after.forEach((r, i) => expect(r).toBe(records[i])) // 引用未变（toBe 而非 toEqual）
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settingsControls.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `src/settings/controlValues.ts`

签名见 Interfaces。read 的分支：三个 duration key → `minutesToSlider(s.secondsMode, s[key])`；soundRepeat → clampRepeat；soundGapSec → clampGap；pollIntervalSec → String；其余 → `s[key]`。write 的分支：三个 duration key → `sliderToMinutes`；relayUrl → trim；pollIntervalSec → Number；rotation/taskAppleStyle/panelCycleStyle → 类型断言；其余直写。用 switch 或 key 分组映射均可，禁止引入 obsidian import。settings.ts 删除两个换算函数本体、改为 `export { sliderToMinutes, minutesToSlider } from './settings/controlValues'`。

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/settingsControls.test.ts && npm test`
Expected: 新测试 PASS；1121+3 基线不减（settings.test.ts 从旧路径 import 换算函数仍绿）

- [ ] **Step 5: Commit**

```bash
git add src/settings/controlValues.ts src/settings.ts tests/settingsControls.test.ts
git commit -m "feat(settings): pure control-value mapping module (declarative migration task 1)"
```

---

### Task 2: obsidian-stub 声明式表面扩展

**Files:**
- Modify: `tests/obsidian-stub.ts`

**Interfaces:**
- Consumes: 现有 makeStubEl/Setting/各 Component
- Produces（Task 3/4 测试依赖）:
  - `PluginSettingTab`：`settingItems: any[]`、`updateCalls: number`、`refreshCalls: number`、`getSettingDefinitions(): any[]`（返回 []）、`getControlValue/setControlValue`（noop）、`update()`（updateCalls++）、`refreshDomState()`（refreshCalls++）
  - `ToggleComponent.toggleEl`（makeStubEl）、`ButtonComponent.setIcon()`、`ButtonComponent.destructive` 标志（setDestructive 置 true）、`DropdownComponent.options: Record<string,string>`（addOption/addOptions 记录）
  - `makeStubEl` 增 `appendChild(child)`（push 进 children 并返回 child）
  - `Setting`：`name/desc` 记录 setName/setDesc 入参；`controlEl = makeStubEl()`；addText/addToggle/addSlider/addDropdown/addButton 把组件实例 push 进 `this.components`

- [ ] **Step 1: 按上述清单扩展 stub**（全部向后兼容：现有测试无人断言 components/options/destructive，已 grep 核实）

- [ ] **Step 2: 全量回归确认零破坏**

Run: `npm test`
Expected: 1121+3＋Task 1 新增全绿

- [ ] **Step 3: Commit**

```bash
git add tests/obsidian-stub.ts
git commit -m "test: stub declarative settings surface (task 2)"
```

---

### Task 3: 声明式骨架＋前 6 分区 control 行＋Alert sound render

**Files:**
- Modify: `src/settings.ts`
- Create: `tests/settingsDefinitions.test.ts`

**Interfaces:**
- Consumes: Task 1 `readControlValue/writeControlValue/ControlKey`；Task 2 stub 表面；`durationSliderSpec`（src/timer/duration.ts）；`BUILTIN_SOUNDS/listAudioFiles`（src/sound/sound.ts）；REPEAT/GAP 常量（src/sound/schedule.ts）
- Produces: `AppleTimerSettingTab.getSettingDefinitions(): SettingDefinitionItem[]`（Task 4 追加 Presence/Room members/Restore）；`getControlValue(key: string): unknown`；`setControlValue(key: string, value: unknown): Promise<void>`

- [ ] **Step 1: 写失败测试** `tests/settingsDefinitions.test.ts`

fake host 构造：`{ settings: structuredClone(DEFAULT_SETTINGS), saveSettings: vi.fn(async () => {}) } as unknown as SettingsHost`；tab＝`new AppleTimerSettingTab(new App(), host)`（App 来自 stub）。断言组：

```ts
// 1. 六个分区 group 按序存在（Presence 在 Task 4 追加）
const groups = tab.getSettingDefinitions().filter((d: any) => d.type === 'group')
expect(groups.map((g: any) => g.heading)).toEqual([
  'Timers', 'Automation', 'Logging', 'Task linking', 'Sound', 'Appearance & author',
])
// 2. 25 个 control 行逐项 {name, type, key}（期望表照 spec §5.1 前 6 分区抄录，例：）
//    { name: 'Seconds mode (testing)', type: 'toggle', key: 'secondsMode' }
//    { name: 'Focus duration', type: 'slider', key: 'focusMinutes' } …共 25 条
// 3. 7 个 slider 的 displayFormat 均返回 ''：
for (const slider of controlDefs.filter((d: any) => d.control.type === 'slider'))
  expect(slider.control.displayFormat(42)).toBe('')
// 4. slider limits：minutes mode focus {min:1,max:60,step:1}；host.settings.secondsMode=true 后重调 getSettingDefinitions → focus {min:5,max:600,step:5}
// 5. Alert sound 是 render 行：name==='Alert sound'，typeof render==='function'，无 control
// 6. getControlValue：volume→70、pollIntervalSec→'3'、focusMinutes→25；改 host.settings.volume=40 后
//    getControlValue('volume')===40（读的是活 settings，不是缓存）；全部 control key 唯一
// 7. setControlValue('volume',40)：host.settings.volume===40 且 saveSettings 恰调用 1 次
// 8. setControlValue('secondsMode',true)：tab.updateCalls===1；setControlValue('autoStartBreak',true)：updateCalls 不增
// 9. setControlValue('systemNotification',true)：node 下不抛（Notification 守卫）、saveSettings 被调
// 10. Alert sound render 执行：def.render(new Setting({} as any), {} as any) 后 components 含 dropdown＋button；
//     host.settings.sound='gone.mp3' 时 dropdown.options 含 'gone.mp3'（悬空选择保持可见）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settingsDefinitions.test.ts`
Expected: FAIL（getSettingDefinitions 返回 stub 默认 []）

- [ ] **Step 3: 实现 tab 骨架**

settings.ts：import type { SettingDefinitionItem, SettingDefinitionControl, SettingDefinitionRender, SettingGroup } from 'obsidian'（类型导入）；覆写三个方法：

```ts
getControlValue(key: string): unknown { return readControlValue(this.s, key as ControlKey) }
async setControlValue(key: string, value: unknown): Promise<void> {
  writeControlValue(this.s, key as ControlKey, value)
  if (key === 'systemNotification' && value === true) requestSystemNotificationPermission()
  await this.save()
  if (key === 'secondsMode' || key === 'enablePresence' || key === 'watchPeers') this.update()
}
```

getSettingDefinitions()：6 个 `{ type:'group', heading, items }`。control 行按 spec §5.1 表逐项构造（name/desc/placeholder/options 字面量**从现 display() 原样抄**，一字不改）；slider 的 min/max/step 在构造时按 `this.s.secondsMode` 算（durationSliderSpec），全部带 `displayFormat: () => ''`；不设 defaultValue（resolver 恒有值）。Alert sound 用 render 定义，回调体＝现 display():378-404 的命令式代码原样搬（setting.setName/setDesc 在回调内保留，幂等）。**display() 本任务暂不删**（Task 4 删）。

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/settingsDefinitions.test.ts && npm test`
Expected: 全绿

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts tests/settingsDefinitions.test.ts
git commit -m "feat(settings): declarative definitions for six sections + control value bridge (task 3)"
```

---

### Task 4: Presence＋Room members＋配对＋Restore render 行，删除 display()

**Files:**
- Modify: `src/settings.ts`
- Modify: `tests/settingsDefinitions.test.ts`（追加断言）

**Interfaces:**
- Consumes: Task 3 骨架；`forgetContact`（src/presence/protocol）；`ConfirmModal`（src/ui/confirmModal）；`resetToDefaults`（本文件）；host.getPresenceMembers/copyPairingString/pastePairingString/testPresenceConnection/previewSound
- Produces: 完整 getSettingDefinitions（7 分区＋Room members＋顶层 Restore 行）；display() 不复存在

- [ ] **Step 1: 追加失败测试**

```ts
// 1. 7 分区标题齐全：[…前 6, 'Presence']；Room members group heading==='Room members'
// 2. Presence 7 个 control 行 {name,type,key} 照 spec §5.1（enablePresence/relayUrl/presenceName/
//    broadcastMyPresence/watchPeers/receiveInvites/pollIntervalSec）；Room token 是 render 行
// 3. 固定行计数：空 roster 时全树展开 37 行（32 control＋5 render）；fake host.getPresenceMembers
//    返回 2 人时 38 行（空态行被 2 成员行替换）；配对行在 Room members group 末尾、Restore 顶层收尾
// 4. 成员行 name/desc：{name:'Alice', desc:'personId …abcd'}（personId 后四位）；无名成员 fallback
//    `member ${后四位}`；空态行 desc==='Peers appear here after they connect, or paste a pairing string to add one'
// 5. 配对行 name==='' 且 aliases 含 'pairing'；Restore 行 name==='Restore default settings'
// 6. 成员 render 执行：components 含 3 个 toggle；捕获 onChange(true/false) →
//    host.settings.shareTitleWith[pid] 置 true/删除，saveSettings 被调（shareRecordsWith/copyPeerLogFrom 同）
// 7. hasState 成员（knownContacts 有注册）render 执行含 button；无状态成员不含 button
// 8. Restore render 执行：button.destructive===true（无条件 setDestructive）
// 9. setControlValue('enablePresence',true) 与 ('watchPeers',false)：updateCalls 各＋1
// 10. display 已删：expect(Object.prototype.hasOwnProperty.call(AppleTimerSettingTab.prototype, 'display')).toBe(false)
// 11. 文案冻结守卫：重写前先从 git show HEAD:src/settings.ts 提取全部 setName/setDesc 字面量成期望表，
//     对全部固定行逐项断言 name/desc（防抄漏抄错）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settingsDefinitions.test.ts`
Expected: 新增断言 FAIL

- [ ] **Step 3: 实现 Presence 与收尾行，删 display()**

- Presence group：7 control（照 spec 表）＋Room token render（回调＝现 :567-577，含 `text.inputEl.type = 'password'`）
- Room members group：`const members = this.host.getPresenceMembers?.() ?? []`；空 → render 空态行（name:''＋现 desc）；每成员 → render 定义（name=label、desc=personId …后四位，回调＝现 :643-721 整段搬：at-member-control、三个 addOptInPair、hasState 条件 ✕；ConfirmModal 确认后 `forgetContact → save → this.update()`）；配对 render 行（name:''、aliases:['pairing','copy pairing string','paste pairing string','test connection']，回调＝现 :724-751 三按钮，Paste 后 `this.update()`）作为 group 末项
- Restore render 定义顶层收尾（name/desc＝现 :754-759，回调＝现 :760-783，`setDestructive()` 无条件，确认后 Object.assign(resetToDefaults) → save → this.update() → Notice）
- **删除整个 display() 方法**；删 requireApiVersion import；render 回调内所有 this.display() 用 this.update()
- 文案冻结期望表（Step 1.11）在删除 display() **之前**提取

- [ ] **Step 4: 跑测试确认通过＋全量回归＋lint**

Run: `npx vitest run tests/settingsDefinitions.test.ts && npm test && npm run lint`
Expected: 全绿；lint 0 error（prefer-setting-definitions 消失；minAppVersion 尚 1.7.2，no-deprecated-display 未激活）

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts tests/settingsDefinitions.test.ts
git commit -m "feat(settings): presence/members/pairing/restore render rows; drop display() (task 4)"
```

---

### Task 5: 版本三处同步＋全门禁

**Files:**
- Modify: `manifest.json`（version→1.16.0、minAppVersion→1.13.0）
- Modify: `package.json`（version→1.16.0）
- Modify: `versions.json`（末尾补 `"1.16.0": "1.13.0"`）

**Interfaces:**
- Consumes: tests/versionMeta.test.ts（一致性守卫，不改）
- Produces: 发布契约三处一致；no-deprecated-display 规则激活后仍 0 warning（display 已删）

- [ ] **Step 1: 改三个文件**（versions.json 旧条目逐字节不动，只加一行）

- [ ] **Step 2: 验证旧条目未动**

Run: `git diff versions.json`
Expected: 仅新增一行（＋末行逗号变化），无其他删改

- [ ] **Step 3: 全门禁**

Run: `npm test && TZ=UTC npm test && npm run build && npm run lint`
Expected: 1121+新增+3 全绿×2；build 干净；lint **0 error / 0 warning**

- [ ] **Step 4: Commit**

```bash
git add manifest.json package.json versions.json
git commit -m "chore(release): 1.16.0, minAppVersion 1.13.0 (declarative settings)"
```

---

### Task 6: GUI 全清单活体验证（验收主体，须用户参与）

**Files:**
- 临时重指：主仓 `dev-vault/.obsidian/plugins/apple-timer` 符号链接 → 本工作树（验完还原）
- 工具：`/tmp/at-gui/cdp.mjs`（Obsidian --remote-debugging-port=9222 ＋原生 CDP）

**Interfaces:**
- Consumes: Task 5 产物（npm run build 出的 main.js）
- Produces: 验收记录（逐项通过/失败＋修复回路）

- [ ] **Step 1: 征得用户同意开 9222**（用户不在场则列好清单等待，不得跳过 GUI 宣布完成）
- [ ] **Step 2: 重指符号链接→build→带端口启动 Obsidian 打开 dev-vault**
- [ ] **Step 3: 按 spec §9 清单逐项驱动验证**：46 项渲染/读写/落盘/重载保持/默认值；secondsMode 限值联动；Presence 开关 roster 与面板联动；成员三开关/✕ 重置/空态/粘贴增员；Test connection 三态；Preview 出声；**设置搜索命中**（focus minutes/relay/volume/Alert sound/Room token/Restore/pairing aliases）；改设置→面板/状态栏/统计即时生效；明暗主题＋窄栏成员行换行；console 零错误；Restore defaults 身份保留
- [ ] **Step 4: 实证 render 预置 name/desc 行为与 update() 时序**（spec §12.2/12.3）；发现回归→回代码任务修复→复验
- [ ] **Step 5: 还原符号链接指向主仓根；请用户普通方式重启 Obsidian 关 9222**
- [ ] **Step 6: 验收记录写入 docs/superpowers/（随终审核对）＋Commit**

---

### Task 7: 整分支终审＋合 main＋销单

**Files:**
- Modify: `~/.claude/followups/obsidian-apple-timer.md`（两条目销 [done]）

**Interfaces:**
- Consumes: Task 1-6 全部产物与验收记录
- Produces: 本地 main 含本分支；登记簿销单

- [ ] **Step 1: 整分支终审**（superpowers:requesting-code-review，新鲜评审者读全 diff＋spec）
- [ ] **Step 2: 修复确认的 finding 并复跑门禁**
- [ ] **Step 3: 主仓合并**：主仓工作目录 `git pull origin main` → `git merge worktree-migrate-settings-declarative` → 冲突当场解决 → `npm test && npm run build && npm run lint` 复验
- [ ] **Step 4: ExitWorktree(remove)；不 push、不打 tag**
- [ ] **Step 5: 销单**：登记簿「2026-12-10 设置页迁移声明式」改 [done]；「2026-12-10 eslint 11 条 warning」注明最后一条随本单消失后改 [done]