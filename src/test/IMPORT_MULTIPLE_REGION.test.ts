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
import { assertRegion, assertRegionIds, assertRegionStyle, ExpectedRegion } from './RegionHelpers';

/**
 * Import of several region files into one image, one after another, as the frontend does when several
 * files are selected in its file browser: a CRTF and a DS9 file, each in pixel and in world
 * coordinates, all four holding the same 16 regions.
 *
 * Each import has to add its 16 regions after those already there, with the next 16 ids, and has to
 * give back the regions of its file: the 16 regions of the CRTF pixel file, exactly as float32 from that
 * file, and within 0.06 pixel from the others. The files were written by different CARTA versions, and
 * the world CRTF file differs from the pixel one by up to 0.05 pixel.
 *
 * The DS9 files are the _v4 ones. The older M17_SWex_regionSet1_pix.reg and _world.reg were written by
 * CARTA 1.4, whose DS9 export was off: imported, its regions are 1 to 86 pixels from these.
 *
 * Importing an image file as a region file has to fail with a message.
 */
interface ImportCase {
    importRegion: CARTA.IImportRegion;
    /** Undefined to compare exactly as float32 */
    tolerance?: number;
    regionStyle: CARTA.IRegionStyle;
}

const { POINT, RECTANGLE, ELLIPSE, POLYGON } = CARTA.RegionType;

/** M17_SWex_regionSet1_pix.crtf, whose pixel coordinates count from 0 as CARTA's do */
const REGION_SET_1: ExpectedRegion[] = [
    { regionType: POINT, controlPoints: [{ x: -103.8, y: 613.1 }], rotation: 0 },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -106.4, y: 528.9 },
            { x: 75.1, y: 75.1 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -118, y: 412.4 },
            { x: 137.2, y: 54.4 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -120.6, y: 251.9 },
            { x: 173.5, y: 44 },
        ],
        rotation: 45,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 758.3, y: 635.1 },
            { x: 50.5, y: 50.5 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 749.3, y: 486.2 },
            { x: 29.8, y: 69.9 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 745.4, y: 369.7 },
            { x: 18.1, y: 79 },
        ],
        rotation: 45,
    },
    {
        regionType: POLYGON,
        controlPoints: [
            { x: 757, y: 270.1 },
            { x: 715.6, y: 118.6 },
            { x: 829.5, y: 191.1 },
        ],
        rotation: 0,
    },
    { regionType: POINT, controlPoints: [{ x: 175.8, y: 591.1 }], rotation: 0 },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 168, y: 519.9 },
            { x: 57, y: 57 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 130.5, y: 429.3 },
            { x: 121.7, y: 36.2 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 100.7, y: 284.3 },
            { x: 137.2, y: 36.2 },
        ],
        rotation: 45,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 496.8, y: 574.3 },
            { x: 49.2, y: 49.2 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 533.1, y: 435.7 },
            { x: 25.9, y: 69.9 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 522.7, y: 307.6 },
            { x: 22, y: 80.3 },
        ],
        rotation: 45,
    },
    {
        regionType: POLYGON,
        controlPoints: [
            { x: 491.6, y: 228.6 },
            { x: 416.5, y: 110.8 },
            { x: 586.1, y: 106.9 },
        ],
        rotation: 0,
    },
];

/** The CRTF files' style. CRTF carries a line style, solid here, which the backend gives as [0]. */
const CRTF_STYLE: CARTA.IRegionStyle = { color: 'green', lineWidth: 1, dashList: [0], name: '' };
const DS9_STYLE: CARTA.IRegionStyle = { color: '#2EE6D6', lineWidth: 2, dashList: [], name: '' };
const TOLERANCE = 0.06;

const FILE_ID = 100;

