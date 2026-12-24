# Presence 房间 UX + 席位凭证（只留加密）设计

日期：2026-12-24
状态：待用户批准
范围：设置页创建/加入二分、install.sh 配置串、席位凭证（一人一券）与直接踢人、relay 名册与小文件持久化、**明文全面退场**。取代 2026-12-23 E2E spec 的部分条款（清单见 §12）；账号/托管/收款仍为后续项目

## 修订 2026-12-24：踢人改模型 B（用户拍板，覆盖封禁设计）

用户实测模型 A（吊销＋封禁＋Allow again 解禁再邀请）后拍板改**模型 B**：kick = **只吊销该 personId 绑定的全部席位＋删槽位，不封禁身份**。重新邀请 = 房主直接 Copy invite string 发一条新邀请（全新随机席位），对方粘贴即回房；被踢者持**未使用的备用邀请**（席位未注册）仍可在 ticket 7 天有效期内自行回房——已披露残余，彻底赶走靠 **Rebuild room**（吊销所有席位＋换钥匙，按钮保留）。

被本修订覆盖的条款（原文保留作历史，以本注记为准）：

1. §2 目标 3 与 §5.9「封禁 personId」→ 只吊销席位
2. §6.2 personId 绑定/TOFU 注册处的封禁检查与 403 banned 分形 → relay 不再产生 banned（客户端 client.ts/roomActions.ts 的 banned 防御性处理保留）
3. §6.3 存储接口的 banPersonId/unbanPersonId 与文件 bans 字段 → 移除；旧文件的 bans 加载时忽略、下次落盘消失
4. §6.4 admin/unban 端点 → 删除（未知 admin 路径沉默 404）；admin/seats 只返回 {seats}
5. §6.5 封禁行/Allow again/「先解禁再邀请」→ 删除；确认框改为「吊销席位＋新邀请即回＋备用券 7 天残余＋彻底锁死靠 Rebuild」
6. §8.6 踢人闭环的 ban/unban 断言 → 改为「被踢者持房主新签席位可注册回房」
7. §10.6 备用券残余措辞 → 「被踢者可用备用券自行回房」（不再是「换身份注册」的封禁语境）

实施计划：docs/superpowers/plans/2026-12-24-presence-kick-model-b.md

## 1. 意图与背景

E2E v2 合入后用户审视交互，提出四条批评（按钮语义危险、模式错配困惑、钥匙输入框多余、pairing 术语）与三条新指令：

1. **自建版与收费版操作逻辑保持同构**
2. **踢人必须直接**——重跑 install.sh 换锁太麻烦，「只是为了踢个人而已」
3. **不再支持明文，只留加密**——现存用户升级插件后须对应升级中继（用户明确接受此破坏性变更）

关键事实：E2E v2 **尚未发版**（main 已合、无 tag），v2 协议可在发布前原地修订，无外部 v2 兼容负担；v1 是已发布协议，其退场是本次唯一的对外破坏面

席位方案（用户已拍板「方案乙」）：邀请按人签发，relay 记名册，踢人 = 吊销席位，换身份无效、他人无感。自建版席位由房主插件签发，收费版由官方服务器签发——**同一协议、同一踢人按钮，只换签发方**，这是两版同构的落点

## 2. 目标 / 非目标 / 反目标

目标：

1. 未配置时只见创建房间 / 加入房间；加入侧单粘贴框，内部字段全隐身
2. install.sh 打印配置串 S（URL + roomToken + ownerToken）；创建 = 粘 S（手动 URL/token 兜底）；邀请串 I 按人签发（含席位凭证）
3. 房主成员行 ✕ = 真踢人：批量吊销该身份全部席位 + 封禁 personId + 立即删槽位，其他成员无感；被踢者看到明确的「已被移出房间」而非干红点；邀请 ticket 7 天有效期压缩备用券复活窗口（残余边界如实披露）
4. 只留加密：钥匙无条件生成，模式选择/探测分支/明文徽章/升级指引全部消失
5. 名册落小文件（仅假名 + 哈希），重启不复活被踢者；存储留接口接缝，收费版换适配器
6. 智能重建：重探测 + 可选粘新配置串 + 换房间钥匙（席位不变）+ 警告 + 复制新邀请
7. 已配置用户迁移直见房间卡片；老 relay 得到指路错误而非干红点

