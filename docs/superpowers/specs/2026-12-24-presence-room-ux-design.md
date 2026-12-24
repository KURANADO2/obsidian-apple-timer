# Presence 房间 UX 改造（创建/加入二分 + 配置串 + 自动加密）设计

日期：2026-12-24
状态：待用户批准
范围：设置页 Presence 交互重构 + install.sh 配置串与新装默认加密。协议层（v1/v2 线上格式、加密构造、relay 模式执行）零改动；账号/托管/收款（后续项目）不做

## 1. 意图与背景

E2E v2 落地后（2026-12-23 合入 main），用户审视设置页提出四条交互批评，全部成立：

1. **按钮语义危险**：「Create encrypted room」每点一次生成新钥匙，在已运行的房间里点它等于全员踢出；「创建」与「重建」混在一个按钮
2. **模式错配困惑**：服务器侧 RELAY_MODE 与插件侧加密按钮是两处必须人工对齐的状态，对不齐就红点，用户不知为何。实证：用户本人在阐述流程时把 RELAY_ROTATE（踢人轮换）记成了加密开关——认真读过文档的人尚且如此
3. **Room key 输入框多余**：钥匙系统生成、只经配对串流转，手输场景不存在；可编辑框暗示「要填什么」，位置还在按钮上方，认知顺序颠倒
4. **copy/paste 是实现词汇**：用户词汇应是「邀请」

改造目标形态（用户提出、双方确认）：打开 enable presence 后只见**创建房间 / 加入房间**两个动作；创建 = 粘贴 install.sh 打印的**房间配置串**（或手动 URL/token 兜底），插件探测 relay 模式**自动决定加密**（用户已拍板：不给加密选择）；加入 = 一个粘贴框粘**邀请串**，其余字段全部隐身。付费托管上线后「创建」只是换配置串来源，交互壳不变

现有底子（已核实）：设置页为声明式框架（2026-12-19 spec），definitions 经 update() 重建，memberItems() 已是动态行；配对 v1/v2 格式与导入决策（pairingImportDecision）已存在；testPresenceConnection 已模式感知；install.sh 已有 MODE/ROTATE 持久化与模式感知健康检查

## 2. 目标 / 非目标 / 反目标

目标：

1. 未配置房间时：创建房间 / 加入房间两个入口，加入侧只有一个粘贴框
2. install.sh 打印房间配置串（URL + token + 模式，**不含钥匙**）；新装默认加密，重跑保留旧模式
3. 创建时一次性探测 relay 模式，自动决定生成钥匙与否；钥匙不可手输、不需要露脸
4. 配置完成后显示房间卡片：模式徽章 + 连接状态 + 复制邀请串 / 重建房间（带警告）/ 离开房间；明文房附可复制的升级命令
5. 邀请串沿用 pairing v1/v2 格式，UI 措辞改「邀请串」；已发出的串不作废
6. 已配置用户零惊扰迁移：直接见房间卡片，现有明文房行为不变

非目标：

1. 协议/加密/relay 模式执行逻辑改动——纯 UX + install.sh 层
2. 多房间（一库一房不变，换房 = Replace）
3. 持续探测（探测只在建房时一次性跑）
4. 成员 opt-in 列表、显示名、广播/观看开关、轮询间隔等既有控件的行为改动
5. 账号/托管/收款；钥匙恢复体系
6. 明文房间强制升级——升级是卡片上的可选指引

反目标（做成了也算失败）：

1. 钥匙到达服务器（配置串不含钥匙，探测请求不带钥匙）
2. 加入者看到 URL/token/钥匙/模式任何内部字段
3. 静默模式降级（Replace 确认框的模式警告语义保留）
4. 无警告的重建（重建必弹确认，明示「现有成员需重新邀请」）
5. 破坏已配置用户与已分发的配对串
6. enablePresence 关闭时发出任何网络请求（探测是启用后用户显式动作）

## 3. 约束

1. 纯逻辑零 obsidian import、vitest TDD；设置胶水层走 GUI 活体验证
2. install.sh 保持零额外依赖（配置串用已依赖的 node 一行生成）；bash 语法检查 + 沙盒干跑验证
3. 品牌规则：用户可见字符串禁 pomodoro；新文案英文（现有惯例）；三语 README 同步、链接绝对 URL
4. 配对 v1/v2 线上格式字节级不变（legacy 测试守卫）；设置行数/文案冻结基线随本次 intentional 更新
5. 发版三处版本号同步留到发布时；本改造不发版
6. 部署顺序铁律不变：先升 relay 再升插件

