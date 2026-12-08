import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(
    name,
    base_color,
    metallic=0.0,
    roughness=0.5,
    clearcoat=0.0,
    clearcoat_roughness=0.1,
    emission=(0.0, 0.0, 0.0),
    emission_strength=0.0,
    alpha=1.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Clearcoat" in bsdf.inputs:
        bsdf.inputs["Clearcoat"].default_value = clearcoat
    if "Clearcoat Roughness" in bsdf.inputs:
        bsdf.inputs["Clearcoat Roughness"].default_value = clearcoat_roughness
    if "Emission" in bsdf.inputs:
        bsdf.inputs["Emission"].default_value = (*emission, 1.0)
    if "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = 'BLEND'
    return mat


def create_empty(name, location=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = 'PLAIN_AXES'
    empty.empty_display_size = 0.12
    empty.location = location
    bpy.context.collection.objects.link(empty)
    if parent:
        empty.parent = parent
    return empty


def link_mesh(name, bm, mat=None, parent=None, location=(0, 0, 0)):
    """Link a flat-shaded low-poly mesh with crisp faceted normals."""
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = False
    mesh.use_auto_smooth = False
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    if mat:
        if isinstance(mat, list):
            for m in mat:
                obj.data.materials.append(m)
        else:
            obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def create_materials():
    mats = {}
    mats["paint"] = make_material(
        "CarPaint_Crimson",
        base_color=(0.24, 0.018, 0.016),
        metallic=0.52,
        roughness=0.28,
        clearcoat=0.75,
        clearcoat_roughness=0.08,
    )
    mats["stripe"] = make_material(
        "RacingStripe_SatinBlack",
        base_color=(0.012, 0.013, 0.017),
        metallic=0.10,
        roughness=0.44,
        clearcoat=0.22,
        clearcoat_roughness=0.30,
    )
    mats["chrome"] = make_material(
        "Chrome_Mirror",
        base_color=(0.92, 0.94, 0.96),
        metallic=1.0,
        roughness=0.08,
    )
    mats["trim_dark"] = make_material(
        "Trim_DarkAnodized",
        base_color=(0.022, 0.024, 0.028),
        metallic=0.42,
        roughness=0.48,
    )
    mats["chassis"] = make_material(
        "Chassis_Steel",
        base_color=(0.065, 0.068, 0.074),
        metallic=0.72,
        roughness=0.48,
    )
    mats["rubber"] = make_material(
        "Tire_Rubber",
        base_color=(0.018, 0.019, 0.022),
        metallic=0.02,
        roughness=0.80,
    )
    mats["glass"] = make_material(
        "Cabin_Glass",
        base_color=(0.012, 0.016, 0.025),
        metallic=0.24,
        roughness=0.04,
        clearcoat=0.90,
        clearcoat_roughness=0.04,
        alpha=0.84,
    )
    mats["interior"] = make_material(
        "Interior_Vinyl",
        base_color=(0.048, 0.048, 0.052),
        metallic=0.06,
        roughness=0.66,
    )
    mats["wood_wheel"] = make_material(
        "Steering_Walnut",
        base_color=(0.25, 0.10, 0.035),
        metallic=0.05,
        roughness=0.34,
        clearcoat=0.65,
    )
    mats["hemi_orange"] = make_material(
        "Engine_HemiOrange",
        base_color=(0.72, 0.12, 0.02),
        metallic=0.32,
        roughness=0.38,
    )
    mats["cast_alu"] = make_material(
        "Engine_CastAluminum",
        base_color=(0.58, 0.60, 0.63),
        metallic=0.86,
        roughness=0.34,
    )
    mats["exhaust_steel"] = make_material(
        "Exhaust_HeatSteel",
        base_color=(0.54, 0.47, 0.40),
        metallic=0.90,
        roughness=0.30,
    )
    mats["brake_rotor"] = make_material(
        "Brake_RotorSteel",
        base_color=(0.64, 0.65, 0.68),
        metallic=0.92,
        roughness=0.28,
    )
    mats["caliper_red"] = make_material(
        "Brake_CaliperRed",
        base_color=(0.68, 0.04, 0.03),
        metallic=0.38,
        roughness=0.34,
    )
    mats["coil_blue"] = make_material(
        "Suspension_Spring",
        base_color=(0.15, 0.28, 0.48),
        metallic=0.45,
        roughness=0.34,
    )
    mats["headlight_lamp"] = make_material(
        "Lamp_Headlight",
        base_color=(0.90, 0.92, 0.95),
        metallic=0.20,
        roughness=0.10,
        emission=(1.0, 0.95, 0.86),
        emission_strength=1.2,
    )
    mats["taillight_lamp"] = make_material(
        "Lamp_Taillight",
        base_color=(0.38, 0.015, 0.012),
        metallic=0.05,
        roughness=0.16,
        emission=(1.0, 0.14, 0.06),
        emission_strength=2.8,
    )
    mats["tail_matte_black"] = make_material(
        "TailPanel_MatteBlack",
        base_color=(0.012, 0.013, 0.016),
        metallic=0.16,
        roughness=0.76,
    )
    mats["tail_smoked_lens"] = make_material(
        "TailLens_DarkCore",
        base_color=(0.006, 0.007, 0.010),
        metallic=0.14,
        roughness=0.20,
        clearcoat=0.80,
        clearcoat_roughness=0.10,
    )
    mats["amber_lamp"] = make_material(
        "Lamp_AmberMarker",
        base_color=(0.82, 0.32, 0.015),
        metallic=0.12,
        roughness=0.20,
        emission=(1.0, 0.42, 0.02),
        emission_strength=0.8,
    )
    mats["rear_marker"] = make_material(
        "Lamp_RearMarker",
        base_color=(0.68, 0.03, 0.02),
        metallic=0.12,
        roughness=0.20,
        emission=(1.0, 0.10, 0.04),
        emission_strength=0.8,
    )
    return mats


# ---------------------------------------------------------------------------
# Authentic 1970 Dodge Challenger R/T Proportions (Low-Poly Faceted Widebody)
# Car faces -Y (nose = -2.42, tail = +2.44). +Z = Up. +X = Driver Left.
# ---------------------------------------------------------------------------
WHEEL_FRONT_Y = -1.42
WHEEL_REAR_Y = 1.38
WHEEL_RADIUS = 0.345
WHEEL_TRACK_FRONT = 0.945
WHEEL_TRACK_REAR = 0.985
ARCH_RADIUS_F = 0.415
ARCH_RADIUS_R = 0.435

# Angular 5-segment low-poly arch angles (degrees) from front-bottom to rear-bottom
ARCH_DEGS = (-18.0, 22.0, 64.0, 116.0, 158.0, 198.0)


def smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def body_profile_at_y(y):
    """Sculpted Challenger R/T cross-section parameters with crisp muscle-car waist & haunches."""
    nose_taper = 1.0 - 0.068 * (1.0 - smoothstep(-2.42, -1.72, y))
    tail_taper = 1.0 - 0.062 * smoothstep(1.80, 2.44, y)

    front_flare = 0.088 * math.exp(-((y + 1.42) ** 2) / 0.28)
    rear_flare = 0.145 * math.exp(-((y - 1.38) ** 2) / 0.44)
    door_pinch = -0.025 * math.exp(-((y - 0.02) ** 2) / 0.30)

    hw_belt = (0.945 + front_flare + rear_flare + door_pinch) * nose_taper * tail_taper
    hw_waist = hw_belt + 0.032
    hw_sill = hw_belt - 0.075
    hw_crown = hw_belt - 0.112

    if y < -1.84:
        z_sill = 0.215 + 0.135 * (1.0 - smoothstep(-2.40, -1.84, y))
    elif y > 1.82:
        z_sill = 0.215 + 0.175 * smoothstep(1.82, 2.42, y)
    else:
        z_sill = 0.215

    rear_hip_lift = 0.095 * smoothstep(0.25, 1.32, y) - 0.028 * smoothstep(1.86, 2.44, y)
    nose_drop = -0.094 * (1.0 - smoothstep(-2.42, -1.42, y))

    z_belt = 0.850 + rear_hip_lift + nose_drop
    z_waist = 0.545 + 0.048 * smoothstep(0.3, 1.5, y) - 0.055 * (1.0 - smoothstep(-2.42, -1.55, y))
    z_crown_edge = z_belt + 0.042
    if y < -0.56:
        z_crown_center = z_crown_edge + 0.026 * smoothstep(-2.40, -0.80, y)
    else:
        z_crown_center = z_crown_edge + 0.018

    return {
        "hw_sill": hw_sill,
        "hw_waist": hw_waist,
        "hw_belt": hw_belt,
        "hw_crown": hw_crown,
        "z_sill": z_sill,
        "z_waist": z_waist,
        "z_belt": z_belt,
        "z_crown_edge": z_crown_edge,
        "z_crown_center": z_crown_center,
    }


def arch_points(yc, r_arch, z_center):
    pts = []
    for deg in ARCH_DEGS:
        ang = math.radians(deg)
        yy = yc - r_arch * math.cos(ang)
        zz = max(0.215, z_center + r_arch * math.sin(ang))
        pts.append((yy, zz))
    return pts


def build_body_and_panels(mats, root):
    body_group = create_empty("BodyShell", (0, 0, 0), root)
    bm = bmesh.new()

    front_arch = arch_points(WHEEL_FRONT_Y, ARCH_RADIUS_F, 0.345)
    rear_arch = arch_points(WHEEL_REAR_Y, ARCH_RADIUS_R, 0.355)

    # Sparse, crisp low-poly longitudinal stations
    front_stations = [
        (-2.42, None),
        (-2.12, None),
        *[(yy, zz) for yy, zz in front_arch],
        (-0.80, None),
        (-0.552, None),
    ]
    rocker_stations = [-0.552, -0.18, 0.18, 0.552]
    rear_stations = [
        (0.552, None),
        (0.78, None),
        *[(yy, zz) for yy, zz in rear_arch],
        (2.12, None),
        (2.44, None),
    ]

    def build_side_section(stations, sign, rocker_only=False):
        grid = []
        for item in stations:
            if rocker_only:
                y, arch_z = item, None
            else:
                y, arch_z = item
            p = body_profile_at_y(y)
            if rocker_only:
                pts = [
                    Vector((sign * (p["hw_sill"] - 0.14), y, 0.21)),
                    Vector((sign * p["hw_sill"], y, 0.215)),
                    Vector((sign * (p["hw_sill"] + 0.028), y, 0.295)),
                    Vector((sign * (p["hw_sill"] - 0.06), y, 0.310)),
                ]
            else:
                z_low = max(p["z_sill"], arch_z) if arch_z is not None else p["z_sill"]
                z_mid = min(p["z_belt"] - 0.08, max(z_low + 0.04, p["z_waist"]))
                hw_low = p["hw_waist"] - 0.015 if arch_z is not None else p["hw_sill"]
                inner_lip = hw_low - 0.090
                pts = [
                    Vector((sign * inner_lip, y, z_low - 0.008)),
                    Vector((sign * hw_low, y, z_low)),
                    Vector((sign * p["hw_waist"], y, z_mid)),
                    Vector((sign * p["hw_belt"], y, p["z_belt"])),
                    Vector((sign * p["hw_crown"], y, p["z_crown_edge"])),
                    Vector((sign * 0.625, y, p["z_crown_center"] - 0.002)),
                ]
            grid.append([bm.verts.new(pt) for pt in pts])

        for i in range(len(grid) - 1):
            for j in range(len(grid[i]) - 1):
                v1, v2 = grid[i][j], grid[i][j + 1]
                v3, v4 = grid[i + 1][j + 1], grid[i + 1][j]
                bm.faces.new((v1, v2, v3, v4) if sign > 0 else (v4, v3, v2, v1))

    for sign in (1.0, -1.0):
        build_side_section(front_stations, sign, rocker_only=False)
        build_side_section(rocker_stations, sign, rocker_only=True)
        build_side_section(rear_stations, sign, rocker_only=False)

    # Center Nose Header + Cowl + Trunk Decklid (Twin Racing Stripes)
    def build_center_deck(y_list, include_bulge=False):
        x_cols = [-0.625, -0.31, -0.27, -0.05, 0.05, 0.27, 0.31, 0.625]
        grid = []
        for y in y_list:
            p = body_profile_at_y(y)
            vrow = []
            for x in x_cols:
                t = abs(x) / 0.625
                z = p["z_crown_center"] * (1.0 - t * t * 0.22) + p["z_crown_edge"] * (t * t * 0.22)
                if include_bulge and abs(x) < 0.31 and y >= -2.35:
                    z += 0.012 * (1.0 - abs(x) / 0.31) * smoothstep(-2.36, -2.05, y)
                if y > 2.34:
                    z -= 0.020 * ((y - 2.34) / 0.10)
                vrow.append(bm.verts.new(Vector((x, y, z))))
            grid.append(vrow)
        for i in range(len(grid) - 1):
            for j in range(len(x_cols) - 1):
                f = bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
                f.material_index = 1 if j in (2, 4) else 0

    build_center_deck([-2.42, -2.23], include_bulge=True)

    # Angular faceted nose brow wrapping cleanly down onto top of grille bezel (z=0.662)
    p_n = body_profile_at_y(-2.42)
    nose_x = [-p_n["hw_belt"], -p_n["hw_crown"], -0.625, -0.31, -0.27, -0.05, 0.05, 0.27, 0.31, 0.625, p_n["hw_crown"], p_n["hw_belt"]]
    brow_rows = []
    for row_idx, (by, bz_drop, bx_in) in enumerate([(-2.42, 0.0, 1.0), (-2.435, -0.055, 0.992), (-2.392, -0.115, 0.975)]):
        row = []
        for x in nose_x:
            if abs(x) <= 0.625:
                tc = abs(x) / 0.625
                z_base = p_n["z_crown_center"] * (1.0 - tc * tc * 0.22) + p_n["z_crown_edge"] * (tc * tc * 0.22)
            elif abs(x) <= p_n["hw_crown"]:
                z_base = p_n["z_crown_edge"]
            else:
                z_base = p_n["z_belt"]
            xx = x if abs(x) >= p_n["hw_crown"] else x * bx_in
            zz = 0.662 if (row_idx == 2 and abs(x) <= 0.802) else (z_base + bz_drop)
            row.append(bm.verts.new(Vector((xx, by, zz))))
        brow_rows.append(row)
    for i in range(len(brow_rows) - 1):
        for j in range(len(nose_x) - 1):
            f = bm.faces.new((brow_rows[i][j], brow_rows[i + 1][j], brow_rows[i + 1][j + 1], brow_rows[i][j + 1]))
            f.material_index = 1 if j in (4, 6) else 0

    # Front fender cheeks bridging body side to grille bezel
    for sign in (1.0, -1.0):
        ch_up = [
            bm.verts.new(Vector((sign * p_n["hw_belt"], -2.42, p_n["z_belt"]))),
            bm.verts.new(Vector((sign * p_n["hw_waist"], -2.42, p_n["z_waist"]))),
            bm.verts.new(Vector((sign * 0.804, -2.390, 0.445))),
            bm.verts.new(Vector((sign * 0.800, -2.390, 0.662))),
            bm.verts.new(Vector((sign * p_n["hw_belt"], -2.392, p_n["z_belt"] - 0.115))),
        ]
        f_cu = bm.faces.new(ch_up if sign > 0 else list(reversed(ch_up)))
        f_cu.material_index = 0

        ch_lo = [
            bm.verts.new(Vector((sign * p_n["hw_waist"], -2.42, p_n["z_waist"]))),
            bm.verts.new(Vector((sign * p_n["hw_sill"], -2.42, p_n["z_sill"]))),
            bm.verts.new(Vector((sign * 0.780, -2.350, 0.350))),
            bm.verts.new(Vector((sign * 0.804, -2.388, 0.445))),
        ]
        f_cl = bm.faces.new(ch_lo if sign > 0 else list(reversed(ch_lo)))
        f_cl.material_index = 0

    # Lower front valance pan behind front bumper
    val_x = [-0.78, 0.0, 0.78]
    val_top = [bm.verts.new(Vector((x, -2.37, 0.445))) for x in val_x]
    val_bot = [bm.verts.new(Vector((x * 0.90, -2.26, 0.305))) for x in val_x]
    for j in range(len(val_x) - 1):
        f = bm.faces.new((val_top[j], val_bot[j], val_bot[j + 1], val_top[j + 1]))
        f.material_index = 0

    # Cowl + Rear Trunk Decklid
    build_center_deck([-0.58, -0.44])
    build_center_deck([1.58, 1.92, 2.24, 2.44])

    # Rear tail panel + flush side tail cheeks bridging outer quarter panels to tail bezel
    p_tail = body_profile_at_y(2.44)
    tail_top_x = [-p_tail["hw_crown"], -0.625, 0.625, p_tail["hw_crown"]]
    tail_mid_x = [-p_tail["hw_waist"], -0.635, 0.635, p_tail["hw_waist"]]
    tail_bot_x = [-p_tail["hw_sill"], -0.600, 0.600, p_tail["hw_sill"]]
    tail_v_top = [bm.verts.new(Vector((x, 2.44, p_tail["z_crown_edge"] - 0.002))) for x in tail_top_x]
    tail_v_mid = [bm.verts.new(Vector((x, 2.44, p_tail["z_waist"]))) for x in tail_mid_x]
    tail_v_bot = [bm.verts.new(Vector((x, 2.44, p_tail["z_sill"]))) for x in tail_bot_x]
    for j in range(len(tail_top_x) - 1):
        f1 = bm.faces.new((tail_v_top[j], tail_v_mid[j], tail_v_mid[j + 1], tail_v_top[j + 1]))
        f1.material_index = 2
        f2 = bm.faces.new((tail_v_mid[j], tail_v_bot[j], tail_v_bot[j + 1], tail_v_mid[j + 1]))
        f2.material_index = 0
    for sign in (1.0, -1.0):
        tc_up = [
            bm.verts.new(Vector((sign * p_tail["hw_crown"], 2.44, p_tail["z_crown_edge"] - 0.002))),
            bm.verts.new(Vector((sign * p_tail["hw_belt"], 2.44, p_tail["z_belt"]))),
            bm.verts.new(Vector((sign * p_tail["hw_waist"], 2.44, p_tail["z_waist"]))),
        ]
        f_tu = bm.faces.new(tc_up if sign < 0 else list(reversed(tc_up)))
        f_tu.material_index = 0

    # Door jamb flanges
    for sign in (1.0, -1.0):
        for jy, joff in [(-0.552, -0.008), (0.552, 0.008)]:
            pj = body_profile_at_y(jy)
            jf = [
                bm.verts.new(Vector((sign * (pj["hw_sill"] + 0.005), jy, 0.30))),
                bm.verts.new(Vector((sign * (pj["hw_belt"] - 0.008), jy, pj["z_belt"]))),
                bm.verts.new(Vector((sign * (pj["hw_belt"] - 0.085), jy + joff, pj["z_belt"] - 0.01))),
                bm.verts.new(Vector((sign * (pj["hw_sill"] - 0.075), jy + joff, 0.30))),
            ]
            f_j = bm.faces.new(jf if (sign * jy) > 0 else list(reversed(jf)))
            f_j.material_index = 2

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    link_mesh(
        "CarBody_Main",
        bm,
        [mats["paint"], mats["stripe"], mats["trim_dark"]],
        parent=body_group,
    )

    # -----------------------------------------------------------------------
    # Articulated Low-Poly Doors (Door_FL_Pivot & Door_FR_Pivot)
    # -----------------------------------------------------------------------
    door_y = [-0.550, -0.18, 0.18, 0.550]
    for side_name, sign in [("Door_FL", 1.0), ("Door_FR", -1.0)]:
        hinge = Vector((sign * 0.895, -0.548, 0.56))
        door_pivot = create_empty(side_name + "_Pivot", hinge, body_group)

        dbm = bmesh.new()
        dgrid = []
        for y in door_y:
            p = body_profile_at_y(y)
            z_mid = min(p["z_belt"] - 0.08, max(0.34, p["z_waist"]))
            pts = [
                Vector((sign * (p["hw_sill"] + 0.028), y, 0.296)) - hinge,
                Vector((sign * p["hw_waist"], y, z_mid)) - hinge,
                Vector((sign * p["hw_belt"], y, p["z_belt"])) - hinge,
                Vector((sign * p["hw_crown"], y, p["z_crown_edge"])) - hinge,
                Vector((sign * (p["hw_belt"] - 0.085), y, p["z_belt"] - 0.01)) - hinge,
                Vector((sign * (p["hw_sill"] - 0.065), y, 0.306)) - hinge,
            ]
            dgrid.append([dbm.verts.new(pt) for pt in pts])

        for i in range(len(dgrid) - 1):
            for j in range(len(dgrid[i]) - 1):
                v1, v2 = dgrid[i][j], dgrid[i][j + 1]
                v3, v4 = dgrid[i + 1][j + 1], dgrid[i + 1][j]
                f = dbm.faces.new((v1, v2, v3, v4) if sign > 0 else (v4, v3, v2, v1))
                f.material_index = 1 if j >= 4 else 0

        for end_idx, flip in [(0, sign < 0), (-1, sign > 0)]:
            row = dgrid[end_idx]
            f = dbm.faces.new(row if flip else list(reversed(row)))
            f.material_index = 1

        bmesh.ops.recalc_face_normals(dbm, faces=dbm.faces)
        link_mesh(side_name + "_Panel", dbm, [mats["paint"], mats["interior"]], parent=door_pivot)

        # Crisp low-poly paddle handle
        hbm = bmesh.new()
        bmesh.ops.create_cube(hbm, size=1.0)
        bmesh.ops.scale(hbm, vec=(0.024, 0.14, 0.036), verts=hbm.verts)
        hp = body_profile_at_y(0.38)
        hloc = Vector((sign * (hp["hw_belt"] + 0.004), 0.38, hp["z_belt"] - 0.075)) - hinge
        link_mesh(side_name + "_Handle", hbm, mats["chrome"], parent=door_pivot, location=hloc)

        # Flat door glass
        gbm = bmesh.new()
        win_pts = [
            Vector((sign * 0.785, -0.49, 0.875)) - hinge,
            Vector((sign * 0.790, 0.44, 0.885)) - hinge,
            Vector((sign * 0.640, 0.44, 1.216)) - hinge,
            Vector((sign * 0.642, -0.04, 1.212)) - hinge,
        ]
        gv = [gbm.verts.new(pt) for pt in win_pts]
        gbm.faces.new(gv if sign > 0 else list(reversed(gv)))
        bmesh.ops.recalc_face_normals(gbm, faces=gbm.faces)
        link_mesh(side_name + "_Glass", gbm, mats["glass"], parent=door_pivot)

        # Low-poly angular racing mirror on both doors
        mbm = bmesh.new()
        m_cap = bmesh.ops.create_cone(mbm, cap_ends=True, segments=6, radius1=0.048, radius2=0.018, depth=0.145)
        bmesh.ops.rotate(mbm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-90), 3, 'X'), verts=m_cap["verts"])
        bmesh.ops.scale(mbm, vec=(1.15, 1.0, 0.78), verts=m_cap["verts"])
        mloc = Vector((sign * 0.925, -0.35, 0.942)) - hinge
        link_mesh(side_name + "_Mirror", mbm, mats["paint"], parent=door_pivot, location=mloc)
        sbm = bmesh.new()
        bmesh.ops.create_cube(sbm, size=1.0)
        bmesh.ops.scale(sbm, vec=(0.024, 0.055, 0.058), verts=sbm.verts)
        sloc = Vector((sign * 0.892, -0.35, 0.895)) - hinge
        link_mesh(side_name + "_MirrorStem", sbm, mats["paint"], parent=door_pivot, location=sloc)

    # -----------------------------------------------------------------------
    # Articulated Low-Poly Hood + Integrated Cowl Scoop + Front Air Intake
    # -----------------------------------------------------------------------
    hood_hinge = Vector((0.0, -0.575, 0.922))
    hood_pivot = create_empty("HoodPivot", hood_hinge, body_group)

    h_x = [-0.623, -0.32, -0.27, -0.05, 0.05, 0.27, 0.32, 0.623]
    hbm = bmesh.new()

    def get_base_z(x, y):
        p = body_profile_at_y(y)
        t = abs(x) / 0.625
        return p["z_crown_center"] * (1.0 - t * t * 0.22) + p["z_crown_edge"] * (t * t * 0.22)

    def get_scoop_delta_z(x, y):
        if abs(x) > 0.32:
            return 0.0
        if abs(x) <= 0.27:
            lateral_env = 1.0
        else:
            lateral_env = (0.32 - abs(x)) / (0.32 - 0.27)

        if y < -1.96:
            return 0.0
        elif y <= -1.20:
            long_env = 0.052
        elif y <= -0.85:
            t = (y - (-1.20)) / (-0.85 - (-1.20))
            long_env = 0.052 * (1.0 - t) + 0.024 * t
        else:
            t = (y - (-0.85)) / (-0.575 - (-0.85))
            long_env = 0.024 * (1.0 - t)

        return long_env * lateral_env

    # 1. Front flat hood section: from y = -2.25 to y = -1.98
    f_y = [-2.25, -1.98]
    f_grid = []
    for y in f_y:
        row = []
        for x in h_x:
            z = get_base_z(x, y)
            row.append(hbm.verts.new(Vector((x, y, z)) - hood_hinge))
        f_grid.append(row)

    for j in range(len(h_x) - 1):
        f = hbm.faces.new((f_grid[0][j], f_grid[1][j], f_grid[1][j + 1], f_grid[0][j + 1]))
        f.material_index = 1 if j in (2, 4) else 0

    # 2. Main hood & scoop roof from y = -1.96 to y = -0.575
    main_y = [-1.96, -1.60, -1.22, -0.85, -0.575]
    main_grid = []
    for y in main_y:
        row = []
        for x in h_x:
            z = get_base_z(x, y) + get_scoop_delta_z(x, y)
            row.append(hbm.verts.new(Vector((x, y, z)) - hood_hinge))
        main_grid.append(row)

    # Connect outer hood flanks between f_grid[1] and main_grid[0]
    # Left flank (j=0, x in [-0.623, -0.32]):
    f_left = hbm.faces.new((f_grid[1][0], main_grid[0][0], main_grid[0][1], f_grid[1][1]))
    f_left.material_index = 0
    # Right flank (j=6, x in [0.32, 0.623]):
    f_right = hbm.faces.new((f_grid[1][6], main_grid[0][6], main_grid[0][7], f_grid[1][7]))
    f_right.material_index = 0

    # Faces across main_grid
    for i in range(len(main_grid) - 1):
        for j in range(len(h_x) - 1):
            f = hbm.faces.new((main_grid[i][j], main_grid[i + 1][j], main_grid[i + 1][j + 1], main_grid[i][j + 1]))
            f.material_index = 1 if j in (2, 4) else 0

    # 3. Front Intake Opening / Mouth at y = -1.96
    mouth_x = [-0.27, -0.05, 0.05, 0.27]
    low_verts = []
    for x in mouth_x:
        z_base = get_base_z(x, -1.96)
        low_verts.append(hbm.verts.new(Vector((x, -1.96, z_base)) - hood_hinge))

    for idx in range(3):
        j = idx + 2
        f_lip = hbm.faces.new((f_grid[1][j], low_verts[idx], low_verts[idx + 1], f_grid[1][j + 1]))
        f_lip.material_index = 1 if j in (2, 4) else 0

    up_verts = [main_grid[0][2], main_grid[0][3], main_grid[0][4], main_grid[0][5]]

    # Recessed dark cavity at y = -1.90 (depth 6 cm inside scoop):
    cav_low = []
    cav_high = []
    for x in mouth_x:
        z_b = get_base_z(x, -1.90)
        cav_low.append(hbm.verts.new(Vector((x * 0.94, -1.90, z_b + 0.008)) - hood_hinge))
        cav_high.append(hbm.verts.new(Vector((x * 0.94, -1.90, z_b + 0.044)) - hood_hinge))

    for idx in range(3):
        f_floor = hbm.faces.new((low_verts[idx], cav_low[idx], cav_low[idx + 1], low_verts[idx + 1]))
        f_floor.material_index = 2
        f_ceil = hbm.faces.new((cav_high[idx], up_verts[idx], up_verts[idx + 1], cav_high[idx + 1]))
        f_ceil.material_index = 2
        f_back = hbm.faces.new((cav_low[idx], cav_high[idx], cav_high[idx + 1], cav_low[idx + 1]))
        f_back.material_index = 2

    # Cavity side walls
    f_cwall_l = hbm.faces.new((low_verts[0], up_verts[0], cav_high[0], cav_low[0]))
    f_cwall_l.material_index = 2
    f_cwall_r = hbm.faces.new((cav_low[3], cav_high[3], up_verts[3], low_verts[3]))
    f_cwall_r.material_index = 2

    # Outer scoop mouth side chamfers
    f_wall_l = hbm.faces.new((main_grid[0][1], main_grid[0][2], low_verts[0]))
    f_wall_l.material_index = 0
    f_bridge_l = hbm.faces.new((f_grid[1][1], main_grid[0][1], low_verts[0], f_grid[1][2]))
    f_bridge_l.material_index = 0

    f_wall_r = hbm.faces.new((main_grid[0][6], low_verts[3], main_grid[0][5]))
    f_wall_r.material_index = 0
    f_bridge_r = hbm.faces.new((f_grid[1][5], low_verts[3], main_grid[0][6], f_grid[1][6]))
    f_bridge_r.material_index = 0

    bmesh.ops.recalc_face_normals(hbm, faces=hbm.faces)
    hood_mesh = link_mesh("Hood_Panel", hbm, [mats["paint"], mats["stripe"], mats["trim_dark"]], parent=hood_pivot)
    sol = hood_mesh.modifiers.new(name="Solidify", type='SOLIDIFY')
    sol.thickness = 0.012
    sol.offset = -1.0

    # Cowl vents
    cv_bm = bmesh.new()
    for cx in (-0.32, 0.32):
        res = bmesh.ops.create_cube(cv_bm, size=1.0)
        bmesh.ops.scale(cv_bm, vec=(0.44, 0.08, 0.012), verts=res["verts"])
        bmesh.ops.translate(cv_bm, vec=(cx, -0.52, 0.916), verts=res["verts"])
    link_mesh("Cowl_WiperVents", cv_bm, mats["trim_dark"], parent=body_group)

    # -----------------------------------------------------------------------
    # Low-Poly Fastback Roof, Sail C-Pillars, Glass & Faceted Chrome Trim
    # -----------------------------------------------------------------------
    rbm = bmesh.new()
    roof_stations = [
        (-0.04, 0.642, 1.268),
        (0.32, 0.640, 1.284),
        (0.68, 0.642, 1.266),
        (1.12, 0.715, 1.115),
        (1.58, 0.780, 0.942),
    ]
    r_x_fracs = [-1.0, -0.88, -0.62, -0.4205, -0.078, 0.078, 0.4205, 0.62, 0.88, 1.0]
    rgrid = []
    for y, hw, ztop in roof_stations:
        row = []
        for xf in r_x_fracs:
            x = xf * hw
            z = ztop - 0.036 * (xf * xf)
            if abs(xf) > 0.94:
                z -= 0.020
            row.append(rbm.verts.new(Vector((x, y, z))))
        rgrid.append(row)

    for i in range(len(rgrid) - 1):
        for j in range(len(r_x_fracs) - 1):
            is_rear_glass = (i >= 2 and 2 <= j <= 6)
            if is_rear_glass:
                continue
            f = rbm.faces.new((rgrid[i][j], rgrid[i + 1][j], rgrid[i + 1][j + 1], rgrid[i][j + 1]))
            f.material_index = 1 if (i < 2 and j in (3, 5)) else 0

    for sign in (1.0, -1.0):
        p_cowl = Vector((sign * 0.79, -0.53, 0.885))
        p_cowl_in = Vector((sign * 0.735, -0.525, 0.892))
        v_top_in = rgrid[0][1] if sign < 0 else rgrid[0][-2]
        v_top = rgrid[0][0] if sign < 0 else rgrid[0][-1]
        v_cowl = rbm.verts.new(p_cowl)
        v_cowl_in = rbm.verts.new(p_cowl_in)
        f = rbm.faces.new((v_cowl, v_cowl_in, v_top_in, v_top) if sign > 0 else (v_top, v_top_in, v_cowl_in, v_cowl))
        f.material_index = 0

    bmesh.ops.recalc_face_normals(rbm, faces=rbm.faces)
    roof_obj = link_mesh("Roof_And_Pillars", rbm, [mats["paint"], mats["stripe"]], parent=body_group)
    sol_r = roof_obj.modifiers.new(name="Solidify", type='SOLIDIFY')
    sol_r.thickness = 0.022
    sol_r.offset = -1.0

    # Flat-faceted Windshield + Rear Glass + Quarter Glass
    wg_bm = bmesh.new()
    ws = [
        wg_bm.verts.new(Vector((-0.735, -0.525, 0.892))),
        wg_bm.verts.new(Vector((0.735, -0.525, 0.892))),
        wg_bm.verts.new(Vector((0.565, -0.040, 1.240))),
        wg_bm.verts.new(Vector((-0.565, -0.040, 1.240))),
    ]
    wg_bm.faces.new(ws)

    rg = [
        wg_bm.verts.new(Vector((-0.41, 0.68, 1.250))),
        wg_bm.verts.new(Vector((0.41, 0.68, 1.250))),
        wg_bm.verts.new(Vector((0.45, 1.12, 1.098))),
        wg_bm.verts.new(Vector((-0.45, 1.12, 1.098))),
    ]
    wg_bm.faces.new(rg)
    rg2 = [
        wg_bm.verts.new(Vector((-0.45, 1.12, 1.098))),
        wg_bm.verts.new(Vector((0.45, 1.12, 1.098))),
        wg_bm.verts.new(Vector((0.49, 1.58, 0.925))),
        wg_bm.verts.new(Vector((-0.49, 1.58, 0.925))),
    ]
    wg_bm.faces.new(rg2)

    for sign in (1.0, -1.0):
        qg = [
            wg_bm.verts.new(Vector((sign * 0.790, 0.44, 0.885))),
            wg_bm.verts.new(Vector((sign * 0.785, 0.95, 0.922))),
            wg_bm.verts.new(Vector((sign * 0.715, 0.94, 1.115))),
            wg_bm.verts.new(Vector((sign * 0.642, 0.68, 1.210))),
            wg_bm.verts.new(Vector((sign * 0.640, 0.44, 1.216))),
        ]
        wg_bm.faces.new(qg if sign > 0 else list(reversed(qg)))
    bmesh.ops.recalc_face_normals(wg_bm, faces=wg_bm.faces)
    link_mesh("Windshield_And_Glass", wg_bm, mats["glass"], parent=body_group)

    # Low-poly 4-sided chrome window surround strips
    def add_trim_tube(name, points, radius=0.012):
        tbm = bmesh.new()
        segs = 4
        for idx in range(len(points) - 1):
            p0 = Vector(points[idx])
            p1 = Vector(points[idx + 1])
            seg = p1 - p0
            if seg.length < 1e-5:
                continue
            quat = seg.normalized().to_track_quat('Z', 'Y')
            r0 = [
                tbm.verts.new(
                    p0 + (quat @ Vector((radius * math.cos(2 * math.pi * k / segs), radius * math.sin(2 * math.pi * k / segs), 0)))
                )
                for k in range(segs)
            ]
            r1 = [
                tbm.verts.new(
                    p1 + (quat @ Vector((radius * math.cos(2 * math.pi * k / segs), radius * math.sin(2 * math.pi * k / segs), 0)))
                )
                for k in range(segs)
            ]
            for k in range(segs):
                kn = (k + 1) % segs
                tbm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
        bmesh.ops.recalc_face_normals(tbm, faces=tbm.faces)
        return link_mesh(name, tbm, mats["chrome"], parent=body_group)

    add_trim_tube("Trim_Windshield", [
        (-0.738, -0.525, 0.892),
        (-0.568, -0.040, 1.240),
        (0.568, -0.040, 1.240),
        (0.738, -0.525, 0.892),
        (-0.738, -0.525, 0.892),
    ], radius=0.011)

    for s_name, sign in [("L", 1.0), ("R", -1.0)]:
        add_trim_tube(f"Trim_DripRail_{s_name}", [
            (sign * 0.790, -0.50, 0.882),
            (sign * 0.645, -0.04, 1.214),
            (sign * 0.642, 0.44, 1.220),
            (sign * 0.644, 0.68, 1.212),
            (sign * 0.718, 0.94, 1.116),
            (sign * 0.790, 0.96, 0.922),
            (sign * 0.798, 0.44, 0.888),
            (sign * 0.790, -0.50, 0.882),
        ], radius=0.012)

    # Low-Poly Faceted Satin-Black Ducktail Rear Spoiler
    sp_bm = bmesh.new()
    x_half = 0.82
    lat_steps = 6
    sp_rings = []
    for i in range(lat_steps + 1):
        t = (i / lat_steps) * 2.0 - 1.0
        x = t * x_half
        u = abs(t)
        wing_taper = 1.0 - 0.56 * smoothstep(0.72, 1.0, u)
        z_lead = 0.985 - 0.022 * u * u
        z_rear = 0.952 - 0.016 * u * u
        kick = 0.096 * wing_taper
        y_rear_ext = 2.482 - 0.038 * smoothstep(0.72, 1.0, u)
        y_lead = 2.165 + 0.045 * smoothstep(0.75, 1.0, u)
        prof = [
            (y_lead, z_lead - 0.010),
            (y_lead + 0.07, z_lead + 0.012 * wing_taper),
            (y_rear_ext - 0.008, z_rear + kick),
            (y_rear_ext, z_rear + kick - 0.012),
            (2.415, z_rear - 0.016),
        ]
        sp_rings.append([sp_bm.verts.new(Vector((x, py, pz))) for py, pz in prof])

    p_count = 5
    for i in range(len(sp_rings) - 1):
        r0 = sp_rings[i]
        r1 = sp_rings[i + 1]
        for j in range(p_count):
            jn = (j + 1) % p_count
            sp_bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    r_left = sp_rings[0]
    r_right = sp_rings[-1]
    for j in range(1, p_count - 1):
        sp_bm.faces.new((r_left[0], r_left[j + 1], r_left[j]))
        sp_bm.faces.new((r_right[0], r_right[j], r_right[j + 1]))

    bmesh.ops.recalc_face_normals(sp_bm, faces=sp_bm.faces)
    link_mesh("RearSpoiler_Ducktail", sp_bm, mats["stripe"], parent=body_group)

    # -----------------------------------------------------------------------
    # Recessed Grille, Quad Octagonal Low-Poly Headlights, Faceted Bumper
    # -----------------------------------------------------------------------
    gr_bm = bmesh.new()
    bmesh.ops.create_cube(gr_bm, size=1.0)
    bmesh.ops.scale(gr_bm, vec=(1.60, 0.08, 0.22), verts=gr_bm.verts)
    link_mesh("FrontGrille_Backing", gr_bm, mats["trim_dark"], parent=body_group, location=(0, -2.352, 0.554))

    sl_bm = bmesh.new()
    for sz in (-0.068, -0.024, 0.022, 0.066):
        bmesh.ops.create_cube(sl_bm, size=1.0)
        for v in sl_bm.verts[-8:]:
            v.co.x *= 0.82
            v.co.y *= 0.028
            v.co.z = v.co.z * 0.010 + sz
    bmesh.ops.create_cube(sl_bm, size=1.0)
    for v in sl_bm.verts[-8:]:
        v.co.x *= 0.80
        v.co.y *= 0.032
        v.co.z = v.co.z * 0.014
    link_mesh("FrontGrille_Slats", sl_bm, mats["trim_dark"], parent=body_group, location=(0, -2.378, 0.554))

    add_trim_tube("Trim_GrilleBezel", [
        (-0.805, -2.392, 0.445),
        (0.805, -2.392, 0.445),
        (0.800, -2.390, 0.662),
        (-0.800, -2.390, 0.662),
        (-0.805, -2.392, 0.445),
    ], radius=0.015)

    # Quad 8-sided (octagonal) Low-Poly Headlights
    hl_lamp_bm = bmesh.new()
    hl_bezel_bm = bmesh.new()
    for hx in (-0.685, -0.515, 0.515, 0.685):
        res = bmesh.ops.create_cone(
            hl_bezel_bm, cap_ends=False, segments=8, radius1=0.072, radius2=0.076, depth=0.048
        )
        bmesh.ops.rotate(hl_bezel_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=res["verts"])
        bmesh.ops.translate(hl_bezel_bm, vec=(hx, -2.382, 0.554), verts=res["verts"])

        res2 = bmesh.ops.create_cone(hl_lamp_bm, cap_ends=True, segments=8, radius1=0.065, radius2=0.060, depth=0.024)
        bmesh.ops.rotate(hl_lamp_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=res2["verts"])
        bmesh.ops.translate(hl_lamp_bm, vec=(hx, -2.374, 0.554), verts=res2["verts"])

    link_mesh("Headlight_Bezels", hl_bezel_bm, mats["chrome"], parent=body_group)
    link_mesh("HeadlightLamps", hl_lamp_bm, mats["headlight_lamp"], parent=body_group)

    # Modern Low-Poly Painted Front Bumper Fascia + Twin Center Stripes
    bm_b = bmesh.new()
    width = 1.94
    y_pos = -2.456
    z_pos = 0.398
    h_half = 0.052
    wrap_depth = 0.074
    # Columns aligned with center racing stripes:
    # x in [-0.27, -0.05] is left stripe, x in [0.05, 0.27] is right stripe
    xs = [-width * 0.5, -0.625, -0.27, -0.05, 0.05, 0.27, 0.625, width * 0.5]
    pts_prof = [
        (-0.042, -h_half),
        (0.032, -h_half * 0.88),
        (0.056, 0.0),
        (0.032, h_half * 0.88),
        (-0.042, h_half),
    ]
    bgrid = []
    for x in xs:
        nx = abs(x) / (width * 0.5)
        y_off = wrap_depth * (nx ** 3.0) - 0.018 * (1.0 - nx)
        row = [bm_b.verts.new(Vector((x, y_pos + dy + y_off, z_pos + dz))) for dy, dz in pts_prof]
        bgrid.append(row)
    for i in range(len(bgrid) - 1):
        for j in range(len(pts_prof)):
            jn = (j + 1) % len(pts_prof)
            f = bm_b.faces.new((bgrid[i][j], bgrid[i][jn], bgrid[i + 1][jn], bgrid[i + 1][j]))
            # Stripes on column 2 ([-0.27, -0.05]) and column 4 ([0.05, 0.27]):
            f.material_index = 1 if i in (2, 4) else 0
    f_l = bm_b.faces.new(list(reversed(bgrid[0])))
    f_l.material_index = 0
    f_r = bm_b.faces.new(bgrid[-1])
    f_r.material_index = 0
    bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
    link_mesh("FrontBumper_Fascia", bm_b, [mats["paint"], mats["stripe"]], parent=body_group)

    # Low-Poly Satin-Black Front Chin Splitter Lip & Lower Air Dam (matching reference image)
    sp_lip_bm = bmesh.new()
    lip_box = bmesh.ops.create_cube(sp_lip_bm, size=1.0)
    bmesh.ops.scale(sp_lip_bm, vec=(1.92, 0.16, 0.034), verts=lip_box["verts"])
    bmesh.ops.translate(sp_lip_bm, vec=(0.0, -2.435, 0.320), verts=lip_box["verts"])
    # Central lower air intake recess
    cen_int = bmesh.ops.create_cube(sp_lip_bm, size=1.0)
    bmesh.ops.scale(sp_lip_bm, vec=(0.68, 0.08, 0.055), verts=cen_int["verts"])
    bmesh.ops.translate(sp_lip_bm, vec=(0.0, -2.445, 0.365), verts=cen_int["verts"])
    # Side fog / brake cooling duct recesses
    for sign in (1.0, -1.0):
        side_duct = bmesh.ops.create_cube(sp_lip_bm, size=1.0)
        bmesh.ops.scale(sp_lip_bm, vec=(0.14, 0.06, 0.048), verts=side_duct["verts"])
        bmesh.ops.translate(sp_lip_bm, vec=(sign * 0.72, -2.415, 0.365), verts=side_duct["verts"])
    bmesh.ops.recalc_face_normals(sp_lip_bm, faces=sp_lip_bm.faces)
    link_mesh("FrontSplitter_Lip", sp_lip_bm, mats["trim_dark"], parent=body_group)

    # Low-Poly Matte-Black Rear Diffuser + Quad 8-sided Exhaust Tips
    diff_bm = bmesh.new()

    def add_diff_box(sx, sy, sz, lx, ly, lz, rx_deg=0.0, rz_deg=0.0):
        res = bmesh.ops.create_cube(diff_bm, size=1.0)
        bmesh.ops.scale(diff_bm, vec=(sx, sy, sz), verts=res["verts"])
        if rx_deg != 0.0:
            bmesh.ops.rotate(diff_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(rx_deg), 3, 'X'), verts=res["verts"])
        if rz_deg != 0.0:
            bmesh.ops.rotate(diff_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(rz_deg), 3, 'Z'), verts=res["verts"])
        bmesh.ops.translate(diff_bm, vec=(lx, ly, lz), verts=res["verts"])

    add_diff_box(1.66, 0.095, 0.068, 0.0, 2.405, 0.376, rx_deg=-8.0)
    add_diff_box(1.62, 0.055, 0.148, 0.0, 2.378, 0.312)
    add_diff_box(0.88, 0.560, 0.022, 0.0, 2.165, 0.242, rx_deg=8.0)
    for fx in (-0.36, -0.18, 0.0, 0.18, 0.36):
        add_diff_box(0.020, 0.500, 0.122, fx, 2.195, 0.244, rx_deg=5.8)
    for sign in (1.0, -1.0):
        add_diff_box(0.310, 0.095, 0.024, sign * 0.560, 2.416, 0.332)
        add_diff_box(0.022, 0.460, 0.142, sign * 0.435, 2.210, 0.262, rx_deg=4.6)
        add_diff_box(0.028, 0.140, 0.132, sign * 0.710, 2.395, 0.275)
        add_diff_box(0.044, 0.380, 0.162, sign * 0.795, 2.240, 0.284, rx_deg=3.4, rz_deg=sign * 3.4)
        add_diff_box(0.220, 0.440, 0.024, sign * 0.700, 2.140, 0.228)

    bmesh.ops.recalc_face_normals(diff_bm, faces=diff_bm.faces)
    link_mesh("RearDiffuser_MatteBlack", diff_bm, mats["tail_matte_black"], parent=body_group)

    rtip_bm = bmesh.new()
    rbore_bm = bmesh.new()
    for sign in (1.0, -1.0):
        for x_abs in (0.502, 0.618):
            cx = sign * x_abs
            cy = 2.444
            cz = 0.264
            outer_c = bmesh.ops.create_cone(rtip_bm, cap_ends=False, segments=8, radius1=0.046, radius2=0.046, depth=0.20)
            bmesh.ops.rotate(rtip_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=outer_c["verts"])
            bmesh.ops.translate(rtip_bm, vec=(cx, cy - 0.075, cz), verts=outer_c["verts"])

            bore_c = bmesh.ops.create_cone(rbore_bm, cap_ends=True, segments=8, radius1=0.036, radius2=0.036, depth=0.16)
            bmesh.ops.rotate(rbore_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=bore_c["verts"])
            bmesh.ops.translate(rbore_bm, vec=(cx, cy - 0.085, cz), verts=bore_c["verts"])

    bmesh.ops.recalc_face_normals(rtip_bm, faces=rtip_bm.faces)
    link_mesh("Exhaust_RearDualTips", rtip_bm, mats["chrome"], parent=body_group)
    link_mesh("Exhaust_RearDualBores", rbore_bm, mats["tail_matte_black"], parent=body_group)

    # Recessed Matte-Black Rear Fascia Panel + Crisp Low-Poly Dual Hollow Rectangular Taillight Rings
    tail_pivot = create_empty("TailPanel_Root", (0.0, 2.448, 0.764), body_group)
    tail_pivot.rotation_euler = Euler((math.radians(1.83), 0.0, 0.0), 'XYZ')

    tp_bm = bmesh.new()
    for sx, sy, sz, lx, ly, lz in [
        (1.58, 0.022, 0.215, 0.0, -0.004, 0.0),
        (1.62, 0.036, 0.024, 0.0, 0.002, 0.104),
        (1.62, 0.036, 0.024, 0.0, 0.002, -0.104),
        (0.028, 0.036, 0.232, -0.796, 0.002, 0.0),
        (0.028, 0.036, 0.232, 0.796, 0.002, 0.0),
        (0.21, 0.032, 0.195, 0.0, 0.003, 0.0),
    ]:
        res = bmesh.ops.create_cube(tp_bm, size=1.0)
        bmesh.ops.scale(tp_bm, vec=(sx, sy, sz), verts=res["verts"])
        bmesh.ops.translate(tp_bm, vec=(lx, ly, lz), verts=res["verts"])
    link_mesh("TailPanel_MatteBlack", tp_bm, mats["tail_matte_black"], parent=tail_pivot)

    sc_bm = bmesh.new()
    for cx in (-0.445, 0.445):
        res = bmesh.ops.create_cube(sc_bm, size=1.0)
        bmesh.ops.scale(sc_bm, vec=(0.55, 0.012, 0.146), verts=res["verts"])
        bmesh.ops.translate(sc_bm, vec=(cx, 0.008, 0.0), verts=res["verts"])
    link_mesh("TailLens_DarkCore", sc_bm, mats["tail_smoked_lens"], parent=tail_pivot)

    def add_lowpoly_rect_ring(bm_target, cx, y_pos, width, height, bar_t, depth):
        hw = width * 0.5
        hh = height * 0.5
        bars = [
            (width, depth, bar_t, cx, y_pos, hh - bar_t * 0.5),
            (width, depth, bar_t, cx, y_pos, -hh + bar_t * 0.5),
            (bar_t, depth, height - bar_t * 2, cx - hw + bar_t * 0.5, y_pos, 0.0),
            (bar_t, depth, height - bar_t * 2, cx + hw - bar_t * 0.5, y_pos, 0.0),
        ]
        for sx, sy, sz, lx, ly, lz in bars:
            res = bmesh.ops.create_cube(bm_target, size=1.0)
            bmesh.ops.scale(bm_target, vec=(sx, sy, sz), verts=res["verts"])
            bmesh.ops.translate(bm_target, vec=(lx, ly, lz), verts=res["verts"])

    tl_bm = bmesh.new()
    for cx in (-0.445, 0.445):
        add_lowpoly_rect_ring(tl_bm, cx, 0.016, 0.555, 0.146, 0.022, 0.020)
        add_lowpoly_rect_ring(tl_bm, cx, 0.014, 0.365, 0.068, 0.014, 0.016)
    bmesh.ops.recalc_face_normals(tl_bm, faces=tl_bm.faces)
    link_mesh("TaillightLamps", tl_bm, mats["taillight_lamp"], parent=tail_pivot)

    # Front Amber Side & Valance Markers
    mk_bm = bmesh.new()
    for sign in (1.0, -1.0):
        res = bmesh.ops.create_cube(mk_bm, size=1.0)
        bmesh.ops.scale(mk_bm, vec=(0.014, 0.14, 0.030), verts=res["verts"])
        p_mk = body_profile_at_y(-2.02)
        bmesh.ops.translate(mk_bm, vec=(sign * (p_mk["hw_waist"] - 0.002), -2.02, 0.505), verts=res["verts"])

        res_f = bmesh.ops.create_cube(mk_bm, size=1.0)
        bmesh.ops.scale(mk_bm, vec=(0.080, 0.028, 0.026), verts=res_f["verts"])
        bmesh.ops.translate(mk_bm, vec=(sign * 0.54, -2.33, 0.340), verts=res_f["verts"])
    link_mesh("MarkerLamps", mk_bm, mats["amber_lamp"], parent=body_group)

    # Rear Red Side Markers
    rmk_bm = bmesh.new()
    for sign in (1.0, -1.0):
        res = bmesh.ops.create_cube(rmk_bm, size=1.0)
        bmesh.ops.scale(rmk_bm, vec=(0.014, 0.135, 0.030), verts=res["verts"])
        p_rm = body_profile_at_y(2.12)
        bmesh.ops.translate(rmk_bm, vec=(sign * (p_rm["hw_waist"] - 0.002), 2.12, 0.61), verts=res["verts"])
    link_mesh("RearSideMarkers", rmk_bm, mats["rear_marker"], parent=body_group)

    # Low-Poly 8-sided Inner Wheel Well Liners
    ww_bm = bmesh.new()
    for wy, wx, wr in [(WHEEL_FRONT_Y, 0.50, 0.39), (WHEEL_REAR_Y, 0.50, 0.40)]:
        for sign in (1.0, -1.0):
            res = bmesh.ops.create_cone(ww_bm, cap_ends=True, segments=8, radius1=wr, radius2=wr, depth=0.22)
            bmesh.ops.rotate(ww_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=res["verts"])
            bmesh.ops.translate(ww_bm, vec=(sign * wx, wy, 0.45), verts=res["verts"])
    link_mesh("WheelWells_Inner", ww_bm, mats["trim_dark"], parent=body_group)

    # Angular Faceted Low-Poly Widebody Wheel Arch Overfenders + Side Rocker Skirts
    wb_bm = bmesh.new()
    arch_cfgs = [
        (WHEEL_FRONT_Y, 0.345, ARCH_RADIUS_F, 0.995, 0.072),
        (WHEEL_REAR_Y, 0.355, ARCH_RADIUS_R, 1.035, 0.095),
    ]
    for yc, zc, ra, base_hw, bulge in arch_cfgs:
        for sign in (1.0, -1.0):
            wgrid = []
            for deg in ARCH_DEGS:
                ang = math.radians(deg)
                dy = -math.cos(ang)
                dz = math.sin(ang)
                crest_env = max(0.0, math.sin(ang)) ** 0.55
                b = bulge * crest_env
                lip_hw = base_hw + b
                prof = [
                    (lip_hw - 0.055, -0.006),
                    (lip_hw + 0.010, 0.0),
                    (lip_hw + 0.018, 0.026),
                    (base_hw + b * 0.40, 0.088),
                    (base_hw - 0.045, 0.135),
                ]
                row = []
                for x_off, r_off in prof:
                    rr = ra + r_off
                    yy = yc + rr * dy
                    zz = max(0.215, zc + rr * dz)
                    row.append(wb_bm.verts.new(Vector((sign * x_off, yy, zz))))
                wgrid.append(row)
            for i in range(len(wgrid) - 1):
                for j in range(len(wgrid[i]) - 1):
                    v1, v2 = wgrid[i][j], wgrid[i][j + 1]
                    v3, v4 = wgrid[i + 1][j + 1], wgrid[i + 1][j]
                    wb_bm.faces.new((v1, v2, v3, v4) if sign > 0 else (v4, v3, v2, v1))

    # Crisp faceted side rocker skirts connecting front & rear flares
    for sign in (1.0, -1.0):
        sgrid = []
        for yy in (-1.02, -0.55, 0.0, 0.55, 0.96):
            hw_blend = (
                0.985
                + 0.026 * math.exp(-((yy + 1.02) ** 2) / 0.06)
                + 0.052 * math.exp(-((yy - 0.96) ** 2) / 0.06)
            )
            pts = [
                (hw_blend - 0.095, 0.198),
                (hw_blend + 0.014, 0.204),
                (hw_blend + 0.026, 0.240),
                (hw_blend + 0.008, 0.282),
                (hw_blend - 0.058, 0.304),
            ]
            sgrid.append([wb_bm.verts.new(Vector((sign * px, yy, pz))) for px, pz in pts])
        for i in range(len(sgrid) - 1):
            for j in range(len(sgrid[i]) - 1):
                v1, v2 = sgrid[i][j], sgrid[i][j + 1]
                v3, v4 = sgrid[i + 1][j + 1], sgrid[i + 1][j]
                wb_bm.faces.new((v1, v2, v3, v4) if sign > 0 else (v4, v3, v2, v1))

    bmesh.ops.recalc_face_normals(wb_bm, faces=wb_bm.faces)
    link_mesh("Widebody_Flares", wb_bm, mats["paint"], parent=body_group)

    return body_group, hood_pivot


