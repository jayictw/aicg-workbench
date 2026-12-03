# AICG Workbench V1.2.0

中文 · [English](README.en.md)

**Seedance 折扣 API：請聯絡開發者。**

AICG Workbench 让人与 Agent 通过开放的本机 MCP 接口，在同一张画布上协作创作图片和影片。你在可视界面决定方向、检查结果；获授权的 Agent 读取画布、整理任务、调整提示词与参数，并协助布置镜头、处理结果和影片顺序。本版支持 **Windows x64** 与 **macOS（Apple Silicon `arm64` + Intel `x64` 双架构未签名包）**，均支持同机标准 stdio MCP，不绑定特定 Agent 品牌；实际连接仍取决于客户端兼容性与授权范围。

## V1.2.0 新特性

- **C7 SQLite 分表存储引擎与无损自动迁移**：从整库大 JSON 升级为 **18 张规范化分表 SQLite（Dirty-Row 增量落盘）**；单张画布支持突破至 **512 MiB**（全库恢复与 `complete.jsonl` 备份同步升级），`3D 摄影棚` 历史改为单源引用并在 50 步时自动压缩；升级旧资料目录时自动先写入完整 C6 备份并经哈希校验再原子切换。
- **512 MiB 本地 MP4 入库 & 受控会话交接盒**：`asset.import` 与上传链路开放本地 MP4 视频导入（最高 **512 MiB**，图片 **64 MiB**）与可选 `previzMeta`；MCP `upload_chunk` 单块上限由 6 KiB 提至 **128 KiB**，并新增会话级唯读/校验工具 `canvas_dropoff_info` 与 `canvas_dropoff_stage`（严禁路径穿越、符号链接/硬链接与私密信息泄漏），全帧解码后即时返回 **Seedance 2.5 视频参考合规预检**（480p/720p/fps/时长/像素面积边界与修复建议）。
- **视频节点一键「提取首帧」**：画布视频素材与视频生成结果卡片新增 **「提取首帧」** 操作（对应 MCP `media.extract_first_frame`），调用本机 `ffmpeg` 原片第 0 帧无损生成相邻图片节点并写入 `originLinks` 溯源，方便直接衔接图生修图或首尾帧生成，且严格保持幂等与并发版本校验。
- **官方 `aicg-blender-previz` Skill & 选配 Blender 检测**：内置标准化 [skills/aicg-blender-previz/SKILL.md](skills/aicg-blender-previz/SKILL.md) 与无头渲染模板 `templates/previz_render.py`（默认 `clay` 白模 + `720p` `1280×720` / `24fps`，支持 4 种视觉模式与 `480p` 预设），配套中英[预演指南](docs/BLENDER-PREVIZ-GUIDE.zh-CN.md)；「设置中心」与「AI 助手协作中心」新增纯只读、非阻塞的本机 Blender 检测卡片与「一键复制预演指令」（100% 选配，不安装不影响任何核心功能）。
- **首页交互打磨**：恢复空名称时 `+ 新建项目` 按钮的正常亮度并自动聚焦引导；在项目网格末尾新增虚线高亮 **「+ 新建项目」快捷入口卡片**，全界面保持简体中文 / English 双语零残留。

> 包含 **V1.1.0** 完整能力：UI v2 暗色 LibTV / 浅色 Lovart 双主题、全量中英双语实时切换、底部悬浮创作栏与画布连线双向同步、3D 摄影棚 v2、海外代理自动探测与 600s MCP 超时护栏。

## 安装与上手

### Windows（x64）
1. 从 GitHub Releases 下载 Windows x64 安装包与 `SHA256SUMS.txt`。核对 SHA-256 后解压。
2. 按包内 `START-HERE.zh-CN.md` 安装。首次安装使用两个独立目录存放程序和资料，保留旧工程；已有 C6 资料目录会在 V1.2.0 首开时自动留存 C6 备份并无损迁移至 C7。
3. 启动 `START-AICG.cmd`。点击首页 `+ 新建项目` 创建测试项目，拖入图片或本地 MP4（可测试「提取首帧」），配置任务并保存。
4. 按包内 `DEPENDENCIES.md` 检查媒体工具。视频探测、首帧提取、解码和合并使用自装的 FFmpeg 和 ffprobe。保留的旧媒体校验路径可能需要 Python；如需使用 AI 助手驱动 3D 运镜白模预演，可按 `BLENDER-PREVIZ-GUIDE.zh-CN.md` 选配安装开源 Blender。安装包不会自动下载工具或模型。

