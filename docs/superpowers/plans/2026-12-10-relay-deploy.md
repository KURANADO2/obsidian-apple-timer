# 中继服务一键部署脚本 + README 部署节重排 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任何用户在一条命令内把 Apple Timer presence relay 装成 Linux systemd 常驻服务（开机自启），并把用户自己的 relay 从 Mac 迁到其 Ubuntu 服务器

**Architecture:** 新增 `relay/install.sh`（纯 bash，双模式文件来源：脚本同目录拷贝或 GitHub raw 下载），落位 `/opt/apple-presence-relay` + `/etc/apple-presence-relay/token.env` + hardened systemd unit；文档层重排 `relay/README.md` 为「一键脚本/手动/Docker」三档并三语同步主 README；最后实战部署到用户的 ubuntu 服务器完成迁移

**Tech Stack:** bash、systemd、Node ≥18（缺失走 NodeSource 22 LTS）、curl、Tailscale

**Spec:** `docs/superpowers/specs/2026-12-10-relay-deploy-design.md`

## Global Constraints

- relay 本体零 npm 依赖不变，本任务不给仓库新增任何依赖
- 一切新增用户可见字符串（脚本 stdout/stderr、README 新增文案）禁止 pomodoro；既有例外（manifest description、EN README 首句、免责声明）不动
- 主 README 改动必须 EN/CN/JP 三语同步；中文文案全角标点、段末不落句号
- room token 只允许存在于 `/etc/apple-presence-relay/token.env`（chmod 600），不得进 unit 文件、仓库、脚本硬编码
- 安装布局固定：代码 `/opt/apple-presence-relay/`，服务名 `apple-presence-relay`，默认端口 8787
- 脚本必须幂等：重复执行＝升级代码、保留已有 token 与端口配置
- 永不自动 push（合并后停在本地 main）

## Review Focus

1. **升级重跑不得改 token、不得把服务留在停止态**——Task 2 步骤 5 用第二次执行实测钉住
2. **健康检查探测地址必须跟随 HOST 绑定**（绑定特定 IP 时探 127.0.0.1 会假失败）——脚本契约钉住，Task 1 评审核对
3. **Ubuntu 22.04 的 apt nodejs 12.x 必须被识别为过旧并升级**，否则服务装完即 crash loop——版本比较逻辑 ≥18 判定，Task 1 步骤 3 代码评审钉住（用户服务器无法实测 22.04 路径）
4. **curl|bash 场景 raw 下载失败必须报清晰错误**（含 URL），且不得污染已在运行的服务——下载先落 mktemp 临时目录、两文件齐全才 mv 进 /opt（原子升级），Task 2 步骤 6 实测钉住
5. **脚本中途失败不得静默报「已安装」**——健康检查失败必须打印 journalctl 尾部并以非零码退出，Task 2 实际输出核对

---

### Task 1: relay/install.sh 一键安装脚本

**Files:**
- Create: `relay/install.sh`（chmod +x）

**Interfaces:**
- Consumes: `relay/apple-presence-relay.mjs` 的 `--gen-token` 参数与 `relay-core.mjs`（同目录文件，拷贝/下载对象）
- Produces（Task 2 执行它，Task 3/4 把它写进 README，命令文本必须逐字节一致）:
  - 入口一行命令：`curl -fsSL https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay/install.sh | sudo bash`
  - 环境变量契约：`RELAY_TOKEN`（可选，预置 token，迁移场景）、`RELAY_PORT`（默认 8787）、`HOST`（默认 0.0.0.0）、`RAW_BASE`（默认 `https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/main/relay`，测试可覆盖）
  - 退出码：0 成功；1 任何前置/健康检查失败（失败时 stderr 有人话原因）
  - 服务名 `apple-presence-relay`、路径 `/opt/apple-presence-relay`、`/etc/apple-presence-relay/token.env`、`/etc/systemd/system/apple-presence-relay.service`

**脚本行为契约（实现者按此写 body，顺序即执行顺序）：**

