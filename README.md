# AICG Workbench V1.1.0

中文 · [English](README.en.md)

**Seedance 折扣 API：請聯絡開發者。**

AICG Workbench 让人与 Agent 通过开放的本机 MCP 接口，在同一张画布上协作创作图片和影片。你在可视界面决定方向、检查结果；获授权的 Agent 读取画布、整理任务、调整提示词与参数，并协助布置镜头、处理结果和影片顺序。本版支持 **Windows x64** 与 **macOS（Apple Silicon `arm64` + Intel `x64` 双架构未签名包）**，均支持同机标准 stdio MCP，不绑定特定 Agent 品牌；实际连接仍取决于客户端兼容性与授权范围。

## V1.1.0 新特性

- **全新极简双主题 UI v2**：顶栏一键切换 **方案 A（LibTV 暗色磨砂）** 与 **方案 B（Lovart 浅色画室）**；合并为单行一体化标题工具栏，精准对齐 Windows 原生窗口按钮并释放更大画布空间。
- **底部悬浮创作栏（LibTV 风格）**：选中画布卡片不再向下撑长页面；底部集中提供参考图缩略槽、直编提示词、按所选模型动态适配的比例/时长/分辨率工具条与防误扣费提醒，且与画布连线**双向实时同步**（底部选图自动连线、底部移除立即断线、支持 `Ctrl+Z` 撤销）。
- **全新 3D 摄影棚 v2**：同步支持暗色/浅色双主题、顶栏人物/相机/灯光快捷操控、双 WebGL 视口与右侧三选项卡（人物姿势 / 机位构图 / 灯光背景），修复调姿退出后短暂无法重进的问题。
- **小白友好设置中心 & AI 助手协作中心**：按品牌卡片 30 秒配置模型与本机加密 Key，一键授权同机 AI 助手并集中审核待确认提案，所有对外发送与付费生成均保留真人最终确认。
- **全量双语界面（简体中文 / English）**：UI v2 全部视图（首页、顶栏、画布卡片、LibTV 底部悬浮创作栏、3D 摄影棚 v2、设置中心、AI 助手协作中心与弹窗反馈）均支持在「设置 → 外观、备份与通用」实时切换简体中文与英文，并通过静态与渲染零中文残留回归测试，同时保持用户项目名、提示词与文件名原文不改写。
- **底层可靠性与协议补强**：全量海外 HTTPS 供应商接入本机代理自动探测、MCP 长耗时生成提交/查询超时提升至 600 秒、修复进入画布单击分镜框偶发未命中、补齐 Runway 图生 `672:1584` 竖屏超宽比例及自由比例图片模型控件。

## 安装与上手

### Windows（x64）
1. 从 GitHub Releases 下载 Windows x64 安装包与 `SHA256SUMS.txt`。核对 SHA-256 后解压。
2. 按包内 `START-HERE.zh-CN.md` 安装。首次安装使用两个独立目录存放程序和资料，保留旧工程。
3. 启动 `START-AICG.cmd`。先用一张测试图片建项目、配置任务并保存。
4. 按包内 `DEPENDENCIES.md` 检查媒体工具。视频探测、解码和合并使用自装的 FFmpeg 和 ffprobe。保留的旧媒体校验路径可能需要 Python。安装包不会自动下载工具或模型。

### macOS（Apple Silicon `arm64` / Intel `x64` · 未签名开源版）
1. 从 GitHub Releases 下载对应架构的压缩包与 `SHA256SUMS.txt`：
   - **Apple Silicon（M1 / M2 / M3 / M4）**：`AICG-Workbench-1.1.0-macOS-arm64-user-native-unsigned-test.zip`
   - **Intel Mac**：`AICG-Workbench-1.1.0-macOS-x64-user-native-unsigned-test.zip`
2. 核对 SHA-256（`shasum -a 256 -c SHA256SUMS.txt`）后解压，**首次启动前**将 `AICG Workbench.app` 拖入 `/Applications`（数据独立存于 `~/Library/Application Support/AICG Workbench`，与安装路径绑定）。
3. **未签名首次启动（Gatekeeper）**：开源版本未购买 Apple Developer ID 签名，首次运行可执行以下命令仅移除本应用隔离属性（无需关闭系统 SIP），或在「系统设置 → 隐私与安全性」点击「仍要打开」：
   ```sh
   xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
   open "/Applications/AICG Workbench.app"
   ```
4. 详细说明（含本机 FFmpeg/ffprobe 登记与 `Cmd` 快捷键说明）见 [docs/START-HERE.macos-user-native.md](docs/START-HERE.macos-user-native.md)。

## 现在可以做什么

