class_name RaceHud
extends CanvasLayer

signal camera_cycled
signal headlights_toggled
signal audio_toggled(enabled: bool)
signal race_restarted
signal shift_up_pressed
signal shift_down_pressed
signal steering_mode_changed(mode: String)
signal transmission_mode_changed(mode: String)
signal drive_mode_changed(mode: String)

class MiniMapWidget extends Control:
	var track: TrackData
	var player_pos := Vector2.ZERO
	var player_yaw := 0.0
	var npc_dots: Array[Dictionary] = []

	func _draw() -> void:
		draw_rect(Rect2(Vector2.ZERO, size), Color(0.06, 0.075, 0.11, 0.90), true)
		if track == null or track.minimap_points.size() < 3:
			return
		var min_x := -295.0
		var max_x := 625.0
		var min_y := -580.0
		var max_y := 485.0
		var w := max_x - min_x
		var h := max_y - min_y
		var pad := 10.0
		var sx := (size.x - pad * 2.0) / w
		var sy := (size.y - pad * 2.0) / h
		var scale_f := minf(sx, sy)
		var off := Vector2((size.x - w * scale_f) * 0.5, (size.y - h * scale_f) * 0.5)

		var map_pt := func(wx: float, wz: float) -> Vector2:
			return off + Vector2((wx - min_x) * scale_f, (-wz - min_y) * scale_f)

		# Coastal bay silhouette
		var bay_poly := PackedVector2Array([
			map_pt.call(380.0, -68.0),
			map_pt.call(625.0, -68.0),
			map_pt.call(625.0, -212.0),
			map_pt.call(380.0, -208.0),
		])
		draw_colored_polygon(bay_poly, Color(0.08, 0.22, 0.34, 0.85))

		var pts := PackedVector2Array()
		for p in track.minimap_points:
			pts.append(off + Vector2((p.x - min_x) * scale_f, (p.y - min_y) * scale_f))
		pts.append(pts[0])

		draw_polyline(pts, Color(0.18, 0.21, 0.27), 6.0, true)
		draw_polyline(pts, Color(0.36, 0.42, 0.52), 3.0, true)

		# Start line
		draw_line(map_pt.call(-16.0, 12.0), map_pt.call(16.0, 12.0), Color(0.94, 0.26, 0.26), 2.5)

		# NPC dots
		for d in npc_dots:
			var np: Vector2 = map_pt.call(d["x"], d["z"])
			draw_circle(np, 4.0, d["color"])

		# Player triangle
		var pp: Vector2 = map_pt.call(player_pos.x, player_pos.y)
		var rot := -player_yaw
		var tri := PackedVector2Array([
			pp + Vector2(0.0, -7.0).rotated(rot),
			pp + Vector2(4.8, 5.2).rotated(rot),
			pp + Vector2(-4.8, 5.2).rotated(rot),
		])
		draw_colored_polygon(tri, Color(0.96, 0.22, 0.22))

