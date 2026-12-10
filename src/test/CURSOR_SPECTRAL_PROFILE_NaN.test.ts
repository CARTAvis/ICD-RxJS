import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertOnlyRequested,
    assertSameValue,
    assertSameValues,
    assertSpectralProgress,
    collectCursorResponse,
    CursorResponse,
    finalSpectralProfileData,
    spectralProfileValues,
} from './CursorHelpers';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    CURSOR_TIMEOUT,
    QUIET_TIME,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';

/**
 * HH211_IQU is a 1049 x 1049 cube of 5 channels in Stokes I, Q and U, in FITS and HDF5. At the cursor
 * below the first two channels are NaN in every Stokes, so each profile mixes NaN and finite values.
 *
 * Besides z, the profile in the current Stokes, the tests request Qz and Uz: profiles in a fixed
 * Stokes, which the frontend asks for when the spectral profiler is set to a Stokes other than the
 * image's current one. The backend answers each coordinate with its own SPECTRAL_PROFILE_DATA.
 *
 * The expected profiles were read from HH211_IQU.fits.
 */
interface ProfileCase {
    coordinate: string;
    spectrum: number[];
}

interface AssertItem {
    openFiles: CARTA.IOpenFile[];
    cursor: CARTA.IPoint;
    profiles: ProfileCase[];
}

let assertItem: AssertItem = {
    openFiles: [
        {
            directory: TEST_SUBDIRECTORY,
            file: 'HH211_IQU.fits',
            hdu: '0',
            fileId: 0,
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: TEST_SUBDIRECTORY,
            file: 'HH211_IQU.hdf5',
            hdu: '0',
            fileId: 0,
            renderMode: CARTA.RenderMode.RASTER,
        },
    ],
    cursor: { x: 1006, y: 478 },
    profiles: [
        { coordinate: 'z', spectrum: [NaN, NaN, -0.00118628004565835, -0.0067349644377827644, 0.006951151881366968] },
        {
            coordinate: 'Qz',
            spectrum: [NaN, NaN, 0.003923092968761921, 0.00012125656940042973, -0.004181644879281521],
        },
        {
            coordinate: 'Uz',
            spectrum: [NaN, NaN, 3.524100247886963e-5, -0.008856683038175106, -0.007101964205503464],
        },
    ],
};

const spectralRequirements: CARTA.ISetSpectralRequirements = {
    fileId: 0,
    regionId: 0,
    spectralProfiles: assertItem.profiles.map((profile) => ({
        coordinate: profile.coordinate,
        statsTypes: [CARTA.StatsType.Sum],
    })),
};

describe('CURSOR_SPECTRAL_PROFILE_NaN: Testing if cursor spectral profiles with NaN channels are delivered correctly in each Stokes', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directory with it`, async () => {
        await assertBasePath(assertItem.openFiles);
    });

    assertItem.openFiles.forEach((openFile) => {
        describe(`"${openFile.file}"`, () => {
            test(
                `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
                async () => {
                    msgController.closeFile(-1);
                    const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
                    const openFileAck = await msgController.loadFile(openFile);
                    await regionHistogramDataStream;

                    expect(openFileAck.success).toBe(true);
                    expect(openFileAck.fileInfo.name).toEqual(openFile.file);
                },
                OPEN_FILE_TIMEOUT
            );

            // The backend reads the cursor value from the tiles or the image it has loaded, so the
            // image is rendered first, as the frontend does
            test(
                `RASTER_TILE_DATA should arrive within ${READ_FILE_TIMEOUT} ms`,
                async () => {
                    const addTilesReq: CARTA.IAddRequiredTiles = {
                        fileId: 0,
                        compressionQuality: 11,
                        compressionType: CARTA.CompressionType.ZFP,
                        tiles: [0],
                    };
                    const rasterTileDataStream = Stream(CARTA.RasterTileData, addTilesReq.tiles!.length + 2);
                    msgController.addRequiredTiles(addTilesReq);
                    const rasterTileData = await rasterTileDataStream;
                    expect(rasterTileData.length).toEqual(addTilesReq.tiles!.length + 2);
                },
                READ_FILE_TIMEOUT
            );

            describe(`SET_CURSOR {${assertItem.cursor.x}, ${assertItem.cursor.y}}, then SET_SPECTRAL_REQUIREMENTS for ${assertItem.profiles.map((profile) => profile.coordinate).join(', ')}`, () => {
                const coordinates = assertItem.profiles.map((profile) => profile.coordinate);
                let cursorResponse: CursorResponse;
                let requirementsResponse: CursorResponse;

                test(
                    `SET_CURSOR should return SPATIAL_PROFILE_DATA, and SET_SPECTRAL_REQUIREMENTS one SPECTRAL_PROFILE_DATA per coordinate, within ${CURSOR_TIMEOUT} ms`,
                    async () => {
                        const cursorStream = collectCursorResponse(1);
                        msgController.setCursor(0, assertItem.cursor.x!, assertItem.cursor.y!);
                        cursorResponse = await cursorStream;
                        assertOnlyRequested(cursorResponse);

                        const requirementsStream = collectCursorResponse(0, coordinates);
                        msgController.setSpectralRequirements(spectralRequirements);
                        requirementsResponse = await requirementsStream;
                        assertOnlyRequested(requirementsResponse);
                    },
                    CURSOR_TIMEOUT + 2 * QUIET_TIME
                );

                test(`SPATIAL_PROFILE_DATA.value should be the pixel's value in channel 0 of Stokes I, which is NaN`, () => {
                    expect(cursorResponse.spatial.length).toEqual(1);
                    const message = cursorResponse.spatial[0];
                    expect(message.x).toEqual(assertItem.cursor.x);
                    expect(message.y).toEqual(assertItem.cursor.y);
                    expect(message.channel).toEqual(0);
                    expect(message.stokes).toEqual(0);
                    assertSameValue(message.value, assertItem.profiles[0].spectrum[0]);
                });

                assertItem.profiles.forEach((profileCase) => {
                    test(`the ${profileCase.coordinate} profile should be [${profileCase.spectrum.join(', ')}]`, () => {
                        assertSpectralProgress(requirementsResponse, profileCase.coordinate);
                        const message = finalSpectralProfileData(requirementsResponse, profileCase.coordinate);
                        expect(message.fileId).toEqual(0);
                        expect(message.regionId).toEqual(0);
                        // The Stokes the image is showing, not the one the profile is in
                        expect(message.stokes).toEqual(0);
                        expect(message.profiles.length).toEqual(1);
                        expect(message.profiles[0].statsType).toEqual(CARTA.StatsType.Sum);
                        assertSameValues(spectralProfileValues(message.profiles[0]), profileCase.spectrum);
                    });
                });
            });
        });
    });

    afterAll(() => msgController.closeConnection());
});
