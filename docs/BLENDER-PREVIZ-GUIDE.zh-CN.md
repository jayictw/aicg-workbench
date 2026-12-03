# Blender 3D 白模预演与视频参考协作指南（选配扩展）

AICG Workbench 内置轻量化 **3D 摄影棚 v2** 负责零安装、低显存静态摆拍构图（支持最多 4 名 15 关节人偶、最多 8 个内置 `box`/`cylinder`/`sphere` 3D 产品道具、单盏主聚光灯／环境光、纯色背景与相机构图，均已开放 MCP 读写与条件撤销）；当你需要 **镜头运镜、多人物动态走位或复杂空间遮挡预演** 时，可采用本指南的 **「AICG ↔ AI 助手 ↔ Blender」** 解耦协作流程，无需在工作台内安装臃肿的 3D 渲染引擎。

> **100% 选配**：不安装 Blender 不影响工作台启动、核心画布、静态 3D 摄影棚或安装包完整性校验。

---

## 工作模式一览

```text
你的需求 ──▶ AI 助手（Codex / Claude Code / Antigravity）
                │
                ├─ 1. 调 AICG MCP `canvas_dropoff_info` 获取本会话专属交接盒目录
                ├─ 2. 编写 Blender 场景/运镜脚本并本机运行 `blender --background` 渲染
                │     → 输出合拍 MP4（默认 clay + 720p）与第 0 帧 PNG
                ├─ 3. 调 AICG MCP `canvas_dropoff_stage` 自动全帧解码 + Seedance 2.5 合规预检
                └─ 4. 调 `canvas_context_execute (import_uploads)` 导入画布并连入视频任务
                         │
                         ▼
             你在 AICG 画布预览视频、可一键「提取首帧」送 Seedream 精修、
             最终亲自确认发起 Seedance 2.5 视频参考生成
```

---

## 第一步：安装本机 Blender（免费开源，选配）

任意一种方式安装 Blender 3.6 / 4.x 即可：

- **Windows（推荐）**：
  ```powershell
  winget install BlenderFoundation.Blender
  ```
- **macOS**：
  ```bash
  brew install --cask blender
  ```
- **官网安装包**：前往 [blender.org/download](https://www.blender.org/download/) 下载安装。

安装完成后，在工作台 **「设置 → AI 助手接入」** 或 **「AI 助手协作中心」** 点击刷新即可看到检测状态（纯只读检测，不修改任何系统配置）。

---

## 第二步：让你的 AI 助手读取官方 Skill

本仓库已附带开箱即用的标准 Skill 与渲染模板：
- Skill 说明：[skills/aicg-blender-previz/SKILL.md](../skills/aicg-blender-previz/SKILL.md)
- 标准渲染模板：[skills/aicg-blender-previz/templates/previz_render.py](../skills/aicg-blender-previz/templates/previz_render.py)

将工作台「一键复制预演指令」发送给已接入 AICG MCP 的 AI 助手，描述你想要的镜头（例如：「做一段 5 秒 24fps 街角柱廊推进镜头，角色 A 从画面左侧走向镜头，先用 clay 720p 渲染导入画布」），助手即可自动完成渲染、合规校验与导入。

> **低显存 / 老显卡引擎建议**：
> - `clay` / `semantic` 优先使用 `--engine workbench`（灰模立体光照与语义色块极速出图，显存占用极低）。
> - 老显卡跑 `freestyle-edges` / `z-depth` 可改用 `--engine cycles`（纯 CPU 16 采样、0 显存依赖，避免 EEVEE Next 显存瓶颈）。

---

## 第三步：在画布中完成混合参考闭环

1. **查看 V2V 合规徽章**：视频素材卡片底部会自动显示 `1280×720 · 24fps · 5.0s` 与 `V2V 就绪`（若分辨率或大小不合云端约束，会明确提示原因与建议）。
2. **一鍵提取第 0 帧**：选中画布上的白模 MP4 卡片，点击顶部悬浮工具栏的 **「提取首帧」**，即可在右侧生成无损第 0 帧 PNG 图片节点并保留来源溯源。
3. **首帧精修 + 动态参考（推荐）**：
   - 先把第 0 帧 PNG 连入图片任务（如 Seedream）生成高质感写实定妆首帧；
   - 再把「Blender 白模 MP4（`REFERENCE_VIDEO`）」＋「精修首帧图（`REFERENCE_IMAGE`）」一同连入 Seedance 2.5 视频参考任务，由你亲自确认提交。

---

## Seedance 2.5 视频参考规格速查

| 项目 | 约束条件 | 推荐设置 |
|---|---|---|
| 格式与编码 | MP4 / H.264 / 8-bit `yuv420p` | `libx264` + `yuv420p` |
| 分辨率与像素面积 | 偶数宽高、`300–6000`、宽高比 `0.4–2.5`、**`宽×高 ≥ 407,696`** | **`1280×720`**（720p）或 **`854×480`**（480p，切勿用 `848×480`） |
| 帧率 | `24–60 fps` | **`24 fps`** |
| 时长 | `2–30 秒`（视频编辑模式需 `≥ 4 秒`） | **`5 秒`** |
| 文件体积 | 本地画布导入 `≤ 512 MiB`；BytePlus 云端参考 `≤ 200 MB` | 建议 `≤ 20 MB` |