class WheelWidget extends Control:
	var steer_val := 0.0
	var display_deg := 0.0
	var dragging := false
	var active_touch := -1

	func _gui_input(event: InputEvent) -> void:
		if event is InputEventMouseButton:
			var mb := event as InputEventMouseButton
			if mb.button_index == MOUSE_BUTTON_LEFT:
				if mb.pressed:
					dragging = true
					_update_from_x(mb.position.x)
				else:
					dragging = false
					steer_val = 0.0
		elif event is InputEventMouseMotion and dragging:
			var mm := event as InputEventMouseMotion
			_update_from_x(mm.position.x)
		elif event is InputEventScreenTouch:
			var st := event as InputEventScreenTouch
			if st.pressed and active_touch == -1:
				active_touch = st.index
				dragging = true
				_update_from_x(st.position.x)
			elif not st.pressed and st.index == active_touch:
				active_touch = -1
				dragging = false
				steer_val = 0.0
		elif event is InputEventScreenDrag:
			var sd := event as InputEventScreenDrag
			if sd.index == active_touch:
				_update_from_x(sd.position.x)

	func _update_from_x(lx: float) -> void:
		var cx := size.x * 0.5
		steer_val = clampf(-(lx - cx) / maxf(1.0, size.x * 0.45), -1.0, 1.0)
		queue_redraw()

	func _draw() -> void:
		var center := size * 0.5
		var r := minf(size.x, size.y) * 0.42
		var ang := -steer_val * 4.2 if dragging else deg_to_rad(-display_deg * 11.5)

		# Walnut outer rim
		draw_arc(center, r, 0.0, TAU, 48, Color(0.38, 0.16, 0.07), 13.0, true)
		draw_arc(center, r - 6.0, 0.0, TAU, 40, Color(0.85, 0.87, 0.90, 0.35), 1.5, true)

		# Top sight stripe
		var top_a := ang - PI * 0.5
		draw_line(center + Vector2.from_angle(top_a) * (r - 6.0), center + Vector2.from_angle(top_a) * (r + 6.0), Color(0.92, 0.18, 0.18), 4.0)

		# 3 brushed chrome spokes
		for a_off in [0.0, PI, PI * 0.5]:
			var sp := Vector2.from_angle(ang + a_off)
			draw_line(center + sp * 16.0, center + sp * (r - 5.0), Color(0.78, 0.81, 0.86), 8.0)

		# Center horn cap
		draw_circle(center, 18.0, Color(0.11, 0.12, 0.15))
		draw_arc(center, 18.0, 0.0, TAU, 24, Color(0.80, 0.82, 0.88), 2.5, true)
		draw_circle(center, 9.0, Color(0.58, 0.10, 0.10))

class SliderSteerWidget extends Control:
	var steer_val := 0.0
	var display_deg := 0.0
	var dragging := false
	var active_touch := -1

	func _gui_input(event: InputEvent) -> void:
		if event is InputEventMouseButton:
			var mb := event as InputEventMouseButton
			if mb.button_index == MOUSE_BUTTON_LEFT:
				if mb.pressed:
					dragging = true
					_update_x(mb.position.x)
				else:
					dragging = false
					steer_val = 0.0
		elif event is InputEventMouseMotion and dragging:
			_update_x((event as InputEventMouseMotion).position.x)
		elif event is InputEventScreenTouch:
			var st := event as InputEventScreenTouch
			if st.pressed and active_touch == -1:
				active_touch = st.index
				dragging = true
				_update_x(st.position.x)
			elif not st.pressed and st.index == active_touch:
				active_touch = -1
				dragging = false
				steer_val = 0.0
		elif event is InputEventScreenDrag:
			var sd := event as InputEventScreenDrag
			if sd.index == active_touch:
				_update_x(sd.position.x)

	func _update_x(lx: float) -> void:
		var rel := lx / maxf(1.0, size.x)
		steer_val = clampf((0.5 - rel) / 0.42, -1.0, 1.0)
		queue_redraw()

	func _draw() -> void:
		var rect := Rect2(Vector2.ZERO, size)
		draw_rect(rect, Color(0.08, 0.095, 0.14, 0.92), true)
		draw_rect(rect, Color(1.0, 1.0, 1.0, 0.16), false, 1.5)
		draw_line(Vector2(size.x * 0.5, 10.0), Vector2(size.x * 0.5, size.y - 10.0), Color(1, 1, 1, 0.18), 1.5)
		var v := steer_val if dragging else clampf(display_deg / 28.0, -1.0, 1.0)
		var thumb_x := size.x * (0.5 - v * 0.38)
		var thumb_col := Color(0.88, 0.20, 0.20) if (dragging or absf(v) > 0.08) else Color(0.22, 0.25, 0.32)
		draw_rect(Rect2(thumb_x - 18.0, 7.0, 36.0, size.y - 14.0), thumb_col, true)
		draw_line(Vector2(thumb_x, 15.0), Vector2(thumb_x, size.y - 15.0), Color(1, 1, 1, 0.85), 2.5)

