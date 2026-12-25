# Presence 踢人模型 B（去封禁）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task（用户已确立本会话原生执行）. Steps use checkbox (`- [x]`) syntax.

**Goal:** 踢人从模型 A（吊销席位＋封禁身份）改为模型 B（只吊销席位）：房主重新 Copy 一条新邀请即可让被踢者回房；删除全部封禁基础设施与 Allow again UI；Rebuild room 保留为「彻底赶走」手段。

**Architecture:** relay 侧 SeatRegistry/seat-store/HTTP 壳整体移除 bans；插件侧 main.ts/settings.ts 移除 unban 与封禁行；client.ts 与 roomActions.ts 的 `banned` 防御性处理**保留不动**（checkInviteSeat 矩阵、clientSeats 测试零改动）。旧名册文件里的 `bans` 字段加载时忽略、下次落盘自然消失。

**Tech Stack:** Node node:crypto/node:http（relay 零 npm 依赖）、TypeScript + vitest（obsidian 由 tests/obsidian-stub.ts 顶替）、桌面 CDP 活体。

**Spec:** docs/superpowers/specs/2026-12-24-presence-room-ux-design.md（§6.4/§6.5 模型 A 封禁设计被本单覆盖，Task 5 加修订注记）；交接简报 /tmp/handoff-presence-kick-model-b-20261224.md

## Global Constraints

- 用户可见字符串禁止 pomodoro（品牌规则，本仓库最高优先）；新文案英文
- 中文文档全角标点；段末不落句号；三语 README（README.md/README-CN.md/README-JP.md）＋ relay/README.md 同步；链接一律绝对 URL
- relay 零 npm 依赖；纯逻辑零 obsidian import；vitest TDD
- 记录行格式、legacy 测试断言（clientSeats/presenceWiring/relayCore 等）不动
- 永不 push、不发版；收尾合入 main 后本地验证 npm test && npm run build
- 工作区其他会话的改动禁止删除/回滚/覆盖

## Review Focus

1. 被踢者拿**新邀请**（全新席位）POST/GET 必须成功——模型 B 的核心承诺（Task 3 集成＋Task 6 活体）
2. 被踢者拿**旧吊销邀请** Join → 单条「邀请已失效」通知、不应用配置（presenceWiring 矩阵保留＋Task 6 活体）
3. 用户服务器上已有**带 bans 的旧名册文件**（模型 A 活体遗留）→ 加载不崩、bans 被忽略、席位吊销状态保留（Task 2 legacy 测试）
4. **Rebuild 仍吊销全部席位**且文案不再提「ban list kept」；rebuild 后房主新席位可用（Task 3 保留用例＋Task 4 文案）
5. 踢人后**未绑定席位仍可注册/旁听**（已披露残余）→ 名册未绑定席位行可吊销（Task 1 GET 注册用例＋Task 4 行渲染保留）
6. admin/unban 已删 → 空 404；admin/seats 响应无 bans 键（Task 3）

---

### Task 1: relay-core SeatRegistry 改模型 B

**Files:**
- Modify: `relay/relay-core.mjs:55-158`（SeatRegistry 类及其注释）
- Test: `tests/relaySeats.test.ts`

**Interfaces:**
- Produces: `SeatRegistry` 构造器接受 `store = { load(): {seats}, save(state) }`（bans 字段若存在则忽略）；`kick(personId)` 只吊销；`list(): {seats: Array<{seatId, personId, revoked, lastSeen}>}`（无 bans 键）；`authorize` 返回 `{ok:false, status:403, error?:'revoked'}`（不再产 'banned'）；`banPersonId`/`unbanPersonId`/`this.bans` 删除
- Consumes: 无（memStore 在测试内定义）

- [x] **Step 1: 改写 tests/relaySeats.test.ts 为模型 B 断言（先红）**

改动清单（其余用例零改动）：
1. `interface SeatState { seats: SeatRecord[] }`；memStore 默认 `{ seats: [] }`
2. 删 `'binding a banned personId → 403 banned'` 用例
3. describe 改名 `'SeatRegistry kick (model B: revoke only, no ban)'`：
   - `'kick revokes all seats bound to personId; idempotent'`：保留原吊销/幂等/403 revoked 断言，删 `store.current().bans` 断言
   - 新增 `'kick does not ban: a fresh owner-signed seat binds the same personId again'`：

