# 人工 GUI 验证清单（真人/真机执行）

整理自待办登记簿「2026-12-01 GUI 验证剩余手动项」：CDP 自动化已覆盖 40+ 项，以下 7 项只能真人感知或真机执行，**由用户亲自做**，对应台账条目保持 open。本文档只是可执行清单（P4 整理，2026-12-20），不是执行记录。

## 环境准备

- dev-vault 在主仓库根目录：`dev-vault/.obsidian/plugins/apple-timer` 是指向主仓根的符号链接，Obsidian 直接打开 dev-vault 即可加载当前构建（改代码后先 `npm run build`，再在 Obsidian 里 disable/enable apple-timer 重载）
- 测试夹具保留在 dev-vault：`Tasks Test.md`（任务锚点/估算）、`DV Test.md`（dataview 渲染）、`test-sound.wav`（自定义音）
- 如需 CDP 自动化辅助：`/tmp/at-gui/cdp.mjs`（Obsidian 加 `--remote-debugging-port=9222` 启动；**须用户同意**，用完以普通方式重启 Obsidian 关闭端口；禁调 view.setMode，切预览走 toggle-preview 命令）

## 1. 短内置音听感区分度与刺耳度

1. 设置 → Apple Timer → Sound，逐一试听前 5 种短内置音（Preview 按钮；校园钟声见第 7 节）
2. 判断：两两能否区分（尤其短促音之间）；最大音量下是否刺耳；Repeat×3 连播是否烦躁
3. 顺手用 `test-sound.wav` 验证自定义音路径
4. 记录：哪几种音需要调整（音高/时长/包络），反馈给后续打磨单

## 2. 桌面系统通知肉眼可见

1. 设置开启 System notification，完成一次专注（可把时长调到 1 分钟级）
2. 到点后肉眼确认 macOS 通知中心弹出「Apple Timer / Focus session completed」
3. 休息结束同理（Also alert on break end 开启时）
4. 勿扰模式下的行为顺带观察（系统级降级，非插件缺陷）

## 3. Minimal 主题下外观

1. 切换 Minimal 主题（明/暗各一遍）
2. 检查：标题徽章、任务行尾 🍎/🎯 徽章、面板圆环/小树枝、apple-stats 热力图/果园/周果园、设置页滑杆数值
3. 已知不修项（勿当 bug 重查）：记录行 🍎 是 Dataview 芯片，被 Minimal 缩小 2px；徽章苹果 1em 不受影响（用户 2026-12 拍板不修）
4. 截图留档，发现新问题登记 followups

## 4. 移动端抽查（iOS / Android）

真机安装当前构建（BRAT 或手动三文件），重点：

- **声音解锁**：首次触摸 Start 后到点是否有声（iOS 无用户手势则静音，属 documented degradation）
- **后台计时**：锁屏/切后台到点，回前台后状态是否正确（过期弹框/补记路径）
- **窄屏面板**：300px 级宽度下圆环/按钮/今日小结不溢出不截断
- **触摸目标**：按钮/果园果/热力图格子可点中（果园果现已带 role=button，读屏可达）
- Presence/同步专注在移动端的轮询与通知（如启用 relay）

## 5. 跨日后今日小结归零

1. 完成若干专注，记下今日小结数字
2. 改系统日期到次日（或隔夜自然跨日），回 Obsidian
3. 确认：今日小结立即归零，随后异步基线刷新（P4 后基线走 RecordIndex 全量索引，与热力图同源）；昨日热力图格子数字不变
4. 顺带核对：面板今日数与 apple-stats 热力图「今天」格一致（含当天中途改 rotation 的场景）

## 6. skip-break 命令活体点击

1. 完成一次专注进入休息
2. 命令面板执行「Skip break」
3. 确认：休息立即结束回到 idle（或 autoStart 开启时直接开始下一段专注）；引擎侧已有单测，此处只验命令接线活体

## 7. 校园钟声与分阶段铃声（school-chime，2026-12-20）

1. 设置 → Sound，分别试听「School chime (class end)」与「School chime (class start)」：音色应似明亮管钟（不闷）、时长约 9.6 秒、两句之间空两拍（1.6 秒）、可分辨「下课/上课」
2. Focus sound 设下课铃、Break sound 设上课铃：专注结束响下课铃；休息结束响上课铃；休息中执行 Skip break 也响上课铃（break-skipped 走 break 音）
3. Break sound 改回「Same as focus sound」：休息结束与 focus 同音
4. Repeat 设 5 试听校园钟声：总时长约 50 秒（9.6 秒 × 5 + 间隔）属预期，不是 bug
5. 老数据兼容：用升级前的 data.json（无 breakSound 字段）加载，休息结束照常响 focus 音
6. 两行各自的 Preview 按钮只响本行选中的音，互不串音
7. 新装默认：新 vault（或清空 data.json）加载后，Focus sound 应为 School chime (class end)、Break sound 应为 School chime (class start)，到点即响校园钟声

