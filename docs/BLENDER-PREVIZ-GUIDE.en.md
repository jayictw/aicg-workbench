# Blender 3D Previz & Video-Reference Collaboration Guide (Optional Extension)

AICG Workbench includes a lightweight, zero-install **3D Studio v2** for low-VRAM static staging (up to 4 articulated 15-joint mannequins, up to 8 built-in `box`/`cylinder`/`sphere` 3D product props with non-uniform scale, single key spotlight + ambient light, solid-color backdrop, and camera framing—all controllable and conditionally undoable via MCP). Whenever you need **camera movement, multi-character blocking animation, or complex spatial occlusion previz**, use this decoupled **AICG ↔ AI Assistant ↔ Blender** workflow without bloating the desktop workbench with an embedded 3D animation engine.

> **100% Optional**: Leaving Blender uninstalled never blocks Workbench startup, core canvas editing, static 3D Studio, or installation integrity checks.

---

## Workflow Overview

```text
Your Shot Idea ──▶ AI Assistant (Codex / Claude Code / Antigravity)
                      │
                      ├─ 1. Call AICG MCP `canvas_dropoff_info` for the session-scoped dropoff folder
                      ├─ 2. Generate a Blender bpy scene script and run headless `blender --background`
                      │     → Outputs compliant MP4 (default: clay + 720p) + frame-0 PNG
                      ├─ 3. Call `canvas_dropoff_stage` for full decode + Seedance 2.5 V2V pre-check
                      └─ 4. Call `canvas_context_execute (import_uploads)` to place assets on the canvas
                               │
                               ▼
                   Preview video on canvas, click "Extract Frame 0" for Seedream polish,
                   then review & confirm Seedance 2.5 VIDEO_REFERENCE submission yourself.
```

---

## Step 1: Install Local Blender (Free & Open Source, Optional)

Install Blender 3.6 / 4.x using any method:

- **Windows (recommended)**:
  ```powershell
  winget install BlenderFoundation.Blender
  ```
- **macOS**:
  ```bash
  brew install --cask blender
  ```
- **Official installer**: Download from [blender.org/download](https://www.blender.org/download/).

Once installed, open **Settings → AI Assistant** or the **AI Assistant Hub** and refresh to view the read-only detection status.

---

## Step 2: Point Your AI Assistant to the Official Skill

This repository ships with a ready-to-use Skill and headless render template:
- Skill instructions: [skills/aicg-blender-previz/SKILL.md](../skills/aicg-blender-previz/SKILL.md)
- Headless render template: [skills/aicg-blender-previz/templates/previz_render.py](../skills/aicg-blender-previz/templates/previz_render.py)

Click **"Copy Previz Prompt"** inside AICG Workbench and paste it into your MCP-connected AI Assistant along with your shot description (e.g., *"Render a 5-second 24fps street colonnade dolly shot in clay 720p and import it into the canvas"*).

> **Low-VRAM / Older GPU Engine Recommendations**:
> - For `clay` / `semantic`, prefer `--engine workbench` (fast studio clay shading or flat semantic color blocks with minimal VRAM usage).
> - On older or low-VRAM GPUs running `freestyle-edges` / `z-depth`, use `--engine cycles` (pure CPU 16 samples, zero VRAM dependency, avoiding EEVEE Next VRAM bottlenecks).

---

## Step 3: Complete the Hybrid Reference Loop on Canvas

1. **Check the V2V Readiness Badge**: Video asset cards display `1280×720 · 24fps · 5.0s` alongside a `V2V Ready` indicator (or specific resolution / cloud-size hints).
2. **One-Click Extract Frame 0**: Select any video asset card and click **"Extract Frame 0"** on its floating toolbar to create an adjacent lossless PNG image node with provenance tracking.
3. **Hybrid Reference (Recommended)**:
   - Wire Frame 0 into an image task (e.g., Seedream) to lock photorealistic lighting, costume, and materials;
   - Wire BOTH the Blender whitebox MP4 (`REFERENCE_VIDEO`) and the polished frame-0 image (`REFERENCE_IMAGE`) into your Seedance 2.5 video task and confirm submission manually.

---

## Seedance 2.5 Video Reference Quick Reference

| Constraint | Requirement | Recommended Setting |
|---|---|---|
| Container / Codec | MP4 / H.264 / 8-bit `yuv420p` | `libx264` + `yuv420p` |
| Geometry & Pixel Area | Even dimensions, `300–6000`, ratio `0.4–2.5`, **`w × h >= 407,696`** | **`1280×720`** (720p) or **`854×480`** (480p; do NOT use `848×480`) |
| Frame Rate | `24–60 fps` | **`24 fps`** |
| Duration | `2–30s` (`>= 4s` for `edit` mode) | **`5s`** |
| File Size | Local canvas import `<= 512 MiB`; BytePlus cloud upload `<= 200 MB` | Typically `<= 20 MB` |