var root_ctrl: Control
var minimap: MiniMapWidget
var top_center: CenterContainer
var banner_center: CenterContainer
var tr_vbox: VBoxContainer
var bl_holder: Control
var bc_center: CenterContainer
var br_hb: HBoxContainer
var left_arrow_btn: Button
var right_arrow_btn: Button
var brake_btn: Button
var accel_btn: Button
var shift_up_btn: Button
var shift_dn_btn: Button
var race_pos_lbl: Label
var race_lap_lbl: Label
var race_time_lbl: Label
var lap_banner_panel: PanelContainer
var lap_banner_lbl: Label
var speed_lbl: Label
var rpm_bar: ProgressBar
var rpm_lbl: Label
var gear_lbl: Label
var mode_tag_lbl: Label

var wheel_ctrl: WheelWidget
var arrows_ctrl: HBoxContainer
var slider_ctrl: SliderSteerWidget
var manual_shift_box: VBoxContainer
var manual_gear_lbl: Label
var modes_drawer: PanelContainer
var finish_overlay: PanelContainer
var finish_title_lbl: Label
var finish_sub_lbl: Label
var finish_standings_lbl: Label

var arrow_left_held := false
var arrow_right_held := false
var throttle_held := false
var brake_held := false
var audio_on := false
var headlights_on := true
var hud_hidden := false
var current_steer_mode := "wheel"
var current_trans_mode := "auto"
var current_drive_mode := "normal"

var dir_btns := {}
var trans_btns := {}
var drive_btns := {}
var action_btns: Array[Button] = []