## 8. 统计笔记开关（stats-note-toggles，2026-12-21）

以下各项已于 2026-12-21 经 CDP 自动化在 dev-vault 活体验证通过（真实设置路径 setControlValue）；移动端与多设备同步场景仍待手动：

1. 开 Heatmap → `Apple/apple-stats.md` 自动创建并打开，含 heatmap 块且图渲染
2. 再开 Year orchard → 追加块；手改 heatmap 块 `range: 30d` 后拨 Week 开关 → 改动仍在
3. 关 Heatmap → 只删其块（含用户改过的参数）；全关 → 笔记保留 `# Apple stats` 空壳
4. 删笔记后再开开关 → 重建（H1 + 本块）；笔记不存在时关开关 → 静默无报错、不建文件
5. 笔记在编辑器打开且有未保存输入时拨开关 → 输入不丢，新块同时合并进脏编辑器缓冲区（vault.process 原子性）
6. 待手动：移动端开关行为；多设备先后开同一开关不产生重复块（插入幂等已有单测，活体同步待验）
7. 空目录（vault 根）首建 → 笔记落根目录、不产生垃圾文件夹（终审 Important 2 修复后活体复验通过）
8. `~~~markdown` 包裹的文档示例在增删中保全；tilde 活块、列表缩进块、缩进闭栏、行内代码幻影围栏、未闭合围栏均由单测钉住（终审 Critical 1 修复，活体复验通过）
9. 滚动年热力图与居左（2026-12-21）：heatmap 开关插入 `view: heatmap\nrange: year` = 过去 365 天止于今天（GitHub 式），53 周、summary「Last 365 days · N 🍎 · …」、窗口首日 = 今天−364——滚动语义由单测钉住（解析映射 + 窗口几何），插入/渲染接线与居左已活体验证通过；旧 90d 块关再开即升级
10. 图表排序（2026-12-21，拖拽已移除、仅 ↑↓ 按钮）：按钮重排设置行序，笔记块序立即跟随；块间用户文字与改过参数保全；关再开插回顺序位置；笔记缺失时排序静默 no-op；首行 ↑ / 末行 ↓ 禁用；坏 statsOrder 加载净化
11. 默认全开 + 首装物化（2026-12-21）：新装（或无 stats 字段的旧 data.json）加载后 5 开关显示开，统计笔记自动建好、含全部 5 块按默认序、不自动打开；已存在的笔记不被触碰；全关后重启不重建；删笔记后重启不补回（不对账）

## 9. Presence 端到端加密（E2E v2，2026-12-23）

纯逻辑层已由 vitest 覆盖（加密往返/篡改/重放/模式矩阵/错钥匙聚合/配对 v2）。**桌面活体已于 2026-12-23 经 CDP 自动化验证通过 16/16 断言**（/tmp/at-gui/e2e-verify.mjs + e2e-verify-extra.mjs，独立密封实现 + 合成 peer；期间抓出并修复 ReplayGuard 相等 seq 误拒真缺陷——停止广播的 peer 应转灰而非消失）。剩余手动项见各条标注：

1. ✅ 双 vault 加密房间互看（自动化：真实插件 + 合成密封 peer）；relay 只见密文信封（room 响应成员仅 id/personId/device/seenAt/payload）
2. ◐ 私袋按人投递：接收侧活体验证通过（发给我的标题送达、发给别人的客户端丢弃）；发送侧 opt-in 勾选 UI 路径待手动（单测已覆盖 buildPresenceMessage 门控）
3. ✅ sync-focus 走 v2：邀请密封传输 → offer 行出现 → Join 锁定承诺（guest=joined）；到点让位全链路待手动补验（v1 路径已验，v2 仅传输层不同）
4. ✅ relay 重启 → 一个轮询内房间重建
5. ✅ 版本错配响亮失败：加密客户端连明文 relay → 连接点红
6. ✅ 错钥匙：连续失败 → 连接点红 + 一次性「room key does not match」Notice；正确钥匙恢复 ok
7. ✅ 双轮换踢人：旧 token 空 404、插件响亮失败；新 token + 新钥匙重建后互看恢复
8. 待手动：配对导入模式切换 UI（降级/升级确认框文案、Replace 原子三件套、Keep mine、自粘贴拒绝）——决策矩阵单测已钉，确认框胶水待活体
9. 待手动：设置细节 UI（Room key 遮蔽、坏钥匙 Notice 回弹、Restore 保留 roomKey、Test connection 模式感知）——纯逻辑单测已钉
10. 待手动（ubuntu 服务器）：install.sh 幂等保 RELAY_MODE、encrypted 健康检查走 v2、RELAY_ROTATE 换 token、非法模式拒启——沙盒干跑 5 用例已过
11. 待手动（用户设备）：移动端 WebCrypto 活体，iOS/Android 各一台进加密房间互看
12. 待手动：多设备叙事——同 vault 第二台设备经 data.json 同步自动进房；独立 vault 粘贴配对 v2 进房

