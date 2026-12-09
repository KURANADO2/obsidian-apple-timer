# Apple Timer 二期设计：多人在线互看（presence）

> 状态：**用户已批准**（2026-12-02 对话确认「先这么定」，无修改要求，含 §15.3 期望确认）；下一步 writing-plans——因用户更换模型 key，由之后的新会话开工，见 `docs/superpowers/handoffs/2026-12-02-apple-timer-phase2-impl.md`
> 日期：2026-12-02；同日经独立 builder 评审后修订（客户端 HTTP 机制、两级身份模型、配对串语义、开工冒烟前置——修订清单见 §15.4）
> 上游输入：`docs/superpowers/handoffs/2026-12-01-apple-timer-phase2.md`、v1 设计 spec §10、仓库根 `CLAUDE.md` 品牌规则
> 已拍板：传输形态选方案 B（用户 2026-12-02 选定）

## 1. 意图与背景（why）

v1（tag `v1.0.0`，main=`57115d4`）是纯单机番茄钟。spec §10 已确认二期场景：两人（或多人）各自在自己的 vault 中工作，实时看到对方的专注状态——「陪伴感」是二期的核心价值。v1 已预留三个钩子：`engine.on` 事件总线、记录行 `author` 字段、`todayStats` 内存计数；二期 = 在其上加传输层，**引擎与数据格式零改动**。

合规红线（spec §10，不可谈判）：

1. 所有网络端点由用户显式配置，默认关闭，README 明示
2. 绝不内置任何官方/公共中继服务器
3. 无遥测延续：除用户配置的端点外零外发

## 2. 用户场景输入（2026-12-02 对话记录）

1. 设备：尽量支持所有设备（桌面 + 移动端），移动端既要能看也要能被看（「被看」受 OS 前台政策限制，见 §11.4）
2. 网络：局域网、Tailscale、公网都要尽量支持
3. 开关：「看对方」与「被对方看」是两个独立开关
4. 技术门槛：装 Tailscale「谁都能做」，用户接受一次性自托管部署步骤

## 3. 目标（v2）

1. 实时互看：阶段（focus / shortBreak / longBreak / idle）、倒计时、今日完成数与分钟数、周期进度
2. 当前标题 / 任务摘要：逐对 opt-in 后才广播（红线）
3. 多人房间（≥2 人，协议不写死人数）
4. 全设备对称：桌面与移动端能力一致（都是纯 outbound 客户端；移动端「被看」仅在前台成立，见 §11.4）
5. 全网络可达：任何能 outbound HTTP 的环境（LAN / tailnet / 公网）
6. 中继为仓库附带的零依赖脚本，用户自托管；插件本体零第三方运行时依赖、零 Node 模块、零监听

## 4. 非目标（v2 不做）

1. 不同步/合并对方记录到自己的 vault——记录行严格本地
2. 不做插件内嵌 host 模式（桌面监听兼任 relay）——未来增量，协议按 relay 无关设计留出空间
3. 不做离线消息、历史回放、统计曲线/周报
4. 不做 peer 状态变化的系统通知（仅面板查看）
5. 不做 relay 发现/目录服务（红线 2）
6. 不做端到端加密——传输安全交给 Tailscale / HTTPS，README 说明
7. 不做多房间/分组——一个插件实例连一个房间
8. 不做 per-person 凭据与防冒充——token 即房间全权，房间内成员互信（§11.3）

## 5. 反目标（做到也算失败）

1. 主开关关闭时发出任何网络包 = 失败
2. relay 把状态或日志落盘 = 失败（隐私）
3. 未经逐对 opt-in，title/task 出现在网络上 = 失败
4. 插件引入第三方运行时依赖或 Node 专属模块 = 失败
5. 改动 v1 引擎、记录行格式、dataview 契约 = 失败

## 6. 约束

