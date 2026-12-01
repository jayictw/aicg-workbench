# AICG Workbench V1.2.0 macOS（未签名开源发行版）

本版本支持 **Apple Silicon（M1–M4，`arm64`）** 与 **Intel Mac（`x64`）** 双架构，包含 **C7 18 张分表 SQLite 存储引擎（单张画布突破 512 MiB · 旧资料自动备份并无损迁移）**、**512 MiB MP4 导入与视频节点一键「提取首帧」**、**受控 MCP 交接盒 `canvas_dropoff_info/stage`＋Seedance 2.5 合规预检**、**官方 `aicg-blender-previz` Skill（选配 Blender）**、**UI v2 双主题画布（暗色 LibTV / 浅色 Lovart）** 与 **3D 摄影棚 v2**。

> **重要说明**：此 ZIP **未使用 Apple Developer ID 签名或公证（Unsigned）**。下载后请先校验 SHA-256，再移至「应用程序（`/Applications`）」目录。真实供应商调用、账户资格与计费仍须由你在本机配置并逐次原生确认。

## 1. 校验与安装

1. 选择对应架构的压缩包：
   - **Apple Silicon（M1 / M2 / M3 / M4）**：文件名含 `arm64`
   - **Intel Mac**：文件名含 `x64`
2. 在「终端（Terminal）」进入下载目录校验完整性并解压：
   ```sh
   shasum -a 256 -c SHA256SUMS.txt
   ```
3. 解压后，**务必在首次打开前**将 `AICG Workbench.app` 拖入目标位置（推荐 `/Applications/AICG Workbench.app`）。
   - 应用数据独立保存在 `~/Library/Application Support/AICG Workbench`，与 `.app` 程序本体分离。
   - 同一路径重新打开可沿用已有数据；将 `.app` 移到其他路径后，为防数据混用，工作台不会自动接管原数据目录。

## 2. 首次打开未签名应用（Gatekeeper 说明）

由于开源版本未购买 Apple Developer ID 签名，macOS 首次启动时可能会提示「无法验证开发者」或「已损坏/来自未知开发者」。你可以选择以下任一标准方式放行（仅针对本应用，无需关闭系统 SIP）：

- **方式 A（终端移除本应用隔离属性，推荐）**：
  ```sh
  xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
  open "/Applications/AICG Workbench.app"
  ```
- **方式 B（系统设置放行）**：在 Finder 中右键（或 Control + 单击）`AICG Workbench.app` → 点击「打开」；若仍被拦截，请前往「系统设置 → 隐私与安全性」底部点击「仍要打开」。

## 3. 配置模型密钥、本机 FFmpeg 与选配 Blender（可选）

- **云端模型与本地生图**：打开工作台右上角「设置中心」，支持配置 Google Gemini、BytePlus（Seedance / Seedream）、Kling、Runway、OpenAI、阿里云百炼 Wan、MiniMax、xAI、BFL、本地 Stable Diffusion WebUI，以及 Apple Silicon 本机实验性 Ollama（`v0.15.0`）接入。API Key 由 **macOS Keychain（系统钥匙串）** 加密保存，绝不写入明文或上传第三方。
- **使用 BytePlus / 提取首帧 / 严格视频合并前**，请先安装与本机架构一致的 `ffmpeg` 与 `ffprobe`（确认 `ffmpeg -version` 与 `ffprobe -version` 正常），并在**工作台关闭时**用真实文件绝对路径（非符号链接）登记：
  ```sh
  APP="/Applications/AICG Workbench.app"
  ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/Electron" \
    "$APP/Contents/Resources/app/desktop/macos-media-tools.cjs" \
    "/absolute/path/to/ffmpeg" "/absolute/path/to/ffprobe"
  ```
- **选配 Blender 动态运镜白模预演**：若希望让本机 AI 助手根据 `skills/aicg-blender-previz/SKILL.md` 渲染白模运镜 MP4 并经由 `canvas_dropoff_info/stage` 导入画布，可执行 `brew install --cask blender`（或前往 blender.org 下载）。未安装不影响工作台任何核心功能。
- **快捷键**：macOS 使用 `Cmd+Z` / `Cmd+Shift+Z`（撤销/重做）、`Cmd+S`（手动保存）、`Backspace`（移除选中卡片/连线）。

授权与第三方开源许可见 `ThirdPartyNotices`。

---

## English

**AICG Workbench V1.2.0 for macOS (Unsigned Open-Source Build)** supports both **Apple Silicon (`arm64`)** and **Intel (`x64`)**, featuring the **C7 18-table SQLite engine (≥512 MiB canvas & lossless C6 auto-backup migration)**, **512 MiB MP4 import & one-click "Extract Frame 0"**, **session-scoped MCP dropoff box (`canvas_dropoff_info/stage`) with Seedance 2.5 pre-check**, **official `aicg-blender-previz` Skill (optional Blender)**, dual-theme **UI v2** canvas (Dark LibTV / Light Lovart), **3D Studio v2**, macOS Keychain credential protection, and local stdio MCP collaboration.

1. Download the ZIP matching your Mac architecture (`arm64` for Apple Silicon, `x64` for Intel) and verify it with `shasum -a 256 -c SHA256SUMS.txt`.
2. Extract and move `AICG Workbench.app` to its intended `/Applications` location **before first launch**. User data is stored separately in `~/Library/Application Support/AICG Workbench` and stays bound to that installation path.
3. **Unsigned Gatekeeper first run**: Because this open-source release is not signed or notarized with an Apple Developer ID, macOS may block the first launch. Remove quarantine on this app only:
   ```sh
   xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
   open "/Applications/AICG Workbench.app"
   ```
   Or Right-click → Open, then allow via **System Settings → Privacy & Security → Open Anyway**.
4. **FFmpeg / ffprobe (for BytePlus & strict video merge)**: Install architecture-matching `ffmpeg` and `ffprobe`, verify `-version`, and register their real absolute paths while Workbench is closed using the command above.
5. Provider requests can incur charges and require explicit native confirmation per submission. Recovery polls the original task ID without automatic resubmission. See `ThirdPartyNotices` for licenses.
