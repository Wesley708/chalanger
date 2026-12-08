import bpy
import os
import numpy as np

def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def apply_flat_shading(obj):
    if obj.type != 'MESH':
        return
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = False
    mesh.use_auto_smooth = False

def create_mat(name, base_color=(0.7, 0.72, 0.74, 1.0), roughness=0.80, metallic=0.02):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = base_color
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = metallic
    return mat

# Compact 5x7 crisp bitmap font for "PATROCÍNIO" plaque
GLYPHS_5X7 = {
    'P': ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    'A': ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    'T': ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    'R': ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    'O': ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    'C': ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    'Í': ["00100", "01000", "01110", "00100", "00100", "00100", "01110"],
    'N': ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    'I': ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
}

def draw_rect(img, x0, y0, x1, y1, color):
    h, w, _ = img.shape
    cx0, cx1 = max(0, int(x0)), min(w, int(x1))
    cy0, cy1 = max(0, int(y0)), min(h, int(y1))
    if cx1 > cx0 and cy1 > cy0:
        img[cy0:cy1, cx0:cx1] = color

def draw_polygon(img, pts, color):
    h, w, _ = img.shape
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    min_x, max_x = max(0, int(min(xs))), min(w - 1, int(max(xs)) + 1)
    min_y, max_y = max(0, int(min(ys))), min(h - 1, int(max(ys)) + 1)
    n = len(pts)
    for y in range(min_y, max_y + 1):
        for x in range(min_x, max_x + 1):
            inside = False
            j = n - 1
            for i in range(n):
                xi, yi = pts[i]
                xj, yj = pts[j]
                if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / ((yj - yi) + 1e-9) + xi):
                    inside = not inside
                j = i
            if inside:
                img[y, x] = color

def create_barrier_sponsor_texture():
    """
    Generates a crisp 1024x128 RGBA texture matching the 2-panel graphic decals on the
    reference concrete barrier image:
    - Left block: Blue-framed "PATROCÍNIO" plaque
    - Right block: White framed geometric cards (Green hexagon + dark stripe, Yellow square + dark stripe)
    Note: numpy image row 0 is bottom in Blender UV space (v=0 at bottom, v=1 at top).
    """
    w, h = 1024, 128
    img = np.zeros((h, w, 4), dtype=np.float32)

    # Concrete panel base tone
    img[:, :] = (0.72, 0.74, 0.76, 1.0)

    dark_line = (0.14, 0.16, 0.18, 1.0)
    white_card = (0.90, 0.91, 0.92, 1.0)
    blue_outer = (0.28, 0.50, 0.72, 1.0)
    blue_inner = (0.42, 0.64, 0.85, 1.0)
    green_hex = (0.22, 0.62, 0.25, 1.0)
    yellow_sq = (0.82, 0.66, 0.18, 1.0)
    stripe_dark = (0.22, 0.24, 0.27, 1.0)

    # --- LEFT BLOCK (x = 0..512): "PATROCÍNIO" plaque ---
    draw_rect(img, 38, 16, 474, 112, dark_line)
    draw_rect(img, 42, 20, 470, 108, blue_outer)
    draw_rect(img, 50, 28, 462, 100, blue_inner)

    word = "PATROCÍNIO"
    scale_x = 6
    scale_y = 7
    char_step = 38
    start_x = 70
    base_y = 40
    for idx, ch in enumerate(word):
        glyph = GLYPHS_5X7.get(ch)
        if not glyph:
            continue
        gx = start_x + idx * char_step
        for r_idx, row in enumerate(glyph):
            # Flip vertically since row 0 in Blender image buffer is bottom
            vy = base_y + (6 - r_idx) * scale_y
            for c_idx, bit in enumerate(row):
                if bit == '1':
                    vx = gx + c_idx * scale_x
                    draw_rect(img, vx - 1, vy - 1, vx + scale_x + 1, vy + scale_y + 1, dark_line)
                    draw_rect(img, vx, vy, vx + scale_x, vy + scale_y, (0.95, 0.96, 0.98, 1.0))

    # --- RIGHT BLOCK (x = 512..1024): Two geometric icon + bar decal cards ---
    # Card 1: Green Hexagon + Dark Bar
    draw_rect(img, 542, 16, 756, 112, dark_line)
    draw_rect(img, 546, 20, 752, 108, white_card)
    cx1, cy1, r1 = 602, 64, 30
    hex_pts = [(cx1 + r1 * np.cos(np.deg2rad(60 * k + 30)), cy1 + r1 * np.sin(np.deg2rad(60 * k + 30))) for k in range(6)]
    hex_border = [(cx1 + (r1 + 4) * np.cos(np.deg2rad(60 * k + 30)), cy1 + (r1 + 4) * np.sin(np.deg2rad(60 * k + 30))) for k in range(6)]
    draw_polygon(img, hex_border, dark_line)
    draw_polygon(img, hex_pts, green_hex)
    draw_rect(img, 654, 54, 736, 74, dark_line)
    draw_rect(img, 656, 56, 734, 72, stripe_dark)

    # Card 2: Yellow Square + Dark Bar
    draw_rect(img, 780, 16, 994, 112, dark_line)
    draw_rect(img, 784, 20, 990, 108, white_card)
    draw_rect(img, 804, 34, 864, 94, dark_line)
    draw_rect(img, 808, 38, 860, 90, yellow_sq)
    draw_rect(img, 886, 54, 972, 74, dark_line)
    draw_rect(img, 888, 56, 970, 72, stripe_dark)

    bimg = bpy.data.images.new("JerseySponsorTex", width=w, height=h, alpha=True)
    bimg.pixels.foreach_set(img.ravel())
    bimg.pack()

    mat = bpy.data.materials.new(name="Mat_Jersey_Sponsor")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    tex_node = nodes.new("ShaderNodeTexImage")
    tex_node.image = bimg
    tex_node.interpolation = 'Linear'
    links.new(tex_node.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.58
    bsdf.inputs['Metallic'].default_value = 0.02
    return mat

def build_jersey_mesh(name, length, mat_concrete):
    """
    Z-up Blender concrete Jersey barrier (Type 50 low-poly faceted blocks):
    - X_bl: width (-0.31 .. +0.31), +X_bl maps to track-facing -X in Babylon!
    - Y_bl: length (-length/2 .. +length/2), divided into ~2.6-2.9m individual beveled concrete blocks
    - Z_bl: height (0.00 .. 1.05m) -> maps to +Y_up in Babylon!
    """
    mesh = bpy.data.meshes.new(name)
    num_blocks = max(1, round(length / 2.6))
    block_len = length / num_blocks
    gap = 0.03

    # Clean flat-shaded New Jersey profile (X, Z)
    profile = [
        (-0.31, 0.00), # 0: back bottom
        ( 0.31, 0.00), # 1: track bottom
        ( 0.31, 0.14), # 2: track foot
        ( 0.20, 0.34), # 3: track deflector knee
        ( 0.13, 0.96), # 4: track upper stem
        ( 0.09, 1.05), # 5: track top edge
        (-0.09, 1.05), # 6: back top edge
        (-0.13, 0.96), # 7: back upper stem
        (-0.20, 0.34), # 8: back deflector knee
        (-0.31, 0.14), # 9: back foot
    ]
    num_p = len(profile)

    verts = []
    faces = []

    for b in range(num_blocks):
        y0 = -length * 0.5 + b * block_len + gap * 0.5
        y1 = y0 + block_len - gap
        base_v = len(verts)

        for y in (y0, y1):
            for (x, z) in profile:
                verts.append((x, y, z))

        # Side faces along Y
        for i in range(num_p):
            i_next = (i + 1) % num_p
            v0 = base_v + i
            v1 = base_v + i_next
            v2 = base_v + num_p + i_next
            v3 = base_v + num_p + i
            faces.append((v0, v3, v2, v1))

        # Start & End caps of each concrete block (shows clean low-poly joint seams!)
        c0 = base_v
        c1 = base_v + num_p
        for i in range(1, num_p - 1):
            faces.append((c0, c0 + i, c0 + i + 1))
            faces.append((c1, c1 + i + 1, c1 + i))

    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.validate()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat_concrete)
    apply_flat_shading(obj)
    return obj