```ts
const reg = new SeatRegistry(memStore())
reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'alice')
reg.kick('alice')
const s3 = { seatId: 'eeee1111eeee1111', seatSecret: 'c2VjcmV0Mw' }
expect(reg.authorize({ ...s3, ticket: makeTicket(s3.seatId, s3.seatSecret, NOW) }, OWNER, NOW + 1, 'alice'))
  .toEqual({ ok: true, seatId: s3.seatId })
```

   - 删 `'unban allows a fresh seat to bind again'` 用例
   - `'list returns seats with lastSeen, no bans key'`：`expect((l as any).bans).toBeUndefined()`，seats 断言保留（删 banPersonId('bob') 行）
   - `'loads persisted seats on construction; a legacy bans field is ignored'`：store 用 `{ load: () => ({ seats: [合法 alice 记录], bans: ['alice'] }), save: vi.fn() }`，断言 alice 已知席位 authorize ok（bans 不生效）
4. persistence-failure 用例的 store.load 改 `() => ({ seats: [] })`

- [x] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/relaySeats.test.ts`
Expected: FAIL（kick 后新席位被 banned 挡、list 含 bans、banPersonId 仍存在等）

- [x] **Step 3: 实现 relay-core.mjs 模型 B**

1. 类注释：store 接口改 `{ load(): {seats}, save(state) }`；save 时机注释改「registration / revocation / personId binding」；补一句 model B（2026-12-24 用户拍板）：kick 只吊销、不封禁，新邀请即回
2. 构造器删 `this.bans` 与 bans 加载循环（`state.bans` 若存在直接忽略）
3. `_persist()` 改 `this.store.save({ seats: [...this.seats.values()] })`
4. `authorize`：删两处 `this.bans.has(personId)` 检查（已知席位绑定处、TOFU 注册处）；JSDoc 返回类型改 `error?:'revoked'`；TOFU 注释删「only a holder of a valid invite then discovers a ban」句
5. 删 `banPersonId`/`unbanPersonId` 方法
6. `kick(personId)`：只保留吊销循环＋一次 `_persist()`（注释改「kick = revoke every seat bound to this identity (model B: no ban — a fresh owner-signed invite lets them return)」）
7. `list()` 返回 `{ seats: [...] }`（删 bans 键）

- [x] **Step 4: 跑测试确认绿**

Run: `npx vitest run tests/relaySeats.test.ts`
Expected: PASS 全绿

- [x] **Step 5: Commit**

```bash
git add relay/relay-core.mjs tests/relaySeats.test.ts
git commit -m "feat(relay): kick model B — revoke seats only, remove ban infrastructure from SeatRegistry"
```

---

### Task 2: seat-store 名册文件去 bans（兼容旧文件）

**Files:**
- Modify: `relay/seat-store.mjs`
- Test: `tests/relaySeatStore.test.ts`

**Interfaces:**
- Produces: `fileSeatStore(path)` 的 `load(): {seats}`、`save({seats})`；旧文件 `{seats, bans}` 加载时忽略 bans；落盘只写 `{seats}`
- Consumes: Task 1 的 SeatRegistry 以 `{seats}` 调 save（ already 兼容）

- [x] **Step 1: 改写 tests/relaySeatStore.test.ts（先红）**

1. `'save → load round-trips seats'`：`store.save({ seats: [seat] })` → `expect(store.load()).toEqual({ seats: [seat] })`
2. 新增 `'legacy file with a bans field loads seats and drops bans on next save'`：

```ts
const path = tmpFile()
writeFileSync(path, JSON.stringify({ seats: [seat], bans: ['bob'] }))
const store = fileSeatStore(path)
expect(store.load()).toEqual({ seats: [seat] })
store.save(store.load())
expect(JSON.parse(readFileSync(path, 'utf8')).bans).toBeUndefined()
```

3. missing/corrupt/bad-element 用例期望改 `{ seats: [] }`；bad-element 输入串去掉 bans 键（`'{"seats":[null]}'` 等）
4. atomic/redline/dirs 用例的 save 参数去掉 bans
5. 新增 `'file without a bans key is valid (new format)'`：`writeFileSync(path, '{"seats":[]}')` → load `{seats: []}` 且 console.warn 未被调用

- [x] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/relaySeatStore.test.ts`
Expected: FAIL（load 返回含 bans、无 bans 键被判 corrupt 等）

