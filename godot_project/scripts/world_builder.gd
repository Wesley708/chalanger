class_name WorldBuilder
extends RefCounted

static func build_world(root: Node3D, track: TrackData) -> void:
	_setup_sky_and_lighting(root)
	_build_terrain(root, track)
	_build_water_bay(root)
	_build_asphalt_road(root, track)
	_build_arch_bridge(root, track)
	_build_start_gantry_and_pit(root)
	_build_scenery(root, track)

static func _setup_sky_and_lighting(root: Node3D) -> void:
	var sky_mat := ProceduralSkyMaterial.new()
	sky_mat.sky_top_color = Color(0.11, 0.14, 0.28)
	sky_mat.sky_horizon_color = Color(0.84, 0.42, 0.25)
	sky_mat.ground_bottom_color = Color(0.12, 0.09, 0.08)
	sky_mat.ground_horizon_color = Color(0.45, 0.26, 0.18)
	sky_mat.sun_angle_max = 18.0
	sky_mat.sun_curve = 0.22

	var sky := Sky.new()
	sky.sky_material = sky_mat

	var env := Environment.new()
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.55, 0.56, 0.68)
	env.ambient_light_energy = 0.65
	env.tonemap_mode = Environment.TONE_MAPPER_REINHARDT
	env.tonemap_exposure = 1.05
	env.fog_enabled = true
	env.fog_mode = Environment.FOG_MODE_EXPONENTIAL
	env.fog_light_color = Color(0.62, 0.36, 0.30)
	env.fog_density = 0.00048

	var world_env := WorldEnvironment.new()
	world_env.environment = env
	root.add_child(world_env)

	var sun := DirectionalLight3D.new()
	sun.light_color = Color(1.0, 0.80, 0.56)
	sun.light_energy = 2.0
	sun.shadow_enabled = false
	sun.rotation_degrees = Vector3(-24.0, -48.0, 0.0)
	root.add_child(sun)

	var fill := DirectionalLight3D.new()
	fill.light_color = Color(0.56, 0.72, 1.0)
	fill.light_energy = 0.65
	fill.rotation_degrees = Vector3(-42.0, 130.0, 0.0)
	root.add_child(fill)

static func _build_terrain(root: Node3D, track: TrackData) -> void:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)

	var segs_x := 84
	var segs_z := 92
	var min_x := TrackData.MAP_MIN_X
	var max_x := TrackData.MAP_MAX_X
	var min_z := TrackData.MAP_MIN_Z
	var max_z := TrackData.MAP_MAX_Z
	var dx := (max_x - min_x) / float(segs_x)
	var dz := (max_z - min_z) / float(segs_z)

	var grid_pts: Array[Vector3] = []
	var grid_cols: Array[Color] = []
	grid_pts.resize((segs_x + 1) * (segs_z + 1))
	grid_cols.resize((segs_x + 1) * (segs_z + 1))

	for iz in range(segs_z + 1):
		var z := min_z + float(iz) * dz
		for ix in range(segs_x + 1):
			var x := min_x + float(ix) * dx
			var idx := iz * (segs_x + 1) + ix
			var y := track.terrain_bed_height_at(x, z)
			if y > TrackData.WATER_LEVEL + 0.05 and track.dist_to_road_xz(x, z) < 9.6 and not track.is_over_bridge_deck(x, z):
				y -= 0.14
			grid_pts[idx] = Vector3(x, y, z)

			var col := Color(0.32, 0.38, 0.22) # warm desert sage
			if y < -0.55:
				col = Color(0.58, 0.50, 0.36) # coastal sand
			elif y > 5.5:
				col = Color(0.45, 0.32, 0.24) # terracotta ridge
			elif y > 2.6:
				col = Color(0.37, 0.39, 0.24)
			grid_cols[idx] = col

	for iz in range(segs_z):
		for ix in range(segs_x):
			var a := iz * (segs_x + 1) + ix
			var b := a + 1
			var c := a + (segs_x + 1)
			var d := c + 1

			# Counter-clockwise winding for +Y upward normal in Godot
			st.set_color(grid_cols[a])
			st.add_vertex(grid_pts[a])
			st.set_color(grid_cols[b])
			st.add_vertex(grid_pts[b])
			st.set_color(grid_cols[c])
			st.add_vertex(grid_pts[c])

			st.set_color(grid_cols[b])
			st.add_vertex(grid_pts[b])
			st.set_color(grid_cols[d])
			st.add_vertex(grid_pts[d])
			st.set_color(grid_cols[c])
			st.add_vertex(grid_pts[c])

	st.generate_normals()
	var mat := StandardMaterial3D.new()
	mat.vertex_color_use_as_albedo = true
	mat.roughness = 0.94

	var mesh_inst := MeshInstance3D.new()
	mesh_inst.mesh = st.commit()
	mesh_inst.material_override = mat
	root.add_child(mesh_inst)

