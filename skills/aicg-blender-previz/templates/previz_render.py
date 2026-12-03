"""
AICG Workbench Official Blender Previz Template (V1.2)
======================================================
Headless Blender Python script that renders a Seedance 2.5-compliant whitebox MP4
plus deterministic frame-0 PNG and a SHA-256 summary JSON inside the MCP dropoffDir.

Usage:
  blender --background --python previz_render.py -- \\
    --out-dir "<dropoffDir>" \\
    --stem "shot01_previz" \\
    --appearance clay \\
    --resolution 720p \\
    --fps 24 \\
    --duration 5.0

Optional custom scene hook:
  Pass --scene-script /path/to/my_shot.py defining:
    def build_scene(bpy, ctx): ...
  where ctx = {"fps", "frames", "width", "height", "appearance", "duration", "make_material"}.
"""

import argparse
import hashlib
import importlib.util
import json
import math
import os
import sys

import bpy

MIN_PIXELS = 407696
MAX_PIXELS = 8295044

RESOLUTION_PRESETS = {
    "720p": (1280, 720),
    "480p": (854, 480),           # 409,920 px >= 407,696 (848x480 fails Seedance 2.5!)
    "720p-portrait": (720, 1280),
    "480p-portrait": (480, 854),
    "square": (720, 720),
}

APPEARANCES = ("clay", "semantic", "freestyle-edges", "z-depth")


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []

    p = argparse.ArgumentParser(description="AICG Blender Previz Renderer")
    p.add_argument("--out-dir", required=True, help="Target session dropoff directory")
    p.add_argument("--stem", default="previz_shot01", help="Safe output filename stem")
    p.add_argument("--appearance", default="clay", choices=APPEARANCES)
    p.add_argument("--resolution", default="720p", help="720p | 480p | 720p-portrait | 480p-portrait | square | WxH")
    p.add_argument("--fps", type=int, default=24)
    p.add_argument("--duration", type=float, default=5.0)
    p.add_argument("--scene-script", default="", help="Optional Python module defining build_scene(bpy, ctx)")
    p.add_argument("--engine", default="auto", choices=("auto", "workbench", "eevee", "cycles"))
    return p.parse_args(argv)


def resolve_resolution(spec):
    if spec in RESOLUTION_PRESETS:
        w, h = RESOLUTION_PRESETS[spec]
    elif "x" in spec.lower():
        parts = spec.lower().split("x")
        if len(parts) != 2:
            raise ValueError(f"Invalid --resolution: {spec}")
        w, h = int(parts[0]), int(parts[1])
    else:
        raise ValueError(f"Unsupported --resolution preset: {spec}")

    # Round up to even integers for H.264 yuv420p
    w = w + (w % 2)
    h = h + (h % 2)
    if w < 300 or h < 300 or max(w, h) > 3840 or min(w, h) > 2160:
        raise ValueError(f"Dimensions {w}x{h} outside local MP4 import / Seedance 2.5 range (min 300, max 3840x2160)")
    ratio = w / h
    if ratio < 0.4 or ratio > 2.5:
        raise ValueError(f"Aspect ratio {ratio:.2f} outside Seedance 2.5 range [0.4, 2.5]")
    if w * h < MIN_PIXELS:
        scale = math.sqrt(MIN_PIXELS / (w * h))
        w = int(math.ceil((w * scale) / 2.0) * 2)
        h = int(math.ceil((h * scale) / 2.0) * 2)
    if w * h > MAX_PIXELS:
        raise ValueError(f"Pixel area {w*h} exceeds Seedance 2.5 maximum {MAX_PIXELS}")
    return w, h


