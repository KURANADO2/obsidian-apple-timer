# Presence E2E 协议 v2 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 presence 加端到端加密房间（房间单钥匙 + 信封信箱 relay + 配对字符串 v2 + 双轮换踢人），先免费发给自建用户验证

**Architecture:** 客户端把整个状态包 AES-256-GCM 加密成一坨密文，relay 退化为只校验路由信封的信箱；钥匙随配对字符串 v2 分发、永不经过服务器；房间模式由 relay 环境变量定死，版本错配响亮失败。解密产物复用现有 v1 sanitize 与 RoomMember 形状，UI/记录拷贝/sync-focus 零改动

**Tech Stack:** TypeScript（Obsidian 插件，纯逻辑零 obsidian import）、WebCrypto（globalThis.crypto.subtle，不引第三方加密库）、Node ≥18 零依赖 relay（node:http + node:crypto）、vitest TDD

**Spec:** `docs/superpowers/specs/2026-12-23-presence-e2e-design.md`（工作树 presence-e2e-design 分支，commit b1691b8）

## Global Constraints

- 纯逻辑模块（src/presence/*）零 obsidian import、零 Date.now()（时钟经参数/seam 注入）；obsidian 胶水层走 GUI 验证
- relay 保持零 npm 依赖、纯内存、零落盘；未认证/未知路径一律空 404
- **v1 协议字节级不变**：现有测试断言一律不改；legacy 用例全绿是每个任务的隐含验收
- 密钥永不到达服务器：POST/GET 的 URL、query、body、header 均不得含 key
- 品牌：用户可见字符串禁 pomodoro；新内部标识符避开 pomo/pomodoro；命令 ID 不带 apple-timer- 前缀
- 用户可见新文案一律英文（现有惯例）；三语 README 同步解释；链接绝对 URL
- vitest 已钉 TZ=Asia/Shanghai（vitest.config.ts），不新增时区敏感断言；记录行契约（tests/recordFormat.test.ts）零影响
- 部署顺序铁律：先升 relay 再发插件；本计划不发版、不动版本号（manifest/package/versions 三处留到发布时）
- `.npmrc` 的 legacy-peer-deps=true 不删
- 每个任务结束跑 `npx vitest run`（全量）确认无回归再提交；提交只挑本任务文件

## Review Focus

1. **恶意/垃圾 v2 信封**：GET 响应里成员形状不对 → parseRoomStateV2 整体 null → 客户端退避，不崩不静默（Task 3 测试钉死）
2. **超大/非法 payload**：超 64KB body → 413；非法 base64url/超长 payload 字符串 → 400；relay 存活继续服务正确模式（Task 5/6）
3. **损坏钥匙粘贴**：坏字符/错长度钥匙 → 设置层拒绝保存 + Notice，客户端绝不静默降级明文（Task 1 isValidRoomKey + Task 9 设置校验）
4. **热重启竞态**：设置保存触发热重启时在途 tick 已发密文 → 新实例新 boot、旧 tick inert、接收方 guard 不自拒（Task 8）
5. **多字节内容往返**：emoji 昵称/中文私袋标题经加密解密后字节一致（TextEncoder UTF-8 全链路）（Task 1）

## File Structure

| 文件 | 动作 | 职责 |
|---|---|---|
| src/presence/protocol.ts | 修改 | 字节级 base64url 助手（导出）、v2 类型、parseRoomStateV2、splitForSealing、assembleMemberV2、sanitize 提取复用、配对 v2、pairingImportDecision |
| src/presence/crypto.ts | 新建 | WebCrypto 封装：generateRoomKey/isValidRoomKey/randomBootId/sealPayload/openPayload |
| src/presence/replayGuard.ts | 新建 | 按槽位 boot/seq 防重放（纯逻辑类） |
| src/presence/client.ts | 修改 | v2 分支：加密发送/解密接收/错钥匙聚合检测/onKeyMismatch seam |
| relay/relay-core.mjs | 修改 | validatePresenceMessageV2/upsertSlotV2/renderRoomV2（信封校验，不碰内容） |
| relay/apple-presence-relay.mjs | 修改 | RELAY_MODE 模式执行 + v2 路径 |
| relay/install.sh | 修改 | RELAY_MODE 持久化 + RELAY_ROTATE 轮换 + 模式感知健康检查 |
| src/settings.ts | 修改 | Settings.roomKey、默认值、reset 保留、Room key 控件 + Create encrypted room 按钮 |
| src/main.ts | 修改 | getConfig.roomKey、onKeyMismatch Notice、配对 v2 导入/导出、Test connection 模式感知 |
| tests/presenceCrypto.test.ts | 新建 | 加密层 |
| tests/replayGuard.test.ts | 新建 | 防重放 |
| tests/protocolV2.test.ts | 新建 | v2 线上格式 + 配对 v2 + 导入决策 |
| tests/relayCore.test.ts | 修改 | v2 信封校验/渲染 |
| tests/relayIntegration.test.ts | 修改 | 模式矩阵/上限/轮换 |
| tests/clientV2.test.ts | 新建 | v2 轮询全流程 |
| tests/presenceSettings.test.ts | 修改 | roomKey 默认/重置保留 |
| README.md / README-CN.md / README-JP.md | 修改 | Presence 节加密说明 |
| relay/README.md | 修改 | 安全模型改写 + RELAY_MODE/ROTATE |
| docs/manual-gui-checklist.md | 修改 | 加密房间活体验证项 |

任务顺序即依赖顺序：1→2→3→4→5→6→7→8→9→10。每个任务的 Interfaces 块是相邻任务唯一的接口契约来源。

---

### Task 1: 加密层（字节 base64url 助手 + crypto.ts）

**Files:**
- Modify: `src/presence/protocol.ts:422-438`（现有私有 base64UrlEncode/base64UrlDecode 重构为字节版包装并导出）
- Create: `src/presence/crypto.ts`
- Test: `tests/presenceCrypto.test.ts`

**Interfaces:**
- Consumes: 无（首个任务）
- Produces:
  - protocol.ts 导出 `base64UrlEncodeBytes(bytes: Uint8Array): string`、`base64UrlDecodeBytes(s: string): Uint8Array | null`（坏字符/坏长度 → null）；现有文本版 `base64UrlEncode(text)/base64UrlDecode(encoded)` 改为字节版包装并导出，行为不变（TextDecoder fatal 语义保留）
  - crypto.ts 导出 `generateRoomKey(): string`（32 随机字节 base64url）、`isValidRoomKey(s: string): boolean`（解码后恰 32 字节）、`randomBootId(): string`（8 随机字节 → 16 hex）、`sealPayload(keyB64: string, envelope: { id: string; personId: string; device: string }, plaintext: string): Promise<string>`、`openPayload(keyB64: string, envelope: 同上, payloadB64: string): Promise<string | null>`
  - 密文格式 `base64url(nonce(12) || ciphertext || tag(16))`；AAD = UTF-8(`v2|<id>|<personId>|<device>`)；AES-256-GCM，每次 seal 随机 nonce；openPayload 任何失败（格式/钥匙/tag/AAD）→ null，不抛异常

- [ ] **Step 1: 写失败测试** tests/presenceCrypto.test.ts：

```typescript
// 用真实 webcrypto（Node ≥18 内置），不 mock
test('round-trip preserves multi-byte content byte-for-byte', async () => {
  const key = generateRoomKey()
  const env = { id: 'p1.dev1', personId: 'p1', device: 'desktop' }
  const plaintext = JSON.stringify({ name: '小明🍎', title: '写「苹果钟」设计' })
  const sealed = await sealPayload(key, env, plaintext)
  expect(await openPayload(key, env, sealed)).toBe(plaintext)
})
test('tampered payload / wrong key / swapped envelope all yield null', async () => { /* 翻转密文中间一个字符；换一把 generateRoomKey()；envelope.personId 改成别人 —— 三种都 expect null */ })
test('nonce never repeats across 100 seals', async () => { /* 收集 sealed 前 16 字符（nonce 的 base64 前缀），Set size === 100 */ })
test('isValidRoomKey rejects garbage', () => {
  expect(isValidRoomKey(generateRoomKey())).toBe(true)
  expect(isValidRoomKey('')).toBe(false)
  expect(isValidRoomKey('not!base64url')).toBe(false)
  expect(isValidRoomKey(base64UrlEncodeBytes(new Uint8Array(31)))).toBe(false)
})
test('generateRoomKey returns 32-byte base64url', () => { /* decodeBytes 后 length === 32 */ })
```

另加 legacy 守卫：现有 tests/protocol.test.ts 的配对字符串用例必须原样通过（文本版助手重构不改行为）。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/presenceCrypto.test.ts`
Expected: FAIL（crypto.ts 不存在 / 导出缺失）