# ---------------------------------------------------------------------------
# Low-Poly Interior Cabin + Steerable Steering Wheel
# ---------------------------------------------------------------------------
def build_interior(mats, root):
    int_group = create_empty("InteriorGroup", (0, 0, 0), root)

    s_bm = bmesh.new()
    for sx in (-0.36, 0.36):
        r1 = bmesh.ops.create_cube(s_bm, size=1.0)
        bmesh.ops.scale(s_bm, vec=(0.46, 0.48, 0.12), verts=r1["verts"])
        bmesh.ops.translate(s_bm, vec=(sx, 0.12, 0.34), verts=r1["verts"])
        r2 = bmesh.ops.create_cube(s_bm, size=1.0)
        bmesh.ops.scale(s_bm, vec=(0.44, 0.11, 0.54), verts=r2["verts"])
        bmesh.ops.rotate(s_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-16), 3, 'X'), verts=r2["verts"])
        bmesh.ops.translate(s_bm, vec=(sx, 0.36, 0.61), verts=r2["verts"])
        r3 = bmesh.ops.create_cube(s_bm, size=1.0)
        bmesh.ops.scale(s_bm, vec=(0.22, 0.08, 0.13), verts=r3["verts"])
        bmesh.ops.translate(s_bm, vec=(sx, 0.43, 0.92), verts=r3["verts"])

    rb1 = bmesh.ops.create_cube(s_bm, size=1.0)
    bmesh.ops.scale(s_bm, vec=(1.24, 0.46, 0.14), verts=rb1["verts"])
    bmesh.ops.translate(s_bm, vec=(0.0, 0.92, 0.36), verts=rb1["verts"])
    rb2 = bmesh.ops.create_cube(s_bm, size=1.0)
    bmesh.ops.scale(s_bm, vec=(1.24, 0.12, 0.46), verts=rb2["verts"])
    bmesh.ops.rotate(s_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-18), 3, 'X'), verts=rb2["verts"])
    bmesh.ops.translate(s_bm, vec=(0.0, 1.15, 0.58), verts=rb2["verts"])

    db = bmesh.ops.create_cube(s_bm, size=1.0)
    bmesh.ops.scale(s_bm, vec=(1.42, 0.36, 0.24), verts=db["verts"])
    bmesh.ops.translate(s_bm, vec=(0.0, -0.34, 0.78), verts=db["verts"])

    cc = bmesh.ops.create_cube(s_bm, size=1.0)
    bmesh.ops.scale(s_bm, vec=(0.20, 0.92, 0.18), verts=cc["verts"])
    bmesh.ops.translate(s_bm, vec=(0.0, -0.05, 0.34), verts=cc["verts"])

    link_mesh("Cabin_Seats_And_Dash", s_bm, mats["interior"], parent=int_group)

    sh_bm = bmesh.new()
    r_rod = bmesh.ops.create_cone(sh_bm, cap_ends=True, segments=6, radius1=0.013, radius2=0.013, depth=0.22)
    bmesh.ops.rotate(sh_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-12), 3, 'X'), verts=r_rod["verts"])
    bmesh.ops.translate(sh_bm, vec=(0.0, -0.04, 0.52), verts=r_rod["verts"])
    link_mesh("Hurst_Shifter", sh_bm, mats["chrome"], parent=int_group)

    sw_pivot = create_empty("SteeringWheelPivot", (0.36, -0.18, 0.78), int_group)
    sw_pivot.rotation_euler = Euler((math.radians(66), 0, 0), 'XYZ')

    col_bm = bmesh.new()
    bmesh.ops.create_cone(col_bm, cap_ends=True, segments=6, radius1=0.028, radius2=0.025, depth=0.26)
    bmesh.ops.translate(col_bm, vec=(0, 0, -0.13), verts=col_bm.verts)
    link_mesh("Steering_Column", col_bm, mats["trim_dark"], parent=sw_pivot)

    rim_bm = bmesh.new()
    segs = 12
    r_major, r_minor = 0.175, 0.016
    ring_verts = []
    for i in range(segs):
        a = (2 * math.pi * i) / segs
        ca, sa = math.cos(a), math.sin(a)
        sub_ring = []
        for j in range(6):
            b = (2 * math.pi * j) / 6
            rr = r_major + r_minor * math.cos(b)
            zz = r_minor * math.sin(b)
            sub_ring.append(rim_bm.verts.new(Vector((rr * ca, rr * sa, zz))))
        ring_verts.append(sub_ring)
    for i in range(segs):
        inext = (i + 1) % segs
        for j in range(6):
            jnext = (j + 1) % 6
            rim_bm.faces.new((ring_verts[i][j], ring_verts[inext][j], ring_verts[inext][jnext], ring_verts[i][jnext]))
    link_mesh("SteeringWheel_Rim", rim_bm, mats["wood_wheel"], parent=sw_pivot)

    spk_bm = bmesh.new()
    bmesh.ops.create_cone(spk_bm, cap_ends=True, segments=8, radius1=0.036, radius2=0.032, depth=0.035)
    for ang in (0, 180, -90):
        res = bmesh.ops.create_cube(spk_bm, size=1.0)
        bmesh.ops.scale(spk_bm, vec=(0.15, 0.028, 0.008), verts=res["verts"])
        bmesh.ops.translate(spk_bm, vec=(0.085, 0, 0), verts=res["verts"])
        bmesh.ops.rotate(spk_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(ang), 3, 'Z'), verts=res["verts"])
    link_mesh("SteeringWheel_Spokes", spk_bm, mats["chrome"], parent=sw_pivot)

    return int_group