非目标：

1. 账号/官网/托管/收款（后续项目）；多房间（一库一房）
2. 持续探测（探测仅建房/重建时显式跑）
3. 成员 opt-in、显示名、广播/观看、轮询间隔等控件行为改动
4. 席位级端到端加密（房间钥匙仍一房一把；席位凭证只解决「可吊销的身份」，成员间互信模型不变）
5. 收费版存储实现（只留接口）

反目标（做成了也算失败）：

1. ownerToken 出现在邀请串 I 或任何发给成员的物料里——配置串 S 只给房主自己
2. 被踢者凭旧 roomToken + roomKey 自造新席位复活（ticket 机制必须挡住）
3. 无确认的踢人/重建；被踢者静默绿点或只有通用网络错误
4. 名册文件出现任何内容数据（标题/阶段/时刻统计）——只有假名 id、凭证哈希、吊销标志、绑定 personId
5. 轮询路径碰磁盘（名册读写只在注册/吊销时落盘）
6. enablePresence 关闭时发出任何网络请求
7. 明文兜底：任何路径都不得降级发明文

## 3. 约束

1. 纯逻辑零 obsidian import、vitest TDD；relay 核心保持纯函数可测；胶水层 GUI 活体
2. relay 零 npm 依赖（HMAC/哈希用 node:crypto）；小文件原子写（temp + rename）
3. 品牌规则、新文案英文、三语 README 同步、链接绝对 URL
4. 席位 HMAC 用 WebCrypto（客户端）/ node:crypto（relay），不引第三方库；HMAC-SHA256 全平台可用（含移动端 WebView）
5. 设置冻结基线 intentional 更新；发版三处版本号留到发布时
6. 破坏性变更须双端指路：新插件 + 老 relay、老插件 + 新 relay 都要有可操作的错误信息（README 升级节重写）

## 4. 方案对比

**踢人：甲 封禁 personId vs 乙 一人一券（选定乙）**：甲便宜但 personId 自报——换 id 复活、不广播仍可 GET 密文，两洞皆因「没有可吊销的凭证」。乙签发席位凭证 + ticket 防伪，踢人彻底；代价是 relay 长名册与持久化。用户拍板乙，且乙与收费版账号体系同构（甲会让收费版重做踢人）

**持久化：小文件 vs 数据库**：自建一房 ≤10 人、名册写入只在加入/踢人时发生，小文件零性能问题；收费版经存储接口换 SQLite/Postgres 适配器，核心不动。用户已确认

**加密：只留 vs 双模式**：只留消掉两处人工对齐（RELAY_MODE ↔ 插件选择）与全部模式分支；代价是破坏性升级，用户明确接受

**席位防伪：在线审批 vs HMAC ticket（选定 ticket）**：新席位若仅凭 roomToken 即可注册，被踢者自造席位即复活。ticket = HMAC(ownerToken, seatId|hash(seatSecret))，relay 用自己的 ownerToken 验证——被踢者无 ownerToken 造不出票，加入无需房主在线审批。非对称签名（Ed25519）被否：移动端 WebCrypto 支持参差，HMAC 全平台稳

## 5. 用户已拍板的行为

