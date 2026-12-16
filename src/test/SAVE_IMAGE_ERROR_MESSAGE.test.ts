import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    runFileName,
    SAVE_FILE_TIMEOUT,
    SET_REGION_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { headerEntry, M17_SPECTRAL_HEADER, openImage, openSavedImage, saveImage } from './SaveImageHelpers';

/**
 * Saves which have to fail with SAVE_FILE_ACK.success = false and a message which says why.
 * MessageController rejects a failed save with its SAVE_FILE_ACK.
 *
 * - A region entirely outside the image leaves nothing to save.
 * - The source image cannot be overwritten, even with overwrite = true. This is tried on a copy the
 *   test saves and opens, not on the shared fixture, which a failing guard would let the save replace.
 * - An existing image is overwritten only with overwrite = true. Without it the save fails and asks
 *   for confirmation, and the frontend, once the user confirms, sends it again with overwrite = true.
 *   The file is saved first with the image's own rest frequency, then overwritten with another, and
 *   reopened after each attempt: the refused save has to leave the file as it was, and the confirmed
 *   one has to write the new rest frequency. A new file, under a name unique to the run, needs no
 *   confirmation.
 */
interface AssertItem {
    sourceFile: CARTA.IOpenFile;
    regionOutsideImage: CARTA.IRegionInfo;
    /** The copy of the source which the source-overwrite save is tried on */
    sourceCopy: string;
    overwrittenFile: string;
    /** The rest frequency the overwrite sends, and how the saved header writes it */
    newRestFreq: number;
    newRestFreqHeader: string;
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
    sourceCopy: runFileName('M17_SWex_Source.fits'),
    overwrittenFile: runFileName('M17_SWex_Overwrite.fits'),
    newRestFreq: 86e9,
    newRestFreqHeader: '8.600000000000E+10',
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
            { outputFileName: runFileName('M17_SWex_error.fits'), outputFileType: CARTA.FileType.FITS },
            { outputFileName: runFileName('M17_SWex_error.image'), outputFileType: CARTA.FileType.CASA },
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

    // Not the shared fixture: should the guard ever fail, the FITS writer would replace the file, which
    // later tests, and other runners sharing the image folder, read. So the source is a copy the test
    // saves and owns, under a name unique to the run.
    describe(`Saving over the source image, a copy "${assertItem.sourceCopy}" opened as file 2`, () => {
        const copy: CARTA.ISaveFile = {
            fileId: 0,
            outputFileName: assertItem.sourceCopy,
            outputFileType: CARTA.FileType.FITS,
        };

        test(
            `SAVE_FILE of file 0 as the copy should succeed, and the copy open as file 2`,
            async () => {
                const saveFileAck = await saveImage(copy, false);
                expect(saveFileAck.success).toBe(true);
                const openFileAck = await openSavedImage(copy.outputFileName, copy.outputFileType, 2);
                expect(headerEntry(openFileAck, 'RESTFRQ')).toEqual(M17_SPECTRAL_HEADER.RESTFRQ);
            },
            SAVE_FILE_TIMEOUT + OPEN_FILE_TIMEOUT
        );

        test(
            `SAVE_FILE of file 2 over its own file, with overwrite = true and rest frequency ${assertItem.newRestFreq}, should fail with "Cannot overwrite the source image."`,
            async () => {
                await expect(
                    saveImage({ ...copy, fileId: 2, restFreq: assertItem.newRestFreq }, true)
                ).rejects.toMatchObject({ success: false, fileId: 2, message: 'Cannot overwrite the source image.' });
            },
            SAVE_FILE_TIMEOUT
        );

        test(
            `the copy should be as it was, with RESTFRQ = ${M17_SPECTRAL_HEADER.RESTFRQ}`,
            async () => {
                expect(msgController.closeFile(2)).toBe(true);
                const openFileAck = await openSavedImage(copy.outputFileName, copy.outputFileType, 2);
                expect(headerEntry(openFileAck, 'RESTFRQ')).toEqual(M17_SPECTRAL_HEADER.RESTFRQ);
                expect(msgController.closeFile(2)).toBe(true);
            },
            OPEN_FILE_TIMEOUT
        );
    });

    describe(`Overwriting "${assertItem.overwrittenFile}"`, () => {
        const saveFile: CARTA.ISaveFile = {
            fileId: 0,
            outputFileName: assertItem.overwrittenFile,
            outputFileType: CARTA.FileType.FITS,
        };
        const overwrite: CARTA.ISaveFile = { ...saveFile, restFreq: assertItem.newRestFreq };

        /** Reopen the saved file as file 1, check its rest frequency, and close it so it may be overwritten */
        async function assertSavedRestFreq(restFreqHeader: string) {
            const openFileAck = await openSavedImage(saveFile.outputFileName, saveFile.outputFileType, 1);
            expect(headerEntry(openFileAck, 'RESTFRQ')).toEqual(restFreqHeader);
            expect(msgController.closeFile(1)).toBe(true);
        }

        test(
            `SAVE_FILE with overwrite = false should succeed without asking, as the file is new`,
            async () => {
                const saveFileAck = await saveImage(saveFile, false);
                expect(saveFileAck.success).toBe(true);
                expect(saveFileAck.message ?? '').toEqual('');
            },
            SAVE_FILE_TIMEOUT
        );

        test(
            `the saved image should have the source's RESTFRQ = ${M17_SPECTRAL_HEADER.RESTFRQ}`,
            async () => {
                await assertSavedRestFreq(M17_SPECTRAL_HEADER.RESTFRQ);
            },
            OPEN_FILE_TIMEOUT
        );

        test(
            `SAVE_FILE again, with rest frequency ${assertItem.newRestFreq} and overwrite = false, should fail with "Cannot overwrite existing image." and ask for confirmation`,
            async () => {
                await expect(saveImage(overwrite, false)).rejects.toMatchObject({
                    success: false,
                    message: 'Cannot overwrite existing image.',
                    overwriteConfirmationRequired: true,
                });
            },
            SAVE_FILE_TIMEOUT
        );

        test(
            `the image should be as it was, with RESTFRQ = ${M17_SPECTRAL_HEADER.RESTFRQ}`,
            async () => {
                await assertSavedRestFreq(M17_SPECTRAL_HEADER.RESTFRQ);
            },
            OPEN_FILE_TIMEOUT
        );

        test(
            `SAVE_FILE again with overwrite = true, as the frontend sends once the user confirms, should succeed`,
            async () => {
                const saveFileAck = await saveImage(overwrite, true);
                expect(saveFileAck.success).toBe(true);
                expect(saveFileAck.message ?? '').toEqual('');
            },
            SAVE_FILE_TIMEOUT
        );

        test(
            `the image should now have RESTFRQ = ${assertItem.newRestFreqHeader}`,
            async () => {
                await assertSavedRestFreq(assertItem.newRestFreqHeader);
            },
            OPEN_FILE_TIMEOUT
        );
    });

    afterAll(() => msgController.closeConnection());
});
