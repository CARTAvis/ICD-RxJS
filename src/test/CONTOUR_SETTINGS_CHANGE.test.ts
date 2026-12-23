import { CARTA } from 'carta-protobuf';
import _ from 'lodash';
import { MessageController } from './MessageController';
import { checkConnection, Stream } from './MyClient';
import { decodeContourSet, streamContourImageData } from './ContourHelpers';
import {
    CONNECTION_TIMEOUT,
    CONTOUR_LARGE_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
    assertBasePath,
} from './CommonHelpers';

const openFile: CARTA.IOpenFile = {
    directory: TEST_SUBDIRECTORY,
    file: 'M17_SWex.fits',
    hdu: '0',
    fileId: 0,
    renderMode: CARTA.RenderMode.RASTER,
};

/**
 * The backend can calculate the contours of two SET_CONTOUR_PARAMETERS at the same time. The second
 * one is sent once the first level of the first one has arrived.
 *
 * Many more levels than the backend has threads, so that most of them are still waiting when the
 * first one is sent. These are above the image maximum: only the levels are checked, so the replies
 * need no vertices.
 */
const levelCount = 500;
const firstLevels = Array.from({ length: levelCount }, (_, i) => 1000 + i);

function setContourParameters(levels: number[], smoothingFactor: number = 1): CARTA.ISetContourParameters {
    return {
        fileId: 0,
        referenceFileId: 0,
        levels,
        imageBounds: { xMin: 0, xMax: 640, yMin: 0, yMax: 800 },
        smoothingMode: smoothingFactor > 1 ? CARTA.SmoothingMode.GaussianBlur : CARTA.SmoothingMode.NoSmoothing,
        smoothingFactor,
        decimationFactor: 4,
        compressionLevel: 8,
        contourChunkSize: 100000,
    };
}

describe('CONTOUR_SETTINGS_CHANGE: Testing new contour settings while contours are calculated', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directory with it |`, async () => {
        await assertBasePath([openFile]);
    });

    describe.each([
        { name: 'the same number of', newLevels: firstLevels.map((level) => level + 10000) },
        { name: 'more', newLevels: Array.from({ length: levelCount + 100 }, (_, i) => 20000 + i) },
    ])('SET_CONTOUR_PARAMETERS with $name levels', ({ newLevels }) => {
        test(
            `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
            async () => {
                msgController.closeFile(-1);
                const histogram = Stream(CARTA.RegionHistogramData, 1);
                expect((await msgController.loadFile(openFile)).success).toBe(true);
                await histogram;
            },
            OPEN_FILE_TIMEOUT
        );

        test(
            `each calculation should return its own levels, once each, within ${CONTOUR_LARGE_TIMEOUT} ms`,
            async () => {
                const firstReply = streamContourImageData(1);
                const allReplies = streamContourImageData(levelCount + newLevels.length);
                msgController.setContourParameters(setContourParameters(firstLevels));
                await firstReply;
                msgController.setContourParameters(setContourParameters(newLevels));

                // The number of replies is fixed, so a level that is missing also means that another level
                // came twice, or that a reply has a level that was never requested
                const levels = new Set((await allReplies).map((message) => message.contourSets![0].level!));
                expect(firstLevels.filter((level) => !levels.has(level))).toEqual([]);
                expect(newLevels.filter((level) => !levels.has(level))).toEqual([]);
            },
            CONTOUR_LARGE_TIMEOUT
        );
    });

    describe('SET_CONTOUR_PARAMETERS with other levels and another smoothing factor', () => {
        // Levels inside the range of channel 0, so that the vertices show which smoothing was used
        const smoothedLevels = Array.from({ length: levelCount }, (_, i) => 0.005 + i * 0.00002);
        const unsmoothedLevels = smoothedLevels.map((level) => level + 0.00001);
        const unsmoothedVertices = new Map<number, Float32Array>();

        test(
            `the contours without smoothing should arrive within ${CONTOUR_LARGE_TIMEOUT} ms, as a reference`,
            async () => {
                const replies = streamContourImageData(levelCount);
                msgController.setContourParameters(setContourParameters(unsmoothedLevels));
                (await replies).forEach((message) => {
                    const { level, vertices } = decodeContourSet(message.contourSets![0]);
                    expect(message.progress).toEqual(1);
                    expect(vertices.length).toBeGreaterThan(0);
                    unsmoothedVertices.set(level, vertices);
                });
                expect(unsmoothedVertices.size).toEqual(levelCount);
            },
            CONTOUR_LARGE_TIMEOUT
        );

        test(
            `no contour of the new levels should come from the smoothed image, within ${CONTOUR_LARGE_TIMEOUT} ms`,
            async () => {
                expect(unsmoothedVertices.size).toEqual(levelCount);
                const firstReply = streamContourImageData(1);
                const allReplies = streamContourImageData(2 * levelCount);
                msgController.setContourParameters(setContourParameters(smoothedLevels, 5));
                await firstReply;
                msgController.setContourParameters(setContourParameters(unsmoothedLevels));

                const wrongLevels = (await allReplies)
                    .map((message) => decodeContourSet(message.contourSets![0]))
                    .filter(({ level, vertices }) => {
                        const reference = unsmoothedVertices.get(level);
                        return reference && !_.isEqual(vertices, reference);
                    })
                    .map(({ level }) => level);
                expect(wrongLevels).toEqual([]);
            },
            CONTOUR_LARGE_TIMEOUT
        );
    });

    afterAll(() => msgController.closeConnection());
});
