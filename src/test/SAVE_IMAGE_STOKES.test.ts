import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { describeSavedImage, openImage, PlaneStats, SaveCase } from './SaveImageHelpers';

/**
 * Save of a range of channels and Stokes: HH211_IQU is a 1049 x 1049 cube of 5 channels in Stokes I, Q
 * and U. channels = [0, 2, 1] and stokes = [1, 2, 1] keep channels 0 to 2 of Stokes Q and U, as the
 * frontend sends for the Stokes option "BC". The saved cube's Stokes 0 is Q and Stokes 1 is U.
 */
const sourceFile: CARTA.IOpenFile = {
    directory: TEST_SUBDIRECTORY,
    file: 'HH211_IQU.fits',
    hdu: '',
    fileId: 0,
    renderMode: CARTA.RenderMode.RASTER,
};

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

describe('SAVE_IMAGE_STOKES: Testing save of a range of channels and Stokes of an image cube', () => {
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
        },
        OPEN_FILE_TIMEOUT
    );

    saveCases.forEach(describeSavedImage);

    afterAll(() => msgController.closeConnection());
});
