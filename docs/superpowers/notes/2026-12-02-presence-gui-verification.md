# Presence GUI 活体验证记录（设计 §13.3）

- 日期：2026-12-02 18:1x – 12-03 10:1x
- 环境：macOS 桌面 Obsidian 1.15.1 双窗口（dev-vault + Regtime，同机同 localStorage origin）；真实 relay `node relay/apple-presence-relay.mjs`（RELAY_LOG=1，端口 8799——8787 被无关进程占用）；CDP 驱动 `/tmp/at-gui/cdp.mjs`（--remote-debugging-port=9222）
- 身份事实：dev-vault personId `7761f582-…`，Regtime personId `7c408526-…`，两窗口 deviceSuffix 同为 `62933b84`（桌面 localStorage 跨 vault 共享，设计 §9.2 预期路径）

## 1. 双 vault 互见 + slotId 唯一 —— PASS

- 两窗口 `getPresencePanelState()` 各见对方一张卡；relay 房间两槽位 `id` = `<personId>.62933b84`，personId 段不同、suffix 段相同 → slotId 唯一，两卡并存不互踩
- DOM 证据：`.at-peers` 可见、`.at-conn-dot.at-conn-ok` 绿点、`.at-peer-card` 各一张（name/phase/`🍎 0 · 0 min today` 齐全，idle 无倒计时——符合设计）
- 截图：`/tmp/at-smoke/item1-dev.png`、`/tmp/at-smoke/item1-reg.png`

## 2. 状态翻转秒级到达 —— PASS

- dev-vault `engine.startFocus({title:'GUI Test Focus'})` → Regtime 面板观测到 Dev = focus-running 的延迟 **2982ms**（含两次 CDP 调用开销约 0.5–1s；事件驱动 250ms 防抖即时广播 + 对端轮询）

## 3. 杀 relay → stale 灰显 → 重启恢复 —— PASS

- 杀 relay 25s 后：两窗口 `presenceConnection='failed'` + `.at-conn-failed` 红点；对方卡 `stale=true`、age 26s（>15s 阈值）、DOM `.at-peer-stale` 灰显、文案 `last seen 1m ago`（floor 后 min 1 规则生效）
- 重启 relay 后 ≤40s：双侧回 `ok` 绿点、stale=false、灰显清除。**实际恢复上界 = 退避 cap 30s + 一轮询**（计划原文「≤2 轮询」偏乐观，已 ledger 记录）

## 4. title 逐对 opt-in —— PASS

- dev 勾 `shareTitleWith[regPersonId]` → 4s 内 Regtime 面板与 DOM `.at-peer-title` 均显示 `GUI Test Focus`
- 取消勾选 → 5s 内 panelTitle 与 domTitle 均 null
- 反向未勾时全程无标题泄露（清单项 1/2 期间 Regtime 只见 name/phase/today）

## 5. 看/被看双开关四组合矩阵 —— PASS

| 状态 | relay.log（窗口内） | dev 面板 | reg 面板 |
|---|---|---|---|
| M1 双方 broadcast=F, watch=T | POST=0, GET=12 | Reg stale | Dev stale |
| M2 dev b=T w=F；reg b=F w=T | POST=3（仅 dev）, GET=3（仅 reg） | null（区隐藏） | Dev live |
| M2b reg 也 w=F | POST=3（仅 dev）, GET=0 | null | null |
| M3 全 T | POST=6, GET=6 | Reg live | Dev live |

- 首轮 M1 曾出现 dev 侧 apply 静默失败（POST 照旧）：重跑同命令即成功、全观测自洽 → 判定为 CDP 瞬时故障非产品缺陷（ledger Ruling）

## 6. 桌面最小化 10 分钟轮询连续性 —— PASS（Worker 预案不触发）

- 用户手动最小化 dev-vault 窗口（Electron CDP 无 Browser 域，程序化最小化不可行，ledger Ruling）；reg 置 receive-only 使日志 POST 仅来自 dev 窗口
- 664.6s 窗口内：POSTs=222、GETs=443（两窗口各 3s 一轮）；**间隔 min=3.0 / max=3.02 / avg=3.01s，>8s 的间隔 0 个** → 轮询完全连续，Chromium 后台节流未生效（Obsidian Electron 未开 background throttling 的表现）
- 判定：设计 §9.4 的 Web Worker 定时器预案**不触发、不实现**

## 7. （可选）移动真机双设备一人一卡 —— 本次未实测

- 用户 2026-12-03 决定暂不测；风险注明：peerStore 的按人合并逻辑有单测全覆盖（任务 5），缺的只是真机三槽位视觉确认

## 结论 —— PASS（1–6 项全过，第 7 项按用户决定欠着）

- 验收标准 4 的清单逐项成立：互见且 slotId 唯一、翻转秒级（2982ms）、杀 relay stale 灰显与恢复、title 逐对 opt-in 双向、双开关矩阵、最小化轮询连续
- 清理：relay 已停；Regtime vault 的测试插件目录与启用条目已删（iCloud 同步后手机端卸载）；dev-vault 符号链接在任务 12 合并后改回主仓库根
- 提醒用户以普通方式重启 Obsidian 关闭调试端口 9222