1. **v1 spec §5.1 约束原样保住（本期选型的关键结论，无需修订）**：插件运行时只用 Obsidian API + Web API——网络请求走 Obsidian 官方 `requestUrl`（Obsidian API，绕过 webview 的 CORS 限制，选型理由见 §8.7）；定时器与随机数用 Web API（setInterval / Web Crypto / localStorage）；零 Node 模块、零第三方依赖。relay 脚本是仓库附带的自托管工具，不进 esbuild bundle、不进市场 release 工件（main.js / manifest.json / styles.css），不受插件运行时约束管辖
2. `isDesktopOnly: false` 保持
3. 品牌词规则（仓库根 CLAUDE.md）：用户可见字符串禁 pomodoro；本设计用户可见用词为 Presence / Peers / focus session
4. data.json 向后兼容：仅新增 `presenceId` 字段（人级身份，见 §9.2），settings / snapshot 现有形状不动
5. 零 vault 写入：presence 全程不写任何 vault 文件；设备标识存 localStorage（应用本地存储，不在 vault、不随 iCloud 同步）
6. UI 文案英文（v1 spec §13.6 i18n 决定延续）

## 7. 候选方案与取舍（Approaches）

### 方案 A（否决）：P2P 直连混合

每台桌面的插件内起 Node `http` 小服务持有自己状态；移动端无法监听，改为定时把自己的状态 POST 给配置好的桌面 peer，由桌面 peer 代为转发；全员两两互配 URL + token，组成全网状。

- 否决理由：1. 双方只有移动端在线时无宿主，互相看不见（违背目标 4）2. 公网必须靠 Tailscale 兜底 3. 桌面端要用 Node 模块 → 触发 v1 spec §5.1 约束修订，且桌面/移动角色分叉 4. N 人要配 N² 对

### 方案 B（选定）：自建轻量中继 + 插件纯客户端

仓库附零依赖 Node relay 脚本（POST 收状态 / GET 返回房间全员状态 / 房间 token 认证 / 纯内存不落盘），用户跑在任意常开机器上；插件只做 outbound HTTP（Obsidian `requestUrl`）：短轮询（默认 3s）+ 事件驱动即时广播；倒计时由接收方本地插值。

- 优点：全设备对称、全网络可达、插件约束零修订、审核面最小（无监听）、房间模型天然多人
- 代价：多一个自托管进程（用户已明确接受，见 §2.4）；数据经过用户自己的 relay（自托管 = 自信任）

### 方案 C（否决）：WebSocket 中继

推送最实时，但 relay 需引入 `ws` 库、客户端要处理断线重连、移动端后台长连接生命周期复杂。番茄 presence 在 3s 轮询 + 本地插值下与推送体感无差，复杂度买不来可感知收益。

用户 2026-12-02 选定方案 B。

## 8. 简报 §6 八个设计问题逐条回答

### 8.1 问题 1 时钟偏移：传 remaining，不传绝对时刻

发送方在**发送瞬间**把 snapshot 折算成 `remainingMs`（running 时 = `max(0, endsAtMs - now)`；暂停/休息待开始时 = `snapshot.remainingMs` 冻结值）；接收方记录本地到达时刻 `localArrivalMs = Date.now()`，显示值 = `remainingMs - (nowLocal - localArrivalMs)`，钳位 ≥0。

- 选择理由：传绝对 `endsAt` 要求两台机器时钟一致（民用设备偏移可达分钟级，显示直接错）；remaining + 本地插值方案里**发送方时钟完全不参与显示计算**，偏移天然免疫
- 简报担心的「暂停语义复杂」不存在：wire 消息带 `running` 布尔，接收方 `running=false` 时不减扣、显示冻结值
- 插值误差 = 一次网络往返（LAN / tailnet 内毫秒级），每次轮询重置，肉眼不可见
- 倒计时走到 00:00 后：接收方**不本地猜测**阶段翻转（focus→break 的时长配置在对端），显示 00:00 + 等待态，等下次轮询确认——宁可慢 3 秒，不猜错

### 8.2 问题 2 presence 语义：stale 用 relay 时钟判，无优雅下线

- relay 为每个成员槽位记录 `seenAt`（relay 收到 POST 的时刻）；GET 响应带 `relayNow`；接收方用 `relayNow - seenAt` 算离线时长——**同一台机器的时钟差**，免疫两端偏移——再加上本地累计的流逝时间
- stale 阈值 = `max(15s, 5 × pollInterval)`；某人的**全部设备槽位**都超时 → 该成员卡片灰显 + "last seen Xm ago"
- 休眠 / 关 app / 断网 / 移动端退后台（§11.4）一律归结为「POST 停止」→ 超时自动灰显；**不做**优雅下线信标（`navigator.sendBeacon` 在 Obsidian 卸载路径不可靠，stale 机制已完整覆盖，不值得加复杂度）
- 恢复后第一个 tick 即重新登记，peer 端数秒内恢复点亮
- 心跳与 vault 同步零交集（约束 5）：presence 不写任何 vault 文件

