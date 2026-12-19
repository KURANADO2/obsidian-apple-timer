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
   > **2026-12-19 注**：选择性邀请（§12）已取消，本条维持有效；receiveInvites 设置描述补句见 §13.2.7
2. **提前量预设**：30 秒 / 1 分钟 / 5 分钟 / 10 分钟，点发起弹小模态选择；30 秒是传播下限
3. **发起入口**：命令面板命令（ID 建议 `invite-room-focus`，文案建议 "Invite room to focus together"）＋ peers 区头部「一起专注」按钮
4. **时长采纳（一期范围）**：invite 携带发起人下次专注的计划时长 `focusMs`（毫秒，**支持非整分钟**——seconds mode 的 0.5 分钟、时钟编辑器的 MM:SS 都合法；发起时若已有 pendingFocusMs 覆盖取覆盖值，否则取设置默认）。加入者在**集合时刻的让位路径里**原子写入 `pendingFocusMs` 再 startFocus——倒计时期间不占槽，用户的轮盘编辑/手动专注照常作用于自己的会话；同步会话时长一律按邀请值（加入即同意该时长，想换时长就退出邀请）。休息时长/自动开始采纳放二期（引擎需加休息侧一次性覆盖槽）
5. **钟差**：offset = 本地收到时刻 − relayNow（本地快为正）；本地集合时刻 = startAtMs + offset（本地钟快，集合时刻在本地钟上读数更大）。**startAtMs 统一是中继钟上的 epoch ms**：发起人发起时先用自己的 offset 换算（startAtMs = 本地 now − offset + 提前量），发起人自己的让位定时器与接收方用同一公式——双端都校正，防止发起人钟快/慢导致集合错位。v1 取最新一次样本即可（Tailscale 内单程延迟几十毫秒，5 分钟提前量下不可感知）；|offset| > 24h 视为异常丢弃、尚无样本（中继不可达）时取 0，均退回本地钟。纯函数模块，假时钟 TDD
6. **加入/人数**：加入者 presence 带 `joined: inviteId`（至集合或退出）；发起人按 personId 去重计数。集合后参与者带 `synced: inviteId` 直到本次同步专注结束，小字行状态③按同 synced 标记计人数
7. **多设备**：加入是设备级点击，启动只发生在点击加入的那台设备；同一人的其他设备从房间快照看到 joined 状态，显示「已加入（另一设备）」，不重复启动、不重复让位
   > **2026-12-19 补充（评审发现 5/13）**：发起侧同样是设备级——同一人两台设备可各自发起、各自进入不同 synced 组；门控设备本地。同人多邀请的 offer 裁决见 §13.2.4；多设备下发起设备真死判 revoked（另一台在线）；inviter-left 仅槽位真消失（中继重启／24h 驱逐）才出现——全设备离线但槽位仍在黑板上＝unreachable（§13.2.1）
8. **承诺内存态**：Obsidian 重启 = 退出（joined 从广播消失、人数减）；v1 不持久化到 data.json
9. **邀请生命周期**：
   - 过期：邀请在 **startAtMs（集合时刻）即停止广播与展示**——集合后加入已被禁止，继续广播只会制造死邀请、并让已完成同步专注的参与者把旧邀请当新邀请重收（用户实测问题 1/2，2026-12-18 修订）；INVITE_GRACE_MS 仅保留给睡眠迟到定时器的容差判定（syncStartTooLate）
   - 顶替：同一发起人新邀请顶替旧的
     > **2026-12-19 注**：「先取消才能重发」曾于 §12 引入、同日放弃（§13.1.2）；顶替语义维持本条原样
   - 取消：发起人广播 `invite.cancelled: true`，标记搭后续广播捎带 60s（复用 settled records 的 carry-window 模式），确保轮询中的接收者能看到
   - 发起人掉线：槽位 TTL 驱逐 → 邀请消失 → 加入方小字行显示「发起人已离开，邀请取消」并释放承诺
     > **2026-12-19 措辞更正（评审发现 2）**：中继 TTL 实为 24h，任何倒计时内都不可能驱逐；真正的 T 前离开检测是客户端 15s 陈旧判定。短暂断网（全槽陈旧）判 `unreachable` 中性文案、不加宽限（§13.1.3/§13.2.1）；「槽位真没了」才判 inviter-left
   - 多人同时邀请：接收端小字行只显示最新收到的一条，其余忽略（v1 不做邀请列表）
   - **无声消失的统一释放规则**：释放承诺只认「新鲜房间快照里的正面证据」——发起人槽位没了（TTL 驱逐）、或槽位在但 invite 字段消失 / id 变了 / cancelled。自己断网（拿不到快照）不构成证据：承诺保留、到点本地启动（反目标 5）。发起人重启 Obsidian = invite 字段消失，接收方下次新鲜 GET 即释放；错过取消标记 60s 捎带窗口的，重连后按「invite 没了」同款释放——「掉线」与「字段消失」不是两套语义，是同一证据规则的不同输入
   - **承诺优先于新邀请**：已加入 A 时收到 B 的邀请，忽略新邀请（小字行保持承诺态）；释放/集合后才恢复「只显示最新」
