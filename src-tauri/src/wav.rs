//! WAV / Broadcast WAV reading for the explorer:
//! - `read_info`: format, duration and the recording time a recorder writes into the file
//!   (`bext` OriginationDate/Time + TimeReference, and the main `iXML` fields), and the
//!   GUANO text (`guan` chunk: bat detectors such as Wildlife Acoustics' Echo Meter) and where
//!   an Echo Meter voice note sits inside the file (a WAV inside the `wamd` chunk);
//! - `excerpt_wav`: one channel of a time range as a small 16-bit WAV (for the spectrogram),
//!   whatever the source bit depth (PCM 8/16/24/32, float 32/64, extensible) or size (RF64);
//! - `shift_time`: moves the recording time written in a file by whole seconds (to undo a
//!   wrong time zone on the recorder). Only ever used on a COPY, never on an original.

use serde::Serialize;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Bext {
    pub description: String,
    pub originator: String,
    pub originator_reference: String,
    pub origination_date: String, // as written, e.g. "2026-11-28"
    pub origination_time: String, // as written, e.g. "22:13:56"
    pub time_reference: u64,      // samples since midnight (recorder clock)
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Ixml {
    pub project: Option<String>,
    pub scene: Option<String>,
    pub take: Option<String>,
    pub tape: Option<String>,
    pub note: Option<String>,
    pub file_uid: Option<String>,
    pub track_names: Vec<String>,
}

/// A run of bytes inside a file.
#[derive(Debug, Serialize, serde::Deserialize, Clone, Copy, Default, PartialEq)]
pub struct ByteSpan {
    pub offset: u64,
    pub len: u64,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct WavInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_ms: Option<i64>,
    pub format: u16, // 1 PCM, 3 float (extensible resolved)
    pub channels: u16,
    pub sample_rate: u32,
    pub bits: u16,
    pub duration_s: f64,
    pub bext: Option<Bext>,
    pub ixml: Option<Ixml>,
    pub guano: Option<String>, // the GUANO text, as written (parsed in guano.ts)
    /// an Echo Meter voice note: a complete WAV file inside the `wamd` chunk
    pub embedded_note: Option<ByteSpan>,
    pub error: Option<String>,
}

struct Layout {
    format: u16,
    channels: u16,
    sample_rate: u32,
    bits: u16,
    block_align: u16,
    data_offset: u64,
    data_len: u64,
    bext: Option<(u64, Vec<u8>)>, // (file offset of the chunk data, data)
    ixml: Option<(u64, Vec<u8>)>,
    guano: Option<String>,
    embedded_note: Option<ByteSpan>,
}

fn rd_u16(b: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([b[i], b[i + 1]])
}
fn rd_u32(b: &[u8], i: usize) -> u32 {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}
fn rd_u64(b: &[u8], i: usize) -> u64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[i..i + 8]);
    u64::from_le_bytes(a)
}

fn ascii(b: &[u8]) -> String {
    let end = b.iter().position(|&c| c == 0).unwrap_or(b.len());
    String::from_utf8_lossy(&b[..end]).trim().to_string()
}

fn chunk_id_at(f: &mut File, pos: u64) -> bool {
    let mut id = [0u8; 4];
    f.seek(SeekFrom::Start(pos)).is_ok()
        && f.read_exact(&mut id).is_ok()
        && id.iter().all(|c| c.is_ascii_alphanumeric() || *c == b' ' || *c == b'_')
}

