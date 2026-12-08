extends Node3D

const CHALLENGER_GLB := preload("res://assets/challenger_rt.glb")
const TOTAL_LAPS := 3

var track: TrackData
var player_car: PlayerCar
var npc_manager: NpcManager
var sound_synth: V8SoundSynth
var hud: RaceHud
var cam: Camera3D

var camera_mode := 0 # 0: chase, 1: hood, 2: orbit
var cam_pos := Vector3(1.2, 2.0, -6.4)
var cam_look := Vector3(0.0, 0.8, 1.5)
var cam_fov := 50.0

var race_started := false
var race_start_ms := 0
var lap_start_ms := 0
var total_race_ms := 0
var completed_laps := 0
var prev_progress := 0.0
var checkpoint_mask := 0
var player_wp_idx := 0
var race_finished := false
var finish_recorded := false
var final_pos := 1
var banner_timer := 0.0
var car_impact_cd := 0.0

func _ready() -> void:
	track = TrackData.new()
	WorldBuilder.build_world(self, track)

	player_car = PlayerCar.new()
	player_car.setup(track, CHALLENGER_GLB)
	add_child(player_car)

	npc_manager = NpcManager.new()
	npc_manager.setup(track, CHALLENGER_GLB)
	add_child(npc_manager)

	sound_synth = V8SoundSynth.new()
	add_child(sound_synth)

	cam = Camera3D.new()
	cam.current = true
	cam.far = 1800.0
	cam.fov = 50.0
	cam.position = cam_pos
	add_child(cam)

	hud = RaceHud.new()
	hud.build_ui(track)
	add_child(hud)

	hud.camera_cycled.connect(_cycle_camera)
	hud.headlights_toggled.connect(func(): player_car.headlights_on = not player_car.headlights_on)
	hud.audio_toggled.connect(func(on: bool): sound_synth.set_enabled(on))
	hud.race_restarted.connect(_restart_race)
	hud.shift_up_pressed.connect(func(): player_car.shift_up())
	hud.shift_down_pressed.connect(func(): player_car.shift_down())
	hud.transmission_mode_changed.connect(func(m: String): player_car.transmission_mode = m)
	hud.drive_mode_changed.connect(func(m: String): player_car.drive_mode = m)

	var start_prog := track.get_progress_from_xz(0.0, 0.0)
	player_wp_idx = start_prog["wp_idx"]
	prev_progress = start_prog["progress"]

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey:
		var ke := event as InputEventKey
		if ke.pressed and not ke.echo:
			if ke.keycode == KEY_C:
				_cycle_camera()
			elif ke.keycode == KEY_L:
				player_car.headlights_on = not player_car.headlights_on
			elif ke.keycode == KEY_H:
				hud.visible = not hud.visible
			elif ke.keycode == KEY_F:
				player_car.hood_open = not player_car.hood_open
			elif player_car.transmission_mode == "manual":
				if ke.keycode == KEY_E:
					player_car.shift_up()
				elif ke.keycode == KEY_Q:
					player_car.shift_down()

func _cycle_camera() -> void:
	camera_mode = (camera_mode + 1) % 3

func _restart_race() -> void:
	player_car.reset_car()
	npc_manager.reset_race()
	race_started = false
	race_finished = false
	finish_recorded = false
	completed_laps = 0
	checkpoint_mask = 0
	total_race_ms = 0
	banner_timer = 0.0
	hud.hide_lap_banner()
	var sp := track.get_progress_from_xz(0.0, 0.0)
	player_wp_idx = sp["wp_idx"]
	prev_progress = sp["progress"]

func _damp_v3(curr: Vector3, target: Vector3, lam: float, dt: float) -> Vector3:
	return curr.lerp(target, 1.0 - exp(-lam * dt))

