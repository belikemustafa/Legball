"""Import all compatible Mixamo Ch38 clips from M:/Downloads/Football, author 4 extra clips, decimate cleanly, and export public/models/player.glb."""

import math
import os
import bpy
import numpy as np
from mathutils import Euler, Matrix

SRC_DIR = r"M:\Downloads\Football"
OUT_GLB = r"C:\Users\aweso\football-3d\public\models\player.glb"
OUT_BLEND = r"C:\Users\aweso\football-3d\blender\mixamo_ch38.blend"

BASE_FBX = ("Jog Forward.fbx", "Run")
SECONDARY_CLIPS = [
    ("Jog Forward Diagonal.fbx", "RunDiagonal"),
    ("Dribble (1).fbx", "Dribble"),
    ("Strike Foward Jog.fbx", "Kick"),
    ("Chip.fbx", "Pass"),
    ("Header Soccerball.fbx", "Header"),
    ("Soccer Spin.fbx", "Spin"),
    ("Receive Soccerball.fbx", "Receive"),
    ("Jogging Stumble.fbx", "Stumble"),
    ("Soccer Trip.fbx", "Trip"),
    ("Goalkeeper Sidestep.fbx", "GkSidestep"),
    ("Goalkeeper Body Block.fbx", "Dive"),
    ("Goalkeeper Catch.fbx", "Catch"),
    ("Goalkeeper Scoop.fbx", "GkScoop"),
    ("Throw In.fbx", "ThrowIn"),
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


def rotate_bone_armature_delta(pb, rx_deg=0.0, ry_deg=0.0, rz_deg=0.0):
    r_rest = pb.bone.matrix_local.to_3x3()
    r_delta = Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), "XYZ").to_matrix()
    r_curr_arm = r_rest @ pb.rotation_quaternion.to_matrix()
    r_target_arm = r_delta @ r_curr_arm
    pb.rotation_quaternion = (r_rest.inverted() @ r_target_arm).to_quaternion()


def set_bone_world_pose(pb, rx_deg=0.0, ry_deg=0.0, rz_deg=0.0):
    r_rest = pb.bone.matrix_local.to_3x3()
    r_world = Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), "XYZ").to_matrix()
    pb.rotation_quaternion = (r_rest.inverted() @ r_world @ r_rest).to_quaternion()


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
            fc.keyframe_points.insert(21.0, val + 1.6)
        fc.keyframe_points.insert(41.0, val)
        fc.update()

    push_to_nla(arm_obj, idle_act, "Idle")
    return idle_act


def synthesize_sprint_from_run(arm_obj, run_act):
    sprint_act = bpy.data.actions.new(name="Sprint")
    sprint_act.use_fake_user = True
    arm_obj.animation_data.use_nla = False

    start_f = int(round(run_act.frame_range[0]))
    end_f = int(round(run_act.frame_range[1]))
    step = 2

    samples = []
    arm_obj.animation_data.action = run_act
    if hasattr(run_act, "slots") and len(run_act.slots) > 0:
        arm_obj.animation_data.action_slot = run_act.slots[0]

    for f in range(start_f, end_f + 1, step):
        bpy.context.scene.frame_set(f)
        snap = {}
        for pb in arm_obj.pose.bones:
            snap[pb.name] = (pb.location.copy(), pb.rotation_quaternion.copy())
        samples.append((1.0 + (f - start_f) * 0.78, snap))

    # Ensure closed loop at end
    if samples:
        last_t = 1.0 + (end_f - start_f) * 0.78
        if abs(samples[-1][0] - last_t) > 0.2:
            samples.append((last_t, samples[0][1]))

    arm_obj.animation_data.action = sprint_act
    for out_f, snap in samples:
        for pb in arm_obj.pose.bones:
            loc, quat = snap[pb.name]
            pb.location = loc.copy()
            pb.rotation_quaternion = quat.copy()

        # Athletic forward sprint lean & deeper knee/arm drive
        if "mixamorig5:Spine" in arm_obj.pose.bones:
            rotate_bone_armature_delta(arm_obj.pose.bones["mixamorig5:Spine"], rx_deg=11.0)
        if "mixamorig5:Spine1" in arm_obj.pose.bones:
            rotate_bone_armature_delta(arm_obj.pose.bones["mixamorig5:Spine1"], rx_deg=7.0)
        if "mixamorig5:Head" in arm_obj.pose.bones:
            rotate_bone_armature_delta(arm_obj.pose.bones["mixamorig5:Head"], rx_deg=-14.0)

        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path="rotation_quaternion", frame=out_f)
            if "hips" in pb.name.lower():
                pb.keyframe_insert(data_path="location", frame=out_f)

    push_to_nla(arm_obj, sprint_act, "Sprint")
    return sprint_act


