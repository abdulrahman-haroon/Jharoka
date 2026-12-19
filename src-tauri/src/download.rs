use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::Path;
use std::time::Duration;

pub fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub async fn fetch(what: &str, url: &str, sha256: &str, exact_bytes: u64, target: &Path, on_progress: &(dyn Fn(u64, u64) + Sync)) -> Result<(), String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::custom(|attempt| if attempt.url().scheme() == "https" && attempt.previous().len() < 5 { attempt.follow() } else { attempt.stop() }))
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client.get(url).send().await.map_err(|e| format!("Couldn't download {what}: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Couldn't download {what}: the server answered {}.", response.status()));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let part = target.with_extension("part");
    let outcome = stream_to(&mut response, &part, what, exact_bytes, sha256, on_progress).await;
    if outcome.is_err() {
        let _ = std::fs::remove_file(&part);
        return outcome;
    }
    std::fs::rename(&part, target).map_err(|e| e.to_string())
}

async fn stream_to(response: &mut reqwest::Response, part: &Path, what: &str, exact_bytes: u64, sha256: &str, on_progress: &(dyn Fn(u64, u64) + Sync)) -> Result<(), String> {
    let mut file = std::fs::File::create(part).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut done = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("The download of {what} stopped: {e}"))? {
        done += chunk.len() as u64;
        if done > exact_bytes {
            return Err(format!("The download of {what} is larger than expected."));
        }
        hasher.update(&chunk);
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        on_progress(done, exact_bytes);
    }
    file.flush().map_err(|e| e.to_string())?;
    if done != exact_bytes || to_hex(&hasher.finalize()) != sha256 {
        return Err(format!("The download of {what} did not match its expected checksum, so it was discarded."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksums_are_lowercase_hex() {
        assert_eq!(to_hex(&Sha256::digest(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(to_hex(&[0, 15, 255]), "000fff");
    }
}
