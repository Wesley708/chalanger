import bpy
import bmesh
import math
import os

def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def srgb_to_linear(rgba):
    def ch(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (ch(rgba[0]), ch(rgba[1]), ch(rgba[2]), rgba[3] if len(rgba) > 3 else 1.0)

def apply_flat_shading(obj):
    if obj.type != 'MESH':
        return
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = False
    mesh.use_auto_smooth = False

def create_flat_mat(name, srgb_color, roughness=0.88, metallic=0.02):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = srgb_to_linear(srgb_color)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
    return mat

def hash_val(x, y, z):
    n = math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return n - math.floor(n)

def make_faceted_rock(name, radius, scale_xyz, seed, z_offset, mats):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=radius, location=(0, 0, 0))
    obj = bpy.context.active_object
    obj.name = name

    mesh = obj.data
    for m in mats:
        mesh.materials.append(m)

    bm = bmesh.new()
    bm.from_mesh(mesh)
    for v in bm.verts:
        p = v.co.copy()
        n1 = math.sin(p.x * 1.9 + seed) * math.cos(p.y * 2.1 - seed * 0.7) * math.sin(p.z * 1.7 + seed * 1.3)
        n2 = abs(math.cos(p.x * 3.1 - p.z * 2.4 + seed * 1.9))
        disp = 0.78 + 0.24 * (n1 * 0.5 + 0.5) + 0.14 * n2
        p.x *= disp * scale_xyz[0]
        p.y *= disp * scale_xyz[1]
        p.z *= disp * scale_xyz[2]
        if p.z < -0.15 * radius * scale_xyz[2]:
            p.z = -0.15 * radius * scale_xyz[2] + (p.z + 0.15 * radius * scale_xyz[2]) * 0.22
        v.co = p

    bmesh.ops.split_edges(bm, edges=bm.edges[:])
    for f in bm.faces:
        f.smooth = False
        center = f.calc_center_median()
        h = hash_val(center.x + seed, center.y - seed, center.z)
        if h < 0.34:
            f.material_index = 0
        elif h < 0.68:
            f.material_index = 1
        else:
            f.material_index = 2

    bm.to_mesh(mesh)
    bm.free()
    mesh.use_auto_smooth = False
    mesh.update()
    obj.location = (0, 0, z_offset)
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    return obj

def join_objs(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        o.select_set(False)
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

def build_rock_boulder(out_path):
    """Single chunky faceted slate-gray boulder + small chip ("ROCHAS / PEDRAS")."""
    clean_scene()
    mats = [
        create_flat_mat("Mat_Rock_Light", (0.62, 0.65, 0.69, 1.0), roughness=0.86, metallic=0.03),
        create_flat_mat("Mat_Rock_Mid",   (0.55, 0.58, 0.62, 1.0), roughness=0.86, metallic=0.03),
        create_flat_mat("Mat_Rock_Dark",  (0.47, 0.50, 0.54, 1.0), roughness=0.88, metallic=0.03),
    ]

    main_boulder = make_faceted_rock("Main_Boulder", 1.15, (1.18, 1.02, 0.85), 2.1, 0.72, mats)
    chip = make_faceted_rock("Side_Chip", 0.42, (1.05, 0.95, 0.72), 7.4, 0.22, mats)
    chip.location = (1.05, -0.45, 0.0)
    chip.rotation_euler = (0.0, 0.0, 0.9)
    bpy.context.view_layer.objects.active = chip
    chip.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=False)
    chip.select_set(False)

    join_objs([main_boulder, chip], "Rock_Boulder")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_colors=False,
    )
    print(f"SUCCESS: Exported {out_path} ({os.path.getsize(out_path)} bytes)")

