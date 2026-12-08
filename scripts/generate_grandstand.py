import bpy
import math
import os
from mathutils import Vector

def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def apply_flat_shading(obj):
    if obj.type != 'MESH':
        return
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = False
    mesh.use_auto_smooth = False

def create_mat(name, base_color=(0.72, 0.74, 0.76, 1.0), roughness=0.78, metallic=0.05):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = base_color
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = metallic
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

def add_strut(name, p1, p2, w, d, mat):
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
    obj.scale = (w * 0.5, d * 0.5, length * 0.5)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def build_grandstand():
    clean_scene()

    mat_concrete = create_mat("Mat_GS_Concrete", (0.72, 0.74, 0.76, 1.0), roughness=0.84, metallic=0.04)
    mat_concrete_mid = create_mat("Mat_GS_ConcreteMid", (0.58, 0.60, 0.63, 1.0), roughness=0.82, metallic=0.05)
    mat_steel_dark = create_mat("Mat_GS_SteelDark", (0.24, 0.27, 0.31, 1.0), roughness=0.46, metallic=0.62)
    mat_roof = create_mat("Mat_GS_Roof", (0.70, 0.72, 0.75, 1.0), roughness=0.62, metallic=0.18)

    # Coordinate convention (Z-up Blender):
    # X_bl = width (-15.8 .. +15.8 = 31.6m)
    # Y_bl = depth (+5.4 front trackside -> -5.4 rear)
    # Z_bl = height (0 .. 9.1m)

    width = 31.6
    deck_z_bot = 1.95
    deck_z_top = 2.45

    # 1. Elevated Concrete Pier Columns (front, mid, rear)
    pier_xs = [-14.8, -7.6, -2.1, 2.1, 7.6, 14.8]
    pier_ys = [4.7, -0.2, -4.7]
    for px in pier_xs:
        for py in pier_ys:
            add_box(f"Pier_{px:.1f}_{py:.1f}", (px, py, deck_z_bot * 0.5), (0.62, 0.62, deck_z_bot), mat_concrete)
            add_box(f"PierFoot_{px:.1f}_{py:.1f}", (px, py, 0.12), (0.82, 0.82, 0.24), mat_concrete_mid)

    # 2. Main Elevated Concrete Deck Slab + Panel Seam Lines
    add_box("DeckSlab", (0.0, 0.0, (deck_z_bot + deck_z_top) * 0.5), (width, 10.6, deck_z_top - deck_z_bot), mat_concrete)
    for sx in [-7.6, 0.0, 7.6]:
        add_box(f"DeckSeam_{sx:.1f}", (sx, 3.6, deck_z_top + 0.01), (0.08, 3.4, 0.03), mat_steel_dark)

    # 3. Tiered Concrete Bleacher Steps (Left & Right Wings leaving Center Stair Aisle)
    # 5 tiers stepping up from front (y=+1.9) to back (y=-4.9)
    num_tiers = 5
    tier_depth = 1.36
    tier_rise = 0.64
    aisle_half_w = 1.85
    wing_w = (width * 0.5 - 0.35) - aisle_half_w
    wing_center_x = aisle_half_w + wing_w * 0.5

    for t in range(num_tiers):
        y_center = 1.65 - t * tier_depth
        z_top = deck_z_top + (t + 1) * tier_rise
        z_h = (t + 1) * tier_rise
        z_center = deck_z_top + z_h * 0.5

        for side_sign in (-1.0, 1.0):
            add_box(
                f"BleacherTier_{t}_{side_sign:+.0f}",
                (side_sign * wing_center_x, y_center, z_center),
                (wing_w, tier_depth + 0.02, z_h),
                mat_concrete if t % 2 == 0 else mat_concrete_mid,
            )
            # Subtle concrete bench riser lip
            add_box(
                f"BenchCap_{t}_{side_sign:+.0f}",
                (side_sign * wing_center_x, y_center + 0.12, z_top + 0.05),
                (wing_w - 0.10, 0.56, 0.10),
                mat_concrete,
            )

    # Side concrete end cheek walls + rear parapet back wall
    for side_sign in (-1.0, 1.0):
        add_box(f"SideWall_{side_sign:+.0f}", (side_sign * (width * 0.5 - 0.25), -1.5, 4.2), (0.50, 7.6, 3.6), mat_concrete)
    add_box("RearParapet", (0.0, -5.05, 4.55), (width, 0.52, 4.20), mat_concrete_mid)

    # 4. Central Stepped Concrete Staircase (rising cleanly up center aisle & landing)
    stair_w = aisle_half_w * 2.0 - 0.24
    num_steps = 10
    for s in range(num_steps):
        frac = (s + 0.5) / num_steps
        sy = 2.55 - frac * 7.20
        sz_top = deck_z_top + frac * (num_tiers * tier_rise)
        sz_h = sz_top - deck_z_bot
        add_box(f"CenterStep_{s}", (0.0, sy, deck_z_bot + sz_h * 0.5), (stair_w, 0.78, sz_h), mat_concrete if s % 2 == 0 else mat_concrete_mid)

    # Stepped aisle cheek curbs + center handrail
    for side_sign in (-1.0, 1.0):
        add_strut(
            f"AisleCurb_{side_sign:+.0f}",
            (side_sign * (aisle_half_w - 0.04), 2.55, deck_z_top + 0.15),
            (side_sign * (aisle_half_w - 0.04), -4.55, deck_z_top + num_tiers * tier_rise + 0.15),
            0.22,
            0.34,
            mat_concrete,
        )
    add_strut("CenterHandrail", (0.0, 2.35, deck_z_top + 0.92), (0.0, -4.45, deck_z_top + num_tiers * tier_rise + 0.92), 0.10, 0.10, mat_steel_dark)
    for hy, hz in [(2.2, deck_z_top + 0.45), (-1.1, deck_z_top + 2.05), (-4.3, deck_z_top + 3.55)]:
        add_box(f"HandrailPost_{hy:.1f}", (0.0, hy, hz), (0.10, 0.10, 1.05), mat_steel_dark)

    # 5. Dark Steel Canopy Support Columns + Diagonal Braces + Sloped Canopy Roof
    # Roof slopes up toward trackside front (+Y = +5.6 -> z = 8.95) and down at back (-Y = -5.5 -> z = 7.25)
    roof_pitch = math.atan2(8.95 - 7.25, 11.1)  # ~8.7 degrees
    def roof_z_at(y):
        t = (y - (-5.5)) / 11.1
        return 7.25 + t * (8.95 - 7.25)

    col_xs = [-15.2, -5.1, 5.1, 15.2]
    for cx in col_xs:
        # Front tall dark steel column on deck edge
        fz = roof_z_at(4.8)
        add_strut(f"FrontCol_{cx:.1f}", (cx, 4.8, deck_z_top), (cx, 4.8, fz), 0.34, 0.34, mat_steel_dark)
        # Rear steel column rising from top concrete parapet
        bz = roof_z_at(-4.8)
        add_strut(f"RearCol_{cx:.1f}", (cx, -4.8, 5.8), (cx, -4.8, bz), 0.34, 0.34, mat_steel_dark)
        # Overhead pitched steel rafter beam connecting rear to front column
        add_strut(f"Rafter_{cx:.1f}", (cx, -5.2, roof_z_at(-5.2) - 0.16), (cx, 5.2, roof_z_at(5.2) - 0.16), 0.24, 0.32, mat_steel_dark)
        # Diagonal knee brace on front & side eaves matching reference silhouette
        add_strut(f"KneeBraceF_{cx:.1f}", (cx, 4.8, fz - 1.55), (cx, 3.2, roof_z_at(3.2) - 0.20), 0.16, 0.16, mat_steel_dark)
        add_strut(f"KneeBraceR_{cx:.1f}", (cx, -4.8, bz - 1.25), (cx, -3.2, roof_z_at(-3.2) - 0.20), 0.16, 0.16, mat_steel_dark)

    # Outer side diagonal X/V bracing on left and right gable frames
    for side_x in (-15.2, 15.2):
        add_strut(f"SideBrace_{side_x:.1f}", (side_x, 4.8, 5.2), (side_x, -4.8, 6.2), 0.16, 0.16, mat_steel_dark)

    # Sloped low-poly canopy roof deck + fascia trim
    roof_center_z = (8.95 + 7.25) * 0.5
    add_box("CanopyRoof", (0.0, 0.05, roof_center_z + 0.12), (width + 1.0, 11.4, 0.34), mat_roof, rot=(roof_pitch, 0.0, 0.0))
    add_box("CanopySeam", (0.0, 0.05, roof_center_z + 0.30), (0.10, 11.4, 0.04), mat_steel_dark, rot=(roof_pitch, 0.0, 0.0))
    add_box("CanopyFasciaF", (0.0, 5.65, 8.95), (width + 1.0, 0.22, 0.42), mat_steel_dark, rot=(roof_pitch, 0.0, 0.0))

    # Join by material cleanly
    for mat in list(bpy.data.materials):
        objs = [o for o in bpy.context.scene.objects if o.type == 'MESH' and len(o.data.materials) > 0 and o.data.materials[0] == mat]
        if len(objs) > 0:
            bpy.ops.object.select_all(action='DESELECT')
            for o in objs:
                o.select_set(True)
            bpy.context.view_layer.objects.active = objs[0]
            if len(objs) > 1:
                bpy.ops.object.join()
            joined = bpy.context.active_object
            joined.name = f"Grandstand_{mat.name.replace('Mat_GS_', '')}"
            joined.data.name = joined.name
            apply_flat_shading(joined)

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "grandstand.glb")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported Low-Poly Grandstand GLB to {out_path} (size: {os.path.getsize(out_path)} bytes)")

if __name__ == "__main__":
    build_grandstand()
