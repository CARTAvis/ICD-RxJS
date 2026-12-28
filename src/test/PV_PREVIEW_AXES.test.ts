import { CARTA } from 'carta-protobuf';
import { PV_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { createRegion, OPEN_FIXTURES_TIMEOUT, openFixtures, previewRows, requestPreview } from './RequestCaseHelpers';

/** PV previews of cubes with another axis order, of PV images, and with a partial last bin. */
const controller = MessageController.Instance;
const { LINE } = CARTA.RegionType;

describe('PV_PREVIEW_AXES: axes and channel bins of a preview', () => {
    afterEach(() => controller.closeConnection());

    test(
        'The last bin averages the channels that are left',
        async () => {
            await openFixtures('request-cube.fits');
            const cutId = await createRegion(LINE, [
                [6, 5],
                [4, 5],
            ]);
            const rows = previewRows(await requestPreview(cutId, { rebinZ: 4 }));
            // Channels 0 to 3, 4 to 7, and 8 and 9 of 100 z + 10 y + x
            expect(rows).toEqual([1.5, 5.5, 8.5].map((z) => [4, 5, 6].map((x) => 100 * z + 50 + x)));
        },
        OPEN_FIXTURES_TIMEOUT + PV_TIMEOUT
    );

    test(
        'A cube with frequency as its first axis has a preview along its third axis',
        async () => {
            await openFixtures('request-freq-first.fits');
            const cutId = await createRegion(LINE, [
                [4, 4],
                [2, 4],
            ]);
            const rows = previewRows(await requestPreview(cutId, { lastChannel: 6 }));
            expect(rows).toEqual(Array.from({ length: 7 }, (_, z) => [2, 3, 4].map((x) => 100 * z + x)));
        },
        OPEN_FIXTURES_TIMEOUT + PV_TIMEOUT
    );

    test(
        'The preview of a PV image, which has no third axis, is refused with a message',
        async () => {
            await openFixtures('request-cube.fits');
            const cutId = await createRegion(LINE, [
                [6, 5],
                [2, 5],
            ]);
            const { openFileAck } = await controller.requestPV({ fileId: 0, regionId: cutId, width: 1 });
            const { fileId } = openFileAck;
            const lineId = await createRegion(
                LINE,
                [
                    [3, 5],
                    [1, 5],
                ],
                fileId
            );
            await expect(requestPreview(lineId, { fileId, lastChannel: 0 })).rejects.toContain('x, y and channel axes');
        },
        OPEN_FIXTURES_TIMEOUT + PV_TIMEOUT
    );
});
