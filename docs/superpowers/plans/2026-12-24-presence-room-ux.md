# Presence 房间 UX + 席位凭证 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按 2026-12-24 spec 实现「创建/加入二分 UX + 一人一券席位凭证 + 直接踢人 + 明文全面退场」，relay 与插件双端一次到位。

**Architecture:** relay 核心保持纯函数（node:crypto），新增席位注册状态机 + 名册存储接缝（小文件适配器）+ admin 端点；v1 协议/RELAY_MODE 全删。插件侧 protocol 扩展席位字段与配置串 S、probeVerdict 探测矩阵；crypto 增席位生成与 HMAC ticket；client 恒走 v2、带席位头、403 分形长退避；settings/main 重写为创建/加入/房间卡片三分支与房主踢人/重建/名册。

**Tech Stack:** TypeScript（vitest，纯逻辑零 obsidian import）、Node ≥18 零 npm 依赖 relay（node:crypto / node:fs / node:http）、WebCrypto（客户端 HMAC/AES）、bash install.sh。

**Spec:** `docs/superpowers/specs/2026-12-24-presence-room-ux-design.md`（权威）；基底 `docs/superpowers/specs/2026-12-23-presence-e2e-design.md`（加密构造/AAD/防重放/响亮失败纪律继续有效，被取代条款见其 §12 标注）。

## Global Constraints

- 品牌：一切用户可见字符串禁 pomodoro；新内部标识符避开 pomo/pomodoro；命令 ID 不带 apple-timer- 前缀
- 纯逻辑零 obsidian import、vitest TDD；每任务亲眼看测试失败再通过；relay 核心纯函数可测、零 npm 依赖
- 席位 HMAC：客户端 WebCrypto / relay node:crypto，不引第三方库；HMAC-SHA256 全平台
- 小文件原子写（temp + rename）；名册内容红线：只有 seatId/secretHash/personId/revoked + bans，无名称/内容/时间统计
- 轮询路径零磁盘（名册读写只在注册/吊销时落盘）；presence 状态纯内存，名册落小文件
- enablePresence 关闭时零网络请求；任何路径不得降级发明文
- ownerToken 永不进邀请串 I 或任何发给成员的物料；配置串 S 只给房主
- 破坏性变更双端指路；三语 README（README.md / README-CN.md / README-JP.md）+ relay/README.md 同步；链接绝对 URL
- 设置冻结基线 intentional 更新；发版三处版本号留到发布时（本次不动 manifest/package/versions）
- vitest 已钉 TZ=Asia/Shanghai；本设计时间值全是 epoch ms，不新增时区敏感断言
- 合并前本地 `npm test && npm run build`；永不 push、不发版

## 实现决策（spec 留白处的 call，执行时不再讨论）

1. **ticket 线上格式** = `${issuedAt}.${hmacHex}`（issuedAt 为 epoch ms 整数，hmacHex 为 HMAC-SHA256 十六进制）。这样邀请串 I 字段恰为 spec §6.1 的 {url,token,key,seatId,seatSecret,ticket,personId,name}、请求头恰为 X-Seat-Id/X-Seat-Secret/X-Seat-Ticket 三个，issuedAt 随 ticket 自带，无需额外字段/头。
2. **HMAC 构造**：key = UTF-8(ownerToken 字符串) 字节；message = `${seatId}|${sha256hex(seatSecret)}|${issuedAt}`；sha256hex(seatSecret) = 对 seatSecret 的 base64url **字符串** UTF-8 字节取 SHA-256 hex。客户端 WebCrypto importKey('raw', TextEncoder.encode(ownerToken), {name:'HMAC',hash:'SHA-256'})；relay createHmac('sha256', ownerToken)（node 默认 UTF-8）。两端逐字节一致。
3. **ticket 有效期**：TICKET_TTL_MS = 604_800_000（7 天）。relay 复核时 `Math.abs(nowMs - issuedAt) <= TICKET_TTL_MS` 为有效（对称窗口双向吸收钟差）；超窗 → 空 403。已注册席位忽略 ticket、不受有效期影响。
4. **seatId** = 16 hex（8 随机字节）；**seatSecret** = 32 字节 base64url；**ownerToken/roomToken** = 256 位 hex（复用 --gen-token）。
5. **名册存储接缝** = store 对象 `{ load(): {seats: SeatRecord[], bans: string[]}, save(state): void }`；SeatRegistry 核心纯内存 Map/Set，构造时 load、注册/吊销/封禁时 save（整态快照原子写，≤10 人小文件无性能问题；收费版换 SQLite store 实现同接口）。spec §6.3 列举的 saveSeat 语义由整态 save 等价覆盖。lastSeen 仅内存（admin/seats 返回），不落盘。
6. **probeVerdict 矩阵**（纯函数，输入三个 HTTP 状态码，0=超时/网络失败）：adminSeats 200→ready；adminSeats 0→unreachable；否则 bareV2 200→legacy-v2、403→bad-owner-token、0→unreachable、其余(404)→看 v1：200→legacy-v1、0→unreachable、其余→bad-token-or-url。
7. **install.sh 可测接缝**：新增路径覆盖 env（RELAY_APP_DIR/RELAY_CONF_DIR/RELAY_UNIT_FILE/RELAY_STATE_DIR，默认生产值）+ RELAY_DRY_RUN=1（跳过 root/systemd 检查、systemctl 调用与活体健康检查，仍做双 token 生成/持久化/状态目录/S 打印）。生产默认行为不变。RELAY_OWNER_TOKEN 可 seed（ownerToken 泄露处置）；RELAY_ROTATE=1 只换 roomToken。
8. **重建批量吊销**：客户端 GET admin/seats → 对每个未吊销 seatId POST admin/revoke（封禁名单保留），不新增 revoke-all 端点。
9. **房主名册缓存**：main 在设置页打开/踢人/重建/unban 后异步拉 admin/seats 缓存；getPresenceMembers 同步读缓存合并（设置渲染是同步的）。
10. **破坏性重构时序（保持每任务自身测试绿）**：v1 导出（protocol 的 parseRoomState/parsePairingString/formatPairingString、relay-core 的 validatePresenceMessage/upsertSlot/renderRoom）在调用方迁移前**暂保留为死导出**，只先删/改其测试；真正删除放在调用方全部迁移后——relay-core v1 随 Task 5 壳重写一起删（此时 relayCore.test 与 shell 都已改），protocol v1 随 Task 9 main 迁移后在 Step 5 最终清扫删。parseRoomStateV2 加 seatId 门禁会波及 clientV2 测试夹具：Task 2 同步给 clientV2.test.ts 的 sealedRoom 成员补 seatId（仅夹具，client 代码透传不校验）。全量 `npx vitest run` 在 Task 9 Step 5 恢复全绿；中间任务以本任务测试文件 + 相关面绿为门禁。

