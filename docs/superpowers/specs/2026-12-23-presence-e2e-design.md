# Presence 端到端加密（E2E 协议 v2）设计

日期：2026-12-23
状态：待用户批准
范围：仅「E2E 协议 v2」这一个项目——客户端加密层、relay 信箱化、配对字符串 v2、加密房间 UX。账号系统/官网、托管多房间 relay、收款接入三个后续项目挂起，本文只在 §12 留接口预约

> **部分取代（2026-12-24）**：本文的 RELAY_MODE 双模式（§6.3）、配对 v2 无席位格式与 v1 兼容（§6.4）、踢人双轮换叙事（§5.5/§6.5）、无 me 的 GET（§6.2）已被 `2026-12-24-presence-room-ux-design.md` 取代（恒加密 + 席位凭证 + 直接踢人，清单见该 spec §12）。**继续有效**：加密构造/AAD（§6.1）、boot/seq 防重放（§6.1，相等 seq 接受）、响亮失败纪律、错钥匙聚合（§6.2）；「状态纯内存」修订为「presence 状态纯内存，席位名册落小文件」。

## 1. 意图与背景

### 1.1 商业背景（已拍板，本文不实施）

用户要把苹果钟的 presence 做成有人愿意付费的托管服务：插件本体免费开源不动，用户无需自建服务器即可「创建房间 → 加入房间」，按房间订阅收费。整体拆成四个独立项目，顺序已定：

1. **E2E 协议 v2（本文）**：先作为免费功能发给自建用户，让加密 UX 在真实用户里跑几周、踩平多设备传钥匙等坑，再上线收费托管——收钱那天拿出来的已是被验证过的东西
2. 账号系统 + 官网：注册登录、订阅状态、房间管理页
3. 托管多房间 relay：一台服务器跑 N 个房间 + 配额执行
4. 收款接入：Creem（海外，个人身份证可开、提现支付宝）+ 爱发电（国内），webhook 汇入统一账号库

商业参数（后续项目用，此处存档）：房间主付费、成员免费；免费档 1 房间 ≤2 人（用户 2026-12-23 拍板，从 3 人下调）；付费 $3/月 或 $29/年（国内 ¥12/月 或 ¥98/年），解锁 ≤10 人 + 3 房间；自建永远免费不限。目录标 Optional payments，三语 README 披露付费项

### 1.2 为什么 E2E 一步到位（用户已拍板）

- presence 是纯内存、重启即清空、客户端一个轮询（约 3 秒）重建——**丢钥匙最坏后果只是重新进一次房间，没有任何数据可丢**，E2E 最贵的恢复体系在这里天然不存在
- 「连我们都看不到你在做什么」在 Obsidian 这个 local-first 社区是核心卖点；先上明文托管会留下「我曾能看到你数据」的信任疤痕，二期改协议还要折腾迁移
- relay/README.md 现有安全模型白纸黑字：「relay 运营者能看到房间里的一切」「永远不要把插件指向你不控制的 relay」——托管服务必须正面改写这条承诺，E2E 是改写的前提

### 1.3 现有底子（已核实源码）

- `PresenceClient`（src/presence/client.ts）：轮询信使，每 tick POST 自己的状态、GET 房间快照；HTTP/时钟全部经注入 seam，零 obsidian import
- `buildPresenceMessage` / `parseRoomState`（src/presence/protocol.ts）：v1 明文协议的构建与严格解析。**parseRoomState 是全有或全无：任何一个成员形状不对，整个房间响应返回 null → 客户端退避**——v1 客户端见到 v2 成员不会「优雅跳过」，而是整个 presence 瘫痪，这决定了房间必须单模式、版本错配必须响亮失败（§6.3）
- relay（relay/relay-core.mjs + apple-presence-relay.mjs）：一个进程 = 一个房间 = 一个 token；`validatePresenceMessage` 逐字段校验、`upsertSlot` 存储、`renderRoom` 按 `?me=` 拆私袋；零依赖、纯内存、24h TTL 驱逐静默槽位；Bearer token 常量时间比较，未认证一律空 404
- **配对字符串已存在**（protocol.ts §pairing，前缀 `apple-presence:v1:`）：base64url(JSON {url, token, personId, name})，用户互发粘贴即完成「配好 relay + 加为联系人」——钥匙分发 UX 几乎零新增，多设备 = 新设备再粘一次，流程现成
- **personId 本来就是随机假名**（main.ts：首次启用 `newRandomId()` 生成、vault 同步、非真名）——服务器看到的「谁在线」天然 pseudonymous
- 私袋（title/task/recs）按人 opt-in，现由 relay 强制「只投递给被点名的人」；sync-focus 的 invite/joined/synced 是公开协调元数据，搭 presence 便车
- `relayNow` 明文随房间响应下发，是钟差对齐锚点（clockOffset.ts / slotAgeMs）