### macOS（Apple Silicon `arm64` / Intel `x64` · 未签名开源版）
1. 从 GitHub Releases 下载对应架构的压缩包与 `SHA256SUMS.txt`：
   - **Apple Silicon（M1 / M2 / M3 / M4）**：`AICG-Workbench-1.2.0-macOS-arm64-user-native-unsigned-test.zip`
   - **Intel Mac**：`AICG-Workbench-1.2.0-macOS-x64-user-native-unsigned-test.zip`
2. 核对 SHA-256（`shasum -a 256 -c SHA256SUMS.txt`）后解压，**首次启动前**将 `AICG Workbench.app` 拖入 `/Applications`（数据独立存于 `~/Library/Application Support/AICG Workbench`，与安装路径绑定）。
3. **未签名首次启动（Gatekeeper）**：开源版本未购买 Apple Developer ID 签名，首次运行可执行以下命令仅移除本应用隔离属性（无需关闭系统 SIP），或在「系统设置 → 隐私与安全性」点击「仍要打开」：
   ```sh
   xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
   open "/Applications/AICG Workbench.app"
   ```
4. 详细说明（含本机 FFmpeg/ffprobe 登记与 `Cmd` 快捷键说明）见 [docs/START-HERE.macos-user-native.md](docs/START-HERE.macos-user-native.md)。

## 现在可以做什么

- 在底部悬浮创作栏直接编辑提示词、选择模型并动态匹配该模型支持的比例、时长与分辨率；对导入或生成的视频节点一键提取第 0 帧 PNG；在卡片详情查看素材来源、版本与记录。顶栏支持一键切换暗色/浅色主题，设置中可切换简体中文和英文。
- 使用已适配的图片和视频模型（Google Gemini、BytePlus Seedance/Seedream、阿里通义万相 Wan 3.0、xAI Grok Imagine、MiniMax H3/Hailuo、可灵 Kling 3.0、Runway Gen-4.5/Turbo、BFL FLUX 2/3、OpenAI Image）。视频入口包含文字、首帧、首尾帧、多参考和参考影片；可用操作与参数取决于模型、账户和官方接口。
- 使用同机 AUTOMATIC1111 Stable Diffusion WebUI v1.10.1 的 API（无认证 `http://127.0.0.1` 单张 PNG 文生图），并在 macOS Apple Silicon 上提供实验性本机 Ollama（`v0.15.0`）文生图契约（不含参考图或视频）；未知协议可以保存为自定义草稿。
- 在内置 3D 摄影棚布置最多 4 名人偶（15 关节姿势、位置与排序）与最多 8 个内置 3D 产品道具（`box`/`cylinder`/`sphere`，支持非等比缩放、标记色与关联画布参考图），调整相机构图（目标焦点、画幅与焦距）、单盏主聚光灯/环境光及纯色背景/地面，并导出本地参考 PNG 送回画布；复杂几何与动态运镜可选配本机 Blender 渲染白模 MP4 后通过交接盒送入画布。影片可按任务排序后直接拼接，片段符合兼容条件时保留音轨。
- 在「设置 → AI 助手（Agent 与 MCP 连接）」为当前项目或素材库建立、限制及撤销授权，查看本机 Blender 选配状态并一键复制预演指令。使用运行在同一台电脑上的标准 stdio MCP 客户端；详见 `MCP-CLIENT-GUIDE.zh-CN.md`、`AGENT-GUIDE.zh-CN.md` 与 `BLENDER-PREVIZ-GUIDE.zh-CN.md`。

## 开放 MCP：让人和 Agent 在同一张画布协作

AICG 不只是让 Agent 生成一段提示词。它提供本机标准 **stdio MCP** 接口，让你授权的 Agent 读取当前工作台状态，并通过工作台本身的操作修改画布。你继续使用可视界面，Agent 使用同一套任务、素材、模型参数与结果逻辑，不需要另维护一份脱离画布的计划。

**不绑定 Codex 或其他特定品牌。** 支持在同一台电脑上运行本地 stdio MCP 程序的客户端，可以配置本安装自带的原生 MCP 入口（Windows 自带 `AICG-MCP.exe`；macOS 使用内置 Electron 原生 stdio 入口）。这不等于所有 Agent 都已通过测试；只提供远程连接器、无法运行本地程序的云端客户端，不能直接接入本版。

### 已实现的协作接口

以下是已实现接口的范围，不是每种客户端、每个模型均已端到端验证的承诺。具体可用操作仍受连接权限、当前项目、模型能力和素材状态约束。

