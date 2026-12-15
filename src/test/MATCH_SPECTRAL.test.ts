import { headerEntry } from './SaveImageHelpers';
import matching from './fixtures/matching.json';
import { completeSpectralProfile, spectralProfileValues } from './CursorHelpers';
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

// File 103 is the CASA or HDF5 representation of the first FITS file.
function referenceIndex(fileId: number) {
    return fileId === 103 ? 0 : fileId - 100;
}

// Derive a fractional pixel from the frequency WCS actually sent by CARTA.
// Each isotopologue has its own rest frequency and channel spacing.
function checkRadioChannels(ack: CARTA.IOpenFileAck, index: number) {
    expect(headerEntry(ack, 'CTYPE3')).toBe('FREQ');
    expect(headerEntry(ack, 'CUNIT3')).toBe('Hz');
    expect(headerEntry(ack, 'SPECSYS')).toBe('LSRK');
    const number = (key: string) => ack.fileInfoExtended.headerEntries.find((entry) => entry.name === key).numericValue;
    matching.velocitiesKmS.forEach((velocity, i) => {
        const frequency = number('RESTFRQ') * (1 - velocity / 299792.458);
        const channel = (frequency - number('CRVAL3')) / number('CDELT3') + number('CRPIX3') - 1;
        expect(channel).toBeCloseTo(matching.radioChannels[index][i], 5);
    });
}

function assertMatchingProfiles(messages: CARTA.ISpectralProfileData[], rotationIndex: number) {
    for (const { fileId, profiles } of messages) {
        const expected = matching.profiles[referenceIndex(fileId)][rotationIndex];
        expect(profiles).toHaveLength(1);
        expect(profiles[0]).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Sum });
        const sums = spectralProfileValues(profiles[0]);
        expect(sums).toHaveLength(expected.length);
        sums.forEach((sum, channel) =>
            expect(sum, `file ${fileId} channel ${channel}`).toBeCloseTo(expected[channel], 7)
        );
    }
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
                        checkRadioChannels(OpenFileResponse, referenceIndex(file.fileId));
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

        test(
            'Match completed profiles for all four images',
            async () => {
                const profiles: CARTA.ISpectralProfileData[] = [];
                for (const request of assertItem.setSpectralRequirements) {
                    const profile = completeSpectralProfile(request);
                    msgController.setSpectralRequirements(request);
                    profiles.push(await profile);
                }
                assertMatchingProfiles(profiles, 0);
            },
            profileTimeout * assertItem.setSpectralRequirements.length
        );

        test(
            'Match completed profiles after changing the region',
            async () => {
                const profiles = Promise.all(assertItem.setSpectralRequirements.map(completeSpectralProfile));
                const { fileId, regionId, regionInfo } = assertItem.setRegion[1];
                const ack = await msgController.setRegion(fileId, regionId, regionInfo);
                expect(ack.success).toBe(true);
                assertMatchingProfiles(await profiles, 1);
            },
            regionTimeout + profileTimeout * assertItem.setSpectralRequirements.length
        );

        afterAll(() => msgController.closeConnection());
    });
});
