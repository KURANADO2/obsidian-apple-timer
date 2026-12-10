# 设计文档：中继服务一键部署脚本（install.sh + systemd 自启）+ README 部署节重排

日期：2026-12-10
状态：已批准（2026-12-10 用户经选项确认「按提议做」＋「直接装好并迁移」）
关联：`relay/README.md`（现有手动部署配方）、主 README 三语版 presence 节、`docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md`

## 1. 意图与动机

中继服务目前由用户手动在本地 Mac 起进程（插件指向 `http://127.0.0.1:8799`），Mac 非常驻、关机即房间消失。用户要把它迁到自己的 Ubuntu 服务器（Tailscale 内，`100.84.64.88`）常驻并开机自启。同时站在插件其他用户的角度：装完插件后部署中继的门槛要尽可能低——README 给出清晰部署步骤，最好一行命令装完，服务随机器重启自动拉起。

## 2. 目标 / 非目标 / 反目标

### 2.1 目标

1. 新增 `relay/install.sh`：在 Linux（systemd 发行版，以 Ubuntu 为准）上一条命令完成 Node 检测/安装 → relay 文件落位 → token 生成 → systemd unit 写入 → `enable --now` 开机自启 → 健康检查 → 打印插件侧配置三步
2. 脚本幂等：重复执行＝升级代码、保留已有 token 与端口配置
3. `relay/README.md` 部署节重排为三档：一键脚本（推荐）/ 手动 systemd / Docker，并补卸载命令、防火墙提示、公网 HTTPS（Caddy）指引
4. 主 README EN/CN/JP 三语 presence quick start 同步为一行命令入口
5. 实战迁移：部署到用户的 Ubuntu 服务器，停掉 Mac 本地 relay，插件 Relay URL 指向服务器，验证房间连通

### 2.2 非目标

1. 不在脚本里内置 HTTPS 反代（文档给 Caddy 指引即可）
2. 不做 Windows/macOS 的服务化脚本（relay 本体在任何有 Node ≥18 的机器可手动跑）
3. 不改 relay 协议、relay 代码与插件代码

### 2.3 反目标

1. 脚本不得静默报「已安装」：健康检查必须实测监听端口，失败打印 `journalctl` 日志尾部（README 写作规范 §3.4）
2. token 不得落进 unit 文件、仓库或任何全局可读位置

## 3. 约束

1. relay 零 npm 依赖、Node ≥18；Ubuntu 22.04 apt 源自带 nodejs 为 12.x 过旧，缺失/过旧时需经 NodeSource 安装 Node 22 LTS
2. `curl | bash` 场景本地没有仓库文件：脚本需支持从 GitHub raw 下载两个 `.mjs`；在仓库检出目录里执行时则直接从脚本同目录拷贝（两种来源二选一自动判定）
3. 品牌规则：脚本输出与 README 一切用户可见字符串禁止 pomodoro
4. 三语 README 同步为项目既有约定；relay/README.md 维持英文单语
5. 用户服务器在自己的 tailnet 内；迁移时沿用现有 room token（`RELAY_TOKEN` 预置注入），避免所有客户端重配对
6. 本仓库约定永不自动 push：`curl` 一行命令引用 raw main 分支，需在交付时提醒用户 push 后才对外生效

## 4. 方案（Approaches）

1. **方案 A（采用）：bash 安装脚本 + systemd 原生部署**——relay 是两文件零依赖 node 应用，systemd 原生跑运动部件最少；脚本把现有手动配方压缩成一行，开机自启由 systemd `enable` 天然解决
2. 方案 B（弃）：只完善手动文档——不满足「更简单」，用户点名要脚本；手动步骤仍保留在 README 作脚本失效兜底与透明度
3. 方案 C（弃）：Docker 优先——对零依赖应用多一层抽象，目标用户（Obsidian 用户）未必装 Docker；保留为 README 备选档

## 5. 关键设计决策

以下为用户已批准的方案内容＋我补充的实现决策（标注「我的决定」处未经用户逐条确认，可按此实施）：

1. 安装布局：代码 `/opt/apple-presence-relay/{apple-presence-relay.mjs,relay-core.mjs}`；配置 `/etc/apple-presence-relay/token.env`（chmod 600）；unit `/etc/systemd/system/apple-presence-relay.service`
2. token 三级策略（我的决定）：`token.env` 已存在 → 保留（升级场景）；环境变量 `RELAY_TOKEN` 预置 → 采用（迁移场景）；否则 `node apple-presence-relay.mjs --gen-token` 新生成。token 经 `EnvironmentFile=` 注入而非 unit 内联 `Environment=`（比现有配方更安全，unit 文件不含秘密）
3. `RELAY_PORT`、`HOST` 覆盖值同样持久化进 `token.env`（我的决定：单一 EnvironmentFile，unit 文件保持稳定不需重写）
4. unit 加固：`DynamicUser=yes`、`ProtectSystem=strict`、`PrivateTmp=yes`、`Restart=on-failure`、`After=network-online.target` + `Wants=network-online.target`（我的决定：HOST 绑定特定 IP 如 tailscale 地址时需要网络就绪再启动，原配方的 `network.target` 不够）
5. 健康检查（我的决定）：启动后轮询 `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:<port>/apple-presence/v1/room`，无 token 应得 404（空响应）即证明进程在监听且鉴权在工作；超时未达则打印 `systemctl status` 与 `journalctl -u apple-presence-relay -n 50` 并以非零码退出
6. 脚本收尾打印：Relay URL（优先取 tailscale IP，其次首个非回环 IPv4，我的决定）、room token、插件设置三步、pairing string 提示
7. README 入口：`curl -fsSL https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh | sudo bash`，并列「先下载过目再执行」谨慎变体
8. 卸载路径写进 README：`systemctl disable --now` + 删 unit、`/etc/apple-presence-relay`、`/opt/apple-presence-relay`（我的决定：不提供 uninstall.sh，三行命令文档化即可）

## 6. 留给实施者的细节

1. Node 检测逻辑：`command -v node` + 版本比较 ≥18；缺失/过旧时走 NodeSource（`curl -fsSL https://deb.nodesource.com/setup_22.x | bash -` + `apt-get install -y nodejs`），仅限 Debian/Ubuntu 系，其他发行版报错退出并提示手动装 Node
2. 文件来源判定：脚本同目录存在两个 `.mjs` → 本地拷贝；否则从 raw.githubusercontent.com 下载（版本跟随 main 分支）
3. 三语 README presence 节文案与 relay/README.md 重排的具体措辞
4. 迁移操作序列：ssh ubuntu → 上传 relay 文件与脚本（scp，不依赖 push）→ `RELAY_TOKEN=<现有 token> sudo -E bash install.sh` → 找到并停掉 Mac 上的 relay 进程 → 改插件 data.json 的 relayUrl 为 `http://100.84.64.88:8787` → 插件 Test connection 验证 → 房间成员可见性验证

## 7. 验收标准

1. Ubuntu 服务器上：`systemctl is-enabled apple-presence-relay` 输出 enabled；无 token curl 得 404；带 token GET room 得 200 JSON
2. 开机自启生效（服务器实际重启或 `systemctl start` 冷启动路径验证）
3. Mac 上插件 Test connection 成功，presence 面板房间成员正常
4. 脚本经 `bash -n` 语法检查；shellcheck 可用则零 error
5. 三语 README 同步一致、relay/README.md 三档部署齐全、全部新增用户可见文案无 pomodoro
6. `npm test` 全绿（relay 协议代码未动，作为回归确认）
