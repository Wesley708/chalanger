class_name TrackData
extends RefCounted

const MAP_MIN_X := -360.0
const MAP_MAX_X := 690.0
const MAP_MIN_Z := -540.0
const MAP_MAX_Z := 630.0
const ROAD_WIDTH := 14.5
const WATER_LEVEL := -1.0
const CAR_HALF_WIDTH := 1.04
const CAR_HALF_LENGTH := 2.42

const CIRCUIT_POINTS: Array[Vector3] = [
	Vector3(0, 0, -135),
	Vector3(0, 0, 0),
	Vector3(0, 0, 155),
	Vector3(-42, 0, 270),
	Vector3(-168, 0, 305),
	Vector3(-238, 0, 408),
	Vector3(-145, 0, 498),
	Vector3(-12, 0, 445),
	Vector3(98, 0, 522),
	Vector3(235, 0, 505),
	Vector3(318, 0, 405),
	Vector3(242, 0, 302),
	Vector3(388, 0, 258),
	Vector3(518, 0, 326),
	Vector3(568, 0, 195),
	Vector3(486, 0, 82),
	Vector3(534, 0, -10),
	Vector3(522, 0, -56),
	Vector3(518, 0, -140),
	Vector3(514, 0, -224),
	Vector3(462, 0, -335),
	Vector3(322, 0, -372),
	Vector3(235, 0, -285),
	Vector3(135, 0, -398),
	Vector3(22, 0, -428),
	Vector3(-105, 0, -345),
	Vector3(-52, 0, -225),
]

class Waypoint:
	var t: float
	var s: float
	var x: float
	var z: float
	var tan_x: float
	var tan_z: float
	var right_x: float
	var right_z: float
	var curvature: float

var waypoints: Array[Waypoint] = []
var total_length := 1.0
var finish_t := 0.0
var bridge_spine: Array[Dictionary] = []
var minimap_points: PackedVector2Array = PackedVector2Array()

const GRID_STEP := 8.0
var grid_w := 0
var grid_h := 0
var road_dist_grid: PackedFloat32Array = PackedFloat32Array()

func _init() -> void:
	_build_spline_and_waypoints()
	_build_road_distance_grid()

static func _eval_catmull_rom_closed(u: float, tension: float = 0.45) -> Vector3:
	var n := CIRCUIT_POINTS.size()
	var scaled := fmod(u, 1.0)
	if scaled < 0.0:
		scaled += 1.0
	var f_idx: float = scaled * float(n)
	var i: int = int(floorf(f_idx)) % n
	var t: float = f_idx - floorf(f_idx)

	var p0 := CIRCUIT_POINTS[(i - 1 + n) % n]
	var p1 := CIRCUIT_POINTS[i]
	var p2 := CIRCUIT_POINTS[(i + 1) % n]
	var p3 := CIRCUIT_POINTS[(i + 2) % n]

	var v0 := (p2 - p0) * tension
	var v1 := (p3 - p1) * tension
	var t2: float = t * t
	var t3: float = t2 * t

	return (2.0 * p1 - 2.0 * p2 + v0 + v1) * t3 \
		+ (-3.0 * p1 + 3.0 * p2 - 2.0 * v0 - v1) * t2 \
		+ v0 * t \
		+ p1

