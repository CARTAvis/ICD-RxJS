import { CARTA } from 'carta-protobuf';
import { MOMENT_TIMEOUT, PV_TIMEOUT, READ_FILE_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import {
    createRegion,
    nextError,
    OPEN_FIXTURES_TIMEOUT,
    openFixtures,
    previewRows,
    requestPreview,
} from './RequestCaseHelpers';

/**
 * Requests on a region that need a special answer: a line that is too long, a region that no other
 * request has used, and preview regions one pixel wide or high. request-cube.fits has the value
 * 100 z + 10 y + x.
 */
const controller = MessageController.Instance;
const { LINE, RECTANGLE } = CARTA.RegionType;
const cubeValue = (x: number, y: number, z: number) => 100 * z + 10 * y + x;

describe('LINE_REGION_REQUESTS: unusual lines and regions', () => {
    beforeEach(() => openFixtures('request-cube.fits', 'request-cube-stokes.fits'), OPEN_FIXTURES_TIMEOUT);
    afterEach(() => controller.closeConnection());

    // Just over the limit of 1e6 points, so that a backend without the limit does not run out of memory
    const LONG_LINE: [number, number][] = [
        [0, 5],
        [1.2e6, 5],
    ];

    test(
        'The spatial profile of a line that is too long is refused with ERROR_DATA',
        async () => {
            const regionId = await createRegion(LINE, LONG_LINE);
            const error = nextError('Line is too long');
            controller.setSpatialRequirements({
                fileId: 0,
                regionId,
                spatialProfiles: [{ coordinate: 'x', width: 1 }],
            });
            expect(await error).toMatchObject({ severity: CARTA.ErrorSeverity.ERROR, tags: ['spatial'] });
        },
        2 * READ_FILE_TIMEOUT
    );

    test(
        'The PV image of a line that is too long is refused with a message',
        async () => {
            const regionId = await createRegion(LINE, LONG_LINE);
            await expect(
                controller.requestPV({ fileId: 0, regionId, width: 1, spectralRange: { min: 0, max: 1 } })
            ).rejects.toContain('Line is too long');
        },
        2 * READ_FILE_TIMEOUT
    );

    test(
        'Moments work as the first request on a region',
        async () => {
            const regionId = await createRegion(RECTANGLE, [
                [5, 5],
                [4, 4],
            ]);
            const response = await controller.requestMoment({
                fileId: 0,
                regionId,
                axis: CARTA.MomentAxis.SPECTRAL,
                mask: CARTA.MomentMask.None,
                moments: [CARTA.Moment.MAX_OF_THE_SPECTRUM],
                pixelRange: { min: 0, max: 0 },
                spectralRange: { min: 0, max: 9 },
            });
            expect(response.success).toBe(true);
            expect(response.openFileAcks).toHaveLength(1);
        },
        MOMENT_TIMEOUT
    );

    test.each<{ shape: string; cut: [number, number][]; size: [number, number]; at: (i: number) => [number, number] }>([
        // Offsets increase towards the first point of a line
        { shape: 'one pixel wide', cut: [[5, 8], [5, 2]], size: [1, 9], at: (i) => [5, 2 + i] }, // prettier-ignore
        { shape: 'one pixel high', cut: [[8, 5], [2, 5]], size: [9, 1], at: (i) => [2 + i, 5] }, // prettier-ignore
    ])(
        'The preview of a region $shape has the values of the cube',
        async ({ cut, size, at }) => {
            const previewRegionId = await createRegion(RECTANGLE, [[5, 5], size]);
            const rows = previewRows(await requestPreview(await createRegion(LINE, cut), { previewRegionId }));
            expect(rows).toEqual(
                Array.from({ length: 10 }, (_, z) => Array.from({ length: 7 }, (_, i) => cubeValue(...at(i), z)))
            );
        },
        PV_TIMEOUT
    );

    test(
        'A preview with a preview region can switch to a matched image',
        async () => {
            const cutId = await createRegion(LINE, [
                [7, 5],
                [3, 5],
            ]);
            const previewRegionId = await createRegion(RECTANGLE, [
                [5, 5],
                [6, 4],
            ]);
            await requestPreview(cutId, { previewRegionId, fileId: 0 });
            const rows = previewRows(await requestPreview(cutId, { previewRegionId, fileId: 1 }));
            expect(rows).toEqual(
                Array.from({ length: 10 }, (_, z) => [3, 4, 5, 6, 7].map((x) => 1000 + cubeValue(x, 5, z)))
            );
        },
        PV_TIMEOUT
    );
});
