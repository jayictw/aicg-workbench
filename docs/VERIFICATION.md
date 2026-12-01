# Windows V1.2.0 开源预发布验证说明

- **版本能力**：V1.2.0 新增 C7 18 张规范化分表 SQLite 存储引擎（Dirty-Row 增量落盘、流式摘要、512 MiB 单画布与 `complete.jsonl` v2 全库恢复、C6 自动备份无损迁移与 3D 摄影棚 50 步滚动压缩）、512 MiB 本地 MP4 入库、`canvas_dropoff_info` / `canvas_dropoff_stage` 会话级受控交接盒（含 128 KiB 分块与 Seedance 2.5 视频参考离线合规预检）、视频节点一键「提取首帧」PNG、官方 `skills/aicg-blender-previz` 与选配只读 Blender 检测，以及首页 `+ 新建项目` 交互优化。
- **前端与双语检查**：UI v2（方案 A LibTV 暗色磨砂 + 方案 B Lovart 浅色画室、单行一体化顶栏、底部悬浮创作栏、3D 摄影棚 v2）与 V1.2.0 新增文案完成全量简体中文 / English 双语适配，通过 TypeScript `tsc --noEmit`（0 错误）、Vite 7 生产构建与零中文残留渲染回归（`ui-v2-contracts`）。
- **自动化回归**：脱敏公开库通过 `c7-repository-migration`、`c7-large-canvas-budget`、`v12-dropoff-video-mcp`、`v12-extract-first-frame`、`v12-blender-detect`、`ui-v2-contracts`、`audit-fixes-20261129`、`bugfix-regression-20261128`、`legacy-consent-redaction`、`task-settings`、`connection-drafts`、`sd-webui-local`、`task-draft-store`、`p3-09-locale`、`p3-09-ui`、`darwin-platform`、`darwin-first-run`、`ollama-image-contract` 全量测试，以及打包契约单测 `test-portable-package.py`。
- **安全与安装包校验**：已完成全量公开库与打包载荷零敏感信息泄漏扫描（无私有 Endpoint ID、本机用户路径或密钥），并在独立新目录完成 `INSTALL.ps1 -Action Install` 与 `INSTALL.ps1 -Action Verify` 全文件 SHA-256 校验。
- **未覆盖范围**：真实付费供应商端到端压测、真实本地 Stable Diffusion / Ollama 生图、代码签名、多品牌 MCP 客户端全矩阵及干净多机 Windows 10/11 矩阵仍待独立实测。
