# 设置页声明式迁移设计（settings declarative migration）

日期：2026-12-19 ｜ 状态：待用户批准 ｜ 分支：worktree-migrate-settings-declarative

## 1. 背景与意图

`src/settings.ts` 是 781 行命令式 PluginSettingTab：46 处 `new Setting`（8 个标题行＋38 个设置行，成员行在循环里动态生成）、6 处 `this.display()` 全量重渲染。后果：

1. Obsidian 1.13.0+ 的设置搜索搜不到本插件任何设置项（核心痛点）
2. 社区目录自动审查对此报 Warning
3. `display()` 自 1.13.0 废弃；eslint-plugin-obsidianmd 的 `prefer-setting-definitions` 是全仓最后一条 lint warning

用户已拍板（不再讨论）：**只保留声明式一套**，minAppVersion 抬到 1.13.0，不做双轨。依据：obsidian.d.ts 明写 `getSettingDefinitions()` 返回非空数组时 `display()` 不会被调用；Obsidian 当前正式版 1.15.1，1.13.0 往回约 3 个正式版，挡掉的只是长期未升级的长尾。

## 2. 目标

1. `getSettingDefinitions()` 返回非空，覆盖全部 7 分区 46 项；`display()` 删除
2. 设置搜索命中本插件设置项（GUI 实证，本单核心收益）
3. 行为与迁移前逐项一致：文案、布局、读写、默认值、联动链路
4. `npm run lint` 0 error / 0 warning（`prefer-setting-definitions` 消失，且不引入 `no-deprecated-display`——该规则在 minAppVersion≥1.13.0 且实现 getSettingDefinitions 后会对残留 display() 报警，已核实规则源码）
5. 版本三处同步：manifest.json version→1.16.0、minAppVersion→1.13.0；package.json version→1.16.0；versions.json 补 `"1.16.0": "1.13.0"`（旧条目逐字节不动）
6. key↔settings 映射、单位换算、钳制等纯逻辑抽纯函数，TDD 单测守住

## 3. 非目标

1. 不加新的条件显隐/gating（现状设置页没有任何 visible/disabled 谓词，见 §5 审计）
2. 不做 Presence 子页面（用户 2026-12-19 拍板：保持全内联）
3. 不改任何设置项名称与描述文案 → 三语 README 无需改动
4. 不动命令 ID、记录行格式、`apple-` 数据契约
5. 不用 `secret` control 存 roomToken（1.13.2+ 才有，且改走 SecretStorage 会破坏现有 data.json 语义）
6. 不 push、不打 tag；发版由用户后续决定

## 4. 反目标（做成这样即失败）

1. 「改设置→面板/状态栏/统计块/presence 即时生效」链路回归（saveSettings 里的 invalidateAll/markDirty/setConfig/hot-restart/refreshUI 一个不能少）
2. DEFAULT_SETTINGS 被污染（presence 四个 Record 字段的引用拷贝语义，tests/presenceSettings.test.ts 守着）
3. 旧 versions.json 条目被改动
4. 用户可见字符串出现 pomodoro
5. 成员行窄栏换行行为回归（at-member-control/at-toggle-pair 的 inline-flex 布局是 2026-12-09 用户反馈修的）

## 5. 现状审计（2026-12-19 通读 settings.ts 核实）

46 处 `new Setting` = 8 标题（Timers/Automation/Logging/Task linking/Sound/Appearance & author/Presence/Room members）＋38 设置行。**重要发现：现状没有任何条件显隐**——所有 Presence 子项无条件渲染，交接简报里「Presence 主开关 gating 一大片子项」的假设不成立。

### 5.1 32 个标准 control 行（key = Settings 属性名）

