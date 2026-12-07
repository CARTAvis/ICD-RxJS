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

/**
 * Import of DS9 region files written by CARTA: the same 16 regions of M17_SWex, saved once in world
 * (icrs) and once in pixel (image) coordinates. DS9_REGION_INFO checks the lines of both files.
 *
 * What the backend's DS9 importer does with each line, and so what the expected regions are:
 *
 *   - Pixel coordinates in a DS9 file start at 1 and CARTA's at 0, so a centre or vertex in the
 *     pixel file is one less in IMPORT_REGION_ACK. Sizes and radii are kept as they are.
 *   - A box keeps its angle as its rotation.
 *   - A circle becomes an ellipse with both radii equal, and rotation 0.
 *   - An ellipse with unequal radii has its DS9 angle less 90 as its rotation: DS9 measures from the
 *     first radius and CARTA from the second, so 90 becomes 0 and 135 becomes 45.
 *   - A world coordinate or arcsecond length is converted with the image's coordinate system, at
 *     0.4" per pixel.
 *   - The style comes from the line's properties: color=#2EE6D6 width=2, and no dash list, as the
 *     global properties have dash=0.
 *
 * The control points travel as float32. The pixel file's values are compared exactly, as float32;
 * the world file's, which pass through the coordinate conversion, within 0.0005 pixel.
 */
interface ExpectedRegion {
    regionType: CARTA.RegionType;
    /** Centre, then size, for a rectangle or ellipse; the point or vertices otherwise */
    controlPoints: CARTA.IPoint[];
    rotation: number;
}

interface ImportCase {
    importRegion: CARTA.IImportRegion;
    /** The id of the first region; ids go on from those of the regions already imported */
    firstRegionId: number;
    regions: ExpectedRegion[];
    /** Float32-exact if undefined, otherwise toBeCloseTo with this many digits */
    precisionDigits?: number;
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    imports: ImportCase[];
}

const { POINT, RECTANGLE, ELLIPSE, POLYGON } = CARTA.RegionType;

/** The 16 regions in CARTA's pixel coordinates, read from M17_SWex_regionSet1_pix_v4.reg */
const REGION_SET_1: ExpectedRegion[] = [
    // point(-102.80, 614.10)
    { regionType: POINT, controlPoints: [{ x: -103.8, y: 613.1 }], rotation: 0 },
    // box(-105.40, 529.90, 75.10, 75.10, 0)
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -106.4, y: 528.9 },
            { x: 75.1, y: 75.1 },
        ],
        rotation: 0,
    },
    // box(-117.00, 413.40, 137.20, 54.40, 0)
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -118.0, y: 412.4 },
            { x: 137.2, y: 54.4 },
        ],
        rotation: 0,
    },
    // box(-119.60, 252.90, 173.50, 44.00, 45)
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: -120.6, y: 251.9 },
            { x: 173.5, y: 44.0 },
        ],
        rotation: 45,
    },
    // circle(759.30, 636.10, 50.50)
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 758.3, y: 635.1 },
            { x: 50.5, y: 50.5 },
        ],
        rotation: 0,
    },
    // ellipse(750.30, 487.20, 29.80, 69.90, 90)
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 749.3, y: 486.2 },
            { x: 29.8, y: 69.9 },
        ],
        rotation: 0,
    },
    // ellipse(746.40, 370.70, 18.10, 79.00, 135)
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 745.4, y: 369.7 },
            { x: 18.1, y: 79.0 },
        ],
        rotation: 45,
    },
    // polygon(758.00, 271.10, 716.60, 119.60, 830.50, 192.10)
    {
        regionType: POLYGON,
        controlPoints: [
            { x: 757.0, y: 270.1 },
            { x: 715.6, y: 118.6 },
            { x: 829.5, y: 191.1 },
        ],
        rotation: 0,
    },
    // point(176.80, 592.10)
    { regionType: POINT, controlPoints: [{ x: 175.8, y: 591.1 }], rotation: 0 },
    // box(169.00, 520.90, 57.00, 57.00, 0)
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 168.0, y: 519.9 },
            { x: 57.0, y: 57.0 },
        ],
        rotation: 0,
    },
    // box(131.50, 430.30, 121.70, 36.21, 0)
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 130.5, y: 429.3 },
            { x: 121.7, y: 36.21 },
        ],
        rotation: 0,
    },
    // box(101.70, 285.30, 137.20, 36.20, 45)
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 100.7, y: 284.3 },
            { x: 137.2, y: 36.2 },
        ],
        rotation: 45,
    },
    // circle(497.80, 575.30, 49.20)
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 496.8, y: 574.3 },
            { x: 49.2, y: 49.2 },
        ],
        rotation: 0,
    },
    // ellipse(534.10, 436.70, 25.90, 69.90, 90)
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 533.1, y: 435.7 },
            { x: 25.9, y: 69.9 },
        ],
        rotation: 0,
    },
    // ellipse(523.70, 308.60, 22.00, 80.30, 135)
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 522.7, y: 307.6 },
            { x: 22.0, y: 80.3 },
        ],
        rotation: 45,
    },
    // polygon(492.60, 229.60, 417.50, 111.80, 587.10, 107.90)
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

