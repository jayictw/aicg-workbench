# Changelog

All notable changes to AICG Workbench. Releases are published as GitHub pre-releases; Windows and macOS packages are unsigned open-source builds.

## [v1.2.1] — 2026-12-04

Platforms: Windows x64 · macOS Apple Silicon `arm64` + Intel `x64`.

- **Provider results land in the task node.** Every provider (Gemini, OpenAI, Kling, Wan, xAI, MiniMax, BFL, Runway, SD WebUI and BytePlus) publishes results into the originating task node, so results can be wired to downstream tasks and used in strict lossless merge.
- **Google Gemini Interactions & Settings Center v2.** Added `gemini-nano-banana-2.1`, sanitized provider messages, per-connection key status badges, cross-protocol quick-add and inline errors.
- **3D Studio over MCP.** Lighting (`lighting.set`), backdrop (`backdrop.set`), framing (`camera.set`) and up to 8 built-in 3D product props (`box` / `cylinder` / `sphere`) with conditional undo, plus matching UI v2 controls. Blender 4.5 headless previz fixes (`pick_engine`, freestyle line style).
- **30 reliability fixes** (waves 1A–3): BytePlus quick setup, vault lifecycle on exit, boot recovery, async provider polling/recovery, dock draft leaks, upstream rebind, undo conflicts, concurrent publish, `run.start` safety, lock/backup recovery, studio edge cases and i18n.

## [v1.2.0] — 2026-12-01

- **C7 SQLite storage.** 18 normalized tables with dirty-row incremental writes; single canvas up to 512 MiB; `complete.jsonl` v2 full-library backup/restore; existing C6 libraries are backed up and hash-verified before atomic migration.
- **512 MiB MP4 import & MCP drop-off box.** Local MP4 import (≤ 512 MiB, images ≤ 64 MiB), `upload_chunk` raised to 128 KiB, new `canvas_dropoff_info` / `canvas_dropoff_stage` with offline Seedance 2.5 video-reference pre-check.
- **Extract frame 0** on video nodes (`media.extract_first_frame`), idempotent with provenance links.
- **Official `aicg-blender-previz` skill** and read-only optional Blender detection.
- Home screen polish: `+ New project` card and empty-name focus.

## [v1.1.0] — 2026-11-30

- **UI v2:** dark (LibTV-style) and light (Lovart-style) themes, single-row top bar, floating bottom creation dock with two-way canvas wire sync, 3D Studio v2.
- **macOS support** (`arm64` + `x64`): Keychain credential vault, native `flock`, Darwin stdio MCP bridge.
- Full Simplified Chinese / English live switching across UI v2.
- Automatic overseas proxy detection and 600 s MCP generation timeout guard.

## [v1.0.1] — 2026-11-28

- P0–P2 stability, security and UI bug fixes with regression tests.

## [v1.0.0] — 2026-11-19

- First public release (Windows x64): one canvas for image and video tasks, media, 3D mannequin staging and clip assembly.
- Open local stdio MCP so an authorized agent can read and edit the canvas alongside you.
- Adapted cloud image/video models with text, first-frame, first/last-frame, multi-reference and reference-video entry modes; local AUTOMATIC1111 SD WebUI text-to-image.

[v1.2.1]: https://github.com/jayictw/aicg-workbench/releases/tag/v1.2.1
[v1.2.0]: https://github.com/jayictw/aicg-workbench/releases/tag/v1.2.0
[v1.1.0]: https://github.com/jayictw/aicg-workbench/releases/tag/v1.1.0
[v1.0.1]: https://github.com/jayictw/aicg-workbench/releases/tag/v1.0.1
[v1.0.0]: https://github.com/jayictw/aicg-workbench/releases/tag/v1.0.0