| 分区 | 项名 | control | key | 特殊处理 |
|---|---|---|---|---|
| Timers | Seconds mode (testing) | toggle | secondsMode | 写后 save＋update()（slider 限值与单位映射变） |
| Timers | Focus duration | slider | focusMinutes | limits=durationSliderSpec(secondsMode,'focus')；读 minutesToSlider、写 sliderToMinutes |
| Timers | Short break duration | slider | shortBreakMinutes | 同上，break spec |
| Timers | Long break duration | slider | longBreakMinutes | 同上，break spec |
| Timers | Long break interval | slider | longBreakInterval | limits 2..8 step 1 |
| Automation | Auto-start breaks | toggle | autoStartBreak | — |
| Automation | Auto-start next focus session | toggle | autoStartFocus | — |
| Logging | Enable logging | toggle | enableLogging | — |
| Logging | Log folder | text | recordFolder | placeholder 'Apple' |
| Logging | Log file rotation | dropdown | rotation | none/daily/monthly/yearly |
| Logging | Ask what moved forward | toggle | askWrapUpNote | — |
| Task linking | Write child line under task | toggle | writeTaskChildLine | — |
| Task linking | Auto-append block reference | toggle | autoBlockId | — |
| Sound | Enable sound | toggle | enableSound | — |
| Sound | Volume | slider | volume | 0..100 step 1 |
| Sound | Repeat | slider | soundRepeat | REPEAT_MIN..REPEAT_MAX step 1；读时 clampRepeat |
| Sound | Repeat gap | slider | soundGapSec | GAP_MIN_SEC..GAP_MAX_SEC step 0.1；读时 clampGap |
| Sound | Also alert on break end | toggle | notifyBreakEnd | — |
| Sound | System notification | toggle | systemNotification | 写 true 时 requestSystemNotificationPermission()（副作用留在 tab 层） |
| Appearance | Show status bar timer | toggle | showStatusBar | — |
| Appearance | Show attention badges | toggle | showAttentionBadges | — |
| Appearance | Show apple counts on task lines | toggle | showTaskApples | — |
| Appearance | Task apple style | dropdown | taskAppleStyle | multiplier/repeat |
| Appearance | Cycle display | dropdown | panelCycleStyle | dots/twig |
| Appearance | Author name | text | author | placeholder 'Your name' |
| Presence | Enable presence | toggle | enablePresence | 写后 save＋update()（roster 可能变） |
| Presence | Relay URL | text | relayUrl | 写时 trim |
| Presence | Display name | text | presenceName | placeholder 'Anonymous' |
| Presence | Let peers see my status | toggle | broadcastMyPresence | — |
| Presence | Show peers in my panel | toggle | watchPeers | 写后 save＋update()（roster 可能变） |
| Presence | Receive focus-together invites | toggle | receiveInvites | — |
| Presence | Poll interval | dropdown | pollIntervalSec | 选项 '2'/'3'/'5'/'10'，字符串↔数字 |

**全部 7 个 slider** 一律 `displayFormat: () => ''`：现状命令式 slider 全都没有调 setDynamicTooltip、不显示内联数值，声明式默认会显示，置空保持观感一致（builder check 纠正：初稿只写了 3 个 duration slider，遗漏 Long break interval/Volume/Repeat/Repeat gap 4 个，已补全）。

**已知版本差异（用户 2026-12-19 拍板）**：displayFormat 是 1.13.1+ API，minAppVersion 保持 1.13.0——恰好运行 1.13.0 的机器上框架忽略该属性，slider 旁会显示内联数字，纯观感差异、功能零影响；1.13.1+ 完全一致。不做 CSS 兜底（依赖 Obsidian 内部类名，随版本漂移）。

**2026-12-20 修订（用户实测反馈推翻上述决策）**：「置空保持观感一致」把旧版的一个 usability 缺口（滑杆读不出当前值，例如音量）当成要保真的「现状」，判断失误——新框架免费给的数值显示不该为了对齐旧版缺陷而关掉。已改为 `displayFormat: (v) => String(v)` 恢复全部 7 个 slider 的内联数值读出；钉住测试 settingsDefinitions.test.ts 同步从「隐藏数值」改为「显示数值」（displayFormat(42)==='42'）。单位仍在各项 desc。1.13.0 行为不变（框架本就显示）。同日二次修订（用户要求带单位）：sliderDef 增 format 参数，Volume→「70%」、Repeat→「3×」、gap→「0.5s」、三个时长→「25min」（secondsMode 下「1500s」随当前单位）、Long break interval 保持纯数字（无量纲计数）；测试改逐键单位断言。

