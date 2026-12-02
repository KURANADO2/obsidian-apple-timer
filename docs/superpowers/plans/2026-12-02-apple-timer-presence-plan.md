# Apple Timer 二期 presence 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现多人在线互看（presence）：用户自托管零依赖 Node relay + 插件纯 outbound 客户端（Obsidian `requestUrl`），面板一人一卡实时互看专注状态，title/task 逐对 opt-in，主开关默认关且关闭时零网络包零定时器

**Architecture:** 延续 v1 严格分层——纯逻辑零 obsidian import（`src/presence/protocol.ts` wire 协议与消毒、`peerStore.ts` 槽位按人合并、`client.ts` 轮询/防抖/退避循环，全部注入式接缝走 TDD）+ relay 纯函数核心（`relay/relay-core.mjs`，vitest 直测）+ relay HTTP 薄壳（集成测试 spawn 真实进程）+ main.ts 接线胶水。引擎与记录格式零改动

**Tech Stack:** TypeScript 5、esbuild、vitest（stub 顶替 obsidian 包）、Node ≥18 `node:http`/`node:crypto`（仅 relay）、Obsidian `requestUrl` / `Platform`（胶水层）

**Spec:** `docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md`（**已获用户批准，实施唯一依据**；计划与规格冲突时以规格为准并上报）。辅助：`docs/superpowers/handoffs/2026-12-01-apple-timer-phase2.md` §4（工程约定）§4.6（GUI CDP 配方）

**执行环境说明：**

1. 写代码前 EnterWorktree（baseRef=head，目录名唯一）；worktree 内先 `ln -s <主仓库绝对路径>/node_modules node_modules`（node_modules 不进 git，vitest/esbuild 经符号链接可用），跑 `npm test` 确认 179 绿再开工
2. 任务 1（开工冒烟）是**硬门禁**且需要用户配合：移动真机步骤必须问用户；桌面 CDP 步骤需重启 Obsidian 带调试端口（先征得用户同意）。不通过 → 停止实现、回设计文档修订，禁止硬写
3. 一次性冒烟工件全部放 `/tmp/at-smoke/`（仓库外），只有结果记录进仓库
4. 任务 11 GUI 验证期间 dev-vault 的插件符号链接临时改指 worktree（见任务 11 步骤 1），验证与合并完成后改回主仓库根
5. 手动/用户配合步骤无法当场完成时，攒入清单请用户执行并记录结果，不得跳过不记（v1 计划同款纪律）

## Global Constraints

以下约束逐条硬性，任何任务的实现都隐含遵守（出处 = 设计文档章节）：

1. 插件运行时只用 Obsidian API + Web API；网络一律 `requestUrl`；零 Node 模块、零第三方运行时依赖；`relay/` 是自托管工具，不进 esbuild bundle、不进 release 工件（§6.1）
2. `isDesktopOnly: false` 保持；minAppVersion 1.7.2 不动（§6.2）
3. 用户可见字符串禁 pomodoro（既有例外仅 manifest description、README 首句、README 免责声明原文）；本期用户可见用词 Presence / Peers / focus session（仓库 CLAUDE.md、§6.3）
4. `data.json` 仅新增 `presenceId`；presence 全程零 vault 写入；`deviceSuffix` 存 localStorage，键 `apple-timer-device-suffix`（§6.4、§6.5、§9.2）
5. `src/timer/engine.ts` 零改动；记录行格式零改动（`tests/recordFormat.test.ts` 原样通过）（反目标 5）
6. UI 文案全英文（§6.6）
7. `enablePresence` 默认 `false`；关闭时 PresenceClient 不实例化 = 零网络包、零定时器（§8.6、反目标 1）
8. relay：`RELAY_TOKEN` 必填缺失拒绝启动；零磁盘写入；请求日志默认关（`RELAY_LOG=1` 显式开、仅 stdout）；未认证/未知路径/未知方法一律 404 空响应；token 常数时间比较（§8.3、§9.3、反目标 2）
9. v1 的 179 个测试**零改动**通过；`npm run lint` 0 error；新增测试放新文件（不改 v1 测试文件）（§13.5）
10. `manifest.json` version → `1.1.0`；`versions.json` 增 `"1.1.0": "1.7.2"`（§15.5.3）
11. 合并纪律：完成后主仓库目录 `git pull origin main` → merge → 验证 → **永不 push**（§15.5.2）
12. 新纯逻辑文件零 obsidian import：`src/presence/{protocol,peerStore,client}.ts`、`src/ui/viewHelpers.ts` 新增函数（§9.4）

## Review Focus

设计暗示但各任务单测不天然覆盖、最可能咬到真实用户的 5 类输入/故障，已逐条钉到所属任务：

1. **恶意/畸形 relay 输入**：超长 body、错类型字段、未知 `v`、错误 HTTP 方法、缺 `me` 参数 → 413/400/404、进程不崩、private 全剥 → 任务 3 集成测试
2. **迟到/乱序的 HTTP 响应**：慢响应在新 tick 之后才到达 → 单调序列号丢弃，不得污染房间状态或退避计数 → 任务 6 client 测试（seq guard 用例）
3. **Unicode 名字/标题**（中文、emoji）：配对串 base64url UTF-8 round-trip 不烂、wire 截断按码点不按 UTF-16 单元 → 任务 4 protocol 测试（round-trip + `truncateText` 码点用例）
4. **relayUrl 尾斜杠/大小写/路径变体**：`http://h:1/` 与 `http://h:1` 拼出同一端点；配对串里非 http(s) scheme（如 `javascript:`）必须拒绝导入 → 任务 6 URL 拼接用例 + 任务 4 `parsePairingString` scheme 校验用例
5. **localStorage 不可用/抛异常**（移动端清缓存、隐私模式）：`deviceSuffix` 降级为内存随机串，presence 功能不中断、personId 与 opt-in 不受影响 → 任务 4 `ensureDeviceSuffix` 抛异常用例

---

### Task 1：开工冒烟（设计 §13.0，硬门禁，先于一切正文代码）

**Files:**
- Create（仓库外，一次性）: `/tmp/at-smoke/smoke-relay.mjs`、`/tmp/at-smoke/smoke-plugin/{manifest.json,main.js}`
- Create（进仓库）: `docs/superpowers/notes/2026-12-02-presence-smoke.md`

**Interfaces:**
- Consumes: 无
- Produces: 冒烟结论（桌面 + 移动真机 `requestUrl` 对 `http://` 局域网地址 GET/POST 各一次成功）；**失败 → 全计划中止，回设计文档修订**

- [ ] **步骤 1：写一次性 smoke relay（不进仓库）**

`/tmp/at-smoke/smoke-relay.mjs`：约 25 行 `node:http`——监听 `0.0.0.0:8787`；每个请求打一行 stdout（时间戳 + method + url + 是否带 Authorization 头）；`POST /apple-presence/v1/presence` → 200 `{"ok":true}`；`GET /apple-presence/v1/room` → 200 `{"v":1,"relayNow":<Date.now()>,"members":[]}`；其余一律 404 空。后台运行：`node /tmp/at-smoke/smoke-relay.mjs > /tmp/at-smoke/relay.log 2>&1 &`

- [ ] **步骤 2：取 Mac 局域网 IP**

`ipconfig getifaddr en0`（无线）或 `en1`；记为 `<LAN_IP>`。**问用户**：手机与 Mac 是否同一 Wi-Fi（或有 Tailscale）；若局域网有 AP 隔离，改用 tailnet IP 并注明（验证目标不变：移动端 `http://` 可达性）

- [ ] **步骤 3：桌面 CDP 实测（征得用户同意后重启 Obsidian 带调试端口）**

`pkill -TERM -x Obsidian` 前提醒用户保存；`open -a Obsidian --args --remote-debugging-port=9222`；按 phase2 简报 §4.6 重建 `/tmp/at-gui/cdp.mjs` 驱动，对 vault 窗口 target 执行 `Runtime.evaluate`（awaitPromise）：

```js
const { requestUrl } = require('obsidian')
const g = await requestUrl({ url: 'http://<LAN_IP>:8787/apple-presence/v1/room?me=smoke' })
const p = await requestUrl({
  url: 'http://<LAN_IP>:8787/apple-presence/v1/presence', method: 'POST',
  contentType: 'application/json', headers: { Authorization: 'Bearer smoke-token' },
  body: JSON.stringify({ v:1, id:'smoke.desktop', personId:'smoke', device:'desktop',
    name:'smoke', phase:'idle', running:false, remainingMs:0, cycleIndex:0,
    today:{count:0,minutes:0} }),
})
return JSON.stringify({ get: g.status, post: p.status })
```

