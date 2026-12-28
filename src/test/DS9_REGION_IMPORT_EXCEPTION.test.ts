import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    IMPORT_REGION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    REGION_SUBDIRECTORY,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { assertRegionIds } from './RegionHelpers';

/**
 * Imports of DS9 region files which have to fail: IMPORT_REGION_ACK.success = false with a message
 * which says why, and no region set. MessageController rejects an import whose ack fails with the
 * ack's message.
 *
 * M17_SWex_regionSet2_pix.reg and M17_SWex_regionSet2_world.reg each hold two "symbol" lines, a
 * shape DS9 does not have, and no other region. The message shows each line that the backend cannot
 * read, and as no region is left the import fails.
 *
 * After the failures, a valid file is imported: its regions have to start at id 1, as the failed
 * imports must not have set any region.
 */
interface FailingImport {
    description: string;
    importRegion: CARTA.IImportRegion;
    message: string;
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    failingImports: FailingImport[];
    validImport: CARTA.IImportRegion;
    validRegionCount: number;
}

let assertItem: AssertItem = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        fileId: 0,
        hdu: '',
        renderMode: CARTA.RenderMode.RASTER,
    },
    failingImports: [
        {
            description: 'a pixel file of unsupported "symbol" regions',
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet2_pix.reg',
                type: CARTA.FileType.DS9_REG,
                groupId: 0,
            },
            message:
                'Invalid DS9 region syntax: symbol (-123.8, 613.1, .)\n' +
                'Invalid DS9 region syntax: symbol (-133.8pix, 613.1pix, .)\n',
        },
        {
            description: 'a world file of unsupported "symbol" regions',
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet2_world.reg',
                type: CARTA.FileType.DS9_REG,
                groupId: 0,
            },
            message: 'Invalid DS9 region syntax: symbol (275.13653085, -16.17909524, .)\n'.repeat(2),
        },
        {
            description: 'a file which does not exist',
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet_nonexistent.reg',
                type: CARTA.FileType.DS9_REG,
                groupId: 0,
            },
            message: 'Import region failed: File M17_SWex_regionSet_nonexistent.reg does not exist.',
        },
        {
            description: 'neither a file name nor contents',
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: '',
                type: CARTA.FileType.DS9_REG,
                groupId: 0,
            },
            message: 'Import region failed: cannot import by filename or contents.',
        },
    ],
    validImport: {
        directory: REGION_SUBDIRECTORY,
        file: 'M17_SWex_regionSet1_pix_v4.reg',
        type: CARTA.FileType.DS9_REG,
        groupId: 0,
    },
    validRegionCount: 16,
};

describe('DS9_REGION_IMPORT_EXCEPTION: Testing that imports of invalid or missing DS9 region files fail with a message', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image and region directories with it`, async () => {
        await assertBasePath([
            assertItem.openFile,
            ...assertItem.failingImports.map((item) => item.importRegion),
            assertItem.validImport,
        ]);
    });

    test(
        `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
            const openFileAck = await msgController.loadFile(assertItem.openFile);
            await regionHistogramDataStream;

            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileInfo.name).toEqual(assertItem.openFile.file);
        },
        OPEN_FILE_TIMEOUT
    );

    assertItem.failingImports.forEach((failingImport) => {
        const request = failingImport.importRegion;
        test(
            `IMPORT_REGION of ${failingImport.description} should fail within ${IMPORT_REGION_TIMEOUT} ms with "${failingImport.message.trim().replace(/\n/g, ' / ')}"`,
            async () => {
                await expect(
                    msgController.importRegion(request.directory, request.file, request.type, request.groupId)
                ).rejects.toEqual(failingImport.message);
            },
            IMPORT_REGION_TIMEOUT
        );
    });

    describe(`IMPORT_REGION "${assertItem.validImport.file}" after the failures`, () => {
        let importRegionAck: CARTA.IImportRegionAck;

        test(
            `IMPORT_REGION_ACK should arrive within ${IMPORT_REGION_TIMEOUT} ms`,
            async () => {
                const request = assertItem.validImport;
                importRegionAck = await msgController.importRegion(
                    request.directory,
                    request.file,
                    request.type,
                    request.groupId
                );
            },
            IMPORT_REGION_TIMEOUT
        );

        test(`IMPORT_REGION_ACK should succeed with regions 1 to ${assertItem.validRegionCount}, as the failed imports set none`, () => {
            expect(importRegionAck.success).toBe(true);
            expect(importRegionAck.message ?? '').toEqual('');
            assertRegionIds(importRegionAck, 1, assertItem.validRegionCount);
        });
    });

    afterAll(() => msgController.closeConnection());
});
