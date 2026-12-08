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

def create_mat(name, base_color=(0.6, 0.62, 0.65, 1.0), roughness=0.45, metallic=0.55):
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

def add_bar(name, p1, p2, tx, ty, mat):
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
    obj.scale = (tx * 0.5, ty * 0.5, length * 0.5)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def clip_diagonal_to_box(y0, y1, z0, z1, slope, b):
    """
    Clips line z = slope * y + b against rectangle [y0, y1] x [z0, z1].
    Returns ((ya, za), (yb, zb)) or None.
    """
    pts = []
    # Check y = y0 and y = y1
    for y in (y0, y1):
        z = slope * y + b
        if z0 - 1e-4 <= z <= z1 + 1e-4:
            pts.append((y, max(z0, min(z1, z))))
    # Check z = z0 and z = z1
    if abs(slope) > 1e-6:
        for z in (z0, z1):
            y = (z - b) / slope
            if y0 - 1e-4 <= y <= y1 + 1e-4:
                pts.append((max(y0, min(y1, y)), z))
    # Deduplicate close points
    uniq = []
    for p in pts:
        if all(math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3 for q in uniq):
            uniq.append(p)
    if len(uniq) >= 2:
        return uniq[0], uniq[1]
    return None

def join_objs(objs, name):
    if not objs:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.active_object
    res.name = name
    res.data.name = name
    apply_flat_shading(res)
    return res