fn layout(f: &mut File) -> Result<Layout, String> {
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let mut hdr = [0u8; 12];
    f.read_exact(&mut hdr).map_err(|_| "file too short".to_string())?;
    let riff = &hdr[0..4];
    if (riff != b"RIFF" && riff != b"RF64") || &hdr[8..12] != b"WAVE" {
        return Err("not a WAV file".into());
    }
    let mut ds64_data: Option<u64> = None;
    let mut out = Layout {
        format: 0, channels: 0, sample_rate: 0, bits: 0, block_align: 0,
        data_offset: 0, data_len: 0, bext: None, ixml: None, guano: None, embedded_note: None,
    };
    let mut pos: u64 = 12;
    let mut have_fmt = false;
    while pos + 8 <= len {
        f.seek(SeekFrom::Start(pos)).map_err(|e| e.to_string())?;
        let mut ch = [0u8; 8];
        if f.read_exact(&mut ch).is_err() {
            break;
        }
        let id = [ch[0], ch[1], ch[2], ch[3]];
        let mut size = rd_u32(&ch, 4) as u64;
        let body = pos + 8;
        match &id {
            b"ds64" => {
                let mut b = vec![0u8; size.min(64) as usize];
                f.read_exact(&mut b).map_err(|e| e.to_string())?;
                if b.len() >= 16 {
                    ds64_data = Some(rd_u64(&b, 8));
                }
            }
            b"fmt " => {
                let mut b = vec![0u8; size.min(128) as usize];
                f.read_exact(&mut b).map_err(|e| e.to_string())?;
                if b.len() < 16 {
                    return Err("bad fmt chunk".into());
                }
                let mut format = rd_u16(&b, 0);
                out.channels = rd_u16(&b, 2);
                out.sample_rate = rd_u32(&b, 4);
                out.block_align = rd_u16(&b, 12);
                out.bits = rd_u16(&b, 14);
                if format == 0xFFFE && b.len() >= 26 {
                    format = rd_u16(&b, 24); // sub-format GUID starts with the format code
                }
                out.format = format;
                have_fmt = true;
            }
            b"bext" => {
                let mut b = vec![0u8; size.min(1 << 20) as usize];
                f.read_exact(&mut b).map_err(|e| e.to_string())?;
                out.bext = Some((body, b));
            }
            b"iXML" => {
                let mut b = vec![0u8; size.min(4 << 20) as usize];
                f.read_exact(&mut b).map_err(|e| e.to_string())?;
                out.ixml = Some((body, b));
            }
            b"guan" => {
                // GUANO: UTF-8 "key: value" lines (it usually comes after the audio)
                let mut b = vec![0u8; size.min(1 << 20) as usize];
                f.read_exact(&mut b).map_err(|e| e.to_string())?;
                let text = String::from_utf8_lossy(&b).trim_end_matches('\0').to_string();
                out.guano = Some(text);
            }
            b"wamd" => {
                // Wildlife Acoustics metadata: entries [u16 tag][u32 length][value]; tag 0x000d is
                // the voice note, a whole WAV file. Walked by its headers: the note can be large.
                let end = body + size.min(len.saturating_sub(body));
                let mut p = body;
                while p + 6 <= end {
                    f.seek(SeekFrom::Start(p)).map_err(|e| e.to_string())?;
                    let mut h = [0u8; 6];
                    if f.read_exact(&mut h).is_err() {
                        break;
                    }
                    let tag = rd_u16(&h, 0);
                    let n = rd_u32(&h, 2) as u64;
                    if p + 6 + n > end {
                        break;
                    }
                    if tag == 0x000d && n >= 12 {
                        let mut riff = [0u8; 4];
                        f.read_exact(&mut riff).map_err(|e| e.to_string())?;
                        if &riff == b"RIFF" {
                            out.embedded_note = Some(ByteSpan { offset: p + 6, len: n });
                        }
                    }
                    p += 6 + n;
                }
            }
            b"data" => {
                if size == 0xFFFF_FFFF {
                    size = ds64_data.unwrap_or(len.saturating_sub(body));
                }
                out.data_offset = body;
                out.data_len = size.min(len.saturating_sub(body));
            }
            _ => {}
        }
        pos = body + size;
        // an odd-sized chunk is followed by a pad byte; some writers (Echo Meter) leave it out:
        // take the pad only when no chunk name starts right after the chunk
        if size & 1 == 1 && !chunk_id_at(f, pos) {
            pos += 1;
        }
    }
    if !have_fmt {
        return Err("no fmt chunk".into());
    }
    if out.data_offset == 0 {
        return Err("no data chunk".into());
    }
    if out.block_align == 0 {
        out.block_align = out.channels * ((out.bits + 7) / 8);
    }
    Ok(out)
}

fn parse_bext(b: &[u8]) -> Option<Bext> {
    if b.len() < 346 {
        return None;
    }
    Some(Bext {
        description: ascii(&b[0..256]),
        originator: ascii(&b[256..288]),
        originator_reference: ascii(&b[288..320]),
        origination_date: ascii(&b[320..330]),
        origination_time: ascii(&b[330..338]),
        time_reference: rd_u32(&b, 338) as u64 | ((rd_u32(&b, 342) as u64) << 32),
    })
}

fn tag(xml: &str, name: &str) -> Option<String> {
    let open = format!("<{name}>");
    let close = format!("</{name}>");
    let a = xml.find(&open)? + open.len();
    let b = xml[a..].find(&close)? + a;
    let v = xml[a..b].trim();
    if v.is_empty() { None } else { Some(v.to_string()) }
}

