<div align="center">
  <img src="./assets/logo.svg" alt="插件守护小球 Logo" width="96" height="96" />
  <h1>Antigravity Plugin Guardian · 插件守护小球</h1>
  <p>面向 Antigravity 的极简悬浮小球插件：自动静默巡检已安装插件的运行状态、防冲突配置与 GitHub 新版本。</p>
  <p>
    <img src="https://img.shields.io/badge/Antigravity-Plugin-6366f1?style=flat-square" alt="Antigravity Plugin" />
    <img src="https://img.shields.io/badge/Dependencies-Zero-22c55e?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" />
  </p>
</div>

---

## ✨ 功能亮点

- **极简悬浮小球 UI**：采用 Shadow DOM 隔离注入，不干扰宿主样式；支持自由拖动、自动记忆位置、一键归位。
- **零轮询新插件自动发现（极低功耗）**：使用操作系统内核级非递归 `fs.watch` 仅监听 `~/.gemini/config/plugins/` 顶层目录增删（子目录日志写入完全不唤醒），配合 1.8 秒事件防抖与增量更新缓存；新插件安装后自动纳入巡检，小球亮起翠绿提示点并在卡片中标注 `NEW`，查阅关闭后自动静默。
- **启动自动静默巡检**：每次启动 Antigravity 自动后台检查，平时零打扰；仅在检测到异常（红点）、新插件（绿点）或新版本（蓝点）时亮起状态点并弹出轻提示胶囊。
- **即点即查 & 一键直达更新**：点击小球随时展开状态卡片复检，发现新版本可直接点击蓝色版本徽章跳转 GitHub Release 页面。
- **通用自适应 + 热门插件深度巡检**：
  - 自动扫描 `~/.gemini/config/plugins/` 下所有已安装插件，验证 `plugin.json` 完整性；若插件声明了 GitHub `repository`，自动检查新版本（带 6 小时本地缓存）。
  - 对社区热门插件（`AGY-Context`、`Obsidian Prism`、`gemini-neko-cockpit`、`TavernInAGY`）提供进程存活、补丁状态与防冲突配置漂移的深度检测；未安装则自动跳过，绝不误报。
- **极致轻量零依赖**：纯原生 Node.js 实现（手写轻量 CDP WebSocket 客户端），无需 `npm install`；限制最大堆内存 `32MB`，事件驱动附着后空闲 CPU 占用为 0。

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
  "checkDrift": true,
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
| --- | --- | --- | --- |
| `checkDrift` | `boolean` | `true` | 是否开启热门插件的防冲突配置漂移检测 |
| `discoverOthers` | `boolean` | `true` | 是否自动扫描其他已安装插件 |
| `watchNewPlugins` | `boolean` | `true` | 是否启用零轮询 `fs.watch` 自动感知新安装插件 |
| `ignorePlugins` | `string[]` | `[]` | 跳过不纳入巡检的插件目录名或 `name` |
| `extraRepos` | `object` | `{}` | 为没有写 `repository` 的插件手动指定 GitHub 仓库（`owner/repo`）以开启版本更新检测 |

---

## 🗂️ 项目结构

```text
antigravity-plugin-guardian/
├── plugin.json                  # Antigravity 插件清单
├── assets/
│   └── logo.svg                 # 悬浮小球矢量图标
└── sidecars/
    └── guardian-orb/
        ├── sidecar.json         # Sidecar 守护进程配置（限制 32MB 内存）
        ├── daemon.cjs           # 单实例守护进程 & CDP 注入与 RPC 调度
        ├── cdp.cjs              # 零依赖轻量 Chrome DevTools Protocol 客户端
        ├── checker.cjs          # 巡检协调器、报告落盘与日志记录
        ├── health.cjs           # 已安装插件自动发现与深度健康检查
        ├── updates.cjs          # GitHub Releases 新版本检测与缓存
        ├── orb-script.cjs       # Shadow DOM 悬浮球、拖拽记忆与状态卡片脚本
        └── orb-css.cjs          # 悬浮球与毛玻璃卡片样式
```

---

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎 Star、提 Issue 或 PR 一起完善！