## 10. Presence 房间 UX + 席位凭证（room-ux，2026-12-24）

纯逻辑层已由 vitest 覆盖（席位 ticket 跨实现一致、S/I 严格解析、probeVerdict 矩阵、注册状态机 TOFU/绑定/吊销、小文件原子写/损坏降级/内容红线/legacy bans 忽略、relay 集成踢人闭环（模型 B：只吊销不封禁）/403 分形/重建/轮询零磁盘、client 席位头/403 长退避/老 relay 指路、设置三分支/房主踢人语义、install.sh 沙盒干跑）。桌面 CDP 活体项见下（✅ 已自动化 / ◐ 部分 / 待手动）：

1. ✅ 配置串 S 建房（2026-12-24 CDP 活体：Create a room 粘 S → 探测 ready → 生成钥匙+房主席位 → 房间卡片，settings 全填充、isOwner true）
2. ✅ 邀请加入（活体：owner Copy invite string 557 字符 → 合成成员粘 I 注册席位 POST 200 → 双方互看）；Replace/Keep mine 与粘 S 指路/旧 I 拒绝由单测钉
3. ✅ 踢人（活体：owner ✕ kickMember → 成员 403 revoked + 槽位删、房主无感；被踢者「you have been removed from this room」Notice + failed）。**活体抓出并修复 Critical**：Obsidian requestUrl 对 403 抛异常且 error 无 body → 适配器归一 status 0 使 403 分形/长退避/Notice 失效；修复为 relay 加 X-Seat-Error 头镜像 + httpResultFromError 重建（单测 + 活体复验通过）
4. ✅ 重建彻底重来（活体：Rebuild → 新钥匙+新席位、旧席位全 revoked、旧邀请合法信封 POST 403 revoked、连接恢复 ok）
5. ✅ 老 relay 指路（活体：无席位老 v2 假 relay → 「relay version too old — re-run install.sh」Notice + failed）
6. ✅ 已配置迁移（活体：ownerToken 空时 rebuildRoomFlow 强制弹 SetupModal 粘 S；老 relay 连接 failed + 指路）
7. ◐ 房主名册行（活体：getRoomSeats 只返回 {seats} 无 bans、kick 后席位 revoked 更新、未绑定席位行 UI ✕→Revoke 吊销成功、全页无 Banned 行/Allow again；模型 B 无封禁行）；非房主 ✕ 忘记联系人的 UI 点击路径待手动（渲染与 host 方法单测已钉）
8. 待手动（ubuntu 服务器）：install.sh Linux 活体——双 token 生成/幂等保留、RELAY_ROTATE 只换 roomToken、RELAY_OWNER_TOKEN seed、状态目录权限、admin/seats 健康检查、S 打印可解析（沙盒干跑 5 用例已过，真实 systemd 待活体）
9. 待手动（用户设备）：移动端 HMAC/WebCrypto 活体——iOS/Android 各一台签发/验证席位 ticket、进加密房间互看
10. 待手动：多设备——同 vault 第二台设备经 data.json 同步自动带钥匙+席位进房；独立 vault 粘 I 进房；同 personId 多设备席位绑定不误拒
11. ✅ 踢人模型 B 活体（2026-12-25 CDP，本地模型 B relay 127.0.0.1:8788，dev-vault 房主 + test-valut 成员双实例）：1. UI ✕→确认框（新文案：吊销席位＋新邀请即回＋备用券 7 天＋彻底锁死靠 Rebuild）→Remove→被踢者「you have been removed from this room」Notice + relayUrl/seatId/联系人/Peers 全清、设置页即时切回 Create/Join；2. 房主 Copy 新邀请→成员 Join 粘贴→单条 imported 通知 + 连接 ok + 双方互看，无「导入＋已被移除」矛盾；3. 旧吊销邀请 Join→单条「this invite is no longer valid」通知且配置不应用；4. 名册无 Banned 行/Allow again、admin/seats 无 bans 键、只 GET 注册的未绑定席位行 UI 可吊销；5. Rebuild 新文案（无 ban list kept）→旧席位全 revoked（含房主旧席位）+新钥匙+房主连接 ok+成员粘重建后新邀请回房 ok

## 完成后

把结果（通过/问题清单）反馈给会话，由会话更新登记簿「GUI 验证剩余手动项」条目；发现的新问题按登记规则另立 [open] 条目。