- [x] **Step 3: 实现 seat-store.mjs**

1. `EMPTY` 改 `{ seats: [] }`；所有 return 点同步
2. shape 校验只要求 `Array.isArray(raw.seats)`（删 `raw.bans` 要求）；注释写明「legacy model-A files may carry a bans array — ignored (model B has no bans)」
3. load 返回 `{ seats: raw.seats.map(cleanSeat) }`
4. save 的 clean 只含 seats；头注释 content redline 删 ban list 字样

- [x] **Step 4: 跑测试确认绿＋全量回归**

Run: `npx vitest run tests/relaySeatStore.test.ts tests/relaySeats.test.ts`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add relay/seat-store.mjs tests/relaySeatStore.test.ts
git commit -m "feat(relay): seat roster file drops bans; legacy model-A files load with bans ignored"
```

---

### Task 3: HTTP 壳删 unban 端点＋集成测试改模型 B

**Files:**
- Modify: `relay/apple-presence-relay.mjs:24-27,94-109,197-202`
- Test: `tests/relayIntegration.test.ts`

**Interfaces:**
- Consumes: Task 1 `registry.kick`（只吊销）、`registry.list()`（{seats}）
- Produces: `POST admin/unban` → 空 404；`GET admin/seats` → `{seats}`；403 分形只剩 revoked 带标记（X-Seat-Error 头＋body），其余空 403

- [x] **Step 1: 改写 tests/relayIntegration.test.ts（先红）**

1. `'admin/seats returns roster + bans'` → `'admin/seats returns roster only (no bans)'`：`expect(list.bans).toBeUndefined()`（seats 断言保留）
2. kick closed loop：
   - 首用例改名 `'kick revokes seats + deletes slots; victim 403 revoked; peer unaffected'`（断言不变）
   - `'kicked identity cannot bind a spare seat (banned)…'` → `'kicked identity CAN bind a fresh owner-signed seat (model B); self-made seat without ticket rejected'`：spare POST 期望 **200**（删 banned body 断言）；fake 无票席位仍空 403（保留）
   - `'unban then a fresh seat can register again'` → `'admin/unban endpoint is gone → empty 404'`：

```ts
const res = await admin(base, 'unban', { personId: 'victim' })
expect(res.status).toBe(404)
expect(await res.text()).toBe('')
```

3. 文件头注释「403 revoked/banned vs empty split」改「403 revoked vs empty split」；X-Seat-Error 用例名与断言保留（只测 revoked＋空 403，无需改）
4. rebuild revocation / polling zero disk / CLI 用例零改动

- [x] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/relayIntegration.test.ts`
Expected: FAIL（spare 被 banned 挡 403、unban 仍 200、seats 含 bans）

- [x] **Step 3: 实现 apple-presence-relay.mjs**

1. 删 `admin/unban` 分支（197-202 行整段）
2. `forbidden(res, error)`：只认 `'revoked'`（删 `|| error === 'banned'`）；注释同步
3. 头注释 26-27 行「revoked/banned carry a body marker」改「revoked carries a body marker」
4. admin/kick、admin/revoke、admin/seats 路由代码不变（registry 语义已变）

- [x] **Step 4: 跑测试确认绿**

Run: `npx vitest run tests/relayIntegration.test.ts`
Expected: PASS 全绿

- [x] **Step 5: Commit**

```bash
git add relay/apple-presence-relay.mjs tests/relayIntegration.test.ts
git commit -m "feat(relay): remove admin/unban; kick closed loop now model B (fresh invite rebinds)"
```