### 8.3 问题 3 配对与认证：房间 token + 一键配对串

- 房间 = relay URL + room token（256-bit 随机 hex，relay 脚本 `--gen-token` 子命令生成）
- relay 校验 `Authorization: Bearer <token>`，**常数时间比较**；错误或缺失 → `404` 空响应——扫端口者得不到任何信息，连「这里有个服务」都不泄露（`requestUrl` 无 CORS 预检，沉默可彻底贯彻，见 §8.7）
- 配对串：`apple-presence:v1:<base64url(JSON{url, token, personId, name})>`——携带**发送方**的身份信息；粘贴语义 = ①填充本机 relayUrl / roomToken（已有不同值时 Notice 确认后覆盖）②把对方 `{personId, name}` 登记进本机联系人列表；**绝不改写接收方自己的 presenceName**（builder 评审修正：原稿「导入三个字段」会静默覆盖接收方名字，两人同名）
- 联系人的用途：对方尚未上线（或纯观看不上报）时也能在设置里对其勾选「分享标题」——shareTitleWith 的键（personId）由此获得，不依赖房间发现
- 传输安全：tailnet 内由 Tailscale 加密；公网部署 README 建议 HTTPS 反代或 tailscale serve；插件接受 `http://` 与 `https://` URL（局域网 http 直连是常态，不强制拦截，风险写入 README）

### 8.4 问题 4 隐私粒度：默认最小广播 + per-pair private 通道

- **默认广播字段**：name、phase、running、remainingMs、cycleIndex、today（count/minutes）、device——不含 title、不含 task、不含任何笔记路径
- title/task 走 `private` map，**按 personId 作键**（人级而非设备级：勾一次，对方所有设备都能收到）：仅当我在设置中对某成员显式勾选「分享标题」，才写入 `message.private[peerPersonId]`；**relay 只向被指定者投递**（按 GET 的 `?me=` 参数过滤，见 §9.2），满足 spec「逐对 opt-in」红线
- 自身两个独立开关（用户场景输入 3）：`broadcastMyPresence`（被看）/ `watchPeers`（看人），互不依赖：可以只看人不被看、只被看不看人
- 一致性推论：`broadcastMyPresence=false` 的用户不出现在房间列表，别人无法对其勾选 opt-in，也就收不到任何 title——「不让自己被看」与「收不到别人标题」语义自洽（配对串交换 personId 可绕过发现限制，属用户显式行为）
- relay 零落盘、零日志（默认关闭请求日志），状态纯内存

### 8.5 问题 5 多人扩展：房间模型，协议不写死人数

- `members` 数组 + `private` 按 personId 寻址，N 人即用；GET 复杂度 O(members)，目标场景 2–8 人毫无压力
- 新成员加入 = 发一条配对串，无需任何现有成员改配置

### 8.6 问题 6 市场合规：默认关 + 仅 outbound + README 明示

- presence 主开关默认 false；关闭时 `PresenceClient` 根本不实例化——零网络包、零定时器（反目标 1 的机制保证）
- 插件无监听、无 Node 模块、仅经 `requestUrl` outbound 到用户配置的 URL——审核面比 v1 还小；市场先例：几乎所有联网 Obsidian 插件都用 `requestUrl` 连用户自配置端点（各类 sync / webhook 插件）
- README 新增 "Presence (opt-in)" 节：发送字段清单、relay 自托管步骤、安全建议、明示无遥测且无官方 relay（红线 1、2 的公开承诺）
- relay 脚本随 GitHub 源码仓库分发，不进 release 工件

### 8.7 问题 7 零第三方依赖约束：**无需修订**（选型关键结论）+ HTTP 机制修订