static func _build_water_bay(root: Node3D) -> void:
	var plane := PlaneMesh.new()
	plane.size = Vector2(560.0, 420.0)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.08, 0.28, 0.42, 0.88)
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.roughness = 0.14
	mat.metallic = 0.25

	var water := MeshInstance3D.new()
	water.mesh = plane
	water.material_override = mat
	water.position = Vector3(545.0, TrackData.WATER_LEVEL, -140.0)
	root.add_child(water)

static func _build_asphalt_road(root: Node3D, track: TrackData) -> void:
	var st_road := SurfaceTool.new()
	st_road.begin(Mesh.PRIMITIVE_TRIANGLES)

	var st_lines := SurfaceTool.new()
	st_lines.begin(Mesh.PRIMITIVE_TRIANGLES)

	var n := track.waypoints.size()
	var half_w := TrackData.ROAD_WIDTH * 0.5

	for i in range(n):
		var w0 := track.waypoints[i]
		var w1 := track.waypoints[(i + 1) % n]

		var y0l := track.ground_height_at(w0.x - w0.right_x * half_w, w0.z - w0.right_z * half_w) + 0.04
		var y0r := track.ground_height_at(w0.x + w0.right_x * half_w, w0.z + w0.right_z * half_w) + 0.04
		var y0c := track.ground_height_at(w0.x, w0.z) + 0.045

		var y1l := track.ground_height_at(w1.x - w1.right_x * half_w, w1.z - w1.right_z * half_w) + 0.04
		var y1r := track.ground_height_at(w1.x + w1.right_x * half_w, w1.z + w1.right_z * half_w) + 0.04
		var y1c := track.ground_height_at(w1.x, w1.z) + 0.045

		var p0l := Vector3(w0.x - w0.right_x * half_w, y0l, w0.z - w0.right_z * half_w)
		var p0r := Vector3(w0.x + w0.right_x * half_w, y0r, w0.z + w0.right_z * half_w)
		var p1l := Vector3(w1.x - w1.right_x * half_w, y1l, w1.z - w1.right_z * half_w)
		var p1r := Vector3(w1.x + w1.right_x * half_w, y1r, w1.z + w1.right_z * half_w)

		var asphalt_col := Color(0.14, 0.15, 0.18)
		_add_quad(st_road, p0l, p0r, p1r, p1l, asphalt_col)

		# Twin yellow centerlines + white edge lines
		var line_w := 0.14
		var y0m := y0c + 0.015
		var y1m := y1c + 0.015
		for sgn in [-0.22, 0.22]:
			var c0l := Vector3(w0.x + w0.right_x * (sgn - line_w), y0m, w0.z + w0.right_z * (sgn - line_w))
			var c0r := Vector3(w0.x + w0.right_x * (sgn + line_w), y0m, w0.z + w0.right_z * (sgn + line_w))
			var c1l := Vector3(w1.x + w1.right_x * (sgn - line_w), y1m, w1.z + w1.right_z * (sgn - line_w))
			var c1r := Vector3(w1.x + w1.right_x * (sgn + line_w), y1m, w1.z + w1.right_z * (sgn + line_w))
			_add_quad(st_lines, c0l, c0r, c1r, c1l, Color(0.95, 0.72, 0.18))

		var edge_off := half_w - 0.55
		for sgn: float in [-1.0, 1.0]:
			var off: float = sgn * edge_off
			var e0l := Vector3(w0.x + w0.right_x * (off - 0.12), y0m, w0.z + w0.right_z * (off - 0.12))
			var e0r := Vector3(w0.x + w0.right_x * (off + 0.12), y0m, w0.z + w0.right_z * (off + 0.12))
			var e1l := Vector3(w1.x + w1.right_x * (off - 0.12), y1m, w1.z + w1.right_z * (off - 0.12))
			var e1r := Vector3(w1.x + w1.right_x * (off + 0.12), y1m, w1.z + w1.right_z * (off + 0.12))
			var curb_col := Color(0.88, 0.88, 0.90)
			if w0.curvature > 0.008:
				curb_col = Color(0.88, 0.18, 0.16) if (i % 2 == 0) else Color(0.95, 0.95, 0.95)
			_add_quad(st_lines, e0l, e0r, e1r, e1l, curb_col)

	st_road.generate_normals()
	var road_mat := StandardMaterial3D.new()
	road_mat.vertex_color_use_as_albedo = true
	road_mat.roughness = 0.88
	var road_inst := MeshInstance3D.new()
	road_inst.mesh = st_road.commit()
	road_inst.material_override = road_mat
	root.add_child(road_inst)

	st_lines.generate_normals()
	var lines_mat := StandardMaterial3D.new()
	lines_mat.vertex_color_use_as_albedo = true
	lines_mat.roughness = 0.65
	var lines_inst := MeshInstance3D.new()
	lines_inst.mesh = st_lines.commit()
	lines_inst.material_override = lines_mat
	root.add_child(lines_inst)

