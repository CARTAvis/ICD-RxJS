import { assertSameValues } from './CursorHelpers';
import { TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { openFixtureImage } from './ScientificReferenceHelpers';
import reference from './fixtures/spatial-raster.json';

export async function openGradient() {
    const controller = MessageController.Instance;
    await controller.connect(TEST_SERVER_URL);
    controller.closeFile(-1);
    const ack = await openFixtureImage(reference.file, 0, '0');
    const info = ack.fileInfoExtended;
    if (info.width !== 517 || info.height !== 19) {
        throw new Error(`Unexpected dimensions for ${reference.file}: ${info.width} x ${info.height}`);
    }
}

export function checkSamples(values: Float32Array, expected: (number | null)[], width: number, tolerance = 0) {
    const formatLocation = width
        ? (index: number) => `(${index % width}, ${Math.floor(index / width)})`
        : (index: number) => `sample ${index}`;
    assertSameValues(
        values,
        expected.map((sample) => sample ?? Number.NaN),
        tolerance,
        formatLocation
    );
}
