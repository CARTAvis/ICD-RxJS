import { assertSameValues } from './CursorHelpers';
import { TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { openFixtureImage } from './ScientificReferenceHelpers';
import reference from './fixtures/spatial-raster.json';

export async function openGradient(file = reference.file, fileId = 0, expectedWidth = 517, expectedHeight = 19) {
    const controller = MessageController.Instance;
    if (fileId === 0) {
        await controller.connect(TEST_SERVER_URL);
        controller.closeFile(-1);
    }
    const ack = await openFixtureImage(file, fileId, '0');
    const info = ack.fileInfoExtended;
    if (info.width !== expectedWidth || info.height !== expectedHeight) {
        throw new Error(`Unexpected dimensions for ${file}: ${info.width} x ${info.height}`);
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