def synthesize_celebrate_from_run(arm_obj, run_act):
    celeb_act = bpy.data.actions.new(name="Celebrate")
    celeb_act.use_fake_user = True
    arm_obj.animation_data.use_nla = False

    start_f = int(round(run_act.frame_range[0]))
    end_f = int(round(run_act.frame_range[1]))
    arm_obj.animation_data.action = run_act
    if hasattr(run_act, "slots") and len(run_act.slots) > 0:
        arm_obj.animation_data.action_slot = run_act.slots[0]

    samples = []
    for f in range(start_f, end_f + 1, 2):
        bpy.context.scene.frame_set(f)
        snap = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy()) for pb in arm_obj.pose.bones}
        samples.append((float(f), snap))

    arm_obj.animation_data.action = celeb_act
    for out_f, snap in samples:
        for pb in arm_obj.pose.bones:
            loc, quat = snap[pb.name]
            pb.location = loc.copy()
            pb.rotation_quaternion = quat.copy()

        # Raise arms out and overhead like an airplane / champion goal celebration
        if "mixamorig5:LeftArm" in arm_obj.pose.bones:
            set_bone_world_pose(arm_obj.pose.bones["mixamorig5:LeftArm"], rx_deg=-15.0, rz_deg=55.0)
        if "mixamorig5:RightArm" in arm_obj.pose.bones:
            set_bone_world_pose(arm_obj.pose.bones["mixamorig5:RightArm"], rx_deg=-15.0, rz_deg=-55.0)
        if "mixamorig5:LeftForeArm" in arm_obj.pose.bones:
            set_bone_world_pose(arm_obj.pose.bones["mixamorig5:LeftForeArm"], rz_deg=18.0)
        if "mixamorig5:RightForeArm" in arm_obj.pose.bones:
            set_bone_world_pose(arm_obj.pose.bones["mixamorig5:RightForeArm"], rz_deg=-18.0)

        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path="rotation_quaternion", frame=out_f)
            if "hips" in pb.name.lower():
                pb.keyframe_insert(data_path="location", frame=out_f)

    push_to_nla(arm_obj, celeb_act, "Celebrate")
    return celeb_act


def synthesize_slide_tackle(arm_obj, idle_act):
    slide_act = bpy.data.actions.new(name="SlideTackle")
    slide_act.use_fake_user = True
    arm_obj.animation_data.use_nla = False

    arm_obj.animation_data.action = idle_act
    if hasattr(idle_act, "slots") and len(idle_act.slots) > 0:
        arm_obj.animation_data.action_slot = idle_act.slots[0]
    bpy.context.scene.frame_set(1)
    base_snap = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy()) for pb in arm_obj.pose.bones}

    arm_obj.animation_data.action = slide_act

    def apply_slide_key(frame_num, slide_amt):
        for pb in arm_obj.pose.bones:
            loc, quat = base_snap[pb.name]
            pb.location = loc.copy()
            pb.rotation_quaternion = quat.copy()

        hips = arm_obj.pose.bones["mixamorig5:Hips"]
        hips.location.y -= 44.0 * slide_amt
        rotate_bone_armature_delta(hips, rx_deg=-44.0 * slide_amt, ry_deg=14.0 * slide_amt)

        if "mixamorig5:Spine" in arm_obj.pose.bones:
            rotate_bone_armature_delta(arm_obj.pose.bones["mixamorig5:Spine"], rx_deg=14.0 * slide_amt)
        if "mixamorig5:RightUpLeg" in arm_obj.pose.bones:
            rotate_bone_armature_delta(arm_obj.pose.bones["mixamorig5:RightUpLeg"], rx_deg=-52.0 * slide_amt)
        if "mixamorig5:LeftUpLeg" in arm_obj.pose.bones:
            rotate_bone_armature_delta(arm_obj.pose.bones["mixamorig5:LeftUpLeg"], rx_deg=-18.0 * slide_amt, rz_deg=16.0 * slide_amt)
        if "mixamorig5:LeftLeg" in arm_obj.pose.bones:
            rotate_bone_armature_delta(arm_obj.pose.bones["mixamorig5:LeftLeg"], rx_deg=76.0 * slide_amt)
        if "mixamorig5:LeftArm" in arm_obj.pose.bones:
            set_bone_world_pose(arm_obj.pose.bones["mixamorig5:LeftArm"], rz_deg=42.0 * slide_amt)
        if "mixamorig5:RightArm" in arm_obj.pose.bones:
            set_bone_world_pose(arm_obj.pose.bones["mixamorig5:RightArm"], rx_deg=24.0 * slide_amt, rz_deg=-48.0 * slide_amt)

        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path="rotation_quaternion", frame=frame_num)
            if "hips" in pb.name.lower():
                pb.keyframe_insert(data_path="location", frame=frame_num)

    apply_slide_key(1.0, 0.0)
    apply_slide_key(8.0, 1.0)
    apply_slide_key(18.0, 1.0)
    apply_slide_key(28.0, 0.0)

    push_to_nla(arm_obj, slide_act, "SlideTackle")
    return slide_act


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
        return

    diffuse_img = None
    for node in base_mat.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image is not None:
            if "diffuse" in node.image.name.lower() or node.image.size[0] >= 4096:
                if diffuse_img is None:
                    diffuse_img = node.image

    for img in list(bpy.data.images):
        if img.size[0] == 0 or img.size[1] == 0:
            continue
        target_res = 1024 if img == diffuse_img else 512
        if img.size[0] > target_res or img.size[1] > target_res:
            img.scale(target_res, target_res)
        img.pack()

    gray_img = None
    if diffuse_img is not None:
        w, h = diffuse_img.size[0], diffuse_img.size[1]
        gray_img = bpy.data.images.new("Ch38_Kit_Gray", width=w, height=h, alpha=True)
        px = np.array(diffuse_img.pixels[:], dtype=np.float32).reshape((h, w, 4))
        lum = 0.299 * px[:, :, 0] + 0.587 * px[:, :, 1] + 0.114 * px[:, :, 2]
        bright = np.clip(lum * 1.42 + 0.22, 0.0, 1.0)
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


