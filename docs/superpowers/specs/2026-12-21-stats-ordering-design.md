# 统计图表排序（Stats chart ordering）设计

日期：2026-12-21
状态：待用户批准
分支：worktree-stats-order-dnd
前置：统计笔记开关（2026-12-21-stats-note-toggles-design.md）、滚动年热力图（range: year = 过去 365 天）

## 1. 背景与意图

现状：统计笔记里的块按「开关拨动时刻」追加，关掉再开就跑到文件末尾，用户无法控制图的先后。本功能让用户在设置里排定 5 种图的顺序，直接决定 `apple-stats.md` 里块的顺序；重新打开的图也插回顺序中的位置，不再无脑追加

用户拍板的交互：**桌面拖拽 + 每行 ↑↓ 按钮**（HTML5 拖拽不响应触摸，按钮保移动端与键盘可达）

## 2. 目标 / 非目标 / 反目标

- 目标：设置里排序（拖拽或按钮）→ 顺序持久化 → 笔记块顺序立即跟随
- 目标：开关重新打开时，块插回顺序中的位置
- 目标：全平台可用（桌面拖拽、移动端按钮）
- 非目标：不做笔记内直接拖块排序（笔记里用户本就可以剪切粘贴）
- 非目标：不做后台对账（延续既有模型：用户手删块/手挪块后，设置顺序不追赶笔记现状）
- 反目标：重排冲掉用户写在块之间的文字；重排触碰用户改过的块参数

## 3. 方案取舍

1. **选定：设置顺序数组 + 槽位交换重排**——`statsOrder` 存设置；重排只交换块「槽位」里的内容，用户文字原地不动；插入按顺序定位。与既有外科手术原则一致
2. 弃选：仅 ↑↓ 按钮——用户明确要拖拽手感
3. 弃选：仅拖拽——移动端不可用，社区插件不可接受
4. 弃选：整篇笔记按模板重写——冲掉用户编辑，违反反目标

## 4. 已定决策

> **修正案（2026-12-21 用户实测拍板）：拖拽整体移除，排序仅保留 ↑↓ 按钮。** 真实拖拽在弹出式设置窗松手不提交（合成 DragEvent 测试通过但原生拖拽会话失败，根因未定位），且源行原位半透明与让位行叠影；真正丝滑需自写 pointer 事件拖拽库，对 5 行设置列表投入产出不成比例。§4.2/§4.3 的手柄与拖拽、§5.5/§5.6 的 FLIP 与移动端拖拽描述作废；按钮路径（全平台、键盘可达）不变

1. Settings 新增 `statsOrder: StatsViewName[]`，默认 `['heatmap','orchard','week','calibration','interruptions']`；存 data.json 随设置同步
2. 设置面板 Stats 组的 5 个开关行改为自定义 render 行，**按 statsOrder 顺序显示**；每行 = 拖拽手柄 + 开关 + ↑↓ 按钮；开关 onChange 仍走 `setControlValue`（保留既有 sync 钩子路径）
3. 拖拽：HTML5 DnD（行 draggable，dragstart 记 view，dragover 高亮目标行，drop 重排）；↑↓ 按钮交换相邻项。任一方式重排后：写设置 → save → 调 host 重排笔记 → `this.update()` 重建行
4. **槽位交换语义**：笔记里每种 view 的第一个块占一个槽位；重排 = 按 statsOrder 把块内容（含用户改过的参数，逐字保留）重新填入这些槽位；槽位之间的用户文字、空行原样不动；同 view 的第二个及以后的块（只可能来自手抄）原地不动
5. **插入定位**：`insertStatsBlock(text, view, order)` 在既有受管块之间按 order 找位置——插在「order 中排在它前面、且已存在的最后一个块」之后；前面没有就插在「排在它后面的第一个已存在块」之前；一个受管块都没有才追加末尾。无 order 参数时保持旧行为（追加末尾），兼容既有调用
6. 笔记不存在时重排 = 静默 no-op（不建文件）；重排失败落 Notice，设置顺序照常保存（先 save 后 sync，与开关同序）
7. Restore defaults 只重置 statsOrder 设置值，不触发笔记重排（延续「Restore 不是拨动、不对账」裁量）；下次排序或开关动作时笔记跟随
8. 加载时净化 `statsOrder`：过滤未知 view、补齐缺失 view（坏 data.json 不产生 NaN 顺序）；loadSettings 的 Object.assign 共享引用问题——数组须像 Record 字段一样重拷贝

