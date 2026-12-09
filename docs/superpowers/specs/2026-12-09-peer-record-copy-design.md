# 设计文档：把对方的结算记录抄进自己的日志文件（peer record copy）+ 记录格式时区化

日期：2026-12-09
状态：待用户批准（v2：并入格式时区化、吸收 builder check 三处修正、记录格式活体实测结论）
关联：`docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md`（presence v1 设计，下文 §n 均指该文档）；dev-vault 活体实测证据 `/tmp/at-gui/tz-05.png`（2026-12-09）

## 1. 意图与动机

日志行已带 author 字段。用户希望：房间里看到的对方的专注/休息结算记录，也写进**自己的**日志文件，供以后 dataview 统计复盘与互相监督。

用户口径（逐条确认过）：

1. 不要对方的完整历史日志，只记窗口期内看到的结算；对方没开 presence、没进房间、离线等情况下产生的记录，不需要
2. focus 和 break 都抄
3. 写同一个日志文件（`apple-log.md` 或按现有 rotation 配置对应的文件）
4. 逐人勾选开关，默认关闭
5. 在「本地观察推断」（方案一）与「结算端广播」（方案二）之间，用户明确选择方案二，理由：拿到的记录必须和对方自己的记录一样
6. 不追离线对方，不做无限重试
7. **记录格式时区化与本项目合并，现在一起做**（用户 2026-12-09 拍板）；log 存带时区的时间戳，渲染交给 dataview 配置
8. **旧记录行可全部删除**（插件未上架、仅用户自用测试数据）——不需要迁移工具、不需要新旧混排兼容、README 的 legacy 说明删除；解析层对旧写法的容忍仅作为零成本保险保留

## 2. 目标 / 非目标 / 反目标

### 2.1 目标

1. 对方完成（或放弃）一个 session 后，其**引擎结算的原值记录**经现有 presence 通道送达互相勾选的对端，并写入接收方的日志文件；同队同时区时行与发送方自己写出的行逐字节一致（跨时区时为时刻一致、各自本地墙钟显示，见 §5.7.5）
2. 双方各自逐人 opt-in：发送方 `shareRecordsWith`（与谁分享结算记录）、接收方 `copyPeerLogFrom`（抄谁的记录），均默认空表 = 功能全关、零额外线上数据
3. 窗口期内的重复投递不产生重复行（去重）
4. 同文件写入不污染接收方自己的「今日统计」与对外广播的 today 计数
5. **记录行时间戳时区化**：存无歧义时刻（带 UTC 偏移），dataview 阅读视图按观看者本地时区渲染；排序与比较升级为真时序

### 2.2 非目标

1. 不做离线补传：超出携带窗口的记录永久错过（用户口径）
2. 不做历史回放、不做全量日志同步
3. anchor（任务路径 / blockId）不上网络——§8.4 红线不变
4. 不做逐条确认（ACK）或逐条重试——投递可靠性完全来自窗口内随心跳重复捎带
5. 不做旧行迁移工具（用户自删旧测试数据，§1.8）

### 2.3 反目标（技术上做成也算失败）

1. relay 把记录落盘或写进请求日志 = 失败（隐私红线不变）
2. 抄来的行抬高接收方自己的今日计数、并把虚高数字广播回房间 = 失败（统计必须按 author 过滤）
3. 老版本客户端收到带新字段的消息后解析失败、presence 本身被打挂 = 失败（向后兼容硬要求）
4. 未配置 dataview 渲染格式的用户，阅读视图 chips 出现默认乱样式（`11:36 AM - December 09, 2026`）而 README 未给一次性配置指引 = 失败

## 3. 现状代码事实（builder 必读，均已实地核对）