- 插件侧零 Node 模块、零第三方依赖，v1 spec §5.1「不使用 Node 专属模块」约束**原样保留**，不需要用户批准修订（简报问题 7 预设的修订仅在选 HTTP 服务端路线时才需要，方案 B 使其消失）
- **HTTP 机制（builder 评审修订，替代原稿的 plain fetch）**：插件跑在 webview 内（桌面 origin `app://obsidian.md`、移动端 capacitor 系），plain `fetch` 受 CORS 管辖——`Authorization` 头 + JSON body 会触发 OPTIONS 预检，而预检不携带认证，relay 要么对未认证预检放行（打破 §8.3 的 404 沉默）要么全部请求失败；且 iOS ATS / Android 对 `http://` 地址的 webview 直连另有拦截风险。Obsidian 官方 `requestUrl` 绕过 webview 网络栈、走原生 HTTP：天然免 CORS（无预检，404 沉默完整保留）、移动端 `http://` 直连预期可达，且本身就是 Obsidian API——§6.1 约束文字一字不改
- 代价与对策：`requestUrl` 无 AbortController——超时改为 `Promise.race`（5s）+ 单调序列号丢弃迟到响应（§9.4）
- **开工前置验证**：实现期第一个任务 = 桌面 + 移动真机对本地 relay 的 `requestUrl` 连通冒烟（§13.0）；移动端 `http://` 可达性若不成立，回到本文档修订（如强制 HTTPS 建议或重评方案），不带病硬写
- relay 脚本用 `node:http` / `node:crypto`，是自托管工具，不属插件运行时（约束 1 的管辖划分）
- 身份 id 生成：优先 `crypto.randomUUID()`，非 secure context 缺失时降级为时间戳 + 随机串拼接——id 只是标识符、不承担安全职能，降级安全

### 8.8 问题 8 与 v1 事件总线对接：纯订阅者，引擎零改动

- `PresenceClient` 订阅 `engine.on(...)`：任何 `TimerEvent` 触发一次即时 POST（250ms 防抖合并事件风暴），状态翻转秒级到达 peer 端
- 周期 tick（默认 3s）POST 兜底兼保活；GET 与 POST 同 tick 完成（先 POST 自己再 GET 房间，一个往返序列）
- `todayStats` 经 `plugin.getTodayStats()` 回调注入——v1 的跨日归零逻辑原样复用，今日数直接上传 ✓
- 渲染链路：GET 响应 → `peerStore`（纯逻辑，含按人合并）→ 面板 peer 区；peer 倒计时由 v1 已有的 1s 心跳驱动本地插值刷新，不等轮询

## 9. 核心设计

### 9.1 系统拓扑

```
[我的 Obsidian 桌面/移动] --requestUrl--> [自建 relay] <--requestUrl-- [对方 Obsidian 桌面/移动]
      纯客户端                          零依赖 Node 脚本                  纯客户端
```

一个实例 = 一个房间；房间内所有人连同一 relay URL + token。relay 可部署在：常开服务器（推荐）、tailnet 内任意机器、局域网内任意机器。

### 9.2 身份模型与 wire 协议（v1）

**两级身份（builder 评审修订，替代原稿单一 presenceId）**：

| 标识 | 含义 | 存放 | 生命周期 |
|------|------|------|----------|
| `personId` | 人 | `data.json.presenceId`（vault 内） | 首次启用生成，永久；随 vault iCloud 同步——同一人的多设备**天然共享**，这正是人级身份想要的 |
| `deviceSuffix` | 设备 | localStorage（vault 外，约束 5） | 每设备独立随机串；丢失（清缓存/重装）自动重新生成 |
| `memberSlotId` | relay 成员主键 | 不存储，= `personId + '.' + deviceSuffix` | 槽位级；24h 无心跳被驱逐 |

- 为什么拆两级：data.json 随 iCloud 同步，同一人的 Mac 和 iPhone 会拿到同一个 id——若 relay 按单一 id 覆盖存储，对方面板上此人状态会在两台设备间反复跳变（用户 Mac+iPhone 环境**必然**踩中，且 v1 双 vault 的 GUI 验证配方恰好测不出）。槽位化后各设备独立上报，客户端按 personId 合并显示（§9.5），用户看到的仍是「一个人」
- 桌面 Obsidian 的 localStorage 跨 vault 共享（同 `app://obsidian.md` origin）：同机开两个 vault → deviceSuffix 相同、personId 不同 → slotId 仍唯一 ✓（GUI 验证 §13.3 覆盖此路径）
- title 的逐对 opt-in、面板显示、联系人列表全部锚定 **personId**——设备更换/新增不影响任何隐私授权

**端点**（relay 提供；除下表两个路径外一律 404 空响应）：

| 方法 | 路径 | 用途 |
|------|------|------|
| POST | `/apple-presence/v1/presence` | 发布自己（本设备槽位）的最新状态 |
| GET | `/apple-presence/v1/room?me=<personId>` | 拉取房间全员状态；`me` 用于 private 过滤 |

