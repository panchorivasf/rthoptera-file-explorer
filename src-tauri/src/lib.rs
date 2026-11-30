//! Rthoptera File Explorer: native side. Scans folders for Rthoptera Field records and
//! recorder WAVs, extracts Field's shared zips, cuts audio excerpts for the spectrogram and
//! writes the export for Rthoptera Desk. Originals are only ever read; every change (names,
//! time-zone fix) is made on copies in the export folder.

mod wav;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

const RECORD_FORMAT: &str = "rthoptera-recording-metadata";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordFile {
    pub json_path: String,
    pub dir: String,
    pub text: String,
    /// other files in the record's folder (photo, voice note, phone WAV)
    pub siblings: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub root: String,
    pub records: Vec<RecordFile>,
    pub wavs: Vec<wav::WavInfo>,
    pub zips: Vec<String>,
}

fn ext_is(p: &Path, e: &str) -> bool {
    p.extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case(e)).unwrap_or(false)
}

fn scan(root: &Path) -> ScanResult {
    let mut records = Vec::new();
    let mut wavs = Vec::new();
    let mut zips = Vec::new();
    for entry in WalkDir::new(root).max_depth(12).into_iter().filter_map(|e| e.ok()) {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name.starts_with("._") {
            continue; // macOS resource forks on SD cards
        }
        if ext_is(p, "json") {
            if entry.metadata().map(|m| m.len() > 2_000_000).unwrap_or(true) {
                continue;
            }
            if let Ok(text) = fs::read_to_string(p) {
                if text.contains(RECORD_FORMAT) {
                    let dir = p.parent().unwrap_or(root);
                    let siblings = fs::read_dir(dir)
                        .map(|it| {
                            it.filter_map(|e| e.ok())
                                .filter(|e| e.path().is_file() && e.path() != p)
                                .map(|e| e.file_name().to_string_lossy().to_string())
                                .collect()
                        })
                        .unwrap_or_default();
                    records.push(RecordFile {
                        json_path: p.to_string_lossy().to_string(),
                        dir: dir.to_string_lossy().to_string(),
                        text,
                        siblings,
                    });
                }
            }
        } else if ext_is(p, "wav") {
            wavs.push(wav::read_info(p));
        } else if ext_is(p, "zip") {
            zips.push(p.to_string_lossy().to_string());
        }
    }
    records.sort_by(|a, b| a.json_path.cmp(&b.json_path));
    wavs.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
    zips.sort();
    ScanResult { root: root.to_string_lossy().to_string(), records, wavs, zips }
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, title: String, default_path: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut b = app.dialog().file().set_title(title);
    if let Some(p) = default_path.filter(|s| !s.is_empty()).map(PathBuf::from).filter(|p| p.exists()) {
        b = b.set_directory(p);
    }
    Ok(b.blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
async fn scan_folder(path: String) -> Result<ScanResult, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("Not a folder: {path}"));
    }
    tauri::async_runtime::spawn_blocking(move || scan(&root)).await.map_err(|e| e.to_string())
}

/// Extracts each zip (as shared by Rthoptera Field: one record's files) into
/// `<zip folder>/<zip name>/`. Zips whose folder already exists are skipped.
#[tauri::command]
async fn extract_zips(zips: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut done = Vec::new();
        for z in zips {
            let zp = PathBuf::from(&z);
            let stem = zp.file_stem().and_then(|s| s.to_str()).unwrap_or("record").to_string();
            let dest = zp.parent().unwrap_or(Path::new(".")).join(&stem);
            if dest.exists() {
                continue;
            }
            let file = fs::File::open(&zp).map_err(|e| format!("{z}: {e}"))?;
            let mut arch = zip::ZipArchive::new(file).map_err(|e| format!("{z}: {e}"))?;
            fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
            for i in 0..arch.len() {
                let mut f = arch.by_index(i).map_err(|e| e.to_string())?;
                // keep only plain file names: never write outside the destination
                let Some(name) = f.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_owned())) else { continue };
                if f.is_dir() {
                    continue;
                }
                let mut out = fs::File::create(dest.join(name)).map_err(|e| e.to_string())?;
                std::io::copy(&mut f, &mut out).map_err(|e| e.to_string())?;
            }
            done.push(dest.to_string_lossy().to_string());
        }
        Ok(done)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Excerpt {
    pub b64: String,
    pub start_s: f64,
    pub dur_s: f64,
    pub file_dur_s: f64,
}