func build_ui(track: TrackData) -> void:
	root_ctrl = Control.new()
	root_ctrl.set_anchors_preset(Control.PRESET_FULL_RECT)
	root_ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root_ctrl)

	# 1. Top-Left MiniMap
	minimap = MiniMapWidget.new()
	minimap.track = track
	minimap.position = Vector2(16, 16)
	minimap.size = Vector2(142, 166)
	minimap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(minimap)

	# 2. Top-Center Race Strip
	top_center = CenterContainer.new()
	top_center.set_anchors_preset(Control.PRESET_TOP_WIDE)
	top_center.offset_top = 14
	top_center.offset_bottom = 62
	top_center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(top_center)

	var strip := _make_panel()
	top_center.add_child(strip)
	var strip_hb := HBoxContainer.new()
	strip_hb.add_theme_constant_override("separation", 12)
	strip.add_child(strip_hb)

	race_pos_lbl = _make_label("1º / 5", 19, Color(0.98, 0.78, 0.22))
	race_lap_lbl = _make_label("VOLTA 1/3", 16, Color.WHITE)
	race_time_lbl = _make_label("00:00.0", 15, Color(0.84, 0.87, 0.92))
	strip_hb.add_child(race_pos_lbl)
	strip_hb.add_child(race_lap_lbl)
	strip_hb.add_child(race_time_lbl)

	# Lap Transition Banner
	banner_center = CenterContainer.new()
	banner_center.set_anchors_preset(Control.PRESET_TOP_WIDE)
	banner_center.offset_top = 74
	banner_center.offset_bottom = 116
	banner_center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(banner_center)

	lap_banner_panel = _make_panel(Color(0.82, 0.14, 0.14, 0.94))
	lap_banner_panel.visible = false
	banner_center.add_child(lap_banner_panel)
	lap_banner_lbl = _make_label("VOLTA 2 / 3", 18, Color.WHITE)
	lap_banner_panel.add_child(lap_banner_lbl)

	# 3. Top-Right Action Bar + Modes Drawer
	tr_vbox = VBoxContainer.new()
	tr_vbox.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	tr_vbox.anchor_left = 1.0
	tr_vbox.anchor_right = 1.0
	tr_vbox.offset_left = -460
	tr_vbox.offset_right = -14
	tr_vbox.offset_top = 14
	tr_vbox.offset_bottom = 260
	tr_vbox.alignment = BoxContainer.ALIGNMENT_BEGIN
	tr_vbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(tr_vbox)

	var bar_align := HBoxContainer.new()
	bar_align.alignment = BoxContainer.ALIGNMENT_END
	bar_align.mouse_filter = Control.MOUSE_FILTER_IGNORE
	tr_vbox.add_child(bar_align)

	var action_panel := _make_panel()
	bar_align.add_child(action_panel)
	var act_hb := HBoxContainer.new()
	act_hb.add_theme_constant_override("separation", 6)
	action_panel.add_child(act_hb)

	var cam_btn := _make_btn("Cam")
	cam_btn.pressed.connect(func(): camera_cycled.emit())
	var hl_btn := _make_btn("Luz")
	hl_btn.pressed.connect(func():
		headlights_on = not headlights_on
		headlights_toggled.emit()
	)
	var modes_btn := _make_btn("Modos")
	modes_btn.pressed.connect(func(): modes_drawer.visible = not modes_drawer.visible)
	var som_btn := _make_btn("Som")
	som_btn.pressed.connect(func():
		audio_on = not audio_on
		som_btn.text = "Som:ON" if audio_on else "Som"
		audio_toggled.emit(audio_on)
	)
	var rst_btn := _make_btn("Rein.")
	rst_btn.pressed.connect(func(): race_restarted.emit())
	var fs_btn := _make_btn("Tela")
	fs_btn.pressed.connect(_toggle_fullscreen)

	action_btns = [cam_btn, hl_btn, modes_btn, som_btn, rst_btn, fs_btn]
	for b in action_btns:
		act_hb.add_child(b)

	# Modes Drawer
	var drawer_align := HBoxContainer.new()
	drawer_align.alignment = BoxContainer.ALIGNMENT_END
	drawer_align.mouse_filter = Control.MOUSE_FILTER_IGNORE
	tr_vbox.add_child(drawer_align)

	modes_drawer = _make_panel()
	modes_drawer.visible = false
	drawer_align.add_child(modes_drawer)
	var m_vb := VBoxContainer.new()
	m_vb.add_theme_constant_override("separation", 8)
	modes_drawer.add_child(m_vb)

	m_vb.add_child(_make_label("DIREÇÃO", 11, Color(0.62, 0.66, 0.74)))
	var d_hb := HBoxContainer.new()
	m_vb.add_child(d_hb)
	for item in [["wheel", "Volante"], ["arrows", "Setas"], ["slider", "Barra"]]:
		var b := _make_btn(item[1])
		b.pressed.connect(func(): _select_steering_mode(item[0]))
		d_hb.add_child(b)
		dir_btns[item[0]] = b

	m_vb.add_child(_make_label("CÂMBIO", 11, Color(0.62, 0.66, 0.74)))
	var t_hb := HBoxContainer.new()
	m_vb.add_child(t_hb)
	for item in [["auto", "Automático"], ["manual", "Manual"]]:
		var b := _make_btn(item[1])
		b.pressed.connect(func(): _select_transmission_mode(item[0]))
		t_hb.add_child(b)
		trans_btns[item[0]] = b

	m_vb.add_child(_make_label("MODO DE CONDUÇÃO", 11, Color(0.62, 0.66, 0.74)))
	var dr_hb := HBoxContainer.new()
	m_vb.add_child(dr_hb)
	for item in [["normal", "Normal"], ["sport", "Sport"], ["drift", "Drift"]]:
		var b := _make_btn(item[1])
		b.pressed.connect(func(): _select_drive_mode(item[0]))
		dr_hb.add_child(b)
		drive_btns[item[0]] = b

	# 4. Bottom-Left Steering Controls
	bl_holder = Control.new()
	bl_holder.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	bl_holder.anchor_top = 1.0
	bl_holder.anchor_bottom = 1.0
	bl_holder.offset_left = 14
	bl_holder.offset_top = -170
	bl_holder.offset_right = 245
	bl_holder.offset_bottom = -14
	bl_holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(bl_holder)

	wheel_ctrl = WheelWidget.new()
	wheel_ctrl.size = Vector2(144, 144)
	wheel_ctrl.position = Vector2(0, 6)
	bl_holder.add_child(wheel_ctrl)

	arrows_ctrl = HBoxContainer.new()
	arrows_ctrl.position = Vector2(0, 68)
	arrows_ctrl.add_theme_constant_override("separation", 10)
	arrows_ctrl.visible = false
	bl_holder.add_child(arrows_ctrl)

	left_arrow_btn = _make_pedal_btn("◀", Vector2(72, 72))
	left_arrow_btn.button_down.connect(func(): arrow_left_held = true)
	left_arrow_btn.button_up.connect(func(): arrow_left_held = false)
	left_arrow_btn.mouse_exited.connect(func(): arrow_left_held = false)
	right_arrow_btn = _make_pedal_btn("▶", Vector2(72, 72))
	right_arrow_btn.button_down.connect(func(): arrow_right_held = true)
	right_arrow_btn.button_up.connect(func(): arrow_right_held = false)
	right_arrow_btn.mouse_exited.connect(func(): arrow_right_held = false)
	arrows_ctrl.add_child(left_arrow_btn)
	arrows_ctrl.add_child(right_arrow_btn)

	slider_ctrl = SliderSteerWidget.new()
	slider_ctrl.size = Vector2(215, 58)
	slider_ctrl.position = Vector2(0, 82)
	slider_ctrl.visible = false
	bl_holder.add_child(slider_ctrl)

	# 5. Bottom-Center Speedometer Cluster
	bc_center = CenterContainer.new()
	bc_center.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	bc_center.anchor_top = 1.0
	bc_center.anchor_bottom = 1.0
	bc_center.offset_top = -82
	bc_center.offset_bottom = -16
	bc_center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(bc_center)

	var spd_panel := _make_panel()
	bc_center.add_child(spd_panel)
	var spd_hb := HBoxContainer.new()
	spd_hb.add_theme_constant_override("separation", 12)
	spd_panel.add_child(spd_hb)

	speed_lbl = _make_label("0 km/h", 22, Color.WHITE)
	spd_hb.add_child(speed_lbl)

	var rpm_vb := VBoxContainer.new()
	rpm_vb.custom_minimum_size = Vector2(96, 30)
	spd_hb.add_child(rpm_vb)
	rpm_lbl = _make_label("RPM 840", 11, Color(0.84, 0.87, 0.92))
	rpm_vb.add_child(rpm_lbl)
	rpm_bar = ProgressBar.new()
	rpm_bar.min_value = 800
	rpm_bar.max_value = 6500
	rpm_bar.value = 840
	rpm_bar.show_percentage = false
	rpm_bar.custom_minimum_size = Vector2(96, 8)
	rpm_vb.add_child(rpm_bar)

	gear_lbl = _make_label("P", 20, Color(0.98, 0.78, 0.28))
	spd_hb.add_child(gear_lbl)
	mode_tag_lbl = _make_label("", 10, Color(0.98, 0.65, 0.25))
	spd_hb.add_child(mode_tag_lbl)

	# 6. Bottom-Right Manual Pushbuttons (+ / -) + Pedals
	br_hb = HBoxContainer.new()
	br_hb.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	br_hb.anchor_left = 1.0
	br_hb.anchor_top = 1.0
	br_hb.anchor_right = 1.0
	br_hb.anchor_bottom = 1.0
	br_hb.offset_left = -245
	br_hb.offset_top = -142
	br_hb.offset_right = -14
	br_hb.offset_bottom = -14
	br_hb.alignment = BoxContainer.ALIGNMENT_END
	br_hb.add_theme_constant_override("separation", 8)
	br_hb.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(br_hb)

	manual_shift_box = VBoxContainer.new()
	manual_shift_box.add_theme_constant_override("separation", 4)
	manual_shift_box.visible = false
	br_hb.add_child(manual_shift_box)

	shift_up_btn = _make_pedal_btn("▲ +", Vector2(54, 40))
	shift_up_btn.pressed.connect(func(): shift_up_pressed.emit())
	manual_gear_lbl = _make_label("1", 16, Color(0.98, 0.78, 0.28))
	manual_gear_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	shift_dn_btn = _make_pedal_btn("▼ −", Vector2(54, 40))
	shift_dn_btn.pressed.connect(func(): shift_down_pressed.emit())
	manual_shift_box.add_child(shift_up_btn)
	manual_shift_box.add_child(manual_gear_lbl)
	manual_shift_box.add_child(shift_dn_btn)

	brake_btn = _make_pedal_btn("FREIO", Vector2(68, 88))
	brake_btn.button_down.connect(func(): brake_held = true)
	brake_btn.button_up.connect(func(): brake_held = false)
	brake_btn.mouse_exited.connect(func(): brake_held = false)
	accel_btn = _make_pedal_btn("ACEL", Vector2(64, 118))
	accel_btn.button_down.connect(func(): throttle_held = true)
	accel_btn.button_up.connect(func(): throttle_held = false)
	accel_btn.mouse_exited.connect(func(): throttle_held = false)
	br_hb.add_child(brake_btn)
	br_hb.add_child(accel_btn)

	# 7. Finish / Victory Overlay
	var fin_center := CenterContainer.new()
	fin_center.set_anchors_preset(Control.PRESET_FULL_RECT)
	fin_center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root_ctrl.add_child(fin_center)

	finish_overlay = _make_panel(Color(0.07, 0.085, 0.13, 0.96))
	finish_overlay.custom_minimum_size = Vector2(340, 240)
	finish_overlay.visible = false
	fin_center.add_child(finish_overlay)

	var fin_vb := VBoxContainer.new()
	fin_vb.add_theme_constant_override("separation", 12)
	finish_overlay.add_child(fin_vb)
	finish_title_lbl = _make_label("VITÓRIA!", 24, Color(0.98, 0.80, 0.22))
	finish_sub_lbl = _make_label("", 14, Color(0.80, 0.84, 0.90))
	finish_standings_lbl = _make_label("", 14, Color.WHITE)
	fin_vb.add_child(finish_title_lbl)
	fin_vb.add_child(finish_sub_lbl)
	fin_vb.add_child(finish_standings_lbl)

	var fin_btns := HBoxContainer.new()
	fin_btns.add_theme_constant_override("separation", 10)
	fin_vb.add_child(fin_btns)
	var again_btn := _make_btn("Correr Novamente")
	again_btn.pressed.connect(func():
		finish_overlay.visible = false
		race_restarted.emit()
	)
	var cont_btn := _make_btn("Continuar")
	cont_btn.pressed.connect(func(): finish_overlay.visible = false)
	fin_btns.add_child(again_btn)
	fin_btns.add_child(cont_btn)

	_refresh_mode_buttons()