预期 `{"get":200,"post":200}` 且 relay.log 出现对应两行。记录实际输出

- [ ] **步骤 4：写移动端冒烟插件（手改 `<LAN_IP>` 后交付用户）**

`/tmp/at-smoke/smoke-plugin/main.js`（纯 CJS 手写，无构建步骤）：`require('obsidian')` 取 `Plugin/Notice/requestUrl`；onload 加 ribbon 图标（`wifi`）；点击 → 与步骤 3 相同的 GET + POST（id 改 `smoke-phone.1`、device `ios`）→ 成功 `new Notice('SMOKE OK get=200 post=200', 15000)`，异常 `new Notice('SMOKE FAIL ' + 消息, 15000)`。`manifest.json`：id `apple-presence-smoke`、name `Presence Smoke`、version `1.0.0`、minAppVersion `1.7.2`、`isDesktopOnly: false`、description `throwaway connectivity probe`

- [ ] **步骤 5：【用户配合】移动真机实测**

问用户哪个 vault 会同步到手机（iCloud / Obsidian Sync）；把 `smoke-plugin/` 复制进该 vault 的 `.obsidian/plugins/apple-presence-smoke/`；等同步完成后请用户在手机上：设置 → 第三方插件 → 启用 Presence Smoke → 点 wifi ribbon 图标 → 回读 Notice 内容（请用户截图或转述）。同时核对 relay.log 出现手机发来的两行。若手机 Notice 报 FAIL：记录完整错误文本 + 手机型号 + iOS/Android 版本

- [ ] **步骤 6：结果落盘并提交**

`docs/superpowers/notes/2026-12-02-presence-smoke.md`：日期时刻、`<LAN_IP>`、桌面 CDP 返回 JSON、relay.log 相关行、移动设备型号/系统版本/Notice 原文、结论（PASS/FAIL）。提交：

```bash
git add docs/superpowers/notes/2026-12-02-presence-smoke.md
git commit -m "docs: presence smoke results (design §13.0 gate)"
```

- [ ] **步骤 7：门禁判定与清理**

双端 PASS → 继续任务 2。移动端 FAIL（如 iOS ATS 拦截 `http://`）→ **停止实现**：把失败证据写进结果文档并提交，向用户报告并回设计文档修订（§13.0）。清理：杀 smoke relay；从同步 vault 删除 `apple-presence-smoke` 插件目录（并请用户在手机端禁用）；提醒用户以普通方式重启 Obsidian 关闭调试端口

---

### Task 2：relay 纯函数核心 `relay/relay-core.mjs`（TDD）

**Files:**
- Create: `relay/relay-core.mjs`
- Test: `tests/relayCore.test.ts`

**Interfaces:**
- Consumes: 无（`node:crypto` 属 relay 侧，管辖划分见设计 §6.1）
- Produces（任务 3 依赖，JSDoc 注明类型；TS 测试经动态 import 加载，见步骤 1）:
  - `timingSafeEqualStr(a: string, b: string): boolean`
  - `validatePresenceMessage(raw: unknown): { ok: true, message: NormalizedMessage } | { ok: false, status: 400 }`
  - `upsertSlot(room: Map<string, Slot>, message: NormalizedMessage, seenAt: number): void`
  - `evictStaleSlots(room: Map<string, Slot>, relayNowMs: number, ttlMs: number): number`（返回驱逐数）
  - `renderRoom(room: Map<string, Slot>, relayNowMs: number, mePersonId: string | null): { v: 1, relayNow: number, members: object[] }`
  - `RELAY_MAX_BODY_BYTES = 65536`
  - `Slot = { id, personId, device, seenAt, presence: { name, phase, running, remainingMs, cycleIndex, today: {count, minutes} }, private: Record<string, { title?, task? }> }`

- [ ] **步骤 1：写失败测试 `tests/relayCore.test.ts`**

`.mjs` 不在 tsconfig include（`allowJs` 关），静态 import 会让 `npm run build` 的 tsc 报错——统一用动态 import 加载：

```ts
const core = await import(new URL('../relay/relay-core.mjs', import.meta.url).href)
```

用例（值全部写死断言）：

1. `timingSafeEqualStr`：相同串 true、不同串 false、长度不同 false、空串对空串 true
2. `validatePresenceMessage` 拒绝（`{ok:false,status:400}`）：非对象、`v:2`、`id` 非字符串、`id` 不以 `personId + '.'` 开头、`personId` 空串、`device:'windows'`、`phase:'work'`、`running:'yes'`、`remainingMs:-1` 之外还要测 `remainingMs:'100'`（类型错）、`today` 缺失
3. `validatePresenceMessage` 通过并消毒：完整合法消息 → ok；`name` 50 字符 → 截到 40；`private` 里 `title` 300 字符 → 截到 200；`private` 非对象 → 400；`today.count` 小数 → `Math.floor`
4. `upsertSlot`：同 `id` 二次 upsert 覆盖（`seenAt`/`presence` 更新，Map size 不变）；不同 `id` 并存
5. `evictStaleSlots`：3 槽位其中 1 个 `seenAt` 距 `relayNowMs` 超 ttl → 返回 1 且 Map 只剩 2；全新鲜 → 返回 0
6. `renderRoom`：两房一槽各带 `private:{A:{title:'t'},B:{title:'s'}}`——`me='A'` → 两成员都只含 `{title:'t'}`；`me=null` → 所有成员无 `private` 键；`me='C'`（冒充/无份）→ 无 `private` 键；`relayNow` 与入参一致；`v===1`；members 含全部槽位（不排除请求者）

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/relayCore.test.ts`
Expected: FAIL（模块不存在）

- [ ] **步骤 3：实现 `relay/relay-core.mjs`**

`timingSafeEqualStr`：两侧先 `sha256` 再 `crypto.timingSafeEqual`（哈希消除长度泄露）。`validatePresenceMessage`：按步骤 1 用例逐字段校验；枚举写死 `['desktop','ios','android']` / `['idle','focus','shortBreak','longBreak']`；截断用 `[...s].slice(0, max).join('')`（码点安全，与客户端 `truncateText` 同语义）；`id` 必须 `startsWith(personId + '.')` 且 `personId` ≤128、`id` ≤256。文件头注释注明：零 npm 依赖、纯函数、与 `src/presence/protocol.ts` 的常量值必须一致（NAME 40 / PRIVATE 硬上限 200 / BODY 64KB），任务 3 集成测试交叉验证

- [ ] **步骤 4：跑测试确认通过**

Run: `npx vitest run tests/relayCore.test.ts`
Expected: PASS

- [ ] **步骤 5：全量回归 + lint + 提交**

Run: `npm test && npm run lint`（179 + 新增全绿，0 error）

```bash
git add relay/relay-core.mjs tests/relayCore.test.ts
git commit -m "feat(relay): pure core — token compare, validation, slot upsert/evict, room render with per-me private filter"
```

---

### Task 3：relay HTTP 薄壳 + CLI + 集成测试 + 部署文档

**Files:**
- Create: `relay/apple-presence-relay.mjs`、`relay/README.md`
- Test: `tests/relayIntegration.test.ts`

**Interfaces:**
- Consumes: 任务 2 全部导出
- Produces: 可运行 relay 进程（任务 11 GUI 验证与任务 12 反目标验证直接使用）。行为契约：
  - env：`RELAY_TOKEN`（必填，缺失 stderr 报错 exit 1，提示用 `--gen-token`）、`RELAY_PORT`（默认 8787，`0` = 系统分配）、`HOST`（默认 `0.0.0.0`）、`RELAY_SLOT_TTL_MS`（默认 86400000，测试接缝）、`RELAY_LOG`（默认关；`'1'` = 每请求一行 stdout）
  - CLI：`--gen-token` → stdout 输出 64 位 hex（`randomBytes(32).toString('hex')`）后 exit 0；`--help` → 用法说明
  - 启动成功 stdout 恰好一行：`apple-presence relay listening on <HOST>:<实际端口>`（集成测试以此就绪）
  - 路由：认证先行——`Authorization: Bearer <token>` 常数时间比较，失败/缺失 → 404 空（`Content-Length: 0`）；`POST /apple-presence/v1/presence` → body >64KB 即 413、JSON 解析失败 400、校验失败 400、成功 `upsertSlot(seenAt=Date.now())` → 200 `{}`；`GET /apple-presence/v1/room?me=<personId>` → 先 `evictStaleSlots` 再 `renderRoom` → 200 JSON；`me` 缺失/非法（>128 字符）按 null 处理（private 全剥）；其余路径、其余方法（含对已知路径的 GET/POST 互换、OPTIONS）→ 404 空。不发任何 CORS 头

- [ ] **步骤 1：写失败集成测试 `tests/relayIntegration.test.ts`**

beforeAll：`spawn(process.execPath, ['relay/apple-presence-relay.mjs'], { env: { ...process.env, RELAY_TOKEN: 'test-token', RELAY_PORT: '0', RELAY_SLOT_TTL_MS: '300' } })`，读 stdout 至出现 `listening on` 行、解析实际端口（5s 超时）；afterAll：`kill()`。HTTP 用 Node 全局 `fetch`，基址 `http://127.0.0.1:<port>`。用例：

