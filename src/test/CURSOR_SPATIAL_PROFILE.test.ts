import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertNoResponse,
    assertOnlyRequested,
    assertSameValues,
    collectCursorResponse,
    CursorResponse,
    decimatedProfile,
    spatialProfile,
    spatialProfileValues,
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
 * qa_xyProfiler.fits is a 100 x 100 image of zeros with three pixels set to 1: (0, 0), (50, 50) and
 * (99, 99). Every profile the tests expect follows from that, so it is computed here rather than
 * written out.
 */
const IMAGE_SIZE = 100;
const ONE_PIXELS: [number, number][] = [
    [0, 0],
    [50, 50],
    [99, 99],
];

function pixelValue(x: number, y: number): number {
    return ONE_PIXELS.some(([oneX, oneY]) => oneX === x && oneY === y) ? 1 : 0;
}

/** The x profile at row y: the pixels (0, y) to (99, y). */
function row(y: number): number[] {
    return Array.from({ length: IMAGE_SIZE }, (_, x) => pixelValue(x, y));
}

/** The y profile at column x: the pixels (x, 0) to (x, 99). */
function column(x: number): number[] {
    return Array.from({ length: IMAGE_SIZE }, (_, y) => pixelValue(x, y));
}

interface CursorCase {
    point: CARTA.IPoint;
    /** The pixel the backend reports, which it finds by rounding each coordinate half away from zero. */
    pixel: { x: number; y: number };
}

interface ProfileRequest {
    start: number;
    end: number;
    mip: number;
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    addTilesReq: CARTA.IAddRequiredTiles;
    cursorBeforeRequirements: CursorCase;
    cursorsInImage: CursorCase[];
    cursorsOutsideImage: CARTA.IPoint[];
    repeatedCursor: CursorCase;
    partialRequirements: { x: ProfileRequest; y: ProfileRequest };
    mipRequirements: { x: ProfileRequest; y: ProfileRequest };
}

let assertItem: AssertItem = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'qa_xyProfiler.fits',
        hdu: '0',
        fileId: 0,
        renderMode: CARTA.RenderMode.RASTER,
    },
    addTilesReq: {
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
        tiles: [0],
    },
    cursorBeforeRequirements: { point: { x: 51, y: 51 }, pixel: { x: 51, y: 51 } },
    // Consecutive points must differ: the backend answers a SET_CURSOR only when the point has moved
    cursorsInImage: [
        // Every point which rounds to the middle one-pixel, including both ends of the rounding
        { point: { x: 50, y: 50 }, pixel: { x: 50, y: 50 } },
        { point: { x: 49.5, y: 49.5 }, pixel: { x: 50, y: 50 } },
        { point: { x: 49.5, y: 50.49 }, pixel: { x: 50, y: 50 } },
        { point: { x: 50.49, y: 49.5 }, pixel: { x: 50, y: 50 } },
        { point: { x: 50.49, y: 50.49 }, pixel: { x: 50, y: 50 } },
        // The four corners, whose profiles run along the edges of the image
        { point: { x: 0, y: 0 }, pixel: { x: 0, y: 0 } },
        { point: { x: 0, y: 99 }, pixel: { x: 0, y: 99 } },
        { point: { x: 99, y: 0 }, pixel: { x: 99, y: 0 } },
        { point: { x: 99, y: 99 }, pixel: { x: 99, y: 99 } },
        // Just inside the edges: these still round onto the first and the last pixel
        { point: { x: -0.49, y: -0.49 }, pixel: { x: 0, y: 0 } },
        { point: { x: 99.49, y: 99.49 }, pixel: { x: 99, y: 99 } },
    ],
    // Points which round to a pixel outside the image: x = 100, y = -1, and far outside
    cursorsOutsideImage: [
        { x: 99.5, y: 50 },
        { x: 50, y: -0.5 },
        { x: 200, y: 200 },
    ],
    repeatedCursor: { point: { x: 50, y: 50 }, pixel: { x: 50, y: 50 } },
    // What the frontend asks for when the view shows part of the image: the visible range of each axis
    partialRequirements: {
        x: { start: 40, end: 60, mip: 1 },
        y: { start: 45, end: 55, mip: 1 },
    },
    // What the frontend asks for when the view is zoomed out: every second pixel's worth of data
    mipRequirements: {
        x: { start: 0, end: IMAGE_SIZE, mip: 2 },
        y: { start: 40, end: 60, mip: 2 },
    },
};