- [ ] **Step 3: 实现**

protocol.ts：新增字节版助手（btoa/atob 逐字节，`+→-` `/→_` 去 `=`；解码补 padding、字符集校验 `/^[A-Za-z0-9_-]*$/`、atob 异常 → null），文本版改为 `base64UrlEncodeBytes(new TextEncoder().encode(text))` / `TextDecoder('utf-8', { fatal: true })` 包装，四个函数全部 export。
crypto.ts：零 obsidian import；`crypto.subtle.importKey('raw', decodeBytes(key), 'AES-GCM', false, ['encrypt'|'decrypt'])` 每次调用现 import（房间 ≤10 人 × 3s 轮询，开销可忽略，不做缓存）；seal 用 `getRandomValues(new Uint8Array(12))` 作 iv、`additionalData: new TextEncoder().encode('v2|' + id + '|' + personId + '|' + device)`；输出 `encodeBytes(nonce || new Uint8Array(ct))`（WebCrypto GCM 的 ct 已含 tag）；open 拆前 12 字节 nonce、其余送 decrypt，try/catch 全失败 → null。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/presenceCrypto.test.ts tests/protocol.test.ts`
Expected: PASS（含 legacy 配对用例）

- [ ] **Step 5: 全量回归 + 提交**

Run: `npx vitest run` → 全绿
```bash
git add src/presence/protocol.ts src/presence/crypto.ts tests/presenceCrypto.test.ts
git commit -m "feat(presence): E2E crypto layer (AES-256-GCM, AAD-bound envelope)"
```

---

### Task 2: 防重放守卫（replayGuard.ts）

**Files:**
- Create: `src/presence/replayGuard.ts`
- Test: `tests/replayGuard.test.ts`

**Interfaces:**
- Consumes: 无（纯逻辑，独立）
- Produces: `class ReplayGuard { accept(slotId: string, boot: string, seq: number): boolean }` —— 未见过的槽位 → true 并记录；boot 与记录不同 → true（新会话，含热重启）并更新；同 boot 且 seq > 记录 → true 并更新；其余（同 boot seq 回退/相等）→ false。实例状态随 PresenceClient 实例创建/销毁，无持久化

- [ ] **Step 1: 写失败测试** tests/replayGuard.test.ts：

```typescript
test('first sight accepts; same-boot regression and equal reject', () => {
  const g = new ReplayGuard()
  expect(g.accept('s1', 'bootA', 5)).toBe(true)
  expect(g.accept('s1', 'bootA', 4)).toBe(false)
  expect(g.accept('s1', 'bootA', 5)).toBe(false)
  expect(g.accept('s1', 'bootA', 6)).toBe(true)
})
test('new boot accepts and resets the watermark (hot restart)', () => {
  const g = new ReplayGuard()
  g.accept('s1', 'bootA', 999)
  expect(g.accept('s1', 'bootB', 0)).toBe(true)
  expect(g.accept('s1', 'bootB', 1)).toBe(true)
})
test('slots are independent', () => { /* s1 高水位不影响 s2 从 0 开始 */ })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/replayGuard.test.ts` → FAIL（模块不存在）

- [ ] **Step 3: 实现** `Map<string, { boot: string; seq: number }>`，accept 按上述规则三分支；零 obsidian import、零时钟

- [ ] **Step 4: 跑测试确认通过** → PASS

- [ ] **Step 5: 全量回归 + 提交**

```bash
git add src/presence/replayGuard.ts tests/replayGuard.test.ts
git commit -m "feat(presence): per-slot boot/seq replay guard"
```

---

### Task 3: v2 线上格式（protocol.ts）

**Files:**
- Modify: `src/presence/protocol.ts`（parseRoomState 内部提取复用函数；新增 v2 段）
- Test: `tests/protocolV2.test.ts`

**Interfaces:**
- Consumes: Task 1 的 base64url 助手与 sealPayload/openPayload（测试里做真实往返）
- Produces:
  - `interface V2Envelope { v: 2; id: string; personId: string; device: DeviceKind }`
  - `interface PresenceMessageV2 extends V2Envelope { payload: string }`
  - `interface RoomMemberV2 { id: string; personId: string; device: DeviceKind; seenAt: number; payload: string }`
  - `interface RoomStateV2 { v: 2; relayNow: number; members: RoomMemberV2[] }`
  - `parseRoomStateV2(text: string): RoomStateV2 | null` —— 严格程度镜像 v1：顶层 v!==2 / relayNow 非有限数 / members 非数组 → null；**任一成员** id/personId 非字符串、device 不在枚举、seenAt 非有限数、payload 非字符串 → 整体 null（relay 行为不端 = 退避，与 v1 全有或全无一致）
  - `splitForSealing(msg: PresenceMessage, boot: string, seq: number): { envelope: V2Envelope; plaintext: string }` —— plaintext = JSON.stringify({ name, phase, running, remainingMs, cycleIndex, today, invite?, joined?, synced?, private?, boot, seq })，可选字段缺席时不写键
  - `assembleMemberV2(slot: { id: string; personId: string; device: DeviceKind; seenAt: number }, plaintextJson: string, mePersonId: string): { member: RoomMember; boot: string; seq: number } | null` —— JSON.parse 失败/boot 非非空字符串/seq 非非负整数/payload 字段 sanitize 不过 → null；产物 member 与 v1 RoomMember 同形。解密产物里的 private 是 Record<recipientId, PrivateEntry>，assemble 只取 private[mePersonId]（只保留发给我的条目，其余丢弃——客户端自觉执行 per-pair opt-in）
  - 提取复用（v1 parseRoomState 行为字节级不变，现有 protocol.test.ts 守卫）：`sanitizePresencePayload(p: unknown): PresencePayload | null`（name/phase/running/remainingMs/cycleIndex/today + invite/joined/synced）、`sanitizePrivateEntry(raw: unknown): PrivateEntry | null`（title/task/recs）

- [ ] **Step 1: 写失败测试** tests/protocolV2.test.ts：

```typescript
test('parseRoomStateV2 rejects any off-shape member entirely', () => {
  // 合法两成员响应 → 非 null；把其中一个的 device 改 'tablet' / payload 改数字 / seenAt 改字符串 → 三种都 null
})
test('split → seal → open → assemble round-trips a full message', async () => {
  // buildPresenceMessage 造含 invite + private（发给 me 与发给别人各一条）+ emoji name 的消息
  // splitForSealing(msg, 'bootX', 7) → sealPayload → openPayload → assembleMemberV2(slot, pt, 'me')
  // 断言 member.presence 与原消息字段一致、member.private 只含发给 me 的条目、boot==='bootX'、seq===7
})
test('assemble drops malformed plaintext', () => {
  // 非 JSON / boot 缺失 / seq 负数 / phase 非法 → 四种 null
})
test('v1 parseRoomState byte-identical after refactor', () => {
  // 现有 protocol.test.ts 全量原样通过即守卫；此处补一条：含 private.recs 的 v1 响应解析产物与重构前快照一致
})
```

- [ ] **Step 2: 跑测试确认失败** → `npx vitest run tests/protocolV2.test.ts` FAIL

- [ ] **Step 3: 实现** 先从 parseRoomState 提取 sanitizePresencePayload/sanitizePrivateEntry（v1 路径改为调用它们，断言不变）；再加 v2 类型与三个函数。assemble 的 private 处理：`isObj(pt.private) && isObj(pt.private[mePersonId])` → sanitizePrivateEntry，否则 member.private 缺席

- [ ] **Step 4: 跑测试确认通过** → `npx vitest run tests/protocolV2.test.ts tests/protocol.test.ts` PASS

- [ ] **Step 5: 全量回归 + 提交**

```bash
git add src/presence/protocol.ts tests/protocolV2.test.ts
git commit -m "feat(presence): v2 wire format, strict envelope parse, decrypt-side assembly"
```

---

### Task 4: 配对字符串 v2 + 导入决策（protocol.ts）

**Files:**
- Modify: `src/presence/protocol.ts`（配对段）
- Test: `tests/protocolV2.test.ts`（追加）

**Interfaces:**
- Consumes: Task 1 字节助手、isValidRoomKey 的判据（32 字节；protocol 不 import crypto 避免环，用 base64UrlDecodeBytes(key)?.length === 32 内联判定）
- Produces:
  - `const PAIRING_PREFIX_V2 = 'apple-presence:v2:'`
  - `interface PairingPayloadV2 extends PairingPayload { key: string }`
  - `formatPairingStringV2(p: PairingPayloadV2): string`
  - `parsePairingStringV2(s: string): PairingPayloadV2 | null` —— 严格镜像 v1：前缀不符/坏编码/非 JSON/url 非 http(s)/token/personId 缺失 → null；**key 缺失或解码后非 32 字节 → null**
  - `pairingImportDecision(current: { relayUrl: string; roomToken: string; roomKey: string }, incoming: { url: string; token: string; key?: string }): { differs: boolean; modeChange: 'upgrade' | 'downgrade' | null }` —— differs = 当前已配置（url 或 token 非空）且三件套任一不同；modeChange：incoming 无 key 且 current.roomKey 非空 → 'downgrade'；incoming 有 key 且 current.roomKey 空 → 'upgrade'；其余 null。纯函数，供 main.ts 确认框选文案

- [ ] **Step 1: 写失败测试**（追加到 protocolV2.test.ts）：

```typescript
test('pairing v2 round-trip carries the key', () => { /* format → parse 深相等 */ })
test('pairing v2 strict rejects', () => { /* 缺 key / key 31 字节 / javascript: URL / v1 前缀 → 全 null */ })
test('v1 parser rejects v2 prefix and vice versa', () => {
  expect(parsePairingString(formatPairingStringV2(validV2))).toBeNull()
  expect(parsePairingStringV2(formatPairingString(validV1))).toBeNull()
})
test('import decision matrix', () => {
  // 未配置 + v2 → differs:false, upgrade（首次填充也提示进加密房）
  // 加密中 + v1 同 url/token → differs:true（key 不同）, downgrade
  // 加密中 + v2 同三件套 → differs:false, null
  // 明文中 + v2 → upgrade
})
```

- [ ] **Step 2: 跑测试确认失败** → FAIL

- [ ] **Step 3: 实现** 镜像现有 formatPairingString/parsePairingString 结构，JSON 多一个 key 字段；decision 按上述规则

- [ ] **Step 4: 跑测试确认通过** → PASS

- [ ] **Step 5: 全量回归 + 提交**

```bash
git add src/presence/protocol.ts tests/protocolV2.test.ts
git commit -m "feat(presence): pairing string v2 with room key, import mode-change decision"
```

---

### Task 5: relay-core v2（信封校验 + 信箱渲染）

**Files:**
- Modify: `relay/relay-core.mjs`
- Test: `tests/relayCore.test.ts`（追加）

**Interfaces:**
- Consumes: 现有常量（SLOT_ID_MAX/PERSON_ID_MAX/DEVICES/RELAY_MAX_BODY_BYTES）与 evictStaleSlots（v2 槽位同有 seenAt，直接复用）
- Produces:
  - `const RELAY_MAX_PAYLOAD_CHARS = 60000`（导出；64KB body 减去信封 JSON 开销的安全上限）
  - `validatePresenceMessageV2(raw)` → `{ ok: true, message: { v: 2, id, personId, device, payload } } | { ok: false, status: 400 }` —— 只校验信封：v===2、id/personId 长度与 `id.startsWith(personId + '.')`（镜像 v1）、device 枚举、payload 为非空字符串且 `/^[A-Za-z0-9_-]+$/` 且 ≤ RELAY_MAX_PAYLOAD_CHARS。**不碰内容、无字段级校验**
  - `upsertSlotV2(room, message, seenAt)` —— 存 `{ id, personId, device, seenAt, payload }`
  - `renderRoomV2(room, relayNowMs)` → `{ v: 2, relayNow, members: [{ id, personId, device, seenAt, payload }] }` —— 密文原样透传、**无 me 过滤**

- [ ] **Step 1: 写失败测试**（追加 relayCore.test.ts）：

```javascript
test('v2 envelope validation matrix', () => {
  // 合法 → ok；v:1 / id 不以 personId. 开头 / device 'tablet' / payload 含 '+' / payload 空串 / payload 60001 字符 → 全 400
})
test('renderRoomV2 passes ciphertext verbatim with no me filtering', () => {
  // 两槽位 upsert → render：payload 字符串全等、members 含全部槽位、顶层 v===2
})
test('evictStaleSlots drops v2 slots by seenAt', () => { /* 复用现有驱逐函数 */ })
```

- [ ] **Step 2: 跑测试确认失败** → `npx vitest run tests/relayCore.test.ts` FAIL（新导出缺失）

- [ ] **Step 3: 实现** 三个函数照 v1 对应物的结构写，校验只剩信封；文件头注释补 v2 段说明（shared constants keep-in-sync 清单加 RELAY_MAX_PAYLOAD_CHARS ↔ 客户端无对应上限，仅 relay 防御）

- [ ] **Step 4: 跑测试确认通过** → PASS（含全部 v1 既有用例）

- [ ] **Step 5: 全量回归 + 提交**

```bash
git add relay/relay-core.mjs tests/relayCore.test.ts
git commit -m "feat(relay): v2 envelope-only validation and ciphertext mailbox rendering"
```

---

### Task 6: relay HTTP 壳模式执行

**Files:**
- Modify: `relay/apple-presence-relay.mjs`
- Test: `tests/relayIntegration.test.ts`（追加）

**Interfaces:**
- Consumes: Task 5 三个导出；现有 deny/sendJson/auth/ body-cap 逻辑
- Produces: 环境变量 `RELAY_MODE` ∈ `plaintext`（默认）| `encrypted`，其他值拒绝启动（stderr + exit 1，镜像 RELAY_TOKEN 缺失的严格风格）；路径 `/apple-presence/v2/presence`（POST）与 `/apple-presence/v2/room`（GET，忽略 me 参数）；**模式矩阵**：plaintext 下 v1 路径照旧、v2 路径 400；encrypted 下 v2 路径服务、v1 路径 400（认证通过后的空 body 400，与未认证空 404 区分）

- [ ] **Step 1: 写失败测试**（追加 relayIntegration.test.ts，沿用现有 spawn-relay 测试模式）：

```javascript
test('mode matrix: plaintext serves v1 and 400s v2; encrypted serves v2 and 400s v1', async () => {
  // 两个 relay 子进程（RELAY_MODE 各一）× 四路径 × 带 token：断言 200/400 矩阵
  // 未认证请求两种模式都空 404（body 长度 0）
})
test('encrypted mode: oversized body 413, bad envelope 400, relay keeps serving', async () => {
  // 65537 字节 body → 413；合法信封坏 payload → 400；随后合法 v2 POST → 200
})
test('invalid RELAY_MODE refuses to start', async () => { /* RELAY_MODE=banana → 进程退出码 1 */ })
test('v2 room ignores me param and returns all payloads', async () => { /* ?me=xxx 与不带 me 响应一致 */ })
```

- [ ] **Step 2: 跑测试确认失败** → FAIL

- [ ] **Step 3: 实现** 启动时读 MODE 并校验；路由段在 auth 之后按模式分流：v1 处理器包 `if (MODE !== 'plaintext') { 400; return }`，v2 处理器镜像 v1 POST 结构（body cap → JSON.parse → validatePresenceMessageV2 → upsertSlotV2 → 200 {}）与 GET（evict → renderRoomV2）；log 行风格不变

- [ ] **Step 4: 跑测试确认通过** → PASS（含全部 v1 集成用例）

- [ ] **Step 5: 全量回归 + 提交**

```bash
git add relay/apple-presence-relay.mjs tests/relayIntegration.test.ts
git commit -m "feat(relay): RELAY_MODE enforcement with loud 400 on version mismatch"
```

---

### Task 7: install.sh 模式持久化 + token 轮换

**Files:**
- Modify: `relay/install.sh`（§4 config 段、§7 健康检查、§8 summary）

**Interfaces:**
- Consumes: Task 6 的 RELAY_MODE 语义；现有 token.env 持久化模式（sed 提取旧值 → env 覆盖 → 默认）
- Produces: `RELAY_MODE` env 覆盖 → 旧值保留 → 默认 plaintext，写入 token.env 新行 `RELAY_MODE=$MODE`，非法值 die；`RELAY_ROTATE=1` → 强制生成新 token（优先于 RELAY_TOKEN 种子与旧值，echo 明示轮换发生），其余配置保留；健康检查 URL 模式感知（encrypted → `/apple-presence/v2/room`，plaintext → v1）；summary 打印当前模式，encrypted 时插件步骤改为「设置 Room key / Create encrypted room」指引

- [ ] **Step 1: 实现**（脚本无 vitest 覆盖，验证在 Step 2/3）：

§4 照抄 PORT/HOST 三件套模式加 MODE：`ENV_MODE="${RELAY_MODE:-}"`、`OLD_MODE="$(sed -nE 's/^RELAY_MODE=(.*)$/\1/p' "$ENV_FILE" | head -n1)"`、`MODE="${ENV_MODE:-${OLD_MODE:-plaintext}}"`，`[[ "$MODE" == plaintext || "$MODE" == encrypted ]] || die`；token 段前插轮换分支：`if [[ "${RELAY_ROTATE:-}" == "1" ]]; then TOKEN="$("$NODE_BIN" "$APP_DIR/apple-presence-relay.mjs" --gen-token)"; echo "==> RELAY_ROTATE=1 — generated a NEW room token (old token is now invalid)"; fi`（放在 ENV_TOKEN/OLD_TOKEN 取值之后、覆盖之）；token.env heredoc 加 `RELAY_MODE=$MODE` 行；§7 URL 按 MODE 选 v1/v2；§8 summary 加 `Room mode  $MODE` 行与 encrypted 指引；头部注释 Env overrides 清单补 RELAY_MODE/RELAY_ROTATE

- [ ] **Step 2: 语法与逻辑验证**

Run: `bash -n relay/install.sh && command -v shellcheck >/dev/null && shellcheck relay/install.sh || echo "shellcheck unavailable — bash -n passed"`
Expected: bash -n 零输出；shellcheck 无新增 error 级告警（现有告警基线对比）
再人工核对：MODE 三件套与 PORT/HOST 逐行同构、ROTATE 分支在 token 取值后、健康检查 URL 与 MODE 一致

- [ ] **Step 3: 提交**（Linux 活体验证列入 Task 10 手动清单：用户的 ubuntu 服务器重跑 install.sh 验证幂等/轮换/模式切换）

```bash
git add relay/install.sh
git commit -m "feat(relay): install.sh persists RELAY_MODE and supports RELAY_ROTATE token rotation"
```

---

### Task 8: PresenceClient v2 分支

**Files:**
- Modify: `src/presence/client.ts`
- Test: `tests/clientV2.test.ts`

**Interfaces:**
- Consumes: Task 1 sealPayload/openPayload/randomBootId、Task 2 ReplayGuard、Task 3 splitForSealing/parseRoomStateV2/assembleMemberV2、现有 buildPresenceMessage
- Produces:
  - `PresenceClientConfig` 增 `roomKey: string`（空 = v1 明文，非空 = v2；getConfig 每 tick 现读）
  - `PresenceClientDeps` 增可选 `onKeyMismatch?: () => void`（错钥匙聚合成立时触发，每个「连续失败 episode」只触发一次；任一成员解密成功即重置 episode）
  - v2 行为：POST `${base}/apple-presence/v2/presence`（信封 + 密文）；GET `${base}/apple-presence/v2/room`（**无 me 参数**）；解密 → assembleMemberV2(slot, pt, this.deps.personId) → ReplayGuard.accept → 组装 `RoomState`（**内部规范形状 v:1**，下游 upsertSlots/sync/UI 零改动）→ onRoom
  - **错钥匙聚合**：连续 3 个 tick「**peer 槽位**（personId ≠ 本机）存在但零个可解密」→ 该 tick ok=false（走现有退避）+ onKeyMismatch 一次；自己的槽位不计入（否则房间换钥匙后我持旧钥匙仍能解开自己 → 永不触发，静默空 peer 列表）；真空房间（无 peer 槽位）不触发
  - boot/seq：实例构造时 `boot = randomBootId()`、`seq = 0`，每次广播 ++seq；热重启 = 新实例 = 新 boot（Task 2 规则保证接收方接受）
  - 加密/解密异常 = 该 tick 失败走现有退避，**绝不降级发明文**

- [ ] **Step 1: 写失败测试** tests/clientV2.test.ts（沿用 tests/client.test.ts 的 fake http/clock seam 模式，crypto 用真实 webcrypto）：

```typescript
test('v2 tick: POST body is envelope+ciphertext, GET decrypts to canonical RoomMember', async () => {
  // fake http 捕获 POST body：JSON.parse 后 v===2、无 name/phase 等明文字段、payload 可被同钥匙 openPayload
  // fake GET 返回用同钥匙 seal 的两成员 RoomStateV2（其一私袋发给我）→ onRoom 收到 v:1 形状、字段与明文等价、private 只含发给我的
})
test('wrong-key aggregate: 3 consecutive ticks with undecryptable peers → failed + onKeyMismatch once', async () => {
  // GET 返回用另一把钥匙 seal 的 peer 槽位（+ 我自己的槽位用我的钥匙）→ 驱动 3 tick
  // 断言 onConnection 收到 'failed'、onKeyMismatch 恰 1 次；第 4 tick 仍失败不再触发；换正确钥匙后 episode 重置
})
test('empty room stays ok; partial decrypt failure drops only that member', async () => { /* 两分支 */ })
test('seal exception never falls back to plaintext', async () => {
  // cfg.roomKey 设为非法值使 seal 抛错 → POST 从未发出明文 body（fake http 断言零调用或仅 v2 失败）、onConnection retrying/failed
})
test('hot restart: new instance boot accepted by receiver guard', async () => {
  // 实例 A seq 跑到 50 → stop；实例 B（同 key）seq 从 0 → 接收侧 ReplayGuard 接受 B 的广播
})
test('v1 path untouched when roomKey empty', async () => { /* 现有 client.test.ts 全量原样通过即守卫 */ })
```

- [ ] **Step 2: 跑测试确认失败** → `npx vitest run tests/clientV2.test.ts` FAIL

- [ ] **Step 3: 实现** runTick 内按 cfg.roomKey 分支：v2 URL 常量、buildPresenceMessage 照旧 → splitForSealing → seal → POST；GET → parseRoomStateV2 → 逐成员 open/assemble/guard（失败丢弃）→ 聚合检测（peer-only 计数、episode 标志位）→ onRoom({ v: 1, relayNow, members })。boot/seq/guard/wrongKeyTicks/keyMismatchFired 为实例字段；stop() 现有 seq++ 机制不动

- [ ] **Step 4: 跑测试确认通过** → `npx vitest run tests/clientV2.test.ts tests/client.test.ts` PASS

- [ ] **Step 5: 全量回归 + 提交**

```bash
git add src/presence/client.ts tests/clientV2.test.ts
git commit -m "feat(presence): client v2 encrypted polling with wrong-key aggregate detection"
```

---

### Task 9: 设置与主程序接线

**Files:**
- Modify: `src/settings.ts`（Settings 接口 ~97-99、DEFAULT ~155-157、resetToDefaults ~173-186、Presence 组 ~446-470）
- Modify: `src/main.ts`（getConfig ~728-737、deps ~758-761、copyPairingString ~892-910、pastePairingString ~912-957、testPresenceConnection ~959-972）
- Test: `tests/presenceSettings.test.ts`（追加）、`tests/protocolV2.test.ts`（decision 已覆盖，此处补设置层纯逻辑）

**Interfaces:**
- Consumes: Task 1 generateRoomKey/isValidRoomKey、Task 4 formatPairingStringV2/parsePairingStringV2/pairingImportDecision、Task 3 parseRoomStateV2、Task 8 roomKey config + onKeyMismatch dep
- Produces:
  - `Settings.roomKey: string`（默认 ''；**spec §6.4 的「data.json presenceKey」落点即此**——settings 整体存于 data.json，与 roomToken 同域同信任边界，随 vault 同步）；resetToDefaults 保留 roomKey（加入 relayUrl/roomToken 保留清单）
  - Room key 控件：password 遮蔽（镜像 Room token 自定义 render），placeholder `Leave empty for a plaintext room`；onChange trim 后非空且 !isValidRoomKey → Notice `Invalid room key — paste the key from a pairing string` 并不保存（回弹旧值）；合法 → 保存触发热重启
  - `Create encrypted room` 按钮（Room key 控件之后）：generateRoomKey() → 填 s.roomKey → save → host.copyPairingString()（此时出 v2 串）→ Notice `Encrypted room created — pairing string copied. Send it to your members. The relay must run with RELAY_MODE=encrypted`；desc 含双轮换指引「To remove someone: rotate the relay token (RELAY_ROTATE=1 install.sh), then create a new encrypted room and re-invite everyone」
  - copyPairingString：roomKey 非空 → formatPairingStringV2（含 key），否则 v1 照旧
  - pastePairingString：先试 parsePairingStringV2（前缀判定），null 再试 v1；自粘贴拒绝两版都生效（personId === this.personId → 现有 Notice）；currentDiffers/modeChange 用 pairingImportDecision；确认框文案（精确复制）：
    - 基础：`Replace the current relay URL, room token and room key with this pairing string's?`
    - downgrade 追加：` This pairing string has no room key — replacing switches you to a plaintext room.`
    - upgrade 追加：` This pairing string carries a room key — replacing switches you to an encrypted room.`
    - Replace → url/token/key 三件套原子写入（v1 串 key=''）；Keep mine → 只登记联系人（现有 apply(false) 行为）
  - testPresenceConnection：roomKey 非空 → GET v2 room（无 me）+ parseRoomStateV2 判 ok；否则 v1 照旧
  - onKeyMismatch 接线：`() => new Notice('Apple Timer: room key does not match — ask for a new pairing string')`