1. 404 沉默：未知路径（带对 token）、`POST /apple-presence/v1/room`（方法错）、错误 token 的合法路径、无 Authorization 头 → 全部 404 且 `(await res.text()) === ''`
2. 正常流：合法 POST（任务 2 的完整消息模板）→ 200；GET `?me=<personId>` → 200，members 含刚 POST 的槽位、`relayNow` 为正数、`v===1`
3. private 过滤：POST 带 `private:{'peer-a':{title:'for-a'},'peer-b':{title:'for-b'}}` → GET `?me=peer-a` 该成员 `private` 恰为 `{title:'for-a'}`；GET 无 `me` → 无 `private` 键；GET `?me=peer-c`（冒充/无份）→ 无 `private` 键
4. 边界：body 65537 字节 → 413；body `'{bad json'` → 400；`v:2` 合法 JSON → 400
5. 驱逐：POST 后等 400ms（TTL=300）再 GET → members 不含该槽位
6. `--gen-token`：`spawn` 单独跑 → stdout 匹配 `/^[0-9a-f]{64}$/`
7. 缺 `RELAY_TOKEN` 启动：exit code 1、stderr 含 `RELAY_TOKEN`

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/relayIntegration.test.ts`
Expected: FAIL（spawn 的脚本不存在）

- [ ] **步骤 3：实现 `relay/apple-presence-relay.mjs`**

`node:http` + `node:crypto` + 任务 2 核心；body 收集按 chunk 累计、超限即 413 并 `req.destroy()`；启动行用 `server.address().port` 打实际端口。零磁盘写入（不 import `node:fs`）

- [ ] **步骤 4：写 `relay/README.md`（英文，部署文档）**

内容：一段话定位（self-hosted, zero-dependency, memory-only, no telemetry）；Requirements（Node ≥18）；Quick start 三步（`--gen-token` → `RELAY_TOKEN=... node apple-presence-relay.mjs` → 插件设置里填 URL/token）；env 变量表（含 `RELAY_SLOT_TTL_MS`/`RELAY_LOG` 注明调试用）；部署示例（裸 node、systemd unit、Docker 单行、tailscale serve / HTTPS 反代）；Security notes（威胁模型摘要 = 设计 §11.3：运营者可见全流量、token 即房间全权、轮换步骤、房间内互信无 per-person 凭据、公网建议 HTTPS/tailnet）

- [ ] **步骤 5：跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/relayIntegration.test.ts && npm test && npm run lint`
Expected: 全 PASS，0 error

- [ ] **步骤 6：提交**

```bash
git add relay/ tests/relayIntegration.test.ts
git commit -m "feat(relay): http shell + CLI (--gen-token), integration tests (404 silence, me-filter, 413/400, eviction), deployment README"
```

---

### Task 4：客户端纯逻辑 `src/presence/protocol.ts`（TDD）

**Files:**
- Create: `src/presence/protocol.ts`
- Test: `tests/protocol.test.ts`

**Interfaces:**
- Consumes: `src/types.ts` 的 `Phase`、`TimerSnapshot`（只 import type，不改 types.ts）
- Produces（任务 5/6/8/9 依赖，签名逐字采用）:

```ts
export type DeviceKind = 'desktop' | 'ios' | 'android'
export type ConnectionState = 'ok' | 'retrying' | 'failed'

export interface TodayStatsWire { count: number; minutes: number }
export interface PresencePayload {
  name: string; phase: Phase; running: boolean
  remainingMs: number; cycleIndex: number; today: TodayStatsWire
}
export interface PrivateEntry { title?: string; task?: string }
export interface PresenceMessage extends PresencePayload {
  v: 1
  id: string            // memberSlotId = `${personId}.${deviceSuffix}`
  personId: string
  device: DeviceKind
  private?: Record<string, PrivateEntry>   // 键 = 对方 personId
}
export interface RoomMember {
  id: string; personId: string; device: DeviceKind; seenAt: number
  presence: PresencePayload; private?: PrivateEntry
}
export interface RoomState { v: number; relayNow: number; members: RoomMember[] }
export interface PairingPayload { url: string; token: string; personId: string; name: string }

export const NAME_MAX = 40
export const PRIVATE_TEXT_MAX = 80        // 客户端发送前截断
export const PAIRING_PREFIX = 'apple-presence:v1:'
export const STALE_MIN_MS = 15000
export const REQUEST_TIMEOUT_MS = 5000
export const DEBOUNCE_MS = 250
export const BACKOFF_CAP_MS = 30000
export const DEVICE_SUFFIX_KEY = 'apple-timer-device-suffix'

export function truncateText(s: string, max: number): string
export function buildSlotId(personId: string, deviceSuffix: string): string
export function remainingAtSend(snap: TimerSnapshot, nowMs: number): number
export function buildPresenceMessage(input: {
  personId: string; deviceSuffix: string; device: DeviceKind; name: string
  snapshot: TimerSnapshot; nowMs: number; today: TodayStatsWire
  shareTitleWith: Record<string, boolean>
}): PresenceMessage
export function parseRoomState(text: string): RoomState | null
export function interpolateRemaining(
  presence: { running: boolean; remainingMs: number },
  localArrivalMs: number, localNowMs: number
): number
export function staleThresholdMs(pollIntervalMs: number): number   // max(15000, 5×poll)
export function slotAgeMs(seenAt: number, relayNow: number, localArrivalMs: number, localNowMs: number): number
export function formatPairingString(p: PairingPayload): string
export function parsePairingString(s: string): PairingPayload | null
export function mergeMemberRoster(
  knownContacts: Record<string, string>,
  discovered: Array<{ personId: string; name: string }>
): Array<{ personId: string; name: string }>
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}
export function ensureDeviceSuffix(store: KeyValueStore, key: string, generate: () => string): string
```

- [ ] **步骤 1：写失败测试 `tests/protocol.test.ts`**

关键断言值（其余用例名自拟但必须覆盖以下行为）：

1. `remainingAtSend`：running 且 `endsAtMs=now+754000` → 754000；running 且已过期 → 0；暂停（`remainingMs=300000, running=false`）→ 300000；idle → 0
2. `buildSlotId('p1','d9')` → `'p1.d9'`
3. `buildPresenceMessage`：opt-in 表 `{A:true,B:false,C:true}`、title `'Write design doc'`、anchor display `'Fix parse layer'` → `private` 恰含 A、C 两键（B 为 false 不含），每键 `{title,task}`；**不含自己 personId**（表里勾了自己也剔除）；title 100 字符 → 80；name 50 字符 → 40；title 与 anchor 全空 → 该人不进 private；private 空对象 → 消息**无 `private` 键**；`id === personId + '.' + deviceSuffix`；idle 快照 → `running:false, remainingMs:0`、`cycleIndex` 照传
4. `parseRoomState`：合法 JSON round-trip 相等；`'{bad'` → null；`v:2` → null；members 非数组 → null；成员缺 `seenAt` → null
5. `interpolateRemaining`：running、`remainingMs=60000`、到达 10s 前 → 50000；到达 70s 前 → 0（钳位）；`running=false` → 恒 60000
6. `staleThresholdMs(3000)` → 15000；`(10000)` → 50000
7. `slotAgeMs(1000, 5000, 10_000, 12_000)` → 6000（relay 差 4000 + 本地流逝 2000）；`relayNow < seenAt`（异常数据）→ 只算本地流逝（钳位不为负）
8. `formatPairingString`/`parsePairingString`：round-trip（name 含中文 + emoji）；前缀 `apple-presence:v1:`；parse 拒绝——错前缀、非 base64url、JSON 解析失败、缺 `url`/`token`/`personId` 任一、`url` 为 `javascript:alert(1)` 或 `ftp://x`（仅接受 `http://`、`https://` 前缀，大小写不敏感）→ 全 null
9. `truncateText`：ASCII 截断；emoji 串按码点截断不产生半个代理对（`[...'🍎🍏🍎']` 截 2 → `'🍎🍏'`）
10. `mergeMemberRoster`：known `{p1:'Alice'}` + discovered `[{p2,'Bob'},{p1,'AliceX'}]` → `[{p1,'Alice'},{p2,'Bob'}]`（known 名字优先，按 name 排序）；discovered name 空串 → 保留空串（UI 侧回退显示）
11. `ensureDeviceSuffix`（Review Focus 5）：store 已有值 → 原样返回且不调 generate；无值 → generate 值被 setItem 且返回；`getItem` 抛异常 → 返回 generate 值不崩；`setItem` 抛异常 → 仍返回 generate 值

