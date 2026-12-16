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
    setRegion: CARTA.ISetRegion;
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
    setRegion: {
        fileId: 0,
        regionId: -1,
        regionInfo: {
            regionType: CARTA.RegionType.RECTANGLE,
            controlPoints: [
                { x: 210, y: 220 },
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
                    statsTypes: [CARTA.StatsType.RMS],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'z',
                    statsTypes: [CARTA.StatsType.RMS, CARTA.StatsType.Sigma],
                },
            ],
        },
    ],
};

// Computed from the FITS pixels in the inclusive box x=160..260, y=170..270.
const channels = [0, 37, 75, 112, 125, 150, 187, 225, 237];
const means = [
    -0.00076424085022, -0.0098522730278, 0.010788575035, 0.00095217938114, -0.00028400617834, 0.002867193115,
    0.00037456417986, 0, 0,
];
const rms = [
    0.0062467408098, 0.012430592158, 0.048258735573, 0.0084795465563, 0.0065543674666, 0.0081163129383, 0.0058846344082,
    0, 0,
];
const sigma = [
    0.0062001189561, 0.0075801035729, 0.047039654769, 0.0084263292497, 0.006548532447, 0.0075933781468, 0.0058729894458,
    0, 0,
];

function checkSamples(profile: CARTA.ISpectralProfile, expected: number[]) {
    const values = spectralProfileValues(profile);
    expect(values).toHaveLength(250);
    channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
}

let basepath: string;
describe.each(imageFormats('HD163296_CO_2_1'))('MULTI-SPECTRAL-PROFILE-STATISTIC ($file)', (openFile) => {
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

        describe(`Plot multi statistics in one region in the spectral profiler:`, () => {
            test(`Set one Region in the images`, async () => {
                let setRegionAckResponse = await msgController.setRegion(
                    assertItem.setRegion.fileId,
                    assertItem.setRegion.regionId,
                    assertItem.setRegion.regionInfo
                );
                expect(setRegionAckResponse.regionId).toEqual(1);
                expect(setRegionAckResponse.success).toEqual(true);
            });

            test('Check the Mean spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[0];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Mean });
                checkSamples(profile, means);
            });
            test('Check the RMS spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[1];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.RMS });
                checkSamples(profile, rms);
            });
            test('Check the Sigma spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[2];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Sigma });
                checkSamples(profile, sigma);
            });
        });
        afterAll(() => msgController.closeConnection());
    });
});
