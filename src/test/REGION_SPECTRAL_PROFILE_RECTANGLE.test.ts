import { assertRegionProfiles } from './RegionProfileHelpers';
import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let connectTimeout = config.timeout.connection;
let openFileTimeout: number = config.timeout.openFile;
let readFileTimeout: number = config.timeout.readFile;
let regionTimeout = config.timeout.region;

interface AssertItem {
    openFile: CARTA.IOpenFile[];
    setCursor: CARTA.ISetCursor;
    addRequiredTiles: CARTA.IAddRequiredTiles;
    setRegion: CARTA.ISetRegion[];
    regionAck: CARTA.ISetRegionAck[];
    setSpectralRequirements: CARTA.ISetSpectralRequirements[];
}
let assertItem: AssertItem = {
    openFile: imageFormats('M17_SWex'),
    setCursor: {
        fileId: 0,
        point: { x: 1.0, y: 1.0 },
        spatialRequirements: {
            fileId: 0,
            regionId: 0,
            spatialProfiles: [],
        },
    },
    addRequiredTiles: {
        tiles: [0],
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
    },
    setRegion: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 83, y: 489 },
                    { x: 4, y: 6 },
                ],
                rotation: 0.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 92, y: 522 },
                    { x: 4, y: 6 },
                ],
                rotation: 50.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 360, y: 490 },
                    { x: 0.5, y: 0.5 },
                ],
                rotation: 0.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 0, y: 522 },
                    { x: 4, y: 6 },
                ],
                rotation: 50.0,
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
        {
            success: true,
            regionId: 4,
        },
    ],
    setSpectralRequirements: [
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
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
            spectralProfiles: [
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
            spectralProfiles: [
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
            regionId: 4,
            spectralProfiles: [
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
};

// M17_SWex channels 0, 6, 12, 18 and 24, in setRegion order.
const expectedProfiles = [
    {
        Sum: [0.00744953087997, -0.069450948562, -0.186370643321, 0.0193967504092, -0.134564667591],
        FluxDensity: [0.000342249747609, -0.00319074717584, -0.00856232515393, 0.000891134359862, -0.00618223137298],
        Mean: [0.000465595679998, -0.00463006323747, -0.0124247095548, 0.00129311669395, -0.00897097783939],
        RMS: [0.0032612214945, 0.00572230643385, 0.0146279671519, 0.0102322241672, 0.0101701027],
        Sigma: [0.00333367243731, 0.00348065650319, 0.0079913356339, 0.0105064397645, 0.00495903334796],
        SumSq: [0.000170169050179, 0.000491171863843, 0.00320966134495, 0.00157047617113, 0.00155146483394],
        Min: [-0.00590614229441, -0.0107459798455, -0.0299295634031, -0.0233665294945, -0.0146111967042],
        Max: [0.00654555577785, -0.000582602981012, -0.00444765063003, 0.0135312220082, 0.000737902068067],
        Extrema: [0.00654555577785, -0.0107459798455, -0.0299295634031, -0.0233665294945, -0.0146111967042],
    },
    {
        Sum: [-0.011368251231, -0.0980458505801, 0.130476499908, 0.0498325481312, -0.0627293205471],
        FluxDensity: [-0.000522285386459, -0.0045044672149, 0.00599441090746, 0.00228942966952, -0.00288193907386],
        Mean: [-0.00071051570194, -0.00612786566126, 0.00815478124423, 0.0031145342582, -0.00392058253419],
        RMS: [0.00440259237006, 0.00961615982237, 0.0112913257265, 0.00481610010625, 0.00594598774602],
        Sigma: [0.00448737333287, 0.00765382987524, 0.00806596676392, 0.00379395962264, 0.00461693150565],
        SumSq: [0.000310125113231, 0.00147952847567, 0.00203990458658, 0.000371117123734, 0.000565676324413],
        Min: [-0.0100085139275, -0.0168565064669, -0.0039668106474, -0.00379747804254, -0.0117207085714],
        Max: [0.0067297257483, 0.00730136921629, 0.0236524175853, 0.00867754872888, 0.0048369364813],
        Extrema: [-0.0100085139275, -0.0168565064669, 0.0236524175853, 0.00867754872888, -0.0117207085714],
    },
    {
        Sum: [0.00126924552023, -0.00339367287233, -0.0038645695895, -0.00324457674287, 0.00297362869605],
        FluxDensity: [5.83122569667e-5, -0.000155913667953, -0.000177547819847, -0.000149063825527, 0.000136615806701],
        Mean: [0.00126924552023, -0.00339367287233, -0.0038645695895, -0.00324457674287, 0.00297362869605],
        RMS: [0.00126924552928, 0.00339367293527, 0.00386456957374, 0.00324457676612, 0.00297362870085],
        Sigma: [0, 0, 0, 0, 0],
        SumSq: [1.61098421358e-6, 1.15170159916e-5, 1.49348979903e-5, 1.05272783912e-5, 8.84246765054e-6],
        Min: [0.00126924552023, -0.00339367287233, -0.0038645695895, -0.00324457674287, 0.00297362869605],
        Max: [0.00126924552023, -0.00339367287233, -0.0038645695895, -0.00324457674287, 0.00297362869605],
        Extrema: [0.00126924552023, -0.00339367287233, -0.0038645695895, -0.00324457674287, 0.00297362869605],
    },
    {
        Sum: [NaN, NaN, NaN, NaN, NaN],
        FluxDensity: [NaN, NaN, NaN, NaN, NaN],
        Mean: [NaN, NaN, NaN, NaN, NaN],
        RMS: [NaN, NaN, NaN, NaN, NaN],
        Sigma: [NaN, NaN, NaN, NaN, NaN],
        SumSq: [NaN, NaN, NaN, NaN, NaN],
        Min: [NaN, NaN, NaN, NaN, NaN],
        Max: [NaN, NaN, NaN, NaN, NaN],
        Extrema: [NaN, NaN, NaN, NaN, NaN],
    },
];

let basepath: string;
describe('REGION_SPECTRAL_PROFILE_RECTANGLE: Testing spectral profiler with rectangle regions', () => {
    const msgController = MessageController.Instance;
    assertItem.openFile.forEach((openFile) => {
        describe(`Register a session for ${openFile.file}`, () => {
            beforeAll(async () => {
                await msgController.connect(testServerUrl);
            }, connectTimeout);

            checkConnection();
            test(`Get basepath and modify the directory path`, async () => {
                msgController.closeFile(-1);
                let fileListResponse = await msgController.getFileList('$BASE', 0);
                basepath = fileListResponse.directory;
                openFile.directory = basepath + '/' + openFile.directory;
            });

            let regionHistogramData = [];
            test(
                `[Preparatio of "${openFile.file}"] Open file and Check OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${openFileTimeout} ms | `,
                async () => {
                    let regionHistogramDataPromise = new Promise((resolve) => {
                        msgController.histogramStream.subscribe({
                            next: (data) => {
                                regionHistogramData.push(data);
                                resolve(regionHistogramData);
                            },
                        });
                    });
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    let RegionHistogramData = await regionHistogramDataPromise;

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(openFile.file);
                },
                openFileTimeout
            );

            test(
                `[Preparatio of "${openFile.file}"] Return RASTER_TILE_DATA(Stream) and check total length | `,
                async () => {
                    msgController.addRequiredTiles(assertItem.addRequiredTiles);
                    let RasterTileDataResponse = await Stream(
                        CARTA.RasterTileData,
                        assertItem.addRequiredTiles.tiles.length + 2
                    );

                    msgController.setCursor(
                        assertItem.setCursor.fileId,
                        assertItem.setCursor.point.x,
                        assertItem.setCursor.point.y
                    );
                    let SpatialProfileDataResponse1 = await Stream(CARTA.SpatialProfileData, 1);

                    expect(RasterTileDataResponse.length).toEqual(3); //RasterTileSync: start & end + 1 Tile returned
                },
                readFileTimeout
            );

            assertItem.setRegion.map((region, index) => {
                describe(`${region.regionId < 0 ? 'Creating' : 'Modify'} ${CARTA.RegionType[region.regionInfo.regionType]} region #${assertItem.regionAck[index].regionId} on ${JSON.stringify(region.regionInfo.controlPoints)} for ${openFile.file}`, () => {
                    let SetRegionAck: any;
                    test(
                        `SET_REGION_ACK should return within ${regionTimeout} ms`,
                        async () => {
                            SetRegionAck = await msgController.setRegion(
                                region.fileId,
                                region.regionId,
                                region.regionInfo
                            );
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

                describe(`SET SPECTRAL REQUIREMENTS on ${CARTA.RegionType[region.regionInfo.regionType]} region #${assertItem.regionAck[index].regionId}`, () => {
                    let SpectralProfileData: any;
                    test(
                        `SPECTRAL_PROFILE_DATA should return within ${regionTimeout} ms`,
                        async () => {
                            msgController.setSpectralRequirements(assertItem.setSpectralRequirements[index]);
                            SpectralProfileData = await Stream(CARTA.SpectralProfileData, 1);
                            SpectralProfileData = SpectralProfileData[0];
                        },
                        regionTimeout
                    );

                    test(`Check the completed profiles for ${openFile.file}`, () => {
                        expect(SpectralProfileData.regionId).toBe(assertItem.regionAck[index].regionId);
                        expect(SpectralProfileData.progress).toBe(1);
                        assertRegionProfiles(SpectralProfileData, expectedProfiles[index]);
                    });
                });
            });

            afterAll(() => msgController.closeConnection());
        });
    });
});
