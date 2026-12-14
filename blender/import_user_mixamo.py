"""Import Mixamo Ch38 character & football animations from M:/Downloads/Football into public/models/player.glb."""

import os
import bpy
import numpy as np

SRC_DIR = r"M:\Downloads\Football"
OUT_GLB = r"C:\Users\aweso\football-3d\public\models\player.glb"
OUT_BLEND = r"C:\Users\aweso\football-3d\blender\mixamo_ch38.blend"

BASE_FBX = ("Jog Forward.fbx", "Run")
SECONDARY_CLIPS = [
    ("Dribble (1).fbx", "Dribble"),
    ("Strike Foward Jog.fbx", "Kick"),
    ("Chip.fbx", "Pass"),
    ("Goalkeeper Body Block.fbx", "Dive"),
    ("Goalkeeper Catch.fbx", "Catch"),
    ("Receive Soccerball.fbx", "Receive"),
]


def iter_fcurves(act):
    if hasattr(act, "layers") and len(act.layers) > 0:
        for layer in act.layers:
            for strip in layer.strips:
                for cb in strip.channelbags:
                    for fc in cb.fcurves:
                        yield fc
    elif hasattr(act, "fcurves"):
        for fc in act.fcurves:
            yield fc


def strip_horizontal_root_motion(act, strip_indices=(0, 2)):
    for fc in iter_fcurves(act):
        if "hips" in fc.data_path.lower() and fc.data_path.endswith(".location"):
            if fc.array_index in strip_indices and len(fc.keyframe_points) > 0:
                base_val = fc.keyframe_points[0].co[1]
                for kp in fc.keyframe_points:
                    kp.co[1] = base_val
                    kp.handle_left[1] = base_val
                    kp.handle_right[1] = base_val
                fc.update()


def push_to_nla(arm_obj, act, clip_name):
    act.name = clip_name
    act.use_fake_user = True
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()
    arm_obj.animation_data.action = act
    if hasattr(act, "slots") and len(act.slots) > 0:
        arm_obj.animation_data.action_slot = act.slots[0]
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = clip_name
    start_f = int(round(act.frame_range[0]))
    end_f = max(start_f + 1, int(round(act.frame_range[1])))
    strip = track.strips.new(name=clip_name, start=1, action=act)
    strip.action_frame_start = start_f
    strip.action_frame_end = end_f
    arm_obj.animation_data.action = None


def synthesize_idle_from_action(arm_obj, source_act):
    idle_act = source_act.copy()
    idle_act.name = "Idle"
    idle_act.use_fake_user = True

    for fc in iter_fcurves(idle_act):
        val = fc.evaluate(1.0)
        while len(fc.keyframe_points) > 0:
            fc.keyframe_points.remove(fc.keyframe_points[-1])
        is_hips_y = "hips" in fc.data_path.lower() and fc.data_path.endswith(".location") and fc.array_index == 1
        fc.keyframe_points.insert(1.0, val)
        if is_hips_y:
            fc.keyframe_points.insert(16.0, val + 1.4)
        fc.keyframe_points.insert(31.0, val)
        fc.update()

    push_to_nla(arm_obj, idle_act, "Idle")
    return idle_act


def purge_unlinked_data():
    for m in list(bpy.data.meshes):
        if m.users == 0:
            bpy.data.meshes.remove(m)
    for a in list(bpy.data.armatures):
        if a.users == 0:
            bpy.data.armatures.remove(a)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)


