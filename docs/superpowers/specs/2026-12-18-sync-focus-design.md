# 同步专注（Presence 2.0 · 4.1）设计

日期：2026-12-18
状态：待用户批准
范围：仅 4.1 同房间同步专注；4.2 果园互访暂缓（用户未完全想好）；集合通知/铃声不做（留给后续通知统一优化）

## 1. 意图与背景

把现有「互看面板」升级为「一起专注」：房间内一人发起「T 时刻一起开始」，其他人显式加入，倒计时对齐、集合时刻一起进入专注。心理学依据是 body doubling——有人默默陪着干活，启动阻力显著下降，对 ADHD 用户尤其有效。自建小房间 + 同步专注的组合市面上没有

现有底子（已核实源码）：
- `PresenceClient`（src/presence/client.ts）轮询信使：每 pollIntervalSec 秒 POST 自己的状态、GET 房间快照；引擎事件触发 250ms 防抖的立即广播
- 中继（relay/relay-core.mjs + apple-presence-relay.mjs）是内存黑板：Map<slotId, Slot>，零落盘，重启全忘；validatePresenceMessage 校验、upsertSlot 存储、renderRoom 按 ?me= 拆私袋
- 房间快照带 `relayNow`（中继此刻 epoch ms）——钟差对齐的现成锚点
- 按人 opt-in 私袋（title/task/recs）是隐私红线；本功能的邀请是纯协调元数据，不走私袋
- 引擎 `startFocus` 仅在 idle 生效；专注已有一次性时长覆盖槽 `pendingFocusMs`；`abandon()` 走现有落果记录路径、`skipBreak(autoStart)` 可跳过休息

## 2. 目标 / 非目标 / 反目标

目标：
1. 房间内任何人可发起「T 时刻一起开始」的邀请，可选提前量
2. 接收者显式加入；双方倒计时按钟差校正后显示一致
3. 集合时刻「到点让位」：当前专注中断（记落果）、休息跳过，无缝切入同步专注
4. 发起人可见加入人数；双方可退出/取消，实时反映
5. 面板大圆环下方一行小字倒计时（不用圆环，太占地方）

非目标：
1. 4.2 异步果园互访——暂缓，未立项
2. 集合时刻的通知/铃声——用户计划后续对所有通知/铃声统一优化（start focus / focus done / start break / break done / 集合各事件独立设置、自定义通知声），本期不做，避免冲突
3. 跨房间、陌生人匹配、公开大厅
4. 承诺跨重启持久化——v1 内存态，重启 = 退出
5. 毫秒级时钟同步——秒级对齐足够（见 §6 钟差）
6. 完整周期对齐（长休息间隔等）——二期只对齐专注 + 紧随休息，见 §9

反目标（做成了也算失败）：
1. 未经显式点头自动开始任何会话
2. 无警告中断用户会话——加入前必须明示「当前专注剩 N 分钟，到点将中断（记落果）」
3. 邀请通道泄露标题/任务/记录——invite/joined/synced 字段只含协调元数据
4. 中继长出新状态机/新端点/落盘——保持笨黑板
5. 集合启动依赖中继可达——承诺一旦加入就是本地承诺，断网也到点开始

## 3. 约束

1. 轮询架构无推送：邀请传播延迟 ≈ 一个轮询周期（几秒）+ 引擎事件防抖；提前量下限 30 秒保证无感
2. 协议 v1 加可选字段向后兼容；中继会丢弃不认识的字段 → **部署顺序必须先升中继再发插件**
3. 品牌规则：一切用户可见字符串禁 pomodoro；命令 ID 不带 apple-timer- 前缀（Obsidian 自动挂插件 id 下）
4. 记录行格式不变：让位中断走现有 abandoned 记录路径，dataview 契约零影响
5. 纯逻辑零 obsidian import、vitest TDD；obsidian 胶水层走 GUI 自动化验证（/tmp/at-gui/cdp.mjs 双 vault）
6. 集合时刻是绝对 epoch ms，与时区无关；涉时区断言须 TZ=UTC 复跑（CI runner 是 UTC）
7. 发版三处版本号同步（manifest.json / package.json / versions.json），裸版本号 tag

## 4. 方案对比