base64url 实现锁定：编码 `btoa(String.fromCharCode(...new TextEncoder().encode(json)))` 后 `+→- /→_ 去=`；解码逆过程 + `TextDecoder`（Web API，Node ≥16 与 Obsidian webview 都有）

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/protocol.test.ts`
Expected: FAIL（模块不存在）

- [ ] **步骤 3：实现 `src/presence/protocol.ts`**

零 obsidian import；时间全部经参数传入（`nowMs`/`localNowMs`），不内部调 `Date.now()`

- [ ] **步骤 4：跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/protocol.test.ts && npm test && npm run lint`
Expected: 全 PASS

- [ ] **步骤 5：提交**

```bash
git add src/presence/protocol.ts tests/protocol.test.ts
git commit -m "feat(presence): wire protocol — message build/sanitize, room parse, interpolation, stale math, pairing string, device suffix seam"
```

---

### Task 5：槽位合并 `src/presence/peerStore.ts`（TDD）

**Files:**
- Create: `src/presence/peerStore.ts`
- Test: `tests/peerStore.test.ts`

**Interfaces:**
- Consumes: 任务 4 的 `RoomState`、`DeviceKind`、`Phase`、`interpolateRemaining`、`slotAgeMs`、`staleThresholdMs`、`TodayStatsWire`
- Produces（任务 8/9 依赖）:

```ts
export interface SlotEntry {
  slotId: string; personId: string; device: DeviceKind; name: string
  phase: Phase; running: boolean; remainingMs: number; cycleIndex: number
  today: TodayStatsWire; title?: string; task?: string
  seenAt: number; relayNow: number; localArrivalMs: number
}
export interface PersonView {
  personId: string; name: string; phase: Phase; running: boolean
  remainingMs: number        // 已按 nowLocalMs 插值
  cycleIndex: number; today: TodayStatsWire
  title?: string; task?: string
  activeDeviceCount: number  // 非 stale 槽位数
  stale: boolean
  lastSeenAgeMs: number      // 全部槽位里最新的 age（stale 卡显示 "last seen Xm ago" 用）
}
export interface PresencePanelState { connection: ConnectionState; persons: PersonView[] }
export function upsertSlots(prev: SlotEntry[], room: RoomState, localArrivalMs: number): SlotEntry[]
export function mergeByPerson(
  slots: SlotEntry[], nowLocalMs: number,
  opts: { myPersonId: string; pollIntervalMs: number }
): PersonView[]
```

语义锁定（设计 §9.4/§9.5）：

1. `upsertSlots`：relay 是权威全量——`room.members` 合法时**整体替换**（每槽位记 `localArrivalMs`）；`room.members` 非数组时返回 `prev`（防御）
2. `mergeByPerson`：剔除 `myPersonId`；按 personId 分组；每槽位 age = `slotAgeMs(...)`，`age > staleThresholdMs(pollIntervalMs)` 为 stale 槽
3. 人级 stale：全部槽 stale → `stale:true`，展示数据取 `seenAt` 最新的槽；否则 `stale:false`，只在活跃槽中选
4. 槽位优选（活跃槽）：`focus && running` > `shortBreak|longBreak && running` > `!running && phase!=='idle'`（暂停/待开始）> `idle`；同级取 `seenAt` 最新
5. `remainingMs` = `interpolateRemaining(选中槽, 选中槽.localArrivalMs, nowLocalMs)`
6. title/task：选中槽优先；为空则按 `seenAt` 降序从其余**活跃**槽取第一个非空（title 是人级授权，两台设备设置短暂分叉时不闪丢）
7. 排序：rank（focus-running=4、break-running=3、暂停/待开始=2、idle=1、stale=0）降序，同 rank 按 name `localeCompare` 升序

- [ ] **步骤 1：写失败测试 `tests/peerStore.test.ts`**

构造 SlotEntry/RoomState 夹具覆盖：

1. `upsertSlots` 整体替换 + `localArrivalMs` 打点；members 非数组 → 返回 prev 引用
2. 一人双设备（desktop idle + ios focus-running）→ 一张卡：phase `focus`、running true、`activeDeviceCount===2`、remainingMs 取 ios 槽插值
3. 同级 tie-break：两槽都 focus-running、`seenAt` 差 1000 → 取新者（用不同 name 断言）
4. 优先级：ios 槽 break-running、desktop 槽 focus 暂停 → 选中 break-running
5. 全 stale：pollInterval 3000（阈值 15000）、两槽 age 20000/30000 → `stale:true`、`lastSeenAgeMs===20000`、展示数据取 seenAt 最新槽
6. 一 stale 一活跃 → `stale:false`、`activeDeviceCount===1`
7. 自己的 personId 被剔除
8. 排序：乱序输入 [stale 人, idle 人 B, focus-running 人, break-running 人, idle 人 A] → 输出 focus-running、break-running、idle A、idle B、stale（idle 同级按 name）
9. title 回退：选中槽（seenAt 新）无 title、另一活跃槽有 → PersonView.title 非空；stale 槽的 title 不参与回退
10. 阈值边界：age 恰等于 15000 → 非 stale；15001 → stale

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/peerStore.test.ts`
Expected: FAIL

- [ ] **步骤 3：实现 `src/presence/peerStore.ts`**

零 obsidian import、零 Date.now()（时间全部入参）

- [ ] **步骤 4：跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/peerStore.test.ts && npm test && npm run lint`
Expected: 全 PASS

- [ ] **步骤 5：提交**

```bash
git add src/presence/peerStore.ts tests/peerStore.test.ts
git commit -m "feat(presence): peer store — slot replace, per-person merge with device preference, staleness, ranking"
```

---

### Task 6：轮询客户端 `src/presence/client.ts`（TDD）

**Files:**
- Create: `src/presence/client.ts`
- Test: `tests/client.test.ts`

**Interfaces:**
- Consumes: 任务 4 `buildPresenceMessage`/`parseRoomState`/`buildSlotId` 与常量（`REQUEST_TIMEOUT_MS`、`DEBOUNCE_MS`、`BACKOFF_CAP_MS`）；`TimerSnapshot`
- Produces（任务 8 依赖）:

```ts
export interface HttpResult { status: number; body: string }   // status 0 = 网络层失败/超时（归一化）
export interface PresenceHttp {
  post(url: string, token: string, bodyText: string): Promise<HttpResult>
  get(url: string, token: string): Promise<HttpResult>
}
export interface PresenceClock {
  now(): number
  setTimer(fn: () => void, ms: number): number
  clearTimer(id: number): void
}
export interface PresenceClientConfig {
  relayUrl: string; roomToken: string; name: string
  broadcastMyPresence: boolean; watchPeers: boolean
  pollIntervalMs: number; shareTitleWith: Record<string, boolean>
}
export interface PresenceClientDeps {
  http: PresenceHttp
  clock: PresenceClock
  getSnapshot(): TimerSnapshot
  getToday(): { count: number; minutes: number }
  getConfig(): PresenceClientConfig      // 每 tick 现读
  personId: string
  deviceSuffix: string
  device: DeviceKind
  onRoom(room: RoomState): void
  onConnection(state: ConnectionState): void
}
export class PresenceClient {
  constructor(deps: PresenceClientDeps)
  start(): void                          // 立即排一次 tick（setTimer 0）
  stop(): void                           // 清全部定时器；seq++ 作废 in-flight
  notifyEngineEvent(): void              // 250ms 防抖 → 立即 tick 并重排
}
```

行为锁定（设计 §8.8/§9.4/§14.8）：