#[tauri::command]
async fn wav_excerpt(path: String, start_s: f64, dur_s: f64, channel: i32) -> Result<Excerpt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, s, d, fd) = wav::excerpt_wav(Path::new(&path), start_s, dur_s.min(180.0), channel)?;
        Ok(Excerpt { b64: B64.encode(bytes), start_s: s, dur_s: d, file_dur_s: fd })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn read_file_base64(path: String) -> Result<String, String> {
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 60_000_000 {
        return Err("file too large to preview".into());
    }
    fs::read(&path).map(|b| B64.encode(b)).map_err(|e| format!("{path}: {e}"))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFile {
    pub src: String,
    pub dst_name: String,
    /// seconds to move the recording time written in a WAV (time-zone fix), applied to the copy
    pub shift_secs: Option<i64>,
    /// only these bytes of src (a voice note inside an Echo Meter WAV)
    #[serde(default)]
    pub range: Option<wav::ByteSpan>,
}

fn read_range(path: &str, r: wav::ByteSpan) -> Result<Vec<u8>, String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(path).map_err(|e| format!("{path}: {e}"))?;
    f.seek(SeekFrom::Start(r.offset)).map_err(|e| e.to_string())?;
    let mut b = vec![0u8; r.len as usize];
    f.read_exact(&mut b).map_err(|e| format!("{path}: {e}"))?;
    Ok(b)
}

// ---------------------------------------------------------------- the collection events folder
// One file per collection event (<code>.json) and its map image (<code>.png), in one folder the
// user chooses: the events are there in every session. Only plain names inside that folder.

#[derive(Debug, Serialize)]
pub struct NamedText {
    pub name: String,
    pub text: String,
}

fn safe_event_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 120
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_alphanumeric() || " ._-()".contains(c))
        && (name.to_lowercase().ends_with(".json") || name.to_lowercase().ends_with(".png"));
    if ok { Ok(()) } else { Err(format!("not an event file name: {name}")) }
}

