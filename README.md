<div align="center">
  <img src="./assets/logo.svg" alt="插件守护小球 Logo" width="88" height="88" />
  <h1>Antigravity Plugin Guardian · 插件守护小球</h1>
  <p>面向 Antigravity 的极简悬浮小球插件：零轮询自动发现新插件，静默巡检运行状态、防冲突配置与 GitHub 新版本。</p>
  <p>
    <strong>简体中文</strong> · <a href="./README_EN.md">English</a>
  </p>
  <p>
    <a href="https://github.com/litgalire123-blip/antigravity-plugin-guardian/actions/workflows/ci.yml">
      <img src="https://github.com/litgalire123-blip/antigravity-plugin-guardian/actions/workflows/ci.yml/badge.svg" alt="CI" />
    </a>
    <img src="https://img.shields.io/badge/Antigravity-Plugin-6366f1?style=flat-square" alt="Antigravity Plugin" />
    <img src="https://img.shields.io/badge/Dependencies-Zero-22c55e?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" />
  </p>
  <br />
  <img src="./assets/preview-showcase.png" alt="插件守护小球界面预览" width="860" />
</div>

---

## ✨ 功能亮点

- **极简悬浮小球 UI**：采用 Shadow DOM 隔离注入，不干扰宿主样式；支持自由拖动、自动记忆位置、一键归位。
- **零轮询新插件自动发现（极低功耗）**：使用操作系统内核级非递归 `fs.watch` 仅监听 `~/.gemini/config/plugins/` 顶层目录增删（子目录日志写入完全不唤醒），配合 1.8 秒防抖与增量更新缓存；新插件安装后小球自动亮起翠绿提示点并在卡片中标注 `NEW`，查阅关闭后自动静默。
- **启动自动静默巡检**：每次启动 Antigravity 自动后台检查，平时零打扰；仅在检测到异常（红点）、新插件（绿点）或新版本（蓝点）时亮起状态点并弹出轻提示胶囊。
- **即点即查 & 一键直达更新**：点击小球随时展开状态卡片复检，发现新版本可直接点击蓝色版本徽章跳转 GitHub Release 页面。
- **智能防冲突检测（默认零误报）**：
  - 自动扫描 `~/.gemini/config/plugins/` 下所有已安装插件并校验 `plugin.json`；若声明了 GitHub `repository`，自动检测新版本（6 小时增量本地缓存）。
  - 对社区热门插件（`AGY-Context`、`Obsidian Prism`、`gemini-neko-cockpit`、`TavernInAGY`）提供进程存活与补丁深度巡检；防冲突漂移检测默认采用 `auto` 智能模式——**仅在检测到存在 UI 冲突的插件同时安装时才提醒**，单独安装绝不误报。
- **极致轻量零依赖**：纯原生 Node.js 实现（手写轻量 CDP WebSocket 客户端），无需 `npm install`；限制最大堆内存 `32MB`，事件驱动附着后空闲 CPU 占用为 0。

---

## 💻 平台支持

| 平台 | 支持状态 | 说明 |
| :--- | :--- | :--- |
| **Windows** | ✅ 完整验证 | 已在日常环境中完整测试 CDP 附着、零轮询监听与浏览器跳转 |
| **macOS** | 🧪 已适配 | 已适配 `~/Library/Application Support/Antigravity` 路径与 `open` 跳转，CI 已覆盖（欢迎实测反馈） |
| **Linux** | 🧪 已适配 | 已适配 `~/.config/Antigravity` 路径与 `xdg-open` 跳转，CI 已覆盖（欢迎实测反馈） |

---

## 📦 安装方法

### 方式一：Git Clone（推荐）

确保本机已安装 Node.js（18+），然后将其克隆到 Antigravity 的全局插件目录：

```powershell
# Windows PowerShell
git clone https://github.com/litgalire123-blip/antigravity-plugin-guardian.git "$env:USERPROFILE\.gemini\config\plugins\plugin-guardian-orb"
```

```bash
# macOS / Linux
git clone https://github.com/litgalire123-blip/antigravity-plugin-guardian.git ~/.gemini/config/plugins/plugin-guardian-orb
```

### 方式二：下载 ZIP 压缩包

