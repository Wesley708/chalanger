class_name NpcManager
extends Node3D

const NPC_SPECS := [
	{"id": 1, "name": "Vortex #17", "color": Color(0.976, 0.451, 0.086), "sx": -3.2, "sz": 7.5, "top": 47.5, "skill": 0.96, "lane": -2.4},
	{"id": 2, "name": "Plum Fury #44", "color": Color(0.659, 0.333, 0.969), "sx": 3.2, "sz": 5.0, "top": 45.2, "skill": 0.93, "lane": 2.3},
	{"id": 3, "name": "Venom #08", "color": Color(0.518, 0.800, 0.086), "sx": -3.2, "sz": -6.0, "top": 43.0, "skill": 0.90, "lane": -1.8},
	{"id": 4, "name": "Cobalt #23", "color": Color(0.231, 0.510, 0.965), "sx": 3.2, "sz": -8.5, "top": 40.8, "skill": 0.87, "lane": 2.0},
]

class NpcCar:
	var spec: Dictionary
	var root: Node3D
	var steer_fl: Node3D
	var steer_fr: Node3D
	var wheel_fl: Node3D
	var wheel_fr: Node3D
	var wheel_rl: Node3D
	var wheel_rr: Node3D
	var state := {"x": 0.0, "y": 0.0, "z": 0.0, "vx": 0.0, "vz": 0.0, "yaw": 0.0, "speed": 0.0}
	var steer_angle := 0.0
	var wheel_spin := 0.0
	var track_idx := 0
	var avoid_offset := 0.0
	var completed_laps := 0
	var lap_progress := 0.0
	var prev_progress := 0.0
	var checkpoint_mask := 0
	var pitch_rad := 0.0
	var roll_rad := 0.0

var track: TrackData
var npcs: Array[NpcCar] = []

func setup(p_track: TrackData, glb_scene: PackedScene) -> void:
	track = p_track
	for spec in NPC_SPECS:
		var root := glb_scene.instantiate() as Node3D
		root.rotation_order = EULER_ORDER_YXZ
		_tint_car_paint(root, spec["color"])
		add_child(root)

		var npc := NpcCar.new()
		npc.spec = spec
		npc.root = root
		npc.steer_fl = root.find_child("SteerKnuckle_FL", true, false) as Node3D
		npc.steer_fr = root.find_child("SteerKnuckle_FR", true, false) as Node3D
		npc.wheel_fl = root.find_child("Wheel_FL", true, false) as Node3D
		npc.wheel_fr = root.find_child("Wheel_FR", true, false) as Node3D
		npc.wheel_rl = root.find_child("Wheel_RL", true, false) as Node3D
		npc.wheel_rr = root.find_child("Wheel_RR", true, false) as Node3D
		npcs.append(npc)
	reset_race()

func _tint_car_paint(node: Node, paint_col: Color) -> void:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		var mesh := mi.mesh
		if mesh:
			for s in range(mesh.get_surface_count()):
				var mat := mi.get_active_material(s)
				if mat and mat is StandardMaterial3D:
					if mat.resource_name == "CarPaint_Crimson":
						var c := mat.duplicate() as StandardMaterial3D
						c.albedo_color = paint_col
						mi.set_surface_override_material(s, c)
					elif mat.resource_name == "Lamp_Headlight":
						var h := mat.duplicate() as StandardMaterial3D
						h.emission_enabled = true
						h.emission = Color(1.0, 0.94, 0.8)
						h.emission_energy_multiplier = 2.0
						mi.set_surface_override_material(s, h)
					elif mat.resource_name == "Lamp_Taillight":
						var t := mat.duplicate() as StandardMaterial3D
						t.emission_enabled = true
						t.emission = Color(0.95, 0.1, 0.1)
						t.emission_energy_multiplier = 1.4
						mi.set_surface_override_material(s, t)
	for child in node.get_children():
		_tint_car_paint(child, paint_col)