## Review Focus

1. **被踢者持备用券换 personId 复活**：kick 后同 personId 新席位 POST 绑定必须 403 banned；7 天内换 personId 的未用邀请是已披露残余洞（文案如实），但同 personId 必须挡死 → Task 5 集成测试
2. **凭证损坏误报成被踢**：错 secret/错 ticket/过期/缺头 → 空 403 → 客户端「席位凭证无效」而非「已被移出」；只有 revoked/banned 带标记才报被踢 → Task 5 + Task 6
3. **老 relay 静默绿点**：新插件 + 无席位老 v2（200 无 seatId）/v1 relay 必须指路 Notice + failed，不假装正常 → Task 2 detector + Task 6 client + Task 5 探测矩阵
4. **ownerToken 泄露进邀请串**：I 与任何成员物料不得含 ownerToken；S 只给房主 → Task 2 格式断言 + Task 9 copyInviteString 断言
5. **名册文件损坏/内容越界**：损坏 → 空名册 + 告警不崩；文件不得出现名称/内容字段；轮询零磁盘（mtime 不变）→ Task 4 + Task 5
6. **重建后旧邀请复活**：重建吊销全部席位后旧 ticket 注册拒；ownerToken 为空时重建强制粘新 S → Task 5 + Task 9
7. **自造席位无 ticket 复活**：被踢者凭旧 roomToken+roomKey 自造 seatId 无/错 ticket → 空 403 → Task 5

---

### Task 1: 席位生成与 HMAC ticket（客户端纯逻辑）

**Files:**
- Modify: `src/presence/crypto.ts`
- Test: `tests/seatCrypto.test.ts`（新建）

**Interfaces:**
- Produces:
  - `generateSeat(): { seatId: string; seatSecret: string }`（seatId 16 hex，seatSecret 32 字节 base64url）
  - `sha256Hex(text: string): Promise<string>`（WebCrypto digest，UTF-8 字节 → hex）
  - `computeTicket(ownerToken: string, seatId: string, seatSecret: string, issuedAtMs: number): Promise<string>`（返回 `${issuedAtMs}.${hmacHex}`）
  - `TICKET_TTL_MS = 604_800_000`（导出常量，relay 侧镜像同值）

- [ ] **Step 1: 写失败测试** `tests/seatCrypto.test.ts`

```ts
import { describe, expect, test } from 'vitest'
import { createHmac, createHash } from 'node:crypto'
import { generateSeat, computeTicket, sha256Hex, TICKET_TTL_MS } from '../src/presence/crypto'
import { base64UrlDecodeBytes } from '../src/presence/protocol'

describe('generateSeat', () => {
  test('seatId 16 hex, seatSecret decodes to 32 bytes, two seats differ', () => {
    const a = generateSeat(), b = generateSeat()
    expect(a.seatId).toMatch(/^[0-9a-f]{16}$/)
    expect(base64UrlDecodeBytes(a.seatSecret)?.length).toBe(32)
    expect(a.seatId).not.toBe(b.seatId)
    expect(a.seatSecret).not.toBe(b.seatSecret)
  })
})
describe('computeTicket cross-implementation (WebCrypto vs node:crypto)', () => {
  test('ticket = issuedAt.hexHmac; node recomputation matches byte-for-byte', async () => {
    const ownerToken = 'a'.repeat(64), seatId = 'abcd1234abcd1234', seatSecret = 'c2VjcmV0'
    const issuedAt = 1_766_500_000_000
    const ticket = await computeTicket(ownerToken, seatId, seatSecret, issuedAt)
    const [iat, mac] = ticket.split('.')
    expect(Number(iat)).toBe(issuedAt)
    const secretHash = createHash('sha256').update(seatSecret).digest('hex')
    const expectMac = createHmac('sha256', ownerToken).update(`${seatId}|${secretHash}|${issuedAt}`).digest('hex')
    expect(mac).toBe(expectMac)
    expect(await sha256Hex(seatSecret)).toBe(secretHash)
  })
  test('TICKET_TTL_MS is exactly 7 days', () => { expect(TICKET_TTL_MS).toBe(7 * 24 * 3600 * 1000) })
})
```

- [ ] **Step 2: 跑测试确认失败** Run: `npx vitest run tests/seatCrypto.test.ts` Expected: FAIL（generateSeat/computeTicket/sha256Hex/TICKET_TTL_MS 未导出）
- [ ] **Step 3: 实现** 在 crypto.ts 增上述导出。computeTicket：importKey HMAC raw UTF-8(ownerToken) → sign UTF-8(`${seatId}|${await sha256Hex(seatSecret)}|${issuedAtMs}`) → hex → `${issuedAtMs}.${hex}`。generateSeat 用 crypto.getRandomValues。
- [ ] **Step 4: 跑测试确认通过** Run: `npx vitest run tests/seatCrypto.test.ts` Expected: PASS
- [ ] **Step 5: 提交** `git add src/presence/crypto.ts tests/seatCrypto.test.ts && git commit -m "feat(presence): seat generation + HMAC ticket (WebCrypto)"`

---

