import bpy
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

def create_vertex_color_mat(name, roughness=0.76, metallic=0.02):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    vcol = nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat

def set_uniform_vertex_color(obj, srgb_rgba):
    lin = srgb_to_linear(srgb_rgba)
    mesh = obj.data
    if not mesh.color_attributes:
        mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    attr = mesh.color_attributes["Col"]
    for i in range(len(attr.data)):
        attr.data[i].color = lin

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

def build_bush_shrub(out_path):
    """
    Z-up Low-Poly Bush Cluster ("ARBUSTO"):
    - 5 overlapping faceted icosphere (subdivisions=1) foliage nuggets
    """
    clean_scene()
    mat = create_vertex_color_mat("Mat_Bush_Shrub", roughness=0.76, metallic=0.02)

    nuggets = [
        (( 0.00,  0.00, 0.56), (0.76, 0.72, 0.64), (0.2, 0.3, 0.5), (0.40, 0.65, 0.26, 1.0)),
        ((-0.58,  0.22, 0.42), (0.56, 0.52, 0.48), (0.6, 0.1, 1.2), (0.34, 0.57, 0.22, 1.0)),
        (( 0.56,  0.18, 0.44), (0.58, 0.54, 0.46), (0.4, 0.5, 2.1), (0.45, 0.70, 0.28, 1.0)),
        (( 0.12, -0.52, 0.40), (0.54, 0.50, 0.45), (0.1, 0.7, 0.9), (0.36, 0.60, 0.24, 1.0)),
        ((-0.18,  0.54, 0.38), (0.48, 0.46, 0.42), (0.8, 0.2, 1.7), (0.47, 0.72, 0.30, 1.0)),
    ]
    parts = []
    for idx, (loc, scl, rot, col) in enumerate(nuggets):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.0, location=loc, rotation=rot)
        ico = bpy.context.active_object
        ico.name = f"Bush_Nugget_{idx}"
        ico.scale = scl
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        ico.data.materials.append(mat)
        set_uniform_vertex_color(ico, col)
        apply_flat_shading(ico)
        parts.append(ico)

    join_objs(parts, "Bush_Shrub")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_colors=True,
    )
    print(f"SUCCESS: Exported {out_path} ({os.path.getsize(out_path)} bytes)")

def create_flat_mat(name, srgb_color, roughness=0.74, metallic=0.02):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = srgb_to_linear(srgb_color)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
    return mat

def create_faceted_blade(name, base_pos, yaw, tilt, height, width, thick, mat):
    mesh = bpy.data.meshes.new(name)
    w_mid = width * 0.5
    t_mid = thick * 0.5
    w_base = width * 0.32
    t_base = thick * 0.45

    verts = [
        (-w_base, 0.0,    0.0),
        ( w_base, 0.0,    0.0),
        ( 0.0,   -t_base, 0.0),
        ( 0.0,    t_base, 0.0),
        (-w_mid,  0.0,    height * 0.52),
        ( w_mid,  0.0,    height * 0.52),
        ( 0.0,   -t_mid,  height * 0.52),
        ( 0.0,    t_mid,  height * 0.52),
        ( 0.0,    0.0,    height),
    ]
    faces = [
        (0, 2, 6, 4),
        (2, 1, 5, 6),
        (1, 3, 7, 5),
        (3, 0, 4, 7),
        (4, 6, 8),
        (6, 5, 8),
        (5, 7, 8),
        (7, 4, 8),
        (0, 3, 1, 2),
    ]
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.validate()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)

    obj.rotation_euler = (tilt, 0.0, yaw)
    obj.location = base_pos
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.select_set(False)
    return obj

def build_grass_tuft(out_path):
    """
    Z-up Low-Poly Grass Tuft ("VEGETAÇÃO"):
    - 9 radiating faceted 3D angular grass blades fanning outward from center
    """
    clean_scene()
    mats = [
        create_flat_mat("Mat_Grass_Dark",   (0.29, 0.49, 0.21, 1.0), roughness=0.76, metallic=0.02),
        create_flat_mat("Mat_Grass_Mid",    (0.35, 0.57, 0.25, 1.0), roughness=0.74, metallic=0.02),
        create_flat_mat("Mat_Grass_Bright", (0.41, 0.64, 0.28, 1.0), roughness=0.72, metallic=0.02),
    ]

    blades_spec = [
        (( 0.00,  0.00, 0.0), 0.2, 0.14, 1.05, 0.24, 0.07, 1),
        (( 0.06,  0.04, 0.0), 1.4, 0.34, 0.96, 0.22, 0.06, 2),
        ((-0.07,  0.05, 0.0), 2.5, 0.42, 0.88, 0.22, 0.06, 0),
        ((-0.05, -0.06, 0.0), 3.7, 0.48, 0.82, 0.20, 0.06, 1),
        (( 0.07, -0.05, 0.0), 4.9, 0.38, 0.92, 0.21, 0.06, 0),
        (( 0.11,  0.02, 0.0), 0.8, 0.62, 0.70, 0.19, 0.05, 2),
        ((-0.11,  0.00, 0.0), 2.0, 0.66, 0.66, 0.19, 0.05, 0),
        (( 0.00,  0.11, 0.0), 3.1, 0.60, 0.72, 0.18, 0.05, 2),
        ((-0.02, -0.11, 0.0), 5.6, 0.64, 0.68, 0.18, 0.05, 1),
    ]
    parts = []
    for idx, (pos, yaw, tilt, h, w, th, mat_idx) in enumerate(blades_spec):
        parts.append(create_faceted_blade(f"Blade_{idx}", pos, yaw, tilt, h, w, th, mats[mat_idx]))

    join_objs(parts, "Grass_Tuft")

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
    build_bush_shrub(os.path.join(out_dir, "bush_shrub.glb"))
    build_grass_tuft(os.path.join(out_dir, "grass_tuft.glb"))

if __name__ == "__main__":
    main()
