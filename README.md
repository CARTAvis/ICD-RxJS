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

The scientific ICD assertions use committed references calculated from the QA images with
Astropy and NumPy. Rstest uses the JSON fixtures directly.
The first selected Linux platform uses uv to provision Python 3.13 and recalculates the
references once per run. Select **Scientific references** in the grouped ICD workflow to
run the six relevant stages. Fixture verification
allows up to 1e-14 relative or 2e-12 absolute rounding differences in derived floating-point
values. PV offsets allow 1e-10 arcsec absolute error for cross-platform differences in
sky separation. Input metadata, counts, raw pixels, and NaN masks compare exactly.

Using Python 3.13 and the existing QA image, run:

```shell
python3.13 -m venv /tmp/icd-reference-venv
source /tmp/icd-reference-venv/bin/activate
python -m pip install -r scientific_reference/requirements.txt
python -m unittest discover -s scientific_reference
python scientific_reference/cube_histogram.py --check \
  /path/to/set_QA/supermosaic.10.fits src/test/fixtures/supermosaic-cube-histogram.json
```

Use `--write` to regenerate the fixture after an intentional reference or input change. The
fixture records the image checksum and selection. The calculation uses all channels of HDU 0
at Stokes index 0, discards nonfinite pixels, and takes the finite minimum and maximum as the
automatic bounds. The bin count is the integer square root of the spatial pixel count, with a
minimum of two. The bin width is calculated in double precision, then rounded to float32. The float32 bin calculation assigns interior edges to the bin on their right
and includes the maximum in the last bin. Mean and sample standard deviation use float64
accumulation and are stored to ten decimal places. Rstest compares the bin counts exactly and
uses the test's existing four-decimal-place absolute comparison for the floating-point fields.

For the other references, run:

```shell
for product in cursor-profiles moment-maps small-moment-map pv-diagram wide-pv-diagram vertical-pv region-statistics saved-crop; do
  python scientific_reference/image_products.py --check "$product" /path/to/set_QA src/test/fixtures
done
```

- The cursor reference uses both full spectra from `M17_SWex.fits`, with null representing NaN
  in JSON. The ICD test compares the original float32 samples exactly.
- The moment reference uses the FITS spectral WCS and radio Doppler velocities in km/s.
  It checks seven pixels in each of the 13 moment maps (including empty and single-channel spectra),
  plus all channels of the input rectangle's sum profile. The moments use the request's
  inclusive channel range and intensity mask. The median coordinate deliberately matches
  casacore’s uninterpolated result, the first channel to reach half the included intensity.
  A nonpositive weighted variance gives a masked dispersion. Empty channels have a NaN sum.
  The 13 × 13 integrated maps check every pixel
  with the intensity range included, excluded, and ignored. The region sum uses all
  channels and finite pixels.
  For each mask, the test compares CARTA's exported FK5 coordinates at all four corners
  and the center with Astropy positions in the source cube. It also checks the shifted
  reference pixel, projection, scale, units, and retained single-channel spectral WCS.
- The PV reference checks every pixel of a one-pixel-wide horizontal cut. Rows increase in
  source channel order, and columns run from the second control point to the first.
  A three-pixel-wide diagonal cut also checks the aperture averages with the output axes reversed.
  Vertical cuts one and three pixels wide through the M17 mask check all 25 channels for FITS,
  CASA, and HDF5 inputs. Each wide aperture averages finite pixels across the cut.
  The tests check every offset and frequency from the ICD headers and compare CARTA's
  computed radio velocity endpoints with Astropy at the displayed precision.
  The angular step uses the sky separation of
  the endpoints divided by their pixel distance, including off-axis projection effects.
- Region statistics cover a rectangle, an ellipse, and a polygon. Flux density uses the
  FITS beam area and the projected area per pixel. The rectangle crosses a NaN boundary
  and has a negative extremum. Counts and extrema match exactly. Other statistics allow
  1e-10 relative or 1e-14 absolute error. Sum of squares and RMS use float32 products
  accumulated in float64.
- The saved FITS crop checks every selected pixel and its NaN mask, spatial and spectral axis
  order, descending channel frequencies, radio velocities at the requested rest frequency,
  and ICRS coordinates exported from the saved image. The moment and PV tests also save
  and reopen the include-mask map and the horizontal, diagonal, and narrow vertical FITS cuts in CARTA.
  To independently verify a file with Astropy, add `--saved-file /path/to/output.fits`
  to the corresponding `--check` command above for `saved-crop`, `small-moment-map`,
  `pv-diagram`, `wide-pv-diagram`, or `vertical-pv`. Use the matching run's file in
  the configured save directory.
- The generated-image checks read uncompressed float32 tiles. They compare NaN locations
  exactly and allow a relative tolerance of 2e-6 with an absolute floor of 1e-7. The floor is
  1e-5 km/s for weighted velocity dispersion because the backend subtracts float32
  second-moment terms before taking the square root.

### Complete moment maps, PV cuts and previews

`scientific_reference/moment_pv_products.py` calculates every pixel of small products from
`HD163296_CO_2_1.fits` and `HD163296_13CO_2-1.fits`. Check or regenerate its fixtures with

```shell
for product in moment-products pv-cuts pv-previews; do
  python scientific_reference/moment_pv_products.py --check "$product" /path/to/set_QA src/test/fixtures
done
```

A failing ICD check reports how many pixels differ and the coordinates of the first ten.

- `MOMENTS_GENERATOR_REFERENCE` compares all 13 moment maps of a 17 × 13 region, channels
  73–114, with the intensity range 0.1–0.15 Jy/beam included and excluded. The region has
  empty, single-channel and two-channel spectra, and both bounds clip pixels. Both masks keep
  pixels equal to a bound, as casacore compares float32 values. The median coordinate follows
  casacore: the first channel whose running sum, each value added to the absolute sum before it,
  reaches half its maximum. The weighted dispersion takes the absolute weighted variance and is
  masked when it is zero.
- `PV_GENERATOR_REFERENCE` compares a 52.85° cut with widths 1 to 4, a horizontal cut with
  width 2, a polyline, the 52.85° cut applied to the 13CO cube through the region on the CO
  cube, and previews rebinned by 1 × 1, 2 × 3 and 3 × 2 in xy and channels. It also checks
  every offset or polyline distance, every frequency and the radio velocities of each header.
  Each PV value is the mean of the finite pixels whose centers lie in a box. The width spans
  the direction across the cut. Along the cut, a box is one pixel long on an axis-aligned cut
  and three pixels long otherwise. An axis-aligned box includes pixel centers on its edges.
  For a rotated box, the generator refuses a pixel center within 0.001 pixels of an edge, whose
  selection would depend on float32 rounding. It also refuses a box where casacore's polygon fill
  would select a pixel outside the box, which happens when crossings left of the box's first
  column are truncated toward zero.
- A polyline places one box per pixel from its first point and skips a box that repeats a
  vertex. A preview averages the finite pixels of each xy block, including partial blocks at
  the edges, then averages whole groups of channels, so one NaN plane makes a group NaN. The
  cut moves into the preview grid by subtracting the preview region's corner and dividing by
  the xy factor. The preview WCS gives each rebinned pixel the center of its block.
- Two backend bugs make some of these checks fail, so they are expected failures. Until
  CARTAvis/carta-backend#1740 is fixed, the include-mask dispersion is finite at single-channel
  pixels. Until CARTAvis/carta-backend#1750 is fixed, the width runs along the cut, so widths
  other than 3 on the angled cut and width 2 on the horizontal cut differ. Remove a check's
  `.fails` marker when it starts failing.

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
