# 估算 vs 实际（est:: 字段 + 估/实对比 + 校准统计）设计

日期：2026-12-15
状态：实现者评审通过（1 处文案歧义已拍板修正，2 处代码事实已订正），待用户确认
范围：路线图 2.3——右键任务写估算 `(est:: N)`，任务行尾徽章显示估/实对比，apple-stats 新视图 `calibration` 在样本攒够后给出校准结论。2.1 二期与 2.2 不在本稿范围

## 1. 意图与背景

现状：任务行可以锚定时段（`^apple-xxxxxx` 块引用），徽章管线（attention badges，2026-12-13）已按任务聚合「本人 done 专注时段数」并在行尾渲染 `🍎×3`。但「打算花几颗苹果」只存在于用户脑子里，事后无从对照，更无从知道自己估算偏乐观还是偏保守。

本功能把估算变成任务行上的一个 dataview 内联字段，让「估 2 实 3」逐任务可见，并在跨任务样本攒够后给出一句校准结论（「你的估算平均乐观 1.6 倍」）。长期价值：把个人校准能力做成可积累的数据

用户已拍板的口径（2026-12-15 brainstorming）：
1. 实际 = 锚定该任务的**全部**本人 done 专注时段数，勾选后继续跑的也算
2. 校准样本 = 「已勾选且写过 est」的任务；比值 = 样本任务总实 ÷ 总估（大任务权重大，不做逐任务比值平均）
3. 样本任务的实跑时段总数 ≥ 20 才显示结论，不足时显示进度
4. 校准结论显示在 apple-stats 新视图（方案 A），不进计时面板

## 2. 目标 / 非目标 / 反目标

目标：
1. 右键任务可写/改/清估算：平铺预置项 1/3/5 ＋ 自定义弹框（官方 MenuItem API 无子菜单，1.14.4 实测）
2. 任务行尾徽章显示估/实对比，编辑视图（live preview）与阅读视图一致；刚写完 est、还没跑时段时估算也立即可见
3. `apple-stats` 代码块新增 `view: calibration`：样本不足显示进度，攒够显示校准结论与样本明细
4. est 是 dataview 可查的内联字段（任务行上，空格分隔契约）
5. 面板锚定行、任务选择器、presence 共享文字在显示前剥掉 `(est:: N)`——估算元数据不混进任务文字

非目标：
1. 校准视图的逐任务明细列表/排行——一期只给总结论＋样本计数，列表后续再说
2. 新设置项——估/实徽章搭现有 `showAttentionBadges`/`showTaskApples` 开关的车；阈值 20 硬编码（用户给的数）
3. 估算历史（改估留痕）——est 是当前值，直接替换，不做版本
4. 按估自动排程/提醒——不做
5. 记录行、任务子行（`[🍎:: 25m] …`）格式改动——零触碰

反目标：
1. 惩罚性视觉：超估不用红绿判色（与果园「落果不惩罚」同一哲学），数字对比本身足够
2. 全库扫描：校准只回读「有记录锚定过的任务文件」，不扫整个 vault
3. 重写账本：est 写在任务行，日志文件只追加的红线不动
4. 用户可见文案出现 pomodoro（品牌规则）
5. 估算文字出门污染协作：presence wire 格式零改动，只是 display 字符串更干净

## 3. 方案取舍

展示位置（用户已选 A）：
- A（采纳）apple-stats 新视图 `view: calibration`：与热力图/果园同族，纯模型可 TDD，嵌入自由；代价是「你去看它」而非主动推送
- B 计时面板加一行：瞥见频率高，但面板是当下专注的仪表盘，回顾性统计混职责——否决
- C A＋B：工作量上浮，一期不做

估算入口（AI 提案，用户未否决）：
- 平铺「🍎 Estimate 1 / 3 / 5」＋「Estimate custom…」弹框：常用数字零摩擦，任意数字有通路；官方 API 无 setSubmenu，子菜单形态直接排除
- 单一弹框形态：每次估都要过弹框，违背用户原文「多一项『估 3 🍎』」的快捷意图——否决

校准数据获取（AI 拍板）：
- 只回读记录索引里出现过的 taskPath（有块引用锚定的文件），mtime 缓存（RecordIndex 同款模式）。代价：估了、勾了、但从未锚定跑过时段的文件不在扫描范围，其 est 不进校准——「从未被追踪的任务」本来就没有实际数，排除合理且避免全库扫描
- 全库扫 est：大 vault 下不可接受——否决

## 4. 数据契约（对外格式）

记录行与任务子行**零改动**。新增字段写在**任务行**上：

```markdown
- [ ] 写周报 (est:: 2) ^apple-k3x9q2
	- [🍎:: 25m] (from:: 2026-12-15 09:00) - (to:: 2026-12-15 09:25)
```

