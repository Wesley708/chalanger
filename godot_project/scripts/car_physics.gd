class_name PlayerCar
extends Node3D

const WHEELBASE := 2.80
const TRACK_WIDTH := 1.61
const FRONT_RADIUS := 0.345
const REAR_RADIUS := 0.355
const MAX_STEER_DEG := 28.0
const GEAR_RATIOS: Array[float] = [3.09, 2.19, 1.51, 1.0]
const GEAR_MAX_SPEEDS: Array[float] = [17.0, 29.5, 43.5, 58.0]
const GEAR_TORQUE: Array[float] = [14.5, 11.0, 8.4, 6.2]
const FINAL_DRIVE := 3.55

var track: TrackData
var model_root: Node3D
var body_shell: Node3D
var interior_group: Node3D
var chassis_frame: Node3D
var hood_pivot: Node3D
var steering_wheel: Node3D
var sw_base_quat := Quaternion.IDENTITY
var steer_fl: Node3D
var steer_fr: Node3D
var wheel_fl: Node3D
var wheel_fr: Node3D
var wheel_rl: Node3D
var wheel_rr: Node3D
var susp_fl: Node3D
var susp_fr: Node3D
var susp_rl: Node3D
var susp_rr: Node3D
var rear_axle: Node3D
var headlight_mat: StandardMaterial3D
var taillight_mat: StandardMaterial3D

var base_y_fl := 0.345
var base_y_fr := 0.345
var base_y_rl := 0.355
var base_y_rr := 0.355
var base_y_axle := 0.355

var pos := Vector3.ZERO
var yaw := 0.0
var speed := 0.0
var prev_speed := 0.0
var steer := 0.0
var rpm := 840.0
var gear := 1
var pitch_rad := 0.0
var roll_rad := 0.0
var drift_slip_rad := 0.0
var slope_pitch_rad := 0.0
var slope_roll_rad := 0.0
var heave_y := 0.0
var wheel_angle_f := 0.0
var wheel_angle_r := 0.0
var impact_cooldown := 0.0

var transmission_mode := "auto" # "auto" | "manual"
var drive_mode := "normal"      # "normal" | "sport" | "drift"
var headlights_on := true
var hood_open := false
var hood_anim := 0.0

var body_state := {"x": 0.0, "y": 0.0, "z": 0.0, "vx": 0.0, "vz": 0.0, "yaw": 0.0, "speed": 0.0}

func setup(p_track: TrackData, glb_scene: PackedScene) -> void:
	track = p_track
	rotation_order = EULER_ORDER_YXZ

	model_root = glb_scene.instantiate()
	add_child(model_root)

	body_shell = model_root.find_child("BodyShell", true, false) as Node3D
	interior_group = model_root.find_child("InteriorGroup", true, false) as Node3D
	chassis_frame = model_root.find_child("Chassis_Frame", true, false) as Node3D
	hood_pivot = model_root.find_child("HoodPivot", true, false) as Node3D
	steering_wheel = model_root.find_child("SteeringWheelPivot", true, false) as Node3D
	if steering_wheel:
		sw_base_quat = steering_wheel.quaternion

	steer_fl = model_root.find_child("SteerKnuckle_FL", true, false) as Node3D
	steer_fr = model_root.find_child("SteerKnuckle_FR", true, false) as Node3D
	wheel_fl = model_root.find_child("Wheel_FL", true, false) as Node3D
	wheel_fr = model_root.find_child("Wheel_FR", true, false) as Node3D
	wheel_rl = model_root.find_child("Wheel_RL", true, false) as Node3D
	wheel_rr = model_root.find_child("Wheel_RR", true, false) as Node3D
	susp_fl = model_root.find_child("Suspension_FL", true, false) as Node3D
	susp_fr = model_root.find_child("Suspension_FR", true, false) as Node3D
	susp_rl = model_root.find_child("Suspension_RL", true, false) as Node3D
	susp_rr = model_root.find_child("Suspension_RR", true, false) as Node3D
	rear_axle = model_root.find_child("RearAxleAssembly", true, false) as Node3D

	if susp_fl: base_y_fl = susp_fl.position.y
	if susp_fr: base_y_fr = susp_fr.position.y
	if susp_rl: base_y_rl = susp_rl.position.y
	if susp_rr: base_y_rr = susp_rr.position.y
	if rear_axle: base_y_axle = rear_axle.position.y

	var hl_mesh := model_root.find_child("HeadlightLamps", true, false) as MeshInstance3D
	if hl_mesh and hl_mesh.get_active_material(0):
		headlight_mat = hl_mesh.get_active_material(0).duplicate() as StandardMaterial3D
		hl_mesh.set_surface_override_material(0, headlight_mat)

	var tl_mesh := model_root.find_child("TaillightLamps", true, false) as MeshInstance3D
	if tl_mesh and tl_mesh.get_active_material(0):
		taillight_mat = tl_mesh.get_active_material(0).duplicate() as StandardMaterial3D
		tl_mesh.set_surface_override_material(0, taillight_mat)

	# Fast contact shadow quad under the car (zero GPU shadow-map shader cost)
	var shad_mesh := PlaneMesh.new()
	shad_mesh.size = Vector2(2.6, 5.2)
	var shad_mat := StandardMaterial3D.new()
	shad_mat.albedo_color = Color(0.02, 0.02, 0.04, 0.62)
	shad_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	shad_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	var shad := MeshInstance3D.new()
	shad.mesh = shad_mesh
	shad.material_override = shad_mat
	shad.position = Vector3(0.0, 0.03, 0.0)
	add_child(shad)

	reset_car()

