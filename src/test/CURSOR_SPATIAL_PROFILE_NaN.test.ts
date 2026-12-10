import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertOnlyRequested,
    assertProfileSummary,
    assertSameValue,
    collectCursorResponse,
    CursorResponse,
    nanCount,
    ProfileSummary,
    spatialProfile,
    spatialProfileValues,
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
 * M17_SWex.fits is a 640 x 800 x 25 cube in which more than half of every channel is NaN. A cursor
 * profile runs across the whole image, so it crosses the NaN border, and one cursor below sits in a
 * NaN pixel of a column which is NaN from end to end.
 *
 * The expected values were read from channel 0 of the FITS file itself. A profile is checked against
 * its length, the runs of NaN values, the sum of the others and of each of them times its index, in
 * index order, and a few values written out in full: writing out all 640 or 800 values would bury the
 * test in numbers.
 */
const IMAGE_WIDTH = 640;
const IMAGE_HEIGHT = 800;

interface CursorCase {
    point: CARTA.IPoint;
    value: number;
    xProfile: ProfileSummary;
    yProfile: ProfileSummary;
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    addTilesReq: CARTA.IAddRequiredTiles;
    spatialRequirements: CARTA.ISetSpatialRequirements;
    initialCursor: CursorCase;
    cursors: CursorCase[];
}

let assertItem: AssertItem = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.fits',
        hdu: '',
        fileId: 0,
        renderMode: CARTA.RenderMode.RASTER,
    },
    addTilesReq: {
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
        tiles: [0],
    },
    spatialRequirements: {
        fileId: 0,
        regionId: 0,
        spatialProfiles: [
            { coordinate: 'x', mip: 1 },
            { coordinate: 'y', mip: 1 },
        ],
    },
    initialCursor: {
        point: { x: 321, y: 401 },
        value: -0.0031492840498685837,
        xProfile: {
            length: IMAGE_WIDTH,
            nanRuns: [
                [0, 92],
                [548, 640],
            ],
            finiteSum: -0.10585475269476774,
            indexWeightedSum: -108.75972636722577,
            samples: {
                0: NaN,
                125: 0.0006966486107558012,
                250: 0.0032949340529739857,
                375: 0.00256969197653234,
                500: 0.0008583426242694259,
                639: NaN,
            },
        },
        yProfile: {
            length: IMAGE_HEIGHT,
            nanRuns: [
                [0, 138],
                [663, 800],
            ],
            finiteSum: -0.04289796949842639,
            indexWeightedSum: -18.9394048171107,
            samples: {
                0: NaN,
                160: -0.004946411587297916,
                320: -9.325744758825749e-5,
                480: 0.0016192306065931916,
                640: -0.003512652823701501,
                799: NaN,
            },
        },
    },
    cursors: [
        {
            point: { x: 314, y: 393 },
            value: -0.004026404581964016,
            xProfile: {
                length: IMAGE_WIDTH,
                nanRuns: [
                    [0, 92],
                    [548, 640],
                ],
                finiteSum: 0.2965424596113735,
                indexWeightedSum: 48.01107315281479,
                samples: {
                    0: NaN,
                    125: 0.001472692470997572,
                    250: 0.0004466217360459268,
                    375: -0.0003218475030735135,
                    500: -0.002200106857344508,
                    639: NaN,
                },
            },
            yProfile: {
                length: IMAGE_HEIGHT,
                nanRuns: [
                    [0, 138],
                    [663, 800],
                ],
                finiteSum: -0.17708201149662273,
                indexWeightedSum: -154.46635715958246,
                samples: {
                    0: NaN,
                    160: 0.001032545231282711,
                    320: 9.189933734887745e-6,
                    480: -0.0007484479574486613,
                    640: -0.003674931824207306,
                    799: NaN,
                },
            },
        },
        {
            // A NaN pixel, in a column which is NaN from top to bottom
            point: { x: 596, y: 292 },
            value: NaN,
            xProfile: {
                length: IMAGE_WIDTH,
                nanRuns: [
                    [0, 87],
                    [553, 640],
                ],
                finiteSum: 0.2647479773509076,
                indexWeightedSum: 50.34412564792683,
                samples: {
                    0: NaN,
                    125: 0.01219400204718113,
                    250: -0.0034765962045639753,
                    375: 0.0016968282870948315,
                    500: 0.0008624218171462417,
                    639: NaN,
                },
            },
            yProfile: {
                length: IMAGE_HEIGHT,
                nanRuns: [[0, IMAGE_HEIGHT]],
                finiteSum: 0,
                indexWeightedSum: 0,
                samples: { 0: NaN, 400: NaN, 799: NaN },
            },
        },
    ],
};

/** One SPATIAL_PROFILE_DATA, for the cursor of file 0 at the given pixel of channel 0, stokes 0. */
function assertCursorMessage(response: CursorResponse, cursor: CursorCase): CARTA.SpatialProfileData {
    expect(response.spatial.length).toEqual(1);
    const message = response.spatial[0];
    expect(message.fileId).toEqual(0);
    expect(message.regionId).toEqual(0);
    expect(message.x).toEqual(cursor.point.x);
    expect(message.y).toEqual(cursor.point.y);
    expect(message.channel).toEqual(0);
    expect(message.stokes).toEqual(0);
    assertSameValue(message.value, cursor.value);
    return message;
}

