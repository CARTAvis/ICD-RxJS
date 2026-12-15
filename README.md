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
run the seven relevant stages. Fixture verification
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
python scientific_reference/image_fitting.py --check src/test/fixtures
```

#### Gaussian image fitting

Before running the image fitting stage locally, copy both `src/test/fixtures/fitting-*.fits`
files into the backend's configured `path.save` directory (default `set_QA/tmp`). CI copies
them into each runner's save folder. To regenerate the images and JSON, replace `--check`
with `--write` in the fitting command and refresh the backend copies.

The two 32 × 32 images have one source or an overlapping pair, a 1.5 Jy/beam background,
a 3 × 2 arcsec beam, square one-arcsecond pixels, Gaussian noise (seed 138, standard
deviation 0.01 Jy/beam) and four masked pixels. SciPy fits the stored finite pixels with
all parameters free. Coordinates are zero-based. The major-axis position angle runs from
+y toward −x, modulo 180°. Integrated flux in Jy is peak times the product of fitted
FWHMs divided by the product of beam FWHMs in pixels. CARTA starts from perturbed values
in reverse order. Each source matches the closest unused centroid, retaining the same
index for errors and flux.

- The reference uses the normal-scaled median absolute deviation of the finite image.
  Component uncertainties use beam-correlated Gaussian errors evaluated at the SciPy fit.
  Background uncertainty uses the diagonal of the inverse Jacobian normal matrix scaled
  by the larger of that noise estimate and the residual standard error. A central-difference
  projection checks the covariance independently. The ICD background uncertainty test is
  an expected failure until CARTAvis/carta-backend#1751 is fixed. Remove its `.fails`
  marker when the test starts failing.
- Fitted values must be within three reference standard errors of both the inputs and
  the independent fit. Uncertainties must agree within 5%. Selected model and residual
  pixels allow three noise standard deviations between solvers. Every pixel also checks
  the returned Gaussian model, residual and reconstruction within 1e-6 absolute or 2e-6
  relative error, with exact NaN masks.
- Fixture verification compares input checksums and masks exactly. SciPy results allow
  1e-8 relative or 1e-10 absolute differences for solver rounding across platforms.

#### Other image products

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