字段规则：
1. `(est:: N)`，N 为正整数（≥ 1）；位置在任务文字之后、` ^blockId` 之前；与既有内容空格分隔（dataview 实测契约）
2. 一行最多一个 est：写入时先清除已有 `(est:: …)`（含用户手写的非法值）再插入新值；清空 = 移除该字段
3. 非法值（`(est:: abc)`、0、负数、小数）解析为 null，徽章与校准一律忽略，不报错不清洗文件
4. dataview 视角：任务行内联字段，`file.lists` / FLATTEN 可查；阅读视图由 dataview 自行渲染 chip（本插件不干预）
5. 旧任务行（无 est）行为逐字节不变；est 不影响 `parseTaskLine` 的既有字段（text 原样包含 est，剥离只发生在显示层）

## 5. 写入路径

纯逻辑（src/anchor/taskLine.ts，TDD）：
1. `parseTaskEstimate(text: string): number | null`——从任务文字提取首个合法 `(est:: N)`
2. `setTaskEstimate(line: string, n: number | null): { line: string; changed: boolean }`——非任务行原样返回；n 为 null 时清除所有 est 字段；否则清除后在块引用前插入 `(est:: n)`；保留行尾空白惯例（与 ensureBlockId 一致，先 trim 尾空白再拼）

胶水（src/main.ts editor-menu ＋ 一个小 Modal）：
1. 菜单项：`🍎 Estimate 1` / `🍎 Estimate 3` / `🍎 Estimate 5` / `🍎 Estimate custom…`；已有 est 时预置项直接替换，custom 弹框预填现值
2. custom 弹框：数字输入（≥1 校验）＋确认/清空；空输入确认 = 清除 est。复用项目现有 Modal 惯例（obsidian 胶水层，手动/CDP 验证）
3. 写入用 `editor.setLine`（editor-menu 保证 editor 在场）；写 est 时若 `settings.autoBlockId` 开启且任务无块引用，顺带 `ensureBlockId`（与 startTaskSession 同一逻辑）——否则实际数永远无法归属。autoBlockId 关闭且无块引用：est 照写，徽章只显示估算部分（见 §6）
4. 写入后触发徽章刷新（现有 markDirty 通路）

## 6. 显示层

剥离（AI 提案，用户未否决；实现者评审修正收口点）：
1. 两个收口点：`anchorFromTask`（src/anchor/editor.ts，面板锚定行与 presence 共享文字的源头）构造 display 前剥掉 `(est:: …)`；任务选择器列表文字走的是 `taskPicker.ts` 的 `getItemText`（直接返回 `parsed.text`，不经过 anchorFromTask），同样要剥——评审实测修正，原稿「单点收口」说法不成立
2. 只剥 est 这一个字段：用户自己写的其他内联字段维持现状（不是本功能引入的，不动）
3. 旧快照里已持久化的 display 不回改（est 是新字段，历史 display 本来就不含它，无兼容问题）

徽章扩展（src/records/badges.ts ＋ badgeEditor.ts ＋ badgeReading.ts）：
1. `TaskBadge` 聚合不动（它只来自记录）；est 来自任务行文字，`collectBadgeTasks` 与阅读视图 `annotateItems` 都已持有 `parsed.text`，就地 `parseTaskEstimate`
2. 文案规则（`taskBadgeText` 扩展或新函数）：
   - 无 est：维持现状 `🍎×3` / `🍎🍎`（repeat 风格）
   - 有 est 且 count > 0：`est 2 · 🍎×3`（repeat 风格下苹果串照旧）
   - 有 est 且 count = 0：`est 2`（刚写完估算立即可见；无块引用时也是这个形态——实际未知，不显示 🍎×0 误导）
3. tooltip：`Estimated 2 · 3 sessions · 75m`（无 est 时维持现状）
4. `collectBadgeTasks` 放宽：有 est 但模型里无记录的任务也产出条目（badge = {count:0, minutes:0}）；`BadgeTaskLine.blockId` 的非空约束随之放宽（est-only 且无块引用的任务 blockId 为 null）；阅读视图同步
5. 开关归属：est 徽章搭 `showAttentionBadges && showTaskApples` 的车，两开关任一关闭则整体不显示（与现有任务徽章一致）
6. 超估不加判色 class（反目标 1）

## 7. 校准视图（view: calibration）

参数（src/records/heatmap.ts parseStatsBlockParams）：
1. `view: calibration` 加入合法值；range/year 出现时给「ignored for calibration」警告（week 同款处理）

任务事实扫描（新纯逻辑模块 src/records/calibration.ts ＋ 薄 IO）：
1. `TaskFact { path, blockId, est: number, checked: boolean }`；扫描输入 = 记录索引中出现过的 (taskPath, taskBlockId) 对应的文件集合
2. 每文件 `collectTaskLines` → 取有块引用且 est 合法的任务行；同文件同 blockId 重复出现取首个（AI 拍板）
3. mtime 缓存：新类 `TaskFactIndex`（RecordIndex 同款 stat-only 命中模式，VaultIO 注入可测）；文件消失即剔除缓存
4. 脏传播：main.ts 的 vault `modify` 监听扩展——记录文件夹外的 `.md` 修改也 `statsBlocks.markDirty()` **＋ `badges.markDirty()`**（勾选任务、改 est 都发生在任务文件里；阅读视图徽章同样依赖这条通路，评审补正）。markDirty 有 500ms 防抖且索引 stat-only 命中，重渲染代价可控；编辑器内改动到保存后才刷新，延迟可接受（与徽章阅读视图现状一致）