const FULL_RESOLUTION: { x: ProfileRequest; y: ProfileRequest } = {
    x: { start: 0, end: IMAGE_SIZE, mip: 1 },
    y: { start: 0, end: IMAGE_SIZE, mip: 1 },
};

function spatialRequirements(requests: { x: ProfileRequest; y: ProfileRequest }): CARTA.ISetSpatialRequirements {
    return {
        fileId: 0,
        regionId: 0,
        spatialProfiles: [
            { coordinate: 'x', ...requests.x },
            { coordinate: 'y', ...requests.y },
        ],
    };
}

/** One SPATIAL_PROFILE_DATA, for the cursor of file 0 at the given pixel of channel 0, stokes 0. */
function assertCursorMessage(response: CursorResponse, pixel: { x: number; y: number }): CARTA.SpatialProfileData {
    expect(response.spatial.length).toEqual(1);
    const message = response.spatial[0];
    expect(message.fileId).toEqual(0);
    expect(message.regionId).toEqual(0);
    expect(message.x).toEqual(pixel.x);
    expect(message.y).toEqual(pixel.y);
    expect(message.channel).toEqual(0);
    expect(message.stokes).toEqual(0);
    expect(message.value).toEqual(pixelValue(pixel.x, pixel.y));
    return message;
}

/**
 * The x and y profiles through the pixel, over the requested ranges. The backend echoes the requested
 * start, end and mip, even when it widened the range to decimate it.
 */
function assertProfiles(
    message: CARTA.SpatialProfileData,
    pixel: { x: number; y: number },
    requests: { x: ProfileRequest; y: ProfileRequest }
) {
    expect(message.profiles.length).toEqual(2);
    const expected = { x: row(pixel.y), y: column(pixel.x) };
    (['x', 'y'] as const).forEach((coordinate) => {
        const request = requests[coordinate];
        const profile = spatialProfile(message, coordinate);
        expect(profile.start).toEqual(request.start);
        expect(profile.end).toEqual(request.end);
        expect(profile.mip).toEqual(request.mip);
        const expectedValues =
            request.mip > 1
                ? decimatedProfile(expected[coordinate], request.start, request.end, request.mip)
                : expected[coordinate].slice(request.start, request.end);
        assertSameValues(spatialProfileValues(profile), expectedValues);
    });
}