POST body（PresenceMessage）：

```json
{
  "v": 1,
  "id": "<personId>.<deviceSuffix>",
  "personId": "<personId>",
  "device": "desktop",
  "name": "jing",
  "phase": "focus",
  "running": true,
  "remainingMs": 754000,
  "cycleIndex": 2,
  "today": { "count": 5, "minutes": 125 },
  "private": {
    "<peer-personId>": { "title": "Write design doc", "task": "Fix parse layer" }
  }
}
```

字段规则：

1. `device` ∈ `desktop | ios | android`（由 Platform API 判定，接线层注入）
2. `phase` ∈ `idle | focus | shortBreak | longBreak`；idle 时 `running=false`、`remainingMs=0`、`cycleIndex` 照传
3. `remainingMs` = 发送瞬间的剩余毫秒（§8.1），接收方本地插值
4. `today` = v1 `todayStats`：count 单位「个」、minutes 整数分钟
5. `private` 可整体缺省；键为对方 **personId**；`title` / `task` 各 ≤80 字符（客户端发送前截断，relay 侧再以 200 硬上限防御恶意超长）；`task` = `anchor.display` 展示文本，**不含 path / blockId**（对端 vault 不同，路径无意义且泄露结构）
6. `name` ≤40 字符，同样双端截断
7. relay 对未知 `v` → 400；body >64KB → 413；JSON 解析失败 → 400

GET 响应（RoomState）：

```json
{
  "v": 1,
  "relayNow": 1733040000000,
  "members": [
    {
      "id": "<personId>.<deviceSuffix>",
      "personId": "<personId>",
      "device": "desktop",
      "seenAt": 1733040000000,
      "presence": {
        "name": "jing", "phase": "focus", "running": true,
        "remainingMs": 754000, "cycleIndex": 2,
        "today": { "count": 5, "minutes": 125 }
      },
      "private": { "title": "Write design doc", "task": "Fix parse layer" }
    }
  ]
}
```

1. `members` **包含请求者自己的全部设备槽位**（relay 不做排除，客户端过滤/合并）——简化 relay，客户端顺带获得「我广播出去的样子」的回显
2. `private` 已展平：仅含发给 `?me=` 所指 personId 的部分；无则该字段缺省；`me` 缺省时所有 private 剥除（纯观看兼容）
3. `seenAt` = relay 最后一次收到该槽位 POST 的时刻；`relayNow` = 响应生成时刻（同机器时钟，差值免疫偏移，§8.2）
4. relay 删除 `seenAt` 距今 >24h 的槽位（内存卫生）；relay 重启全部归零，客户端下一轮询（≤3s）自动重建

### 9.3 relay 脚本（`relay/` 目录，随仓库分发）

1. `relay/relay-core.mjs`：纯函数核心——token 常数时间比较、槽位 upsert、private 按 `?me=` 过滤、24h 驱逐、字段校验/截断——**vitest 直接 import 单测**
2. `relay/apple-presence-relay.mjs`：`node:http` 薄壳 + CLI；env 配置：`RELAY_PORT`（默认 8787）、`RELAY_TOKEN`（**必填，缺失拒绝启动**——防裸奔）、`HOST`（默认 `0.0.0.0`，README 警示公网部署优先绑 tailscale IP）；子命令 `--gen-token` 输出 256-bit hex
3. `relay/README.md`：部署示例（裸 node、systemd unit、Docker、tailscale serve / HTTPS 反代）、安全须知
4. 运行时要求 Node ≥18，零 npm 依赖

### 9.4 客户端模块（`src/presence/`，延续 v1 严格分层）

