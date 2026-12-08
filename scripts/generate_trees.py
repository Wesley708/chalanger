import bpy
import math
import os
from mathutils import Vector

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

def create_vertex_color_mat(name, roughness=0.78, metallic=0.02):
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

def create_mat(name, srgb_color, roughness=0.78, metallic=0.02):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = srgb_to_linear(srgb_color)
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

def add_tapered_limb(name, p1, p2, r1, r2, sides, mat):
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    mid = (v1 + v2) * 0.5
    quat = diff.normalized().to_track_quat('Z', 'Y')
    bpy.ops.mesh.primitive_cone_add(
        vertices=sides,
        radius1=r1,
        radius2=r2,
        depth=length,
        end_fill_type='NGON',
        location=mid,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = quat
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def build_pine_tree(out_path):
    """
    Z-up Low-Poly Pine Tree ("PINHEIRO"):
    - 7-sided faceted warm brown trunk
    - 4 tiered 8-sided crisp conical foliage skirts
    - Origin strictly at (0, 0, 0) at ground base
    """
    clean_scene()
    mat_trunk = create_mat("Mat_Pine_Trunk", (0.45, 0.30, 0.19, 1.0), roughness=0.88, metallic=0.02)
    mat_canopy = create_vertex_color_mat("Mat_Pine_Canopy", roughness=0.76, metallic=0.02)

    add_tapered_limb("Pine_Trunk", (0, 0, -0.2), (0, 0, 4.2), 0.72, 0.34, 7, mat_trunk)

    # 4 tiered conical foliage skirts in deep conifer greens matching reference
    tiers = [
        (2.4,  7.2, 4.10, 1.45, 0.0,  (0.24, 0.42, 0.22, 1.0)),
        (5.5, 10.1, 3.35, 1.15, 0.22, (0.27, 0.46, 0.25, 1.0)),
        (8.6, 13.2, 2.55, 0.80, 0.45, (0.30, 0.50, 0.27, 1.0)),
        (11.6,16.8, 1.72, 0.03, 0.15, (0.33, 0.54, 0.29, 1.0)),
    ]
    canopy_parts = []
    for idx, (z0, z1, r_bot, r_top, yaw, col) in enumerate(tiers):
        h = z1 - z0
        zc = (z0 + z1) * 0.5
        bpy.ops.mesh.primitive_cone_add(
            vertices=8,
            radius1=r_bot,
            radius2=r_top,
            depth=h,
            end_fill_type='NGON',
            location=(0.0, 0.0, zc),
            rotation=(0.0, 0.0, yaw),
        )
        tier_obj = bpy.context.active_object
        tier_obj.name = f"Pine_Tier_{idx}"
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        tier_obj.data.materials.append(mat_canopy)
        set_uniform_vertex_color(tier_obj, col)
        apply_flat_shading(tier_obj)
        canopy_parts.append(tier_obj)

    join_objs(canopy_parts, "Pine_Canopy")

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

def build_leafy_tree(out_path):
    """
    Z-up Low-Poly Broadleaf Tree ("ÁRVORE FRONDOSA"):
    - Faceted brown flared trunk + 3 spreading branches
    - 6 overlapping faceted icosphere (subdivisions=1) foliage clusters perched on tips
    - Origin strictly at (0, 0, 0) at ground base
    """
    clean_scene()
    mat_trunk = create_mat("Mat_Leafy_Trunk", (0.48, 0.32, 0.20, 1.0), roughness=0.88, metallic=0.02)
    mat_canopy = create_vertex_color_mat("Mat_Leafy_Canopy", roughness=0.74, metallic=0.02)

    trunk_parts = [
        add_tapered_limb("Root_Flare", (0, 0, -0.2), (0, 0, 1.2), 0.92, 0.52, 6, mat_trunk),
        add_tapered_limb("Main_Stem",  (0, 0,  1.0), (0.05, 0.0, 5.6), 0.52, 0.34, 6, mat_trunk),
        add_tapered_limb("Branch_L",   (0.0, 0.0, 4.4), (-2.35, 0.65, 8.1), 0.32, 0.18, 6, mat_trunk),
        add_tapered_limb("Branch_R",   (0.0, 0.0, 4.8), ( 2.25,-0.75, 8.3), 0.30, 0.17, 6, mat_trunk),
        add_tapered_limb("Branch_B",   (0.0, 0.0, 5.1), ( 0.15, 2.05, 8.7), 0.28, 0.16, 6, mat_trunk),
        add_tapered_limb("Branch_Top", (0.0, 0.0, 5.4), (-0.15,-0.35, 9.4), 0.26, 0.14, 6, mat_trunk),
    ]
    join_objs(trunk_parts, "Leafy_Trunk")

    clusters = [
        ((-2.55,  0.75,  8.7), (2.15, 2.05, 1.85), (0.1, 0.4, 0.2), (0.36, 0.60, 0.25, 1.0)),
        (( 2.45, -0.85,  8.9), (2.25, 2.10, 1.95), (0.3, 0.1, 0.9), (0.41, 0.65, 0.28, 1.0)),
        (( 0.20,  2.25,  9.3), (2.10, 1.95, 1.80), (0.5, 0.2, 1.4), (0.31, 0.54, 0.22, 1.0)),
        ((-0.25, -1.75,  9.1), (1.95, 1.90, 1.75), (0.2, 0.6, 2.1), (0.38, 0.62, 0.26, 1.0)),
        (( 0.05,  0.10, 11.4), (2.85, 2.70, 2.40), (0.0, 0.3, 0.7), (0.44, 0.68, 0.30, 1.0)),
        ((-1.20, -0.40, 10.2), (1.85, 1.80, 1.65), (0.4, 0.2, 1.8), (0.34, 0.57, 0.24, 1.0)),
    ]
    canopy_parts = []
    for idx, (loc, scl, rot, col) in enumerate(clusters):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.0, location=loc, rotation=rot)
        ico = bpy.context.active_object
        ico.name = f"Leafy_Cluster_{idx}"
        ico.scale = scl
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        ico.data.materials.append(mat_canopy)
        set_uniform_vertex_color(ico, col)
        apply_flat_shading(ico)
        canopy_parts.append(ico)

    join_objs(canopy_parts, "Leafy_Canopy")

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

def main():
    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    build_pine_tree(os.path.join(out_dir, "pine_tree.glb"))
    build_leafy_tree(os.path.join(out_dir, "leafy_tree.glb"))

if __name__ == "__main__":
    main()
