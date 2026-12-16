import { CARTA } from 'carta-protobuf';
import Long from 'long';
import { filter, firstValueFrom, timeout } from 'rxjs';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    PLAY_ANIMATOR_TIMEOUT,
    SET_REGION_TIMEOUT,
    SPECTRAL_PROFILE_TIMEOUT,
    TEST_SERVER_URL,
} from './CommonHelpers';
import { completeSpectralProfile, spectralProfileValues } from './CursorHelpers';
import { createRegion } from './MatchHelpers';
import { MessageController } from './MessageController';
import { openFixtureImage, readReferenceTile } from './ScientificReferenceHelpers';
import reference from './fixtures/matching.json';

const controller = MessageController.Instance;
const { NumPixels, Mean, Sum, Min, Max } = CARTA.StatsType;

async function setRegion(regionType: CARTA.RegionType, controlPoints: CARTA.IPoint[], rotation = 0) {
    const regionId = 1;
    await createRegion(0, { regionType, controlPoints, rotation }, regionId);
    return regionId;
}

async function spectrum(fileId: number, regionId: number, statsType: CARTA.StatsType) {
    const request = { fileId, regionId, spectralProfiles: [{ coordinate: 'z', statsTypes: [statsType] }] };
    const response = completeSpectralProfile(request);
    controller.setSpectralRequirements(request);
    const [profile] = (await response).profiles;
    expect(profile).toMatchObject({ coordinate: 'z', statsType });
    return Array.from(spectralProfileValues(profile));
}

/** Every statistics reply for a region, with no time limit between messages. */
function regionStats(fileId: number, regionId: number) {
    return controller.statsStream.pipe(filter((data) => data.fileId === fileId && data.regionId === regionId));
}

/** The statistics replies for a region, failing if the next one takes longer than SPECTRAL_PROFILE_TIMEOUT. */
function stats(fileId: number, regionId: number) {
    return regionStats(fileId, regionId).pipe(timeout(SPECTRAL_PROFILE_TIMEOUT));
}

function value(data: CARTA.IRegionStatsData, type: CARTA.StatsType) {
    return data.statistics.find((stat) => stat.statsType === type)?.value;
}

async function initialStats(fileId: number, regionId: number) {
    const response = firstValueFrom(stats(fileId, regionId));
    controller.setStatsRequirements({
        fileId,
        regionId,
        statsConfigs: [{ coordinate: 'z', statsTypes: [NumPixels, Mean, Sum, Min, Max] }],
    });
    return response;
}

/** Compare the statistics of channel 0 and the sums of every channel with the Astropy reference. */
async function checkRegion(
    fileId: number,
    regionId: number,
    expected: (typeof reference.regions)[number]['images'][number]
) {
    const data = await initialStats(fileId, regionId);
    expect(data.channel).toBe(0);
    // Compared together, so that a failure shows whether the region is misplaced or only differs at its edge.
    expect({
        count: value(data, NumPixels),
        sum: value(data, Sum),
        minimum: value(data, Min),
        maximum: value(data, Max),
    }).toEqual({
        count: expected.count,
        sum: expected.sums[0],
        minimum: expected.minimum,
        maximum: expected.maximum,
    });
    expect(value(data, Mean)).toBeCloseTo(expected.means[0], 7);
    expect(await spectrum(fileId, regionId, Sum)).toEqual(expected.sums);
}