10. **让位执行**（集合时刻，胶水层）：engine 非 idle → focus 调 `abandon()`（现有事件路径写落果记录）、break 调 `skipBreak(false)`（不触发继承的 autoStartFocus，避免偷会话）→ 然后写入采纳的 focusMs 并 `startFocus({ title: '', anchor: null })`（§5.7 纯空记录）；idle → 直接同款 startFocus。启动不依赖中继可达（反目标 5）
11. **断网期间的倒计时**：承诺是本地状态，轮询失败不影响本地倒计时与到点启动；连接点照常显示 retrying/failed
12. **inviteId**：`${personId}-${Date.now()}` 级别唯一性即可，格式留给实现
13. **功能门控**：同步专注要求 enablePresence && broadcastMyPresence && watchPeers 三者全开——收邀请靠 GET、广播 joined/synced 靠 POST，缺一会出「幽灵参与者」（加入了但发起人永远看不见）或「盲发起人」（发起了但看不到加入、也没有钟差样本）。入口（按钮/命令）在缺开关时禁用并提示去设置开启；receiveInvites 额外门控接收侧。inviteRow 数据走现有 presence 状态通路（watchPeers 关时该通路为 null，功能本就不可用，无需独立通路）

## 7. 线上协议变更

> **2026-12-19 注**：§12 私袋化已取消，本节公开 invite/joined/synced 形状维持有效，本单不改协议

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

## 12. 选择性邀请（2026-12-19 修订）

> **状态：已取消**（用户 2026-12-19 拍板：focus together 已使插件逻辑偏复杂，不再加选择性邀请支线；邀请维持 1.14.0 房间级公开广播）。本节保留作决策记录；基线漏洞修复见 **§13**

状态：已取消
范围：邀请通道定向化＋释放文案补一个中性理由（§12.3.7）；生命周期时序、让位、对称拒绝（197be06）、钟差、记录契约全部不动

### 12.1 意图

用户实测后拍板：发起者要能**只邀房间里的一部分人**（A 只想邀 C，不想邀 B）。原邀请是房间级公开广播，B 必然收到。改走现有按人私袋通道（PrivateEntry，与标题/记录共享同一条 per-recipient 通道，中继按 `?me=` 拆袋）：发起模态加成员勾选，邀请只进被勾选者的私袋，未被选中者完全看不到 offer

### 12.2 用户已拍板

1. 邀请走按人私袋；`joined`/`synced` **维持公开**——纯协调信号不含内容，「谁和谁在一组」对房间可见（presence 本来就公开每个人的 phase/倒计时，这不是泄露）
2. **不做任何兼容**（用户 2026-12-19 拍板）：1.14.0 虽已发布（tag ed6ab3e，2026-12-18），但用户数少、presence 使用者更少，按技术架构最优实现——公开 `invite` 字段在协议＋中继＋全部相关测试中直接移除，不做双通道并存；还在 1.14.0 的用户升级中继后同步专注失效，接受。**README 必须写明：中继服务需保持最新版本，否则邀请字段被老中继剥掉、功能不可用**
3. 模态成员勾选**默认全不勾**（显式 opt-in，与私袋隐私哲学一致，防误发）
4. 零勾选时「发起邀请」按钮**禁用＋提示文字**（不弹 Notice）
5. 顶替排除已加入者时的释放文案用**中性诚实措辞**（见 §12.3.7）
6. **版本号不在本单抬**：用户验证完所有功能后自己走 /publish 抬到 1.15.0；本单 manifest/package/versions.json 一律不动
7. **先取消才能重新发起**（用户 2026-12-19 拍板，推翻设计者原 call）：本机有存活邀请（非 cancelled 且未到集合时刻）时，发起按钮置灰、命令路径 Notice 拒绝；取消后（含 60s 捎带窗口内）即可重新发起。到点后邀请自然死亡，无需取消（但到点即进入 synced，另有对称拒绝门控）
8. **发起人短暂断网不加宽限**（用户 2026-12-19 拍板）：15s 陈旧即释放，但文案改中性诚实（`unreachable`，见 §12.3.7）；发起人恢复后 offer 重现、加入者一键重加自愈；30s 短提前量下发起人真离开仍能在 T 前检出

