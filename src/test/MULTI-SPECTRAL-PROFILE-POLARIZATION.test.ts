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
    addTilesReq: CARTA.IAddRequiredTiles;
    setRegion: CARTA.ISetRegion;
    setSpectralRequirements: CARTA.ISetSpectralRequirements[];
}
let assertItem: AssertItem = {
    addTilesReq: {
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
        tiles: [33558529, 33558528, 33554433, 33554432, 33562625, 33558530, 33562624, 33554434, 33562626],
    },
    setRegion: {
        fileId: 0,
        regionId: -1,
        regionInfo: {
            regionType: CARTA.RegionType.RECTANGLE,
            controlPoints: [
                { x: 520, y: 520 },
                { x: 100, y: 100 },
            ],
            rotation: 0.0,
        },
    },
    setSpectralRequirements: [
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'Iz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'Iz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
                {
                    coordinate: 'Qz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'Qz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
                {
                    coordinate: 'Iz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
                {
                    coordinate: 'Uz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
    ],
};

let basepath: string;
describe.each(imageFormats('HH211_IQU'))('MULTI-SPECTRAL-PROFILE-POLARIZATION ($file)', (openFile) => {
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

        describe(`Plot multi polarizations for one region in the spectral profiler widget:`, () => {
            test(`Set one Region in the images`, async () => {
                let setRegionAckResponse = await msgController.setRegion(
                    assertItem.setRegion.fileId,
                    assertItem.setRegion.regionId,
                    assertItem.setRegion.regionInfo
                );
                expect(setRegionAckResponse.regionId).toEqual(1);
                expect(setRegionAckResponse.success).toEqual(true);
            });

            // Channel means computed from finite FITS pixels in each rectangle.
            const channels = [0, 1, 2, 3, 4];
            test('Check the Iz spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[0];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'Iz', statsType: CARTA.StatsType.Mean });
                const values = spectralProfileValues(profile);
                expect(values).toHaveLength(5);
                const expected = [
                    0.000708858855247, 0.000911882512624, 0.00126024723198, 0.000687776084082, 0.000785533684287,
                ];
                channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
            });
            test('Check the Qz spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[1];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'Qz', statsType: CARTA.StatsType.Mean });
                const values = spectralProfileValues(profile);
                expect(values).toHaveLength(5);
                const expected = [
                    -0.000122105260807, -2.33070959813e-5, -3.38547589479e-5, -3.42197998855e-6, -8.83032125466e-6,
                ];
                channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
            });
            test('Check the Uz spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[2];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'Uz', statsType: CARTA.StatsType.Mean });
                const values = spectralProfileValues(profile);
                expect(values).toHaveLength(5);
                const expected = [
                    1.03258688371e-5, 1.09966202699e-5, -2.43632799533e-6, -1.22284928842e-5, 3.1310824961e-5,
                ];
                channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
            });
        });
        afterAll(() => msgController.closeConnection());
    });
});
