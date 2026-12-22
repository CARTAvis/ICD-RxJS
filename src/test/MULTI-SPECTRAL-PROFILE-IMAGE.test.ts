import { completeSpectralProfile, spectralProfileValues } from './CursorHelpers';
import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;

interface AssertItem {
    precisionDigits: number;
    registerViewer: CARTA.IRegisterViewer;
    openFile: CARTA.IOpenFile[];
    addTilesReq: CARTA.IAddRequiredTiles[];
    setCursor: CARTA.ISetCursor[];
    SpatialProfileData: CARTA.ISpatialProfileData[];
    setImageChannel: CARTA.ISetImageChannels[];
    setRegion: CARTA.ISetRegion;
    setSpectralRequirements: CARTA.ISetSpectralRequirements[];
}
const template: AssertItem = {
    precisionDigits: 7,
    registerViewer: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },
    openFile: [
        {
            directory: testSubdirectory,
            file: 'HD163296_CO_2_1.fits',
            fileId: 0,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: testSubdirectory,
            file: 'HD163296_13CO_2-1.fits',
            fileId: 1,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
    ],
    addTilesReq: [
        {
            fileId: 0,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [16777216, 16781312, 16777217, 16781313],
        },
        {
            fileId: 1,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [16777216, 16781312, 16777217, 16781313],
        },
        {
            fileId: 0,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [0],
        },
        {
            fileId: 1,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [0],
        },
    ],
    setCursor: [
        {
            fileId: 0,
            point: { x: 216, y: 216 },
        },
        {
            fileId: 1,
            point: { x: 216, y: 216 },
        },
    ],
    SpatialProfileData: [
        {
            profiles: [],
            x: 216,
            y: 216,
            value: 0.004661305341869593,
        },
        {
            profiles: [],
            x: 216,
            y: 216,
            value: 0.0016310831997543573,
        },
    ],
    setImageChannel: [
        {
            fileId: 1,
            channel: 109,
            stokes: 0,
            requiredTiles: {
                fileId: 1,
                tiles: [0],
                compressionType: CARTA.CompressionType.ZFP,
                compressionQuality: 11,
            },
        },
    ],
    setRegion: {
        fileId: 0,
        regionId: -1,
        regionInfo: {
            regionType: CARTA.RegionType.RECTANGLE,
            controlPoints: [
                { x: 213, y: 277 },
                { x: 100, y: 100 },
            ],
            rotation: 0.0,
        },
    },
    setSpectralRequirements: [
        {
            fileId: 1,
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
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
    ],
};

let basepath: string;
describe.each(imageFormats('HD163296_CO_2_1'))('MULTI-SPECTRAL-PROFILE-IMAGE ($file)', (sourceFile) => {
    const assertItem = { ...template, openFile: [sourceFile, { ...template.openFile[1] }] };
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
            assertItem.openFile.map((input, index) => {
                assertItem.openFile[index].directory = basepath + '/' + assertItem.openFile[index].directory;
            });
        });

        describe(`Prepare the first images`, () => {
            test(
                `Should open the first image ${assertItem.openFile[0].file}:`,
                async () => {
                    let OpenFileResponse = await msgController.loadFile(assertItem.openFile[0]);
                    let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(assertItem.openFile[0].file);
                },
                openFileTimeout
            );

            test(`return RASTER_TILE_DATA(Stream) and check total length `, async () => {
                msgController.addRequiredTiles(assertItem.addTilesReq[0]);
                let RasterTileDataResponse = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq[0].tiles.length + 2
                );

                expect(RasterTileDataResponse.length).toEqual(assertItem.addTilesReq[0].tiles.length + 2);
            });
        });

        describe(`Prepare the second images`, () => {
            test(
                `Should open the second image ${assertItem.openFile[1].file}:`,
                async () => {
                    let OpenFileResponse = await msgController.loadFile(assertItem.openFile[1]);
                    let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(assertItem.openFile[1].file);
                },
                openFileTimeout
            );

            test(`return RASTER_TILE_DATA(Stream) and check total length `, async () => {
                msgController.addRequiredTiles(assertItem.addTilesReq[1]);
                let RasterTileDataResponse = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq[1].tiles.length + 2
                );

                expect(RasterTileDataResponse.length).toEqual(assertItem.addTilesReq[1].tiles.length + 2);
            });
        });

        describe(`Plot multi image in the spectral profiler:`, () => {
            test(`Set two images in tile=[0]`, async () => {
                msgController.addRequiredTiles(assertItem.addTilesReq[2]);
                let RasterTileDataResponse3 = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq[2].tiles.length + 2
                );
                msgController.addRequiredTiles(assertItem.addTilesReq[3]);
                let RasterTileDataResponse4 = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq[3].tiles.length + 2
                );

                expect(RasterTileDataResponse3.length).toEqual(assertItem.addTilesReq[2].tiles.length + 2);
                expect(RasterTileDataResponse4.length).toEqual(assertItem.addTilesReq[3].tiles.length + 2);
                RasterTileDataResponse4.map((input) => {
                    if (Object.keys(input).includes('tiles')) {
                        expect(input.fileId).toEqual(1);
                    }
                });
            });

            test('Check both cursors and the channel change on the second image', async () => {
                const cursors = Stream(CARTA.SpatialProfileData, 2);
                for (const { fileId, point } of assertItem.setCursor) {
                    msgController.setCursor(fileId, point.x, point.y);
                }
                const messages = await cursors;
                assertItem.SpatialProfileData.forEach(({ value }, fileId) => {
                    expect(messages.find((data) => data.fileId === fileId).value).toBeCloseTo(value, 8);
                });

                const request = assertItem.setImageChannel[0];
                const histogram = Stream(CARTA.RegionHistogramData, 1);
                const spatial = Stream(CARTA.SpatialProfileData, 1);
                const tiles = Stream(CARTA.RasterTileData, request.requiredTiles.tiles.length + 2);
                msgController.setChannels(request);
                const expected = { fileId: request.fileId, channel: request.channel };
                expect((await histogram)[0]).toMatchObject(expected);
                expect((await spatial)[0]).toMatchObject(expected);
                expect((await tiles)[1]).toMatchObject(expected);
            });

            test(`Set a Region in one of the images`, async () => {
                let setRegionAckResponse = await msgController.setRegion(
                    assertItem.setRegion.fileId,
                    assertItem.setRegion.regionId,
                    assertItem.setRegion.regionInfo
                );
                expect(setRegionAckResponse.regionId).toEqual(1);
                expect(setRegionAckResponse.success).toEqual(true);
            });

            // Channel means computed from finite FITS pixels in each rectangle.
            const channels = [0, 12, 25, 37, 50, 62, 75, 87, 100];
            test('Check the 13CO spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[0];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Mean });
                const values = spectralProfileValues(profile);
                expect(values).toHaveLength(110);
                const expected = [
                    -0.00016075078396, -0.000966235761449, 0.0107164076775, 0.00217234677858, -0.000349973262606,
                    -0.000518551700581, -0.000222545135578, -0.000257631840961, 0.00064504629177,
                ];
                channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
            });
            test('Check the CO spectral profile', async () => {
                const request = assertItem.setSpectralRequirements[1];
                const response = completeSpectralProfile(request);
                msgController.setSpectralRequirements(request);
                const profile = (await response).profiles[0];
                expect(profile).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Mean });
                const values = spectralProfileValues(profile);
                expect(values).toHaveLength(250);
                const expected = [
                    -0.00030303178791, -6.40949528775e-5, -0.00126471168966, -0.0083560473453, -0.00057933280311,
                    -0.00237160247417, 0.00132875577543, 0.0529866655932, -0.0012891589702,
                ];
                channels.forEach((channel, i) => expect(values[channel]).toBeCloseTo(expected[i], 8));
            });
        });

        afterAll(() => msgController.closeConnection());
    });
});
