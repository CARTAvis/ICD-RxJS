import { CARTA } from 'carta-protobuf';
import { IMAGE_FITTING_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { OPEN_FIXTURES_TIMEOUT, openFixtures } from './RequestCaseHelpers';

/**
 * Fits of a Gaussian of FWHM 12 x 8 pixels and amplitude 1 at (31, 29): with zeros around it, and
 * with a free background. The images are written by scientific_reference/request_cases.py.
 */
const controller = MessageController.Instance;
// The major axis is along x, which is 90 degrees from north
const SOURCE = { center: { x: 31, y: 29 }, amp: 1, fwhm: { x: 12, y: 8 }, pa: 90 };
const FLUX = (Math.PI * 12 * 8) / (4 * Math.LN2);
const START = { center: { x: 30, y: 30 }, amp: 0.9, fwhm: { x: 13, y: 7 }, pa: 85 };
const NAN = { center: { x: NaN, y: NaN }, amp: NaN, fwhm: { x: NaN, y: NaN }, pa: NaN };

async function fit(start: CARTA.IGaussianComponent, freeBackground: boolean) {
    const response = await controller.requestFitting({
        fileId: 0,
        regionId: -1,
        initialValues: [start],
        fixedParams: [false, false, false, false, false, false, !freeBackground],
        offset: 0,
        solver: CARTA.FittingSolverType.Cholesky,
    });
    expect(response.success).toBe(true);
    const [{ center, amp, fwhm, pa }] = response.resultValues;
    const near = (actual: number, expected: number, tolerance: number, name: string) =>
        expect(Math.abs(actual - expected), `${name}: ${actual}, expected ${expected}`).toBeLessThan(tolerance);
    near(center.x, SOURCE.center.x, 0.1, 'x');
    near(center.y, SOURCE.center.y, 0.1, 'y');
    near(amp, SOURCE.amp, 0.02, 'amplitude');
    near(fwhm.x, SOURCE.fwhm.x, 0.2, 'major axis');
    near(fwhm.y, SOURCE.fwhm.y, 0.2, 'minor axis');
    near((((pa % 180) + 180) % 180) - SOURCE.pa, 0, 2, 'position angle');
    near(response.integratedFluxValues[0], FLUX, 3, 'flux');
    return response;
}

describe('IMAGE_FITTING_BACKGROUND: fits with zeros or a free background around the source', () => {
    afterEach(() => controller.closeConnection());

    test(
        'Most pixels are zero',
        async () => {
            await openFixtures('request-fit-zeros.fits');
            await fit(START, false);
        },
        OPEN_FIXTURES_TIMEOUT + IMAGE_FITTING_TIMEOUT
    );

    test.each([
        { name: 'automatic', start: NAN },
        { name: 'with the smaller width first', start: { ...START, fwhm: { x: 7, y: 13 }, pa: 175 } },
    ])(
        'Free background, initial values $name',
        async ({ start }) => {
            await openFixtures('request-fit-background.fits');
            const { offsetValue } = await fit(start, true);
            expect(offsetValue).toBeCloseTo(0.1, 2);
        },
        OPEN_FIXTURES_TIMEOUT + IMAGE_FITTING_TIMEOUT
    );
});
