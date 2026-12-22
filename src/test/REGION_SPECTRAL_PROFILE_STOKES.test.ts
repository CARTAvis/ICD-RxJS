import { completeSpectralProfile } from './CursorHelpers';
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

interface IProfilesExt extends CARTA.ISpectralProfile {
    profileLength?: number;
    selectedRawValue64?: number[];
    message?: string;
    severity?: number;
    tags?: string[];
}
interface ISpectralProfileData extends CARTA.ISpectralProfileData {
    profile?: IProfilesExt[];
}
interface AssertItem {
    openFile: CARTA.IOpenFile[];
    setCursor: CARTA.ISetCursor;
    addRequiredTiles: CARTA.IAddRequiredTiles;
    setImageChannels: CARTA.ISetImageChannels[];
    setRegion: CARTA.ISetRegion[];
    regionAck: CARTA.ISetRegionAck[];
    setSpectralRequirements: CARTA.ISetSpectralRequirements[];
    spectralProfileData: ISpectralProfileData[];
    rawValue64CheckValuesIndex: number[];
}
let assertItem: AssertItem = {
    openFile: imageFormats('HH211_IQU'),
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
    setImageChannels: [
        {
            fileId: 0,
            channel: 0,
            requiredTiles: {
                fileId: 0,
                tiles: [0],
                compressionType: CARTA.CompressionType.ZFP,
                compressionQuality: 11,
            },
        },
        {
            fileId: 0,
            channel: 0,
            stokes: 1,
            requiredTiles: {
                fileId: 0,
                tiles: [0],
                compressionType: CARTA.CompressionType.ZFP,
                compressionQuality: 11,
            },
        },
    ],
    setRegion: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 522, y: 522 },
                    { x: 10, y: 10 },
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
    ],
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
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'Uz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'Vz',
                    statsTypes: [CARTA.StatsType.Mean],
                },
            ],
        },
    ],
    rawValue64CheckValuesIndex: [0, 10, 20, 30, 39],
    spectralProfileData: [
        {
            regionId: 1,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    profileLength: 5,
                    statsType: CARTA.StatsType.Mean,
                    selectedRawValue64: [254, 69, 156, 147, 63],
                },
            ],
        },
        {
            regionId: 1,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    profileLength: 5,
                    statsType: CARTA.StatsType.Mean,
                    selectedRawValue64: [171, 51, 210, 53, 191],
                },
            ],
        },
        {
            regionId: 1,
            progress: 1,
            profile: [
                {
                    coordinate: 'Uz',
                    profileLength: 5,
                    statsType: CARTA.StatsType.Mean,
                    selectedRawValue64: [197, 232, 255, 64, 191],
                },
            ],
        },
        {
            regionId: 1,
            progress: 1,
            profile: [
                {
                    coordinate: 'Vz',
                    message: 'Spectral requirements not valid for region id 1',
                    severity: 3,
                    tags: ['spectral'],
                },
            ],
        },
    ],
};