**A. 邀请搭 presence 便车（选定）**：发起人的 presence 载荷捎 `invite` 字段，中继照旧校验转发，不加端点。优点：零新端点、复用现有广播/防抖/TTL 驱逐、中继保持笨黑板、协议两端一次改齐。代价：传播延迟 = 轮询周期（提前量 ≥30s 下无感）；邀请生命周期绑定发起人在线状态——发起人掉线槽位被 TTL 清掉、邀请消失。这个代价语义上可接受：「发起人离开了房间」，加入方被释放并看到提示

**B. 中继房间事件端点**（POST /invite + 房间级事件状态）：邀请可在发起人离线后存活，语义更「房间级」。代价：中继长出新状态机与新端点，破坏笨黑板架构，改动面与测试面显著更大。v1 不需要离线存活，未来真要再升级

**C. 带外协调**（手动约定 / URI 互发）：零开发但无产品价值，不构成「一起专注」体验

选 A。用户已认可便车思路

## 5. 用户已拍板的行为

1. **到点让位**（核心规则）：点「加入」= 立刻锁定承诺（面板进入倒计时、发起人看到已上车），但当前会话干到约定时刻才让位——专注被中断记落果、休息直接跳过，然后无缝切入同步专注。不做「点击即掐」（浪费快完成的会话 + 干等窗口），也不做「忙的人不能加入」（原缺陷）
   > 例：21:00 发起「21:05 一起开始」，小明专注还剩 12 分钟（21:12 自然结束），21:01 点加入 → 继续干到 21:05 → 中断（剩 7 分钟未完成，记落果）→ 立刻与大家一起开始
2. **知情同意**：加入按钮旁明示代价，且文案与实际后果一致（终审 I4）：专注中「你当前的专注还剩 7 分钟，21:05 加入时会中断它（记为落果）」；休息中「你的休息（剩 N 分钟）将在集合时跳过」（休息不落任何记录）；警告只在加入前出现，不常驻
3. **倒计时期间手动开新专注**：承诺仍有效，到点照样让位（规则统一：集合时刻非空闲一律让位，无例外分支）
4. **小字行**：大圆环正下方一行小字（约 40 字符宽），四种状态：
   ```
   ① 收到邀请未响应：小明邀你 21:05 一起专注 · 还有 04:32  [加入] [忽略]
   ② 已加入：⏳ 21:05 与小明一起专注 · 还有 04:32 · 退出
   ③ 到点集合：与小明一起专注中 · 3 人（圆环切到同步会话）
   ④ 发起人：21:05 一起专注 · 还有 04:32 · 2 人已加入 · 取消
   ```
   （UI 文案最终为英文，此处中文仅示意；状态③的人数 = 同 synced 标记的人数）
5. **集合时刻无通知/铃声**（见 §2 非目标 2）
6. **发起人也是参与者**：到点同样让位；［退出］/［取消］都广播出去，对方人数实时减
7. **同步会话记录 = 纯空记录**（用户 2026-12-18 拍板）：集合时刻自动开始的专注不写标题、不锚定任何文件（`startFocus({ title: '', anchor: null })`）。不做跨 view 读取面板输入框的通道；代价是这条 🍎 无任务关联，任务维度统计（calibration 等）看不到它——用户知情选择。让位路径测试断言空记录

## 6. 设计者判断（我的 call，用户可否决）