## 2. 目标 / 非目标 / 反目标

目标：

1. 加密房间：状态包（昵称、phase、剩余毫秒、今日统计、sync-focus 字段、私袋）全部端到端加密，relay 运营者无法解密任何内容
2. 钥匙分发零新 UX：房间密钥随配对字符串 v2 走，粘贴即进房；多设备再粘一次
3. 自建用户立即可用：relay 加模式开关，现有明文安装升级后零配置变化、行为不变
4. 隐私承诺诚实可验证：README 写清「服务器看得到谁在线（随机假名 + 时间），看不到在做什么」，不夸大成「什么都不知道」
5. 为托管铺路：E2E 层与账号/配额层正交，项目 3 只需把「房间模式来源」从环境变量换成房间属性

非目标：

1. 账号系统、官网、托管、配额、收款——项目 2/3/4，本文不做
2. 在线换锁/rekey 协议——踢人 = 重建房间（用户已拍板）
3. 成对钥匙（成员间互相保密）——用户已拍板选房间单钥匙
4. 前向保密（ratchet）——钥匙泄露 = 重建房间，presence 无历史可泄露
5. 钥匙恢复体系——无持久数据可恢复，丢钥匙 = 重新被邀请
6. https 邀请链接（`#` 片段带钥匙的一键版）——项目 3 随官网上线，内核复用配对 v2 payload
7. 明文房间强制升级——v1 房间永久保留，自建用户自己信任自己，加密是可选项

反目标（做成了也算失败）：

1. 密钥以任何形式到达服务器：POST/GET 的 URL、query、body、header 均不得含 key；配对字符串是唯一钥匙通道
2. 任何客户端「静默看到空房间 + 绿点」——v1 版本错配必须响亮失败（400 → 连接点报错），v2 错钥匙必须响亮失败（聚合检测 → failed + Notice），逼出升级/重新邀请动作而不是让人困惑「小明去哪了」
3. relay 长出内容理解能力：v2 路径上不得出现任何字段级校验/过滤/落盘
4. 破坏现有明文房间：v1 协议字节级不变，现有安装升级 relay 后零感知
5. 记录行格式/dataview 契约受任何影响——加密只动 presence 传输层，本地记录原样

## 3. 约束

1. 纯逻辑零 obsidian import、vitest TDD：加密模块用 WebCrypto（`globalThis.crypto.subtle`，Obsidian 桌面/移动端与 Node ≥18 测试环境均内置），不引第三方加密库
2. relay 保持零 npm 依赖、纯内存、零落盘；v2 只做信封校验 + 存密文 + TTL 驱逐
3. 品牌规则：用户可见字符串禁 pomodoro；新内部标识符避开 pomo/pomodoro；命令 ID 不带 apple-timer- 前缀
4. 部署顺序铁律（现有规则延续）：**先升 relay 再发插件**——旧 relay 遇 v2 POST 返回 400，新 relay 兼容 v1
5. 三语 README（README.md / README-CN.md / README-JP.md）同步 + relay/README.md 安全模型改写；链接一律绝对 URL
6. 发版三处版本号同步（manifest.json / package.json / versions.json），裸版本号 tag；合并前本地 `npm test && npm run build`
7. 涉时区断言注意 vitest 已钉 TZ=Asia/Shanghai；本设计不新增时区敏感断言（时间值全是 epoch ms）
8. GUI 自动化验证走 /tmp/at-gui/cdp.mjs 双 vault 工具链（工具链可能被清理，最小 CDP 驱动可重写）；dev-vault 插件目录符号链接指向主仓根，工作树验证须临时重指再还原

## 4. 方案对比

### 4.1 加密架构

