# 苹果钟（Apple Timer）

**语言**：[English](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/README.md) · 简体中文 · [日本語](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/README-JP.md)

一款精美的 Obsidian 番茄工作法计时插件——侧边栏环形进度面板、声音提醒、可选的专注标题、dataview 友好的 Markdown 记录、任务锚点关联。开始第一个专注时段无需任何配置：标题可不填，完全离线运行，不收集任何遥测

> **苹果钟（Apple Timer）是一个独立开源插件，玩的是 pomodoro（番茄）比喻的文字游戏，与 Apple Inc. 无任何关联、未获其认可。** 名字把番茄换成了苹果——🍎 取代 🍅——是一个水果文字游戏品牌

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/panel.png" alt="专注进行中的侧边栏面板：倒计时圆环、任务锚点、标题输入、时段按钮、循环圆点与今日小结" width="340">

## 功能特性

- **环形进度面板**——SVG 倒计时圆环、阶段标签、当前循环的苹果串（可经 **Cycle display** 切换为绘本小树枝）、今日小结（`N done · M min today`）
- **状态栏迷你计时器**——专注时 `🍎 12:34`，休息时 `🍏 04:32`；点击打开面板；可关闭
- **可选标题**——开始专注时段时可填可不填名称（标题永远不是必填项）
- **完整的时段纪律**——暂停/继续、放弃（按实际经过分钟数记录）、跳过休息、`Interrupted +1` 计数（运行中的计数显示在按钮上，并写入记录的 `interruptions` 字段）、每 N 个专注时段一次长休息
- **进度日记**——每个完成的专注时段后可选答一句「推进了什么」，注记落在记录行下；三个月后回看，不只知道投了多少分钟，还知道那些分钟换来了什么
- **任务锚点**——在任意 `- [ ]` 任务行上右键，开始带锚点的专注时段；会追加 `^apple-xxxxxx` 块引用（后续时段复用；旧的 `^pomo-…` 引用继续有效），时段完成后在任务下写入一行小结子行。任务文本本身永远不会被修改
- **Markdown 记录**——每个完成的专注时段都以 dataview 友好的列表项追加到 `Apple/YYYY-MM.md`（轮换：无/每日/每月/每年）；完成的休息也会记录，以 🍏 而非 🍎 标记；只追加写入，对 iCloud/git 同步的库安全
- **统计代码块**——在任意笔记内用 `apple-stats` 块直接渲染 GitHub 风格的专注热力图、年树、周果园或中断复盘，零依赖（无需 Dataview）；见[统计代码块](#统计代码块)。**设置 → Stats** 里每种图一个开关，插件替你把块写进专属统计笔记，无需记关键词；见[统计笔记](#统计笔记)
- **中断洞察**——每次 `Interrupted +1` 可选速记（带一键最近原因 chips），再用 `view: interruptions` 块排行什么在拉走你、画时段分布、拆内部／外部；见[中断统计](#中断统计)
- **注意力徽章**——笔记标题旁累计专注时长、任务行尾累计 🍎 数，双视图覆盖、只读、活体刷新；见[注意力徽章](#注意力徽章)
- **估算 vs 实际**——右键菜单用苹果数给任务做估算（`est:: N`），任务行尾对照估/实，攒满 20 个追踪时段后给出校准结论；见[估算 vs 实际](#估算-vs-实际)
- **声音提醒**——7 种内置 WebAudio 合成音色（不捆绑音频文件），含两段威斯敏斯特校园钟声「School chime (class end)／(class start)」（公有领域旋律）；focus 结束与休息结束可分别选音——默认即「focus 结束 = 下课铃、休息结束 = 上课铃」，开箱还原学校的上下课感觉；或选用库中任意音频文件（mp3/wav/ogg/m4a/webm）；音量滑块；重复 1–5 遍不怕错过；试听按钮；可选桌面通知
- **重启可恢复**——计时器状态持久化在 `data.json`；若 Obsidian 关闭期间专注时段已完整走完，弹窗会询问你是否已完成（不会静默丢弃，也不会重复记录）
- **移动端友好**——不使用 Node 专属 API，`isDesktopOnly: false`；缺失的 API（Notification、AudioContext）静默降级
- **Presence（可选启用）**——在你自建的中继上与同伴互看实时专注状态；默认关闭、可选端到端加密房间、按对共享标题、可选互抄结算记录、无遥测（[详见下文](#presence可选启用)）

## 安装

已上架社区插件市场，直接在 Obsidian 内安装：**设置 → 第三方插件 → 浏览**，搜索 **Apple Timer**，安装并启用（[市场页面](https://community.obsidian.md/plugins/apple-timer)）

需要 Obsidian 1.7.2 或更新版本。[BRAT](https://github.com/TfTHacker/obsidian42-brat) 用户也可以直接添加仓库 URL 安装

手动安装（备选）：

1. 从最新 [GitHub Release](https://github.com/KURANADO2/obsidian-apple-timer/releases) 下载 `main.js`、`manifest.json`、`styles.css`
2. 创建文件夹 `<你的库>/.obsidian/plugins/apple-timer/`，把三个文件放进去
3. 在 Obsidian 中：设置 → 第三方插件 → 启用 **Apple Timer**

## 使用

- **零输入启动**：点击 🍎 侧边栏图标（或运行 *Apple Timer: Start or pause*）——面板打开，以当前笔记为锚点
- **任务锚点启动**：光标放在 `- [ ]` 行上 → 右键 → **🍎 Start a focus session for this task**（代码块里的伪任务行会被忽略）
- **面板**：标题输入框（专注中也可编辑）、Start/Pause/Resume、Abandon、Interrupted +1、Skip break、可点击跳转的锚点展示，以及 *Pick task*——模糊搜索全库所有未勾选任务作锚点（专注进行中锁定——一时段一任务）

| 命令 | 说明 |
|---|---|
| Open timer panel | 打开/聚焦侧边栏面板与标题输入框 |
| Pick a task for the next session | 打开面板与全库任务速选框——纯键盘路径 |
| Start or pause | 空闲 → 以当前笔记为锚点开始；运行中 → 暂停；已暂停 → 继续 |
| Start a focus session for the current task | 锚定到光标所在的任务行 |
| Abandon current session | 以 `abandoned` 状态记录，写入实际经过分钟数 |
| Skip break | 立即结束当前休息 |
| 休息中右键 Start a focus session for this task | 隐式跳过待开始或进行中的休息并启动锚点专注——不弹框、不写休息记录 |

## 数据格式

**记录文件**：`<Log folder>/<轮换文件>.md`——按月轮换（默认）写入 `Apple/2026-12.md`；按日 `Apple/2026-12-01.md`；按年 `Apple/2026.md`；不轮换 `Apple/apple-log.md`。新文件以 `# Apple Timer Log 2026-12` 开头。记录只追加、从不改写；时段归档在**开始**的那天

**记录行**（每时段一行；可选字段为空时省略；字段以空格分隔）：

```markdown
- 🍎 (title:: Write the design doc) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus) (interruptions:: 1) (anchor:: [[ProjectX#^apple-a1b2c3]]) (author:: jing)
```

每个值都是 dataview 内联字段，阅读视图会把整行渲染成统一的字段块：`🍎 Write the design doc 2026-12-01 10:00 2026-12-01 10:25 25 done focus …`。无标题的行跳过标题块、直接以时间块开头——🍎 后的间距两种情况完全一致。**一次性 dataview 配置**：时间戳是带秒和 UTC 偏移的 ISO-8601，dataview 会解析为日期对象；请把 Dataview → General → **Date + Time Format** 配为 `yyyy-MM-dd HH:mm`，字段块才会像上例那样干净（用 dataview 默认格式会渲染成 `10:00 AM - December 01, 2026`）

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/log.png" alt="月日志文件的阅读视图：每个专注与休息行都渲染为 dataview 芯片；中断原因与进度注记以子行挂在记录下；从房间同伴抄来的行带同伴的 author 名" width="760">

休息行以 🍏 开头并携带 `(kind:: break)`；每行都写 `kind`，因此所有行共享相同的列前缀，查询可直接按它过滤。旧版本写出的无 `kind` 历史行会经 🍎 标记解析为专注行，下方代码片段通过 `i.kind !== "break"` 继续将其计入。面板的今日小结**只统计专注行**

```markdown
- 🍏 (start:: 2026-12-01T10:25:00+08:00) (end:: 2026-12-01T10:30:00+08:00) (dur:: 5) (status:: done) (kind:: break)
```

| 字段 | 含义 |
|---|---|
| `title` | 内联字段，无标题时省略；已做净化：`::` → `: `、半角括号 → 全角括号，字段值既不会被误读也不会提前终止 |
| `kind` | `focus` 或 `break`，新行必写——dataview 看不到 🍎/🍏 标记，这是可查询的时段类型 |
| `start` / `end` | 绝对时刻 `YYYY-MM-DDTHH:mm:ss±HH:mm`（写入方本地墙钟 + UTC 偏移、真实秒数）。dataview 解析为日期对象：排序与比较按真时刻、跨时区正确；阅读视图按**观看者本地时区**渲染。dataviewjs/dateformat 里直接做日期运算（`dateformat(start, "yyyy-MM-dd")`、`start >= date(...)`）——旧的 `date(substr(start, 0, 10))` 字符串写法不再适用。字段以空格分隔，因为实测发现相邻括号会让 dataview 隔一个丢一个字段 |
| `dur` | 整分钟数（数字，可直接 SUM）；放弃的时段记录实际经过分钟数 |
| `status` | `done` 或 `abandoned` |
| `interruptions` | 仅大于 0 时写入 |
| `anchor` | 指向锚定笔记的 wikilink，任务级锚点带 `#^apple-…` 块（取名 `anchor` 是因为 dataview 在列表项上保留了 `task` 键名）；从对方抄来的行不带 anchor |
| `author` | 仅在设置中填写后写入；从对方抄来的行带对方的 author，面板今日小结只统计自己 author（或无 author）的行。房间信任模型下的例外：某 peer 的 author 与你的 Author 同名时，其抄来行会计入你的今日小结 |

**中断子行（速记）**：focus 进行中按 **Interrupted +1** 会展开一行可选输入——写下是什么拉走了你，选 Internal（自己想起某事）或 External（有人/外部来找），也可以直接回车/Esc 只计数。速记行还会把你最常用的最近原因显示为一键 chips（填入输入框，分类仍由你选）。每条留了速记的中断以缩进子行紧跟在所属记录行之后追加（记录行本身不变；跳过的中断只计数，所以 `interruptions` 可以大于子行数）：

```markdown
- 🍎 (title:: Write the design doc) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus) (interruptions:: 2)
	- (distraction:: Slack 找我) (type:: external) (at:: 10:05)
	- (distraction:: 想起要取快递) (type:: internal) (at:: 10:17)
```

| 字段 | 含义 |
|---|---|
| `distraction` | 是什么拉走了你；只选分类不写字时省略；与 `title` 同样净化 |
| `type` | `internal`（自己想起）或 `external`（有人/外部来找）；未分类时省略 |
| `at` | 按下按钮时刻的本地 `HH:mm` 字符串（刻意不是日期对象——子行挂在有日期的记录行下） |

子行是自带字段的独立列表项，dataviewjs 可用 `file.lists` FLATTEN 逐条查询。速记只存本地——共享给同伴的记录只带计数。放弃的时段同样带子行；休息行永远没有

**推进注记子行（收尾一句话）**：focus 时段完成时，面板可选展开一行「推进了什么？」输入——答一句话就作为缩进子行追加到该记录行下（在中断子行之后；记录行本身不变）。跳过（Esc、空回车或 Skip 按钮）不产生子行；一条记录至多一条注记。文字与 `title` 同样净化，且注记不带 `at::` 字段，因此绝不会与中断子行混淆。注记只存本地——共享给同伴的记录永不携带。只问完成（done）的专注时段；放弃的时段与休息行不问。可在 设置 → **Ask what moved forward** 关闭

```markdown
- 🍎 (title:: 写设计稿) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus)
	- (note:: 初稿完成，还差数据核对)
```

| 字段 | 含义 |
|---|---|
| `note` | 这个时段推进了什么；与 `title` 同样净化；可像中断子行一样用 `file.lists` FLATTEN 查询 |

**任务子行**（时段完成后写在锚定任务下方，缩进比任务行深一级并跟随其 Tab/空格风格，放弃的时段不写；可关闭）：

```markdown
- [ ] Finish the feature ^apple-a1b2c3
	- [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)
```

**估算字段**（写在任务行上，不是记录行）：右键 → Estimate 会写入 `(est:: N)`——正整数，位置在任务文字之后、`^apple-…` 块引用之前，与其他内联字段一样空格分隔。dataview 可用 `file.lists`（FLATTEN）查询；插件在双视图隐藏 dataview 的估算芯片，🎯 徽章为唯一估算出口（没装 dataview 时阅读视图剥掉原始字段文字）。嵌入与 hover 弹窗保留芯片——那些表面没有徽章补偿重新估算直接替换旧值；custom 弹框留空确认即清除该字段。记录行与任务子行格式不变

**按任务汇总专注**——以 `dataviewjs` 代码块粘贴到任意笔记（文件夹按你的 Log folder 设置调整）：

```dataviewjs
const rows = dv.pages('"Apple"').file.lists.where(i => i.start && i.status === "done" && i.kind !== "break");
const byTask = {};
for (const r of rows) {
  const link = r.anchor || r.task; // r.task covers rows written before the anchor rename
  const key = link ? link.toString() : "(no anchor)";
  (byTask[key] ??= { count: 0, minutes: 0 });
  byTask[key].count += 1;
  byTask[key].minutes += Number(r.dur) || 0;
}
dv.table(["Anchor", "🍎", "Minutes"],
  Object.entries(byTask).sort((a, b) => b[1].minutes - a[1].minutes)
    .map(([t, v]) => [t, v.count, v.minutes]));
```

> 🍎 键名替代了部分社区代码片段使用的 🍅 约定——如果你之前复制过此类片段，把代码里的 emoji 改一次即可

## 自动化

### 从任何地方启动专注（URI 参考）

URL 格式：

```
obsidian://apple-timer?minutes=45&title=写周报
```

任何能打开 URL 的工具都能用：终端、浏览器地址栏、iOS 快捷指令、Raycast、Alfred、Stream Deck、日历自动化。纯本地机制，零网络请求

**参数**（两个都可选）：

| 参数 | 取值 | 行为 |
|---|---|---|
| `minutes` | 正整数 | 钳制到 1～60 分钟（参数永远是分钟，即使面板开着秒模式）；缺省时用面板当前显示的时长（含你先前拨好的一次性时长） |
| `title` | 任意文本 | 专注标题；换行与控制字符会被压平成空格；缺省为空 |

**到达时的行为**：

| 计时器状态 | 行为 |
|---|---|
| 空闲 | 立即开始专注 |
| 休息（待开始或进行中） | 让位给新专注——隐式跳过休息，不弹框、不写休息记录（与右键任务启动完全一致） |
| 专注运行中／已暂停 | 忽略并弹 Notice，绝不中断当前专注 |

注意：URI 启动没有点击手势，完成提示音可能保持静音（浏览器音频解锁限制），属预期降级而非 bug

**各工具用法**：

- **终端（macOS）**：`open "obsidian://apple-timer?minutes=45&title=写周报"`
- **浏览器**：地址栏粘贴 URL 回车，确认「打开 Obsidian」
- **iOS 快捷指令**：新建快捷指令 → 添加「打开 URL」动作 → 粘贴 URL，可放到锁屏/主屏幕。拉起的是手机版 Obsidian 对应 vault 里的插件（须已在手机安装并启用），记录写进手机那个库随同步走
- **Raycast**：搜「Create Quicklink」→ Name 填如 `Start Focus`，Link 填 `obsidian://apple-timer?minutes={argument name="minutes"}` → 以后在 Raycast 搜 Start Focus，回车填分钟数即启动；也可建写死 `minutes=45` 的 Quicklink 一键直达
- **Alfred**（需 Powerpack）：Preferences → Workflows → 新建空白工作流 → 右键画布 Inputs → Keyword（如 `focus`，Argument Required）→ Actions → Open URL 填 `obsidian://apple-timer?minutes={query}` → 连线；以后输 `focus 45` 回车即启动
- **Stream Deck／日历**：把「打开 URL/网站」动作绑定同一 URL；日历事件到点自动拉起

### 订阅时段事件

每次状态变化都会以 `apple-timer:<事件>` 在 workspace 上广播，载荷为 `{ type, snapshot, record? }`——`record` 就是写进日志的同一份对象，仅在 `focus-completed`、`focus-abandoned`、`break-completed` 时携带：

```
apple-timer:focus-started      apple-timer:focus-completed    apple-timer:focus-abandoned
apple-timer:break-started      apple-timer:break-completed    apple-timer:break-skipped
apple-timer:paused             apple-timer:resumed            apple-timer:interruption
apple-timer:interruption-noted apple-timer:duration-edited
```

每秒一次的 `tick` 心跳永不广播。这些事件名是对外契约，不会改名

Dataviewjs：

```javascript
app.workspace.on('apple-timer:focus-completed', (e) => {
  console.log(e.record.title, e.record.durationMinutes)
})
```

Templater：

```javascript
<%* app.workspace.on('apple-timer:focus-started', () => { /* 例如切换勿扰标记 */ }) %>
```

### 全库任务速选

面板的 Pick task 现在模糊搜索全库所有未勾选的 `- [ ]` 任务，条目下方显示文件路径。选中未打开笔记里的任务时，块引用直接补进该文件；开在编辑器里的笔记读写都走活编辑器，绝不覆盖未保存的改动

## 统计笔记

不用手抄代码块：**设置 → Stats** 里每种图一个开关。打开即在 `<Stats note folder>/apple-stats.md`（默认 `Apple/apple-stats.md`）创建专属统计笔记、插入对应的 `apple-stats` 块，首次创建还会自动打开笔记；关闭则删掉对应图的块。热力图开关插入的是 `range: year`——过去 365 天、止于今天（GitHub 式）；手贴的块仍默认 90 天

1. 五个开关：**Heatmap**（热力图）、**Year orchard**（年度果树）、**Week orchard**（周果园）、**Estimate calibration**（估算校准）、**Interruptions**（中断分析），默认全开——首次加载时插件自动建好统计笔记并插入开着的图（不自动打开）；你删掉的笔记或块不会被补回
2. 笔记归你所有：改块参数（`range: 30d`、`year: 2025`）、加标题写感想、挪动块都行——插件只增删你拨动的那个 view 的块，永不删除笔记本身
3. 手动删了块？把对应开关关一下再开即可找回；整篇笔记删了？下次打开开关会重建
4. 修改 **Stats note folder** 不搬迁已有笔记——下次拨开关在新目录找/建（与 Log folder 行为一致）
5. 自己贴的块照常工作；开关只是同一套[统计代码块](#统计代码块)的更易发现的入口

**排序**：用每行的 ↑↓ 按钮排定五种图的顺序（全平台可用，含移动端）。顺序随设置保存、跨设备同步；统计笔记里的块立即跟随，重新打开的图插回顺序中的位置而非追加末尾。块之间你写的文字不受影响

## 统计代码块

在任意笔记里贴一个 `apple-stats` 代码块，即可把专注历史看成热力图——不需要 Dataview 或任何其他插件：

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/heatmap.png" alt="apple-stats 代码块渲染的 GitHub 风格热力图，覆盖过去 365 天的专注时段" width="760">

````markdown
```apple-stats
```
````

参数（每行一个 `key: value`，全部可选）：

````markdown
```apple-stats
view: heatmap
range: 30d
```
````

1. `view`——`heatmap`（默认）、`orchard`（下面的年树）、`week`（下面的周果园）、`calibration`（下面的校准结论）或 `interruptions`（下面的中断复盘）；未知值会回退到热力图，并在块内附一行提示
2. `range`——`90d`（默认；`view: interruptions` 为 `30d`）、`12w`、裸天数，或 `year`（GitHub 式滚动年：过去 365 天、止于今天；仅热力图支持，其他视图附警告并保持各自默认）；上限 730 天；`view: orchard`、`view: week` 或 `view: calibration` 时忽略

热力图的口径：只计**你自己完成的**专注时段——放弃的时段、🍏 休息行、从同伴复制来的行都不计。格子色阶按当前专注时长折算，每满一个时长的分钟数升一档、四档封顶。悬停格子显示日期、次数与分钟数；点击有记录的格子会打开当日日志文件（当前轮换布局下没有对应文件时，改开记录实际所在的文件）。会话完成、日志文件在磁盘上变化、跨日时，块都会自动刷新

## 果园年视图

同一个代码块也可以长成一整棵年树，而非热力图：

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/orchard-year.png" alt="果园年视图：每个完成的专注时段挂一个苹果，放弃的时段落为草地上的落果" width="400">

````markdown
```apple-stats
view: orchard
year: 2026
```
````

1. `year`——要渲染的日历年；缺省为当前年
2. 该年每颗**你自己完成的**专注时段在树上结一颗苹果；**你自己放弃的**时段作为落果躺在草地上。树照样长——落果不惩罚人
3. 一年超过 120 颗苹果时树会聚合：每颗苹果代表 ×k 个时段（k 写在摘要与悬停提示里），而摘要恒显示真实总数
4. 树的大小就是树的年纪：四个生长阶段（幼苗 → 小树 → 成树 → 茂树）由你**全部历史**的完成时段驱动，老用户看一月也不会退化成幼苗；树上挂的果则是所选年份的
5. 悬停苹果或落果显示日期（区间）与次数；点击打开当日日志。笔记开着时新出现的果会渐入，既有果不重播动画

口径与热力图一致：只有你自己完成的专注时段变苹果、只有你自己放弃的专注时段变落果——从同伴复制来的行不进你的果园

## 果园周视图

同一个代码块也可以把本周渲染成一座小果园——7 棵日树横排，共用同一片草地和太阳：

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/orchard-week.png" alt="果园周视图：周一到周日七棵日树，今日高亮、未来日期淡显" width="460">

````markdown
```apple-stats
view: week
```
````

1. 永远渲染**当前日历周**（周一–周日），没有 `week` 参数；`range` 与 `year` 会被忽略，并各在块内附一行警示
2. 一天一棵树：当日**你自己完成的**专注时段结苹果，**你自己放弃的**时段作为落果躺在草地上。单日超过 12 颗苹果（或 4 颗落果）时聚合：每颗果代表 ×k 个时段（k 写在悬停提示里），悬停与摘要恒显示真实总数
3. 7 棵树同龄，由你**全部历史**的完成时段驱动生长（与年树同一套四个阶段）——休息日照样长成满树只是无果，落果不惩罚人
4. 今天的树高亮；未来的日子是淡影占位。悬停过去/今天的树显示日期、次数与分钟数；点击打开当日日志
5. 摘要显示本周日期区间与真实总数；整周无时段时树照常渲染，并附一行 `No focus sessions this week`

口径与热力图、年树一致：只有你自己完成的专注时段变苹果、只有你自己放弃的专注时段变落果——从同伴复制来的行不进你的果园。与面板小树枝（瞬态循环指示）不同，周果园读的是永久日志，每个结算过的时段都留在自己的日树上

## 中断统计

同一个块还能把中断速记变成「到底是什么在拉走你」的复盘：

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/interruptions.png" alt="中断复盘：原因排行、时段分布与内部／外部拆分" width="760">

````markdown
```apple-stats
view: interruptions
range: 30d
```
````

1. 只统计**留了速记**的中断（记录行下的子行）——只计数没写字的跳过项没有原因与时刻可归因，所以摘要写「N 条速记」而非「N 次中断」。放弃时段的速记照算（中断属于时段，不论结局）；休息行永远没有子行
2. 每条速记归属其 `at` 时刻的本地日，跨午夜的中断落到新的一天；`range` 默认 `30d`（比热力图的 90 更聚焦近期），上限 730 天；`year` 会被忽略并附一行提示
3. **原因排行**——原因按忽略大小写归组（`Slack`／`slack` 合并），按次数取前 5、其余归入 `Other`；每行显示最常用的写法与按比例条形
4. **时段分布**——按每条速记的本地小时画 24 根条；最忙的小时在结论句里点名
5. **内部／外部／未分类三段**——分段条加计数；没分类的速记计入未分类
6. 原因排行、时段分布与三段占比始终显示。结论句（「打断你最多的是 X／重灾区时段」）需窗口内满 20 条速记才出现，不足时只提示还差几条、不轻率下结论。有速记但没写过文字原因时，满 20 后显示峰值小时并邀请你写几条
7. 原因绝不出库——复盘只读本地日志；presence 共享照旧只带计数

## 注意力徽章

带锚点专注记录的笔记会显示「注意力去过哪里」：

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/badges.png" alt="笔记标题旁的累计专注时长徽章，与任务行尾的估算对照苹果数" width="475">

1. **标题徽章**——笔记标题旁显示这篇笔记累计吃掉的专注时长（笔记级与任务级锚点都计入），如 `🍎 3h 20m`；hover 显示会话数与总时长
2. **任务行尾徽章**——带 `^apple-…` 块引用的任务行尾显示该任务累计完成的专注颗数，如 `🍎 3`；历史 `^pomo-…` 引用同样计入

两枚徽章在阅读视图与实时预览都显示，并在会话完成、磁盘日志变化、设置保存后自动重算。口径与热力图一致：只计自己**完成的**专注会话；无记录的笔记与任务不显示任何东西。徽章是只读装饰——不修改笔记文本、块引用与光标，标题徽章也不会混入改名后的文件名。开关：**Show attention badges**（默认开）。任务计数可独立关闭（**Show apple counts on task lines**），形态可选乘号（`🍎×3`，默认）或每会话一颗苹果（**Task apple style** → Repeated apples）；长苹果行换行不溢出。关闭任务计数后，🎯 估算徽章也会一并隐藏

## 估算 vs 实际

先用苹果数做计划，再看计划兑现得如何：

任务行尾的估/实对照实机见[注意力徽章](#注意力徽章)一节的截图

1. **估算**——右键任务行 → **🍎 Estimate 1 / 3 / 5**，或 **🍎 Estimate custom…** 输入任意数字（留空确认即清除估算）。字段以 `(est:: N)` 写在任务行上、`^apple-…` 引用之前；开着 **Auto-append block reference** 时，估算还会顺手给任务补上块引用，时段才有归属
2. **对照**——刚写完估算，任务徽章立即显示 `🎯 2`；跑完时段后变 `🎯 2 · 🍎×3`（repeat 风格保留苹果串），hover 显示 `Planned 2 → 3 sessions · 75m`。插件隐藏 dataview 的估算芯片，🎯 徽章是估算的唯一出口；双视图同步；面板锚定行、任务选择器与 presence 共享文字会剥掉该字段，任务文字保持干净
3. **校准**——在任意笔记里加一个校准视图：

````markdown
```apple-stats
view: calibration
```
````

结论只统计**已勾选且写过估算的任务**：实际 = 锚定该任务的全部本人完成时段（勾选后继续跑的也算），比值 = 总实际 ÷ 总估算。这些任务攒满 **20 个追踪时段**后给出结论，如 `Your estimates run 1.6× optimistic`（你的估算平均乐观 1.6 倍）；不足时显示还差几个时段。偏保守的估算显示倒数（`1.3× conservative` 意为你计划的苹果约是实际所需的 1.3 倍）。只回读锚定过记录的文件，不全库扫描。`range` 与 `year` 会被忽略，各附一行提示

## 设置

| 分组 | 设置项 | 默认值 |
|---|---|---|
| Timers | Focus duration | 25 分钟（滑块 1–60） |
| Timers | Seconds mode (testing) | 关——滑块切换为秒（专注 5–600，休息 1–300），用于快速端到端测试；切换时数值保留、单位改变 |
| Timers | Short break / Long break | 5 / 15 分钟（1–30） |
| Timers | Long break interval | 每 4 个专注时段（2–8） |
| Automation | Auto-start breaks / Auto-start next focus session | 关 / 关（自动开始的专注继承上一个标题与锚点） |
| Logging | Enable logging | 开 |
| Logging | Log folder | `Apple` |
| Logging | Log file rotation | Monthly |
| Stats | Stats note folder | `Apple` |
| Stats | Heatmap | 开——在统计笔记中增删热力图块 |
| Stats | Year orchard | 开——增删年度果树块 |
| Stats | Week orchard | 开——增删周果园块 |
| Stats | Estimate calibration | 开——增删估算校准块 |
| Stats | Interruptions | 开——增删中断分析块 |
| Stats | Chart order | 每行 ↑↓ 按钮——统计笔记立即跟随 |
| Task linking | Write child line under task | 开 |
| Task linking | Auto-append block reference | 开 |
| Sound | Enable sound | 开 |
| Sound | Focus sound | School chime (class end)（7 种内置 + 库内音频文件） |
| Sound | Break sound | School chime (class start)（也可选 Same as focus sound 跟随 focus；任选内置音或库内音频） |
| Sound | Volume | 70% |
| Sound | Repeat | 1 (alert plays 1–5 times) |
| Sound | Repeat gap | 0.5s (0.2–2s of silence between plays) |
| Sound | Also alert on break end | 开 |
| Sound | System notification | 关（仅桌面端；启用时请求权限） |
| Appearance | Show status bar timer | 开 |
| Appearance | Show attention badges | 开 |
| Appearance | Show apple counts on task lines | 开 |
| Appearance | Task apple style | multiplier |
| Appearance | Cycle display | Dots (default)——可切换为 Storybook twig（绘本小树枝） |
| Author | Author name | 空（为空时省略该字段） |
| Presence | Enable presence | **关**——总开关；关闭 = 零网络请求 |
| Presence | Relay URL / Room token | 空——你自建的中继（[relay/README.md](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/relay/README.md)） |
| Presence | Room key | 空——明文房间；粘贴钥匙或点 *Create encrypted room* 启用端到端加密（中继须设 `RELAY_MODE=encrypted`） |
| Presence | Display name | 空 → 回落到 Author name → “Anonymous” |
| Presence | Let peers see my status / Show peers in my panel | 开 / 开——两个独立开关 |
| Presence | Receive focus-together invites | 开——显示房间内一起开始的邀请（需上面两个开关都开） |
| Presence | Poll interval | 3 秒（2/3/5/10） |
| Presence | Room members | 按人 opt-in（标签 `share my title` / `share my records` / `copy their records`）：共享标题、共享结算记录、抄收对方结算记录；行上 ✕ = 重置该人（清登记 + 全部 opt-in 关）；复制/粘贴配对串；测试连接 |

时长修改对后续阶段生效——运行中的时段保持原计划

**Cycle display**（设置 → Appearance & author）决定面板如何绘制当前循环。**Dots (default)** 保持现有苹果串逐像素不变；**Storybook twig** 把同一份进度画成绘本小树枝：空果位是小花苞，完成的时段挂上苹果，正在跑的那颗脉冲，放弃的时段化作落果掉在枝下地面（最多画 6 颗，超出显示 `+N`——悬停可见真实总数）。落果不惩罚人，枝照常长。小树枝与圆点一样由计时引擎驱动、属瞬态指示：长休后计数归零；放弃后、下一段开始前的空闲窗口里重启 Obsidian，循环计数也会归零——永久记录在日志与[周果园](#果园周视图)里

## Presence（可选启用）

看到与你一起专注的人此刻是否专注——面板里实时显示对方的阶段、倒计时和今日 🍎 数，跨库、跨设备。Presence **默认关闭**，需要一个极小的自建中继（零 npm 依赖），房间里所有人连到它；没有官方服务器。房间**仅端到端加密**——中继只存密文加一份小名册（假名 id 与凭证哈希，绝不存内容），在线状态本身纯内存

**会发送什么**（仅在启用后、仅发往*你的*中继）：显示名、阶段、运行标志、剩余时间、循环位置、今日次数与分钟数、设备类型。「一起专注」的协调信息（邀请的开始时刻与时长、谁加入了、谁已同步）是房间公开元数据，**不含**任何标题、任务或记录。你的时段**标题与任务文本**只发给 设置 → Presence → Room members 里你明确勾选的人——绝不发给整个房间；笔记路径永远不离开你的库。已完成时段的**记录**（起止/时长/状态/中断数，标题仅对标题勾选者附带）走同一条按人通道，只发给勾了 *share my records* 的人

**建房（房主）：**

1. 在任意常开的 Linux 机器上：`curl -fsSL https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh | sudo bash`——一条命令把中继装成开机自启的 systemd 服务（手动、Docker 与非 Linux 方式见 [relay/README.md → Deployment](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/relay/README.md#deployment)）
2. 安装脚本会打印一条**配置串 S**（打包了中继 URL、room token 和你的 owner token）。**S 只给你自己——绝不发给成员**
3. 在 Obsidian → 设置 → Apple Timer → Presence：启用 → **Create a room** → 粘贴 S。插件会探测中继、生成房间钥匙和你自己的席位，并显示房间卡片。（高级：同一对话框里折叠了手动 URL + room token + owner token 三框，服务老脚本/自定义部署）

**邀请他人（房主）：** 在房间卡片点 **Copy invite string** → 经私密渠道发给对方 → 对方启用 Presence → **Join a room** → 粘贴。每条邀请按**一个人**签发（一套全新席位凭证），因此日后可单独吊销而不影响其他人。每邀请一个成员点一次 *Copy invite string*——**每人只发一张邀请**（见下方备用券说明）。粘贴邀请会填好房间设置并把你登记为联系人，绝不改动接收方的显示名。粘贴自己的邀请会被拒绝。随后各自勾选 *Share my title with them* 完成按对标题共享。*Test connection* 可检测中继连通性

**加入房间（成员）：** 启用 Presence → **Join a room** → 粘贴房主发来的邀请串。若你已属于另一个房间，会弹 Replace / Keep mine 确认：Replace 原子替换中继 URL、房间钥匙与席位；Keep mine 只登记联系人。在此粘贴配置串 S 会被指路去 *Create a room*；旧格式邀请会被拒绝并提示「请向房主要新邀请」

**加密（恒开）：** 整个状态包（显示名、阶段、倒计时、今日计数、一起专注字段、按对标题与记录）在离开设备前用 256 位房间钥匙（AES-256-GCM）密封，中继只存储和转发密文。中继运营者——哪怕是恶意的——只看得到路由元数据：假名成员 id、设备类型、谁几点在线、包大小，永远看不到任何人在做什么。房间钥匙只随邀请串传递，永不出现在发往中继的任何请求里。共享同一 vault 的设备经 `data.json` 同步自动拿到钥匙与席位——只有独立 vault 才需要粘贴。钥匙与席位存于 `data.json`，你的 vault 同步渠道因此是它们信任域的一部分（与房间 token 相同）

**踢人 = 一键（房主）：** 在 设置 → Presence → Room members 点对方名字旁的 **✕**。这会吊销此人**全部**席位、在中继封禁其身份，并立即删除其槽位——其他成员不受影响，被踢者看到「你已被移出房间」而非静默红点。无需重跑服务器。房主成员列表还显示未绑定席位（已注册但尚未广播，可吊销）与已封禁身份（附 *Allow again* 解禁后再邀请）。要重新邀请被踢者：先 *Allow again*，再 *Copy invite string* 发一条新邀请

**备用券的诚实说明：** 邀请不绑定具名收件人。若你给**同一个人发了多张邀请**，未使用的备用券在签发后 **7 天**内仍可用——即使被踢，对方仍可能用它注册一个新身份，或仅经一个未绑定席位**静默旁听**（不出现在成员列表，只在名册里显示为「未绑定席位」行）。确认框与本说明都如实写明：**每人只发一张邀请**，并留意名册的未绑定席位行（或重建房间）以发现静默旁听者。未来的账号体系会根治此洞；自建版如实披露

**重建房间（房主）：** 用于钥匙疑似泄露、token 轮换或迁移主机——**不是**用来踢单个人（踢人用 ✕）。**Rebuild room** 会重探测中继、生成新房间钥匙、吊销**全部**旧席位（封禁名单保留），并复制一条新房主邀请。所有旧邀请作废，**每位成员都需重新邀请**。若你的 owner token 为空（例如从旧明文配置迁移来的房间），重建会强制你先粘贴新配置串 S——否则签不出房主席位

**钥匙对不上时**（有人重建了房间）：连接点变红并提示 *room key does not match — ask the owner for a new invite string*。席位凭证无效或过期时提示 *seat credential invalid — ask the room owner for a new invite*；中继过旧时提示 *relay version too old — re-run install.sh*。三者都响亮失败，而非「空房间 + 绿点」。**被移除**（吊销/封禁）或**离开**会清掉房间及其联系人——设置页重新显示 *Create a room* / *Join a room*、Peers 清空；用房主的新邀请重新加入

**诚实的边界：** 一房一钥匙意味着成员技术上能解密彼此的按对条目——opt-in 由客户端而非服务器执行，房间仍然只适合彼此信任的人。没有前向保密：钥匙泄露后未来消息可被解密，直到重建房间（presence 不存历史，过去没有任何数据可丢）。主动恶意的中继可以丢包或重放（能把槽位冻在旧状态）；内容仍保密，但新鲜度不对它承诺。名册是一个小文件，只含假名 id、凭证哈希、吊销标志与封禁名单——绝无名称、内容或时间统计；该文件损坏时中继以空名册启动（被踢者可能需要重踢）。请保持系统时钟正常：席位 ticket 以中继时钟为准有效期 7 天

**结算记录互抄（默认关、双向逐人勾选）**：在 设置 → Presence → Room members 里，*share my records* 把你已完成/放弃的专注与休息行只发给勾选的那个人；*copy their records* 把收到的行按对方 author 写进你自己的日志文件。一条记录落盘需要**双方互相勾选**，且只在新鲜期内：记录随广播捎带 3 分钟、接收方只接受槽龄 3 分钟内的槽位，因此一个时段最迟在结算后约 6 分钟出现在对方日志里；更旧的（对方离线、你离线、presence 关）按设计永不补抄。抄来的行不带 `anchor`（任务路径永不出对方的库），也永不计入你的今日小结。升级顺序要紧：先升 relay，再升两端插件——旧 relay 会静默丢弃记录通道

**一起专注（同步时段）：** 房间里任何人都能邀请其他人在同一时刻开始专注——点面板 Peers 头部的 *🍎 Focus together*，或运行命令 **Invite room to focus together**，然后选提前时间（30 秒 / 1 / 5 / 10 分钟）。加入的人都在圆环下方看到同一份倒计时；集合时刻一到，每位参与者当前的时段让位（进行中的专注记为放弃，休息则跳过），同步专注以发起者的专注时长开始。加入永远是显式点击；若会打断进行中的时段，加入按钮会事先警告。发起者能看到加入人数并可取消；加入者可以退出。邀请不携带标题或任务，同步时段以空标题、无任务锚点写入记录。倒计时经中继时钟对齐；加入之后即使中继失联，开始也在本地照常发生。发起以设备为单位：同一个人可同时从两台设备发起，各自成组；接收侧同一人的多份邀请以较晚创建的为准。升级顺序这里同样要紧：先升 relay，再升插件——旧 relay 会静默丢弃邀请通道

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/presence.png" alt="面板中的同伴实时专注状态，以及双方倒计时同步的一起专注时段" width="360">

**安全：** 中继运营者只看到密文与路由元数据（完整威胁模型见上文「加密」）；房间钥匙永不到达服务器。访问需要 room token **加一个有效席位凭证**——token 本身不再是全部权限，被吊销的席位即使持 token 也被锁在外面。owner token（在配置串 S 与房主的 `data.json` 里）是签发邀请与踢人的权限；S 务必私藏。房间只适合彼此信任的人；中继跨越你不信任的网络时，用 Tailscale 或 HTTPS 反向代理

**破坏性升级（从明文或无席位版本）：** 本版仅加密、按席位认证——旧明文协议已删除。升级顺序：(1) 在服务器重跑 `install.sh`（现在生成 room token **和** owner token，并创建名册目录）；(2) 升级每位成员的插件；(3) 房主重建房间（粘贴新配置串 S）并重新邀请所有人。旧插件对新中继会连接失败；新插件对旧中继会提示「中继版本过旧」。两端必须一起升级

**无遥测、无官方中继服务器、默认关闭——总开关关闭时插件发出零网络请求**

## 已知限制

- 注意力徽章只覆盖带锚点的会话：无锚点开始的会话没有归属、不上地图；嵌入块（`![[别的笔记]]`）与 hover 弹窗不显示徽章；关闭「自动更新内部链接」时改名笔记会让锚点（及徽章）留在旧路径

- 记录行格式固定（v1 无 Templater/模板引擎）；定制需求用 dataview 查询覆盖
- `start`/`end` 以带 UTC 偏移的绝对时刻存储；dataview 按观看者本地时区渲染（需一次性配置 Dataview → General → Date + Time Format 才有干净字段块）；裸文本（源码视图/git diff）显示写入方墙钟，跨时区抄来的同一时段在源码视图里读着不同、但指同一时刻
- 恰好在 0:00 暂停的休息与尚未开始的休息在快照中无法区分——仅影响外观（按钮文案）
- 时段中途重启后，时段时长以快照持久化值为准（过期专注按持久化的活跃时长补记，不含暂停）；只有从未持久化时长的旧版快照才回退到起止墙钟跨度，若连开始时刻也未持久化则回退到当前配置的专注时长
- 面板的今日计数在启动和跨日时从记录文件重新播种；当天由其他机器新增的记录要在重载后才出现
- 移动端的 Presence：被看到仅在 Obsidian 处于前台时有效——iOS/Android 会挂起后台 JS，离开应用约 15 秒后对方看到你转为过期状态
- Presence 房间没有按人凭证：明文房间里持有房间 token 的人可以读取共享给任意成员的标题；加密房间里持有房间钥匙的成员能解密所有成员的按对条目（opt-in 由客户端执行）——房间只对信任的人开放
- 同一 vault 在两台设备同时在线时，同步时差窗口内 peer 记录可能重复落行（去重键经 data.json 同步，但运行中的实例不热重载对方写入的键）——已接受的限制
- 一起专注的约定只存在内存里：重启 Obsidian 会退出自己发起的邀请、丢掉已加入的倒计时；休息时长尚不跟随发起者（只跟随专注时长），因此首次同步时段之后各人的休息可能逐渐错开

## 开发

```
src/
  main.ts            插件入口：只做接线（事件、命令、持久化）
  types.ts           全部共享类型
  timer/engine.ts    纯计时器状态机（零 obsidian import）
  format/time.ts     本地时间格式化辅助（纯函数）
  records/format.ts  记录行与子行的格式化/解析（纯函数）
  records/stats.ts   今日计数聚合（纯函数）
  records/store.ts   只追加的库写入，藏在 VaultIO 接缝后
  presence/          线路协议、按人 peer 合并、轮询客户端（纯逻辑，注入接缝）
  anchor/            任务行解析、块引用 id、编辑器辅助
  sound/recipes.ts   内置音色配方（含威斯敏斯特校园钟声，纯逻辑）
  sound/sound.ts     WebAudio 播放、文件播放、通知守卫
  settings.ts        设置页与默认值
  ui/                侧边栏面板、任务选择器、状态栏、重启弹窗
tests/               vitest 单元测试（obsidian 经 alias 桩替换）
relay/               自建 Presence 中继（Node ≥18，零依赖——不属于插件包）
```

- `npm install && npm run dev`——watch 构建到 `main.js`
- `npm run build`——类型检查 + 生产打包
- `npm test`——vitest 单元测试套件
- `npm run lint`——eslint（obsidianmd 插件规则）
- 手动测试：`dev-vault/`（已 gitignore）通过软链把插件挂进一个临时库

## 许可

MIT——见 [LICENSE](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/LICENSE)
