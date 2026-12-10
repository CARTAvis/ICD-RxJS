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
 * Save of a whole image without its degenerate axes: M17_SWex has one Stokes, so keep_degenerate =
 * false drops the Stokes axis and leaves a 640 x 800 x 25 cube with the same pixels, whose axes are RA, DEC
 * and FREQ.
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

const saveCases: SaveCase[] = [
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'M17_SWex_Drop_Deg.fits',
            outputFileType: CARTA.FileType.FITS,
            keepDegenerate: false,
        },
        openFileId: 1,
        expected: {
            shape: [640, 800, 25],
            computedEntries: { Shape: '[640, 800, 25] (RA, DEC, FREQ)' },
            headerEntries: M17_SPECTRAL_HEADER,
            planes: [M17_CHANNEL_0, M17_CHANNEL_24],
        },
    },
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'M17_SWex_Drop_Deg.image',
            outputFileType: CARTA.FileType.CASA,
            keepDegenerate: false,
        },
        openFileId: 1,
        expected: {
            shape: [640, 800, 25],
            computedEntries: { Shape: '[640, 800, 25] (RA, DEC, FREQ)' },
            headerEntries: M17_SPECTRAL_HEADER,
            planes: [M17_CHANNEL_0, M17_CHANNEL_24],
        },
    },
];

describe('SAVE_IMAGE_DROP_DEG: Testing save of a whole image without its degenerate axes', () => {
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
