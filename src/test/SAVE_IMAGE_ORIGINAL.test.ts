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
import { describeSavedImage, M17_SPECTRAL_HEADER, openImage, PlaneStats, SaveCase } from './SaveImageHelpers';

/**
 * Save of a whole image, as FITS and as CASA, and as FITS with a new rest frequency. The saved image
 * has to be the source image: its shape, its reference pixels, its rest frequency and spectral frame,
 * and the pixels of its first and last channel.
 *
 * The frontend sends a rest frequency of NaN unless the user changes it, and the backend changes the
 * rest frequency for any other value; the third save sets it to 86 GHz.
 */
const sourceFile: CARTA.IOpenFile = {
    directory: TEST_SUBDIRECTORY,
    file: 'M17_SWex.fits',
    hdu: '',
    fileId: 0,
    renderMode: CARTA.RenderMode.RASTER,
};

/** Planes of M17_SWex.fits, a 640 x 800 x 25 x 1 cube, computed from the file */
const M17_CHANNEL_0: PlaneStats = {
    channel: 0,
    stokes: 0,
    numPixels: 216248,
    sum: -7.625355903486325,
    min: -0.03958672657608986,
    max: 0.04523611068725586,
};
const M17_CHANNEL_24: PlaneStats = {
    channel: 24,
    stokes: 0,
    numPixels: 216171,
    sum: 2.3909954551549237,
    min: -0.03389069437980652,
    max: 0.03377661108970642,
};

const ORIGINAL_HEADER = { CRPIX1: '321', CRPIX2: '401', CRPIX3: '1', ...M17_SPECTRAL_HEADER };

const saveCases: SaveCase[] = [
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'M17_SWex_Original.fits',
            outputFileType: CARTA.FileType.FITS,
            keepDegenerate: true,
        },
        openFileId: 1,
        expected: { shape: [640, 800, 25, 1], headerEntries: ORIGINAL_HEADER, planes: [M17_CHANNEL_0, M17_CHANNEL_24] },
    },
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'M17_SWex_Original.image',
            outputFileType: CARTA.FileType.CASA,
            keepDegenerate: true,
        },
        openFileId: 1,
        expected: { shape: [640, 800, 25, 1], headerEntries: ORIGINAL_HEADER, planes: [M17_CHANNEL_0, M17_CHANNEL_24] },
    },
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'M17_SWex_Original_RestFreq.fits',
            outputFileType: CARTA.FileType.FITS,
            keepDegenerate: true,
            restFreq: 86e9,
        },
        openFileId: 1,
        expected: {
            shape: [640, 800, 25, 1],
            headerEntries: { ...ORIGINAL_HEADER, RESTFRQ: '8.600000000000E+10' },
            planes: [M17_CHANNEL_0],
        },
    },
];

describe('SAVE_IMAGE_ORIGINAL: Testing save of a whole image, unchanged or with a new rest frequency', () => {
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