fn parse_ixml(b: &[u8]) -> Ixml {
    let xml = String::from_utf8_lossy(b);
    let mut names = Vec::new();
    let mut rest: &str = &xml;
    while let Some(i) = rest.find("<NAME>") {
        let after = &rest[i + 6..];
        if let Some(j) = after.find("</NAME>") {
            names.push(after[..j].trim().to_string());
            rest = &after[j..];
        } else {
            break;
        }
    }
    Ixml {
        project: tag(&xml, "PROJECT"),
        scene: tag(&xml, "SCENE"),
        take: tag(&xml, "TAKE"),
        tape: tag(&xml, "TAPE"),
        note: tag(&xml, "NOTE"),
        file_uid: tag(&xml, "FILE_UID"),
        track_names: names,
    }
}

pub fn read_info(path: &Path) -> WavInfo {
    let mut info = WavInfo {
        path: path.to_string_lossy().to_string(),
        name: path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        ..Default::default()
    };
    if let Ok(m) = std::fs::metadata(path) {
        info.size = m.len();
        info.modified_ms = m
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64);
    }
    let mut f = match File::open(path) {
        Ok(f) => f,
        Err(e) => {
            info.error = Some(e.to_string());
            return info;
        }
    };
    match layout(&mut f) {
        Ok(l) => {
            info.format = l.format;
            info.channels = l.channels;
            info.sample_rate = l.sample_rate;
            info.bits = l.bits;
            if l.sample_rate > 0 && l.block_align > 0 {
                info.duration_s = (l.data_len / l.block_align as u64) as f64 / l.sample_rate as f64;
            }
            info.bext = l.bext.as_ref().and_then(|(_, b)| parse_bext(b));
            info.ixml = l.ixml.as_ref().map(|(_, b)| parse_ixml(b));
            info.guano = l.guano;
            info.embedded_note = l.embedded_note;
        }
        Err(e) => info.error = Some(e),
    }
    info
}

/// One channel (or the mix of all, `channel < 0`) of [start_s, start_s + dur_s) as a
/// 16-bit mono WAV. Returns (wav bytes, actual start, actual duration, file duration).
pub fn excerpt_wav(path: &Path, start_s: f64, dur_s: f64, channel: i32) -> Result<(Vec<u8>, f64, f64, f64), String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let l = layout(&mut f)?;
    if l.sample_rate == 0 || l.channels == 0 {
        return Err("no audio".into());
    }
    let ba = l.block_align as usize;
    let total_frames = l.data_len / ba as u64;
    let file_dur = total_frames as f64 / l.sample_rate as f64;
    let first = ((start_s.max(0.0) * l.sample_rate as f64) as u64).min(total_frames);
    // at most 256 MB of raw audio in memory, whatever the channel count / rate
    let max_frames = (256u64 << 20) / ba as u64;
    let n = ((dur_s.max(0.0) * l.sample_rate as f64) as u64).min(total_frames - first).min(max_frames) as usize;
    f.seek(SeekFrom::Start(l.data_offset + first * ba as u64)).map_err(|e| e.to_string())?;
    let mut raw = vec![0u8; n * ba];
    f.read_exact(&mut raw).map_err(|e| e.to_string())?;

    let mono = frames_to_mono(&l, &raw, n, channel);
    let mut pcm: Vec<u8> = Vec::with_capacity(n * 2);
    for v in mono {
        let q = (v.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        pcm.extend_from_slice(&q.to_le_bytes());
    }
    Ok((
        pcm16_wav(&pcm, l.sample_rate),
        first as f64 / l.sample_rate as f64,
        n as f64 / l.sample_rate as f64,
        file_dur,
    ))
}

