import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    SAVE_FILE_TIMEOUT,
    SET_REGION_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { openImage, saveImage } from './SaveImageHelpers';

/**
 * Saves which have to fail with SAVE_FILE_ACK.success = false and a message which says why.
 * MessageController rejects a failed save with its SAVE_FILE_ACK.
 *
 * - A region entirely outside the image leaves nothing to save.
 * - The source image cannot be overwritten, even with overwrite = true.
 * - An existing image is overwritten only with overwrite = true. Without it the save fails and asks
 *   for confirmation, and the frontend, once the user confirms, sends it again with overwrite = true.
 */
interface AssertItem {
    sourceFile: CARTA.IOpenFile;
    regionOutsideImage: CARTA.IRegionInfo;
    overwrittenFile: string;
}

let assertItem: AssertItem = {
    sourceFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.fits',
        hdu: '',
        fileId: 0,
        renderMode: CARTA.RenderMode.RASTER,
    },
    // x from -125 to -75, left of the image, which starts at 0
    regionOutsideImage: {
        regionType: CARTA.RegionType.RECTANGLE,
        controlPoints: [
            { x: -100, y: 35 },
            { x: 50, y: 50 },
        ],
        rotation: 0,
    },
    overwrittenFile: 'M17_SWex_Overwrite.fits',
};

describe('SAVE_IMAGE_ERROR_MESSAGE: Testing saves which have to fail with a message', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directory with it`, async () => {
        await assertBasePath([assertItem.sourceFile]);
    });

    test(
        `OPEN_FILE_ACK of "${assertItem.sourceFile.file}" and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const openFileAck = await openImage(assertItem.sourceFile);
            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileInfo.name).toEqual(assertItem.sourceFile.file);
        },
        OPEN_FILE_TIMEOUT
    );

    describe(`A region entirely outside the image`, () => {
        test(
            `SET_REGION_ACK should succeed with id 1`,
            async () => {
                const setRegionAck = await msgController.setRegion(0, -1, assertItem.regionOutsideImage);
                expect(setRegionAck.success).toBe(true);
                expect(setRegionAck.regionId).toEqual(1);
            },
            SET_REGION_TIMEOUT
        );

        [
            { outputFileName: 'M17_SWex_error.fits', outputFileType: CARTA.FileType.FITS },
            { outputFileName: 'M17_SWex_error.image', outputFileType: CARTA.FileType.CASA },
        ].forEach((output) => {
            test(
                `SAVE_FILE "${output.outputFileName}" of region 1 should fail with "The selected region is entirely outside the image."`,
                async () => {
                    await expect(saveImage({ fileId: 0, regionId: 1, ...output })).rejects.toMatchObject({
                        success: false,
                        fileId: 0,
                        message: 'The selected region is entirely outside the image.',
                    });
                },
                SAVE_FILE_TIMEOUT
            );
        });
    });

    test(
        `SAVE_FILE over the source image should fail with "Cannot overwrite the source image."`,
        async () => {
            await expect(
                msgController.saveFile(
                    0,
                    TEST_SUBDIRECTORY,
                    assertItem.sourceFile.file,
                    CARTA.FileType.FITS,
                    0,
                    [],
                    [],
                    true,
                    NaN,
                    true
                )
            ).rejects.toMatchObject({ success: false, message: 'Cannot overwrite the source image.' });
        },
        SAVE_FILE_TIMEOUT
    );

    describe(`Overwriting "${assertItem.overwrittenFile}"`, () => {
        const saveFile: CARTA.ISaveFile = {
            fileId: 0,
            outputFileName: assertItem.overwrittenFile,
            outputFileType: CARTA.FileType.FITS,
        };

        test(
            `SAVE_FILE with overwrite = true should succeed, whether or not the file exists`,
            async () => {
                const saveFileAck = await saveImage(saveFile, true);
                expect(saveFileAck.success).toBe(true);
            },
            SAVE_FILE_TIMEOUT
        );

        test(
            `SAVE_FILE again with overwrite = false should fail with "Cannot overwrite existing image." and ask for confirmation`,
            async () => {
                await expect(saveImage(saveFile, false)).rejects.toMatchObject({
                    success: false,
                    message: 'Cannot overwrite existing image.',
                    overwriteConfirmationRequired: true,
                });
            },
            SAVE_FILE_TIMEOUT
        );

        test(
            `SAVE_FILE again with overwrite = true, as the frontend sends once the user confirms, should succeed`,
            async () => {
                const saveFileAck = await saveImage(saveFile, true);
                expect(saveFileAck.success).toBe(true);
                expect(saveFileAck.message ?? '').toEqual('');
            },
            SAVE_FILE_TIMEOUT
        );
    });

    afterAll(() => msgController.closeConnection());
});