### 12.3 设计者判断（我的 call，用户可否决）

1. **模态重构为两步提交**：现模态「点预设＝立即发起」，加勾选后预设变为单选高亮（默认选中 5 分钟，沿用现 mod-cta），底部统一「Send invite」按钮提交；零勾选时禁用并在按钮旁显示一行小字提示。勾选列表在提前量选择之上，附「Select all」快捷链接（邀全房一键勾上）。自定义分钟输入保留：非空且合法时优先于预设选中值，Send 统一提交（评审员 minor，我的 call）
2. **名册来源**：`mergeMemberRoster(knownContacts, visibleDiscovered(...))`——注册联系人 ∪ 在线发现的成员，排除自己；用 visibleDiscovered 过滤幽灵 peer（presenceDiscovered 从不修剪）。注册联系人即使暂时离线也可勾选：邀请在私袋里等他上线，提前量内上线就能看到。名册为空时模态显示空态提示、Send 禁用
3. **私袋为邀请收件人独立建条目**：现有私袋只为 shareTitleWith/shareRecordsWith 勾选者建条目；邀请收件人是发起时显式勾选的，即使没有标题/记录 opt-in 也为其建条目（只含 invite）。空条目不上线的既有契约不变
4. **OutboundSync 形状**：`invite` 从裸 InviteWire 改为 `{ wire: InviteWire; recipients: string[] }`（recipients 为 personId 列表，排除自己）；joined/synced 不变。InviteHost.create 增 recipients 参数并记住它，outbound/cancel 捎带都按同一份收件人列表产出——生命周期时序（到点停播、取消捎带 60s）逐字不变；顶替降级为内部机制（§12.3.8），UI 入口先取消才能重发（§12.2.7）
5. **多设备语义不变**：私袋按 personId 拆，被勾选者的所有设备都收到邀请；「另一设备已加入」分支（buildInviteRowModel）依赖的 inviterSlot.invite 查找不受影响——自己 personId 被勾选则自己的每台设备私袋里都有 invite
6. **释放证据规则不变，但新增一个中性的释放理由**（评审员发现，用户拍板）：InviteGuest 仍只认新鲜快照正面证据；peerStore 的 SlotEntry.invite 改从 `m.private?.invite` 拷贝后，状态机输入形状不变。唯一实质改动见 §12.3.7
7. **`revoked` 释放理由**：私袋化后，「取消后迅速重发且排除了我」（取消标记被新邀请顶掉，我没被勾选）与「发起人重启 Obsidian」在接收方视角不可区分（发起人槽位新鲜、但我的信封里邀请没了），现有逻辑会误标「Inviter left」。处理：`InviteReleaseReason` 增 `revoked`，onRoom 里「槽位在、邀请消失且未到 T」的 else 分支从 `inviter-left` 改判 `revoked`，文案中性（如 "Invite is no longer active"）；「槽位真没了」（中继重启／全设备长期离线被驱逐）仍判 `inviter-left`；**全部槽位陈旧（发起人短暂断网）判新增 `unreachable`**，文案「Inviter unreachable — invite released」，不加宽限（§12.2.8）。正常取消（捎带窗口内看到 cancelled 标记）仍判 `cancelled`；重发后仍被勾选者看到新邀请 → `replaced` 不变
8. **发起门控扩展（§12.2.7 的实现）**：新增 `InviteHost.liveInvite(nowLocalMs, offset)` 谓词（非 cancelled 且 relayNow < startAtMs）——**不得用 activeInvite() 代替**（它不看过期，过期邀请一直躺在内存里，照抄会永久锁死发起入口且无 Cancel 可点）；hostAllowed 第三参、peers 按钮置灰、openInviteModal 命令 Notice、join 守卫（§12.3.11）共用它。peers 按钮在存活邀请期间置灰，title 提示「先取消当前邀请」。InviteHost.create 的内部顶替机制保留——取消后重发要靠它清掉取消标记。门控是设备本地的（邀请本就是设备级内存态）：发起人的另一台设备没有本机邀请、不受此门控，与现状一致
9. **私袋化不泄露新信息**：未被勾选者看不到 offer，但 joined/synced 公开标记仍让它看到「谁和谁在一组」——用户已拍板接受（§12.2.1）
10. **行优先级修订（评审发现 1/9）**：synced > host > released > joined > other-device-joined > offer。原 released 最高会遮住自己的 host 行：取消横幅滞留 10s 内自己发起的新邀请看不到 Cancel／加入人数，与「先取消才能重发」叠加成死锁窗口（命令拒绝「先取消」而屏幕上没有 Cancel）。released > offer 的钉死用例不变；host 分支自带 relayNow < T 守卫，与 synced 天然互斥。invite.ts 头注释同步改正（原注释写的 host > synced 与代码相反）
11. **join 守卫（评审发现 4）**：本机有存活 host 邀请时拒绝 join——单定时器槽位下，钟差漂移窗口（host 行已消失、本地定时器未触发）里 Join 会顶掉 host 自己的集合定时器，孤儿化已加入自己的人；与「host 行优先、Join 本不该可点」的行语义对齐
12. **同人多设备 offer 裁决（评审发现 5）**：同一 personId 的多个邀请按创建时间（id 内嵌时间戳）取最新，消除两设备 POST 相位漂移造成的 offer 来回跳；跨发起人维持「最新 seenAt 胜」的钉死语义
13. **模态防误发与解释（评审发现 6/7）**：勾选列表底部静态提示「关闭了邀请接收的成员看不到此邀请」；自定义分钟非空但非法时 Send 禁用＋行内提示，绝不静默回落预设（空值才用预设选中值）
14. **人数反馈升级（评审发现 8）**：host 行「2 joined · Bob, Carol」（沿用 synced 行的名字截断规则）；joined 行加同行人数（公开 joined 标记按 person 去重）。隐私边界已核实：已加入者是公开 joined 标记的子集，可展示；**收件人名单本身绝不上线**（OutboundSync.recipients 留在本地）
15. **展示层修正（评审发现 10/11）**：inviteRow onSecond 同步 patch Join 的 disabled（中继断联＋引擎 idle 时倒计时走 0 后 Join 不再亮着）；synced 行模型 focusMs 按 syncedInviteId 匹配取值（不再可能取到旁人 offer 的时长）
16. **文档补句（评审发现 12/13 及 §6.9 措辞）**：receiveInvites 关闭只影响新邀请、不解除已加入承诺（Leave 才是出口）→ 设置描述＋spec；发起侧多设备语义（同一人两台设备可各自发起、各自进不同 synced 组）→ spec／README 一句；多设备下发起设备真死也判 revoked（另一台还在线，inviter-left 仅全设备离线/驱逐才出现）→ spec 写明防日后当 bug 重查

