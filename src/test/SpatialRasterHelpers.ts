import { CARTA } from 'carta-protobuf';
import { assertBasePath, SAVE_SUBDIRECTORY, TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { openImage } from './SaveImageHelpers';
import reference from './fixtures/spatial-raster.json';

export async function openGradient() {
    await MessageController.Instance.connect(TEST_SERVER_URL);
    const source = {
        fileId: 0,
        file: reference.file,
        directory: SAVE_SUBDIRECTORY,
        hdu: '0',
        renderMode: CARTA.RenderMode.RASTER,
    };
    await assertBasePath([source]);
    const ack = await openImage(source);
    if (!ack.success) throw new Error(ack.message);
}

export function checkSamples(values: Float32Array, expected: (number | null)[], width: number, tolerance = 0) {
    expect(values.length).toBe(expected.length);
    const masks: string[] = [];
    const errors: string[] = [];
    expected.forEach((sample, i) => {
        const value = values[i];
        const location = width ? `(${i % width}, ${Math.floor(i / width)})` : `sample ${i}`;
        if ((sample === null) !== Number.isNaN(value)) masks.push(location);
        else if (sample !== null && Math.abs(value - sample) > tolerance)
            errors.push(`${location}: received ${value}, expected ${sample}`);
    });
    expect(masks.slice(0, 10), `${masks.length} incorrect NaN positions`).toEqual([]);
    expect(errors.slice(0, 10), `${errors.length} samples exceed absolute error ${tolerance}`).toEqual([]);
}