1. **心跳环**：`PresenceClient.runTick`（src/presence/client.ts:126）每 pollIntervalMs（默认 3 秒）一轮：POST 自己的 presence（仅当 broadcastMyPresence）→ GET 房间（仅当 watchPeers）；失败走指数退避，封顶 30 秒（BACKOFF_CAP_MS）。引擎事件触发 250ms 去抖的立即 tick（notifyEngineEvent）
2. **结算事件**：`handleEngineEvent`（src/main.ts:567）收 focus-completed / focus-abandoned / break-completed，`event.record` 即完整 `SessionRecord`（types.ts:34），经 `store.write` 落盘。break 只有 completed 落盘，skipped 不落
3. **wire**：`PresenceMessage`（src/presence/protocol.ts:33）带 `private` 字段——按**收件人 personId** keyed，仅 `shareTitleWith` 勾选的 peer 出现，现只装 title/task（§8.4）；relay GET 时按 `?me=` 展平
4. **relay 白名单重建**：`validatePresenceMessage`（relay/relay-core.mjs:55）校验后**重建**规范形状，未知字段静默丢弃；private entry 只拾 title/task（relay-core.mjs:91-97）；body 上限 64KB。**槽位 TTL 24 小时**（apple-presence-relay.mjs:61 RELAY_SLOT_TTL_MS）：发送方停止 POST 后，最后一条消息的内容（含 recs）在房间状态里滞留最长 24 小时——§5.4.6 的槽龄门槛就是为此设的
5. **接收解析**：`parseRoomState`（protocol.ts:150）严格解析，整体形状不对返回 null（→ 退避）；对 member/presence 上的未知字段是「不拾取」而非「拒绝」
6. **今日统计**：`todayStats`（src/records/stats.ts:6）数文件内所有 `kind=focus ∧ status=done ∧ 当天` 的行，**不看 author**；`loadTodayBaseline`（main.ts:541）启动与跨日时从日志文件重算；面板会话内走 `+1` 增量
7. **行格式**：`formatRecordLine`（src/records/format.ts:123）字段序固定；title/interruptions/anchor/author 为条件字段；行无唯一 id；`sanitizeTitle` 防注入，author 目前无消毒
8. **RecordStore.write**：文件路径按记录时间 + rotation 配置（rotationFilePath）；`enableLogging=false` 时 write 整体空操作并正常 resolve（src/records/store.ts:53-66）——§5.4.5 前提链因此必须含 logging 开关
9. **logging 总开关**：`enableLogging` 关闭时不写自己的行；当前设计中分享/抄写均未与其交互（builder check Q3，§5.4.5 修正）

### 3.1 dataview 活体实测结论（2026-12-09，dev-vault + dataview 0.5.68，取代 2026-12-01 结论的适用部分）

实测环境：dev-vault，dataview 设置 `defaultDateTimeFormat = yyyy-MM-dd HH:mm`、`prettyRenderInlineFields = true`（默认）。证据截图 `/tmp/at-gui/tz-05.png`。

| 变体 | 行内值 | 是否解析为日期对象 | 阅读视图渲染（观看者 +08:00） |
|---|---|---|---|
| A 现行空格 | `2026-12-09 11:36` | 否（字符串） | 原样 |
| B T+偏移无秒 | `2026-12-09T11:36+08:00` | **否** | 原样（坑！） |
| C T+秒+偏移 | `2026-12-09T11:36:00+08:00` | 是 | `2026-12-09 11:36`（按配置、观看者本地时区） |
| D T+秒+Z | `2026-12-09T03:36:00Z` | 是 | `2026-12-09 11:36`（本地化证据：存储 03:36Z 显示 11:36） |
| E T 无偏移 | `2026-12-09T11:36` | 是（按本地时区解释，有歧义，不用） | `2026-12-09 11:36` |
| F 空格+偏移无秒 | `2026-12-09 11:36 +08:00` | 否 | 原样 |
| G 空格+秒+空格偏移 | `2026-12-09 11:36:00 +08:00` | 否 | 原样（坑！） |
| H 空格+秒+紧贴偏移 | `2026-12-09 11:36:00+08:00` | 否 | 原样（坑！） |

机制探针（in-page）：

