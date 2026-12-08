import bpy
import math
import os
from mathutils import Vector, Matrix

def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def apply_flat_shading(obj):
    if obj.type != 'MESH':
        return
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = False
    mesh.use_auto_smooth = False

def create_mat(name, base_color=(0.5, 0.5, 0.5, 1.0), roughness=0.5, metallic=0.3, emissive=None, emissive_strength=1.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = base_color
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = metallic
        if emissive is not None:
            if 'Emission' in bsdf.inputs:
                bsdf.inputs['Emission'].default_value = emissive
            elif 'Emission Color' in bsdf.inputs:
                bsdf.inputs['Emission Color'].default_value = emissive
            if 'Emission Strength' in bsdf.inputs:
                bsdf.inputs['Emission Strength'].default_value = emissive_strength
    return mat

def add_box(name, loc, size, mat, rot=(0.0, 0.0, 0.0)):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    obj.scale = (size[0] * 0.5, size[1] * 0.5, size[2] * 0.5)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def add_strut(name, p1, p2, thickness, mat):
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    if length < 1e-4:
        return None
    mid = (v1 + v2) * 0.5
    quat = diff.normalized().to_track_quat('Z', 'Y')
    bpy.ops.mesh.primitive_cube_add(location=mid)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = quat
    obj.scale = (thickness * 0.5, thickness * 0.5, length * 0.5)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def add_seven_segment_char(prefix, cx, y, cz, digit_w, digit_h, seg_t, ch, mat_led, normal_sign=-1.0):
    """Creates blocky 3D low-poly seven-segment LED digits ('0' or ':') proud of the screen face."""
    hw = digit_w * 0.5
    hh = digit_h * 0.5
    bar_w = digit_w - seg_t * 0.4
    bar_h = hh - seg_t * 0.4
    depth = 0.04
    y_pos = y + normal_sign * 0.02

    if ch == ':':
        add_box(f"{prefix}_dot1", (cx, y_pos, cz + hh * 0.35), (seg_t * 1.1, depth, seg_t * 1.1), mat_led)
        add_box(f"{prefix}_dot2", (cx, y_pos, cz - hh * 0.35), (seg_t * 1.1, depth, seg_t * 1.1), mat_led)
        return

    if ch == '0':
        # Top, Bottom, Left-Top, Left-Bottom, Right-Top, Right-Bottom
        add_box(f"{prefix}_top", (cx, y_pos, cz + hh), (bar_w, depth, seg_t), mat_led)
        add_box(f"{prefix}_bot", (cx, y_pos, cz - hh), (bar_w, depth, seg_t), mat_led)
        add_box(f"{prefix}_lt", (cx - hw, y_pos, cz + hh * 0.5), (seg_t, depth, bar_h), mat_led)
        add_box(f"{prefix}_lb", (cx - hw, y_pos, cz - hh * 0.5), (seg_t, depth, bar_h), mat_led)
        add_box(f"{prefix}_rt", (cx + hw, y_pos, cz + hh * 0.5), (seg_t, depth, bar_h), mat_led)
        add_box(f"{prefix}_rb", (cx + hw, y_pos, cz - hh * 0.5), (seg_t, depth, bar_h), mat_led)

def join_by_material(objs, target_name):
    if not objs:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = target_name
    joined.data.name = target_name
    apply_flat_shading(joined)
    return joined

def build_start_gantry():
    clean_scene()

    mat_steel = create_mat("Mat_Gantry_Steel", (0.58, 0.60, 0.63, 1.0), roughness=0.45, metallic=0.65)
    mat_steel_dark = create_mat("Mat_Gantry_DarkSteel", (0.20, 0.22, 0.25, 1.0), roughness=0.50, metallic=0.55)
    mat_concrete = create_mat("Mat_Gantry_Concrete", (0.44, 0.46, 0.49, 1.0), roughness=0.85, metallic=0.05)
    mat_panel_light = create_mat("Mat_Gantry_Panel", (0.82, 0.84, 0.86, 1.0), roughness=0.55, metallic=0.05)
    mat_flag = create_mat("Mat_Gantry_Flag", (0.80, 0.81, 0.79, 1.0), roughness=0.72, metallic=0.02)
    mat_led_yellow = create_mat(
        "Mat_Gantry_LED",
        (0.76, 0.84, 0.34, 1.0),
        roughness=0.25,
        metallic=0.0,
        emissive=(0.76, 0.88, 0.28, 1.0),
        emissive_strength=2.2,
    )
    mat_sig_green = create_mat(
        "Mat_Gantry_SigGreen",
        (0.32, 0.52, 0.38, 1.0),
        roughness=0.30,
        metallic=0.0,
        emissive=(0.18, 0.65, 0.28, 1.0),
        emissive_strength=1.4,
    )
    mat_sig_red = create_mat(
        "Mat_Gantry_SigRed",
        (0.62, 0.26, 0.24, 1.0),
        roughness=0.30,
        metallic=0.0,
        emissive=(0.75, 0.16, 0.14, 1.0),
        emissive_strength=1.4,
    )

    # Track spans +/- 7.2m (14.4m road), pillars sit cleanly outside shoulders at X = +/- 9.2m
    pillar_xs = [-9.2, 9.2]
    half_depth = 0.46
    pillar_top_z = 8.2
    beam_bot_z = 6.7
    beam_top_z = 8.2
    chord_t = 0.11
    brace_t = 0.065

    steel_objs = []
    dark_objs = []
    concrete_objs = []
    panel_objs = []
    flag_objs = []
    led_objs = []
    sig_green_objs = []
    sig_red_objs = []

    # 1. Left & Right Space-Frame Lattice Towers
    for side_idx, px in enumerate(pillar_xs):
        # Stepped square base footing
        concrete_objs.append(add_box(f"FootingLower_{side_idx}", (px, 0.0, 0.12), (1.55, 1.55, 0.24), mat_concrete))
        concrete_objs.append(add_box(f"FootingUpper_{side_idx}", (px, 0.0, 0.30), (1.15, 1.15, 0.14), mat_concrete))

        # 4 vertical corner chords
        corners = [(-0.46, -half_depth), (0.46, -half_depth), (0.46, half_depth), (-0.46, half_depth)]
        for ci, (dx, dy) in enumerate(corners):
            steel_objs.append(add_strut(f"PillarChord_{side_idx}_{ci}", (px + dx, dy, 0.36), (px + dx, dy, pillar_top_z), chord_t, mat_steel))

        # Lattice bays up the pillar (6 bays from z=0.36 to 6.70 + top joint bay to 8.20)
        z_levels = [0.36, 1.42, 2.48, 3.54, 4.60, 5.65, beam_bot_z, beam_top_z]
        for li, z in enumerate(z_levels):
            # Horizontal perimeter collar struts
            for ci in range(4):
                c1 = corners[ci]
                c2 = corners[(ci + 1) % 4]
                steel_objs.append(add_strut(f"PillarRing_{side_idx}_{li}_{ci}", (px + c1[0], c1[1], z), (px + c2[0], c2[1], z), brace_t, mat_steel))

            # Cross X-bracing inside each bay on all 4 tower sides
            if li < len(z_levels) - 1:
                z0 = z_levels[li]
                z1 = z_levels[li + 1]
                for ci in range(4):
                    c1 = corners[ci]
                    c2 = corners[(ci + 1) % 4]
                    steel_objs.append(add_strut(f"PillarDiagA_{side_idx}_{li}_{ci}", (px + c1[0], c1[1], z0), (px + c2[0], c2[1], z1), brace_t * 0.82, mat_steel))
                    steel_objs.append(add_strut(f"PillarDiagB_{side_idx}_{li}_{ci}", (px + c2[0], c2[1], z0), (px + c1[0], c1[1], z1), brace_t * 0.82, mat_steel))

    # 2. Overhead Horizontal Lattice Box Truss Span (-9.66m to +9.66m)
    span_x0 = -9.66
    span_x1 = 9.66
    beam_corners = [(-half_depth, beam_bot_z), (half_depth, beam_bot_z), (half_depth, beam_top_z), (-half_depth, beam_top_z)]
    for ci, (by, bz) in enumerate(beam_corners):
        steel_objs.append(add_strut(f"BeamChord_{ci}", (span_x0, by, bz), (span_x1, by, bz), chord_t, mat_steel))

    num_bays = 16
    xs = [span_x0 + (span_x1 - span_x0) * (i / num_bays) for i in range(num_bays + 1)]
    for bi in range(len(xs)):
        x = xs[bi]
        for ci in range(4):
            p1 = beam_corners[ci]
            p2 = beam_corners[(ci + 1) % 4]
            steel_objs.append(add_strut(f"BeamFrame_{bi}_{ci}", (x, p1[0], p1[1]), (x, p2[0], p2[1]), brace_t, mat_steel))
        if bi < len(xs) - 1:
            x0 = xs[bi]
            x1 = xs[bi + 1]
            for ci in range(4):
                p1 = beam_corners[ci]
                p2 = beam_corners[(ci + 1) % 4]
                steel_objs.append(add_strut(f"BeamDiagA_{bi}_{ci}", (x0, p1[0], p1[1]), (x1, p2[0], p2[1]), brace_t * 0.82, mat_steel))
                steel_objs.append(add_strut(f"BeamDiagB_{bi}_{ci}", (x1, p1[0], p1[1]), (x0, p2[0], p2[1]), brace_t * 0.82, mat_steel))

    # 3. Suspended Digital LED Timing Displays under the Truss (3 units matching reference)
    # Center wide unit ("0:00") + Left/Right flanking units ("00")
    display_specs = [
        ("CenterTimer", 0.0, 5.82, 4.60, 1.56, 0.56, "0:00"),
        ("LeftTimer",  -4.05, 5.96, 2.45, 1.24, 0.50, "00"),
        ("RightTimer",  4.05, 5.96, 2.45, 1.24, 0.50, "00"),
    ]
    for dname, dx, dz, dw, dh, dd, text in display_specs:
        # Suspension mounting brackets up to beam_bot_z
        for sx in [-dw * 0.34, dw * 0.34]:
            dark_objs.append(add_box(f"{dname}_Hanger_{sx:.2f}", (dx + sx, 0.0, (dz + dh * 0.5 + beam_bot_z) * 0.5), (0.14, 0.18, max(0.2, beam_bot_z - (dz + dh * 0.5) + 0.15)), mat_steel_dark))

        # Outer bezel box + recessed inner dark display screen
        dark_objs.append(add_box(f"{dname}_Case", (dx, 0.0, dz), (dw, dd, dh), mat_steel_dark))
        # Subtle protruding top/bottom/side frame lip
        steel_objs.append(add_box(f"{dname}_FrameTop", (dx, 0.0, dz + dh * 0.5 + 0.03), (dw + 0.10, dd + 0.06, 0.08), mat_steel))
        steel_objs.append(add_box(f"{dname}_FrameBot", (dx, 0.0, dz - dh * 0.5 - 0.03), (dw + 0.10, dd + 0.06, 0.08), mat_steel))

        # 3D Glowing Seven-Segment Digits on BOTH front (-Y) and back (+Y)
        digit_h = dh * 0.62
        digit_w = digit_h * 0.48
        seg_t = digit_h * 0.12
        for side_sign in (-1.0, 1.0):
            face_y = side_sign * (dd * 0.5)
            if text == "0:00":
                offsets = [(-1.32, '0'), (-0.52, ':'), (0.28, '0'), (1.28, '0')]
            else:
                offsets = [(-0.56, '0'), (0.56, '0')]
            for idx, (ox, ch) in enumerate(offsets):
                # Capture created led meshes right after creation
                before = set(bpy.context.scene.objects)
                add_seven_segment_char(f"{dname}_{side_sign:+.0f}_{idx}", dx + ox, face_y, dz, digit_w, digit_h, seg_t, ch, mat_led_yellow, normal_sign=side_sign)
                after = set(bpy.context.scene.objects)
                led_objs.extend(list(after - before))

    # 4. Top Center Framed Sponsor Signboard (proud of front & back truss chords so truss struts never clip it)
    sign_w, sign_h, sign_d = 4.60, 1.55, 1.06
    sign_z = 7.45
    dark_objs.append(add_box("SponsorFrame", (0.0, 0.0, sign_z), (sign_w + 0.24, sign_d, sign_h + 0.20), mat_steel_dark))
    panel_objs.append(add_box("SponsorFace", (0.0, 0.0, sign_z), (sign_w, sign_d + 0.06, sign_h), mat_panel_light))

    # 5. 3 Top Signal Light Housings atop the Center Truss
    for idx, lx in enumerate([-1.35, 0.0, 1.35]):
        dark_objs.append(add_box(f"SignalPod_{idx}", (lx, 0.0, 8.72), (0.86, 0.72, 0.72), mat_steel_dark))
        dark_objs.append(add_box(f"SignalStand_{idx}", (lx, 0.0, 8.30), (0.24, 0.24, 0.24), mat_steel_dark))
        # Colored signal square faces front & back
        sig_mat = mat_sig_red if idx == 2 else mat_sig_green
        sig_list = sig_red_objs if idx == 2 else sig_green_objs
        sig_list.append(add_box(f"SignalLensF_{idx}", (lx, -0.37, 8.72), (0.58, 0.05, 0.46), sig_mat))
        sig_list.append(add_box(f"SignalLensB_{idx}", (lx,  0.37, 8.72), (0.58, 0.05, 0.46), sig_mat))

    # 6. 2 Corner Vertical Flagpoles with Flags
    for f_idx, fx in enumerate([-7.8, 7.8]):
        steel_objs.append(add_strut(f"Flagpole_{f_idx}", (fx, 0.0, beam_top_z), (fx, 0.0, 11.45), 0.09, mat_steel))
        dark_objs.append(add_box(f"FlagFinial_{f_idx}", (fx, 0.0, 11.50), (0.14, 0.14, 0.12), mat_steel_dark))
        flag_objs.append(add_box(f"FlagCloth_{f_idx}", (fx + 0.72, 0.0, 10.42), (1.35, 0.06, 1.85), mat_flag))

    # Join by material into clean low-poly submeshes for optimal Babylon rendering & instancing
    join_by_material(steel_objs, "Gantry_Steel")
    join_by_material(dark_objs, "Gantry_DarkSteel")
    join_by_material(concrete_objs, "Gantry_Concrete")
    join_by_material(panel_objs, "Gantry_Panel")
    join_by_material(flag_objs, "Gantry_Flags")
    join_by_material(led_objs, "Gantry_LEDs")
    join_by_material(sig_green_objs, "Gantry_SigGreen")
    join_by_material(sig_red_objs, "Gantry_SigRed")

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "start_gantry.glb")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported Start Gantry GLB to {out_path} (size: {os.path.getsize(out_path)} bytes)")

if __name__ == "__main__":
    build_start_gantry()