**A. 房间单钥匙 + 信封信箱（选定，用户已拍板）**：房间创建时生成一把 256 位随机密钥，全房间共用；整个状态包 AES-256-GCM 加密成一坨密文，relay 退化成「认信封不认信」的信箱。优点：密钥管理最简（一把钥匙走配对字符串）、relay 代码反而变简单（字段校验/按人过滤整段删除）、与现有互信小房间模型一致。代价：私袋 opt-in 从 relay 强制变成客户端自觉——技术上任何房间成员都能解密别人的私袋内容（防运营者、不防房间成员）；踢人 = 重建房间。用户知情选择

**B. 私袋另用成对钥匙**：每对人一把独立钥匙，成员间也互相保密。代价：新成员加入 N 次握手、换设备重新交换、钥匙数量 O(N²)，为一个 README 原话「rooms are for people who trust each other」的场景翻倍复杂度，不值。否决

**C. 明文托管 + 诚实披露**：不做加密，README 承诺「我运营、我能看到、我不落盘」。最快上线，但信任疤痕 + 二期协议迁移成本 + 丢掉 local-first 社区核心卖点。用户已否决，选一步到位

### 4.2 钥匙分发

**A. 配对字符串 v2（选定）**：现有 `apple-presence:v1:` 格式加 key 字段、升前缀。零新 UX、多设备顺带解决、不依赖官网。代价：粘贴体验不如一键链接——项目 3 的 https 邀请链接（`#` 片段包同一个 payload）补齐，内核不重做

**B. obsidian:// URI 邀请**：一键但 URI 参数会进 Obsidian 日志/历史，钥匙留痕面大；且自建场景没有官网做中转页。否决

**C. 设备间 QR/配对握手**：体验好但工程量大，presence 场景「再粘一次字符串」已够用。否决

## 5. 用户已拍板的行为

1. **E2E 一步到位**，先免费发给自建用户验证，再上收费托管（2026-12-23）
2. **房间单钥匙**：接受「防运营者、不防房间成员」，私袋 opt-in 在加密房间里是客户端自觉（2026-12-23）
3. **踢人 = 重建房间**：v1 不做在线换锁，新建房间重新邀请（2026-12-23 骨架确认）
4. **四项目顺序 1→2→3→4**；免费档 ≤2 人（商业参数，本文不实施）
5. **踢人 = 双轮换**（2026-12-23）：重建房间 = 换钥匙 + 换 token。被踢者 token 失效（空 404）、旧钥匙解不开新密文，彻底进不来，连在线元数据也旁听不到；运营者重跑 install.sh 轮换 token，房主分发新配对 v2（url/token/key 原子替换）

## 6. 设计者判断（我的 call，用户可否决）

### 6.1 加密构造

- AES-256-GCM，密钥 32 字节（`crypto.getRandomValues`），每条消息独立随机 96 位 nonce；密文格式 `base64url(nonce(12) || ciphertext || tag(16))`
- **AAD 绑定信封**：additionalData = UTF-8(`v2|<id>|<personId>|<device>`)——恶意服务器把 A 的密文挪到 B 的槽位会解密失败，信封与内容不可拆换
- **防重放**：明文内含 `boot`（随机 8 字节 hex，**每次 PresenceClient 实例创建时重新生成——含设置热重启**，seq 随之归零）+ `seq`（本实例内单调递增）；接收方按槽位记录 last boot/seq，同 boot 下 seq **严格回退** = 重放，丢弃；**相等 = relay 原样重服槽位最后一条消息（幂等），接受**——停止广播的 peer（移动端后台、断网）应当在面板里变灰而不是消失，sync-focus 发起者的承诺也不能因广播暂停一拍而被释放（2026-12-23 活体闸门实证）。禁止锚定「插件加载」字面：客户端每次 saveSettings 热重启，boot 不变而 seq 归零会让对端把后续所有广播当回退丢弃，改一次设置 = 数小时静默失联。跨会话重放的固有边界见 §10.6
- 明文 JSON = v1 的 PresencePayload 全字段 + private + boot + seq——**解密后复用现有 v1 字段 sanitize 逻辑**（sanitizeInvite / sanitizeSettledRecord 等原样上岗），加密层不新造一套校验

### 6.2 线上格式 v2

POST `/apple-presence/v2/presence` body：

```json
{ "v": 2, "id": "<personId>.<deviceSuffix>", "personId": "...", "device": "desktop", "payload": "<base64url 密文>" }
```

GET `/apple-presence/v2/room` 响应（**无 `?me=` 参数**——服务器看不懂密文，无从过滤，私袋过滤在客户端解密后做）：