1. V8 原生 `new Date(...)` 对 B/C/G/H 全部有效 → inline 门控不是 JS Date
2. luxon `fromISO` 对 B 有效（isValid=true）、默认不带 setZone（归一本地）→ 门控也不是裸 fromISO；dataview 自有门控 = **T 分隔 + 带偏移时必须带秒**（B、F、G、H 被拒），空格分隔一律不解析
3. 解析后的 DateTime **保留存储时区**（`file.lists` 里 toISO()：`+00:00` 行输出 `...Z`，`+08:00` 行输出 `...+08:00`）
4. **渲染时 toLocal**：dataview 的值渲染器把 DateTime 转观看者本地时区再按 `defaultDateTimeFormat` 格式化（utc-peer 的 `06:00Z` 行在排序表里渲染为 `2026-12-08 14:00`）
5. **排序**：DateTime 按真时刻排序（跨时区正确）；字符串行与 DateTime 行混排时按类型分组、字符串组排在最后——旧行清理后此问题消失
6. **DQL 页面级聚合不变**：一页多行同名字段在 DQL TABLE 里聚合为列表（`WHERE kind = "focus"` 对列表不匹配 → 空结果）；README 既有的 dataviewjs `file.lists` 逐行模式不受格式影响，继续沿用
7. 2026-12-01 结论的修正：「T 格式乱样式」实为 dataview **默认渲染格式**（bundle 内 `defaultDateTimeFormat` 默认值 `h:mm a - MMMM dd, yyyy`）；配置 `yyyy-MM-dd HH:mm` 后 C/D 变体的 chips 与现行字符串 chips 外观一致（截图为证）。CLAUDE.md 的 dataview 实测结论须在实施时同步改写

## 4. 方案考量（Approaches）

**方案一：纯观察推断**（落选）。不动协议，接收方从房间状态迁移推断记录。缺点：时间是分钟级观察值、无 interruptions、abandoned 靠推断、需 per-slot 状态机。**用户否决**：要求记录与对方自己的完全一样

**方案二：结算端广播**（选定）。发送方把结算原值记录随自己的心跳 POST 捎带，relay 透传，互相勾选的对端收到后抄写。优点：原值数据（除 anchor）、接收端逻辑简单。代价：两端插件 + relay 均需升级（§7）；携带窗口（§5.2）

**混合方案**（排除）：精度增益为零，复杂度翻倍

**格式时区化的实现路径**（用户已拍板合并，无备选）：记录行时间戳改为 ISO-T 带秒带偏移（§5.7），dataview 渲染配置义务写进 README；不做旧行迁移（§1.8）

## 5. 设计

### 5.1 wire 格式（protocol.ts 与 relay-core.mjs 同步修改）

`PrivateEntry` 增加可选 `recs` 数组：

```ts
/** 一条已结算记录的 wire 形状 —— 发送方引擎原值 */
interface SettledRecordWire {
	startMs: number          // 发送方时钟 epoch ms
	endMs: number            // 发送方时钟 epoch ms
	durMin: number           // 整数分钟
	status: 'done' | 'abandoned'
	kind: 'focus' | 'break'
	interruptions?: number   // 仅 >0 时携带
	author?: string          // 发送方 settings.author 原值（≤40 截断）；为空则省略
	title?: string           // 仅当该收件人同时被勾进 shareTitleWith（交集规则，≤80 截断）
}

interface PrivateEntry {
	title?: string
	task?: string
	recs?: SettledRecordWire[]   // ≤4 条，最新在前
}
```

要点：

1. **recs 走 private 通道**：只对 `shareRecordsWith` 明确勾选的收件人出现，沿用 relay 按 `?me=` 展平的现成管道；不做全房间广播——起止时刻信息量高于 today 累计，隐私姿态对齐 title/task（§8.4）
2. **author 用发送方的日志 author 设置值**，不是 presence 显示名（显示名链 presenceName → author → Anonymous，两者可不同）；这是「与发送方自己的行一致」的必要条件。author 为空时接收方兜底（§5.4.2）
3. **时间以 epoch ms 跨网**（无时区歧义），接收方落盘时按**自己的本地时区**格式化（§5.7 新格式，含本地偏移）。同时区双方产出逐字节相同的行；跨时区时刻一致、渲染各自本地（§5.7.5）
4. **anchor/taskPath/taskBlockId 一律不上 wire**（§8.4 红线不变）：抄来的行没有 anchor 字段——与「逐字节一致」的唯一结构性偏差，用户已知悉
5. 接收方对 recs 内的字符串（author/title）落盘前消毒（§5.4.6），防行结构注入

