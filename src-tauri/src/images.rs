use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;

pub const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_TOTAL_BYTES: usize = 12 * 1024 * 1024;
pub const MAX_DOC_BYTES: usize = 32 * 1024 * 1024;

#[derive(Deserialize, Debug, Clone)]
pub struct Attachment {
    pub name: String,
    pub data: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Image {
    pub media_type: &'static str,
    pub data: String,
}

/// A picture waiting to travel with the next spoken task.
#[derive(Debug, Clone)]
pub struct Pic {
    pub name: String,
    pub kind: &'static str,
    pub image: Image,
    /// A text document: its words travel inside the message instead of as an image block.
    pub text: Option<String>,
}

#[derive(serde::Serialize, Debug, Clone, PartialEq)]
pub struct PicInfo {
    pub name: String,
    pub kind: &'static str,
}

pub fn pic_from_bytes(name: &str, kind: &'static str, bytes: &[u8]) -> Result<Pic, String> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(format!("{} is larger than 5 MB.", display(name)));
    }
    let media_type = media_type(bytes).ok_or_else(|| format!("{} isn't a PNG, JPEG, GIF or WebP image.", display(name)))?;
    Ok(Pic { name: name.chars().filter(|c| !c.is_control()).take(80).collect(), kind, image: Image { media_type, data: STANDARD.encode(bytes) }, text: None })
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

/// The words of a Word document: the text runs of `word/document.xml`, one line per paragraph.
pub fn docx_text(bytes: &[u8]) -> Result<String, String> {
    use std::io::Read;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| "That isn't a readable Word document.".to_string())?;
    let mut xml = String::new();
    zip.by_name("word/document.xml").map_err(|_| "That isn't a readable Word document.".to_string())?.take(MAX_DOC_BYTES as u64 * 4).read_to_string(&mut xml).map_err(|_| "That Word document couldn't be read.".to_string())?;
    let (mut out, mut rest) = (String::new(), xml.as_str());
    while let Some(i) = rest.find('<') {
        rest = &rest[i + 1..];
        let Some(j) = rest.find('>') else { break };
        let tag = &rest[..j];
        rest = &rest[j + 1..];
        if (tag == "w:t" || tag.starts_with("w:t ")) && !tag.ends_with('/') {
            let end = rest.find("</w:t>").unwrap_or(rest.len());
            out.push_str(&unescape(&rest[..end]));
            rest = &rest[end..];
        } else if tag == "/w:p" || tag.starts_with("w:br") {
            out.push('\n');
        } else if tag.starts_with("w:tab/") || tag == "w:tab" {
            out.push('\t');
        }
    }
    Ok(out.trim().to_string())
}

/// A file picked for a spoken task: a picture, a PDF (sent as a document block), a Word document or
/// any text file (its words are put into the message).
pub fn doc_from_bytes(name: &str, bytes: &[u8]) -> Result<Pic, String> {
    if media_type(bytes).is_some_and(|m| m.starts_with("image/")) {
        return pic_from_bytes(name, "image", bytes);
    }
    if bytes.len() > MAX_DOC_BYTES {
        return Err(format!("{} is larger than 32 MB.", display(name)));
    }
    let clean: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    if bytes.starts_with(b"%PDF-") {
        return Ok(Pic { name: clean, kind: "file", image: Image { media_type: "application/pdf", data: STANDARD.encode(bytes) }, text: None });
    }
    let text = if bytes.starts_with(b"PK") && name.to_lowercase().ends_with(".docx") {
        docx_text(bytes)?
    } else {
        match std::str::from_utf8(bytes) {
            Ok(t) if !t.contains('\0') => t.to_string(),
            _ => return Err(format!("{} can't be read. Pictures, PDF, Word (.docx) and text files work.", display(name))),
        }
    };
    if text.trim().is_empty() {
        return Err(format!("{} has no text in it.", display(name)));
    }
    Ok(Pic { name: clean, kind: "file", image: Image { media_type: "text/plain", data: String::new() }, text: Some(text) })
}

