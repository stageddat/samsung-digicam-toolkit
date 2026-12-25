# Samsung Digicam Toolkit

A small, offline web app to fix the date, the yellow date stamp and the look of **Samsung digicam** photos, one by one or in batch.

It was born from a real problem: the camera's clock got reset, every photo for weeks came out dated two months in the future, and the wrong date was burned into the pictures as the yellow date stamp. This app fixes both the metadata and the stamp itself.

Everything runs in your browser. Photos never leave your computer.

**▶ Try it: [digicam.stageddat.dev](https://digicam.stageddat.dev/)**

![Walkthrough: load photos with a reset clock, set the real date and replace the stamp on all of them, apply a look to one, crop two, and download them all](docs/demo.gif)

![Before and after: the stamp says 01/01/2010 after a clock reset; fixed to the real date with a Punchy look](docs/before-after.jpg)

<sub>All pictures in this README are real ES70 shots, processed with the app itself. The dates shown are invented, and the photos were cropped so they don't show where they were taken.</sub>

> **Made largely with AI.** Most of the code was written with [Claude](https://claude.com/claude-code), guided by the owner and tested on their own photos. Keep a backup of your originals: downloads are new copies, but **Save straight into a folder** replaces files with the same name in the folder you pick.

## Cameras

| Camera | Also sold as | Status |
|---|---|---|
| Samsung ES70 | ES71, SL600, VLUU ES70, VLUU ES71 | Tested |
| Samsung ES65 | ES67, SL50, VLUU ES65, VLUU ES67 | Tested (stamps: date only, at 1024×768) |
| Other Samsung compacts of those years | | Not tested; they may use the same stamp |

Only replacing or removing an existing stamp depends on the camera. Fixing dates, adding a stamp, looks, red eye and cropping work on JPEGs from any camera.

Yours isn't listed? [Ask for it](https://github.com/stageddat/samsung-digicam-toolkit/issues/new?template=camera.yml).

## Showcase

**Replace or remove the burned-in stamp.** The old ink is rebuilt from the surrounding sky, and the new date is drawn with the camera's own digits, in the same place and size.

![Stamp close-up: the wrong stamp, the replaced one, and the stamp removed](docs/stamp-closeup.jpg)

**Any of the camera's formats**, date only or date and time, 12 or 24 hours.

![The same photo stamped as DD/MM/YYYY 12 h, YYYY/MM/DD 24 h and MM/DD/YYYY date only](docs/stamp-formats.jpg)

**One-click looks**, plus manual exposure, contrast, shadows, colour and noise controls.

![The same photo with each preset: None, Dark party rescue, Auto levels, Vintage, Punchy, Black & white](docs/presets.jpg)

**Rotate and crop without losing the stamp.** It can turn with the photo like the camera's own stamp, stay upright along the new bottom edge, and it keeps its size when the picture is cropped.

![A rotated photo with the stamp turned with it, the same photo with the stamp upright, and a square crop](docs/rotate-crop.jpg)

## Features

**This photo, some, or all**
- One switch, **Apply changes to**, decides where every change goes: the photo on screen, the selected ones, or all of them. Every photo keeps its own settings, so you can go one by one, change a few, and download everything together at the end.
- A change only touches the setting you move; the rest stays as it was on each photo. Settings that differ between the photos show as *Mixed*.
- Labels on each thumbnail tell what will be changed on it. **Undo** (`Ctrl+Z`) goes back step by step, and **Reset** takes every change off the photos in scope.

**Date & time (EXIF)**
- Shift dates by days / hours / minutes, or set the real date of one photo and move the others by the same amount.
- Date-only changes are lossless: the image data is copied byte for byte, only the date fields are rewritten.
- Dates are handled as wall-clock times, so no surprise one-hour shifts around daylight saving changes.

**Date stamp**
- Add, replace or remove the yellow camera date stamp.
- Uses the camera's own glyphs, extracted from real ES70 photos, so a new stamp looks like the original.
- Formats `DD/MM/YYYY`, `YYYY/MM/DD`, `MM/DD/YYYY`; date only or date + time; 12 h (AM/PM) or 24 h.
- Position like the camera, in any corner, or anywhere: drag the stamp on the photo. Any size, always kept inside the picture.
- On rotated photos the stamp can turn with the picture, as the camera's own stamp does, or stay upright along the new bottom.
- Removal rebuilds the background from the surrounding pixels (inpainting).

**Red eye**
- **Find red eyes**: finds the faces on a photo (also the small ones of a group shot) and fixes every red pupil. Or turn on **Find and fix red eyes automatically** for whole batches.
- **Fix by hand** (`E`): click a pupil the finder missed, or drag a circle around it; click a fixed eye to undo it.
- Rebuilds the pupil the way photo editors do, not with a flat black dot: the red is measured per eye, the pupil's own texture and its catchlight are kept, and the edge blends into the iris. Healthy eyes, including reddish-brown irises, are left alone.
- Pets: the green, yellow or white glow of animal eyes is repainted as a dark pupil, with a new catchlight (by hand).
- *Pupil size* and *Darken* sliders, like Lightroom's.

**Adjustments**
- Presets: *Dark party rescue* (lifts very dark flash-less shots), *Auto levels*, *Vintage*, *Punchy*, *Black & white*.
- Exposure, brightness, contrast, shadows, saturation, warmth, fade, edge-preserving noise reduction, tone curves.

**Output**
- Resize to the camera's sizes (12M, 5M, 3M, 1M), crop to 3:2, 16:9 or square, choose JPEG quality.
- Rotate with `R` / `Shift+R`.
- Download one photo, or the selection or all of them as a ZIP (or straight into a folder in Chromium-based browsers). Big batches are split into ZIP parts of about 400 MB so the browser doesn't run out of memory; photos with the same name from different folders are renamed instead of overwritten.
- The original EXIF block is kept, including Samsung's MakerNote, with updated date, dimensions and a regenerated embedded thumbnail.

**Viewer**
- Zoom like in Photoshop: `Ctrl` + wheel (or a trackpad pinch) zooms around the pointer, up to 1600 %; drag, `Space` + drag or the wheel to move around; `Ctrl +` / `Ctrl −` in steps, `Ctrl+0` to fit, `Ctrl+1` for real pixels (100 %), or double-click. From 200 % on the pixels are shown as they are.
- Before/after compare (hold the button or the `C` key, also while zoomed in), stamp close-up, keyboard navigation (arrows, space to select, `R` to rotate, `E` to fix red eyes by hand, `Delete` to take the photo, or the selected ones in **Selected**, off the list; the files are never deleted).
- Asks before reloading or closing the page while there are photos on it.
- Settings are remembered between visits; **Reset all settings** goes back to the defaults.
- Works offline: once the hosted page has been opened, it keeps working without a connection.

## Usage

Use the [hosted version](https://digicam.stageddat.dev/) (still 100% local: the page is static and processes photos in your browser), or run it from a clone. No build step, no server, no install.

```sh
git clone https://github.com/stageddat/samsung-digicam-toolkit.git
xdg-open samsung-digicam-toolkit/index.html   # or just open it in your browser
```

Step-by-step guides: [shift the dates of many photos](https://digicam.stageddat.dev/guides/shift-photo-dates.html) and [add a digicam date stamp](https://digicam.stageddat.dev/guides/digicam-date-stamp.html).

Then drop photos (or the whole `DCIM/xxxPHOTO` folder) onto the page, pick a photo, adjust the settings on the right and save. Changes go to all photos unless you pick **This photo** or **Selected** at the top of the panel (select with the checkbox, Ctrl+click or Shift+click). Then **Download all**, or only some.

Typical fix for a camera with a wrong clock:

1. Load the affected photos and leave **Apply changes to** on **All**.
2. **Date & time → Set the real date** and type when the photo on screen was really taken; the others move by the same amount.
3. **Date stamp → Replace existing stamp** (if the photos have the stamp).
4. **Download all**.

## How it works

- `js/exif.js`: a tiny JPEG/EXIF parser and writer. Instead of rebuilding metadata, it patches the original APP1 segment in place (dates are fixed-length strings), then transplants it into the newly encoded JPEG. That keeps camera-specific data intact. It also rebuilds the camera's file layout: an MPF index (APP2), Samsung's private APP15 block and a fresh 640×480 "screennail" appended after the main image. The camera's playback relies on that preview; without it, browsing edited photos on the camera becomes very slow.
- `js/stamp.js`: draws the stamp from the glyph bitmaps in `font.js`, scaled from the camera's 4000×3000 frame. Detection reads the date at the known position, comparing each character with the font: yellow ink inside, dark outline around. So roof tiles, grass or food in that corner are not taken for a stamp. Removal masks the whole stamp, then fills it outside-in from real background pixels (a simplified Telea inpaint), so neighbouring letters don't bleed into the fill.
- `js/adjust.js`: tone adjustments via a lookup table (monotone cubic curves, levels, gamma, contrast, fade), plus saturation, warmth and a cheap bilateral-style denoiser.
- `font.js`: the stamp font: per-glyph advance widths plus bit-packed fill and outline masks. It was built with `tools/build_font.py`, which averages every occurrence of each character across real stamped photos (using their EXIF date to know which character is where) and drops pieces of neighbouring glyphs.
- `js/redeye.js`: the red-eye fix. For each eye it scores how red each pixel is (red against green and blue, with the orange hue of skin and brown irises turned down), picks a threshold for that eye only (Otsu), grows the pupil from its centre with two thresholds, fills the catchlight hole and keeps it round. A pupil whose middle isn't red (a reddish-brown iris around a black pupil) is rejected. The pupil is then rebuilt from its green and blue channels (where the real texture is) and darkened, with a feathered edge; glowing pet eyes are repainted with a gradient, some of the original texture and a new catchlight.
- `js/eyes.js`: finds the eyes with MediaPipe's face landmarker, whose 478 points include the outline of each iris. The photo is searched whole and then in overlapping tiles, so that the small faces of a group photo are found too; only eyes with a red pupil are fixed.
- `js/app.js`: the UI and the pipeline: fix red eyes, remove the old stamp, crop, adjust, draw the new stamp, rotate. The slow part is cached, so dragging the stamp only redraws the stamp.
- `sw.js`: a service worker for offline use. It caches only the app's own files (never photos), fetching fresh copies whenever there is a connection.
- `vendor/jszip.min.js`: [JSZip](https://stuartk.com/jszip) 3.10.1 for ZIP export.
- `vendor/mediapipe/`: [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) 1.4.0 and its face landmarker model (about 18 MB). It is only downloaded the first time red eyes are looked for, then kept for offline use.

### Tests

```sh
npm test                                     # or: node --test tests/*.test.mjs
ES70_SAMPLES=/path/to/DCIM npm test          # also checks real photos (read-only)
```

They cover the EXIF writer (lossless date rewrite, MPF offsets, thumbnail, screennail) on a synthetic camera-like file, the stamp geometry (always inside the picture at every size, position, orientation and crop) and the red-eye fix on synthetic eyes (red gone, catchlight and iris kept, healthy and reddish-brown eyes untouched, pet eyes repainted). No dependencies, just Node 18+.

End-to-end tests drive the real page in a headless Chromium with [Playwright](https://playwright.dev): load a photo, set the date, add and remove the stamp, rotate, save one photo and a ZIP, find and fix red eyes (automatically and by hand), give photos different settings and undo them, then check the saved files. They use a synthetic test picture and a public-domain red-eye photo from Wikimedia Commons, and need Python 3 for the local server.

```sh
npm ci && npx playwright install chromium    # once
npm run test:e2e
```

Both suites run on every push and pull request via GitHub Actions. The site on GitHub Pages is deployed from `main` only after both have passed. A new push cancels the runs of older versions, and only the latest version of `main` is ever published.

### Rebuilding the font

You only need this to support another camera or a different stamp:

```sh
pip install numpy opencv-python-headless   # and have exiv2 installed
python tools/build_font.py /path/to/original/stamped/photos font.json
```

Then wrap the JSON as `window.STAMP_FONT = {...};` in `font.js`. The script assumes the ES70 layout at 4000×3000; adjust the constants at the top for other cameras.

## Limitations

- Stamp geometry was measured on 12M (4000×3000) photos. At other sizes it is scaled proportionally, which may be a few pixels off from where the camera would put it.
- Stamp removal looks great on plain backgrounds (walls, sky, darkness) and shows a soft patch on faces or detailed textures.
- Red eye: faces smaller than about 2–3 % of the photo's width are not found automatically (fix those by hand), and pets' eyes are only fixed by hand (the face finder is made for people).
- JPEG photos only; the camera's `.AVI` videos are not supported.
- Large batches are processed one by one in the browser; 12M photos take a moment each (about 2 s with heavy adjustments).

## Privacy

There is no network access at runtime: no analytics, no uploads, no external requests. Open the browser's network tab and check for yourself.

This is also enforced: the page's Content Security Policy only lets it load its own files and blocks any request to another site, so even a bug could not send a photo anywhere. The red-eye face finder runs inside the page too; the policy's only extra (`'wasm-unsafe-eval'`) lets the page compile its own WebAssembly file, nothing more.

## License

Not affiliated with or endorsed by Samsung. The names are only used to say which cameras it works with.

[GNU AGPL-3.0](LICENSE). You can use, study, change and share it; if you distribute it or run a modified version as a service, you must publish your source under the same license.

Bundled, in `vendor/`: [JSZip](https://github.com/Stuk/jszip) 3.10.1 (MIT or GPLv3) and [MediaPipe](https://github.com/google-ai-edge/mediapipe) Tasks Vision 1.4.0 with its face landmarker model (Apache-2.0, see `vendor/mediapipe/LICENSE` and `NOTICE`).

A note on AI-written code: copyright in purely machine-generated material is legally unsettled (in some jurisdictions it may not be protectable at all). The license covers whatever parts of this project are protectable, including the human direction, selection and testing that went into it.
