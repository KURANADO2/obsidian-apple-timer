# 2.2 收尾一句话（wrap-up note）设计稿

日期：2026-12-17
状态：已获用户确认（2026-12-17）
路线图位置：2.1 一期 → 2.3 → **2.2（本单）** → 2.1 二期

## 1. 意图与背景

focus 时段完成后，面板可选地问一句「推进了什么？」，用户答一句话就落盘。账本从时间账升级成进度日记：三个月后回看，不只知道投了多少分钟，还知道那些分钟换来了什么。零 AI、纯仪式感、非阻塞、可跳过

## 2. 目标 / 非目标 / 反目标

**目标**
1. done 的 focus 结束后，面板内联自动展开一行输入，答一句可选的进度注记
2. 注记作为账本记录行下的缩进子行落盘，任务子行契约零改动
3. 可一键跳过；不挡自动休息/自动专注；输入跨每秒重渲染不丢字
4. 旧数据逐字节兼容；dataview 可查（FLATTEN file.lists）

**非目标**
1. 不做注记的事后编辑 UI（账本 append-only，手写改文件是用户自由）
2. abandoned 时段不问（用户拍板：仪式感是完成时的奖励，不是失败时的盘问）
3. break 记录永远没有注记
4. 不做「从任务侧回看注记」的视图——数据经 anchor 字段已可关联，视图留给日后（2.1 二期或独立单）

**反目标（做了就算失败）**
1. 模态框挡自动流程
2. 记录悬着等用户答完才落盘（崩溃丢账）
3. 注记文字出门（presence 共享）
4. 任何用户可见字符串出现 pomodoro

## 3. 已拍板决策（用户确认）

1. **存储路线：只写账本子行**。任务子行保持「一行一个时段」原样；中断速记已在账本子行，推进注记同款落点，单一数据源。任务侧回看日后可经 anchor 关联做视图，不靠复制数据
2. **只问 done**，abandoned 不问
3. **不抢键盘焦点**（评审挑出的唯一问题，用户拍板）：输入行自动展开但不 `focus()`，想答先点一下输入框。彻底杜绝「focus 完成瞬间用户正在编辑器打字，键盘输入流进面板输入框、一个回车把半句话永久写进 append-only 账本」的事故；与「零压力仪式不追人」一致。代价：多一次点击；Esc 提示只在输入框持有焦点时生效，未点进去时用 Skip 按钮
4. 其余小决策采纳 AI 提案（见 §11 AI 拍板项）：内联提示、存活窗口、Esc 跳过、隐私不出门、`note::` 子行格式、设置开关默认开

## 4. 考虑过的路线（Approaches）

1. **划掉重写账本末行**（补 note 字段到记录行）：实现最简单，但破坏 append-only 约定（spec §5.2），多设备同步覆盖风险真实存在，需用户拍板接受例外——未采纳
2. **任务子行优先＋账本子行兜底**：符合需求原文「追加到任务子行」，但两套格式契约都要同步测试与三语 README，任务子行变长/嵌套膨胀，且数据两处存放——未采纳
3. **先问再写**（答完才落盘）：用户不答记录悬着、崩溃丢账、挡自动流程——评估阶段已否决
4. **只写账本子行**（采纳）：2.1 中断速记先例原样照搬，记录行本身零改动，任务子行契约零改动，无锚定时段天然有家。代价：提交时记录可能已不在文件末尾（休息记录/同伴复制插在后面），需要定位插入而非盲目 append（§6）

## 5. 格式契约

### 5.1 写入格式

记录行本身**零改动**。新增一种子行，挂在所属记录行下（中断子行之后）：

```markdown
- 🍎 (title:: 写周报) (start:: 2026-12-17T09:00:00+08:00) (end:: 2026-12-17T09:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus) (anchor:: [[工作/周报.md^apple-x7k2m9]])
	- (distraction:: 回消息) (type:: external) (at:: 09:12)
	- (note:: 初稿完成，还差数据核对)
```

1. 子行形状：`\t- (note:: 文字)`，前导 tab 由写入层按账本现状处理（账本子行不做任务子行那种 re-indent，与中断子行一致用 `\t`）
2. 文字走 `sanitizeTitle` 同款清洗（与标题/中断文字一致，括号等破坏字段的字符被处理）
3. **刻意不带 `at::` 字段**：中断子行必有 `(at:: HH:mm)`，两种子行天然区分，现有中断解析逻辑一行不动
4. 一条记录至多一条注记子行；空文字（清洗后为空）不产生子行
5. 字段名 `note`，dataview 内联字段，FLATTEN file.lists 可查

