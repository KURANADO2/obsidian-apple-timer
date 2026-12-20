# P4 打磨 GUI 抽验记录（2026-12-20，用户同意 9222）

环境：Obsidian 1.15.1，`--remote-debugging-port=9222`，dev-vault（符号链接临时重指工作树 polish-p4-perf-ux，验完已还原主仓根）；CDP 驱动 /tmp/at-gui/cdp.mjs＋本单脚本 p4-keyboard.mjs / p4-trusted-enter.mjs / p4-trusted-space.mjs。插件中途 disable/enable 重载以加载 Important 1 修复后的构建。

## 结果

1. **C④ 年果园键盘属性**：24 个可点果 outer g 全部 tabindex=0 / role=button / aria-label 非空 / class 含 at-orchard-fruit（样本 aria 如「2026-12-09 · 🍎 · session 55」）
2. **焦点可达**：可见果 `focus()` 后 document.activeElement 即该 g（tag g、class at-orchard-fruit）。首探 focused=false 系选中隐藏预览缓存副本（getClientRects=0）的假象，按可见性过滤后正常
3. **trusted Enter**（Input.dispatchKeyEvent 真实键事件）：聚焦果 → Enter → 打开当日日志 Apple/2026-12.md ✓
4. **trusted Space**：聚焦果 → Space → 打开当日日志 ✓ 且预览 scrollTop 保持 0（preventDefault 防滚动生效）✓
5. **周果园口径一致**：临时内存 author=regtime（本周记录作者，验完还原 ''，不落盘）后周块渲染「Dec14–Dec20 · 2 🍎 · 4m · 12 fallen」，6 个可点果全带 tabindex/role/aria，class 为 `at-orchard-fruit at-week-fruit` 共存；焦点＋Enter 打开日志 ✓。author='' 时本周 0 果属 Rule A 作者过滤的正确口径（本周记录皆 author:: regtime）
6. **焦点轮廓**：聚焦果 computed outline = rgb(138, 92, 245)（--text-accent）solid ≈1.83px，:focus-visible 规则生效。整页截图 /tmp/at-gui/p4-focus-ring2.png（stage0 缩放 0.45 下果仅 ~5px，轮廓肉眼难辨）；局部放大/zoom 补拍因坐标与布局假象未获清晰特写，**轮廓存在性以 computed style 为准**，视觉特写留待用户人工清单第 3 项顺带确认
7. **冒烟**：Tasks Test 阅读视图 6 枚任务徽章渲染正常；console 全程零错误（Runtime.exceptionThrown / Log.error / console.error 捕获为空）
8. **面板今日数**：author='' 时「0 done · 0 min today」与索引口径一致（今日记录皆 regtime 作者）；B 的混合布局/跨午夜语义由单测钉住（todayCounter.test.ts）

## 环境改动与还原

- dev-vault 符号链接：重指工作树 → **已还原主仓根**
- dev-vault 工作区布局：抽验中 detach 了多余面板/分栏（夹具 vault，布局持久化在 workspace.json，不影响产品）
- 内存 settings.author 临时 regtime → 已还原 ''；body zoom 临时 3 → 已还原
- **9222 端口仍开着：请用户以普通方式重启 Obsidian 关闭**（项目约定）

## 结论

C④ 键盘可达活体验证通过（属性/焦点/trusted Enter/Space/防滚动/周果园口径/轮廓 computed）；A/B 冒烟无异常。GUI 项不阻塞合并。