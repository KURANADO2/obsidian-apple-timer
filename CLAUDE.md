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
- GUI 自动化验证工具链在 /tmp/at-gui/cdp.mjs（Obsidian --remote-debugging-port=9222 + 原生 CDP）；用完必须让用户以普通方式重启 Obsidian 关闭端口
- 用户级约定（工作树、合并入 main 不 push、followups 登记簿等）见 ~/.claude/CLAUDE.md