describe('MATCH_WCS_REFERENCE: spatial WCS matching and matched animation frame rules', () => {
    beforeEach(
        async () => {
            await controller.connect(TEST_SERVER_URL);
            controller.closeFile(-1);
            await assertBasePath([]);
            for (const [fileId, expectedShape] of [
                [0, [16, 16, 7]],
                [1, [16, 16, 8]],
            ] as const) {
                const fileName = fileId === 0 ? 'match-source.fits' : 'match-target.fits';
                const ack = await openFixtureImage(fileName, fileId, '0');
                const info = ack.fileInfoExtended;
                if (
                    info.width !== expectedShape[0] ||
                    info.height !== expectedShape[1] ||
                    info.depth !== expectedShape[2]
                ) {
                    throw new Error(`Unexpected shape for ${fileName}: ${info.width} x ${info.height} x ${info.depth}`);
                }
            }
        },
        CONNECTION_TIMEOUT + 2 * OPEN_FILE_TIMEOUT
    );
    afterEach(() => controller.closeConnection());

    test.each(reference.points)(
        'Source ($x, $y) selects target pixel $targetPixel',
        async ({ x, y, spectrum: expected }) => {
            const id = await setRegion(CARTA.RegionType.POINT, [{ x, y }]);
            expect(await spectrum(1, id, Mean)).toEqual(expected);
        },
        SET_REGION_TIMEOUT + SPECTRAL_PROFILE_TIMEOUT
    );

    test.each(reference.regions)(
        'Rectangle at $center with size $size',
        async ({ center, size, images: perImage }) => {
            const id = await setRegion(CARTA.RegionType.RECTANGLE, [
                { x: center[0], y: center[1] },
                { x: size[0], y: size[1] },
            ]);
            for (const [fileId, expected] of perImage.entries()) {
                await checkRegion(fileId, id, expected);
            }
        },
        SET_REGION_TIMEOUT + 2 * SPECTRAL_PROFILE_TIMEOUT
    );

    // Each image has its own test, so a failure shows whether the source or the rotated target is wrong.
    // A circle looks the same at any angle. The other two fail on the target if the backend keeps the
    // pixel angle of the source instead of turning the ellipse with the sky.
    describe.each(reference.ellipses)('$name with radii $size and rotation $rotation', (ellipse) => {
        test.each([
            { fileId: 0, image: 'source' },
            { fileId: 1, image: 'target, rotated by 30 degrees' },
        ])(
            'Statistics and spectral sums on the $image',
            async ({ fileId }) => {
                const id = await setRegion(
                    CARTA.RegionType.ELLIPSE,
                    [
                        { x: ellipse.center[0], y: ellipse.center[1] },
                        { x: ellipse.size[0], y: ellipse.size[1] },
                    ],
                    ellipse.rotation
                );
                await checkRegion(fileId, id, ellipse.images[fileId]);
            },
            SET_REGION_TIMEOUT + 2 * SPECTRAL_PROFILE_TIMEOUT
        );
    });

    test(
        'START_ANIMATION rounds, clamps, and skips NaN and short-list entries in matchedFrames',
        async () => {
            // Session.cc:2230-2246: std::round(std::clamp(z_val, 0.0f, float(Depth - 1))),
            // skipping non-finite entries and offsets >= frame_numbers.size().
            // NaN comes before 7.6, so a backend that read NaN as channel 0 would visit 0 before 7.
            // The list ends at offset 4 with -0.6 -> 0, so file 1 must stay at channel 0 at offset 5.
            const frameNumbers = [2.49, 2.51, Number.NaN, 7.6, -0.6];
            const expectedChannels = [2, 3, 7, 0];
            const targetMeans = reference.regions[0].images[1].means;
            const id = await setRegion(CARTA.RegionType.RECTANGLE, [
                { x: 7, y: 7 },
                { x: 6, y: 4 },
            ]);
            // Move off channel zero first so offset 0 triggers a frame update.
            await readReferenceTile(controller, 0, 6);
            await initialStats(1, id);

            const results: CARTA.IRegionStatsData[] = [];
            // No timeout here: the animation can pause between frames for longer than SPECTRAL_PROFILE_TIMEOUT
            // without that being a failure, and the test timeout bounds the wait for `finished`.
            const statsSub = regionStats(1, id).subscribe((data) => results.push(data));
            const finished = firstValueFrom(
                controller.rasterTileStream.pipe(filter((data) => data.fileId === 0 && data.channel === 5))
            );
            const flow = controller.rasterTileStream.pipe(filter((data) => data.fileId === 0)).subscribe((data) => {
                controller.sendAnimationFlowControl({
                    fileId: 0,
                    animationId: data.animationId,
                    receivedFrame: { channel: data.channel, stokes: 0 },
                    timestamp: Long.fromNumber(Date.now()),
                });
            });
            try {
                const ack = await controller.startAnimation({
                    fileId: 0,
                    firstFrame: { channel: 0, stokes: 0 },
                    startFrame: { channel: 0, stokes: 0 },
                    lastFrame: { channel: 5, stokes: 0 },
                    deltaFrame: { channel: 1, stokes: 0 },
                    requiredTiles: { fileId: 0, tiles: [0], compressionType: CARTA.CompressionType.NONE },
                    frameRate: 5,
                    looping: false,
                    reverse: false,
                    matchedFrames: { 1: { frameNumbers } },
                });
                expect(ack.success).toBe(true);
                await finished;
                controller.stopAnimation({ fileId: 0, endFrame: { channel: 5, stokes: 0 } });
                expect(results.map((data) => data.channel)).toEqual(expectedChannels);
                // File 1 is updated after file 0's tiles, so an update at offset 5 could arrive after `finished`.
                // Ask for file 1's statistics again: the reply carries its current channel.
                expect((await initialStats(1, id)).channel).toBe(0);
                // The reply above also lands in `results`.
                results.slice(0, expectedChannels.length).forEach((data, index) => {
                    expect(value(data, Mean)).toBeCloseTo(targetMeans[expectedChannels[index]], 7);
                });
            } finally {
                flow.unsubscribe();
                statsSub.unsubscribe();
            }
        },
        PLAY_ANIMATOR_TIMEOUT
    );
});