1. 端点拼接：`relayUrl` 去尾部 `/` 后 + `/apple-presence/v1/presence`（POST）、`/apple-presence/v1/room?me=` + `encodeURIComponent(personId)`（GET）
2. tick 顺序：`broadcastMyPresence` → 先 POST（消息 = `buildPresenceMessage`，name = `getConfig().name`）；`watchPeers` → 后 GET（同 tick 先 POST 再 GET，回显含自己最新状态）；两开关全关 → 零请求、按成功处理
3. 配置无效（`relayUrl` 或 `roomToken` 空）→ 零请求、`onConnection('failed')`、照常排下一 tick
4. 超时：每次 http 调用包 `Promise.race` + `clock.setTimer(5000)` → 超时按 `{status:0}`；race 结束必须清超时 timer
5. 成功判定：本次发出的请求全部 `status===200`（GET 还要 `parseRoomState` 非 null）→ `fails=0`、`onConnection('ok')`、下次延迟 = `pollIntervalMs`；任一失败 → `fails++`、`onConnection(fails>=3 ? 'failed' : 'retrying')`、下次延迟 = `min(pollIntervalMs × 2^(fails-1), 30000)`（默认 3s→6s→12s→24s→30s cap）
6. 序列号防串线（Review Focus 2）：每次 tick 开始 `const seq = ++this.seq`；异步回来后 `seq !== this.seq || stopped` → 丢弃（不调 `onRoom`、不改 fails、不排程——新 tick 自己排）
7. `notifyEngineEvent`：防抖窗口内多次调用只触发一次；触发时清掉已排的下一 tick、立即执行完整 tick、完成后按规则重排
8. `stop()` 后：防抖/下一 tick/超时 timer 全清，in-flight 响应因 seq 作废被丢弃

- [ ] **步骤 1：写失败测试 `tests/client.test.ts`**

自建 `FakeClock`（`{ now, timers: Map<id,{fn,at}> , setTimer, clearTimer, advance(ms) }`，advance 按到期顺序执行）与 `FakeHttp`（记录 `{method,url,token,body}` 调用序列，可编程返回/永久挂起）。夹具：personId `'p1'`、deviceSuffix `'d1'`、pollIntervalMs 3000、idle snapshot、today `{count:2,minutes:50}`、name `'jing'`。用例：

1. 正常循环：`start()` + `advance(0)` → FakeHttp 记录恰为 [POST, GET] 且 POST 在 GET 前；POST url `http://relay:8787/apple-presence/v1/presence`；GET url `http://relay:8787/apple-presence/v1/room?me=p1`；POST body JSON 含 `"id":"p1.d1"`、`"today":{"count":2,"minutes":50}`；`onConnection('ok')`；`onRoom` 收到解析结果；`advance(3000)` → 第二轮 [POST, GET]
2. 防抖：`notifyEngineEvent()` ×3 → `advance(249)` 零调用；`advance(1)` → 恰一轮 tick；原已排的下一 tick 从该次完成起 3000ms 后才发生（无紧贴的双 tick）
3. 退避：http 全 fail（status 0）→ 第 1 次重试间隔 3000、第 2 次 6000、第 3 次 12000、第 4 次 24000、第 5 次 30000、第 6 次仍 30000；期间 `onConnection` 依次 `'retrying','retrying','failed','failed'…`；随后一次成功 → 间隔回 3000、`onConnection('ok')`
4. 超时：GET 永久挂起 → `advance(5000)` 后按失败进入退避（FakeHttp 无第二次 GET 直到 advance 退避间隔）
5. seq guard：第 1 轮 GET 挂起 → advance 3000 触发第 2 轮（GET 立即以 room-B 成功）→ 再让第 1 轮 GET 以 room-A resolve → `onRoom` 只收到过 room-B
6. 开关矩阵：broadcast=false → 只有 GET；watch=false → 只有 POST；两者 false → 零 http 调用且 `onConnection('ok')`
7. `stop()`：advance 100000 → 无新调用；stop 前 in-flight GET resolve → `onRoom` 不新增
8. URL 拼接（Review Focus 4）：relayUrl `'http://relay:8787/'`（尾斜杠）→ 与用例 1 完全相同的 url；personId 含 `&` → GET url 中已百分号编码
9. 配置无效：relayUrl `''` → 零 http、`onConnection('failed')`；`advance(3000)` 后仍是零 http（循环存活）；GET 200 但 body 非法 JSON → 按失败退避

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/client.test.ts`
Expected: FAIL

- [ ] **步骤 3：实现 `src/presence/client.ts`**

零 obsidian import；所有时间/定时器经 `PresenceClock`

- [ ] **步骤 4：跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/client.test.ts && npm test && npm run lint`
Expected: 全 PASS

- [ ] **步骤 5：提交**

```bash
git add src/presence/client.ts tests/client.test.ts
git commit -m "feat(presence): polling client — debounce, exponential backoff, timeout race, seq guard, injected http/clock seams"
```

---

### Task 7：设置层扩展 + obsidian stub 补充

**Files:**
- Modify: `src/settings.ts`（Settings 接口、DEFAULT_SETTINGS、SettingsHost、设置页 Presence 组）
- Modify: `tests/obsidian-stub.ts`（补 `requestUrl`、`Platform`）
- Test: `tests/presenceSettings.test.ts`（新文件——不改 v1 的 settings.test.ts）

**Interfaces:**
- Consumes: 任务 4 `mergeMemberRoster`、`PairingPayload`
- Produces（任务 8/9 依赖）:
  - `Settings` 新增字段与默认值（逐字）：`enablePresence: false`、`relayUrl: ''`、`roomToken: ''`、`presenceName: ''`、`broadcastMyPresence: true`、`watchPeers: true`、`pollIntervalSec: 3`、`shareTitleWith: {} as Record<string, boolean>`、`knownContacts: {} as Record<string, string>`
  - `SettingsHost` 新增可选方法（settings.ts 不 import main.ts，防环）:

```ts
getPresenceMembers?(): Array<{ personId: string; name: string }>
copyPairingString?(): Promise<string | null>        // null = 配置不全
pastePairingString?(): Promise<void>
testPresenceConnection?(): Promise<'ok' | 'unreachable' | 'unconfigured'>
```

- [ ] **步骤 1：写失败测试 `tests/presenceSettings.test.ts`**

1. `DEFAULT_SETTINGS` presence 字段逐项 `toMatchObject`（上面 9 个字段的精确默认值）
2. `mergeMemberRoster` 已在任务 4 测——此处只测设置页会用到的回退显示规则不破坏 roster（可省）；**必测**：`DEFAULT_SETTINGS.shareTitleWith`/`knownContacts` 是空对象且每次引用 `DEFAULT_SETTINGS` 不共享可变引用风险——断言 `DEFAULT_SETTINGS.shareTitleWith === DEFAULT_SETTINGS.shareTitleWith`（记录现状：v1 的 Object.assign 合并是浅拷贝，settings 实例会共享 DEFAULT 的两个 record 引用——`onload` 的 `Object.assign({}, DEFAULT_SETTINGS, data.settings)` 对未落盘用户直接改 `shareTitleWith` 会写脏 DEFAULT。**修复锁定**：main.ts onload 合并后补 `this.settings.shareTitleWith = {...this.settings.shareTitleWith}`、`knownContacts` 同理——该两行放任务 8，测试断言写在这里：模拟 `Object.assign` 合并 + 深拷贝两 record 后，改实例不污染 DEFAULT）
3. `SettingsHost` 类型层面：可选方法缺省时设置页逻辑不崩——纯函数不可测，跳过（设置页是胶水，GUI 验证兜底）

- [ ] **步骤 2：跑测试确认失败**

Run: `npx vitest run tests/presenceSettings.test.ts`
Expected: FAIL（字段不存在）

- [ ] **步骤 3：实现 settings.ts 扩展**

1. Settings 接口 + DEFAULT_SETTINGS 按上面精确值
2. SettingsHost 增加三个可选方法签名
3. 设置页 `display()` 末尾新增 `// ---- Group 7: Presence ----`：
   - heading `Presence`
   - `enablePresence` toggle，desc：`Show live focus status between people who connect to the same self-hosted relay. OFF = zero network requests — no packets, no timers`
   - `relayUrl` text，placeholder `https://relay.example.ts.net`，desc 提示自建（`Run relay/apple-presence-relay.mjs on any always-on machine — see relay/README.md`）
   - `roomToken` text，创建后 `inputEl.type = 'password'`（掩码），desc：`Shared room token — anyone holding it can read and write the room`
   - `presenceName` text，placeholder `Anonymous`，desc：`Shown to peers. Falls back to Author name, then "Anonymous". Importing a pairing string never changes this`
   - `broadcastMyPresence` toggle：`Let peers see my status`
   - `watchPeers` toggle：`Show peers in my timer panel`
   - `pollIntervalSec` dropdown：选项 `2/3/5/10` 秒（value 存数字的字符串形）
   - `Room members` 子块：数据源 `host.getPresenceMembers?.() ?? []`；每行一个 Setting：name = `成员名 || ('member ' + personId.slice(-4))`，desc = `personId …尾4位`，checkbox（addToggle）`Share my title with them` → 写 `shareTitleWith[personId]` 并 save；列表为空时显示一行说明 `Peers appear here after they connect, or paste a pairing string to add one`
   - 按钮行三枚：`Copy pairing string`（调 `host.copyPairingString?.()`，null → Notice `Presence: set relay URL and room token first`，成功 → Notice `Pairing string copied — send it to your peer privately`）、`Paste pairing string`（调 `host.pastePairingString?.()` 后 `this.display()` 重渲染）、`Test connection`（调 `host.testPresenceConnection?.()` → Notice 按结果：`Presence: relay reachable` / `Presence: relay unreachable — check URL and token` / `Presence: set relay URL and room token first`）
   - 全部文案禁 pomodoro（Global Constraint 3）