### 5.2 6 个 render 兜底行（control 一行一控件装不下）

| 行 | 为什么必须 render |
|---|---|
| Alert sound | 下拉（BUILTIN_SOUNDS＋vault 音频文件＋悬空选择保持可见）＋Preview 按钮同行 |
| Room token | 密码掩码 `inputEl.type='password'`，text control 无掩码选项 |
| Room members 成员行（动态 N 行） | 三个带内联标签的 toggle 对＋条件 ✕ 重置按钮（ConfirmModal→forgetContact→save→update()）；at-member-control 换行布局 |
| Room members 空态行 | 无成员时的纯描述行 |
| 配对按钮行 | Copy/Paste/Test connection 三按钮同行；Paste 后 update() |
| Restore default settings | destructive 按钮＋ConfirmModal→Object.assign(resetToDefaults)→save→update()＋Notice |

render 定义仍带 name/desc（成员行 name=成员名、desc=personId …后四位），设置搜索照常命中。render 回调复用现状命令式代码，DOM 结构与 CSS 类不变。

**必填 name 的处理（builder check 提出，实施者判定）**：配对按钮行与空态行现状没有 name，render 定义用 `name: ''` 保证零布局零文案变化；配对行另加 `aliases: ['pairing', 'copy pairing string', 'paste pairing string', 'test connection']`（aliases 仅参与搜索、不渲染），核心搜索收益不受损；空态行保留现有 desc（desc 参与搜索索引）。GUI 实证 alias 命中；若不命中，接受配对行不可搜并记录为已知限制。

### 5.3 6 处 display() 的逐个语义判定

| 位置 | 触发 | 变化性质 | 替换 |
|---|---|---|---|
| :207 | secondsMode 切换 | slider min/max/step 与值映射变（定义结构） | update() |
| :550 | enablePresence 切换 | host.getPresenceMembers() roster 可能变（结构） | update() |
| :606 | watchPeers 切换 | 同上（结构） | update() |
| :716 | 成员 ✕ 重置确认 | 该行按钮/开关状态变（结构） | update() |
| :738 | 粘贴配对串 | roster 增员（结构） | update() |
| :772 | 恢复默认 | 全部控件值变（需重渲染） | update() |

结论：六处全是结构性变化，全部换 `update()`（重调 getSettingDefinitions 并重渲染）。`refreshDomState()` 只重算 visible/disabled 谓词——现状没有谓词，故本单用不到；这不是「一刀切」，是逐个判定后的同归。

## 6. 方案取舍

1. **纯 control 全覆盖**：不可行——§5.2 六行是多控件/掩码/条件按钮需求，硬拆成多行会改变布局与交互，违反「行为一致」
2. **混合（选定）**：32 项标准 control＋6 行 render 兜底。声明式收益（搜索、自动读写、lint）全拿，复杂行原样保留。这是 API 设计的正统用法（render 就是官方兜底）
3. **全 render 兜底**：名义声明式，丢掉 control 的自动值绑定与框架后续收益，代码量不减；不选
4. **Presence 子页面 vs 全内联**：用户拍板全内联（忠实还原布局，零搜索风险、零额外点击；46 项长滚动保留）

## 7. 架构设计

### 7.1 纯函数层（新模块，零 obsidian import）

建议 `src/settings/controlValues.ts`（新目录；具体落点留给实施者，须保持零 obsidian import）：

```ts
export type ControlKey = /* §5.1 的 32 个 key 的字面量联合 */
export function readControlValue(s: Settings, key: ControlKey): unknown
export function writeControlValue(s: Settings, key: ControlKey, value: unknown): void
```