describe('CURSOR_SPATIAL_PROFILE: Testing if cursor spatial profiles are delivered correctly', () => {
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

    describe(`SET_CURSOR before any spatial requirements`, () => {
        const cursor = assertItem.cursorBeforeRequirements;
        let response: CursorResponse;

        test(
            `SET_CURSOR {${cursor.point.x}, ${cursor.point.y}} should return SPATIAL_PROFILE_DATA within ${CURSOR_TIMEOUT} ms`,
            async () => {
                const cursorResponse = collectCursorResponse(1);
                msgController.setCursor(0, cursor.point.x!, cursor.point.y!);
                response = await cursorResponse;
                assertOnlyRequested(response);
            },
            CURSOR_TIMEOUT + QUIET_TIME
        );

        test(`it should carry the value at pixel (${cursor.pixel.x}, ${cursor.pixel.y}) and no profiles`, () => {
            const message = assertCursorMessage(response, cursor.pixel);
            expect(message.profiles.length).toEqual(0);
        });
    });

    describe(`SET_SPATIAL_REQUIREMENTS for x and y at full resolution`, () => {
        const pixel = assertItem.cursorBeforeRequirements.pixel;
        let response: CursorResponse;

        test(
            `should return SPATIAL_PROFILE_DATA for the current cursor within ${CURSOR_TIMEOUT} ms`,
            async () => {
                const cursorResponse = collectCursorResponse(1);
                msgController.setSpatialRequirements(spatialRequirements(FULL_RESOLUTION));
                response = await cursorResponse;
                assertOnlyRequested(response);
            },
            CURSOR_TIMEOUT + QUIET_TIME
        );

        test(`it should carry row ${pixel.y} as the x profile and column ${pixel.x} as the y profile`, () => {
            assertProfiles(assertCursorMessage(response, pixel), pixel, FULL_RESOLUTION);
        });
    });

    assertItem.cursorsInImage.forEach((cursor) => {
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

            test(`it should be for pixel (${cursor.pixel.x}, ${cursor.pixel.y}), with row ${cursor.pixel.y} and column ${cursor.pixel.x} as its profiles`, () => {
                assertProfiles(assertCursorMessage(response, cursor.pixel), cursor.pixel, FULL_RESOLUTION);
            });
        });
    });

    describe(`SET_CURSOR outside the image`, () => {
        assertItem.cursorsOutsideImage.forEach((point) => {
            test(
                `SET_CURSOR {${point.x}, ${point.y}} should draw no message within ${QUIET_TIME} ms`,
                async () => {
                    await assertNoResponse(() => msgController.setCursor(0, point.x!, point.y!), QUIET_TIME);
                },
                QUIET_TIME + CURSOR_TIMEOUT
            );
        });

        test(`the backend should still answer FILE_LIST_REQUEST`, async () => {
            const fileListResponse = await msgController.getFileList(TEST_SUBDIRECTORY, 0);
            expect(fileListResponse.success).toBe(true);
        });
    });

    describe(`SET_CURSOR to the point the cursor is already at`, () => {
        const cursor = assertItem.repeatedCursor;

        test(
            `SET_CURSOR {${cursor.point.x}, ${cursor.point.y}} should return SPATIAL_PROFILE_DATA within ${CURSOR_TIMEOUT} ms`,
            async () => {
                const cursorResponse = collectCursorResponse(1);
                msgController.setCursor(0, cursor.point.x!, cursor.point.y!);
                const response = await cursorResponse;
                assertOnlyRequested(response);
                assertCursorMessage(response, cursor.pixel);
            },
            CURSOR_TIMEOUT + QUIET_TIME
        );

        test(
            `the same SET_CURSOR again should draw no message within ${QUIET_TIME} ms: the cursor has not moved`,
            async () => {
                await assertNoResponse(() => msgController.setCursor(0, cursor.point.x!, cursor.point.y!), QUIET_TIME);
            },
            QUIET_TIME + CURSOR_TIMEOUT
        );
    });

    describe(`SET_SPATIAL_REQUIREMENTS for part of each axis`, () => {
        const pixel = assertItem.repeatedCursor.pixel;
        const requests = assertItem.partialRequirements;
        let response: CursorResponse;

        test(
            `should return SPATIAL_PROFILE_DATA for the current cursor within ${CURSOR_TIMEOUT} ms`,
            async () => {
                const cursorResponse = collectCursorResponse(1);
                msgController.setSpatialRequirements(spatialRequirements(requests));
                response = await cursorResponse;
                assertOnlyRequested(response);
            },
            CURSOR_TIMEOUT + QUIET_TIME
        );

        test(`the x profile should be pixels ${requests.x.start} to ${requests.x.end - 1} of row ${pixel.y}, the y profile pixels ${requests.y.start} to ${requests.y.end - 1} of column ${pixel.x}`, () => {
            assertProfiles(assertCursorMessage(response, pixel), pixel, requests);
        });
    });

    describe(`SET_SPATIAL_REQUIREMENTS at mip 2`, () => {
        const pixel = assertItem.repeatedCursor.pixel;
        const requests = assertItem.mipRequirements;
        let response: CursorResponse;

        test(
            `should return SPATIAL_PROFILE_DATA for the current cursor within ${CURSOR_TIMEOUT} ms`,
            async () => {
                const cursorResponse = collectCursorResponse(1);
                msgController.setSpatialRequirements(spatialRequirements(requests));
                response = await cursorResponse;
                assertOnlyRequested(response);
            },
            CURSOR_TIMEOUT + QUIET_TIME
        );

        // The image has no mipmap dataset, so the backend decimates the full-resolution profile
        test(`each profile should hold the lowest and highest value of every block of 4 pixels, in order`, () => {
            assertProfiles(assertCursorMessage(response, pixel), pixel, requests);
        });
    });

    afterAll(() => msgController.closeConnection());
});
