# est 徽章去重与图标化（🎯）设计

日期：2026-12-15
状态：待用户确认（短稿，小改）
范围：2.3 的显示层改进——dataview est 芯片与徽章重复露出同一个数字；「est」缩写对用户是生词。数据契约、校准视图、写入路径零改动

## 1. 意图与已拍板

现状：阅读/实时预览里 dataview 把 `(est:: 3)` 渲染成裸值芯片「3」（括号写法隐藏键名），我们的徽章又在行尾显示 `est 3`——同一数字两处露出，且 est 是生词（用户截图反馈，2026-12-15）

用户已选方案 A：藏掉 est 芯片，徽章成为估算唯一出口并图标化。图标用 🎯（AI 推荐：目标/计划语义自明，与 🍎 完成、🍏 休息无冲突；用户未另挑）。备选方案 B（箭头对比 `3 → 🍎×5`）与 C（徽章只显差值）已在对话中否决：B 的方向语义要学、无块引用时形态怪；C 的裸芯片无标签、无 dataview 时估算不可见

## 2. 改动清单

1. **藏芯片（styles.css 两条选择器合一规则）**：括号写法 `(est:: N)` 的值 span 双视图都带 data-dv-key，按属性藏；方括号写法 `[est:: N]` 在**阅读视图**只给键名 span 带属性、值 span 只有 id（dataview 0.5.68 bundle 核实，终审 Important 1 修正了原稿「双视图同渲染器」的错误断言），故补容器规则 `.dataview.inline-field:has(> .inline-field-key[data-dv-key="est"])`；实时预览方括号两 span 都带属性，属性规则即覆盖。两条选择器都加 `:not(.markdown-embed *):not(.hover-popover *)`——嵌入与 hover 弹窗没有徽章补偿，保留芯片作为那些表面的唯一估算显示。只藏 est，其他字段芯片与 dataview 查询不受影响；纯视觉隐藏，字段仍在文件里
2. **徽章文案（src/records/badges.ts）**：有 est 且 count>0 → `🎯 ${est} · ${照旧苹果文案}`；count=0 → `🎯 ${est}`；无 est 照旧。tooltip：`Planned ${est} → ${count} sessions · ${minutes}m`（箭头语义进 tooltip 兼得方案 B 的对比表达）；无 est 照旧
3. **无 dataview 的阅读视图兜底（src/ui/badgeReading.ts）**：reading pass 里对任务 li 的子树文本节点剥掉 `\s*\(est:: [^)]*\)`（跳过 code/pre 子树与徽章 span）——没装 dataview 时阅读视图不再露原始字段文字；装了 dataview 时文本已被芯片替换，此步天然 no-op
4. **测试**：tests/badges.test.ts 的 est 形态断言更新为 🎯 文案；剥离为 DOM 胶水，走 GUI 验证
5. **三语 README**：徽章示例 `est 2`/`est 2 · 🍎×3` 改 `🎯 2`/`🎯 2 · 🍎×3`，补一句「估算芯片由插件隐藏、🎯 徽章为唯一出口；dataview 查询不受影响」

## 3. 非目标与风险

1. 实时预览**源码态**保留 `(est:: 3)` 可见（编辑 affordance，藏了就没法改）——非目标：编辑器源文本隐藏
2. 数据契约零改动：est 字段位置、正整数规则、dataview 可查性、记录行/子行格式全部不动；recordFormat 测试原样全绿
3. 风险：dataview 未来版本若去掉 data-dv-key 属性，芯片重新露出＝退化回重复显示，不炸功能；CSS 规则留存无害
4. 风险（终审裁决接受）：dataview 查询结果里 RenderedMarkdown 渲染的 est 芯片也会被藏，而那些 li 无徽章补偿——估算在查询渲染文本里不可见（查询作者通常直接把 est 列成表格列，不受影响）；接受全局单规则的简洁，不做更细的选择器排除
5. 风险（终审 Minor 记录）：无 dataview 时剥掉的阅读视图文本节点在插件 dispose 后不还原，重开笔记/section 重渲染才自愈——纯视觉、文件无损
6. 风险（终审 Minor 记录）：设置项「Show apple counts on task lines」描述未提估算连带隐藏；关闭后渲染态估算不可见（源码态仍可见可编辑），与「剥离与开关正交」意图自洽
7. 校准视图、写入路径、弹框、菜单零改动

## 4. 验证

1. 门禁：npm test ＋ TZ=UTC npm test 全绿、lint 0 errors、build 绿
2. GUI/CDP：双视图 est 芯片消失、徽章 🎯 三形态、tooltip 文案；dev-vault 临时禁用 dataview 验证阅读视图原始文字被剥、再启用复原；console 零 error
3. 收尾照约定：合入 main 不 push、工作树清理；用完请用户普通重启 Obsidian 关 9222