# 面板组件化渲染 + 圆环连续动 设计

日期：2026-12-16
状态：待用户批准
范围：方案 2（轻量组件化）＋圆环连续动（brainstorming 选定 scope 2）

## 1. 意图与为什么

苹果钟后续要持续加功能（focus 结束的眼保健操/喝水/起身提醒卡通动画、focus 中努力工作的卡通角色、圆环颜色/样式可改乃至物理秒表样式、圆环下方小树等）。当前面板是「高频全量重渲染 + 签名跳过补丁」：`TimerView.render()` 被时钟链（每秒）、引擎事件、Presence 轮询（每 3 秒）高频调用，每次重算约 10 个区域，但每秒真变的只有 3 个（时钟数字、圆环偏移、对端倒计时）。其余区域被迫每秒重算，其中的有状态 DOM（圆点脉冲、树枝动画、按钮点击、标题/速记焦点）反复被重建踩坏——git 历史里 c50a1d7（twig 动画重置）、37785b3（按钮点击被吞）、5c0706f（圆点脉冲卡顿）、40219aa（长短秒）、3ee8b77（跳秒 off-by-one）全是这条接缝的产物。

用户诉求：**从根上拆掉这条接缝，建立能随功能数扩展、不攒技术债的渲染结构**，而不是再打补丁。同时圆环现在每秒才变一次、很生硬，要改成连续平滑。

## 2. 目标 / 非目标 / 反目标

目标：
1. 把面板拆成「各管各 DOM、各自更新节奏」的轻量组件；加新功能 = 加一个独立组件，碰不到别人
2. 支持多更新节奏共存：连续（按帧，圆环/未来卡通动画）、离散（按秒，数字）、结构（按状态事件，按钮/圆点/Peers 等）
3. 圆环按帧连续平滑插值，治掉「生硬」
4. 完整保留现有行为：时钟点击编辑/滚轮调时、速记行、联机 Peers、多窗口/弹出窗、圆点/树枝动画、暗色主题、窄栏

非目标：
1. 不实现那些随手想的卡通功能（角色/小树/提醒动画）——本次只立架构 + 圆环连续动，卡通功能日后按组件接入
2. 不引入重型响应式框架（signals 库等）——轻量组件契约 + 薄分发器即可
3. 不改引擎、记录格式、Presence 协议、品牌用词

反目标（即便技术上行得通也算失败）：
1. 破坏时钟编辑/联机/多窗口/动画中任何一项现有行为
2. 大爆炸式重写导致长时间不可验证
3. 过度抽象：为约 10 个元素造一套复杂响应式核心，本身变成新债
4. 圆环连续动引入可感知的卡顿或 CPU 浪费

## 3. 约束

1. 已上架社区插件（id apple-timer），改动须保行为、可增量验证
2. 纯逻辑（src/ui/viewHelpers 等）零 obsidian import，走 vitest TDD；obsidian 胶水层手动/CDP 自动化验证（工具链见 CLAUDE.md）
3. Obsidian ItemView 生命周期：DOM 建一次（buildSkeleton），组件须随 view 挂载/卸载，弹出窗是独立 view 实例
4. 记录行格式是对外契约，本次不动
5. 圆环 SVG：track + progress 两个 circle，progress 用 stroke-dasharray=RING_CIRCUMFERENCE、stroke-dashoffset 控制进度（viewHelpers.ts:6-17）；styles.css:47 现有 `transition: stroke-dashoffset 0.4s linear` 是「生硬」主因（每秒更新后只动 0.4s 冻 0.6s）

## 4. 备选方案与取舍

1. **拆两条渲染路径**（renderTime 每秒 + renderStructure 按事件）：治好今天的接缝，但 renderStructure 仍是上帝函数，随功能增长重新攒债；且「每秒一次」满足不了圆环连续动。**不选**——对长期加功能不够
2. **轻量组件化**（每区域拥有 DOM + 只更新自己 + 声明依赖 + 薄分发器，多节奏）：加功能边际风险恒定低，跨功能干扰归零，自然支持连续圆环与未来动画。前期成本中，可增量迁移压低。**选定**
3. **维持每秒全量 + 把签名补丁铺满**：继续打补丁，接缝还在，与诉求相反。**不选**

scope 选择（用户定）：在方案 2 内选 **scope 2 = 重构整个面板进组件模型 + 圆环连续动**。不做纯保行为重构（scope 1，生硬未治），也不提前做卡通组件（scope 3，功能未定）

## 5. 设计

### 5.1 组件契约（轻量）

每个面板区域是一个组件，拥有自己的 DOM 与更新逻辑：
- `mount(host, ctx)`：建一次自己的 DOM
- `update(state)`：离散更新，只写自己的节点（结构组件按状态事件；数字组件按秒）
- 可选 `frame(nowMs)`：连续更新（圆环；未来卡通动画）
- 可选 `start()/stop()`：动画生命周期（随 phase 启停，不被渲染重建打断）
- `dispose()`：卸载清理

