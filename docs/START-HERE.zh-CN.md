# 开始使用 AICG Workbench（V1.2.0）

1. 解压安装包，先核对 `SHA256SUMS.txt` 并查看依赖说明，再运行安装脚本。请保持「程序目录」和「资料目录」相互独立，不覆盖旧版或原资料。应用自带 Electron 与自有 MCP 桥（`AICG-MCP.exe`）；FFmpeg 等第三方工具需按 `DEPENDENCIES.md` 自行安装，缺失时本地画布仍可正常打开，受影响功能会给出清晰提示，绝不暗中下载。
2. 运行程序目录中的 `START-AICG.cmd` 启动工作台。顶栏支持一键切换 **暗色磨砂（LibTV 风格）** 与 **浅色画室（Lovart 风格）**。在首页即可通过项目列表旁的 `+ 新建项目` 高亮虚线卡片（或右上角输入框）快速创建测试项目；升级旧资料目录时，V1.2.0 会在首开时自动完成经校验的 **C6→C7 分表 SQLite 引擎无损迁移并预先留存整库备份**。
3. **30 秒配置模型**：点击顶栏「设置 → 创作引擎」，按品牌卡片选择模型服务并填入连接；API Key 仅在本机原生窗口加密输入。每次真实生成或上传前都会展示模型、接收方、素材与参数摘要，须由你本人点击确认才会发出请求。
4. **画布、512 MiB 视频与底部创作栏**：支持导入高码率图片（≤ 64 MiB）与本地 MP4 影片（≤ 512 MiB），视频节点可直接点击 **「提取首帧」** 生成第 0 帧 PNG 并挂接图生图/视频任务。点击分镜框即可在底部悬浮创作栏中编辑提示词、查看/增删参考图缩略图、按所选模型动态切换比例/时长/分辨率（底部增删参考图会自动与画布连线同步，支持 `Ctrl+Z` 撤销）。左侧工具栏点击「摄影棚」可在 3D 场景中摆拍最多 4 个人偶与最多 8 个内置 3D 产品道具（方盒／圆柱／球体，支持非等比缩放与参考图关联），调整相机构图（焦距、画幅、目标焦点）、单盏主聚光灯／环境光与纯色背景并导出参考图到画布（均可通过同机 MCP 协同控制与条件撤销）。
5. **连接同机 AI 助手（MCP）与选配 Blender 预演**：点击顶栏「设置 → AI 助手」为当前项目或整个素材库建立连接与权限范围，并将生成好的本机 stdio 配置填入同一台 Windows 电脑上的 MCP 客户端（详见 `MCP-CLIENT-GUIDE.zh-CN.md`）。若需要复杂运镜预演，可参照包内 `BLENDER-PREVIZ-GUIDE.zh-CN.md` 与 `skills/aicg-blender-previz/SKILL.md` 选配安装开源 Blender，通过会话级受控交接盒 `canvas_dropoff_info/stage` 直接向画布导入合规预演 MP4。把包内 `AGENT-GUIDE.zh-CN.md` 交给 AI 助手后，建议先让它读状态、修改一条测试提示词并撤销，再开展协作。
6. 卸载程序与删除资料完全分离：先保存并备份、正常关闭工作台再卸载，资料目录会完整保留；重装指向原资料目录即可继续原有项目。

此包为 V1.2.0 Windows 开源预发布安装包；详细测试范围与边界见包内 `CLIENT-MATRIX.md` 和 `VERIFICATION.md`。

## 安装命令与外部工具

在解压目录打开 Windows PowerShell（系统自带 5.1 即可）：

```powershell
.\INSTALL.ps1 -InstallRoot "$env:LOCALAPPDATA\Programs\AICG Workbench MCP" -DataRoot "$env:LOCALAPPDATA\AICG Workbench MCP Data"
```

可替换为任意两个独立的本地绝对路径。首次安装请选择空目录；升级旧版请先备份并正常关闭旧窗口，保留原资料目录。安装完成后运行程序目录中的 `START-AICG.cmd` 启动。

安装包内的 `DEPENDENCIES.md` 列出了外部媒体工具的最低版本与官方来源。安装后在程序目录运行 `CHECK-DEPENDENCIES.ps1` 查看状态；自行安装 FFmpeg/ffprobe 后可执行：

```powershell
.\CHECK-DEPENDENCIES.ps1 -Configure -FFmpegPath "C:\Tools\ffmpeg\bin\ffmpeg.exe" -FFprobePath "C:\Tools\ffmpeg\bin\ffprobe.exe"
```

路径为示例，请替换为本机实际路径（软件不会自动下载）。无需外部 Node、PowerShell 7 或 Codex 即可正常使用本地画布与自有 MCP 桥；Python 仅影响旧媒体校验路径。

卸载前请正常关闭应用，在程序目录运行 `REMOVE-AICG.ps1`，资料目录会自动保留。