func _build_spline_and_waypoints() -> void:
	# Dense arc-length table for uniform spaced resampling
	var dense_n := 2400
	var dense_pts: Array[Vector3] = []
	var cum_len: Array[float] = []
	dense_pts.resize(dense_n + 1)
	cum_len.resize(dense_n + 1)

	var acc := 0.0
	for i in range(dense_n + 1):
		var u := float(i) / float(dense_n)
		var pt := _eval_catmull_rom_closed(u, 0.45)
		dense_pts[i] = pt
		if i > 0:
			acc += pt.distance_to(dense_pts[i - 1])
		cum_len[i] = acc
	total_length = maxf(1.0, acc)

	# Helper to sample uniform arc length s in [0, total_length)
	var sample_at_s := func(target_s: float) -> Vector3:
		var lo := 0
		var hi := dense_n
		while hi - lo > 1:
			var mid := (lo + hi) >> 1
			if cum_len[mid] <= target_s:
				lo = mid
			else:
				hi = mid
		var span := cum_len[hi] - cum_len[lo]
		var frac := (target_s - cum_len[lo]) / span if span > 0.0001 else 0.0
		return dense_pts[lo].lerp(dense_pts[hi], frac)

	var count := 600
	var seg_len := total_length / float(count)
	var raw_pts: Array[Vector3] = []
	raw_pts.resize(count)
	for i in range(count):
		raw_pts[i] = sample_at_s.call((float(i) / float(count)) * total_length)

	waypoints.clear()
	for i in range(count):
		var curr := raw_pts[i]
		var prev := raw_pts[(i - 1 + count) % count]
		var next := raw_pts[(i + 1) % count]
		var prev3 := raw_pts[(i - 3 + count) % count]
		var next3 := raw_pts[(i + 3) % count]

		var tan := (next - prev).normalized()
		# right = cross(tan, up(0,1,0)) = (-tan.z, 0, tan.x)
		var right := Vector3(-tan.z, 0.0, tan.x).normalized()

		var t1 := (curr - prev3).normalized()
		var t2 := (next3 - curr).normalized()
		var dot_v := clampf(t1.dot(t2), -1.0, 1.0)
		var d_theta := acos(dot_v)
		var curvature := d_theta / maxf(1.0, 6.0 * seg_len)

		var wp := Waypoint.new()
		wp.t = float(i) / float(count)
		wp.s = wp.t * total_length
		wp.x = curr.x
		wp.z = curr.z
		wp.tan_x = tan.x
		wp.tan_z = tan.z
		wp.right_x = right.x
		wp.right_z = right.z
		wp.curvature = curvature
		waypoints.append(wp)

		if wp.x > 450.0 and wp.z >= -232.0 and wp.z <= -48.0:
			bridge_spine.append({
				"x": wp.x,
				"z": wp.z,
				"tan_x": wp.tan_x,
				"tan_z": wp.tan_z,
				"right_x": wp.right_x,
				"right_z": wp.right_z,
			})

	bridge_spine.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a["z"] < b["z"])
	finish_t = float(find_nearest_wp_idx(0.0, 12.0)) / float(count)

	# Minimap polyline (240 points)
	minimap_points.clear()
	for i in range(0, count, 2):
		var w := waypoints[i]
		minimap_points.append(Vector2(w.x, -w.z))

func get_bridge_center_x_at_z(z: float) -> float:
	if bridge_spine.size() < 2:
		return INF
	if z < bridge_spine[0]["z"] or z > bridge_spine[bridge_spine.size() - 1]["z"]:
		return INF
	var lo := 0
	var hi := bridge_spine.size() - 1
	while hi - lo > 1:
		var mid := (lo + hi) >> 1
		if bridge_spine[mid]["z"] <= z:
			lo = mid
		else:
			hi = mid
	var a := bridge_spine[lo]
	var b := bridge_spine[hi]
	var span: float = b["z"] - a["z"]
	var f: float = (z - a["z"]) / span if span > 0.0001 else 0.0
	return a["x"] + (b["x"] - a["x"]) * f

func is_over_bridge_deck(x: float, z: float) -> bool:
	var cx := get_bridge_center_x_at_z(z)
	return cx < INF * 0.5 and absf(x - cx) < 14.0

func terrain_bed_height_at(x: float, z: float) -> float:
	var h := 0.0

	var dist_nw := Vector2((x + 155.0) / 160.0, (z - 410.0) / 125.0).length()
	if dist_nw < 1.0:
		h += 6.2 * 0.5 * (1.0 + cos(PI * dist_nw))

	var dist_ridge := Vector2((x - 245.0) / 195.0, (z - 425.0) / 145.0).length()
	if dist_ridge < 1.0:
		h += 8.0 * 0.5 * (1.0 + cos(PI * dist_ridge))

	var dist_east := Vector2((x - 510.0) / 115.0, (z - 245.0) / 115.0).length()
	if dist_east < 1.0:
		h += 4.2 * 0.5 * (1.0 + cos(PI * dist_east))

	var dist_south := Vector2((x - 235.0) / 185.0, (z + 350.0) / 105.0).length()
	if dist_south < 1.0:
		h += 3.8 * 0.5 * (1.0 + cos(PI * dist_south))

	if x > 365.0 and z > -215.0 and z < -65.0:
		var bx := minf(1.0, (x - 365.0) / 55.0)
		var bz := 0.5 * (1.0 + cos((PI * (z + 140.0)) / 75.0))
		h -= 2.9 * bx * bz

	var out_x := (-270.0 - x) if x < -270.0 else ((x - 600.0) if x > 600.0 else 0.0)
	var out_z := (-460.0 - z) if z < -460.0 else ((z - 555.0) if z > 555.0 else 0.0)
	var edge_dist := maxf(0.0, maxf(out_x, out_z))
	if edge_dist > 0.0:
		var rise := minf(1.0, edge_dist / 60.0)
		var undulation := sin(x * 0.025) * cos(z * 0.028) * 5.2 + sin(x * 0.06 + z * 0.05) * 2.1
		h += rise * (8.0 + maxf(0.0, undulation))

	return h

