import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import { assertBasePath, CONNECTION_TIMEOUT, OPEN_FILE_TIMEOUT, TEST_SERVER_URL, imageFormats } from './CommonHelpers';
import { describeSavedImage, imageShape, openImage, PlaneStats, SaveCase } from './SaveImageHelpers';

/**
 * Save of a range of channels and Stokes: HH211_IQU is a 1049 x 1049 cube of 5 channels in Stokes I, Q
 * and U. channels = [0, 2, 1] and stokes = [1, 2, 1] keep channels 0 to 2 of Stokes Q and U, as the
 * frontend sends for the Stokes option "BC". The saved cube's Stokes 0 is Q and Stokes 1 is U.
 */

/** Channel 0 of Q and channel 2 of U of HH211_IQU.fits, computed from the file */
const Q_CHANNEL_0: PlaneStats = {
    channel: 0,
    stokes: 0,
    numPixels: 736449,
    sum: -1.9796675131322985,
    min: -0.1289738267660141,
    max: 0.13780106604099274,
};
const U_CHANNEL_2: PlaneStats = {
    channel: 2,
    stokes: 1,
    numPixels: 736617,
    sum: -2.785858446918472,
    min: -0.017408672720193863,
    max: 0.016369016841053963,
};

const STOKES_EXPECTED = {
    shape: [1049, 1049, 3, 2],
    headerEntries: { RESTFRQ: '3.465910000000E+11', SPECSYS: 'LSRK' },
    computedEntries: { 'Stokes coverage': '[Q, U]' },
    planes: [Q_CHANNEL_0, U_CHANNEL_2],
};

const saveCases: SaveCase[] = [
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'HH211_QU_test.image',
            outputFileType: CARTA.FileType.CASA,
            channels: [0, 2, 1],
            stokes: [1, 2, 1],
            keepDegenerate: true,
        },
        openFileId: 1,
        expected: STOKES_EXPECTED,
    },
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'HH211_QU_test.fits',
            outputFileType: CARTA.FileType.FITS,
            channels: [0, 2, 1],
            stokes: [1, 2, 1],
            keepDegenerate: true,
        },
        openFileId: 1,
        expected: STOKES_EXPECTED,
    },
];

describe.each(imageFormats('HH211_IQU'))('SAVE_IMAGE_STOKES ($file)', (sourceFile) => {
    const expected = { ...STOKES_EXPECTED };
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directory with it`, async () => {
        await assertBasePath([sourceFile]);
    });

    test(
        `OPEN_FILE_ACK of "${sourceFile.file}" and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const openFileAck = await openImage(sourceFile);
            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileInfo.name).toEqual(sourceFile.file);
            // Preserve the source axis order when selecting three channels and two Stokes planes.
            const shape = imageShape(openFileAck);
            if (shape[2] === 3) {
                expect(shape).toEqual([1049, 1049, 3, 5]);
                expected.shape = [1049, 1049, 2, 3];
            } else {
                expect(shape).toEqual([1049, 1049, 5, 3]);
            }
        },
        OPEN_FILE_TIMEOUT
    );

    saveCases.forEach((saveCase) => describeSavedImage({ ...saveCase, expected }));

    afterAll(() => msgController.closeConnection());
});
