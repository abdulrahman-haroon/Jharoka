use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, InputCallbackInfo, SampleFormat, SizedSample, StreamConfig};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

pub const TARGET_RATE: u32 = 16_000;
const MIN_SAMPLES: usize = TARGET_RATE as usize * 3 / 10;
const SPEECH_PEAK: i16 = 300;
const VOICE_FRAME: usize = 320;
const VOICE_FRAMES_NEEDED: usize = 5;
const TARGET_PEAK: f32 = 0.9;
const MAX_GAIN: f32 = 20.0;
const HANDSHAKE: Duration = Duration::from_secs(5);

struct Capture {
    samples: Vec<i16>,
    rate: u32,
}

pub struct Recorder {
    buffer: Arc<Mutex<Vec<i16>>>,
    format: (u32, u16),
    level: Arc<AtomicU32>,
    stop: Sender<()>,
    done: Receiver<Capture>,
    thread: JoinHandle<()>,
}

/// Keeps the recording as 16-bit mono at the microphone's own rate, so a long dictation stays small
/// (about 6 MB a minute at 48 kHz) and nothing needs a time limit.
fn collect<T: SizedSample + Copy>(buffer: Arc<Mutex<Vec<i16>>>, level: Arc<AtomicU32>, channels: u16, convert: fn(T) -> f32) -> impl FnMut(&[T], &InputCallbackInfo) {
    let width = usize::from(channels.max(1));
    move |data, _| {
        let peak = data.iter().fold(0.0f32, |p, s| p.max(convert(*s).abs()));
        level.store(peak.min(1.0).to_bits(), Ordering::Relaxed);
        if let Ok(mut samples) = buffer.lock() {
            samples.extend(data.chunks_exact(width).map(|frame| {
                let mean = frame.iter().map(|s| convert(*s)).sum::<f32>() / width as f32;
                (mean.clamp(-1.0, 1.0) * 32767.0) as i16
            }));
        }
    }
}

fn to_float(samples: &[i16]) -> Vec<f32> {
    samples.iter().map(|s| f32::from(*s) / 32768.0).collect()
}

fn open(buffer: &Arc<Mutex<Vec<i16>>>, level: &Arc<AtomicU32>) -> Result<(cpal::Stream, u32, u16), String> {
    let device = cpal::default_host().default_input_device().ok_or("No microphone was found.")?;
    let supported = device.default_input_config().map_err(|e| format!("Couldn't use the microphone: {e}"))?;
    let config = StreamConfig { channels: supported.channels(), sample_rate: supported.sample_rate(), buffer_size: BufferSize::Default };
    let (rate, channels) = (config.sample_rate, config.channels);
    let report = |e: cpal::Error| eprintln!("[agentpulse] microphone error: {e}");
    let (shared, meter) = (buffer.clone(), level.clone());
    let stream = match supported.sample_format() {
        SampleFormat::F32 => device.build_input_stream(config, collect(shared, meter, channels, |s: f32| s), report, None),
        SampleFormat::I16 => device.build_input_stream(config, collect(shared, meter, channels, |s: i16| f32::from(s) / 32768.0), report, None),
        SampleFormat::U16 => device.build_input_stream(config, collect(shared, meter, channels, |s: u16| (f32::from(s) - 32768.0) / 32768.0), report, None),
        other => return Err(format!("This microphone's audio format ({other:?}) isn't supported.")),
    }
    .map_err(|e| format!("Couldn't open the microphone: {e}"))?;
    stream.play().map_err(|e| format!("Couldn't start the microphone: {e}"))?;
    Ok((stream, rate, channels))
}

