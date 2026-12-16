import { CARTA } from 'carta-protobuf';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    CONTOUR_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { decodeContourSet, streamContourImageData } from './ContourHelpers';
import { MessageController } from './MessageController';

describe('Contour compression preserves closed loops', () => {
    const client = MessageController.Instance;

    beforeAll(() => client.connect(TEST_SERVER_URL), CONNECTION_TIMEOUT);
    afterAll(() => client.closeConnection());

    test(
        'closed endpoints stay identical at a rounding factor of 3',
        async () => {
            const openFile: CARTA.IOpenFile = {
                directory: TEST_SUBDIRECTORY,
                file: 'M17_SWex.fits',
                hdu: '',
                fileId: 0,
                renderMode: CARTA.RenderMode.RASTER,
            };
            await assertBasePath([openFile]);
            const opened = await client.loadFile(openFile);
            expect(opened.success).toBe(true);

            const contours = async (compressionLevel: number) => {
                const stream = streamContourImageData(1);
                expect(
                    client.setContourParameters({
                        fileId: 0,
                        referenceFileId: 0,
                        levels: [0.15],
                        smoothingMode: CARTA.SmoothingMode.NoSmoothing,
                        smoothingFactor: 1,
                        decimationFactor: 3,
                        compressionLevel,
                        contourChunkSize: 100000,
                    })
                ).toBe(true);
                return (await stream).map((message) => decodeContourSet(message.contourSets![0]));
            };
            const original = await contours(0);
            const compressed = await contours(8);

            // Non-compressed coordinates identify which polylines the backend traced as closed.
            expect(compressed).toHaveLength(original.length);
            let closedLoops = 0;
            for (const [chunk, { vertices, startIndices }] of original.entries()) {
                const encoded = compressed[chunk];
                expect(encoded.startIndices).toEqual(startIndices);
                expect(encoded.vertices).toHaveLength(vertices.length);
                if (!vertices.length) {
                    continue;
                }
                expect(encoded.decimationFactor).toBe(3);
                for (const [index, first] of startIndices.entries()) {
                    const last = (startIndices[index + 1] ?? vertices.length) - 2;
                    if (
                        last <= first ||
                        vertices[first] !== vertices[last] ||
                        vertices[first + 1] !== vertices[last + 1]
                    ) {
                        continue;
                    }
                    closedLoops++;
                    expect(encoded.vertices.slice(last, last + 2)).toEqual(encoded.vertices.slice(first, first + 2));
                }
            }
            expect(closedLoops).toBeGreaterThan(0);
        },
        CONTOUR_TIMEOUT
    );
});
