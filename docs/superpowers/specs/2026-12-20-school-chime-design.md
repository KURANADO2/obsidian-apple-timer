# 校园钟声与分阶段铃声设计（2026-12-20）

## 1. 意图与背景

用户觉得现有提示音偏短，希望加入怀旧的校园上下课铃声，并为 focus 结束与休息结束分别设置铃声。校园铃声即威斯敏斯特钟声（Westminster Quarters，《魔卡少女樱》及日本学校广泛使用的上下课铃），旋律诞生于 1793 年、已进入公有领域：自行合成零版权风险，不使用动画原声录音。

现状：5 个内置音（chime/bell/marimba/digital/soft）全部由 WebAudio 振荡器现场合成，规格限定每个 0.5–2 秒；focus 结束与休息结束共用同一个 `sound` 设置，休息端仅由 `notifyBreakEnd` 开关控制响不响；已支持选择 vault 内自定义音频文件。

## 2. 已确认的决策（对话中用户拍板）

1. 新增两个内置音：校园钟声·下课 / 校园钟声·上课，同一段威斯敏斯特旋律、不同乐句组合与顺序（用户记忆中的母校铃声即「同一段旋律换了顺序」，并非两首曲子）
2. 长度选两句版，约 8–10 秒（在单句 4–5 秒 / 两句 8–10 秒 / 完整四句 16–20 秒三个选项中选定）
3. 新增「Break sound」设置项，默认跟随 focus 铃声，老用户无感知
4. Repeat（1–5 次）与 Repeat gap 对长铃声照常生效，默认 1 次，不做特殊处理

## 3. 方案：扩展现有合成配方系统（唯一合理路线）

在 `src/sound/sound.ts` 的 `RECIPES` 中新增两条长乐句配方，复用现有 AudioContext 时钟预调度机制（`repeatOffsets` / `maxToneEnd` 已按配方实际时长计算，长配方无需改调度架构）。备选路线不成立：

1. 内置音频文件：增大插件体积、录音版权需逐一清理，与现有零资源架构相悖
2. 系统通知音：跨平台不可控、无法定制音色与旋律

## 4. 实现要点（AI 的决定，用户可否决）

1. ID 与文案：`schoolEnd` / `schoolStart`，英文标签 "School chime (class end)" / "School chime (class start)"；一切用户可见字符串不出现 pomodoro
2. 乐句选择：下课 = 经典校园两句（第 4 句 → 第 1 句，落音下行，最熟悉的「叮—咚—叮—咚」）；上课 = 偏上行的组合（第 2 句 → 第 3 句）。四个音为 B3 / E4 / F♯4 / G♯4；实现时对照参考录音校对音序与节奏，音符时值约 0.6–0.8 秒、余音自然重叠。两句之间空两拍（1.6 秒），第二句自第 7 拍起，总时长约 9.6 秒（用户 2026-12-20 试听反馈：原均匀排列中段太赶，改为「噔～噔～噔～噔～ 空两拍 噔～噔～噔～噔～」）
3. 音色：每音 = 基频 + 数个泛音、各自独立指数衰减，近似管钟；用现有 ToneSpec 多条 sine 条目表达，不改现有 5 个内置音。2026-12-21 用户试听反馈「有点闷」：改为 5 泛音提亮——基频 peak 0.5→0.4，八度 0.15→0.22、十二度 0.08→0.14，新增 4.2 倍频钟体 shimmer（0.08）与 6.5 倍频脆敲击瞬态（0.07），旋律/节奏/空拍不动
4. 长度规格放宽：代码注释「each recipe stays within 0.5–2s」改为「短音 0.5–2s；校园钟声 ≤12s」（注释引用的 spec §13.1 文件不在仓库内，更新注释即可）
5. 设置层：`sound` 键名不变（无数据迁移），UI 名称 "Alert sound" → "Focus sound"；新增 `breakSound: string`，哨兵值 `'same'` 表示跟随 focus（出厂默认初为 `'same'`，2026-12-21 起改为 `'schoolStart'`，见 §4.8），下拉首项 "Same as focus sound"，其余选项与 focus 下拉一致（内置音 + vault 音频文件 + 悬空选择保持可见）；Volume / Repeat / Repeat gap 两铃共用；`notifyBreakEnd` 开关语义不变
6. 播放路由：`playSettingSound(s, phase)` 增加阶段参数，focus-completed → focus 音；break-completed 与 break-skipped → 解析后的 break 音；解析逻辑抽为纯函数 `resolveBreakSound(s)` 走 TDD
7. 预览：两个下拉各带 Preview 按钮，复用现有 preview 机制并参数化（忽略 enableSound 总开关的语义不变）
8. 默认音（2026-12-21 用户拍板，取代原「默认仍为 chime」决定）：出厂默认 `sound: 'schoolEnd'`、`breakSound: 'schoolStart'`，新用户安装即听到「focus 结束 = 下课铃、休息结束 = 上课铃」的学校搭配；老用户已保存的选择不受影响，「恢复默认设置」回到这对新默认
9. 设置重置：`resetToDefaults` 展开 `DEFAULT_SETTINGS`，新字段自动覆盖，补测试确认

## 5. 非目标

1. 不内置任何音频文件
2. 不按阶段拆分 Volume / Repeat / Repeat gap
3. 本轮不加其他新音效（配方系统使后续追加成本很低）
4. 不改动现有 5 个内置音的听感

## 6. 验收与同步义务

1. vitest：新配方形状与时长上限、`resolveBreakSound`、设置默认值与重置覆盖新字段；现有测试全绿
2. 手动/GUI 验证：两个铃声音色与时长试听、focus/break 分别触发正确的音、老用户既有选择不受影响
3. 三语 README（README.md / README-CN.md / README-JP.md）Sound 节同步，链接一律绝对 URL
4. 合入 main 前本地 `npm test && npm run build` 全绿；不 push