- 在底部悬浮创作栏直接编辑提示词、选择模型并动态匹配该模型支持的比例、时长与分辨率；在卡片详情查看素材来源、版本与记录。顶栏支持一键切换暗色/浅色主题，设置中可切换简体中文和英文。
- 使用已适配的图片和视频模型（Google Gemini、BytePlus Seedance/Seedream、阿里通义万相 Wan 3.0、xAI Grok Imagine、MiniMax H3/Hailuo、可灵 Kling 3.0、Runway Gen-4.5/Turbo、BFL FLUX 2/3、OpenAI Image）。视频入口包含文字、首帧、首尾帧、多参考和参考影片；可用操作与参数取决于模型、账户和官方接口。
- 使用同机 AUTOMATIC1111 Stable Diffusion WebUI v1.10.1 的 API。配置无认证的 `http://127.0.0.1` 服务，可读取模型列表和执行单张 PNG 文生图。该连接不提供参考图或影片生成。未知协议可以保存为自定义草稿。当前未提供 Ollama 或 LM Studio 执行连接。
- 在 3D 摄影棚布置最多四个人偶、调整关节姿势与相机灯光，并把本地参考图送回画布。影片可按任务排序后直接拼接；片段符合兼容条件时保留音轨。
- 在「设置 → AI 助手（Agent 与 MCP 连接）」为当前项目或素材库建立、限制及撤销授权。使用运行在同一台 Windows 电脑上的标准 stdio MCP 客户端。包内 `MCP-CLIENT-GUIDE.zh-CN.md` 提供配置步骤，`AGENT-GUIDE.zh-CN.md` 说明工具、实际权限及例子。首次连接可先读状态、修改合成提示词并撤销。

## 开放 MCP：让人和 Agent 在同一张画布协作

AICG 不只是让 Agent 生成一段提示词。它提供本机标准 **stdio MCP** 接口，让你授权的 Agent 读取当前工作台状态，并通过工作台本身的操作修改画布。你继续使用可视界面，Agent 使用同一套任务、素材、模型参数与结果逻辑，不需要另维护一份脱离画布的计划。

**不绑定 Codex 或其他特定品牌。** 支持在同一台 Windows 电脑上运行本地 stdio MCP 程序的客户端，可以配置本安装自带的 `AICG-MCP.exe`。这不等于所有 Agent 都已通过测试；只提供远程连接器、无法运行本地程序的云端客户端，不能直接接入本版。

### 已实现的协作接口

以下是已实现接口的范围，不是每种客户端、每个模型均已端到端验证的承诺。具体可用操作仍受连接权限、当前项目、模型能力和素材状态约束。

| 你要做的事 | Agent 可以怎样协作 |
| --- | --- |
| 了解项目与画布 | 查询工作台状态，列出、创建、打开获授权的项目；读取已套用的画布、任务和素材信息。较长字段可分页补读。 |
| 整理任务 | 修改提示词、文字、节点位置、连线及任务选材；读取任务真正可用的模型和参数，再写回同一任务。支持对应画布修改的撤销。 |
| 查看与导入素材 | 读取经过校验的素材信息、PNG 预览或分页原始字节；让你在本机选择素材，或按明确请求导入。导入工作台不等于向生成服务上传。 |
| 协助生成 | 预览已套用任务的模型、提示词、参数和素材；请求生成后，由你在本机确认。查询原任务历史、恢复下载或停止等待，不把未知结果自动当成失败重发。 |
| 布置摄影棚 | 调整最多四个人偶的姿势、位置、关节以及相机、灯光；渲染本地示例图；读取或保存姿势库。 |
| 整理结果和影片 | 查看、接受指定结果版本；排序影片任务，严格拼接符合兼容条件的现有片段并保留音轨。媒体操作需要相应外部工具。 |
| 保存与连接设置 | 在授权范围内保存、备份或恢复新副本；读取和修改非秘密模型连接设置。整库操作需要整库授权，单项目连接不能越权静默保存整库。 |

工具入口包括 `aicg_workbench_status`、`canvas_context_read`、`canvas_context_execute`、`canvas_context_undo`、`canvas_task_models`、`canvas_workbench_catalog` 和摄影棚／严格合并工具。`canvas_workbench_catalog` 可查询当前操作目录；Agent 应先读实际状态和能力，不猜项目 ID、素材版本或参数。

### 可以这样配合

这些是使用方式示例，不代表已对每个客户端实测：

- **你定方向，Agent 整理任务：**“读取当前画布，把这三个影片任务的提示词整理成统一风格，保留原素材与模型，先不要生成。”你在画布检查修改，不满意时撤销。
- **你选素材，Agent 准备生成：**“用我选定的首尾帧准备这个影片任务，检查模型是否支持，先给我预览。”Agent 整理任务；涉及真实生成时仍由你在本机核对并批准。
- **你看镜头，Agent 调场景：**“把指定人物放到画面左前方，调整相机，再渲染一张示例图供我检查。”这属于摄影棚参考图操作，不是自动请求供应商生图。
- **你决定成片，Agent 整理顺序：**“按指定顺序排列已完成影片，检查能否直接拼接，不能兼容就先告诉我。”不会把严格拼接悄悄变成转码、配乐或重新生成。

