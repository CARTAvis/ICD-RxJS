import { CARTA } from 'carta-protobuf';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONNECTION_TIMEOUT, OPEN_FILE_TIMEOUT } from './CommonHelpers';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { Stream } from './MyClient';
import { checkSamples, openGradient } from './SpatialRasterHelpers';
import reference from './fixtures/spatial-raster.json';

const controller = MessageController.Instance;
const precision = 20;

function decompress(binary: string, tile: CARTA.ITileData, quality: number) {
    const bytes = execFileSync(binary, [String(tile.width), String(tile.height), String(quality)], {
        input: tile.imageData,
    });
    const values = decodeFp32(new Uint8Array(bytes));
    const encodings = tile.nanEncodings;
    expect(encodings.byteLength % 4).toBe(0);
    const runs = new DataView(encodings.buffer, encodings.byteOffset, encodings.byteLength);
    // CARTA run lengths alternate finite and NaN pixels, starting with a finite run (possibly zero).
    let start = 0;
    for (let i = 0; i < runs.byteLength; i += 4) {
        const count = runs.getInt32(i, true);
        expect(count).toBeGreaterThanOrEqual(0);
        if (i % 8 === 4) values.fill(NaN, start, start + count);
        start += count;
    }
    expect(start).toBe(values.length);
    return values;
}

describe.each([CARTA.CompressionType.NONE, CARTA.CompressionType.ZFP])('Raster compression %i', (compressionType) => {
    const compressed = compressionType === CARTA.CompressionType.ZFP;
    let dir: string;
    beforeAll(async () => {
        if (compressed) {
            dir = mkdtempSync(join(tmpdir(), 'icd-zfp-'));
            const prefixes = process.env.ZFP_PREFIX
                ? [process.env.ZFP_PREFIX]
                : process.platform === 'darwin'
                  ? ['/usr/local', '/opt/homebrew']
                  : [];
            const paths = prefixes.flatMap((prefix) => [
                `-I${prefix}/include`,
                `-L${prefix}/lib`,
                `-Wl,-rpath,${prefix}/lib`,
            ]);
            execFileSync('cc', ['scientific_reference/decode_zfp.c', ...paths, '-lzfp', '-o', join(dir, 'decode')]);
        }
        await openGradient();
    }, CONNECTION_TIMEOUT + OPEN_FILE_TIMEOUT);
    afterAll(() => {
        controller.closeConnection();
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    test.each(reference.tiles)('Layer $layer tile ($x, $y)', async ({ layer, x, y, width, height, values }) => {
        const response = Stream(CARTA.RasterTileData, 3);
        controller.addRequiredTiles({
            fileId: 0,
            tiles: [(layer << 24) | (y << 12) | x],
            compressionType,
            compressionQuality: precision,
        });
        const [start, data, end] = await response;
        expect(start).toMatchObject({ fileId: 0, endSync: false, tileCount: 1 });
        expect(end).toMatchObject({ fileId: 0, endSync: true, syncId: start.syncId });
        expect(data).toMatchObject({ fileId: 0, syncId: start.syncId, channel: 0, stokes: 0, compressionType });
        expect(data.tiles).toHaveLength(1);
        const tile = data.tiles[0];
        expect(tile).toMatchObject({ layer, x, y, width, height });
        if (compressed) expect(data.compressionQuality).toBeGreaterThanOrEqual(precision);
        const pixels = compressed
            ? decompress(join(dir, 'decode'), tile, data.compressionQuality)
            : decodeFp32(tile.imageData);
        checkSamples(pixels, values, width, compressed ? 0.01 : 0);
    });
});