| 文件 | 层 | 职责 |
|------|-----|------|
| `protocol.ts` | 纯逻辑 | `buildPresenceMessage(snapshot, today, opts)` / `remainingAtSend(snapshot, nowMs)` / `parseRoomState` / `interpolateRemaining(member, localNowMs)` / `staleAgeMs` / `parsePairingString` / `formatPairingString` / slotId 构建 / 截断消毒 |
| `peerStore.ts` | 纯逻辑 | `upsertSlots(prev, room, nowLocalMs)` → 按 personId 合并 → `PersonView[]`：槽位优选（全部 stale → 人 stale；活跃槽位按 focusing-running > break-running > 暂停/待开始 > idle，同级取 seenAt 最新）、显示倒计时取选中槽位、多活跃设备附设备数提示、排序（focusing > break > idle > stale，同级按 name） |
| `client.ts` | 准纯逻辑 | `PresenceClient`：轮询循环、engine 事件订阅 + 250ms 防抖即时广播、指数退避（3s→6s→12s→24s→30s cap，成功即复位）、超时 = `Promise.race`(5s) + 单调序列号丢弃迟到响应、连接状态输出（ok / retrying / failed）；HTTP 适配器 / `now` / timer 全部构造注入（仿 v1 `VaultIO` 接缝模式）→ vitest 可测循环逻辑，**client.ts 自身零 obsidian import** |
| `main.ts` 接线 | 胶水 | 仅主开关开启时实例化；注入包装 `requestUrl` 的 HTTP 适配器、engine、`getTodayStats`、settings、device 标签；`personId` 持久化于 `data.json.presenceId`；`deviceSuffix` 读写 localStorage（异常时降级为内存随机——代价仅为本启动换槽位，人级身份与 opt-in 不受影响）；设置变更时热重启 client（stop → start） |

轮询定时器预案：首版用 `window.setInterval`；若 GUI 验证（§13.3）发现桌面窗口最小化/被遮挡时 Chromium 后台节流导致轮询停摆（表现为 peer 端误 stale），把定时器移入 Web Worker（worker 计时不受页面可见性节流，纯 Web API，不违反约束 1）——触发条件明确，不预先复杂化。

### 9.5 UI：面板 peer 区（`TimerView` 追加）

1. 位置：「今日小结」之下；主开关关闭时**整区不渲染**（零 UI 痕迹）
2. **一人一卡**（多设备槽位已在 peerStore 合并）：状态点 + 名字（多活跃设备时附提示）+ 阶段词 + 倒计时 MM:SS + `🍎 N · M min today` + （对方分享给我的）title / task 行
3. 状态点配色：focusing = 苹果红（脉冲动画，与 v1 进行中圆点一致）、break = 绿、idle = 灰、stale = 淡灰且整卡灰显 + "last seen Xm ago"
4. 区右上角连接状态小点：绿 = relay 可达 / 黄 = 退避重试中 / 红 = 持续失败或配置错误
5. peer 倒计时每秒刷新：由 v1 已有的 1s 主心跳驱动 `interpolateRemaining` 重算，不等轮询
6. 文案全英文、无 pomodoro（约束 3、6）

### 9.6 UI：设置组（Presence）

见 §10 清单。「房间成员」列表按 **person 级**渲染，数据源 = 联系人（配对串登记，§8.3）∪ 最近房间状态中发现的 personId（槽位去重合并）；每行显示 name + personId 尾 4 位 + "Share my title with them" 勾选框（写 `shareTitleWith[personId]`）；成员离线也保留行。

### 9.7 多人扩展

见 §8.5；面板 peer 区为可滚动列表，不做人数上限（目标场景 2–8 人）。

## 10. 设置项清单（新增）

| 设置项 | 类型 | 默认 | 说明 |
|--------|------|------|------|
| `enablePresence` | toggle | `false` | 主开关；描述明示 "OFF = zero network requests" |
| `relayUrl` | text | `''` | 如 `https://relay.example.ts.net` 或 `http://100.x.y.z:8787` |
| `roomToken` | text | `''` | 房间共享 token（密码式掩码输入） |
| `presenceName` | text | `author` 值 | 自己的显示名 ≤40 字符；空则回退 author，再空回退 "Anonymous"；**配对串导入永不改写此项**（§8.3） |
| `broadcastMyPresence` | toggle | `true` | 是否被看到（主开关已 opt-in，故默认开） |
| `watchPeers` | toggle | `true` | 是否看别人 |
| `pollIntervalSec` | dropdown | `3` | 2 / 3 / 5 / 10 秒 |
| `shareTitleWith` | record | `{}` | `{personId: true}` 逐对 opt-in 表；经成员列表 UI 勾选，不手填 |
| `knownContacts` | record | `{}` | `{personId: name}`，由配对串粘贴登记；成员列表的离线数据源 |
| 按钮行 | button×3 | — | Copy pairing string / Paste pairing string / Test connection |

`data.json` 新增：`presenceId`（**personId**，人级身份，首次启用生成、永久复用、随 vault 同步至本人其他设备）；`deviceSuffix` 在 localStorage（vault 外，§9.2）。

## 11. 安全与市场合规