# ---------------------------------------------------------------------------
# Low-Poly Chassis, 426 Hemi V8 Engine, Cooling Fan, Shaker Scoop, Drivetrain
# ---------------------------------------------------------------------------
def build_chassis_engine_drivetrain(mats, root):
    mech_group = create_empty("MechanicsGroup", (0, 0, 0), root)

    ch_bm = bmesh.new()
    fp = bmesh.ops.create_cube(ch_bm, size=1.0)
    bmesh.ops.scale(ch_bm, vec=(1.44, 2.25, 0.035), verts=fp["verts"])
    bmesh.ops.translate(ch_bm, vec=(0, 0.05, 0.21), verts=fp["verts"])
    for rx in (-0.42, 0.42):
        rr = bmesh.ops.create_cube(ch_bm, size=1.0)
        bmesh.ops.scale(ch_bm, vec=(0.075, 4.10, 0.095), verts=rr["verts"])
        bmesh.ops.translate(ch_bm, vec=(rx, -0.05, 0.24), verts=rr["verts"])
    for cy, cz, cw in [(-2.05, 0.42, 1.15), (-1.42, 0.26, 1.05), (-0.65, 0.56, 1.38), (1.38, 0.30, 1.05)]:
        cm = bmesh.ops.create_cube(ch_bm, size=1.0)
        bmesh.ops.scale(ch_bm, vec=(cw, 0.06, 0.14 if cy != -0.65 else 0.52), verts=cm["verts"])
        bmesh.ops.translate(ch_bm, vec=(0, cy, cz), verts=cm["verts"])
    rad = bmesh.ops.create_cube(ch_bm, size=1.0)
    bmesh.ops.scale(ch_bm, vec=(0.74, 0.075, 0.44), verts=rad["verts"])
    bmesh.ops.translate(ch_bm, vec=(0, -1.96, 0.52), verts=rad["verts"])
    link_mesh("Chassis_Frame", ch_bm, mats["chassis"], parent=mech_group)

    eng_pivot = create_empty("EngineAssembly", (0.0, -1.36, 0.47), mech_group)

    ebm = bmesh.new()
    blk = bmesh.ops.create_cube(ebm, size=1.0)
    bmesh.ops.scale(ebm, vec=(0.34, 0.62, 0.30), verts=blk["verts"])
    pan = bmesh.ops.create_cube(ebm, size=1.0)
    bmesh.ops.scale(ebm, vec=(0.28, 0.56, 0.12), verts=pan["verts"])
    bmesh.ops.translate(ebm, vec=(0, 0, -0.18), verts=pan["verts"])
    for sign in (1.0, -1.0):
        hd = bmesh.ops.create_cube(ebm, size=1.0)
        bmesh.ops.scale(ebm, vec=(0.18, 0.58, 0.15), verts=hd["verts"])
        bmesh.ops.rotate(ebm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(sign * 42), 3, 'Y'), verts=hd["verts"])
        bmesh.ops.translate(ebm, vec=(sign * 0.19, 0.0, 0.15), verts=hd["verts"])
    link_mesh("V8_EngineBlock", ebm, mats["hemi_orange"], parent=eng_pivot)

    vbm = bmesh.new()
    for sign in (1.0, -1.0):
        vc = bmesh.ops.create_cube(vbm, size=1.0)
        bmesh.ops.scale(vbm, vec=(0.16, 0.56, 0.085), verts=vc["verts"])
        bmesh.ops.rotate(vbm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(sign * 42), 3, 'Y'), verts=vc["verts"])
        bmesh.ops.translate(vbm, vec=(sign * 0.25, 0.0, 0.21), verts=vc["verts"])
    link_mesh("V8_ValveCovers", vbm, mats["trim_dark"], parent=eng_pivot)

    ibm = bmesh.new()
    im = bmesh.ops.create_cube(ibm, size=1.0)
    bmesh.ops.scale(ibm, vec=(0.28, 0.48, 0.12), verts=im["verts"])
    bmesh.ops.translate(ibm, vec=(0, 0.0, 0.20), verts=im["verts"])
    ac = bmesh.ops.create_cone(ibm, cap_ends=True, segments=10, radius1=0.20, radius2=0.19, depth=0.085)
    bmesh.ops.translate(ibm, vec=(0, 0.02, 0.31), verts=ac["verts"])
    wp = bmesh.ops.create_cone(ibm, cap_ends=True, segments=8, radius1=0.06, radius2=0.06, depth=0.08)
    bmesh.ops.rotate(ibm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=wp["verts"])
    bmesh.ops.translate(ibm, vec=(0, -0.34, 0.08), verts=wp["verts"])
    link_mesh("V8_IntakeAndPulleys", ibm, mats["cast_alu"], parent=eng_pivot)

    fan_pivot = create_empty("EngineFanPivot", (0.0, -0.40, 0.08), eng_pivot)
    fbm = bmesh.new()
    bmesh.ops.create_cone(fbm, cap_ends=True, segments=8, radius1=0.04, radius2=0.04, depth=0.04)
    bmesh.ops.rotate(fbm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=fbm.verts)
    for b_idx in range(6):
        bl = bmesh.ops.create_cube(fbm, size=1.0)
        bmesh.ops.scale(fbm, vec=(0.14, 0.012, 0.042), verts=bl["verts"])
        bmesh.ops.rotate(fbm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(30), 3, 'X'), verts=bl["verts"])
        bmesh.ops.translate(fbm, vec=(0.10, 0, 0), verts=bl["verts"])
        bmesh.ops.rotate(fbm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(b_idx * 60), 3, 'Y'), verts=bl["verts"])
    link_mesh("Engine_CoolingFan", fbm, mats["trim_dark"], parent=fan_pivot)

    # Under-Hood Air Cleaner Assembly on Engine (stays completely inside engine bay below hood)
    shk_pivot = create_empty("ShakerScoopPivot", (0.0, 0.02, 0.265), eng_pivot)
    ac_bm = bmesh.new()
    # 10-sided round low-profile V8 air cleaner housing
    ac_res = bmesh.ops.create_cone(ac_bm, cap_ends=True, segments=10, radius1=0.20, radius2=0.19, depth=0.054)
    bmesh.ops.translate(ac_bm, vec=(0.0, 0.0, 0.0), verts=ac_res["verts"])
    # Dual front intake snorkels under hood
    for sn_x in (-0.085, 0.085):
        sn = bmesh.ops.create_cube(ac_bm, size=1.0)
        bmesh.ops.scale(ac_bm, vec=(0.046, 0.12, 0.032), verts=sn["verts"])
        bmesh.ops.translate(ac_bm, vec=(sn_x, -0.12, -0.005), verts=sn["verts"])
    bmesh.ops.recalc_face_normals(ac_bm, faces=ac_bm.faces)
    link_mesh("Engine_AirCleaner", ac_bm, [mats["chrome"], mats["trim_dark"]], parent=shk_pivot)

    ex_bm = bmesh.new()

    def add_pipe(pts, radius=0.026, segs=6):
        prev_ring = None
        for idx, pt in enumerate(pts):
            tangent = (pts[idx + 1] - pt).normalized() if idx < len(pts) - 1 else (pt - pts[idx - 1]).normalized()
            quat = tangent.to_track_quat('Z', 'Y')
            ring = [
                ex_bm.verts.new(
                    pt + (quat @ Vector((radius * math.cos(2 * math.pi * k / segs), radius * math.sin(2 * math.pi * k / segs), 0)))
                )
                for k in range(segs)
            ]
            if prev_ring is not None:
                for k in range(segs):
                    kn = (k + 1) % segs
                    ex_bm.faces.new((prev_ring[k], prev_ring[kn], ring[kn], ring[k]))
            prev_ring = ring

    for sign in (1.0, -1.0):
        for hy in (-1.52, -1.41, -1.30, -1.19):
            add_pipe([
                Vector((sign * 0.25, hy, 0.56)),
                Vector((sign * 0.34, hy + 0.04, 0.44)),
                Vector((sign * 0.31, -1.18, 0.24)),
            ], radius=0.020, segs=6)
        add_pipe([
            Vector((sign * 0.31, -1.18, 0.24)),
            Vector((sign * 0.25, -0.55, 0.185)),
            Vector((sign * 0.26, 0.58, 0.175)),
            Vector((sign * 0.29, 1.05, 0.22)),
            Vector((sign * 0.32, 1.38, 0.42)),
            Vector((sign * 0.40, 1.68, 0.28)),
            Vector((sign * 0.50, 1.88, 0.258)),
            Vector((sign * 0.56, 2.32, 0.264)),
        ], radius=0.027, segs=6)

    bmesh.ops.recalc_face_normals(ex_bm, faces=ex_bm.faces)
    link_mesh("Exhaust_Headers_And_RearPipes", ex_bm, mats["exhaust_steel"], parent=mech_group)

    muf_bm = bmesh.new()
    for sign in (1.0, -1.0):
        muf = bmesh.ops.create_cone(muf_bm, cap_ends=True, segments=8, radius1=0.078, radius2=0.078, depth=0.36)
        bmesh.ops.rotate(muf_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=muf["verts"])
        bmesh.ops.scale(muf_bm, vec=(1.12, 1.0, 0.68), verts=muf["verts"])
        bmesh.ops.translate(muf_bm, vec=(sign * 0.50, 2.04, 0.255), verts=muf["verts"])
    link_mesh("Exhaust_RearMufflers", muf_bm, mats["exhaust_steel"], parent=mech_group)

    tr_bm = bmesh.new()
    bell = bmesh.ops.create_cone(tr_bm, cap_ends=True, segments=8, radius1=0.17, radius2=0.11, depth=0.35)
    bmesh.ops.rotate(tr_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=bell["verts"])
    bmesh.ops.translate(tr_bm, vec=(0, -0.88, 0.36), verts=bell["verts"])
    tbox = bmesh.ops.create_cube(tr_bm, size=1.0)
    bmesh.ops.scale(tr_bm, vec=(0.20, 0.42, 0.20), verts=tbox["verts"])
    bmesh.ops.translate(tr_bm, vec=(0, -0.52, 0.34), verts=tbox["verts"])
    link_mesh("Transmission_4Speed", tr_bm, mats["cast_alu"], parent=mech_group)

    ds_pivot = create_empty("DriveshaftPivot", (0.0, 0.54, 0.335), mech_group)
    ds_bm = bmesh.new()
    bmesh.ops.create_cone(ds_bm, cap_ends=True, segments=8, radius1=0.042, radius2=0.042, depth=1.62)
    bmesh.ops.rotate(ds_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=ds_bm.verts)
    link_mesh("Driveshaft_Tube", ds_bm, mats["chassis"], parent=ds_pivot)

    return mech_group


