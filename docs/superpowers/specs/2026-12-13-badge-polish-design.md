# 注意力徽章二期微调 —— 设计（2026-12-13，短设计）

功能 2 合入 main（0b166a9）后用户真实使用反馈的六条微调，一批完成

## 1. 意图

用户上手后提出：任务徽章要能单独关、计数形态要可选（×N 或重复苹果）、字号太小要正常、子行芯片间距宽要分析并局部修、休息待开始时右键启动专注被拒的体验要修

## 2. 目标 / 非目标

1. 新设置 `showTaskApples: boolean`（默认 true）：只关任务行尾徽章，标题徽章不受影响；总开关 `showAttentionBadges` 仍管全部
2. 新设置 `taskAppleStyle: 'multiplier' | 'repeat'`（默认 multiplier）：multiplier = `🍎×3`（排版乘号 ×）；repeat = `🍎`.repeat(count)，**不设上限**，repeat 形态允许换行（CM widget 与阅读 span 加 `at-badge-repeat` 类、white-space: normal），multiplier 保持 nowrap
3. `.at-badge-task` 字号 0.75em → 1em（继承任务文字），弱色保留
4. 子行间距局部压缩：给苹果子行加识别类 `at-child-line`（阅读侧复用 sections zip 按源行判定、实时预览侧 CM 行装饰），styles.css 仅对该类下的 dataview 三种芯片（inline-field-key / inline-field-value / inline-field-standalone-value）把左右 padding 压到 2px；**子行格式契约不动**
5. 休息态（shortBreak/longBreak，待开始或进行中）右键/命令启动专注 → 隐式 `skipBreak()` 再 `startFocus()`，不弹框不写记录（skipBreak 本就不写记录）；专注态（运行/暂停）仍拒绝，Notice 文案改为区分休息/专注的准确措辞
6. 三语 README 同步：设置表两行新设置、Usage 补隐式 skip 行为说明

非目标：不改记录行/子行格式契约；不动标题徽章机制；不做 repeat 上限；不改 toggle 命令休息态语义（休息时按 toggle 仍启动休息）

## 3. 方案取舍

1. 子行间距（用户选 2）：① 不动（dataview 全局芯片风格一致）② **选中：识别类 + 局部 padding 覆盖**（两视图生效；代价=依赖 dataview 类名，其改名则装饰静默失效，纯外观风险）③ 改子行格式把苹果移出字段（缝减半但动对外契约三件套，代价最大，弃）
2. 休息态启动（我拍板、用户认可）：① **选中：main 层隐式 skipBreak**（引擎门禁不动，skipBreak 现成归 idle 且不写记录）② 引擎层 startFocus 放宽（动状态机核心，既有单测面大，弃）③ 弹框确认（多一步点击，违背用户「直接开始」诉求，弃）
3. 设置形态（我拍板、用户认可）：总开关 + 任务独立开关 + 形态下拉三件；弃「单下拉管全部」（关任务与换形态是正交意图）

## 4. 间距根因（实测 dataview 源码，回答用户追问）

方括号字段渲染 key+value 双芯片相邻（芯片间 8+8=16px 纯 padding），圆括号字段只渲染单 value 芯片；子行苹果段叠双芯片 padding（苹果到开始时间夹 32px padding+值宽），开始时间到 `-` 仅 8px+空格、log 双圆括号芯片间 8+空格+8——故只有苹果段显宽。局部覆盖压的正是这些 padding

## 5. 约束

品牌规则（用户可见禁 pomodoro）；契约三件套不动；vitest TZ 钉不动、合入前 TZ=UTC 复跑；lint 0 error、warning ≤ 基线 2；minAppVersion 不动；纯逻辑（形态文案、子行判定正则）零 obsidian import 走 TDD

## 6. 留给施工方

识别类名/芯片 padding 具体值（2px 为提案）、Notice 措辞、设置描述文案、CM 行装饰与 widget 共存实现细节

## 7. 已拍板

用户 2026-12-13 对话：六条诉求原文 + 「所有点都没有问题、没有要否决」+ 子行间距选局部压缩；我拍板：× 字形、repeat 无上限可换行、字号 1em 弱色保留、main 层隐式 skip、三件设置形态