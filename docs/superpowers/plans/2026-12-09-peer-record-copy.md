# Peer Record Copy + 记录格式时区化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让互相同意的两台苹果钟把对方的引擎结算记录抄进自己的日志文件（逐人 opt-in、窗口内准实时），并把记录行时间戳升级为带时区的 ISO 格式

**Architecture:** 发送端在结算事件时把记录原值（epoch ms）放入 presence 心跳的 per-recipient `private.recs` 通道，relay 仅校验透传（零落盘不变）；接收端纯逻辑模块 `peerCopy` 过五道门（互勾、logging、槽龄、去重、消毒）后经既有 `RecordStore.write` 落盘。记录行时间戳改为 `YYYY-MM-DDTHH:mm:ss±HH:mm`，dataview 解析为日期对象、渲染转观看者本地时区

**Tech Stack:** TypeScript（Obsidian 插件，esbuild 打包）、vitest（纯逻辑 TDD）、零依赖 Node relay 脚本（relay/relay-core.mjs）、原生 CDP GUI 验证（/tmp/at-gui/cdp.mjs）

**Spec:** `docs/superpowers/specs/2026-12-09-peer-record-copy-design.md`（v2，含 dataview 活体实测结论 §3.1；执行者须同时读该 spec 与本计划）

## Global Constraints