# ---------------------------------------------------------------------------
# Low-Poly Suspension, Steering Knuckles, Brakes & 12-Sided Deep-Dish Wheels
# ---------------------------------------------------------------------------
def create_lowpoly_wheel(name, mats, parent, radius=0.345, width=0.285, is_left=True):
    sign = 1.0 if is_left else -1.0
    wheel_spin = create_empty(name, (0, 0, 0), parent)

    t_bm = bmesh.new()
    r_rim = radius * 0.715
    r_outer = radius
    hw = width * 0.5
    prof = [
        (r_rim, -hw * 0.86),
        (r_rim + 0.024, -hw * 1.00),
        (r_outer - 0.022, -hw * 0.98),
        (r_outer, -hw * 0.84),
        (r_outer, hw * 0.84),
        (r_outer - 0.022, hw * 0.98),
        (r_rim + 0.024, hw * 1.00),
        (r_rim, hw * 0.86),
    ]
    segs = 12
    rings = []
    for i in range(segs):
        a = 2 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        rings.append([t_bm.verts.new(Vector((xx, rr * ca, rr * sa))) for rr, xx in prof])
    for i in range(segs):
        inext = (i + 1) % segs
        for j in range(len(prof)):
            jn = (j + 1) % len(prof)
            t_bm.faces.new((rings[i][j], rings[inext][j], rings[inext][jn], rings[i][jn]))
    bmesh.ops.recalc_face_normals(t_bm, faces=t_bm.faces)
    link_mesh(name + "_WideTire", t_bm, mats["rubber"], parent=wheel_spin)

    # 12-sided deep-dish dark barrel
    rim_bm = bmesh.new()
    dish_step_x = sign * (hw * 0.14)
    rim_prof = [
        (r_rim + 0.010, sign * (hw * 0.92)),
        (r_rim - 0.016, sign * (hw * 0.92)),
        (r_rim - 0.024, sign * (hw * 0.40)),
        (r_rim - 0.028, dish_step_x),
        (r_rim - 0.028, -sign * (hw * 0.78)),
        (r_rim + 0.006, -sign * (hw * 0.86)),
        (r_rim - 0.008, -sign * (hw * 0.86)),
        (r_rim - 0.036, -sign * (hw * 0.76)),
        (r_rim - 0.036, dish_step_x),
        (r_rim - 0.005, sign * (hw * 0.40)),
    ]
    rrings = []
    for i in range(segs):
        a = 2 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        rrings.append([rim_bm.verts.new(Vector((xx, rr * ca, rr * sa))) for rr, xx in rim_prof])
    for i in range(segs):
        inext = (i + 1) % segs
        for j in range(len(rim_prof)):
            jn = (j + 1) % len(rim_prof)
            rim_bm.faces.new((rrings[i][j], rrings[inext][j], rrings[inext][jn], rrings[i][jn]))
    bmesh.ops.recalc_face_normals(rim_bm, faces=rim_bm.faces)
    link_mesh(name + "_DeepDishBarrel", rim_bm, mats["stripe"], parent=wheel_spin)

    # Low-poly 5-spoke star spider + chrome lug nuts
    spk_bm = bmesh.new()
    lug_bm = bmesh.new()
    hub_x = sign * (hw * 0.12)
    rim_attach_x = sign * (hw * 0.22)
    spoke_len = r_rim - 0.048

    cap = bmesh.ops.create_cone(spk_bm, cap_ends=True, segments=10, radius1=0.068, radius2=0.058, depth=0.044)
    bmesh.ops.rotate(spk_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=cap["verts"])
    bmesh.ops.translate(spk_bm, vec=(hub_x + sign * 0.008, 0, 0), verts=cap["verts"])

    for k in range(5):
        base_ang = math.radians(k * 72)
        for splay in (-0.18, 0.18):
            ang = base_ang + splay
            r_mid = 0.050 + spoke_len * 0.5
            sp = bmesh.ops.create_cube(spk_bm, size=1.0)
            bmesh.ops.scale(spk_bm, vec=(0.024, 0.024, spoke_len * 1.04), verts=sp["verts"])
            bmesh.ops.rotate(spk_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(sign * -0.09, 3, 'Y'), verts=sp["verts"])
            bmesh.ops.translate(spk_bm, vec=((hub_x + rim_attach_x) * 0.5, 0, r_mid), verts=sp["verts"])
            bmesh.ops.rotate(spk_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(ang + splay * 0.42, 3, 'X'), verts=sp["verts"])

        lug = bmesh.ops.create_cone(lug_bm, cap_ends=True, segments=6, radius1=0.0085, radius2=0.0085, depth=0.022)
        bmesh.ops.rotate(lug_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=lug["verts"])
        lug_ang = base_ang + math.radians(36)
        bmesh.ops.translate(lug_bm, vec=(hub_x + sign * 0.028, 0.046 * math.sin(lug_ang), 0.046 * math.cos(lug_ang)), verts=lug["verts"])

    link_mesh(name + "_AlloySpokes", spk_bm, mats["cast_alu"], parent=wheel_spin)
    link_mesh(name + "_LugNuts", lug_bm, mats["chrome"], parent=wheel_spin)

    rot_bm = bmesh.new()
    rot = bmesh.ops.create_cone(rot_bm, cap_ends=True, segments=12, radius1=0.195, radius2=0.195, depth=0.022)
    bmesh.ops.rotate(rot_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=rot["verts"])
    bmesh.ops.translate(rot_bm, vec=(-sign * 0.026, 0, 0), verts=rot["verts"])
    link_mesh(name + "_BigRotor", rot_bm, mats["brake_rotor"], parent=wheel_spin)

    return wheel_spin