### 5.2 解析规则（parseRecordLines 扩展）

1. 记录行之后、以空白 + `- ` 开头、含 `(note:: …)` 且**不含** `(at:: ` 的行视为注记子行，挂到最近一条成功解析的记录
2. 同时含 `note::` 与 `at::` 的行按中断子行处理（at:: 优先，现有行为不变）
3. 首条生效：同一记录已挂注记后再遇注记子行忽略（手写重复不崩）
4. 孤儿子行（无前置成功记录）忽略；形似记录但解析失败会断链（与 2.1 评审风险 3 同款规则）
5. 旧内容（无注记子行）解析结果与现在逐字节一致
6. `SessionRecord` 增加可选字段 `note?: string`，无注记时缺省，legacy 形状不变（interruptionNotes 先例，src/types.ts:57）

### 5.3 下游零影响

1. 热力图/果园/徽章：现有解析逐行匹配 `- 🍎` 开头，缩进子行天然跳过（2.1 已验证的同款结论）
2. RecordIndex：mtime 缓存键，文件变了自动重读，注记字段随记录进索引
3. presence：`recordToWire` 显式挑字段，**零改动**，注记永不出门；同伴复制落地的记录无注记
4. 任务子行（formatTaskChildLine/insertTaskChildLine）：**零改动**
5. 引擎（src/timer/engine.ts）：**零改动**，focus-completed/focus-started 事件已存在

## 6. 写入机制（RecordStore 新方法）

`writeWrapUpNote(r: SessionRecord, note: string): Promise<boolean>`

提交时刻记录可能已不在文件末尾（break 记录先落了、同伴复制插了队），分两条路径：

1. 定位：按 `(start:: 字面量)` + `(end:: 字面量)` + author 一致（r.author 非空时要求 `(author:: X)` 相同；为空时要求记录行无 author 字段）找到记录行。start+end 精确到秒，同一 author 下实际唯一
2. **append 路径**（常见）：该记录是文件最后一条记录行（其后只有它的子行/空行）→ `io.append` 追加子行，账本保持纯追加
3. **插入路径**（少数）：后面已有别的记录 → `io.modify` 在该记录的连续子行块（后续所有空白 + `- ` 行，含用户自己的嵌套子弹）之后插入一行。**已有行逐字节不动**，只插新行——append-only 的意图（不重写既有内容、同步不打架）保持
4. 幂等守卫：该记录已挂注记子行 → 不写，返回 true（双面板竞态/重复提交安全）
5. 记录找不到（文件被删/行被手改）→ 返回 false，main 弹 Notice 告知，不静默吞
6. 文件路径按 `r.startMs` 走 rotationFilePath（跨午夜提交仍写进记录所属的旧文件）
7. enableLogging off / 清洗后文字为空 → 不写，返回 false
8. IO 错误向上抛（与 write 同款约定），main 弹 Notice，pending 保留可重试

## 7. 状态与 UI

### 7.1 待答状态放 main（插件层），不放面板

`private pendingWrapUp: SessionRecord | null`

1. focus-completed 且 store.write 成功 且 `askWrapUpNote` 开 且 `enableLogging` 开 → 置为该记录
2. focus-started → 清空（存活窗口结束，未提交文字丢弃——速记框同款跨 phase 丢弃先例）
3. 提交成功 / 显式跳过 → 清空 + refreshUI
4. **不持久化**：data.json/snapshot 零改动，重启后提示消失（瞬间仪式，不值得进快照；AI 拍板）
5. handleRestart 的过期补记**不触发**提示（补记的是很久以前的时段，开机盘问很怪；AI 拍板）
6. 双面板共享同一 main 状态：任一面板提交/跳过 → refreshUI → 两面同步收起；面板关闭重开仍在窗口内 → 提示重现（状态在 main 不在面板）

### 7.2 面板组件（createWrapUpComponent）

照 createNoteComponent 先例（structure.ts:302）：骨架常驻、隐藏待武装，每秒重渲染不吞字

1. 挂载位置：note 行之后、apples 之前（timerView.ts 骨架顺序）
2. PanelState 增加结构切片 `wrapUpPending: boolean`（main 经 deps getter 注入，getPresence 同款模式）；组件只读布尔，记录本体在 main
3. deps 增加 `submitWrapUp(text: string): void` 与 `dismissWrapUp(): void`
4. 展开时大致长这样（break 等待期/休息中）：

