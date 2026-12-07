//! The image core: decodes a PNG, JPEG, GIF or WebP, shrinks it and encodes it as PNG.
//!
//! The module touches no host call and has no imports, so it exposes a raw C ABI over its linear memory.
//! The caller gets a buffer with `buffer`, writes the picture into it, calls `png`, reads the result at
//! `out_ptr` for `out_len` bytes with its size from `width` and `height`, and hands every pointer it was
//! given back to `release`. The module never panics on input: every failure is a status.

use std::io::Cursor;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};

use image::{DynamicImage, ImageError, ImageFormat, ImageReader, Limits};

/// The longest side a picture may declare, in pixels.
const MAX_SIDE: u32 = 16384;
/// The most memory a decoder may allocate for one picture, in bytes.
///
/// The `image` crate charges only the decoded picture against this figure, while the JPEG decoder also keeps a 16-bit
/// coefficient store per component at the padded coded size and a copy of the file, and the module's memory stops at
/// 512 MiB. A progressive CMYK JPEG sampled 4:4:4 holds a measured 11.04 bytes for each pixel the figure admits, so
/// 94 MiB admits 32.9 Mpixels and about 346 MiB of such buffers; with the caller's file and the decoder's copy of it at
/// 64 MiB each the module peaks at about 474 MiB, which leaves headroom under the 512 MiB maximum for the allocator's
/// overhead. A larger figure lets a picture exhaust the memory and trap, since a refused allocation traps instead of
/// returning a status.
const MAX_ALLOC: u64 = 94 * 1024 * 1024;

/// The most APP1 and APP2 payload a JPEG may carry, in bytes.
///
/// The JPEG decoder keeps a copy of every ICC profile segment and of every extended XMP segment, then joins the XMP segments into one more buffer while it still holds them, and neither is charged against `MAX_ALLOC`.
/// A header-only progressive JPEG at the largest admitted side with 62.5 MiB of such segments exhausts the 512 MiB memory and traps, since a refused allocation traps instead of returning a status.
/// Real profiles and packets are far smaller: the largest ICC profiles weigh a few MiB and one APP1 holds at most 64 KiB.
const MAX_METADATA: u64 = 8 * 1024 * 1024;

static OUT_PTR: AtomicUsize = AtomicUsize::new(0);
static OUT_LEN: AtomicUsize = AtomicUsize::new(0);
static WIDTH: AtomicU32 = AtomicU32::new(0);
static HEIGHT: AtomicU32 = AtomicU32::new(0);

/// Why a picture was not converted; the value is the status `png` returns.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
enum Failure {
    /// The bytes are no picture the core reads, or they end before the picture does.
    Unreadable = 1,
    /// The header declares a side or an allocation past the core's limits.
    OverLimits = 2,
    /// The shrunk picture could not be written as PNG.
    Unencodable = 3,
}

impl From<ImageError> for Failure {
    fn from(error: ImageError) -> Self {
        match error {
            ImageError::Limits(_) => Self::OverLimits,
            ImageError::Encoding(_) => Self::Unencodable,
            ImageError::Decoding(_) | ImageError::Parameter(_) | ImageError::Unsupported(_) | ImageError::IoError(_) => Self::Unreadable,
        }
    }
}

/// A converted picture: PNG bytes and the size they draw.
struct Converted {
    png: Vec<u8>,
    width: u32,
    height: u32,
}

fn limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_ALLOC);

    limits
}

/// The next marker of a JPEG at or after `from`: its code, and the index just past it.
///
/// A byte-stuffed `FF 00` and a restart marker `FF D0` to `FF D7` sit inside entropy-coded data and are no marker; `FF FF` is fill before one.
fn next_marker(bytes: &[u8], from: usize) -> Option<(u8, usize)> {
    let mut index = from;
    while index + 1 < bytes.len() {
        if bytes[index] != 0xFF {
            index += 1;
            continue;
        }
        match bytes[index + 1] {
            0x00 | 0xD0..=0xD7 => index += 2,
            0xFF => index += 1,
            code => return Some((code, index + 2)),
        }
    }

    None
}

/// What a walk of a JPEG's marker stream found.
#[derive(Default)]
struct JpegWalk {
    /// The stream ends before its end-of-image marker.
    truncated: bool,
    /// The payload bytes of every APP1 and APP2 segment, summed.
    metadata: u64,
}

impl JpegWalk {
    /// Adds a segment's payload to the metadata sum when it is an APP1 (Exif, XMP) or APP2 (ICC) segment, the ones the decoder copies.
    ///
    /// # Arguments
    /// * `code` - The segment's marker code.
    /// * `length` - The segment's length, its two-byte field included.
    fn count(&mut self, code: u8, length: usize) {
        if matches!(code, 0xE1 | 0xE2) {
            self.metadata = self.metadata.saturating_add((length - 2) as u64);
        }
    }
}

/// How the segment whose length field starts at an index reads.
enum Segment {
    /// The stream ends inside the length field or inside the segment.
    Cut,
    /// The length is below the two bytes of the field itself.
    Malformed,
    /// The segment's length, its field included.
    Whole(usize),
}

