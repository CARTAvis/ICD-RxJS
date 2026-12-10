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
 * Save of a range of channels: channels = [5, 20, 1] keeps channels 5 to 20 of M17_SWex, both included,
 * so the saved cube has 16 channels, and its channel 0 is channel 5 of the source. The spectral
 * reference pixel moves with it, from 1 to 1 - 5 = -4, so each channel keeps its frequency.
 */
const sourceFile: CARTA.IOpenFile = {
    directory: TEST_SUBDIRECTORY,
    file: 'M17_SWex.fits',
    hdu: '',
    fileId: 0,
    renderMode: CARTA.RenderMode.RASTER,
};

/** Channels 5 and 20 of M17_SWex.fits, computed from the file, as channels 0 and 15 of the saved cube */
const SAVED_CHANNEL_0: PlaneStats = {
    channel: 0,
    stokes: 0,
    numPixels: 216171,
    sum: -6.045401262677018,
    min: -0.037339769303798676,
    max: 0.03981146216392517,
};
const SAVED_CHANNEL_15: PlaneStats = {
    channel: 15,
    stokes: 0,
    numPixels: 216171,
    sum: -6.857599157962202,
    min: -0.03299679979681969,
    max: 0.03232492879033089,
};

const CHANNEL_HEADER = { CRPIX3: '-4', CRVAL3: '8.675139618840E+10', ...M17_SPECTRAL_HEADER };

const saveCases: SaveCase[] = [
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'M17_SWex_Partial.image',
            outputFileType: CARTA.FileType.CASA,
            channels: [5, 20, 1],
            keepDegenerate: true,
        },
        openFileId: 1,
        expected: {
            shape: [640, 800, 16, 1],
            headerEntries: CHANNEL_HEADER,
            planes: [SAVED_CHANNEL_0, SAVED_CHANNEL_15],
        },
    },
    {
        saveFile: {
            fileId: 0,
            outputFileName: 'M17_SWex_Partial.fits',
            outputFileType: CARTA.FileType.FITS,
            channels: [5, 20, 1],
            keepDegenerate: true,
        },
        openFileId: 1,
        expected: {
            shape: [640, 800, 16, 1],
            headerEntries: CHANNEL_HEADER,
            planes: [SAVED_CHANNEL_0, SAVED_CHANNEL_15],
        },
    },
];

describe('SAVE_IMAGE_CHANNEL: Testing save of a range of channels of an image cube', () => {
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
