"""Combine Mixamo character + animation FBX files into public/models/player.glb.

Run via Blender CLI:
  blender --background --python C:/Users/aweso/football-3d/blender/combine_mixamo.py
"""

import glob
import os
import bpy

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
FBX_DIR = os.path.join(SCRIPT_DIR, "mixamo_fbx")
OUT_GLB = os.path.join(PROJECT_ROOT, "public", "models", "player.glb")
OUT_BLEND = os.path.join(SCRIPT_DIR, "mixamo_combined.blend")


def clear_scene():
    bpy.ops.wm.read_homefile(use_empty=True)


def pick_base_fbx(fbx_files):
    # Prefer Idle.fbx if present, otherwise first file alphabetically
    for f in fbx_files:
        if os.path.splitext(os.path.basename(f))[0].lower() == "idle":
            return f
    return fbx_files[0]


def normalize_character(arm_obj, meshes, target_height=1.82):
    if not meshes:
        return
    min_z = min((m.matrix_world @ v.co).z for m in meshes for v in m.data.vertices)
    max_z = max((m.matrix_world @ v.co).z for m in meshes for v in m.data.vertices)
    height = max(0.01, max_z - min_z)
    scale_factor = target_height / height
    arm_obj.scale = (
        arm_obj.scale.x * scale_factor,
        arm_obj.scale.y * scale_factor,
        arm_obj.scale.z * scale_factor,
    )
    bpy.context.view_layer.update()
    new_min_z = min((m.matrix_world @ v.co).z for m in meshes for v in m.data.vertices)
    arm_obj.location.z -= new_min_z
    bpy.context.view_layer.update()


def push_action_to_nla(arm_obj, act, clip_name):
    act.name = clip_name
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()
    # Ensure action slot targets the base armature in Blender 5.x slotted actions
    if hasattr(act, "slots") and len(act.slots) > 0:
        arm_obj.animation_data.action = act
        arm_obj.animation_data.action_slot = act.slots[0]
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = clip_name
    start_f = int(act.frame_range[0])
    end_f = max(start_f + 1, int(act.frame_range[1]))
    strip = track.strips.new(name=clip_name, start=1, action=act)
    strip.action_frame_start = start_f
    strip.action_frame_end = end_f
    arm_obj.animation_data.action = None


def main():
    fbx_files = sorted(glob.glob(os.path.join(FBX_DIR, "*.fbx")))
    if not fbx_files:
        print(f"No .fbx files found in {FBX_DIR}. See README.txt for instructions.")
        return

    clear_scene()
    base_fbx = pick_base_fbx(fbx_files)
    base_name = os.path.splitext(os.path.basename(base_fbx))[0]
    print(f"Importing base character + animation: {base_fbx}")

    bpy.ops.import_scene.fbx(filepath=base_fbx, automatic_bone_orientation=True)
    arm_objs = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not arm_objs:
        raise RuntimeError(f"No Armature found in base FBX: {base_fbx}")

    base_arm = arm_objs[0]
    normalize_character(base_arm, mesh_objs, target_height=1.82)

    if base_arm.animation_data and base_arm.animation_data.action:
        push_action_to_nla(base_arm, base_arm.animation_data.action, base_name)

    base_objects = set(bpy.context.scene.objects)

    for fbx_path in fbx_files:
        if fbx_path == base_fbx:
            continue
        clip_name = os.path.splitext(os.path.basename(fbx_path))[0]
        print(f"Importing animation clip '{clip_name}' from: {fbx_path}")

        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.fbx(filepath=fbx_path, automatic_bone_orientation=True)
        imported = [o for o in bpy.context.scene.objects if o not in before]

        stolen_action = None
        for obj in imported:
            if obj.type == "ARMATURE" and obj.animation_data and obj.animation_data.action:
                stolen_action = obj.animation_data.action
                obj.animation_data.action = None
                break

        if stolen_action is not None:
            push_action_to_nla(base_arm, stolen_action, clip_name)
        else:
            print(f"Warning: no action found in {fbx_path}")

        for obj in imported:
            if obj not in base_objects:
                bpy.data.objects.remove(obj, do_unlink=True)

    if base_arm.animation_data:
        base_arm.animation_data.use_nla = True
        base_arm.animation_data.action = None

    for o in bpy.context.scene.objects:
        o.select_set(o in base_objects)
    bpy.context.view_layer.objects.active = base_arm

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_nla_strips=True,
        export_animation_mode="NLA_TRACKS",
        export_skins=True,
        export_apply=False,
    )
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print(f"Combined {len(fbx_files)} Mixamo FBX file(s) -> {OUT_GLB}")


if __name__ == "__main__":
    main()
