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

def create_mat(name, base_color=(0.5, 0.5, 0.5, 1.0), roughness=0.75, metallic=0.02):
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

def add_curb_block(name, loc, width, length, height, mat):
    mesh = bpy.data.meshes.new(name)
    hw = width * 0.5
    hl = length * 0.5
    top_hw = width * 0.34
    top_hl = hl - 0.04
    verts = [
        (-hw, -hl, 0.0),
        ( hw, -hl, 0.0),
        ( hw,  hl, 0.0),
        (-hw,  hl, 0.0),
        (-hw, -hl, height * 0.35),
        ( hw, -hl, height * 0.35),
        ( hw,  hl, height * 0.35),
        (-hw,  hl, height * 0.35),
        (-top_hw, -top_hl, height),
        ( top_hw, -top_hl, height),
        ( top_hw,  top_hl, height),
        (-top_hw,  top_hl, height),
    ]
    faces = [
        (0, 3, 2, 1),
        (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7),
        (4, 5, 9, 8), (5, 6, 10, 9), (6, 7, 11, 10), (7, 4, 8, 11),
        (8, 9, 10, 11),
    ]
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.validate()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def build_road_segment():
    clean_scene()

    mat_earth = create_mat("Mat_Road_EarthBase", (0.52, 0.41, 0.29, 1.0), roughness=0.92, metallic=0.0)
    mat_asphalt = create_mat("Mat_Road_Asphalt", (0.23, 0.24, 0.26, 1.0), roughness=0.84, metallic=0.02)
    mat_seam = create_mat("Mat_Road_Seam", (0.14, 0.15, 0.17, 1.0), roughness=0.90, metallic=0.0)
    mat_paint = create_mat("Mat_Road_LineWhite", (0.90, 0.91, 0.92, 1.0), roughness=0.62, metallic=0.02)
    mat_curb_red = create_mat("Mat_Curb_Red", (0.78, 0.14, 0.12, 1.0), roughness=0.58, metallic=0.02)
    mat_curb_white = create_mat("Mat_Curb_White", (0.88, 0.89, 0.90, 1.0), roughness=0.58, metallic=0.02)

    road_w = 14.4
    curb_w = 1.25
    total_w = road_w + curb_w
    length = 18.0

    # Warm tan earth subbase slab (Z: 0.0 -> 0.55)
    add_box("Road_EarthSubbase", (curb_w * 0.5, 0.0, 0.275), (total_w, length, 0.55), mat_earth)

    # Dark gray low-poly asphalt slab (Z: 0.55 -> 0.82)
    add_box("Road_AsphaltDeck", (0.0, 0.0, 0.685), (road_w, length, 0.27), mat_asphalt)

    # Subtle low-poly panel division lines on asphalt (2x3 tile seams)
    for sx in [-road_w * 0.5 + 0.02, 0.0, road_w * 0.5 - 0.02]:
        add_box(f"SeamLong_{sx:.2f}", (sx, 0.0, 0.822), (0.04, length, 0.006), mat_seam)
    for sy in [-3.0, 3.0]:
        add_box(f"SeamCross_{sy:.1f}", (0.0, sy, 0.822), (road_w, 0.05, 0.006), mat_seam)

    # Solid white outer edge lines
    edge_x = road_w * 0.5 - 0.72
    add_box("EdgeLine_L", (-edge_x, 0.0, 0.826), (0.28, length, 0.012), mat_paint)
    add_box("EdgeLine_R", ( edge_x, 0.0, 0.826), (0.28, length, 0.012), mat_paint)

    # 3 crisp white center dashes
    for dy in [-6.0, 0.0, 6.0]:
        add_box(f"CenterDash_{dy:.1f}", (0.0, dy, 0.828), (0.30, 3.2, 0.014), mat_paint)

    # Alternating raised low-poly red and white curbs along the right edge
    curb_x = road_w * 0.5 + curb_w * 0.5
    block_len = 2.0
    for idx in range(9):
        cy = -length * 0.5 + (idx + 0.5) * block_len
        mat = mat_curb_red if idx % 2 == 0 else mat_curb_white
        add_curb_block(f"SegmentCurb_{idx}", (curb_x, cy, 0.55), curb_w, block_len - 0.02, 0.34, mat)

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "road_segment.glb")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported Road Segment GLB to {out_path} (size: {os.path.getsize(out_path)} bytes)")

if __name__ == "__main__":
    build_road_segment()