- read：duration slider 返回 minutesToSlider(s.secondsMode, 存储分钟)；soundRepeat/soundGapSec 返回钳制值；pollIntervalSec 返回 String；其余原值
- write：duration slider 存 sliderToMinutes；relayUrl trim；pollIntervalSec Number；rotation/taskAppleStyle/panelCycleStyle 断言为对应联合类型；其余直写。**原地 mutate s，不做 IO、无副作用**（权限请求、save、update 都在 tab 层）
- Settings 类型与 DEFAULT_SETTINGS 暂留 settings.ts（main.ts 等 20+ 处 import 路径不动）；纯模块从 settings.ts import type 会引入 obsidian 依赖链——**实施时把 Settings/DEFAULT_SETTINGS/resetToDefaults 的类型来源理清**：要么纯模块只 import type（类型导入无运行时依赖，vitest 下安全），要么把类型挪到零依赖模块再 re-export。倾向前者（import type 不产生运行时 import），实施者验证

### 7.2 tab 层（settings.ts 重写 display() 为 getSettingDefinitions()）

```ts
getSettingDefinitions(): SettingDefinitionItem[] {
  // 7 个 type:'group' 分区＋Room members group（动态 render items＋空态）
  // 配对行放 Room members group 末尾（保持现状视觉归属），Restore 行顶层收尾
  // slider limits 在此刻按 s.secondsMode 计算（update() 会重调本方法）
}
getControlValue(key: string): unknown { return readControlValue(this.s, key as ControlKey) }
async setControlValue(key: string, value: unknown): Promise<void> {
  writeControlValue(this.s, key as ControlKey, value)
  if (key === 'systemNotification' && value === true) requestSystemNotificationPermission()
  await this.save()
  if (key === 'secondsMode' || key === 'enablePresence' || key === 'watchPeers') this.update()
}
```

- `display()` 整个删除；`requireApiVersion` 守卫删除（minAppVersion 1.13.0 后恒真），Restore 按钮无条件 `setDestructive()`
- render 回调里 framework 是否预置 name/desc 待实证；未预置则回调内 setName/setDesc（幂等无害）
- save() 仍调 host.saveSettings()，§4 的即时生效链路原样
- getPresenceMembers() 只读 settings 与内存 Map，onload 期被搜索索引触发调用是安全的（builder check 已核实 main.ts 实现）
- 成员行/配对行/Restore 行内部的 this.display() 全换 this.update()

### 7.3 styles.css

at-member-control/at-toggle-pair/at-toggle-label 不变（render 行 DOM 同构）。声明式 group 会多一层包裹元素，窄栏换行与明暗主题 GUI 验证；预计零改动，如需微调仅限新增包裹层的选择器适配。

### 7.4 tests/obsidian-stub.ts 扩展

PluginSettingTab 补 `getSettingDefinitions(): any[]`、`getControlValue`/`setControlValue`、`update()`/`refreshDomState()`（记录调用次数供断言）、`settingItems`；Setting.controlEl 换成 makeStubEl()（成员行 render 要 createSpan）。扩展不得破坏现有 1121+3 测试。

## 8. 测试策略（TDD）

新增两组测试（先红后绿）：

1. `tests/settingsControls.test.ts`（纯函数）：32 key 读写 round-trip；secondsMode 两态下三个 duration slider 的单位换算；soundRepeat/soundGapSec 越界存储值的读钳制；pollIntervalSec 字符串↔数字；relayUrl trim；write 原地 mutate、无 IO
2. `tests/settingsDefinitions.test.ts`（stub 实例化 tab＋fake host）：getSettingDefinitions 非空；7 分区标题齐全；固定 38 行项数与名称/desc 逐项断言（文案回归守卫）；control key 唯一且属 ControlKey；7 个 slider 的 displayFormat 均返回空串；6 个 render 行存在，配对行/空态行 name 为空串且配对行带 aliases；空 roster→空态行、有 roster→成员行数；setControlValue 触发 save、三个结构 key 额外触发 update()；getControlValue 读 host.settings

现有守卫不动：settings.test.ts、presenceSettings.test.ts、versionMeta.test.ts、restore.test.ts、duration.test.ts。