static func _add_quad(st: SurfaceTool, p0l: Vector3, p0r: Vector3, p1r: Vector3, p1l: Vector3, col: Color) -> void:
	# Ensure upward normal
	st.set_color(col)
	st.add_vertex(p0l)
	st.set_color(col)
	st.add_vertex(p1l)
	st.set_color(col)
	st.add_vertex(p0r)

	st.set_color(col)
	st.add_vertex(p0r)
	st.set_color(col)
	st.add_vertex(p1l)
	st.set_color(col)
	st.add_vertex(p1r)

static func _build_arch_bridge(root: Node3D, track: TrackData) -> void:
	if track.bridge_spine.size() < 4:
		return
	var concrete_mat := StandardMaterial3D.new()
	concrete_mat.albedo_color = Color(0.72, 0.72, 0.74)
	concrete_mat.roughness = 0.82

	var steel_mat := StandardMaterial3D.new()
	steel_mat.albedo_color = Color(0.76, 0.22, 0.16)
	steel_mat.metallic = 0.65
	steel_mat.roughness = 0.38

	var deck_box := BoxMesh.new()
	deck_box.size = Vector3(16.6, 0.8, 12.5)
	var parapet_box := BoxMesh.new()
	parapet_box.size = Vector3(0.45, 1.05, 12.2)
	var arch_box := BoxMesh.new()
	arch_box.size = Vector3(0.75, 0.75, 12.0)

	for i in range(0, track.bridge_spine.size() - 1, 2):
		var s: Dictionary = track.bridge_spine[i]
		var x: float = s["x"]
		var z: float = s["z"]
		var yaw := atan2(s["tan_x"], s["tan_z"])
		var deck_y := track.ground_height_at(x, z)

		var deck := MeshInstance3D.new()
		deck.mesh = deck_box
		deck.material_override = concrete_mat
		deck.position = Vector3(x, deck_y - 0.39, z)
		deck.rotation.y = yaw
		root.add_child(deck)

		for side in [-1.0, 1.0]:
			var p := MeshInstance3D.new()
			p.mesh = parapet_box
			p.material_override = concrete_mat
			p.position = Vector3(x + s["right_x"] * side * 8.0, deck_y + 0.52, z + s["right_z"] * side * 8.0)
			p.rotation.y = yaw
			root.add_child(p)

			# Parabolic steel bridge arch
			var tz := clampf((z + 140.0) / 86.0, -1.0, 1.0)
			var arch_h := 13.5 * (1.0 - tz * tz)
			if arch_h > 0.2:
				var arch := MeshInstance3D.new()
				arch.mesh = arch_box
				arch.material_override = steel_mat
				arch.position = Vector3(x + s["right_x"] * side * 8.15, deck_y + arch_h, z + s["right_z"] * side * 8.15)
				arch.rotation.y = yaw
				root.add_child(arch)

				if i % 4 == 0:
					var cable_mesh := CylinderMesh.new()
					cable_mesh.top_radius = 0.08
					cable_mesh.bottom_radius = 0.08
					cable_mesh.height = arch_h
					var cable := MeshInstance3D.new()
					cable.mesh = cable_mesh
					cable.material_override = concrete_mat
					cable.position = Vector3(x + s["right_x"] * side * 8.15, deck_y + arch_h * 0.5, z + s["right_z"] * side * 8.15)
					root.add_child(cable)

	# Concrete bridge support piers in water channel
	var pier_mesh := CylinderMesh.new()
	pier_mesh.top_radius = 1.6
	pier_mesh.bottom_radius = 2.0
	pier_mesh.height = 10.0
	for pz in [-200.0, -160.0, -120.0, -80.0]:
		var cx := track.get_bridge_center_x_at_z(pz)
		if cx < INF * 0.5:
			for side in [-5.6, 5.6]:
				var pier := MeshInstance3D.new()
				pier.mesh = pier_mesh
				pier.material_override = concrete_mat
				pier.position = Vector3(cx + side, 0.0, pz)
				root.add_child(pier)

