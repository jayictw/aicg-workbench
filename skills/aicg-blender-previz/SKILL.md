---
name: aicg-blender-previz
description: Render Seedance 2.5-compliant 3D whitebox animation previz MP4 and frame-0 PNG using local headless Blender, then stage and import them into AICG Workbench via the controlled MCP dropoff box.
---

# AICG Blender 3D Previz Skill

Use this skill when the user wants a 3D animated blocking / camera-motion previz clip (whitebox, clay, semantic color blocks, freestyle edges, or depth pass) generated locally with **Blender** and imported into **AICG Workbench** for video-reference generation (such as BytePlus Seedance 2.5 `VIDEO_REFERENCE`, optionally combined with a Seedream-polished frame 0).

## Core Principles

1. **Decoupled Architecture**: AICG Workbench does not embed a 3D animation engine. You (the Agent) talk to AICG via stdio MCP, run local headless `blender --background --python ...` to render into the session's controlled dropoff directory, and hand the verified files back to AICG via `canvas_dropoff_stage` + `canvas_context_execute`.
2. **Zero Arbitrary Paths or Base64 Bloat**: Never attempt to read arbitrary host paths through MCP, and do not base64-chunk multi-megabyte MP4s when the controlled local dropoff box is available.
3. **Human-Only Paid Approval**: You may stage, import, wire references, and call `canvas_video_prepare` to open the native confirmation window. Never claim paid approval, never supply credentials, and never auto-save without explicit user authorization.

## Mandatory Seedance 2.5 Video Reference Constraints

Every rendered MP4 targeting BytePlus Seedance 2.5 `VIDEO_REFERENCE` MUST satisfy ALL of:

| Parameter | Constraint | Recommended Default |
|---|---|---|
| Container / Codec / Pixel Format | `video/mp4`, H.264 (`libx264`), 8-bit `yuv420p` | MP4 H.264 `yuv420p`, `+faststart` |
| Resolution & Pixel Area | Even integers, `300 <= w,h <= 6000`, `0.4 <= w/h <= 2.5`, **`w * h >= 407,696`** (`<= 8,295,044`) | **`1280x720`** (720p 16:9) or **`854x480`** (480p 16:9; NEVER `848x480` = 407,040 px!) |
| Frame Rate | `24 <= fps <= 60` | **`24`** fps |
| Duration | `2.0s <= duration <= 30.0s` (`>= 4.0s` for `edit` operation) | **`5.0s`** (120 frames @ 24fps) |
| File Size | Local import `<= 512 MiB`; BytePlus cloud upload **`<= 200 MB`** | Typically 0.5–8 MB |

## End-to-End SOP

### Step 1: Verify Local Blender & Read Canvas Scope