pub fn media_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, ..] => Some("image/png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

/// Where an agent that can't take a file inside the message finds it on disk.
#[derive(Clone, Copy)]
pub struct Copies<'a> {
    pub dir: &'a std::path::Path,
    pub pictures: bool,
}

pub fn marker(name: &str, body: &str) -> String {
    format!("\n\n{}{}\">\n{body}\n{}", crate::workspace::FILE_OPEN, name.replace('"', "'"), crate::workspace::FILE_CLOSE)
}

fn save_copy(dir: &std::path::Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let safe: String = name.chars().map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    let safe = safe.trim_matches(|c: char| c == '.' || c == ' ');
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let folder = dir.join(format!("{now}-{n}"));
    let path = folder.join(if safe.is_empty() { "attachment" } else { safe });
    std::fs::create_dir_all(&folder).and_then(|_| std::fs::write(&path, bytes)).map_err(|e| format!("Couldn't save {}: {e}", display(name)))?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn prepare(list: Vec<Attachment>, copies: Option<Copies>) -> Result<(Vec<Image>, String), String> {
    let (mut total, mut text_total) = (0usize, 0usize);
    let (mut images, mut files) = (Vec::new(), String::new());
    for item in list {
        let bytes = STANDARD.decode(item.data.as_bytes()).map_err(|_| format!("{} isn't a readable file.", display(&item.name)))?;
        total += bytes.len();
        if total > MAX_DOC_BYTES {
            return Err("The files together are larger than 32 MB.".into());
        }
        let pic = doc_from_bytes(&item.name, &bytes)?;
        match pic.text {
            Some(text) => {
                text_total = text_total.saturating_add(text.len());
                if text_total > MAX_DOC_BYTES {
                    return Err("The extracted text together is larger than 32 MB.".into());
                }
                files.push_str(&marker(&pic.name, &text));
            }
            None => {
                let picture = pic.image.media_type.starts_with("image/");
                let saved = match copies {
                    Some(c) if !picture || c.pictures => Some(save_copy(c.dir, &item.name, &bytes)?),
                    _ => None,
                };
                match saved {
                    Some(path) => files.push_str(&marker(if picture { "" } else { &pic.name }, &format!("Saved at: {path}"))),
                    None if !picture => files.push_str(&marker(&pic.name, "(attached as a document)")),
                    None => {}
                }
                images.push(pic.image);
            }
        }
    }
    Ok((images, files))
}

pub fn check(list: Vec<Attachment>) -> Result<Vec<Image>, String> {
    let mut total = 0;
    let mut images = Vec::with_capacity(list.len());
    for item in list {
        let bytes = STANDARD.decode(item.data.as_bytes()).map_err(|_| format!("{} isn't a readable image.", display(&item.name)))?;
        if bytes.len() > MAX_IMAGE_BYTES {
            return Err(format!("{} is larger than 5 MB.", display(&item.name)));
        }
        total += bytes.len();
        if total > MAX_TOTAL_BYTES {
            return Err("The images together are larger than 12 MB.".into());
        }
        let media_type = media_type(&bytes).ok_or_else(|| format!("{} isn't a PNG, JPEG, GIF or WebP image.", display(&item.name)))?;
        images.push(Image { media_type, data: item.data });
    }
    Ok(images)
}

fn display(name: &str) -> String {
    let clean: String = name.chars().filter(|c| !c.is_control()).take(40).collect();
    if clean.is_empty() { "An attachment".into() } else { format!("\"{clean}\"") }
}

#[cfg(test)]
mod tests {
    #[test]
    fn documents_become_text_or_a_pdf_block() {
        use std::io::Write;
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            zip.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(b"<w:document><w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:t xml:space=\"preserve\">Second line</w:t></w:r></w:p></w:body></w:document>").unwrap();
            zip.finish().unwrap();
        }
        let docx = doc_from_bytes("brief.docx", &buf.into_inner()).unwrap();
        assert_eq!((docx.kind, docx.text.as_deref()), ("file", Some("Hello & welcome\nSecond line")));
        let pdf = doc_from_bytes("a.pdf", b"%PDF-1.7 data").unwrap();
        assert_eq!((pdf.image.media_type, pdf.text), ("application/pdf", None));
        assert_eq!(doc_from_bytes("notes.md", b"# Title\nbody").unwrap().text.as_deref(), Some("# Title\nbody"));
        assert!(doc_from_bytes("x.bin", &[0, 1, 2, 255]).is_err());
        assert!(doc_from_bytes("empty.txt", b"   ").is_err());
    }

    #[test]
    fn a_waiting_picture_must_be_a_real_small_image() {
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2];
        let pic = pic_from_bytes("shot\n.png", "image", &png).unwrap();
        assert_eq!((pic.image.media_type, pic.name.as_str()), ("image/png", "shot.png"));
        assert!(pic_from_bytes("a", "image", b"not an image").is_err());
        assert!(pic_from_bytes("a", "image", &vec![0u8; MAX_IMAGE_BYTES + 1]).is_err());
    }

    use super::*;

    #[test]
    fn a_pdf_keeps_its_name_and_gets_a_copy_for_agents_that_need_a_path() {
        let pdf = || vec![Attachment { name: "..\\..\\plan?.pdf".into(), data: STANDARD.encode(b"%PDF-1.7 x") }];
        let (blocks, text) = prepare(pdf(), None).unwrap();
        assert!(blocks.len() == 1 && text.contains("plan?.pdf") && !text.contains("Saved at"));
        let dir = std::env::temp_dir().join(format!("jharoka-attach-{}", std::process::id()));
        let (_, text) = prepare(pdf(), Some(Copies { dir: &dir, pictures: false })).unwrap();
        let path = std::path::PathBuf::from(text.split("Saved at: ").nth(1).unwrap().lines().next().unwrap());
        assert!(path.starts_with(&dir) && !path.components().any(|c| c.as_os_str() == ".."));
        assert_eq!(std::fs::read(&path).unwrap(), b"%PDF-1.7 x");
        std::fs::remove_dir_all(dir).unwrap();
    }

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];

    fn attachment(bytes: &[u8]) -> Attachment {
        Attachment { name: "shot.png".into(), data: STANDARD.encode(bytes) }
    }

    #[test]
    fn the_four_formats_are_recognised_by_their_first_bytes() {
        assert_eq!(media_type(PNG), Some("image/png"));
        assert_eq!(media_type(&[0xFF, 0xD8, 0xFF, 0xE0, 0]), Some("image/jpeg"));
        assert_eq!(media_type(b"GIF89a\x01\x00"), Some("image/gif"));
        assert_eq!(media_type(b"GIF87a\x01\x00"), Some("image/gif"));
        assert_eq!(media_type(b"RIFF\x10\x00\x00\x00WEBPVP8 "), Some("image/webp"));
        for other in [&b"<svg xmlns=''/>"[..], b"MZ\x90\x00", b"%PDF-1.7", b"GIF90a", b"RIFF\x10\x00\x00\x00WAVEfmt ", b"", b"\x89PNG"] {
            assert_eq!(media_type(other), None, "{other:?}");
        }
    }

    #[test]
    fn valid_images_keep_their_data_and_get_a_media_type() {
        let images = check(vec![attachment(PNG)]).unwrap();
        assert_eq!(images, vec![Image { media_type: "image/png", data: STANDARD.encode(PNG) }]);
        assert!(check(Vec::new()).unwrap().is_empty());
    }

    #[test]
    fn the_name_and_the_claimed_type_are_never_trusted() {
        let renamed = Attachment { name: "photo.png".into(), data: STANDARD.encode(b"MZ\x90\x00 not an image") };
        assert!(check(vec![renamed]).unwrap_err().contains("isn't a PNG"));
    }

    #[test]
    fn broken_base64_and_data_urls_are_refused() {
        assert!(check(vec![Attachment { name: "a".into(), data: "not base64!!".into() }]).is_err());
        assert!(check(vec![Attachment { name: "a".into(), data: format!("data:image/png;base64,{}", STANDARD.encode(PNG)) }]).is_err());
    }

    #[test]
    fn image_size_limits_apply() {
        let mut big = PNG.to_vec();
        big.resize(MAX_IMAGE_BYTES + 1, 0);
        assert!(check(vec![attachment(&big)]).unwrap_err().contains("5 MB"));
        assert_eq!(check((0..11).map(|_| attachment(PNG)).collect()).unwrap().len(), 11);
        let mut four_mb = PNG.to_vec();
        four_mb.resize(4 * 1024 * 1024, 0);
        assert!(check(vec![attachment(&four_mb), attachment(&four_mb), attachment(&four_mb), attachment(&four_mb)]).unwrap_err().contains("12 MB"));
    }

    #[test]
    fn prepare_sorts_pictures_pdfs_and_text_into_blocks_and_words() {
        let png = [&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A][..], &[0u8; 8][..]].concat();
        let attach = |name: &str, bytes: &[u8]| Attachment { name: name.into(), data: STANDARD.encode(bytes) };
        let (images, files) = prepare(vec![attach("a.png", &png), attach("b.pdf", b"%PDF-1.4 x"), attach("notes \"x\".md", b"hello\nworld")], None).unwrap();
        assert_eq!(images.iter().map(|i| i.media_type).collect::<Vec<_>>(), ["image/png", "application/pdf"]);
        assert!(files.contains("<attached_file name=\"notes 'x'.md\">\nhello\nworld\n</attached_file>"));
        assert_eq!(prepare(vec![], None).unwrap(), (vec![], String::new()));
    }

    #[test]
    fn prepare_refuses_what_it_cannot_read_or_what_is_too_much() {
        let attach = |name: &str, bytes: &[u8]| Attachment { name: name.into(), data: STANDARD.encode(bytes) };
        assert!(prepare(vec![attach("x.bin", &[0, 1, 2, 255])], None).unwrap_err().contains("can't be read"));
        assert!(prepare(vec![attach("e.txt", b"   ")], None).unwrap_err().contains("no text"));
        assert!(prepare(vec![Attachment { name: "bad".into(), data: "***".into() }], None).is_err());
    }

    #[test]
    fn prepare_accepts_more_than_four_pictures_and_ten_files() {
        let attach = |name: &str, bytes: &[u8]| Attachment { name: name.into(), data: STANDARD.encode(bytes) };
        let mut files: Vec<_> = (0..11).map(|i| attach(&format!("{i}.png"), PNG)).collect();
        files.push(attach("notes.txt", b"hello"));
        let (images, text) = prepare(files, None).unwrap();
        assert_eq!(images.len(), 11);
        assert!(text.contains("hello"));
    }

    #[test]
    fn extracted_documents_are_bounded_together() {
        use std::io::Write;
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            zip.start_file("word/document.xml", options).unwrap();
            zip.write_all(b"<w:t>").unwrap();
            zip.write_all(&vec![b'x'; 17 * 1024 * 1024]).unwrap();
            zip.write_all(b"</w:t>").unwrap();
            zip.finish().unwrap();
        }
        let data = STANDARD.encode(buf.into_inner());
        let doc = || Attachment { name: "test.docx".into(), data: data.clone() };
        assert!(prepare(vec![doc(), doc()], None).unwrap_err().contains("extracted text together"));
    }

    #[test]
    fn names_are_shown_safely() {
        assert_eq!(display("a\nb\u{7}.png"), "\"ab.png\"");
        assert_eq!(display(""), "An attachment");
        assert_eq!(display(&"x".repeat(100)).len(), 42);
    }
}