/// Reads the length field of the segment at `after` and checks it against the end of `bytes`.
///
/// # Arguments
/// * `bytes` - The whole JPEG.
/// * `after` - The index just past the segment's marker.
///
/// # Returns
/// The segment as it reads: cut by the end of `bytes`, malformed, or whole with its length.
fn segment_at(bytes: &[u8], after: usize) -> Segment {
    let Some(field) = bytes.get(after..after + 2) else { return Segment::Cut };
    let length = usize::from(u16::from_be_bytes([field[0], field[1]]));
    if length < 2 {
        return Segment::Malformed;
    }
    if after + length > bytes.len() {
        return Segment::Cut;
    }

    Segment::Whole(length)
}

/// Walks the marker stream of a JPEG (ITU T.81 B.1) and reports whether it is truncated and how much APP1 and APP2 metadata it carries.
///
/// A JPEG that ends before its end-of-image marker is truncated: the decoder fills what is missing with grey instead of failing.
/// The walk skips each segment by its length and the entropy-coded data after a scan by its stuffing, so an end-of-image marker inside a segment does not count, and bytes after the real one, as a camera appends them, are never read.
/// A stream that does not parse as segments is left to the decoder to refuse, and bytes that are no JPEG give the default walk.
fn walk_jpeg(bytes: &[u8]) -> JpegWalk {
    let mut walk = JpegWalk::default();
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return walk;
    }
    let mut from = 2;
    while let Some((code, after)) = next_marker(bytes, from) {
        match code {
            0xD9 => return walk,
            0x01 | 0xD8 => from = after,
            _ => match segment_at(bytes, after) {
                Segment::Cut => break,
                Segment::Malformed => return walk,
                Segment::Whole(length) => {
                    walk.count(code, length);
                    from = after + length;
                }
            },
        }
    }
    walk.truncated = true;

    walk
}

/// Decodes `bytes`, shrinks the picture to `longest` pixels on its longest side keeping its aspect, and encodes it as PNG.
///
/// # Arguments
/// * `bytes` - A PNG, JPEG, GIF or WebP file; a GIF or WebP gives its first frame.
/// * `longest` - The longest side the result may have; a smaller picture keeps its size.
///
/// # Errors
/// `Failure::OverLimits` for a header or a JPEG's metadata past the limits, `Failure::Unreadable` for anything that does not decode.
fn convert(bytes: &[u8], longest: u32) -> Result<Converted, Failure> {
    let walk = walk_jpeg(bytes);
    if walk.truncated {
        return Err(Failure::Unreadable);
    }
    if walk.metadata > MAX_METADATA {
        return Err(Failure::OverLimits);
    }
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(|_| Failure::Unreadable)?;
    reader.limits(limits());
    let decoded = reader.decode()?;
    let longest = longest.max(1);
    let shrunk = if decoded.width().max(decoded.height()) > longest { decoded.thumbnail(longest, longest) } else { decoded };
    let flat = if shrunk.color().has_alpha() { DynamicImage::ImageRgba8(shrunk.into_rgba8()) } else { DynamicImage::ImageRgb8(shrunk.into_rgb8()) };
    let mut png = Vec::new();
    flat.write_to(&mut Cursor::new(&mut png), ImageFormat::Png)?;

    Ok(Converted { png, width: flat.width(), height: flat.height() })
}

/// Hands `bytes` to the caller as a pointer it later returns to `release`.
fn leak(bytes: Vec<u8>) -> (*mut u8, usize) {
    let len = bytes.len();

    (Box::into_raw(bytes.into_boxed_slice()).cast::<u8>(), len)
}

/// A zeroed buffer of `len` bytes for the caller to write a picture into; give it back to `release`.
#[no_mangle]
pub extern "C" fn buffer(len: usize) -> *mut u8 {
    leak(vec![0; len]).0
}

/// Frees a pointer `buffer` or `out_ptr` handed out, with the length it came with.
///
/// # Safety
/// `ptr` and `len` must be a pointer and length this module handed out, released once.
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    // SAFETY: the caller returns a pointer from `buffer` or `out_ptr` with its length, so it is a boxed slice of `len` bytes.
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Converts the picture at `ptr` for `len` bytes to PNG no longer than `longest` pixels a side; 0 on success, else a `Failure`.
///
/// # Safety
/// `ptr` and `len` must name bytes of a buffer this module handed out.
#[no_mangle]
pub unsafe extern "C" fn png(ptr: *const u8, len: usize, longest: u32) -> i32 {
    // SAFETY: the caller names a live buffer of `len` bytes from `buffer`.
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    match convert(bytes, longest) {
        Ok(converted) => {
            let (out, out_len) = leak(converted.png);
            OUT_PTR.store(out as usize, Ordering::Relaxed);
            OUT_LEN.store(out_len, Ordering::Relaxed);
            WIDTH.store(converted.width, Ordering::Relaxed);
            HEIGHT.store(converted.height, Ordering::Relaxed);

            0
        }
        Err(failure) => failure as i32,
    }
}

/// Where the last PNG starts; give it and `out_len` to `release` once read.
#[no_mangle]
pub extern "C" fn out_ptr() -> usize {
    OUT_PTR.load(Ordering::Relaxed)
}

/// The byte length of the last PNG.
#[no_mangle]
pub extern "C" fn out_len() -> usize {
    OUT_LEN.load(Ordering::Relaxed)
}

/// The width in pixels of the last PNG.
#[no_mangle]
pub extern "C" fn width() -> u32 {
    WIDTH.load(Ordering::Relaxed)
}