```json
{ "v": 2, "relayNow": 1766500000000, "members": [ { "id": "...", "personId": "...", "device": "desktop", "seenAt": 1766499997000, "payload": "<base64url 密文>" } ] }
```

- relay v2 校验只剩信封：v===2、id 以 `personId.` 开头、device 枚举、payload 为 base64url 字符串且总 body ≤64KB（现有上限不变）；坏信封 400，不碰内容
- `relayNow` / `seenAt` 保持明文（钟差锚点与 TTL 不敏感）；TTL 驱逐、常量时间 token 比较、未认证空 404 全部照旧
- 解密失败（tag 不过/钥匙不对）= 丢弃该成员，不沉整个房间；自己的槽位照旧由客户端过滤
- **错钥匙聚合检测**：连续 3 个 tick「有成员但零个可解密」→ onConnection('failed') + 一次性 Notice「Room key does not match — ask for a new pairing string」。被踢/未拿到新钥匙的成员必须响亮失败，不能「空房间 + 绿点」（反目标 2 对 v2 客户端同样适用）；真空房间（无成员）不受影响，保持 ok

### 6.3 房间模式与版本错配（响亮失败）

- relay 新增环境变量 `RELAY_MODE`：`plaintext`（默认）| `encrypted`。**encrypted 模式下 v1 路径返回 400，plaintext 模式下 v2 路径返回 400**（认证已通过后的 400，与未认证空 404 区分）
- 为什么不用「首个 POST 自动锁定模式」：relay 重启后房间清空，掉队的旧客户端可能抢先 POST 把房间锁回明文，升级用户反被锁出——环境变量确定性无竞态。自建场景房间创建者通常就是服务器运营者（跑 install.sh 的人），改一个 env 符合现有心智；install.sh 已支持 TOKEN/PORT/HOST env 覆盖，**RELAY_MODE 持久化管线需新增**（照抄 PORT/HOST 模式写入 token.env，幂等重跑保留旧值）；用法 `RELAY_MODE=encrypted sudo -E bash install.sh`
- **token 轮换开关**：install.sh 新增 `RELAY_ROTATE=1`——生成新 token、保留 RELAY_MODE 等其余配置，是双轮换（§5.5）的服务器侧动作；不带 ROTATE 的幂等重跑保留旧 token（现有行为不变）
- 为什么不让 v1/v2 槽位共存：parseRoomState 全有或全无（§1.3），v1 客户端见到 v2 成员会整个房间解析失败 → 退避瘫痪；按版本分流 GET 则造成「静默两个平行子房间」，比响亮失败更困惑。单模式 + 400 让错配客户端连接点直接报错，README 指路升级
- 项目 3 托管时模式来源换成「房间创建时选定的属性」，执行逻辑不变（§12）

### 6.4 配对字符串 v2 与钥匙存储

- 新前缀 `apple-presence:v2:`，JSON = {url, token, personId, name, key}，key 为 32 字节的 base64url；严格解析：缺 key、key 解码后非 32 字节、URL 非 http(s) 一律 null。旧解析器遇新前缀按现有严格逻辑拒绝（粘贴 garbage 路径已有 Notice）
- 钥匙存 data.json 新字段 `presenceKey`（与 presenceId/roomToken 同域，随用户自己的 vault 同步——信任域与现有 roomToken 一致，README 注明）。**多设备叙事**：同一 vault 的设备经 data.json 同步自动拿到 url/token/key，无需粘贴；粘贴只服务独立 vault（不同 personId）。自粘贴拒绝（main.ts，2026-12-09 幻影联系人修复）不动——同 personId 的手动副本设备走 vault 同步，不为 v2 放宽自粘贴
- **导入模式切换（Replace / Keep mine）**：Replace = url/token/key 三者原子替换——粘 v2 串整体换房间；粘 v1 串（无 key）清 presenceKey 降级明文，确认框必须明示「将离开加密房间/切换到明文房间」，禁止静默降级；Keep mine = 只登记联系人、绝不碰房间配置（现有行为延续）。现有确认框文案只提 URL/token，需扩展覆盖 key 与模式变化
- **模式由钥匙存在性推导**：roomKey 非空 = 加密房间（走 v2），空 = 明文（走 v1），不设独立开关避免两个状态不同步

### 6.5 设置 UX

