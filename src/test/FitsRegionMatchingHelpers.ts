import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    EXPORT_REGION_TIMEOUT,
    imageFormats,
    IMPORT_REGION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    runFileName,
    SAVE_SUBDIRECTORY,
    SET_REGION_TIMEOUT,
    TEST_SERVER_URL,
} from './CommonHelpers';
import { assertRegion, assertRegionIds, describeRegion, ExpectedRegion } from './RegionHelpers';

/**
 * The round trip of FITS_REGION_EXPORT_IMPORT_MATCHING (CRTF) and FITS_DS9_REGION_EXPORT_IMPORT_MATCHING
 * (DS9): regions set on an image are exported in world coordinates and imported again, and have to come
 * back where they were set. It runs on M17_SWex as FITS, CASA and HDF5, each in a session of its own and
 * with an export file of its own.
 *
 * The world coordinates are what the image's WCS gives, which is the FITS header's in all three formats. The exporters write positions in degrees to
 * 8 (CRTF) or 9 (DS9) decimals, and sizes in arcseconds to 4 decimals. At 0.4" per pixel, that is at most
 * 0.00013 pixel, and the control points travel as float32, which adds 0.00003 pixel at 600. So the
 * regions have to come back within 0.0005 pixel, and rotations within 0.0005 degree. A writer which kept
 * 6 decimals of a degree, for one, would move them by up to 0.009 pixel.
 */

const { POINT, RECTANGLE, ELLIPSE, POLYGON } = CARTA.RegionType;

export const FITS_MATCHING_TOLERANCE = 0.0005;

/** The regions set, in the order of their ids 1 to 6 */
export const FITS_MATCHING_REGIONS: ExpectedRegion[] = [
    { regionType: POINT, controlPoints: [{ x: 262.071716, y: 377.173907 }], rotation: 0 },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 224.531619, y: 503.871734 },
            { x: 154.8529, y: 319.090825 },
        ],
        rotation: 0,
    },
    {
        regionType: RECTANGLE,
        controlPoints: [
            { x: 120.337412, y: 180.556298 },
            { x: 63.217853, y: 21.904571 },
        ],
        rotation: 30.5,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 405.191764, y: 628.238373 },
            { x: 105.581523, y: 79.772706 },
        ],
        rotation: 0,
    },
    {
        regionType: ELLIPSE,
        controlPoints: [
            { x: 560.828193, y: 452.093527 },
            { x: 34.416208, y: 12.583119 },
        ],
        rotation: 30.5,
    },
    {
        regionType: POLYGON,
        controlPoints: [
            { x: 419.270873, y: 367.788882 },
            { x: 330.113142, y: 285.66992 },
            { x: 431.002154, y: 177.74214 },
        ],
        rotation: 0,
    },
];

/** The style every region is exported in, which the import has to give back */
export const FITS_MATCHING_STYLE: CARTA.IRegionStyle = { color: '#2EE6D6', lineWidth: 2, dashList: [], name: '' };

export interface FitsMatchingCase {
    /** The title of the test file's describe block */
    title: string;
    type: CARTA.FileType;
    /** The exported file's name, before runFileName makes it unique to the run */
    file: string;
    /** The first line of the exported file */
    headerPattern: RegExp;
    /** The lines after the header, with the parameters taken out by withoutParameters */
    expectedLines: string[];
    withoutParameters: (line: string) => string;
}

/** The file type the backend gives each format of M17_SWex */
const IMAGE_TYPES: Record<string, CARTA.FileType> = {
    fits: CARTA.FileType.FITS,
    image: CARTA.FileType.CASA,
    hdf5: CARTA.FileType.HDF5,
};

export function describeFitsRegionMatching(matchingCase: FitsMatchingCase) {
    describe(matchingCase.title, () => {
        imageFormats('M17_SWex').forEach((openFile) => describeImageRoundTrip(matchingCase, openFile));
    });
}