func ground_height_at(x: float, z: float) -> float:
	var h := terrain_bed_height_at(x, z)

	var bridge_cx := get_bridge_center_x_at_z(z)
	if bridge_cx < INF * 0.5:
		var dx_b := absf(x - bridge_cx)
		if dx_b < 16.0:
			var tz := minf(1.0, absf(z + 140.0) / 88.0)
			var arch_deck := 4.6 * 0.5 * (1.0 + cos(PI * tz))
			var lat_blend := 1.0 if dx_b < 10.5 else 1.0 - (dx_b - 10.5) / 5.5
			h = maxf(h, arch_deck * lat_blend)

	if absf(x) < 7.5:
		var dz1 := absf(z - 34.0)
		if dz1 < 0.72:
			h += 0.055 * cos((dz1 / 0.72) * (PI * 0.5))
		var diag := absf(z - 48.0 - x * 0.30)
		if diag < 0.65:
			h += 0.065 * cos((diag / 0.65) * (PI * 0.5))

	return maxf(WATER_LEVEL + 0.15, h)

func _build_road_distance_grid() -> void:
	grid_w = int(ceil((MAP_MAX_X - MAP_MIN_X) / GRID_STEP)) + 2
	grid_h = int(ceil((MAP_MAX_Z - MAP_MIN_Z) / GRID_STEP)) + 2
	road_dist_grid.resize(grid_w * grid_h)
	road_dist_grid.fill(999.0)

	for wp in waypoints:
		var gx0 := int(floorf((wp.x - MAP_MIN_X) / GRID_STEP))
		var gz0 := int(floorf((wp.z - MAP_MIN_Z) / GRID_STEP))
		for dz_i in range(-3, 4):
			var gz := gz0 + dz_i
			if gz < 0 or gz >= grid_h:
				continue
			var cz := MAP_MIN_Z + (float(gz) + 0.5) * GRID_STEP
			for dx_i in range(-3, 4):
				var gx := gx0 + dx_i
				if gx < 0 or gx >= grid_w:
					continue
				var cx := MAP_MIN_X + (float(gx) + 0.5) * GRID_STEP
				var d := sqrt((cx - wp.x) * (cx - wp.x) + (cz - wp.z) * (cz - wp.z))
				var idx := gz * grid_w + gx
				if d < road_dist_grid[idx]:
					road_dist_grid[idx] = d

func dist_to_road_xz(x: float, z: float) -> float:
	var gx := clampi(int(floorf((x - MAP_MIN_X) / GRID_STEP)), 0, grid_w - 1)
	var gz := clampi(int(floorf((z - MAP_MIN_Z) / GRID_STEP)), 0, grid_h - 1)
	return road_dist_grid[gz * grid_w + gx]

func find_nearest_wp_idx(x: float, z: float, hint_idx: int = -1) -> int:
	var n := waypoints.size()
	if hint_idx >= 0:
		var best_idx := hint_idx
		var best_sq := INF
		for off in range(-28, 46):
			var idx := (hint_idx + off + n) % n
			var wp := waypoints[idx]
			var dx := x - wp.x
			var dz := z - wp.z
			var sq := dx * dx + dz * dz
			if sq < best_sq:
				best_sq = sq
				best_idx = idx
		if best_sq < 900.0:
			return best_idx

	var best_idx := 0
	var best_sq := INF
	for i in range(n):
		var wp := waypoints[i]
		var dx := x - wp.x
		var dz := z - wp.z
		var sq := dx * dx + dz * dz
		if sq < best_sq:
			best_sq = sq
			best_idx = i
	return best_idx

func get_progress_from_xz(x: float, z: float, hint_idx: int = -1) -> Dictionary:
	var wp_idx := find_nearest_wp_idx(x, z, hint_idx)
	var raw_t := float(wp_idx) / float(waypoints.size())
	var progress := fmod(raw_t - finish_t + 1.0, 1.0)
	return {"progress": progress, "wp_idx": wp_idx}