- Presence 节新增「Room key」文本框（placeholder 明示「留空 = 明文房间」）+「Create encrypted room」按钮：生成钥匙 → 填入 → 复制配对 v2 字符串到剪贴板 + Notice 提示「发给房间成员；服务器须先设 RELAY_MODE=encrypted」。**重建房间（踢人）引导**：helper text 与 README 写明顺序「运营者先 `RELAY_ROTATE=1 sudo -E bash install.sh` 轮换 token → 房主点 Create encrypted room 生成新钥匙 → 分发新配对 v2，成员一次粘贴原子更新」；按钮改不了服务器 token，引导必须把服务器步骤放前面
- 配对导入现有流程扩展识别 v2 前缀：一次粘贴配好 url/token/key + 加联系人；导入 never 改本机 Display name（现有规则延续）
- 换钥匙 = 事实上重建房间（旧成员解不开新密文），helper text 明示；「踢人 = 新建房间重新邀请」写进 README
- 全部用户可见文案英文（现有惯例），三语 README 同步解释

### 6.6 客户端数据流（加密边界干净）

- 发送：buildPresenceMessage（不变）→ 拆路由字段进信封 → 其余字段 + boot/seq 加密 → POST v2
- 接收：GET v2 → 信封严格解析（新 parseRoomStateV2）→ 逐成员解密 → 解密产物走现有 v1 字段 sanitize → 组装成现有 RoomMember 形状 → onRoom/UI/peerStore/peerCopy/syncController **全部不动**（它们消费的是解密后的 PresencePayload，与明文房间同形）
- PresenceClient 的 getConfig 增加 roomKey 字段；boot/seq 为客户端实例状态（每次实例创建重新生成，含设置热重启，见 §6.1）；加密失败（WebCrypto 异常）= 该 tick 失败走现有退避，不静默降级发明文

## 7. 兼容与部署

1. 现有明文安装：relay 升级后 RELAY_MODE 缺省 plaintext，v1 行为字节级不变，零配置变化
2. 加密房间：运营者 `RELAY_MODE=encrypted sudo -E bash install.sh`（幂等、保留 token）→ 全员升级插件 → 房主「Create encrypted room」→ 分发配对 v2
3. **踢人/重建房间（双轮换）**：运营者 `RELAY_ROTATE=1 sudo -E bash install.sh`（新 token、保留 RELAY_MODE）→ 房主「Create encrypted room」生成新钥匙 → 分发配对 v2 → 成员粘贴原子更新 url/token/key；被踢者旧 token 空 404、旧钥匙解不开新密文，彻底出局
4. 旧插件 + 新 relay（encrypted）：v1 POST 400 → 连接点 failed，响亮失败；新插件 + 旧 relay：v2 路径 404 → 同样响亮失败。README 部署节重申「先升 relay 再升插件」
5. 明文房间与加密房间互不通信（模式不同 = 两个世界），配对字符串前缀即模式标记，被邀请者自动配对
6. 记录格式、dataview 契约、本地统计零影响——加密只动 presence 传输层

## 8. 测试计划（TDD，纯逻辑 vitest）

1. tests/presenceCrypto.test.ts（新）：round-trip；篡改密文/AAD/信封任一字节 → 解密 null；错钥匙 → null；nonce 不重复；boot 变更接受、同 boot seq 回退丢弃
2. protocol 配对 v2：format/parse round-trip；缺 key/坏 key/坏 URL → null；v1 解析器拒绝 v2 前缀；v2 解析器拒绝 v1 前缀
3. relayCore v2：信封校验（坏 v/id/personId/device/payload → 400）；renderRoomV2 无 me 过滤、密文原样透传；TTL 驱逐对 v2 槽位生效
4. relayIntegration：RELAY_MODE 两态下 v1/v2 路径的 200/400 矩阵；未认证空 404 不变；64KB 上限不变
5. client v2：fake http 驱动完整 tick（POST 密文 → GET → 解密 → onRoom 收到与明文同形的 RoomMember）；解密失败成员被丢弃不沉房间；加密异常走退避不降级明文
6. legacy 回归：v1 全套现有用例字节级通过（recordFormat/relayCore/relayIntegration/client 既有用例不改断言）
7. GUI 双 vault 活体：加密房间互看、私袋 opt-in、sync-focus 邀请/加入/到点让位全链路；relay 重启后 3 秒重建；错配版本连接点报错；双轮换后被踢者（旧 token 旧钥匙）响亮失败
8. 错钥匙聚合：连续 3 tick 有成员但零可解密 → failed + 一次性 Notice；真空房间保持 ok；部分成员解密失败只丢成员不沉房间
9. 配对导入模式切换：v2 Replace 三件套原子替换；v1 Replace 清钥匙 + 确认框文案含模式警告；Keep mine 不碰房间配置；自粘贴拒绝不变
10. 双轮换 relayIntegration：token 轮换后旧 token 空 404、新 token 200；install.sh RELAY_MODE/RELAY_ROTATE 持久化与幂等（脚本级验证）