1. 创建/加入二分、加入单框、内部字段隐身（2026-12-24）
2. 加密自动、无选择；进一步：**明文全面退场**（2026-12-24）
3. 钥匙系统生成不可手输（2026-12-24）
4. install.sh 给配置串，创建像加入一样粘贴（2026-12-24）
5. 踢人方案乙（一人一券）+ 吊销落小文件 + 存储接口接缝（2026-12-24）
6. 智能重建弹窗（重探测 + 可选新配置串 + 换钥匙 + 警告 + 复制邀请）（2026-12-24）
7. 两版操作逻辑同构（2026-12-24）
8. **重建 = 彻底重来**：换钥匙 + 吊销全部旧席位 + 全员重新邀请（新席位），不做席位保留、不建房主席位密库（2026-12-24）
9. **踢人务实档**：按 personId 批量吊销 + 封禁 personId + ticket 7 天有效期；残余洞（多发未用邀请 7 天内可用）如实写进文案，指引每人只发一张邀请（2026-12-24）

## 6. 设计者判断（我的 call，用户可否决）

### 6.1 凭证与两种串

- **ownerToken**：install.sh 生成（256 位 hex），存 token.env，**只进配置串 S**；房主插件存 data.json（settings.ownerToken）。持有 ownerToken = 房主（UI 踢人按钮的可见性判据）
- **配置串 S**：前缀 `apple-presence:setup:v1:`，base64url(JSON {url, token, ownerToken})。严格解析镜像配对串。**S 是房主私物**，UI 明示「勿分享给成员」
- **席位**：seatId（随机 id）+ seatSecret（32 字节 base64url），房主插件每点「复制邀请串」生成一套
- **ticket**：HMAC-SHA256(ownerToken, `seatId|sha256(seatSecret)|issuedAt`)，hex；issuedAt = 签发时刻 epoch ms。房主插件计算（WebCrypto），relay 用自己的 ownerToken 复核；**注册时校验有效期 7 天**（relay 时钟为准，窗口足以吸收钟差），过期未用邀请注册即拒——已注册席位不受有效期影响
- **邀请串 I**：前缀沿用 `apple-presence:v2:`，JSON 扩展为 {url, token, key, seatId, seatSecret, ticket, personId, name}。**不含 ownerToken**。旧 v2 串（无席位字段）解析拒绝并提示「请向房主要新邀请」；v1 串同样拒绝指路
- 房主自己的席位：创建房间时自动生成并自用（房主也是成员）

### 6.2 注册与请求认证

- 请求头：`X-Seat-Id`、`X-Seat-Secret`、`X-Seat-Ticket`（POST 与 GET 都带；roomToken 的 Bearer 认证照旧叠加）
- **首次使用注册（TOFU + ticket）**：relay 见未知 seatId → 复核 ticket（无效/过期 → 403）→ 注册 {seatId, secretHash, personId: null, revoked: false}。已注册席位忽略 ticket、常量时间比较 secretHash。**开放邀请的残余边界**：邀请不绑定收件人，被踢者持多发未用邀请可在 7 天内换 personId 注册——文案如实披露（§6.5），收费版账号体系根治
- **personId 绑定**：首次 POST 时把 body 的 personId 绑到席位；此后 POST 的 personId 必须匹配（防席位转借他人身份；同 vault 多设备 personId 相同不受影响，独立 vault 须另发邀请）；绑定时若 personId 在封禁名单 → 403 banned
- **403 线上契约（分形）**：吊销席位 → 403 + body {"error":"revoked"}；封禁 personId → 403 + {"error":"banned"}；客户端据此显示「已被移出房间」。其余凭证失败（缺头/错 secret/错 ticket/过期）→ **空 403**（沉默纪律），客户端显示「席位凭证无效，请向房主要新邀请」——不把凭证损坏误报成被踢
- GET 响应成员信封附 seatId（假名元数据），供房主客户端把成员行映射到席位
- 只看不广播的成员：首次 GET 即注册（personId 待首次 POST 绑定），踢人同样生效

### 6.3 名册与存储接缝

