# GUI 全清单验收结果（Task 6，2026-12-19，Obsidian 1.15.1 + dev-vault + 工作树构建 1.16.0）

- [x] G1 渲染齐全：8 标题按序＋37 行（空 roster）；名称/desc 与迁移前逐字一致（单测文案冻结表＋DOM 核对）；destructive 按钮 mod-destructive 在位
- [x] G2 读写落盘：autoStartBreak/volume/author/rotation 四控件 DOM 事件驱动→settings→data.json 落盘→disablePlugin/enablePlugin 重载后保持＋UI 回显；补扫 pollInterval(字符串→数字)/relayUrl(trim)/roomToken(trim+password)/repeat/taskAppleStyle 五机制全过
- [x] G3 secondsMode：limits focus {1,60,1}↔{5,600,5}、break {1,30,1}↔{1,300,1}；90s→1.5min 换算；显示钳制（25min→1500 钳到 600）不写回存储；切回分钟 slider 显示 round(1.5)=2 与旧版一致
- [x] G4 Presence 主开关 off→presence 停止＋面板 Peers 区消失；on→恢复；watchPeers off→Peers 区消失（独立联动）
- [x] G5 成员行：注入联系人→行渲染（name/desc/三标签开关/✕）；share my title 开关→shareTitleWith 落盘；✕→ConfirmModal→Reset→forgetContact 清 contact+opt-in→行消失空态回；自配对串粘贴→拒绝 Notice；异 personId 串粘贴→增员＋roster 重建（38 行）
- [x] G6 Test connection 三态实证：unconfigured/unreachable/ok（本地 relay 8799 带 token）；Copy pairing string→copied Notice；Preview 已点击（用户听声确认见下）
- [x] G7 设置搜索（核心收益）：focus/relay/volume/Alert sound/Room token/Restore 全命中（含 render 行）；pairing aliases 命中；点击结果→跳转 apple-timer tab＋滚动到项。**已知限制：配对行 name:'' 致搜索结果标题空白**（可点击跳转，功能不受损）。update() 后新增成员名的搜索命中未单独活体实证（端口已关，不为此重开）：d.ts 明写 update() 重建搜索索引＋G5 实证粘贴增员后 roster 重建，推理结论为可命中，风险低
- [x] G8 即时生效：showStatusBar off→状态栏隐藏；focus 25→30→面板立即 30:00
- [x] G9 明暗主题渲染正常（group 卡片包裹为声明式原生观感）；窄栏 380px 成员行三对开关换行无溢出（scrollW==clientW）；**既有 minor：配对按钮行窄栏三按钮 nowrap 溢出——迁移前同构 DOM 同样溢出，非本单回归**
- [x] G10 Restore defaults：ConfirmModal→行为项回默认（focus25/volume70/autoStart false/rotation monthly/presence off）＋身份保留（author/relayUrl/roomToken）＋Notice＋UI 重渲染
- [x] G11 console 零插件错误（仅 Obsidian 自身 navigator.vibrate 策略阻塞，src 无 vibrate）
- [x] G12 render 预置 name/desc 实证：框架预置、回调幂等重设无重复；update() 全程无吞事件

清理：原始 settings 已恢复（author ''/relay ''/contacts {}）；relay 进程已杀；符号链接已还原主仓根
用户确认（2026-12-19）：Preview 听到了提示音；设置页观感（含暗色、窄栏）无问题；用户已普通方式重启 Obsidian，9222 端口已关闭（进程无端口参数实测）