- [ ] **Step 1: 写失败测试**（presenceSettings.test.ts 追加）：

```typescript
test('roomKey defaults empty and survives factory reset', () => {
  expect(DEFAULT_SETTINGS.roomKey).toBe('')
  const reset = resetToDefaults({ ...DEFAULT_SETTINGS, roomKey: 'k', relayUrl: 'u', roomToken: 't' })
  expect(reset.roomKey).toBe('k')
})
```

胶水层（确认框文案分支、按钮流程、Notice）无 vitest 覆盖——把文案分支钉进 pairingImportDecision 测试（Task 4 已覆盖矩阵），GUI 活体验证列 Task 10。

- [ ] **Step 2: 跑测试确认失败** → FAIL（roomKey 不存在）

- [ ] **Step 3: 实现** 按 Interfaces 逐条接线；settings.ts 的 Presence 组 desc 更新（Relay URL desc 补「encrypted rooms need RELAY_MODE=encrypted on the relay」）；main.ts 五处改动照现有代码风格

- [ ] **Step 4: 跑测试确认通过** → `npx vitest run tests/presenceSettings.test.ts tests/settings.test.ts` PASS

- [ ] **Step 5: 全量回归 + lint + build + 提交**

Run: `npx vitest run && npm run lint && npm run build` → 全绿
```bash
git add src/settings.ts src/main.ts tests/presenceSettings.test.ts
git commit -m "feat(presence): room key settings, encrypted-room creation, pairing v2 import/export wiring"
```