- 核心只认接口：`loadSeats() / saveSeat(seat) / revokeSeat(seatId) / revokeByPersonId(personId) / banPersonId(personId) / unbanPersonId(personId)`（纯逻辑定义，vitest 可测）
- 自建适配器 = 小文件：env `RELAY_STATE_FILE`（默认 /var/lib/apple-presence-relay/seats.json，install.sh 建目录）；JSON {seats:[{seatId, secretHash, personId, revoked}], bans:[personId]}；原子写（temp + rename）；启动加载
- **写入时机仅注册/吊销**；轮询读内存 Map，零磁盘
- 文件内容红线：只有假名 id、哈希、吊销标志、绑定 personId——无名称、无内容、无时间统计
- 收费版换 SQLite/Postgres 适配器实现同接口（本次不实现）

### 6.4 管理端点（房主凭证认证）

- `POST /apple-presence/v2/admin/kick` body {personId}：**批量吊销该 personId 绑定的全部席位 + 封禁 personId + 立即删除其全部槽位**；`POST /apple-presence/v2/admin/revoke` body {seatId}：吊销单个席位（含未绑定席位）+ 删其槽位；`POST /apple-presence/v2/admin/unban` body {personId}：解除封禁（重新邀请的前置）；`GET /apple-presence/v2/admin/seats` 返回名册（seatId/personId/revoked/lastSeen）+ 封禁名单
- 认证：Bearer ownerToken（与房间 token 分离）；错误/缺失 → 空 404（沿用沉默纪律）
- 幂等：重复 kick/revoke/unban → 200
- **吊销连带删槽位**：被踢者不在其他成员面板挂灰行（slot 结构增 seatId 字段）

### 6.5 踢人 UX

- 房主（settings.ownerToken 非空）：成员行 ✕ → 确认框「踢出将吊销此人的全部席位并封禁其身份，其他成员不受影响。注意：若你曾多发邀请给此人，未使用的邀请 7 天内仍可能被使用——请每人只发一张」→ admin kick → 行移除
- 房主成员列表并入名册行（消费 admin/seats）：未绑定席位显示「未绑定席位 …abcd」可踢；封禁的 personId 显示为已封禁行，附「重新允许」（unban）动作
- 非房主：✕ 维持现状「忘记此联系人」（本地语义），文案区分清楚
- 被踢者客户端：403 revoked/banned → 连接状态 failed + 一次性 Notice「You have been removed from this room」；403 走长退避不重试风暴
- 重新邀请 = 先「重新允许」解除封禁，再点「复制邀请串」生成新席位发给对方

### 6.6 创建 / 加入 / 探测

- 创建：粘 S → 保存 url/token/ownerToken → 探测 → 生成房间钥匙 + 房主席位 → 房间卡片 + 复制邀请串。手动兜底（URL + token + ownerToken 三框，折叠）服务老脚本/自定义部署
- 加入：粘 I → 沿用 Replace/Keep 确认（已配置时）与联系人登记；粘 S → 指路「这是建房配置串，请走创建房间」；创建框粘 I → 反向指路
- **探测矩阵（无模式分支，解鸡生蛋）**：粘 S 后已有 ownerToken，先 `GET admin/seats`（Bearer ownerToken）→ 200 = 新 relay 就绪；404 → 带 roomToken 裸 GET v2 room（无席位头）：200 = 无席位老 v2 relay（指路升级）；403 = 新 relay 但 ownerToken 错（指路检查 S）；404 → 追加 GET v1 room：200 = E2E 前的老 relay（指路升级）；404 = token/地址错；超时 = 不可达。纯函数 probeVerdict 钉全矩阵
- **轮询路径也拒老 relay**：parseRoomStateV2 强制成员信封含 seatId；200 但无 seatId = 无席位老 v2 → 指路 Notice「中继版本过旧」+ failed，不假装正常
- 探测失败不保存半成品配置

### 6.7 智能重建（席位时代的语义）

