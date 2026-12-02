# Presence 开工冒烟结果（设计 §13.0 门禁）

- 日期：2026-12-02 16:47–16:57（本地）
- 验证目标：Obsidian `requestUrl` 对 `http://` 局域网地址的 GET/POST 可达性（桌面 + 移动真机）
- 冒烟 relay：`/tmp/at-smoke/smoke-relay.mjs`（一次性，未进仓库；每请求打一行 stdout）
- **端口裁决**：计划原定 8787 被无关 Python 进程（PID 38158）占用，改用 8799（仅冒烟环境，与 relay 默认端口 8787 的产品决策无关）
- Mac 局域网 IP：`172.16.0.236`（en0）；tailnet IP `100.68.180.117` 备用未用
- 冒烟插件：`/tmp/at-smoke/smoke-plugin/`（id `apple-presence-smoke`，ribbon 触发 GET+POST，Notice 与 `lastResult` 双通道回报），部署于 `Regtime/.obsidian/plugins/apple-presence-smoke/`（iCloud 同步至 iPhone）

## 桌面端（PASS）

- **实现裁决**：CDP `Runtime.evaluate` 主 world 中 `require('obsidian')` 不可用（MODULE_NOT_FOUND，obsidian 模块仅在插件模块上下文注册）→ 桌面冒烟改经真实插件上下文：Obsidian 桌面打开 Regtime 窗口（加载 apple-presence-smoke），CDP 调 `app.plugins.plugins['apple-presence-smoke'].run()`。验证路径与移动端同一份插件代码，更贴近真实运行时
- 方式：`open -a Obsidian --args --remote-debugging-port=9222`（用户同意后 pkill -TERM 重启）+ `/tmp/at-gui/cdp.mjs`（Runtime.evaluate, awaitPromise）
- 返回：`{"ok":true,"get":200,"post":200,"getBody":"{\"v\":1,\"relayNow\":1796201801816,\"members\":[]}"}`
- relay.log 证据（UA 为 Obsidian 原生栈，非 curl）：

```
2026-12-02T08:56:41.815Z GET /apple-presence/v1/room?me=smoke-phone auth=no Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) obsidian/1.14.5 Chrome/150.0.7871.250 Electron/43.8.3 Safari/537.36
2026-12-02T08:56:41.820Z POST /apple-presence/v1/presence auth=yes Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) obsidian/1.14.5 Chrome/150.0.7871.250 Electron/43.8.3 Safari/537.36
```

## 移动真机（PASS）

- 设备/系统：iPhone（用户手机实测；UA 报 `CFNetwork/3896.200.61 Darwin/27.2.0`，具体型号未采集）
- 网络：与 Mac 同一 Wi-Fi，直连 `http://172.16.0.236:8799`（未走 Tailscale）
- 部署方式：插件经 iCloud 同步入 Regtime vault；插件升级为 onload 5 秒自动跑（免去手机上找 ribbon 图标的摩擦），用户杀 app 重开后自动触发
- Notice 原文（用户转述）：`SMOKE OK get=200 post=200`
- relay.log 对应行（UA 证明走的是 Apple 原生 CFNetwork 栈而非 webview fetch）：

```
2026-12-02T09:16:45.737Z GET /apple-presence/v1/room?me=smoke-phone auth=no Obsidian/404 CFNetwork/3896.200.61 Darwin/27.2.0
2026-12-02T09:16:45.749Z POST /apple-presence/v1/presence auth=yes Obsidian/404 CFNetwork/3896.200.61 Darwin/27.2.0
```

## 门禁判定：PASS（继续实施）

桌面（Electron 原生栈）与移动真机（iOS CFNetwork 原生栈）对 `http://` 局域网地址的 GET/POST 各一次成功，`requestUrl` 选型的核心风险（设计 §8.7/§15.4.1）实证消除。实施继续，进入任务 2。

## 清理记录

- smoke relay（8799）已杀；`/tmp/at-smoke/`、`/tmp/at-gui/` 留在机器外目录不入库
- Regtime vault 的 `apple-presence-smoke` 插件目录与启用清单条目已删除（iCloud 同步后手机端自动卸载）
- 已提醒用户以普通方式重启 Obsidian 关闭调试端口 9222（任务 11 GUI 验证时再开）