### 12.4 协议与中继变更

客户端（src/presence/protocol.ts）：
1. `PrivateEntry` 增 `invite?: InviteWire`；`PresencePayload` 移除 `invite`（joined/synced 保留）
2. `buildPresenceMessage`：sync.invite 存在时，为每个 recipient（排除自己）确保私袋条目存在并写入 invite；与标题/记录 opt-in 的条目合并（同一收件人只有一个条目）
3. `parseRoomState`：invite 改从 `m.private.invite` 读取（走 sanitizeInvite，坏字段丢弃不沉没房间）；顶层 `p.invite` 解析移除

中继（relay/relay-core.mjs，与 protocol.ts 镜像）：
1. 私袋条目校验增 invite 字段（复用现有 sanitizeInvite 镜像函数，坏 invite 丢字段不沉没条目/消息）
2. 移除顶层 invite 的校验/存储/renderRoom 公开透传；renderRoom 的 per-me 拆袋现成，invite 随私袋自动到达
3. joined/synced 公开通道不动

### 12.5 改动清单

1. src/presence/protocol.ts —— §12.4 客户端三处
2. relay/relay-core.mjs —— §12.4 中继三处（头注释 keep in sync 同步更新）
3. src/presence/invite.ts —— InviteHost.create/outbound 携带 recipients；新增 liveInvite 谓词；hostAllowed 增第三参；InviteReleaseReason 增 `revoked`＋`unreachable`＋onRoom 分支改判；offer 选择同人按创建时间裁决；行优先级 host 上移到 released 之上＋头注释改正；其余零改动
4. src/presence/peerStore.ts —— SlotEntry.invite 改从私袋拷贝；PersonView 透传不变
5. src/presence/client.ts —— OutboundSync 形状变化随 protocol.ts 类型走，runTick 逻辑预期零改动
6. src/ui/inviteModal.ts —— 两步提交重构（§12.3.1）；回调改 `onPick(leadMs, recipients)`；receiveInvites 静态提示；非法自定义输入 Send 禁用
7. src/ui/panel/inviteRow.ts —— RELEASE_TEXT 增 `revoked`/`unreachable`；host 行加入者名字、joined 行同行人数；onSecond patch Join disabled；synced focusMs 按 id 匹配
8. src/ui/panel/peers.ts —— applyInviteGate：存活邀请期间发起按钮置灰＋「先取消」title（用 liveInvite 谓词，不从行 kind 反推）
9. src/main.ts —— openInviteModal 传名册＋liveInvite Notice 拒绝；hostInvite 携带 recipients；getSync 包装新 OutboundSync 形状；syncInviteAction join 分支加 liveInvite 守卫
10. src/settings.ts —— receiveInvites 描述补「关闭只影响新邀请，已加入的倒计时不受影响，用 Leave 退出」
11. 测试迁移＋新增：tests/syncProtocol.test.ts、invite 相关（inviteHost/inviteGuest/inviteRowModel）、client.test.ts、peerStore.test.ts、relayCore.test.ts、relayIntegration.test.ts、panelInviteRowDom/panelPeersDom 夹具——公开 invite 形状全部迁移到私袋；新增钉死：未勾选者 GET 响应无 invite（端到端）、勾选者无标题/记录 opt-in 仍收到只含 invite 的私袋、零勾选不可发起、非法自定义输入不可发起、liveInvite 过期后放行（不永久锁死）、存活邀请期间 hostAllowed 拒绝／取消后放行、join 守卫、released 不遮 host 行、 stale 释放判 unreachable、取消后重发排除已加入者 → revoked、同人多设备 offer 不跳、生命周期回归全绿
12. GUI 活体验证（/tmp/at-gui/cdp.mjs 双 vault）：A 只勾 C → B 无 offer、C 有；C Join → 到点双方让位开始、synced 行名字正确；B 端公开 presence 不受影响；A 邀请存活期按钮置灰、取消后可重发；取消/退出/到点消亡回归
13. 文档：README Presence 节 Focus together 段落补选择性邀请一句＋发起侧多设备语义一句＋**中继必须保持最新版本**的醒目说明；relay/README 版本兼容段更新；docs/diagrams/ 四张图同步修订

