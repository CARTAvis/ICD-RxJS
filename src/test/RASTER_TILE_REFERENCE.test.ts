import { CARTA } from 'carta-protobuf';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONNECTION_TIMEOUT, OPEN_FILE_TIMEOUT, READ_FILE_TIMEOUT } from './CommonHelpers';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { Stream } from './MyClient';
import { checkSamples, openGradient } from './SpatialRasterHelpers';
import reference from './fixtures/spatial-raster.json';

const controller = MessageController.Instance;
const precision = 20;
const DECODE_ZFP_SOURCE = join(import.meta.dirname, '../../scientific_reference/decode_zfp.c');
// Measured max ZFP error at precision 20 is 0.0088 K across all 9 tiles
// (6 from spatial-raster.fits, 3 from spatial-raster-tall.fits).
const ZFP_ABSOLUTE_TOLERANCE = 0.01;

async function nextTileStream() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            Stream(CARTA.RasterTileData, 3),
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () =>
                        reject(
                            new Error(`Timed out waiting for RASTER_TILE_DATA within ${READ_FILE_TIMEOUT - 1000} ms`)
                        ),
                    READ_FILE_TIMEOUT - 1000
                );
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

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

function zfpCompileFlags(): string[] {
    if (process.env.ZFP_PREFIX) {
        const prefix = process.env.ZFP_PREFIX;
        return [`-I${prefix}/include`, `-L${prefix}/lib`, `-Wl,-rpath,${prefix}/lib`, '-lzfp'];
    }
    try {
        const pkgFlags = execFileSync('pkg-config', ['--cflags', '--libs', 'zfp'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        })
            .trim()
            .split(/\s+/)
            .filter(Boolean);
        if (pkgFlags.length > 0) {
            return pkgFlags;
        }
    } catch {
        // Fall through to standard prefix probing when pkg-config or zfp.pc is absent.
    }
    const prefixes = process.platform === 'darwin' ? ['/usr/local', '/opt/homebrew'] : [];
    return [
        ...prefixes.flatMap((prefix) => [`-I${prefix}/include`, `-L${prefix}/lib`, `-Wl,-rpath,${prefix}/lib`]),
        '-lzfp',
    ];
}

function compileZfpDecoder(outputBinary: string): void {
    const args = [DECODE_ZFP_SOURCE, ...zfpCompileFlags(), '-o', outputBinary];
    try {
        execFileSync('cc', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`ZFP decoder unavailable (${detail}). Install libzfp/pkg-config or set ZFP_PREFIX.`);
    }
}

const tileCases = [
    ...reference.tiles.map((tile) => ({ ...tile, fileId: 0, fixture: reference.file })),
    ...reference.tallTiles.map((tile) => ({ ...tile, fileId: 1, fixture: reference.tallFile })),
];

describe.each([CARTA.CompressionType.NONE, CARTA.CompressionType.ZFP])('Raster compression %i', (compressionType) => {
    const compressed = compressionType === CARTA.CompressionType.ZFP;
    const zfpQualities = new Set<number>();
    let dir: string;
    beforeAll(
        async () => {
            if (compressed) {
                dir = mkdtempSync(join(tmpdir(), 'icd-zfp-'));
                compileZfpDecoder(join(dir, 'decode'));
            }
            await openGradient(reference.file, 0, 517, 19);
            await openGradient(reference.tallFile, 1, 19, 260);
        },
        CONNECTION_TIMEOUT + 2 * OPEN_FILE_TIMEOUT
    );
    afterAll(() => {
        if (compressed && zfpQualities.size > 0) {
            console.info(
                `ZFP returned compressionQuality values: ${[...zfpQualities].sort((a, b) => a - b).join(', ')}`
            );
        }
        controller.closeConnection();
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    test.each(tileCases)(
        '$fixture layer $layer tile ($x, $y)',
        async ({ fileId, layer, x, y, width, height, values }) => {
            const response = nextTileStream();
            controller.addRequiredTiles({
                fileId,
                tiles: [(layer << 24) | (y << 12) | x],
                compressionType,
                compressionQuality: precision,
            });
            const [start, data, end] = await response;
            expect(start).toMatchObject({ fileId, endSync: false, tileCount: 1 });
            expect(end).toMatchObject({ fileId, endSync: true, syncId: start.syncId });
            expect(data).toMatchObject({ fileId, syncId: start.syncId, channel: 0, stokes: 0, compressionType });
            expect(data.tiles).toHaveLength(1);
            const tile = data.tiles[0];
            expect(tile).toMatchObject({ layer, x, y, width, height });
            if (compressed) {
                expect(data.compressionQuality).toBeGreaterThanOrEqual(precision);
                zfpQualities.add(data.compressionQuality);
            }
            const pixels = compressed
                ? decompress(join(dir, 'decode'), tile, data.compressionQuality)
                : decodeFp32(tile.imageData);
            checkSamples(pixels, values, width, compressed ? ZFP_ABSOLUTE_TOLERANCE : 0);
        },
        READ_FILE_TIMEOUT
    );
});
