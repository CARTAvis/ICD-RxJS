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