4. obsidian-stub 追加：

```ts
export const Platform = { isDesktop: true, isMobile: false, isIosApp: false, isAndroidApp: false }
export async function requestUrl(_req: any): Promise<any> {
  return { status: 200, text: '', json: {} }
}
```

（main.ts 现有测试文件 import 了 `../src/main`，任务 8 加 import 后 stub 缺导出会崩——**stub 必须在本任务先行补齐**）

- [ ] **步骤 4：跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/presenceSettings.test.ts && npm test && npm run lint`
Expected: 全 PASS（settings.test.ts 的 `toMatchObject` 对新增字段天然兼容）

- [ ] **步骤 5：提交**

```bash
git add src/settings.ts tests/obsidian-stub.ts tests/presenceSettings.test.ts
git commit -m "feat(settings): Presence group (master switch, relay, per-pair title opt-in roster, pairing buttons); stub requestUrl/Platform"
```

---

### Task 8：main.ts 接线（身份、HTTP 适配器、client 生命周期、配对动作）

**Files:**
- Modify: `src/main.ts`（PluginData、onload、saveSettings、onunload、SettingsHost 新方法；引擎订阅只增不改）

**Interfaces:**
- Consumes: 任务 4 全部相关导出、任务 5 `upsertSlots`/`mergeByPerson`/`PresencePanelState`/`SlotEntry`、任务 6 `PresenceClient`/`PresenceHttp`/`HttpResult`/`PresenceClientConfig`、任务 7 Settings 新字段与 SettingsHost 方法
- Produces（任务 9 依赖）: `TimerView` 构造 ctx 新增可选字段 `getPresence?: () => PresencePanelState | null`（本任务把回调传入；字段声明与渲染在任务 9 的 timerView.ts 落地——**为保 tsc 通过，本任务同时在 `src/ui/timerView.ts` 的 `TimerViewCtx` 接口加该可选字段声明，仅一行，不动渲染**）

行为锁定（设计 §9.4 接线行 + §8.3 + §9.2）：

1. `PluginData` 增 `presenceId?: string`
2. **personId**：onload 里 `if (!this.data.presenceId) { this.data.presenceId = newRandomId(); await this.saveData(this.data) }`；`newRandomId()`（main.ts 内私有函数）：`crypto.randomUUID?.()` 存在则用，否则 `Date.now().toString(36) + '-' + 8位随机`（`crypto.getRandomValues` 生成，设计 §8.7 降级路径）
3. **deviceSuffix**：`ensureDeviceSuffix(window.localStorage, DEVICE_SUFFIX_KEY, () => 8位随机hex)`；整体再包 try/catch——localStorage 对象本身都取不到时直接内存随机（每次启动换槽位，可接受）
4. **device**：`Platform.isIosApp ? 'ios' : Platform.isAndroidApp ? 'android' : 'desktop'`
5. **HTTP 适配器**（main.ts 内 `obsidianPresenceHttp(): PresenceHttp`）：包 `requestUrl`；`post` → `requestUrl({url, method:'POST', headers:{Authorization: 'Bearer '+token}, contentType:'application/json', body})`；`get` → `requestUrl({url, headers:{Authorization:...}})`；成功 `{status: r.status, body: r.text}`；**任何抛错（含 requestUrl 对非 2xx 抛错的可能）归一 `{status:0, body:''}`**——404 沉默在客户端表现为持续失败红点，语义正确
6. **client 生命周期**：字段 `private presence: PresenceClient | null`、`private presenceSlots: SlotEntry[] = []`、`private presenceConnection: ConnectionState = 'retrying'`、`private presenceDiscovered: Array<{personId,name}> = []`；`startPresence()`：仅当 `settings.enablePresence`——构造 deps（clock = `{now: Date.now, setTimer: window.setTimeout 包装, clearTimer: window.clearTimeout}`；`getConfig()` 现读 settings：name = `settings.presenceName.trim() || settings.author.trim() || 'Anonymous'`，pollIntervalMs = `pollIntervalSec*1000`）；`onRoom`：`this.presenceSlots = upsertSlots(this.presenceSlots, room, Date.now())` + 从 members 更新 `presenceDiscovered`（剔除自己，personId 去重，name 取最新）+ `this.refreshUI()`；`onConnection`：存 `presenceConnection` + `refreshUI()`；然后 `start()`。`stopPresence()`：`presence?.stop(); presence = null`
7. **热重启**：`saveSettings()` 末尾——`enablePresence` 为 true → `stopPresence(); startPresence()`（每次保存重建，无状态成本）；false → `stopPresence()` 且 `presenceConnection` 不再使用
8. **引擎订阅**（只增不改）：onload 既有 `engine.on` 之外**新增一条独立订阅** `this.engine.on(() => this.presence?.notifyEngineEvent())`——引擎零改动，presence 关闭时 `presence` 为 null 即零副作用
9. onload 合并 settings 后深拷贝两 record（任务 7 测试锁定的修复）：`this.settings.shareTitleWith = {...this.settings.shareTitleWith}`、`this.settings.knownContacts = {...this.settings.knownContacts}`
10. `onunload()` 增 `this.stopPresence()`
11. **SettingsHost 三方法**：
    - `getPresenceMembers()`：`mergeMemberRoster(this.settings.knownContacts, this.presenceDiscovered)`
    - `copyPairingString()`：relayUrl/roomToken 任一空 → return null；否则 `formatPairingString({url, token, personId: this.data.presenceId!, name: 生效名})` → `navigator.clipboard.writeText`（try/catch，失败 → 弹 Modal 展示文本供手动复制，设计 §14.3）→ 返回串
    - `pastePairingString()`：`navigator.clipboard.readText()`（失败 → Modal 手贴输入框，回车确认）→ `parsePairingString` null → Notice `Invalid pairing string`；有效 → 若本机 relayUrl/roomToken 非空且与来串不同 → 确认 Modal（`Replace the current relay URL and room token with this pairing string's?` 按钮 Replace / Keep mine）；应用：写 relayUrl/roomToken（Replace 时）、`knownContacts[personId] = name`、**绝不写 presenceName**、`await saveSettings()`（触发热重启）、Notice `Pairing imported — <name> added to your contacts`
    - `testPresenceConnection()`：配置空 → `'unconfigured'`；否则用适配器 GET 一次 room 端点（`Promise.race` 5s 超时）→ `status===200 ? 'ok' : 'unreachable'`
12. `registerView` 的 ctx 增 `getPresence: () => this.getPresencePanelState()`；私有方法 `getPresencePanelState(): PresencePanelState | null`：`!enablePresence || !watchPeers` → null；否则 `{ connection: presenceConnection, persons: mergeByPerson(presenceSlots, Date.now(), { myPersonId: personId, pollIntervalMs: pollIntervalSec*1000 }) }`

- [ ] **步骤 1：typecheck + 全量回归**

Run: `npm run build && npm test && npm run lint`
Expected: tsc 通过（TimerViewCtx 已含 getPresence 可选字段）、179 + 新增全绿、0 error。接线属胶水层，无新单测（纯逻辑已被任务 4-6 覆盖）；行为验证在任务 11 GUI 清单

- [ ] **步骤 2：桌面快速活体自查（dev-vault，可并入任务 11 但先跑一遍防低级错误）**

worktree 里 `npm run build`；dev-vault 插件符号链接临时指向 worktree（见执行环境说明 4）；本机起真实 relay（`RELAY_TOKEN=test-token node relay/apple-presence-relay.mjs`）；打开 dev-vault 的 Obsidian（无需调试端口，手动点击）：设置里开 Presence、填 `http://127.0.0.1:8787` + token、Test connection → Notice `relay reachable`；Copy pairing string 有 Notice。通过后关掉 Obsidian

- [ ] **步骤 3：提交**

```bash
git add src/main.ts src/ui/timerView.ts
git commit -m "feat(presence): main wiring — personId/deviceSuffix identity, requestUrl adapter, client lifecycle with hot restart, pairing actions"
```

---

### Task 9：面板 peer 区 + 纯视图助手 + 样式