impl Recorder {
    pub fn start() -> Result<Recorder, String> {
        let (stop, stop_signal) = mpsc::channel::<()>();
        let (ready_sender, ready) = mpsc::channel::<Result<(u32, u16), String>>();
        let (done_sender, done) = mpsc::channel::<Capture>();
        let level = Arc::new(AtomicU32::new(0));
        let meter = level.clone();
        let buffer = Arc::new(Mutex::new(Vec::new()));
        let shared = buffer.clone();
        let thread = std::thread::spawn(move || {
            let buffer = shared;
            let (stream, rate, channels) = match open(&buffer, &meter) {
                Ok(opened) => opened,
                Err(e) => {
                    let _ = ready_sender.send(Err(e));
                    return;
                }
            };
            let _ = ready_sender.send(Ok((rate, channels)));
            let _ = stop_signal.recv();
            drop(stream);
            let samples = buffer.lock().map(|mut b| std::mem::take(&mut *b)).unwrap_or_default();
            let _ = done_sender.send(Capture { samples, rate });
        });
        let format = ready.recv_timeout(HANDSHAKE).map_err(|_| "The microphone didn't start in time.".to_string())??;
        Ok(Recorder { buffer, format, level, stop, done, thread })
    }

    pub fn level(&self) -> f32 {
        f32::from_bits(self.level.load(Ordering::Relaxed))
    }

    /// What has been heard so far, without stopping the recording.
    pub fn snapshot(&self) -> Vec<i16> {
        let samples = self.buffer.lock().map(|b| b.clone()).unwrap_or_default();
        to_speech_samples(&to_float(&samples), self.format.0, 1)
    }

    pub fn finish(self) -> Result<Vec<i16>, String> {
        let _ = self.stop.send(());
        let capture = self.done.recv_timeout(HANDSHAKE).map_err(|_| "The microphone didn't stop in time.".to_string())?;
        let _ = self.thread.join();
        Ok(to_speech_samples(&to_float(&capture.samples), capture.rate, 1))
    }
}

fn mono(input: &[f32], channels: u16) -> Vec<f32> {
    let channels = usize::from(channels.max(1));
    input.chunks_exact(channels).map(|frame| frame.iter().sum::<f32>() / channels as f32).collect()
}

fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || input.is_empty() {
        return input.to_vec();
    }
    let ratio = f64::from(from) / f64::from(to);
    let count = (input.len() as f64 / ratio).floor() as usize;
    (0..count)
        .map(|i| {
            let (start, end) = (i as f64 * ratio, ((i + 1) as f64 * ratio).min(input.len() as f64));
            let (first, last) = (start.floor() as usize, (end.ceil() as usize).min(input.len()));
            let (mut sum, mut weight) = (0.0f64, 0.0f64);
            for (j, sample) in input.iter().enumerate().take(last).skip(first) {
                let overlap = (end.min((j + 1) as f64) - start.max(j as f64)).max(0.0);
                sum += f64::from(*sample) * overlap;
                weight += overlap;
            }
            if weight > 0.0 { (sum / weight) as f32 } else { 0.0 }
        })
        .collect()
}

pub fn to_speech_samples(input: &[f32], rate: u32, channels: u16) -> Vec<i16> {
    let samples = resample(&mono(input, channels), rate, TARGET_RATE);
    let peak = samples.iter().fold(0.0f32, |p, s| p.max(s.abs()));
    if peak <= f32::EPSILON {
        return Vec::new();
    }
    let gain = (TARGET_PEAK / peak).min(MAX_GAIN);
    let quiet_floor = f32::from(SPEECH_PEAK) / 32768.0;
    let scale = if peak * gain < quiet_floor { 1.0 } else { gain };
    samples.iter().map(|s| (s * scale * 32767.0).round().clamp(-32768.0, 32767.0) as i16).collect()
}

const ENDS_AFTER_SPEECH: Duration = Duration::from_millis(3000);
const ENDS_WITHOUT_SPEECH: Duration = Duration::from_secs(6);
const MIN_SPEECH_LEVEL: f32 = 0.02;
const MIN_KEEP_LEVEL: f32 = 0.012;
const MAX_BACKGROUND: f32 = 0.02;
const LOUDNESS_DECAY: f32 = 0.985;

