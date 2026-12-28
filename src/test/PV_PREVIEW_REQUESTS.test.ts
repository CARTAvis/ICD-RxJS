import { CARTA } from 'carta-protobuf';
import { PV_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { createRegion, OPEN_FIXTURES_TIMEOUT, openFixtures, previewRows, requestPreview } from './RequestCaseHelpers';

/**
 * PV previews of a matched image, of an image with blank pixels, and of a file that lacks its last
 * channels. The images are described in scientific_reference/request_cases.py.
 */
const controller = MessageController.Instance;
const { LINE } = CARTA.RegionType;

describe('PV_PREVIEW_REQUESTS: which pixels a preview shows, and its messages', () => {
    afterEach(() => controller.closeConnection());

    test(
        'The preview of a matched image covers the same part of the sky as the cut',
        async () => {
            await openFixtures('request-cube.fits', 'request-cube-fine.fits');
            const cutId = await createRegion(LINE, [
                [6, 3],
                [2, 3],
            ]);
            const rows = previewRows(await requestPreview(cutId, { fileId: 1, width: 3, lastChannel: 3 }));
            expect(rows).toHaveLength(4);
            // Row 3 is row 24 of the fine image. A width of 3 pixels is 6 there, which averages y^2 over
            // the 7 rows from 21 to 27: 24^2 + 4.
            for (const value of rows.flat()) {
                expect(value).toBeCloseTo(580, 2);
            }
        },
        OPEN_FIXTURES_TIMEOUT + PV_TIMEOUT
    );

    test(
        'The histogram of a ZFP compressed preview leaves out blank pixels',
        async () => {
            // Pixel (6, 4) is blank in every plane
            await openFixtures('export-ref-cube.fits');
            const cutId = await createRegion(LINE, [
                [9, 4],
                [3, 4],
            ]);
            const { previewData } = await controller.requestPV({
                fileId: 0,
                regionId: cutId,
                width: 1,
                spectralRange: { min: 0, max: 3 },
                previewSettings: {
                    previewId: 1,
                    regionId: -1,
                    rebinXy: 1,
                    rebinZ: 1,
                    compressionType: CARTA.CompressionType.ZFP,
                    imageCompressionQuality: 11,
                },
            });
            expect([previewData.width, previewData.height]).toEqual([7, 4]);
            const counted = previewData.histogram.bins.reduce((sum, count) => sum + count, 0);
            expect(counted).toBe(6 * 4);
        },
        OPEN_FIXTURES_TIMEOUT + PV_TIMEOUT
    );

    test(
        'The preview of a file that is cut off fails with a message, also the second time',
        async () => {
            await openFixtures('request-cut-off.fits');
            const cutId = await createRegion(LINE, [
                [40, 30],
                [20, 30],
            ]);
            for (let attempt = 0; attempt < 2; attempt++) {
                await expect(requestPreview(cutId, { lastChannel: 63 })).rejects.toContain(
                    'the image file may be incomplete'
                );
            }
            // The session goes on
            expect((await controller.getFileList('$BASE', 0)).success).toBe(true);
        },
        OPEN_FIXTURES_TIMEOUT + PV_TIMEOUT
    );
});