纯逻辑（状态派生、圆环偏移、数字边界、对端插值）留在 viewHelpers（零 obsidian import，TDD）；DOM 组件是薄胶水，放新模块 `src/ui/panel/`（或 timerView 内分文件），避免 timerView 继续膨胀成上帝文件。

### 5.2 状态契约

分发时组装一个 `PanelState` 快照，组件声明自己读哪些切片：
- time 切片：{ remainingMs, totalMs, running, phase, endsAtMs }
- structure 切片：{ phase, running, interruptions, cycleIndex, cycleFallen, title, anchor, settings 子集, presence }

### 5.3 多节奏分发器（核心）

三个入口，取代今天「一个 render 被所有源高频调用」：
1. `tickFrame(now)`：共享 rAF 循环 → 连续组件.frame(now)。**仅当有连续组件活跃时运行**（圆环 running 时）；idle/paused/关闭即停，省 CPU
2. `tickSecond()`：现有整秒对齐时钟链（含 3ee8b77 的 overshoot 修复）→ 数字组件离散秒翻
3. `renderStructure(state)`：引擎事件/Presence 数据到达/UI 动作 → 结构组件.update(state)，并同步刷新一次数字+圆环

关键不变量：**结构组件的 DOM 只在状态事件被重建；连续/离散时间组件不碰结构 DOM**。有状态 DOM（动画/输入/点击）只被自己的组件在正确节奏下写，跨功能干扰归零。

两处澄清（builder-check 后定，见 §8）：
- 「干扰归零」指组件不重建/不写彼此的 DOM，**不禁止**点击时读共享交互状态或共享 view 级状态（§8 R4）
- 对 Peers 这类「时间派生结构」（stale/lastSeen 每秒变、不依赖新数据），放宽为「模型变化即事件」：每秒重算模型属时间节奏，DOM 结构仍只在模型结构变化时重建（§8 R1）

### 5.4 组件划分

时间组件：
- 圆环组件：拥有 progressEl；running 时订阅共享 rAF，每帧 remaining=endsAt-Date.now() → ringDashOffset → setAttribute；paused/idle/waiting 停订阅、一次性设偏移（paused 剩余 / 满环）。**移除 styles.css:47 的 stroke-dashoffset 过渡**（rAF 提供平滑，过渡反而造成滞后/一顿一顿）
- 数字组件：拥有 clockEl；按秒翻（沿用整秒链 + overshoot）；clockEditing 时跳过 setText（保留现有编辑守卫）
- 对端倒计时：Peers 组件的时间侧面——在已有 peer-clock span 上按秒 setText 插值，不重建卡片

结构组件（仅状态事件更新）：
- 按钮、圆点/树枝（拥有脉冲/增量动画，状态没变不重建）、Peers 卡片结构、锚点行、标题输入、今日统计、阶段标签、速记行

### 5.5 圆环连续动机制

- 选 rAF 而非 CSS 过渡：rAF 每帧写真实当前偏移，无滞后、无需管理过渡启停，且**确立「连续组件」原型**供未来卡通动画复用（一个共享 rAF 循环驱动所有连续组件，非每组件一个循环）
- 纯插值是线性的（ringDashOffset 已有、已测）；价值在节奏与生命周期，不在数学
- 每帧一次 setAttribute，开销可忽略；ticker 仅在 running+可见时跑

### 5.6 保行为要点

- 时钟编辑/滚轮：数字组件 editing 守卫保留；waiting 态圆环=满环（remaining=total），编辑改 plannedTotal 后圆环仍满环、数字显示编辑值
- 多窗口/弹出窗：每个 TimerView 实例有自己的组件与 rAF 订阅，随 ItemView 生命周期 mount/dispose
- 联机：Peers 卡片结构按数据到达重建，对端倒计时按秒插值（时间侧面），二者分离
- 动画：圆点脉冲/树枝增量动画归圆点/树枝组件所有，仅状态变化重建 → 动画存活

### 5.7 增量迁移（压风险）

1. 立组件契约 + 分发器骨架，先把圆环+数字迁成时间组件（圆环连续动）——交付 scope 2 的平滑圆环并验证多节奏
2. 逐个迁结构区域（按钮/圆点树枝/Peers/锚点/标题/统计/阶段/速记），随之删除失去存在理由的签名补丁（buttonsSignature/appleRenderUnchanged/twigRenderUnchanged 的「每秒跳过」用途）
3. 每步独立验证（纯逻辑单测 + GUI 活体/CDP），不攒到最后一次性验

### 5.8 测试策略

- 纯逻辑 TDD：组件状态派生、圆环偏移、数字边界（含 3ee8b77 回归）、对端插值、分发器节奏逻辑（用 fake clock/rAF seam）
- DOM 胶水：手动 + CDP 自动化（重建 /tmp/at-gui 工具链），重点验时钟编辑/滚轮、联机、多窗口、动画存活、圆环平滑、暗色/窄栏
- 全套 npm test + TZ=UTC 复跑 + lint + build 门禁