### Task 2: 配置串 S / 邀请串 I 席位字段 / probeVerdict / v2 seatId 强制 / v1 退场（protocol 纯逻辑）

**Files:**
- Modify: `src/presence/protocol.ts`
- Test: `tests/protocolSeats.test.ts`（新建）
- Modify: `tests/protocolV2.test.ts`（移除 v1 parseRoomState/pairing v1/pairingImportDecision 旧断言，v2 pairing 加席位字段）
- Modify: `tests/protocol.test.ts`（移除 parsePairingString v1 / parseRoomState v1 用例；buildPresenceMessage/sanitize 等保留）

**Interfaces:**
- Consumes: Task 1 无（protocol 不 import crypto）
- Produces:
  - `SETUP_PREFIX = 'apple-presence:setup:v1:'`
  - `interface SetupPayload { url: string; token: string; ownerToken: string }`
  - `formatSetupString(p: SetupPayload): string` / `parseSetupString(s: string): SetupPayload | null`（严格镜像 pairing：非 http(s)/缺字段/坏编码 → null）
  - `interface PairingPayloadV2 extends PairingPayload { key: string; seatId: string; seatSecret: string; ticket: string }`
  - `formatPairingStringV2` / `parsePairingStringV2` 扩展席位字段；缺 seatId/seatSecret/ticket 任一 → null（旧无席位 v2 拒绝）
  - `RoomMemberV2` 增 `seatId: string`；`parseRoomStateV2` 强制成员含非空 seatId，否则 null
  - `isLegacyV2Room(text: string): boolean`（v===2 + members 数组 + 每个成员形状合法但**无 seatId** → true；用于区分老 relay 与一般解析失败）
  - `type ProbeVerdict = 'ready'|'legacy-v2'|'legacy-v1'|'bad-owner-token'|'bad-token-or-url'|'unreachable'`
  - `probeVerdict(r: { adminSeats: number; bareV2: number; v1: number }): ProbeVerdict`（决策 6 矩阵）
  - `pairingImportDecision(current, incoming)` 简化：incoming 恒含 key+seatId；`{ differs: boolean }`（configured && url/token/key/seatId 任一不同）；移除 modeChange
- 暂保留为死导出（时序约定 10，Task 9 最终清扫删）：`formatPairingString`/`parsePairingString`（v1）、`parseRoomState`（v1 GET）。`PairingPayload` 保留为基接口；`PAIRING_PREFIX` 常量保留供加入框 v1 拒绝指路。本任务先删/改其测试。

- [ ] **Step 1: 写失败测试** `tests/protocolSeats.test.ts`：S round-trip + 严格拒绝矩阵（javascript URL/缺 ownerToken/坏 base64url/非 JSON）；I 席位 round-trip + 缺 seatId/seatSecret/ticket 拒绝 + 旧无席位 v2 拒绝；parseRoomStateV2 缺 seatId → null 且 isLegacyV2Room → true，含 seatId → 解析成功且 detector false；probeVerdict 全矩阵（决策 6 每条一个断言，含 0 超时分支）；pairingImportDecision differs 矩阵（unconfigured/identical/换 key/换 seatId）。
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/protocolSeats.test.ts` Expected: FAIL
- [ ] **Step 3: 实现 protocol.ts** 按 Interfaces 增改删。parseRoomStateV2 成员校验加 `typeof m.seatId === 'string' && m.seatId !== ''`。isLegacyV2Room 复用成员形状校验但要求 seatId 缺失。probeVerdict 按决策 6。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/protocolSeats.test.ts` Expected: PASS
- [ ] **Step 5: 改写 legacy 测试 + clientV2 夹具** protocolV2.test.ts：pairing v2 用例 validV2 加 seatId/seatSecret/ticket；删除「v1 parser rejects v2」中 parsePairingString/formatPairingString 引用与「v1 parseRoomState byte-identical」整块、pairingImportDecision 旧 modeChange 块（改为 differs 断言或删除，新矩阵在 protocolSeats）。protocol.test.ts：删除 parsePairingString/parseRoomState v1 用例（保留 buildPresenceMessage/sanitize/truncate 等）。clientV2.test.ts：sealedRoom 成员补 seatId（时序约定 10，仅夹具）。Run: `npx vitest run tests/protocolV2.test.ts tests/protocol.test.ts tests/clientV2.test.ts` Expected: PASS
- [ ] **Step 6: 提交** `git add src/presence/protocol.ts tests/protocolSeats.test.ts tests/protocolV2.test.ts tests/protocol.test.ts && git commit -m "feat(presence): setup string, seat-bearing invite, probeVerdict, v2 seatId gate; retire v1 wire"`

---

### Task 3: relay 核心席位注册状态机 + v1 删除 + slot seatId（纯函数）

**Files:**
- Modify: `relay/relay-core.mjs`
- Test: `tests/relaySeats.test.ts`（新建）
- Modify: `tests/relayCore.test.ts`（移除 v1 validate/upsert/render 用例；v2 用例加 seatId）

**Interfaces:**
- Consumes: 无（node:crypto）
- Produces:
  - `TICKET_TTL_MS = 604800000`（镜像 Task 1）
  - `sha256Hex(text)` / `verifyTicket(ownerToken, seatId, seatSecret, ticket, nowMs): boolean`（split issuedAt.mac，重算 HMAC timingSafeEqual + 对称 7 天窗）
  - `class SeatRegistry`：constructor(store?)（store={load,save}，缺省纯内存）；
    - `authorize({ seatId, seatSecret, ticket }, ownerToken, nowMs, personId?): { ok: true, seatId } | { ok: false, status: 403, error?: 'revoked'|'banned' }`
    - `revokeSeat(seatId): void`（幂等）/ `revokeByPersonId(personId): void` / `banPersonId(personId)` / `unbanPersonId(personId)` / `kick(personId)`（revokeByPersonId+ban，一次 save）
    - `list(): { seats: Array<{ seatId, personId, revoked, lastSeen }>, bans: string[] }`
  - `upsertSlotV2(room, message, seenAt, seatId)`（slot 增 seatId）；`renderRoomV2` 成员含 seatId
  - `deleteSlotsByPersonId(room, personId): number` / `deleteSlotsBySeatId(room, seatId): number`
