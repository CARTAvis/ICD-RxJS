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
    REGION_SUBDIRECTORY,
    SAVE_SUBDIRECTORY,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import {
    assertRegion,
    assertRegionIds,
    assertRegionStyle,
    describeRegion,
    DS9_HEADER_PATTERN,
    ExpectedRegion,
    runFileName,
} from './RegionHelpers';

/**
 * A round trip of a DS9 region file through CARTA: import M17_SWex_testRegions_pix.reg, which holds
 * one region of each kind CARTA can import, export the imported regions in world and in pixel
 * coordinates with the styles they were imported with, as the frontend does, and import both
 * exports again.
 *
 * - The pixel export has to give back the imported file line for line, apart from the backend's
 *   version in the header.
 * - The world export has to hold the same regions with the same properties, in the same order.
 * - Both exports have to import as the same regions, with the same styles.
 *
 * CARTA writes a text annotation as a "# textbox" line and a "# text" line, which import as one
 * ANNTEXT region, so the file's 11 region lines are 10 regions. The vector's end is computed from its
 * length and angle, so control points are compared within 0.0001 pixel for a pixel file, and within
 * 0.001 pixel for the world export, which passes through the coordinate conversion.
 *
 * Each export is written under a name unique to the run, so it is read back only if this run wrote it.
 */
interface ImportedRegion extends ExpectedRegion {
    style: CARTA.IRegionStyle;
}

interface ExportCase {
    exportRegion: CARTA.IExportRegion;
    /** The coordinate system line of the exported file */
    coordinateSystem: string;
    /** Where the regions of the export start when imported again */
    firstRegionId: number;
    tolerance: number;
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    importRegion: CARTA.IImportRegion;
    /** The lines of the file imported */
    fileLines: string[];
    importedRegions: ImportedRegion[];
    exports: ExportCase[];
}

const { RECTANGLE, POLYGON, ELLIPSE, LINE, ANNVECTOR, ANNTEXT, POINT } = CARTA.RegionType;
const PIXEL_TOLERANCE = 0.0001;
const WORLD_TOLERANCE = 0.001;
const LINE_STYLE: CARTA.IRegionStyle = { color: 'green', lineWidth: 1, dashList: [], name: '' };