func _ready() -> void:
	get_viewport().size_changed.connect(_apply_responsive_layout)
	_apply_responsive_layout()

func _apply_responsive_layout() -> void:
	if not is_inside_tree():
		return
	var vp_w := get_viewport().get_visible_rect().size.x
	var mobile := vp_w < 700.0
	if mobile:
		minimap.position = Vector2(10, 10)
		minimap.size = Vector2(92, 108)
		top_center.offset_top = 60
		top_center.offset_bottom = 104
		banner_center.offset_top = 112
		banner_center.offset_bottom = 152
		tr_vbox.offset_left = -280
		tr_vbox.offset_right = -10
		tr_vbox.offset_top = 10
		for b in action_btns:
			b.add_theme_font_size_override("font_size", 11)
		wheel_ctrl.size = Vector2(112, 112)
		wheel_ctrl.position = Vector2(0, 38)
		left_arrow_btn.custom_minimum_size = Vector2(56, 56)
		right_arrow_btn.custom_minimum_size = Vector2(56, 56)
		arrows_ctrl.position = Vector2(0, 86)
		slider_ctrl.size = Vector2(154, 48)
		slider_ctrl.position = Vector2(0, 94)
		shift_up_btn.custom_minimum_size = Vector2(44, 34)
		shift_dn_btn.custom_minimum_size = Vector2(44, 34)
		brake_btn.custom_minimum_size = Vector2(54, 72)
		accel_btn.custom_minimum_size = Vector2(52, 96)
		bc_center.offset_top = -182
		bc_center.offset_bottom = -132
		speed_lbl.add_theme_font_size_override("font_size", 17)
		gear_lbl.add_theme_font_size_override("font_size", 17)
	else:
		minimap.position = Vector2(16, 16)
		minimap.size = Vector2(142, 166)
		top_center.offset_top = 14
		top_center.offset_bottom = 62
		banner_center.offset_top = 74
		banner_center.offset_bottom = 116
		tr_vbox.offset_left = -460
		tr_vbox.offset_right = -14
		tr_vbox.offset_top = 14
		for b in action_btns:
			b.add_theme_font_size_override("font_size", 13)
		wheel_ctrl.size = Vector2(144, 144)
		wheel_ctrl.position = Vector2(0, 6)
		left_arrow_btn.custom_minimum_size = Vector2(72, 72)
		right_arrow_btn.custom_minimum_size = Vector2(72, 72)
		arrows_ctrl.position = Vector2(0, 68)
		slider_ctrl.size = Vector2(215, 58)
		slider_ctrl.position = Vector2(0, 82)
		shift_up_btn.custom_minimum_size = Vector2(54, 40)
		shift_dn_btn.custom_minimum_size = Vector2(54, 40)
		brake_btn.custom_minimum_size = Vector2(68, 88)
		accel_btn.custom_minimum_size = Vector2(64, 118)
		bc_center.offset_top = -82
		bc_center.offset_bottom = -16
		speed_lbl.add_theme_font_size_override("font_size", 22)
		gear_lbl.add_theme_font_size_override("font_size", 20)
	minimap.queue_redraw()
	wheel_ctrl.queue_redraw()
	slider_ctrl.queue_redraw()