**Files:**
- Modify: `src/ui/viewHelpers.ts`（追加纯函数）、`src/ui/timerView.ts`（TimerViewCtx 已在任务 8 加字段；本任务加渲染）、`styles.css`
- Test: `tests/peerView.test.ts`（新文件，不改 v1 的 viewHelpers.test.ts）

**Interfaces:**
- Consumes: 任务 5 `PersonView`/`PresencePanelState`、v1 `formatClock`、`PHASE_LABEL`（timerView 内已有）
- Produces: `viewHelpers.ts` 追加：

```ts
export interface PeerCardModel {
  dotClass: string          // 'at-dot-focus' | 'at-dot-break' | 'at-dot-idle' | 'at-dot-stale'
  phaseLabel: string        // 'Focus' | 'Short break' | 'Long break' | 'Ready'，暂停加后缀 ' (paused)'
  clockText: string         // MM:SS；idle → ''（隐藏）
  todayText: string         // '🍎 5 · 125 min today'
  deviceHint: string | null // activeDeviceCount > 1 → '2 devices'；否则 null
  lastSeenText: string | null  // stale → 'last seen 3m ago'（X = max(1, floor(age/60000))）；否则 null
  title: string | null
  task: string | null
}
export function peerCardModel(p: PersonView): PeerCardModel
```

dotClass 规则：`stale → 'at-dot-stale'`；`phase==='focus' && running → 'at-dot-focus'`；`phase∈{shortBreak,longBreak} && running → 'at-dot-break'`；其余 `'at-dot-idle'`（暂停的 focus 灰点 + `(paused)` 后缀）

- [ ] **步骤 1：写失败测试 `tests/peerView.test.ts`**

1. focus-running：dotClass `at-dot-focus`、phaseLabel `Focus`、`remainingMs=754000` → clockText `12:34`、todayText `🍎 5 · 125 min today`、lastSeenText null
2. 暂停 focus（running=false, phase focus）：phaseLabel `Focus (paused)`、dotClass `at-dot-idle`、clockText 为冻结值 MM:SS
3. idle：phaseLabel `Ready`、clockText `''`、dotClass `at-dot-idle`
4. stale：dotClass `at-dot-stale`、`lastSeenAgeMs=180000` → `last seen 3m ago`；`lastSeenAgeMs=30000` → `last seen 1m ago`（floor 后 min 1）
5. deviceHint：activeDeviceCount 2 → `'2 devices'`；1 → null
6. title/task 透传；无 → null

- [ ] **步骤 2：跑测试确认失败 → 实现 `peerCardModel` → 通过**

Run: `npx vitest run tests/peerView.test.ts`（先 FAIL 后 PASS）

- [ ] **步骤 3：timerView.ts 渲染 peer 区**

1. `buildSkeleton()` 在 `todayEl` 之后追加 `this.peersEl = this.rootEl.createDiv({ cls: 'at-peers' })`
2. `render()` 末尾追加 `this.renderPeers()`：`const st = this.ctx.getPresence?.() ?? null`；null → `peersEl.empty()` + `peersEl.addClass('at-hidden')` 后 return；否则清空重建——头部行（`at-peers-head`）：`Peers` 标题 + 连接状态点 `at-conn-dot` 带 `at-conn-ok|at-conn-retrying|at-conn-failed` 类与 `title` 属性 tooltip（`Relay reachable` / `Retrying…` / `Relay unreachable — check settings`）；`persons.length===0` → 空态行 `No peers yet — share your pairing string from Settings`（`at-peers-empty`）；每人一张卡：

```
<div class="at-peer-card [at-peer-stale]">
  <span class="at-peer-dot {dotClass}"></span>
  <span class="at-peer-name">{name}[ · {deviceHint}]</span>
  <span class="at-peer-phase">{phaseLabel}</span>
  <span class="at-peer-clock">{clockText}</span>   // clockText 为空串时不创建
  <div class="at-peer-today">{todayText}</div>
  <div class="at-peer-title">{title}</div>          // title 非 null 时
  <div class="at-peer-task">{task}</div>            // task 非 null 时
  <div class="at-peer-lastseen">{lastSeenText}</div> // stale 时
</div>
```

倒计时每秒刷新由 v1 已有 1s interval 驱动 `render()` → `getPresence()` 重算插值，无需新定时器（设计 §9.5.5）。每秒整区重建卡片在 2-8 人规模可接受（v1 按钮区同款做法）

3. `styles.css` 追加 peer 区段（沿用 `at-` 前缀与主题变量）：`.at-hidden{display:none}`；卡布局横向 flex wrap；`.at-peer-dot` 8px 圆点——focus `var(--at-focus)` + 复用既有 pulse keyframes、break `var(--at-break)`、idle `var(--text-faint)`、stale `var(--text-faint)` 半透明；`.at-peer-stale` 整卡 `opacity:.55`；`.at-peer-title/.at-peer-task` 小字号 `var(--text-muted)`、超长省略号；连接点绿 `#4caf7d` / 黄 `#d9a53c` / 红 `var(--text-error, #e35d6a)`；明暗主题各给一遍（跟随 v1 `body.theme-dark` 模式）

- [ ] **步骤 4：全量回归 + 提交**

Run: `npm test && npm run lint && npm run build`
Expected: 全 PASS

```bash
git add src/ui/viewHelpers.ts src/ui/timerView.ts styles.css tests/peerView.test.ts
git commit -m "feat(presence): panel peers section — one card per person, connection dot, per-second interpolated countdowns"
```

---

### Task 10：README 增补 + 版本升 1.1.0

**Files:**
- Modify: `README.md`、`manifest.json`、`versions.json`

**Interfaces:**
- Consumes: 已实现的全部行为（文案必须与实现一致）
- Produces: 对外文档与版本号（验收 7）

- [ ] **步骤 1：README 新增 `## Presence (opt-in)` 节（放 Settings 与 Known limitations 之间，英文，≤35 行）**

内容锁定（设计 §12）：一句话功能；**发送字段清单**（name、phase、running、remainingMs、cycleIndex、today count/minutes、device——title/task 仅逐对 opt-in 后发送，绝不含笔记路径）；relay 自托管最小三步（`node relay/apple-presence-relay.mjs --gen-token` → `RELAY_TOKEN=<token> node relay/apple-presence-relay.mjs` → 设置里填 URL+token），细节链接 `relay/README.md`；配对串交换一段（Copy → 私密渠道发给对方 → 对方 Paste；导入永不改对方显示名）；安全建议（tailnet / HTTPS 反代；局域网 `http://` 明文风险提示）；威胁模型摘要一句 + 链接；**加粗承诺句**：`No telemetry, no official relay server, disabled by default — with the master switch off the plugin makes zero network requests.`；Settings 表补 Presence 组各行；Development 的 src 树补 `presence/` 与 `relay/` 两行。README 现已 162 行、目标 ≤150（设计 §12 留给实现者取舍）：新增从简，可顺手压缩既有余赘（如 Usage 表格措辞），不强行删信息

- [ ] **步骤 2：Known limitations 补两条 + 删除一条过时行**

补（设计 §11.4、§11.3）：移动端「被看到」仅 Obsidian 前台成立（iOS/Android 退后台挂起 JS → 对方约 15s 后见 stale 灰显）；房间内成员互信——持 token 者可声称任意 `me` 读取发给别人的 title，对抗性环境勿用。删过时行：`v1 is single-user by design; multi-user presence (see the author field) is planned for v2`

- [ ] **步骤 3：版本升级**

`manifest.json` `"version": "1.1.0"`（description 不动——检索词例外）；`versions.json` 增 `"1.1.0": "1.7.2"`；`package.json` version 同步 `1.1.0`

- [ ] **步骤 4：品牌词自查 + 提交**

Run: `grep -rin pomodoro README.md manifest.json src/ relay/` → 命中仅允许：manifest description、README 首句与免责声明、README 中文简介行、package.json keywords（均为 v1 既有例外）；新增文件（src/presence/、relay/）必须零命中

```bash
git add README.md manifest.json versions.json package.json
git commit -m "docs: README presence section + known limitations; bump version to 1.1.0"
```

---

### Task 11：GUI 活体验证（设计 §13.3 清单）

**Files:**
- Create: `docs/superpowers/notes/2026-12-02-presence-gui-verification.md`（结果记录）
- 仓库外: 重建 `/tmp/at-gui/cdp.mjs`（phase2 简报 §4.6 配方）

**Interfaces:**
- Consumes: 全部前序任务产物；两个 Obsidian 窗口（主 vault + dev-vault = 两个 personId、同一 localStorage origin = 同 deviceSuffix，恰好验证 slotId 唯一）
- Produces: 验收标准 4 的证据记录；触发 Web Worker 预案的判据结论