let assertItem: AssertItem = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        fileId: 0,
        hdu: '',
        renderMode: CARTA.RenderMode.RASTER,
    },
    importRegion: {
        directory: REGION_SUBDIRECTORY,
        file: 'M17_SWex_testRegions_pix.reg',
        type: CARTA.FileType.DS9_REG,
        groupId: 0,
    },
    fileLines: [
        `# Region file format: DS9 CARTA 3.0.0`,
        `global color=green dashlist=8 3 width=1 font="helvetica 10 normal roman" select=1 highlite=1 dash=0 fixed=0 edit=1 move=1 delete=1 include=1 source=1`,
        `image`,
        `box(321.00, 401.00, 40.00, 100.00, 0) # color=green width=1`,
        `box(321.00, 401.00, 100.00, 40.00, 0) # color=green width=1`,
        `box(321.00, 401.00, 200.00, 40.00, 45) # color=green width=1`,
        `polygon(321.00, 401.00, 321.00, 601.00, 401.00, 401.00) # color=green width=1`,
        `circle(321.00, 401.00, 200.00) # color=green width=1`,
        `ellipse(321.00, 401.00, 100.00, 20.00, 135) # color=green width=1`,
        `line(321.00, 401.00, 321.00, 301.00) # color=green width=1`,
        `# vector(321.00, 401.00, 70.71, 45.00) color=green width=1 vector=1`,
        `# textbox(321.00, 401.00, 0.00, 0.00, 0) align=center`,
        `# text(321.00, 401.00) color=green width=1 font="helvetica 20 normal roman" text={CARTA REGION TEST}`,
        `point(321.00, 301.00) # color=green width=1`,
        ``,
    ],
    importedRegions: [
        {
            regionType: RECTANGLE,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 40, y: 100 },
            ],
            rotation: 0,
            style: LINE_STYLE,
        },
        {
            regionType: RECTANGLE,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 100, y: 40 },
            ],
            rotation: 0,
            style: LINE_STYLE,
        },
        {
            regionType: RECTANGLE,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 200, y: 40 },
            ],
            rotation: 45,
            style: LINE_STYLE,
        },
        {
            regionType: POLYGON,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 320, y: 600 },
                { x: 400, y: 400 },
            ],
            rotation: 0,
            style: LINE_STYLE,
        },
        // A circle
        {
            regionType: ELLIPSE,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 200, y: 200 },
            ],
            rotation: 0,
            style: LINE_STYLE,
        },
        // DS9 angle 135
        {
            regionType: ELLIPSE,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 100, y: 20 },
            ],
            rotation: 45,
            style: LINE_STYLE,
        },
        {
            regionType: LINE,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 320, y: 300 },
            ],
            rotation: 0,
            style: LINE_STYLE,
        },
        // Length 70.71 at 45 degrees from (320, 400)
        {
            regionType: ANNVECTOR,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 320 + 70.71 * Math.SQRT1_2, y: 400 + 70.71 * Math.SQRT1_2 },
            ],
            rotation: 0,
            style: { ...LINE_STYLE, annotationStyle: { font: 'Helvetica', fontSize: 10, fontStyle: 'normal' } },
        },
        // The textbox line, with the text and font of the text line; size 0 lets the frontend size it
        {
            regionType: ANNTEXT,
            controlPoints: [
                { x: 320, y: 400 },
                { x: 0, y: 0 },
            ],
            rotation: 0,
            style: {
                ...LINE_STYLE,
                annotationStyle: {
                    textLabel0: 'CARTA REGION TEST',
                    font: 'Helvetica',
                    fontSize: 20,
                    fontStyle: 'normal',
                },
            },
        },
        {
            regionType: POINT,
            controlPoints: [{ x: 320, y: 300 }],
            rotation: 0,
            style: LINE_STYLE,
        },
    ],
    exports: [
        {
            exportRegion: {
                directory: SAVE_SUBDIRECTORY,
                file: runFileName('M17_SWex_testRegions_pix_export_to_world.reg'),
                type: CARTA.FileType.DS9_REG,
                coordType: CARTA.CoordinateType.WORLD,
                fileId: 0,
            },
            coordinateSystem: 'icrs',
            firstRegionId: 11,
            tolerance: WORLD_TOLERANCE,
        },
        {
            exportRegion: {
                directory: SAVE_SUBDIRECTORY,
                file: runFileName('M17_SWex_testRegions_pix_export_to_pix.reg'),
                type: CARTA.FileType.DS9_REG,
                coordType: CARTA.CoordinateType.PIXEL,
                fileId: 0,
            },
            coordinateSystem: 'image',
            firstRegionId: 21,
            tolerance: PIXEL_TOLERANCE,
        },
    ],
};

/** A region line with its parameters taken out, e.g. "box() # color=green width=1" */
function withoutParameters(line: string): string {
    return line.replace(/\([^)]*\)/, '()');
}

function assertImportedRegions(ack: CARTA.IImportRegionAck, firstRegionId: number, tolerance: number) {
    assertItem.importedRegions.forEach((expected, index) => {
        assertRegion(ack.regions[firstRegionId + index], expected, tolerance);
        assertRegionStyle(ack.regionStyles[firstRegionId + index], expected.style);
    });
}