func _toggle_fullscreen() -> void:
	var cur := DisplayServer.window_get_mode()
	if cur == DisplayServer.WINDOW_MODE_FULLSCREEN:
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)
	else:
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)

func _select_steering_mode(m: String) -> void:
	current_steer_mode = m
	wheel_ctrl.visible = (m == "wheel")
	arrows_ctrl.visible = (m == "arrows")
	slider_ctrl.visible = (m == "slider")
	wheel_ctrl.steer_val = 0.0
	slider_ctrl.steer_val = 0.0
	arrow_left_held = false
	arrow_right_held = false
	_refresh_mode_buttons()
	steering_mode_changed.emit(m)

func _select_transmission_mode(m: String) -> void:
	current_trans_mode = m
	manual_shift_box.visible = (m == "manual")
	_refresh_mode_buttons()
	transmission_mode_changed.emit(m)

func _select_drive_mode(m: String) -> void:
	current_drive_mode = m
	_refresh_mode_buttons()
	drive_mode_changed.emit(m)

func _refresh_mode_buttons() -> void:
	for k in dir_btns:
		dir_btns[k].modulate = Color(1.0, 0.45, 0.45) if k == current_steer_mode else Color.WHITE
	for k in trans_btns:
		trans_btns[k].modulate = Color(1.0, 0.80, 0.35) if k == current_trans_mode else Color.WHITE
	for k in drive_btns:
		drive_btns[k].modulate = Color(1.0, 0.45, 0.45) if k == current_drive_mode else Color.WHITE

