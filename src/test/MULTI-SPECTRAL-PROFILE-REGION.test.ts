import { completeSpectralProfile, spectralProfileValues } from './CursorHelpers';
import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;

interface AssertItem {
    precisionDigits: number;
    registerViewer: CARTA.IRegisterViewer;
    addTilesReq: CARTA.IAddRequiredTiles;
    setRegion: CARTA.ISetRegion[];
    setSpectralRequirements: CARTA.ISetSpectralRequirements[];
}
let assertItem: AssertItem = {
    precisionDigits: 7,
    registerViewer: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },

    addTilesReq: {
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
        tiles: [16777216, 16781312, 16777217, 16781313],
    },
    setRegion: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 210, y: 220 },
                    { x: 50, y: 50 },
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
                    { x: 150, y: 170 },
                    { x: 35, y: 35 },
                ],
                rotation: 0.0,
            },
        },
    ],
    setSpectralRequirements: [
        {
            fileId: 0,
            regionId: 2,
            spectralProfiles: [
                {
                    coordinate: 'z',
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'z',
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
    ],
};

let basepath: string;
describe.each(imageFormats('HD163296_CO_2_1'))('MULTI-SPECTRAL-PROFILE-REGION ($file)', (openFile) => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath and modify the directory path`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            msgController.closeFile(-1);
            openFile.directory = basepath + '/' + openFile.directory;
        });

        describe(`Prepare the image`, () => {
            test(
                `Should open image ${openFile.file}:`,
                async () => {
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(openFile.file);
                },
                openFileTimeout
            );

            test(`return RASTER_TILE_DATA(Stream) and check total length`, async () => {
                msgController.addRequiredTiles(assertItem.addTilesReq);
                let RasterTileDataResponse = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq.tiles.length + 2
                );

                expect(RasterTileDataResponse.length).toEqual(assertItem.addTilesReq.tiles.length + 2);
            });
        });

        describe(`Plot multi regions in the spectral profiler:`, () => {
            test(`Set two Regions in the images`, async () => {
                let setRegionAckResponse = await msgController.setRegion(
                    assertItem.setRegion[0].fileId,
                    assertItem.setRegion[0].regionId,
                    assertItem.setRegion[0].regionInfo
                );
                expect(setRegionAckResponse.regionId).toEqual(1);
                expect(setRegionAckResponse.success).toEqual(true);

                let setRegionAckResponse2 = await msgController.setRegion(
                    assertItem.setRegion[1].fileId,
                    assertItem.setRegion[1].regionId,
                    assertItem.setRegion[1].regionInfo
                );
                expect(setRegionAckResponse2.regionId).toEqual(2);
                expect(setRegionAckResponse2.success).toEqual(true);
            });

            // Channel means computed from finite FITS pixels in each rectangle.
            const channels = [0, 12, 37, 112, 125, 150, 187, 225, 249];
            test('Check the region 2 spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[0];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Mean });
                const values = spectralProfileValues(profile);
                expect(values).toHaveLength(250);
                const expected = [
                    0.000300386865121, 1.2297823963e-5, 0.0050428475454, -0.000893552595722, -0.000960061358115,
                    -0.00295421739301, 0.00170484455423, 0.0, 0.0,
                ];
                channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
            });
            test('Check the region 1 spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[1];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Mean });
                const values = spectralProfileValues(profile);
                expect(values).toHaveLength(250);
                const expected = [
                    -0.000231878585297, -0.000307904835947, -0.0144721056076, 0.00475234491796, 0.00084228526649,
                    0.00166391089223, -0.000714616766141, 0.0, 0.0,
                ];
                channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
            });
        });

        afterAll(() => msgController.closeConnection());
    });
});