/// Decides when someone has finished talking, from the microphone level alone. The background is
/// the quietest level seen (never above a quiet room, so talking from the first instant is not
/// mistaken for noise); once speech began, "still talking" is judged against how loud the speaker
/// has been, so soft words do not count as a pause. A long enough silence ends the turn.
#[derive(Default)]
pub struct Endpointer {
    elapsed: Duration,
    background: Option<f32>,
    loudest: f32,
    heard: bool,
    quiet: Duration,
}

impl Endpointer {

    pub fn feed(&mut self, level: f32, step: Duration) -> bool {
        self.elapsed += step;
        let seen = self.background.map_or(level, |b| b.min(level));
        self.background = Some(seen);
        let floor = seen.min(MAX_BACKGROUND);
        self.loudest = (self.loudest * LOUDNESS_DECAY).max(level);
        let speaking = if self.heard { level > (floor * 2.0).max(MIN_KEEP_LEVEL).max(self.loudest * 0.1) } else { level > MIN_SPEECH_LEVEL.max(floor * 3.0) };
        if speaking {
            self.heard = true;
            self.quiet = Duration::ZERO;
        } else {
            self.quiet += step;
        }
        if self.heard { self.quiet >= ENDS_AFTER_SPEECH } else { self.elapsed >= ENDS_WITHOUT_SPEECH }
    }
}

pub fn has_speech(samples: &[i16]) -> bool {
    samples.len() >= MIN_SAMPLES && samples.iter().any(|s| s.unsigned_abs() >= SPEECH_PEAK.unsigned_abs())
}

pub fn quiet_cut(window: &[i16]) -> usize {
    let start = window.len().saturating_sub(TARGET_RATE as usize * 5);
    let energy = |f: &[i16]| f.iter().map(|&s| i64::from(s) * i64::from(s)).sum::<i64>();
    window[start..].chunks_exact(VOICE_FRAME).enumerate().min_by_key(|(_, f)| energy(f)).map_or(window.len(), |(i, _)| start + i * VOICE_FRAME + VOICE_FRAME / 2)
}

pub fn sounds_like_voice(window: &[i16], recent: usize) -> bool {
    let loudness: Vec<f32> = window.chunks_exact(VOICE_FRAME).map(|f| (f.iter().map(|&s| f32::from(s) * f32::from(s)).sum::<f32>() / VOICE_FRAME as f32).sqrt()).collect();
    let mut sorted = loudness.clone();
    sorted.sort_by(f32::total_cmp);
    let Some(&floor) = sorted.get(sorted.len() / 10) else { return false };
    let threshold = (floor * 3.0).max(f32::from(SPEECH_PEAK));
    loudness.iter().rev().take(recent / VOICE_FRAME).filter(|&&l| l > threshold).count() >= VOICE_FRAMES_NEEDED
}