- 弹窗：重探测 → 显示就绪/过旧/不可达 → 粘贴新配置串（换 token/搬家时；**ownerToken 为空时必填**——否则签不出房主席位，全员 403 卡死）→ 生成新房间钥匙 + **吊销全部旧席位**（admin 批量；封禁名单保留）→ 警告「彻底重来：所有旧邀请作废，每位成员都需重新邀请」→ 确认 → 保存 → 复制新邀请串（新房主席位）
- 踢人不再需要重建；重建用于钥匙疑似泄露、token 轮换、迁移主机
- 成员粘新邀请 = 注册新席位（与首次加入同流程）；旧邀请串全部作废

### 6.8 明文退场删除清单

- relay：RELAY_MODE env、v1 路由与校验/渲染（relay-core v1 函数及测试移除或改写）、模式矩阵
- 插件：roomKey 空 = 明文的推导、v1 发送/解析分支、pairing v1 格式（解析拒绝指路）、模式升降警告、明文徽章与升级指引
- 设置：Room key 输入框、Create encrypted room 按钮、平铺 URL/token（移入创建折叠项）
- E2E spec 的 RELAY_MODE/双协议/踢人双轮换叙事由本 spec 取代（§12）

### 6.9 install.sh

- 恒加密；生成 roomToken + ownerToken；重跑保留两者（幂等）；`RELAY_ROTATE=1` 只轮换 roomToken（**ownerToken 不动**——席位 ticket 验证依赖它）
- 建 RELAY_STATE_FILE 目录（权限 750，文件 600）；健康检查改用 admin/seats（ownerToken 认证）
- summary 打印配置串 S + 「S 只给自己用」警告 + 创建/加入指引

### 6.10 成员列表按钮行（我的 call）

瘦身保留：删 Copy（卡片已有「复制邀请串」），保留 Paste（措辞 Paste invite string，承担换房间）与 Test connection；搜索别名保留 pairing 等旧词。冻结基线 intentional 更新

### 6.11 迁移与兼容矩阵

| 组合 | 行为 |
|---|---|
| 新插件 + 新 relay | 正常 |
| 新插件 + 老 relay（v1 或无席位 v2） | 探测判过旧 → 指路 Notice + 可复制 install.sh 命令，不保存配置 |
| 老插件 + 新 relay | v1 路由已删 → 404 → 老插件显示连接失败；README 升级节明示「两端一起升」 |
| 已配置老用户（明文房） | 升级后卡片显示连接失败 + 指路；重跑 install.sh 后走智能重建（**强制粘新 S**，ownerToken 为空）生成钥匙与席位、重新邀请 |
| 旧邀请串（v1/无席位 v2） | 加入框拒绝 + 「请向房主要新邀请」 |

用户自己的两个 vault 属第 4 行，登记簿 relay 迁移待办一并处理

## 7. 部署顺序

本次为破坏性升级：**先重跑 install.sh（relay 恒加密 + 名册），再全员升级插件，房主重建房间并重新邀请**。README 三语升级节按此重写；install.sh 输出同步提示

## 8. 测试计划（TDD）

1. 凭证纯逻辑：ticket 计算/复核（WebCrypto vs node:crypto 跨实现一致性）、席位生成、S/I format/parse 严格矩阵、旧串拒绝指路
2. 注册状态机：TOFU + ticket 无效 403、personId 绑定与转借拒绝、吊销 403、重复吊销幂等、只看不广播注册
3. 存储适配器：小文件原子写/加载/损坏文件降级（空名册 + 告警，不崩）、内容红线断言（无内容字段）
4. relay 集成：席位认证矩阵（缺头/错 secret/错 ticket/吊销）、admin 认证沉默 404、v1 路由已删、轮询零磁盘（文件 mtime 断言）
5. probeVerdict 矩阵（200/404+v1 200/404+v1 404/超时）
6. 踢人闭环集成：注册 → kick 批量吊销 + 封禁 + 删槽位 → 被踢者 403 revoked/banned → 自造新席位（无 ticket/错 ticket）403 → 同 personId 备用券注册被 ban 拒 → 他人不受影响；ticket 过期注册拒；unban 后可重新注册；403 分形（revoked/banned 带标记、其余空体）；重建吊销全部席位后旧邀请注册拒
7. 设置：创建/加入/卡片分支、冻结基线更新、房主判据（ownerToken 有无）控制 ✕ 语义
8. install.sh 沙盒干跑：双 token 生成/保留、ROTATE 只换 roomToken、S 打印可解析、状态目录权限
9. GUI 活体：配置串建房、邀请加入、踢人（被踢者 Notice）、重建换钥匙席位保留、老 relay 指路、已配置迁移
10. legacy：v1 相关测试移除/改写清单随任务列明，其余全量回归