def build_rock_cluster(out_path):
    """Multi-rock faceted outcrop vignette matching reference ("ROCHAS / PEDRAS")."""
    clean_scene()
    mats = [
        create_flat_mat("Mat_Rock_Light", (0.62, 0.65, 0.69, 1.0), roughness=0.86, metallic=0.03),
        create_flat_mat("Mat_Rock_Mid",   (0.55, 0.58, 0.62, 1.0), roughness=0.86, metallic=0.03),
        create_flat_mat("Mat_Rock_Dark",  (0.47, 0.50, 0.54, 1.0), roughness=0.88, metallic=0.03),
    ]

    specs = [
        ("Rock_Center", 1.35, (1.15, 1.00, 1.12), 1.3, ( 0.00,  0.20, 0.95), (0.0, 0.0, 0.2)),
        ("Rock_Left",   1.02, (1.10, 0.95, 0.86), 4.7, (-1.55, -0.35, 0.58), (0.1, 0.0, 1.1)),
        ("Rock_Right",  0.88, (1.12, 1.05, 0.76), 8.2, ( 1.48, -0.42, 0.45), (0.0, 0.1, 2.3)),
        ("Rock_Front",  0.48, (1.05, 0.90, 0.68), 5.9, (-0.15, -1.10, 0.22), (0.0, 0.0, 0.7)),
    ]
    objs = []
    for rname, rad, scl, sd, loc, rot in specs:
        r = make_faceted_rock(rname, rad, scl, sd, loc[2], mats)
        r.location = (loc[0], loc[1], 0.0)
        r.rotation_euler = rot
        bpy.context.view_layer.objects.active = r
        r.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=False)
        r.select_set(False)
        objs.append(r)

    join_objs(objs, "Rock_Cluster")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_colors=False,
    )
    print(f"SUCCESS: Exported {out_path} ({os.path.getsize(out_path)} bytes)")

def build_canyon_mesa(out_path):
    """Z-up Low-Poly Faceted Canyon Mesa / Craggy Bluff (~26m wide, 19m tall)."""
    clean_scene()
    mats = [
        create_flat_mat("Mat_Mesa_Ochre", (0.58, 0.44, 0.31, 1.0), roughness=0.90, metallic=0.02),
        create_flat_mat("Mat_Mesa_Slate", (0.49, 0.51, 0.55, 1.0), roughness=0.88, metallic=0.02),
        create_flat_mat("Mat_Mesa_Crest", (0.76, 0.73, 0.67, 1.0), roughness=0.86, metallic=0.02),
    ]

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=13.0, location=(0, 0, 0))
    obj = bpy.context.active_object
    obj.name = "Canyon_Mesa"
    mesh = obj.data
    for m in mats:
        mesh.materials.append(m)

    bm = bmesh.new()
    bm.from_mesh(mesh)
    for v in bm.verts:
        p = v.co.copy()
        if p.z < 0.0:
            p.z *= 0.22
        else:
            t_h = min(1.0, p.z / 13.0)
            taper = 1.0 - 0.58 * (t_h ** 1.1)
            crag = 0.80 + 0.26 * math.sin(p.x * 0.28 + 1.1) * math.cos(p.y * 0.28 - 0.7)
            p.x *= taper * crag
            p.y *= taper * crag * 0.88
            p.z = p.z * 1.45 * (0.85 + 0.20 * abs(math.cos(p.x * 0.15 + p.y * 0.15)))
        v.co = p

    bmesh.ops.split_edges(bm, edges=bm.edges[:])
    for f in bm.faces:
        f.smooth = False
        center = f.calc_center_median()
        if center.z < 5.5:
            f.material_index = 0
        elif center.z < 14.5:
            f.material_index = 1
        else:
            f.material_index = 2

    bm.to_mesh(mesh)
    bm.free()
    mesh.use_auto_smooth = False
    mesh.update()

    obj.location = (0, 0, 2.0)
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_colors=False,
    )
    print(f"SUCCESS: Exported {out_path} ({os.path.getsize(out_path)} bytes)")