### 5.2 发送端：携带窗口（carry window）

1. `PresenceClient` 新增接收结算记录的入口（方法 `noteSettledRecord(rec)` 或经 deps 注入回调，形态留给 builder）；main.ts `handleEngineEvent` 在 focus-completed / focus-abandoned / break-completed 三个分支调用，**与本地 store.write 成败解耦**（本地写盘失败不阻断分享；但 `enableLogging` 关闭时不注入，§5.4.5）
2. client 内维护小型缓冲：只保留「距结算 ≤ WINDOW_MS」的记录，上限 4 条（超限逐最旧）。`WINDOW_MS = 3 分钟`（常量放 protocol.ts）。每次 `buildPresenceMessage` 时为每个 `shareRecordsWith` 勾选的收件人附上当前缓冲内容
3. **窗口语义即用户的「不追离线、不无限重试」**：3 秒心跳 × 3 分钟 ≈ 60 次重复投递机会；超窗永久遗忘，无补发、无逐条重试
4. `broadcastMyPresence` 或 `enableLogging` 关闭时无内容可捎带（主开关语义不变：off = 零包）
5. 缓冲为纯逻辑（零 obsidian import），vitest 覆盖：窗口过期、上限逐出、多结算并发、收件人集合变化
6. `startMs/endMs/durationMinutes/status/kind/interruptions/author/title` 直接取自 `event.record`，无换算

### 5.3 relay（relay-core.mjs）

`validatePresenceMessage` 的 private entry 重建处增加 recs 校验与透传：

1. `recs` 必须是数组；非数组丢弃整个 recs 字段（**不拒绝整条消息**）；数组长度 > 4 时截断保留前 4 条（与客户端 `slice(0, RECS_MAX)` 一致，对诚实客户端无损；2026-12-09 裁决：原「>4 丢整个字段」字面改为截断，plan Task 6 测试草图即按截断钉死）
2. 逐条校验：startMs/endMs/durMin 为非负有限数；status ∈ {done, abandoned}；kind ∈ {focus, break}；interruptions 为非负有限数（可选）；author 字符串截 40（NAME_MAX）；title 字符串截 200（PRIVATE_TEXT_MAX，客户端自切 80）。坏条目单条丢弃，全坏则丢 recs
3. body 上限 sanity：最坏 8 收件人 × 4 条 × ~250B ≈ 8KB ≪ 64KB，无需新限制
4. **零落盘不变**：recs 仅存内存房间状态；24 小时槽位 TTL 带来的残留由接收端槽龄门槛过滤（§5.4.6），relay 不加新逻辑

### 5.4 接收端：抄写、去重与防护