1. 点击仓库右上角 **Code → Download ZIP** 下载并解压。
2. 将解压后的文件夹重命名为 `plugin-guardian-orb`，放入 `~/.gemini/config/plugins/`（Windows 为 `C:\Users\<你的用户名>\.gemini\config\plugins\`）。

### 启用插件

安装完成后，重启 Antigravity（或在 **插件 / Customizations** 页面中找到 **插件守护小球** 并开启），聊天界面左下角即可看到极简白色悬浮小球。

> **小提示**：如果你的 Windows 环境中 `node` 不在系统默认 `PATH` 里，可以将 `sidecars/guardian-orb/sidecar.json` 中的 `"command": "node"` 修改为本机 `node.exe` 的绝对路径（例如 `"C:/Program Files/nodejs/node.exe"`）。

---

## ⚙️ 可选自定义配置

插件开箱即用，无需额外配置。如需自定义巡检行为，可创建：

`~/.gemini/antigravity-observer-check/guardian-config.json`

```json
{
  "checkDrift": "auto",
  "discoverOthers": true,
  "watchNewPlugins": true,
  "ignorePlugins": [
    "some-plugin-to-ignore"
  ],
  "extraRepos": {
    "my-custom-plugin": "owner/repo-name"
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `checkDrift` | `"auto" \| boolean` | `"auto"` | 防冲突漂移检测模式：`"auto"` 仅在冲突插件同时安装时检测；`true` 开启严格全量偏好校验；`false` 完全关闭 |
| `discoverOthers` | `boolean` | `true` | 是否自动扫描其他已安装插件 |
| `watchNewPlugins` | `boolean` | `true` | 是否启用零轮询 `fs.watch` 自动感知新安装插件 |
| `ignorePlugins` | `string[]` | `[]` | 跳过不纳入巡检的插件目录名或 `name` |
| `extraRepos` | `object` | `{}` | 为没有写 `repository` 的插件手动指定 GitHub 仓库（`owner/repo`）以开启版本更新检测 |

---

## 🔒 安全与隐私说明

由于本插件通过本地 Chrome DevTools Protocol（CDP）向 Antigravity 窗口挂载悬浮小球 UI，我们在此完全透明地说明其运行边界：

- **仅限本机回环**：CDP 仅连接本机 `127.0.0.1` 的 Antigravity `DevToolsActivePort`，不对外监听任何端口。
- **不读取对话与隐私内容**：注入脚本仅在隔离的 Shadow DOM 内渲染悬浮球与状态卡片，仅通过白名单 RPC 执行 `recheck`、`getState`、`savePos`、`ackNew`、`openUrl` 五个动作，绝不读取聊天记录、API 密钥或工作区代码。
- **本地只读巡检 + 受限写入**：对其他插件目录仅做只读检测（检查 `plugin.json`、进程 PID、防冲突配置项）；所有状态与缓存文件仅写入 `~/.gemini/antigravity-observer-check/`（可通过环境变量 `AG_GUARDIAN_DATA_DIR` 自定义）。
- **极简网络请求、零遥测**：无埋点、无上报、无第三方中转服务器；唯一的外部请求是向 `https://api.github.com/repos/<owner>/<repo>/releases/latest` 查询新版本（6 小时增量缓存）。
- **外链安全白名单**：点击更新徽章打开外部链接前会经过严格正则校验，仅允许打开合法的 `https://github.com/<owner>/<repo>/...` 页面，拒绝任何非 GitHub 域名或含特殊注入字符的链接。

---

## 🧪 本地开发与测试

项目使用 Node.js 18+ 内置的 `node:test` 运行零依赖自动化测试，无需安装任何第三方包：

```bash
npm run check   # 校验全部 .cjs 语法与 JSON 清单
npm test        # 运行单元测试与沙盒端到端测试（完全离线）
```

---

## 🗂️ 项目结构

```text
antigravity-plugin-guardian/
├── plugin.json                    # Antigravity 插件清单
├── package.json                   # 零依赖脚本清单（check / test）
├── .github/workflows/ci.yml       # Windows / macOS / Linux 跨平台 CI
├── assets/
│   ├── logo.svg                   # 悬浮小球矢量图标
│   └── preview-showcase.png       # 悬浮球与状态卡片预览图
├── tests/
│   ├── syntax-check.cjs           # 模块语法与清单校验脚本
│   └── guardian.test.cjs          # 零依赖单元测试与沙盒 E2E 测试
└── sidecars/
    └── guardian-orb/
        ├── sidecar.json           # Sidecar 守护进程配置（限制 32MB 内存）
        ├── daemon.cjs             # 单实例守护进程、跨平台外链、fs.watch 与 CDP RPC
        ├── cdp.cjs                # 零依赖轻量跨平台 Chrome DevTools Protocol 客户端
        ├── checker.cjs            # 巡检协调器、报告落盘与日志记录
        ├── health.cjs             # 已安装插件自动发现与智能防冲突健康检查
        ├── updates.cjs            # GitHub Releases 新版本检测与增量缓存
        ├── orb-script.cjs         # Shadow DOM 悬浮球、拖拽记忆与状态卡片脚本
        └── orb-css.cjs            # 悬浮球与毛玻璃卡片样式
```

---

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎 Star、提 Issue 或 PR 一起完善！
