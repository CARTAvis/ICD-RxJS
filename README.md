# ICD-RxJS

Protocol-level integration tests for the [CARTA](https://cartavis.org/) backend, driven through the protobuf/WebSocket interface via RxJS (adapted from `carta-frontend/src/services/BackendService.ts`).

## Prerequisites

- [Node.js](https://nodejs.org/) 24 or later (with npm). `.nvmrc` names the version CI uses.
- A running **carta-backend** instance (local or remote)
- [Test images](#test-images) for the test stage you want to run

## Build

Initialize submodules and install dependencies:

```shell
git submodule update --init --recursive
npm install
```

Then build the protobuf bindings (JavaScript + TypeScript definitions):

```shell
cd protobuf
./build_proto.sh
```

The script compiles the `.proto` files and symlinks the output to `node_modules/carta-protobuf`.

## Configuration

Edit `src/test/config.json` before running tests.

- **Local testing** — point to your local backend instance:
  ```json
  { "serverURL": "ws://127.0.0.1:3002" }
  ```
- **Remote testing** — point to a deployed server (for example):
  ```json
  { "serverURL": "wss://carta.asiaa.sinica.edu.tw/socketdev" }
  ```

## Running tests

Run one test file at a time to avoid concurrency and I/O issues:

```shell
npm test src/test/ACCESS_WEBSOCKET.test.ts
npm test src/test/ACCESS_CARTA_DEFAULT.test.ts
```

To check FITS beam table support:

```shell
npm test src/test/OPENFILE_FITS_BEAMTABLE.test.ts
```

To compare tile values, spatial profiles, contours and cube histograms across FITS, CASA and HDF5, put `M17_SWex.fits`, `M17_SWex.image` and `M17_SWex.hdf5` in the configured QA directory and run

```shell
npm test src/test/IMAGE_FORMATS.test.ts
```

If a test fails, check the parameters in `config.json` — in particular, the server URL and timeout values (`timeout.readfile`, `timeout.openfile`) — to ensure they match your environment.

## Linting

`npm run lint` checks the code with [Rslint](https://rslint.rs), whose rules are in `rslint.config.mts`, and checks its formatting with Prettier. It needs the ICD messages built (see Build). Every pull request runs it.

## GitHub Actions

The All Stages, ICD tests on ICD-RxJS repo, and Single Stage workflows accept `all` or platform names from `.github/icd_platforms.json` separated by spaces or commas. Each platform runs one dispatch at a time because its jobs share a runner workspace. GitHub queues up to 100 pending runs per platform and cancels new arrivals once that queue is full.

To call the reusable ICD workflow from another repository, set both the workflow reference (for example, `CARTAvis/ICD-RxJS/.github/workflows/icd_run.yml@dev`) and the `icd_rxjs_ref` input to the same ref. The input defaults to empty: runs started in ICD-RxJS use their current branch, and calls from another repository use ICD-RxJS's default branch.

Add each new `src/test/*.test.ts` path to one file under `ICD_test_stages/`. Pull requests and dispatched test runs check for missing, duplicate and stale entries. Run `bash .github/scripts/check_icd_stages.sh` to check locally. Use `imageFormats` from `CommonHelpers.ts` for shared fixtures. Keep format-specific checks such as FITS extensions and CASA beam tables in their own cases.

## Test images

Download the test images from:
<https://carta.asiaa.sinica.edu.tw/images/>

Each test stage lists the required images, packed into `.tgz` archives. Use the **Download all files** link or copy the **wget** command from the page.

## Scientific reference values

The scientific ICD assertions use committed references calculated from the QA images with Astropy and NumPy. Rstest uses the JSON fixtures under `src/test/fixtures/` directly. On pull requests, the lint workflow runs the Python unit tests; full fixture recalculation against the QA images runs on the first selected Linux runner when you dispatch the **Scientific references** stages in GitHub Actions (so dispatch those stages whenever you edit fixtures or generator scripts).

Fixture verification allows up to `1e-14` relative rounding differences in derived floating-point values, with an absolute floor of `2e-12` for 12-decimal rounded tiles, `1e-15` for unrounded statistics, and `1e-10` arcsec for PV `offsetsArcsec`. Input metadata, counts, raw pixels, and NaN masks compare exactly.

Using Python 3.13 and the QA images, run:

```shell
python3.13 -m venv /tmp/icd-reference-venv
source /tmp/icd-reference-venv/bin/activate
python -m pip install -r scientific_reference/requirements.txt
python -m unittest discover -s scientific_reference
python scientific_reference/contours.py --check src/test/fixtures
python scientific_reference/exports.py --check src/test/fixtures
python scientific_reference/cube_histogram.py --check \
  /path/to/set_QA/supermosaic.10.fits src/test/fixtures/supermosaic-cube-histogram.json
for product in cursor-profiles moment-maps small-moment-map pv-diagram wide-pv-diagram vertical-pv region-statistics region-profiles saved-crop; do
  python scientific_reference/image_products.py --check "$product" /path/to/set_QA src/test/fixtures
done
python scientific_reference/image_fitting.py --check src/test/fixtures
python scientific_reference/matching.py --check /path/to/set_QA src/test/fixtures
python scientific_reference/polarization.py --check /path/to/set_QA src/test/fixtures
python scientific_reference/request_cases.py --check src/test/fixtures
python scientific_reference/spatial_raster.py --check src/test/fixtures
```

Use `--write` to regenerate a fixture after an intentional reference or input change. To manually verify an exported FITS file from CARTA's save directory (not run in CI), add `--saved-file /path/to/output.fits` to `--check` for `saved-crop`, `small-moment-map`, `pv-diagram`, `wide-pv-diagram`, or `vertical-pv`. `IMAGE_FITTING_REFERENCE` and `VECTOR_OVERLAY_REFERENCE` stage `src/test/fixtures/fitting-*.fits` and `src/test/fixtures/polarization.fits` into `path.save` automatically via `openFixtureImage` when `CARTA_IMAGES_DIR`, an absolute `$BASE`, or `/images` is writable (and CI copies them via `scripts/prepare_save_folder.sh`); otherwise copy them into `path.save` manually.

### Tolerances and conventions

- **Generated image tiles (`assertReferencePixel`, `assertDispersionVariance`):** uncompressed float32 tiles compare NaN masks exactly and allow `2e-6` relative or `1e-7` absolute error. `INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD` is checked in variance (`σ²`) against `max(1e-6, 4 * 2^-23 * (v_mean^2 + σ^2))` (km/s)², derived from casacore's float32 `v_mean^2` rounding (`MomentCalcBase.tcc:663-676`). Single-channel weighted dispersion pixels are skipped for `CARTAvis/carta-backend#1740`. The median coordinate uses positive-only cumulative search matching uninterpolated casacore on positive intensities.
- **PV apertures:** a width-3 diagonal cut produces a 3×3 square box regardless of orientation, so width 5 (`along = 3`, `across = 5`) is included to distinguish across-cut from along-cut averaging; width-5 diagonal and width-3 vertical pixel comparisons are skipped for `CARTAvis/carta-backend#1750`.
- **Region statistics, profiles, and histograms:** counts and extrema compare exactly; derived statistics allow `1e-10` relative or `1e-14` absolute error (HDF5 `RMS` and `SumSq` compare against `RMSFloat64` / `SumSqFloat64` at `1e-10` because HDF5 accumulates squares in float64 rather than float32). On empty channels/regions (including a rectangle crossing M17_SWex's channel-dependent NaN edge that is valid only in channel 0), FITS and CASA currently return `NaN` for `NumPixels` whereas HDF5 returns `0`; FITS and CASA accept `0` or `NaN`. Fixed-bounds histograms compute `binWidth` and `firstBinCenter` in float64 before float32 cast (`Histogram.cc:19-22`), with the ellipse case exercising outlier exclusion. Automatic region histogram bin counts use the `LCRegion` bounding box (`2*floor(r_max)+1` square for rotated ellipses, mask extent for rectangles and polygons). `region_mask` supports non-degenerate convex polygons only and does not model casacore's `LCPolygon::fillMask` negative-crossing truncation at `x < 0` or `y < 0`.
- **Gaussian image fitting:** three 32 × 32 images (`single`, `blend`, `zero-background`, seeds 138, 139 and 140, white noise `σ = 0.01`, 4 masked pixels; background 1.5 Jy/beam, or 0 in `zero-background`, which the fit starts from the frontend's default offset of 0). SciPy's fit matches injected truth within `3σ` (`truthErrors` from the white-noise Jacobian covariance). `ImageFitter::FuncF` computes residuals in float32 with a forward-difference Jacobian (`CARTAvis/carta-backend#1751`), so GSL stops early at a point that depends strongly on the start values: ~2σ (`0.004` Jy/beam) from truth on `single` and ~8σ (`0.020` Jy/beam) on `blend`, and moving every start value by a relative `1e-12` takes `blend` past 3 Condon errors in about 2 fits of 5. Active checks on every image require convergence (`message === ''`, no max-iterations log), Condon (1997) component uncertainties (`errors`, the backend's formula from `ImageFitter.cc:314-341`) within 5% as a regression check, a finite, non-negative background uncertainty, and every model and residual pixel reconstructing the returned Gaussians and the input within `1e-6`. On `single` and `zero-background` the parameters, the flux and the background must also lie within `3` Condon standard errors (~9–10 white-noise `σ`) of the truth and of SciPy, and sampled model/residual pixels within `0.03` Jy/beam of SciPy's; these are skipped for `blend` under `#1751`. The background uncertainty must lie within `[0.1, 5]×` SciPy's `offsetError`, except on `zero-background`, where it ranges from 0.08 to 22× and the band is skipped under `#1751`. A fixed-parameter case on `single` holds the center and the background (`fixedParams`), checks they come back unchanged with zero uncertainty, and checks the free amplitude, FWHMs, PA and the flux within `3` Condon errors of the truth with non-zero uncertainties. Tighter white-noise/SciPy checks (`3σ` / `0.1σ` / `1e-3`) and the 5% background-covariance check are skipped under `#1751` (`truthErrors` / `offsetTruthError` provide the independent SciPy covariance check). Fixture verification allows `1e-8` relative or `1e-10` absolute error.
- **Spatial WCS matching and spectral sums (`MATCH_WCS_REFERENCE`, `MATCH_SPECTRAL`):** `match-source.fits` and `match-target.fits` are synthetic 16 × 16 grids staged automatically from `src/test/fixtures/` via `openFixtureImage`. Target pixel centers are projected back into the source rectangle with a `1e-7` px edge tolerance, and `rectangle()` raises if any pixel center outside the rectangle falls within `4e-3` px of it (casacore `LCPolygon`'s `near()` band, for pixel coordinates up to 400). `MATCH_WCS_REFERENCE` checks point/rectangle WCS matching and verifies `START_ANIMATION` `matchedFrames` rounding, clamping (including `< -0.5` -> `0`), `NaN` skipping, and short-list handling against target region means. `MATCH_SPECTRAL` checks matched `NumPixels` counts and compares all channel `Sum` values against Astropy projections on the HD163296 CO/13CO/C18O cubes (`max(1e-7, 1e-10 * |expected|)` relative tolerance, with `null` -> `NaN` for all-NaN channels), plus spectral header parity between the FITS CO cube and its CASA/HDF5 copy.
- **Spatial profiles and raster tiles (`CURSOR_SPATIAL_REFERENCE`, `RASTER_TILE_REFERENCE`):** `spatial-raster.fits` (517 × 19 synthetic gradient) and `spatial-raster-tall.fits` (19 × 260 synthetic gradient for `y = 0, 1` and partial bottom tiles) are staged automatically via `openFixtureImage`. `CURSOR_SPATIAL_REFERENCE` tests full, finite edge, partial-slice (`mip = 1` non-zero `start`/`end`), and decimated cursor profiles (`2*mip` min/max blocks), plus line/polyline spatial profiles (checking `setRegion`/header/length on all cuts, with pixel checks on the 6 cuts affected by `CARTAvis/carta-backend#1750` including oblique width 1 isolated into `test.skip`). `RASTER_TILE_REFERENCE` checks uncompressed and ZFP-compressed downsampled tiles across computed mip layers (`4, 2, 1` on `517 × 19`; `2, 1` on `19 × 260`). Uncompressed tiles compare float32 values and NaN masks exactly; ZFP tiles request precision 20 (`carta-backend` may raise `compressionQuality` above 20 when the compression ratio is high, logged at test teardown, within `0.01 K` absolute tolerance) and compile `scientific_reference/decode_zfp.c` with `cc` using `ZFP_PREFIX` or `pkg-config --cflags --libs zfp` (failing with `"ZFP decoder unavailable"` if `libzfp` is missing).
- **Polarization spectra and vector overlays:** NaN masks compare exactly, angles modulo 180° within `2e-5`°, and other values within `1e-10` absolute plus `2e-6` relative error. The `I` gate is enabled for `fractional` or when thresholding on `I`; otherwise PA is masked by the (possibly fractional/thresholded) linear polarization intensity. Partial-block averaging with finite pixels is covered by `mip=3` and `mip=4` (1-pixel-wide SSE right-edge block) on the synthetic 5 × 4 plane (`partialBlocks`, `partialBlocksMip4`), and synthetic spectral profiles use an asymmetric 3 × 2 rectangle (`x = 0..2, y = 0..1`). Zero intensity with non-zero polarization produces `±inf` in the backend and is disallowed in JSON fixtures.

See the Sphinx test docs under `docs/source/` (`contour.rst`, `per_cube_histogram.rst`, `cursor_profiles.rst`, `moments_generator.rst`, `pv_generator.rst`, `region_statistics.rst`, `region_data.rst`, `region_spectral_profiles.rst`, `save_image.rst`, `image_fitting.rst`, `match_wcs_reference.rst`, `match_spectral.rst`, `vector_overlay.rst`, `multi_spectral_profile.rst`, `tile_data_request.rst`) for per-test message flows and checked fields.

### Complete moment maps, PV cuts and previews

`scientific_reference/moment_pv_products.py` calculates every pixel of small products from
`HD163296_CO_2_1.fits` and `HD163296_13CO_2-1.fits`. Check or regenerate its fixtures with

```shell
for product in moment-products pv-cuts pv-previews; do
  python scientific_reference/moment_pv_products.py --check "$product" /path/to/set_QA src/test/fixtures
done
```

A failing ICD check reports how many pixels differ and the coordinates of the first ten.

- `MOMENTS_GENERATOR_REFERENCE` compares `BUNIT` and every pixel of all 13 moment maps of a 17 × 13 region, channels
  73–114, with the intensity range 0.1–0.15 Jy/beam included and excluded, plus a shifted `restFreq` check (`RESTFRQ + 1 MHz`) on `average`, `integrated`, and `weighted_coord`. The region has
  empty, single-channel and two-channel spectra, and both bounds clip pixels (NaN pixel handling and finite averaging are verified via unit tests and `PV_GENERATOR_NaN`, as this QA region has no NaNs). Both masks keep
  pixels equal to a bound, as casacore compares float32 values. The median coordinate matches
  casacore's running sum (which adds each value to the absolute sum before it, making negative exclude-mask spectra non-monotonic; tracked in `CARTAvis/carta-backend#1740`) and integer-channel index. The weighted dispersion takes the absolute weighted variance, is
  masked when zero, and is checked in variance (`σ²`) via `assertDispersionVariance`.
- `PV_GENERATOR_REFERENCE` compares a 52.85° cut with widths 1 to 4, a horizontal cut with
  width 2, a polyline, the 52.85° cut applied to the same-grid 13CO cube through the region on the CO
  cube, and previews rebinned by 1 × 1, 2 × 3, 3 × 2, and 2 × 4 in xy and channels. It also checks
  every offset or polyline distance, every frequency and the radio velocities of each header.
  Each PV value is the mean of the finite pixels whose centers lie in a box. The width spans
  the direction across the cut. Along the cut, a box is one pixel long on an axis-aligned cut
  and three pixels long otherwise. An axis-aligned box includes pixel centers on its edges.
  For a rotated box, the generator refuses a pixel center within 0.001 pixels of an edge, whose
  selection would depend on float32 rounding. It also refuses a box where casacore's polygon fill
  would select a pixel outside the box, which happens when crossings left of the box's first
  column are truncated toward zero.
- A polyline places one box per pixel from its first point and skips a box that repeats a
  vertex. Its header offset increment comes from its last segment (`LineBoxRegions::CheckLinearOffsets`).
  A preview averages the finite pixels of each xy block, including partial blocks at the edges,
  then averages complete groups of channels and leaves any trailing partial channel group as an
  all-NaN row (`PvPreviewCube`), while one NaN plane makes its group NaN. The cut moves into the
  preview grid by subtracting the preview region's corner and dividing by the xy factor. The
  preview WCS gives each rebinned pixel the center of its block, so a preview rebinned in xy
  samples (factor − 1) / 2 source pixels away from the drawn cut. The reference copies this
  backend bug, `CARTAvis/carta-backend#1754`: the 2 × 3, 3 × 2 and 2 × 4 previews fail when it is
  fixed, and `pv-previews` needs regenerating then.
- Known backend bugs isolate only the affected pixel comparisons into `test.skip` while keeping all
  passing shapes, WCS checks, and unaffected pixels active: `CARTAvis/carta-backend#1740` (the
  include-mask weighted dispersion is finite at single-channel pixels) and
  `CARTAvis/carta-backend#1750` (the averaging width runs along the cut, so widths 1, 2, and 4 on
  the angled cut and width 2 on the horizontal cut differ).
- Some passing checks copy a backend bug on purpose, and fail when it is fixed: the `median_coord`
  maps (`CARTAvis/carta-backend#1740`, casacore's running sum and integer-channel index) and the
  previews rebinned in xy (`CARTAvis/carta-backend#1754`). Regenerate the fixture with the fix.

### Synthetic contour references

The contour stage uses five committed FITS images (`contour-ramp.fits`, `contour-masked.fits`, `contour-ramp-vertical.fits`, `contour-ramp-reversed.fits` at 20 × 16, and `contour-peak.fits` at 21 × 17), staged automatically via `openFixtureImage`:

```shell
npm test src/test/CONTOUR_REFERENCE.test.ts
```

Run `python scientific_reference/contours.py --write src/test/fixtures` to regenerate the images and JSON. The checker reads the FITS pixels with Astropy, verifies them against the analytic images, and recomputes crossings with NumPy. Pixel centers start at `(0.5, 0.5)`. A NaN band divides `masked` into two open paths that follow the finite edges of the mask, both before and after separable NaN-renormalizing `GaussianBlur` 3 and partial-block `BlockAverage` 2; tracing NaNs as `-FLT_MAX` along mask edges documents current backend behavior rather than an analytic contour. The odd-sized `peak` produces single simple closed loops at levels `(13.25, 32.35, 65)` (chosen to avoid exact grid ties) under `NoSmoothing`, `GaussianBlur` 3, and `BlockAverage` 2, 3, and 4 (covering incomplete edge blocks and vector block paths), with `peak_paths()` rejecting NaNs, exact grid ties, and disconnected/non-simple loops. `contour-ramp` (`3x + 2`, rising with x) starts its path on the top edge and the path of `masked` below its NaN band (rows 9–15) starts on the right edge; `contour-ramp-vertical.fits` (`3(15 - y) + 2`, falling with y) starts its path on the left edge; `contour-ramp-reversed.fits` (`3(19 - x) + 2`, falling with x) starts on the bottom edge and is isolated in `test.skip` until `CARTAvis/carta-backend#1753` (`Contouring.cc:54-56`, mirrored first vertex) is fixed.

Paths may arrive in any order or direction, and loops may start at any vertex. Adjacent vertices must stay connected. Allow `1e-5` pixel for float32 arithmetic and at most half a grid step more for compressed coordinates at `1/4` or `1/8` pixel spacing. Builds with contour compression disabled use the float32 bound.

### Synthetic region and saved-image references

The region manipulation and save image stages use three committed FITS images, `export-ref-cube.fits`, `export-ref-gal.fits` and `export-ref-skew.fits`. `openFixtureImage` copies them into `path.save` when `CARTA_IMAGES_DIR`, an absolute `$BASE` or `/images` is writable, and CI copies them with `scripts/prepare_save_folder.sh`:

```shell
CARTA_IMAGES_DIR=/path/to/backend/root npm test src/test/REGION_EXPORT_REFERENCE.test.ts src/test/SAVE_IMAGE_EXPORT_REFERENCE.test.ts
```

Run `python scientific_reference/exports.py --write src/test/fixtures` to regenerate the images and `exports.json`.

- **World regions:** Astropy projects the region centre and a point on its rotated axis into the sky on an ICRS TAN cube with a 30° PC rotation and on a Galactic SIN image. Angles compare modulo 180° within 0.001° for local projection curvature, and DS9 ellipse angles add 90° because DS9 measures them from the x axis. Sizes allow one unit in the last printed place. On the rotated cube every export prints the pixel angle (23°, or 113° for the DS9 ellipse) under `CARTAvis/carta-backend#1752`: a test pins these values and the Astropy angle tests are skipped until the fix. Each export is also imported back and must return the drawn centre, size and rotation, which a fix of #1752 must keep, since the importers read the world angle as the pixel rotation.
- **Saved crops:** the rectangle's centre and size give the pixel crop. The cases cover Q and U, Q alone, a single U plane, one channel with Q and U, a Stokes stride (I and U) and `keepDegenerate: true`. The reopened FITS images compare with NumPy slices in every pixel, the mask, the beam of every output plane, the axis order, and the frequencies and Stokes codes of the retained axes; dropped axes leave no coordinate. A channel stride is saved as the whole channel range today (`Frame::ValidateChannelStokes` reads only the Stokes stride, and the frontend always sends a channel stride of 1); the test pins this and skips the strided expectation.
- **Flux density:** for Jy/beam data, multiply the finite pixel sum by the projected pixel area `|det CD|` and divide by the Gaussian beam area `π × BMAJ × BMIN / (4 ln 2)`, in square arcseconds. CARTA takes the pixel area from casacore's increments, `|CDELT1 CDELT2|` times the lengths of the two PC rows, which is the same for the rotated cube. `export-ref-skew.fits` has sheared pixels (`PC = [[1.2, 0.3], [0.1, 0.9]]`), where CARTA's area is 6.7% larger: a test pins CARTA's value and the `|det CD|` test is skipped.

### Synthetic images for unusual requests

`request-*.fits` and `request-info-*.fits.gz` are small images for requests with unusual input, such as an image matched to another, a file that is cut off, or cards that are hard to parse. Their pixels follow a formula, given in `scientific_reference/request_cases.py`, which the tests repeat, so there is no JSON reference. `RequestCaseHelpers.ts` holds the steps these tests share. Run `python scientific_reference/request_cases.py --write src/test/fixtures` to regenerate the images.

## Documentation

The test documentation is built with [Sphinx](https://www.sphinx-doc.org/) using the Read the Docs theme. A hosted copy is available at <https://carta.asiaa.sinica.edu.tw/icd-test-docs/index.html>.

### Setup (one-time)

Install Sphinx and extensions via conda:

```shell
conda create -n py312 python=3.12
conda activate py312
conda install sphinx sphinx-rtd-theme plantuml sphinxcontrib-plantuml
```

[PlantUML](https://plantuml.com/) must also be installed and available on your `PATH` for diagram rendering.

### Build

```shell
cd docs
make clean && make html
```

Open the generated HTML:

```shell
open docs/build/html/index.html      # macOS
xdg-open docs/build/html/index.html  # Linux
```

## Design documents

The original design documents for all tests are available on [Google Drive](https://drive.google.com/drive/folders/1SxE1qw_6UlleKBkoXZRmpv4-LYWwU97Y?usp=sharing) (access permission may be required).
