<div align="center">

# AICG Workbench

**The AI video canvas your agent can drive.**

Your local AI agent builds the storyboard, wires shots and preps prompts over MCP —<br/>
you review, approve every paid render, and stitch the final cut.

English · [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/jayictw/aicg-workbench?include_prereleases&label=release)](https://github.com/jayictw/aicg-workbench/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%2F%20x64-blue.svg)](#quick-start)
[![MCP](https://img.shields.io/badge/MCP-48%20tools-10B981.svg)](#what-your-agent-can-do)

[**Download**](https://github.com/jayictw/aicg-workbench/releases/latest) · [Quick start](#quick-start) · [Demo](#demo) · [Partnerships](#model-services--partnerships)

<a href="#demo"><img src="docs/media/aicg-demo-30s.gif" alt="AICG Workbench 30-second demo: an MCP agent creates a project, builds a storyboard, wires first/last frames and generates a video on the canvas" width="860"/></a>

</div>

## Why AICG Workbench

| | |
| --- | --- |
| 🤖 **Your agent works on the same canvas** | 48 local stdio MCP tools let any compatible agent (e.g. Codex CLI or your own stdio client) read the canvas, create shot nodes, wire references and edit prompts — through the same operations you use in the UI. Canvas edits are undoable. |
| 🎬 **Camera work you can control** | Block a shot in the built-in 3D studio (mannequins, props, lighting, framing), optionally render a whitebox camera move in local Blender, turn it into first/last frames, then strictly join finished clips losslessly with audio kept. |
| 🧩 **Many models, one canvas** | 9 cloud providers plus local Stable Diffusion WebUI, 5 video entry modes (text, first frame, first + last frame, multi-reference, reference video). Wire frames into a task and the dock switches to the matching mode (most providers). |
| 🔒 **Local-first and safe by default** | Keys stay in Windows DPAPI / macOS Keychain and are never readable by the agent. Every paid generation is confirmed by you on this machine — an agent cannot spend your money. Projects live in local SQLite with verified backup & restore. MIT licensed. |

## Demo

https://github.com/user-attachments/assets/4bf276c7-1686-40d2-8418-b7311fbebba0

*30 seconds, real recording: an MCP agent creates a project and opens the canvas, builds and wires storyboard nodes, generates a 2K end frame and a 5 s first/last-frame orbit shot.*

## Supported models and tools

| Category | What works today |
| --- | --- |
| **Cloud image & video** | Google Gemini (Nano Banana 2.1 / Interactions), BytePlus Seedance / Seedream, Alibaba Wan 3.0, xAI Grok Imagine, MiniMax Hailuo, Kling 3.0, Runway Gen-4.5 / Turbo, BFL FLUX 2 / 3, OpenAI Image |
| **Local image** | AUTOMATIC1111 Stable Diffusion WebUI v1.10.1 (`127.0.0.1`, text-to-image) · Ollama `v0.15.0` (experimental, Apple Silicon macOS only) |
| **Media & 3D** | Built-in 3D studio (up to 4 mannequins, 8 props, key light, backdrop, camera) · FFmpeg / ffprobe 6+ for probing, frame extraction and strict merge (install separately) · Blender (optional, for whitebox previz) |
| **Agents** | Any MCP client that can launch a local stdio program on the same computer. Remote/cloud-only connectors are not supported. |

Available modes and parameters depend on the model, your account and the provider's official API. You bring your own provider account and pay the provider directly.

## Quick start

**1. Download and install** — grab the package for your platform and `SHA256SUMS.txt` from [Releases](https://github.com/jayictw/aicg-workbench/releases/latest), verify the checksum, and extract.

<details>
<summary><b>Windows x64</b> — two-folder install</summary>

Open Windows PowerShell (the built-in 5.1 is fine) in the extracted folder:

```powershell
.\INSTALL.ps1 -InstallRoot "$env:LOCALAPPDATA\Programs\AICG Workbench MCP" -DataRoot "$env:LOCALAPPDATA\AICG Workbench MCP Data"
```

Program and data live in two separate folders, so upgrading or uninstalling never touches your projects. Start with `START-AICG.cmd` in the program folder. Install FFmpeg / ffprobe yourself and register them with `CHECK-DEPENDENCIES.ps1` — see [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) and [docs/START-HERE.zh-CN.md](docs/START-HERE.zh-CN.md).

</details>

<details>
<summary><b>macOS (Apple Silicon arm64 / Intel x64)</b> — unsigned build</summary>

Move `AICG Workbench.app` to `/Applications` before the first launch. The open-source build is not signed with an Apple Developer ID, so clear quarantine for this app only (or use **System Settings → Privacy & Security → Open Anyway**):

```sh
xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
open "/Applications/AICG Workbench.app"
```

Data is stored in `~/Library/Application Support/AICG Workbench`. FFmpeg / ffprobe registration and shortcuts: [docs/START-HERE.macos-user-native.md](docs/START-HERE.macos-user-native.md).

</details>

**2. Add a model key** — open **Settings Center → Engines & Keys**, pick a provider and enter your API key in the local secure input window.

**3. Connect your agent** — in **Settings Center → AI Assistant Access**, click **Create Access** for your client (read-only, undoable edit or full access; current project or whole library), then copy the config. The generated config has this shape:

```json
{
  "mcpServers": {
    "aicg": {
      "command": "<install folder>\\tools\\AICG-MCP.exe",
      "args": ["--stdio", "--connection", "<connection ID>"],
      "cwd": "<install folder>"
    }
  }
}
```

> [!IMPORTANT]
> Paste the values generated by the app — don't type the path or connection ID by hand. On macOS the app generates the built-in Electron stdio entry instead of `AICG-MCP.exe`. Keep the config private and revoke the connection when you're done.

Then ask your agent: *"Check the AICG workbench status and read my test project."* Client-specific setup: [docs/MCP-CLIENT-GUIDE.zh-CN.md](docs/MCP-CLIENT-GUIDE.zh-CN.md).

## What your agent can do

48 tools exposed over local stdio, in six groups:

| Group | Tools | What it's for |
| --- | ---: | --- |
| Workbench & projects | 5 | Check status, open the app, list / create / open projects |
| Read the canvas | 9 | Read canvas, tasks and media with paging; discover the real models and parameters a task supports |
| Edit, propose & undo | 9 | Atomic batches of up to 48 canvas changes with same-call `tempId` node creation & wiring, proposals for you to review, undo, receipts |
| Generate & video | 9 | Preview a generation, request it (you confirm locally), track status, recover downloads, extract frame 0, rehearse with a free local mock |
| Media, library & final cut | 11 | Chunked upload, session drop-off box for large images / MP4s, material library, strict lossless merge |
| 3D studio | 5 | Pose mannequins, place props, set light / backdrop / camera, undo, render reference PNGs |

Recommended workflow, permissions and examples: [docs/AGENT-GUIDE.zh-CN.md](docs/AGENT-GUIDE.zh-CN.md) · Blender previz: [English](docs/BLENDER-PREVIZ-GUIDE.en.md) / [中文](docs/BLENDER-PREVIZ-GUIDE.zh-CN.md) · Skill: [skills/aicg-blender-previz](skills/aicg-blender-previz/SKILL.md)

## What's new in v1.2.2

- **Dark / light native main-process dialogs** — generation confirmations (with 800 ms anti-misclick unlock and no duplicate dock modal), unsaved-exit warnings, discard confirmations and MCP authorization prompts now match the active theme with zero white OS dialogs.
- **Live in-flight generation feedback** — card shimmer skeleton, breathing border and live elapsed timer (`Generating · 18s`) while cloud or local renders are running.
- **Canvas & video UX polish** — readable zoom-scaled edge role pills, top-bar Agent activity HUD, staggered batch entrance, working video fullscreen, themed video menus and smooth wheel zoom over video cards.
- **Single-call MCP `tempId` wiring & 48-op batches** — agents can create, wire and order an entire multi-shot storyboard in one atomic `canvas_context_execute` call (up to 48 changes) with single-step undo.

Full history: [CHANGELOG.md](CHANGELOG.md)

## Model services & partnerships

Looking for discounted Seedance API access, or want to integrate your model service? [Open an issue](https://github.com/jayictw/aicg-workbench/issues/new?title=Partnership%3A%20) and we'll get back to you.

## Verification, license and building

- What has been tested — and what hasn't yet — is listed in [docs/VERIFICATION.md](docs/VERIFICATION.md).
- Project code is MIT licensed, © 2026 Jay C. Third-party components keep their own licenses: [LICENSE](LICENSE) · [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
- Build from source: [BUILDING.en.md](BUILDING.en.md)