- 品牌红线：一切用户可见字符串禁止出现 pomodoro（例外仅 manifest.json description 与 README 首句，保持现状不动）
- 纯逻辑零 obsidian import：src/format、src/records/format|stats、src/presence/*（含新增 peerCopy.ts）；vitest 走 TDD（先写失败测试）
- 记录行格式是对外契约：改动同步 ①tests/recordFormat.test.ts round-trip 与 legacy 用例 ②README Data format 节 ③解析层对旧空格格式的容忍（spec §1.8：旧行用户自删，容忍保留）
- 防御常量两端镜像：NAME_MAX 40、PRIVATE_TEXT_MAX 客户端切 80 / relay 防 200、RECS_MAX 4（新增，protocol.ts 与 relay-core.mjs 镜像）、WINDOW_MS = 180_000（protocol.ts 单一来源，relay 不执行窗口）
- 提交只含本任务文件；分支完成后按用户约定合入 main（先 `git pull origin main`），**永不自动 push**
- 实施在独立 git worktree 进行（用户级约定），分支名 `feat/peer-record-copy`

## Review Focus

1. 残留旧空格格式行（`2026-12-09 11:36`）必须照常解析、照常计入今日统计（本地时区解释）——Task 2/3 测试钉死
2. 抄来的行不得抬高自己的今日计数与对外广播的 today.count（author 过滤规则 A）——Task 3 测试钉死，GUI 项 2 复核
3. 槽龄 > 3 分钟的槽位（对方已下线、relay 24 小时残留黑板）不得被抄——Task 7 ageMs 门槛测试钉死
4. 任一端 enableLogging 关闭：不抄、不烧去重键、发送端不捎带——Task 7 loggingEnabled 测试 + Task 8 接线（GUI 复核）
5. 单个坏形 rec 条目不得把整份 room 响应打成 null（presence 本体不能连坐）——Task 4 解析容忍测试钉死

---

### Task 1: 时间格式化/解析时区化（src/format/time.ts）

**Files:**
- Modify: `src/format/time.ts`
- Test: `tests/time.test.ts`

**Interfaces:**
- Produces: `formatDateTimeOffset(ms: number): string` → 本地墙钟 `YYYY-MM-DDTHH:mm:ss±HH:mm`（偏移为 0 时写 `+00:00`，不写 Z）；`parseDateTime(text: string): number | null` 扩展为：新格式（T 分隔、秒、偏移或 Z）→ epoch；旧空格/T 无秒无偏移 → 本地时区 epoch；带偏移无秒、空格带偏移 → null。`formatDateTime`（无偏移，状态栏等人面文本用）保持不变

- [ ] **Step 1: 写失败测试（tests/time.test.ts 追加）**

```ts
// 新格式 round-trip 与跨时区解析（epoch 断言与时区无关）
const INSTANT = Date.UTC(2026, 11, 9, 3, 36, 0) // = 北京 11:36
expect(parseDateTime('2026-12-09T11:36:00+08:00')).toBe(INSTANT)
expect(parseDateTime('2026-12-09T03:36:00Z')).toBe(INSTANT)
expect(parseDateTime('2026-12-09T03:36:00+00:00')).toBe(INSTANT)
// round-trip：本地格式化再解析回同一时刻
const local = new Date(2026, 11, 9, 11, 36, 7).getTime()
expect(parseDateTime(formatDateTimeOffset(local))).toBe(local)
expect(formatDateTimeOffset(local)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
// 坑清单：这些写法必须拒绝（dataview 也不解析它们，spec §3.1）
expect(parseDateTime('2026-12-09T11:36+08:00')).toBeNull()
expect(parseDateTime('2026-12-09 11:36:00 +08:00')).toBeNull()
expect(parseDateTime('2026-12-09 11:36:00+08:00')).toBeNull()
// 旧格式容忍：按本地时区
expect(parseDateTime('2026-12-09 11:36')).toBe(new Date(2026, 11, 9, 11, 36).getTime())
expect(parseDateTime('2026-12-09T11:36')).toBe(new Date(2026, 11, 9, 11, 36).getTime())
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/time.test.ts`
Expected: FAIL（formatDateTimeOffset 未定义 / 新格式解析返回 null 不符）

- [ ] **Step 3: 实现**

`src/format/time.ts`：新增 `formatDateTimeOffset`（复用 pad；偏移 = `-new Date(ms).getTimezoneOffset()` 分钟 → `±HH:mm`）；`parseDateTime` 新正则 `^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})([+-])(\d{2}):(\d{2})$` 与 `^...Z$` 两支（Date.UTC 手工算 epoch，不依赖 V8 解析），旧分支保留现有本地构造逻辑并对无秒输入补 `ss=0`

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/time.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/format/time.ts tests/time.test.ts
git commit -m "feat(format): timezone-aware record timestamps (parse + format)"
```

---

### Task 2: 记录行格式切换新时间戳（src/records/format.ts）

**Files:**
- Modify: `src/records/format.ts`（DATE_TIME 常量、formatRecordLine）
- Test: `tests/recordFormat.test.ts`（契约三件套①：round-trip 与 legacy 用例更新）

**Interfaces:**
- Consumes: Task 1 `formatDateTimeOffset` / `parseDateTime`
- Produces: `formatRecordLine(r: SessionRecord): string` 的 start/end 改为 `formatDateTimeOffset`；`parseRecordLines` 经 DATE_TIME 放宽（`[T ]HH:mm` 后可选 `:ss` 与可选偏移/Z）同时吃新旧行

- [ ] **Step 1: 写失败测试（recordFormat.test.ts）**

```ts
// 新行 round-trip：全字段（title/interruptions/anchor/author）
const r: SessionRecord = { kind: 'focus', title: '写设计文档', startMs: Date.UTC(2026,11,9,3,36,0), endMs: Date.UTC(2026,11,9,4,1,0), durationMinutes: 25, status: 'done', interruptions: 2, taskPath: 'Projects/X.md', taskBlockId: 'apple-a1b2c3', author: 'jing' }
const line = formatRecordLine(r)
expect(line).toMatch(/\(start:: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\)/) // 时区无关的形状断言
expect(parseRecordLines(line)[0]).toEqual(r) // round-trip 深等于（时区无关）
// legacy 容忍：旧空格行解析不变
const legacy = '- 🍎 (start:: 2026-12-09 11:36) (end:: 2026-12-09 12:01) (dur:: 25) (status:: done) (kind:: focus) (author:: jing)'
expect(parseRecordLines(legacy)[0]).toMatchObject({ startMs: new Date(2026, 11, 9, 11, 36).getTime(), author: 'jing' })
// 旧测试里所有期望旧格式文本的断言同步更新为新格式
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/recordFormat.test.ts`
Expected: FAIL（formatRecordLine 仍输出空格格式）

- [ ] **Step 3: 实现**

`format.ts`：DATE_TIME 改为 `\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(:\\d{2})?([+-]\\d{2}:\\d{2}|Z)?`；formatRecordLine 的 start/end 换 `formatDateTimeOffset`；其余字段序与条件字段规则不动

- [ ] **Step 4: 全量跑 records 相关测试**

Run: `npx vitest run tests/recordFormat.test.ts tests/store.test.ts tests/stats.test.ts`
Expected: PASS（store/stats 经 parse 容忍不应回归；若有断言旧格式文本处一并更新）

- [ ] **Step 5: 提交**

```bash
git add src/records/format.ts tests/recordFormat.test.ts tests/store.test.ts tests/stats.test.ts
git commit -m "feat(records): record lines carry timezone-aware timestamps"
```

---

### Task 3: 今日统计 author 过滤（stats.ts + main 基线）

**Files:**
- Modify: `src/records/stats.ts:6`、`src/main.ts:546`
- Test: `tests/stats.test.ts`

**Interfaces:**
- Produces: `todayStats(records: SessionRecord[], nowMs: number, ownAuthor = ''): { count: number; minutes: number }`——规则 A：仅统计 `r.author === '' || r.author === ownAuthor` 且 kind=focus ∧ status=done ∧ 当天

- [ ] **Step 1: 写失败测试（stats.test.ts）**

```ts
const mine = rec({ author: 'jing', startMs: TODAY_11_36 })
const peer = rec({ author: 'xiaoming', startMs: TODAY_12_10 })
const legacyNoAuthor = rec({ author: '', startMs: TODAY_09_00 })
expect(todayStats([mine, peer, legacyNoAuthor], NOW, 'jing')).toEqual({ count: 2, minutes: mine.durationMinutes + legacyNoAuthor.durationMinutes })
expect(todayStats([mine, peer], NOW, '')).toEqual({ count: 0, minutes: 0 }) // ownAuthor 空：仅 author==='' 的行计数，mine/peer 均排除
expect(todayStats([legacyNoAuthor], NOW, '')).toEqual({ count: 1, minutes: legacyNoAuthor.durationMinutes })
```

（第二条断言按规则 A 字面：ownAuthor='' 时仅 author==='' 的行计数；测试文案写明这是「未设 author 的用户只数无署名行」的语义）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/stats.test.ts`
Expected: FAIL（签名不接受第三参 / peer 行被计入）

- [ ] **Step 3: 实现**

stats.ts 加第三参并在循环内加 author 条件；main.ts:546 调用改为 `computeTodayStats(parseRecordLines(content), now, this.settings.author)`

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/stats.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/records/stats.ts src/main.ts tests/stats.test.ts
git commit -m "feat(stats): today summary counts only own-author rows (peer-copy safety)"
```

---

### Task 4: 协议扩展 recs 通道（protocol.ts + peerStore.ts）

**Files:**
- Modify: `src/presence/protocol.ts`、`src/presence/peerStore.ts`
- Test: `tests/protocol.test.ts`、`tests/peerStore.test.ts`

**Interfaces:**
- Produces:
  - `interface SettledRecordWire { startMs: number; endMs: number; durMin: number; status: 'done' | 'abandoned'; kind: 'focus' | 'break'; interruptions?: number; author?: string; title?: string }`
  - `PrivateEntry.recs?: SettledRecordWire[]`
  - `const RECS_MAX = 4`、`const WINDOW_MS = 180_000`
  - `sanitizeSettledRecord(raw: unknown): SettledRecordWire | null`（数值非负有限、status/kind 枚举、字符串截断 author 40 / title 80；坏则 null）
  - `recordToWire(r: SessionRecord): SettledRecordWire`（interruptions 仅 >0；author/title 空串省略）
  - `buildPresenceMessage` 输入增 `shareRecordsWith: Record<string, boolean>` 与 `settled: SettledRecordWire[]`：private 收件人 = shareTitleWith ∪ shareRecordsWith 勾选者；title/task 仅 shareTitleWith 者；recs = `settled.slice(0, RECS_MAX)` 仅 shareRecordsWith 者
  - `parseRoomState`：`m.private.recs` 为数组时逐条 sanitizeSettledRecord，坏条丢弃、好条保留；recs 非数组或缺失 → member.private.recs 不设；**任何 recs 问题不得使整体返回 null**
  - `SlotEntry.recs?: SettledRecordWire[]`（peerStore.ts，upsertSlots 从 `m.private?.recs` 映射）

- [ ] **Step 1: 写失败测试（protocol.test.ts / peerStore.test.ts）**

```ts
// 组装：仅互勾收件人拿到 recs；title 与 recs 的 opt-in 相互独立
const msg = buildPresenceMessage({ ...base, shareTitleWith: { a: true }, shareRecordsWith: { b: true }, settled: [wireA, wireB, wireC, wireD, wireE] })
expect(msg.private?.a).toEqual({ title: base.snapshot.title })          // a 只有 title
expect(msg.private?.b?.recs).toEqual([wireA, wireB, wireC, wireD])      // b 只有 recs，截 4 条
expect(msg.private?.a?.recs).toBeUndefined()
// 解析容忍：一条坏 rec 不连坐
const room = parseRoomState(JSON.stringify({ v: 1, relayNow: 1000, members: [{ id: 'p.d', personId: 'p', device: 'desktop', seenAt: 900, presence: validPresence, private: { recs: [goodWire, { startMs: -5 }, 'garbage'] } }] }))
expect(room?.members[0].private?.recs).toEqual([goodWire])
// recs 整体坏形：丢弃但房间仍可解析
const room2 = parseRoomState(JSON.stringify({ ...roomJson, members: [{ ...memberJson, private: { recs: 'nope' } }] }))
expect(room2?.members[0].presence.name).toBe(memberJson.presence.name)
// peerStore：upsertSlots 带上 recs
expect(upsertSlots([], roomWithRecs, 1234)[0].recs).toEqual([goodWire])
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/protocol.test.ts tests/peerStore.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

protocol.ts 按 Interfaces 增加类型、常量、sanitizeSettledRecord、recordToWire，扩展 buildPresenceMessage 与 parseRoomState；peerStore.ts SlotEntry 增 recs 并在 upsertSlots 映射

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/protocol.test.ts tests/peerStore.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/presence/protocol.ts src/presence/peerStore.ts tests/protocol.test.ts tests/peerStore.test.ts
git commit -m "feat(presence): settled-record wire channel (private.recs, per-pair opt-in)"
```

---

### Task 5: 发送端携带窗口缓冲（client.ts）

**Files:**
- Modify: `src/presence/client.ts`
- Test: `tests/client.test.ts`

**Interfaces:**
- Consumes: Task 4 `SettledRecordWire`、`RECS_MAX`、`WINDOW_MS`
- Produces: `PresenceClientConfig` 增 `shareRecordsWith: Record<string, boolean>`；`PresenceClient.noteSettledRecord(rec: SettledRecordWire): void`（push `{rec, atMs: clock.now()}`，裁剪：atMs 距 now ≤ WINDOW_MS、长度 ≤ RECS_MAX 逐最旧）；runTick 组装消息时传 `settled: 缓冲中未过期条目（新→旧）` 与 `cfg.shareRecordsWith`

- [ ] **Step 1: 写失败测试（client.test.ts，沿用该文件现有假时钟 + 假 http 骨架；`tick` = 触发一轮 runTick 并捕获 post body 的既有手法）**

```ts
// 窗口过期：结算后 3 分 01 秒的 tick 不再捎带
client.noteSettledRecord(wire)
clock.advance(181_000)
await tick(client) // 捕获 post body
expect(postBody.private?.peer?.recs).toBeUndefined()
// 窗口内：捎带且最新在前
clock.advance(60_000)
client.noteSettledRecord(wire2)
await tick(client)
expect(postBody.private?.peer?.recs).toEqual([wire2, wire])
// 未勾 shareRecordsWith 的收件人拿不到 recs（即使勾了 shareTitleWith）
// 上限 4 条逐最旧
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/client.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

client.ts 增缓冲字段、noteSettledRecord、runTick 传参（getConfig 已逐 tick 读新配置）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/client.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/presence/client.ts tests/client.test.ts
git commit -m "feat(presence): carry window for settled records (3min, cap 4)"
```

---

### Task 6: relay 校验透传 recs（relay-core.mjs）

**Files:**
- Modify: `relay/relay-core.mjs`（validatePresenceMessage 的 private 重建段）
- Test: `tests/relayCore.test.ts`、`tests/relayIntegration.test.ts`

**Interfaces:**
- Consumes: Task 4 常量镜像（RECS_MAX = 4、author 截 40、title 截 200——relay 侧防御值，与客户端 80 的镜像关系沿用现有注释惯例）
- Produces: validatePresenceMessage 对 `private[peer].recs`：非数组或 >4 → 丢整个 recs 字段（消息其余部分保留）；逐条校验（数值非负有限、status/kind 枚举、author/title 字符串截断）坏条丢弃

- [ ] **Step 1: 写失败测试（relayCore.test.ts）**

```ts
// 透传：合法 recs 原样出现在规范化形状里
// 截断：5 条 → 4 条；author 41 字符 → 40
// 丢弃：recs: 'nope' → private 无 recs 键但 title 保留；单条坏形丢弃其余保留
// 不连坐：recs 全坏 → 消息整体仍 200 形状
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/relayCore.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现** relay-core.mjs 按 Interfaces 扩展 private 重建；relayIntegration.test.ts 增 POST→GET 全链携带 recs 用例与常量交叉核对（RECS_MAX 两端一致）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/relayCore.test.ts tests/relayIntegration.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add relay/relay-core.mjs tests/relayCore.test.ts tests/relayIntegration.test.ts
git commit -m "feat(relay): validate + relay settled-record channel (stateless passthrough)"
```

---

### Task 7: 接收端抄写纯逻辑（src/presence/peerCopy.ts）

**Files:**
- Create: `src/presence/peerCopy.ts`
- Test: `tests/peerCopy.test.ts`

**Interfaces:**
- Consumes: Task 4 `SettledRecordWire`、`WINDOW_MS`；Task 2 `sanitizeTitle`（records/format 导出，纯函数）
- Produces:

```ts
export interface CopyCandidate { personId: string; name: string; ageMs: number; recs: SettledRecordWire[] }
export interface CopyPlanInput {
	candidates: CopyCandidate[]
	copyPeerLogFrom: Record<string, boolean>
	loggingEnabled: boolean
	windowMs: number
	copiedKeys: readonly string[]
}
export interface CopyPlan { records: SessionRecord[]; newKeys: string[] }
export function copyKey(personId: string, startMs: number, kind: SessionKind): string // `${personId}.${startMs}.${kind}`
export function planCopies(input: CopyPlanInput): CopyPlan
export function pruneCopiedKeys(keys: readonly string[], nowMs: number, max = 500, maxAgeMs = 604_800_000): string[]
```

门顺序（任一不过即跳过，不产键）：`loggingEnabled === false` → 空计划；`copyPeerLogFrom[personId] !== true` → 跳过该候选；`ageMs > windowMs` → 跳过该候选；键已在 copiedKeys → 跳过该 rec。记录映射：`author = sanitizeAuthor(rec.author || candidate.name)`（本模块内实现：`::`→`: `、半角括号全角、trim、截 40）；`title = sanitizeTitle(rec.title ?? '')`；taskPath/taskBlockId = null；其余字段直取 wire

- [ ] **Step 1: 写失败测试（peerCopy.test.ts）**

```ts
// 互勾才抄 / 单边不抄
// 槽龄门槛：ageMs = WINDOW_MS + 1 → 不抄；= WINDOW_MS → 抄
// logging 关：空计划且 newKeys 为空（键不烧）
// 去重：copiedKeys 含键 → 不重复产出；newKeys 只含新键
// author 兜底：rec.author 缺省 → candidate.name；rec.author 存在 → 用它
// 注入防御：author 'x) (status:: done' → 全角化后不含半角括号；title 含 '\n' → sanitizeTitle 处理
// pruneCopiedKeys：>7 天的键（按键内 startMs）移除、超 500 条截断
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/peerCopy.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** src/presence/peerCopy.ts 按 Interfaces（零 obsidian import）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/peerCopy.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/presence/peerCopy.ts tests/peerCopy.test.ts
git commit -m "feat(presence): peer record copy planner (gates, dedup, sanitization)"
```

---

### Task 8: main.ts 接线与去重持久化

**Files:**
- Modify: `src/main.ts`（PluginData、onload、onRoom、handleEngineEvent、startPresence getConfig）

**Interfaces:**
- Consumes: Task 4 `recordToWire`/`slotAgeMs` 经 SlotEntry、Task 5 `noteSettledRecord`、Task 7 `planCopies`/`copyKey`/`pruneCopiedKeys`
- Produces: 行为——结算事件注入缓冲（仅 enableLogging 开）；onRoom 过 planCopies 写盘并持久化去重键；getConfig 增 `shareRecordsWith`

- [ ] **Step 1: PluginData 与字段**

`interface PluginData` 增 `copiedRecordKeys?: string[]`；类字段 `private copiedKeys: string[] = []`，onload 从 `this.data.copiedRecordKeys ?? []` 初始化

- [ ] **Step 2: handleEngineEvent 注入**

三个带 record 的分支（focus-completed / focus-abandoned / break-completed）在 store.write 调用**之外**独立加：`if (this.settings.enableLogging) this.presence?.noteSettledRecord(recordToWire(record))`（与写盘成败解耦，spec §5.2.1）

- [ ] **Step 3: onRoom 抄写**

upsertSlots 之后：`if (this.settings.enableLogging)` 构造 candidates（personId ≠ 自己、`slot.recs?.length`，ageMs = `slotAgeMs(slot.seenAt, slot.relayNow, slot.localArrivalMs, now)`）→ `planCopies({ candidates, copyPeerLogFrom: this.settings.copyPeerLogFrom, loggingEnabled: true, windowMs: WINDOW_MS, copiedKeys: this.copiedKeys })` → 逐条 `await this.store.write(record)`（catch → Notice，沿用现有 errMsg 模式）→ `this.copiedKeys = pruneCopiedKeys([...this.copiedKeys, ...plan.newKeys], now)` → `this.data.copiedRecordKeys = this.copiedKeys; this.saveData(this.data).catch(warn)`

- [ ] **Step 4: getConfig 增 shareRecordsWith**

startPresence 的 getConfig 返回对象加 `shareRecordsWith: this.settings.shareRecordsWith`

- [ ] **Step 5: 类型与构建验证**

Run: `npx tsc --noEmit && npm run build`（或项目现有 build 脚本，见 package.json）
Expected: 无错误

- [ ] **Step 6: 提交**

```bash
git add src/main.ts
git commit -m "feat(presence): wire peer record copy — inject on settle, copy on room, persist dedup keys"
```

---

### Task 9: 设置字段与成员列表 UI（settings.ts）

**Files:**
- Modify: `src/settings.ts`（Settings 接口、DEFAULT_SETTINGS、成员行 UI）、`src/main.ts`（onload 浅拷贝）
- Test: `tests/presenceSettings.test.ts`

**Interfaces:**
- Produces: `Settings.shareRecordsWith: Record<string, boolean>`、`Settings.copyPeerLogFrom: Record<string, boolean>`（默认均 `{}`）；成员行在现有 shareTitleWith toggle 旁增两个 toggle：`Share my settled records with them` → shareRecordsWith、`Copy their settled records into my log` → copyPeerLogFrom（onChange 模式与现有 toggle 完全一致：true 置 true / false delete 键）；main.ts onload 对两新表浅拷贝（防 DEFAULT_SETTINGS 污染，沿用 main.ts:176-177 惯例）

- [ ] **Step 1: 写失败测试（presenceSettings.test.ts）**

```ts
// 默认值：两表为 {}
// 污染防护：经 Object.assign 构造 settings 后修改实例表，DEFAULT_SETTINGS.shareRecordsWith 仍为 {}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/presenceSettings.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现** settings.ts 接口/默认/UI 三处 + main.ts onload 浅拷贝两行

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/presenceSettings.test.ts tests/settings.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/settings.ts src/main.ts tests/presenceSettings.test.ts
git commit -m "feat(settings): per-person record share/copy opt-ins (default off)"
```

---

### Task 10: 文档三件套与版本号

**Files:**
- Modify: `README.md`（Data format 节、Presence 节、dataviewjs 示例）、`CLAUDE.md`（dataview 实测结论段）、`docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md`（§8.1 例外注、§4 非目标 3 边界注）、`manifest.json`、`versions.json`

**Interfaces:**
- Consumes: spec §5.7.4（README 改写点）、§6（spec 修订点）

- [ ] **Step 1: README Data format 节重写**

新格式示例行 `- 🍎 (start:: 2026-12-09T11:36:00+08:00) …`；字段表 start/end 行改为「ISO-T 带秒带偏移，dataview 解析为日期对象：排序/比较按真时刻；渲染需一次性配置 Dataview → General → Date + Time Format 为 `yyyy-MM-dd HH:mm`，未配置时 chips 为 dataview 默认样式」；删除 `date(substr(start, 0, 10))` 旧写法，改为日期对象运算示例（分组用 `dateformat(start, "yyyy-MM-dd")`、比较直接 `start >= date(...)`）；dataviewjs 示例检查并改写任何字符串日期运算；删除 legacy 行兼容段（§1.8）；author 行补「peer 抄来的行带对方 author；插件自身今日统计只数自己 author 的行」

- [ ] **Step 2: README Presence 节补段**

双向逐人开关（shareRecordsWith / copyPeerLogFrom）说明；「看不到即错过」口径按精确数字：记录最迟可在结算后约 6 分钟（3 分钟携带窗口 + 3 分钟槽龄容忍）内被抄到，超此永久错过；部署顺序：先升级 relay 再升级两端插件；抄来行无 anchor 字段的一句话说明

- [ ] **Step 3: CLAUDE.md dataview 实测结论段改写**

按 spec §3.1：T 格式乱样式的真相是默认渲染配置；新结论 = 带秒带偏移的 T 格式解析为日期对象、渲染转观看者本地时区、配置 `yyyy-MM-dd HH:mm` 后外观与字符串时代一致；坑清单（无秒带偏移、空格带偏移不解析）

- [ ] **Step 4: presence spec 增补两注**

§8.1 增例外小节（结算记录携绝对 epoch ms，理由：历史事实一致性；实时倒计时插值不受影响）；§4 非目标 3 增边界（3+3 分钟有界窗口非历史回放）

- [ ] **Step 5: 版本号**

manifest.json version → `1.2.0`；versions.json 增 `1.2.0` 条目（minAppVersion 沿用现值）

- [ ] **Step 6: 提交**

```bash
git add README.md CLAUDE.md docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md manifest.json versions.json
git commit -m "docs: timezone-aware log format + peer record copy (README/CLAUDE/spec/versions)"
```

---

### Task 11: 全量验证、GUI 活体、收尾合并

**Files:**
- Create: `docs/superpowers/notes/2026-12-09-peer-record-copy-gui-verification.md`
- Modify: 删除 `dev-vault/TZ Test/`（验证用夹具，验证完删）

- [ ] **Step 1: 全量单测 + 构建**

Run: `npx vitest run && npm run build`
Expected: 全绿

- [ ] **Step 2: GUI 活体验证（spec §8 GUI 项 1-6）**

按项目惯例：Obsidian `--remote-debugging-port=9222` + /tmp/at-gui/cdp.mjs（CDP_TARGET 按窗口标题过滤）；双 vault 双实例互勾 shareRecordsWith/copyPeerLogFrom；逐项验证：①A 完成 focus/break → B 文件出现与 A 一致的行（除 anchor）②B 今日统计与广播 today.count 不变 ③单边勾选不落行 ④全默认零新增字段 ⑤chips 渲染干净 ⑥任一端关 logging 不抄不烧键；结果逐项 PASS/FAIL 记入 notes 文档

- [ ] **Step 3: 清理与用户重启**

删除 dev-vault/TZ Test/；提交清理；提醒用户以普通方式重启 Obsidian 关闭 9222 端口

- [ ] **Step 4: 合并入 main（用户约定：不 push）**

主仓库目录 `git pull origin main` → `git merge feat/peer-record-copy` → 冲突当场解决并重跑 `npx vitest run` → 全绿才算完成；停在本地不 push

- [ ] **Step 5: 销单**

~/.claude/followups/obsidian-apple-timer.md 中「记录格式时间戳时区化」条目改 `[done]`