pub fn wav_bytes(samples: &[i16]) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + samples.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&TARGET_RATE.to_le_bytes());
    out.extend_from_slice(&(TARGET_RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, seconds: f32, amplitude: f32) -> Vec<f32> {
        (0..(rate as f32 * seconds) as usize).map(|i| amplitude * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / rate as f32).sin()).collect()
    }

    #[test]
    fn steady_noise_is_not_a_voice_but_bursts_over_it_are() {
        let noise: Vec<i16> = (0..32_000).map(|i| if i % 2 == 0 { 4000 } else { -4000 }).collect();
        assert!(!sounds_like_voice(&noise, 12_000));
        assert!(!sounds_like_voice(&vec![0; 32_000], 12_000));
        let mut spoken: Vec<i16> = noise.iter().map(|s| s / 20).collect();
        spoken[24_000..28_000].copy_from_slice(&noise[..4000]);
        assert!(sounds_like_voice(&spoken, 12_000));
    }

    #[test]
    fn stereo_is_averaged_to_mono() {
        assert_eq!(mono(&[1.0, 0.0, 0.5, 0.5], 2), vec![0.5, 0.5]);
        assert_eq!(mono(&[0.25, 0.75], 1), vec![0.25, 0.75]);
    }

    #[test]
    fn resampling_keeps_the_duration() {
        for rate in [44_100, 48_000, 16_000, 8_000] {
            let out = resample(&tone(rate, 1.0, 0.5), rate, TARGET_RATE);
            assert!((out.len() as i64 - 16_000).abs() <= 1, "{rate}: {}", out.len());
        }
        assert!(resample(&[], 48_000, TARGET_RATE).is_empty());
    }

    #[test]
    fn resampling_keeps_the_signal_level() {
        let out = resample(&vec![0.5; 4800], 48_000, TARGET_RATE);
        assert!(out.iter().all(|s| (s - 0.5).abs() < 1e-6));
    }

    #[test]
    fn speech_is_normalised_to_a_healthy_level() {
        let out = to_speech_samples(&tone(48_000, 1.0, 0.05), 48_000, 1);
        let peak = out.iter().map(|s| s.unsigned_abs()).max().unwrap();
        assert!((29_000..=29_700).contains(&peak), "{peak}");
        assert!(has_speech(&out));
    }

    #[test]
    fn silence_and_hiss_are_not_speech() {
        assert!(to_speech_samples(&vec![0.0; 48_000], 48_000, 1).is_empty());
        let hiss = to_speech_samples(&tone(48_000, 1.0, 0.00001), 48_000, 1);
        assert!(!has_speech(&hiss));
        assert!(!has_speech(&[]));
    }

    #[test]
    fn a_click_is_too_short_to_be_speech() {
        let click = to_speech_samples(&tone(16_000, 0.1, 0.5), 16_000, 1);
        assert!(!has_speech(&click));
    }

    #[test]
    fn the_wav_header_describes_16_khz_mono_pcm() {
        let wav = wav_bytes(&[1, -2, 3]);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(u32::from_le_bytes(wav[4..8].try_into().unwrap()), 36 + 6);
        assert_eq!(u16::from_le_bytes(wav[20..22].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(wav[22..24].try_into().unwrap()), 1);
        assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 16_000);
        assert_eq!(u32::from_le_bytes(wav[28..32].try_into().unwrap()), 32_000);
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 6);
        assert_eq!(wav.len(), 50);
        assert_eq!(i16::from_le_bytes(wav[46..48].try_into().unwrap()), -2);
    }
}

#[cfg(test)]
mod endpoint_tests {
    use super::*;

    fn run(levels: &[f32]) -> Option<usize> {
        let mut e = Endpointer::default();
        levels.iter().position(|l| e.feed(*l, Duration::from_millis(100)))
    }

    #[test]
    fn a_pause_after_speech_ends_the_turn() {
        let mut levels = vec![0.01; 5];
        levels.extend(vec![0.3; 10]);
        levels.extend(vec![0.01; 40]);
        assert_eq!(run(&levels), Some(5 + 10 + 29));
    }

    #[test]
    fn talking_from_the_first_instant_and_softly_is_not_a_pause() {
        let mut levels = vec![0.3; 3];
        levels.extend(vec![0.06; 80]);
        levels.extend([0.2, 0.05, 0.25].repeat(20));
        assert_eq!(run(&levels), None);
    }

    #[test]
    fn a_thinking_pause_of_two_seconds_does_not_end_the_turn() {
        let mut levels = vec![0.01; 3];
        levels.extend(vec![0.3; 15]);
        levels.extend(vec![0.01; 20]);
        levels.extend(vec![0.3; 10]);
        assert_eq!(run(&levels), None);
    }

    #[test]
    fn nothing_said_ends_after_six_seconds_and_background_noise_is_not_speech() {
        assert_eq!(run(&vec![0.02; 80]), Some(59));
        assert_eq!(run(&vec![0.01; 30]), None);
    }

    #[test]
    fn a_long_recording_is_split_at_its_pause() {
        let mut window = vec![5_000i16; 16_000 * 20];
        window[16_000 * 17..16_000 * 18].fill(0);
        let cut = quiet_cut(&window);
        assert!(window[cut] == 0, "{cut}");
    }
}
