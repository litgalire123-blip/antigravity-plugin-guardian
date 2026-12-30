<div align="center">
  <img src="./assets/logo.svg" alt="Antigravity Plugin Guardian Logo" width="88" height="88" />
  <h1>Antigravity Plugin Guardian</h1>
  <p>A minimalist floating guardian orb for Antigravity — zero-polling new plugin discovery, silent health checks, smart conflict protection, and GitHub release tracking.</p>
  <p>
    <a href="./README.md">简体中文</a> · <strong>English</strong>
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
  <img src="./assets/preview-showcase.png" alt="Antigravity Plugin Guardian UI Preview" width="860" />
</div>

---

## ✨ Highlights

- **Minimalist Floating Orb UI**: Injected inside an isolated Shadow DOM so it never interferes with host styles. Supports smooth dragging, persistent position memory, and one-click reset.
- **Zero-Polling New Plugin Discovery**: Uses OS-level non-recursive `fs.watch` on `~/.gemini/config/plugins/` (noisy writes inside plugin subfolders never wake the daemon), combined with a 1.8s debounce and incremental update cache. Newly installed plugins light up an emerald dot with a `NEW` badge and automatically acknowledge once viewed.
- **Silent Startup & On-Demand Recheck**: Quietly checks installed plugins on launch and stays out of your way. Only surfaces a subtle dot + toast pill when an issue (red), new plugin (green), or release update (blue) is found.
- **One-Click Release Links**: Click any blue version badge inside the card to jump directly to the plugin's GitHub Releases page.
- **Smart Auto Conflict Protection (Zero False Alarms)**:
  - Automatically discovers all installed plugins under `~/.gemini/config/plugins/`, validates `plugin.json`, and checks GitHub Releases if `repository` or `homepage` points to GitHub (6-hour incremental cache).
  - Includes deep liveness & conflict checks for popular community plugins (`AGY-Context`, `Obsidian Prism`, `gemini-neko-cockpit`, `TavernInAGY`). Default `checkDrift: "auto"` only checks UI conflicts when conflicting plugins are **co-installed**.
- **Ultra-Lightweight & Zero Dependencies**: Pure Node.js (with a handwritten RFC 6455 WebSocket + mini CDP client), no `npm install` needed, capped at a `32MB` V8 heap (`--max-old-space-size=32`), and `0%` idle CPU once attached.

---

## 💻 Platform Support

| Platform | Status | Notes |
| :--- | :--- | :--- |
| **Windows** | ✅ Fully Verified | Daily-driven and end-to-end verified for CDP attach, watcher, and browser open |
| **macOS** | 🧪 Adapted | Supports `~/Library/Application Support/Antigravity` and `open`; covered by CI |
| **Linux** | 🧪 Adapted | Supports `~/.config/Antigravity` and `xdg-open`; covered by CI |

---

## 📦 Installation

### Option 1: Git Clone (Recommended)

Make sure Node.js 18+ is installed, then clone into Antigravity's global plugins directory:

```powershell
# Windows PowerShell
git clone https://github.com/litgalire123-blip/antigravity-plugin-guardian.git "$env:USERPROFILE\.gemini\config\plugins\plugin-guardian-orb"
```

```bash
# macOS / Linux
git clone https://github.com/litgalire123-blip/antigravity-plugin-guardian.git ~/.gemini/config/plugins/plugin-guardian-orb
```

### Option 2: Download ZIP

1. Click **Code → Download ZIP** and extract it.
2. Rename the extracted folder to `plugin-guardian-orb` and place it inside `~/.gemini/config/plugins/`.

Restart Antigravity (or enable **插件守护小球** in **Plugins / Customizations**), and the floating orb will appear in the lower-left workspace area.

---

## ⚙️ Optional Configuration

Works out of the box with no setup required. To customize behavior, create:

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

| Field | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `checkDrift` | `"auto" \| boolean` | `"auto"` | `"auto"` checks UI conflicts only when conflicting plugins are co-installed; `true` enables strict preference checks; `false` disables drift checks |
| `discoverOthers` | `boolean` | `true` | Automatically discover all other installed plugins |
| `watchNewPlugins` | `boolean` | `true` | Enable zero-polling `fs.watch` discovery for newly installed plugins |
| `ignorePlugins` | `string[]` | `[]` | Plugin folder names or manifest `name` values to skip |
| `extraRepos` | `object` | `{}` | Map plugin IDs to `owner/repo` strings to enable update checks when `repository` is missing |

---

## 🔒 Security & Privacy

Because this plugin mounts its floating orb via local Chrome DevTools Protocol (CDP), here is its exact security boundary:

- **Loopback Only**: Connects exclusively to Antigravity's local `127.0.0.1` `DevToolsActivePort` and never opens listening sockets.
- **No Access to Conversations or Secrets**: The injected script runs inside an isolated Shadow DOM and exposes only 5 RPC actions (`recheck`, `getState`, `savePos`, `ackNew`, `openUrl`). It never inspects chat messages, tokens, or workspace source files.
- **Read-Only Plugin Checks**: Inspects other plugins strictly read-only (`plugin.json`, PID liveness, config flags). All state and cache files are written solely under `~/.gemini/antigravity-observer-check/` (overridable via `AG_GUARDIAN_DATA_DIR`).
- **Minimal Network Footprint & Zero Telemetry**: No analytics, no telemetry, no third-party servers. The only outbound network call is `GET https://api.github.com/repos/<owner>/<repo>/releases/latest` (cached for 6 hours).
- **Strict URL Allowlist**: Release badge clicks are validated against a strict `https://github.com/<owner>/<repo>/...` allowlist before launching the OS browser.

---

## 🧪 Development & Testing

Runs with Node.js 18+ built-in `node:test` — zero external packages required:

```bash
npm run check   # Verify syntax of all .cjs modules & JSON manifests
npm test        # Run offline unit & sandboxed E2E tests
```

---

## 📄 License

Licensed under the [MIT License](./LICENSE). Stars, issues, and PRs are always welcome!