let basepath: string;
describe('REGION_SPECTRAL_PROFILE_STOKES: Testing spectral profiler with regions and Stokes', () => {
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
                    let SpectralProfileData: CARTA.SpectralProfileData;
                    test(
                        `SPECTRAL_PROFILE_DATA should return within ${regionTimeout} ms`,
                        async () => {
                            const request = assertItem.setSpectralRequirements[index];
                            const profile = completeSpectralProfile(request);
                            msgController.setSpectralRequirements(request);
                            SpectralProfileData = await profile;
                        },
                        regionTimeout
                    );

                    test(`SPECTRAL_PROFILE_DATA.region_id = ${assertItem.spectralProfileData[index].regionId}`, () => {
                        expect(SpectralProfileData.regionId).toEqual(assertItem.spectralProfileData[index].regionId);
                    });

                    test(`SPECTRAL_PROFILE_DATA.progress = ${assertItem.spectralProfileData[index].progress}`, () => {
                        expect(SpectralProfileData.progress).toEqual(assertItem.spectralProfileData[index].progress);
                    });

                    test('Assert SPECTRAL_PROFILE_DATA.profiles of CARTA.StatsType.Mean', () => {
                        let meanProfile = SpectralProfileData.profiles.find(
                            (f) => f.statsType === CARTA.StatsType.Mean
                        );
                        let assertProfile = assertItem.spectralProfileData[index].profile.find(
                            (f) => f.statsType === CARTA.StatsType.Mean
                        );
                        assertItem.rawValue64CheckValuesIndex.map((input, inputIndex) => {
                            expect(meanProfile.rawValuesFp64[input]).toEqual(
                                assertProfile.selectedRawValue64[inputIndex]
                            );
                        });
                    });

                    describe(`Change to stokes = ${assertItem.setImageChannels[1].stokes}`, () => {
                        let SpectralProfileData: CARTA.SpectralProfileData;
                        test(
                            'Receive the new Stokes tile and end sync',
                            async () => {
                                const profile = completeSpectralProfile(assertItem.setSpectralRequirements[index]);
                                const tiles = Stream(CARTA.RasterTileData, 3);
                                const request = assertItem.setImageChannels[1];
                                msgController.setChannels(request);
                                SpectralProfileData = await profile;
                                const [, tile, end] = await tiles;
                                expect(tile).toMatchObject({ fileId: request.fileId, stokes: request.stokes });
                                expect(end).toMatchObject({ syncId: tile.syncId, endSync: true });
                            },
                            config.timeout.changeChannel
                        );

                        test(`SPECTRAL_PROFILE_DATA.region_id = ${assertItem.spectralProfileData[1].regionId}`, () => {
                            expect(SpectralProfileData.regionId).toEqual(assertItem.spectralProfileData[1].regionId);
                        });

                        test(`SPECTRAL_PROFILE_DATA.progress = ${assertItem.spectralProfileData[1].progress}`, () => {
                            expect(SpectralProfileData.progress).toEqual(assertItem.spectralProfileData[1].progress);
                        });

                        test('Assert SPECTRAL_PROFILE_DATA.profiles of CARTA.StatsType.Mean', () => {
                            let meanProfile = SpectralProfileData.profiles.find(
                                (f) => f.statsType === CARTA.StatsType.Mean
                            );
                            let assertProfile = assertItem.spectralProfileData[1].profile.find(
                                (f) => f.statsType === CARTA.StatsType.Mean
                            );
                            assertItem.rawValue64CheckValuesIndex.map((input, inputIndex) => {
                                expect(meanProfile.rawValuesFp64[input]).toEqual(
                                    assertProfile.selectedRawValue64[inputIndex]
                                );
                            });
                        });
                    });

                    describe(`Set coordinate = ${assertItem.setSpectralRequirements[2].spectralProfiles[0].coordinate}`, () => {
                        let SpectralProfileData: CARTA.SpectralProfileData;
                        test(`SPECTRAL_PROFILE_DATA.region_id = ${assertItem.spectralProfileData[2].regionId}`, async () => {
                            const request = assertItem.setSpectralRequirements[2];
                            const profile = completeSpectralProfile(request);
                            msgController.setSpectralRequirements(request);
                            SpectralProfileData = await profile;
                            expect(SpectralProfileData.regionId).toEqual(assertItem.spectralProfileData[2].regionId);
                        });

                        test(`SPECTRAL_PROFILE_DATA.progress = ${assertItem.spectralProfileData[2].progress}`, () => {
                            expect(SpectralProfileData.progress).toEqual(assertItem.spectralProfileData[2].progress);
                        });

                        test('Assert SPECTRAL_PROFILE_DATA.profiles of CARTA.StatsType.Mean', () => {
                            let meanProfile = SpectralProfileData.profiles.find(
                                (f) => f.statsType === CARTA.StatsType.Mean
                            );
                            let assertProfile = assertItem.spectralProfileData[2].profile.find(
                                (f) => f.statsType === CARTA.StatsType.Mean
                            );
                            assertItem.rawValue64CheckValuesIndex.map((input, inputIndex) => {
                                expect(meanProfile.rawValuesFp64[input]).toEqual(
                                    assertProfile.selectedRawValue64[inputIndex]
                                );
                            });
                        });
                    });

                    describe(`Set coordinate = ${assertItem.setSpectralRequirements[3].spectralProfiles[0].coordinate}`, () => {
                        let ErrorData: any;
                        test(
                            `ERROR_DATA should return within ${regionTimeout} ms`,
                            async () => {
                                msgController.setSpectralRequirements(assertItem.setSpectralRequirements[3]);
                                ErrorData = await Stream(CARTA.ErrorData, 1);
                            },
                            regionTimeout
                        );

                        test(`ERROR_DATA.message = "${assertItem.spectralProfileData[3].profile[0].message}"`, () => {
                            expect(ErrorData[0].message).toEqual(assertItem.spectralProfileData[3].profile[0].message);
                        });

                        test(`ERROR_DATA.severity = ${assertItem.spectralProfileData[3].profile[0].severity}`, () => {
                            expect(ErrorData[0].severity).toEqual(
                                assertItem.spectralProfileData[3].profile[0].severity
                            );
                        });

                        test(`ERROR_DATA.tags = ["${assertItem.spectralProfileData[3].profile[0].tags.join(`", "`)}"]`, () => {
                            expect(ErrorData[0].tags).toEqual(assertItem.spectralProfileData[3].profile[0].tags);
                        });
                    });
                });
            });

            afterAll(() => msgController.closeConnection());
        });
    });
});