func _process(delta: float) -> void:
	var dt := minf(delta, 0.05)
	if car_impact_cd > 0.0:
		car_impact_cd = maxf(0.0, car_impact_cd - dt)
	if banner_timer > 0.0:
		banner_timer -= dt
		if banner_timer <= 0.0:
			hud.hide_lap_banner()

	var thr_key := 1.0 if Input.is_action_pressed("move_forward") else 0.0
	var brk_key := 1.0 if Input.is_action_pressed("move_backward") else 0.0
	var lft_key := 1.0 if Input.is_action_pressed("steer_left") else 0.0
	var rgt_key := 1.0 if Input.is_action_pressed("steer_right") else 0.0

	var throttle := maxf(thr_key, 1.0 if hud.throttle_held else 0.0)
	var brake := maxf(brk_key, 1.0 if hud.brake_held else 0.0)
	var steer_in := clampf((lft_key - rgt_key) + hud.get_virtual_steer(), -1.0, 1.0)
	var handbrake := Input.is_action_pressed("handbrake")

	var now_ms := Time.get_ticks_msec()
	if not race_started and (throttle > 0.05 or absf(player_car.speed) > 0.5):
		race_started = true
		race_start_ms = now_ms
		lap_start_ms = now_ms

	var car_res := player_car.step_physics(dt, throttle, brake, steer_in, handbrake)
	var p_state := player_car.get_body_state()
	var npc_hit := npc_manager.update_npcs(dt, p_state, race_started)
	if npc_hit["collided"]:
		player_car.apply_car_collision(npc_hit["yaw_imp_a"])
		car_res["speed_kmh"] = int(round(absf(player_car.speed) * 3.6))

	# Track sequential checkpoints & finish line
	var prog_info := track.get_progress_from_xz(player_car.pos.x, player_car.pos.z, player_wp_idx)
	player_wp_idx = prog_info["wp_idx"]
	var raw_u: float = prog_info["progress"]

	if prev_progress > 0.9 and raw_u < 0.15 and checkpoint_mask == 7:
		lap_start_ms = now_ms
		completed_laps += 1
		checkpoint_mask = 0
		if completed_laps >= TOTAL_LAPS and not race_finished:
			race_finished = true
			total_race_ms = now_ms - race_start_ms
		elif not race_finished:
			sound_synth.trigger_lap_chime(false)
			var next_lap := completed_laps + 1
			hud.show_lap_banner("VOLTA FINAL!" if next_lap == TOTAL_LAPS else ("VOLTA %d / %d" % [next_lap, TOTAL_LAPS]))
			banner_timer = 2.4
	elif completed_laps == 0 and prev_progress > 0.9 and raw_u < 0.15:
		checkpoint_mask = 0

	if raw_u >= 0.2 and raw_u < 0.45:
		checkpoint_mask |= 1
	if raw_u >= 0.45 and raw_u < 0.7 and (checkpoint_mask & 1) != 0:
		checkpoint_mask |= 2
	if raw_u >= 0.7 and (checkpoint_mask & 2) != 0:
		checkpoint_mask |= 4
	prev_progress = raw_u

	var signed_u := (raw_u - 1.0) if (completed_laps == 0 and checkpoint_mask == 0 and raw_u > 0.9) else raw_u
	var player_total_prog := float(completed_laps) + signed_u

	var npc_dots := npc_manager.get_telemetry_dots()
	var all_racers: Array[Dictionary] = [
		{"name": "Você (R/T)", "is_player": true, "prog": player_total_prog, "pos": 1},
	]
	for d in npc_dots:
		all_racers.append({"name": d["name"], "is_player": false, "prog": d["total_progress"], "pos": 1})
	all_racers.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a["prog"] > b["prog"])
	var live_pos := 1
	for idx in range(all_racers.size()):
		all_racers[idx]["pos"] = idx + 1
		if all_racers[idx]["is_player"]:
			live_pos = idx + 1

	if race_finished and not finish_recorded:
		finish_recorded = true
		final_pos = live_pos
		var is_vic := (final_pos == 1)
		sound_synth.trigger_lap_chime(is_vic)
		hud.show_finish(is_vic, final_pos, total_race_ms, all_racers)

	sound_synth.update_sound(float(car_res["rpm"]), throttle)

	hud.update_hud({
		"speed_kmh": car_res["speed_kmh"],
		"rpm": car_res["rpm"],
		"gear_label": car_res["gear_label"],
		"steer_deg": car_res["steer_deg"],
		"pos_x": player_car.pos.x,
		"pos_z": player_car.pos.z,
		"yaw": player_car.yaw,
		"npc_dots": npc_dots,
		"position": final_pos if race_finished else live_pos,
		"total_racers": all_racers.size(),
		"lap": mini(TOTAL_LAPS, completed_laps + 1),
		"total_laps": TOTAL_LAPS,
		"lap_time_ms": (now_ms - lap_start_ms) if (race_started and not race_finished) else 0,
	})

	_update_camera(dt, car_res["speed_kmh"])

func _update_camera(dt: float, speed_kmh: int) -> void:
	var sy := sin(player_car.yaw)
	var cy := cos(player_car.yaw)
	var cp := player_car.pos
	var desired_pos := Vector3.ZERO
	var desired_look := Vector3.ZERO
	var target_fov := 50.0

	if camera_mode == 0:
		var dist := 6.4 + minf(absf(player_car.speed) * 0.035, 1.5)
		var cx := cp.x - sy * dist
		var cz := cp.z - cy * dist
		var g_behind := maxf(track.ground_height_at(cx, cz), track.terrain_bed_height_at(cx, cz))
		var slope_lift := sin(player_car.slope_pitch_rad) * dist
		desired_pos = Vector3(cx, maxf(cp.y + 2.05 + maxf(-0.35, slope_lift * 0.75), g_behind + 1.45), cz)
		desired_look = Vector3(cp.x + sy * 1.5, cp.y + 0.85, cp.z + cy * 1.5)
		target_fov = 50.0 + minf(float(speed_kmh) * 0.09, 13.0)
	elif camera_mode == 1:
		desired_pos = Vector3(cp.x + sy * 0.18 + cy * 0.34, cp.y + 1.24, cp.z + cy * 0.18 - sy * 0.34)
		desired_look = Vector3(cp.x + sy * 14.0, maxf(cp.y + 0.9, track.ground_height_at(cp.x + sy * 14.0, cp.z + cy * 14.0) + 0.85), cp.z + cy * 14.0)
		target_fov = 54.0
	else:
		desired_pos = Vector3(cp.x + 5.2 * cy + 5.4 * sy, cp.y + 2.1, cp.z - 5.2 * sy + 5.4 * cy)
		desired_look = Vector3(cp.x, cp.y + 0.7, cp.z)
		target_fov = 44.0

	cam_pos = _damp_v3(cam_pos, desired_pos, 12.0 if camera_mode == 1 else 7.2, dt)
	cam_look = _damp_v3(cam_look, desired_look, 14.0 if camera_mode == 1 else 9.8, dt)

	var g_cam := maxf(track.ground_height_at(cam_pos.x, cam_pos.z), track.terrain_bed_height_at(cam_pos.x, cam_pos.z))
	if cam_pos.y < g_cam + 0.85:
		cam_pos.y = g_cam + 0.85

	cam.position = cam_pos
	cam.look_at(cam_look, Vector3.UP)
	cam_fov = lerpf(cam_fov, target_fov, 1.0 - exp(-5.0 * dt))
	cam.fov = cam_fov