func reset_race() -> void:
	for npc in npcs:
		var sx: float = npc.spec["sx"]
		var sz: float = npc.spec["sz"]
		var sy := track.ground_height_at(sx, sz)
		npc.state["x"] = sx
		npc.state["y"] = sy
		npc.state["z"] = sz
		npc.state["vx"] = 0.0
		npc.state["vz"] = 0.0
		npc.state["yaw"] = 0.0
		npc.state["speed"] = 0.0
		npc.steer_angle = 0.0
		npc.avoid_offset = 0.0
		npc.completed_laps = 0
		var info := track.get_progress_from_xz(sx, sz)
		npc.track_idx = info["wp_idx"]
		var p: float = info["progress"]
		npc.lap_progress = p - 1.0 if p > 0.85 else p
		npc.prev_progress = npc.lap_progress
		npc.checkpoint_mask = 0
		npc.pitch_rad = 0.0
		npc.roll_rad = 0.0
		_sync_visuals(npc)

func _damp(curr: float, target: float, lam: float, dt: float) -> float:
	return lerpf(curr, target, 1.0 - exp(-lam * dt))

func update_npcs(dt: float, player_state: Dictionary, race_started: bool) -> Dictionary:
	var safe_dt := minf(dt, 0.05)
	var n := track.waypoints.size()
	var seg_len := track.total_length / float(n)
	var player_hit := {"collided": false, "impact_speed": 0.0, "yaw_imp_a": 0.0}

	# 1. Pure-Pursuit AI + Curvature Corner Speed Preview + Safe Overtaking
	for i in range(npcs.size()):
		var npc := npcs[i]
		npc.track_idx = track.find_nearest_wp_idx(npc.state["x"], npc.state["z"], npc.track_idx)
		var curr_wp := track.waypoints[npc.track_idx]
		var curr_lat: float = (npc.state["x"] - curr_wp.x) * curr_wp.right_x + (npc.state["z"] - curr_wp.z) * curr_wp.right_z

		var spd: float = npc.state["speed"]
		var look_m := 10.0 + minf(14.0, spd * 0.32)
		var look_steps := maxi(2, int(round(look_m / seg_len)))
		var target_wp := track.waypoints[(npc.track_idx + look_steps) % n]

		var top_spd: float = npc.spec["top"]
		var skill: float = npc.spec["skill"]
		var min_corner := top_spd
		var max_chk := int(round(95.0 / seg_len))
		for k in range(2, max_chk + 1, 2):
			var w := track.waypoints[(npc.track_idx + k) % n]
			if w.curvature > 0.0025:
				var radius := 1.0 / w.curvature
				var grip := 9.2 + skill * 3.4
				var safe_v := sqrt(grip * radius)
				if safe_v < min_corner:
					min_corner = safe_v
		var target_spd := maxf(12.5, minf(top_spd, min_corner)) if race_started else 0.0

		var yaw_v: float = npc.state["yaw"]
		var fwd_x := sin(yaw_v)
		var fwd_z := cos(yaw_v)
		var rgt_x := cos(yaw_v)
		var rgt_z := -sin(yaw_v)

		var target_avoid := 0.0
		var nearest_ahead := 999.0

		# Check player + other NPCs ahead
		for obs_idx in range(-1, npcs.size()):
			if obs_idx == i:
				continue
			var obs := player_state if obs_idx == -1 else npcs[obs_idx].state
			var dx: float = obs["x"] - npc.state["x"]
			var dz: float = obs["z"] - npc.state["z"]
			var ahead := dx * fwd_x + dz * fwd_z
			var lat := dx * rgt_x + dz * rgt_z
			if ahead > 3.0 and ahead < 20.0 and absf(lat) < 2.6 and ahead < nearest_ahead:
				nearest_ahead = ahead
				var side := -3.0 if curr_lat > 1.2 else (3.0 if curr_lat < -1.2 else (-3.0 if lat >= 0.0 else 3.0))
				target_avoid = side
				if ahead < 8.5 and spd > obs["speed"]:
					target_avoid *= 1.1

		npc.avoid_offset = _damp(npc.avoid_offset, target_avoid, 2.4 if target_avoid != 0.0 else 1.4, safe_dt)
		var base_lane: float = npc.spec["lane"]
		var desired_lane := clampf(curr_lat * 0.3, -2.0, 2.0) if absf(curr_lat) > 4.2 else clampf(base_lane + npc.avoid_offset, -4.2, 4.2)

		var aim_x := target_wp.x + target_wp.right_x * desired_lane
		var aim_z := target_wp.z + target_wp.right_z * desired_lane
		var dx_aim: float = aim_x - npc.state["x"]
		var dz_aim: float = aim_z - npc.state["z"]
		var look_dist := maxf(4.0, sqrt(dx_aim * dx_aim + dz_aim * dz_aim))
		var desired_yaw := atan2(dx_aim, dz_aim)
		var alpha := desired_yaw - yaw_v
		while alpha > PI: alpha -= TAU
		while alpha < -PI: alpha += TAU

		var pure_steer := atan((2.0 * 2.8 * sin(alpha)) / look_dist)
		var max_steer := 0.09 + 0.37 * exp(-spd / 16.0)
		npc.steer_angle = _damp(npc.steer_angle, clampf(pure_steer, -max_steer, max_steer), 8.0, safe_dt)

		if race_started:
			var close_pen := 0.72 if nearest_ahead < 7.5 else 1.0
			var off_pen := 0.65 if absf(curr_lat) > 5.5 else 1.0
			var goal_v := target_spd * close_pen * off_pen
			var diff := goal_v - spd
			var acc := minf(12.5, diff * 1.8) if diff >= 0.0 else maxf(-20.0, diff * 2.8)
			spd = clampf(spd + acc * safe_dt, 0.0, top_spd)
		else:
			spd = 0.0

		if absf(spd) > 0.1 and absf(npc.steer_angle) > 0.0015:
			yaw_v += ((spd / 2.8) * tan(npc.steer_angle)) * safe_dt

		npc.state["x"] += sin(yaw_v) * spd * safe_dt
		npc.state["z"] += cos(yaw_v) * spd * safe_dt
		npc.state["vx"] = sin(yaw_v) * spd
		npc.state["vz"] = cos(yaw_v) * spd
		npc.state["yaw"] = yaw_v
		npc.state["speed"] = spd

		# Hard road corridor safety clamp
		var after_idx := track.find_nearest_wp_idx(npc.state["x"], npc.state["z"], npc.track_idx)
		var after_wp := track.waypoints[after_idx]
		var after_lat: float = (npc.state["x"] - after_wp.x) * after_wp.right_x + (npc.state["z"] - after_wp.z) * after_wp.right_z
		if absf(after_lat) > 6.1:
			var c_lat := clampf(after_lat, -5.8, 5.8)
			npc.state["x"] = after_wp.x + after_wp.right_x * c_lat
			npc.state["z"] = after_wp.z + after_wp.right_z * c_lat
			var wp_yaw := atan2(after_wp.tan_x, after_wp.tan_z)
			var y_diff := wp_yaw - yaw_v
			while y_diff > PI: y_diff -= TAU
			while y_diff < -PI: y_diff += TAU
			npc.state["yaw"] = yaw_v + y_diff * 0.25

	# 2. Exact OBB Car-to-Car Collision (NPC <-> NPC)
	for i in range(npcs.size()):
		for j in range(i + 1, npcs.size()):
			var hit := TrackData.resolve_car_to_car_obb(npcs[i].state, npcs[j].state, 0.5)
			if hit["collided"]:
				npcs[i].state["yaw"] += hit["yaw_imp_a"] * 0.5
				npcs[j].state["yaw"] += hit["yaw_imp_b"] * 0.5
				npcs[i].state["speed"] = maxf(0.0, npcs[i].state["vx"] * sin(npcs[i].state["yaw"]) + npcs[i].state["vz"] * cos(npcs[i].state["yaw"]))
				npcs[j].state["speed"] = maxf(0.0, npcs[j].state["vx"] * sin(npcs[j].state["yaw"]) + npcs[j].state["vz"] * cos(npcs[j].state["yaw"]))

	# 3. Exact OBB Collision (Player <-> NPC)
	for _pass in range(2):
		for npc in npcs:
			var hit := TrackData.resolve_car_to_car_obb(player_state, npc.state, 0.48)
			if hit["collided"]:
				player_hit["collided"] = true
				if hit["impact_speed"] > player_hit["impact_speed"]:
					player_hit["impact_speed"] = hit["impact_speed"]
				player_hit["yaw_imp_a"] += hit["yaw_imp_a"]
				npc.state["yaw"] += hit["yaw_imp_b"] * 0.6
				npc.state["speed"] = maxf(0.0, npc.state["vx"] * sin(npc.state["yaw"]) + npc.state["vz"] * cos(npc.state["yaw"]))

	# 4. Update NPC checkpoints, ground heights & visuals
	for npc in npcs:
		var nx: float = npc.state["x"]
		var nz: float = npc.state["z"]
		npc.state["y"] = track.ground_height_at(nx, nz)

		var raw_u := fmod(float(npc.track_idx) / float(n) - track.finish_t + 1.0, 1.0)
		if npc.prev_progress > 0.9 and raw_u < 0.15 and npc.checkpoint_mask == 7:
			npc.completed_laps += 1
			npc.checkpoint_mask = 0
		elif npc.completed_laps == 0 and npc.prev_progress > 0.9 and raw_u < 0.15:
			npc.checkpoint_mask = 0
		if raw_u >= 0.2 and raw_u < 0.45:
			npc.checkpoint_mask |= 1
		if raw_u >= 0.45 and raw_u < 0.7 and (npc.checkpoint_mask & 1) != 0:
			npc.checkpoint_mask |= 2
		if raw_u >= 0.7 and (npc.checkpoint_mask & 2) != 0:
			npc.checkpoint_mask |= 4

		npc.lap_progress = (raw_u - 1.0) if (npc.completed_laps == 0 and npc.checkpoint_mask == 0 and raw_u > 0.9) else raw_u
		npc.prev_progress = raw_u

		var spd: float = npc.state["speed"]
		npc.wheel_spin += (spd * safe_dt) / 0.35
		var yaw_v: float = npc.state["yaw"]
		var sy := sin(yaw_v)
		var cy := cos(yaw_v)
		var hf := track.ground_height_at(nx + sy * 1.4, nz + cy * 1.4)
		var hr := track.ground_height_at(nx - sy * 1.4, nz - cy * 1.4)
		var hl := track.ground_height_at(nx + cy * 0.85, nz - sy * 0.85)
		var hri := track.ground_height_at(nx - cy * 0.85, nz + sy * 0.85)

		npc.pitch_rad = _damp(npc.pitch_rad, -atan2(hf - hr, 2.8), 10.0, safe_dt)
		npc.roll_rad = _damp(npc.roll_rad, atan2(hl - hri, 1.7) + npc.steer_angle * minf(1.0, spd / 28.0) * 0.055, 10.0, safe_dt)
		_sync_visuals(npc)

	return player_hit

func _sync_visuals(npc: NpcCar) -> void:
	npc.root.position = Vector3(npc.state["x"], npc.state["y"], npc.state["z"])
	npc.root.rotation = Vector3(npc.pitch_rad, npc.state["yaw"], npc.roll_rad)
	if npc.steer_fl: npc.steer_fl.rotation.y = npc.steer_angle
	if npc.steer_fr: npc.steer_fr.rotation.y = npc.steer_angle * 0.92
	if npc.wheel_fl: npc.wheel_fl.rotation.x = npc.wheel_spin
	if npc.wheel_fr: npc.wheel_fr.rotation.x = npc.wheel_spin
	if npc.wheel_rl: npc.wheel_rl.rotation.x = npc.wheel_spin
	if npc.wheel_rr: npc.wheel_rr.rotation.x = npc.wheel_spin

func get_telemetry_dots() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for npc in npcs:
		out.append({
			"id": npc.spec["id"],
			"name": npc.spec["name"],
			"color": npc.spec["color"],
			"x": npc.state["x"],
			"z": npc.state["z"],
			"total_progress": float(npc.completed_laps) + npc.lap_progress,
		})
	return out