### 12.6 部署与发版

1. 老中继会剥掉私袋里的 invite 字段 → **先升中继再用新功能**（生产中继 100.84.64.88:8787 需重跑 relay/install.sh）；README 醒目写明中继需保持最新版本
2. **本单不动版本号**：用户验证完所有功能后自己走 /publish 抬到 1.15.0（已发布的 1.14.0 tag 不可改）；本地 main 上 2 个未发布提交（Leave 按钮、对称拒绝）届时一并上车
3. 合并 main 前本地 `npm test && npm run build`，涉时区断言 TZ=UTC 复跑；不 push，push/发版由用户明确允许后才做

### 12.7 留给实现者

勾选列表与 Select all 的 CSS 类名、最终英文文案、空态提示措辞、模态内名册排序沿用 mergeMemberRoster 的字母序

## 13. 基线加固（2026-12-19，取代 §12 成为本单范围）

状态：已批准（用户 2026-12-19 拍板）
背景：用户取消选择性邀请（focus together 已使插件逻辑偏复杂，不再加支线）；邀请维持 1.14.0 房间级公开广播。本节只修全量评审发现的**基线漏洞**＋文档补句——全是局部小修，不新增子系统、**不改线上协议形状**

### 13.1 用户拍板

1. 不做选择性邀请：邀请维持公开顶层 invite；§12 全节作废
2. 放弃「先取消才能重发」：维持顶替（§6.9 原语义），不引入 liveInvite 门控第三参于发起入口
3. 发起人短暂断网**不加宽限**：15s 陈旧即释放，文案改中性诚实；发起人恢复后 offer 重现、加入者一键重加自愈
4. 范围＝漏洞＋文档；**不含**体验 additions（host 行加入者名字、joined 行同行人数、receiveInvites 静态提示）与版本号变更（用户验证后自己 /publish）

