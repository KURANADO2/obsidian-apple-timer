# P4 打磨打包设计（性能＋果园 minors＋面板统计一致性＋措辞流程）

日期：2026-12-20 ｜ 状态：已获用户批准（会话内逐项判定「认可」）
交接简报：/tmp/handoff-polish-p4-perf-ux-20261220.md ｜ 分支：worktree-polish-p4-perf-ux（baseRef=head，main=3f93cb5）

## 1. 意图与背景

功能冻结后的 P4 打磨层：全部为登记簿在案的低严重度改进，不做任何新功能。版本号不抬，合入本地 main 不 push 不打 tag。

## 2. 目标 / 非目标

- 目标：A 性能 3 条、B 面板今日统计走全量索引、C 果园 minors 4 条、D est-badge 剩余 2 条、E 措辞流程 2 条、F 人工验证清单整理（只整理不执行）
- 非目标（防 scope creep，git diff 须证未顺手改）：sync-focus 3 minors＋join 守卫＋released 横幅、面板组件化测试基建 3 条、P1 终审延后 2 条（M2 残留双计/C1 罕见边缘）、果园交叉淡入（销单时重新登记 [open]）、设置页子页面、UI 本地化、移动端真机执行
- 反目标：记录行格式契约零触碰；命令 ID 零改动；lint 0/0 不回潮；既有测试基线（1192+3）只增不减

## 3. 硬约束

品牌禁 pomodoro（用户可见字符串）；三语 README 同步（D11）；`.npmrc` legacy-peer-deps 与 vitest env.TZ='Asia/Shanghai' 不删；纯逻辑层零 obsidian import、TDD；GUI 抽验走 /tmp/at-gui/cdp.mjs（9222 须用户同意，dev-vault 符号链接临时重指、验完还原，禁调 view.setMode）。

## 4. 逐条设计（含已批准的取舍）

### A1 BadgeRegistry.flush 模型未变短路（src/ui/badgeRegistry.ts:156）

- 新增纯函数 `badgeModelSignature(model: BadgeModel | null): string`（src/records/badges.ts）：路径排序＋每笔记 count/minutes＋任务键排序序列化，null 有专属签名
- flush 里对 **effective**（tasksEnabled() ? model : null）算签名，与上次已 dispatch 的签名比较：相同则跳过 CM dispatch 循环；不同才逐 view dispatch 并记录新签名
- **只短路 dispatch**：lastModel 更新、syncBodyClass、readingPass、titlePass、watchPreviews 照常——改估算不改 BadgeModel 却影响阅读侧渲染；开关翻转时 effective 签名必变，dispatch 不会被误吞。**修订（终审 Important 1，2026-12-20）**：原稿「切 taskAppleStyle 只影响阅读侧」断言有误——CM 侧 build() 同样读 taskAppleStyle，故短路键纳入 style（`签名|style`），风格翻转必 dispatch，实时预览与阅读视图同步换形态
- 新 view 经 add() 拿缓存模型的路径不受影响
- 测试：新建 tests/badgeRegistry.test.ts（现无覆盖），钉「模型未变不 dispatch、变了才 dispatch、开关翻转必 dispatch、readingPass 不被短路」

### A2 TaskFactIndex 同键 inflight 合流（src/records/taskFacts.ts）

- 已核实：RecordIndex.getAllRecords 的 inflight（src/records/index.ts:30–42）已覆盖 apple-stats④ 本意，销单注明即可
- 残留冗余：多个 calibration 块并发 render 各自调 getFacts；原注释「Deliberately no inflight coalescing: the stats block render is the single caller」的前提是调用点唯一，不构成正确性约束
- 修法：照 RecordIndex 先例加 inflight，键 = paths.join('|')（anchorPaths 已排序，同批 render 路径集确定相同）；同键并发共享一个 Promise，异键不共享（罕见，缓存按路径幂等，prune 只影响缓存命中不影响已返回值）；更新注释说明合流口径
- 测试：tests/taskFacts.test.ts 补并发用例——同路径集两个并发 getFacts 只产生一轮 per-file stat/read

### A3 readingPass TreeWalker 预过滤（src/ui/badgeReading.ts:141）

- 已核实 EST_FIELD_RE = /\s*\(est::[^)]*\)/g，字面量 `(est::` 是不变前缀（紧凑变体 `(est::2)` 同样命中）
- stripEstimateText 调用前加 `li.textContent.includes('(est::')` 守卫；code/pre 里的假阳性只多走一次 walker（walker 自身仍拒绝 code/pre/.at-badge-task 子树），正确性不变
- 测试：钉「含估算的 li 照剥、不含的 li 不建 walker（spy createTreeWalker 计数）、徽章渲染结果不变」

### B 面板今日统计改走 RecordIndex（src/main.ts:921 loadTodayBaseline）

- 读源从 store.readToday(now)（单 rotation 文件）换成 recordIndex.getAllRecords()，computeTodayStats（=stats.ts todayStats，谓词不变）直接吃 IndexedRecord[]（SessionRecord 超集，形状兼容）
- **同步 API 形状不变**：getTodayStats 仍同步返回内存 todayStats；跨午夜归零＋异步重载＋refreshUI 通知的现行语义原样保留
- **M2 机制原样保留**：todayStatsGen 序号＋有界重读（≤4 次）循环不变，只换读源；写入成功才增量（M1）不动
- **已批准的边缘行为变化**：recordFolder 为空/纯空白（未配置）时索引短路返回 []，面板今日数归零——与热力图口径一致（一致性正是本条目标）；此前 readToday 仍读得到根目录轮换文件。设计稿明文注明，测试钉住
- 收益：当天中途改 rotation 的记录分裂、iCloud 冲突副本去重，面板与热力图同源同数
- 测试：tests/todayCounter.test.ts 壳补 recordIndex fake——钉「基线来自索引（跨文件/去重后的数）、跨午夜归零＋异步刷新、gen 竞态重读语义保留、空文件夹归零」
- 收尾：docs/superpowers/specs/2026-12-11-apple-stats-block-design.md §6 第 7 条标注已修复（②M1 写入失败计数已随 P1 修复，顺带注明）