## 4. 方案对比

**A. 配置串 + 探测自动模式（选定，用户已拍板）**：install.sh 打印配置串 → 创建时粘贴 → 插件探测 relay 模式 → 自动加密。两处人工对齐（服务器 env ↔ 插件选择）被消掉：模式跟着服务器事实走，用户零选择。代价：老版 install.sh 无配置串 → 手动 URL/token 兜底路径保留；探测是一次性快照，之后服务器模式被改仍会响亮失败（既有语义）

**B. 保留显式加密勾选 + 生成对应安装命令**：用户勾选后插件给出带 RELAY_MODE 的命令让用户去服务器跑。仍是两处人工对齐，只是把错配概率降低，没消掉。否决（用户已选自动）

**C. relay 自动协商/双模式共存**：E2E 设计已否决——重启后首写锁定有竞态，按版本分流是静默平行子房间。本次不翻案

## 5. 用户已拍板的行为

1. 创建/加入二分；加入侧单粘贴框、内部字段全隐身（2026-12-24）
2. 加密自动决定、不给用户选择（2026-12-24）
3. 钥匙系统生成、不可人为修改，无需可编辑输入框（2026-12-24）
4. install.sh 部署完直接给一段字符串，创建也像加入一样粘贴（2026-12-24）
5. 付费版复用同一创建/加入壳（2026-12-24）
6. 房间卡片三动作（复制邀请/重建/离开）与明文升级指引为设计者提案，用户整体确认「没问题」（2026-12-24）

## 6. 设计者判断（我的 call，用户可否决）

### 6.1 配置串格式

- 前缀 `apple-presence:setup:v1:`，base64url(JSON {url, token, mode})，mode ∈ 'plaintext' | 'encrypted'
- 严格解析镜像配对串：坏前缀/坏编码/非 JSON/url 非 http(s)/token 空/mode 非法 → null
- **无 personId/name/key**——配置串是「服务器 → 房主」的建房材料，不是身份也不是邀请
- install.sh 用 node 一行生成并打印在 summary（与 Relay URL/token 并列）；RELAY_ROTATE 重跑同样打印（新 token 的配置串）

### 6.2 模式探测（一次性，建房时）

- 带 Bearer token GET `{url}/apple-presence/v2/room`，5s 超时（复用现有 REQUEST_TIMEOUT_MS 与 http 适配）
- 判定：200 且 v2 可解析 → encrypted；400 → plaintext（认证已过、模式门拒绝）；404 → token 错或地址错；网络失败/超时 → unreachable
- 纯函数 `probeVerdict(status, bodyParses): 'encrypted' | 'plaintext' | 'bad-token' | 'unreachable'` 承载判定，vitest 钉死矩阵
- 探测失败不保存任何配置，给对应文案（bad-token：检查 token；unreachable：检查地址/网络）；encrypted → generateRoomKey() 本地生成；plaintext → key 留空
- 探测只在用户显式建房动作时跑（粘贴配置串后自动 / 手动填写后点连接），enablePresence 关闭时 UI 不可达，零网络反目标守住

### 6.3 创建房间流程

1. 粘贴框接受配置串；粘成邀请串（pairing 前缀）→ 指路 Notice「这是邀请串，请走加入房间」
2. 「手动填写」折叠项：URL + token 两框 + 连接按钮（兜底老版 install.sh/自定义部署），走同一探测路径
3. 探测成功 → 保存 url/token/key → update() 切到房间卡片 → 自动复制邀请串 + Notice「邀请串已复制，发给成员」
4. 手动路径探出 plaintext 时卡片照常显示明文徽章——不强迫升级

### 6.4 加入房间流程

1. 单粘贴框，接受 pairing v1/v2；语义完全沿用现有 pastePairingString（自粘贴拒绝、Replace/Keep 确认、模式变化警告、登记联系人、不改本机显示名）
2. 粘成配置串 → 指路 Notice「这是建房配置串，请走创建房间」
3. 加入成功 → 房间卡片

### 6.5 房间卡片（url+token 已配置时取代入口）