/// The height in pixels of the last PNG.
#[no_mangle]
pub extern "C" fn height() -> u32 {
    HEIGHT.load(Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A progressive JPEG whose header declares `width` x `height` with `components` colour components and whose scan holds no data.
    fn progressive_header(width: u16, height: u16, components: u8) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xDB, 0x00, 0x43, 0x00];
        bytes.extend([1; 64]);
        bytes.extend([0xFF, 0xC2, 0x00, 8 + 3 * components, 8]);
        bytes.extend(height.to_be_bytes());
        bytes.extend(width.to_be_bytes());
        bytes.push(components);
        for id in 1..=components {
            bytes.extend([id, 0x11, 0]);
        }
        bytes.extend([0xFF, 0xC4, 0x00, 0x15, 0x00, 1, 1]);
        bytes.extend([0; 14]);
        bytes.extend([0, 2]);
        bytes.extend([0xFF, 0xDA, 0x00, 6 + 2 * components, components]);
        for id in 1..=components {
            bytes.extend([id, 0]);
        }
        bytes.extend([0, 0, 1, 0xFF, 0xD9]);

        bytes
    }

    fn size_of(result: Result<Converted, Failure>) -> Result<(u32, u32), Failure> {
        result.map(|converted| (converted.width, converted.height))
    }

    /// A JPEG's marker stream: a comment holding an end-of-image marker, a scan whose data holds a stuffed byte and a restart marker, and the end of the image.
    fn marker_stream() -> Vec<u8> {
        vec![0xFF, 0xD8, 0xFF, 0xFE, 0x00, 0x06, 0xFF, 0xD9, 0x41, 0x41, 0xFF, 0xDA, 0x00, 0x02, 0x12, 0xFF, 0x00, 0xFF, 0xD0, 0x34, 0xFF, 0xD9]
    }

    #[test]
    fn a_marker_stream_with_its_end_marker_is_whole_whatever_follows_it() {
        let mut bytes = marker_stream();
        assert!(!walk_jpeg(&bytes).truncated);
        bytes.extend([0x41, 0xFF, 0xDA, 0x41, 0xFF, 0xD8, 0xFF, 0xDA, 0x00]);
        assert!(!walk_jpeg(&bytes).truncated);
    }

    #[test]
    fn a_marker_stream_cut_before_its_end_marker_is_truncated_at_every_length() {
        let bytes = marker_stream();
        for length in 2..bytes.len() - 1 {
            assert!(walk_jpeg(&bytes[..length]).truncated, "cut at {length}");
        }
    }

    #[test]
    fn a_marker_stream_whose_segment_length_is_below_two_is_left_to_the_decoder() {
        assert!(!walk_jpeg(&[0xFF, 0xD8, 0xFF, 0xFE, 0x00, 0x01, 0x41]).truncated);
    }

    #[test]
    fn a_progressive_jpeg_of_81_megapixels_is_over_the_limits() {
        assert_eq!(size_of(convert(&progressive_header(9000, 9000, 3), 1024)), Err(Failure::OverLimits));
    }

    #[test]
    fn a_grey_progressive_jpeg_of_the_longest_side_is_over_the_limits() {
        assert_eq!(size_of(convert(&progressive_header(16384, 16384, 1), 1024)), Err(Failure::OverLimits));
    }

    #[test]
    fn a_progressive_jpeg_of_44_megapixels_is_over_the_limits() {
        assert_eq!(size_of(convert(&progressive_header(6600, 6600, 3), 1024)), Err(Failure::OverLimits));
    }

    #[test]
    fn a_progressive_jpeg_of_the_largest_admitted_side_converts() {
        let side = u16::try_from((MAX_ALLOC / 3).isqrt()).expect("the side fits a JPEG header");
        assert_eq!(size_of(convert(&progressive_header(side, side, 3), 1024)), Ok((1024, 1024)));
    }

    const EIGHT_MIB: usize = 8 * 1024 * 1024;

    /// The most a segment's payload holds: its 16-bit length counts its own two bytes.
    const SEGMENT_PAYLOAD: usize = 65533;

    /// Segments of `marker` carrying `total` payload bytes in all, each shaped as the decoder reads it: an ICC profile chunk for APP2, an extended XMP chunk for APP1.
    pub(super) fn app_segments(marker: u8, total: usize) -> Vec<u8> {
        let prefix: Vec<u8> = if marker == 0xE2 {
            b"ICC_PROFILE\0\x01\x01".to_vec()
        } else if marker == 0xE1 {
            [b"http://ns.adobe.com/xmp/extension/\0".as_slice(), &[0; 40]].concat()
        } else {
            Vec::new()
        };
        let mut segments = Vec::new();
        let mut left = total;
        while left > 0 {
            let size = left.min(SEGMENT_PAYLOAD);
            segments.extend([0xFF, marker]);
            segments.extend(u16::try_from(size + 2).expect("a segment length fits").to_be_bytes());
            let mut payload = vec![0; size];
            if size >= prefix.len() {
                payload[..prefix.len()].copy_from_slice(&prefix);
            }
            segments.extend(payload);
            left -= size;
        }

        segments
    }

    /// `jpeg` with `segments` right after its start-of-image marker.
    pub(super) fn with_segments(jpeg: &[u8], segments: &[u8]) -> Vec<u8> {
        [&jpeg[..2], segments, &jpeg[2..]].concat()
    }

    fn convert_with(segments: &[u8]) -> Result<(u32, u32), Failure> {
        size_of(convert(&with_segments(&progressive_header(16, 16, 3), segments), 1024))
    }

    #[test]
    fn jpeg_metadata_icc_payloads_summing_to_the_cap_convert() {
        assert_eq!(convert_with(&app_segments(0xE2, EIGHT_MIB)), Ok((16, 16)));
    }

    #[test]
    fn jpeg_metadata_icc_payloads_one_byte_over_the_cap_are_over_the_limits() {
        assert_eq!(convert_with(&app_segments(0xE2, EIGHT_MIB + 1)), Err(Failure::OverLimits));
    }

    #[test]
    fn jpeg_metadata_extended_xmp_payloads_summing_to_the_cap_convert() {
        assert_eq!(convert_with(&app_segments(0xE1, EIGHT_MIB)), Ok((16, 16)));
    }

    #[test]
    fn jpeg_metadata_extended_xmp_payloads_one_byte_over_the_cap_are_over_the_limits() {
        assert_eq!(convert_with(&app_segments(0xE1, EIGHT_MIB + 1)), Err(Failure::OverLimits));
    }

    #[test]
    fn jpeg_metadata_app1_and_app2_payloads_are_summed_together() {
        let half = EIGHT_MIB / 2;
        assert_eq!(convert_with(&[app_segments(0xE1, half), app_segments(0xE2, half)].concat()), Ok((16, 16)));
        assert_eq!(convert_with(&[app_segments(0xE1, half), app_segments(0xE2, half + 1)].concat()), Err(Failure::OverLimits));
    }

    #[test]
    fn jpeg_metadata_other_application_segments_are_not_counted() {
        let others = [app_segments(0xE0, EIGHT_MIB + 1), app_segments(0xED, EIGHT_MIB + 1)].concat();
        assert_eq!(convert_with(&others), Ok((16, 16)));
    }

    #[test]
    fn jpeg_metadata_segments_after_a_scan_are_counted() {
        let jpeg = progressive_header(16, 16, 3);
        let before_end = jpeg.len() - 2;
        let late = [&jpeg[..before_end], &app_segments(0xE2, EIGHT_MIB + 1), &jpeg[before_end..]].concat();
        assert_eq!(size_of(convert(&late, 1024)), Err(Failure::OverLimits));
    }

    /// `jpeg` with a fill byte before its first marker and another before its end-of-image marker.
    fn with_fill_bytes(jpeg: &[u8]) -> Vec<u8> {
        let end = jpeg.len() - 2;

        [&jpeg[..2], &[0xFF], &jpeg[2..end], &[0xFF], &jpeg[end..]].concat()
    }

    #[test]
    fn fill_bytes_before_a_marker_and_before_the_end_marker_convert() {
        assert_eq!(size_of(convert(&with_fill_bytes(&progressive_header(16, 16, 3)), 1024)), Ok((16, 16)));
    }

    #[test]
    fn fill_bytes_cut_before_the_end_marker_are_truncated() {
        let filled = with_fill_bytes(&progressive_header(16, 16, 3));
        assert_eq!(size_of(convert(&filled[..filled.len() - 1], 1024)), Err(Failure::Unreadable));
    }
}