def optimize_meshes(base_meshes):
    el = bpy.data.objects.get("Ch38_Eyelashes")
    if el:
        bpy.data.objects.remove(el, do_unlink=True)
        if el in base_meshes:
            base_meshes.remove(el)

    total_polys = 0
    for obj in base_meshes:
        for o in bpy.data.objects:
            o.select_set(False)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        dec = obj.modifiers.new(name="DecimateOpt", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = 0.52
        dec.use_collapse_triangulate = False
        bpy.ops.object.modifier_move_to_index(modifier=dec.name, index=0)
        bpy.ops.object.modifier_apply(modifier=dec.name)
        total_polys += len(obj.data.polygons)
        print("MESH:", obj.name, "POLYS:", len(obj.data.polygons))
    print("TOTAL_PLAYER_POLYS:", total_polys)


def main():
    bpy.ops.wm.read_homefile(use_empty=True)

    base_path = os.path.join(SRC_DIR, BASE_FBX[0])
    bpy.ops.import_scene.fbx(filepath=base_path, automatic_bone_orientation=True)

    base_arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    base_meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]

    run_action = None
    if base_arm.animation_data and base_arm.animation_data.action:
        run_action = base_arm.animation_data.action
        strip_horizontal_root_motion(run_action)
        push_to_nla(base_arm, run_action, BASE_FBX[1])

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
            print(f"MERGED: {clip_name} ({int(stolen.frame_range[1])}f)")

    idle_action = None
    if receive_action is not None:
        idle_action = synthesize_idle_from_action(base_arm, receive_action)
        print("AUTHORED: Idle")

    if run_action is not None:
        synthesize_sprint_from_run(base_arm, run_action)
        print("AUTHORED: Sprint")
        synthesize_celebrate_from_run(base_arm, run_action)
        print("AUTHORED: Celebrate")

    if idle_action is not None:
        synthesize_slide_tackle(base_arm, idle_action)
        print("AUTHORED: SlideTackle")

    prepare_kit_materials(base_meshes)
    optimize_meshes(base_meshes)
    purge_unlinked_data()

    base_arm.animation_data.use_nla = True
    base_arm.animation_data.action = None
    for pb in base_arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.rotation_euler = (0, 0, 0)
        pb.scale = (1, 1, 1)

    keep_objs = set([base_arm] + base_meshes)
    for o in bpy.data.objects:
        o.select_set(o in keep_objs)
    bpy.context.view_layer.objects.active = base_arm

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_image_format="WEBP",
        export_image_quality=84,
        export_animations=True,
        export_nla_strips=True,
        export_animation_mode="NLA_TRACKS",
        export_skins=True,
        export_apply=False,
    )
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    print("EXPORTED:", OUT_GLB, "CLIPS:", len(base_arm.animation_data.nla_tracks))


if __name__ == "__main__":
    main()
