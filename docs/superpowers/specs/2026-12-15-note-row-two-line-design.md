# 速记框两行布局（placeholder 截断与跳过可发现性）设计

日期：2026-12-15
状态：待用户确认
范围：一期速记框的纯视觉/布局修正，不改任何行为与数据契约

## 1. 意图与背景

现场：速记行总宽上限 320px，Internal/External 两按钮约 146px + 间隙 12px，输入框实际约 162px；placeholder「What pulled you away? (optional)」约 208px，截断停在「(o」——用户看不到 optional，误以为必填。更深一层：跳过方式（空回车/Esc 只计数）从来没有任何可见提示，placeholder 完整也只是个单词，教不会逃生门

## 2. 目标 / 非目标

目标：
1. placeholder 全文可见（含 optional）
2. 跳过方式常驻可见：灰字提示「Esc = count only」（Esc 任何时候都只计数不留字，语义准确）
3. 打长句时输入框不再横向滚动（宽度 162px → 320px）

非目标：
1. 不改按键行为（Enter/Esc/IME 守卫原样）、不改数据契约、不改引擎
2. 不加设置项、不加 Skip 按钮（与 Esc 语义重复，灰字更轻）
3. 不动面板其他区域布局

## 3. 方案取舍（用户已选 A）

- A（采纳）拆两行：输入框独占一行拿满 320px；第二行 Internal/External + 灰字提示。代价仅展开时多约 26px 高，速记框 transient、收起零成本
- B 否决：一行 + 问句 placeholder——截断消失但可选/跳过只能进 hover tooltip，移动端无 hover 等于没教
- C 否决：Optional 提前——保住了 optional 却截掉问句，且依旧没教 Esc

## 4. 定死的细节

1. 骨架结构不变（一次建好、render 不重建输入框）：noteRowEl 内改为两个子容器——`at-note-line-input`（含现有 input）与 `at-note-line-actions`（含现有两按钮 + 新 span.at-note-hint）
2. placeholder 文案不变：`What pulled you away? (optional)`
3. 提示文案固定：`Esc = count only`；类名 `at-note-hint`，muted 色（var(--text-muted)）、字号小于按钮（约 0.75rem）
4. 样式全走 styles.css：`.at-note-row` 改 flex-direction: column（展开态），输入行 width:100%；actions 行 flex-wrap、gap 6px、justify-content: center；hint 不换行挤压按钮（flex-shrink:0 或 margin-left:auto 由实现定）
5. 按钮文案/tooltip/类名不变；IME 守卫、disarm 逻辑、render 门控原样

## 5. 验证

1. `npm run build` + 全量 `npm test`（无逻辑改动，应原样全绿）
2. GUI/CDP 实测：展开后 input.clientWidth ≥ placeholder 像素宽（canvas measureText 同字体）；hint 可见且不被截；Esc/空回车/分类提交/IME 组合态行为复验不回归
3. 窄面板（侧栏拖窄）下 actions 行换行不溢出

## 6. 留给实现者

1. 两行间距、hint 与按钮的对齐方式（居中跟随 vs 右对齐）
2. hint 在极窄宽度下的换行策略（允许整行换到按钮下方，不允许截断文字）