1. Confirm local `blender` is installed (`blender --version`). If missing, politely inform the user they can install free Blender (`winget install BlenderFoundation.Blender` on Windows, `brew install --cask blender` on macOS, or https://www.blender.org/download/).
2. In AICG MCP, follow standard scope discovery:
   - `aicg_workbench_status` → confirm active canvas (`projectId`, `graphId`).
   - `session_info` → `scope_select(projectId, graphId)`.
   - `canvas_context_read(scope, projectId, graphId, target: { canvas: true }, format: "v2", limit: 10)`.
3. Call `canvas_dropoff_info(scope, projectId, graphId)` to obtain:
   - `dropoffDir`: the exact, session-scoped local directory where you MUST write output files.
   - `allowedFormats` and `seedance25Guidance`.

### Step 2: Render Whitebox MP4 + Frame-0 PNG into `dropoffDir`

Run the bundled template [`templates/previz_render.py`](templates/previz_render.py) directly or pass a custom `--scene-script` defining `build_scene(bpy, args)` for the user's exact blocking, characters, props, and camera move:

```bash
blender --background --python "<path-to-skill>/templates/previz_render.py" -- \
  --out-dir "<dropoffDir>" \
  --stem "shot01_previz" \
  --appearance clay \
  --resolution 720p \
  --fps 24 \
  --duration 5.0
```

Available `--appearance` presets (configurable; default `clay`):
- `clay` (default): Neutral matte light-gray clay shading with soft directional lighting — clean 3D volume and camera perspective.
- `semantic`: Distinct high-contrast matte color blocks per semantic class (actors, architecture, ground, props) for clear spatial separation.
- `freestyle-edges`: Clay shading + subtle architectural/silhouette crease lines.
- `z-depth`: Normalized linear depth-map pass (camera-to-subject depth gradient).

Available `--engine` presets & low-VRAM recommendations (default `auto`):
- **Low-VRAM / fast blocking (`clay` / `semantic`)**: Prefer `--engine workbench` (`BLENDER_WORKBENCH` with `STUDIO` + shadow/cavity shading for `clay`, or `FLAT` material colors for `semantic`) for near-instant headless renders with minimal VRAM.
- **Older / low-VRAM GPUs (`freestyle-edges` / `z-depth`)**: Use `--engine cycles` (pure CPU, 16 samples, zero VRAM dependency) to avoid EEVEE Next GPU memory bottlenecks or long fallback stalls.
- `auto` / `eevee`: Selects `BLENDER_EEVEE_NEXT` / `BLENDER_EEVEE` when suitable, with automatic fallback across available engines.

Available `--resolution` presets (all guaranteed even and `>= 407,696 px`):
- `720p` (default, `1280x720`, 16:9)
- `480p` (`854x480`, 16:9 — passes Seedance 2.5 `407,696 px` floor)
- `720p-portrait` (`720x1280`, 9:16)
- `480p-portrait` (`480x854`, 9:16)
- `square` (`720x720`, 1:1)
- Custom `WxH` (auto-rounded to even integers and validated against `w * h >= 407,696`).

The script outputs three files inside `<dropoffDir>`:
- `<stem>.mp4`
- `<stem>_frame0.png`
- `<stem>_summary.json` (contains exact `sha256`, `size`, `mime`, `width`, `height`, `fps`, `durationMs` for both media files — note: do NOT pass `_summary.json` to `canvas_dropoff_stage`, only the `.mp4` and `.png`!).

### Step 3: Stage & Pre-Check via `canvas_dropoff_stage`

Read `<stem>_summary.json` locally, then call `canvas_dropoff_stage` for BOTH media files using bare filenames only (no path separators):

1. Stage MP4:
   ```json
   {
     "scope": "<scope>",
     "projectId": "<projectId>",
     "graphId": "<graphId>",
     "requestId": "<unique-req-id-mp4>",
     "filename": "shot01_previz.mp4",
     "sha256": "<mp4-sha256>",
     "size": 1234567,
     "mime": "video/mp4"
   }
   ```
2. **Inspect `v2vCompatibility.byteplusSeedance25` in the reply**:
   - If `ready === true`, proceed.
   - If `ready === false`, read `issues[].code` and `issues[].fix`, fix the render parameters, re-render under a new filename/requestId, and re-stage before importing.
3. Stage Frame-0 PNG (`shot01_previz_frame0.png`, `mime: "image/png"`) using a new unique `requestId`.

### Step 4: Atomically Import & Wire onto the Canvas

1. Refresh canvas snapshot with `canvas_context_read(target: { canvas: true })`.
2. Call `canvas_context_execute` using `import_uploads` (include `previzMeta` on the video item so the canvas records its origin cleanly):
   ```json
   {
     "type": "import_uploads",
     "items": [
       {
         "uploadId": "<mp4-uploadId>",
         "classification": "scene",
         "label": "Shot 01 Previz",
         "previzMeta": {
           "generator": "blender-previz",
           "appearance": "clay",
           "promptSummary": "5s tracking shot along colonnade"
         }
       },
       {
         "uploadId": "<png-uploadId>",
         "classification": "scene",
         "label": "Shot 01 Frame 0"
       }
     ]
   }
   ```
3. Optional hybrid workflow (recommended for photorealistic texture lock):
   - Either wire `Shot 01 Frame 0` into a `generate.image` (Seedream) task first so the user can approve a polished hero still, OR wire BOTH `Shot 01 Previz` (`REFERENCE_VIDEO`) and the hero/frame-0 image (`REFERENCE_IMAGE`) directly into a `generate.video` task via `video_selection` (`mode: "VIDEO_REFERENCE"`, `operation: "reference"`).
   - If the user later imports any video without a paired frame-0 PNG, you can call `canvas_workbench_call` with `action: "media.extract_first_frame"` and `input: { nodeId: "<video-node-id>" }` to generate an adjacent frame-0 PNG node with `originLinks` provenance.
4. When the user explicitly asks to prepare cloud video generation, call `canvas_video_capabilities` followed by `canvas_video_prepare` so the user reviews and confirms in the native AICG dialog.

## Error Handling & Safety

- Always generate a fresh unique `requestId` for each distinct intent; on timeout or unknown outcome, query `canvas_request_receipt` with the SAME `requestId` instead of replaying blindly.
- Never place symlinks, hardlinks, subdirectories, or files containing API keys/tokens into `dropoffDir` — `canvas_dropoff_stage` rejects them immediately.
- Delete temporary `_summary.json` or leave cleanup to session end; staged `.mp4`/`.png` files are automatically cleaned from `dropoffDir` once consumed or when the session closes.