1. `set -euo pipefail`；前置检查依次为：EUID=0（否则提示用 sudo 并退出 1）→ `/run/systemd/system` 存在（否则报「需要 systemd 发行版」退出 1）→ `command -v curl`
2. Node 检查：`command -v node` 且主版本 ≥18 则通过；否则若是 apt 系（`command -v apt-get`）走 NodeSource `setup_22.x` + `apt-get install -y nodejs`；都不是则报错退出（提示手动装 Node ≥18）。**实施前先用 Context7/WebFetch 核对 nodesource/distributions 当前推荐命令形态，若 `setup_22.x` 已变以官方为准**
3. 文件落位：`mkdir -p /opt/apple-presence-relay`；若脚本同目录同时存在两个 `.mjs` 则本地拷贝，否则 `curl -f` 从 `$RAW_BASE` 下载 `apple-presence-relay.mjs` 与 `relay-core.mjs`（下载前回显 URL）。**下载模式先落 `mktemp -d` 临时目录，两文件齐全且非空才 `mv` 进 /opt**——升级途中下载失败时 /opt 里的旧文件必须原封不动（原子升级）
4. token 三级策略：`token.env` 已存在 → 读出保留；否则 `$RELAY_TOKEN` 非空 → 采用；否则 `node /opt/apple-presence-relay/apple-presence-relay.mjs --gen-token` 生成。`/etc/apple-presence-relay` 目录 750，`token.env` 写入 `RELAY_TOKEN`/`RELAY_PORT`/`HOST` 三行后 chmod 600（升级时：已有值被本次环境变量显式覆盖才变）
5. unit 文件写入（heredoc）：`EnvironmentFile=/etc/apple-presence-relay/token.env`、`ExecStart=<command -v node 解析出的绝对路径> /opt/apple-presence-relay/apple-presence-relay.mjs`、`DynamicUser=yes`、`ProtectSystem=strict`、`PrivateTmp=yes`、`NoNewPrivileges=yes`、`Restart=on-failure`、`After=network-online.target`、`Wants=network-online.target`、`[Install] WantedBy=multi-user.target`
6. `systemctl daemon-reload` → `systemctl enable apple-presence-relay` → `systemctl restart apple-presence-relay`
7. 健康检查：探测地址 = `HOST` 为 0.0.0.0 时用 127.0.0.1、否则用 `HOST` 本身；每秒一次最多 10 次轮询 `http://<探测地址>:<端口>/apple-presence/v1/room`，无 token 期望 HTTP 404，带 `Authorization: Bearer <token>` 期望 200；两者都过才算成功。失败打印 `systemctl status --no-pager` 与 `journalctl -u apple-presence-relay -n 50 --no-pager` 后退出 1
8. 收尾打印（全角/半角按英文输出，禁止 pomodoro）：Relay URL（`hostname -I` 里优先取 `100.64.0.0/10` 段的 tailscale IP，否则首个非回环 IPv4）、room token、插件设置三步（Settings → Apple Timer → Presence → 填 URL 和 token）、ufw 放行提示一行、公网部署需 HTTPS 反代提示一行

- [ ] **Step 1: 核对 NodeSource 安装命令现状**

用 Context7 或 WebFetch 查 `nodesource/distributions` README，确认 Node 22 LTS 的安装命令仍是 `curl -fsSL https://deb.nodesource.com/setup_22.x | bash -` + `apt-get install -y nodejs`；有变则按官方修正脚本内命令

- [ ] **Step 2: 按契约写 relay/install.sh 并 chmod +x**

- [ ] **Step 3: 语法与静态检查**

Run: `bash -n relay/install.sh`
Expected: 无输出（语法通过）。shellcheck 本机不可用（已确认未安装），跳过；Node 版本比较逻辑（`node -p 'process.versions.node.split(".")[0]'` 与 18 的数值比较）自查一遍

- [ ] **Step 4: 非 root 快速失败路径实测（macOS 上可测）**