static func _build_start_gantry_and_pit(root: Node3D) -> void:
	var pillar_mat := StandardMaterial3D.new()
	pillar_mat.albedo_color = Color(0.84, 0.85, 0.88)
	pillar_mat.metallic = 0.4

	var banner_mat := StandardMaterial3D.new()
	banner_mat.albedo_color = Color(0.75, 0.12, 0.12)
	banner_mat.roughness = 0.45

	var pillar_mesh := BoxMesh.new()
	pillar_mesh.size = Vector3(0.7, 7.2, 0.7)
	for sx in [-8.2, 8.2]:
		var p := MeshInstance3D.new()
		p.mesh = pillar_mesh
		p.material_override = pillar_mat
		p.position = Vector3(sx, 3.6, 12.0)
		root.add_child(p)

	var top_beam := MeshInstance3D.new()
	var beam_mesh := BoxMesh.new()
	beam_mesh.size = Vector3(17.4, 1.5, 1.1)
	top_beam.mesh = beam_mesh
	top_beam.material_override = banner_mat
	top_beam.position = Vector3(0.0, 6.7, 12.0)
	root.add_child(top_beam)

	# Start/Finish strip on road at z=12
	var line_mat := StandardMaterial3D.new()
	line_mat.albedo_color = Color(0.95, 0.95, 0.95)
	var sq_mesh := BoxMesh.new()
	sq_mesh.size = Vector3(1.2, 0.04, 1.2)
	for ix in range(-6, 7):
		if ix % 2 == 0:
			var sq := MeshInstance3D.new()
			sq.mesh = sq_mesh
			sq.material_override = line_mat
			sq.position = Vector3(float(ix) * 1.15, 0.055, 12.0)
			root.add_child(sq)

	# Pit garage building cleanly off-road at x = -22, z = 4
	var garage_mat := StandardMaterial3D.new()
	garage_mat.albedo_color = Color(0.24, 0.27, 0.34)
	garage_mat.roughness = 0.85
	var garage := MeshInstance3D.new()
	var g_mesh := BoxMesh.new()
	g_mesh.size = Vector3(12.0, 5.2, 30.0)
	garage.mesh = g_mesh
	garage.material_override = garage_mat
	garage.position = Vector3(-23.0, 2.6, 4.0)
	root.add_child(garage)

