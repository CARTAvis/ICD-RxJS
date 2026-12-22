import { checkProfile } from './PolarizationHelpers';
import reference from './fixtures/polarization.json';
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

            Object.entries(reference.qa.profiles).forEach(([coordinate, expected]) => {
                test(`Check the ${coordinate} spectral profile`, async () => {
                    // Preserve the incremental I, Q, U requirements before requesting derived profiles.
                    const index = ['Iz', 'Qz', 'Uz'].indexOf(coordinate);
                    const request = assertItem.setSpectralRequirements[index] ?? {
                        fileId: 0,
                        regionId: 1,
                        spectralProfiles: [{ coordinate, statsTypes: [CARTA.StatsType.Mean] }],
                    };
                    await checkProfile(coordinate, expected, request);
                });
            });
        });
        afterAll(() => msgController.closeConnection());
    });
});