1. `parseRoomState` 扩展：从展平后的 private entry 拾取 recs，逐条严格校验（数值/枚举/字符串）；**单条坏形丢弃该条，不整体返回 null**——对 recs 子结构放宽「一票否决」，避免新字段问题打挂 presence 本体
2. 新纯逻辑模块 `src/presence/peerCopy.ts`（零 obsidian import，TDD）：输入房间 members（含槽龄）、`copyPeerLogFrom` 配置、`enableLogging`、已抄键集合；输出应写入的 `SessionRecord[]`。字段映射：author = `rec.author`，**为空时兜底为该 peer 的显示名**（否则空 author 行会被 §5.5 的过滤规则误计为自己的——「一致」让位于「统计正确」的偏差）；title 照抄（已经过交集 opt-in）；无 taskPath/taskBlockId；时间经 §5.7 新格式化器按接收方本地时区落盘
3. **去重**：键 = `${personId}.${startMs}.${kind}`；键集合持久化于 data.json（如 `data.copiedRecordKeys`），按「7 天或 500 条」修剪（定形留给 builder）。写前查键，写成功后加键。多设备同 vault 经同步共享 data.json，第二台通常不再重写；同步时差窗口内的小概率重复已接受
4. 写入完全复用 `store.write(record)`：rotation 选文件、建文件头、追加语义均不变
5. **前提链**（任一不满足即不抄、不消耗去重键）：自己 enablePresence ∧ watchPeers ∧ **enableLogging** ∧ copyPeerLogFrom[peer] ∧ 对方 broadcastMyPresence ∧ **对方 enableLogging** ∧ 对方 shareRecordsWith[我的 personId]。logging 加入两端的理由：接收端 logging 关时 store.write 空操作但去重键会被烧掉（重开 logging 后永久补不回来）；发送端 logging 关 = 没有记录可言，不分享
6. **槽龄新鲜度门槛**（builder check Q1 修正）：relay 槽位对最后一次 POST 的内容滞留最长 24 小时，发送方下线后其 recs 会挂在黑板上；抄写前用现成 `slotAgeMs`（relayNow−seenAt 同机时钟 + 本地经过时长，§8.2 机制，免疫两机时钟偏差）过滤，**槽龄 > WINDOW_MS（3 分钟）的槽位不抄**。纯接收端改动，relay 保持哑。诚实口径：一条记录最迟可在结算后约 2×WINDOW_MS（≈6 分钟）内被抄到（窗口末梢捎带 + 槽龄容忍），超此永久遗忘——文档与 README 以此精确口径表述，不写「3 分钟」的简化承诺
7. **字符串防御**：wire 来的 author/title 在进 `formatRecordLine` 前接收方再消毒一次（`::`、`(`、`)` 按 sanitizeTitle 同规则全角化；author 截 NAME_MAX）——防的是行结构注入。测试必含「author 带 `)` 与 `::`」「title 带换行」用例

### 5.5 今日统计 author 过滤（同文件选择的必然配套，必须做）

1. `todayStats(records, nowMs)` 增加 ownAuthor 参数，计数规则（**规则 A**）：仅统计 `r.author === '' || r.author === ownAuthor` 的行
   - 历史行（无 author 字段 → 解析为 ''）照常计数：老用户后配 author 不会丢历史
   - peer 抄来的行 author 必非空（§5.4.2 兜底保证）且不等于我的 author → 不计数
   - 边界：某 peer 显示名恰好与我的 author 相同 → 误计。房间内互信模型接受（§11.3 同级信任），README 提一句
2. 调用点：`loadTodayBaseline` 与跨日重载传 `settings.author`；面板会话内 `+1` 增量逻辑不变（只数本机结算）
3. 效果：广播出去的 `today.count` 保持「我的真值」，§2.3 反目标 2 的污染回路被切断

### 5.6 设置与 UI（settings.ts）

1. Settings 新增：`shareRecordsWith: Record<string, boolean>`（默认 `{}`）、`copyPeerLogFrom: Record<string, boolean>`（默认 `{}`）。onload 的浅拷贝惯例（main.ts:176-177）对两个新字段同样执行
2. 成员列表 UI（现有 shareTitleWith checkbox，settings.ts:513 附近）：每成员行扩为两个勾选——「分享标题/任务」与「分享结算记录」；「抄对方记录」勾选加在 peers 相关设置区（布局与文案留给 builder）。**品牌规则**：一切用户可见字符串禁止 pomodoro 一词
3. 无总开关：空表 = 全关、零额外 wire 数据（用户已确认此形态）
4. 热重启：`saveSettings` 现有 stop→start 流程自动生效；`getConfig` 返回对象需带上两个新表

### 5.7 记录格式时区化（2026-12-09 活体实测已定）

#### 5.7.1 新格式

`YYYY-MM-DDTHH:mm:ss±HH:mm`，示例 `2026-12-09T11:36:00+08:00`：

1. **T 分隔、秒必带、偏移必带**——实测门控：带偏移不带秒（B）、空格分隔带偏移（F/G/H）都不被 dataview 解析，会退化成裸字符串 chips；无偏移（E）按本地解释有歧义。三要素缺一即踩坑
2. 秒取引擎真实秒（现状 HH:mm 是截断，新格式顺带提升保真）；`dur` 仍为整数分钟
3. 落盘一律带写者本地偏移（接收方抄写时用自己本地时区格式化，§5.1.3）

