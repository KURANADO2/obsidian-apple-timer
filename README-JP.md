# Apple Timer

**言語**：[English](README.md) · [简体中文](README-CN.md) · 日本語

Obsidian 向けの美しいポモドーロ・テクニックタイマー——リング進捗のサイドバーパネル、サウンド通知、任意入力のセッションタイトル、dataview フレンドリーな Markdown ログ、タスクアンカー。最初のセッションはゼロ設定で始められます：タイトルは任意、完全オフライン動作、テレメトリ収集なし。

> **Apple Timer は pomodoro（トマト）のメタファーをもじった独立オープンソースプラグインです。Apple Inc. とは提携・承認・その他いかなる関係もありません。** 名前はトマトをリンゴに置き換えた言葉遊び——🍅 ではなく 🍎 を使うフルーツブランドです。

## 機能

- **リング進捗パネル**——SVG のカウントダウンリング、フェーズラベル、現在のサイクルのリンゴ列、今日のサマリー（`N done · M min today`）
- **ステータスバーミニタイマー**——集中中は `🍎 12:34`、休憩中は `🍏 04:32`。クリックでパネルを開けます。オフにもできます
- **任意のタイトル**——集中セッションは名前ありでも名前なしでも開始可能（タイトルが必須になることはありません）
- **完全なセッション規律**——一時停止/再開、中断（実際の経過分数で記録）、休憩スキップ、`Interrupted +1` カウンター（実行中のカウントはボタンに表示され、記録の `interruptions` フィールドに入ります）、N 回の集中セッションごとの長い休憩
- **タスクアンカー**——`- [ ]` のタスク行を右クリックしてアンカー付き集中セッションを開始。`^apple-xxxxxx` ブロック参照が追加され（以降のセッションで再利用。古い `^pomo-…` 参照も動作継続）、セッション完了時にタスクの下にサマリーの子行が書き込まれます。タスクのテキスト自体は変更されません
- **Markdown ログ**——完了した集中セッションはすべて dataview フレンドリーなリスト項目として `Apple/YYYY-MM.md` に追記されます（ローテーション：なし/日次/月次/年次）。完了した休憩も 🍎 ではなく 🍏 を付けて記録。追記専用書き込みで、iCloud/git 同期 Vault でも安全
- **サウンド通知**——内蔵の WebAudio 合成音 5 種類（オーディオファイル同梱なし）、または Vault 内の任意のオーディオファイル（mp3/wav/ogg/m4a/webm）を選択。音量スライダー、1〜5 回の繰り返し再生で聞き逃し防止、プレビューボタン、任意のデスクトップ通知
- **再起動後も継続**——タイマー状態は `data.json` に永続化。Obsidian が閉じている間に集中セッションが満了した場合、完了したかどうかを尋ねるダイアログが表示されます（黙って破棄も二重記録もしません）
- **モバイル対応**——Node 専用 API なし、`isDesktopOnly: false`。欠けている API（Notification、AudioContext）はサイレントにフォールバック
- **Presence（オプトイン）**——自作のリレー経由で、一緒に集中する仲間とライブ集中状況を共有。デフォルトオフ、ペアごとのタイトル共有、テレメトリなし（[詳細は下記](#presenceオプトイン)）

## インストール

まだコミュニティプラグインディレクトリには未登録です（申請中）。それまでは：

1. 最新の [GitHub Release](../../releases) から `main.js`、`manifest.json`、`styles.css` をダウンロード
2. フォルダ `<あなたの Vault>/.obsidian/plugins/apple-timer/` を作成し、3 ファイルを配置
3. Obsidian で：設定 → コミュニティプラグイン → **Apple Timer** を有効化

Obsidian 1.7.2 以降が必要です。このリポジトリが公開されたら、[BRAT](https://github.com/TfTHacker/obsidian42-brat) ユーザーはリポジトリ URL を追加してインストールすることもできます。

## 使い方

- **ゼロ入力で開始**：🍎 リボンアイコンをクリック（または *Apple Timer: Start or pause* を実行）——現在のノートをアンカーとしてパネルが開きます
- **タスクアンカーで開始**：カーソルを `- [ ]` 行に置く → 右クリック → **🍎 Start a focus session for this task**（コードフェンス内の偽タスク行は無視されます）
- **パネル**：タイトル入力（集中中でも編集可能）、Start/Pause/Resume、Abandon、Interrupted +1、Skip break、クリックでジャンプできるアンカー表示、開いているノートからタスクを選ぶ *Pick task*（集中セッション実行中はロック——1 セッション 1 タスク）

| コマンド | 説明 |
|---|---|
| Open timer panel | サイドバーパネルとタイトル入力を開く/フォーカス |
| Start or pause | 待機 → 現在のノートをアンカーに開始；実行中 → 一時停止；一時停止中 → 再開 |
| Start a focus session for the current task | カーソル下のタスク行にアンカー |
| Abandon current session | 経過分数を添えて `abandoned` として記録 |
| Skip break | 現在の休憩を即終了 |

## データ形式

**ログファイル**：`<Log folder>/<rotation file>.md`——月次ローテーション（デフォルト）は `Apple/2026-12.md`、日次は `Apple/2026-12-01.md`、年次は `Apple/2026.md`、なしは `Apple/apple-log.md`。新しいファイルは `# Apple Timer Log 2026-12` で始まります。記録は追記のみで書き換えなし。セッションは**開始**した日に記録されます。

**記録行**（1 セッションにつき 1 行。任意フィールドは空の場合省略。フィールドはスペース区切り）：

```markdown
- 🍎 (title:: Write the design doc) (start:: 2026-12-01 10:00) (end:: 2026-12-01 10:25) (dur:: 25) (status:: done) (kind:: focus) (interruptions:: 1) (anchor:: [[ProjectX#^apple-a1b2c3]]) (author:: jing)
```

すべての値が dataview のインラインフィールドなので、閲覧ビューでは行が均一なチップとして描画されます：`🍎 Write the design doc 2026-12-01 10:00 2026-12-01 10:25 25 done focus …`。タイトルなしの行はタイトルチップを飛ばして時間チップから始まります——🍎 の後のスペースはどちらの場合も同一です。

休憩行は 🍏 で始まり `(kind:: break)` を持ちます。すべての行が `kind` を書くので、全行が同じ列プレフィックスを共有し、クエリで直接フィルタできます。`kind` のない旧ビルドの行は 🍎 マーカー経由で focus として解析され、下記のスニペットは `i.kind !== "break"` でそれらをカウントし続けます。パネルの今日サマリーは **focus 行のみ**をカウントします。

```markdown
- 🍏 (start:: 2026-12-01 10:25) (end:: 2026-12-01 10:30) (dur:: 5) (status:: done) (kind:: break)
```

| フィールド | 意味 |
|---|---|
| `title` | インラインフィールド、タイトルなしなら省略。サニタイズ済み：`::` → `: `、半角括弧 → 全角括弧。フィールド値が誤読されたり早期終了したりしません |
| `kind` | `focus` または `break`、新しい行では常に書き込み——dataview は 🍎/🍏 マーカーが見えないため、これがクエリ可能なセッション種別になります |
| `start` / `end` | ローカル時刻 `YYYY-MM-DD HH:mm`、意図的に人間可読：dataview はこれらを文字列としてインデックスし、そのまま時系列ソート可能。日付計算には `date(substr(start, 0, 10))` を使用。フィールドがスペース区切りなのは、隣接する括弧があると dataview が 1 つおきにフィールドを落とすことが実測で判明したためです |
| `dur` | 整数分（数値、SUM 可能）。中断セッションは実際の経過分数を持ちます |
| `status` | `done` または `abandoned` |
| `interruptions` | 0 より大きいときのみ |
| `anchor` | アンカー先ノートへの wikilink、タスクレベルアンカーは `#^apple-…` ブロック付き（`anchor` という名前なのは dataview がリスト項目の `task` を予約しているため） |
| `author` | 設定されているときのみ（v2 のマルチ Vault 用予約） |

以前の試験ビルドが書いた行（ISO-T 時刻や旧 `task::` キー）も統計とクエリで解析できます。

**タスクの子行**（完了時にアンカー先タスクの下に書き込み、タブインデント、中断セッションでは書かない。無効化可能）：

```markdown
- [ ] Finish the feature ^apple-a1b2c3
	- [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)
```

**タスク別集中サマリー**——任意のノートに `dataviewjs` ブロックとして貼り付け（フォルダは Log folder 設定に合わせて調整）：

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

> 🍎 キーは、コミュニティのスニペットの一部が使っている 🍅 規約の置き換えです——以前そのようなスニペットをコピーしていた場合は、コード内の絵文字を一度変更してください。

## 設定

| グループ | 設定 | デフォルト |
|---|---|---|
| Timers | Focus duration | 25 分（スライダー 1–60） |
| Timers | Seconds mode (testing) | オフ——スライダーが秒に切り替わり（focus 5–600、breaks 1–300）高速なエンドツーエンドテスト用。数値は保たれ、切り替え時に単位が変わります |
| Timers | Short break / Long break | 5 / 15 分（1–30） |
| Timers | Long break interval | 集中セッション 4 回ごと（2–8） |
| Automation | Auto-start breaks / Auto-start next focus session | オフ / オフ（自動開始される集中は前のタイトルとアンカーを継承） |
| Logging | Enable logging | オン |
| Logging | Log folder | `Apple` |
| Logging | Log file rotation | Monthly |
| Task linking | Write child line under task | オン |
| Task linking | Auto-append block reference | オン |
| Sound | Enable sound | オン |
| Sound | Alert sound | Chime（内蔵 5 種類 + Vault のオーディオファイル） |
| Sound | Volume | 70% |
| Sound | Repeat | 1 (alert plays 1–5 times) |
| Sound | Repeat gap | 0.5s (0.2–2s of silence between plays) |
| Sound | Also alert on break end | オン |
| Sound | System notification | オフ（デスクトップのみ。有効化時に許可を求めます） |
| Appearance | Show status bar timer | オン |
| Author | Author name | 空（空ならフィールド省略） |
| Presence | Enable presence | **オフ**——マスタースイッチ。オフ = ネットワークリクエストゼロ |
| Presence | Relay URL / Room token | 空——自作リレー（[relay/README.md](relay/README.md)） |
| Presence | Display name | 空 → Author name にフォールバック → 「Anonymous」 |
| Presence | Let peers see my status / Show peers in my panel | オン / オン——独立スイッチ |
| Presence | Poll interval | 3 秒（2/3/5/10） |
| Presence | Room members | ピアごとの「Share my title with them」オプトイン。ペアリング文字列のコピー/ペースト。接続テスト |

時間の変更は以降のフェーズに適用されます——実行中のセッションは元のスケジュールを保ちます。

## Presence（オプトイン）

一緒に集中する仲間の集中状況をライブで——タイマーパネルにフェーズ、カウントダウン、今日の 🍎 数を表示、Vault とデバイスを越えて。Presence は**デフォルトオフ**で、部屋全員が接続する小さな自作リレー（依存ゼロ、メモリのみ）が必要です。公式サーバーはありません。

**送信されるもの**（有効化中のみ、*あなたの*リレーへのみ）：表示名、フェーズ、実行フラグ、残り時間、サイクル位置、今日のカウントと分数、デバイスの種類。セッションの**タイトルとタスクテキスト**は、設定 → Presence → Room members で明示的にチェックした人にのみ送られます——部屋全体には決して送られません。ノートパスが Vault の外に出ることはありません。

**3 ステップで部屋をセットアップ：**

1. 常時稼働マシンで：`node relay/apple-presence-relay.mjs --gen-token`
2. リレーを起動：`RELAY_TOKEN=<token> node relay/apple-presence-relay.mjs`——systemd/Docker/tailscale のレシピは [relay/README.md](relay/README.md)
3. Obsidian → 設定 → Apple Timer → Presence：有効化して Relay URL を設定（例 `http://100.x.y.z:8787`）、トークンをペースト

**招待：** *Copy pairing string* → 任意のプライベートな経路で送信 → 相手が *Paste pairing string*。リレー設定が自動入力され、あなたが相手のメンバーリストに追加されます（相手の表示名は変更しません）。その後、各自が *Share my title with them* をチェックしてペアごとのタイトル共有を有効化します。*Test connection* はリレーの疎通確認です。

**セキュリティ：** リレー運用者は部屋のすべてのトラフィックを見ることができます（自前ホスト = 自前信頼）。そしてルームトークンは完全な権限です——持つ者は誰でも、他のメンバーと共有されたタイトルを含め部屋を読めます。部屋は互いに信頼する人たちのためのものです。信頼できないネットワークを越える場合は Tailscale や HTTPS リバースプロキシを使ってください。

**テレメトリなし、公式リレーサーバーなし、デフォルト無効——マスタースイッチがオフならプラグインはネットワークリクエストを一切行いません。**

## 既知の制限

- ログ行フォーマットは固定（v1 に Templater/テンプレートエンジンなし）。カスタマイズは dataview クエリで対応
- `start`/`end` は**ローカル時刻**で保存。別のタイムゾーンからログを編集しても変換されません
- ちょうど 0:00 で一時停止した休憩は、スナップショット上まだ始まっていない休憩と区別できません——見た目だけ（ボタンラベル）
- セッション途中の再起動後、中断セッションのアクティブ分数は設定された集中時間で計算されます（元の長さは永続化されません）
- パネルの今日カウンターは起動時と日付変更時にログファイルからシードされます。他のマシンが日中に追加した記録はリロード後に表示されます
- モバイルの Presence：「見られる」のは Obsidian がフォアグラウンドのときだけ——iOS/Android はバックグラウンド JS を停止するため、アプリを離れて約 15 秒でピアにはあなたが古い状態として表示されます
- Presence 部屋には個人ごとの認証情報がありません：ルームトークンを持つ者はどのメンバーと共有されたタイトルも読めます——部屋は信頼できる相手にのみ使ってください

## 開発

```
src/
  main.ts            プラグインエントリ：配線のみ（イベント、コマンド、永続化）
  types.ts           すべての共有型
  timer/engine.ts    純粋なタイマー状態機械（obsidian import ゼロ）
  format/time.ts     ローカル時刻フォーマットヘルパー（純粋）
  records/format.ts  ログ行と子行のフォーマット/解析（純粋）
  records/stats.ts   今日カウントの集計（純粋）
  records/store.ts   VaultIO シームの裏の追記専用 Vault 書き込み
  presence/          ワイヤプロトコル、人別ピアマージ、ポーリングクライアント（純粋、注入シーム）
  anchor/            タスク行解析、ブロック ID、エディタヘルパー
  sound/sound.ts     WebAudio 合成、ファイル再生、通知ガード
  settings.ts        設定タブとデフォルト
  ui/                サイドバーパネル、タスクピッカー、ステータスバー、再起動モーダル
tests/               vitest ユニットテスト（obsidian は alias でスタブ）
relay/               自前 Presence リレー（Node ≥18、依存ゼロ——プラグインバンドルには含まれません）
```

- `npm install && npm run dev`——`main.js` へのウォッチビルド
- `npm run build`——型チェック + 本番バンドル
- `npm test`——vitest ユニットスイート
- `npm run lint`——eslint（obsidianmd プラグインルール）
- 手動テスト：`dev-vault/`（gitignore 済み）がスクラッチ Vault にプラグインを symlink
- 設計ドキュメントと実装計画：`docs/superpowers/`

## ライセンス

MIT——[LICENSE](LICENSE) を参照。