function describeImageRoundTrip(matchingCase: FitsMatchingCase, openFile: CARTA.IOpenFile) {
    const msgController = MessageController.Instance;
    const extension = openFile.file.slice(openFile.file.lastIndexOf('.') + 1);
    const imageType = IMAGE_TYPES[extension];
    // e.g. M17_SWex_test_world.reg becomes M17_SWex_test_world_hdf5_<run>.reg
    const dot = matchingCase.file.lastIndexOf('.');
    const exportRegion: CARTA.IExportRegion = {
        directory: SAVE_SUBDIRECTORY,
        file: runFileName(`${matchingCase.file.slice(0, dot)}_${extension}${matchingCase.file.slice(dot)}`),
        type: matchingCase.type,
        coordType: CARTA.CoordinateType.WORLD,
        fileId: 0,
    };
    const regions = FITS_MATCHING_REGIONS;
    const firstImportedId = regions.length + 1;
    const fileType = CARTA.FileType[matchingCase.type];

    describe(`on ${openFile.file}`, () => {
        beforeAll(async () => {
            await msgController.connect(TEST_SERVER_URL);
        }, CONNECTION_TIMEOUT);

        checkConnection();

        test(`Get the base path and prefix the image and save directories with it`, async () => {
            await assertBasePath([openFile, exportRegion]);
        });

        test(
            `OPEN_FILE_ACK of "${openFile.file}" and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
            async () => {
                msgController.closeFile(-1);
                const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
                const openFileAck = await msgController.loadFile(openFile);
                await regionHistogramDataStream;

                expect(openFileAck.success).toBe(true);
                expect(openFileAck.fileInfo.name).toEqual(openFile.file);
                expect(CARTA.FileType[openFileAck.fileInfo.type]).toEqual(CARTA.FileType[imageType]);
            },
            OPEN_FILE_TIMEOUT
        );

        test(
            `SET_REGION_ACK should succeed for each of the ${regions.length} regions, with ids 1 to ${regions.length}`,
            async () => {
                const regionIds: number[] = [];
                for (const region of regions) {
                    const setRegionAck = await msgController.setRegion(0, -1, region);
                    expect(setRegionAck.success).toBe(true);
                    regionIds.push(setRegionAck.regionId);
                }
                expect(regionIds).toEqual(regions.map((_, index) => index + 1));
            },
            SET_REGION_TIMEOUT
        );

        test(
            `EXPORT_REGION to ${fileType} in world coordinates should succeed within ${EXPORT_REGION_TIMEOUT} ms, with no message and no contents`,
            async () => {
                const exportRegionAck = await msgController.exportRegion(
                    exportRegion.directory,
                    exportRegion.file,
                    exportRegion.type,
                    exportRegion.coordType,
                    exportRegion.fileId,
                    new Map(regions.map((_, index) => [index + 1, FITS_MATCHING_STYLE]))
                );
                expect(exportRegionAck.success).toBe(true);
                expect(exportRegionAck.message ?? '').toEqual('');
                expect(exportRegionAck.contents ?? []).toEqual([]);
            },
            EXPORT_REGION_TIMEOUT
        );

        test(
            `the exported file should hold the ${fileType} header and the ${regions.length} regions in their style`,
            async () => {
                const info = await msgController.getRegionFileInfo(exportRegion.directory, exportRegion.file);
                expect(info.success).toBe(true);
                expect(info.fileInfo.type).toEqual(matchingCase.type);

                const [header, ...lines] = info.contents;
                expect(header).toMatch(matchingCase.headerPattern);
                expect(lines.map(matchingCase.withoutParameters)).toEqual(matchingCase.expectedLines);
            },
            READ_FILE_TIMEOUT
        );

        describe(`IMPORT_REGION of the exported file`, () => {
            let importRegionAck: CARTA.IImportRegionAck;

            test(
                `IMPORT_REGION_ACK should succeed within ${IMPORT_REGION_TIMEOUT} ms, with no message and regions ${firstImportedId} to ${firstImportedId + regions.length - 1}`,
                async () => {
                    importRegionAck = await msgController.importRegion(
                        exportRegion.directory,
                        exportRegion.file,
                        exportRegion.type,
                        exportRegion.fileId
                    );
                    expect(importRegionAck.success).toBe(true);
                    expect(importRegionAck.message ?? '').toEqual('');
                    assertRegionIds(importRegionAck, firstImportedId, regions.length);
                },
                IMPORT_REGION_TIMEOUT
            );

            regions.forEach((expected, index) => {
                const regionId = firstImportedId + index;
                test(`region ${regionId} should be region ${index + 1}, ${describeRegion(expected)}, within ${FITS_MATCHING_TOLERANCE} pixel, color ${FITS_MATCHING_STYLE.color} and width ${FITS_MATCHING_STYLE.lineWidth}`, () => {
                    assertRegion(importRegionAck.regions[regionId], expected, FITS_MATCHING_TOLERANCE);
                    // The color and width are what both formats carry. The rest of an imported style
                    // depends on the format: CRTF adds its font, DS9 nothing.
                    const style = importRegionAck.regionStyles[regionId];
                    expect(style.color).toEqual(FITS_MATCHING_STYLE.color);
                    expect(style.lineWidth).toEqual(FITS_MATCHING_STYLE.lineWidth);
                });
            });
        });

        afterAll(() => msgController.closeConnection());
    });
}