/// One channel (or the mix of all, `channel < 0`) of `n` raw frames, as -1..1.
fn frames_to_mono(l: &Layout, raw: &[u8], n: usize, channel: i32) -> Vec<f64> {
    let bps = ((l.bits + 7) / 8) as usize;
    let ba = l.block_align as usize;
    let is_float = l.format == 3;
    let read_one = |frame: &[u8], c: usize| -> f64 {
        let s = &frame[c * bps..c * bps + bps];
        match (is_float, bps) {
            (true, 4) => f32::from_le_bytes([s[0], s[1], s[2], s[3]]) as f64,
            (true, 8) => f64::from_le_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]),
            (false, 1) => (s[0] as f64 - 128.0) / 128.0,
            (false, 2) => i16::from_le_bytes([s[0], s[1]]) as f64 / 32768.0,
            (false, 3) => (((s[0] as i32) << 8 | (s[1] as i32) << 16 | (s[2] as i32) << 24) >> 8) as f64 / 8_388_608.0,
            (false, 4) => i32::from_le_bytes([s[0], s[1], s[2], s[3]]) as f64 / 2_147_483_648.0,
            _ => 0.0,
        }
    };
    let chs = l.channels as usize;
    (0..n)
        .map(|i| {
            let frame = &raw[i * ba..i * ba + ba];
            if channel < 0 {
                (0..chs).map(|c| read_one(frame, c)).sum::<f64>() / chs as f64
            } else {
                read_one(frame, (channel as usize).min(chs - 1))
            }
        })
        .collect()
}

/// For speech recognition: [start_s, start_s + dur_s) of one channel (or the mix), resampled to
/// 16 kHz as 16-bit PCM (no header). A windowed-sinc low-pass (cut at 0.45 of the lower rate)
/// keeps the speech band and stops ultrasound (bats, katydids) from folding down into it.
/// Returns (pcm, actual start, actual duration, file duration).
pub fn speech_16k(path: &Path, start_s: f64, dur_s: f64, channel: i32) -> Result<(Vec<u8>, f64, f64, f64), String> {
    const OUT: f64 = 16_000.0;
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let l = layout(&mut f)?;
    if l.sample_rate == 0 || l.channels == 0 {
        return Err("no audio".into());
    }
    let sr = l.sample_rate as f64;
    let ba = l.block_align as usize;
    let total = l.data_len / ba as u64;
    let file_dur = total as f64 / sr;
    let start = start_s.max(0.0).min(file_dur);
    let dur = dur_s.max(0.0).min(file_dur - start).min(600.0); // at most 10 minutes per call
    let n_out = (dur * OUT).floor() as usize;
    // the filter: half-width of 8 periods of the lower rate, on each side
    let low = sr.min(OUT);
    let fc = 0.45 * low; // Hz
    let hw = 8.0 / low; // s
    let pad = (hw * sr).ceil() as u64 + 2;
    let first = ((start * sr) as u64).saturating_sub(pad);
    let last = (((start + dur) * sr).ceil() as u64 + pad).min(total);
    let n_in = (last - first) as usize;
    f.seek(SeekFrom::Start(l.data_offset + first * ba as u64)).map_err(|e| e.to_string())?;
    let mut raw = vec![0u8; n_in * ba];
    f.read_exact(&mut raw).map_err(|e| e.to_string())?;
    let x = frames_to_mono(&l, &raw, n_in, channel);

    let pi = std::f64::consts::PI;
    let mut pcm: Vec<u8> = Vec::with_capacity(n_out * 2);
    for k in 0..n_out {
        let t = start + k as f64 / OUT; // s, in the file
        let c = t * sr - first as f64; // fractional index into x
        let a = (c - hw * sr).ceil().max(0.0) as usize;
        let b = ((c + hw * sr).floor().max(0.0) as usize).min(n_in.saturating_sub(1));
        let (mut acc, mut wsum) = (0.0f64, 0.0f64);
        for i in a..=b {
            let d = (i as f64 - c) / sr; // s from the output instant
            let arg = 2.0 * fc * d;
            let sinc = if arg.abs() < 1e-12 { 1.0 } else { (pi * arg).sin() / (pi * arg) };
            let win = 0.5 + 0.5 * (pi * d / hw).cos(); // Hann
            let w = sinc * win;
            acc += x[i] * w;
            wsum += w;
        }
        let v = if wsum.abs() > 1e-12 { acc / wsum } else { 0.0 }; // unity gain at DC
        let q = (v.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        pcm.extend_from_slice(&q.to_le_bytes());
    }
    Ok((pcm, start, n_out as f64 / OUT, file_dur))
}

pub fn pcm16_wav(pcm: &[u8], sr: u32) -> Vec<u8> {
    let mut w = Vec::with_capacity(44 + pcm.len());
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&((36 + pcm.len()) as u32).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&sr.to_le_bytes());
    w.extend_from_slice(&(sr * 2).to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
    w.extend_from_slice(pcm);
    w
}

// ----- date arithmetic (proleptic Gregorian, no time zones) -----
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn nums(s: &str) -> Vec<i64> {
    s.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).filter_map(|p| p.parse().ok()).collect()
}