---

### Task 4: 插件侧 main.ts/settings.ts 去封禁＋新踢人文案

**Files:**
- Modify: `src/main.ts:253-254,782-793,936-956,1084,1115-1125,1159-1162`
- Modify: `src/settings.ts:231-235,588-599,623-656`
- Test: `tests/presenceSettingsBranches.test.ts`
- 不动: `src/presence/client.ts`、`src/presence/roomActions.ts`、`tests/clientSeats.test.ts`、`tests/presenceWiring.test.ts`（banned 防御性处理与矩阵保留）

**Interfaces:**
- Produces: `SettingsHost.getRoomSeats?(): { seats: Array<{seatId: string; personId: string | null; revoked: boolean}> }`；`unbanPerson` 从 SettingsHost 与 main.ts 删除；`main.roomSeats` 同型
- Consumes: Task 3 的 `GET admin/seats → {seats}`

- [x] **Step 1: 改写 tests/presenceSettingsBranches.test.ts（先红）**

1. makeTab opts.seats 类型改 `{ seats: Array<{seatId; personId; revoked}> }`；默认 `{ seats: [] }`；spies 删 unbanPerson
2. owner X 用例：保留 `'7 days'` 断言，新增 `expect(modal.text).not.toMatch(/ban/i)`
3. describe `'owner roster rows (unbound seats + bans)'` → `'owner roster rows (unbound seats only, no ban rows)'`：
   - fixture 改 `{ seats: [{ seatId: 'seatabcd', personId: null, revoked: false }] }`
   - 保留 Unbound seat 行渲染＋revokeSeat('seatabcd') 断言
   - 新增：`expect(names.some((n: string) => n.startsWith('Banned'))).toBe(false)`；渲染全部行后无任何 buttonText === 'Allow again'
   - non-owner 用例 fixture 同步去 bans，断言保留
4. 其余用例零改动

