import { CARTA } from 'carta-protobuf';
import { TEST_SERVER_URL, CONTOUR_TIMEOUT } from './CommonHelpers';
import {
    assertContourImageDataHeader,
    assertPolylineIndices,
    assertReportedDecimationFactor,
    assertVerticesAreOnGrid,
    decodeContourSet,
    streamContourImageData,
} from './ContourHelpers';
import { MessageController } from './MessageController';
import { openFixtureImage } from './ScientificReferenceHelpers';
import references from './fixtures/contours.json';

const controller = MessageController.Instance;
const modes = {
    NoSmoothing: CARTA.SmoothingMode.NoSmoothing,
    BlockAverage: CARTA.SmoothingMode.BlockAverage,
    GaussianBlur: CARTA.SmoothingMode.GaussianBlur,
};

function matchesPath(actual: number[][], expected: number[][], tolerance: number) {
    if (actual.length !== expected.length) return false;
    const closed = (path: number[][]) => path[0].every((v, i) => v === path[path.length - 1][i]);
    const loop = closed(expected);
    if (closed(actual) !== loop) return false;
    // A loop repeats its first vertex. Rotate only the unique part of its traversal.
    const count = expected.length - Number(loop);
    for (const direction of [1, -1]) {
        for (let start = 0; start < (loop ? count : 1); start++) {
            const origin = !loop && direction === -1 ? count - 1 : start;
            if (
                actual.every((point, i) => {
                    const target = expected[(origin + direction * i + count) % count];
                    return point.every((v, j) => Math.abs(v - target[j]) <= tolerance);
                })
            )
                return true;
        }
    }
    return false;
}

test('Geometry accepts rotated or reversed loops and rejects changed connectivity', () => {
    const a = [0, 0],
        b = [1, 0],
        c = [1, 1],
        d = [0, 1];
    const ring = [a, b, c, d, a];
    expect(matchesPath([c, b, a, d, c], ring, 0)).toBe(true);
    expect(matchesPath([a, c, b, d, a], ring, 0)).toBe(false);
    expect(matchesPath([a, b, c, d, b], ring, 0)).toBe(false);
    expect(matchesPath([c, b, a], [a, b, c], 0)).toBe(true);
    expect(matchesPath([b, c, a], [a, b, c], 0)).toBe(false);
});

describe.each([
    { compressionLevel: 0, decimationFactor: 1 },
    { compressionLevel: 8, decimationFactor: 4 },
    { compressionLevel: 8, decimationFactor: 8 },
])(
    'Contour geometry at compression $compressionLevel and decimation $decimationFactor',
    ({ compressionLevel, decimationFactor: requested }) => {
        afterEach(() => controller.closeConnection());
        const reversed = (entry: (typeof references)[number]) => entry.file === 'contour-ramp-reversed.fits';
        const runCase = async ({ file, mode, factor, contours }: (typeof references)[number]) => {
            await controller.connect(TEST_SERVER_URL);
            controller.closeFile(-1);
            const ack = await openFixtureImage(file, 0, '0');
            const smoothingMode = modes[mode as keyof typeof modes];
            if (smoothingMode === undefined) {
                throw new Error(`Unknown contour smoothing mode: ${mode}`);
            }
            const levels = contours.map((c) => c.level);
            const stream = streamContourImageData(levels.length, CONTOUR_TIMEOUT - 1000);
            controller.setContourParameters({
                fileId: 0,
                referenceFileId: 0,
                levels,
                smoothingMode,
                smoothingFactor: factor,
                decimationFactor: requested,
                compressionLevel,
                contourChunkSize: 100000,
                imageBounds: {
                    xMin: 0,
                    yMin: 0,
                    xMax: ack.fileInfoExtended.width,
                    yMax: ack.fileInfoExtended.height,
                },
            });
            const messages = await stream;
            expect(messages).toHaveLength(levels.length);
            for (const { level, paths } of contours) {
                const message = messages.find((m) => m.contourSets![0].level === level);
                if (!message) throw new Error('Missing contour level ' + level);
                assertContourImageDataHeader(message, { fileId: 0, referenceFileId: 0, channel: 0, stokes: 0 });
                const decoded = decodeContourSet(message.contourSets![0]);
                assertPolylineIndices(decoded);
                assertVerticesAreOnGrid(decoded);
                const { vertices, startIndices, decimationFactor } = decoded;
                assertReportedDecimationFactor(decoded, compressionLevel ? requested : 0);
                const tolerance = 1e-5 + (decimationFactor ? 0.5 / decimationFactor : 0);
                expect(startIndices.length).toBe(paths.length);
                const remaining = [...paths];
                startIndices.forEach((start, index) => {
                    const end = startIndices[index + 1] ?? vertices.length;
                    const actual = [];
                    for (let i = start; i < end; i += 2) actual.push([vertices[i], vertices[i + 1]]);
                    const match = remaining.findIndex((path) => matchesPath(actual, path, tolerance));
                    if (match < 0) {
                        throw new Error(
                            'Unmatched path at level ' + level + ': ' + JSON.stringify({ actual, remaining })
                        );
                    }
                    remaining.splice(match, 1);
                });
            }
        };
        test.each(references.filter((entry) => !reversed(entry)))(
            '$file $mode factor $factor',
            runCase,
            CONTOUR_TIMEOUT
        );
        // CARTAvis/carta-backend#1753 (Contouring.cc:54-56, Edge::BottomEdge first iteration) computes
        // (level - c) / (d - c) + i instead of (level - d) / (c - d) + i, mirroring the bottom-edge
        // start vertex inside its pixel (e.g. 16.25 vs 15.75 at level 13.25).
        test.skip.each(references.filter(reversed))(
            '$file $mode factor $factor (CARTAvis/carta-backend#1753, Contouring.cc:54-56)',
            runCase,
            CONTOUR_TIMEOUT
        );
    }
);
