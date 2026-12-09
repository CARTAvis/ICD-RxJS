import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertNoResponse,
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
    OPEN_FILE_TIMEOUT,
    QUIET_TIME,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';

/**
 * The same 640 x 800 x 25 cube in two formats. The backend reads a cursor spectral profile from a CASA
 * image channel by channel, but from an HDF5 file it reads the dataset the HDF5 converter stores with
 * the spectral axis first, so the two are separate paths which have to give the same profile.
 *
 * The expected profiles are every channel of the pixel, read from M17_SWex.fits, which holds the same
 * cube.
 */
const CHANNELS = 25;

interface CursorCase {
    point: CARTA.IPoint;
    /** The pixel's value in each channel; channel 0 is also the cursor value of SPATIAL_PROFILE_DATA */
    spectrum: number[];
}

interface AssertItem {
    openFiles: CARTA.IOpenFile[];
    spectralRequirements: CARTA.ISetSpectralRequirements;
    firstCursor: CursorCase;
    nanCursor: CursorCase;
    cursorOutsideImage: CARTA.IPoint;
}

let assertItem: AssertItem = {
    openFiles: [
        {
            directory: TEST_SUBDIRECTORY,
            file: 'M17_SWex.image',
            hdu: '0',
            fileId: 0,
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: TEST_SUBDIRECTORY,
            file: 'M17_SWex.hdf5',
            hdu: '0',
            fileId: 0,
            renderMode: CARTA.RenderMode.RASTER,
        },
    ],
    spectralRequirements: {
        fileId: 0,
        regionId: 0,
        spectralProfiles: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.Sum] }],
    },
    firstCursor: {
        point: { x: 316, y: 401 },
        spectrum: [
            -0.000994455418549478, 0.002074816497042775, -0.0017166591715067625, 0.0010148767614737153,
            0.0019663572311401367, -0.0023305159993469715, -0.002212177263572812, 0.009601417928934097,
            0.025349589064717293, 0.0025975964963436127, -0.0387209877371788, -0.039256032556295395,
            -0.021941516548395157, 0.010025028139352798, 0.009045278653502464, 0.0020051843021064997,
            -0.0011953990906476974, 0.0006957048317417502, 0.000591360789258033, 0.0008687369409017265,
            0.0013587978901341558, 0.00233741314150393, 0.0028955419547855854, -0.004491626750677824,
            0.0012880603317171335,
        ],
    },
    // A pixel which is NaN in every channel
    nanCursor: {
        point: { x: 106, y: 135 },
        spectrum: new Array(CHANNELS).fill(NaN),
    },
    cursorOutsideImage: { x: -10, y: -10 },
};

/** One SPATIAL_PROFILE_DATA for the cursor of file 0, carrying the pixel's value in channel 0. */
function assertSpatialProfileData(response: CursorResponse, cursor: CursorCase) {
    expect(response.spatial.length).toEqual(1);
    const message = response.spatial[0];
    expect(message.fileId).toEqual(0);
    expect(message.regionId).toEqual(0);
    expect(message.x).toEqual(cursor.point.x);
    expect(message.y).toEqual(cursor.point.y);
    expect(message.channel).toEqual(0);
    assertSameValue(message.value, cursor.spectrum[0]);
}

/**
 * The z profile of the cursor of file 0, in the current stokes: every channel of the pixel, with
 * progress rising to 1 in the last message. The backend echoes the first requested statistic, though
 * a cursor profile is the pixel's values rather than a statistic.
 */
function assertSpectralProfileData(response: CursorResponse, cursor: CursorCase) {
    assertSpectralProgress(response, 'z');
    const message = finalSpectralProfileData(response, 'z');
    expect(message.fileId).toEqual(0);
    expect(message.regionId).toEqual(0);
    expect(message.stokes).toEqual(0);
    expect(message.profiles.length).toEqual(1);
    expect(message.profiles[0].coordinate).toEqual('z');
    expect(message.profiles[0].statsType).toEqual(CARTA.StatsType.Sum);
    assertSameValues(spectralProfileValues(message.profiles[0]), cursor.spectrum);
}

describe('CURSOR_SPECTRAL_PROFILE: Testing if cursor spectral profiles are delivered correctly, with and without NaN channels', () => {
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

            describe(`SET_CURSOR {${assertItem.firstCursor.point.x}, ${assertItem.firstCursor.point.y}}, then SET_SPECTRAL_REQUIREMENTS for z`, () => {
                const cursor = assertItem.firstCursor;
                let cursorResponse: CursorResponse;
                let requirementsResponse: CursorResponse;

                test(
                    `SET_CURSOR should return SPATIAL_PROFILE_DATA, and SET_SPECTRAL_REQUIREMENTS SPECTRAL_PROFILE_DATA, within ${CURSOR_TIMEOUT} ms`,
                    async () => {
                        const cursorStream = collectCursorResponse(1);
                        msgController.setCursor(0, cursor.point.x!, cursor.point.y!);
                        cursorResponse = await cursorStream;
                        assertOnlyRequested(cursorResponse);

                        const requirementsStream = collectCursorResponse(0, ['z']);
                        msgController.setSpectralRequirements(assertItem.spectralRequirements);
                        requirementsResponse = await requirementsStream;
                        assertOnlyRequested(requirementsResponse);
                    },
                    CURSOR_TIMEOUT + 2 * QUIET_TIME
                );

                test(`SPATIAL_PROFILE_DATA.value should be the pixel's value in channel 0`, () => {
                    assertSpatialProfileData(cursorResponse, cursor);
                });

                test(`SPECTRAL_PROFILE_DATA should carry the pixel's value in each of the ${CHANNELS} channels`, () => {
                    assertSpectralProfileData(requirementsResponse, cursor);
                });
            });

            // The spectral requirements stay set, so moving the cursor alone draws both profiles
            describe(`SET_CURSOR {${assertItem.nanCursor.point.x}, ${assertItem.nanCursor.point.y}}, a pixel which is NaN in every channel`, () => {
                const cursor = assertItem.nanCursor;
                let response: CursorResponse;

                test(
                    `should return SPATIAL_PROFILE_DATA and SPECTRAL_PROFILE_DATA within ${CURSOR_TIMEOUT} ms`,
                    async () => {
                        const cursorStream = collectCursorResponse(1, ['z']);
                        msgController.setCursor(0, cursor.point.x!, cursor.point.y!);
                        response = await cursorStream;
                        assertOnlyRequested(response);
                    },
                    CURSOR_TIMEOUT + QUIET_TIME
                );

                test(`SPATIAL_PROFILE_DATA.value should be NaN`, () => {
                    assertSpatialProfileData(response, cursor);
                });

                test(`SPECTRAL_PROFILE_DATA should carry NaN in each of the ${CHANNELS} channels`, () => {
                    assertSpectralProfileData(response, cursor);
                });
            });

            describe(`SET_CURSOR {${assertItem.cursorOutsideImage.x}, ${assertItem.cursorOutsideImage.y}}, outside the image`, () => {
                test(
                    `should draw neither SPATIAL_PROFILE_DATA nor SPECTRAL_PROFILE_DATA within ${QUIET_TIME} ms`,
                    async () => {
                        const point = assertItem.cursorOutsideImage;
                        await assertNoResponse(() => msgController.setCursor(0, point.x!, point.y!), QUIET_TIME);
                    },
                    QUIET_TIME + CURSOR_TIMEOUT
                );
            });
        });
    });

    afterAll(() => msgController.closeConnection());
});