# Exact 2D OBB SAT collision solver matching CarBody_Main (2.08m x 4.84m)
static func resolve_car_to_car_obb(a: Dictionary, b: Dictionary, mass_ratio_a: float = 0.5) -> Dictionary:
	var dx: float = b["x"] - a["x"]
	var dz: float = b["z"] - a["z"]
	var max_dist := 5.4
	if absf(dx) > max_dist or absf(dz) > max_dist:
		return {"collided": false}
	if dx * dx + dz * dz > max_dist * max_dist:
		return {"collided": false}
	if absf(a["y"] - b["y"]) > 1.7:
		return {"collided": false}

	var yaw_a: float = a["yaw"]
	var yaw_b: float = b["yaw"]
	var sin_a := sin(yaw_a)
	var cos_a := cos(yaw_a)
	var sin_b := sin(yaw_b)
	var cos_b := cos(yaw_b)

	var axes_x := [cos_a, sin_a, cos_b, sin_b]
	var axes_z := [-sin_a, cos_a, -sin_b, cos_b]

	var min_overlap := INF
	var best_ax := 0.0
	var best_az := 0.0

	for i in range(4):
		var ax: float = axes_x[i]
		var az: float = axes_z[i]
		var proj_a := CAR_HALF_WIDTH * absf(cos_a * ax - sin_a * az) + CAR_HALF_LENGTH * absf(sin_a * ax + cos_a * az)
		var proj_b := CAR_HALF_WIDTH * absf(cos_b * ax - sin_b * az) + CAR_HALF_LENGTH * absf(sin_b * ax + cos_b * az)
		var center_dist := dx * ax + dz * az
		var overlap := proj_a + proj_b - absf(center_dist)
		if overlap <= 0.0:
			return {"collided": false}
		if overlap < min_overlap:
			min_overlap = overlap
			var s := -1.0 if center_dist >= 0.0 else 1.0
			best_ax = ax * s
			best_az = az * s

	var move_a := min_overlap * mass_ratio_a
	var move_b := min_overlap * (1.0 - mass_ratio_a)
	a["x"] += best_ax * move_a
	a["z"] += best_az * move_a
	b["x"] -= best_ax * move_b
	b["z"] -= best_az * move_b

	var rvx: float = a["vx"] - b["vx"]
	var rvz: float = a["vz"] - b["vz"]
	var vn := rvx * best_ax + rvz * best_az

	var impact_speed := 0.0
	var yaw_imp_a := 0.0
	var yaw_imp_b := 0.0

	if vn < 0.0:
		impact_speed = -vn
		var j := -1.28 * vn
		a["vx"] += j * mass_ratio_a * best_ax
		a["vz"] += j * mass_ratio_a * best_az
		b["vx"] -= j * (1.0 - mass_ratio_a) * best_ax
		b["vz"] -= j * (1.0 - mass_ratio_a) * best_az

		var tx := -best_az
		var tz := best_ax
		var vt := rvx * tx + rvz * tz
		a["vx"] -= vt * 0.08 * mass_ratio_a * tx
		a["vz"] -= vt * 0.08 * mass_ratio_a * tz
		b["vx"] += vt * 0.08 * (1.0 - mass_ratio_a) * tx
		b["vz"] += vt * 0.08 * (1.0 - mass_ratio_a) * tz

		if impact_speed > 1.8:
			var contact_a := -(sin_a * best_ax + cos_a * best_az) * 1.4
			var contact_b := (sin_b * best_ax + cos_b * best_az) * 1.4
			var sign_a := 1.0 if contact_a >= 0.0 else -1.0
			var sign_b := 1.0 if contact_b >= 0.0 else -1.0
			var t_sign_a := (cos_a * best_ax - sin_a * best_az) * sign_a
			var t_sign_b := (cos_b * -best_ax - sin_b * -best_az) * sign_b
			var mag := minf(0.065, impact_speed * 0.003)
			yaw_imp_a = t_sign_a * mag * mass_ratio_a
			yaw_imp_b = t_sign_b * mag * (1.0 - mass_ratio_a)

	return {
		"collided": true,
		"impact_speed": impact_speed,
		"yaw_imp_a": yaw_imp_a,
		"yaw_imp_b": yaw_imp_b,
	}