```
Break  5:00   [Resume] [Skip break]
What moved forward? (optional)
[ 初稿完成，还差数据核对________ ]
[Save] [Skip]   Esc = skip
```

5. 键盘：有字回车＝提交；空回车/Esc＝跳过；IME 组合键一律不动作（noteKeyAction 先例，错提交在 append-only 账本里是永久的）。键盘监听挂在 input 上，**展开时不自动 focus()**（§3.3）：未点进输入框时 Esc/回车不生效，跳过走 Skip 按钮
6. 防御性收起：phase === 'focus' 时隐藏（main 已在 focus-started 清状态，双保险，note 组件同款）
7. 提示文案全英文（现有面板 UI 一致），禁 pomodoro

### 7.3 存活窗口语义

从 focus 完成起，到下一个 focus 开始止：覆盖休息等待（autoStartBreak off 时可无限长）、休息中、休息结束后的空档。开了自动休息＋自动专注的用户有整个休息时长来答；主动 skip-break 直接进下一段的人错过就错过——零压力仪式不追人

## 8. 设置

1. `askWrapUpNote: boolean`，默认 `true`（DEFAULT_SETTINGS）
2. 设置页 toggle，放 writeTaskChildLine 附近（logging 相关区）：名称「Ask what moved forward」，描述「After a focus session completes, offer an optional one-line progress note in the panel」
3. 关掉完全不弹；运行中切换经 saveSettings → refreshUI 立即生效

## 9. 契约同步义务

1. tests/recordFormat.test.ts：round-trip + legacy 用例更新（§10）
2. 三语 README（README.md / README-CN.md / README-JP.md）Data format 节：注记子行样例与字段说明；功能节提一句收尾注记；链接一律绝对 URL
3. dataview 活体验证（格式改动前置义务）：note 字段 chip 渲染、FLATTEN file.lists 可查、现有记录行查询不受影响；GUI 工具链 /tmp/at-gui/cdp.mjs（接口：`node cdp.mjs list | eval '<js>' --target <substr> | shot <png> --target <substr>`），验证完请用户普通重启 Obsidian 关 9222 端口

## 10. 测试与验证

**纯逻辑 TDD**（零 obsidian import，vitest）：
1. format：注记子行各组合（纯文字/清洗/空文字不产出）、解析挂载（注记单独/与中断子行共存/顺序）、at:: 优先、首条生效、孤儿忽略、断链、legacy 逐字节不变、round-trip
2. store：append 路径（记录在末尾）、插入路径（break 记录在后/同伴记录插队）、找不到返回 false、幂等守卫、logging off 零写入、空文字零写入、跨午夜 rotation 归属
3. viewHelpers：wrap-up 键盘动作（IME 守卫、空回车跳过）
4. settings：默认值
5. `npm test` 全绿（含 dst 门禁）＋ `TZ=UTC npm test` 复跑同绿；`npm run lint` 0 errors；`npm run build` 绿

**GUI/CDP 验证**：
1. focus 完成自动展开且**不抢焦点**（编辑器焦点保持不动）；点击输入框后输入跨每秒重渲染不丢字
2. Save → 账本出现注记子行（append 与插入两条路径都验）；Skip/Esc → 无子行
3. 不挡自动休息/自动专注；下一个 focus 开始提示收起、未提交文字丢弃
4. 双面板同步收起；面板重开提示仍在
5. 设置关掉不弹
6. dataview chip 渲染 + FLATTEN 查询（§9.3）

## 11. AI 拍板项（用户已概括采纳，逐项可推翻）

1. 内联提示而非模态（非阻塞硬要求）
2. 存活窗口到下一个 focus 开始止，跨 phase 丢弃未提交文字
3. Esc/空回车跳过 + 显式 Skip 按钮
4. 隐私：note 永不出门，recordToWire 零改动
5. 子行不带 at::，与中断子行天然区分
6. 不持久化待答状态，重启即消失
7. 过期补记不触发提示
8. 插入路径只插新行不动既有行；幂等守卫防重复
9. 提交失败保留 pending 可重试

## 12. 留给实现者

1. PanelState/deps 的具体接缝走法（照 getPresence 模式，计划阶段定）
2. 键盘动作复用 noteKeyAction（评审已核实语义完全吻合：有字回车提交/空回车与 Esc 跳过/IME 守卫）
3. CSS 类名与样式细节（照 at-note-row 先例）
4. 插入路径「连续子行块」的精确边界实现（空行终止）