# CLAUDE.md（项目级：obsidian-apple-timer）

## 品牌用词规则（本仓库最高优先）

- 本项目品牌为「苹果钟 / Apple Timer」，采用番茄工作法理论但**拒绝使用 pomodoro 一词作为品牌或 UI 文案**（用户 2026-12-01 指示：番茄钟一词烂大街，本插件要做成苹果钟）
- **一切用户可见字符串禁止出现 pomodoro**：设置项名称与描述、命令名、右键菜单项、Notice、弹框标题与正文、面板/状态栏文案、README 正文、日志文件名（不轮换时为 `apple-log.md`）
  - 替换词约定：单次专注 = focus session / session；命令与菜单用「Start a focus session for …」；计数语境可用 apple（与 🍎 标记、苹果串一致）
- **例外（市场检索关键词，用户 2026-12-01 品牌决策保留，spec §1）**：`manifest.json` 的 description 与 README 首句保留 "Pomodoro Technique" 一词，保证搜 pomodoro 的用户能发现本插件；README 免责声明按 spec §11.7 原文保留 "pomodoro (tomato) metaphor" 措辞。若用户日后要求连这两处也去掉，以新指示为准并同步改 spec
- 内部标识符（函数名、变量、注释）新代码一律避开 pomo/pomodoro 命名；改动旧代码时顺带清理
- 数据格式不受本规则影响：🍎（focus 行）/🍏（break 行）标记、`apple-` 块引用前缀、字段名（start/end/dur/status/kind/anchor/author）维持现状；解析层对历史 `^pomo-` 块引用保持兼容

## 记录格式变更须知

- 记录行格式是对外契约（dataview 查询、README 样例、解析兼容层）：任何改动必须同步 ①tests/recordFormat.test.ts 的 round-trip 与 legacy 用例 ②README Data format 节 ③解析层对旧格式的兼容
- dataview 实测结论（2026-12-01 + 2026-12-09 活体验证，改动格式前必读）：字段必须空格分隔（相邻括号丢隔位字段）；时间值用 `YYYY-MM-DDTHH:mm:ss±HH:mm`（dataview 解析为日期对象：排序/比较按真时刻、渲染转观看者本地时区；须一次性配置 Dataview → General → Date + Time Format 为 `yyyy-MM-dd HH:mm`，否则 chips 回落 dataview 默认乱样式——2026-12-01 记的「T 格式乱样式」正是该默认渲染而非 T 格式本身）；带偏移不带秒、空格分隔带偏移的变体 dataview 不解析（退化为裸字符串），写入层禁止产出；一页多行同名字段在 DQL 里聚合成列表（逐行查询用 dataviewjs `file.lists` 或 FLATTEN）；`task` 键名被 dataview 列表内建属性占用（故用 `anchor`）；方括号 `[key:: v]` 会在阅读视图显示键名、圆括号不显示

## 开发流程约定

- 纯逻辑（src/timer、src/format、src/records 的 format/stats、src/anchor/taskLine、src/ui/viewHelpers）零 obsidian import，vitest 单测走 TDD；obsidian 胶水层手动/自动化验证
- 测试环境 obsidian 包由 tests/obsidian-stub.ts 经 vitest alias 顶替（npm 包无运行时代码）
- 仓库根 `.npmrc` 钉了 `legacy-peer-deps=true`，**不要删**：obsidian 类型包对 `@codemirror/*` 的 peer 版本精确钉死、随 Obsidian 应用升级漂移（1.14.4 钉 view 6.43.13），而插件代码需要自己的 CodeMirror 版本（现 view ^6.44.3）；obsidian 包无运行时代码，跳过 peer 校验安全。锁文件按此模式生成——少了该设置，裸 `npm ci`（CI、新工作树）会直接 ERESOLVE（2026-12-13 实测，修复 3b7595f）
- GUI 自动化验证工具链在 /tmp/at-gui/cdp.mjs（Obsidian --remote-debugging-port=9222 + 原生 CDP）；用完必须让用户以普通方式重启 Obsidian 关闭端口
- **功能文档/设置文案/已知限制改动必须三语 README（README.md / README-CN.md / README-JP.md）同步**；收尾自查：三语各 grep 一遍改动关键词、链接一律绝对 URL（先例：CN/JP 缺整节 Focus together 自 1.14.0 漏到 2026-12-19 才补，1d5df56）
- 用户级约定（工作树、合并入 main 不 push、followups 登记簿等）见 ~/.claude/CLAUDE.md

## 发布约定（社区插件市场，2026-12-10 首次上架实测）

- **发布 tag 用裸版本号，禁止 `v` 前缀**：目录按 `manifest.json` 的 version 字面值去找同名 tag 的 Release，`v1.3.0` 永远匹配不上 `1.3.0`，自动审查直接报「No release matches your manifest version」并挡住上架。`.github/workflows/release.yml` 的触发 glob 已改为 `[0-9]*`，verify 步骤会显式拒绝带 `v` 的 tag 并提示重打——不要改回 `v*`
- 发版三处版本号必须同步：`manifest.json`、`package.json`、`versions.json` 补一行 `"<version>": "<minAppVersion>"`（tests/versionMeta.test.ts 守着第三处）
- Release 一律由 CI 产出（tag 触发 → build + test + 校验 tag 与 manifest 一致 → 挂 main.js / manifest.json / styles.css），不要手动建 Release
- **本地测试通过 ≠ CI 通过**：CI runner 是 UTC，开发机在东八区。涉时区断言推 tag 前复跑确认确定性（vitest 已钉 `env.TZ = 'Asia/Shanghai'`，外部 TZ 变量不生效，`TZ=UTC npm test` 实为同 TZ 复跑）；真要多 TZ 实证用临时 config 覆盖 env.TZ（先例：vitest.ny.config.mts 模式）。钉子别删——记录行契约断言里的字面量 `+08:00` 与三语 README 示例对齐，靠的就是它
- 两条 workflow 各司其职：`release.yml` 只在 tag push 时触发（产出 Release）；`ci.yml` 在**每次 push main 与所有 PR** 上跑 npm ci → lint → test → build → 版本一致性门禁（2026-12-10 新增；2026-12-13 的依赖冲突 ERESOLVE 正是被它拦下）。CI 在推送之后才跑，所以合并入 main／推 tag 前务必本地跑一遍 `npm test && npm run build`
- 提交入口是 https://community.obsidian.md （Obsidian 账号登录 → 关联 GitHub → 认领 id），**不是**往 obsidianmd/obsidian-releases 提 PR（老流程已废）。只有首个版本要手动提交，之后发新 Release 客户端自动拉取；自动审查报错时修复必须发**更高版本号**的新 Release，不能改已发布的 tag
- 上架后改 README **不需要发新版本**：目录渲染的是默认分支 HEAD 的 `README.md`，提交推送即生效
- **README 里所有链接必须用绝对 URL**：目录只重写图片的相对路径，普通相对链接（`../../releases`、`README-CN.md`、`LICENSE`）会解析到 community.obsidian.md 域名下并 404
- 插件 id `apple-timer` 已在目录认领范围内确认唯一（2026-12-10 比对全量 11456 个插件）；id 不可改，改了等于换插件
- **命令 ID 不要带 `apple-timer-` 前缀**：Obsidian 会自动把命令挂在插件 id 下，前缀重复会变成 `apple-timer:apple-timer-toggle`。上架后改命令 ID 会静默清掉所有用户已绑的快捷键，属破坏性变更