func reset_car() -> void:
	var y0 := track.ground_height_at(0.0, 0.0)
	pos = Vector3(0.0, y0, 0.0)
	yaw = 0.0
	speed = 0.0
	prev_speed = 0.0
	steer = 0.0
	rpm = 840.0
	gear = 1
	pitch_rad = 0.0
	roll_rad = 0.0
	drift_slip_rad = 0.0
	slope_pitch_rad = 0.0
	slope_roll_rad = 0.0
	heave_y = y0
	position = pos
	rotation = Vector3(0.0, 0.0, 0.0)

func shift_up() -> void:
	if gear < 4:
		gear += 1

func shift_down() -> void:
	if gear > 0:
		gear -= 1
	elif gear == 0 and speed < 2.2:
		gear = -1

func _damp(current: float, target: float, lambda_v: float, dt: float) -> float:
	return lerpf(current, target, 1.0 - exp(-lambda_v * dt))

func step_physics(dt: float, throttle: float, brake: float, steer_input: float, handbrake: bool) -> Dictionary:
	var safe_dt := minf(dt, 0.05)
	if impact_cooldown > 0.0:
		impact_cooldown = maxf(0.0, impact_cooldown - safe_dt)

	var is_sport := drive_mode == "sport"
	var is_drift := drive_mode == "drift"
	var is_manual := transmission_mode == "manual"

	var abs_spd_pre := absf(speed)
	var active_max_steer := deg_to_rad(34.0 if is_drift else MAX_STEER_DEG)
	var steer_factor := (0.32 + 0.68 * exp(-abs_spd_pre / 18.5)) if is_drift else ((0.22 + 0.78 * exp(-abs_spd_pre / 15.8)) if is_sport else (0.18 + 0.82 * exp(-abs_spd_pre / 14.5)))
	var target_steer := steer_input * steer_factor
	var turning_in := absf(target_steer) > absf(steer)
	var turn_damp := 8.4 if is_sport else (7.6 if is_drift else 6.5)
	steer = _damp(steer, target_steer, turn_damp if turning_in else 9.8, safe_dt)

	var max_rev := 13.5
	var torque_mult := 1.15 if is_sport else (1.10 if is_drift else 1.0)
	var max_car_spd := GEAR_MAX_SPEEDS[3] * (1.05 if is_sport else 1.0)
	var accel := 0.0
	var kickdown := 1.0 if throttle > 0.85 else 0.0

	if handbrake:
		if absf(speed) > 0.2:
			accel = -signf(speed) * (17.5 if is_drift else 21.0)
		else:
			speed = 0.0
	elif is_manual:
		if brake > 0.02:
			if absf(speed) > 0.25:
				accel = -signf(speed) * 24.5 * brake
			else:
				speed = 0.0
		elif gear == 0:
			accel = -(0.28 * speed + 0.01 * speed * absf(speed))
			if absf(speed) < 0.08:
				speed = 0.0
		elif gear == -1:
			if throttle > 0.01:
				if speed > 0.35:
					accel = -20.0 * throttle
				else:
					var rev_r := clampf(-speed / max_rev, 0.0, 1.0)
					accel = -10.4 * torque_mult * (1.0 - 0.68 * rev_r) * throttle
			else:
				accel = -(0.42 * speed + 0.011 * speed * absf(speed))
				if absf(speed) < 0.08:
					speed = 0.0
		else:
			var g_idx := clampi(gear - 1, 0, 3)
			var g_max: float = GEAR_MAX_SPEEDS[g_idx] * (1.05 if is_sport else 1.0)
			var g_torq: float = GEAR_TORQUE[g_idx] * torque_mult
			if throttle > 0.01:
				if speed < -0.35:
					accel = 20.0 * throttle
				else:
					var fwd := maxf(0.0, speed)
					var sr: float = fwd / g_max
					var lug: float = (0.52 + 0.48 * minf(1.0, fwd / (g_max * 0.32))) if g_idx >= 1 else 1.0
					var lim: float = maxf(-0.4, 1.0 - (sr - 0.94) / 0.06) if sr > 0.94 else 1.0
					accel = g_torq * lug * (1.0 - 0.38 * minf(1.0, sr)) * lim * throttle
			else:
				var eng_brk := float(4 - g_idx) * 0.24
				accel = -((0.36 + eng_brk) * speed + 0.011 * speed * absf(speed))
				if absf(speed) < 0.08:
					speed = 0.0
	elif brake > 0.02:
		if speed > 0.45:
			accel = -24.0 * brake
		else:
			gear = -1
			var rev_r := clampf(-speed / max_rev, 0.0, 1.0)
			accel = -9.2 * torque_mult * (1.0 - 0.68 * rev_r) * brake
	elif throttle > 0.01:
		if speed < -0.35:
			accel = 20.0 * throttle
		else:
			if gear < 1:
				gear = 1
			var fwd := maxf(0.0, speed)
			var sb := 1.08 if is_sport else 1.0
			if gear == 1 and fwd > 15.0 * sb: gear = 2
			elif gear == 2 and fwd > 26.8 * sb: gear = 3
			elif gear == 3 and fwd > 40.5 * sb: gear = 4
			elif gear == 4 and fwd < 34.5 + kickdown * 4.0: gear = 3
			elif gear == 3 and fwd < 21.5 + kickdown * 3.0: gear = 2
			elif gear == 2 and fwd < 10.5 + kickdown * 2.0: gear = 1

			var g_idx := gear - 1
			var g_max: float = GEAR_MAX_SPEEDS[g_idx] * (1.05 if is_sport else 1.0)
			var g_torq: float = GEAR_TORQUE[g_idx] * torque_mult
			var sr := clampf(fwd / g_max, 0.0, 1.0)
			accel = g_torq * (1.0 - 0.44 * sr) * throttle
	else:
		accel = -(0.36 * speed + 0.011 * speed * absf(speed))
		if absf(speed) < 0.08:
			speed = 0.0
		if speed >= 0.0:
			if speed < 10.0: gear = 1
			elif speed < 21.0: gear = 2
			elif speed < 34.0: gear = 3

	var center_steer := steer * active_max_steer
	var lat_g := (speed * speed * tan(absf(center_steer))) / WHEELBASE if absf(center_steer) > 0.002 else 0.0
	accel -= signf(speed) * minf(3.5, lat_g * (0.025 if is_drift else 0.045))
	speed = clampf(speed + accel * safe_dt, -max_rev, max_car_spd)

	var yaw_rate := 0.0
	if absf(speed) > 0.08 and absf(center_steer) > 0.002:
		yaw_rate = speed / (WHEELBASE / tan(center_steer))
		if is_drift and speed > 7.0 and (throttle > 0.35 or handbrake):
			yaw_rate *= 1.18
		yaw += yaw_rate * safe_dt

	var target_slip := (steer * 0.22 * minf(1.0, (speed - 8.0) / 22.0)) if (is_drift and speed > 8.0 and absf(steer) > 0.14 and (throttle > 0.3 or handbrake)) else 0.0
	drift_slip_rad = _damp(drift_slip_rad, target_slip, 6.5, safe_dt)

	pos.x += sin(yaw) * speed * safe_dt
	pos.z += cos(yaw) * speed * safe_dt

	# Bridge parapet & map outer boundary guard
	var impact_speed := 0.0
	if track.is_over_bridge_deck(pos.x, pos.z):
		var bcx := track.get_bridge_center_x_at_z(pos.z)
		if bcx < INF * 0.5:
			var dx_b := pos.x - bcx
			if absf(dx_b) > 6.5:
				pos.x = bcx + signf(dx_b) * 6.5
				if impact_cooldown <= 0.0 and absf(speed) > 3.0:
					impact_speed = absf(speed) * 0.35
					impact_cooldown = 0.16
				speed *= 0.72
				yaw = _damp(yaw, 0.0 if cos(yaw) >= 0.0 else PI, 4.0, safe_dt)

	if pos.x < TrackData.MAP_MIN_X + 12.0 or pos.x > TrackData.MAP_MAX_X - 12.0 or pos.z < TrackData.MAP_MIN_Z + 12.0 or pos.z > TrackData.MAP_MAX_Z - 12.0:
		pos.x = clampf(pos.x, TrackData.MAP_MIN_X + 12.0, TrackData.MAP_MAX_X - 12.0)
		pos.z = clampf(pos.z, TrackData.MAP_MIN_Z + 12.0, TrackData.MAP_MAX_Z - 12.0)
		speed *= 0.6

	# Ackermann front knuckles & steering wheel
	var fl_ang := center_steer
	var fr_ang := center_steer
	if absf(center_steer) > 0.01:
		var r := WHEELBASE / tan(absf(center_steer))
		var inner := atan(WHEELBASE / maxf(0.6, r - TRACK_WIDTH * 0.5))
		var outer := atan(WHEELBASE / (r + TRACK_WIDTH * 0.5))
		if center_steer > 0.0:
			fl_ang = inner
			fr_ang = outer
		else:
			fl_ang = -outer
			fr_ang = -inner
	if steer_fl: steer_fl.rotation.y = fl_ang
	if steer_fr: steer_fr.rotation.y = fr_ang
	if steering_wheel:
		steering_wheel.quaternion = sw_base_quat * Quaternion(Vector3.BACK, steer * 6.5)

	# Wheel spin & RPM
	var abs_spd := absf(speed)
	var is_burnout := (handbrake or (gear == 1 and brake > 0.2)) and throttle > 0.25 and abs_spd < 1.5
	wheel_angle_f += (speed / FRONT_RADIUS) * safe_dt
	wheel_angle_r += (20.0 if is_burnout else (speed / REAR_RADIUS)) * safe_dt
	if wheel_fl: wheel_fl.rotation.x = wheel_angle_f
	if wheel_fr: wheel_fr.rotation.x = wheel_angle_f
	if wheel_rl: wheel_rl.rotation.x = wheel_angle_r
	if wheel_rr: wheel_rr.rotation.x = wheel_angle_r

	var target_rpm := 840.0
	if gear == 0 or is_burnout or (abs_spd < 0.35 and throttle > 0.05 and brake < 0.05):
		target_rpm = 840.0 + throttle * 5450.0
	else:
		var ratio: float = 2.68 if gear == -1 else GEAR_RATIOS[clampi(gear - 1, 0, 3)]
		var wheel_rpm := (abs_spd / (TAU * REAR_RADIUS)) * 60.0
		target_rpm = maxf(840.0, wheel_rpm * ratio * FINAL_DRIVE * 1.15 + throttle * 550.0)
	target_rpm = clampf(target_rpm, 800.0, 6500.0)
	rpm = _damp(rpm, target_rpm, 9.0 if throttle > 0.1 else 4.2, safe_dt)

	# 4-Corner ground sampling & suspension articulation
	var sin_y := sin(yaw)
	var cos_y := cos(yaw)
	var g_fl := track.ground_height_at(pos.x + 0.805 * cos_y + 1.42 * sin_y, pos.z - 0.805 * sin_y + 1.42 * cos_y)
	var g_fr := track.ground_height_at(pos.x - 0.805 * cos_y + 1.42 * sin_y, pos.z + 0.805 * sin_y + 1.42 * cos_y)
	var g_rl := track.ground_height_at(pos.x + 0.825 * cos_y - 1.38 * sin_y, pos.z - 0.825 * sin_y - 1.38 * cos_y)
	var g_rr := track.ground_height_at(pos.x - 0.825 * cos_y - 1.38 * sin_y, pos.z + 0.825 * sin_y - 1.38 * cos_y)

	heave_y = _damp(heave_y, (g_fl + g_fr + g_rl + g_rr) * 0.25, 16.0, safe_dt)
	pos.y = heave_y

	slope_pitch_rad = _damp(slope_pitch_rad, -atan2((g_fl + g_fr) * 0.5 - (g_rl + g_rr) * 0.5, WHEELBASE), 12.0, safe_dt)
	slope_roll_rad = _damp(slope_roll_rad, atan2((g_fl + g_rl) * 0.5 - (g_fr + g_rr) * 0.5, TRACK_WIDTH), 12.0, safe_dt)

	var long_acc := (speed - prev_speed) / maxf(safe_dt, 0.001)
	prev_speed = speed
	var lat_acc := speed * yaw_rate
	var roll_scale := 0.78 if is_sport else 1.0
	pitch_rad = _damp(pitch_rad, clampf(-long_acc * 0.0042, -0.055, 0.055), 9.0, safe_dt)
	roll_rad = _damp(roll_rad, clampf(lat_acc * 0.0055 * roll_scale, -0.065, 0.065), 9.5, safe_dt)

	var pitch_off := pitch_rad * 1.15
	var roll_off := roll_rad * 0.72
	if susp_fl: susp_fl.position.y = base_y_fl - pitch_off + roll_off
	if susp_fr: susp_fr.position.y = base_y_fr - pitch_off - roll_off
	if susp_rl: susp_rl.position.y = base_y_rl + pitch_off + roll_off
	if susp_rr: susp_rr.position.y = base_y_rr + pitch_off - roll_off
	if rear_axle: rear_axle.position.y = base_y_axle + pitch_off

	if body_shell:
		body_shell.rotation.x = pitch_rad
		body_shell.rotation.z = roll_rad
	if interior_group:
		interior_group.rotation.x = pitch_rad
		interior_group.rotation.z = roll_rad
	if chassis_frame:
		chassis_frame.rotation.x = pitch_rad
		chassis_frame.rotation.z = roll_rad

	hood_anim = _damp(hood_anim, 1.0 if hood_open else 0.0, 6.5, safe_dt)
	if hood_pivot:
		hood_pivot.rotation.x = -hood_anim * deg_to_rad(48.0)

	var is_braking := (brake > 0.05 and speed > 0.45) or handbrake
	if headlight_mat:
		headlight_mat.emission_enabled = true
		headlight_mat.emission_energy_multiplier = 4.2 if headlights_on else 0.3
	if taillight_mat:
		taillight_mat.emission_enabled = true
		taillight_mat.emission_energy_multiplier = 4.6 if is_braking else (1.8 if headlights_on else 0.4)

	sync_transform()

	var is_parked := abs_spd < 0.15 and throttle < 0.05 and brake < 0.05
	var gear_label := ""
	if is_manual:
		gear_label = "R" if gear == -1 else ("N" if gear == 0 else str(gear))
	else:
		gear_label = "R" if gear == -1 else ("P" if is_parked else "D")

	return {
		"speed_kmh": int(round(abs_spd * 3.6)),
		"rpm": int(round(rpm)),
		"gear": gear,
		"gear_label": gear_label,
		"steer_deg": int(round(rad_to_deg(center_steer))),
		"is_braking": is_braking,
		"impact_speed": impact_speed,
	}

func get_body_state() -> Dictionary:
	body_state["x"] = pos.x
	body_state["y"] = pos.y
	body_state["z"] = pos.z
	body_state["vx"] = sin(yaw) * speed
	body_state["vz"] = cos(yaw) * speed
	body_state["yaw"] = yaw
	body_state["speed"] = speed
	return body_state

func apply_car_collision(hit_yaw_imp: float) -> void:
	pos.x = body_state["x"]
	pos.z = body_state["z"]
	yaw += hit_yaw_imp
	speed = clampf(body_state["vx"] * sin(yaw) + body_state["vz"] * cos(yaw), -13.5, GEAR_MAX_SPEEDS[3])
	pos.y = track.ground_height_at(pos.x, pos.z)
	heave_y = pos.y
	sync_transform()

func sync_transform() -> void:
	position = Vector3(pos.x, heave_y, pos.z)
	rotation = Vector3(slope_pitch_rad, yaw + drift_slip_rad, slope_roll_rad)
