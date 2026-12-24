# Apple Timer

**Languages**: English · [简体中文](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/README-CN.md) · [日本語](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/README-JP.md)

A beautiful Pomodoro Technique timer for Obsidian — ring-progress sidebar panel, sound alerts, optional session titles, dataview-friendly Markdown logs, and task anchors. Zero configuration needed to start your first session: the title is optional, everything works offline, and no telemetry is collected.

> **Apple Timer is an independent open-source plugin playing on the pomodoro (tomato) metaphor. It is not affiliated with, endorsed by, or related to Apple Inc.** The name swaps the tomato for an apple — 🍎 instead of 🍅 — as a fruit word-play brand.

**中文简介**：苹果钟是一个 Obsidian 番茄工作法计时插件——侧边栏环形进度面板、声音提醒、可选的番茄标题、dataview 友好的 Markdown 记录、任务锚点关联。安装即用，第一个番茄零配置；完全离线，无任何遥测。名字取「番茄换苹果」的水果文字游戏，与 Apple Inc. 无关

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/panel.png" alt="Apple Timer sidebar panel during a focus session: countdown ring, task anchor, title input, session buttons, cycle dots and today's summary" width="340">

## Features

- **Ring-progress panel** — SVG countdown ring, phase label, apple row for the current cycle (or a storybook twig via **Cycle display**), today's summary (`N done · M min today`)
- **Status bar mini timer** — `🍎 12:34` while focusing, `🍏 04:32` on breaks; click to open the panel; can be turned off
- **Optional title** — start a focus session with or without a name (the title is never mandatory)
- **Full session discipline** — pause/resume, abandon (recorded with actual elapsed minutes), skip break, `Interrupted +1` counter (the running count shows on the button and lands in the record's `interruptions` field), long break every N focus sessions
- **Progress diary** — after each completed focus, an optional one-line "what moved forward?" note lands under the record, so months later you see not just minutes invested but what they bought
- **Task anchors** — right-click any `- [ ]` task line to start an anchored focus session; a `^apple-xxxxxx` block reference is appended (reused on later sessions; older `^pomo-…` references keep working) and a summary child line is written under the task when the session completes. Your task text itself is never modified
- **Markdown log** — every completed focus session is appended as a dataview-friendly list item in `Apple/YYYY-MM.md` (rotation: none/daily/monthly/yearly); completed breaks are logged too, marked 🍏 instead of 🍎; append-only writes, safe for iCloud/git-synced vaults
- **Stats code block** — a GitHub-style heatmap, year tree, week orchard or interruption breakdown of your focus history right inside any note via an `apple-stats` code block, zero dependencies (no Dataview needed); see [Stats code block](#stats-code-block). One toggle per chart under **Settings → Stats** writes the block into a dedicated stats note for you — no keywords to memorize; see [Stats note](#stats-note)
- **Interruption insights** — optional quick notes on each `Interrupted +1` (with one-tap recent-reason chips), then a `view: interruptions` block ranks what pulls you away, charts the hour-of-day distribution and splits internal vs external; see [Interruption stats](#interruption-stats)
- **Attention badges** — cumulative focus time beside note titles and 🍎 counts at anchored task line ends, in both views; read-only and live-refreshing; see [Attention badges](#attention-badges)
- **Estimate vs actual** — estimate a task in apples from the right-click menu (`est:: N`), compare estimate vs actual at the task line end, and get a calibration verdict after 20 tracked sessions; see [Estimate vs actual](#estimate-vs-actual)
- **Sound alerts** — 7 built-in WebAudio synthesized tones (no bundled audio files), including two Westminster school chimes — “School chime (class end)” and “School chime (class start)” (public-domain melody); separate sounds for focus end and break end — the defaults pair class-end chime with focus end and class-start chime with break end, recreating the school bell feel out of the box; or pick any audio file in your vault (mp3/wav/ogg/m4a/webm); volume slider; repeat 1–5 times so you don't miss it; preview button; optional desktop notification
- **Survives restarts** — timer state persists in `data.json`; if a focus session fully elapsed while Obsidian was closed, a dialog asks whether you completed it (nothing is silently dropped or double-recorded)
- **Mobile-friendly** — no Node-only APIs, `isDesktopOnly: false`; missing APIs (Notification, AudioContext) degrade silently
- **Presence (opt-in)** — live focus status between people on your own self-hosted relay, plus room invitations to start a focus session together; off by default, optional end-to-end-encrypted rooms, per-pair title sharing and optional settled-record copying, no telemetry ([details below](#presence-opt-in))

## Installation

Available in the community plugin directory: in Obsidian, go to **Settings → Community plugins → Browse**, search for **Apple Timer**, then install and enable it ([directory page](https://community.obsidian.md/plugins/apple-timer)).

Requires Obsidian 1.7.2 or newer. [BRAT](https://github.com/TfTHacker/obsidian42-brat) users can also install it by adding the repository URL.

Manual installation (alternative):

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/KURANADO2/obsidian-apple-timer/releases)
2. Create the folder `<your vault>/.obsidian/plugins/apple-timer/` and put the three files in it
3. In Obsidian: Settings → Community plugins → enable **Apple Timer**

## Usage

- **Zero-input start**: click the 🍎 ribbon icon (or run *Apple Timer: Start or pause*) — the panel opens with the current note as anchor
- **Task-anchored start**: put the cursor on a `- [ ]` line → right-click → **🍎 Start a focus session for this task** (fake task lines inside code fences are ignored)
- **Panel**: title input (editable while focusing), Start/Pause/Resume, Abandon, Interrupted +1, Skip break, anchor display with click-to-jump, and *Pick task* to fuzzy-search every open task in the vault (locked while a focus session runs — one session, one task)

| Command | Description |
|---|---|
| Open timer panel | Open/focus the sidebar panel and the title input |
| Pick a task for the next session | Open the panel and the vault-wide task picker — keyboard-only path |
| Start or pause | idle → start with active-note anchor; running → pause; paused → resume |
| Start a focus session for the current task | Anchor to the task line under the cursor |
| Abandon current session | Record as `abandoned` with elapsed minutes |
| Skip break | End the current break immediately |
| Start a focus session for this task (during a break) | Implicitly skips the pending or running break and starts the anchored focus — no dialog, no break record |

## Data format

**Log file**: `<Log folder>/<rotation file>.md` — monthly rotation (default) writes `Apple/2026-12.md`; daily `Apple/2026-12-01.md`; yearly `Apple/2026.md`; none `Apple/apple-log.md`. New files start with `# Apple Timer Log 2026-12`. Records are appended, never rewritten; the session is filed under the day it **started**.

**Record line** (one per session; optional fields omitted when empty; fields space-separated):

```markdown
- 🍎 (title:: Write the design doc) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus) (interruptions:: 1) (anchor:: [[ProjectX#^apple-a1b2c3]]) (author:: jing)
```

Every value is a dataview inline field, so the reading view renders the row as uniform chips: `🍎 Write the design doc 2026-12-01 10:00 2026-12-01 10:25 25 done focus …`. Untitled rows skip the title chip and start with the time chip — the spacing after 🍎 stays identical either way. **One-time dataview setting:** timestamps are ISO-8601 with seconds and a UTC offset, which dataview parses as date objects; set Dataview → General → **Date + Time Format** to `yyyy-MM-dd HH:mm` once so the chips render like the example above (with dataview's default format they render as `10:00 AM - December 01, 2026`).

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/log.png" alt="Reading view of a monthly log file: every focus and break row renders as dataview chips, interruption reasons and a progress note hang as child lines under their record, and rows copied from a room peer carry the peer's author name" width="760">

Break rows start with 🍏 and carry `(kind:: break)`; every row writes `kind`, so all rows share the same column prefix and queries can filter on it directly. Legacy rows without `kind` (written by older builds) parse as focus via the 🍎 marker, and the snippet below keeps counting them via `i.kind !== "break"`. The panel's today summary counts **focus rows only**.

```markdown
- 🍏 (start:: 2026-12-01T10:25:00+08:00) (end:: 2026-12-01T10:30:00+08:00) (dur:: 5) (status:: done) (kind:: break)
```

| Field | Meaning |
|---|---|
| `title` | inline field, omitted when untitled; sanitized: `::` → `: ` and half-width parens → full-width, so the field value can neither be misread nor terminate early |
| `kind` | `focus` or `break`, always written on new rows — dataview cannot see the 🍎/🍏 marker, so this is the queryable session type |
| `start` / `end` | absolute instants as `YYYY-MM-DDTHH:mm:ss±HH:mm` (writer's local wall clock + UTC offset, real seconds). Dataview parses them as date objects: sorting and comparisons are true chronological order across timezones, and each viewer's reading view renders them in **their own** local zone. In dataviewjs/dateformat use date math directly (`dateformat(start, "yyyy-MM-dd")`, `start >= date(...)`) — the old `date(substr(start, 0, 10))` string idiom no longer applies. Fields are space-separated because live testing showed adjacent parens make dataview drop every second field |
| `dur` | whole minutes (number, SUM-friendly); abandoned sessions carry actual elapsed minutes |
| `status` | `done` or `abandoned` |
| `interruptions` | only when > 0 |
| `anchor` | wikilink to the anchored note, `#^apple-…` block for task-level anchors (named `anchor` because dataview reserves `task` on list items); rows copied from peers never carry an anchor |
| `author` | only when set in Settings; rows copied from peers carry the peer's author, and the panel's today summary counts only rows with your own author (or no author at all). Exception under the room trust model: a peer whose author name equals yours has their copied rows counted as yours |

**Interruption child lines** (quick notes): pressing **Interrupted +1** during focus opens an optional one-line input — write what pulled you away and pick Internal (you remembered something) or External (someone interrupted you), or press Enter/Esc to just count. The row also offers your most-used recent reasons as one-tap chips that fill the input (you still pick the type). Each noted interruption is appended as an indented child line right under its record line (the record line itself is unchanged; skipped interruptions only bump the count, so `interruptions` can exceed the number of child lines):

```markdown
- 🍎 (title:: Write the design doc) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus) (interruptions:: 2)
	- (distraction:: Slack ping) (type:: external) (at:: 10:05)
	- (distraction:: Remembered the parcel) (type:: internal) (at:: 10:17)
```

| Field | Meaning |
|---|---|
| `distraction` | what pulled you away; omitted when you only picked a type; sanitized like `title` |
| `type` | `internal` (your own thought) or `external` (someone/something else); omitted when unclassified |
| `at` | local `HH:mm` string of the moment you pressed the button (deliberately not a date object — the child hangs under a dated record line) |

Child lines are separate list items with their own fields, so dataviewjs can query them per interruption (`file.lists` FLATTEN). Notes stay local — records shared with peers carry the count only. Abandoned sessions carry child lines too; break rows never do.

**Progress note child line** (wrap-up note): when a focus session completes, the panel offers an optional one-line "What moved forward?" input — answer with a sentence and it is appended as an indented child line under that record line (after any interruption children; the record line itself is unchanged). Skip (Esc, empty Enter, or the Skip button) writes nothing; at most one note per record. The text is sanitized like `title`, and the note carries no `at::` field, so it is never confused with an interruption child. Notes stay local — records shared with peers never carry them. Only completed (`done`) focus sessions are asked; abandoned sessions and break rows are not. Can be disabled in Settings → **Ask what moved forward**.

```markdown
- 🍎 (title:: Write the design doc) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus)
	- (note:: Finished the first draft, still need to verify the numbers)
```

| Field | Meaning |
|---|---|
| `note` | what the session moved forward; sanitized like `title`; queryable via `file.lists` FLATTEN like interruption children |

**Task child line** (written under the anchored task on completion, indented one level deeper than the task line and matching its tab/space style, never on abandoned sessions; can be disabled):

```markdown
- [ ] Finish the feature ^apple-a1b2c3
	- [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)
```

**Estimate field** (on the task line, not the record line): right-click → Estimate writes `(est:: N)` — a positive integer, placed after the task text and before the `^apple-…` reference, space-separated like every inline field. Dataview can query it via `file.lists` (FLATTEN); the plugin hides dataview's estimate chip in both views so the 🎯 badge is the single estimate display (without dataview, the reading view strips the raw field text). Embeds and hover popovers keep the chip — those surfaces have no badge to compensate. Re-estimating replaces the value; the custom modal's empty input removes the field. The record line and task child line formats are unchanged.

**Per-task focus summary** — paste into any note as a `dataviewjs` block (adjust the folder to your Log folder setting):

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

> The 🍎 key replaces the 🍅 convention used by some community snippets — if you copied such a snippet before, change the emoji in its code once.

## Automation

### Start a focus session from anywhere (URI reference)

URL format:

```
obsidian://apple-timer?minutes=45&title=Write%20report
```

Anything that can open a URL works: a terminal, a browser address bar, iOS Shortcuts, Raycast, Alfred, Stream Deck, calendar automations. Everything stays local — no network requests.

**Parameters** (both optional):

| Parameter | Value | Behavior |
|---|---|---|
| `minutes` | positive integer | Clamped to 1–60 minutes (always minutes, even when the panel is in seconds mode). Omit it and the session uses whatever length the panel currently shows (including a one-shot edit you made earlier) |
| `title` | any text | Session title; newlines and control characters are flattened to spaces; empty when omitted |

**Behavior on arrival**:

| Timer state | Behavior |
|---|---|
| Idle | Starts the focus immediately |
| Break (waiting to start or running) | Yields to the new focus — implicit skip, no dialog, no break record (exactly like right-clicking a task) |
| Focus running / paused | Ignored with a notice; the current focus is never interrupted |

Note: a URI launch carries no click gesture, so the completion chime may stay muted (the browser's audio-unlock limitation); this is expected, not a bug.

**Per-tool setup**:

- **Terminal (macOS)**: `open "obsidian://apple-timer?minutes=45&title=Write%20report"`
- **Browser**: paste the URL into the address bar, press Enter, confirm "Open Obsidian"
- **iOS Shortcuts**: new shortcut → add the "Open URL" action → paste the URL; put it on the lock screen or home screen. It launches the plugin in the corresponding vault of Obsidian mobile (must be installed and enabled there); records are written to that vault and travel with your sync
- **Raycast**: search "Create Quicklink" → Name e.g. `Start Focus`, Link `obsidian://apple-timer?minutes={argument name="minutes"}` → afterwards search Start Focus in Raycast, press Enter, type the minutes. A quicklink with a fixed `minutes=45` works as a one-tap starter
- **Alfred** (Powerpack): Preferences → Workflows → new blank workflow → right-click canvas, Inputs → Keyword (e.g. `focus`, Argument Required) → Actions → Open URL with `obsidian://apple-timer?minutes={query}` → connect; then `focus 45` starts a session
- **Stream Deck / calendar**: bind an "Open URL / website" action to the same URL; calendar events can fire it at the scheduled time

### Subscribe to session events

Every state change is broadcast on the workspace as `apple-timer:<event>`, with the payload `{ type, snapshot, record? }` — `record` is the very same object written to your log and is present on `focus-completed`, `focus-abandoned` and `break-completed`:

```
apple-timer:focus-started      apple-timer:focus-completed    apple-timer:focus-abandoned
apple-timer:break-started      apple-timer:break-completed    apple-timer:break-skipped
apple-timer:paused             apple-timer:resumed            apple-timer:interruption
apple-timer:interruption-noted apple-timer:duration-edited
```

The per-second `tick` heartbeat is never broadcast. These names are a stable contract — they won't be renamed.

Dataviewjs:

```javascript
app.workspace.on('apple-timer:focus-completed', (e) => {
  console.log(e.record.title, e.record.durationMinutes)
})
```

Templater:

```javascript
<%* app.workspace.on('apple-timer:focus-started', () => { /* e.g. flip a do-not-disturb flag */ }) %>
```

### Vault-wide task picker

Pick task in the panel now fuzzy-searches every unchecked `- [ ]` task in the vault, with the file path under each entry. Picking a task in a note that isn't open appends the block reference straight to the file; notes open in an editor are read and written through the live editor, so unsaved changes are never overwritten.

## Stats note

No need to copy code blocks by hand: **Settings → Stats** has one toggle per chart. Turning one on creates a dedicated stats note at `<Stats note folder>/apple-stats.md` (default `Apple/apple-stats.md`), inserts that chart's `apple-stats` block, and opens the note on first creation. Turning it off removes that chart's block. The heatmap toggle inserts `range: year` — the past 365 days ending today, GitHub style; hand-pasted blocks keep the 90-day default.

1. Five toggles: **Heatmap**, **Year orchard**, **Week orchard**, **Estimate calibration**, **Interruptions** — all on by default. On first load the plugin creates the stats note with every enabled chart (without opening it); a note or block you delete is never recreated
2. The note is yours: edit block parameters (`range: 30d`, `year: 2025`), add headings or text, move blocks around — the plugin only ever adds or removes the block of the view you toggled, and never deletes the note itself
3. Deleted a block by hand? Flip its toggle off and on to bring it back. Deleted the whole note? The next toggle-on recreates it
4. Changing **Stats note folder** does not move an existing note — the next toggle looks in the new folder (same behavior as Log folder)
5. Blocks you paste yourself keep working exactly as before; the toggles are just a discoverable front door to the same [stats code block](#stats-code-block)

**Ordering**: use the ↑↓ buttons on each row (works everywhere, including mobile) to set the order of the five charts. The order is saved with your settings and syncs across devices; the blocks in the stats note follow immediately, and a chart you turn back on returns to its ordered position instead of appending at the end. Text you wrote between blocks is never touched.

## Stats code block

Paste an `apple-stats` code block in any note to see your focus history as a heatmap — no Dataview or any other plugin required:

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/heatmap.png" alt="GitHub-style heatmap of focus sessions over the past 365 days, rendered by an apple-stats code block" width="760">

````markdown
```apple-stats
```
````

Parameters (one `key: value` per line, all optional):

````markdown
```apple-stats
view: heatmap
range: 30d
```
````

1. `view` — `heatmap` (default), `orchard` (the year tree below), `week` (the week orchard below), `calibration` (the estimate verdict below) or `interruptions` (the interruption breakdown below); unknown values fall back to heatmap with a note in the block
2. `range` — `90d` (default; `30d` for `view: interruptions`), `12w`, a bare day count, or `year` (GitHub-style rolling year: the past 365 days ending today; heatmap only — other views warn and keep their default); capped at 730 days; ignored when `view: orchard`, `view: week` or `view: calibration`

What the heatmap counts: your own **completed** focus sessions — abandoned sessions, 🍏 break rows and rows copied from peers are excluded. Each filled cell's shade steps up once per session-length of focus minutes under your current focus duration, capped at four steps. Hover a cell for its date, session count and minutes; click a filled cell to open that day's log file (when the current rotation layout has no file for that day, the file the records actually live in is opened instead). The block refreshes itself when a session completes, when log files change on disk, and when the day rolls over.

## Orchard year view

The same block can grow a whole-year apple tree instead of a heatmap:

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/orchard-year.png" alt="Year orchard: a lush apple tree hanging one apple per completed focus session, with fallen fruit on the grass for abandoned ones" width="400">

````markdown
```apple-stats
view: orchard
year: 2026
```
````

1. `year` — the calendar year to render; defaults to the current year
2. Every own **completed** focus session in that year hangs one apple on the tree; own **abandoned** sessions lie on the grass as fallen fruit. The tree keeps growing either way — fallen fruit never punishes
3. Past 120 apples in a year the tree aggregates: each apple stands for ×k sessions (k is stated in the summary and on hover), while the summary always shows the true total
4. The tree's size is its age: four growth stages (sapling → young → mature → lush) driven by your **all-time** completed sessions, so an old user's January never regresses to a sapling; the apples hanging on it are the selected year's
5. Hover an apple or a fallen fruit for its date(s) and count; click to open that day's log. A fruit that appears while the note is open fades in; existing fruit never replays

Counting matches the heatmap: only your own completed focus sessions become apples and only your own abandoned focus sessions become fallen fruit — rows copied from peers never enter your orchard.

## Orchard week view

The same block can also render the current week as a small orchard — seven day-trees in a row, sharing one ground and sun:

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/orchard-week.png" alt="Week orchard: seven day-trees Monday to Sunday, today highlighted, future days faded" width="460">

````markdown
```apple-stats
view: week
```
````

1. Always the **current calendar week**, Monday–Sunday — there is no `week` parameter; `range` and `year` are ignored, each with a warning line in the block
2. Each tree is one day: your own **completed** focus sessions that day hang as apples, your own **abandoned** sessions lie on the grass as fallen fruit. Past 12 apples (or 4 fallen fruit) in a day the tree aggregates: each fruit stands for ×k sessions (k is stated on hover), while hover and the summary always show the true totals
3. All seven trees are the same age, grown from your **all-time** completed sessions (the same four stages as the year tree) — rest days grow full trees without fruit, and fallen fruit never punishes
4. Today's tree is highlighted; future days are faded placeholders. Hover a past or today tree for its date, session count and minutes; click it to open that day's log
5. The summary shows the week's date range and the true totals; a week with no sessions still renders the trees, with a `No focus sessions this week` note

Counting matches the heatmap and the year tree: only your own completed focus sessions become apples and only your own abandoned focus sessions become fallen fruit — rows copied from peers never enter your orchard. Unlike the panel's twig (a transient cycle indicator), the week orchard reads the permanent log, so every settled session stays on its day-tree.

## Interruption stats

The same block can turn your interruption quick notes into a breakdown of what actually pulls you away:

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/interruptions.png" alt="Interruption breakdown: reason ranking, hour-of-day distribution and internal versus external split" width="760">

````markdown
```apple-stats
view: interruptions
range: 30d
```
````

1. Counts only **noted** interruptions (the child lines under your records) — a skipped interruption that only bumped the count has no reason or instant to attribute, so the summary reads "N notes", not "N interruptions". Abandoned sessions' notes count too (an interruption belongs to the session, whatever its outcome); break rows never carry notes
2. A note belongs to the local day of its `at` instant, so an interruption just after midnight lands on the new day; `range` defaults to `30d` (tighter than the heatmap's 90) and is capped at 730 days; `year` is ignored with a warning
3. **Reason ranking** — reasons group case-insensitively (`Slack` / `slack` merge), top 5 by count with the rest folded into `Other`; each row shows the most-used spelling and a proportional bar
4. **Hour distribution** — 24 bars by the local hour of each note; the busiest hour is called out in the headline
5. **Internal / external / unclassified split** — a three-segment bar plus counts; notes you never classified show as unclassified
6. The reason ranking, hour distribution and split always show. The headline verdict ("X interrupts you most · peak hour") unlocks at 20 notes in the window; below that the block shows how many notes are still needed instead of naming a culprit. With notes but no typed reasons, the peak-hour line appears once unlocked and invites you to jot a few
7. Reasons never leave your vault — the breakdown reads the local log only; presence sharing still carries counts alone

## Attention badges

Notes with anchored focus sessions show where your attention went:

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/badges.png" alt="Note title badge with cumulative focus time, and task lines showing estimate versus actual apple counts" width="475">

1. **Title badge** — beside the note title, the cumulative focus time spent on that note (note-level and task-level anchors both count), e.g. `🍎 3h 20m`; hover for the session count and total
2. **Task line badge** — at the end of a task line carrying a `^apple-…` block reference, the cumulative number of completed focus sessions for that task, e.g. `🍎 3`; older `^pomo-…` references count too

Both badges appear in reading view and live preview, and recompute when a session completes, when log files change on disk, and when settings are saved. The counting rule matches the heatmap: only your own **completed** focus sessions count; notes and tasks without records show nothing. Badges are read-only decorations — they never modify note text, block references or the cursor, and the title badge cannot leak into file renames. Toggle: **Show attention badges** (on by default). The task count can be turned off independently (**Show apple counts on task lines**) and drawn either as a multiplier (`🍎×3`, default) or as one apple per session (**Task apple style** → Repeated apples); a long apple row wraps instead of overflowing. Turning the task count off also hides the 🎯 estimate badge.

## Estimate vs actual

Plan in apples, then see how the plan held up (the [badge screenshot](#attention-badges) shows the comparison in place):

1. **Estimate** — right-click a task line → **🍎 Estimate 1 / 3 / 5**, or **🍎 Estimate custom…** for any number (empty input clears the estimate). The field lands on the task line as `(est:: N)`, before the `^apple-…` reference; with **Auto-append block reference** on, estimating a task also gives it a block reference so sessions can attach
2. **Compare** — the task badge shows `🎯 2` right after writing, and `🎯 2 · 🍎×3` once sessions complete (repeat style keeps its apple row); hover for `Planned 2 → 3 sessions · 75m`. The plugin hides dataview's estimate chip so the badge is the single estimate display. Both views stay in sync; the panel anchor, task picker and shared presence text strip the field so task text stays clean
3. **Calibrate** — add a calibration view to any note:

````markdown
```apple-stats
view: calibration
```
````

The verdict counts **checked tasks that carry an estimate**: actual = all your own completed focus sessions anchored to the task (sessions run after checking count too), and the ratio is total actual ÷ total estimated. After **20 tracked sessions** across those tasks it tells you e.g. `Your estimates run 1.6× optimistic`; below the threshold it shows how many sessions are still needed. Conservative estimates show the reciprocal (`1.3× conservative` means you plan about 1.3× the apples tasks take). Only files that anchored records are read — no whole-vault scan. `range` and `year` are ignored, each with a warning line in the block.

## Settings

| Group | Setting | Default |
|---|---|---|
| Timers | Focus duration | 25 min (slider 1–60) |
| Timers | Seconds mode (testing) | off — sliders switch to seconds (focus 5–600, breaks 1–300) for fast end-to-end tests; numbers keep their value and change unit when toggled |
| Timers | Short break / Long break | 5 / 15 min (1–30) |
| Timers | Long break interval | every 4 focus sessions (2–8) |
| Automation | Auto-start breaks / Auto-start next focus session | off / off (auto-started focus inherits the previous title & anchor) |
| Logging | Enable logging | on |
| Logging | Log folder | `Apple` |
| Logging | Log file rotation | Monthly |
| Stats | Stats note folder | `Apple` |
| Stats | Heatmap | on — adds/removes the heatmap block in the stats note |
| Stats | Year orchard | on — adds/removes the year orchard block |
| Stats | Week orchard | on — adds/removes the week orchard block |
| Stats | Estimate calibration | on — adds/removes the calibration block |
| Stats | Interruptions | on — adds/removes the interruptions block |
| Stats | Chart order | ↑↓ buttons on each row — the stats note follows immediately |
| Task linking | Write child line under task | on |
| Task linking | Auto-append block reference | on |
| Sound | Enable sound | on |
| Sound | Focus sound | School chime (class end) (7 built-in + vault audio files) |
| Sound | Break sound | School chime (class start) (or Same as focus sound; any built-in or vault file) |
| Sound | Volume | 70% |
| Sound | Repeat | 1 (alert plays 1–5 times) |
| Sound | Repeat gap | 0.5s (0.2–2s of silence between plays) |
| Sound | Also alert on break end | on |
| Sound | System notification | off (desktop only; asks for permission when enabled) |
| Appearance | Show status bar timer | on |
| Appearance | Show attention badges | on |
| Appearance | Show apple counts on task lines | on |
| Appearance | Task apple style | multiplier |
| Appearance | Cycle display | Dots (default) — or Storybook twig (picture-book cycle row) |
| Author | Author name | empty (field omitted when empty) |
| Presence | Enable presence | **off** — master switch; OFF = zero network requests |
| Presence | Relay URL / Room token | empty — your self-hosted relay ([relay/README.md](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/relay/README.md)) |
| Presence | Room key | empty — plaintext room; paste a key or click *Create encrypted room* for end-to-end encryption (relay needs `RELAY_MODE=encrypted`) |
| Presence | Display name | empty → falls back to Author name → "Anonymous" |
| Presence | Let peers see my status / Show peers in my panel | on / on — independent switches |
| Presence | Receive focus-together invites | on — show room invitations to start together (needs both switches above) |
| Presence | Poll interval | 3 s (2/3/5/10) |
| Presence | Room members | per-peer opt-ins (labeled `share my title` / `share my records` / `copy their records`): share title, share settled records, copy their settled records; ✕ on a row — owner removes that person from the room (kick), member forgets the contact; Test connection |

Duration changes apply to subsequent phases — a running session keeps its schedule.

**Cycle display** (Settings → Appearance & author) picks how the panel draws the current cycle. **Dots (default)** keeps the existing apple row pixel-for-pixel; **Storybook twig** draws the same progress as a picture-book twig: empty slots are buds, completed sessions hang apples, the running slot pulses, and abandoned sessions drop fallen fruit onto the ground below the twig (up to 6 drawn, then a `+N` marker — hover shows the real total). Fallen fruit never punishes; the twig keeps growing. The twig is engine-driven and transient, exactly like the dots: counts reset after the long break, and restarting Obsidian during the idle window after abandoning resets the cycle counters — the permanent record lives in the log and the [week orchard](#orchard-week-view).

## Presence (opt-in)

See when the people you focus with are focusing — live phase, countdown and today's 🍎 count in your timer panel, across vaults and devices. Presence is **off by default** and needs a tiny self-hosted relay (zero npm dependencies) that everyone in the room connects to; there is no official server. Rooms are **end-to-end encrypted only** — the relay stores ciphertext plus a small seat roster (pseudonymous ids and credential hashes, never content), and live presence state is memory-only.

**What is sent** (only while enabled, only to *your* relay): display name, phase, running flag, remaining time, cycle position, today's count & minutes, device kind. Focus-together coordination (an invite's start time & length, who joined, who is synced) is public room metadata and carries **no** titles, tasks or records. Your session **title and task text** go only to people you explicitly checked under Settings → Presence → Room members — never to the room at large; note paths never leave your vault. Completed session **records** (start/end/duration/status/interruptions, plus title only for title-opted-in peers) travel on the same per-pair channel, only to peers checked under *Share my settled records with them*.

**Set up a room (owner):**

1. On any always-on Linux machine: `curl -fsSL https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh | sudo bash` — one command installs the relay as a systemd service that auto-starts on boot (manual, Docker and non-Linux options: [relay/README.md → Deployment](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/relay/README.md#deployment))
2. The installer prints a **setup string S** (it bundles the relay URL, room token and your owner token). **S is yours alone — never send it to members.**
3. In Obsidian → Settings → Apple Timer → Presence: enable it → **Create a room** → paste S. The plugin probes the relay, generates the room key and your own seat, and shows a room card. (Advanced: a manual URL + room token + owner token form is folded into the same dialog for old scripts / custom deployments.)

**Invite someone (owner):** on the room card click **Copy invite string** → send it over a private channel → they enable Presence → **Join a room** → paste it. Each invite is signed for **one person** (a fresh seat credential), so you can revoke it later without touching anyone else. Click *Copy invite string* once per member — **send each person only one invite** (see the spare-invite note below). Pasting an invite fills in the room settings and registers you as a contact; it never changes the receiver's display name. Pasting your own invite is refused. Each side then ticks *Share my title with them* for per-pair title sharing. *Test connection* checks the relay.

**Join a room (member):** enable Presence → **Join a room** → paste the invite string the owner sent you. If you already belong to a different room, a Replace / Keep-mine prompt swaps the relay URL, room key and seat atomically (Replace) or just registers the contact (Keep mine). A setup string S pasted here is redirected to *Create a room*; an old-format invite is refused with "ask the owner for a new invite".

**Encryption (always on):** the whole status payload (name, phase, countdown, today's counts, focus-together fields, per-pair titles and records) is sealed with a 256-bit room key (AES-256-GCM) before it leaves your device, and the relay only ever stores and forwards ciphertext. The relay operator — even a malicious one — sees routing metadata only: pseudonymous member ids, device kind, who is online when, and packet sizes. Never what anyone is doing. The room key rides only inside the invite string; it never appears in any request to the relay. Devices sharing the same vault get the key and seat automatically through `data.json` sync — pasting is only needed for independent vaults. The key and seat live in `data.json`, so your vault-sync channel is part of their trust domain (same as the room token).

**Removing someone = one click (owner):** in Settings → Presence → Room members, click the **✕** next to their name. This revokes **all** of that person's seats and deletes their slots immediately — other members are unaffected, and the removed person sees "you have been removed from this room" rather than a silent red dot. No server re-run needed. Removing someone does **not** ban their identity: to let them back in, just click *Copy invite string* and send them a fresh invite — every invite carries a brand-new seat, so pasting it rejoins the room right away. The owner's member list also shows unbound seats (registered but not yet broadcasting, revocable).

**Spare-invite caveat (honest):** an invite is not bound to a named recipient. If you sent the **same person more than one invite**, an unused spare stays usable for **7 days** after issue — a removed person could use it to **let themselves back in** without a new invite from you, or just **watch silently** through an unbound seat (which never appears in the member list, only as an "Unbound seat" roster row). The confirmation dialog and this note say so plainly: **send each person only one invite**. Watch the roster's unbound-seat rows to catch silent watchers. To lock someone out for good, use **Rebuild room** — it revokes every seat and rotates the key. A future account system closes this gap; the self-hosted tier discloses it.

**Rebuild the room (owner):** use this for a suspected key leak, a token rotation, or moving hosts — *not* for removing one person (use ✕). **Rebuild room** re-probes the relay, generates a new room key, revokes **every** old seat, and copies a fresh owner invite. Every old invite stops working and **each member must be re-invited**. If your owner token is empty (e.g. a room migrated from an old plaintext setup), rebuild forces you to paste a new setup string S first — otherwise no owner seat can be signed.

**If your key no longer matches** (someone rebuilt the room), the connection dot goes red and a notice says *room key does not match — ask the owner for a new invite string*. If your seat credential is invalid or expired you get *seat credential invalid — ask the room owner for a new invite*; if the relay is too old you get *relay version too old — re-run install.sh*. All three fail loudly rather than showing an empty room with a green dot. **Being removed** (seat revoked) or **leaving** clears the room and its contacts from your settings — you see *Create a room* / *Join a room* again and an empty Peers section; rejoin with a fresh invite from the owner.

**Honest boundaries:** one key per room means members can technically decrypt each other's per-pair entries — the opt-in is enforced by clients, not the server, so rooms remain for people who trust each other. There is no forward secrecy: a leaked key exposes future messages until the room is rebuilt (presence keeps no history, so nothing past is lost). An actively malicious relay can drop or replay packets (it can freeze a slot at an old state); content stays confidential, but freshness is not guaranteed against it. The seat roster is a small file of pseudonymous ids, credential hashes and revocation flags — never names, content or timing statistics; if that file is corrupted the relay starts with an empty roster (kicked members may need re-kicking). Keep your system clock correct: seat tickets are valid for 7 days on the relay's clock.

**Sharing settled records (off by default, opt-in on both ends):** in Settings → Presence → Room members, *share my records* puts your completed/abandoned focus and break rows on the wire for that person only; *copy their records* writes rows you receive into your own log file under their author name. A record lands only when **both** sides ticked each other, and only while fresh: records ride broadcasts for 3 minutes and receivers accept slots seen within 3 minutes, so a session appears in peers' logs at most ~6 minutes after it settles — anything older (peer offline, you offline, presence off) is never copied, by design. Copied rows carry no `anchor` (task paths never leave their vault) and never count toward your today summary. Upgrading order matters: upgrade the relay first, then both plugins — an old relay silently drops the record channel.

**Focus together (synchronized sessions):** anyone in the room can invite the others to start a focus session at the same instant — *🍎 Focus together* in the Peers header, or the command **Invite room to focus together**, then pick a lead time (30 s / 1 / 5 / 10 min). Everyone who joins sees the same countdown under the ring; at the gathering instant each participant's current session yields (a running focus is logged as abandoned, a break is skipped) and the synced focus starts with the inviter's focus length. Joining is always an explicit click, and the join button warns you beforehand if a running session will be interrupted. The inviter sees the joiner count and can cancel; joiners can leave. Invites carry no titles or tasks, and the synced session is logged with an empty title and no task anchor. Countdowns are aligned through the relay's clock, and once you join, the start happens locally even if the relay becomes unreachable. Hosting is device-local: the same person may host from two devices at once, each forming its own group; on the receiving side the newer-created invite from the same person wins. Upgrade order matters here too: relay first, then plugins — an old relay silently drops the invite channel.

<img src="https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/docs/images/presence.png" alt="Timer panel showing a peer focusing on another device and a synchronized focus-together session counting down in lockstep" width="360">

**Security:** the relay operator sees ciphertext and routing metadata only (see *Encryption* above for the full threat model); the room key never reaches the server. Access needs the room token **plus a valid seat credential** — the token alone is no longer full authority, and a revoked seat is locked out even with the token. The owner token (in setup string S and the owner's `data.json`) is the authority to sign invites and kick members; keep S private. Rooms are for people who trust each other; use Tailscale or an HTTPS reverse proxy when the relay crosses networks you don't trust.

**Breaking upgrade (from a plaintext or pre-seat version):** this release is encrypted-only and seat-authenticated — the old plaintext protocol is gone. Upgrade in this order: (1) re-run `install.sh` on the server (it now generates a room token **and** an owner token, and creates the seat-roster directory); (2) upgrade every member's plugin; (3) the owner rebuilds the room (pasting the new setup string S) and re-invites everyone. An old plugin against the new relay gets a connection failure; a new plugin against an old relay gets a "relay version too old" notice. Both ends must upgrade together.

**No telemetry, no official relay server, disabled by default — with the master switch off the plugin makes zero network requests.**

## Known limitations

- Attention badges cover anchored sessions only: a session started without an anchor has no note/task home and stays invisible on the map; embedded blocks (`![[other note]]`) and hover popovers show no badges; with "Automatically update internal links" off, renaming a note leaves its anchors (and badges) at the old path

- Log line format is fixed (no Templater/template engine in v1); dataview queries cover customization needs
- `start`/`end` store absolute instants with a UTC offset; dataview renders them in each viewer's local timezone (configure Dataview → General → Date + Time Format once for clean chips); raw file text shows the writer's wall clock, so cross-timezone copies of the same session read differently in source view while meaning the same instant
- A break paused at exactly 0:00 is indistinguishable from a not-yet-started break in the snapshot — cosmetic only (button label)
- After a restart mid-session, session lengths come from the persisted snapshot (an expired focus is backfilled from its persisted active length, excluding pauses); only legacy snapshots that never persisted a length fall back to the wall-clock span, or the configured focus length when no start time was persisted either
- Today's panel counter is seeded from the log file at startup and day-change; records added by other machines mid-day appear after reload
- Presence on mobile: being seen works only while Obsidian is in the foreground — iOS/Android suspend background JS, so peers see you go stale ~15 s after you leave the app
- Presence rooms have no per-person credentials: in a plaintext room anyone holding the room token can read titles shared with any member; in an encrypted room any member holding the room key can decrypt every member's per-pair entries (the opt-in is client-enforced) — use rooms only with people you trust
- Two devices with the same vault open at once may copy a peer record twice within the sync-skew window (dedup keys travel in `data.json`, but a running instance does not hot-reload keys written by the other device) — accepted limitation
- Focus-together commitments live in memory: restarting Obsidian leaves an invite or drops a joined countdown; break lengths are not yet adopted from the inviter (only the focus length), so breaks can drift apart after the first synced session

## Development

```
src/
  main.ts            plugin entry: wiring only (events, commands, persistence)
  types.ts           all shared types
  timer/engine.ts    pure timer state machine (zero obsidian imports)
  format/time.ts     local-time formatting helpers (pure)
  records/format.ts  log line & child line formatting/parsing (pure)
  records/stats.ts   today-count aggregation (pure)
  records/store.ts   append-only vault writes behind a VaultIO seam
  presence/          wire protocol, per-person peer merge, polling client (pure, injected seams)
  anchor/            task line parsing, block ids, editor helpers
  sound/recipes.ts   builtin tone recipes incl. Westminster school chimes (pure)
  sound/sound.ts     WebAudio playback, file playback, notification guards
  settings.ts        settings tab & defaults
  ui/                sidebar panel, task picker, status bar, restart modal
tests/               vitest unit tests (obsidian stubbed via alias)
relay/               self-hosted presence relay (Node ≥18, zero deps — NOT part of the plugin bundle)
```

- `npm install && npm run dev` — watch build to `main.js`
- `npm run build` — type-check + production bundle
- `npm test` — vitest unit suite
- `npm run lint` — eslint (obsidianmd plugin rules)
- Manual testing: `dev-vault/` (gitignored) symlinks the plugin into a scratch vault

## License

MIT — see [LICENSE](https://github.com/KURANADO2/obsidian-apple-timer/blob/main/LICENSE).
