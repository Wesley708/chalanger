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

def create_mat(name, base_color=(0.8, 0.8, 0.8, 1.0), roughness=0.6, metallic=0.1, emissive=None, emissive_strength=1.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = base_color
        bsdf.inputs['Roughness'].default_value = roughness
        bsdf.inputs['Metallic'].default_value = metallic
        if emissive is not None:
            if 'Emission' in bsdf.inputs:
                bsdf.inputs['Emission'].default_value = emissive
            elif 'Emission Color' in bsdf.inputs:
                bsdf.inputs['Emission Color'].default_value = emissive
            if 'Emission Strength' in bsdf.inputs:
                bsdf.inputs['Emission Strength'].default_value = emissive_strength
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

def add_cylinder(name, loc, radius, depth, mat, rot=(0.0, 0.0, 0.0), vertices=10):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def add_pipe_segment(name, p1, p2, radius, mat):
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    if length < 1e-4:
        return None
    mid = (v1 + v2) * 0.5
    quat = diff.normalized().to_track_quat('Z', 'Y')
    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=radius, depth=length + radius * 0.6, location=mid)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = quat
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.data.materials.append(mat)
    apply_flat_shading(obj)
    return obj

def build_pit_garage():
    clean_scene()

    # Crisp low-poly color palette matching "Versão low poly do 3" reference
    mat_concrete = create_mat("Mat_Pit_Concrete", (0.72, 0.74, 0.76, 1.0), roughness=0.82, metallic=0.04)
    mat_concrete_dark = create_mat("Mat_Pit_ConcreteDark", (0.50, 0.52, 0.55, 1.0), roughness=0.80, metallic=0.08)
    mat_facade_blue = create_mat("Mat_Pit_FacadeBlue", (0.20, 0.26, 0.34, 1.0), roughness=0.58, metallic=0.22)
    mat_shutter = create_mat("Mat_Pit_Shutter", (0.64, 0.66, 0.69, 1.0), roughness=0.45, metallic=0.42)
    mat_orange = create_mat("Mat_Pit_Orange", (0.85, 0.46, 0.16, 1.0), roughness=0.55, metallic=0.10)
    mat_pipes = create_mat("Mat_Pit_Pipes", (0.56, 0.59, 0.63, 1.0), roughness=0.42, metallic=0.55)
    mat_seam = create_mat("Mat_Pit_Seam", (0.16, 0.18, 0.21, 1.0), roughness=0.65, metallic=0.35)
    mat_lamp_glow = create_mat(
        "Mat_Pit_LampGlow",
        (0.98, 0.86, 0.34, 1.0),
        roughness=0.18,
        metallic=0.0,
        emissive=(1.0, 0.82, 0.24, 1.0),
        emissive_strength=3.2,
    )
    mat_lift_blue = create_mat("Mat_Pit_LiftBlue", (0.14, 0.34, 0.72, 1.0), roughness=0.42, metallic=0.45)
    mat_lift_yellow = create_mat("Mat_Pit_LiftYellow", (0.88, 0.66, 0.12, 1.0), roughness=0.38, metallic=0.30)
    mat_red_tool = create_mat("Mat_Pit_RedTool", (0.76, 0.16, 0.14, 1.0), roughness=0.38, metallic=0.25)
    mat_tire = create_mat("Mat_Pit_Tire", (0.12, 0.13, 0.15, 1.0), roughness=0.88, metallic=0.0)
    mat_telemetry = create_mat(
        "Mat_Pit_Telemetry",
        (0.16, 0.62, 0.92, 1.0),
        roughness=0.20,
        metallic=0.0,
        emissive=(0.18, 0.70, 1.0, 1.0),
        emissive_strength=2.2,
    )

    # Coordinate convention (Z-up Blender -> export_yup -> Babylon __root__):
    # +X_bl -> -X_babylon (trackside front!), -X_bl -> +X_babylon (rear wall)
    # Y_bl (-17.5 .. +17.5) -> along track Z_babylon, Z_bl (0 .. 6.2m) -> height UP!

    # 1. Foundation concrete floor slab
    add_box("GarageFloor", (0.0, 0.0, 0.12), (13.6, 35.2, 0.24), mat_concrete_dark)

    # 2. Main structural shell (Back wall at -X = -6.2, Side walls at Y = -17.0 & +17.0)
    add_box("BackWall", (-6.2, 0.0, 2.75), (0.45, 34.4, 5.10), mat_concrete)
    add_box("BackDado", (-5.92, 0.0, 1.05), (0.12, 33.8, 1.65), mat_orange)
    add_box("SideWall_South", (0.0, -17.0, 2.75), (12.8, 0.45, 5.10), mat_concrete)
    add_box("SideWall_North", (0.0,  17.0, 2.75), (12.8, 0.45, 5.10), mat_concrete)

    # 3. Parapet Roof Deck + Raised Perimeter Coping + Seam Ribs + 2 Rooftop HVAC Units
    add_box("RoofDeck", (0.0, 0.0, 5.38), (13.8, 35.4, 0.34), mat_concrete)
    # Perimeter parapet coping ledges (non-overlapping corner joints)
    add_box("Parapet_Front", ( 6.72, 0.0, 5.66), (0.36, 35.4, 0.34), mat_concrete_dark)
    add_box("Parapet_Back",  (-6.72, 0.0, 5.66), (0.36, 35.4, 0.34), mat_concrete_dark)
    add_box("Parapet_South", (0.0, -17.52, 5.66), (13.08, 0.36, 0.34), mat_concrete_dark)
    add_box("Parapet_North", (0.0,  17.52, 5.66), (13.08, 0.36, 0.34), mat_concrete_dark)
    # Roof expansion seam grooves across bays
    for sy in [-8.5, 0.0, 8.5]:
        add_box(f"RoofSeam_{sy:.1f}", (0.0, sy, 5.56), (13.1, 0.08, 0.03), mat_seam)
    # 2 Rooftop low-poly HVAC / ventilation units
    for hx, hy in [(-1.8, -13.2), (-1.8, -9.8)]:
        add_box(f"HVAC_Base_{hy:.1f}", (hx, hy, 5.75), (2.2, 2.6, 0.44), mat_concrete_dark)
        add_box(f"HVAC_Top_{hy:.1f}",  (hx, hy, 6.02), (1.9, 2.3, 0.14), mat_shutter)

    # 4. Front Bay Structural Concrete Pilasters & Dark Slate-Blue Steel Upper Fascia
    column_ys = [-17.0, -8.5, 0.0, 8.5, 17.0]
    for cy in column_ys:
        add_box(f"FrontPilaster_{cy:.1f}", (6.12, cy, 2.75), (0.68, 0.72, 5.20), mat_concrete)
        add_box(f"PilasterPlinth_{cy:.1f}", (6.12, cy, 0.28), (0.82, 0.86, 0.32), mat_concrete_dark)

    # Interior bay dividing partition walls
    for py in [-8.5, 0.0, 8.5]:
        add_box(f"Partition_{py:.1f}", (-1.2, py, 2.70), (9.2, 0.24, 4.90), mat_concrete_dark)

    # 5. Four Garage Bays (Bays 1 & 2 closed shutters, Bay 3 raised 60%, Bay 4 wide open)
    bay_centers_y = [-12.75, -4.25, 4.25, 12.75]
    for idx, by in enumerate(bay_centers_y):
        bay_num = idx + 1

        # Dark slate-blue steel upper facade panel & side door jambs
        add_box(f"FacadeHeader_{bay_num}", (6.08, by, 4.48), (0.34, 7.82, 1.56), mat_facade_blue)
        add_box(f"FacadeJambL_{bay_num}",  (6.08, by - 3.62, 1.98), (0.34, 0.58, 3.50), mat_facade_blue)
        add_box(f"FacadeJambR_{bay_num}",  (6.08, by + 3.62, 1.98), (0.34, 0.58, 3.50), mat_facade_blue)
        add_box(f"DoorLintel_{bay_num}",   (6.18, by, 3.74), (0.44, 7.10, 0.18), mat_concrete_dark)

        # Wall-mounted sconce lamp above each bay
        add_box(f"SconceHood_{bay_num}", (6.36, by, 4.55), (0.38, 0.78, 0.30), mat_seam)
        add_box(f"SconceBulb_{bay_num}", (6.38, by, 4.44), (0.28, 0.62, 0.12), mat_lamp_glow)

        # Corrugated low-poly rolling shutter doors
        if idx in (0, 1):
            # Closed shutter door (9 ribbed slats)
            add_box(f"ShutterBack_{bay_num}", (5.92, by, 1.96), (0.14, 6.60, 3.44), mat_concrete_dark)
            for s in range(9):
                sz = 0.42 + s * 0.37
                add_box(f"ShutterSlat_{bay_num}_{s}", (6.02, by, sz), (0.12, 6.50, 0.24), mat_shutter)
        elif idx == 2:
            # Partially open bay (upper 3 slats visible)
            for s in range(3):
                sz = 2.84 + s * 0.37
                add_box(f"ShutterSlat_{bay_num}_{s}", (6.02, by, sz), (0.14, 6.50, 0.24), mat_shutter)

        # Interior equipment visible inside open Bay 3 & Bay 4 (and housed in all 4 bays)
        # Workbench + Telemetry screen
        bench_y = by - 2.1
        add_box(f"BenchTop_{bay_num}", (-5.1, bench_y, 0.96), (1.1, 2.5, 0.12), mat_shutter)
        add_box(f"BenchBase_{bay_num}", (-5.1, bench_y, 0.56), (0.95, 2.3, 0.72), mat_concrete_dark)
        add_box(f"Telemetry_{bay_num}", (-5.0, bench_y, 1.42), (0.12, 1.15, 0.62), mat_telemetry)

        # Red tool chest
        tool_y = by + 2.2
        add_box(f"ToolChest_{bay_num}", (-5.0, tool_y, 0.88), (1.05, 1.75, 1.30), mat_red_tool)

        # Racing tire stack
        for t in range(3):
            add_cylinder(f"Tire_{bay_num}_{t}", (-4.6, by + 0.6, 0.40 + t * 0.36), 0.38, 0.32, mat_tire, vertices=10)

        # Hydraulic 2-post car lift in Bay 4 (open bay)
        if idx == 3:
            for side_y in (-2.05, 2.05):
                add_box(f"LiftPost_{side_y:.1f}", (0.4, by + side_y, 2.15), (0.36, 0.36, 3.85), mat_lift_blue)
                add_box(f"LiftCarriage_{side_y:.1f}", (0.4, by + side_y, 1.45), (0.44, 0.44, 0.65), mat_lift_yellow)
                add_box(f"LiftArmA_{side_y:.1f}", (1.0, by + side_y * 0.72, 1.25), (1.25, 0.14, 0.14), mat_lift_yellow)
                add_box(f"LiftArmB_{side_y:.1f}", (-0.2, by + side_y * 0.72, 1.25), (1.25, 0.14, 0.14), mat_lift_yellow)
            add_box("LiftCrossBeam", (0.4, by, 4.02), (0.30, 4.40, 0.24), mat_lift_blue)

    # 6. South/Left Side Wall Details (matching reference image: orange dado, door, meter boxes, conduit pipes)
    add_box("SouthOrangeDado", (0.0, -17.24, 0.86), (12.5, 0.08, 1.24), mat_orange)
    # Personnel service door + concrete sill step + handle
    add_box("SideDoorFrame", (3.2, -17.24, 1.32), (1.35, 0.12, 2.18), mat_concrete_dark)
    add_box("SideDoorLeaf",  (3.2, -17.28, 1.30), (1.08, 0.10, 2.02), mat_shutter)
    add_box("SideDoorStep",  (3.2, -17.45, 0.14), (1.55, 0.42, 0.28), mat_concrete_dark)
    add_box("SideDoorHandle",(2.82, -17.36, 1.18), (0.14, 0.08, 0.08), mat_seam)

    # Electrical meter / junction boxes
    add_box("MeterBox_1", (-0.5, -17.30, 1.65), (0.95, 0.22, 1.20), mat_concrete_dark)
    add_box("MeterBox_2", (-1.9, -17.28, 1.95), (0.65, 0.18, 0.78), mat_shutter)

    # Two angular low-poly utility conduit pipes running along the left wall
    p_y = -17.30
    add_pipe_segment("PipeA_1", (-5.8, p_y, 3.85), (1.2, p_y, 3.85), 0.11, mat_pipes)
    add_pipe_segment("PipeA_2", ( 1.2, p_y, 3.85), (1.2, p_y, 2.75), 0.11, mat_pipes)
    add_pipe_segment("PipeA_3", ( 1.2, p_y, 2.75), (-0.5, p_y, 2.75), 0.11, mat_pipes)
    add_pipe_segment("PipeA_4", (-0.5, p_y, 2.75), (-0.5, p_y, 1.65), 0.11, mat_pipes)

    add_pipe_segment("PipeB_1", (-5.8, p_y, 3.25), (0.4, p_y, 3.25), 0.09, mat_pipes)
    add_pipe_segment("PipeB_2", ( 0.4, p_y, 3.25), (0.4, p_y, 2.35), 0.09, mat_pipes)
    add_pipe_segment("PipeB_3", ( 0.4, p_y, 2.35), (-1.9, p_y, 2.35), 0.09, mat_pipes)
    add_pipe_segment("PipeB_4", (-1.9, p_y, 2.35), (-1.9, p_y, 1.95), 0.09, mat_pipes)

    # 7. North/Right Exterior Orange Industrial Air Compressor Tank
    comp_x, comp_y = 1.6, 17.95
    add_cylinder("CompressorTank", (comp_x, comp_y, 0.96), 0.62, 2.40, mat_orange, rot=(0.0, math.pi * 0.5, 0.0), vertices=10)
    add_box("CompressorLeg1", (comp_x - 0.72, comp_y, 0.34), (0.28, 0.85, 0.45), mat_seam)
    add_box("CompressorLeg2", (comp_x + 0.72, comp_y, 0.34), (0.28, 0.85, 0.45), mat_seam)
    add_box("CompressorMotor", (comp_x, comp_y, 1.72), (0.95, 0.68, 0.52), mat_concrete_dark)
    add_cylinder("CompressorFlywheel", (comp_x + 0.55, comp_y, 1.75), 0.26, 0.12, mat_seam, rot=(0.0, math.pi * 0.5, 0.0), vertices=8)
    add_pipe_segment("CompressorPipe", (comp_x, comp_y, 1.72), (comp_x, 17.20, 1.72), 0.08, mat_pipes)

    # 8. Join objects by material to keep draw calls minimal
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
            joined.name = f"PitGarage_{mat.name.replace('Mat_Pit_', '')}"
            joined.data.name = joined.name
            apply_flat_shading(joined)

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "pit_garage.glb")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported Low-Poly Pit Garage GLB to {out_path} (size: {os.path.getsize(out_path)} bytes)")

if __name__ == "__main__":
    build_pit_garage()