- 徽章：key 非空 = 「End-to-end encrypted」，空 = 「Plaintext」；连接点沿用 presenceConnection
- **复制邀请串**：现有 copyPairingString（v2 含 key / v1 不含），措辞 Invite string
- **重建房间**：加密房 → 确认框「生成新钥匙，现有成员全部需要新邀请串；要彻底踢人还需轮换服务器 token」+ 可复制 RELAY_ROTATE 命令；确认后 generateRoomKey → 保存 → 复制新邀请串。明文房 → 确认框只给 RELAY_ROTATE 指引（无钥匙可换）
- **离开房间**：确认框 → 清 url/token/key；**保留联系人与 opt-in 表**（身份数据，重进同房即恢复）
- 明文卡片附可复制升级命令 `RELAY_MODE=encrypted sudo -E bash install.sh` + 一句说明（重跑后需重建房间并重新邀请）
- 卡片下方：显示名、广播/观看、接收邀请、轮询间隔、成员列表照旧

### 6.6 删除与迁移

- 删除：Room key 输入框、Create encrypted room 按钮、平铺的 Relay URL/Room token 控件（移入创建手动折叠项）
- 已配置用户： definitions 按「url+token 是否已配置」分支，直接见卡片，无重新引导
- 设置冻结基线（行数/文案）intentional 更新，其余冻结行不动

### 6.7 install.sh 默认值变更

- **新装**（无 token.env 旧值）：MODE 默认 encrypted（原 plaintext）
- **重跑**：保留旧 MODE（幂等语义不变）——老用户升级零惊扰，明文房继续明文
- summary 打印配置串 + 创建/加入两步指引；健康检查已模式感知，不动

## 7. 兼容

1. 老版 install.sh（无配置串）→ 手动填写兜底
2. 新插件 + 老 relay（plaintext）→ 探测判 plaintext → 明文房，行为同今天
3. 已分发 pairing 串 → 加入框照常接受
4. 老插件 + 新 relay：新装默认 encrypted 只影响**新**部署；老部署重跑保留 plaintext，老插件照常。全新部署配老插件 = 版本错配响亮失败（既有语义，README 部署顺序覆盖）

## 8. 测试计划（TDD）

1. 配置串 format/parse round-trip + 严格拒绝矩阵（protocolV2.test.ts 追加或新文件）
2. probeVerdict 判定矩阵（200/400/404/0 × 可解析与否）
3. 创建/加入串类型路由纯逻辑（setup vs pairing 前缀判定 + 指路分支）
4. 离开房间清三件套、保留联系人/opt-in 的纯逻辑
5. settingsDefinitions：新分支行数/文案基线 intentional 更新；卡片三动作 render 存在性
6. install.sh 沙盒干跑：新装默认 encrypted、重跑保留、配置串打印且可被 parseSetupString 解析、ROTATE 后配置串含新 token
7. GUI 活体（CDP）：配置串建房（加密/明文两态）、邀请串加入、重建警告与新钥匙生效、离开、已配置迁移直见卡片、粘错串指路
8. legacy 全量回归零改动

## 9. 文档同步

1. 三语 README：Presence 上手节按「install.sh → 粘配置串建房 → 发邀请串 / 粘邀请串加入」重写；加密自动决定、卡片动作、踢人双轮换叙事更新；旧「3 步建房 + Create encrypted room」叙述移除
2. relay/README：配置串说明、新装默认 encrypted、升级指引
3. manual-gui-checklist 追加本次活体项

## 10. 风险

1. 探测一次性快照：建房后服务器模式被改 → 响亮失败（既有语义），卡片连接点 + Test connection 指路；不做持续探测（非目标）
2. 探测时 relay 恰好宕机 → unreachable 文案，用户重试即可，不保存半成品配置
3. 设置重构面较大：声明式框架分支渲染 + 冻结基线更新，靠 settingsDefinitions 测试与 GUI 活体兜底
4. 新装默认 encrypted 改变「默认行为」：仅影响全新部署，README 与 install.sh 输出明示；老部署零变化

## 11. 后续项目接口

1. 托管版「创建房间」= 服务器签发配置串（或直接邀请串），同一粘贴壳；账号登录态挂在创建动作前
2. 邀请链接（https + #fragment）上线后，加入框升级为「粘链接或串」，格式内核不变