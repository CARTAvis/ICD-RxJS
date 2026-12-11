import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let readFileTimeout = config.timeout.readFile;
let regionTimeout = config.timeout.region;

interface AssertItem {
    openFile: CARTA.IOpenFile[];
    addRequiredTiles: CARTA.IAddRequiredTiles;
    setCursor: CARTA.ISetCursor;
    setRegion: CARTA.ISetRegion[];
    regionAck: CARTA.ISetRegionAck[];
    setStatsRequirements: CARTA.ISetStatsRequirements[];
    regionStatsData: CARTA.IRegionStatsData[];
    precisionDigits: number;
}
let assertItem: AssertItem = {
    openFile: [
        {
            directory: testSubdirectory,
            file: 'M17_SWex.image',
            fileId: 0,
            hdu: '0',
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: testSubdirectory,
            file: 'M17_SWex.hdf5',
            fileId: 0,
            hdu: '0',
            renderMode: CARTA.RenderMode.RASTER,
        },
    ],
    addRequiredTiles: {
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
        tiles: [0],
    },
    setCursor: {
        fileId: 0,
        point: { x: 1, y: 1 },
    },
    setRegion: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                // regionName: "ellipse_1",
                regionType: CARTA.RegionType.ELLIPSE,
                controlPoints: [
                    { x: 114, y: 545 },
                    { x: 4, y: 2 },
                ],
                rotation: 0.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                // regionName: "ellipse_2",
                regionType: CARTA.RegionType.ELLIPSE,
                controlPoints: [
                    { x: 83, y: 489 },
                    { x: 4, y: 3 },
                ],
                rotation: 30.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                // regionName: "ellipse_3",
                regionType: CARTA.RegionType.ELLIPSE,
                controlPoints: [
                    { x: 0, y: 486 },
                    { x: 4, y: 3 },
                ],
                rotation: 30.0,
            },
        },
    ],
    regionAck: [
        {
            success: true,
            regionId: 1,
        },
        {
            success: true,
            regionId: 2,
        },
        {
            success: true,
            regionId: 3,
        },
    ],
    setStatsRequirements: [
        {
            fileId: 0,
            regionId: 1,
            statsConfigs: [
                {
                    coordinate: 'z',
                    statsTypes: [
                        CARTA.StatsType.NumPixels,
                        CARTA.StatsType.Sum,
                        CARTA.StatsType.FluxDensity,
                        CARTA.StatsType.Mean,
                        CARTA.StatsType.RMS,
                        CARTA.StatsType.Sigma,
                        CARTA.StatsType.SumSq,
                        CARTA.StatsType.Min,
                        CARTA.StatsType.Max,
                        CARTA.StatsType.Extrema,
                    ],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 2,
            statsConfigs: [
                {
                    coordinate: 'z',
                    statsTypes: [
                        CARTA.StatsType.NumPixels,
                        CARTA.StatsType.Sum,
                        CARTA.StatsType.FluxDensity,
                        CARTA.StatsType.Mean,
                        CARTA.StatsType.RMS,
                        CARTA.StatsType.Sigma,
                        CARTA.StatsType.SumSq,
                        CARTA.StatsType.Min,
                        CARTA.StatsType.Max,
                        CARTA.StatsType.Extrema,
                    ],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 3,
            statsConfigs: [
                {
                    coordinate: 'z',
                    statsTypes: [
                        CARTA.StatsType.NumPixels,
                        CARTA.StatsType.Sum,
                        CARTA.StatsType.FluxDensity,
                        CARTA.StatsType.Mean,
                        CARTA.StatsType.RMS,
                        CARTA.StatsType.Sigma,
                        CARTA.StatsType.SumSq,
                        CARTA.StatsType.Min,
                        CARTA.StatsType.Max,
                        CARTA.StatsType.Extrema,
                    ],
                },
            ],
        },
    ],
    regionStatsData: [
        {
            regionId: 1,
            statistics: [
                { statsType: CARTA.StatsType.NumPixels, value: 24 },
                { statsType: CARTA.StatsType.Sum, value: 0.18536625 },
                { statsType: CARTA.StatsType.FluxDensity, value: 0.00851618 },
                { statsType: CARTA.StatsType.Mean, value: 0.00772359 },
                { statsType: CARTA.StatsType.RMS, value: 0.01397174 },
                { statsType: CARTA.StatsType.Sigma, value: 0.01189324 },
                { statsType: CARTA.StatsType.SumSq, value: 0.00468503 },
                { statsType: CARTA.StatsType.Min, value: -0.01768329 },
                { statsType: CARTA.StatsType.Max, value: 0.02505673 },
                { statsType: CARTA.StatsType.Extrema, value: 0.02505672 },
            ],
        },
        {
            regionId: 2,
            statistics: [
                { statsType: CARTA.StatsType.NumPixels, value: 18 },
                { statsType: CARTA.StatsType.Sum, value: 0.00485459 },
                { statsType: CARTA.StatsType.FluxDensity, value: 0.00022303 },
                { statsType: CARTA.StatsType.Mean, value: 0.0002697 },
                { statsType: CARTA.StatsType.RMS, value: 0.00307906 },
                { statsType: CARTA.StatsType.Sigma, value: 0.00315614 },
                { statsType: CARTA.StatsType.SumSq, value: 0.00017065 },
                { statsType: CARTA.StatsType.Min, value: -0.00590614 },
                { statsType: CARTA.StatsType.Max, value: 0.00654556 },
                { statsType: CARTA.StatsType.Extrema, value: 0.00654555 },
            ],
        },
        {
            regionId: 3,
            statistics: [
                { statsType: CARTA.StatsType.NumPixels, value: 0 },
                { statsType: CARTA.StatsType.Sum, value: NaN },
                { statsType: CARTA.StatsType.FluxDensity, value: NaN },
                { statsType: CARTA.StatsType.Mean, value: NaN },
                { statsType: CARTA.StatsType.RMS, value: NaN },
                { statsType: CARTA.StatsType.Sigma, value: NaN },
                { statsType: CARTA.StatsType.SumSq, value: NaN },
                { statsType: CARTA.StatsType.Min, value: NaN },
                { statsType: CARTA.StatsType.Max, value: NaN },
                { statsType: CARTA.StatsType.Extrema, value: NaN },
            ],
        },
    ],
    precisionDigits: 4,
};

let basepath: string;
describe('REGION_STATISTICS_ELLIPSE: Testing statistics with ellipse regions', () => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            assertItem.openFile[0].directory = basepath + '/' + assertItem.openFile[0].directory;
            assertItem.openFile[1].directory = basepath + '/' + assertItem.openFile[1].directory;
        });

        assertItem.openFile.map((openFile) => {
            describe(`Open image "${openFile.file}" to set image view`, () => {
                test(`Preparation: Open image`, async () => {
                    msgController.closeFile(-1);
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    expect(OpenFileResponse.success).toEqual(true);
                    let RegionHistrogramDataResponse = await Stream(CARTA.RegionHistogramData, 1);

                    msgController.addRequiredTiles(assertItem.addRequiredTiles);
                    let RasterTileDataResponse = await Stream(CARTA.RasterTileData, 3);
                    msgController.setCursor(
                        assertItem.setCursor.fileId,
                        assertItem.setCursor.point.x,
                        assertItem.setCursor.point.y
                    );
                    let SpatialProfileDataResponse = await Stream(CARTA.SpatialProfileData, 1);
                });

                assertItem.setRegion.map((region, index) => {
                    if (region.regionId) {
                        describe(`${region.regionId < 0 ? 'Creating' : 'Modify'} ${CARTA.RegionType[region.regionInfo.regionType]} region #${assertItem.regionAck[index].regionId} on ${JSON.stringify(region.regionInfo.controlPoints)}`, () => {
                            let SetRegionAck: any;
                            test(
                                `SET_REGION_ACK should return within ${regionTimeout} ms`,
                                async () => {
                                    SetRegionAck = await msgController.setRegion(
                                        region.fileId,
                                        region.regionId,
                                        region.regionInfo
                                    );
                                    // await Connection.send(CARTA.SetRegion, region);
                                    // SetRegionAck = await Connection.receive(CARTA.SetRegionAck);
                                },
                                regionTimeout
                            );

                            test(`SET_REGION_ACK.success = ${assertItem.regionAck[index].success}`, () => {
                                expect(SetRegionAck.success).toBe(assertItem.regionAck[index].success);
                            });

                            test(`SET_REGION_ACK.region_id = ${assertItem.regionAck[index].regionId}`, () => {
                                expect(SetRegionAck.regionId).toEqual(assertItem.regionAck[index].regionId);
                            });
                        });
                    }

                    describe(`SET STATS REQUIREMENTS on ${CARTA.RegionType[region.regionInfo.regionType]} region #${assertItem.regionAck[index].regionId}`, () => {
                        let RegionStatsData: any;
                        test(
                            `REGION_STATS_DATA should return within ${regionTimeout} ms`,
                            async () => {
                                await msgController.setStatsRequirements(assertItem.setStatsRequirements[index]);
                                RegionStatsData = await Stream(CARTA.RegionStatsData, 1);
                            },
                            regionTimeout
                        );

                        test(`REGION_STATS_DATA.region_id = ${assertItem.regionStatsData[index].regionId}`, () => {
                            expect(RegionStatsData[0].regionId).toEqual(assertItem.regionStatsData[index].regionId);
                        });

                        test('Assert & Check REGION_STATS_DATA.statistics', () => {
                            assertItem.regionStatsData[index].statistics.map((stats) => {
                                if (isNaN(stats.value)) {
                                    expect(
                                        isNaN(
                                            RegionStatsData[0].statistics.find((f) => f.statsType === stats.statsType)
                                                .value
                                        )
                                    ).toBe(true);
                                } else {
                                    expect(
                                        RegionStatsData[0].statistics.find((f) => f.statsType === stats.statsType).value
                                    ).toBeCloseTo(stats.value, assertItem.precisionDigits);
                                }
                            });
                        });
                    });
                });

                // Casacore refuses an empty ellipse. This annulus's hole, of radius 0.25 pixels around a pixel corner,
                // holds no pixel centre, so the annulus has to select the pixels of its outer ellipse.
                describe(`An ANNULUS whose hole holds no pixel centre`, () => {
                    const center = { x: 114.5, y: 545.5 };
                    const outer = { x: 2, y: 2 };
                    const regions: { name: string; regionInfo: CARTA.IRegionInfo }[] = [
                        {
                            name: 'annulus',
                            regionInfo: {
                                regionType: CARTA.RegionType.ANNULUS,
                                rotation: 0,
                                controlPoints: [center, outer, { x: 0.25, y: 0.25 }],
                            },
                        },
                        {
                            name: 'outer ellipse',
                            regionInfo: {
                                regionType: CARTA.RegionType.ELLIPSE,
                                rotation: 0,
                                controlPoints: [center, outer],
                            },
                        },
                    ];
                    const stats = new Map<string, CARTA.IStatisticsValue[]>();
                    for (const region of regions) {
                        test(
                            `REGION_STATS_DATA of the ${region.name} should return within ${regionTimeout} ms`,
                            async () => {
                                const setRegionAck = await msgController.setRegion(0, -1, region.regionInfo);
                                expect(setRegionAck.success).toBe(true);
                                const regionStatsResponse = Stream(CARTA.RegionStatsData, 1);
                                msgController.setStatsRequirements({
                                    fileId: 0,
                                    regionId: setRegionAck.regionId,
                                    statsConfigs: [
                                        {
                                            coordinate: 'z',
                                            statsTypes: [CARTA.StatsType.NumPixels, CARTA.StatsType.Sum],
                                        },
                                    ],
                                });
                                const regionStatsData = (await regionStatsResponse)[0];
                                expect(regionStatsData.regionId).toEqual(setRegionAck.regionId);
                                stats.set(region.name, regionStatsData.statistics);
                            },
                            regionTimeout
                        );
                    }

                    test(`The annulus should have the 12 pixels and the sum of its outer ellipse`, () => {
                        const value = (name: string, statsType: CARTA.StatsType) =>
                            stats.get(name)?.find((f) => f.statsType === statsType)?.value;
                        expect(value('annulus', CARTA.StatsType.NumPixels)).toEqual(12);
                        expect(value('outer ellipse', CARTA.StatsType.NumPixels)).toEqual(12);
                        expect(value('annulus', CARTA.StatsType.Sum)).toBeCloseTo(
                            value('outer ellipse', CARTA.StatsType.Sum),
                            assertItem.precisionDigits
                        );
                    });
                });
            });
        });
        afterAll(() => msgController.closeConnection());
    });
});
