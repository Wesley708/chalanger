import bpy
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

def create_mat(name, base_color=(0.6, 0.62, 0.66, 1.0), roughness=0.45, metallic=0.6, emissive=None, emissive_strength=1.0):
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

def add_tapered_prism(name, p1, p2, r1, r2, mat, sides=6):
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
        location=mid,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = quat
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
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

def build_street_light():
    clean_scene()

    mat_pole = create_mat("Mat_Light_Pole", (0.56, 0.58, 0.62, 1.0), roughness=0.46, metallic=0.62)
    mat_dark = create_mat("Mat_Light_Trim", (0.34, 0.36, 0.40, 1.0), roughness=0.52, metallic=0.55)
    mat_bulb = create_mat(
        "Mat_Light_Bulb",
        (0.96, 0.84, 0.32, 1.0),
        roughness=0.22,
        metallic=0.0,
        emissive=(1.0, 0.82, 0.25, 1.0),
        emissive_strength=2.6,
    )

    pole_objs = []

    # Square base plinth + tapered anchor collar
    pole_objs.append(add_box("BasePlate", (0.0, 0.0, 0.04), (0.56, 0.56, 0.08), mat_dark))
    pole_objs.append(add_box("BasePedestal", (0.0, 0.0, 0.14), (0.38, 0.38, 0.14), mat_pole))

    # Vertical tapered hexagonal low-poly shaft (Z = 0.20 .. 5.45)
    pole_objs.append(add_tapered_prism("Shaft", (0.0, 0.0, 0.20), (0.0, 0.0, 5.45), 0.14, 0.095, mat_pole, sides=6))

    # Bend joint collar + angled upward arm toward -X_bl (which maps to +X_babylon roadward!)
    pole_objs.append(add_box("ElbowJoint", (-0.02, 0.0, 5.45), (0.20, 0.20, 0.20), mat_dark))
    pole_objs.append(add_tapered_prism("AngledArm", (0.0, 0.0, 5.42), (-1.02, 0.0, 6.26), 0.085, 0.072, mat_pole, sides=6))

    # Boxy low-poly lamp housing angled slightly upward/horizontal at arm tip
    head_rot = (0.0, 0.14, 0.0)
    pole_objs.append(add_box("LampNeck", (-1.02, 0.0, 6.26), (0.30, 0.22, 0.18), mat_dark, rot=head_rot))
    pole_objs.append(add_box("LampBody", (-1.62, 0.0, 6.33), (1.16, 0.52, 0.28), mat_pole, rot=head_rot))
    pole_objs.append(add_box("LampTopCap", (-1.62, 0.0, 6.48), (1.02, 0.44, 0.06), mat_dark, rot=head_rot))

    join_objs(pole_objs, "StreetLight_Pole")

    # Warm glowing yellow diffuser lens on underside of lamp head
    bulb = add_box("StreetLight_Bulb", (-1.66, 0.0, 6.16), (0.92, 0.38, 0.08), mat_bulb, rot=head_rot)

    out_dir = os.path.abspath("public/assets/models")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "street_light.glb")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True
    )
    print(f"SUCCESS: Exported Street Light GLB to {out_path} (size: {os.path.getsize(out_path)} bytes)")

if __name__ == "__main__":
    build_street_light()
