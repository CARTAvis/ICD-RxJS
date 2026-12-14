import { CARTA } from 'carta-protobuf';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { Stream } from './MyClient';

/** Read a single full-resolution tile from a generated image without lossy compression. */
export async function readReferenceTile(controller: MessageController, fileId: number, channel?: number) {
    const stream = Stream(CARTA.RasterTileData, 3);
    const requiredTiles = { fileId, tiles: [0], compressionType: CARTA.CompressionType.NONE };
    if (channel === undefined) {
        controller.addRequiredTiles(requiredTiles);
    } else {
        controller.setChannels({ fileId, channel, stokes: 0, requiredTiles });
    }
    const [, response] = await stream;
    expect(response.fileId).toEqual(fileId);
    if (channel !== undefined) {
        expect(response.channel).toEqual(channel);
    }
    expect(response.compressionType).toEqual(CARTA.CompressionType.NONE);
    expect(response.tiles.length).toEqual(1);
    const tile = response.tiles[0];
    const values = decodeFp32(tile.imageData);
    expect(values.length).toEqual(tile.width * tile.height);
    return { width: tile.width, height: tile.height, values };
}

/** Allow float32 rounding and small accumulation differences in generated images. */
export function assertReferencePixel(
    actual: number,
    expected: number | null,
    location: string,
    absoluteTolerance = 1e-7
) {
    if (expected === null) {
        if (Number.isNaN(actual)) {
            return;
        }
    } else if (Math.abs(actual - expected) <= Math.max(absoluteTolerance, Math.abs(expected) * 2e-6)) {
        return;
    }
    throw new Error(`${location}: expected ${expected === null ? 'NaN' : expected}, received ${actual}`);
}

/**
 * Compare every pixel of an image with reference rows, where null stands for NaN. Report the
 * number of mismatches and the coordinates of the first few, so one run shows the whole pattern.
 */
export function assertReferenceRows(
    values: ArrayLike<number>,
    rows: (number | null)[][],
    label: (x: number, y: number) => string,
    absoluteTolerance?: number
) {
    expect(values.length).toEqual(rows.length * rows[0].length);
    const failures: string[] = [];
    rows.forEach((row, y) =>
        row.forEach((expected, x) => {
            try {
                assertReferencePixel(values[y * row.length + x], expected, label(x, y), absoluteTolerance);
            } catch (error) {
                failures.push((error as Error).message);
            }
        })
    );
    if (failures.length) {
        const shown = failures.slice(0, 10).join('\n');
        throw new Error(`${failures.length} of ${values.length} pixels differ:\n${shown}`);
    }
}