/// "2026-11-28" + "22:13:56" shifted by `secs`, written back with the same separators.
pub fn shift_date_time(date: &str, time: &str, secs: i64) -> Option<(String, String)> {
    let d = nums(date);
    let t = nums(time);
    if d.len() < 3 || t.len() < 3 {
        return None;
    }
    let total = days_from_civil(d[0], d[1], d[2]) * 86400 + t[0] * 3600 + t[1] * 60 + t[2] + secs;
    let days = total.div_euclid(86400);
    let sod = total.rem_euclid(86400);
    let (y, m, dd) = civil_from_days(days);
    let dsep: Vec<char> = date.chars().filter(|c| !c.is_ascii_digit()).collect();
    let tsep: Vec<char> = time.chars().filter(|c| !c.is_ascii_digit()).collect();
    let ds = |i: usize| dsep.get(i).copied().unwrap_or('-');
    let ts = |i: usize| tsep.get(i).copied().unwrap_or(':');
    Some((
        format!("{:04}{}{:02}{}{:02}", y, ds(0), m, ds(1), dd),
        format!("{:02}{}{:02}{}{:02}", sod / 3600, ts(0), (sod / 60) % 60, ts(1), sod % 60),
    ))
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ShiftReport {
    pub bext_before: Option<String>,
    pub bext_after: Option<String>,
    pub ixml_changed: Vec<String>,
    pub ixml_left: Vec<String>,
}

/// Replaces the text of <name>…</name> in place when the new text fits (padded with
/// spaces when shorter); returns false if it does not fit.
fn replace_tag_in_place(buf: &mut [u8], name: &str, f: impl Fn(&str) -> Option<String>) -> Option<bool> {
    let open = format!("<{name}>");
    let close = format!("</{name}>");
    let hay = String::from_utf8_lossy(buf).to_string();
    let a = hay.find(&open)? + open.len();
    let b = hay[a..].find(&close)? + a;
    let old = &hay[a..b];
    let new = f(old.trim())?;
    if new.len() > old.len() {
        return Some(false);
    }
    let padded = format!("{:>width$}", new, width = old.len());
    buf[a..b].copy_from_slice(padded.as_bytes());
    Some(true)
}

/// Moves the recording time written in `path` by `secs` (bext date/time/time reference,
/// and the matching iXML fields when the new values fit). Meant for a copied file.
pub fn shift_time(path: &Path, secs: i64) -> Result<ShiftReport, String> {
    let mut f = OpenOptions::new().read(true).write(true).open(path).map_err(|e| e.to_string())?;
    let l = layout(&mut f)?;
    let sr = l.sample_rate as i64;
    let day = 86400 * sr;
    let mut rep = ShiftReport::default();
    if let Some((off, mut b)) = l.bext.clone() {
        if let Some(bx) = parse_bext(&b) {
            if let Some((nd, nt)) = shift_date_time(&bx.origination_date, &bx.origination_time, secs) {
                rep.bext_before = Some(format!("{} {}", bx.origination_date, bx.origination_time));
                rep.bext_after = Some(format!("{nd} {nt}"));
                b[320..330].copy_from_slice(format!("{:<10}", nd).as_bytes().get(..10).unwrap_or(&[b' '; 10]));
                b[330..338].copy_from_slice(format!("{:<8}", nt).as_bytes().get(..8).unwrap_or(&[b' '; 8]));
                let tr = ((bx.time_reference as i64 + secs * sr).rem_euclid(day)) as u64;
                b[338..342].copy_from_slice(&(tr as u32).to_le_bytes());
                b[342..346].copy_from_slice(&((tr >> 32) as u32).to_le_bytes());
                f.seek(SeekFrom::Start(off)).map_err(|e| e.to_string())?;
                f.write_all(&b[..346]).map_err(|e| e.to_string())?;
            }
        }
    }
    if let Some((off, mut b)) = l.ixml.clone() {
        let xml = String::from_utf8_lossy(&b).to_string();
        let date = tag(&xml, "BWF_ORIGINATION_DATE");
        let time = tag(&xml, "BWF_ORIGINATION_TIME");
        if let (Some(d), Some(t)) = (date, time) {
            if let Some((nd, nt)) = shift_date_time(&d, &t, secs) {
                for (name, v) in [("BWF_ORIGINATION_DATE", nd), ("BWF_ORIGINATION_TIME", nt)] {
                    match replace_tag_in_place(&mut b, name, |_| Some(v.clone())) {
                        Some(true) => rep.ixml_changed.push(name.into()),
                        Some(false) => rep.ixml_left.push(name.into()),
                        None => {}
                    }
                }
            }
        }
        // sample counts since midnight: low/high 32-bit halves
        for (lo, hi) in [("BWF_TIME_REFERENCE_LOW", "BWF_TIME_REFERENCE_HIGH"), ("TIMESTAMP_SAMPLES_SINCE_MIDNIGHT_LO", "TIMESTAMP_SAMPLES_SINCE_MIDNIGHT_HI")] {
            let x = String::from_utf8_lossy(&b).to_string();
            let (Some(lv), Some(hv)) = (tag(&x, lo).and_then(|s| s.parse::<u64>().ok()), tag(&x, hi).and_then(|s| s.parse::<u64>().ok())) else { continue };
            let v = (((hv << 32) | lv) as i64 + secs * sr).rem_euclid(day) as u64;
            for (name, nv) in [(lo, v & 0xFFFF_FFFF), (hi, v >> 32)] {
                match replace_tag_in_place(&mut b, name, |_| Some(nv.to_string())) {
                    Some(true) => rep.ixml_changed.push(name.into()),
                    Some(false) => rep.ixml_left.push(name.into()),
                    None => {}
                }
            }
        }
        if !rep.ixml_changed.is_empty() {
            f.seek(SeekFrom::Start(off)).map_err(|e| e.to_string())?;
            f.write_all(&b).map_err(|e| e.to_string())?;
        }
    }
    Ok(rep)
}

#[cfg(test)]
fn bext_chunk(date: &str, time: &str, tref: u64) -> Vec<u8> {
    let mut b = vec![0u8; 602];
    b[0..11].copy_from_slice(b"sTAKE=017\r\n");
    b[256..268].copy_from_slice(b"Sound Device");
    b[320..330].copy_from_slice(date.as_bytes());
    b[330..338].copy_from_slice(time.as_bytes());
    b[338..342].copy_from_slice(&(tref as u32).to_le_bytes());
    b[342..346].copy_from_slice(&((tref >> 32) as u32).to_le_bytes());
    b
}

#[cfg(test)]
/// 24-bit stereo test file with bext + iXML (tests only)
pub(crate) fn make_test_wav(path: &Path, sr: u32, secs: f64) {
    let frames = (sr as f64 * secs) as usize;
    let mut data = Vec::with_capacity(frames * 6);
    for i in 0..frames {
        let v = ((i as f64 / sr as f64 * 1000.0 * std::f64::consts::TAU).sin() * 4_000_000.0) as i32;
        for c in 0..2 {
            let s = if c == 0 { v } else { -v / 2 };
            data.extend_from_slice(&s.to_le_bytes()[0..3]);
        }
    }
    let bext = bext_chunk("2026-11-28", "22:13:56", 22 * 3600 * sr as u64);
    let ixml = b"<BWFXML><PROJECT>Proj</PROJECT><TAKE>017</TAKE><BWF_ORIGINATION_DATE>2026-11-28</BWF_ORIGINATION_DATE><BWF_ORIGINATION_TIME>22:13:56</BWF_ORIGINATION_TIME><TRACK_LIST><TRACK><NAME>Mic 1</NAME></TRACK><TRACK><NAME>Mic 2</NAME></TRACK></TRACK_LIST></BWFXML> ".to_vec();
    let mut w = Vec::new();
    w.extend_from_slice(b"RIFF\0\0\0\0WAVE");
    w.extend_from_slice(b"fmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&sr.to_le_bytes());
    w.extend_from_slice(&(sr * 6).to_le_bytes());
    w.extend_from_slice(&6u16.to_le_bytes());
    w.extend_from_slice(&24u16.to_le_bytes());
    w.extend_from_slice(b"bext");
    w.extend_from_slice(&(bext.len() as u32).to_le_bytes());
    w.extend_from_slice(&bext);
    w.extend_from_slice(b"iXML");
    w.extend_from_slice(&(ixml.len() as u32).to_le_bytes());
    w.extend_from_slice(&ixml);
    if ixml.len() % 2 == 1 {
        w.push(0);
    }
    w.extend_from_slice(b"data");
    w.extend_from_slice(&(data.len() as u32).to_le_bytes());
    w.extend_from_slice(&data);
    let n = (w.len() - 8) as u32;
    w[4..8].copy_from_slice(&n.to_le_bytes());
    std::fs::write(path, w).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn info_excerpt_and_shift() {
        let dir = std::env::temp_dir().join("rfe_wav_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("MixPre-017.WAV");
        make_test_wav(&p, 48000, 2.0);

        let info = read_info(&p);
        assert!(info.error.is_none(), "{:?}", info.error);
        assert_eq!((info.channels, info.sample_rate, info.bits, info.format), (2, 48000, 24, 1));
        assert!((info.duration_s - 2.0).abs() < 1e-6);
        let bx = info.bext.unwrap();
        assert_eq!(bx.origination_date, "2026-11-28");
        assert_eq!(bx.origination_time, "22:13:56");
        assert_eq!(bx.originator, "Sound Device");
        let ix = info.ixml.unwrap();
        assert_eq!(ix.take.as_deref(), Some("017"));
        assert_eq!(ix.track_names, vec!["Mic 1", "Mic 2"]);

        let (w, start, dur, fdur) = excerpt_wav(&p, 0.5, 1.0, 0).unwrap();
        assert_eq!(&w[0..4], b"RIFF");
        assert_eq!(w.len(), 44 + 48000 * 2);
        assert!((start - 0.5).abs() < 1e-9 && (dur - 1.0).abs() < 1e-9 && (fdur - 2.0).abs() < 1e-9);
        // channel 0 is a 1 kHz sine at ~0.48 of full scale
        let peak = w[44..].chunks(2).map(|c| i16::from_le_bytes([c[0], c[1]]).unsigned_abs()).max().unwrap();
        assert!(peak > 15000 && peak < 16500, "peak {peak}");

        // a wrong time zone (+3 h) undone: -3 h, across midnight
        let rep = shift_time(&p, 3 * 3600).unwrap();
        assert_eq!(rep.bext_after.as_deref(), Some("2026-11-29 01:13:56"));
        assert!(rep.ixml_changed.contains(&"BWF_ORIGINATION_TIME".to_string()));
        let after = read_info(&p);
        let b2 = after.bext.unwrap();
        assert_eq!((b2.origination_date.as_str(), b2.origination_time.as_str()), ("2026-11-29", "01:13:56"));
        assert_eq!(b2.time_reference, 3600 * 48000); // 22:00 + 3 h = 01:00 next day
        assert!((after.duration_s - 2.0).abs() < 1e-6); // audio untouched
    }

    #[test]
    fn guano_after_the_audio() {
        let dir = std::env::temp_dir().join("rfe_wav_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("20220107_222042.wav");
        make_test_wav(&p, 48000, 0.5);
        // a guan chunk after data, odd length (padded), as an Echo Meter writes it
        let text = "GUANO|Version: 1.0\nTimestamp: 2022-01-07 22:20:42-0300\nLoc Position: -33.47643 -70.93716";
        let mut w = std::fs::read(&p).unwrap();
        w.extend_from_slice(b"guan");
        w.extend_from_slice(&(text.len() as u32).to_le_bytes());
        w.extend_from_slice(text.as_bytes());
        if text.len() % 2 == 1 {
            w.push(0);
        }
        let n = (w.len() - 8) as u32;
        w[4..8].copy_from_slice(&n.to_le_bytes());
        std::fs::write(&p, w).unwrap();

        let info = read_info(&p);
        assert!(info.error.is_none(), "{:?}", info.error);
        assert_eq!(info.guano.as_deref(), Some(text));
        assert!((info.duration_s - 0.5).abs() < 1e-6, "the audio length is unchanged");
    }

    #[test]
    fn echo_meter_layout_unpadded_chunks_and_voice_note() {
        let dir = std::env::temp_dir().join("rfe_wav_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("20240109_232353.wav");
        make_test_wav(&p, 48000, 0.5);
        let mut w = std::fs::read(&p).unwrap();
        // guan with an odd length and NO pad byte, as Echo Meter writes it
        let text = "GUANO|Version: 1.0\nNote: temp 11.5C";
        assert_eq!(text.len() % 2, 1);
        w.extend_from_slice(b"guan");
        w.extend_from_slice(&(text.len() as u32).to_le_bytes());
        w.extend_from_slice(text.as_bytes());
        // wamd: a model entry, then the voice note (a small WAV)
        let note: Vec<u8> = [b"RIFF".as_slice(), &[4, 0, 0, 0], b"WAVE"].concat();
        let mut wamd = Vec::new();
        for (tag, v) in [(0x0001u16, b"Echo Meter Touch 2 Pro".to_vec()), (0x000d, note.clone())] {
            wamd.extend_from_slice(&tag.to_le_bytes());
            wamd.extend_from_slice(&(v.len() as u32).to_le_bytes());
            wamd.extend_from_slice(&v);
        }
        let wamd_at = w.len() as u64;
        w.extend_from_slice(b"wamd");
        w.extend_from_slice(&(wamd.len() as u32).to_le_bytes());
        w.extend_from_slice(&wamd);
        let n = (w.len() - 8) as u32;
        w[4..8].copy_from_slice(&n.to_le_bytes());
        std::fs::write(&p, &w).unwrap();

        let info = read_info(&p);
        assert!(info.error.is_none(), "{:?}", info.error);
        assert_eq!(info.guano.as_deref(), Some(text));
        let span = info.embedded_note.expect("voice note found after the unpadded chunk");
        assert_eq!(span, ByteSpan { offset: wamd_at + 8 + 6 + 22 + 6, len: note.len() as u64 });
        assert_eq!(&w[span.offset as usize..(span.offset + span.len) as usize], note.as_slice());
    }

    #[test]
    fn speech_16k_keeps_speech_and_drops_ultrasound() {
        // 48 kHz: a 1 kHz tone, plus a 20 kHz tone that must not fold down (it would land on 4 kHz)
        let dir = std::env::temp_dir().join("rfe_wav_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("speech.wav");
        let sr = 48000u32;
        let pi = std::f64::consts::PI;
        let mut pcm = Vec::new();
        for i in 0..sr {
            let t = i as f64 / sr as f64;
            let v = 0.5 * (2.0 * pi * 1000.0 * t).sin() + 0.4 * (2.0 * pi * 20000.0 * t).sin();
            pcm.extend_from_slice(&((v * 32767.0 * 0.9) as i16).to_le_bytes());
        }
        std::fs::write(&p, pcm16_wav(&pcm, sr)).unwrap();
        let (out, start, dur, fdur) = speech_16k(&p, 0.25, 0.5, 0).unwrap();
        assert_eq!(out.len(), 8000 * 2);
        assert!((start - 0.25).abs() < 1e-9 && (dur - 0.5).abs() < 1e-9 && (fdur - 1.0).abs() < 1e-6);
        let y: Vec<f64> = out.chunks(2).map(|c| i16::from_le_bytes([c[0], c[1]]) as f64 / 32768.0).collect();
        let amp = |hz: f64, t0: f64| {
            let (mut cs, mut sn) = (0.0, 0.0);
            for (k, v) in y.iter().enumerate() {
                let a = 2.0 * pi * hz * (t0 + k as f64 / 16000.0);
                cs += v * a.cos();
                sn += v * a.sin();
            }
            2.0 * (cs * cs + sn * sn).sqrt() / y.len() as f64
        };
        let a1 = amp(1000.0, 0.25);
        assert!((a1 - 0.45).abs() < 0.02, "1 kHz kept: {a1}");
        let alias = amp(4000.0, 0.0);
        assert!(alias < 0.01, "no alias of the ultrasound: {alias}");
    }

    #[test]
    fn date_shift() {
        assert_eq!(shift_date_time("2026-03-01", "00:30:00", -3600), Some(("2026-02-28".into(), "23:30:00".into())));
        assert_eq!(shift_date_time("2024:12:31", "23:00:00", 3600 * 2), Some(("2025:01:01".into(), "01:00:00".into())));
    }
}

#[cfg(test)]
mod real_file {
    // A real Echo Meter file, when one is named: RFE_REAL_EMT=<wav> cargo test real_echo_meter -- --ignored
    #[test]
    #[ignore]
    fn real_echo_meter() {
        let Ok(p) = std::env::var("RFE_REAL_EMT") else { return };
        let info = super::read_info(std::path::Path::new(&p));
        assert!(info.error.is_none(), "{:?}", info.error);
        let s = info.embedded_note.expect("voice note");
        let b = std::fs::read(&p).unwrap();
        let out = std::env::var("RFE_REAL_OUT").unwrap();
        std::fs::write(&out, &b[s.offset as usize..(s.offset + s.len) as usize]).unwrap();
        println!("REAL guano {} bytes, voice note at {} ({} bytes)", info.guano.map(|g| g.len()).unwrap_or(0), s.offset, s.len);
    }
}
