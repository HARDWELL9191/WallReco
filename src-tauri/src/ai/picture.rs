//! From a preview picture to what the model takes, and how dark it really is.

use image::imageops::FilterType;

pub const SIDE: u32 = 224;
const MEAN: [f32; 3] = [0.481_454_66, 0.457_827_5, 0.408_210_73];
const STD: [f32; 3] = [0.268_629_54, 0.261_302_58, 0.275_777_11];

pub struct Picture {
    /// 3 x 224 x 224, as the model was trained.
    pub pixels: Vec<f32>,
    /// Share of the picture that's black or as good as (an OLED's pixels are off or nearly).
    pub black: f32,
    /// Share that's plain white (a white background is mostly this; pink, sky or skin aren't).
    pub white: f32,
    /// Average brightness, 0 to 255.
    pub light: f32,
}

pub fn read(bytes: &[u8]) -> Result<Picture, String> {
    let rgb = image::load_from_memory(bytes).map_err(|e| format!("preview: {e}"))?.to_rgb8();
    let (mut black, mut white, mut light) = (0u32, 0u32, 0f64);
    for p in rgb.pixels() {
        let l = 0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64;
        black += (l < 20.0) as u32;
        white += p.0.iter().all(|c| *c >= 235) as u32;
        light += l;
    }
    let n = (rgb.width() * rgb.height()).max(1);
    let small = image::imageops::resize(&rgb, SIDE, SIDE, FilterType::CatmullRom);
    let size = (SIDE * SIDE) as usize;
    let mut pixels = vec![0f32; 3 * size];
    for (i, p) in small.pixels().enumerate() {
        for c in 0..3 {
            pixels[c * size + i] = (p[c] as f32 / 255.0 - MEAN[c]) / STD[c];
        }
    }
    Ok(Picture { pixels, black: black as f32 / n as f32, white: white as f32 / n as f32, light: (light / n as f64) as f32 })
}

#[cfg(test)]
mod tests {
    fn png(color: [u8; 3]) -> Vec<u8> {
        let mut out = std::io::Cursor::new(vec![]);
        image::RgbImage::from_pixel(30, 20, image::Rgb(color)).write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn dark_and_bright() {
        let b = super::read(&png([4, 4, 6])).unwrap();
        assert!(b.black > 0.99 && b.white == 0.0 && b.light < 10.0 && b.pixels.len() == 3 * 224 * 224);
        let w = super::read(&png([255, 255, 255])).unwrap();
        assert!(w.black == 0.0 && w.white == 1.0 && w.light > 250.0);
        let p = super::read(&png([250, 180, 200])).unwrap();
        assert!(p.white == 0.0 && p.light > 150.0);
        assert!(super::read(b"not a picture").is_err());
    }
}