## 9. 文档同步

1. 三语 README：上手节重写（install.sh → 粘 S 建房 → 发 I / 粘 I 加入）、踢人新叙事（✕ 直接踢）、破坏性升级节、隐私节（名册小文件：假名 + 哈希、永不存内容；运营者仍见路由元数据）
2. relay/README：安全模型重写（席位认证、ownerToken、名册文件）、配置表（RELAY_STATE_FILE）、install.sh 输出说明
3. manual-gui-checklist 追加；E2E spec 标注被取代条款

## 10. 风险

1. **ownerToken 泄露 = 房主权限泄露**（可伪造席位、踢任何人）：S 只给房主、data.json 信任域与现有一致、UI 明示勿分享；泄露处置 = 重跑 install.sh 换 ownerToken（ROTATE 语义扩展或手动 seed，文档写明）+ 重建
2. 席位转借：personId 绑定挡身份转借，但同 personId 的设备间共享席位凭证无法区分（同 vault 多设备本就是合法场景）——信任圈模型内接受
3. 小文件损坏：降级为空名册 + 启动告警，全员重新注册（ticket 仍有效），被踢者可能复活——文档披露「名册文件损坏需重踢」；原子写把概率压到极低
4. 移动端 HMAC：WebCrypto HMAC-SHA256 全平台可用，GUI 活体含移动端项
5. 破坏面大：v1 删除 + 席位层一次到位，靠集成矩阵与活体兜底；未发版窗口是做完它的最佳时机
6. **备用券残余洞（务实档代价）**：多发给同一人的未使用邀请 7 天内可换身份注册——确认框与三语 README 如实披露 + 「每人只发一张」指引；收费版账号体系根治
7. ticket 有效期以 relay 时钟为准，7 天窗口吸收钟差；房主设备时钟严重漂移可能签出「已过期」票——文档提示保持系统时间正常

## 11. 收费版接口（本次不实现）

1. 同一 relay 核心 + 存储接口；签发方换官方服务器（登录 + 订阅校验后发席位），ownerToken 对应账号凭证
2. 存储适配器换 SQLite（早期）/Postgres（多实例）；名册写入稀疏（加入/踢人），轮询不落库
3. 创建房间 = 网页一键（服务端签发 S 或直接 I）；踢人按钮同一协议；配额在认证层执行

## 12. 取代 E2E spec（2026-12-23）的条款

1. §6.3 RELAY_MODE 双模式与 400 矩阵 → 恒加密、v1 删除
2. §6.4 配对 v2 无席位格式 → 扩展席位字段；v1 兼容 → 拒绝指路
3. §5.5/§6.5 踢人双轮换叙事 → 席位吊销直接踢人；双轮换降级为「钥匙泄露/迁移」处置
4. §6.2 无 me 的 GET → 席位认证 GET（seatId 进成员信封）
5. §10 诚实清单增补：名册小文件披露；「token 即全部权限」改为「roomToken + 有效席位」
6. 其余（加密构造、AAD、boot/seq 防重放、响亮失败纪律、纯内存状态）继续有效；状态纯内存条款修订为「presence 状态纯内存，名册落小文件」