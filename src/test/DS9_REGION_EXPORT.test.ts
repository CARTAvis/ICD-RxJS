import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    EXPORT_REGION_TIMEOUT,
    IMPORT_REGION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    runFileName,
    SAVE_SUBDIRECTORY,
    SET_REGION_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import {
    assertRegion,
    assertRegionIds,
    assertRegionStyle,
    describeRegion,
    DS9_GLOBAL_LINE,
    DS9_HEADER_PATTERN,
    ExpectedRegion,
} from './RegionHelpers';

/**
 * Export of regions drawn in CARTA to DS9 region files: 16 regions are set with SET_REGION, as the
 * frontend does when they are drawn, exported in world and in pixel coordinates, and imported
 * again.
 *
 * What the backend's DS9 exporter writes for each region:
 *
 *   - Centres and vertices are one more in a pixel file, as DS9 counts pixels from 1, and every
 *     value has 2 decimals. In a world file, centres and vertices are in degrees and sizes in
 *     arcseconds, at 0.4" per pixel.
 *   - A box keeps its rotation as its angle.
 *   - An ellipse with equal radii is a circle. Otherwise its angle is its rotation plus 90, so 0
 *     becomes 90 and 45 becomes 135.
 *   - The style becomes the line's properties: "# color=#2EE6D6 width=2".
 *
 * Imported again, the regions have to be the ones set: within 0.001 pixel from the world file, and
 * within 0.005 pixel from the pixel file, whose values are rounded to 2 decimals.
 *
 * The frontend asks before it overwrites a file: EXPORT_REGION with overwrite = false to an existing
 * file has to fail and ask for confirmation, and leave the file as it was. The refused export sends
 * one region in another style, so a file written anyway would read differently.
 *
 * Each file is written under a name unique to the run, so it is read back only if this run wrote it.
 */
interface ExportCase {
    exportRegion: CARTA.IExportRegion;
    /** The lines of the exported file after the header, or, for a world file, the region names */
    expectedLines: string[];
    /** Where the regions of the export start when imported again */
    firstRegionId: number;
    tolerance: number;
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    regions: ExpectedRegion[];
    regionStyle: CARTA.IRegionStyle;
    /** The style of the export which may not overwrite the file */
    refusedStyle: CARTA.IRegionStyle;
    exports: ExportCase[];
}

const { POINT, RECTANGLE, ELLIPSE, POLYGON } = CARTA.RegionType;
const STYLE_PROPERTIES = '# color=#2EE6D6 width=2';

const REGIONS: ExpectedRegion[] = [
    { regionType: POINT, controlPoints: [{ x: -109.579, y: 618.563 }], rotation: 0 },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -114.748, y: 508.708 },
            { x: 90.468, y: 90.468 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -114.748, y: 332.941 },
            { x: 170.597, y: 64.62 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -126.38, y: 167.512 },
            { x: 149.919, y: 38.772 },
        ],
        rotation: 45,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 758.918, y: 634.071 },
            { x: 62.035, y: 62.035 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 751.163, y: 444.088 },
            { x: 29.725, y: 93.053 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 749.871, y: 290.291 },
            { x: 25.848, y: 84.006 },
        ],
        rotation: 45,
    },
    {
        regionType: POLYGON,
        controlPoints: [
            { x: 757.626, y: 184.314 },
            { x: 698.175, y: 66.7051 },
            { x: 831.293, y: 106.769 },
        ],
        rotation: 0,
    },
    { regionType: POINT, controlPoints: [{ x: 199.306, y: 565.574 }], rotation: 0 },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 192.844, y: 473.813 },
            { x: 67.205, y: 67.205 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 174.75, y: 360.081 },
            { x: 118.901, y: 46.526 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 204.475, y: 254.104 },
            { x: 121.486, y: 46.526 },
        ],
        rotation: 45,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 415.138, y: 553.942 },
            { x: 45.234, y: 45.234 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 406.091, y: 423.409 },
            { x: 20.678, y: 68.497 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 399.629, y: 331.648 },
            { x: 19.386, y: 71.082 },
        ],
        rotation: 45,
    },
    {
        regionType: POLYGON,
        controlPoints: [
            { x: 416.43, y: 229.548 },
            { x: 335.008, y: 92.553 },
            { x: 513.361, y: 135.202 },
        ],
        rotation: 0,
    },
];