static func _build_scenery(root: Node3D, track: TrackData) -> void:
	var trunk_mat := StandardMaterial3D.new()
	trunk_mat.albedo_color = Color(0.32, 0.21, 0.14)
	var pine_mat := StandardMaterial3D.new()
	pine_mat.albedo_color = Color(0.14, 0.34, 0.18)
	var rock_mat := StandardMaterial3D.new()
	rock_mat.albedo_color = Color(0.46, 0.31, 0.23)
	rock_mat.roughness = 0.95
	var pole_mat := StandardMaterial3D.new()
	pole_mat.albedo_color = Color(0.26, 0.28, 0.32)
	pole_mat.metallic = 0.5
	var bulb_mat := StandardMaterial3D.new()
	bulb_mat.albedo_color = Color(1.0, 0.88, 0.62)
	bulb_mat.emission_enabled = true
	bulb_mat.emission = Color(1.0, 0.82, 0.45)
	bulb_mat.emission_energy_multiplier = 2.4

	# Streetlamps batched via MultiMeshInstance3D
	var pole_xforms: Array[Transform3D] = []
	var bulb_xforms: Array[Transform3D] = []
	for i in range(0, track.waypoints.size(), 14):
		var wp := track.waypoints[i]
		if track.is_over_bridge_deck(wp.x, wp.z):
			continue
		var side := 1.0 if ((i / 14) % 2 == 0) else -1.0
		var lx := wp.x + wp.right_x * side * 9.0
		var lz := wp.z + wp.right_z * side * 9.0
		var ly := track.ground_height_at(lx, lz)
		var yaw := atan2(wp.tan_x, wp.tan_z)
		pole_xforms.append(Transform3D(Basis(), Vector3(lx, ly + 2.7, lz)))
		bulb_xforms.append(Transform3D(Basis(Vector3.UP, yaw), Vector3(lx - wp.right_x * side * 0.5, ly + 5.35, lz - wp.right_z * side * 0.5)))

	var pole_mesh := CylinderMesh.new()
	pole_mesh.top_radius = 0.09
	pole_mesh.bottom_radius = 0.13
	pole_mesh.height = 5.4
	_spawn_multimesh(root, pole_mesh, pole_mat, pole_xforms)

	var bulb_mesh := BoxMesh.new()
	bulb_mesh.size = Vector3(0.55, 0.16, 0.26)
	_spawn_multimesh(root, bulb_mesh, bulb_mat, bulb_xforms)

	# Pine trees batched via MultiMeshInstance3D (strictly > 15m from road)
	var trunk_xforms: Array[Transform3D] = []
	var foliage_xforms: Array[Transform3D] = []
	var rock_xforms: Array[Transform3D] = []

	var rng := RandomNumberGenerator.new()
	rng.seed = 1970440

	for _k in range(210):
		var tx := rng.randf_range(TrackData.MAP_MIN_X + 25.0, TrackData.MAP_MAX_X - 25.0)
		var tz := rng.randf_range(TrackData.MAP_MIN_Z + 25.0, TrackData.MAP_MAX_Z - 25.0)
		if track.dist_to_road_xz(tx, tz) < 15.0:
			continue
		var ty := track.terrain_bed_height_at(tx, tz)
		if ty < TrackData.WATER_LEVEL + 0.5:
			continue
		var sc := rng.randf_range(0.85, 1.55)
		var sb := Basis.from_scale(Vector3(sc, sc, sc))
		trunk_xforms.append(Transform3D(sb, Vector3(tx, ty + 1.5 * sc, tz)))
		foliage_xforms.append(Transform3D(sb, Vector3(tx, ty + 5.2 * sc, tz)))

	for _r in range(38):
		var rx := rng.randf_range(TrackData.MAP_MIN_X + 35.0, TrackData.MAP_MAX_X - 35.0)
		var rz := rng.randf_range(TrackData.MAP_MIN_Z + 35.0, TrackData.MAP_MAX_Z - 35.0)
		if track.dist_to_road_xz(rx, rz) < 22.0:
			continue
		var ry := track.terrain_bed_height_at(rx, rz)
		if ry < 0.0:
			continue
		var rsc := rng.randf_range(0.9, 2.2)
		var rb := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(rsc, rsc * 0.85, rsc * 1.15))
		rock_xforms.append(Transform3D(rb, Vector3(rx, ry + 3.2 * rsc, rz)))

	var trunk_mesh := CylinderMesh.new()
	trunk_mesh.top_radius = 0.24
	trunk_mesh.bottom_radius = 0.36
	trunk_mesh.height = 3.2
	_spawn_multimesh(root, trunk_mesh, trunk_mat, trunk_xforms)

	var cone_mesh := CylinderMesh.new()
	cone_mesh.top_radius = 0.08
	cone_mesh.bottom_radius = 2.4
	cone_mesh.height = 6.4
	_spawn_multimesh(root, cone_mesh, pine_mat, foliage_xforms)

	var mesa_mesh := CylinderMesh.new()
	mesa_mesh.top_radius = 4.2
	mesa_mesh.bottom_radius = 6.8
	mesa_mesh.height = 9.0
	_spawn_multimesh(root, mesa_mesh, rock_mat, rock_xforms)

static func _spawn_multimesh(root: Node3D, mesh: Mesh, mat: Material, xforms: Array[Transform3D]) -> void:
	if xforms.is_empty():
		return
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.mesh = mesh
	mm.instance_count = xforms.size()
	for i in range(xforms.size()):
		mm.set_instance_transform(i, xforms[i])
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.material_override = mat
	root.add_child(mmi)
