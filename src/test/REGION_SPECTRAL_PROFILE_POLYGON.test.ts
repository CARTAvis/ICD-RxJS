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
                regionType: CARTA.RegionType.POLYGON,
                controlPoints: [
                    { x: 547, y: 284 },
                    { x: 543, y: 279 },
                    { x: 551, y: 275 },
                ],
                rotation: 0.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.POLYGON,
                controlPoints: [
                    { x: 647, y: 272 },
                    { x: 630, y: 262 },
                    { x: 648, y: 253 },
                ],
                rotation: 0.0,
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
    ],
};

// M17_SWex channels 0, 6, 12, 18 and 24, in setRegion order.
const expectedProfiles = [
    {
        Sum: [0.401331491536, -0.0121360841731, 0.358033921104, 0.13269179489, -0.202767918934],
        FluxDensity: [0.0184381545494, -0.000557561517918, 0.0164489578079, 0.00609618700058, -0.00931565627375],
        Mean: [0.0174491952842, -0.000527655833613, 0.0155666922219, 0.00576920847348, -0.0088159964754],
        RMS: [0.0193699624258, 0.00564233956235, 0.0187279422429, 0.010131327514, 0.00995869003696],
        Sigma: [0.00859858231546, 0.00574386720671, 0.0106462116126, 0.00851544241737, 0.00473591411742],
        SumSq: [0.0086294952207, 0.000732227901949, 0.00806692387505, 0.00236080733549, 0.0022810366668],
        Min: [-0.00755181023851, -0.00887153670192, 0.00291915843263, -0.0122532518581, -0.0193065404892],
        Max: [0.0311460867524, 0.0090570282191, 0.041736330837, 0.0178945660591, -0.000680565251969],
        Extrema: [0.0311460867524, 0.0090570282191, 0.041736330837, 0.0178945660591, -0.0193065404892],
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
describe('REGION_SPECTRAL_PROFILE_POLYGON: Testing spectral profiler with polygon regions', () => {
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