def file_sha256_and_size(file_path):
    h = hashlib.sha256()
    total = 0
    with open(file_path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
            total += len(chunk)
    return h.hexdigest(), total


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_matte_material(name, rgba, roughness=0.82):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        if "Roughness" in bsdf.inputs:
            bsdf.inputs["Roughness"].default_value = roughness
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.15
    mat.diffuse_color = rgba
    return mat


def pick_engine(requested, appearance):
    scene = bpy.context.scene

    if appearance in ("freestyle-edges", "z-depth") and requested == "auto":
        candidates = ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES", "BLENDER_WORKBENCH")
    elif requested == "workbench":
        candidates = ("BLENDER_WORKBENCH", "BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES")
    elif requested == "eevee":
        candidates = ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES", "BLENDER_WORKBENCH")
    elif requested == "cycles":
        candidates = ("CYCLES",)
    else:
        # Default auto: EEVEE Next / EEVEE for clean lighting, fallback to Cycles CPU
        candidates = ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES", "BLENDER_WORKBENCH")

    for eng in candidates:
        try:
            scene.render.engine = eng
        except (TypeError, ValueError):
            continue
        if eng == "CYCLES":
            scene.cycles.device = "CPU"
            scene.cycles.samples = 16
            scene.cycles.use_denoising = False
        elif eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
            if hasattr(scene.eevee, "taa_render_samples"):
                scene.eevee.taa_render_samples = 16
        elif eng == "BLENDER_WORKBENCH":
            shading = scene.display.shading
            shading.color_type = "MATERIAL"
            if appearance == "semantic":
                shading.light = "FLAT"
                shading.show_shadows = False
                shading.show_cavity = False
            else:
                shading.light = "STUDIO"
                shading.show_shadows = True
                shading.show_cavity = True
                shading.cavity_type = "BOTH"
        return scene.render.engine
    return scene.render.engine


def configure_appearance(scene, appearance):
    # Neutral sky/backdrop
    world = bpy.data.worlds.new("PrevizWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        if appearance == "z-depth":
            bg.inputs["Color"].default_value = (0.04, 0.04, 0.04, 1.0)
            bg.inputs["Strength"].default_value = 0.5
        elif appearance == "semantic":
            bg.inputs["Color"].default_value = (0.14, 0.16, 0.20, 1.0)
            bg.inputs["Strength"].default_value = 0.75
        else:
            bg.inputs["Color"].default_value = (0.72, 0.74, 0.78, 1.0)
            bg.inputs["Strength"].default_value = 0.85

    if appearance == "freestyle-edges":
        scene.render.use_freestyle = True
        scene.render.line_thickness = 1.25
        view_layer = scene.view_layers[0]
        if view_layer.freestyle_settings.linesets:
            ls = view_layer.freestyle_settings.linesets[0]
        else:
            ls = view_layer.freestyle_settings.linesets.new("PrevizEdges")
        ls.select_silhouette = True
        ls.select_crease = True
        ls.select_border = True
        if ls.linestyle is None:
            ls.linestyle = bpy.data.linestyles.new("PrevizLineStyle")
        ls.linestyle.color = (0.12, 0.12, 0.14)

    if appearance == "z-depth":
        scene.view_layers[0].use_pass_z = True
        scene.use_nodes = True
        tree = scene.node_tree
        tree.nodes.clear()
        rl = tree.nodes.new("CompositorNodeRLayers")
        map_range = tree.nodes.new("CompositorNodeMapRange")
        map_range.use_clamp = True
        map_range.inputs["From Min"].default_value = 1.5
        map_range.inputs["From Max"].default_value = 22.0
        map_range.inputs["To Min"].default_value = 1.0   # near = bright
        map_range.inputs["To Max"].default_value = 0.05  # far = dark
        comp = tree.nodes.new("CompositorNodeComposite")
        tree.links.new(rl.outputs["Depth"], map_range.inputs["Value"])
        tree.links.new(map_range.outputs["Value"], comp.inputs["Image"])


def palette_for(appearance):
    if appearance == "semantic":
        return {
            "ground": (0.26, 0.29, 0.33, 1.0),
            "architecture": (0.24, 0.50, 0.85, 1.0),
            "actor_a": (0.92, 0.36, 0.24, 1.0),
            "actor_b": (0.20, 0.76, 0.56, 1.0),
            "prop": (0.94, 0.74, 0.20, 1.0),
        }
    return {
        "ground": (0.58, 0.59, 0.61, 1.0),
        "architecture": (0.74, 0.75, 0.77, 1.0),
        "actor_a": (0.86, 0.85, 0.83, 1.0),
        "actor_b": (0.68, 0.70, 0.73, 1.0),
        "prop": (0.79, 0.77, 0.73, 1.0),
    }


def add_simple_figure(name, location, material, scale=1.0):
    root = bpy.data.objects.new(name, None)
    root.location = location
    bpy.context.collection.objects.link(root)

    parts = [
        ("Torso", "CUBE", (0, 0, 1.15 * scale), (0.22 * scale, 0.14 * scale, 0.32 * scale)),
        ("Head", "SPHERE", (0, 0, 1.62 * scale), (0.12 * scale, 0.12 * scale, 0.13 * scale)),
        ("LegL", "CUBE", (-0.10 * scale, 0, 0.44 * scale), (0.07 * scale, 0.08 * scale, 0.44 * scale)),
        ("LegR", "CUBE", (0.10 * scale, 0, 0.44 * scale), (0.07 * scale, 0.08 * scale, 0.44 * scale)),
        ("ArmL", "CUBE", (-0.30 * scale, 0, 1.12 * scale), (0.06 * scale, 0.06 * scale, 0.30 * scale)),
        ("ArmR", "CUBE", (0.30 * scale, 0, 1.12 * scale), (0.06 * scale, 0.06 * scale, 0.30 * scale)),
    ]
    for pname, kind, loc, dim in parts:
        if kind == "SPHERE":
            bpy.ops.mesh.primitive_uv_sphere_add(radius=1.0, location=loc)
        else:
            bpy.ops.mesh.primitive_cube_add(size=2.0, location=loc)
        obj = bpy.context.active_object
        obj.name = f"{name}_{pname}"
        obj.scale = dim
        obj.data.materials.append(material)
        obj.parent = root
    return root


def build_default_scene(bpy_mod, ctx):
    frames = ctx["frames"]
    pal = palette_for(ctx["appearance"])
    mats = {k: make_matte_material(f"Mat_{k}", v) for k, v in pal.items()}

    # Ground plane
    bpy_mod.ops.mesh.primitive_plane_add(size=40.0, location=(0, 0, 0))
    ground = bpy_mod.context.active_object
    ground.name = "Ground"
    ground.data.materials.append(mats["ground"])

    # Architectural colonnade (ends before foreground so camera never occludes actors)
    for i in range(5):
        y = -10.0 + i * 2.4
        bpy_mod.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.28, depth=4.2, location=(-3.2, y, 2.1))
        col = bpy_mod.context.active_object
        col.name = f"ColonnadePillar_{i:02d}"
        col.data.materials.append(mats["architecture"])

    bpy_mod.ops.mesh.primitive_cube_add(size=1.0, location=(-3.2, -5.2, 4.35))
    beam = bpy_mod.context.active_object
    beam.name = "ColonnadeBeam"
    beam.scale = (0.9, 12.0, 0.45)
    beam.data.materials.append(mats["architecture"])

    # Two animated blocking figures
    actor_a = add_simple_figure("Actor_A", (-0.8, -4.5, 0.0), mats["actor_a"])
    actor_a.location = (-0.8, -4.5, 0.0)
    actor_a.keyframe_insert(data_path="location", frame=1)
    actor_a.location = (-0.4, 0.8, 0.0)
    actor_a.keyframe_insert(data_path="location", frame=frames)

    actor_b = add_simple_figure("Actor_B", (1.2, -1.6, 0.0), mats["actor_b"])
    actor_b.rotation_euler = (0.0, 0.0, math.radians(-115.0))
    actor_b.keyframe_insert(data_path="rotation_euler", frame=1)
    actor_b.rotation_euler = (0.0, 0.0, math.radians(-65.0))
    actor_b.keyframe_insert(data_path="rotation_euler", frame=frames)

    # Prop kiosk/bench
    bpy_mod.ops.mesh.primitive_cube_add(size=1.0, location=(2.4, -3.2, 0.45))
    prop = bpy_mod.context.active_object
    prop.name = "StreetProp"
    prop.scale = (1.2, 0.6, 0.9)
    prop.data.materials.append(mats["prop"])

    # Key & Fill lighting
    bpy_mod.ops.object.light_add(type="SUN", location=(6.0, -4.0, 10.0))
    sun = bpy_mod.context.active_object
    sun.data.energy = 3.2
    sun.rotation_euler = (math.radians(48), math.radians(16), math.radians(-32))

    # Camera + Track-To target for smooth tracking dolly
    target = bpy_mod.data.objects.new("CameraTarget", None)
    bpy_mod.context.collection.objects.link(target)
    target.location = (0.0, -3.0, 1.25)
    target.keyframe_insert(data_path="location", frame=1)
    target.location = (0.1, 0.2, 1.25)
    target.keyframe_insert(data_path="location", frame=frames)

    cam_data = bpy_mod.data.cameras.new("PrevizCamera")
    cam_data.lens = 35.0
    cam = bpy_mod.data.objects.new("PrevizCamera", cam_data)
    bpy_mod.context.collection.objects.link(cam)
    bpy_mod.context.scene.camera = cam

    track = cam.constraints.new(type="TRACK_TO")
    track.target = target
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"

    cam.location = (2.8, -8.5, 1.75)
    cam.keyframe_insert(data_path="location", frame=1)
    cam.location = (2.1, -3.4, 1.65)
    cam.keyframe_insert(data_path="location", frame=frames)


def load_custom_scene_builder(script_path):
    spec = importlib.util.spec_from_file_location("aicg_custom_previz_scene", script_path)
    if not spec or not spec.loader:
        raise RuntimeError(f"Unable to load scene script: {script_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    if not hasattr(mod, "build_scene") or not callable(mod.build_scene):
        raise RuntimeError("Custom --scene-script must define callable build_scene(bpy, ctx)")
    return mod.build_scene


def main():
    args = parse_args()
    if args.fps < 24 or args.fps > 60:
        raise ValueError("Seedance 2.5 requires --fps between 24 and 60")
    if args.duration < 2.0 or args.duration > 30.0:
        raise ValueError("Seedance 2.5 requires --duration between 2.0 and 30.0 seconds")

    width, height = resolve_resolution(args.resolution)
    frames = max(int(round(args.fps * args.duration)), args.fps * 2)
    out_dir = os.path.abspath(args.out_dir)
    os.makedirs(out_dir, exist_ok=True)

    reset_scene()
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = frames
    scene.frame_set(1)
    scene.render.fps = args.fps
    scene.render.fps_base = 1.0
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100

    chosen_engine = pick_engine(args.engine, args.appearance)
    configure_appearance(scene, args.appearance)

    ctx = {
        "fps": args.fps,
        "frames": frames,
        "duration": args.duration,
        "width": width,
        "height": height,
        "appearance": args.appearance,
        "make_material": make_matte_material,
        "palette": palette_for(args.appearance),
    }

    if args.scene_script:
        builder = load_custom_scene_builder(args.scene_script)
        builder(bpy, ctx)
    else:
        build_default_scene(bpy, ctx)

    # Ensure deterministic frame-0 PNG render first
    png_filename = f"{args.stem}_frame0.png"
    png_path = os.path.join(out_dir, png_filename)
    scene.frame_set(1)
    scene.render.use_file_extension = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.filepath = png_path
    bpy.ops.render.render(write_still=True)

    # Render H.264 MP4 animation
    mp4_filename = f"{args.stem}.mp4"
    mp4_path = os.path.join(out_dir, mp4_filename)
    scene.render.use_file_extension = False
    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "MEDIUM"
    scene.render.ffmpeg.ffmpeg_preset = "GOOD"
    scene.render.ffmpeg.gopsize = max(12, args.fps // 2)
    scene.render.ffmpeg.audio_codec = "NONE"
    scene.render.filepath = mp4_path
    bpy.ops.render.render(animation=True)

    mp4_sha, mp4_size = file_sha256_and_size(mp4_path)
    png_sha, png_size = file_sha256_and_size(png_path)
    duration_ms = int(round((frames / float(args.fps)) * 1000))

    summary = {
        "generator": "blender-previz",
        "blenderVersion": bpy.app.version_string,
        "renderEngine": chosen_engine,
        "appearance": args.appearance,
        "width": width,
        "height": height,
        "pixels": width * height,
        "fps": args.fps,
        "frames": frames,
        "durationMs": duration_ms,
        "video": {
            "filename": mp4_filename,
            "mime": "video/mp4",
            "sha256": mp4_sha,
            "size": mp4_size,
        },
        "frame0": {
            "filename": png_filename,
            "mime": "image/png",
            "sha256": png_sha,
            "size": png_size,
        },
    }
    summary_path = os.path.join(out_dir, f"{args.stem}_summary.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)

    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