Run: `bash relay/install.sh; echo "exit=$?"`
Expected: stderr 提示需要 sudo/root，`exit=1`，本机没有任何文件被创建

- [ ] **Step 5: 品牌检查**

Run: `grep -ci pomodoro relay/install.sh`
Expected: `0`

- [ ] **Step 6: Commit**

```bash
git add relay/install.sh
git commit -m "feat(relay): one-shot systemd installer script"
```

---

### Task 2: Ubuntu 服务器实战部署 + 从 Mac 迁移

**Files:**
- 仓库内无新文件（运维操作）；改动主检出区的本地配置 `data.json`（gitignored，不属于提交物）

**Interfaces:**
- Consumes: Task 1 的 `relay/install.sh` 及其环境变量契约；现有 token（主检出 `data.json` 的 `roomToken`，当前值 `a904ee…9fc1`，执行时以文件实际值为准）
- Produces: 运行中的服务器 relay `http://100.84.64.88:8787`（同一 token）；**安装脚本的真实完整输出**（Task 3 事实核对用）；Mac 本地 relay 已停、插件已指向服务器

- [ ] **Step 1: 记录 Mac 现状（回滚依据）**

Run: `lsof -nP -iTCP:8799 -sTCP:LISTEN`（主检出区）
Expected: 记下 PID 与完整命令行（含 RELAY_TOKEN/RELAY_PORT 环境变量来源）；这是迁移失败时的回滚路径，写进交付汇报

- [ ] **Step 2: 确认 ssh 可达与服务器环境**

Run: `ssh ubuntu.tail28c408.ts.net 'lsb_release -ds; command -v node && node -v; systemctl --version | head -1; sudo -n true 2>&1' `
Expected: 拿到 Ubuntu 版本号、node 现状、sudo 是否免密。主机名不通则依次试 `ubuntu@100.84.64.88`、`root@100.84.64.88`；全部失败问用户 ssh 方式。sudo 需要密码时后续步骤改用 `ssh -t`

- [ ] **Step 3: 上传三个文件（scp，不依赖 git push）**

Run: `scp relay/install.sh relay/apple-presence-relay.mjs relay/relay-core.mjs <server>:apple-relay-install/`（先 `ssh <server> mkdir -p apple-relay-install`）
Expected: 三文件同目录落位 → 脚本将走本地拷贝模式

- [ ] **Step 4: 正式安装（注入现有 token 保持配对）**

Run: `ssh <server> 'cd ~/apple-relay-install && RELAY_TOKEN=<现有token> sudo -E bash install.sh'`（sudo 需密码时用 `ssh -t`）
Expected: 健康检查 404+200 双通过，收尾打印 Relay URL/token/插件三步。**完整保存输出**（Task 3 用）

- [ ] **Step 5: 幂等升级实测（Review Focus 1）**

Run: 原样再执行一次 Step 4 命令
Expected: token 与首次一致（对比两次输出）、`systemctl is-active` 仍为 active、服务重启但配置未变

- [ ] **Step 6: 坏 RAW_BASE 演练（Review Focus 4，升级失败原子性）**

Run: `ssh <server> 'cksum /opt/apple-presence-relay/*.mjs > /tmp/before.ck && mkdir -p /tmp/rawtest && cp ~/apple-relay-install/install.sh /tmp/rawtest/ && cd /tmp/rawtest && RAW_BASE=https://raw.githubusercontent.com/KURANADO2/obsidian-apple-timer/no-such-branch/relay sudo -E bash install.sh; echo exit=$?; cksum -c /tmp/before.ck; systemctl is-active apple-presence-relay'`
Expected: 清晰报错含下载 URL，`exit=1`；`cksum -c` 全部 OK（/opt 旧文件未被污染）；服务仍 `active`（下载失败发生在触碰服务之前）。验完 `rm -rf /tmp/rawtest /tmp/before.ck`

- [ ] **Step 7: 服务器侧验收**

