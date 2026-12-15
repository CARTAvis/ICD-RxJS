import { CARTA } from 'carta-protobuf';
import { assertBasePath, CONNECTION_TIMEOUT, SAVE_SUBDIRECTORY, TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { openImage } from './SaveImageHelpers';
import { assertReferencePixel, readReferenceTile } from './ScientificReferenceHelpers';
import cases from './fixtures/image-fitting.json';
import config from './config.json';

const controller = MessageController.Instance;
type Parameters = (typeof cases)[number]['truth'][number];

function parameters(component: CARTA.IGaussianComponent, flux: number): Parameters {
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

function checkSources(response: CARTA.IFittingResponse, reference: (typeof cases)[number]) {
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
        for (const key of Object.keys(truth) as (keyof Parameters)[]) {
            const sigma = reference.errors[index][key];
            const label = `source ${index} ${key}`;
            for (const expected of [truth, reference.fit[index]]) {
                const delta = actual[key] - expected[key];
                const difference = key === 'pa' ? delta - 180 * Math.round(delta / 180) : delta;
                expect(Math.abs(difference), `${label}: ${actual[key]} vs ${expected[key]}`).toBeLessThanOrEqual(
                    3 * sigma
                );
            }
            expect(Math.abs(errors[key] / sigma - 1), `${label} uncertainty`).toBeLessThanOrEqual(0.05);
        }
    });
}

describe.each(cases)('Gaussian fit of $file', (reference) => {
    let response: CARTA.IFittingResponse;
    beforeAll(async () => {
        await controller.connect(TEST_SERVER_URL);
        const source = {
            file: reference.file,
            directory: SAVE_SUBDIRECTORY,
            fileId: 0,
            hdu: '0',
            renderMode: CARTA.RenderMode.RASTER,
        };
        await assertBasePath([source]);
        const opened = await openImage(source);
        if (!opened.success) throw new Error(opened.message);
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
    }, CONNECTION_TIMEOUT + config.timeout.imageFitting);
    afterAll(() => controller.closeConnection());

    test('Recovers the injected sources and agrees with the independent fit', () => {
        checkSources(response, reference);
        for (const expected of [reference.background, reference.offset]) {
            expect(Math.abs(response.offsetValue - expected)).toBeLessThanOrEqual(3 * reference.offsetError);
        }
    });

    // CARTAvis/carta-backend#1751: the backend underestimates the background uncertainty.
    // Remove `.fails` when this test starts failing because the backend has been fixed.
    test.fails('Background uncertainty agrees with the SciPy covariance', () => {
        const expected = reference.offsetError;
        expect(
            Math.abs(response.offsetError / expected - 1),
            `received ${response.offsetError}, expected ${expected}`
        ).toBeLessThanOrEqual(0.05);
    });

    test('Model and residual match the independent fit and reconstruct every input pixel', async () => {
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
    });
});