def build_suspension_and_wheels(mats, root):
    susp_group = create_empty("SuspensionAndWheels", (0, 0, 0), root)

    for tag, sign in [("FL", 1.0), ("FR", -1.0)]:
        susp_travel = create_empty(f"Suspension_{tag}", (sign * WHEEL_TRACK_FRONT, WHEEL_FRONT_Y, WHEEL_RADIUS), susp_group)

        arm_bm = bmesh.new()
        for az, aw in [(0.11, 0.020), (-0.09, 0.024)]:
            for ay in (-0.12, 0.12):
                arm = bmesh.ops.create_cube(arm_bm, size=1.0)
                bmesh.ops.scale(arm_bm, vec=(0.36, aw, aw), verts=arm["verts"])
                bmesh.ops.rotate(arm_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(sign * (18 if ay < 0 else -18)), 3, 'Z'), verts=arm["verts"])
                bmesh.ops.translate(arm_bm, vec=(-sign * 0.22, ay * 0.5, az), verts=arm["verts"])
        link_mesh(f"ControlArms_{tag}", arm_bm, mats["chassis"], parent=susp_travel)

        coil_bm = bmesh.new()
        for k in range(5):
            ring = bmesh.ops.create_cone(coil_bm, cap_ends=False, segments=6, radius1=0.044, radius2=0.044, depth=0.016)
            bmesh.ops.translate(coil_bm, vec=(-sign * 0.22, 0.0, -0.02 + k * 0.050), verts=ring["verts"])
        link_mesh(f"CoilSpring_{tag}", coil_bm, mats["coil_blue"], parent=susp_travel)

        steer_knuckle = create_empty(f"SteerKnuckle_{tag}", (0, 0, 0), susp_travel)

        cal_bm = bmesh.new()
        bmesh.ops.create_cube(cal_bm, size=1.0)
        bmesh.ops.scale(cal_bm, vec=(0.06, 0.09, 0.12), verts=cal_bm.verts)
        bmesh.ops.translate(cal_bm, vec=(-sign * 0.055, 0.12, 0.04), verts=cal_bm.verts)
        link_mesh(f"BrakeCaliper_{tag}", cal_bm, mats["caliper_red"], parent=steer_knuckle)

        create_lowpoly_wheel(f"Wheel_{tag}", mats, steer_knuckle, radius=WHEEL_RADIUS, width=0.265, is_left=(sign > 0))

    rear_axle_pivot = create_empty("RearAxleAssembly", (0, WHEEL_REAR_Y, WHEEL_RADIUS + 0.01), susp_group)
    ax_bm = bmesh.new()
    tube = bmesh.ops.create_cone(ax_bm, cap_ends=True, segments=8, radius1=0.045, radius2=0.045, depth=1.54)
    bmesh.ops.rotate(ax_bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=tube["verts"])
    diff = bmesh.ops.create_icosphere(ax_bm, subdivisions=1, radius=0.125)
    bmesh.ops.scale(ax_bm, vec=(1.0, 1.25, 1.0), verts=diff["verts"])
    for sign in (1.0, -1.0):
        ls = bmesh.ops.create_cube(ax_bm, size=1.0)
        bmesh.ops.scale(ax_bm, vec=(0.06, 0.95, 0.032), verts=ls["verts"])
        bmesh.ops.translate(ax_bm, vec=(sign * 0.54, 0.0, -0.04), verts=ls["verts"])
    link_mesh("Rear_LiveAxle_And_Leafs", ax_bm, mats["chassis"], parent=rear_axle_pivot)

    for tag, sign in [("RL", 1.0), ("RR", -1.0)]:
        susp_rear = create_empty(f"Suspension_{tag}", (sign * WHEEL_TRACK_REAR, WHEEL_REAR_Y, WHEEL_RADIUS + 0.01), susp_group)
        cal_bm = bmesh.new()
        bmesh.ops.create_cube(cal_bm, size=1.0)
        bmesh.ops.scale(cal_bm, vec=(0.06, 0.09, 0.12), verts=cal_bm.verts)
        bmesh.ops.translate(cal_bm, vec=(-sign * 0.055, -0.12, 0.04), verts=cal_bm.verts)
        link_mesh(f"BrakeCaliper_{tag}", cal_bm, mats["caliper_red"], parent=susp_rear)

        create_lowpoly_wheel(f"Wheel_{tag}", mats, susp_rear, radius=WHEEL_RADIUS + 0.01, width=0.315, is_left=(sign > 0))