let assertItem: {
    openFile: CARTA.IOpenFile;
    imports: ImportCase[];
    imageAsRegion: CARTA.IImportRegion;
} = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        fileId: FILE_ID,
        hdu: '',
        renderMode: CARTA.RenderMode.RASTER,
    },
    imports: [
        {
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet1_pix.crtf',
                type: CARTA.FileType.CRTF,
                groupId: FILE_ID,
            },
            regionStyle: CRTF_STYLE,
        },
        {
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet1_world.crtf',
                type: CARTA.FileType.CRTF,
                groupId: FILE_ID,
            },
            tolerance: TOLERANCE,
            regionStyle: CRTF_STYLE,
        },
        {
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet1_pix_v4.reg',
                type: CARTA.FileType.DS9_REG,
                groupId: FILE_ID,
            },
            tolerance: TOLERANCE,
            regionStyle: DS9_STYLE,
        },
        {
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet1_world_v4.reg',
                type: CARTA.FileType.DS9_REG,
                groupId: FILE_ID,
            },
            tolerance: TOLERANCE,
            regionStyle: DS9_STYLE,
        },
    ],
    imageAsRegion: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        type: CARTA.FileType.CASA,
        groupId: FILE_ID,
    },
};

describe('IMPORT_MULTIPLE_REGION: Testing the import of several region files into one image, one after another', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image and region directories with it`, async () => {
        await assertBasePath([
            assertItem.openFile,
            ...assertItem.imports.map((item) => item.importRegion),
            assertItem.imageAsRegion,
        ]);
    });

    test(
        `OPEN_FILE_ACK of "${assertItem.openFile.file}" as file ${FILE_ID} and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
            const openFileAck = await msgController.loadFile(assertItem.openFile);
            await regionHistogramDataStream;

            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileId).toEqual(FILE_ID);
            expect(openFileAck.fileInfo.name).toEqual(assertItem.openFile.file);
        },
        OPEN_FILE_TIMEOUT
    );

    assertItem.imports.forEach((importCase, index) => {
        const request = importCase.importRegion;
        const firstRegionId = index * REGION_SET_1.length + 1;
        const lastRegionId = firstRegionId + REGION_SET_1.length - 1;

        describe(`IMPORT_REGION of "${request.file}" (${CARTA.FileType[request.type]})`, () => {
            let importRegionAck: CARTA.IImportRegionAck;

            test(
                `IMPORT_REGION_ACK should succeed within ${IMPORT_REGION_TIMEOUT} ms, with no message and regions ${firstRegionId} to ${lastRegionId}`,
                async () => {
                    importRegionAck = await msgController.importRegion(
                        request.directory,
                        request.file,
                        request.type,
                        request.groupId
                    );
                    expect(importRegionAck.success).toBe(true);
                    expect(importRegionAck.message ?? '').toEqual('');
                    assertRegionIds(importRegionAck, firstRegionId, REGION_SET_1.length);
                },
                IMPORT_REGION_TIMEOUT
            );

            test(`the regions should be the 16 of M17_SWex_regionSet1_pix.crtf, ${importCase.tolerance === undefined ? 'exactly' : `within ${importCase.tolerance} pixel`}, color ${importCase.regionStyle.color} and width ${importCase.regionStyle.lineWidth}`, () => {
                expect(importRegionAck).toBeDefined();
                REGION_SET_1.forEach((expected, regionIndex) => {
                    const regionId = firstRegionId + regionIndex;
                    assertRegion(importRegionAck.regions[regionId], expected, importCase.tolerance);
                    assertRegionStyle(importRegionAck.regionStyles[regionId], importCase.regionStyle);
                });
            });
        });
    });

    test(
        `IMPORT_REGION of the image "${assertItem.imageAsRegion.file}" should fail within ${IMPORT_REGION_TIMEOUT} ms with "Region importer failed."`,
        async () => {
            await expect(
                msgController.importRegion(
                    assertItem.imageAsRegion.directory,
                    assertItem.imageAsRegion.file,
                    assertItem.imageAsRegion.type,
                    assertItem.imageAsRegion.groupId
                )
            ).rejects.toEqual('Region importer failed.');
        },
        IMPORT_REGION_TIMEOUT
    );

    test(
        `IMPORT_REGION of a region file which does not exist should fail within ${IMPORT_REGION_TIMEOUT} ms, naming the file`,
        async () => {
            const { directory, groupId } = assertItem.imageAsRegion;
            await expect(
                msgController.importRegion(directory, 'missing-region.crtf', CARTA.FileType.CRTF, groupId)
            ).rejects.toEqual('Import region failed: File missing-region.crtf does not exist.');
        },
        IMPORT_REGION_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