/**
 * The full-resolution x and y profiles through the cursor. The profiles also have to agree with the
 * cursor value where they cross it: the x profile at index x and the y profile at index y are that
 * pixel.
 */
function assertProfiles(message: CARTA.SpatialProfileData, cursor: CursorCase) {
    expect(message.profiles.length).toEqual(2);

    const xProfile = spatialProfile(message, 'x');
    expect(xProfile.start).toEqual(0);
    expect(xProfile.end).toEqual(IMAGE_WIDTH);
    expect(xProfile.mip).toEqual(1);
    const xValues = spatialProfileValues(xProfile);
    assertProfileSummary(xValues, cursor.xProfile);
    assertSameValue(xValues[cursor.point.x!], cursor.value);

    const yProfile = spatialProfile(message, 'y');
    expect(yProfile.start).toEqual(0);
    expect(yProfile.end).toEqual(IMAGE_HEIGHT);
    expect(yProfile.mip).toEqual(1);
    const yValues = spatialProfileValues(yProfile);
    assertProfileSummary(yValues, cursor.yProfile);
    assertSameValue(yValues[cursor.point.y!], cursor.value);
}

describe('CURSOR_SPATIAL_PROFILE_NaN: Testing if cursor spatial profiles crossing NaN pixels are delivered correctly', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directory with it`, async () => {
        await assertBasePath([assertItem.openFile]);
    });

    test(
        `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
            const openFileAck = await msgController.loadFile(assertItem.openFile);
            await regionHistogramDataStream;

            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileInfo.name).toEqual(assertItem.openFile.file);
        },
        OPEN_FILE_TIMEOUT
    );

    // The backend reads the cursor value from the tiles or the image it has loaded, so the image is
    // rendered first, as the frontend does
    test(
        `RASTER_TILE_DATA should arrive within ${READ_FILE_TIMEOUT} ms`,
        async () => {
            const rasterTileDataStream = Stream(CARTA.RasterTileData, assertItem.addTilesReq.tiles!.length + 2);
            msgController.addRequiredTiles(assertItem.addTilesReq);
            const rasterTileData = await rasterTileDataStream;
            expect(rasterTileData.length).toEqual(assertItem.addTilesReq.tiles!.length + 2);
        },
        READ_FILE_TIMEOUT
    );

    describe(`SET_CURSOR {${assertItem.initialCursor.point.x}, ${assertItem.initialCursor.point.y}}, then SET_SPATIAL_REQUIREMENTS for x and y`, () => {
        const cursor = assertItem.initialCursor;
        let cursorResponse: CursorResponse;
        let requirementsResponse: CursorResponse;

        test(
            `each should return SPATIAL_PROFILE_DATA within ${CURSOR_TIMEOUT} ms`,
            async () => {
                const cursorStream = collectCursorResponse(1);
                msgController.setCursor(0, cursor.point.x!, cursor.point.y!);
                cursorResponse = await cursorStream;
                assertOnlyRequested(cursorResponse);

                const requirementsStream = collectCursorResponse(1);
                msgController.setSpatialRequirements(assertItem.spatialRequirements);
                requirementsResponse = await requirementsStream;
                assertOnlyRequested(requirementsResponse);
            },
            CURSOR_TIMEOUT + 2 * QUIET_TIME
        );

        test(`the first should carry the cursor value and no profiles`, () => {
            expect(assertCursorMessage(cursorResponse, cursor).profiles.length).toEqual(0);
        });

        test(`the second should carry the full-resolution x and y profiles through the cursor`, () => {
            assertProfiles(assertCursorMessage(requirementsResponse, cursor), cursor);
        });
    });

    assertItem.cursors.forEach((cursor) => {
        describe(`SET_CURSOR {${cursor.point.x}, ${cursor.point.y}}`, () => {
            let response: CursorResponse;

            test(
                `should return SPATIAL_PROFILE_DATA within ${CURSOR_TIMEOUT} ms`,
                async () => {
                    const cursorResponse = collectCursorResponse(1);
                    msgController.setCursor(0, cursor.point.x!, cursor.point.y!);
                    response = await cursorResponse;
                    assertOnlyRequested(response);
                },
                CURSOR_TIMEOUT + QUIET_TIME
            );

            test(`SPATIAL_PROFILE_DATA.value should be ${cursor.value}`, () => {
                assertCursorMessage(response, cursor);
            });

            test(`the x profile should hold ${nanCount(cursor.xProfile)} NaN of ${IMAGE_WIDTH}, the y profile ${nanCount(cursor.yProfile)} NaN of ${IMAGE_HEIGHT}`, () => {
                assertProfiles(response.spatial[0], cursor);
            });
        });
    });

    afterAll(() => msgController.closeConnection());
});