- [ ] **步骤 1：环境准备**

worktree `npm run build`；dev-vault 符号链接指向 worktree：`rm dev-vault/.obsidian/plugins/apple-timer && ln -s <worktree绝对路径> dev-vault/.obsidian/plugins/apple-timer`；主 vault 的 `.obsidian/plugins/apple-timer/` 先备份原三件套再覆盖为 worktree 构建产物（main.js/manifest.json/styles.css）；起真实 relay：`RELAY_TOKEN=gui-token RELAY_LOG=1 node relay/apple-presence-relay.mjs`（RELAY_LOG 供轮询连续性取证）；**征得用户同意后** `pkill -TERM -x Obsidian`（注意先补 `~/Library/Application Support/obsidian/obsidian.json` 的 `"open":true`，见 §4.6 坑位）→ `open -a Obsidian --args --remote-debugging-port=9222` 双窗口打开两 vault

- [ ] **步骤 2：两 vault 均配置 presence**

CDP 在各自窗口 evaluate 写入 settings（或手动 UI）：`enablePresence:true`、relayUrl `http://127.0.0.1:8787`、roomToken `gui-token`、presenceName 分别 `vault-A`/`vault-B`、broadcast/watch 均 true。重载插件使配置生效

- [ ] **步骤 3：清单逐项验证并截图/记录**

1. **互见 + slotId 唯一**：两窗口面板各见对方一张卡；CDP 读 relay 侧（evaluate GET room）确认两槽位 `id` 不同且 personId 段不同、deviceSuffix 段相同（同机 localStorage 共享）——两卡并存不互踩
2. **状态翻转秒级到达**：A 窗口 start focus → ≤4s 内 B 窗口卡变 Focus 红点 + 倒计时走动（截图时间戳对照）
3. **杀 relay → stale 灰显与恢复**：kill relay 进程 → ≥15s 后 B 卡灰显 + `last seen Xm ago`；重启 relay → ≤2 个轮询周期内恢复点亮
4. **title 逐对 opt-in**：A 设置里对 B 勾 `Share my title with them` 且 A 有 focus 标题 → B 卡出现 title 行；取消勾选 → ≤1 轮询周期内消失；反向不勾时 B 永远看不到 A 的 title
5. **双开关矩阵四组合**：broadcast×watch ∈ {T,F}²——F/T：A 不出现在 B 面板、B 出现在 A 面板；T/F 反之；F/F 双向不可见；期间 relay.log 佐证（F broadcast 侧无 POST）
6. **桌面最小化 10 分钟轮询连续性**：dev-vault 窗口最小化 10 分钟，relay.log 该窗口 POST 时间戳间隔应 ≤ ~2×poll；出现大间隔（Chromium 后台节流）→ **触发设计 §9.4 Web Worker 预案**：新增任务把 client 的 clock.setTimer 换 Worker 内计时（worker 文件内联 Blob URL 或 esbuild 二级入口，实现时按约束 1 选纯 Web API 方案），重跑本项
7. **（可选，用户配合）移动真机**：同一 vault Mac + iPhone 双设备 → 第三方视角一人一卡合并（activeDeviceCount 提示 `2 devices`）

- [ ] **步骤 4：结果落盘、环境还原**

结果（每项 PASS/FAIL + 证据）写 `docs/superpowers/notes/2026-12-02-presence-gui-verification.md` 并提交；杀 relay；dev-vault 符号链接**暂不还原**（任务 12 还要用）；**提醒用户以普通方式重启 Obsidian 关闭调试端口**

---

### Task 12：反目标自证 + 回归 + 合并入 main + 销单

**Files:**
- Modify: `~/.claude/followups/obsidian-apple-timer.md`（仓库外，销单）
- 其余为验证与合并操作

**Interfaces:**
- Consumes: 全部前序任务
- Produces: 验收标准 1/5/6/7 的证据；本地 main 上的完整二期

- [ ] **步骤 1：反目标 1——主开关关闭零网络包零定时器**

dev-vault 设置 `enablePresence:false`（其余不动），relay 带 `RELAY_LOG=1` 重启；CDP 驱动开一个 focus 并跑 ≥2 分钟（含 start/pause 事件）：relay.log **零新增请求行**；面板 DOM `document.querySelector('.at-peers')` 不存在或带 `at-hidden`（零 UI 痕迹）；机制佐证：`enablePresence=false` 路径上 `PresenceClient` 构造与 `start()` 均不发生（main.ts 代码走查记录一句）

- [ ] **步骤 2：反目标 2——relay 零磁盘写入**

`mkdir /tmp/relay-rundir && cd /tmp/relay-rundir && RELAY_TOKEN=t RELAY_LOG=1 node <worktree>/relay/apple-presence-relay.mjs &`；发若干 GET/POST（含 404/413/400 路径）；kill 后 `ls -laR /tmp/relay-rundir` → 除 `.`/`..` 空无一物；同时确认 relay 源码零 `node:fs` import

- [ ] **步骤 3：全量回归（验收 1/6）**

worktree 内：`npm test`（179 v1 用例零改动全绿 + 新增全绿，记录总用例数）、`npm run lint`（0 error）、`npm run build`（tsc + bundle 成功）；`git diff main -- tests/recordFormat.test.ts src/timer/engine.ts src/records/` → **空 diff**（记录格式与引擎零改动自证）；`grep -rin pomodoro src/ relay/` → 零命中；产物检查：`grep -c "node:" main.js` → 0（bundle 不含 Node 模块引用），`ls dist 2>/dev/null`、release 工件概念核对——relay/ 不在 bundle 入口链上（esbuild entryPoints 仅 src/main.ts）

- [ ] **步骤 4：合并入 main（用户级约定顺序，永不 push）**

主仓库工作目录执行：`git pull origin main` → `git merge <分支名>` → 冲突当场解决 → 主目录 `npm test && npm run lint && npm run build` 复验 → dev-vault 符号链接还原指回主仓库根（`rm dev-vault/.obsidian/plugins/apple-timer && ln -s <主仓库绝对路径> dev-vault/.obsidian/plugins/apple-timer`）→ 主 vault 三件套用合并后 main 的构建产物覆盖（任务 11 的备份可删）→ ExitWorktree（remove）

- [ ] **步骤 5：登记簿销单**

`~/.claude/followups/obsidian-apple-timer.md` 中 `[handed-off(implement-presence-phase2)]` 条目改 `[done]`（顶格标题行仅改状态标记）；其余 4 条 [open] 债务与本任务无关，**不动**

- [ ] **步骤 6：向用户汇报**

结果清单：冒烟/单测/集成/GUI 各项证据位置、新增用例总数、合并 commit、未 push 状态、遗留事项（如任务 11 第 7 项移动双设备未测则注明）

---

## Self-Review 记录（writing-plans 自查，执行者可跳过）

1. **Spec 覆盖**：§8.1 插值→任务 4；§8.2 stale→任务 4/5；§8.3 token/404/配对串→任务 2/3/4/8；§8.4 private 逐对→任务 2/3/4/8/9；§8.5 多人→协议天然（任务 4 members 数组）；§8.6 默认关零包→任务 7/8/12 步骤 1；§8.7 requestUrl/降级 id→任务 1/8；§8.8 事件订阅+防抖→任务 6/8；§9.2 wire→任务 2/4；§9.3 relay→任务 2/3；§9.4 分层与 Worker 预案→任务 4-6/11 步骤 3.6；§9.5 UI→任务 9；§9.6/§10 设置→任务 7/8；§11.4 移动限制→任务 10 步骤 2；§12 README→任务 10；§13.0 冒烟→任务 1；§13.2 集成→任务 3；§13.3 GUI→任务 11；§13.5 回归→各任务步骤 + 任务 12；§15.5.3 版本→任务 10。无缺口
2. **步骤扫描**：每步骤单一动作 + 可核对结果；无 TBD/「适当处理」类空转行
3. **类型一致性**：`ConnectionState`/`DeviceKind` 定义在 protocol.ts，client/peerStore/main 引用；`PresencePanelState` 定义在 peerStore.ts，任务 8 ctx 与任务 9 渲染同名；`SlotEntry` 字段任务 5 定义、任务 8 onRoom 使用一致；`HttpResult.status===0` 语义任务 6 定义、任务 8 适配器遵守
4. **Review Focus**：5 条全部钉到任务（3/6/4/4+6/4），对应测试用例已在各任务步骤 1 列明
5. **比例**：设计文档 356 行，本计划约 500 行——多出部分为精确签名与测试断言值（执行者不可自行决定的部分），无实现体转录