fn list_events_in(folder: &Path) -> Result<Vec<NamedText>, String> {
    let mut out = Vec::new();
    let rd = match fs::read_dir(folder) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(format!("{}: {e}", folder.display())),
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() || !ext_is(&p, "json") {
            continue;
        }
        if fs::metadata(&p).map(|m| m.len() > 4_000_000).unwrap_or(true) {
            continue;
        }
        if let Ok(text) = fs::read_to_string(&p) {
            out.push(NamedText { name: p.file_name().unwrap_or_default().to_string_lossy().into(), text });
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

/// The .json files of the events folder (the event files are told apart in the app).
#[tauri::command]
fn list_event_files(folder: String) -> Result<Vec<NamedText>, String> {
    list_events_in(Path::new(&folder))
}

/// Writes one event file (JSON text or a PNG image, given as base64) into the events folder.
#[tauri::command]
fn write_event_file(folder: String, name: String, b64: String) -> Result<String, String> {
    safe_event_name(&name)?;
    let dir = PathBuf::from(&folder);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let bytes = B64.decode(b64.as_bytes()).map_err(|e| e.to_string())?;
    let path = dir.join(&name);
    fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(path.to_string_lossy().into())
}

#[tauri::command]
fn delete_event_file(folder: String, name: String) -> Result<(), String> {
    safe_event_name(&name)?;
    let path = Path::new(&folder).join(&name);
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// 16 kHz mono 16-bit PCM of part of a WAV, for finding and transcribing speech.
#[tauri::command]
async fn speech_excerpt(path: String, start_s: f64, dur_s: f64, channel: i32) -> Result<Excerpt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (pcm, start, dur, fdur) = wav::speech_16k(Path::new(&path), start_s, dur_s, channel)?;
        Ok(Excerpt { b64: B64.encode(pcm), start_s: start, dur_s: dur, file_dur_s: fdur })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Part of a file, for the record panel (an Echo Meter voice note).
#[tauri::command]
fn read_range_base64(path: String, offset: u64, len: u64) -> Result<String, String> {
    if len > 60_000_000 {
        return Err("too large to preview".into());
    }
    read_range(&path, wav::ByteSpan { offset, len }).map(|b| B64.encode(b))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportItem {
    pub name: String,
    pub json_text: String,
    pub files: Vec<ExportFile>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub name: String,
    pub ok: bool,
    pub message: String,
}

fn export_one(out_dir: &Path, it: &ExportItem) -> ExportResult {
    let mut r = ExportResult { name: it.name.clone(), ..Default::default() };
    let dir = out_dir.join(&it.name);
    if dir.exists() {
        r.message = "already exported (folder exists): skipped".into();
        return r;
    }
    let run = || -> Result<String, String> {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut notes = Vec::new();
        for f in &it.files {
            let dst = dir.join(&f.dst_name);
            match f.range {
                Some(r) => fs::write(&dst, read_range(&f.src, r)?).map_err(|e| e.to_string())?,
                None => {
                    fs::copy(&f.src, &dst).map_err(|e| format!("{}: {e}", f.src))?;
                }
            }
            if let Some(secs) = f.shift_secs.filter(|s| *s != 0) {
                let rep = wav::shift_time(&dst, secs)?;
                notes.push(format!(
                    "{}: time {} → {}{}",
                    f.dst_name,
                    rep.bext_before.unwrap_or_else(|| "?".into()),
                    rep.bext_after.unwrap_or_else(|| "?".into()),
                    if rep.ixml_left.is_empty() { String::new() } else { format!(" (iXML left: {})", rep.ixml_left.join(", ")) }
                ));
            }
        }
        fs::write(dir.join(format!("{}.json", it.name)), &it.json_text).map_err(|e| e.to_string())?;
        Ok(notes.join("; "))
    };
    match run() {
        Ok(m) => {
            r.ok = true;
            r.message = if m.is_empty() { "exported".into() } else { m };
        }
        Err(e) => r.message = e,
    }
    r
}

#[tauri::command]
async fn export_records(out_dir: String, items: Vec<ExportItem>) -> Result<Vec<ExportResult>, String> {
    let out = PathBuf::from(&out_dir);
    if !out.is_dir() {
        return Err(format!("Not a folder: {out_dir}"));
    }
    tauri::async_runtime::spawn_blocking(move || items.iter().map(|it| export_one(&out, it)).collect())
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_copies_renames_and_fixes_time_in_the_copy_only() {
        let base = std::env::temp_dir().join("rfe_export_test");
        let _ = fs::remove_dir_all(&base);
        let card = base.join("card");
        let out = base.join("out");
        fs::create_dir_all(&card).unwrap();
        fs::create_dir_all(&out).unwrap();
        let src = card.join("MixPre-017.WAV");
        wav::make_test_wav(&src, 48000, 1.0); // recorded "2026-11-28 22:13:56"
        let item = ExportItem {
            name: "USA_Test_20261128_191356".into(),
            json_text: "{\"format\":\"rthoptera-recording-metadata\"}".into(),
            files: vec![ExportFile { src: src.to_string_lossy().into(), dst_name: "USA_Test_20261128_191356.wav".into(), shift_secs: Some(-3 * 3600), range: None }],
        };
        let r = export_one(&out, &item);
        assert!(r.ok, "{}", r.message);
        assert!(r.message.contains("2026-11-28 22:13:56 → 2026-11-28 19:13:56"), "{}", r.message);
        let dir = out.join("USA_Test_20261128_191356");
        assert!(dir.join("USA_Test_20261128_191356.json").exists());
        let copy = wav::read_info(&dir.join("USA_Test_20261128_191356.wav"));
        assert_eq!(copy.bext.unwrap().origination_time, "19:13:56");
        // the original is untouched
        assert_eq!(wav::read_info(&src).bext.unwrap().origination_time, "22:13:56");
        // a second export of the same record is skipped, not overwritten
        let again = export_one(&out, &item);
        assert!(!again.ok && again.message.contains("skipped"));
    }

    #[test]
    fn events_folder_write_list_delete_and_refuse_paths() {
        let dir = std::env::temp_dir().join("rfe_events_test");
        let _ = fs::remove_dir_all(&dir);
        let folder = dir.to_string_lossy().to_string();
        assert!(list_event_files(folder.clone()).unwrap().is_empty(), "a folder not made yet is empty");
        write_event_file(folder.clone(), "NAH-01.json".into(), B64.encode(b"{\"format\":\"rthoptera-collection-event\"}")).unwrap();
        write_event_file(folder.clone(), "NAH-01.png".into(), B64.encode([137u8, 80, 78, 71])).unwrap();
        let l = list_event_files(folder.clone()).unwrap();
        assert_eq!(l.len(), 1, "only the .json");
        assert_eq!(l[0].name, "NAH-01.json");
        assert!(l[0].text.contains("rthoptera-collection-event"));
        for bad in ["../x.json", "a/b.json", "a\\b.json", ".hidden.json", "x.exe", "", "C:x.json"] {
            assert!(write_event_file(folder.clone(), bad.into(), B64.encode(b"x")).is_err(), "{bad}");
            assert!(delete_event_file(folder.clone(), bad.into()).is_err(), "{bad}");
        }
        delete_event_file(folder.clone(), "NAH-01.json".into()).unwrap();
        delete_event_file(folder.clone(), "NAH-01.json".into()).unwrap(); // already gone: fine
        assert!(list_event_files(folder).unwrap().is_empty());
    }

    #[test]
    fn scan_finds_records_wavs_and_zips() {
        let base = std::env::temp_dir().join("rfe_scan_test");
        let _ = fs::remove_dir_all(&base);
        let rec = base.join("CHL_X_20261120_2114");
        fs::create_dir_all(&rec).unwrap();
        fs::write(rec.join("CHL_X_20261120_2114.json"), "{\"format\":\"rthoptera-recording-metadata\"}").unwrap();
        fs::write(rec.join("CHL_X_20261120_2114.jpg"), b"jpg").unwrap();
        fs::write(base.join("other.json"), "{\"not\":\"a record\"}").unwrap();
        fs::write(base.join("CHL_Y.zip"), b"PK").unwrap();
        wav::make_test_wav(&base.join("MixPre-001.WAV"), 48000, 0.2);
        fs::write(base.join("._MixPre-001.WAV"), b"resource fork").unwrap();
        let s = scan(&base);
        assert_eq!(s.records.len(), 1);
        assert_eq!(s.records[0].siblings, vec!["CHL_X_20261120_2114.jpg".to_string()]);
        assert_eq!(s.wavs.len(), 1, "macOS ._ files are ignored");
        assert_eq!(s.zips.len(), 1);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![pick_folder, scan_folder, extract_zips, wav_excerpt, read_file_base64, read_range_base64, speech_excerpt, export_records, list_event_files, write_event_file, delete_event_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
