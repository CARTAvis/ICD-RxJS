import { spectralProfileValues } from './CursorHelpers';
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

            describe(`Plot the statistics in the spectral profiles and check the values separately`, () => {
                test(`Plot the first statistics MEAN in the spectral profiles and check the values`, async () => {
                    let spectralProfileProgressArray = [];
                    let spectralProfileProgressPromise = new Promise((resolve) => {
                        msgController.spectralProfileStream.subscribe({
                            next: (data) => {
                                spectralProfileProgressArray.push(data);
                                if (Math.round(data.progress) == 1) {
                                    resolve(spectralProfileProgressArray);
                                }
                            },
                        });
                    });

                    msgController.setSpectralRequirements(assertItem.setSpectralRequirements[0]);
                    let spectralProfileProgressReponse: any = await spectralProfileProgressPromise;
                    spectralProfileProgressReponse = spectralProfileProgressReponse.slice(-1)[0];
                    expect(spectralProfileProgressReponse.regionId).toEqual(1);
                    expect(spectralProfileProgressReponse.progress).toEqual(1);
                    expect(spectralProfileProgressReponse.profiles[0].coordinate).toEqual('z');
                    expect(spectralProfileProgressReponse.profiles[0].statsType).toEqual(CARTA.StatsType.Mean);
                    checkSamples(spectralProfileProgressReponse.profiles[0], means);
                });

                test(`Plot the second statistics RMS in the spectral profiles and check the values`, async () => {
                    let spectralProfileProgressArray2 = [];
                    let spectralProfileProgressPromise2 = new Promise((resolve) => {
                        msgController.spectralProfileStream.subscribe({
                            next: (data) => {
                                spectralProfileProgressArray2.push(data);
                                if (Math.round(data.progress) == 1) {
                                    resolve(spectralProfileProgressArray2);
                                }
                            },
                        });
                    });

                    msgController.setSpectralRequirements(assertItem.setSpectralRequirements[1]);
                    let spectralProfileProgressReponse2: any = await spectralProfileProgressPromise2;
                    spectralProfileProgressReponse2 = spectralProfileProgressReponse2.slice(-1)[0];
                    expect(spectralProfileProgressReponse2.regionId).toEqual(1);
                    expect(spectralProfileProgressReponse2.progress).toEqual(1);
                    expect(spectralProfileProgressReponse2.profiles[0].coordinate).toEqual('z');
                    expect(spectralProfileProgressReponse2.profiles[0].statsType).toEqual(CARTA.StatsType.RMS);
                    checkSamples(spectralProfileProgressReponse2.profiles[0], rms);
                });
            });

            describe(`Plot two statistics method in the spectral profiles`, () => {
                test(`Request plotting RMS & SIGMA and check the values:`, async () => {
                    let spectralProfileProgressArray3 = [];
                    let spectralProfileProgressPromise3 = new Promise((resolve) => {
                        msgController.spectralProfileStream.subscribe({
                            next: (data) => {
                                spectralProfileProgressArray3.push(data);
                                if (Math.round(data.progress) == 1) {
                                    resolve(spectralProfileProgressArray3);
                                }
                            },
                        });
                    });

                    msgController.setSpectralRequirements(assertItem.setSpectralRequirements[2]);
                    let spectralProfileProgressReponse3: any = await spectralProfileProgressPromise3;
                    spectralProfileProgressReponse3 = spectralProfileProgressReponse3.slice(-1)[0];
                    expect(spectralProfileProgressReponse3.regionId).toEqual(1);
                    expect(spectralProfileProgressReponse3.progress).toEqual(1);
                    expect(spectralProfileProgressReponse3.profiles[0].coordinate).toEqual('z');
                    expect(spectralProfileProgressReponse3.profiles[0].statsType).toEqual(CARTA.StatsType.Sigma);
                    checkSamples(spectralProfileProgressReponse3.profiles[0], sigma);
                });
            });
        });
        afterAll(() => msgController.closeConnection());
    });
});
