use crate::{assistant, browse, AppState};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{http, AppHandle, Manager};

const MAX_BYTES: u64 = 25 * 1024 * 1024;
const POLICY: &str = "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self' data:; form-action 'none'; base-uri 'none'; sandbox";

#[derive(Default)]
pub struct Previews(Mutex<Vec<PathBuf>>);

impl Previews {
    fn add(&self, root: PathBuf) -> Result<usize, String> {
        let mut roots = self.0.lock().map_err(|e| e.to_string())?;
        Ok(roots.iter().position(|r| *r == root).unwrap_or_else(|| {
            roots.push(root);
            roots.len() - 1
        }))
    }

    fn root(&self, at: usize) -> Option<PathBuf> {
        self.0.lock().ok()?.get(at).cloned()
    }
}

fn mime(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        _ => return None,
    })
}

fn decode(text: &str) -> Option<String> {
    let mut bytes = text.bytes();
    let mut out = Vec::new();
    while let Some(b) = bytes.next() {
        if b == b'%' {
            let pair = [bytes.next()?, bytes.next()?];
            out.push(u8::from_str_radix(std::str::from_utf8(&pair).ok()?, 16).ok()?);
        } else {
            out.push(b);
        }
    }
    String::from_utf8(out).ok()
}

fn read(root: &Path, relative: &str) -> Option<(&'static str, Vec<u8>)> {
    let file = browse::resolve(root, relative).ok()?;
    let kind = mime(&file)?;
    let meta = std::fs::metadata(&file).ok()?;
    (meta.is_file() && meta.len() <= MAX_BYTES).then_some(())?;
    Some((kind, std::fs::read(file).ok()?))
}

pub fn serve(app: &AppHandle, window: &str, path: &str) -> http::Response<Vec<u8>> {
    let found = (window == "main").then_some(()).and_then(|_| {
        let (at, relative) = path.trim_start_matches('/').split_once('/')?;
        let root = app.try_state::<AppState>()?.previews.root(at.parse().ok()?)?;
        read(&root, &decode(relative)?)
    });
    let response = http::Response::builder().header("Content-Security-Policy", POLICY).header("X-Content-Type-Options", "nosniff");
    match found {
        Some((kind, bytes)) => response.header("Content-Type", kind).body(bytes),
        None => response.status(404).body(Vec::new()),
    }
    .unwrap_or_default()
}

#[tauri::command]
pub async fn project_preview(app: AppHandle, project: String, path: String) -> Result<usize, String> {
    crate::blocking(app, move |state| {
        let root = assistant::project_root(state, &project)?;
        let file = browse::resolve(&root, &path)?;
        if !mime(&file).is_some_and(|m| m.starts_with("text/html")) {
            return Err("Only HTML files have a page preview.".into());
        }
        state.previews.add(root)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_preview_reads_only_page_files_inside_the_project() {
        let dir = std::env::temp_dir().join(format!("agentpulse-preview-{}", std::process::id()));
        let root = dir.join("site");
        std::fs::create_dir_all(root.join("my pages")).unwrap();
        for (name, body) in [("my pages/a.html", "<p>hi</p>"), (".env", "x"), ("app.js", "x")] {
            std::fs::write(root.join(name), body).unwrap();
        }
        std::fs::write(dir.join("outside.html"), "x").unwrap();
        let root = root.canonicalize().unwrap();
        assert_eq!(read(&root, &decode("my%20pages/a.html").unwrap()).map(|r| r.0), Some("text/html; charset=utf-8"));
        for bad in ["../outside.html", "..%2Foutside.html", ".env", "app.js", "missing.html"] {
            assert!(read(&root, &decode(bad).unwrap()).is_none(), "{bad}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