- [x] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/presenceSettingsBranches.test.ts`
Expected: FAIL（确认框含 ban 字样、Banned 行仍渲染）

- [x] **Step 3: 实现 main.ts**

1. `roomSeats` 字段/getRoomSeats/refreshRoomSeats/clearRoomMembership 的类型与字面量全部去 bans（`{ seats: [] }`、解析只取 `j.seats ?? []`）
2. 删 `unbanPerson` 方法
3. rebuild 确认文案删 `'The ban list is kept. '` 句（其余原样）
4. onRemoved 注释「kicked (revoked/banned)」改「kicked (seat revoked)」；onInvalidSeat 注释「not a ban」改「not a kick」（行为不变）

- [x] **Step 4: 实现 settings.ts**

1. SettingsHost：删 `unbanPerson?`；getRoomSeats 类型改 `{ seats: Array<{seatId: string; personId: string | null; revoked: boolean}> }`；注释去 bans
2. memberItems：roster 默认 `{ seats: [] }`；删整个 `for (const personId of roster.bans)` 封禁行循环；未绑定席位行保留
3. owner ✕ 新文案（精确字符串）：
   - tooltip: `'Remove from room: revoke all their seats'`
   - 确认框: `` `Remove ${label} from the room? This revokes all their seats and deletes their slots; other members are unaffected. They can rejoin if you send them a new invite. Note: an unused invite you already sent them stays usable for 7 days — send each person only one invite. To lock them out for good, rebuild the room (revokes every seat and rotates the key).` ``
   - 注释改「owner ✕ = real kick (model B): revoke all seats, no ban — a fresh invite lets them return」

- [x] **Step 5: 跑测试确认绿＋全量**

Run: `npx vitest run tests/presenceSettingsBranches.test.ts && npx vitest run`
Expected: 全绿（clientSeats/presenceWiring 零改动仍绿）

- [x] **Step 6: lint＋build**

Run: `npm run lint && npm run build`
Expected: 零 error、tsc＋esbuild 通过

- [x] **Step 7: Commit**

```bash
git add src/main.ts src/settings.ts tests/presenceSettingsBranches.test.ts
git commit -m "feat(presence): kick model B in plugin — no ban rows/Allow again, re-invite is just Copy invite string"
```

---

### Task 5: 文档同步（三语 README＋relay/README＋install.sh＋spec 修订注记＋checklist）

**Files:**
- Modify: `README.md:406-414`、`README-CN.md:406-414`、`README-JP.md:406-414`
- Modify: `relay/README.md:18,20,188,190,192`
- Modify: `relay/install.sh:250-252`（summary 文案）
- Modify: `docs/superpowers/specs/2026-12-24-presence-room-ux-design.md`（顶部加修订注记）
- Modify: `docs/manual-gui-checklist.md:100-108`（叙事更新＋模型 B 活体项）

**Interfaces:** 无代码接口；文案契约＝Task 4 的确认框语义

- [x] **Step 1: 三语 README 踢人节重写（406/408/410/412/414 行）**

新叙事要点（三语同构，中文全角标点、段末不落句号）：
1. 406 踢人段：✕ = 吊销此人全部席位＋删槽位，**不封禁身份**；其他成员无感；被踢者见「you have been removed from this room」；**重新邀请 = 直接 Copy invite string 发新串**（每条邀请全新席位，粘贴即回）；名册只显示未绑定席位行（可吊销）；删 Allow again/封禁句
2. 408 备用券段：未使用备用券 7 天内仍可用——被踢者**不经房主同意**就能用备用券自己回来（或经未绑定席位静默旁听）；每人只发一张；**要彻底锁死＝Rebuild room**（吊销所有席位＋换钥匙）；删「even after being removed 注册新身份」的封禁语境表述
3. 410 重建段：删「(the ban list is kept)」/「（封禁名单保留）」/「（BAN リストは保持）」
4. 412 被移除段：「(revoked/banned)」改「(seat revoked)」及对应中日语
5. 414 诚实边界段：名册文件内容清单删「与封禁名单」/「and bans」/「・BAN」

- [x] **Step 2: relay/README.md 同步**

1. 18 行 403 split：删 banned 分支描述（revoked 带标记、其余空 403；插件对 revoked 显示 removed、空 403 显示 credential invalid）
2. 20 行 admin 端点：kick = revoke all seats + delete slots（no ban）；删 unban；seats = roster（无 bans）；补一句 model B：被踢者持房主新签邀请可注册新席位回房
3. 188 行：删「a banned identity cannot register a fresh seat」；kick 描述去 ban
4. 190 行 spare-invite：改为「被踢者可用备用券自行回房」语境＋彻底锁死靠 rebuild
5. 192 行名册文件：内容清单删 ban list；补「legacy model-A files' bans field is ignored on load」

- [x] **Step 3: install.sh summary 文案（250-252 行）**

```
  Removing someone: click the X next to their name (owner only) — it revokes all
  their seats directly, no server re-run needed. To let them back in, just Copy a
  new invite string and send it. Send each person only ONE invite: an unused spare
  stays usable for 7 days — a removed person could use it to return on their own.
  Rebuild the room to revoke every seat and rotate the key.