## 5. 边缘情形与实现裁量

1. 受管块 = 5 种 view 各自在笔记里的**第一个**活块（围栏扫描复用现有 CommonMark 扫描器）；文档示例围栏里的块不算
2. 槽位内容长度不一（用户加过参数行）：按行重建，槽位区间整段替换为目标块的原始行，后续行自然平移
3. 0 或 1 个受管块：重排 no-op，原文逐字返回
4. ↑↓ 到边界：首行 ↑ / 末行 ↓ 禁用（setDisabled）
5. 拖拽预览用 FLIP 让位动画（**修正案 2026-12-21，用户反馈指示线生硬**）：dragstart 缓存各行原始 rect 与行高；dragover 按指针过行中点算落点，被越过的行以 translateY 平滑让位（150ms 过渡），源行半透明留在原槽；drop 提交真实重排，dragend 取消则动画归位、不留残态。几何为纯函数（src/ui/statsDrag.ts：dragInsertBefore/dragVirtualTarget/dragShift），落点语义不变（被拖行落在目标行上方）
6. 移动端不渲染 draggable 行为差异无需特判——HTML5 DnD 在触摸端天然不触发，按钮兜底
7. 措辞冻结契约测试同步：5 行由 toggle 控制行变为 render 行（controlDefs 计数 38→33，fullRows 不变），行 name/desc 文案不变

## 6. 实现触点

1. **纯逻辑**（src/records/statsNote.ts 扩展，零 obsidian import，TDD）：
   - `normalizeStatsOrder(raw: unknown): StatsViewName[]`
   - `reorderStatsBlocks(text: string, order: readonly StatsViewName[]): string`
   - `insertStatsBlock(text, view, order?)` 增可选第三参
   - tests/statsNote.test.ts 扩展：槽位交换保全用户文字/参数、不同长度块、重复块只移首、0/1 块 no-op、插入定位三种情形、normalize 净化
2. **设置层**：Settings + DEFAULT_SETTINGS 加 statsOrder；SettingsHost 加 `reorderStatsNote?(order: StatsViewName[]): Promise<void>`；Stats 组 5 行改 render（手柄 + 开关 + ↑↓）；重排入口 `moveStatsView(view, toIndex)`：写数组 → save → host.reorderStatsNote → update
3. **胶水层**（main.ts）：`reorderStatsNote` 实现（笔记存在才 vault.process(reorderStatsBlocks)，try/catch Notice）；`syncStatsNote` 的插入改传 `this.settings.statsOrder`；loadSettings 重拷贝 statsOrder + normalize
4. **样式**（styles.css）：拖拽手柄、↑↓ 按钮、dragover 指示类
5. **三语 README**：Stats note 小节补排序说明（拖拽/按钮、顺序持久化、重开插回原位）；Settings 表格 Stats 行描述更新；GUI 清单补项

## 7. 验收

1. `npm test && npm run build && npm run lint` 全绿（纯逻辑 TDD 先红后绿）
2. GUI 活体：拖拽 Heatmap 到末位 → 设置行序与笔记块序同步变化；↑↓ 按钮同效；块间用户文字与改过的参数保全；关再开 Week → 插回顺序位置而非末尾；笔记删除时排序静默 no-op；移动端以按钮验证（或桌面模拟窄屏）
3. 三语 README 同步；品牌红线（禁 pomodoro）自查