### C 果园年视图 minors 4 条

- **C①** tests/orchard.test.ts:48–56 归年边界：固定 +08:00 字面量在纽约等时区下两条记录同归一年、边界失去意义。改为按运行时区构造本地年界时刻（Date(Y,11,31,23,59) → Date(Y+1,0,1,0,0) 一带），断言按 startMs 归年；任何时区边界都有意义（已批准）
- **C②** src/records/orchard.ts:297–298 fallen front：y 上限 GY+12 → **GY+8**（GY+3+frnd()*5），k 上限 1.04 → **1.0**（0.92+frnd()*0.08）。核算：stage3 scale 1.1 下最远叶尖 ≈334+(8+12.5×1.0)×1.1≈356.6 < viewBox 360，不再裁切；back 排不动。测试钉 front y≤GY+8、k≤1.0（大样本随机种子遍历）
- **C③** src/records/orchard.ts:245 phyllotaxis 兜底 margin 6→**9**（≥该档苹果最大半径 ~8.5，口径与 CANOPY_MARGIN 的叶尖留白一致）；**保留兜底路径**（已批准：删除失去安全网）。测试：构造小 canopy 使 ladder 全档失败落入兜底（placeApples([[180,148,20,20]],120,seed)），断言全部点 insideCanopy(margin 9)
- **C④** src/ui/orchardShared.ts appleGroup：onPick 非 null 时 outer g 加 tabindex=0/role=button/aria-label=tooltip＋keydown Enter/Space（preventDefault 防滚动）触发 onPick；onPick=null（面板小树枝）不加任何属性。共享 builder → 周果园可点果同步获得键盘可达（已批准，口径一致）；未来日果 onPick=null 自然排除。styles.css 补 :focus-visible 轮廓（SVG g 无默认焦点环）。测试：DOM 钉属性与 Enter/Space 触发、null 不加；**GUI 抽验需 9222（用户同意后才做；不在场列清单等确认，不得跳过宣布完成）**
- 交叉淡入不在本单：销单时重新登记为新 [open] 可选条目

### D est-badge-icon 剩余 2 条

- **D10（③剥掉的阅读视图文本不还原）：维持现状不修**（已批准）。理由：Obsidian 无公开 preview 强制重渲染 API；WeakMap 记原值再还原引入第三条 DOM 变异路径、边缘更多；症状重开笔记即自愈；spec 风险节已记录。销单注明
- **D11（④设置描述）**：src/settings.ts:321 'Show apple counts on task lines' 描述补「同时隐藏 🎯 估算徽章」语义（英文文案，如 '…; also hides the 🎯 estimate badge'）；三语 README 徽章散文段（EN:296/CN:294/JP:294 一带）各补一句同步；设置表行无描述列、不动

### E 措辞 / 流程 2 条（只改措辞，不改流程步骤）

- **E①**：项目 CLAUDE.md「本地测试通过 ≠ CI 通过」条与 .claude/skills/publish/SKILL.md:57 的「TZ=UTC npm test」措辞改为「复跑确认确定性（vitest 已钉 env.TZ，外部 TZ 变量不生效）；真要多 TZ 实证用临时 config 覆盖 env.TZ（先例 vitest.ny.config.mts 模式）」。复跑步骤本身保留
- **E②**：项目 CLAUDE.md 开发流程节加硬规则「功能文档/设置文案/已知限制改动必须三语 README（README.md/README-CN.md/README-JP.md）同步，收尾自查清单列明」（先例：CN/JP 缺整节 Focus together 直到 1.14.0 后才补）

### F 人工验证清单整理（只整理，不执行）

- 登记簿「GUI 验证剩余手动项」6 项整理成可执行清单文档存 docs/（含移动端抽查要点：声音解锁、后台计时、窄屏面板、触摸目标；dev-vault 夹具引用 Tasks Test.md / DV Test.md / test-sound.wav）
- 真机/真人执行由用户做，台账条目保持 open 不销

## 5. 验收标准（沿简报）

1. npm test 全绿（基线 1192+3 只增不减）；TZ=UTC npm test 复跑确认确定性；build 干净；lint 0 error/0 warning
2. A/B/C/D 每条有测试或「评估后不修」注明；B 跨午夜归零与同步形状有测试钉住；C④ GUI 抽验（9222 须同意）
3. E 两处措辞到位且 publish 流程步骤未动；F 清单落盘 docs/
4. 三语 README 同步（D11）；范围外条目 git diff 证未顺手改
5. 合入本地 main（pull → merge → 复跑门禁 → ExitWorktree），不 push；版本号未抬

## 6. 留给施工者的细节

- 签名函数的序列化格式、inflight 键的具体实现、测试 fake 的搭法照既有先例（recordIndex.test.ts / todayCounter.test.ts 壳 / statsBlockRegistry.test.ts DOM stub）
- C② 的 frnd 消费序列变化会移动既有落果坐标（确定性布局允许：同一数据重渲染稳定即可，历史截图不保证逐像素一致）；C③ 同理仅影响兜底档
- 销单职责与重新登记（交叉淡入）见简报末节