模型（纯逻辑，TDD）：
1. `buildCalibrationModel(records, facts, ownAuthor): CalibrationModel`
2. 样本 = checked 且 est 非 null 且 blockId 非 null 的 TaskFact；实际 = `buildBadgeModel(records, ownAuthor)` 里该 (path, blockId) 的 count（复用现有聚合，与徽章永远同源，isOwnDoneFocus 过滤同伴记录）
3. `totalEst` / `totalActual` / `ratio = totalActual / totalEst`（样本非空时 totalEst ≥ 1，无除零）
4. 阈值：`totalActual >= 20` 才出结论；不足时模型给 `remaining = 20 - totalActual`
5. 结论文案（英文 UI，四舍五入 1 位小数）。**保守档显示倒数**（AI 拍板，实现者评审揪出的原稿歧义）：ratio = 总实 ÷ 总估 只用于分档；乐观档显示 ratio 本身，保守档显示 总估 ÷ 总实（「你计划的苹果是实际所需的 1.3 倍」），「0.8× conservative」这种小于 1 的倍数不成话。舍入顺序钉死：**先取倒数再四舍五入**（ratio 0.749 → 倒数 1.335 → 显示 1.3×，而非先舍入 0.7 再取倒数 1.4×），测试钉住该边界
   - ratio 舍入后 > 1.0：`Your estimates run 1.6× optimistic — tasks take about 1.6× the apples you plan`
   - ratio 舍入后 < 1.0：`Your estimates run 1.3× conservative — you plan about 1.3× the apples tasks take`（1.3 = 总估 ÷ 总实）
   - ratio 舍入后 = 1.0：`Your estimates are well calibrated — planned and actual apples match`
   - 样本不足：`Calibration needs 20 tracked sessions on checked, estimated tasks — N to go`
   - 无任何样本任务：空态 `No estimated tasks yet — right-click a task and pick an estimate`
6. 样本明细行：`8 tasks · estimated 20 🍎 · actual 32 🍎`（结论之下，让数字可核对）

渲染（src/ui/statsBlock.ts 或新 ui/calibrationBlock.ts，weekOrchardBlock 先例）：
1. 纯模型 → DOM，只用 class（at-stats- 前缀族），视觉进 styles.css；无动画缓存需求（静态文本视图）
2. 渲染失败走现有 quiet-line 兜底，不炸笔记

## 8. 测试与验证

纯逻辑 TDD（零 obsidian import）：
1. tests/taskLine 相关：parseTaskEstimate / setTaskEstimate 的写入、替换、清除、非法值、非任务行、块引用位置、行尾空白
2. tests/calibration.test.ts（新）：样本筛选（勾选×est×块引用）、复用徽章聚合的实际数、阈值边界（19/20）、ratio 三档文案、保守档倒数与舍入边界（ratio 0.749 → 1.3×；先倒数后舍入）、空态、同伴记录排除、同 blockId 去重
3. tests/badges.test.ts 扩展：est 徽章三形态文案、collectBadgeTasks 放宽后的 est-only 条目
4. anchorFromTask 剥离用例（est 剥掉、用户其他字段保留）
5. parseStatsBlockParams：calibration 合法值、range/year 警告
6. 记录行契约：tests/recordFormat.test.ts 现有用例必须原样全绿（记录行零改动的回归证明）

门禁：`npm test` 全绿 ＋ `TZ=UTC npm test` 复跑同绿 ＋ `npm run lint` 0 errors ＋ `npm run build` 绿

GUI/CDP 活体验证（/tmp/at-gui/cdp.mjs，被清理则重建；用完请用户普通重启 Obsidian 关 9222）：
1. 右键写 est → 任务行字段位置正确、徽章立即出现 `est N`
2. 跑完一个锚定时段 → 徽章变 `est N · 🍎×1`，阅读视图一致
3. 面板锚定行与任务选择器不显示 `(est:: …)`
4. calibration 块：样本不足显示进度；构造 ≥20 时段样本显示结论
5. dataview 活体：est chip 渲染、`file.lists` FLATTEN 可查 est

## 9. 文档与发布义务

1. 三语 README（EN/CN/JP）：功能区加「估算 vs 实际」小节（右键入口、徽章、calibration 块示例）；Data format 节补任务行 est 字段说明；链接一律绝对 URL
2. 记录行格式未动，Data format 的记录行样例不改
3. 版本号三处同步与裸 tag 发布照项目 CLAUDE.md（本单不主动发版，合入 main 即止，永不 push）

## 10. 留给实现者的决定

1. TaskFactIndex 的缓存粒度与失效细节（参照 RecordIndex 即可）
2. custom 弹框的具体 DOM 结构与样式类名
3. calibration DOM 的具体布局（标题行/结论行/明细行的排布）
4. 菜单项是否按当前 est 显示勾选态（setChecked）——可选增强，不做也行