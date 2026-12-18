import { CARTA } from 'carta-protobuf';
import { decompress as zstdDecompress } from 'fzstd';
import { MessageController } from './MessageController';

/*
 * The backend compresses contour coordinates with Zstd. They are decoded with fzstd, a pure JavaScript
 * decoder, rather than node's zlib: zlib only gained Zstd in node 22.15, and the CI images run node
 * 12 to 20.
 */

/**
 * Shared steps for the CONTOUR_* tests. What CONTOUR_IMAGE_DATA carries is an encoded vertex list,
 * so the tests need the decoder before they can check anything about the contours themselves; the
 * rest is the streaming behaviour, which every one of them observes the same way.
 *
 * These are plain assertions rather than jest tests: the test titles and timeouts belong to the
 * test files, so that every test( ) a file registers can be read there.
 */

/**
 * These helpers check every vertex of contours which can run to hundreds of thousands of vertices.
 * One expect( ) per vertex made a single test take minutes, so each check collects the offenders in
 * a plain loop and asserts once that there are none, reporting the first few if there are.
 */
function firstFew<T>(offenders: T[]): T[] {
    return offenders.slice(0, 10);
}

/** A contour set with its coordinates decoded, as the frontend would draw them. */
export interface DecodedContourSet {
    level: number;
    /** Image coordinates, [x0, y0, x1, y1, …]. */
    vertices: Float32Array;
    /** Index into vertices of the first coordinate of each polyline. */
    startIndices: Int32Array;
    /**
     * The decimation factor the backend reported, which is also how it says which encoding it used:
     * 1 or more for Zstd, 0 for plain little-endian float32.
     */
    decimationFactor: number;
}

