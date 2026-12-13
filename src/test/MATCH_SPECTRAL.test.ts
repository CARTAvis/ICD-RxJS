import { spectralProfileValues } from './CursorHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;
let regionTimeout = config.timeout.region;
let cursorTimeout = config.timeout.cursor;
let profileTimeout = config.timeout.spectralProfile;

interface AssertItem {
    precisionDigits: number;
    openFile: CARTA.IOpenFile[];
    addTilesReq: CARTA.IAddRequiredTiles[];
    setCursor: CARTA.ISetCursor[];
    setSpatialReq: CARTA.ISetSpatialRequirements[];
    setSpectralRequirements: CARTA.ISetSpectralRequirements[];
    setRegion: CARTA.ISetRegion[];
}

const template: AssertItem = {
    precisionDigits: 8,
    openFile: [
        {
            directory: testSubdirectory,
            file: 'HD163296_CO_2_1.fits',
            fileId: 100,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: testSubdirectory,
            file: 'HD163296_13CO_2-1.fits',
            fileId: 101,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: testSubdirectory,
            file: 'HD163296_C18O_2-1.fits',
            fileId: 102,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: testSubdirectory,
            file: 'HD163296_CO_2_1.image',
            fileId: 103,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
    ],
    addTilesReq: [
        {
            fileId: 100,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [0],
        },
        {
            fileId: 101,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [0],
        },
        {
            fileId: 102,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [0],
        },
        {
            fileId: 103,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [0],
        },
    ],
    setCursor: [
        {
            fileId: 100,
            point: { x: 200.0, y: 200.0 },
        },
        {
            fileId: 101,
            point: { x: 200.0, y: 200.0 },
        },
        {
            fileId: 102,
            point: { x: 200.0, y: 200.0 },
        },
        {
            fileId: 103,
            point: { x: 200.0, y: 200.0 },
        },
    ],
    setSpatialReq: [
        {
            fileId: 100,
            regionId: 0,
            spatialProfiles: [
                { coordinate: 'x', mip: 1 },
                { coordinate: 'y', mip: 1 },
            ],
        },
        {
            fileId: 101,
            regionId: 0,
            spatialProfiles: [
                { coordinate: 'x', mip: 1 },
                { coordinate: 'y', mip: 1 },
            ],
        },
        {
            fileId: 102,
            regionId: 0,
            spatialProfiles: [
                { coordinate: 'x', mip: 1 },
                { coordinate: 'y', mip: 1 },
            ],
        },
        {
            fileId: 103,
            regionId: 0,
            spatialProfiles: [
                { coordinate: 'x', mip: 1 },
                { coordinate: 'y', mip: 1 },
            ],
        },
    ],
    setSpectralRequirements: [
        {
            fileId: 100,
            regionId: 1,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [2] }],
        },
        {
            fileId: 101,
            regionId: 1,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [2] }],
        },
        {
            fileId: 102,
            regionId: 1,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [2] }],
        },
        {
            fileId: 103,
            regionId: 1,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [2] }],
        },
    ],
    setRegion: [
        {
            fileId: 100,
            regionId: 1,
            regionInfo: {
                regionType: 3,
                rotation: 0,
                controlPoints: [
                    { x: 200, y: 200 },
                    { x: 200, y: 200 },
                ],
            },
        },
        {
            fileId: 100,
            regionId: 1,
            regionInfo: {
                regionType: 3,
                rotation: 30,
                controlPoints: [
                    { x: 200, y: 200 },
                    { x: 200, y: 200 },
                ],
            },
        },
    ],
};

function assertMatchingProfiles(messages: CARTA.ISpectralProfileData[]) {
    const first = messages.find((data) => data.fileId === 100).profiles;
    const last = messages.find((data) => data.fileId === 103).profiles;
    expect(first).toHaveLength(1);
    expect(last).toHaveLength(1);
    expect(last[0]).toMatchObject({ coordinate: first[0].coordinate, statsType: first[0].statsType });
    const reference = spectralProfileValues(first[0]);
    const actual = spectralProfileValues(last[0]);
    expect(reference).toHaveLength(250);
    expect(actual).toHaveLength(reference.length);
    reference.forEach((value, channel) => {
        if (Number.isNaN(value)) {
            expect(actual[channel]).toBeNaN();
        } else {
            expect(actual[channel]).toBeCloseTo(value, 9);
        }
    });
}