func get_virtual_steer() -> float:
	if current_steer_mode == "wheel":
		return wheel_ctrl.steer_val
	elif current_steer_mode == "slider":
		return slider_ctrl.steer_val
	else:
		return (1.0 if arrow_left_held else 0.0) - (1.0 if arrow_right_held else 0.0)

func update_hud(data: Dictionary) -> void:
	var spd: int = data["speed_kmh"]
	var rpm: int = data["rpm"]
	var g_lbl: String = data["gear_label"]
	var s_deg: int = data["steer_deg"]

	speed_lbl.text = "%d km/h" % spd
	rpm_lbl.text = "RPM %d" % rpm
	rpm_bar.value = rpm
	gear_lbl.text = g_lbl
	manual_gear_lbl.text = g_lbl

	var tags: Array[String] = []
	if current_trans_mode == "manual": tags.append("MAN")
	if current_drive_mode == "sport": tags.append("SPORT")
	elif current_drive_mode == "drift": tags.append("DRIFT")
	mode_tag_lbl.text = " · ".join(tags)

	wheel_ctrl.display_deg = float(s_deg)
	wheel_ctrl.queue_redraw()
	slider_ctrl.display_deg = float(s_deg)
	slider_ctrl.queue_redraw()

	race_pos_lbl.text = "%dº / %d" % [data["position"], data["total_racers"]]
	race_lap_lbl.text = "VOLTA %d/%d" % [data["lap"], data["total_laps"]]
	race_time_lbl.text = _fmt_ms(data["lap_time_ms"])

	minimap.player_pos = Vector2(data["pos_x"], data["pos_z"])
	minimap.player_yaw = data["yaw"]
	minimap.npc_dots = data["npc_dots"]
	minimap.queue_redraw()

