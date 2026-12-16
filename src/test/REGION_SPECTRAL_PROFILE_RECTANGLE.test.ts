import { completeSpectralProfile } from './CursorHelpers';
import reference from './fixtures/region-profiles.json';
import { assertRegionProfiles, regionProfileRequest } from './RegionProfileHelpers';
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
}
const cases = reference.profiles.RECTANGLE;
const assertItem: AssertItem = {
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
};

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

            test(
                `[Preparatio of "${openFile.file}"] Open file and Check OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${openFileTimeout} ms | `,
                async () => {
                    const histogram = Stream(CARTA.RegionHistogramData, 1);
                    const OpenFileResponse = await msgController.loadFile(openFile);
                    await histogram;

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

            cases.forEach(({ controlPoints, rotation, stats }, index) => {
                const regionId = index + 1;
                describe(`Creating RECTANGLE region #${regionId} on ${JSON.stringify(controlPoints)} for ${openFile.file}`, () => {
                    let SetRegionAck: CARTA.ISetRegionAck;
                    test(
                        `SET_REGION_ACK should return within ${regionTimeout} ms`,
                        async () => {
                            SetRegionAck = await msgController.setRegion(openFile.fileId, -1, {
                                regionType: CARTA.RegionType.RECTANGLE,
                                controlPoints,
                                rotation,
                            });
                        },
                        regionTimeout
                    );

                    test(`SET_REGION_ACK.success = true`, () => {
                        expect(SetRegionAck.success).toBe(true);
                    });

                    test(`SET_REGION_ACK.region_id = ${regionId}`, () => {
                        expect(SetRegionAck.regionId).toEqual(regionId);
                    });
                });

                describe(`SET SPECTRAL REQUIREMENTS on RECTANGLE region #${regionId}`, () => {
                    let SpectralProfileData: CARTA.SpectralProfileData;
                    test(
                        `SPECTRAL_PROFILE_DATA should return within ${regionTimeout} ms`,
                        async () => {
                            const request = regionProfileRequest(openFile.fileId, regionId);
                            const profile = completeSpectralProfile(request);
                            msgController.setSpectralRequirements(request);
                            SpectralProfileData = await profile;
                        },
                        regionTimeout
                    );

                    test(`Check the completed profiles for ${openFile.file}`, () => {
                        expect(SpectralProfileData.regionId).toBe(regionId);
                        expect(SpectralProfileData.progress).toBe(1);
                        assertRegionProfiles(SpectralProfileData, stats, openFile.file);
                    });
                });
            });

            afterAll(() => msgController.closeConnection());
        });
    });
});
