import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { CONNECTION_TIMEOUT, OPEN_FILE_TIMEOUT, READ_FILE_TIMEOUT, TEST_SERVER_URL } from './CommonHelpers';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { openFixtureImage } from './ScientificReferenceHelpers';

/** Steps shared by the tests which use the images of scientific_reference/request_cases.py. */

export const OPEN_FIXTURES_TIMEOUT = CONNECTION_TIMEOUT + 2 * OPEN_FILE_TIMEOUT;

/** Start a new session and open these images, the first with file id 0. */
export async function openFixtures(...files: string[]) {
    await MessageController.Instance.connect(TEST_SERVER_URL);
    for (const [fileId, file] of files.entries()) {
        await openFixtureImage(file, fileId, '0');
    }
}

/** Create a region and return its id. */
export async function createRegion(regionType: CARTA.RegionType, points: [number, number][], fileId = 0) {
    const ack = await MessageController.Instance.setRegion(fileId, -1, {
        regionType,
        controlPoints: points.map(([x, y]) => ({ x, y })),
        rotation: 0,
    });
    expect(ack.success).toBe(true);
    return ack.regionId;
}

/** The next ERROR_DATA with this text. Subscribe before the request, as errors are sent only once. */
export function nextError(text: string, waitMs = READ_FILE_TIMEOUT): Promise<CARTA.ErrorData> {
    return firstValueFrom(
        MessageController.Instance.errorStream.pipe(
            filter((error) => error.message.includes(text)),
            timeout(waitMs)
        )
    );
}

export interface PreviewOptions {
    /** The region whose pixels are loaded: -1 for the whole image */
    previewRegionId?: number;
    previewId?: number;
    fileId?: number;
    width?: number;
    rebinZ?: number;
    lastChannel?: number;
}

export function requestPreview(cutId: number, options: PreviewOptions = {}): Promise<CARTA.IPvResponse> {
    const { previewRegionId = -1, previewId = 1, fileId = 0, width = 1, rebinZ = 1, lastChannel = 9 } = options;
    return MessageController.Instance.requestPV({
        fileId,
        regionId: cutId,
        width,
        spectralRange: { min: 0, max: lastChannel },
        previewSettings: {
            previewId,
            regionId: previewRegionId,
            rebinXy: 1,
            rebinZ,
            compressionType: CARTA.CompressionType.NONE,
        },
    });
}

/** The pixels of a preview, one row for each channel or bin of channels. */
export function previewRows({ previewData }: CARTA.IPvResponse): number[][] {
    expect(previewData.compressionType).toBe(CARTA.CompressionType.NONE);
    const values = Array.from(decodeFp32(previewData.imageData));
    expect(values).toHaveLength(previewData.width * previewData.height);
    return Array.from({ length: previewData.height }, (_, row) =>
        values.slice(row * previewData.width, (row + 1) * previewData.width)
    );
}