/** The DS9 region name of each region, in order */
const REGION_NAMES = REGIONS.map((region, index) => {
    if (region.regionType === ELLIPSE) {
        const radii = region.controlPoints[1];
        return radii.x === radii.y ? 'circle' : 'ellipse';
    }
    return { [POINT]: 'point', [RECTANGLE]: 'box', [POLYGON]: 'polygon' }[region.regionType];
});

let assertItem: AssertItem = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        fileId: 0,
        hdu: '',
        renderMode: CARTA.RenderMode.RASTER,
    },
    regions: REGIONS,
    regionStyle: { color: '#2EE6D6', lineWidth: 2, dashList: [], name: '' },
    refusedStyle: { color: '#FF0000', lineWidth: 5, dashList: [4, 2], name: '' },
    exports: [
        {
            exportRegion: {
                directory: SAVE_SUBDIRECTORY,
                file: runFileName('M17_SWex_handMadeRegions_world.reg'),
                type: CARTA.FileType.DS9_REG,
                coordType: CARTA.CoordinateType.WORLD,
                fileId: 0,
            },
            expectedLines: [
                DS9_GLOBAL_LINE,
                'icrs',
                ...REGION_NAMES.map((name) => `${name}() ${STYLE_PROPERTIES}`),
                '',
            ],
            firstRegionId: 17,
            tolerance: 0.001,
        },
        {
            exportRegion: {
                directory: SAVE_SUBDIRECTORY,
                file: runFileName('M17_SWex_handMadeRegions_pix.reg'),
                type: CARTA.FileType.DS9_REG,
                coordType: CARTA.CoordinateType.PIXEL,
                fileId: 0,
            },
            expectedLines: [
                DS9_GLOBAL_LINE,
                'image',
                ...[
                    'point(-108.58, 619.56)',
                    'box(-113.75, 509.71, 90.47, 90.47, 0)',
                    'box(-113.75, 333.94, 170.60, 64.62, 0)',
                    'box(-125.38, 168.51, 149.92, 38.77, 45)',
                    'circle(759.92, 635.07, 62.03)',
                    'ellipse(752.16, 445.09, 29.73, 93.05, 90)',
                    'ellipse(750.87, 291.29, 25.85, 84.01, 135)',
                    'polygon(758.63, 185.31, 699.17, 67.71, 832.29, 107.77)',
                    'point(200.31, 566.57)',
                    'box(193.84, 474.81, 67.21, 67.21, 0)',
                    'box(175.75, 361.08, 118.90, 46.53, 0)',
                    'box(205.48, 255.10, 121.49, 46.53, 45)',
                    'circle(416.14, 554.94, 45.23)',
                    'ellipse(407.09, 424.41, 20.68, 68.50, 90)',
                    'ellipse(400.63, 332.65, 19.39, 71.08, 135)',
                    'polygon(417.43, 230.55, 336.01, 93.55, 514.36, 136.20)',
                ].map((region) => `${region} ${STYLE_PROPERTIES}`),
                '',
            ],
            firstRegionId: 33,
            tolerance: 0.005 + 0.0001,
        },
    ],
};

function regionStyles(): Map<number, CARTA.IRegionStyle> {
    return new Map(assertItem.regions.map((_, index) => [index + 1, assertItem.regionStyle]));
}

/** A region line with its parameters taken out, e.g. "box() # color=#2EE6D6 width=2" */
function withoutParameters(line: string): string {
    return line.replace(/\([^)]*\)/, '()');
}

