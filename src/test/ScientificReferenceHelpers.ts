import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { CARTA } from 'carta-protobuf';
import { SAVE_SUBDIRECTORY } from './CommonHelpers';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { Stream } from './MyClient';
import { openImage } from './SaveImageHelpers';

/** Stage a synthetic FITS fixture into the backend's save folder when a local image root is reachable. */
export function ensureFixtureStaged(fileName: string, basePath?: string) {
    const sourcePath = join(import.meta.dirname, 'fixtures', fileName);
    const sourceBytes = readFileSync(sourcePath);
    const rootDir = [
        process.env.CARTA_IMAGES_DIR,
        basePath && isAbsolute(basePath) ? basePath : undefined,
        '/images',
    ].find((dir): dir is string => Boolean(dir && existsSync(dir)));
    if (!rootDir) return;
    const targetDir = join(rootDir, SAVE_SUBDIRECTORY);
    mkdirSync(targetDir, { recursive: true });
    const targetPath = join(targetDir, fileName);
    if (existsSync(targetPath) && readFileSync(targetPath).equals(sourceBytes)) return;
    const tempPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
    writeFileSync(tempPath, sourceBytes);
    renameSync(tempPath, targetPath);
}

/** Open a committed fixture FITS image from SAVE_SUBDIRECTORY, staging it locally when possible. */
export async function openFixtureImage(fileName: string, fileId = 0, hdu = '0'): Promise<CARTA.IOpenFileAck> {
    const controller = MessageController.Instance;
    const fileList = await controller.getFileList('$BASE', 0);
    const basePath = fileList.directory;
    ensureFixtureStaged(fileName, basePath);
    const directory = `${basePath}/${SAVE_SUBDIRECTORY}`;
    try {
        const ack = await openImage({
            directory,
            file: fileName,
            fileId,
            hdu,
            renderMode: CARTA.RenderMode.RASTER,
        });
        if (!ack.success) throw new Error(ack.message);
        return ack;
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
            `Failed to open fixture ${fileName} from ${directory} (${detail}). Copy src/test/fixtures/${fileName} into ${SAVE_SUBDIRECTORY} or set CARTA_IMAGES_DIR as described in README.md.`
        );
    }
}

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

/**
 * Compare weighted velocity dispersion against the float32 second-moment error bound:
 * MomentCalcBase.tcc:663-676 squares the weighted mean in float32, leaving variance error
 * bounded by 4 * 2^-23 * (v_mean^2 + sigma^2) with a 1e-6 (km/s)^2 floor.
 */
export function assertDispersionVariance(
    actual: number,
    expectedSigma: number | null,
    expectedCoord: number | null,
    location: string
) {
    if (expectedSigma === null) {
        if (Number.isNaN(actual)) {
            return;
        }
        throw new Error(`${location}: expected NaN, received ${actual}`);
    }
    const coord = expectedCoord ?? 0;
    const expectedVar = expectedSigma * expectedSigma;
    const actualVar = actual * actual;
    const varTolerance = Math.max(1e-6, 4 * Math.pow(2, -23) * (coord * coord + expectedVar));
    if (Number.isFinite(actual) && Math.abs(actualVar - expectedVar) <= varTolerance) {
        return;
    }
    throw new Error(
        `${location}: sigma=${actual} (sigma^2=${actualVar}) differs from expected ${expectedSigma} (sigma^2=${expectedVar}) beyond variance tolerance ${varTolerance}`
    );
}