1. **邀请是房间级公开数据**（如 phase/today），不走按人私袋——它不含个人信息，只是协调信号。接收侧新增开关「接收同步专注邀请」（receiveInvites，默认开，仅 enablePresence 时生效）
2. **提前量预设**：30 秒 / 1 分钟 / 5 分钟 / 10 分钟，点发起弹小模态选择；30 秒是传播下限
3. **发起入口**：命令面板命令（ID 建议 `invite-room-focus`，文案建议 "Invite room to focus together"）＋ peers 区头部「一起专注」按钮
4. **时长采纳（一期范围）**：invite 携带发起人下次专注的计划时长 `focusMs`（毫秒，**支持非整分钟**——seconds mode 的 0.5 分钟、时钟编辑器的 MM:SS 都合法；发起时若已有 pendingFocusMs 覆盖取覆盖值，否则取设置默认）。加入者在**集合时刻的让位路径里**原子写入 `pendingFocusMs` 再 startFocus——倒计时期间不占槽，用户的轮盘编辑/手动专注照常作用于自己的会话；同步会话时长一律按邀请值（加入即同意该时长，想换时长就退出邀请）。休息时长/自动开始采纳放二期（引擎需加休息侧一次性覆盖槽）
5. **钟差**：offset = 本地收到时刻 − relayNow（本地快为正）；本地集合时刻 = startAtMs + offset（本地钟快，集合时刻在本地钟上读数更大）。**startAtMs 统一是中继钟上的 epoch ms**：发起人发起时先用自己的 offset 换算（startAtMs = 本地 now − offset + 提前量），发起人自己的让位定时器与接收方用同一公式——双端都校正，防止发起人钟快/慢导致集合错位。v1 取最新一次样本即可（Tailscale 内单程延迟几十毫秒，5 分钟提前量下不可感知）；|offset| > 24h 视为异常丢弃、尚无样本（中继不可达）时取 0，均退回本地钟。纯函数模块，假时钟 TDD
6. **加入/人数**：加入者 presence 带 `joined: inviteId`（至集合或退出）；发起人按 personId 去重计数。集合后参与者带 `synced: inviteId` 直到本次同步专注结束，小字行状态③按同 synced 标记计人数
7. **多设备**：加入是设备级点击，启动只发生在点击加入的那台设备；同一人的其他设备从房间快照看到 joined 状态，显示「已加入（另一设备）」，不重复启动、不重复让位
8. **承诺内存态**：Obsidian 重启 = 退出（joined 从广播消失、人数减）；v1 不持久化到 data.json
9. **邀请生命周期**：
   - 过期：邀请在 **startAtMs（集合时刻）即停止广播与展示**——集合后加入已被禁止，继续广播只会制造死邀请、并让已完成同步专注的参与者把旧邀请当新邀请重收（用户实测问题 1/2，2026-12-18 修订）；INVITE_GRACE_MS 仅保留给睡眠迟到定时器的容差判定（syncStartTooLate）
   - 顶替：同一发起人新邀请顶替旧的
   - 取消：发起人广播 `invite.cancelled: true`，标记搭后续广播捎带 60s（复用 settled records 的 carry-window 模式），确保轮询中的接收者能看到
   - 发起人掉线：槽位 TTL 驱逐 → 邀请消失 → 加入方小字行显示「发起人已离开，邀请取消」并释放承诺
   - 多人同时邀请：接收端小字行只显示最新收到的一条，其余忽略（v1 不做邀请列表）
   - **无声消失的统一释放规则**：释放承诺只认「新鲜房间快照里的正面证据」——发起人槽位没了（TTL 驱逐）、或槽位在但 invite 字段消失 / id 变了 / cancelled。自己断网（拿不到快照）不构成证据：承诺保留、到点本地启动（反目标 5）。发起人重启 Obsidian = invite 字段消失，接收方下次新鲜 GET 即释放；错过取消标记 60s 捎带窗口的，重连后按「invite 没了」同款释放——「掉线」与「字段消失」不是两套语义，是同一证据规则的不同输入
   - **承诺优先于新邀请**：已加入 A 时收到 B 的邀请，忽略新邀请（小字行保持承诺态）；释放/集合后才恢复「只显示最新」
10. **让位执行**（集合时刻，胶水层）：engine 非 idle → focus 调 `abandon()`（现有事件路径写落果记录）、break 调 `skipBreak(false)`（不触发继承的 autoStartFocus，避免偷会话）→ 然后写入采纳的 focusMs 并 `startFocus({ title: '', anchor: null })`（§5.7 纯空记录）；idle → 直接同款 startFocus。启动不依赖中继可达（反目标 5）
11. **断网期间的倒计时**：承诺是本地状态，轮询失败不影响本地倒计时与到点启动；连接点照常显示 retrying/failed
12. **inviteId**：`${personId}-${Date.now()}` 级别唯一性即可，格式留给实现
13. **功能门控**：同步专注要求 enablePresence && broadcastMyPresence && watchPeers 三者全开——收邀请靠 GET、广播 joined/synced 靠 POST，缺一会出「幽灵参与者」（加入了但发起人永远看不见）或「盲发起人」（发起了但看不到加入、也没有钟差样本）。入口（按钮/命令）在缺开关时禁用并提示去设置开启；receiveInvites 额外门控接收侧。inviteRow 数据走现有 presence 状态通路（watchPeers 关时该通路为 null，功能本就不可用，无需独立通路）

## 7. 线上协议变更

`PresencePayload`（src/presence/protocol.ts）加可选字段：