describe('DS9_REGION_EXPORT: Testing export of regions to DS9 region files', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image and save directories with it`, async () => {
        await assertBasePath([assertItem.openFile, ...assertItem.exports.map((item) => item.exportRegion)]);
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

    test(
        `SET_REGION_ACK should succeed for each of the ${REGIONS.length} regions, with ids 1 to ${REGIONS.length}`,
        async () => {
            const regionIds: number[] = [];
            for (const region of assertItem.regions) {
                const setRegionAck = await msgController.setRegion(0, -1, region);
                expect(setRegionAck.success).toBe(true);
                regionIds.push(setRegionAck.regionId);
            }
            expect(regionIds).toEqual(assertItem.regions.map((_, index) => index + 1));
        },
        SET_REGION_TIMEOUT
    );

    assertItem.exports.forEach((exportCase) => {
        const request = exportCase.exportRegion;
        const coordinates = CARTA.CoordinateType[request.coordType];
        const lastRegionId = exportCase.firstRegionId + assertItem.regions.length - 1;
        let exportedContents: string[];

        describe(`EXPORT_REGION in ${coordinates} coordinates to "${request.file}"`, () => {
            test(
                `EXPORT_REGION_ACK should succeed within ${EXPORT_REGION_TIMEOUT} ms, with no message and no contents`,
                async () => {
                    const exportRegionAck = await msgController.exportRegion(
                        request.directory,
                        request.file,
                        request.type,
                        request.coordType,
                        request.fileId,
                        regionStyles()
                    );
                    expect(exportRegionAck.success).toBe(true);
                    expect(exportRegionAck.message ?? '').toEqual('');
                    expect(exportRegionAck.contents ?? []).toEqual([]);
                },
                EXPORT_REGION_TIMEOUT
            );

            test(
                request.coordType === CARTA.CoordinateType.PIXEL
                    ? `the file should hold the DS9 header and the ${REGIONS.length} regions, line for line`
                    : `the file should hold the DS9 header and the ${REGIONS.length} regions, as ${REGION_NAMES.join(', ')}`,
                async () => {
                    const info = await msgController.getRegionFileInfo(request.directory, request.file);
                    expect(info.success).toBe(true);
                    expect(info.fileInfo.type).toEqual(CARTA.FileType.DS9_REG);
                    exportedContents = info.contents;

                    const [header, ...lines] = info.contents;
                    expect(header).toMatch(DS9_HEADER_PATTERN);
                    if (request.coordType === CARTA.CoordinateType.PIXEL) {
                        expect(lines).toEqual(exportCase.expectedLines);
                    } else {
                        expect(lines.map(withoutParameters)).toEqual(exportCase.expectedLines);
                    }
                },
                READ_FILE_TIMEOUT
            );

            test(
                `EXPORT_REGION of region 1 in another style to the same file, with overwrite = false, should fail and ask for confirmation`,
                async () => {
                    await expect(
                        msgController.exportRegion(
                            request.directory,
                            request.file,
                            request.type,
                            request.coordType,
                            request.fileId,
                            new Map([[1, assertItem.refusedStyle]]),
                            false
                        )
                    ).rejects.toMatchObject({
                        success: false,
                        message: 'Export region failed: cannot overwrite existing file.',
                        overwriteConfirmationRequired: true,
                    });
                },
                EXPORT_REGION_TIMEOUT
            );

            test(
                `the file should be as it was before the refused export`,
                async () => {
                    expect(exportedContents).toBeDefined();
                    const info = await msgController.getRegionFileInfo(request.directory, request.file);
                    expect(info.success).toBe(true);
                    expect(info.contents).toEqual(exportedContents);
                },
                READ_FILE_TIMEOUT
            );

            describe(`IMPORT_REGION of the exported file`, () => {
                let importRegionAck: CARTA.IImportRegionAck;

                test(
                    `IMPORT_REGION_ACK should arrive within ${IMPORT_REGION_TIMEOUT} ms`,
                    async () => {
                        importRegionAck = await msgController.importRegion(
                            request.directory,
                            request.file,
                            CARTA.FileType.DS9_REG,
                            request.fileId
                        );
                    },
                    IMPORT_REGION_TIMEOUT
                );

                test(`IMPORT_REGION_ACK should succeed with regions ${exportCase.firstRegionId} to ${lastRegionId}`, () => {
                    expect(importRegionAck.success).toBe(true);
                    expect(importRegionAck.message ?? '').toEqual('');
                    assertRegionIds(importRegionAck, exportCase.firstRegionId, assertItem.regions.length);
                });

                assertItem.regions.forEach((expected, index) => {
                    const regionId = exportCase.firstRegionId + index;
                    test(`region ${regionId} should be region ${index + 1}, ${describeRegion(expected)}, within ${exportCase.tolerance} pixel`, () => {
                        assertRegion(importRegionAck.regions[regionId], expected, exportCase.tolerance);
                        assertRegionStyle(importRegionAck.regionStyles[regionId], assertItem.regionStyle);
                    });
                });
            });
        });
    });

    afterAll(() => msgController.closeConnection());
});