def build_sponsor_fascia(name, length, mat_sponsor):
    """
    Track-facing (+X_bl -> -X_babylon) sponsor & geometric decal panels on each concrete block face.
    """
    mesh = bpy.data.meshes.new(name)
    num_blocks = max(1, round(length / 2.6))
    block_len = length / num_blocks
    gap = 0.08
    eps = 0.008

    # Sloped upper stem coordinates: (0.20, 0.34) -> (0.13, 0.96)
    x_bot = 0.20 - 0.07 * ((0.38 - 0.34) / 0.62) + eps
    x_top = 0.20 - 0.07 * ((0.92 - 0.34) / 0.62) + eps

    verts = []
    faces = []
    uvs = []

    for b in range(num_blocks):
        y0 = -length * 0.5 + b * block_len + gap * 0.5
        y1 = y0 + block_len - gap
        vi = len(verts)

        verts.extend([
            (x_bot, y0, 0.38),
            (x_bot, y1, 0.38),
            (x_top, y1, 0.92),
            (x_top, y0, 0.92),
        ])
        faces.append((vi, vi + 1, vi + 2, vi + 3))

        # Alternate U between left half [0.0..0.5] ("PATROCÍNIO") and right half [0.5..1.0] (Hex+Square)
        u0 = 0.0 if (b % 2 == 0) else 0.5
        u1 = u0 + 0.5
        # U goes u0 -> u1 along y0 -> y1 so text reads left-to-right from trackside
        uvs.extend([(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)])

    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.validate()

    uv_layer = mesh.uv_layers.new(name="UVMap")
    for loop_idx, uv in enumerate(uvs):
        uv_layer.data[loop_idx].uv = uv

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat_sponsor)
    apply_flat_shading(obj)
    return obj

def build_jersey_system(filename, length):
    clean_scene()

    mat_concrete = create_mat("Mat_Jersey_Concrete", (0.68, 0.70, 0.73, 1.0), roughness=0.82, metallic=0.02)
    mat_sponsor = create_barrier_sponsor_texture()

    build_jersey_mesh("Jersey_Body", length, mat_concrete)
    build_sponsor_fascia("Jersey_SponsorFascia", length, mat_sponsor)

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
    # 1. Standard 5.2m 2-block Curve Safety Jersey Barrier Segment
    build_jersey_system("jersey_barrier_segment.glb", length=5.2)

    # 2. Continuous 60m Pit Wall Jersey Barrier Base
    build_jersey_system("pit_wall_jersey_barrier.glb", length=60.0)

    # 3. Continuous 30m Grandstand Safety Wall Jersey Barrier
    build_jersey_system("grandstand_jersey_barrier.glb", length=30.0)

if __name__ == "__main__":
    main()
