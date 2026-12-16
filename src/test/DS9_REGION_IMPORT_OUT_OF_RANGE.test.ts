import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    IMPORT_REGION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';

/**
 * Imports of DS9 region contents with a number that does not fit in a double, or a text angle that is
 * not a number. The backend used to exit on them (CARTAvis/carta-backend#1722). It has to reject the
 * region with a message, import the other regions of the same contents, and keep running.
 */
interface FailingImport {
    description: string;
    contents: string[];
    message: string;
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    failingImports: FailingImport[];
    partialImport: string[];
    partialMessage: string;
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
            description: 'a circle with a radius above the range of a double',
            contents: ['image\n', 'circle(10,10,1e999)\n'],
            message: 'ellipse invalid parameter 1e999, out of range.\nInvalid DS9 region syntax: circle\n',
        },
        {
            description: 'an ellipse with a radius below the range of a double',
            contents: ['image\n', 'ellipse(20,20,1e-999,3)\n'],
            message: 'ellipse invalid parameter 1e-999, out of range.\nInvalid DS9 region syntax: ellipse\n',
        },
        {
            description: 'a text whose angle is not a number',
            contents: ['image\n', '# text(10,10) textangle=abc text={a}\n'],
            message: 'text invalid parameter textangle=abc.\nInvalid DS9 region syntax: text\n',
        },
    ],
    partialImport: ['image\n', 'circle(10,10,1e999)\n', 'circle(20,20,5)\n'],
    partialMessage: 'ellipse invalid parameter 1e999, out of range.\nInvalid DS9 region syntax: circle\n',
};

describe('DS9_REGION_IMPORT_OUT_OF_RANGE: Testing that DS9 region numbers out of range are rejected and the backend keeps running', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directory with it`, async () => {
        await assertBasePath([assertItem.openFile]);
    });

    test(
        `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
            const openFileAck = await msgController.loadFile(assertItem.openFile);
            await regionHistogramDataStream;

            expect(openFileAck.success).toBe(true);
        },
        OPEN_FILE_TIMEOUT
    );

    assertItem.failingImports.forEach((failingImport) => {
        test(
            `IMPORT_REGION of ${failingImport.description} should fail within ${IMPORT_REGION_TIMEOUT} ms with "${failingImport.message.trim().replace(/\n/g, ' / ')}"`,
            async () => {
                await expect(
                    msgController.importRegion(
                        '',
                        '',
                        CARTA.FileType.DS9_REG,
                        assertItem.openFile.fileId,
                        failingImport.contents
                    )
                ).rejects.toEqual(failingImport.message);
            },
            IMPORT_REGION_TIMEOUT
        );
    });

    test(
        `IMPORT_REGION of an invalid circle and a valid circle should import the valid one within ${IMPORT_REGION_TIMEOUT} ms`,
        async () => {
            const importRegionAck = await msgController.importRegion(
                '',
                '',
                CARTA.FileType.DS9_REG,
                assertItem.openFile.fileId,
                assertItem.partialImport
            );

            expect(importRegionAck.success).toBe(true);
            expect(importRegionAck.message).toEqual(assertItem.partialMessage);
            const regions = Object.values(importRegionAck.regions);
            expect(regions.length).toEqual(1);
            expect(regions[0].regionType).toEqual(CARTA.RegionType.ELLIPSE);
            expect(regions[0].controlPoints[1]).toEqual({ x: 5, y: 5 });
        },
        IMPORT_REGION_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
