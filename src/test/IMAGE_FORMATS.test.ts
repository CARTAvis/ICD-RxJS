import { assertSameValues, spatialProfile, spatialProfileValues } from './CursorHelpers';
import { CARTA } from 'carta-protobuf';
import { firstValueFrom } from 'rxjs';
import { filter } from 'rxjs/operators';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    CONTOUR_TIMEOUT,
    imageFormats,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
} from './CommonHelpers';
import {
    assertVerticesWithinBounds,
    decodeContourSet,
    streamContourImageData,
    vertexCountOfLevel,
} from './ContourHelpers';
import { MessageController } from './MessageController';
import { Stream } from './MyClient';
import config from './config.json';

describe.each(imageFormats('M17_SWex'))('M17_SWex image data ($file)', (image) => {
    const client = MessageController.Instance;
    test(
        'Open the requested image',
        async () => {
            await client.connect(TEST_SERVER_URL);
            await assertBasePath([image]);
            const initial = Stream(CARTA.RegionHistogramData, 1);
            const ack = await client.loadFile(image);
            expect(ack.success).toBe(true);
            expect(ack.fileInfo.name).toBe(image.file);
            await initial;
        },
        CONNECTION_TIMEOUT + OPEN_FILE_TIMEOUT
    );

    afterAll(() => client.closeConnection());

    test(
        'Read channel 0 at full resolution inside the image',
        async () => {
            // Layer 2, tile (1, 1) starts at pixel (256, 256). Samples are from M17_SWex.fits.
            const response = Stream(CARTA.RasterTileData, 3);
            client.addRequiredTiles({ fileId: 0, compressionType: CARTA.CompressionType.NONE, tiles: [0x02001001] });
            const [, data] = await response;
            expect(data).toMatchObject({
                fileId: 0,
                channel: 0,
                stokes: 0,
                compressionType: CARTA.CompressionType.NONE,
            });
            const tile = data.tiles[0];
            expect(tile).toMatchObject({ x: 1, y: 1, layer: 2, width: 256, height: 256 });
            const values = new Float32Array(tile.imageData.slice().buffer);
            expect(values).toHaveLength(256 * 256);
            expect(values[0]).toBeCloseTo(0.0001306891063, 9);
            expect(values[144 * 256 + 64]).toBeCloseTo(-0.003095083637, 9);
            expect(values[234 * 256 + 104]).toBeCloseTo(0.00126924552, 9);
        },
        READ_FILE_TIMEOUT
    );

    test(
        'Read finite x and y profiles through the reference pixel',
        async () => {
            const cursor = Stream(CARTA.SpatialProfileData, 1);
            client.setCursor(0, 320, 400);
            await cursor;
            const response = Stream(CARTA.SpatialProfileData, 1);
            client.setSpatialRequirements({
                fileId: 0,
                regionId: 0,
                spatialProfiles: [
                    { coordinate: 'x', start: 318, end: 323, mip: 1 },
                    { coordinate: 'y', start: 398, end: 403, mip: 1 },
                ],
            });
            const [message] = await response;
            expect(message).toMatchObject({ fileId: 0, channel: 0, x: 320, y: 400 });
            // Five consecutive FITS pixels along each axis, in increasing pixel order.
            assertSameValues(
                spatialProfileValues(spatialProfile(message, 'x')),
                [
                    -0.0014732847921550274, -0.0031227339059114456, -0.003095083637163043, -0.001995250815525651,
                    -0.0012187963584437966,
                ]
            );
            assertSameValues(
                spatialProfileValues(spatialProfile(message, 'y')),
                [
                    -0.002132582711055875, -0.002659401623532176, -0.003095083637163043, -0.003271444933488965,
                    -0.003035211469978094,
                ]
            );
        },
        READ_FILE_TIMEOUT
    );

    test(
        'Trace a nonempty contour on channel 0',
        async () => {
            const imageBounds = { xMin: 0, xMax: 640, yMin: 0, yMax: 800 };
            const level = 0.03125;
            const response = streamContourImageData(1);
            client.setContourParameters({
                fileId: 0,
                referenceFileId: 0,
                imageBounds,
                levels: [level],
                smoothingMode: CARTA.SmoothingMode.NoSmoothing,
                smoothingFactor: 1,
                decimationFactor: 4,
                compressionLevel: 8,
                contourChunkSize: 100000,
            });
            const messages = await response;
            expect(vertexCountOfLevel(messages, level)).toBeGreaterThan(0);
            for (const message of messages) {
                expect(message).toMatchObject({ fileId: 0, channel: 0, stokes: 0 });
                for (const set of message.contourSets) {
                    expect(set.level).toBe(level);
                    assertVerticesWithinBounds(decodeContourSet(set), imageBounds);
                }
            }
        },
        CONTOUR_TIMEOUT
    );

    test(
        'Count finite pixels across all 25 channels',
        async () => {
            const complete = firstValueFrom(
                client.histogramStream.pipe(
                    filter((data) => data.fileId === 0 && data.regionId === -2 && data.progress === 1)
                )
            );
            client.setHistogramRequirements({
                fileId: 0,
                regionId: -2,
                histograms: [{ channel: -2, numBins: 64, fixedNumBins: true }],
            });
            const { histograms, channel } = await complete;
            expect(channel).toBe(-2);
            expect(histograms.bins).toHaveLength(64);
            // Count, mean and sample standard deviation computed from finite FITS pixels.
            expect(histograms.bins.reduce((sum, count) => sum + count, 0)).toBe(5404356);
            expect(histograms.mean).toBeCloseTo(0.000296537608, 8);
            expect(histograms.stdDev).toBeCloseTo(0.012671926405, 7);
        },
        config.timeout.cubeHistogram
    );
});