# ---------------------------------------------------------------------------
# Studio Floor & Three-Point Studio Render for Blender Preview Verification
# ---------------------------------------------------------------------------
def setup_studio_preview_scene():
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.use_denoising = False
    scene.cycles.samples = 16
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.06, 0.065, 0.075, 1.0)
    bg.inputs["Strength"].default_value = 0.95

    studio_col = bpy.data.collections.new("StudioPreviewOnly")
    bpy.context.scene.collection.children.link(studio_col)

    floor_bm = bmesh.new()
    bmesh.ops.create_grid(floor_bm, x_segments=8, y_segments=8, size=10.0)
    f_mesh = bpy.data.meshes.new("StudioFloor_Mesh")
    floor_bm.to_mesh(f_mesh)
    floor_bm.free()
    f_mat = make_material("StudioFloor_Mat", (0.14, 0.145, 0.155), metallic=0.1, roughness=0.45)
    f_obj = bpy.data.objects.new("StudioFloor", f_mesh)
    f_obj.data.materials.append(f_mat)
    studio_col.objects.link(f_obj)

    def add_area_light(name, loc, target, energy, size, color=(1, 1, 1)):
        ldata = bpy.data.lights.new(name, type='AREA')
        ldata.energy = energy
        ldata.size = size
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = loc
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        studio_col.objects.link(lobj)

    add_area_light("Key_Overhead", (0.0, -0.5, 4.2), (0, 0, 0.6), 950, 4.8, (1.0, 0.98, 0.95))
    add_area_light("Key_FrontLeft", (4.2, -4.5, 2.2), (0, -0.3, 0.55), 850, 3.0, (1.0, 0.95, 0.90))
    add_area_light("Rim_RearRight", (-4.0, 4.2, 2.4), (0, 0.2, 0.65), 750, 3.0, (0.85, 0.92, 1.0))

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 45
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    studio_col.objects.link(cam_obj)
    scene.camera = cam_obj
    return studio_col, cam_obj