def build_mountain_range(out_path):
    """
    Z-up Low-Poly Cordillera Mountain Range ("CORDILHEIRA / MONTANHAS"):
    - Crisp faceted triangulated massif (~460m wide x 285m deep x 176m tall)
    - Uses 6 clean flat PBR materials (Ochre, Ochre-Slate, Sage, Slate, Slate-Dark, Snow)
      for crisp faceted shading and zero vertex-color bleeding
    - Grid vertices snapped to peak tips for sharp pyramidal silhouettes matching reference
    """
    clean_scene()
    mats = [
        create_flat_mat("Mat_Mtn_Ochre",     (0.58, 0.44, 0.31, 1.0), roughness=0.92, metallic=0.02),
        create_flat_mat("Mat_Mtn_OchreMid",  (0.53, 0.45, 0.39, 1.0), roughness=0.90, metallic=0.02),
        create_flat_mat("Mat_Mtn_Sage",      (0.45, 0.56, 0.43, 1.0), roughness=0.88, metallic=0.02),
        create_flat_mat("Mat_Mtn_Slate",     (0.48, 0.50, 0.54, 1.0), roughness=0.88, metallic=0.02),
        create_flat_mat("Mat_Mtn_SlateDark", (0.41, 0.43, 0.48, 1.0), roughness=0.88, metallic=0.02),
        create_flat_mat("Mat_Mtn_Snow",      (0.87, 0.84, 0.77, 1.0), roughness=0.82, metallic=0.02),
    ]

    nx, ny = 16, 10
    w, d = 460.0, 285.0

    # Peak definitions: (x, y, height, rx, ry)
    # In Z-up Blender, -Y faces the front preview camera; in Babylon Y-up (+Y up), -Y becomes +Z.
    rock_peaks = [
        (   8.0, -14.0, 176.0,  86.0,  72.0),  # Tall central sharp peak
        (-120.0, -24.0, 122.0,  74.0,  64.0),  # Left medium sharp peak
        ( 132.0, -22.0, 104.0,  70.0,  62.0),  # Right medium-small sharp peak
    ]
    green_ridges = [
        (-168.0,  50.0,  96.0, 112.0,  82.0),  # Back-left sage green ridge
        ( 166.0,  46.0,  88.0, 110.0,  82.0),  # Back-right sage green ridge
        ( -10.0,  62.0, 106.0, 128.0,  76.0),  # Center-back sage green ridge
    ]

    # Precompute base jittered XY grid
    grid_xy = []
    for iy in range(ny + 1):
        vy = iy / ny
        norm_y = (vy - 0.5) * 2.0
        for ix in range(nx + 1):
            ux = ix / nx
            norm_x = (ux - 0.5) * 2.0
            x0 = norm_x * (w * 0.5)
            y0 = norm_y * (d * 0.5)
            jx = 0.0
            jy = 0.0
            if 0 < ix < nx and 0 < iy < ny:
                jx = (hash_val(ix * 1.7, iy * 3.1, 1.0) - 0.5) * (w / nx) * 0.44
                jy = (hash_val(ix * 2.3, iy * 1.9, 5.0) - 0.5) * (d / ny) * 0.44
            grid_xy.append([x0 + jx, y0 + jy, norm_x, norm_y])

    # Snap closest interior vertex to each peak & green ridge summit for sharp tips
    stride = nx + 1
    for px, py, _ph, _prx, _pry in rock_peaks + green_ridges:
        best_idx = -1
        best_d = 1e9
        for iy in range(1, ny):
            for ix in range(1, nx):
                idx = iy * stride + ix
                gx, gy, _, _ = grid_xy[idx]
                dist = math.hypot(gx - px, gy - py)
                if dist < best_d:
                    best_d = dist
                    best_idx = idx
        if best_idx >= 0:
            grid_xy[best_idx][0] = px
            grid_xy[best_idx][1] = py

    verts = []
    vert_r = []
    for idx, (x, y, norm_x, norm_y) in enumerate(grid_xy):
        ix = idx % stride
        iy = idx // stride
        edge_r = math.hypot(norm_x, norm_y)
        mask = max(0.0, 1.0 - max(0.0, (edge_r - 0.24) / 0.74))

        max_z = 0.0
        for px, py, ph, prx, pry in rock_peaks + green_ridges:
            dx = (x - px) / prx
            dy = (y - py) / pry
            dist = math.hypot(dx, dy)
            if dist < 1.32:
                ridge = max(0.0, 1.0 - dist / 1.32)
                ang_rib = 1.0 if dist < 0.02 else (1.0 + 0.13 * math.cos(math.atan2(dy, dx) * 5.0 + px * 0.04))
                pz = ph * (ridge ** 1.36) * ang_rib
                if pz > max_z:
                    max_z = pz

        sub = 6.0 * hash_val(ix * 0.7, iy * 0.9, 9.0) * mask
        skirt_drop = -5.5 * max(0.0, min(1.0, (edge_r - 0.78) / 0.22))
        z = skirt_drop + (max_z + sub) * (0.12 + 0.88 * mask)
        if edge_r >= 0.98:
            z = -5.5
        verts.append((x, y, z))
        vert_r.append(edge_r)

    faces = []
    for iy in range(ny):
        for ix in range(nx):
            a = iy * stride + ix
            b = a + 1
            c = a + stride
            d_idx = c + 1
            if min(vert_r[a], vert_r[b], vert_r[c], vert_r[d_idx]) > 1.06:
                continue
            if (ix + iy) % 2 == 0:
                faces.append((a, b, d_idx))
                faces.append((a, d_idx, c))
            else:
                faces.append((a, b, c))
                faces.append((b, d_idx, c))

    mesh = bpy.data.meshes.new("Mountain_Range")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.validate()
    for m in mats:
        mesh.materials.append(m)

    bm = bmesh.new()
    bm.from_mesh(mesh)
    for v in list(bm.verts):
        if len(v.link_faces) == 0:
            bm.verts.remove(v)

    bmesh.ops.split_edges(bm, edges=bm.edges[:])
    for f in bm.faces:
        f.smooth = False
        center = f.calc_center_median()
        cx, cy, cz = center.x, center.y, center.z
        h_jit = hash_val(cx * 0.13, cy * 0.17, cz * 0.11)

        best_rock_w = 0.0
        best_snow_ratio = 0.0
        for px, py, ph, prx, pry in rock_peaks:
            dist = math.hypot((cx - px) / prx, (cy - py) / pry)
            if dist < 1.25:
                w_pk = 1.0 - dist / 1.25
                if w_pk > best_rock_w:
                    best_rock_w = w_pk
                if dist < 0.56:
                    best_snow_ratio = max(best_snow_ratio, cz / ph)

        best_green_w = 0.0
        for px, py, _ph, prx, pry in green_ridges:
            dist = math.hypot((cx - px) / prx, (cy - py) / pry)
            if dist < 1.25:
                best_green_w = max(best_green_w, 1.0 - dist / 1.25)

        if best_snow_ratio > 0.44 or cz > 106.0:
            f.material_index = 5  # Snow cream cap
        elif cy > 2.0 and best_green_w > 0.16 and best_rock_w < 0.55:
            f.material_index = 2  # Sage green back/shoulder ridge
        elif cz < 24.0:
            f.material_index = 0  # Dusty ochre base
        elif cz < 36.0 and best_rock_w < 0.64:
            f.material_index = 1  # Ochre-to-slate mid transition
        else:
            f.material_index = 3 if h_jit > 0.45 else 4  # Cool slate facets

    bm.to_mesh(mesh)
    bm.free()
    mesh.use_auto_smooth = False
    mesh.update()

    obj = bpy.data.objects.new("Mountain_Range", mesh)
    bpy.context.scene.collection.objects.link(obj)

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_colors=False,
    )
    print(f"SUCCESS: Exported {out_path} ({os.path.getsize(out_path)} bytes)")

def main():
    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    build_rock_boulder(os.path.join(out_dir, "rock_boulder.glb"))
    build_rock_cluster(os.path.join(out_dir, "rock_cluster.glb"))
    build_canyon_mesa(os.path.join(out_dir, "canyon_mesa.glb"))
    build_mountain_range(os.path.join(out_dir, "mountain_range.glb"))

if __name__ == "__main__":
    main()
