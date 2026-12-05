<div align="center">

# AICG Workbench

**一张能让 Agent 上手操作的 AI 影片画布。**

你本机的 AI 助手通过 MCP 搭分镜、连镜头、写提示词——<br/>
你负责审看、亲自批准每一次付费生成，并拼出最终成片。

[English](README.md) · 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/jayictw/aicg-workbench?include_prereleases&label=release)](https://github.com/jayictw/aicg-workbench/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%2F%20x64-blue.svg)](#快速上手)
[![MCP](https://img.shields.io/badge/MCP-48%20tools-10B981.svg)](#agent-能做什么)

[**下载**](https://github.com/jayictw/aicg-workbench/releases/latest) · [快速上手](#快速上手) · [演示视频](#演示视频) · [模型服务与合作](#模型服务与合作)

<a href="#演示视频"><img src="docs/media/aicg-demo-30s.gif" alt="AICG Workbench 30 秒演示：MCP Agent 自动建项、搭分镜、连接首尾帧并在画布上生成影片" width="860"/></a>

</div>

## 为什么选择 AICG Workbench

| | |
| --- | --- |
| 🤖 **Agent 和你在同一张画布上协作** | 48 项本机 stdio MCP 工具，让任何兼容的 Agent（如 Codex CLI 或你自己的 stdio 客户端）读取画布、新建分镜节点、连接参考素材、修改提示词——用的是和界面完全相同的操作。画布修改均可撤销。 |
| 🎬 **镜头可控** | 在内置 3D 摄影棚摆好人偶、道具、灯光与构图，可选用本机 Blender 渲染白模运镜，转成首尾帧再生成；成片按顺序严格无损拼接并保留音轨。 |
| 🧩 **多模型，一张画布** | 9 家云端服务商 + 本机 Stable Diffusion WebUI，5 种视频入口（文字、首帧、首尾帧、多参考、参考视频）。把帧连进任务，底部创作栏会自动切换到对应模式（多数服务商）。 |
| 🔒 **本地优先，默认安全** | 密钥保存在 Windows DPAPI / macOS Keychain，Agent 无法读取明文；每次付费生成都要你在本机亲自确认——Agent 花不了你的钱。项目存在本机 SQLite，支持校验备份与恢复。MIT 开源。 |

## 演示视频

https://github.com/user-attachments/assets/4bf276c7-1686-40d2-8418-b7311fbebba0

*30 秒真实录屏：MCP Agent 自动建项并打开画布、搭建并连线分镜节点、生成 2K 尾帧，以及 5 秒首尾帧环绕镜头。*

## 支持的模型与工具

| 类别 | 当前可用 |
| --- | --- |
| **云端生图 / 生视频** | Google Gemini（Nano Banana 2.1 / Interactions）、BytePlus Seedance / Seedream、阿里通义万相 Wan 3.0、xAI Grok Imagine、MiniMax 海螺、可灵 Kling 3.0、Runway Gen-4.5 / Turbo、BFL FLUX 2 / 3、OpenAI Image |
| **本机生图** | AUTOMATIC1111 Stable Diffusion WebUI v1.10.1（`127.0.0.1`，文生图）· Ollama `v0.15.0`（实验性，仅 Apple Silicon macOS） |
| **媒体与 3D** | 内置 3D 摄影棚（最多 4 名人偶、8 个道具、主光、背景、相机）· FFmpeg / ffprobe 6+（视频探测、提取帧、严格拼接，需自行安装）· Blender（选配，用于白模预演） |
| **Agent** | 任何能在同一台电脑上启动本机 stdio 程序的 MCP 客户端；不支持只能远程连接的云端连接器。 |

可用模式与参数取决于模型、你的账户和服务商官方接口。使用你自己的服务商账户，费用由服务商直接收取。

## 快速上手

**1. 下载安装**——从 [Releases](https://github.com/jayictw/aicg-workbench/releases/latest) 下载对应平台的安装包与 `SHA256SUMS.txt`，核对校验值后解压。

<details>
<summary><b>Windows x64</b>——双目录安装</summary>

在解压目录打开 Windows PowerShell（系统自带 5.1 即可）：

```powershell
.\INSTALL.ps1 -InstallRoot "$env:LOCALAPPDATA\Programs\AICG Workbench MCP" -DataRoot "$env:LOCALAPPDATA\AICG Workbench MCP Data"
```

程序与资料分别放在两个独立目录，升级或卸载都不会动到你的项目。安装后运行程序目录中的 `START-AICG.cmd`。FFmpeg / ffprobe 需自行安装，并用 `CHECK-DEPENDENCIES.ps1` 登记——详见 [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) 与 [docs/START-HERE.zh-CN.md](docs/START-HERE.zh-CN.md)。

</details>

<details>
<summary><b>macOS（Apple Silicon arm64 / Intel x64）</b>——未签名版</summary>

首次启动前先把 `AICG Workbench.app` 拖入 `/Applications`。开源版未购买 Apple Developer ID 签名，可只对本应用移除隔离属性（或在「系统设置 → 隐私与安全性」点击「仍要打开」）：

```sh
xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
open "/Applications/AICG Workbench.app"
```

资料保存在 `~/Library/Application Support/AICG Workbench`。FFmpeg / ffprobe 登记与快捷键说明见 [docs/START-HERE.macos-user-native.md](docs/START-HERE.macos-user-native.md)。

</details>

**2. 填入模型密钥**——打开 **设置中心 → 创作引擎与密钥**，选择服务商，在本机安全输入窗口填写 API Key。

**3. 接入你的 Agent**——在 **设置中心 → AI 助手接入** 为你的客户端点击 **一键生成授权**（只读 / 可撤销编辑 / 完整操作；当前项目或整个素材库），然后复制配置。生成的配置格式如下：

```json
{
  "mcpServers": {
    "aicg": {
      "command": "<安装目录>\\tools\\AICG-MCP.exe",
      "args": ["--stdio", "--connection", "<连接 ID>"],
      "cwd": "<安装目录>"
    }
  }
}
```

> [!IMPORTANT]
> 请直接粘贴工作台生成的真实值，不要手动填写路径或连接 ID。macOS 会生成内置 Electron stdio 入口，而不是 `AICG-MCP.exe`。配置请勿公开，不再使用时在工作台撤销该连接。

然后对 Agent 说：*"查询 AICG 工作台状态，读取我的测试项目。"* 各客户端接入说明：[docs/MCP-CLIENT-GUIDE.zh-CN.md](docs/MCP-CLIENT-GUIDE.zh-CN.md)。

## Agent 能做什么

本机 stdio 共开放 48 项工具，分为六类：

| 类别 | 工具数 | 用途 |
| --- | ---: | --- |
| 工作台与项目 | 5 | 查询状态、打开工作台、列出 / 新建 / 打开项目 |
| 读取画布 | 9 | 分页读取画布、任务与素材；查询任务真正支持的模型与参数 |
| 编辑、提案与撤销 | 9 | 单次最多 48 项原子批量修改（支持同次调用 `tempId` 建点与连线），提交提案供你审阅、撤销、回执 |
| 生成与视频 | 9 | 预览生成、请求生成（由你本机确认）、查询状态、恢复下载、提取首帧、免费本地模拟演练 |
| 素材、素材库与成片 | 11 | 分块上传、会话级交接盒导入大图 / MP4、素材库、严格无损拼接 |
| 3D 摄影棚 | 5 | 摆人偶姿势、放道具、设灯光 / 背景 / 相机、撤销、渲染参考图 PNG |

推荐流程、权限与示例：[docs/AGENT-GUIDE.zh-CN.md](docs/AGENT-GUIDE.zh-CN.md) · Blender 预演：[中文](docs/BLENDER-PREVIZ-GUIDE.zh-CN.md) / [English](docs/BLENDER-PREVIZ-GUIDE.en.md) · Skill：[skills/aicg-blender-previz](skills/aicg-blender-previz/SKILL.md)

## v1.2.2 更新亮点

- **深 / 浅双主题主进程原生弹窗**——单次生成确认窗（含 800ms 防误触解锁，并移除底部栏重复确认窗）、未保存退出警告、确认不保存与 MCP 连接授权全部匹配当前主题，告别刺眼白框。
- **生成中卡片实时反馈**——新增流光骨架屏、呼吸边框与实时读秒计时（`生成中 · 18s`），后台轮询自动落图。
- **画布与视频播放体验打磨**——缩放可读的连线角色胶囊标签、顶栏 Agent 活动提示、批量节点错开进场、支持视频全屏播放与深色菜单，以及视频卡片上顺畅滚轮缩放画布。
- **MCP 同次调用 `tempId` 建点连线与 48 项原子批处理**——Agent 可在单次 `canvas_context_execute` 调用中完成多镜头创建、首尾帧连线与拼接排序（上限提升至 48 项），且支持单步完整撤销。

完整历史：[CHANGELOG.md](CHANGELOG.md)

## 模型服务与合作

需要 Seedance 折扣 API，或希望接入你的模型服务？请[提交 Issue](https://github.com/jayictw/aicg-workbench/issues/new?title=Partnership%3A%20)，我们会尽快回复。

## 验证、许可与构建

- 已测试与尚未验证的范围见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。
- 项目原创代码采用 MIT 许可，© 2026 Jay C.；第三方组件保留各自许可：[LICENSE](LICENSE) · [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
- 从源码构建：[BUILDING.zh-CN.md](BUILDING.zh-CN.md)