def prepare_kit_materials(base_meshes):
    base_mat = bpy.data.materials.get("Ch38_body")
    if base_mat is None:
        print("WARNING: Ch38_body material not found; skipping kit split.")
        return

    diffuse_img = None
    for node in base_mat.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image is not None:
            if "diffuse" in node.image.name.lower() or node.image.size[0] >= 4096:
                if diffuse_img is None:
                    diffuse_img = node.image

    # Downscale embedded textures for crisp fast WebGL loading
    for img in list(bpy.data.images):
        if img.size[0] == 0 or img.size[1] == 0:
            continue
        target_res = 1024 if img == diffuse_img else 512
        if img.size[0] > target_res or img.size[1] > target_res:
            img.scale(target_res, target_res)
        if not img.packed_file:
            img.pack()
        else:
            img.pack()

    gray_img = None
    if diffuse_img is not None:
        w, h = diffuse_img.size[0], diffuse_img.size[1]
        gray_img = bpy.data.images.new("Ch38_Kit_Gray", width=w, height=h, alpha=True)
        px = np.array(diffuse_img.pixels[:], dtype=np.float32).reshape((h, w, 4))
        lum = 0.299 * px[:, :, 0] + 0.587 * px[:, :, 1] + 0.114 * px[:, :, 2]
        bright = np.clip(lum * 1.35 + 0.18, 0.0, 1.0)
        out_px = np.empty_like(px)
        out_px[:, :, 0] = bright
        out_px[:, :, 1] = bright
        out_px[:, :, 2] = bright
        out_px[:, :, 3] = px[:, :, 3]
        gray_img.pixels.foreach_set(out_px.ravel())
        gray_img.pack()

    def make_kit_variant(mat_name):
        m = base_mat.copy()
        m.name = mat_name
        bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        if gray_img is not None:
            for node in m.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image == diffuse_img:
                    node.image = gray_img
        return m

    mat_jersey = make_kit_variant("mat_kit_jersey")
    mat_shorts = make_kit_variant("mat_kit_shorts")
    mat_socks = make_kit_variant("mat_kit_socks")

    mesh_map = {
        "Ch38_Shirt": mat_jersey,
        "Ch38_Shorts": mat_shorts,
        "Ch38_Socks": mat_socks,
    }
    for obj in base_meshes:
        if obj.name in mesh_map:
            obj.data.materials.clear()
            obj.data.materials.append(mesh_map[obj.name])


def main():
    bpy.ops.wm.read_homefile(use_empty=True)

    base_path = os.path.join(SRC_DIR, BASE_FBX[0])
    bpy.ops.import_scene.fbx(filepath=base_path, automatic_bone_orientation=True)

    base_arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    base_meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    base_objects = set(bpy.context.scene.objects)

    if base_arm.animation_data and base_arm.animation_data.action:
        act = base_arm.animation_data.action
        strip_horizontal_root_motion(act)
        push_to_nla(base_arm, act, BASE_FBX[1])

    receive_action = None

    for filename, clip_name in SECONDARY_CLIPS:
        fpath = os.path.join(SRC_DIR, filename)
        if not os.path.exists(fpath):
            print(f"SKIPPING missing file: {fpath}")
            continue

        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.fbx(filepath=fpath, automatic_bone_orientation=True)
        imported = [o for o in bpy.context.scene.objects if o not in before]

        stolen = None
        for obj in imported:
            if obj.type == "ARMATURE" and obj.animation_data and obj.animation_data.action:
                stolen = obj.animation_data.action
                obj.animation_data.action = None
                break

        for obj in imported:
            bpy.data.objects.remove(obj, do_unlink=True)
        purge_unlinked_data()

        if stolen is not None:
            strip_horizontal_root_motion(stolen)
            push_to_nla(base_arm, stolen, clip_name)
            if clip_name == "Receive":
                receive_action = stolen
            print(f"MERGED CLIP: {clip_name} ({int(stolen.frame_range[1])} frames)")

    if receive_action is not None:
        synthesize_idle_from_action(base_arm, receive_action)
        print("SYNTHESIZED CLIP: Idle")

    prepare_kit_materials(base_meshes)
    purge_unlinked_data()

    base_arm.animation_data.use_nla = True
    base_arm.animation_data.action = None
    for pb in base_arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.rotation_euler = (0, 0, 0)
        pb.scale = (1, 1, 1)

    for o in bpy.data.objects:
        o.select_set(o in base_objects)
    bpy.context.view_layer.objects.active = base_arm

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_image_format="WEBP",
        export_image_quality=82,
        export_animations=True,
        export_nla_strips=True,
        export_animation_mode="NLA_TRACKS",
        export_skins=True,
        export_apply=False,
    )
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print("EXPORTED:", OUT_GLB, "NLA_TRACKS:", [t.name for t in base_arm.animation_data.nla_tracks])


if __name__ == "__main__":
    main()