- 暂保留为死导出（时序约定 10，随 Task 5 壳重写一起删）：`validatePresenceMessage`/`upsertSlot`/`renderRoom` 及 v1-only sanitize。保留 timingSafeEqualStr/evictStaleSlots/validatePresenceMessageV2/RELAY_MAX_BODY_BYTES/RELAY_MAX_PAYLOAD_CHARS。本任务 relayCore.test.ts 的 v1 用例暂留（v1 核心仍活），Task 5 删。

authorize 逻辑（决策 2/3 + spec §6.2）：personId 提供且 bans.has(personId) → {403,'banned'}；未知 seatId → verifyTicket 失败 → {403}（空），成功 → 注册 {seatId,secretHash:sha256Hex(seatSecret),personId:null,revoked:false}+save；已知 seatId → revoked → {403,'revoked'}；secretHash 常量时间不等 → {403}（空）；personId 提供：seat.personId===null → 绑定（先 ban 检查）+save，不等 → {403}（空，转借）；更新 lastSeen（内存，不 save）；返回 {ok,seatId}。

- [ ] **Step 1: 写失败测试** `tests/relaySeats.test.ts`：verifyTicket 有效/错 mac/过期(issuedAt=now-8d)/远未来(now+8d)拒；TOFU 注册成功+save 调用；错 ticket 空 403；已知席位错 secret 空 403；revoked → 403 revoked；personId 绑定+转借拒；banned 绑定 403 banned；kick 批量吊销+封禁+幂等；unban 后可再注册；GET 无 personId 注册（personId null）；list 形状。用内存 store（save spy 计数）。
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/relaySeats.test.ts` Expected: FAIL
- [ ] **Step 3: 实现 relay-core.mjs** 按 Interfaces。SeatRegistry 用 Map<seatId,SeatRecord>+Set<personId>+Map<seatId,lastSeen>；save 序列化 {seats:[...map.values()],bans:[...set]}。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/relaySeats.test.ts` Expected: PASS
- [ ] **Step 5: 改写 relayCore.test.ts（v2 面）** v2 upsert/render 用例传 seatId 并断言成员含 seatId；加 deleteSlotsBy* 用例。v1 用例暂留（Task 5 删）。Run: `npx vitest run tests/relayCore.test.ts` Expected: PASS
- [ ] **Step 6: 提交** `git add relay/relay-core.mjs tests/relaySeats.test.ts tests/relayCore.test.ts && git commit -m "feat(relay): seat registry state machine, ticket verify, slot seatId (v1 core deferred to shell rewrite)"`

---

### Task 4: 名册小文件存储适配器（原子写/损坏降级/内容红线）

**Files:**
- Create: `relay/seat-store.mjs`
- Test: `tests/relaySeatStore.test.ts`（新建）

**Interfaces:**
- Consumes: Task 3 SeatRegistry store 契约 {load,save}
- Produces: `fileSeatStore(path): { load(): { seats, bans }, save(state): void }`（node:fs；load 缺失文件 → 空态无告警，损坏 JSON/形状 → 空态 + console.warn；save 原子 temp+rename + mkdir recursive；只序列化 seatId/secretHash/personId/revoked + bans）

- [ ] **Step 1: 写失败测试** `tests/relaySeatStore.test.ts`（用 node:fs/os/tmpdir 临时目录）：save→load round-trip；缺失文件 load 空态；损坏文件 load 空态 + warn spy；save 后目录内无残留 temp 文件（原子）；**内容红线**：save 一个含多余字段（name/title）的 seat 记录，落盘 JSON 只含 seatId/secretHash/personId/revoked（适配器剥离未知字段）；bans round-trip。
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/relaySeatStore.test.ts` Expected: FAIL
- [ ] **Step 3: 实现 seat-store.mjs** load 读 JSON.parse，校验 seats 数组/bans 数组，逐 seat 只取四字段；save 写 `${path}.tmp-${pid}` 再 renameSync，mkdirSync(dirname,{recursive:true})。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/relaySeatStore.test.ts` Expected: PASS
- [ ] **Step 5: 提交** `git add relay/seat-store.mjs tests/relaySeatStore.test.ts && git commit -m "feat(relay): atomic small-file seat store with corrupt degradation and content redline"`

---

### Task 5: relay HTTP 壳重写（席位认证/admin/双 token/v1 路由删除）+ 集成闭环

**Files:**
- Modify: `relay/apple-presence-relay.mjs`
- Test: `tests/relayIntegration.test.ts`（重写：删 v1/RELAY_MODE，加席位认证矩阵/admin/kick 闭环/403 分形/重建/轮询零磁盘）