#### 5.7.2 渲染义务（反目标 4 的落实）

1. README Data format 节与 Installation/设置指引写明：**一次性把 Dataview 设置 General → Date + Time Format 配为 `yyyy-MM-dd HH:mm`**；未配置时阅读视图 chips 回落到默认乱样式（`11:36 AM - December 09, 2026`），这是 dataview 默认值所致，非格式缺陷
2. 配置后 chips 外观与现行字符串 chips 一致（截图 tz-05.png 为证）

#### 5.7.3 解析层（src/format/time.ts）

1. 新正则：`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2}|Z)`，解析为 epoch ms（Z 按 UTC）
2. **零成本容忍保留**：旧空格格式 `YYYY-MM-DD HH:mm`（可带 T）按本地时区解释继续可解析——用户旧行虽删，手工残留与迁移期文件不该炸；不做旧行迁移工具
3. `formatDateTime` 增加偏移输出；round-trip 测试覆盖新格式全字段、旧格式容忍、非法串拒绝

#### 5.7.4 语义与查询影响（README 同步改写）

1. dataview 视新行 start/end 为**日期对象**：排序与比较按真时刻（跨时区正确，优于现状字典序）；`date(substr(start, 0, 10))` 旧写法对日期对象报错，README 示例改写为日期对象运算（如 `dateformat(start, "yyyy-MM-dd")` 分组、直接 `start >= date(...)` 比较）
2. DQL 页面级聚合成列表的行为与格式无关（多行同名字段本来就是列表）；README 的逐行查询继续用 dataviewjs `file.lists` 模式，补一句 DQL 需 FLATTEN 的提示
3. 新旧行混排时字符串行按类型分组排在 DateTime 之后（实测）；用户旧行自删后不存在混排
4. CLAUDE.md「dataview 实测结论」段在实施时改写：T 格式乱样式的真相是默认渲染配置；新结论 = 带秒带偏移的 T 格式解析为日期对象、按观看者本地时区渲染、配置 `yyyy-MM-dd HH:mm` 后外观与现状一致

#### 5.7.5 跨时区语义（「一致」的最终定义）

1. 同时区：抄来的行与发送方自己的行**逐字节一致**（同一 epoch、同一本地偏移 → 同一文本）
2. 跨时区：时刻一致、渲染各自本地（dataview 渲染时 toLocal，实测 D 变体为证）；裸文本（源码视图/git diff）携带写者偏移，跨时区文件间文本不同——接受，README 一句话说明
3. wire 不加时区字段：epoch ms 已无歧义，落盘偏移由写者本地决定

## 6. 隐私与 spec 修订点

1. relay 零落盘、零日志：不变
2. §8.4（path/blockId 永不出本机；title/task 仅勾选者可见）：不变；recs 同级别——仅 `shareRecordsWith` 勾选者可见
3. §8.1（传 remaining、绝对时刻不跨网）：新增例外小节——结算记录携带绝对 epoch ms，理由：历史事实的「一致性」要求发送方时钟原值；实时倒计时插值不受影响
4. §4 非目标 3（不做历史回放）：补边界说明——3 分钟携带窗口 + 3 分钟槽龄容忍是有界、非持久、无离线送达的「准实时投递」，不构成历史回放；「最迟约 6 分钟」口径写进 spec 与 README
5. README：Data format 节重写（新格式、dataview 渲染配置义务、日期对象查询写法、author 语义与统计过滤规则）；presence 节补双向开关、「看不到即错过」口径、部署顺序（§7）；删除 legacy 行兼容说明（§1.8）
6. CLAUDE.md：dataview 实测结论段改写（§5.7.4.4）；记录格式变更须知不动（本次变更已按其三件套执行）

## 7. 版本兼容与部署

