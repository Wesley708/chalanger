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

def create_mat(name, base_color=(0.8, 0.8, 0.8, 1.0), roughness=0.55, metallic=0.04):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = base_color
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = metallic
    return mat

def build_chamfered_curb_block(name, width, length, height, mat):
    """
    Creates a single low-poly trapezoidal chamfered curb block centered at origin along X & Y,
    sitting on Z = 0 .. height (Blender Z-up -> glTF Y-up).
    """
    mesh = bpy.data.meshes.new(name)
    hw = width * 0.5
    hl = length * 0.5
    top_hw = width * 0.34
    top_hl = hl - 0.06
    base_z = 0.0
    mid_z = height * 0.35
    top_z = height

    # Outer skirt base (0..3), lower chamfer shoulder (4..7), raised flat crown (8..11)
    verts = [
        (-hw, -hl, base_z),       # 0
        ( hw, -hl, base_z),       # 1
        ( hw,  hl, base_z),       # 2
        (-hw,  hl, base_z),       # 3
        (-hw, -hl, mid_z),        # 4
        ( hw, -hl, mid_z),        # 5
        ( hw,  hl, mid_z),        # 6
        (-hw,  hl, mid_z),        # 7
        (-top_hw, -top_hl, top_z),# 8
        ( top_hw, -top_hl, top_z),# 9
        ( top_hw,  top_hl, top_z),# 10
        (-top_hw,  top_hl, top_z),# 11
    ]

    faces = [
        # Bottom
        (0, 3, 2, 1),
        # Lower vertical perimeter skirt
        (0, 1, 5, 4),
        (1, 2, 6, 5),
        (2, 3, 7, 6),
        (3, 0, 4, 7),
        # Angled low-poly sloped sides & end bevels
        (4, 5, 9, 8),
        (5, 6, 10, 9),
        (6, 7, 11, 10),
        (7, 4, 8, 11),
        # Flat top face
        (8, 9, 10, 11),
    ]

    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.validate()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def build_curb_segment():
    clean_scene()

    # Low-poly matte painted concrete colors matching reference image
    mat_red = create_mat("Mat_Curb_Red", (0.78, 0.14, 0.12, 1.0), roughness=0.58, metallic=0.02)
    mat_white = create_mat("Mat_Curb_White", (0.88, 0.89, 0.90, 1.0), roughness=0.58, metallic=0.02)

    width = 1.24   # X width across shoulder
    length = 4.46  # Y length matching track ribbon segment pitch
    height = 0.15  # Z height upwards in Blender (Y-up in Babylon)

    build_chamfered_curb_block("CurbRed", width, length, height, mat_red)
    build_chamfered_curb_block("CurbWhite", width, length, height, mat_white)

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "track_curbs.glb")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported Track Curbs GLB to {out_path} (size: {os.path.getsize(out_path)} bytes)")

if __name__ == "__main__":
    build_curb_segment()