let basepath: string;
describe.each(['HD163296_CO_2_1.image', 'HD163296_CO_2_1.hdf5'])('MATCH_SPECTRAL (%s)', (file) => {
    const openFile = template.openFile.map((request) => ({ ...request }));
    openFile[openFile.length - 1].file = file;
    const assertItem = { ...template, openFile };
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            for (let index = 0; index < assertItem.openFile.length; index++) {
                assertItem.openFile[index].directory = basepath + '/' + assertItem.openFile[index].directory;
            }
        });

        describe(`Prepare images`, () => {
            msgController.closeFile(-1);
            for (const file of assertItem.openFile) {
                test(
                    `Should open image ${file.file} as file_id: ${file.fileId}`,
                    async () => {
                        let OpenFileResponse = await msgController.loadFile(file);
                        expect(OpenFileResponse.success).toEqual(true);
                        let RegionHistrogramDataResponse = await Stream(CARTA.RegionHistogramData, 1);
                    },
                    openFileTimeout
                );
            }
            for (const [index, cursor] of assertItem.setCursor.entries()) {
                test(
                    `Prepare image ${index}`,
                    async () => {
                        msgController.addRequiredTiles(assertItem.addTilesReq[index]);
                        let RasterTileDataResponse = await Stream(
                            CARTA.RasterTileData,
                            assertItem.addTilesReq[index].tiles.length + 2
                        );

                        msgController.setCursor(cursor.fileId, cursor.point.x, cursor.point.y);
                        let SpatialProfileDataResponse1 = await Stream(CARTA.SpatialProfileData, 1);

                        msgController.setSpatialRequirements(assertItem.setSpatialReq[index]);
                        let SpatialProfileDataResponse2 = await Stream(CARTA.SpatialProfileData, 1);
                    },
                    cursorTimeout
                );
            }
            test(
                `Should set region 1`,
                async () => {
                    let setRegionAckResponse = await msgController.setRegion(
                        assertItem.setRegion[0].fileId,
                        assertItem.setRegion[0].regionId,
                        assertItem.setRegion[0].regionInfo
                    );
                    expect(setRegionAckResponse.success).toEqual(true);
                },
                regionTimeout
            );
        });

        describe(`Test acquire all spectral profiles`, () => {
            let SpectralProfileData: CARTA.SpectralProfileData[] = [];
            test(
                `Should receive 4 spectral_requirements`,
                async () => {
                    for (const [index, spectralRequirement] of assertItem.setSpectralRequirements.entries()) {
                        msgController.setSpectralRequirements(spectralRequirement);
                        let SpectralProfileDataResponse = await Stream(CARTA.SpectralProfileData, 1);
                        SpectralProfileData.push(SpectralProfileDataResponse[0]);
                    }
                },
                profileTimeout * 3
            );

            test(`Assert all region_id equal to ${assertItem.setSpectralRequirements[0].regionId}`, () => {
                for (const [index, spectralRequirement] of assertItem.setSpectralRequirements.entries()) {
                    expect(
                        SpectralProfileData.find((data) => data.fileId == spectralRequirement.fileId).regionId
                    ).toEqual(spectralRequirement.regionId);
                }
            });

            test(`Assert the first profile equal to the last profile`, () => {
                assertMatchingProfiles(SpectralProfileData);
            });
        });

        describe(`Test acquire all spectral profiles after enlarge region`, () => {
            let SpectralProfileData: any[] = [];
            test(
                `Should rotate region 1`,
                async () => {
                    await msgController.setRegion(
                        assertItem.setRegion[1].fileId,
                        assertItem.setRegion[1].regionId,
                        assertItem.setRegion[1].regionInfo
                    );
                    for (const [index, spectralRequirement] of assertItem.setSpectralRequirements.entries()) {
                        let SpectralProfileDataStreamPromise = new Promise((resolve) => {
                            msgController.spectralProfileStream.subscribe({
                                next: (data) => {
                                    if (data.progress === 1) {
                                        resolve(data);
                                    }
                                },
                            });
                        });
                        let SpectralProfileDataResponse = await SpectralProfileDataStreamPromise;
                        SpectralProfileData.push(SpectralProfileDataResponse);
                    }
                },
                profileTimeout * 3
            );

            test(`Assert all region_id`, () => {
                for (const [index, spectralRequirement] of assertItem.setSpectralRequirements.entries()) {
                    expect(
                        SpectralProfileData.find((data) => data.fileId == spectralRequirement.fileId).regionId
                    ).toEqual(spectralRequirement.regionId);
                }
            });

            test(`Assert the first profile equal to the last profile`, () => {
                assertMatchingProfiles(SpectralProfileData);
            });
        });

        afterAll(() => msgController.closeConnection());
    });
});