### 13.2 修复清单（括号内为评审发现编号）

1. **释放文案诚实化（2/13）**：`InviteReleaseReason` 增 `unreachable`（发起人全部槽位陈旧＝短暂断网 → "Inviter unreachable — invite released"）与 `revoked`（槽位新鲜但邀请消失且未到 T＝发起人重启／错过取消捎带窗口 → "Invite is no longer active"）；`inviter-left` 仅槽位真没了（中继重启／全设备长期离线被驱逐）。onRoom：陈旧路径改判 unreachable、「槽位在、邀请没了」else 分支改判 revoked；迁移对应钉死用例
2. **行优先级（1/9）**：synced > host > released > joined > other-device-joined > offer。host 上移消除「散伙通知盖住自己 host 行」的最长 10s 盲窗（看不到 Cancel／人数）；released > offer 钉死不变；invite.ts 头注释改正（原注释 host > synced 与代码相反）
3. **join 守卫（4）**：本机有存活 host 邀请（非 cancelled 且 relayNow < startAtMs）时 `syncInviteAction` 的 join 分支拒绝——防钟差漂移窗口（host 行已消失、本地定时器未触发）里 Join 顶掉 host 自己的集合定时器、孤儿化已加入者。存活判定用新增 `InviteHost.liveInvite(nowLocalMs, offset)` 谓词（**activeInvite() 不看过期，不得直接用**）；发起入口不加门控（§13.1.2）
4. **同人多设备 offer 裁决（5）**：同一 personId 的多个邀请按 id 内嵌创建时间取最新，消除两设备 POST 相位漂移造成的 offer 来回跳；跨发起人维持「最新 seenAt 胜」钉死语义
5. **Join 禁用态秒级刷新（10）**：inviteRow onSecond 同步 patch Join 的 disabled（中继断联＋引擎 idle 时倒计时走 0 后不再亮着）
6. **synced focusMs 匹配（11）**：synced 行模型 focusMs 按 input.syncedInviteId 匹配 host/guest 邀请取值，不再可能取到旁人 offer 的时长（当前 DOM 不消费，纯埋雷拆除）
7. **文档补句（12/13/9）**：receiveInvites 设置描述补「关闭只影响新邀请，已加入的倒计时不受影响，用 Leave 退出」；spec／README 补发起侧多设备语义（同一人两台设备可各自发起、各自进不同 synced 组）与多设备下 revoked 可达性（发起设备真死、另一台在线 → revoked）；§6.9 TTL 措辞已更正
8. **Leave 兼压制该邀请（终审后用户追加拍板 2026-12-19）**：`InviteGuest.leave()` 释放承诺时同时记 `ignoredId`（与 Ignore 同款机制）——Leave 后同一条邀请不再重弹（消除 Leave 约 1s 后 offer 重现的 nagging）；A 重发新 id 才再看到。断网自愈重加走 release（unreachable）不记 ignoredId，不受影响；压制为设备级，与 Ignore 现状一致

### 13.3 明确不做

私袋迁移／模态重构／recipients plumbing／先取消门控／体验 additions／版本号变更／中继改动（协议形状不变，中继零改动）

### 13.4 测试与验证

1. 迁移＋新增钉死：unreachable 与 revoked 判定（含多设备发起设备真死）、released 不遮 host 行、join 守卫、同人多设备裁决、onSecond Join disabled、synced focusMs 匹配；既有生命周期回归全绿
2. 门禁：`npm test`、`TZ=UTC npm test`、`npm run build`、`npm run lint` 0 errors
3. GUI 双 vault 回归（/tmp/at-gui/cdp.mjs）：发起→加入→到点让位→synced 名字→取消/退出/到点消亡；**断网抖动 20s 看 unreachable 文案与恢复后重加**；钟差漂移窗口 join 守卫（合成对端可造）
4. 合并 main 前复跑门禁；不 push；docs/diagrams/ 图同步修订后进 README 候选