Run: `ssh <server> 'systemctl is-enabled apple-presence-relay; systemctl is-active apple-presence-relay; ls -l /etc/apple-presence-relay/token.env; grep -c RELAY_TOKEN /etc/systemd/system/apple-presence-relay.service; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8787/apple-presence/v1/room; curl -s -H "Authorization: Bearer <token>" http://127.0.0.1:8787/apple-presence/v1/room'`
Expected: `enabled`、`active`、token.env 权限 `-rw-------`、unit 文件 grep 计数 `0`、无 token `404`、带 token 返回 `{"v":1,...}` JSON

- [ ] **Step 8: 防火墙检查**

Run: `ssh <server> 'sudo ufw status'`
Expected: inactive 则跳过；active 则 `sudo ufw allow in on tailscale0 to any port 8787 proto tcp`（接口名以 `ip -br addr` 实际为准）后复测 Step 9

- [ ] **Step 9: Mac 端跨网验证**

Run: `curl -s -o /dev/null -w "%{http_code}\n" http://100.84.64.88:8787/apple-presence/v1/room` 及带 token 版本
Expected: `404` 与 `200` JSON——tailscale 链路通

- [ ] **Step 10: 停 Mac 本地 relay**

Run: `kill <Step 1 的 PID>`，然后 `lsof -nP -iTCP:8799 -sTCP:LISTEN`
Expected: 无输出（端口已释放）。回滚命令写进交付汇报

- [ ] **Step 11: 改插件指向**

在主检出区（非工作树）：`grep -rl '"relayUrl"' ~/Code/GitHub/obsidian-apple-timer --include=data.json`（排除 node_modules），把命中的每个 data.json 的 `relayUrl` 改为 `http://100.84.64.88:8787`（token 不变）。Obsidian 若在运行，提醒用户重载插件（或设置面板里直接改 URL）后再验证

- [ ] **Step 12: 用户验收**

请用户在 Obsidian → Settings → Apple Timer → Presence 点 *Test connection*，并确认面板房间成员正常出现（客户端一个轮询周期 ~3s 内重建房间）

- [ ] **Step 13: （可选，需用户同意）重启实测开机自启**

`ssh <server> sudo reboot` → 等 tailscale 恢复 → 复测 Step 9。用户不同意则以 `is-enabled=enabled` + `WantedBy=multi-user.target` 作为自启依据，并在交付汇报中注明未做真实重启验证

---

### Task 3: relay/README.md 部署节重排

**Files:**
- Modify: `relay/README.md`（现 30-65 行 Deployment examples 节为主战场，Quick start 节微调）

**Interfaces:**
- Consumes: Task 1 脚本契约（命令、路径、环境变量名逐一对照脚本源码）；Task 2 Step 5 的真实输出（打印内容与 README 描述必须一致）
- Produces: 英文单语 relay/README.md，部署节锚点 `#deployment`（主 README 三语版链接指向它）

- [ ] **Step 1: 重排 Deployment 节为五个小节**

结构与硬性内容：
1. `### Install script (recommended)`——一行 curl 命令 + 「先下载过目再执行」变体（`curl -fsSL -o install.sh <url>` → 阅读 → `sudo bash install.sh`）+ 脚本做了什么的项目符号列表（Node、落位路径、token.env、systemd 自启、健康检查）+ 环境变量覆盖表（RELAY_TOKEN/RELAY_PORT/HOST）+ 幂等升级说明 + 卸载命令（`sudo systemctl disable --now apple-presence-relay && sudo rm -rf /opt/apple-presence-relay /etc/apple-presence-relay /etc/systemd/system/apple-presence-relay.service`）
2. `### Manual systemd`——改用与脚本一致的 EnvironmentFile 布局（token 不再内联 unit），步骤为完整可复制命令块
3. `### Docker`——保留现有命令，补 `--restart unless-stopped` 获得开机自启等价物
4. `### Tailscale / HTTPS`——保留现有 tailscale 段，公网场景补 Caddy 反代最小配置示例（`reverse_proxy 127.0.0.1:8787` + 自动 HTTPS 说明）
5. 防火墙提示（ufw allow in on tailscale0 …）并入 Install script 小节末尾

