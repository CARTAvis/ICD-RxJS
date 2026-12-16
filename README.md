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
python scientific_reference/cube_histogram.py --check \
  /path/to/set_QA/supermosaic.10.fits src/test/fixtures/supermosaic-cube-histogram.json
for product in cursor-profiles moment-maps small-moment-map pv-diagram wide-pv-diagram vertical-pv region-statistics saved-crop; do
  python scientific_reference/image_products.py --check "$product" /path/to/set_QA src/test/fixtures
done
```

Use `--write` to regenerate a fixture after an intentional reference or input change. To manually verify an exported FITS file from CARTA's save directory (not run in CI), add `--saved-file /path/to/output.fits` to `--check` for `saved-crop`, `small-moment-map`, `pv-diagram`, `wide-pv-diagram`, or `vertical-pv`.

### Tolerances and conventions

- **Generated image tiles (`assertReferencePixel`, `assertDispersionVariance`):** uncompressed float32 tiles compare NaN masks exactly and allow `2e-6` relative or `1e-7` absolute error. `INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD` is checked in variance (`σ²`) against `max(1e-6, 4 * 2^-23 * (v_mean^2 + σ^2))` (km/s)², derived from casacore's float32 `v_mean^2` rounding (`MomentCalcBase.tcc:663-676`). Single-channel weighted dispersion pixels are skipped for `CARTAvis/carta-backend#1740`. The median coordinate uses positive-only cumulative search matching uninterpolated casacore on positive intensities.
- **PV apertures:** a width-3 diagonal cut produces a 3×3 square box regardless of orientation, so width 5 (`along = 3`, `across = 5`) is included to distinguish across-cut from along-cut averaging; width-5 diagonal and width-3 vertical pixel comparisons are skipped for `CARTAvis/carta-backend#1750`.
- **Region statistics:** counts and extrema compare exactly; derived statistics allow `1e-10` relative or `1e-14` absolute error.

See the Sphinx test docs under `docs/source/` (`per_cube_histogram.rst`, `cursor_profiles.rst`, `moments_generator.rst`, `pv_generator.rst`, `region_statistics.rst`, `save_image.rst`) for per-test message flows and checked fields.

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
