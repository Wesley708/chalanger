import bpy
import os

def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def apply_flat_shading(obj):
    if obj.type != 'MESH':
        return
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = False
    mesh.use_auto_smooth = False

def create_mat(name, base_color=(0.7, 0.72, 0.74, 1.0), roughness=0.45, metallic=0.65):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = base_color
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = metallic
    return mat

def add_box(name, loc, size, mat):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    obj.scale = (size[0] * 0.5, size[1] * 0.5, size[2] * 0.5)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def build_w_beam_mesh(name, length, mat):
    """
    Corrugated W-beam steel guardrail running along Blender Y (-length/2 .. +length/2),
    height along Blender Z (0.42m .. 0.78m), facing trackside +X_bl (-X_babylon).
    """
    mesh = bpy.data.meshes.new(name)
    hl = length * 0.5
    thick = 0.024

    # Front (+X) and back (-X) contour points of a classic W-beam corrugation
    front_pts = [
        (0.03, 0.40),
        (0.16, 0.47),
        (0.04, 0.56),
        (0.04, 0.64),
        (0.16, 0.73),
        (0.03, 0.80),
    ]
    back_pts = [(x - thick, z) for (x, z) in reversed(front_pts)]
    profile = front_pts + back_pts
    n = len(profile)

    verts = []
    for y in (-hl, hl):
        for (x, z) in profile:
            verts.append((x, y, z))

    faces = []
    # Longitudinal beam strips
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, n + i, n + j, j))

    # End caps (quad strips between front_pts and back_pts)
    half = len(front_pts)
    for i in range(half - 1):
        # Start cap (y = -hl)
        faces.append((i, i + 1, n - 2 - i, n - 1 - i))
        # End cap (y = +hl)
        faces.append((n + i, n + n - 1 - i, n + n - 2 - i, n + i + 1))

    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.validate()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def join_objs(objs, name):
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

def build_guardrail_segment():
    clean_scene()

    mat_beam = create_mat("Mat_Guardrail_Beam", (0.76, 0.78, 0.80, 1.0), roughness=0.40, metallic=0.68)
    mat_post = create_mat("Mat_Guardrail_Post", (0.28, 0.30, 0.34, 1.0), roughness=0.55, metallic=0.55)

    length = 5.80  # Matches ~5.78m track sampling interval
    build_w_beam_mesh("Guardrail_Beam", length, mat_beam)

    post_objs = []
    post_ys = [-2.40, -0.80, 0.80, 2.40]
    for idx, py in enumerate(post_ys):
        # Vertical steel post rising slightly above W-beam top (0 .. 0.85m)
        post_objs.append(add_box(f"Post_{idx}", (-0.08, py, 0.425), (0.11, 0.11, 0.85), mat_post))
        # Base mounting plate
        post_objs.append(add_box(f"PostBase_{idx}", (-0.08, py, 0.02), (0.20, 0.20, 0.04), mat_post))
        # Spacer block attaching post to W-beam valley
        post_objs.append(add_box(f"Spacer_{idx}", (-0.01, py, 0.60), (0.09, 0.10, 0.20), mat_post))

    join_objs(post_objs, "Guardrail_Posts")

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "guardrail_segment.glb")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported Guardrail GLB to {out_path} (size: {os.path.getsize(out_path)} bytes)")

if __name__ == "__main__":
    build_guardrail_segment()