1. 默认关 + 仅 outbound + 无监听（§8.6）；`isDesktopOnly: false` 不变
2. token 常数时间比较；未认证一律 404 沉默（`requestUrl` 无 CORS 预检，沉默可彻底贯彻）；relay 零落盘零日志
3. 威胁模型（写入 README）：relay 运营者可见房间全部流量 → 自托管 = 自信任；token 泄露 = 可读写房间 → 轮换 = relay 换 token 重启 + 全员更新配置；**房间内成员互信**——任何持 token 成员可在 `?me=` 声称他人 personId 读取发给对方的 title，房间内无 per-person 凭据（与「token = 全权」一致；夫妻/好友场景可接受，对抗性环境勿用）；无重放防护（presence 是幂等状态广播，重放无害）
4. **移动端可见性上限（OS 政策，插件层无解，需用户批准时知情）**：iOS/Android 上 Obsidian 退后台即挂起 JS，POST 停止 → 15s 后对方看到 stale 灰显。「移动端被看到」仅在 Obsidian 前台成立；手机锁屏专注的 25 分钟在对方眼中是灰的。写入 README Known limitations；§13.3 验收口径同步。桌面端另有 Chromium 后台节流风险与预案（§9.4）
5. 无遥测承诺延续：除用户配置的 relay URL 外，插件不产生任何网络请求

## 12. README 增补

新增英文节 "Presence (opt-in)"：功能一句话、发送字段清单（与 §9.2 一致）、relay 自托管三步命令、配对串交换说明、安全建议（tailscale / HTTPS）、威胁模型摘要（§11.3）、明示 "no telemetry, no official relay server, disabled by default"；Known limitations 节补移动端前台限制（§11.4）。README 总行数目标 ≤150 维持——relay 部署细节留在 `relay/README.md`，主 README 只给链接与最小步骤（取舍留实现者，§14.5）。

## 13. 测试策略

1. **§13.0 开工冒烟（实现期第一个任务，先于一切正文代码）**：本机起 relay；桌面 dev-vault 内 `requestUrl` 对 relay 实测 GET/POST 各一次；移动真机（iPhone/Android 任一）同测——重点验证移动端对 `http://` 局域网地址的可达性。**不通过 → 停止实现，回到本设计文档修订**，不带病硬写
2. vitest 单测（TDD，先红后绿）：`protocol.ts`（slot 构建、配对串、插值、截断、private 组装）/ `peerStore.ts`（槽位合并、优选、stale、排序）/ `relay-core.mjs`（token 比较、upsert、`?me=` 过滤、驱逐）全部纯函数；`client.ts` 用注入的 fake HTTP 适配器 + 假 timer 测：防抖、退避、超时 race、序列号防串线
3. relay 集成测试：vitest 内 `child_process.spawn` 随机高端口起真实 relay，HTTP 实测：404 沉默（含未知路径、错误 token、缺 token）、private 过滤（`me` 命中 / 缺省 / 冒充他人）、413/400 边界、24h 驱逐
4. GUI 活体验证（沿用 v1 CDP 配方，`--remote-debugging-port=9222`）：同机双 Obsidian 窗口（主 vault + dev-vault = 两个 personId、同一 localStorage = 同 deviceSuffix，验证 slotId 唯一与两卡并存）+ 本机 relay：互见、状态翻转秒级到达、杀 relay 后 stale 灰显与恢复、title 逐对 opt-in 生效、双开关矩阵（看/被看四组合）、**桌面窗口最小化 10 分钟观察轮询连续性**（触发 §9.4 Worker 预案的判据）；移动真机条件允许时加测：同一 vault 双设备（Mac + iPhone）→ 第三方视角一人一卡合并显示
5. 回归基线：v1 全部 179 测试零改动通过；`npm run lint` 0 error
6. 验证完成后提醒用户以普通方式重启 Obsidian 关闭调试端口（v1 规程）

## 14. 留给实现者自行决定的事项

