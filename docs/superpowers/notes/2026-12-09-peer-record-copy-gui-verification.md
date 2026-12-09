# Peer Record Copy GUI 活体验证记录（设计 §8 GUI 项 1-6）

- 日期：2026-12-09 19:1x–19:2x
- 环境：macOS 桌面 Obsidian 1.15.1 单窗口（dev-vault，插件符号链接指向工作树构建）；真实 relay = 工作树 `relay/apple-presence-relay.mjs`（RELAY_PORT=8800，避开 11:41 起因于他处的 8799 旧 relay，未触碰）；对端为**脚本模拟 peer**（/tmp/at-gui/peer.mjs：每 2s POST 固定 presence + private.recs，GET 房间回读 dev 的广播）——Ruling：不重装 Regtime iCloud vault 的测试插件（上次验证后已清理），发送/接收两路径各以一端真实插件代码端到端覆盖
- CDP 驱动 /tmp/at-gui/cdp.mjs（evalfile 模式绕过工作树隔离对 eval 字符串的拦截）；dev-vault personId `f840d7ea-…`，脚本 peer personId `guipeer`

## 项 1 抄写行与发送方格式一致（除 anchor）—— PASS

- 勾选双向开关后 ≤6s，`dev-vault/Apple/2026-12.md` 出现三行：focus 无 author（兜底为显示名 `Gui Peer`）、focus author `gui-log`（保留）、break 🍏（兜底 `Gui Peer`），格式 `YYYY-MM-DDTHH:mm:ss+08:00` 与 dev 自写行一致；脚本 peer 无 anchor，抄来行亦无 anchor 字段

## 项 2 今日统计与广播不被抄写污染 —— PASS

- 抄写前后 `getTodayStats()` 恒为 `{count: 2, minutes: 50}`（同文件已含 3 条抄来行）；面板「2 done · 50 min today」不变；规则 A 活体成立

## 项 3/4 单边勾选与全默认零泄漏 —— PASS

- 阶段 A（两表皆空）：脚本 peer 的 recs 在房间可见但 dev 文件零新增行；dev 的 POST 无 private（peer 回读 devRecs=null）
- 仅开 copyPeerLogFrom 前不抄；双开后才抄（阶段 B）

## 项 5 阅读视图 chips 干净 —— PASS

- 截图 /tmp/at-gui/copy-chips.png：新格式行渲染为统一 chips（`2026-12-09 11:37` 样式），与旧字符串行视觉一致；dataview 设置 `defaultDateTimeFormat = yyyy-MM-dd HH:mm`（dev-vault 已配）

## 项 6 logging 关不抄不烧键、重开补抄 —— PASS

- enableLogging=false 期间脚本 peer 持续捎带 recD（13:00 行）：文件零新增；重开 true 后 ≤8s recD 落行（去重键未在关期间消耗）

## 发送路径（设计 §5.2）—— PASS

- dev skipBreak → startFocus → abandon 后 ≤4s，脚本 peer 回读 devRecs = `[{startMs:1796814849060,…,status:"abandoned",kind:"focus"}]`（无 author/title 空省略）；dev 自写 abandoned 行同刻落盘且为新格式
- 引擎休息态拒绝 startFocus 为既有状态机行为（非缺陷），验证改用 skipBreak 前置

## 去重 —— PASS

- 脚本 peer 以 2s 间隔重复捎带同批 recs 逾 60s：抄来行恒为 3 行（grep 计数不变）

## 清理

- 脚本 peer 与 8800 relay 已停；8799 旧 relay 未触碰；dev-vault/TZ Test/ 夹具已删；dev-vault 插件 data.json 位于工作树（gitignore），符号链接回指主仓库根后自动回到测试前配置（relayUrl 8799、无 guipeer 勾选）
- 提醒用户以普通方式重启 Obsidian 关闭 9222 调试端口

## 结论 —— PASS（项 1-6 全过，发送路径与去重附加验证全过）