---

### Task 10: 文档三语同步 + 最终验证

**Files:**
- Modify: `README.md` / `README-CN.md` / `README-JP.md`（Presence 节）
- Modify: `relay/README.md`（安全模型、配置表、部署、install.sh 覆盖表）
- Modify: `docs/manual-gui-checklist.md`

**Interfaces:**
- Consumes: 全部前序任务的行为事实
- Produces: 文档与代码一致；手动验证清单可执行

- [ ] **Step 1: 三语 README Presence 节**（各语言同步，内容等价）：encrypted room 选项与威胁模型（服务器见随机假名在线元数据/不见内容；成员间互信、私袋 opt-in 为客户端自觉）；配对 v2 用法；多设备叙事（vault 同步自动带钥匙，粘贴服务独立 vault）；踢人 = 双轮换流程（先 RELAY_ROTATE=1 轮换 token 再 Create encrypted room 重新邀请）；错钥匙 Notice 含义与出路；钥匙存 data.json 随 vault 同步的信任域；新鲜度不对主动恶意服务器承诺（spec §10 诚实清单措辞依据）。链接一律绝对 URL；禁 pomodoro

- [ ] **Step 2: relay/README.md**：安全模型改写（明文房间照旧「运营者可见一切」；加密房间「运营者仅见元数据」）；配置表加 RELAY_MODE 行；install.sh 覆盖表加 RELAY_MODE/RELAY_ROTATE；部署节加「全员升级插件后再切加密」与双轮换步骤；版本兼容段补 v2

