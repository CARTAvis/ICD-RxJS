import { CARTA } from 'carta-protobuf';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { Stream } from './MyClient';

/** Read a single full-resolution tile from a generated image without lossy compression. */
export async function readReferenceTile(controller: MessageController, fileId: number, channel?: number, stokes = 0) {
    const stream = Stream(CARTA.RasterTileData, 3);
    const requiredTiles = { fileId, tiles: [0], compressionType: CARTA.CompressionType.NONE };
    if (channel === undefined) {
        controller.addRequiredTiles(requiredTiles);
    } else {
        controller.setChannels({ fileId, channel, stokes, requiredTiles });
    }
    const [, response] = await stream;
    expect(response.fileId).toEqual(fileId);
    if (channel !== undefined) {
        expect(response.channel).toEqual(channel);
        expect(response.stokes).toEqual(stokes);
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