/**
 * The same regions as the world file holds them. They differ in one value: the pixel file rounds
 * the height of the 11th region to 36.21, where the world file's 14.4832" is 36.208 pixels.
 */
const REGION_SET_1_WORLD: ExpectedRegion[] = REGION_SET_1.map((region, index) =>
    index === 10 ? { ...region, controlPoints: [region.controlPoints[0], { x: 121.7, y: 36.208 }] } : region
);

const REGION_STYLE: CARTA.IRegionStyle = { color: '#2EE6D6', lineWidth: 2, dashList: [], name: '' };

let assertItem: AssertItem = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        fileId: 0,
        hdu: '',
        renderMode: CARTA.RenderMode.RASTER,
    },
    imports: [
        {
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet1_world_v4.reg',
                type: CARTA.FileType.DS9_REG,
                groupId: 0,
            },
            firstRegionId: 1,
            regions: REGION_SET_1_WORLD,
            precisionDigits: 3,
        },
        {
            importRegion: {
                directory: REGION_SUBDIRECTORY,
                file: 'M17_SWex_regionSet1_pix_v4.reg',
                type: CARTA.FileType.DS9_REG,
                groupId: 0,
            },
            firstRegionId: 17,
            regions: REGION_SET_1,
        },
    ],
};

function assertCloseTo(actual: number, expected: number, precisionDigits?: number) {
    if (precisionDigits === undefined) {
        expect(actual).toEqual(Math.fround(expected));
    } else {
        expect(actual).toBeCloseTo(expected, precisionDigits);
    }
}

function describeRegion(region: ExpectedRegion): string {
    const points = region.controlPoints.map((point) => `(${point.x}, ${point.y})`).join(', ');
    return `${CARTA.RegionType[region.regionType]} [${points}], rotation ${region.rotation}`;
}

describe('DS9_REGION_IMPORT_INTERNAL: Testing import of DS9 region files written by CARTA', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image and region directories with it`, async () => {
        await assertBasePath([assertItem.openFile, ...assertItem.imports.map((item) => item.importRegion)]);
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

    assertItem.imports.forEach((importCase) => {
        const request = importCase.importRegion;
        const lastRegionId = importCase.firstRegionId + importCase.regions.length - 1;

        describe(`IMPORT_REGION "${request.file}"`, () => {
            let importRegionAck: CARTA.IImportRegionAck;

            test(
                `IMPORT_REGION_ACK should arrive within ${IMPORT_REGION_TIMEOUT} ms`,
                async () => {
                    importRegionAck = await msgController.importRegion(
                        request.directory,
                        request.file,
                        request.type,
                        request.groupId
                    );
                },
                IMPORT_REGION_TIMEOUT
            );

            test(`IMPORT_REGION_ACK should succeed with no message`, () => {
                expect(importRegionAck.success).toBe(true);
                expect(importRegionAck.message ?? '').toEqual('');
            });

            test(`IMPORT_REGION_ACK should hold regions ${importCase.firstRegionId} to ${lastRegionId}, each with a style`, () => {
                const expectedIds = importCase.regions.map((_, index) => String(importCase.firstRegionId + index));
                expect(Object.keys(importRegionAck.regions)).toEqual(expectedIds);
                expect(Object.keys(importRegionAck.regionStyles)).toEqual(expectedIds);
            });

            importCase.regions.forEach((expected, index) => {
                const regionId = importCase.firstRegionId + index;
                test(`region ${regionId} should be ${describeRegion(expected)}, color ${REGION_STYLE.color}, width ${REGION_STYLE.lineWidth}`, () => {
                    const region = importRegionAck.regions[regionId];
                    expect(region.regionType).toEqual(expected.regionType);
                    assertCloseTo(region.rotation, expected.rotation, importCase.precisionDigits);
                    expect(region.controlPoints.length).toEqual(expected.controlPoints.length);
                    region.controlPoints.forEach((point, pointIndex) => {
                        assertCloseTo(point.x, expected.controlPoints[pointIndex].x, importCase.precisionDigits);
                        assertCloseTo(point.y, expected.controlPoints[pointIndex].y, importCase.precisionDigits);
                    });

                    const style = importRegionAck.regionStyles[regionId];
                    expect(style.color).toEqual(REGION_STYLE.color);
                    expect(style.lineWidth).toEqual(REGION_STYLE.lineWidth);
                    expect(style.dashList).toEqual(REGION_STYLE.dashList);
                    expect(style.name).toEqual(REGION_STYLE.name);
                });
            });
        });
    });

    afterAll(() => msgController.closeConnection());
});
