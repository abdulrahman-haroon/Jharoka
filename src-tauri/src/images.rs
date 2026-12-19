use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;

pub const MAX_IMAGES: usize = 4;
pub const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_TOTAL_BYTES: usize = 12 * 1024 * 1024;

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
    Ok(Pic { name: name.chars().filter(|c| !c.is_control()).take(80).collect(), kind, image: Image { media_type, data: STANDARD.encode(bytes) } })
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

pub fn check(list: Vec<Attachment>) -> Result<Vec<Image>, String> {
    if list.len() > MAX_IMAGES {
        return Err(format!("Attach at most {MAX_IMAGES} images at a time."));
    }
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
    fn a_waiting_picture_must_be_a_real_small_image() {
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2];
        let pic = pic_from_bytes("shot\n.png", "image", &png).unwrap();
        assert_eq!((pic.image.media_type, pic.name.as_str()), ("image/png", "shot.png"));
        assert!(pic_from_bytes("a", "image", b"not an image").is_err());
        assert!(pic_from_bytes("a", "image", &vec![0u8; MAX_IMAGE_BYTES + 1]).is_err());
    }

    use super::*;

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
    fn size_and_count_limits_apply() {
        let mut big = PNG.to_vec();
        big.resize(MAX_IMAGE_BYTES + 1, 0);
        assert!(check(vec![attachment(&big)]).unwrap_err().contains("5 MB"));
        assert!(check((0..=MAX_IMAGES).map(|_| attachment(PNG)).collect()).is_err());
        let mut four_mb = PNG.to_vec();
        four_mb.resize(4 * 1024 * 1024, 0);
        assert!(check(vec![attachment(&four_mb), attachment(&four_mb), attachment(&four_mb), attachment(&four_mb)]).unwrap_err().contains("12 MB"));
    }

    #[test]
    fn names_are_shown_safely() {
        assert_eq!(display("a\nb\u{7}.png"), "\"ab.png\"");
        assert_eq!(display(""), "An attachment");
        assert_eq!(display(&"x".repeat(100)).len(), 42);
    }
}