## 6. 留给实现者决定

1. 组件接口的精确形状（class vs 工厂函数）、文件组织（src/ui/panel/ 拆分粒度）
2. 分发器与共享 rAF 的具体实现、可测试 seam（clock/rAF 注入）
3. 迁移顺序细节与每步验收清单
4. 签名补丁删除的精确边界（哪些纯为每秒重建而存在、哪些仍防冗余结构渲染）
5. 圆环 paused/idle 切换时 rAF 订阅启停的精确时机

## 7. 风险

1. 迁移破坏现有行为 → 增量 + 每步验证 + 保行为清单（§5.6）
2. rAF CPU → ticker 仅 running+可见时跑，idle/paused/关闭即停
3. 过度抽象 → 轻量契约，不造框架；纯逻辑与薄胶水分离
4. 弹出窗/多实例 rAF 泄漏 → 随 view dispose 停订阅

## 8. 评审决议（builder-check 后由设计者拍板，用户可否决）

独立评审以「实现者」视角读文档+代码后提出 4 个会改变架构的问题，对照用户意图（保行为/不过度抽象/不浪费 CPU/可扩展）裁决如下：

### R1 Peers 是「每秒重算模型 + DOM diff」，不是「到达重建 + span ticker」
现状 renderPeers 每次 render 都重算 mergeByPerson(slots, Date.now())：stale 灰化（阈值 max(15s,5×poll)）、lastSeen 分钟递增、dot 颜色、卡片排序全是时间派生，不依赖新数据到达。连接退避最长 30s（client.ts BACKOFF_CAP_MS）期间无 room 到达，若「仅到达重建」会让 stale/lastSeen 冻结最长 30s＝可感知回归。
裁决：Peers 组件每秒重算模型（属时间节奏），DOM 做 diff——结构部分（人员集合/名字/相位/标题/任务）变了才重建卡片，时间派生部分（倒计时文本/stale class/lastSeen/dot 颜色/排序）每秒在已有节点上更新。对端倒计时仍走 getPresence()→mergeByPerson→interpolateRemaining 的双段 age 公式，不在旧模型上本地递减（避免 2026-12-13 修过的向上跳）。不变量对 Peers 放宽为「模型变化即事件」（§5.3 已注）。

### R2 分发器须补三个结构入口，main.ts 相应接线（保行为必需）
今天靠每秒全量 render 兜底、新模型下无入口的三类刷新：① 设置变更（saveSettings 不 emit、setConfig/setTitle 不 emit；watchPeers 开关、panelCycleStyle 圆点↔树枝、longBreakInterval/focusMinutes、waiting 态 plannedTotalMs）；② 锚点行跟随（idle/break 回退 getActiveFileAnchor，切笔记无引擎事件，面板今天未接 active-leaf-change/file-open）；③ 今日统计跨午夜（getTodayStats 的 dayKey 清零重载今天由每秒 render 触发）。
裁决：新增 settings-change、workspace active-leaf-change/file-open、day-change 三个结构入口并接线 main.ts。今日统计/锚点行是结构组件，由这些事件驱动。scope 2「重构整个面板」隐含包含这些必要接线；不补就是设置不生效/锚点不跟随/统计不跨天三类回归。

### R3 多窗口 rAF：每 view 一个、绑自身 window、可见性轻量检测、mount 可重入
① 归属：rAF 每 view 一个，绑 contentEl.ownerDocument.defaultView——弹出窗用自己的 window，主窗最小化/遮挡不冻弹出窗圆环（现有 setTimeout 跨窗照常，但 rAF 主窗停摆会冻弹出窗，必须绑自身）。
② 可见性：ticker 仅 running 且 view 可见时跑。用轻量信号（containerEl 可见性，IntersectionObserver 或 workspace layout 事件）暂停/恢复，折叠侧栏不烧帧（反目标 4）；不靠浏览器原生节流（折叠侧栏在可见窗口里原生不节流 rAF）。
③ 活实例重建：buildSkeleton 防御 popout/leaf 复用（6c592bb），组件 mount 须可重入——先 dispose 旧组件再 mount；contentEl 换 ownerDocument 时 rAF 重绑。

### R4 保留薄 view 级交互层，不造新状态机制
共享 UI 状态（pendingAnchor/noteArmed/clockEditing）与点击时跨组件读 DOM（Start 读 titleInputEl.value——setTitle 不 emit，快照可能旧；Pick 写 pendingAnchor、Start 消费；Interrupted arm 速记行并 focus；clockEditing 相位变化时取消）保留在组件之外的 view 级交互层，组件经 ctx 访问。
裁决：「干扰归零」＝组件不重建/不写彼此 DOM，不禁止点击时读共享交互状态。保留薄交互层＝薄胶水；全部经分发器/快照路由＝造新状态机制，触反目标 3。选前者。