## 9. 文档同步

1. 三语 README Presence 节：加密房间选项、威胁模型（服务器见假名在线元数据/不见内容；成员间互信；私袋 opt-in 加密房间内为客户端自觉）、配对 v2 用法、**踢人 = 双轮换流程（先轮换 token 再换钥匙）**、多设备叙事（vault 同步自动带钥匙，粘贴服务独立 vault）、钥匙存 data.json 随 vault 同步的信任域说明、错钥匙 Notice 的含义与出路（找房主要新配对串）
2. relay/README.md：安全模型改写（明文房间照旧「运营者可见一切」；加密房间「运营者仅见元数据」）、RELAY_MODE 配置行、install.sh 加密覆盖示例、部署顺序
3. 收尾自查：三语各 grep 改动关键词；链接绝对 URL；用户可见字符串无 pomodoro

## 10. 已知边界（诚实清单，README 措辞依据）

1. 服务器仍见：personId（随机假名）、槽位 id、设备种类、在线时间与频率、包大小、IP——「看不到在做什么」为真，「什么都不知道」为假
2. 无前向保密：钥匙泄露后未来消息可被解密，直到重建房间；presence 无历史，泄露面 = 泄露后的实时状态
3. 恶意服务器可丢包/延迟/拒绝服务（可用性攻击），E2E 保机密性不保可用性；boot+seq 挡住重放伪造
4. 钥匙在 data.json：用户自己的 vault 同步渠道（iCloud/Syncthing 等）即钥匙信任域，与现有 roomToken 一致
5. 成员间私袋 opt-in 是客户端自觉（单钥匙的固有代价，用户已拍板接受）
6. 主动恶意服务器可丢活包 + 重放截获的旧密文，把槽位冻在旧状态（boot+seq 挡同会话重放；跨会话旧 boot 会被当作新会话接受）——内容仍保密，但**新鲜度不对主动恶意服务器承诺**；这是轮询架构的固有边界，README 措辞不得承诺「实时且防篡改」

## 11. 风险与缓解

1. **WebCrypto 移动端可用性**：Obsidian iOS/Android 为 Capacitor WebView，crypto.subtle 需 secure context——插件页面满足；GUI 验证须含移动端活体（现有双 vault 工具链覆盖 desktop，移动端手动验证项进 manual-gui-checklist）
2. **配对字符串变长**：加 32 字节 key 后约 +44 字符，base64url 总长仍在一屏可复制范围，无截断风险
3. **用户忘设 RELAY_MODE**：加密房间 POST 400 → 连接点 failed + README 指路；设置面板 helper text 前置提醒
4. **半升级房间**：部分成员未升级 → 400 响亮失败 → 房主重新分发配对 v2 前确认全员版本；README 写明「全员升级后再切加密」

## 12. 后续项目接口预约（本文不实施）

1. **项目 3 托管**：房间模式来源从 RELAY_MODE 环境变量换成房间创建属性；token 认证层挂账号/配额（免费 ≤2 人、付费 ≤10 人 + 3 房间）——E2E 层与账号层正交，密文信箱逻辑原样复用；双轮换的服务器侧动作升级为网页一键「重建房间」（token 轮换 + 通知房主换钥匙），不再需要 SSH
2. **项目 3 邀请链接**：https 链接 `#` 片段包配对 v2 同一 payload（浏览器铁规矩：fragment 不发服务器），落地页触发 obsidian:// 导入——钥匙通道不变，只加一层糖
3. **项目 2 账号**：登录门控在托管 relay 认证层（Bearer token 换发/绑定账号），插件端加登录态；本地加密房间不需要账号
4. **项目 4 收款**：Creem + 爱发电 webhook → 账号库订阅状态 → 配额执行；与本协议零耦合