/// The peak heap a conversion reaches, measured with a counting allocator and scaled to the largest picture the limits admit.
#[cfg(test)]
mod measured {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::sync::atomic::{AtomicUsize, Ordering};

    use image::codecs::gif::GifEncoder;
    use image::codecs::webp::WebPEncoder;
    use image::{ExtendedColorType, ImageDecoder};

    use super::tests::{app_segments, with_segments};
    use super::*;

    /// Counts the bytes the process holds and the most it has held, so a test reads a conversion's peak heap.
    struct Counting;

    static HELD: AtomicUsize = AtomicUsize::new(0);
    static PEAK: AtomicUsize = AtomicUsize::new(0);

    impl Counting {
        fn grew(size: usize) {
            let held = HELD.fetch_add(size, Ordering::Relaxed) + size;
            PEAK.fetch_max(held, Ordering::Relaxed);
        }
    }

    // SAFETY: every call is forwarded to the system allocator with the layout it was given; the counters only observe.
    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            // SAFETY: the caller upholds `GlobalAlloc::alloc`'s contract for `layout`.
            let ptr = unsafe { System.alloc(layout) };
            if !ptr.is_null() {
                Self::grew(layout.size());
            }

            ptr
        }

        unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
            // SAFETY: the caller upholds `GlobalAlloc::alloc_zeroed`'s contract for `layout`.
            let ptr = unsafe { System.alloc_zeroed(layout) };
            if !ptr.is_null() {
                Self::grew(layout.size());
            }

            ptr
        }

        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            HELD.fetch_sub(layout.size(), Ordering::Relaxed);
            // SAFETY: `ptr` came from this allocator with `layout`, as the caller guarantees.
            unsafe { System.dealloc(ptr, layout) }
        }
    }

    #[global_allocator]
    static COUNTING: Counting = Counting;

    /// The sides of the two pictures a conversion is measured on, in pixels.
    const SAMPLE_SIDES: [u32; 2] = [512, 1024];
    /// The longest side a measured conversion shrinks to, so the shrunk picture stays small beside the decoded one.
    const SAMPLE_LONGEST: u32 = 256;
    /// The largest picture file the mod hands the core.
    const INPUT_CAP: u64 = 64 * 1024 * 1024;
    /// What the module's memory leaves for a conversion: its 512 MiB maximum less 32 MiB for the allocator's slack.
    const BUDGET: u64 = 480 * 1024 * 1024;
    /// What a refusal before any large allocation may hold above the input's own size.
    const REFUSAL_ALLOWANCE: usize = 256 * 1024;

    /// The result's size, and the most heap the conversion held above what the process held when it began.
    fn measured_convert(bytes: &[u8], longest: u32) -> (usize, Result<(u32, u32), Failure>) {
        let before = HELD.load(Ordering::Relaxed);
        PEAK.store(before, Ordering::Relaxed);
        let result = convert(bytes, longest).map(|converted| (converted.width, converted.height));

        (PEAK.load(Ordering::Relaxed) - before, result)
    }

    /// Bytes the decoder reports for one pixel of `bytes`: what the limits charge.
    fn bytes_per_pixel(bytes: &[u8]) -> u64 {
        let reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().expect("the sample has a known format");
        let decoder = reader.into_decoder().expect("the sample has a readable header");

        u64::from(decoder.color_type().bytes_per_pixel())
    }

    /// The heap a picture of the kind `full` builds holds at the largest size the limits admit, in bytes.
    ///
    /// Two sample sizes give the heap's growth per pixel, which carries the larger sample up to the admitted size; the caller's input buffer and the decoder's own copy of the input come on top, at the largest file the mod hands over.
    fn scaled_peak(full: &impl Fn(u32, u32) -> Vec<u8>) -> u64 {
        let [small, large] = SAMPLE_SIDES.map(|side| {
            let sample = full(side, side);
            let (peak, _) = measured_convert(&sample, SAMPLE_LONGEST);
            let pixels = u64::from(side) * u64::from(side);
            assert!(peak as u64 >= pixels, "the conversion allocated nothing per pixel: peak {peak} B for {pixels} pixels");

            (sample, peak as u64, pixels)
        });
        let admitted = (MAX_ALLOC / bytes_per_pixel(&large.0)).min(u64::from(MAX_SIDE) * u64::from(MAX_SIDE));
        let growth = (large.1 - small.1) * (admitted - large.2) / (large.2 - small.2);

        large.1 + growth + 2 * INPUT_CAP
    }

    /// Asserts the conversion of a picture `full` builds stays inside the budget at the largest admitted size, and that a picture `header` builds one pixel past the limit is refused before the large allocations.
    fn assert_bounded(full: impl Fn(u32, u32) -> Vec<u8>, header: impl Fn(u32, u32) -> Vec<u8>) {
        let scaled = scaled_peak(&full);
        assert!(scaled <= BUDGET, "scaled peak {scaled} B over the {BUDGET} B budget");

        let side = u32::try_from((MAX_ALLOC / bytes_per_pixel(&full(8, 8))).isqrt() + 1).expect("the side fits");
        assert!(side <= MAX_SIDE, "the step over the allocation limit is a side past the longest");
        let over = header(side, side);
        let (refused_peak, result) = measured_convert(&over, SAMPLE_LONGEST);
        assert_eq!(result, Err(Failure::OverLimits));
        assert!(refused_peak <= 2 * over.len() + REFUSAL_ALLOWANCE, "refusal peak {refused_peak} B for a {} B input", over.len());
    }

    /// How a JPEG's scans are laid out.
    #[derive(Clone, Copy)]
    enum Coding {
        /// One sequential scan holding every component.
        Baseline,
        /// Sequential scans of one component each, which makes the decoder keep every component's coefficients.
        BaselinePerComponent,
        /// Progressive scans, whose coefficients the decoder keeps for the whole picture.
        Progressive,
    }

    /// A JPEG whose header declares `width` x `height` with `components` colour components, the first sampled `sampling` (horizontal, vertical), and whose scans hold no data.
    fn jpeg(coding: Coding, width: u32, height: u32, components: u8, sampling: (u8, u8)) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xDB, 0x00, 0x43, 0x00];
        bytes.extend([1; 64]);
        bytes.extend([0xFF, if matches!(coding, Coding::Progressive) { 0xC2 } else { 0xC0 }, 0x00, 8 + 3 * components, 8]);
        bytes.extend(u16::try_from(height).expect("the height fits a JPEG header").to_be_bytes());
        bytes.extend(u16::try_from(width).expect("the width fits a JPEG header").to_be_bytes());
        bytes.push(components);
        for id in 1..=components {
            bytes.extend([id, if id == 1 { sampling.0 << 4 | sampling.1 } else { 0x11 }, 0]);
        }
        for class in [0x00, 0x10] {
            bytes.extend([0xFF, 0xC4, 0x00, 0x15, class, 1, 1]);
            bytes.extend([0; 14]);
            bytes.extend([0, 2]);
        }
        let scans: Vec<Vec<u8>> = match coding {
            Coding::BaselinePerComponent => (1..=components).map(|id| vec![id]).collect(),
            Coding::Baseline | Coding::Progressive => vec![(1..=components).collect()],
        };
        for scan in scans {
            let count = u8::try_from(scan.len()).expect("a scan holds few components");
            bytes.extend([0xFF, 0xDA, 0x00, 6 + 2 * count, count]);
            bytes.extend(scan.iter().flat_map(|id| [*id, 0]));
            bytes.extend(if matches!(coding, Coding::Progressive) { [0, 0, 1] } else { [0, 63, 0] });
        }
        bytes.extend([0xFF, 0xD9]);

        bytes
    }

    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = u32::MAX;
        for byte in bytes {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = if crc & 1 == 1 { crc >> 1 ^ 0xEDB8_8320 } else { crc >> 1 };
            }
        }

        !crc
    }

    fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut chunk = Vec::from(u32::try_from(data.len()).expect("the chunk fits").to_be_bytes());
        chunk.extend(kind);
        chunk.extend(data);
        chunk.extend(crc32(&chunk[4..]).to_be_bytes());

        chunk
    }

    /// A zlib stream holding `raw` in stored blocks, so a picture of any size is built with no compressor.
    fn zlib_stored(raw: &[u8]) -> Vec<u8> {
        let mut stream = vec![0x78, 0x01];
        let blocks: Vec<&[u8]> = raw.chunks(65535).collect();
        for (index, block) in blocks.iter().enumerate() {
            let len = u16::try_from(block.len()).expect("a block fits");
            stream.push(u8::from(index + 1 == blocks.len()));
            stream.extend(len.to_le_bytes());
            stream.extend((!len).to_le_bytes());
            stream.extend(*block);
        }
        let (mut low, mut high) = (1_u32, 0_u32);
        for byte in raw {
            low = (low + u32::from(*byte)) % 65521;
            high = (high + low) % 65521;
        }
        stream.extend((high << 16 | low).to_be_bytes());

        stream
    }

    /// The width and height of each non-empty pass of an Adam7 picture, or the one pass of a plain one.
    fn passes(width: u32, height: u32, interlaced: bool) -> Vec<(u32, u32)> {
        if !interlaced {
            return vec![(width, height)];
        }
        [(0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4), (0, 2, 2, 4), (1, 0, 2, 2), (0, 1, 1, 2)]
            .into_iter()
            .map(|(x, y, step_x, step_y)| (width.saturating_sub(x).div_ceil(step_x), height.saturating_sub(y).div_ceil(step_y)))
            .filter(|(pass_width, pass_height)| *pass_width > 0 && *pass_height > 0)
            .collect()
    }

    /// A PNG declaring `width` x `height` pixels of `colour` (PNG colour type) at `depth` bits, holding flat pixels, or none at all.
    fn png(width: u32, height: u32, colour: u8, depth: u8, interlaced: bool, pixels: bool) -> Vec<u8> {
        let channels = match colour {
            0 => 1,
            2 => 3,
            _ => 4,
        };
        let mut header = Vec::from(width.to_be_bytes());
        header.extend(height.to_be_bytes());
        header.extend([depth, colour, 0, 0, u8::from(interlaced)]);
        let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        bytes.extend(png_chunk(b"IHDR", &header));
        if pixels {
            let row_bytes = |pass_width: u32| 1 + (pass_width * channels * u32::from(depth)).div_ceil(8);
            let raw_len: u32 = passes(width, height, interlaced).iter().map(|(pass_width, pass_height)| pass_height * row_bytes(*pass_width)).sum();
            bytes.extend(png_chunk(b"IDAT", &zlib_stored(&vec![0; raw_len as usize])));
        } else {
            bytes.extend(png_chunk(b"IDAT", &zlib_stored(&[])));
        }
        bytes.extend(png_chunk(b"IEND", &[]));

        bytes
    }

    /// A GIF of a gradient, encoded by the image crate.
    fn gif(width: u32, height: u32) -> Vec<u8> {
        let rgba: Vec<u8> = (0..width * height).flat_map(|pixel| [(pixel % width * 255 / width) as u8, (pixel / width * 255 / height) as u8, 90, 255]).collect();
        let mut bytes = Vec::new();
        GifEncoder::new_with_speed(&mut bytes, 30).encode(&rgba, width, height, ExtendedColorType::Rgba8).expect("the gradient encodes");

        bytes
    }

    /// A GIF whose screen and first frame declare `width` x `height` and hold no pixels.
    fn gif_header(width: u32, height: u32) -> Vec<u8> {
        let (width, height) = (u16::try_from(width).expect("the width fits a GIF"), u16::try_from(height).expect("the height fits a GIF"));
        let mut bytes = Vec::from(*b"GIF89a");
        bytes.extend(width.to_le_bytes());
        bytes.extend(height.to_le_bytes());
        bytes.extend([0x80, 0, 0, 0, 0, 0, 255, 255, 255]);
        bytes.push(0x2C);
        bytes.extend([0, 0, 0, 0]);
        bytes.extend(width.to_le_bytes());
        bytes.extend(height.to_le_bytes());
        bytes.extend([0, 2]);

        bytes
    }

    fn riff(chunks: &[u8]) -> Vec<u8> {
        let mut bytes = Vec::from(*b"RIFF");
        bytes.extend(u32::try_from(chunks.len() + 4).expect("the file fits").to_le_bytes());
        bytes.extend(b"WEBP");
        bytes.extend(chunks);

        bytes
    }

    fn webp_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut chunk = Vec::from(*kind);
        chunk.extend(u32::try_from(data.len()).expect("the chunk fits").to_le_bytes());
        chunk.extend(data);
        if data.len() % 2 == 1 {
            chunk.push(0);
        }

        chunk
    }

    /// A lossless WebP of a gradient, with an alpha channel when `alpha`, encoded by the image crate.
    fn webp_lossless(width: u32, height: u32, alpha: bool) -> Vec<u8> {
        let channels = if alpha { 4 } else { 3 };
        let pixels: Vec<u8> = (0..width * height).flat_map(|pixel| [(pixel % width * 255 / width) as u8, (pixel / width * 255 / height) as u8, 90, 200]).collect();
        let data: Vec<u8> = pixels.chunks(4).flat_map(|pixel| pixel[..channels].to_vec()).collect();
        let mut bytes = Vec::new();
        let colour = if alpha { ExtendedColorType::Rgba8 } else { ExtendedColorType::Rgb8 };
        WebPEncoder::new_lossless(&mut bytes).encode(&data, width, height, colour).expect("the gradient encodes");

        bytes
    }

    /// A lossless WebP whose header declares `width` x `height` and holds no pixels.
    fn webp_lossless_header(width: u32, height: u32, alpha: bool) -> Vec<u8> {
        let mut bytes = webp_lossless(1, 1, alpha);
        assert_eq!(&bytes[12..16], b"VP8L", "the encoder writes a plain lossless chunk");
        let declared = (width - 1) | (height - 1) << 14 | u32::from(alpha) << 28;
        bytes[21..25].copy_from_slice(&declared.to_le_bytes());

        bytes
    }

    /// A lossy WebP key frame of `width` x `height` whose first partition holds `partition` zero bytes and whose token partition four times that.
    ///
    /// `alpha` adds an extended header that flags an alpha plane, followed by a plane of that many zero bytes unless it is empty.
    fn webp_lossy(width: u32, height: u32, partition: usize, alpha: Option<usize>) -> Vec<u8> {
        let tag = 0x10_u32 | u32::try_from(partition).expect("the partition fits") << 5;
        let mut frame = tag.to_le_bytes()[..3].to_vec();
        frame.extend([0x9D, 0x01, 0x2A]);
        frame.extend(u16::try_from(width).expect("the width fits WebP").to_le_bytes());
        frame.extend(u16::try_from(height).expect("the height fits WebP").to_le_bytes());
        frame.extend(vec![0; partition * 5]);
        let mut chunks = Vec::new();
        if let Some(plane) = alpha {
            let mut canvas = vec![0x10, 0, 0, 0];
            canvas.extend(&(width - 1).to_le_bytes()[..3]);
            canvas.extend(&(height - 1).to_le_bytes()[..3]);
            chunks.extend(webp_chunk(b"VP8X", &canvas));
            if plane > 0 {
                chunks.extend(webp_chunk(b"ALPH", &vec![0; plane + 1]));
            }
        }
        chunks.extend(webp_chunk(b"VP8 ", &frame));

        riff(&chunks)
    }

    #[test]
    fn jpeg_metadata_refusal_peak_stays_near_the_input_size() {
        for (marker, components) in [(0xE2, 1), (0xE2, 3), (0xE2, 4), (0xE1, 1), (0xE1, 3), (0xE1, 4)] {
            let bytes_per_pixel = if components == 1 { 1 } else { 3 };
            let side = u32::try_from((MAX_ALLOC / bytes_per_pixel).isqrt()).expect("the side fits");
            let header = jpeg(Coding::Progressive, side, side, components, (1, 1));
            let input = with_segments(&header, &app_segments(marker, 1000 * 65533));
            let (peak, result) = measured_convert(&input, SAMPLE_LONGEST);
            assert_eq!(result, Err(Failure::OverLimits), "APP{} with {components} components", marker - 0xE0);
            assert!(peak <= input.len() + REFUSAL_ALLOWANCE, "refusal peak {peak} B for a {} B input", input.len());
        }
    }

    macro_rules! peak_memory_tests {
        ($($name:ident: $full:expr, $header:expr;)*) => {
            $(
                #[test]
                fn $name() {
                    assert_bounded($full, $header);
                }
            )*
        };
    }

    peak_memory_tests! {
        peak_memory_jpeg_baseline_1_component_1x1: |w, h| jpeg(Coding::Baseline, w, h, 1, (1, 1)), |w, h| jpeg(Coding::Baseline, w, h, 1, (1, 1));
        peak_memory_jpeg_baseline_1_component_2x1: |w, h| jpeg(Coding::Baseline, w, h, 1, (2, 1)), |w, h| jpeg(Coding::Baseline, w, h, 1, (2, 1));
        peak_memory_jpeg_baseline_1_component_2x2: |w, h| jpeg(Coding::Baseline, w, h, 1, (2, 2)), |w, h| jpeg(Coding::Baseline, w, h, 1, (2, 2));
        peak_memory_jpeg_baseline_3_components_1x1: |w, h| jpeg(Coding::Baseline, w, h, 3, (1, 1)), |w, h| jpeg(Coding::Baseline, w, h, 3, (1, 1));
        peak_memory_jpeg_baseline_3_components_2x1: |w, h| jpeg(Coding::Baseline, w, h, 3, (2, 1)), |w, h| jpeg(Coding::Baseline, w, h, 3, (2, 1));
        peak_memory_jpeg_baseline_3_components_2x2: |w, h| jpeg(Coding::Baseline, w, h, 3, (2, 2)), |w, h| jpeg(Coding::Baseline, w, h, 3, (2, 2));
        peak_memory_jpeg_baseline_4_components_1x1: |w, h| jpeg(Coding::Baseline, w, h, 4, (1, 1)), |w, h| jpeg(Coding::Baseline, w, h, 4, (1, 1));
        peak_memory_jpeg_baseline_4_components_2x1: |w, h| jpeg(Coding::Baseline, w, h, 4, (2, 1)), |w, h| jpeg(Coding::Baseline, w, h, 4, (2, 1));
        peak_memory_jpeg_baseline_4_components_2x2: |w, h| jpeg(Coding::Baseline, w, h, 4, (2, 2)), |w, h| jpeg(Coding::Baseline, w, h, 4, (2, 2));
        peak_memory_jpeg_baseline_scan_per_component_3_components_1x1: |w, h| jpeg(Coding::BaselinePerComponent, w, h, 3, (1, 1)), |w, h| jpeg(Coding::BaselinePerComponent, w, h, 3, (1, 1));
        peak_memory_jpeg_baseline_scan_per_component_3_components_2x1: |w, h| jpeg(Coding::BaselinePerComponent, w, h, 3, (2, 1)), |w, h| jpeg(Coding::BaselinePerComponent, w, h, 3, (2, 1));
        peak_memory_jpeg_baseline_scan_per_component_3_components_2x2: |w, h| jpeg(Coding::BaselinePerComponent, w, h, 3, (2, 2)), |w, h| jpeg(Coding::BaselinePerComponent, w, h, 3, (2, 2));
        peak_memory_jpeg_baseline_scan_per_component_4_components_1x1: |w, h| jpeg(Coding::BaselinePerComponent, w, h, 4, (1, 1)), |w, h| jpeg(Coding::BaselinePerComponent, w, h, 4, (1, 1));
        peak_memory_jpeg_baseline_scan_per_component_4_components_2x1: |w, h| jpeg(Coding::BaselinePerComponent, w, h, 4, (2, 1)), |w, h| jpeg(Coding::BaselinePerComponent, w, h, 4, (2, 1));
        peak_memory_jpeg_baseline_scan_per_component_4_components_2x2: |w, h| jpeg(Coding::BaselinePerComponent, w, h, 4, (2, 2)), |w, h| jpeg(Coding::BaselinePerComponent, w, h, 4, (2, 2));
        peak_memory_jpeg_progressive_1_component_1x1: |w, h| jpeg(Coding::Progressive, w, h, 1, (1, 1)), |w, h| jpeg(Coding::Progressive, w, h, 1, (1, 1));
        peak_memory_jpeg_progressive_1_component_2x1: |w, h| jpeg(Coding::Progressive, w, h, 1, (2, 1)), |w, h| jpeg(Coding::Progressive, w, h, 1, (2, 1));
        peak_memory_jpeg_progressive_1_component_2x2: |w, h| jpeg(Coding::Progressive, w, h, 1, (2, 2)), |w, h| jpeg(Coding::Progressive, w, h, 1, (2, 2));
        peak_memory_jpeg_progressive_3_components_1x1: |w, h| jpeg(Coding::Progressive, w, h, 3, (1, 1)), |w, h| jpeg(Coding::Progressive, w, h, 3, (1, 1));
        peak_memory_jpeg_progressive_3_components_2x1: |w, h| jpeg(Coding::Progressive, w, h, 3, (2, 1)), |w, h| jpeg(Coding::Progressive, w, h, 3, (2, 1));
        peak_memory_jpeg_progressive_3_components_2x2: |w, h| jpeg(Coding::Progressive, w, h, 3, (2, 2)), |w, h| jpeg(Coding::Progressive, w, h, 3, (2, 2));
        peak_memory_jpeg_progressive_4_components_1x1: |w, h| jpeg(Coding::Progressive, w, h, 4, (1, 1)), |w, h| jpeg(Coding::Progressive, w, h, 4, (1, 1));
        peak_memory_jpeg_progressive_4_components_2x1: |w, h| jpeg(Coding::Progressive, w, h, 4, (2, 1)), |w, h| jpeg(Coding::Progressive, w, h, 4, (2, 1));
        peak_memory_jpeg_progressive_4_components_2x2: |w, h| jpeg(Coding::Progressive, w, h, 4, (2, 2)), |w, h| jpeg(Coding::Progressive, w, h, 4, (2, 2));
        peak_memory_png_8_bit: |w, h| png(w, h, 2, 8, false, true), |w, h| png(w, h, 2, 8, false, false);
        peak_memory_png_16_bit: |w, h| png(w, h, 6, 16, false, true), |w, h| png(w, h, 6, 16, false, false);
        peak_memory_png_interlaced: |w, h| png(w, h, 2, 8, true, true), |w, h| png(w, h, 2, 8, true, false);
        peak_memory_gif: gif, gif_header;
        peak_memory_webp_lossy: |w, h| webp_lossy(w, h, 65536, None), |w, h| webp_lossy(w, h, 16, None);
        peak_memory_webp_lossless: |w, h| webp_lossless(w, h, false), |w, h| webp_lossless_header(w, h, false);
        peak_memory_webp_lossless_with_alpha: |w, h| webp_lossless(w, h, true), |w, h| webp_lossless_header(w, h, true);
        peak_memory_webp_lossy_with_alpha: |w, h| webp_lossy(w, h, 65536, Some(w as usize * h as usize)), |w, h| webp_lossy(w, h, 16, Some(0));
    }
}