def look_at(obj, loc, target):
    obj.location = loc
    direction = Vector(target) - Vector(loc)
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def main():
    clear_scene()
    mats = create_materials()
    car_root = create_empty("Challenger_RT_Root", (0, 0, 0))

    body_group, _ = build_body_and_panels(mats, car_root)
    int_group = build_interior(mats, car_root)
    mech_group = build_chassis_engine_drivetrain(mats, car_root)
    build_suspension_and_wheels(mats, car_root)

    # Planted lowered widebody stance (-4.8 cm ride height over grounded wheels)
    for grp in (body_group, int_group, mech_group):
        grp.location.z = -0.048

    total_verts = 0
    total_faces = 0
    for obj in bpy.data.objects:
        if obj.type == 'MESH':
            total_verts += len(obj.data.vertices)
            total_faces += len(obj.data.polygons)
    print(f"LOWPOLY_STATS verts={total_verts} faces={total_faces}")

    os.makedirs("public/models", exist_ok=True)
    os.makedirs("godot_project/assets", exist_ok=True)
    os.makedirs("public/assets", exist_ok=True)
    os.makedirs("/tmp", exist_ok=True)

    blend_path = os.path.abspath("public/models/challenger_rt.blend")
    glb_path = os.path.abspath("public/models/challenger_rt.glb")
    godot_glb_path = os.path.abspath("godot_project/assets/challenger_rt.glb")

    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
    )
    import shutil
    shutil.copyfile(glb_path, godot_glb_path)
    print("EXPORTED_LOWPOLY_GLB_SUCCESS to public and godot assets")

    _, cam = setup_studio_preview_scene()
    look_at(cam, (4.15, -4.95, 1.52), (0.0, -0.15, 0.56))
    bpy.context.scene.render.filepath = os.path.abspath("public/assets/blender_preview_front.png")
    bpy.ops.render.render(write_still=True)

    look_at(cam, (-4.15, 4.95, 1.58), (0.0, 0.25, 0.56))
    bpy.context.scene.render.filepath = os.path.abspath("public/assets/blender_preview_rear.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
