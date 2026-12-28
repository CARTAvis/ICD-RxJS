import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { IMAGE_FITTING_TIMEOUT, PV_TIMEOUT, SPECTRAL_PROFILE_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { createRegion, OPEN_FIXTURES_TIMEOUT, openFixtures } from './RequestCaseHelpers';

/** REGION_STATS_DATA of the whole image, for images made by the backend and for brightness in mK. */
const controller = MessageController.Instance;
const { NumPixels, Sum, FluxDensity, Mean } = CARTA.StatsType;

async function imageStatistics(fileId: number): Promise<Map<CARTA.StatsType, number>> {
    const received = firstValueFrom(
        controller.statsStream.pipe(
            filter((data) => data.fileId === fileId && data.regionId === -1),
            timeout(SPECTRAL_PROFILE_TIMEOUT)
        )
    );
    controller.setStatsRequirements({
        fileId,
        regionId: -1,
        statsConfigs: [{ coordinate: 'z', statsTypes: [NumPixels, Sum, FluxDensity, Mean] }],
    });
    return new Map((await received).statistics.map(({ statsType, value }) => [statsType, value]));
}

describe('REGION_STATISTICS_GENERATED: statistics of PV, residual and mK images', () => {
    afterEach(() => controller.closeConnection());

    test(
        'A PV image has no flux density',
        async () => {
            await openFixtures('request-cube.fits');
            const regionId = await createRegion(CARTA.RegionType.LINE, [
                [6, 5],
                [4, 5],
            ]);
            const response = await controller.requestPV({
                fileId: 0,
                regionId,
                width: 1,
                spectralRange: { min: 0, max: 9 },
            });
            const statistics = await imageStatistics(response.openFileAck.fileId);
            expect(statistics.get(NumPixels)).toBe(30);
            // 100 z + 50 + x over x = 4, 5, 6 and z = 0 to 9
            expect(statistics.get(Sum)).toBe(30 * 505);
            expect(statistics.get(FluxDensity) ?? NaN).toBeNaN();
        },
        OPEN_FIXTURES_TIMEOUT + PV_TIMEOUT
    );

    test(
        'The statistics of a residual image leave out its blank pixels',
        async () => {
            await openFixtures('fitting-single.fits');
            const response = await controller.requestFitting({
                fileId: 0,
                regionId: -1,
                initialValues: [{ center: { x: 15, y: 15 }, amp: 1, fwhm: { x: 6, y: 4 }, pa: 30 }],
                fixedParams: Array(7).fill(false),
                offset: 1.5,
                createResidualImage: true,
            });
            expect(response.success).toBe(true);
            const statistics = await imageStatistics(response.residualImage.fileId);
            // 32 x 32 pixels, 4 of them blank
            expect(statistics.get(NumPixels)).toBe(1020);
            expect(Number.isFinite(statistics.get(Mean))).toBe(true);
            expect(statistics.get(Mean)).toBeCloseTo(statistics.get(Sum) / 1020, 10);
        },
        OPEN_FIXTURES_TIMEOUT + IMAGE_FITTING_TIMEOUT
    );

    test(
        'An image in mK has a flux density',
        async () => {
            await openFixtures('request-mk.fits');
            const statistics = await imageStatistics(0);
            expect(statistics.get(Sum)).toBe(200);
            // 100 pixels of 2 mK and 4 square arcseconds
            expect(statistics.get(FluxDensity)).toBeCloseTo(800, 6);
        },
        OPEN_FIXTURES_TIMEOUT
    );
});
