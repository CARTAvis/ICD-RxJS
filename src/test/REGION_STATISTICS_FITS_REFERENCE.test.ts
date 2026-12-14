import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { MessageController } from './MessageController';
import { openImage } from './SaveImageHelpers';
import reference from './fixtures/region-statistics.json';

describe('Region statistics agree with independent FITS masks', () => {
    const controller = MessageController.Instance;
    const fileId = 0;

    beforeAll(async () => {
        await controller.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    test(
        'Opens the source FITS image',
        async () => {
            const source: CARTA.IOpenFile = {
                fileId,
                file: reference.source.file,
                directory: TEST_SUBDIRECTORY,
                hdu: '0',
            };
            await assertBasePath([source]);
            expect((await openImage(source)).success).toBe(true);
        },
        READ_FILE_TIMEOUT
    );

    for (const { kind, points, stats } of reference.cases) {
        test(
            kind,
            async () => {
                const regionType = CARTA.RegionType[kind as keyof typeof CARTA.RegionType];
                const region = await controller.setRegion(fileId, -1, {
                    regionType,
                    controlPoints: points,
                    rotation: 0,
                });
                expect(region.success).toBe(true);
                const types = Object.keys(stats).map((name) => CARTA.StatsType[name as keyof typeof CARTA.StatsType]);
                const response = firstValueFrom(
                    controller.statsStream.pipe(
                        filter((data) => data.fileId === fileId && data.regionId === region.regionId),
                        timeout(READ_FILE_TIMEOUT)
                    )
                );
                controller.setStatsRequirements({
                    fileId,
                    regionId: region.regionId,
                    statsConfigs: [{ coordinate: 'z', statsTypes: types }],
                });
                const actual = await response;
                expect(actual.channel).toEqual(0);
                expect(actual.stokes).toEqual(0);
                expect(actual.statistics).toHaveLength(types.length);
                for (const [name, expected] of Object.entries(stats)) {
                    const type = CARTA.StatsType[name as keyof typeof CARTA.StatsType];
                    const value = actual.statistics.find((entry) => entry.statsType === type)?.value;
                    if (['NumPixels', 'Min', 'Max', 'Extrema'].includes(name)) {
                        expect(value).toEqual(expected);
                    } else {
                        expect(Math.abs(value - expected)).toBeLessThanOrEqual(
                            Math.max(1e-14, Math.abs(expected) * 1e-10)
                        );
                    }
                }
            },
            READ_FILE_TIMEOUT
        );
    }

    afterAll(() => controller.closeConnection());
});
