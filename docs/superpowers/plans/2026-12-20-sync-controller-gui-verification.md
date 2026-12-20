# GUI 回归验证记录 —— 同步专注控制器提取（P3）

日期：2026-12-20
分支：worktree-refactor-sync-controller（BASE e7519a3）
对应 plan：docs/superpowers/plans/2026-12-20-sync-controller.md Task 6
spec：docs/superpowers/specs/2026-12-19-sync-controller-design.md

## 环境

1. 一个真实 Obsidian 1.15.1（dev-vault，--remote-debugging-port=9222）加载**工作树构建**（dev-vault 插件符号链接临时重指工作树根）
2. 本地中继实例 8799（RELAY_TOKEN=sync-test-token，工作树 relay/apple-presence-relay.mjs），合成对端 Alice/Bob 经 POST 注入；**不触碰生产中继**
3. 工作树 data.json：relayUrl=http://127.0.0.1:8799、focusMinutes=0.4（24s）、presence 三开关＋receiveInvites 全开、enableLogging、recordFolder=Apple、author=regtime
4. 工具：/tmp/at-gui/cdp.mjs（原生 CDP）＋适配版 sync-verify-controller.mjs（旧 sync-verify.mjs 的字段访问从 p.* 改 p.sync.*）＋console-monitor.mjs
5. 插件加载核实：9 个控制器方法齐全、presence 存活、旧字段已从插件移除（p.inviteGuest/p.syncOffset undefined）

## 结果：25/25 通过，console 零错误

| 场景 | 结果 | 证据 |
|---|---|---|
| G1a offer 一个轮询周期内传播 | PASS | 行文案「Alice invites you to focus together」 |
| G1b/c idle join 到点开始采纳 30s | PASS | sessionTotalMs=30000（自身默认 24s） |
| G1d synced 行 | PASS | 「Focusing together」＋Leave |
| G2 synced 中途 Leave 专注继续 | PASS | startedAtMs 不变、running、outbound.synced 清除 |
| G3a 忙碌代价警告 | PASS | 行含「fallen」 |
| G3c/d 让位到点开始＋对齐 | PASS | 30s 采纳、对齐误差 5ms |
| G3e 让位落 abandoned 记录 | PASS | 记录行 32→33 |
| G4a 邀请命令开模态 30s 预设 | PASS | clicked |
| G4b/c/d host 行＋joiner 计数 1→0 | PASS | 「1 joined」→「0 joined」 |
| G4e cancel 标记到达房间 | PASS | hostSlot.presence.invite.cancelled=true |
| G4f 发起者到点让位开始（自身 24s） | PASS | sessionTotalMs=24000 |
| G5b 断网释放横幅 | PASS | 「Inviter unreachable — invite released」（停 POST → 槽位 stale） |
| G5c 横幅 ~10s 撕掉＋新鲜 offer 重现 | PASS | 「Alice invites you」重现 |
| G6 join 守卫（host 存活拒绝 join） | PASS | guest 仍 offered、syncTimerInviteId=hostId（所有权保持） |
| G7b 中继宕机本地到点照开 | PASS | kill 8799 后 sessionTotalMs=30000 running |
| G8 synced 记录纯空 | PASS | 无 (anchor::/(title::，status:: abandoned |
| G9 双面板共享控制器状态 | PASS | 两视图同邀请，倒计时差 ≤2s（各自渲染时刻） |
| G10 主开关 off 零 presence/零定时器/释放 | PASS | presence=null、两定时器 null、outbound={} |

console-errors.log：0 行（零异常/零 console.error/零 Log.error）

## 首轮 3 处失败＝脚本断言错误（非重构缺陷，已修正后全过）

1. G1d：synced 行文案是「Focusing together」（inviteRow.ts:129），脚本误用 host 行的「Focus together」（:117）
2. G5b：invite 字段消失但槽位存活 → 释放原因 `revoked`（「Invite is no longer active」），非 `inviter-left`；改为停 POST 触发 `unreachable`（计划清单本意），横幅文案「Inviter unreachable — invite released」
3. G9：两视图倒计时差 1s 是各自渲染时刻不同（正确行为），精确串匹配过严；改为比邀请身份＋倒计时 ≤2s

三处均经 inviteRow.ts 文案映射与释放原因逻辑核实，确认是测试脚本期望值写错，重构行为正确（42 条控制器单测已精确钉住）。

## 范围外缺陷未修证明

git diff e7519a3 -- src/presence/invite.ts src/presence/client.ts src/ui/panel/inviteRow.ts src/settings.ts → 空（四文件零改动）；B1/E5 钉住测试注释指向登记簿。

## 收尾

1. dev-vault 符号链接还原主仓根
2. 本地中继 8799 与 console-monitor 停止
3. 请用户以普通方式重启 Obsidian 关闭 9222

## 结论

控制器提取后同步专注全链路活体行为与重构前一致：邀请全流、到点让位对齐、断网横幅 10s 生命周期、join 守卫所有权、主开关零包零定时器、双面板共享、记录格式纯空——25/25 通过，console 零错误。纯重构行为保持成立。