```ts
/** room-level synchronized-focus invite (public coordination metadata, no private data).
 *  startAtMs is on the RELAY clock; focusMs supports fractional minutes (seconds mode) */
invite?: { id: string; startAtMs: number; focusMs: number; cancelled?: boolean }
/** inviteId this device has joined (until start or leave) */
joined?: string
/** inviteId this device is synced with (during the synced focus) */
synced?: string
```

中继 relay-core.mjs 三处同步：
1. `validatePresenceMessage`：invite.id 字符串 ≤128、startAtMs 非负有限数（中继钟）、focusMs 正有限数（≤86400000 即 24h，**不要求整数分钟**——seconds mode 的 30 秒专注、时钟编辑器的 25:30 都合法）、cancelled 布尔；joined/synced 字符串 ≤128；形状不对的 invite 整体丢弃不沉没整条消息（与 private 条目同款宽容策略）
2. `upsertSlot`：presence 里透传三字段
3. `renderRoom`：公开字段直接透传（不进私袋）

常量两端同步（protocol.ts ↔ relay-core.mjs 头注释），tests/relayIntegration.test.ts 交叉校验。老插件不受影响（字段可选）；老中继会剥掉新字段 → 先升中继

## 8. 模块拆分与改动清单

新增纯模块（零 obsidian import，TDD）：
1. `src/presence/invite.ts` —— 邀请生命周期状态机（发起人/接收者双视角）：过期、顶替、取消、掉线释放、joined/synced 计数（按 personId 去重）
2. `src/presence/clockOffset.ts` —— 钟差估计 + 异常 clamp + 本地集合时刻换算

胶水与接线：
3. `src/main.ts` —— 定时启动定时器（可注入假时钟）、让位执行、invite/joined/synced 广播接线、重启释放、receiveInvites 门控
4. `src/presence/client.ts` + `buildPresenceMessage` —— 载荷捎三字段；getConfig 透传 receiveInvites
5. `src/presence/peerStore.ts` —— 按人合并时携带 invite/joined/synced（供面板与计数）

面板（组件化架构，2026-12-16 设计）：
6. `src/ui/panel/inviteRow.ts` —— 新 PanelComponent：四态小字行，onSecond 刷倒计时，结构门控重建；注册进 dispatcher
7. `src/ui/panel/types.ts` / `structure.ts` / `src/ui/timerView.ts` —— PanelState 扩展 invite 字段、组件注册
8. `src/ui/panel/peers.ts`（或头部独立组件）—— 「一起专注」发起按钮
9. 发起模态（提前量预设）与加入前代价提示 —— obsidian Modal 胶水

设置与命令：
10. `src/settings.ts` —— receiveInvites 开关（Presence 区）
11. 命令注册（main.ts）—— `invite-room-focus`，无前缀、无 pomodoro

中继：
12. `relay/relay-core.mjs` 三处（§7）；`apple-presence-relay.mjs` HTTP 壳预期零改动

测试：
13. `tests/invite.test.ts`、`tests/clockOffset.test.ts`（新）；`tests/client.test.ts`、`tests/relayCore.test.ts`、`tests/relayIntegration.test.ts`、peerStore 与面板 DOM 测试（增）；engine 让位路径用例
14. GUI 双 vault 活体验证：发起 → 加入（忙/闲两态）→ 到点让位 → 对齐开始 → 退出/取消/发起人掉线 → 重启释放；验证后按约定让用户普通方式重启 Obsidian 关调试端口

## 9. 分期

**一期（本设计主体）**：邀请生命周期 + 钟差对齐 + 到点让位 + 对齐开始（focusMin 采纳）+ 小字行四态 + 人数 + 设置/命令 + 中继三处 + 测试
**二期（休息对齐）**：休息时长与 autoStart 采纳（引擎加休息侧一次性覆盖槽），同步专注 + 紧随休息完整对齐；长休息间隔等更深采纳届时再议。二期另立设计补充，不在本文档展开

## 10. 部署与发版

1. 先升中继（relay/install.sh 现有流程），两个 vault 实测新字段透传
2. 插件版本 1.14.0：manifest.json / package.json / versions.json 三处同步（tests/versionMeta.test.ts 守着）
3. 合并 main 前本地 `npm test && npm run build`，涉时区断言 TZ=UTC 复跑
4. Release 由 CI 产出，裸版本号 tag（禁 v 前缀）；不自动 push，用户明确允许才推

## 11. 留给实现者

CSS 类名与最终英文文案打磨、inviteId 具体格式、模态实现细节、offset 样本是否平滑（v1 单样本足够）、小字行在窄面板下的折行策略