| 你要做的事 | Agent 可以怎样协作 |
| --- | --- |
| 了解项目与画布 | 查询工作台状态，列出、创建、打开获授权的项目；读取已套用的画布、任务和素材信息。较长字段可分页补读。 |
| 整理任务 | 修改提示词、文字、节点位置、连线及任务选材；读取任务真正可用的模型和参数，再写回同一任务。支持对应画布修改的撤销。 |
| 查看与导入素材 | 读取经过校验的素材信息、PNG 预览或分页原始字节；让你在本机选择素材，分块上传，或通过会话级受控交接盒 `canvas_dropoff_info` / `canvas_dropoff_stage` 导入本地大图（≤ 64 MiB）与 MP4（≤ 512 MiB）并获取 Seedance 2.5 合规预检；调用 `media.extract_first_frame` 提取视频首帧。导入工作台不等于向生成服务上传。 |
| 协助生成 | 预览已套用任务的模型、提示词、参数和素材；请求生成后，由你在本机确认。查询原任务历史、恢复下载或停止等待，不把未知结果自动当成失败重发。 |
| 布置摄影棚与 3D 预演 | 调整内置 3D 摄影棚最多 4 名人偶（姿势、15 关节、位置与角色排序）、最多 8 个内置 3D 产品道具（`box`/`cylinder`/`sphere`、非等比缩放与固定 `materialRef`）、单盏主聚光灯＋环境光（`lighting.set`）、纯色背景与地面（`backdrop.set`）及相机构图（`target`/`ratio`/焦距），支持条件撤销与本地示例图 PNG 渲染（不含多灯位、光色温或经 MCP 导入 GLB/HDR）；或按 `skills/aicg-blender-previz/SKILL.md` 调用本机选配 Blender 渲染动态白模 MP4 后送入画布。 |
| 整理结果和影片 | 查看、接受指定结果版本；排序影片任务，严格拼接符合兼容条件的现有片段并保留音轨。媒体操作需要相应外部工具。 |
| 保存与连接设置 | 在授权范围内保存、备份或恢复新副本（C7 分表 SQLite + `complete.jsonl` v2）；读取和修改非秘密模型连接设置。整库操作需要整库授权，单项目连接不能越权静默保存整库。 |

工具入口共 57 项声明工具，包括 `aicg_workbench_status`、`canvas_context_read`、`canvas_context_execute`、`canvas_context_undo`、`canvas_task_models`、`canvas_workbench_catalog`、`canvas_dropoff_info`、`canvas_dropoff_stage` 和摄影棚／严格合并工具。`canvas_workbench_catalog` 可查询完整操作目录（含 `media.extract_first_frame`）；Agent 应先读实际状态和能力，不猜项目 ID、素材版本或参数。

### 可以这样配合

这些是使用方式示例，不代表已对每个客户端实测：

- **你定方向，Agent 整理任务：**“读取当前画布，把这三个影片任务的提示词整理成统一风格，保留原素材与模型，先不要生成。”你在画布检查修改，不满意时撤销。
- **你让 Agent 做 3D 动态预演：**“调 `canvas_dropoff_info` 获取交接盒目录，按 `skills/aicg-blender-previz/SKILL.md` 用本机 Blender 渲染 5 秒 24fps clay 720p 白模运镜 MP4 和第 0 帧 PNG，经 `canvas_dropoff_stage` 预检后导入画布并提取首帧。”
- **你选素材，Agent 准备生成：**“用我选定的首尾帧或预演视频准备这个影片任务，检查模型是否支持，先给我预览。”Agent 整理任务；涉及真实生成时仍由你在本机核对并批准。
- **你看镜头，Agent 调静态场景：**“把指定人物放到画面左前方摆出举物手势，在手中放一个 `0.08×0.16×0.05` 的香水瓶圆柱道具并关联产品参考图，切 `3:4` 画幅、打侧主光与深灰背景，再渲染一张示例图供我检查。”这属于内置 3D 摄影棚参考图操作（支持 `lighting.set`、`backdrop.set`、`prop.*`、`camera.set` 与条件撤销），不是自动请求供应商生图。
- **你决定成片，Agent 整理顺序：**“按指定顺序排列已完成影片，检查能否直接拼接，不能兼容就先告诉我。”不会把严格拼接悄悄变成转码、配乐或重新生成。

### 如何连接

