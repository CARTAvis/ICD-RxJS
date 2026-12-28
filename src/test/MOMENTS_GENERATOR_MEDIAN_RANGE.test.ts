import { CARTA } from 'carta-protobuf';
import { MOMENT_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { nextError, OPEN_FIXTURES_TIMEOUT, openFixtures } from './RequestCaseHelpers';

/**
 * The median coordinate needs a pixel range that does not cross zero. Without one, the backend
 * leaves it out of the moments, and says so in MOMENT_RESPONSE and in ERROR_DATA.
 */
const controller = MessageController.Instance;
const { MAX_OF_THE_SPECTRUM, MEDIAN_COORDINATE } = CARTA.Moment;
const LEFT_OUT = 'The median coordinate was left out';

const requestMoments = (moments: CARTA.Moment[], mask: CARTA.MomentMask, min: number, max: number) =>
    controller.requestMoment({
        fileId: 0,
        regionId: -1,
        axis: CARTA.MomentAxis.SPECTRAL,
        mask,
        moments,
        pixelRange: { min, max },
        spectralRange: { min: 0, max: 9 },
    });

describe('MOMENTS_GENERATOR_MEDIAN_RANGE: the median coordinate and the pixel range', () => {
    beforeAll(() => openFixtures('request-cube.fits'), OPEN_FIXTURES_TIMEOUT);
    afterAll(() => controller.closeConnection());

    test.each([
        { name: 'an included', mask: CARTA.MomentMask.Include },
        { name: 'an excluded', mask: CARTA.MomentMask.Exclude },
    ])(
        'With $name range across zero, the other moments are made and a message names the one left out',
        async ({ mask }) => {
            const warning = nextError(LEFT_OUT);
            const response = await requestMoments([MEDIAN_COORDINATE, MAX_OF_THE_SPECTRUM], mask, -5, 5);
            expect(response.success).toBe(true);
            expect(response.message).toContain(LEFT_OUT);
            expect(response.openFileAcks.map((ack) => ack.fileInfo.name)).toEqual([
                expect.stringContaining('.maximum'),
            ]);
            expect(await warning).toMatchObject({ severity: CARTA.ErrorSeverity.WARNING, tags: ['Moments'] });
        },
        2 * MOMENT_TIMEOUT
    );

    test(
        'A request for only the median coordinate fails with the same message',
        async () => {
            await expect(requestMoments([MEDIAN_COORDINATE], CARTA.MomentMask.Exclude, -5, 5)).rejects.toContain(
                LEFT_OUT
            );
        },
        MOMENT_TIMEOUT
    );
});