- [ ] **Step 2: Quick start 节微调**

本地手动跑法保留（开发/试用场景），末尾加一行指向 Deployment 节（锚点链接，不用「见第 N 条」）

- [ ] **Step 3: 事实核对（README 写作规范 §9.1）**

逐条核对：README 中每条命令、路径、端口、环境变量名与 `relay/install.sh` 源码及 Task 2 真实输出一致；`grep -ci pomodoro relay/README.md` 为 0；文中引用的锚点存在

- [ ] **Step 4: Commit**

```bash
git add relay/README.md
git commit -m "docs(relay): deployment section rework — install script, manual systemd, docker, https"
```

---

### Task 4: 主 README 三语同步

**Files:**
- Modify: `README.md`（143-145 行附近 presence quick start）
- Modify: `README-CN.md`（141-142 行附近）
- Modify: `README-JP.md`（141-142 行附近）

**Interfaces:**
- Consumes: Task 3 定稿的 relay/README.md `#deployment` 锚点；Task 1 的一行命令文本（三份 README 与 relay/README 中逐字节一致）
- Produces: 无（终端文档任务）

- [ ] **Step 1: EN quick start 改写**

现第 1-3 步改为：1. 在任意常开 Linux 机器上一行部署（curl 命令，指向 relay/README.md#deployment 获取手动/Docker 方式与非 Linux 说明）；2. 脚本会打印 Relay URL 和 room token；3. 插件设置三步不变。保留原有「非 Linux 手动跑」路径为括号内 fallback（`node relay/apple-presence-relay.mjs --gen-token` 两行压缩为链接引用，避免与 relay/README 重复叙述——单一事实来源原则）

- [ ] **Step 2: CN/JP 同步**

README-CN.md 与 README-JP.md 的对应步骤做相同改写；CN 全角标点、段末不落句号；JP 与现有日文文体一致（敬体、既有术语沿用：リレー、ルームトークン）

- [ ] **Step 3: 一致性与品牌检查**

Run: `grep -n "install.sh" README.md README-CN.md README-JP.md relay/README.md` 确认命令文本一致；`grep -ci pomodoro` 对三个主 README 的**新增行**为 0（既有首句/免责例外不动）

- [ ] **Step 4: Commit**

```bash
git add README.md README-CN.md README-JP.md
git commit -m "docs: one-line relay deployment in EN/CN/JP quick start"
```

---

### Task 5: 回归、合并、交付汇报

**Files:**
- 无新增；提交 `docs/superpowers/specs/2026-12-10-relay-deploy-design.md` 与本计划文件（若尚未提交）

**Interfaces:**
- Consumes: 前四个 Task 的全部提交
- Produces: 本地 main 上的完整功能；交付汇报（含迁移结果、回滚命令、push 提醒）

- [ ] **Step 1: 全量测试回归**

Run: `npm test`（工作树内）
Expected: 全绿（relay 协议代码未动，此为回归确认）

- [ ] **Step 2: 提交设计文档与计划**

```bash
git add docs/superpowers/specs/2026-12-10-relay-deploy-design.md docs/superpowers/plans/2026-12-10-relay-deploy.md
git commit -m "docs: relay deployment design + implementation plan"
```

- [ ] **Step 3: 合并入 main（用户级约定，不 push）**

在主检出目录（`/Users/jing/Code/GitHub/obsidian-apple-timer`）：`git pull origin main` → `git merge worktree-relay-deploy` → 冲突当场解决 → `npm test` 复验 → ExitWorktree（remove）。主检出若有其他会话的未提交改动阻碍合并，停下向用户说明

- [ ] **Step 4: 交付汇报**

内容：服务器部署结果（服务状态、token 沿用、开机自启依据）、Mac relay 已停与回滚命令、插件迁移后状态、**提醒用户：curl 一行命令依赖 push 到 GitHub main 后才对外生效（本仓库约定不自动 push）**、若 Step 13 未做真实重启测试则注明
