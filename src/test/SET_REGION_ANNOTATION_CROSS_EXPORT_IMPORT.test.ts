import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let saveSubdirectory = config.path.save;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;
let importTimeout = config.timeout.import;
let exportTimeout = config.timeout.export;

interface AssertItem {
    openFile: CARTA.IOpenFile;
    setCursor: CARTA.ISetCursor;
    addTilesRequire: CARTA.IAddRequiredTiles;
    setRegions: CARTA.ISetRegion[];
    invalidRegions: CARTA.ISetRegion[];
}

const crossStyle = (name: string, color: string, lineWidth: number, dashList: number[]): CARTA.IRegionStyle => ({
    name,
    color,
    lineWidth,
    dashList,
    annotationStyle: {
        coordinateSystem: 'PIXEL',
    },
});

let assertItem: AssertItem = {
    openFile: {
        directory: testSubdirectory,
        file: 'M17_SWex.fits',
        fileId: 0,
        hdu: '0',
        renderMode: CARTA.RenderMode.RASTER,
    },
    setCursor: {
        fileId: 0,
        point: { x: 1, y: 1 },
    },
    addTilesRequire: {
        tiles: [0],
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
    },
    setRegions: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.ANNCROSS,
                controlPoints: [
                    { x: 250, y: 300 },
                    { x: 40, y: 14 },
                ],
                rotation: 0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.ANNCROSS,
                controlPoints: [
                    { x: 320, y: 350 },
                    { x: 50, y: 15 },
                ],
                rotation: 30,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.ANNCROSS,
                controlPoints: [
                    { x: 200, y: 220 },
                    { x: 25, y: 0 },
                ],
                rotation: 0,
            },
        },
    ],
    invalidRegions: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.ANNCROSS,
                controlPoints: [
                    { x: 250, y: 300 },
                    { x: 20, y: 20 },
                ],
                rotation: 0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.ANNCROSS,
                controlPoints: [
                    { x: 250, y: 300 },
                    { x: 20, y: 25 },
                ],
                rotation: 0,
            },
        },
    ],
};

const roundTripCases = [
    {
        label: 'CRTF pixel',
        fileType: CARTA.FileType.CRTF,
        coordType: CARTA.CoordinateType.PIXEL,
        file: 'set_region_annotation_cross_pixel.crtf',
        precisionDigits: 3,
        expectedDashLists: [[0], [2], [0]],
    },
    {
        label: 'CRTF world',
        fileType: CARTA.FileType.CRTF,
        coordType: CARTA.CoordinateType.WORLD,
        file: 'set_region_annotation_cross_world.crtf',
        precisionDigits: 2,
        expectedDashLists: [[0], [2], [0]],
    },
    {
        label: 'DS9 pixel',
        fileType: CARTA.FileType.DS9_REG,
        coordType: CARTA.CoordinateType.PIXEL,
        file: 'set_region_annotation_cross_pixel.reg',
        precisionDigits: 3,
        expectedDashLists: [[], [4, 4], []],
    },
    {
        label: 'DS9 world',
        fileType: CARTA.FileType.DS9_REG,
        coordType: CARTA.CoordinateType.WORLD,
        file: 'set_region_annotation_cross_world.reg',
        precisionDigits: 2,
        expectedDashLists: [[], [4, 4], []],
    },
];