### 如何连接

1. 安装并打开工作台，进入 **设置 → AI 助手（Agent 与 MCP 连接）**。
2. 为实际使用的客户端建立独立连接，选择只读、可撤销编辑或完整工作台操作，并限定当前项目或素材库。按需启动是单独选项。
3. 复制工作台生成的 MCP 配置，填入客户端的本地 stdio MCP 设置：`command` 为本安装的 `AICG-MCP.exe`，`args` 包含 `--stdio --connection` 和该连接 ID，`cwd` 为安装目录。使用生成的真实值，不照抄别人的路径或连接 ID。
4. 先让 Agent 查询工作台状态、读取一个测试项目；需要编辑时，先尝试修改一条测试提示词并撤销。
5. 不再使用时，在工作台撤销该连接。不要公开连接配置或交给不信任的客户端。

连接不需要捆绑 Codex、Node.js 或 PowerShell 7。Agent 不能读取 Key 明文、创建自己的连接授权或代替你批准付费。密钥只在本机输入窗口填写。授权也不能防御同一 Windows 账户下的恶意软件，因此应只连接可信客户端。

详见[客户端接入指南](docs/MCP-CLIENT-GUIDE.zh-CN.md)与[工具、权限和操作示例](docs/AGENT-GUIDE.zh-CN.md)。指南中提及的旧版客户端结果，不应当成当前安装包已重测全部客户端。

### MCP 验证到哪一步

- **V1.1.0 Windows 安装包：**已完成全新独立目录 `INSTALL.ps1 -Action Install / Verify` 全量文件哈希校验、MCP 原生桥（`AICG-MCP.exe`、`c6-main.cjs`、`connect-native-codex.cjs`）指纹校验、`generation.submit/recover` 600s 超时与断连安全回归。
- **V1.1.0 macOS 双架构包（`arm64` + `x64`）：**已在 GitHub Hosted `macos-15`（Apple Silicon）与 `macos-15-intel`（Intel）真机通过全套 104 项单测、原生 `flock` 锁编译、真实 macOS Electron UI v2 自动化冒烟（含双主题切换、LibTV 底部创作栏、中英切换、`Cmd+Z`/`Cmd+Shift+Z`）、macOS Keychain 凭据轮转、本机 stdio MCP 读写/撤销/重连/冷启动与撤销拦截、以及打包后首次启动 / AppKit 正常退出 / 重开校验。
- **历史安装版：**V1.0 阶段通过了 Windows 原生 stdio 测试程序（发现 31 个工具，协议版本 `2025-06-18`）及真实 Codex CLI 合成编辑、读回与撤销回归；本次未重新跑各品牌客户端全矩阵。
- **尚未验证：**Claude Code 等各品牌客户端全矩阵、真实付费供应商端到端压测、代码签名/公证（Windows & macOS 均未签名），以及物理 Mac Finder/Gatekeeper 交互验收。接口已实现与真生成验证是两回事。
- **接入边界：**本版为同机 Windows / macOS 本地 stdio，不提供远程 HTTPS MCP。

## 生成服务与费用

工作台允许使用自己的生成服务账户。Key 在本机窗口输入并由系统凭据库加密保存（Windows DPAPI / macOS Keychain）。真实生成或上传前请核对模型、接收方、资料和费用，并在工作台批准。供应商收费、可用额度和能力以你的账户与服务协议为准。未知提交先查原任务，避免重复发送。

## 验证范围

V1.1.0 已在 **Windows x64** 与 **macOS 15（`arm64` + `x64`）** 通过 TypeScript 类型检查、Vite 生产构建、自动化回归测试（`ui-v2-contracts`、`audit-fixes-20261129`、`bugfix-regression-20261128`、`legacy-consent-redaction`、`darwin-platform`、`darwin-runtime-contract`、`darwin-first-run`、`ollama-image-contract`、`task-settings`、`sd-webui-local` 等）、零敏感信息泄漏扫描，以及 Windows `INSTALL.ps1` / macOS `package-macos-test` + `smoke-macos-first-run` 全量校验。详细验证记录见包内 `VERIFICATION.md` 与 `docs/START-HERE.macos-user-native.md`。真供应商端到端压测、真本地生图模型生成、代码签名与物理多机矩阵仍待验证。

## 许可

项目原创代码采用 MIT 许可，版权所有 © 2026 Jay C.。第三方组件保留各自许可。

[MIT](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md) · [Build from source](BUILDING.zh-CN.md)