| relay | 发送端插件 | 接收端插件 | 结果 |
|---|---|---|---|
| 旧 | 新 | 新 | recs 被 relay 白名单静默剥离，功能无声失效（presence 本体正常） |
| 新 | 旧 | 新 | 旧发送端不发 recs，其记录永远抄不到（方案二固有代价，用户已接受） |
| 新 | 新 | 旧 | 旧接收端 parseRoomState 忽略未知 recs 字段，不抄也不挂 |
| 新 | 新 | 新 | 功能完整 |

格式变更是**文件本地**的：旧插件读新格式文件时，其 `DATE_TIME` 正则匹配前缀、按本地时区解释（同时区无损、跨时区偏差），两端都升级即无此情形。部署顺序：**先升级 relay，再升级两端插件**。manifest/versions.json 递增与 README 部署说明留给 builder

## 8. 测试与验收

纯逻辑 TDD（零 obsidian import，vitest）：

1. protocol：`buildPresenceMessage` 带 recs 的组装（窗口过滤、4 条上限、收件人仅 shareRecordsWith、title 交集规则）；`parseRoomState` 对 recs 的严格拾取、坏单条丢弃不整体 null、老报文（无 recs）回归
2. 缓冲：窗口过期逐出、上限逐最旧、多次结算、收件人集合中途变化
3. peerCopy：互勾才抄、单边勾不抄、去重键幂等、author 兜底为显示名、**槽龄 > 3 分钟不抄**、**任一端 enableLogging 关则不抄且不烧键**、字符串防御用例（author 带 `)` 与 `::`、title 带换行）
4. stats：规则 A 全分支——空 author 历史行、我的行、peer 行、同名边界、ownAuthor 为空
5. 格式：新格式 round-trip（带秒带偏移、Z、真实秒）、旧空格格式容忍按本地、非法串（B/F/G/H 形态）拒绝；formatDateTime 偏移输出与 formatRecordLine 全字段序回归
6. relay：validatePresenceMessage 对 recs 的透传 / 截断 / 单条丢弃 / 整体丢弃 / 非法类型（与 tests/relayIntegration.test.ts 交叉核对防御常量）

GUI 验收（dev-vault，双实例）：

1. 互勾后，A 完成 focus → B 的日志文件出现与 A 自己行一致的行（除 anchor）；break 同验
2. B 的今日统计与状态栏计数不因抄写变化；B 广播的 today.count 为 B 真值
3. 单边勾选（仅 A 勾分享 / 仅 B 勾抄）→ 不落行
4. 全默认（两表皆空）→ 线上零新增字段、零落行
5. 阅读视图 chips 为新格式日期对象渲染且外观干净（配置 `yyyy-MM-dd HH:mm` 后与 tz-05.png 一致）
6. 双设备同 vault → 不重复落行（或记录同步时差的已知限制）

已完成的活体实测（格式部分，2026-12-09）：dev-vault + CDP 验证 8 个格式变体的解析/渲染、DateTime 类型与 toISO 时区保留、真时序排序、混排类型分组、DQL 聚合行为；证据 `/tmp/at-gui/tz-05.png`、测试笔记 `dev-vault/TZ Test/`（验证完可删）

## 9. 决策记录

**用户已定**：方案二（结算端广播）；写同一文件；focus + break 都抄；逐人勾选、默认关；离线/窗口外错过不要；不无限重试；格式时区化并入本项目现在做；旧行自删、不做迁移

**我的提议（用户可在批准时否决）**：携带窗口 3 分钟 / 4 条；槽龄门槛 3 分钟（最迟约 6 分钟口径）；recs 走 private 逐收件人通道；wire author = 发送方设置值、空时接收方以显示名兜底；title 走 shareTitleWith ∩ shareRecordsWith 交集；统计过滤规则 A；去重键集合存 data.json、7 天修剪；接收端对 recs 子结构放宽一票否决；enableLogging 进两端前提链；抄写落盘用接收方本地时区（同时区逐字节一致）；解析层零成本容忍旧空格格式

**留给 builder**：noteSettledRecord 形态（实例方法 vs deps 回调）；peerCopy 与 client/main 的具体接线；UI 布局与文案（过品牌检查）；data.json 去重结构定形与修剪实现；版本号与 README 措辞；dataviewjs 示例改写措辞