let basepath: string;
describe('Testing SET_REGION and export/import for ANNCROSS annotation in CRTF and DS9 formats', () => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        afterAll(() => msgController.closeConnection());

        test(`Get basepath`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            assertItem.openFile.directory = basepath ? `${basepath}/${testSubdirectory}` : testSubdirectory;
        });

        describe(`Go to "${testSubdirectory}" folder and open image "${assertItem.openFile.file}"`, () => {
            test(
                `Preparation: Open image`,
                async () => {
                    msgController.closeFile(-1);
                    const regionHistogramPromise = Stream(CARTA.RegionHistogramData, 1);
                    let OpenFileResponse = await msgController.loadFile(assertItem.openFile);
                    expect(OpenFileResponse.success).toEqual(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(assertItem.openFile.file);
                    await regionHistogramPromise;

                    const rasterTilePromise = Stream(CARTA.RasterTileData, 3);
                    msgController.addRequiredTiles(assertItem.addTilesRequire);
                    await rasterTilePromise;

                    const spatialProfilePromise = Stream(CARTA.SpatialProfileData, 1);
                    msgController.setCursor(
                        assertItem.setCursor.fileId,
                        assertItem.setCursor.point.x,
                        assertItem.setCursor.point.y
                    );
                    await spatialProfilePromise;
                },
                openFileTimeout
            );

            test(`(Case 1) Set valid ANNCROSS annotations and reject invalid innerGap >= outerRadius`, async () => {
                for (let index = 0; index < assertItem.setRegions.length; index++) {
                    const setRegionAck = await msgController.setRegion(
                        assertItem.setRegions[index].fileId,
                        assertItem.setRegions[index].regionId,
                        assertItem.setRegions[index].regionInfo
                    );
                    expect(setRegionAck.success).toEqual(true);
                    expect(setRegionAck.regionId).toEqual(index + 1);
                }

                for (const invalidRegion of assertItem.invalidRegions) {
                    await expect(
                        msgController.setRegion(
                            invalidRegion.fileId,
                            invalidRegion.regionId,
                            invalidRegion.regionInfo
                        )
                    ).rejects.toBeTruthy();
                }
            });

            const expectedStyles: CARTA.IRegionStyle[] = [
                crossStyle('Cross Open', '#FFBA01', 2, [0]),
                crossStyle('Cross Rotated', '#2EE6D6', 3, [4]),
                crossStyle('Cross Closed', '#AABBCC', 1, [0]),
            ];

            for (const roundTrip of roundTripCases) {
                test(
                    `(Case 2) Export and re-import ANNCROSS via ${roundTrip.label}`,
                    async () => {
                        const regionStyles = new Map<number, CARTA.IRegionStyle>();
                        expectedStyles.forEach((style, index) => {
                            regionStyles.set(index + 1, style);
                        });

                        const directory = basepath ? `${basepath}/${saveSubdirectory}` : saveSubdirectory;
                        const exportAck = await msgController.exportRegion(
                            directory,
                            roundTrip.file,
                            roundTrip.fileType,
                            roundTrip.coordType,
                            0,
                            regionStyles
                        );
                        expect(exportAck.success).toEqual(true);
                        expect(exportAck.contents).toEqual([]);

                        const importAck = await msgController.importRegion(
                            directory,
                            roundTrip.file,
                            roundTrip.fileType,
                            0
                        );
                        expect(importAck.success).toEqual(true);

                        const importedIds = Object.keys(importAck.regions).sort((a, b) => Number(a) - Number(b));
                        expect(importedIds.length).toEqual(assertItem.setRegions.length);

                        importedIds.forEach((id, index) => {
                            const expectedRegion = assertItem.setRegions[index].regionInfo;
                            const actualRegion = importAck.regions[id];
                            expect(actualRegion.regionType).toEqual(CARTA.RegionType.ANNCROSS);
                            expect(actualRegion.controlPoints.length).toEqual(2);
                            expect(actualRegion.controlPoints[0].x).toBeCloseTo(
                                expectedRegion.controlPoints[0].x,
                                roundTrip.precisionDigits
                            );
                            expect(actualRegion.controlPoints[0].y).toBeCloseTo(
                                expectedRegion.controlPoints[0].y,
                                roundTrip.precisionDigits
                            );
                            expect(actualRegion.controlPoints[1].x).toBeCloseTo(
                                expectedRegion.controlPoints[1].x,
                                roundTrip.precisionDigits
                            );
                            expect(actualRegion.controlPoints[1].y).toBeCloseTo(
                                expectedRegion.controlPoints[1].y,
                                roundTrip.precisionDigits
                            );
                            expect(actualRegion.rotation ?? 0).toBeCloseTo(
                                expectedRegion.rotation ?? 0,
                                roundTrip.precisionDigits
                            );

                            const expectedStyle = expectedStyles[index];
                            const actualStyle = importAck.regionStyles[id];
                            expect(actualStyle.color.toUpperCase()).toEqual(expectedStyle.color.toUpperCase());
                            expect(actualStyle.lineWidth).toEqual(expectedStyle.lineWidth);
                            expect(actualStyle.dashList).toEqual(roundTrip.expectedDashLists[index]);
                        });

                        for (const id of importedIds) {
                            msgController.removeRegion(Number(id));
                        }
                    },
                    importTimeout + exportTimeout
                );
            }
        });

        afterAll(() => msgController.closeConnection());
    });
});