func show_lap_banner(txt: String) -> void:
	lap_banner_lbl.text = txt
	lap_banner_panel.visible = true

func hide_lap_banner() -> void:
	lap_banner_panel.visible = false

func show_finish(is_victory: bool, pos_rank: int, total_ms: int, standings: Array[Dictionary]) -> void:
	finish_title_lbl.text = "VITÓRIA!" if is_victory else ("FIM · %dº LUGAR" % pos_rank)
	finish_sub_lbl.text = "Tempo total: %s" % _fmt_ms(total_ms)
	var lines: Array[String] = []
	for s in standings:
		var marker := " (VOCÊ)" if s["is_player"] else ""
		lines.append("%dº  %s%s" % [s["pos"], s["name"], marker])
	finish_standings_lbl.text = "\n".join(lines)
	finish_overlay.visible = true

func _fmt_ms(ms: int) -> String:
	var safe := maxi(0, ms)
	var tot_s := safe / 1000
	var mins := tot_s / 60
	var secs := tot_s % 60
	var tenths := (safe % 1000) / 100
	return "%02d:%02d.%d" % [mins, secs, tenths]

func _make_panel(bg: Color = Color(0.06, 0.075, 0.11, 0.90)) -> PanelContainer:
	var p := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = Color(1, 1, 1, 0.14)
	sb.set_border_width_all(1)
	sb.set_corner_radius_all(12)
	sb.set_content_margin_all(10)
	p.add_theme_stylebox_override("panel", sb)
	return p

func _make_label(txt: String, font_sz: int, col: Color) -> Label:
	var l := Label.new()
	l.text = txt
	l.add_theme_font_size_override("font_size", font_sz)
	l.add_theme_color_override("font_color", col)
	return l

func _make_btn(txt: String) -> Button:
	var b := Button.new()
	b.text = txt
	b.add_theme_font_size_override("font_size", 13)
	b.focus_mode = Control.FOCUS_NONE
	return b

func _make_pedal_btn(txt: String, sz: Vector2) -> Button:
	var b := Button.new()
	b.text = txt
	b.custom_minimum_size = sz
	b.add_theme_font_size_override("font_size", 14)
	b.focus_mode = Control.FOCUS_NONE
	return b