```

- [x] **Step 4: spec 顶部加修订注记**

在标题/日期块后插入「## 修订 2026-12-24：踢人改模型 B（用户拍板，覆盖封禁设计）」：kick 只吊销不封禁；重新邀请＝直接 Copy 新串；被踢者持未用备用券 7 天内可自行回房（已披露残余）；彻底赶走＝Rebuild（保留）。列被覆盖条款：§2 目标 3、§5.9、§6.2 ban 检查/403 banned 分形、§6.3 ban/unban 接口与文件 bans 字段、§6.4 unban 端点与 seats 封禁名单、§6.5 封禁行/Allow again/先解禁再邀请、§8.6 ban 断言、§10.6 措辞。注明客户端 client.ts/roomActions.ts 的 banned 防御性处理保留（不再由本 relay 产生）

- [x] **Step 5: manual-gui-checklist.md 更新**

100-108 行叙事去封禁（注册状态机/踢人闭环/重建/名册行描述），追加模型 B 活体项：踢人→被踢者清空；Copy 新邀请→粘贴即回（单条 imported、无矛盾通知）；旧邀请→单条失效通知；未绑定席位行可吊销；Rebuild 保留可用（Task 6 执行后回填 ✅）

- [x] **Step 6: 三语 grep 自查＋commit**

Run: `grep -n -i 'allow again\|unban\|banned\|封禁\|BAN' README.md README-CN.md README-JP.md relay/README.md relay/install.sh`
Expected: 除 spec 修订注记外无残留（README 412 行 revoked 语境、 JP「BAN」字样应已清）；链接绝对 URL 抽查；`grep -i pomodoro` 用户可见文案无新增

```bash
git add README.md README-CN.md README-JP.md relay/README.md relay/install.sh docs/superpowers/specs/2026-12-24-presence-room-ux-design.md docs/manual-gui-checklist.md
git commit -m "docs: kick model B narrative across trilingual READMEs, relay docs, install.sh; spec revision note"
```

---

### Task 6: 全量验证＋桌面 GUI 活体闸门

**Files:**
- Modify: `docs/manual-gui-checklist.md`（活体结果回填）
- 临时: dev-vault 符号链接重指工作树（验后还原）；/tmp/at-gui 最小 CDP 驱动（可能被清理，Node22 内置 WebSocket 重写）

- [x] **Step 1: 全量门禁**

Run: `npx vitest run && npm run lint && npm run build`
Expected: 全绿、零 error、构建通过

- [x] **Step 2: 请用户配合重启 Obsidian 带调试端口**

提示用户执行：`! osascript -e 'quit app "Obsidian"' && sleep 2 && open -a Obsidian --args --remote-debugging-port=9222`

- [x] **Step 3: 活体准备**

1. dev-vault/.obsidian/plugins/apple-timer 符号链接临时重指工作树（记录原目标，验后还原）
2. 起本地测试 relay（node relay/apple-presence-relay.mjs，RELAY_TOKEN/RELAY_OWNER_TOKEN 测试值、RELAY_PORT 空闲端口、RELAY_STATE_FILE 临时目录）；dev-vault 两实例（房主/被踢者）配置指向它——若现有配置指向用户真实 relay，先记录原值再临时改，验后还原
3. CDP 驱动：fetch http://127.0.0.1:9222/json（--noproxy '*'）按 app.vault.getName() 选页；设置窗按标题「Settings - dev-vault」选目标

- [x] **Step 4: 活体矩阵（验收标准 4）**

1. 房主 ✕ 踢人 → 被踢者 PEERS/设置清空（Create/Join）＋「you have been removed」Notice
2. 房主 Copy invite string → 被踢者 Join 粘贴 → **单条 imported 通知＋连接 ok**（无「导入＋已被移除」矛盾）
3. 被踢者拿旧吊销邀请 Join → 单条「this invite is no longer valid」通知、配置不应用
4. 房主名册：无 Banned 行/Allow again；未绑定席位行可吊销
5. Rebuild room 可用：旧席位全 revoked、新邀请可回
6. 设置页成员列表无封禁残留

- [x] **Step 5: 还原＋回填 checklist＋commit**

符号链接还原、dev-vault 配置还原、测试 relay 进程杀掉；请用户普通方式重启 Obsidian 关调试端口；checklist 回填 ✅

```bash
git add docs/manual-gui-checklist.md
git commit -m "docs: model B live GUI verification results"
```

---

### Task 7: 收尾（合入 main＋销单）

- [ ] **Step 1: 主仓合并**

主仓工作目录：`git pull origin main` → `git merge worktree-presence-kick-model-b` → 冲突当场解决 → `npm test && npm run build` 复跑
（主仓若有其他会话未提交改动阻碍合并：不删不回滚，向用户说明等待决定）

- [ ] **Step 2: ExitWorktree（remove）＋登记簿销单**

~/.claude/followups/obsidian-apple-timer.md 中「踢人改模型 B」条目 `[handed-off(presence-kick-model-b)]` → `[done]`

- [ ] **Step 3: 汇报**

合并提交哈希、测试/构建结果、活体结论、残余披露（备用券 7 天）；**永不 push**