1. 安装并打开工作台，进入 **设置 → AI 助手（Agent 与 MCP 连接）**。
2. 为实际使用的客户端建立独立连接，选择只读、可撤销编辑或完整工作台操作，并限定当前项目或素材库。按需启动是单独选项。
3. 复制工作台生成的 MCP 配置，填入客户端的本地 stdio MCP 设置：`command` 为本安装的 MCP 入口（Windows 为 `AICG-MCP.exe`），`args` 包含 `--stdio --connection` 和该连接 ID，`cwd` 为安装目录。使用生成的真实值，不照抄别人的路径或连接 ID。
4. 先让 Agent 查询工作台状态、读取一个测试项目；需要编辑时，先尝试修改一条测试提示词并撤销。
5. 不再使用时，在工作台撤销该连接。不要公开连接配置或交给不信任的客户端。

连接不需要捆绑 Codex、Node.js 或 PowerShell 7。Agent 不能读取 Key 明文、创建自己的连接授权或代替你批准付费。密钥只在本机输入窗口填写。授权也不能防御同一操作系统账户下的恶意软件，因此应只连接可信客户端。

详见[客户端接入指南](docs/MCP-CLIENT-GUIDE.zh-CN.md)、[工具、权限和操作示例](docs/AGENT-GUIDE.zh-CN.md)以及 [Blender 3D 白模预演协作指南](docs/BLENDER-PREVIZ-GUIDE.zh-CN.md)。指南中提及的旧版客户端结果，不应当成当前安装包已重测全部客户端。

### MCP 验证到哪一步

- **V1.2.0 Windows 安装包：**已完成 C7 18 张分表 SQLite 引擎、C6→C7 自动备份与无损迁移、260 MiB SQLite 大画布实盘容量回归、512 MiB MP4 入库、`canvas_dropoff_info/stage`＋128 KiB 分块＋Seedance 2.5 离线预检、真实 `ffmpeg` 提取第 0 帧 PNG＋幂等回归、`blender-detect` 只读检测、UI v2 全部合约测试、新目录 `INSTALL.ps1 -Action Install/Verify` 全量文件哈希校验，以及 MCP 原生桥指纹校验。
- **V1.2.0 macOS 双架构包（`arm64` + `x64`）：**在 GitHub Hosted `macos-15`（Apple Silicon）与 `macos-15-intel`（Intel）真机通过全套单测、原生 `flock` 锁编译、真实 macOS Electron UI v2 自动化冒烟、macOS Keychain 凭据轮转、本机 stdio MCP 读写/撤销/重连/冷启动与撤销拦截，以及打包后首次启动 / AppKit 正常退出 / 重开校验。
- **历史安装版：**V1.0 阶段通过了 Windows 原生 stdio 测试程序（协议版本 `2025-06-18`）及真实 Codex CLI 合成编辑、读回与撤销回归；本次未重新跑各品牌客户端全矩阵。
- **尚未验证：**Claude Code 等各品牌客户端全矩阵、真实付费供应商端到端压测、代码签名/公证（Windows & macOS 均未签名），以及物理 Mac Finder/Gatekeeper 交互验收。接口已实现与真生成验证是两回事。
- **接入边界：**本版为同机 Windows / macOS 本地 stdio，不提供远程 HTTPS MCP。

## 生成服务与费用

工作台允许使用自己的生成服务账户。Key 在本机窗口输入并由系统凭据库加密保存（Windows DPAPI / macOS Keychain）。真实生成或上传前请核对模型、接收方、资料和费用，并在工作台批准。供应商收费、可用额度和能力以你的账户与服务协议为准。未知提交先查原任务，避免重复发送。

## 验证范围

V1.2.0 已在 **Windows x64** 与 **macOS 15（`arm64` + `x64`）** 通过 TypeScript 类型检查、Vite 生产构建、自动化回归测试（`c7-repository-migration`、`c7-large-canvas-budget`、`v12-dropoff-video-mcp`、`v12-extract-first-frame`、`v12-blender-detect`、`ui-v2-contracts`、`audit-fixes-20261129`、`bugfix-regression-20261128`、`legacy-consent-redaction`、`darwin-platform`、`darwin-runtime-contract`、`darwin-first-run`、`ollama-image-contract`、`task-settings`、`sd-webui-local` 等）、零敏感信息泄漏扫描，以及 Windows `INSTALL.ps1` / macOS `package-macos-test` + `smoke-macos-first-run` 全量校验。详细验证记录见包内 `VERIFICATION.md`、`docs/START-HERE.macos-user-native.md` 与 `docs/BLENDER-PREVIZ-GUIDE.zh-CN.md`。真供应商端到端压测、真本地生图模型生成、代码签名与物理多机矩阵仍待验证。

## 许可

项目原创代码采用 MIT 许可，版权所有 © 2026 Jay C.。第三方组件保留各自许可。

[MIT](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md) · [Build from source](BUILDING.zh-CN.md)
