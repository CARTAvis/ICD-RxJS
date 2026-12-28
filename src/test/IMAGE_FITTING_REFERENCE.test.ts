import { CARTA } from 'carta-protobuf';
import { CONNECTION_TIMEOUT, IMAGE_FITTING_TIMEOUT, READ_FILE_TIMEOUT, TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { assertReferencePixel, openFixtureImage, readReferenceTile } from './ScientificReferenceHelpers';
import cases from './fixtures/image-fitting.json';

const controller = MessageController.Instance;
type Reference = (typeof cases)[number];
type ComponentParameters = Reference['truth'][number];

// The background each fit starts from. The frontend starts from 0.
const START_OFFSETS: Record<string, number> = {
    'fitting-single.fits': 1.6,
    'fitting-blend.fits': 1.6,
    'fitting-zero-background.fits': 0,
};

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

/**
 * Match the fitted components to the injected ones and check each reported uncertainty against the
 * Condon (1997) error within 5%. The values lie within 3 white-noise errors of the truth and 0.1 of
 * the SciPy fit.
 */
function checkSources(response: CARTA.IFittingResponse, reference: Reference) {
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

            expect(Math.abs(truthDiff), `${label} vs truth: ${actual[key]} vs ${truth[key]}`).toBeLessThanOrEqual(
                3 * truthSigma
            );
            expect(Math.abs(fitDiff), `${label} vs SciPy: ${actual[key]} vs ${fitExpected}`).toBeLessThanOrEqual(
                0.1 * truthSigma
            );
            expect(Math.abs(errors[key] / condonSigma - 1), `${label} uncertainty`).toBeLessThanOrEqual(0.05);
        }
    });
}

describe.each(cases)('Gaussian fit of $file', (reference) => {
    let response: CARTA.IFittingResponse;
    let input: Awaited<ReturnType<typeof readReferenceTile>>;
    let model: Awaited<ReturnType<typeof readReferenceTile>>;
    let residual: Awaited<ReturnType<typeof readReferenceTile>>;
    beforeAll(
        async () => {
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
                offset: START_OFFSETS[reference.file],
                createModelImage: true,
                createResidualImage: true,
            });
            if (!response.success) throw new Error(response.message);
            if (!response.modelImage.success || !response.residualImage.success) {
                throw new Error(
                    `model or residual image not created: ${response.modelImage.message}${response.residualImage.message}`
                );
            }
            input = await readReferenceTile(controller, 0);
            model = await readReferenceTile(controller, response.modelImage.fileId);
            residual = await readReferenceTile(controller, response.residualImage.fileId);
        },
        CONNECTION_TIMEOUT + IMAGE_FITTING_TIMEOUT + 3 * READ_FILE_TIMEOUT
    );
    afterAll(() => controller.closeConnection());

    test('Converges', () => {
        expect(response.message).toEqual('');
        expect(response.log).not.toContain('exceeded max number of iterations');
    });

    test('Background uncertainty agrees with the SciPy covariance', () => {
        const expected = reference.offsetError;
        expect(
            Math.abs(response.offsetError / expected - 1),
            `received ${response.offsetError}, expected ${expected}`
        ).toBeLessThanOrEqual(0.05);
    });

    test('Fitted parameters and model agree with the injected sources and SciPy', () => {
        checkSources(response, reference);
        expect(Math.abs(response.offsetValue - reference.background)).toBeLessThanOrEqual(
            3 * reference.offsetTruthError
        );
        expect(Math.abs(response.offsetValue - reference.offset)).toBeLessThanOrEqual(0.1 * reference.offsetTruthError);
        for (const pixel of reference.pixels) {
            const { x, y } = pixel;
            const i = y * model.width + x;
            assertReferencePixel(model.values[i], pixel.model, `model (${x},${y})`, 1e-3);
            assertReferencePixel(residual.values[i], pixel.residual, `residual (${x},${y})`, 1e-3);
        }
    });

    test('Model and residual reconstruct every input pixel', () => {
        for (const tile of [input, model, residual]) {
            expect([tile.width, tile.height]).toEqual([32, 32]);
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
    });
});

describe('Fixed-parameter Gaussian fit', () => {
    const single = cases.find(({ file }) => file === 'fitting-single.fits');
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
            // Every free parameter, and the flux derived from them, is near the truth with a non-zero error.
            const actual = parameters(response.resultValues[0], response.integratedFluxValues[0]);
            const errors = parameters(response.resultErrors[0], response.integratedFluxErrors[0]);
            for (const key of ['amp', 'major', 'minor', 'pa', 'flux'] as const) {
                const delta = actual[key] - truth[key];
                const diff = key === 'pa' ? delta - 180 * Math.round(delta / 180) : delta;
                expect(Math.abs(diff), `${key}: ${actual[key]} vs ${truth[key]}`).toBeLessThanOrEqual(
                    3 * single.errors[0][key]
                );
                expect(Number.isFinite(errors[key]), `${key} uncertainty`).toBe(true);
                expect(errors[key], `${key} uncertainty`).toBeGreaterThan(0);
            }
        },
        CONNECTION_TIMEOUT + IMAGE_FITTING_TIMEOUT
    );
});