/** Copy a protobuf bytes field out of the decoder's buffer, which is a view into a larger one. */
function copyBytes(bytes: Uint8Array): ArrayBuffer {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

/**
 * Undo Compression.cc's RoundAndEncodeVertices: Zstd, then the byte shuffle of each block of four
 * int32s, then the per-axis delta encoding, then the scale back from 1/Nths of a pixel. These are the
 * steps of carta_computation.cc decodeArray(), which is what the frontend runs on these bytes.
 *
 * decodeArray() scales each delta before adding them up. Here the deltas are added up as integers and
 * scaled once at the end, so each vertex is k/N rounded once to float32 and assertVerticesAreOnGrid
 * can bound the error. For a power-of-two N the two orders give the same floats.
 */
function decodeZstdCoordinates(
    level: number,
    rawCoordinates: Uint8Array,
    uncompressedCoordinatesSize: number,
    decimationFactor: number
): Float32Array {
    const bytes = zstdDecompress(rawCoordinates);
    if (bytes.length !== uncompressedCoordinatesSize) {
        throw new Error(
            `contour level ${level}: Zstd-decompressed coordinates are ${bytes.length} bytes, ` +
                `but uncompressed_coordinates_size says ${uncompressedCoordinatesSize}`
        );
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = uncompressedCoordinatesSize / 4;
    const deltas = new Int32Array(count);
    const blockedLength = 4 * Math.floor(count / 4);

    let v = 0;
    for (v = 0; v < blockedLength; v += 4) {
        const block = 4 * v;
        for (let value = 0; value < 4; value++) {
            // The four bytes of one int32 were written a stride of four apart
            const bits =
                view.getUint8(block + value) |
                (view.getUint8(block + value + 4) << 8) |
                (view.getUint8(block + value + 8) << 16) |
                (view.getUint8(block + value + 12) << 24) |
                0;
            deltas[v + value] = bits;
        }
    }
    // The tail shorter than a block is left unshuffled by the encoder
    for (; v < count; v++) {
        deltas[v] = view.getInt32(4 * v, true);
    }

    const coordinates = new Float32Array(count);
    let lastX = 0;
    let lastY = 0;
    for (let i = 0; i < count - 1; i += 2) {
        lastX += deltas[i];
        lastY += deltas[i + 1];
        coordinates[i] = lastX / decimationFactor;
        coordinates[i + 1] = lastY / decimationFactor;
    }
    return coordinates;
}

/**
 * The coordinates of one contour set, whichever of the two encodings the backend chose. The backend
 * sends plain float32 and reports decimation_factor = 0 whenever its compression level is below 1:
 * when it was built with DisableContourCompression, or when SET_CONTOUR_PARAMETERS asked for
 * compression_level 0. Otherwise it Zstd-compresses and reports the factor it rounded to.
 */
export function decodeContourSet(contourSet: CARTA.IContourSet): DecodedContourSet {
    const decimationFactor = contourSet.decimationFactor!;
    const rawCoordinates = contourSet.rawCoordinates;
    let vertices: Float32Array;

    if (!rawCoordinates || rawCoordinates.byteLength === 0) {
        // A level which crosses no pixel of the image, or the final chunk of a streamed level when the
        // last polyline traced has just been flushed, is answered with the level alone
        vertices = new Float32Array(0);
    } else if (decimationFactor >= 1) {
        vertices = decodeZstdCoordinates(
            contourSet.level!,
            rawCoordinates,
            contourSet.uncompressedCoordinatesSize!,
            decimationFactor
        );
    } else {
        if (rawCoordinates.byteLength !== contourSet.uncompressedCoordinatesSize) {
            throw new Error(
                `contour level ${contourSet.level}: plain float32 coordinates are ${rawCoordinates.byteLength} ` +
                    `bytes, but uncompressed_coordinates_size says ${contourSet.uncompressedCoordinatesSize}`
            );
        }
        vertices = new Float32Array(copyBytes(rawCoordinates));
    }

    const rawStartIndices = contourSet.rawStartIndices;
    const startIndices =
        rawStartIndices && rawStartIndices.byteLength ? new Int32Array(copyBytes(rawStartIndices)) : new Int32Array(0);

    return { level: contourSet.level!, vertices, startIndices, decimationFactor };
}

/**
 * The vertices as [x, y] pairs on the 1/Nth pixel grid the request asked for. A Zstd-encoded set is
 * already there, and rounding a plain float32 set the same way is what makes one expected geometry
 * serve both encodings.
 */
export function verticesOnGrid(decoded: DecodedContourSet, decimationFactor: number): number[][] {
    const pairs: number[][] = [];
    for (let i = 0; i < decoded.vertices.length; i += 2) {
        pairs.push([
            Math.round(decoded.vertices[i] * decimationFactor) / decimationFactor,
            Math.round(decoded.vertices[i + 1] * decimationFactor) / decimationFactor,
        ]);
    }
    return pairs;
}

/** The fields of CONTOUR_IMAGE_DATA which say what the contours are of, rather than what they are. */
export function assertContourImageDataHeader(
    contourImageData: CARTA.IContourImageData,
    expected: { fileId: number; referenceFileId: number; channel: number; stokes: number }
) {
    expect(contourImageData.fileId).toEqual(expected.fileId);
    expect(contourImageData.referenceFileId).toEqual(expected.referenceFileId);
    expect(contourImageData.channel).toEqual(expected.channel);
    expect(contourImageData.stokes).toEqual(expected.stokes);
    // One set per message: the backend fills a message per level per chunk, never several at once
    expect(contourImageData.contourSets!.length).toEqual(1);
}

/** The spacing of float32 values near 1. */
const FLOAT32_EPSILON = Math.pow(2, -23);

/**
 * A Zstd-encoded set has already been rounded to 1/Nth of a pixel by the backend, so nothing is left
 * for verticesOnGrid to move. This is the rounding contract itself, and it can only be checked on a
 * build which compresses.
 *
 * The decoded value is k/N stored as a float32, so it misses the grid by up to half a float32 ulp
 * of the coordinate. For a power-of-two N that is exact, but for N = 3 or 10 at x ≈ 4000 the miss is
 * about 1e-4, so the tolerance scales with the coordinate's size rather than being fixed.
 */
export function assertVerticesAreOnGrid(decoded: DecodedContourSet) {
    if (decoded.decimationFactor < 1) {
        return;
    }
    const offGrid: number[] = [];
    for (let i = 0; i < decoded.vertices.length; i++) {
        const onGrid = Math.round(decoded.vertices[i] * decoded.decimationFactor) / decoded.decimationFactor;
        // One float32 ulp of the coordinate (2^-23 relative), and never tighter than toBeCloseTo(onGrid, 6)
        const tolerance = Math.max(5e-7, Math.abs(onGrid) * FLOAT32_EPSILON);
        if (!(Math.abs(decoded.vertices[i] - onGrid) <= tolerance)) {
            offGrid.push(decoded.vertices[i]);
        }
    }
    expect(firstFew(offGrid)).toEqual([]);
}

/**
 * Being on the 1/N grid does not show the vertices were rounded at 1/N: whole-pixel vertices are on
 * every grid. Compare them instead with the same level traced without rounding, which the backend
 * sends as plain float32 when compression_level is 0. Decimation is applied after tracing, so the
 * two runs trace the same vertices in the same order, and each rounded vertex has to be the grid
 * point nearest its unrounded one.
 *
 * The backend multiplies by N in float32 before rounding, which can move a vertex near a midpoint by
 * up to a float32 ulp of the coordinate, and its vectorised and scalar paths break ties differently;
 * so the bound is half a grid step plus that ulp. A backend which does not compress reports 0 and
 * sends the unrounded vertices, which then have to match exactly.
 */
export function assertVerticesRoundedFrom(vertices: Float32Array, reference: Float32Array, decimationFactor: number) {
    expect(vertices.length).toEqual(reference.length);
    const misrounded: { index: number; vertex: number; reference: number }[] = [];
    for (let i = 0; i < vertices.length; i++) {
        const tolerance = decimationFactor >= 1 ? 0.5 / decimationFactor + Math.abs(reference[i]) * FLOAT32_EPSILON : 0;
        if (!(Math.abs(vertices[i] - reference[i]) <= tolerance)) {
            misrounded.push({ index: i, vertex: vertices[i], reference: reference[i] });
        }
    }
    expect(firstFew(misrounded)).toEqual([]);
}

/**
 * The decimation factor the backend reports is how it says which encoding it used, so the only two
 * answers a request for N can draw are N itself, from a backend which compresses, and 0, from one
 * which does not (or a set with no vertices, which carries no factor). Anything else would leave the frontend decoding the
 * coordinates on the wrong branch of ProcessContourSet.
 */
export function assertReportedDecimationFactor(decoded: DecodedContourSet, requested: number) {
    expect([0, requested]).toContain(decoded.decimationFactor);
}

/**
 * start_indices is what subdivides the coordinate list into polylines, so it has to address pairs
 * inside that list and never run past its end. A contour is drawn from the first index onwards. A
 * set with no vertices has no polylines either.
 */
export function assertPolylineIndices(decoded: DecodedContourSet) {
    if (decoded.vertices.length === 0) {
        expect(decoded.startIndices.length).toEqual(0);
        return;
    }
    expect(decoded.startIndices.length).toBeGreaterThan(0);
    expect(decoded.startIndices[0]).toEqual(0);
    const invalid: { polyline: number; startIndex: number }[] = [];
    decoded.startIndices.forEach((startIndex, polyline) => {
        // An index addresses a coordinate, and a vertex is two of them
        const valid =
            startIndex % 2 === 0 &&
            startIndex < decoded.vertices.length &&
            (polyline === 0 || startIndex > decoded.startIndices[polyline - 1]);
        if (!valid) {
            invalid.push({ polyline, startIndex });
        }
    });
    expect(firstFew(invalid)).toEqual([]);
}

/**
 * Every vertex lies inside the given bounds. The backend ignores image_bounds and always traces the
 * whole image, so the tests pass bounds covering the whole image and this is a check on the vertices,
 * not on any clipping.
 */
export function assertVerticesWithinBounds(decoded: DecodedContourSet, imageBounds: CARTA.IImageBounds) {
    const outside: number[][] = [];
    for (let i = 0; i < decoded.vertices.length; i += 2) {
        const x = decoded.vertices[i];
        const y = decoded.vertices[i + 1];
        // Written so that a NaN coordinate fails every comparison and is reported
        const inside =
            x >= imageBounds.xMin! && x <= imageBounds.xMax! && y >= imageBounds.yMin! && y <= imageBounds.yMax!;
        if (!inside) {
            outside.push([x, y]);
        }
    }
    expect(firstFew(outside)).toEqual([]);
}

/**
 * Collect CONTOUR_IMAGE_DATA until every requested level has reported progress = 1. Call this
 * before sending SET_CONTOUR_PARAMETERS: the stream has to be subscribed first or the messages of a
 * small image arrive before anything is listening.
 */
export function streamContourImageData(levelCount: number, timeoutMs?: number): Promise<CARTA.IContourImageData[]> {
    const messages: CARTA.IContourImageData[] = [];
    let completed = 0;
    return new Promise((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const subscription = MessageController.Instance.contourStream.subscribe({
            next: (contourImageData: CARTA.ContourImageData) => {
                messages.push(contourImageData);
                if (contourImageData.progress === 1 && ++completed === levelCount) {
                    if (timer) clearTimeout(timer);
                    subscription.unsubscribe();
                    resolve(messages);
                }
            },
        });
        if (timeoutMs !== undefined) {
            timer = setTimeout(() => {
                subscription.unsubscribe();
                reject(
                    new Error(
                        `Timed out after ${timeoutMs} ms waiting for ${levelCount} completed contour levels (received ${completed})`
                    )
                );
            }, timeoutMs);
        }
    });
}

/** The messages which carry one level, in the order they arrived. */
export function messagesOfLevel(messages: CARTA.IContourImageData[], level: number): CARTA.IContourImageData[] {
    return messages.filter((message) => message.contourSets![0].level === level);
}

/** The vertices of one level, summed over the chunks it was streamed in. */
export function vertexCountOfLevel(messages: CARTA.IContourImageData[], level: number): number {
    return messagesOfLevel(messages, level).reduce(
        (total, message) => total + (message.contourSets![0].uncompressedCoordinatesSize || 0) / 8,
        0
    );
}

/** The decoded vertices of one level, concatenated over its chunks in the order they arrived. */
export function verticesOfLevel(messages: CARTA.IContourImageData[], level: number): Float32Array {
    const chunks = messagesOfLevel(messages, level).map(
        (message) => decodeContourSet(message.contourSets![0]).vertices
    );
    const vertices = new Float32Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
    let offset = 0;
    chunks.forEach((chunk) => {
        vertices.set(chunk, offset);
        offset += chunk.length;
    });
    return vertices;
}

/**
 * TraceLevel flushes a partial chunk as soon as it holds more than 2 * contour_chunk_size floats,
 * that is more than contour_chunk_size vertices, and checks after every polyline it traces. So a
 * partial chunk holds more than contour_chunk_size vertices, and the final chunk, which is what was
 * left after the last check, holds no more than that and can be empty.
 */
export function assertChunkSize(message: CARTA.IContourImageData, decoded: DecodedContourSet, chunkSize: number) {
    const vertexCount = decoded.vertices.length / 2;
    if (message.progress! < 1) {
        expect(vertexCount).toBeGreaterThan(chunkSize);
    } else {
        expect(vertexCount).toBeLessThanOrEqual(chunkSize);
    }
}

/**
 * One level arrives as a run of chunks which ends in progress = 1. TraceLevel clamps a partial to
 * 0.99, so the final message is the only one which can report the level complete. A partial reports
 * the share of pixels checked so far, so the partials never go backwards; two of them can report
 * the same value once both are clamped to 0.99.
 */
export function assertProgressSequence(messages: CARTA.IContourImageData[], level: number) {
    const forLevel = messagesOfLevel(messages, level);
    expect(forLevel.length).toBeGreaterThan(0);

    const progressValues = forLevel.map((message) => message.progress!);
    expect(progressValues.filter((progress) => progress === 1).length).toEqual(1);
    expect(progressValues[progressValues.length - 1]).toEqual(1);

    const partials = progressValues.slice(0, -1);
    partials.forEach((progress, index) => {
        expect(progress).toBeGreaterThanOrEqual(0);
        expect(progress).toBeLessThanOrEqual(0.99);
        if (index > 0) {
            expect(progress).toBeGreaterThanOrEqual(partials[index - 1]);
        }
    });
}