门禁：`npm test` 全绿（基线 1121+3 只增不减）→ `TZ=UTC npm test` 复跑 → `npm run build` → `npm run lint` 0/0。

## 9. GUI 验收清单（验收主体，须先征得用户同意开 9222）

工具链 /tmp/at-gui/cdp.mjs；dev-vault 符号链接临时重指工作树、验完还原；CDP 禁调 view.setMode，切预览走 toggle-preview 命令；验完请用户普通方式重启 Obsidian 关端口。

1. 46 项逐一过：渲染正确、改值→data.json 落盘→重载后仍在、默认值正确
2. secondsMode 切换→三个 slider limits 与单位变化；切回后数值语义正确
3. Presence 主开关/watchPeers 切换→成员名单与面板联动正常（现状无 gating，不验「子项隐藏」）
4. 成员行：三开关读写、✕ 重置（确认弹框→forgetContact→行状态更新）、空态文案；粘贴配对串增员
5. Test connection 活体点击（ok/unreachable/unconfigured 三态 Notice）；Preview 按钮出声
6. **设置搜索命中**：搜 focus minutes、relay、volume 等能跳到对应项（含 render 行：Alert sound、Room token、Restore）；配对行经 aliases 搜 pairing 命中（不命中则记录为已知限制，见 §5.2）
7. 改设置→面板/状态栏/统计块即时生效不回归
8. 明暗主题＋窄栏（成员行三对开关换行不溢出）；全程 console 零错误
9. Restore defaults：确认弹框→行为项回默认、身份与配对保留、Notice 正确

用户不在场时：先完成单测可覆盖部分，GUI 清单列好等用户确认，不得跳过 GUI 宣布完成。

## 10. 收尾

1. 主仓 `git pull origin main` → merge 分支 → 复跑门禁 → ExitWorktree(remove)；不 push、不打 tag
2. 登记簿销单：2026-12-10「设置页迁移声明式」条目改 [done]；顺带销「eslint-plugin-obsidianmd 0.6.0 的 11 条 warning」（10 条早已清于 d2c51b6，最后一条随本单消失，注明后整体 [done]）

## 11. 硬约束（违反即返工）

1. 品牌：用户可见字符串禁 pomodoro（manifest description 与 README 首句市场关键词例外）；新内部标识符避开 pomo/pomodoro
2. 命令 ID 不动；设置文案若改须三语 README 同步（本单设计为零改动）
3. `.npmrc` legacy-peer-deps=true 与 vitest.config.ts env.TZ='Asia/Shanghai' 不删
4. 记录行格式对外契约不触碰；纯逻辑层零 obsidian import 架构不变
5. 文件边界：src/settings.ts、src/settings/（新）、src/main.ts（仅接口需要时）、manifest.json、package.json、versions.json、tests/、styles.css（如需）、docs/superpowers/；dev-vault 符号链接只临时重指

## 12. 留给实施者的判定

1. 纯模块落点与 Settings 类型 import 方式（§7.1 倾向 import type）
2. render 回调 name/desc 预置行为实证与适配
3. setControlValue 内 update() 的时序（现状 display() 在 onChange 内同步调，先保持同步；GUI 若发现重渲染吞事件再调）
4. stub 扩展细节与 group 包裹层样式适配

## 13. Builder check 记录（2026-12-19，独立评审一轮）

1. 7 个 slider 的内联数值观感一致 → 全部 displayFormat 置空（实施者判定，依据 §2.3 忠实目标；已修 §5.1/§8）
2. displayFormat 为 1.13.1+ API 与 minAppVersion 1.13.0 的冲突 → **用户拍板保持 1.13.0**，接受恰好 1.13.0 上的纯观感差异（已注明 §5.1）
3. 配对行/空态行必填 name → name:'' ＋配对行 aliases 保搜索（实施者判定，依据文案冻结约束；已修 §5.2/§8/§9）

评审同时核实无连带风险：getPresenceMembers 索引期调用安全；prefer-setting-definitions 只查方法存在性；全仓无其他 requireApiVersion 守卫、无外部调用 tab.display()；saveSettings 链路与迁移正交。