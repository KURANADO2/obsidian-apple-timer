# 设置页「恢复默认配置」按钮 —— 简短设计（2026-12-11）

## 1. 意图与背景

用户改过设置（focus 25min、break 5min 等）后想一键回到出厂默认。当前设置页没有重置入口，只能逐项手动调回。

## 2. 口径（用户已确认）

只重置「行为配置」，保留「身份与配对数据」：

1. 保留字段（8 个）：`author`、`presenceName`、`relayUrl`、`roomToken`、`knownContacts`、`shareTitleWith`、`shareRecordsWith`、`copyPeerLogFrom`
2. 其余全部恢复 `DEFAULT_SETTINGS` 的值，包括 `enablePresence`（恢复为 false，即重置后 presence 关闭，但配对资料原样保留，重新打开开关即可复用）
3. 确认弹框文案写明「配对与身份信息不受影响」

## 3. 方案取舍

1. **选中：设置页底部单个「Restore defaults」按钮 + ConfirmModal 确认**。复用现有确认弹框模式（房间成员重置按钮同款），`saveSettings()` 已自动处理全部副作用（engine 配置、状态栏显隐、presence 热重启），UI 层只需替换值 → 保存 → 重绘
2. 弃选：两个按钮（全量重置 / 仅行为重置）——全量重置会拆掉所有配对，用户已确认不要；多一个按钮徒增误触风险
3. 弃选：逐设置项的小重置图标——Obsidian 设置页无此惯例，实现面大且视觉噪音高

## 4. 实现要点

1. `src/settings.ts` 新增纯函数 `resetToDefaults(current: Settings): Settings`：返回 `{ ...DEFAULT_SETTINGS, <8 个保留字段取自 current> }`，保留的 Record 字段做浅拷贝，不改动入参、不与 `DEFAULT_SETTINGS` 共享可变对象
2. 设置页 `display()` 末尾（pairing 按钮行之后）加一行 Setting：标题「Restore default settings」，描述说明重置范围与保留项；按钮 `setWarning()` 样式，点击弹 ConfirmModal（yes: 'Restore defaults'，no: 'Cancel'）
3. 确认后：`Object.assign(this.s, resetToDefaults(this.s))`（原地覆盖，保持 plugin.settings 对象引用不变，避免持有旧引用的组件失联）→ `await this.save()` → `this.display()` → Notice 提示已恢复
4. 一切用户可见文案避开 pomodoro（品牌规则），本次文案不涉及

## 5. 测试与验证

1. vitest（TDD）：`tests/settings.test.ts` 补 `resetToDefaults` 用例——行为字段回默认、8 个保留字段原值、入参不被改动、返回对象与 `DEFAULT_SETTINGS` 无共享可变引用、秒模式等开关也回默认
2. obsidian 胶水层（按钮、弹框、Notice）手动/GUI 验证
3. 完成标准：`npm test && npm run build` 通过，另跑 `TZ=UTC npm test` 复核

## 6. 留给实现者

按钮/弹框/Notice 的具体英文措辞可微调，语义按 §4；不改记录格式、不改命令 ID、不动版本号（随下次发版走）