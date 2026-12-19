# Focus Together 基线加固 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修掉全量评审发现的 6 个 focus together 基线漏洞＋文档补句，不改线上协议形状、不新增子系统

**Architecture:** 邀请维持 1.14.0 房间级公开广播（选择性邀请 §12 已取消）。全部改动落在纯逻辑模块（invite.ts 释放理由/行优先级/offer 裁决/liveInvite）、展示层（inviteRow.ts 文案与秒级刷新）、胶水一行守卫（main.ts join）与文案（settings.ts/README×3）

**Tech Stack:** TypeScript + vitest（obsidian 包由 tests/obsidian-stub.ts alias 顶替）、esbuild、relay 零改动

**Spec:** docs/superpowers/specs/2026-12-18-sync-focus-design.md §13（§12 已取消，仅作决策记录）

## Global Constraints

- 一切用户可见字符串禁 pomodoro；命令 ID 不带 `apple-timer-` 前缀（本单不新增命令）
- 纯逻辑模块（src/presence/*、src/ui/panel/inviteRow.ts 除外——inviteRow 是 DOM 组件走 panelDomStub）零 obsidian import、零 Date.now()（时刻一律参数传入）
- 记录行格式零改动（让位落果走现有路径）；线上协议形状零改动（invite/joined/synced 仍公开顶层）；中继零改动
- 版本号三处（manifest.json/package.json/versions.json）一律不动——用户验证后自己 /publish
- vitest.config.ts 的 `env.TZ = 'Asia/Shanghai'` 与根 `.npmrc` 的 `legacy-peer-deps=true` 不得删改
- 门禁：`npm test`、`TZ=UTC npm test`、`npm run build`、`npm run lint` 0 errors；合并 main 后主仓复跑；**不 push**
- 工作树：.claude/worktrees/selective-invite（branch worktree-selective-invite）；收尾主仓 `git pull origin main` → merge → 复跑门禁 → ExitWorktree(remove)

## Review Focus

1. 发起人 Wi-Fi 抖 15–30s（倒计时中）→ 加入者应见诚实的 unreachable 文案而非「Inviter left」，且发起人恢复后 offer 重现、可一键重加（Task 1 单测＋Task 7 GUI）
2. 发起人倒计时中重启 Obsidian → 加入者释放理由应为 revoked（人还在房间），不是 inviter-left（Task 1）
3. 发起后首个钟差样本偏大随后恢复的约 2s 窗口里点 Join → 不得顶掉 host 自己的集合定时器（Task 3 守卫＋Task 7 合成对端）
4. 同一人两台设备各自发起 → 收件人 offer 不得在两个倒计时间来回跳（Task 4）
5. 中继断联＋引擎 idle，offer 倒计时走 0 → Join 应禁用而非「点了行静默消失」（Task 5）

---

### Task 1: 释放文案诚实化（unreachable / revoked）

**Files:**
- Modify: `src/presence/invite.ts`（InviteReleaseReason ~134 行；InviteGuest.onRoom 释放检测 ~171-191 行）
- Modify: `src/ui/panel/inviteRow.ts:13-18`（RELEASE_TEXT）
- Test: `tests/inviteGuest.test.ts`（迁移 162-167、178-182 两钉；新增 3 钉）
- Test: `tests/panelInviteRowDom.test.ts`（released 文案钉）

**Interfaces:**
- Produces: `InviteReleaseReason = 'inviter-left' | 'cancelled' | 'replaced' | 'expired' | 'revoked' | 'unreachable'`；RELEASE_TEXT 增 `revoked: 'Invite is no longer active'`、`unreachable: 'Inviter unreachable — invite released'`
- Consumes: 现有 `slot()/invite()/joinedGuest()` 夹具（T=1_700_000_000_000，OPTS={pollIntervalMs:3000, offset:0, receiveInvites:true}，invite id 'p1-1'、startAtMs T+300_000）

- [ ] **Step 1: 迁移＋写失败测试**（tests/inviteGuest.test.ts）

把 162-167 行钉的期望从 `'inviter-left'` 改 `'revoked'`（标题改「…→ revoked」）；178-182 行钉期望改 `'unreachable'`（标题「stale inviter slots → unreachable (host unreachable, not left)」）。新增：

```ts
test('no inviter slot at all → inviter-left', () => {
	const g = joinedGuest()
	g.onRoom([], 'me', T + 1000, OPTS)
	expect(g.state.releaseReason).toBe('inviter-left')
})
test('hosting device dead but another device fresh → revoked, not unreachable', () => {
	const g = joinedGuest()
	g.onRoom([
		slot({ slotId: 'p1.d1', invite: invite(), seenAt: T - 20_000 }),
		slot({ slotId: 'p1.d2', device: 'ios' }),
	], 'me', T + 1000, OPTS)
	expect(g.state.releaseReason).toBe('revoked')
})
test('unreachable release still lets the offer return when host recovers', () => {
	const g = joinedGuest()
	g.onRoom([slot({ invite: invite(), seenAt: T - 20_000 })], 'me', T + 1000, OPTS)
	expect(g.state.releaseReason).toBe('unreachable')
	g.onRoom([slot({ invite: invite() })], 'me', T + 2000, OPTS)
	expect(g.state.phase).toBe('offered')
})
```

panelInviteRowDom.test.ts 增两钉：model({kind:'released', releaseReason:'revoked'}) 行文本含 'Invite is no longer active'；unreachable 含 'Inviter unreachable — invite released'（沿用 mountRow()/textOf()）。

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/inviteGuest.test.ts tests/panelInviteRowDom.test.ts`
Expected: FAIL（releaseReason 仍为 inviter-left；RELEASE_TEXT 缺键）

- [ ] **Step 3: 实现**

invite.ts：InviteReleaseReason 加两成员。onRoom 释放检测改为三级判定（替换现 `inviterSlots.length === 0 → inviter-left` 单判）：

```ts
const inviterAll = slots.filter((x) => x.personId === this.s.inviterPersonId)
const inviterSlots = inviterAll.filter(isFresh)
// live 判定不变（inviterSlots.some 新鲜且同 id 未 cancelled）
if (!live) {
	if (inviterAll.length === 0) this.release('inviter-left')
	else if (inviterSlots.length === 0) this.release('unreachable')
	else if (relayNow < this.s.invite.startAtMs) {
		// cancelled / replaced 分支不变；else 从 inviter-left 改 revoked
	}
	// 到点后正常消亡不算释放——不变
}
```

inviteRow.ts RELEASE_TEXT 增两键（文案见 Interfaces）。

- [ ] **Step 4: 跑测试确认绿＋全量回归**

Run: `npx vitest run tests/inviteGuest.test.ts tests/panelInviteRowDom.test.ts && npm test`
Expected: PASS（197-204、205-211 两钉「槽位真没了→inviter-left」保持绿）

- [ ] **Step 5: Commit**

```bash
git add src/presence/invite.ts src/ui/panel/inviteRow.ts tests/inviteGuest.test.ts tests/panelInviteRowDom.test.ts
git commit -m "fix(presence): honest release reasons — unreachable for host blips, revoked for restart/exclusion"
```

---

### Task 2: 行优先级 host 上移＋注释改正

**Files:**
- Modify: `src/presence/invite.ts`（buildInviteRowModel ~349-379；头注释 ~312）
- Test: `tests/inviteRowModel.test.ts`

**Interfaces:**
- Consumes: Task 1 的 InviteReleaseReason；现有 `input()/slot()/invite()/offeredGuest()/joinedGuest()` 夹具
- Produces: 优先级 synced > host > released > joined > other-device-joined > offer（released > offer 与 synced > host 钉死不变）

- [ ] **Step 1: 写失败测试**

```ts
test('released banner does not mask my own fresh host row', () => {
	const g = new InviteGuest()
	g.onRoom([slot({ invite: invite() })], 'me', T, OPTS)
	g.join(T, 0)
	g.onRoom([slot({ invite: invite({ cancelled: true }) })], 'me', T + 1000, OPTS) // released
	const host = new InviteHost('me')
	host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T + 2000, offset: 0 })
	const m = buildInviteRowModel({ ...input(), host, guest: g, nowLocalMs: T + 2000 })
	expect(m?.kind).toBe('host')
})
```

（input() 默认值以夹具为准；若 input() 不含 host/guest 键则显式传入。）

- [ ] **Step 2: 跑确认红** — Run: `npx vitest run tests/inviteRowModel.test.ts`；Expected: FAIL（kind 为 released）
- [ ] **Step 3: 实现** — 把 host 分支整块移到 released 判断之前（synced 分支仍最前）；头注释改 `Priority: synced > host > released > joined > other-device-joined > offer`
- [ ] **Step 4: 跑确认绿＋全量** — Run: `npx vitest run tests/inviteRowModel.test.ts && npm test`；Expected: PASS（81-90 synced>host、173-184 released>offer 保持绿）
- [ ] **Step 5: Commit** — `git commit -m "fix(presence): host row outranks released banner — no 10s blind window on own invite"`

---

### Task 3: liveInvite 谓词＋join 守卫

**Files:**
- Modify: `src/presence/invite.ts`（InviteHost 增方法）
- Modify: `src/main.ts`（syncInviteAction 'join' 分支 ~771-778）
- Test: `tests/inviteHost.test.ts`

**Interfaces:**
- Produces: `InviteHost.liveInvite(nowLocalMs: number, offset: number | null): InviteWire | null` —— 非 cancelled 且 `toRelayNow(nowLocalMs, offset) < startAtMs` 才返回 active，否则 null。**发起入口不加门控**（顶替维持基线）；该谓词仅供 join 守卫
- Consumes: toRelayNow（clockOffset）

- [ ] **Step 1: 写失败测试**

```ts
test('liveInvite: live before T, null at/after T, null when cancelled', () => {
	const host = new InviteHost('me')
	const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
	expect(host.liveInvite(T + 1000, 0)?.id).toBe(inv.id)
	expect(host.liveInvite(inv.startAtMs, 0)).toBeNull()
	host.cancel(T + 2000, 0)
	expect(host.liveInvite(T + 3000, 0)).toBeNull()
})
```

（T 常量以 inviteHost.test.ts 现有夹具为准。）

- [ ] **Step 2: 跑确认红** — Run: `npx vitest run tests/inviteHost.test.ts`；Expected: FAIL（liveInvite 不存在）
- [ ] **Step 3: 实现谓词**（invite.ts InviteHost 内，复用 activeInvite 的 cancelled 排除＋toRelayNow 比较）
- [ ] **Step 4: 跑确认绿** — Run: `npx vitest run tests/inviteHost.test.ts`；Expected: PASS
- [ ] **Step 5: main.ts join 守卫** — syncInviteAction 'join' 分支开头：`if (this.inviteHost?.liveInvite(Date.now(), this.syncOffset) != null) { this.refreshUI(); return }`（本机主持存活邀请时拒绝 join，防钟差漂移窗口偷定时器；GUI 验证见 Task 7）
- [ ] **Step 6: 门禁＋Commit** — Run: `npm test && npm run build`；Expected: PASS/零错误；`git commit -m "fix(presence): join guard — a live host invite owns the single start timer"`

---

### Task 4: 同人多设备 offer 裁决

**Files:**
- Modify: `src/presence/invite.ts`（onRoom offer 选择 ~194-219）
- Test: `tests/inviteGuest.test.ts`

**Interfaces:**
- Produces: 内部 helper `inviteCreatedMs(inv: InviteWire): number`（id 末段 `-` 后的数字＝创建时刻，NaN→0）；选择算法两阶段：先按 personId 分组取 createdMs 最新（平局 seenAt），再在组代表间取 seenAt 最新（跨发起人钉死语义不变）
- Consumes: 现有夹具；53-61 行「latest seenAt wins among multiple inviters」钉必须保持绿

- [ ] **Step 1: 写失败测试**

```ts
test('same person two devices: newer-created invite wins regardless of seenAt phase', () => {
	const g = new InviteGuest()
	g.onRoom([
		slot({ slotId: 'p1.d1', seenAt: T - 1000, invite: invite({ id: 'p1-100' }) }),
		slot({ slotId: 'p1.d2', device: 'ios', seenAt: T - 2000, invite: invite({ id: 'p1-200' }) }),
	], 'me', T, OPTS)
	expect(g.state.invite?.id).toBe('p1-200')
})
```

- [ ] **Step 2: 跑确认红** — Run: `npx vitest run tests/inviteGuest.test.ts`；Expected: FAIL（现按 seenAt 选 p1-100）
- [ ] **Step 3: 实现两阶段选择**（替换现单循环 best 比较；忽略/取消/到点过滤条件不变）
- [ ] **Step 4: 跑确认绿＋全量** — Run: `npx vitest run tests/inviteGuest.test.ts && npm test`；Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "fix(presence): same-person multi-device offers tie-break by creation time, no flip-flop"`

---

### Task 5: Join 禁用态秒级刷新＋synced focusMs 匹配

**Files:**
- Modify: `src/ui/panel/inviteRow.ts`（offer 分支存 joinBtn 引用；onSecond ~145-153）
- Modify: `src/presence/invite.ts`（buildInviteRowModel synced 分支 focusMs ~364）
- Test: `tests/panelInviteRowDom.test.ts`、`tests/inviteRowModel.test.ts`

**Interfaces:**
- Consumes: mountRow()/model() 夹具；input() 夹具
- Produces: onSecond 在 kind==='offer' 时 patch joinBtn.disabled = !m.canJoin；synced focusMs 取「id 等于 input.syncedInviteId 的那份邀请」（guest synced 态取 gs.invite，否则 host.activeInvite() 匹配 id），匹配不到→0

- [ ] **Step 1: 写失败测试**

panelInviteRowDom：mount offer（canJoin:true）→ onSecond 传 model({kind:'offer', canJoin:false, remainingMs:0}) → Join 按钮 disabled 为 true。
inviteRowModel：guest 持旁人 offer（phase offered、invite id 'p2-1' focusMs 999）＋ input.syncedInviteId='p1-1'＋host  activeInvite id 'p1-1' focusMs 1_500_000 → synced 行 focusMs 为 1_500_000 而非 999。

- [ ] **Step 2: 跑确认红** — Run: `npx vitest run tests/panelInviteRowDom.test.ts tests/inviteRowModel.test.ts`；Expected: FAIL
- [ ] **Step 3: 实现两处**（inviteRow 存 joinBtn＋onSecond patch；invite.ts synced focusMs 按 id 匹配）
- [ ] **Step 4: 跑确认绿＋全量** — Run: `npx vitest run tests/panelInviteRowDom.test.ts tests/inviteRowModel.test.ts && npm test`；Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "fix(panel): Join disabled tracks canJoin each second; synced focusMs matches own invite"`

---

### Task 6: 文案与文档补句

**Files:**
- Modify: `src/settings.ts`（receiveInvites 描述 ~610-618）
- Modify: `README.md` / `README-CN.md` / `README-JP.md`（Presence / Focus together 段）
- 无测试钉描述字符串（presenceSettings.test.ts 只钉默认值/重置，已核实）

**Interfaces:**
- Produces: receiveInvites 描述追加「Turning this off only affects new invitations — a countdown you already joined runs on; use Leave to exit」（CN/JP 同义）；README 三语各补一句发起侧多设备语义：「Hosting is device-local: one person may host from two devices at once, each forming its own group; receivers see the newer invite from the same person」（CN/JP 同义）

- [ ] **Step 1: 改 settings.ts 描述与三语 README**（绝对 URL 规则不变；不新增链接）
- [ ] **Step 2: 验证** — Run: `npm run build && npm run lint && npm test`；Expected: 零错误/0 errors/全绿
- [ ] **Step 3: Commit** — `git commit -m "docs: receiveInvites only gates new invites; hosting is device-local (EN/CN/JP)"`

---

### Task 7: GUI 双 vault 活体回归

**Files:**
- 工具：/tmp/at-gui/cdp.mjs、/tmp/at-gui/sync-verify.mjs（合成对端写法参考）
- dev-vault 插件符号链接临时重指工作树、验后还原（记忆 at-gui-cdp-environment）

**Interfaces:**
- Consumes: Task 1-6 全部产物；Obsidian --remote-debugging-port=9222

- [ ] **Step 1: 环境准备** — 重指符号链接到工作树、起调试端口 Obsidian、起中继（本地实例即可，协议未变）
- [ ] **Step 2: 主流程回归** — A 发起→B/C 见 offer→C Join→到点双方让位开始→synced 行名字→C Leave（专注继续）→A Cancel 路径→到点消亡；记录行格式抽查（纯空记录）
- [ ] **Step 3: 断网抖动文案** — 合成 host 脚本停 POST 20s（真实 vault 为 joined guest）→ guest 行显示 'Inviter unreachable — invite released'；恢复 POST → offer 重现 → 重加成功
- [ ] **Step 4: join 守卫** — 本机 host 邀请存活期间，合成第二 host 发 offer → 点 Join 被拒（syncTimerInviteId 不变，CDP evaluate 读插件状态）
- [ ] **Step 5: 收尾** — 还原符号链接；**让用户以普通方式重启 Obsidian 关调试端口**；验证结论写入会话汇报
- [ ] **Step 6: Commit**（如有验证脚本落盘）— `git commit -m "test: gui regression notes for sync-focus hardening"`（无落盘则跳过）

---

### Task 8: 门禁、合并 main、销单

**Files:**
- 主仓工作目录（合并操作不在工作树内做）
- ~/.claude/followups/obsidian-apple-timer.md

- [ ] **Step 1: 工作树门禁** — Run: `npm test && TZ=UTC npm test && npm run build && npm run lint`；Expected: 全绿/零错误/0 errors
- [ ] **Step 2: 合并** — 主仓 `git pull origin main` → `git merge worktree-selective-invite` → 冲突当场解决 → 主仓复跑 Step 1 门禁
- [ ] **Step 3: ExitWorktree(remove)**（改动已提交，无未提交残留）
- [ ] **Step 4: 销单** — followups 登记簿 `handed-off(add-selective-invite)` 条目改 `[done]`，注明「用户 2026-12-19 取消选择性邀请，范围改为 §13 基线加固，已修复合并」；本单无「建议另起单」结论则不新增 open 条目
- [ ] **Step 5: 汇报** — 告知用户：中继零改动无需升级；版本号未动、由其 /publish；不 push