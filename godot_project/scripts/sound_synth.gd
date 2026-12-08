class_name V8SoundSynth
extends Node

var player: AudioStreamPlayer
var playback: AudioStreamGeneratorPlayback
var enabled := false
var phase_a := 0.0
var phase_b := 0.0
var lpf := 0.0
var chime_timer := 0.0
var chime_freq := 523.25
var sample_rate := 22050.0

func _ready() -> void:
	player = AudioStreamPlayer.new()
	var gen := AudioStreamGenerator.new()
	gen.mix_rate = sample_rate
	gen.buffer_length = 0.08
	player.stream = gen
	player.volume_db = -10.0
	add_child(player)

func set_enabled(on: bool) -> void:
	enabled = on
	if on:
		if not player.playing:
			player.play()
		playback = player.get_stream_playback() as AudioStreamGeneratorPlayback
	else:
		player.stop()
		playback = null

func trigger_lap_chime(is_victory: bool) -> void:
	if not enabled:
		return
	chime_timer = 0.45 if is_victory else 0.25
	chime_freq = 784.0 if is_victory else 659.25

func update_sound(rpm: float, throttle: float) -> void:
	if not enabled or playback == null:
		return
	var avail := playback.get_frames_available()
	if avail <= 0:
		return
	var count := mini(avail, 600)
	var firing_hz := clampf((rpm / 60.0) * 4.0 * 0.5, 22.0, 260.0)
	var sub_hz := firing_hz * 0.5
	var cutoff := clampf(0.08 + throttle * 0.16 + (rpm / 6500.0) * 0.14, 0.08, 0.36)
	var amp := 0.22 + throttle * 0.18

	for _i in range(count):
		phase_a = fmod(phase_a + firing_hz / sample_rate, 1.0)
		phase_b = fmod(phase_b + sub_hz / sample_rate, 1.0)
		var saw_a := phase_a * 2.0 - 1.0
		var saw_b := phase_b * 2.0 - 1.0
		var raw := (saw_a * 0.62 + saw_b * 0.38) * amp
		lpf += (raw - lpf) * cutoff
		var sample := lpf
		if chime_timer > 0.0:
			chime_timer = maxf(0.0, chime_timer - 1.0 / sample_rate)
			sample += sin(chime_timer * TAU * chime_freq) * 0.22
		sample = clampf(sample, -0.85, 0.85)
		playback.push_frame(Vector2(sample, sample))