def build_fence_system(filename, width, post_positions, post_height=1.75, overhang_len=0.58, overhang_deg=35.0):
    """
    Z-up Blender Low-Poly Framed Catch-Fence ("ALAMBRADO / TELA DE PROTEÇÃO"):
    - Y_bl: length along wall (-width/2 .. +width/2)
    - Z_bl: height (0.0 .. post_height + overhang)
    - +X_bl: overhang leans toward +X_bl (maps to trackside -X in Babylon!)
    """
    clean_scene()

    mat_frame = create_mat("Mat_Fence_Frame", (0.28, 0.30, 0.34, 1.0), roughness=0.48, metallic=0.62)
    mat_mesh = create_mat("Mat_Fence_Mesh", (0.64, 0.67, 0.70, 1.0), roughness=0.44, metallic=0.58)

    rad = math.radians(overhang_deg)
    over_dx = overhang_len * math.sin(rad)
    over_dz = overhang_len * math.cos(rad)

    frame_objs = []
    lattice_objs = []

    # 1. Sturdy Chunky Square Frame Posts & Cantilever Arms
    for idx, py in enumerate(post_positions):
        # Base mounting flange plate
        frame_objs.append(add_box(f"PostBase_{idx}", (0.0, py, 0.03), (0.24, 0.24, 0.06), mat_frame))
        # Main vertical square post
        frame_objs.append(add_box(f"VerticalPost_{idx}", (0.0, py, post_height * 0.5), (0.14, 0.14, post_height), mat_frame))
        # Upper bracket collar at bend knee
        frame_objs.append(add_box(f"KneeCollar_{idx}", (0.0, py, post_height), (0.20, 0.20, 0.14), mat_frame))
        # Angled forward cantilever bracket arm leaning toward track (+X_bl -> -X_babylon)
        frame_objs.append(add_bar(
            f"CantileverArm_{idx}",
            (0.0, py, post_height),
            (over_dx, py, post_height + over_dz),
            0.12,
            0.14,
            mat_frame,
        ))
        # Top cap block on cantilever tip
        frame_objs.append(add_box(f"ArmTip_{idx}", (over_dx, py, post_height + over_dz), (0.16, 0.18, 0.08), mat_frame))

    # 2. Horizontal Frame Rails connecting posts cleanly
    half_w = width * 0.5
    for rname, rx, rz, rt in [
        ("BottomRail", 0.0, 0.08, 0.09),
        ("MidRail",    0.0, post_height * 0.52, 0.07),
        ("KneeRail",   0.0, post_height - 0.04, 0.10),
        ("TopRail",    over_dx, post_height + over_dz, 0.09),
    ]:
        frame_objs.append(add_box(rname, (rx, 0.0, rz), (0.10, width, rt), mat_frame))

    # 3. 3D Low-Poly Diamond Lattice Bars inside every bay
    sorted_posts = sorted(post_positions)
    bays = []
    if sorted_posts[0] > -half_w + 0.15:
        bays.append((-half_w, sorted_posts[0]))
    for i in range(len(sorted_posts) - 1):
        bays.append((sorted_posts[i], sorted_posts[i + 1]))
    if sorted_posts[-1] < half_w - 0.15:
        bays.append((sorted_posts[-1], half_w))

    pitch = 0.44  # Spacing between diagonal diamond strips
    z_bot = 0.10
    z_top = post_height - 0.06
    slope = 1.05

    for b_idx, (by0, by1) in enumerate(bays):
        y0 = by0 + 0.06
        y1 = by1 - 0.06
        if y1 <= y0 + 0.15:
            continue

        # Vertical bay diamond grid
        min_b = z_bot - slope * y1
        max_b = z_top - slope * y0
        n_lines = int((max_b - min_b) / pitch) + 1
        for k in range(n_lines):
            b_val = min_b + (k + 0.5) * pitch
            seg = clip_diagonal_to_box(y0, y1, z_bot, z_top, slope, b_val)
            if seg:
                (ya, za), (yb, zb) = seg
                lattice_objs.append(add_bar(f"DiaF_{b_idx}_{k}", (0.0, ya, za), (0.0, yb, zb), 0.032, 0.032, mat_mesh))

        min_b2 = z_bot + slope * y0
        max_b2 = z_top + slope * y1
        n_lines2 = int((max_b2 - min_b2) / pitch) + 1
        for k in range(n_lines2):
            b_val = min_b2 + (k + 0.5) * pitch
            seg = clip_diagonal_to_box(y0, y1, z_bot, z_top, -slope, b_val)
            if seg:
                (ya, za), (yb, zb) = seg
                lattice_objs.append(add_bar(f"DiaB_{b_idx}_{k}", (0.0, ya, za), (0.0, yb, zb), 0.032, 0.032, mat_mesh))

        # Angled upper cantilever diamond crossbars
        step_y = 0.48
        cy = y0 + step_y * 0.5
        k = 0
        while cy + step_y * 0.4 < y1:
            lattice_objs.append(add_bar(
                f"OverDiaA_{b_idx}_{k}",
                (0.0, cy - step_y * 0.45, post_height),
                (over_dx, cy + step_y * 0.45, post_height + over_dz),
                0.030, 0.030, mat_mesh
            ))
            lattice_objs.append(add_bar(
                f"OverDiaB_{b_idx}_{k}",
                (0.0, cy + step_y * 0.45, post_height),
                (over_dx, cy - step_y * 0.45, post_height + over_dz),
                0.030, 0.030, mat_mesh
            ))
            cy += step_y
            k += 1

    join_objs(frame_objs, "CatchFence_Frame")
    join_objs(lattice_objs, "CatchFence_Lattice")

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, filename)

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported {filename} to {out_path} (size: {os.path.getsize(out_path)} bytes)")

def main():
    # 1. Standard Trackside Modular Catch-Fence Segment (5.2m wide, 3 bays matching image)
    build_fence_system("catch_fence_segment.glb", width=5.2, post_positions=[-2.50, -0.85, 0.85, 2.50], post_height=1.72)

    # 2. Continuous FIA Catch Fence atop the Pit Wall (60.0m wide)
    pit_posts = [float(z) for z in range(-30, 31, 3)]
    build_fence_system("pit_wall_fence.glb", width=60.0, post_positions=pit_posts, post_height=1.80)

    # 3. Trackside Grandstand Spectator Debris Catch Fence (30.0m wide)
    gs_posts = [float(z) for z in range(-15, 16, 3)]
    build_fence_system("grandstand_fence.glb", width=30.0, post_positions=gs_posts, post_height=2.05)

    # 4. West Pit-Entry Flanking South Catch Fence (8.2m wide)
    build_fence_system("west_pit_fence_south.glb", width=8.2, post_positions=[-4.0, -1.35, 1.35, 4.0], post_height=1.72)

    # 5. West Pit-Entry Flanking North Catch Fence (18.0m wide)
    wn_posts = [float(z) for z in range(-9, 10, 3)]
    build_fence_system("west_pit_fence_north.glb", width=18.0, post_positions=wn_posts, post_height=1.72)

if __name__ == "__main__":
    main()
