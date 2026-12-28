import { CARTA } from 'carta-protobuf';
import { IMAGE_FITTING_TIMEOUT, MOMENT_TIMEOUT, SAVE_FILE_TIMEOUT, SAVE_SUBDIRECTORY } from './CommonHelpers';
import { MessageController } from './MessageController';
import { OPEN_FIXTURES_TIMEOUT, openFixtures } from './RequestCaseHelpers';

/** Requests that lack what they need are refused with a message, and the session goes on. */
const controller = MessageController.Instance;
const NO_SUCH_REGION = 5;
const COMPONENT = { center: { x: 5, y: 5 }, amp: 1, fwhm: { x: 4, y: 3 }, pa: 0 };

const requestFit = (initialValues: CARTA.IGaussianComponent[], fixedParams: boolean[]) =>
    controller.requestFitting({ fileId: 0, regionId: -1, initialValues, fixedParams, offset: 0 });

const expectSessionGoesOn = async () => expect((await controller.getFileList('$BASE', 0)).success).toBe(true);

describe('INCOMPLETE_REQUESTS: requests without a region or something to fit', () => {
    // A new session for each test: no region exists yet
    beforeEach(() => openFixtures('request-cube.fits'), OPEN_FIXTURES_TIMEOUT);
    afterEach(() => controller.closeConnection());

    test(
        'A fit without components is refused',
        async () => {
            await expect(requestFit([], [true])).rejects.toBe('no components to fit');
            await expectSessionGoesOn();
        },
        IMAGE_FITTING_TIMEOUT
    );

    test(
        'A fit with every parameter fixed is refused',
        async () => {
            await expect(requestFit([COMPONENT], Array(7).fill(true))).rejects.toBe('all parameters are fixed');
            await expectSessionGoesOn();
        },
        IMAGE_FITTING_TIMEOUT
    );

    test(
        'Moments of a region that does not exist are refused',
        async () => {
            await expect(
                controller.requestMoment({
                    fileId: 0,
                    regionId: NO_SUCH_REGION,
                    axis: CARTA.MomentAxis.SPECTRAL,
                    mask: CARTA.MomentMask.None,
                    moments: [CARTA.Moment.MAX_OF_THE_SPECTRUM],
                    pixelRange: { min: 0, max: 0 },
                    spectralRange: { min: 0, max: 9 },
                })
            ).rejects.toBe(`Region ${NO_SUCH_REGION} has not been set`);
            await expectSessionGoesOn();
        },
        MOMENT_TIMEOUT
    );

    test(
        'Saving a region that does not exist is refused',
        async () => {
            const { directory } = await controller.getFileList('$BASE', 0);
            await expect(
                controller.saveFile(
                    0,
                    `${directory}/${SAVE_SUBDIRECTORY}`,
                    'no-such-region.fits',
                    CARTA.FileType.FITS,
                    NO_SUCH_REGION
                )
            ).rejects.toMatchObject({ message: `No region with id ${NO_SUCH_REGION} found.` });
            await expectSessionGoesOn();
        },
        SAVE_FILE_TIMEOUT
    );
});