- [ ] **Step 3: manual-gui-checklist.md 追加**：双 vault 加密房间互看/私袋/sync-focus 全链路；relay 重启 3 秒重建；错配版本连接点报错；错钥匙 Notice；双轮换后被踢者响亮失败；install.sh 在 ubuntu 服务器活体（幂等重跑保 MODE、RELAY_ROTATE 换 token、模式切换健康检查）；移动端 WebCrypto 活体（iOS/Android 各一）

- [ ] **Step 4: 收尾自查**

Run: `grep -n "RELAY_MODE\|room key\|encrypted" README.md README-CN.md README-JP.md | head -40`（三语各命中改动关键词）
Run: `grep -rn "pomodoro" README.md README-CN.md README-JP.md src/presence/crypto.ts src/presence/replayGuard.ts`（新代码零命中；README 仅 spec §11.7 允许的免责声明处）
Run: `npx vitest run && npm run lint && npm run build` → 全绿

- [ ] **Step 5: 提交**

```bash
git add README.md README-CN.md README-JP.md relay/README.md docs/manual-gui-checklist.md
git commit -m "docs(presence): trilingual E2E room docs, relay security model rewrite, GUI checklist"
```

---

## 验收总闸（全部任务完成后）

1. `npx vitest run` 全绿（含全部 legacy 用例，断言零改动）
2. `npm run lint && npm run build` 零错
3. GUI 双 vault 活体按 manual-gui-checklist 新增项执行（dev-vault 符号链接临时重指工作树、验后还原）
4. 合并入 main 前在主仓 `git pull origin main` → merge → 复跑总闸（用户级约定：不自动 push）