1. peer 卡片具体布局与 CSS 变量（跟随 v1 面板既有风格）、多设备提示的呈现形式
2. 防抖 / 退避参数微调（基准：防抖 250ms，退避 3s→30s）；槽位优选同级的 tie-break 细节
3. 配对串 base64url 编码实现与导入失败 / token 冲突的提示文案
4. 连接状态点的交互细节（tooltip 或 Notice）
5. README 节篇幅取舍（主 README 精简 vs 细节进 relay/README.md）
6. relay 的 Dockerfile / systemd unit 示例文本
7. `crypto.randomUUID` 与 deviceSuffix 降级路径的具体拼接格式
8. `requestUrl` HTTP 适配器的具体签名与错误归一化（网络错误 / 非 2xx / 超时 → 统一退避信号）
9. Web Worker 定时器预案的具体实现（仅在 §13.3 判据触发时做）

## 15. 决策记录

### 15.1 用户拍板

1. 场景四答（2026-12-02）：全设备 / 全网络尽量支持、「看 / 被看」独立开关、对方能装 Tailscale——见 §2
2. 传输形态选方案 B（2026-12-02 用户选定）：自建 relay + 插件纯客户端

### 15.2 AI 配套提案（第一批，非用户逐条拍板，批准时请重点检查）

1. §8.1 传 remaining + 接收方本地插值，不传绝对时刻、不做时钟同步
2. §8.2 不做优雅下线信标，stale 超时机制全覆盖
3. §8.3 未认证请求一律 404 沉默（连服务存在性都不泄露）
4. §10 `broadcastMyPresence` / `watchPeers` 默认 `true`（主开关本身已是显式 opt-in，二级开关默认开符合「互看」意图）
5. §9.2 task 摘要只传 `anchor.display` 展示文本，不传 path / blockId
6. §9.2 GET 响应包含请求者自己的槽位（relay 简化，客户端过滤）
7. 轮询默认 3s；relay 默认端口 8787；stale 阈值 `max(15s, 5×poll)`

### 15.3 需用户批准时确认的期望（无技术备选）

1. §11.4 移动端「被看到」仅在 Obsidian 前台成立（OS 挂起政策）；批准本文档即视为接受并写入 README Known limitations

### 15.4 builder 评审修订（2026-12-02，AI 裁决，批准时请重点检查）

1. 客户端 HTTP 机制：plain `fetch` → Obsidian `requestUrl`——CORS 预检会打破 404 沉默、移动端 `http://` 有 ATS/混合内容拦截风险；`requestUrl` 属 Obsidian API，约束表述零改动（§8.7）
2. 两级身份模型：personId（vault 内，人级，随 iCloud 同步）+ deviceSuffix（localStorage，设备级）→ memberSlotId 为 relay 主键；解决同一 vault 多设备互踩槽位；UI 按人合并一人一卡；opt-in 锚定 personId（§9.2 / §9.5）
3. GET 增加 `?me=<personId>` 供 relay 剥 private；房间内互信、无 per-person 凭据，威胁模型明示（§9.2 / §11.3）
4. 配对串携带 `{url, token, personId, name}`：粘贴 = 填配置 + 登记联系人，永不覆盖接收方显示名；联系人列表使离线成员也能被 opt-in（§8.3 / §10）
5. 开工冒烟（§13.0）：移动端 `requestUrl` 可达性验证前置为实现期第一任务，不通过即回炉
6. 桌面后台节流预案：Web Worker 定时器，触发判据写在 §13.3（§9.4）

### 15.5 仓库与版本备注（评审核实的现状漂移）

1. 简报「无 remote、未 push」已过时：origin 已建（GitHub `KURANADO2/obsidian-apple-timer-`），main 已推至 `224866a`，`.github/workflows/release.yml` 与 `versions.json` 就位
2. 合并流程恢复用户级约定：主目录 `git pull origin main` → merge → 永不自动 push
3. manifest 版本本期建议升 `1.1.0`（semver：向后兼容新增功能）；release 由用户打 tag 触发，非本期范围

## 16. 增补（2026-12-09，peer-record-copy 设计，见 2026-12-09-peer-record-copy-design.md §6）

1. §8.1 例外注：结算记录（private.recs 通道）携绝对 epoch ms（发送方时钟原值），理由：「与发送方自己的行一致」要求发送方时钟；本条仍管辖实时倒计时插值（remaining），两者互不影响
2. §4 非目标 3 边界注：3 分钟携带窗口 + 3 分钟槽龄容忍构成有界、非持久、无离线送达的「准实时投递」，不构成历史回放；对外统一口径「结算后最迟约 6 分钟可被抄到」
3. relay 零落盘不变：recs 仅存内存房间状态，随槽位消亡；relay 只做校验与透传（validatePresenceMessage 白名单内新增 recs 段）
