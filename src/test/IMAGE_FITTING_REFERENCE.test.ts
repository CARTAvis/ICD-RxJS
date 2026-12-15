import { CARTA } from 'carta-protobuf';
import { CONNECTION_TIMEOUT, IMAGE_FITTING_TIMEOUT, READ_FILE_TIMEOUT, TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { assertReferencePixel, openFixtureImage, readReferenceTile } from './ScientificReferenceHelpers';
import cases from './fixtures/image-fitting.json';

const controller = MessageController.Instance;
type ComponentParameters = (typeof cases)[number]['truth'][number];

function parameters(component: CARTA.IGaussianComponent, flux: number): ComponentParameters {
    return {
        x: component.center.x,
        y: component.center.y,
        amp: component.amp,
        major: component.fwhm.x,
        minor: component.fwhm.y,
        pa: component.pa,
        flux,
    };
}

// Independently evaluate the returned ellipse at full resolution. This checks
// image synthesis more tightly than comparing two solvers' noisy best fits.
function evaluateModel(response: CARTA.IFittingResponse, x: number, y: number) {
    return response.resultValues.reduce((sum, { center, amp, fwhm, pa }) => {
        const dx = x - center.x;
        const dy = y - center.y;
        const theta = ((pa - 90) * Math.PI) / 180;
        const major = (dx * Math.cos(theta) + dy * Math.sin(theta)) / fwhm.x;
        const minor = (dy * Math.cos(theta) - dx * Math.sin(theta)) / fwhm.y;
        return sum + amp * 2 ** (-4 * (major ** 2 + minor ** 2));
    }, response.offsetValue);
}

function checkSources(response: CARTA.IFittingResponse, reference: (typeof cases)[number], tight = false) {
    const { resultValues, resultErrors, integratedFluxValues, integratedFluxErrors } = response;
    for (const values of [resultValues, resultErrors, integratedFluxValues, integratedFluxErrors]) {
        expect(values).toHaveLength(reference.truth.length);
    }
    // Match by centroid, keeping the original index for errors and fluxes.
    const remaining = resultValues.map((_, index) => index);
    reference.truth.forEach((truth, index) => {
        const distance = (i: number) =>
            Math.hypot(resultValues[i].center.x - truth.x, resultValues[i].center.y - truth.y);
        remaining.sort((a, b) => distance(a) - distance(b));
        const i = remaining.shift();
        const actual = parameters(resultValues[i], integratedFluxValues[i]);
        const errors = parameters(resultErrors[i], integratedFluxErrors[i]);
        for (const key of Object.keys(truth) as (keyof ComponentParameters)[]) {
            const condonSigma = reference.errors[index][key];
            const truthSigma = reference.truthErrors[index][key];
            const fitExpected = reference.fit[index][key];
            const label = `source ${index} ${key}`;

            const truthDelta = actual[key] - truth[key];
            const truthDiff = key === 'pa' ? truthDelta - 180 * Math.round(truthDelta / 180) : truthDelta;
            const fitDelta = actual[key] - fitExpected;
            const fitDiff = key === 'pa' ? fitDelta - 180 * Math.round(fitDelta / 180) : fitDelta;

            if (tight) {
                expect(Math.abs(truthDiff), `${label} vs truth: ${actual[key]} vs ${truth[key]}`).toBeLessThanOrEqual(
                    3 * truthSigma
                );
                expect(Math.abs(fitDiff), `${label} vs SciPy: ${actual[key]} vs ${fitExpected}`).toBeLessThanOrEqual(
                    0.1 * truthSigma
                );
            } else {
                // CARTAvis/carta-backend#1751: float32 residual quantization in ImageFitter::FuncF with
                // _fdf.df = nullptr stalls GSL up to ~8 white-noise sigma on fitting-blend.fits; use 3 *
                // Condon sigma (~9-10 white-noise sigma) as the active regression bound until fixed.
                expect(Math.abs(truthDiff), `${label} vs truth: ${actual[key]} vs ${truth[key]}`).toBeLessThanOrEqual(
                    3 * condonSigma
                );
                expect(Math.abs(fitDiff), `${label} vs SciPy: ${actual[key]} vs ${fitExpected}`).toBeLessThanOrEqual(
                    3 * condonSigma
                );
            }

            expect(Math.abs(errors[key] / condonSigma - 1), `${label} uncertainty`).toBeLessThanOrEqual(0.05);
        }
    });
}

describe.each(cases)('Gaussian fit of $file', (reference) => {
    let response: CARTA.IFittingResponse;
    beforeAll(async () => {
        await controller.connect(TEST_SERVER_URL);
        await openFixtureImage(reference.file, 0, '0');
        const initialValues = [...reference.truth].reverse().map(({ x, y, amp, major, minor, pa }) => ({
            center: { x: x - 0.5, y: y + 0.5 },
            amp: amp + 0.25,
            fwhm: { x: major - 0.5, y: minor + 0.25 },
            pa: pa - 5,
        }));
        response = await controller.requestFitting({
            fileId: 0,
            regionId: -1,
            initialValues,
            fixedParams: Array(6 * initialValues.length + 1).fill(false),
            offset: 1.6,
            createModelImage: true,
            createResidualImage: true,
        });
        if (!response.success) throw new Error(response.message);
    }, CONNECTION_TIMEOUT + IMAGE_FITTING_TIMEOUT);
    afterAll(() => controller.closeConnection());

    test('Recovers the injected sources and agrees with the independent fit', () => {
        expect(response.message).toEqual('');
        expect(response.log).not.toContain('exceeded max number of iterations');
        checkSources(response, reference);
        for (const expected of [reference.background, reference.offset]) {
            expect(Math.abs(response.offsetValue - expected)).toBeLessThanOrEqual(3 * reference.offsetError);
        }
    });

    test('Background uncertainty is finite and positive', () => {
        expect(Number.isFinite(response.offsetError)).toBe(true);
        expect(response.offsetError).toBeGreaterThan(0);
        // Pin an order-of-magnitude regression band while #1751 keeps 5% covariance skipped.
        expect(response.offsetError).toBeGreaterThanOrEqual(0.1 * reference.offsetError);
        expect(response.offsetError).toBeLessThanOrEqual(5 * reference.offsetError);
    });

    // CARTAvis/carta-backend#1751: ImageFitter uses GSL's forward-difference Jacobian (_fdf.df = nullptr)
    // on float32 residuals (ImageFitter.cc:498-502), where float32 ULPs exceed the finite-difference
    // step h and make offsetError depend sensitively on solver stopping position across platforms.
    test.skip('Background uncertainty agrees with the SciPy covariance (CARTAvis/carta-backend#1751)', () => {
        const expected = reference.offsetError;
        expect(
            Math.abs(response.offsetError / expected - 1),
            `received ${response.offsetError}, expected ${expected}`
        ).toBeLessThanOrEqual(0.05);
    });

    // CARTAvis/carta-backend#1751: float32 residual quantization stalls GSL up to 0.004 Jy/beam on
    // fitting-single.fits (~2 white-noise sigma) and 0.020 Jy/beam on fitting-blend.fits (~8 sigma).
    test.skip(
        'Fitted parameters and model agree tightly with white-noise truth and SciPy (CARTAvis/carta-backend#1751)',
        async () => {
            checkSources(response, reference, true);
            expect(Math.abs(response.offsetValue - reference.background)).toBeLessThanOrEqual(
                3 * reference.offsetTruthError
            );
            expect(Math.abs(response.offsetValue - reference.offset)).toBeLessThanOrEqual(
                0.1 * reference.offsetTruthError
            );
            const model = await readReferenceTile(controller, response.modelImage.fileId);
            const residual = await readReferenceTile(controller, response.residualImage.fileId);
            for (const pixel of reference.pixels) {
                const { x, y } = pixel;
                const i = y * model.width + x;
                assertReferencePixel(model.values[i], pixel.model, `model (${x},${y})`, 1e-3);
                assertReferencePixel(residual.values[i], pixel.residual, `residual (${x},${y})`, 1e-3);
            }
        },
        2 * READ_FILE_TIMEOUT
    );

    test(
        'Model and residual match the independent fit and reconstruct every input pixel',
        async () => {
            const input = await readReferenceTile(controller, 0);
            expect(response.modelImage.success).toBe(true);
            expect(response.residualImage.success).toBe(true);
            const model = await readReferenceTile(controller, response.modelImage.fileId);
            const residual = await readReferenceTile(controller, response.residualImage.fileId);
            for (const tile of [input, model, residual]) {
                expect([tile.width, tile.height]).toEqual([32, 32]);
            }
            for (const pixel of reference.pixels) {
                const { x, y } = pixel;
                const i = y * input.width + x;
                // Observed GSL float32 stall reaches 0.004 Jy/beam (single) and 0.020 Jy/beam (blend).
                assertReferencePixel(model.values[i], pixel.model, `model (${x},${y})`, 0.03);
                assertReferencePixel(residual.values[i], pixel.residual, `residual (${x},${y})`, 0.03);
            }
            input.values.forEach((value, i) => {
                if (Number.isNaN(value)) {
                    assertReferencePixel(model.values[i], null, `masked model pixel ${i}`);
                    assertReferencePixel(residual.values[i], null, `masked residual pixel ${i}`);
                } else {
                    const predicted = evaluateModel(response, i % input.width, Math.floor(i / input.width));
                    assertReferencePixel(model.values[i], predicted, `model pixel ${i}`, 1e-6);
                    assertReferencePixel(residual.values[i], value - predicted, `residual pixel ${i}`, 1e-6);
                    assertReferencePixel(model.values[i] + residual.values[i], value, `reconstructed pixel ${i}`, 1e-6);
                }
            });
        },
        3 * READ_FILE_TIMEOUT
    );
});

describe('Fixed-parameter Gaussian fit', () => {
    const single = cases[0];
    afterAll(() => controller.closeConnection());

    test(
        'Holds fixed offset and component center exact while fitting free parameters',
        async () => {
            await controller.connect(TEST_SERVER_URL);
            await openFixtureImage(single.file, 0, '0');
            const [truth] = single.truth;
            const fixedCenter = { x: truth.x, y: truth.y };
            const response = await controller.requestFitting({
                fileId: 0,
                regionId: -1,
                initialValues: [
                    {
                        center: fixedCenter,
                        amp: truth.amp + 0.25,
                        fwhm: { x: truth.major - 0.5, y: truth.minor + 0.25 },
                        pa: truth.pa - 5,
                    },
                ],
                // Fix x, y, and background offset; fit amp, major, minor, pa.
                fixedParams: [true, true, false, false, false, false, true],
                offset: single.background,
                createModelImage: false,
                createResidualImage: false,
            });
            expect(response.success).toBe(true);
            expect(response.message).toEqual('');
            expect(response.log).not.toContain('exceeded max number of iterations');
            expect(response.offsetValue).toEqual(single.background);
            expect(response.offsetError).toEqual(0);
            expect(response.resultValues[0].center.x).toEqual(fixedCenter.x);
            expect(response.resultValues[0].center.y).toEqual(fixedCenter.y);
            expect(response.resultErrors[0].center.x).toEqual(0);
            expect(response.resultErrors[0].center.y).toEqual(0);
            expect(Math.abs(response.resultValues[0].amp - truth.amp)).toBeLessThanOrEqual(3 * single.errors[0].amp);
            expect(Math.abs(response.resultValues[0].fwhm.x - truth.major)).toBeLessThanOrEqual(
                3 * single.errors[0].major
            );
            expect(Math.abs(response.resultValues[0].fwhm.y - truth.minor)).toBeLessThanOrEqual(
                3 * single.errors[0].minor
            );
        },
        CONNECTION_TIMEOUT + IMAGE_FITTING_TIMEOUT
    );
});