describe('DS9_REGION_IMPORT_EXPORT: Testing a round trip of a DS9 region file through import and export', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image, region and save directories with it`, async () => {
        await assertBasePath([
            assertItem.openFile,
            assertItem.importRegion,
            ...assertItem.exports.map((item) => item.exportRegion),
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

    let importRegionAck: CARTA.IImportRegionAck;
    describe(`IMPORT_REGION "${assertItem.importRegion.file}"`, () => {
        test(
            `IMPORT_REGION_ACK should arrive within ${IMPORT_REGION_TIMEOUT} ms`,
            async () => {
                const request = assertItem.importRegion;
                importRegionAck = await msgController.importRegion(
                    request.directory,
                    request.file,
                    request.type,
                    request.groupId
                );
            },
            IMPORT_REGION_TIMEOUT
        );

        test(`IMPORT_REGION_ACK should succeed with no message, and hold regions 1 to ${assertItem.importedRegions.length}`, () => {
            expect(importRegionAck.success).toBe(true);
            expect(importRegionAck.message ?? '').toEqual('');
            assertRegionIds(importRegionAck, 1, assertItem.importedRegions.length);
        });

        assertItem.importedRegions.forEach((expected, index) => {
            test(`region ${index + 1} should be ${describeRegion(expected)}, color ${expected.style.color}, width ${expected.style.lineWidth}`, () => {
                assertRegion(importRegionAck.regions[index + 1], expected, PIXEL_TOLERANCE);
                assertRegionStyle(importRegionAck.regionStyles[index + 1], expected.style);
            });
        });
    });

    assertItem.exports.forEach((exportCase) => {
        const request = exportCase.exportRegion;
        const coordinates = CARTA.CoordinateType[request.coordType];
        const lastRegionId = exportCase.firstRegionId + assertItem.importedRegions.length - 1;

        describe(`EXPORT_REGION in ${coordinates} coordinates to "${request.file}"`, () => {
            test(
                `EXPORT_REGION_ACK should succeed within ${EXPORT_REGION_TIMEOUT} ms, with no message and no contents`,
                async () => {
                    // The styles the regions were imported with, as the frontend keeps them
                    const regionStyles = new Map<number, CARTA.IRegionStyle>(
                        Object.entries(importRegionAck.regionStyles).map(([id, style]) => [Number(id), style])
                    );
                    const exportRegionAck = await msgController.exportRegion(
                        request.directory,
                        request.file,
                        request.type,
                        request.coordType,
                        request.fileId,
                        regionStyles
                    );
                    expect(exportRegionAck.success).toBe(true);
                    expect(exportRegionAck.message ?? '').toEqual('');
                    expect(exportRegionAck.contents ?? []).toEqual([]);
                },
                EXPORT_REGION_TIMEOUT
            );

            test(
                `the file should hold the imported file's region lines, in ${exportCase.coordinateSystem} coordinates`,
                async () => {
                    const info = await msgController.getRegionFileInfo(request.directory, request.file);
                    expect(info.success).toBe(true);
                    expect(info.fileInfo.type).toEqual(CARTA.FileType.DS9_REG);

                    const [header, ...lines] = info.contents;
                    const [, ...expectedLines] = assertItem.fileLines;
                    expect(header).toMatch(DS9_HEADER_PATTERN);
                    if (request.coordType === CARTA.CoordinateType.PIXEL) {
                        expect(lines).toEqual(expectedLines);
                    } else {
                        expect(lines.map(withoutParameters)).toEqual(
                            expectedLines.map((line) =>
                                line === 'image' ? exportCase.coordinateSystem : withoutParameters(line)
                            )
                        );
                    }
                },
                READ_FILE_TIMEOUT
            );

            describe(`IMPORT_REGION of the exported file`, () => {
                let reimportAck: CARTA.IImportRegionAck;

                test(
                    `IMPORT_REGION_ACK should arrive within ${IMPORT_REGION_TIMEOUT} ms`,
                    async () => {
                        reimportAck = await msgController.importRegion(
                            request.directory,
                            request.file,
                            CARTA.FileType.DS9_REG,
                            request.fileId
                        );
                    },
                    IMPORT_REGION_TIMEOUT
                );

                test(`IMPORT_REGION_ACK should succeed with regions ${exportCase.firstRegionId} to ${lastRegionId}, the imported regions and styles within ${exportCase.tolerance} pixel`, () => {
                    expect(reimportAck.success).toBe(true);
                    expect(reimportAck.message ?? '').toEqual('');
                    assertRegionIds(reimportAck, exportCase.firstRegionId, assertItem.importedRegions.length);
                    assertImportedRegions(reimportAck, exportCase.firstRegionId, exportCase.tolerance);
                });
            });
        });
    });

    afterAll(() => msgController.closeConnection());
});