**Interfaces:**
- Consumes: Task 3 SeatRegistry/verifyTicket/upsertSlotV2/renderRoomV2/deleteSlotsBy*；Task 4 fileSeatStore
- Produces（线上契约）:
  - 启动需 RELAY_TOKEN + RELAY_OWNER_TOKEN（缺一拒绝启动 exit 1）；RELAY_STATE_FILE 默认 /var/lib/apple-presence-relay/seats.json；RELAY_MODE 删除
  - 房间路径（POST/GET v2 presence/room）Bearer roomToken；admin 路径（/apple-presence/v2/admin/{kick,revoke,unban,seats}）Bearer ownerToken；错/缺 → 空 404
  - POST/GET v2 带 X-Seat-Id/X-Seat-Secret/X-Seat-Ticket → registry.authorize；POST 用 body.personId 绑定；失败 403（revoked/banned 带 body {"error":...}，其余空 403）
  - GET v2 room 无席位头（裸探测）→ 空 403；成员信封含 seatId
  - admin/kick {personId} → kick + deleteSlotsByPersonId；admin/revoke {seatId} → revokeSeat + deleteSlotsBySeatId；admin/unban {personId}；admin/seats → list()；幂等 200
  - v1 路由（/apple-presence/v1/*）已删 → 空 404

- [ ] **Step 1: 写失败集成测试** 重写 relayIntegration.test.ts：startRelay env 加 RELAY_OWNER_TOKEN + RELAY_STATE_FILE(临时)。helper 签发席位（node:crypto 算 ticket，镜像 Task 1 构造）。覆盖：
  - 404 沉默（错 token/缺头/未知路径/v1 路径已删）
  - 席位认证矩阵：缺头空 403、错 secret 空 403、错 ticket 空 403、过期 ticket 空 403、有效 200
  - TOFU 注册 + personId 绑定 + 转借拒（空 403）
  - kick 闭环：A/B 注册 → admin kick A → A 的 GET/POST 403 revoked、A 槽位消失、B 不受影响；A 同 personId 备用券 POST 403 banned；A 自造席位无 ticket 空 403
  - 403 分形：revoked/banned body 有 error 标记；错 secret 空体
  - unban 后 A 新席位可注册
  - admin 认证：roomToken 打 admin → 空 404；ownerToken 打 room → 空 404；错 ownerToken → 空 404
  - 重建：admin/seats 列出 → 逐个 revoke → 旧 ticket 注册拒（空 403）
  - 轮询零磁盘：注册后记录 seats.json mtime → 多次 GET/POST → mtime 不变
  - 裸 GET v2（无席位头）→ 403；--gen-token 64 hex；缺 RELAY_TOKEN/RELAY_OWNER_TOKEN 拒启动
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/relayIntegration.test.ts` Expected: FAIL
- [ ] **Step 3: 重写 apple-presence-relay.mjs + 删 v1 核心** 按 Interfaces。path-aware auth（admin 前缀用 OWNER_TOKEN 否则 TOKEN）；房间路径读 body→validatePresenceMessageV2→authorize(personId)→upsertSlotV2(seatId)；GET authorize(无 personId)→evict→renderRoomV2；admin 端点调 registry+room 删除；启动加载 fileSeatStore(RELAY_STATE_FILE)。同时删除 relay-core.mjs 的 v1 死导出（validatePresenceMessage/upsertSlot/renderRoom/v1-only sanitize）与 relayCore.test.ts 的 v1 用例（时序约定 10，此时壳与测试都已迁移）。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/relayIntegration.test.ts tests/relayCore.test.ts tests/relaySeats.test.ts tests/relaySeatStore.test.ts` Expected: PASS
- [ ] **Step 5: relay 面回归** Run: `npx vitest run tests/relay*` Expected: 全绿。插件侧 client/main 仍引用 protocol v1 死导出（暂活），全量绿待 Task 9。
- [ ] **Step 6: 提交** `git add relay/apple-presence-relay.mjs tests/relayIntegration.test.ts && git commit -m "feat(relay): seat-authenticated v2 shell, admin endpoints, dual token; drop v1 routes and RELAY_MODE"`

---

### Task 6: 客户端席位头 + 403 分形长退避 + 老 relay 指路 + v1 分支删除

**Files:**
- Modify: `src/presence/client.ts`
- Test: `tests/clientSeats.test.ts`（新建）
- Modify: `tests/clientV2.test.ts`（config 加席位字段；v1 相关断言移除）
- Modify: `tests/client.test.ts`（v1 明文 client 用例移除/改写为 v2）

**Interfaces:**
- Consumes: Task 2 parseRoomStateV2/isLegacyV2Room/RoomStateV2；Task 1 无（ticket 已在 config）
- Produces:
  - `interface SeatCredentials { seatId: string; seatSecret: string; ticket: string }`
  - `PresenceHttp.post(url, token, bodyText, seat?: SeatCredentials)` / `get(url, token, seat?: SeatCredentials)`
  - `PresenceClientConfig` 增 `seatId/seatSecret/seatTicket: string`；roomKey 空 = 配置失败（failed，继续轮询）
  - `PresenceClientDeps` 增 `onRemoved?(): void`（revoked/banned）、`onInvalidSeat?(): void`（空 403）、`onLegacyRelay?(): void`
  - 403 处理：解析 body error → onRemoved 否则 onInvalidSeat；onConnection('failed')；scheduleNext(BACKOFF_CAP_MS)（长退避，不重试风暴）；一次性 Notice（episode 标志，恢复后重置）
  - 恒走 v2：postUrl/getUrl 固定 v2；GET 200 parse-null 且 isLegacyV2Room → onLegacyRelay + failed

- [ ] **Step 1: 写失败测试** `tests/clientSeats.test.ts`（FakeClock/FakeHttp 同 clientV2 模式，http 记录 seat 参数）：POST/GET 带席位头参数；403 revoked body → onRemoved 一次 + failed + 下次 delay=BACKOFF_CAP_MS；403 banned → onRemoved；空 403 → onInvalidSeat（非 onRemoved）；200 无 seatId 老 v2 body → onLegacyRelay + failed；roomKey 空 → failed 零请求；恢复 ok 后 episode 重置（再次 403 再 Notice）。
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/clientSeats.test.ts` Expected: FAIL
- [ ] **Step 3: 实现 client.ts** 删 encrypted 分支（恒 v2）；config 席位字段透传 http；403 分形 + 长退避 + episode 标志；legacy detector 分支。保留 boot/seq/replayGuard/wrongKey 聚合不动。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/clientSeats.test.ts` Expected: PASS
- [ ] **Step 5: 改写 clientV2/client 测试** clientV2 config() 加 seatId/seatSecret/seatTicket；sealedRoom 成员加 seatId；删 v1 明文断言。client.test.ts v1 用例改写为 v2 或删除（保留退避/超时/debounce 通用逻辑用例，迁到 v2 config）。Run: `npx vitest run tests/clientV2.test.ts tests/client.test.ts` Expected: PASS
- [ ] **Step 6: 提交** `git add src/presence/client.ts tests/clientSeats.test.ts tests/clientV2.test.ts tests/client.test.ts && git commit -m "feat(presence): seat headers, 403 revoked/banned vs invalid split, legacy-relay guidance; client always v2"`

---

### Task 7: install.sh 双 token + 状态目录 + 配置串 S + 干跑接缝

**Files:**
- Modify: `relay/install.sh`
- Test: `tests/installScript.test.ts`（新建，沙盒干跑）

**Interfaces:**
- Consumes: Task 2 parseSetupString（测试里 import 验证 S 可解析）
- Produces: install.sh 生成/保留 RELAY_TOKEN+RELAY_OWNER_TOKEN；RELAY_ROTATE=1 只换 roomToken；RELAY_OWNER_TOKEN seed；RELAY_STATE_DIR 建目录（750）+ seats.json（600）；健康检查改 admin/seats（ownerToken）；summary 打印 S（node base64url）+ 警告 + 创建/加入指引；RELAY_DRY_RUN/路径覆盖接缝（决策 7）

- [ ] **Step 1: 写失败测试** `tests/installScript.test.ts`：spawn bash install.sh，env RELAY_DRY_RUN=1 + RELAY_APP_DIR/CONF_DIR/UNIT_FILE/STATE_DIR 指向临时目录 + PATH 前置 fake node/systemctl/curl/hostname/tailscale stub（fake node 支持 --gen-token 输出 64 hex、-p/-e 计算 base64url；实际用真 node 更稳——stub 仅 systemctl/curl/hostname/tailscale，node 用 process.execPath）。断言：
  - 新装：token.env 含 RELAY_TOKEN+RELAY_OWNER_TOKEN 各 64 hex；STATE_DIR 存在；stdout 含 `apple-presence:setup:v1:` 且 parseSetupString 解析出 {url,token,ownerToken} 与 token.env 一致
  - 重跑幂等：两 token 不变
  - RELAY_ROTATE=1：roomToken 变、ownerToken 不变
  - RELAY_OWNER_TOKEN seed：写入指定值
  - `bash -n relay/install.sh` 语法通过
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/installScript.test.ts` Expected: FAIL
- [ ] **Step 3: 改写 install.sh** 删 RELAY_MODE；路径覆盖 env；DRY_RUN 守卫 root/systemd/systemctl/健康检查；双 token 生成/保留/ROTATE/seed；STATE_DIR mkdir 750 + 文件 600；健康检查 admin/seats Bearer ownerToken（非 dry-run）；summary 用 node 算 S（base64url JSON {url,token,ownerToken}）打印 + 「S 只给自己用」警告 + 创建/加入指引 + 破坏性升级提示（先重跑 install.sh 再升插件再重建）。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/installScript.test.ts` + `bash -n relay/install.sh` Expected: PASS
- [ ] **Step 5: 提交** `git add relay/install.sh tests/installScript.test.ts && git commit -m "feat(relay): install.sh dual token, state dir, setup string S, dry-run test seam; drop RELAY_MODE"`

---

### Task 8: 设置层创建/加入/卡片三分支 + 席位字段 + 冻结基线更新

**Files:**
- Modify: `src/settings.ts`（Settings 接口 + DEFAULT_SETTINGS + resetToDefaults + Presence 节渲染 + 成员行 ✕ 语义 + 按钮行瘦身 + SettingsHost 扩展）
- Modify: `src/settings/controlValues.ts`（ControlKey 移除 relayUrl？保留 relayUrl 供手动兜底；新增字段非 ControlKey）
- Test: `tests/settingsDefinitions.test.ts`（冻结基线 intentional 更新）
- Test: `tests/presenceSettings.test.ts`（新字段默认/重置保留）
- Test: `tests/presenceSettingsBranches.test.ts`（新建：三分支渲染 + ✕ 语义 + 按钮行）

**Interfaces:**
- Consumes: Task 2 SetupPayload/PairingPayloadV2
- Produces:
  - Settings 增 `ownerToken: string; seatId: string; seatSecret: string; seatTicket: string`（默认 ''）；resetToDefaults 保留这四项 + relayUrl/roomToken/roomKey/contacts/opt-ins
  - SettingsHost 增：`createRoomFlow?(): Promise<void>`、`joinRoomFlow?(): Promise<void>`、`copyInviteString?(): Promise<string|null>`、`rebuildRoomFlow?(): Promise<void>`、`leaveRoom?(): Promise<void>`、`kickMember?(personId: string): Promise<void>`、`revokeSeat?(seatId: string): Promise<void>`、`unbanPerson?(personId: string): Promise<void>`、`getRoomSeats?(): { seats: Array<{ seatId: string; personId: string | null; revoked: boolean }>; bans: string[] }`、`isOwner?(): boolean`；移除 copyPairingString/pastePairingString（由 joinRoomFlow/copyInviteString 取代）；testPresenceConnection 保留
  - Presence 节：未配置（relayUrl===''&&roomToken===''）→ Enable presence + 「Create a room」render 行（按钮→createRoomFlow）+「Join a room」render 行（按钮→joinRoomFlow）+ Display name/broadcast/watch/receiveInvites/poll；已配置 → Enable presence + 「Room」卡片 render 行（desc 含 relay host + Owner/Member；按钮 Copy invite string[owner]、Rebuild room[owner]、Leave room）+ 同上五控件。删除平铺 Relay URL/Room token/Room key/Create encrypted room 行
  - 成员行：isOwner → ✕ tooltip「Remove from room」+ ConfirmModal（spec §6.5 文案：吊销全部席位+封禁+备用券 7 天残余披露+每人只发一张）→ kickMember；非 owner → ✕ 维持 forgetContact（tooltip「Forget this contact」）。owner 额外名册行：getRoomSeats 未绑定席位（personId null 且 !revoked）→「Unbound seat …abcd」+ ✕→revokeSeat；bans →「Banned …abcd」+「Allow again」→unbanPerson
  - 按钮行：删 Copy，留「Paste invite string」（→joinRoomFlow）+「Test connection」；aliases 保留 ['pairing','copy pairing string','paste pairing string','test connection','invite']

- [ ] **Step 1: 写失败测试** presenceSettingsBranches.test.ts：未配置 defs 含 Create a room/Join a room 行、无 Room token/Room key 行；已配置（设 relayUrl/roomToken）含 Room 卡片行 + Copy invite/Rebuild/Leave 按钮（owner）；非 owner（ownerToken=''）卡片无 Copy invite/Rebuild；owner 成员行 ✕→kickMember spy（ConfirmModal yes 回调）；非 owner ✕→forgetContact；owner 名册 unbound/banned 行渲染 + revokeSeat/unbanPerson spy；按钮行无 Copy、有 Paste invite string+Test connection、aliases 含 pairing。presenceSettings.test.ts 加新字段默认 '' + reset 保留。
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/presenceSettingsBranches.test.ts tests/presenceSettings.test.ts` Expected: FAIL
- [ ] **Step 3: 实现 settings.ts/controlValues.ts** 按 Interfaces。ConfirmModal 复用 src/ui/confirmModal。成员行 ✕ 分支按 isOwner()。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/presenceSettingsBranches.test.ts tests/presenceSettings.test.ts` Expected: PASS
- [ ] **Step 5: 更新冻结基线** settingsDefinitions.test.ts：Presence 控件行表（删 Relay URL，保留 Enable presence/Display name/broadcast/watch/receiveInvites/poll = 6 控件）+ render 行（Create/Join 或 Room 卡片）；wording freeze 表按新文案重写（intentional）；row counts 更新；pairing aliases 断言更新。Run: `npx vitest run tests/settingsDefinitions.test.ts` Expected: PASS
- [ ] **Step 6: 提交** `git add src/settings.ts src/settings/controlValues.ts tests/settingsDefinitions.test.ts tests/presenceSettings.test.ts tests/presenceSettingsBranches.test.ts && git commit -m "feat(settings): create/join/room-card branches, owner kick semantics, roster rows, slim button row"`

---

### Task 9: main.ts 接线（host actions + 探测编排 + HTTP 席位头 + Notice 回调）

**Files:**
- Modify: `src/main.ts`
- Test: `tests/presenceWiring.test.ts`（新建：host actions 纯编排可测部分 + http 适配器席位头）

**Interfaces:**
- Consumes: Task 1 generateSeat/computeTicket；Task 2 formatSetupString/parseSetupString/formatPairingStringV2/parsePairingStringV2/probeVerdict/parseRoomStateV2/isLegacyV2Room；Task 6 SeatCredentials/PresenceHttp 签名
- Produces（SettingsHost 实现）:
  - `obsidianPresenceHttp()` post/get 带 seat → X-Seat-Id/X-Seat-Secret/X-Seat-Ticket 头
  - `startPresence` getConfig 加 seatId/seatSecret/seatTicket（读 settings）；onRemoved→Notice「You have been removed from this room」；onInvalidSeat→Notice「Seat credential invalid — ask the room owner for a new invite」；onLegacyRelay→Notice「Relay version too old — re-run install.sh on the server」；onKeyMismatch 保留
  - `createRoomFlow()`：promptTextModal 粘 S（+手动兜底三框 modal）→ parseSetupString → probe（admin/seats Bearer ownerToken → 裸 GET v2 Bearer roomToken 无席位头 → GET v1）→ probeVerdict；ready → generateRoomKey + generateSeat + computeTicket（房主席位）→ 保存 url/token/ownerToken/key/seat → saveSettings；非 ready → 指路 Notice（legacy-v2/legacy-v1 给 install.sh 命令、bad-owner-token 检查 S、bad-token-or-url 检查地址/token、unreachable）不保存
  - `joinRoomFlow()`：粘 I → parsePairingStringV2（v1 前缀 → 指路「请向房主要新邀请」；无席位 v2 → 同）；自粘贴拒；pairingImportDecision differs → Replace/Keep ConfirmModal；Replace → 保存 url/token/key/seatId/seatSecret/ticket、清 ownerToken（成员非房主）；登记 contact；saveSettings
  - `copyInviteString()`：需 ownerToken；generateSeat + computeTicket → formatPairingStringV2（含当前 url/token/key/personId/name + 新席位，**不含 ownerToken**）→ clipboard/TextDisplayModal
  - `rebuildRoomFlow()`：重探测 → 显示 verdict；ownerToken 空 → 强制粘新 S；generateRoomKey；GET admin/seats → 逐个 admin/revoke（封禁保留）；ConfirmModal 警告「彻底重来：所有旧邀请作废，每位成员需重新邀请」→ 保存新 key + 新房主席位 → copyInviteString
  - `leaveRoom()`：ConfirmModal → 清 relayUrl/roomToken/roomKey/ownerToken/seat 字段（保留 contacts/opt-ins）→ saveSettings
  - `kickMember(personId)`：POST admin/kick Bearer ownerToken → forgetContact + presenceDiscovered.delete → 刷新名册缓存 → saveSettings/update
  - `revokeSeat(seatId)` / `unbanPerson(personId)`：admin 端点 → 刷新名册缓存
  - `getRoomSeats()`：读缓存（main 在设置打开/kick/rebuild/unban 后异步 GET admin/seats 缓存）；`isOwner()`：settings.ownerToken !== ''
  - `testPresenceConnection()`：GET v2 带席位头，200+parseRoomStateV2 → ok
  - 名册缓存刷新方法 `refreshRoomSeats()`：owner 时 GET admin/seats → 缓存 → 触发 settings update
- 移除：parseRoomState/parsePairingString/formatPairingString import 与 v1 分支；copyPairingString/pastePairingString 旧实现

- [ ] **Step 1: 写失败测试** presenceWiring.test.ts：obsidianPresenceHttp 席位头（stub requestUrl 捕获 headers，断言 X-Seat-*）；probe 编排纯函数部分（若抽成纯 helper）；copyInviteString 产物 parsePairingStringV2 成功且**不含 ownerToken**（JSON 断言）；joinRoomFlow Replace 清 ownerToken。可测纯逻辑抽出为 src/presence/roomActions.ts（probe 编排 + invite 构造 + join 决策），main 只做 IO 胶水。
- [ ] **Step 2: 跑确认失败** Run: `npx vitest run tests/presenceWiring.test.ts` Expected: FAIL
- [ ] **Step 3: 实现** 抽 src/presence/roomActions.ts 纯逻辑（probeRelay(http, url, token, ownerToken)→verdict；buildInvite(...)；joinApply 决策），main.ts 实现 host actions + http 席位头 + Notice 回调 + 名册缓存。
- [ ] **Step 4: 跑确认通过** Run: `npx vitest run tests/presenceWiring.test.ts` Expected: PASS
- [ ] **Step 5: v1 最终清扫 + 全量回归 + 构建** 删除 protocol.ts 的 v1 死导出（parseRoomState/parsePairingString/formatPairingString）及任何残留引用（时序约定 10）。Run: `npx vitest run && npm run lint && npm run build` Expected: 全绿零 error
- [ ] **Step 6: 提交** `git add src/main.ts src/presence/roomActions.ts tests/presenceWiring.test.ts && git commit -m "feat(presence): wire create/join/rebuild/kick/leave host actions, seat HTTP headers, guidance Notices"`

---

### Task 10: 文档同步（三语 README + relay/README + checklist + E2E spec 标注）

**Files:**
- Modify: `README.md` / `README-CN.md` / `README-JP.md`（Presence 上手节重写：install.sh→粘 S 建房→发 I/粘 I 加入；踢人✕直接踢；破坏性升级节；隐私节名册小文件假名+哈希永不存内容；备用券 7 天残余披露+每人只发一张）
- Modify: `relay/README.md`（安全模型重写：席位认证/ownerToken/名册文件；配置表 RELAY_STATE_FILE/RELAY_OWNER_TOKEN；install.sh 输出说明；删 RELAY_MODE）
- Modify: `docs/manual-gui-checklist.md`（追加本次活体项 + 剩余手动项：移动端 HMAC/WebCrypto、install.sh Linux 活体、多设备）
- Modify: `docs/superpowers/specs/2026-12-23-presence-e2e-design.md`（§12 标注被取代条款）

- [ ] **Step 1: 重写三语 Presence 节 + relay/README** 按 spec §9。所有链接绝对 URL（https://github.com/KURANADO2/obsidian-apple-timer/...）。用户可见文案英文，README 叙述按各语言。
- [ ] **Step 2: 三语 grep 自查** Run: `grep -n -i '配置串\|邀请\|踢人\|席位\|setup string\|invite\|kick\|seat' README.md README-CN.md README-JP.md`（各语言对应关键词）确认三语同步；`grep -rn 'pomodoro' README*.md` 仅首句/免责例外；`grep -n '](\.\./\|](README-\|](LICENSE' README*.md` 确认无相对链接
- [ ] **Step 3: checklist + E2E spec 标注**
- [ ] **Step 4: 提交** `git add README.md README-CN.md README-JP.md relay/README.md docs/manual-gui-checklist.md docs/superpowers/specs/2026-12-23-presence-e2e-design.md && git commit -m "docs(presence): rewrite room UX + seat credentials across trilingual READMEs and relay docs"`

---

### Task 11: GUI 活体闸门（桌面 CDP）

**Files:**
- Create: `/tmp/at-gui/cdp.mjs`（最小 CDP 驱动，Node 22 内置 WebSocket，约 50 行：fetch http://127.0.0.1:9222/json 选 page → Runtime.evaluate returnByValue+awaitPromise；按 app.vault.getName() 匹配 dev-vault）
- 临时重指 dev-vault 插件符号链接 → 工作树，验后还原

**Interfaces:**
- Consumes: Task 1-9 全部实现 + 构建产物 main.js
- 活体覆盖：配置串建房 → 邀请加入 → 踢人（被踢者「已被移出房间」Notice）→ 重建彻底重来 → 老 relay 指路 → 已配置迁移

- [ ] **Step 1: 构建 + 准备** Run: `npm run build`；向用户提出以调试端口重启 Obsidian：`! osascript -e 'quit app "Obsidian"' && sleep 2 && open -a Obsidian --args --remote-debugging-port=9222`；临时重指 dev-vault/.obsidian/plugins/apple-timer 符号链接到工作树
- [ ] **Step 2: 写 CDP 驱动 + 起本地 relay**（RELAY_TOKEN+RELAY_OWNER_TOKEN+RELAY_STATE_FILE 临时）
- [ ] **Step 3: 逐项活体断言**（建房/加入/踢人 Notice/重建/老 relay 指路/迁移），每项截图或 DOM 断言留证
- [ ] **Step 4: 还原符号链接 + 提醒用户普通重启 Obsidian 关端口**
- [ ] **Step 5: 提交活体记录**（docs/manual-gui-checklist.md 标记已验项）`git commit -m "test(presence): desktop CDP live gate for room UX + seat credentials"`

---

### Task 12: 整分支终审 + 修复轮 + 合并

**Files:** 全分支

- [ ] **Step 1: 全新评审代理终审**（显式最强模型，code-review skill，喂 spec + 全 diff，不喂我的结论）
- [ ] **Step 2: Critical/Important 一次性修复轮**（每个修复先写复现测试再修）；Minor 记延后清单
- [ ] **Step 3: 全量回归** Run: `npx vitest run && npm run lint && npm run build` Expected: 全绿
- [ ] **Step 4: 合并** 主仓 `git pull origin main` → `git merge worktree-build-room-ux` → 解决冲突 → 复跑 `npm test && npm run build` → ExitWorktree(remove)。**永不 push**
- [ ] **Step 5: followups 销单 + 登记剩余手动项**（~/.claude/followups/obsidian-apple-timer.md：本任务条目 [done]；剩余手动项移动端 HMAC/install.sh Linux 活体/多设备 追加 [open]；终审 Minor 延后清单追加 [open]）