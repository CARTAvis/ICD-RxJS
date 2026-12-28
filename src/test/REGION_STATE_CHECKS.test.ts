import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

const testServerUrl = config.serverURL0;
const testSubdirectory = config.path.QA;
const connectTimeout = config.timeout.connection;
const openFileTimeout = config.timeout.openFile;
const regionTimeout = config.timeout.region;

// Tests for carta-backend#1724:
// 1. Changing a region's type with the same points resets its mask and cached statistics.
// 2. A region with a NaN or infinite rotation is rejected on creation and update.
const fileId = 0;
const openFile: CARTA.IOpenFile = {
    directory: testSubdirectory,
    file: 'HD163296_CO_2_1.fits',
    fileId,
    hdu: '',
    renderMode: CARTA.RenderMode.RASTER,
};

const sharedPoints: CARTA.IPoint[] = [
    { x: 250, y: 250 },
    { x: 40, y: 20 },
];

const makeRegion = (regionType: CARTA.RegionType, rotation: number): CARTA.IRegionInfo => ({
    regionType,
    rotation,
    controlPoints: sharedPoints,
});

// Resolves to the SET_REGION_ACK, whether it succeeded or failed
async function setRegionAck(regionId: number, region: CARTA.IRegionInfo) {
    const msgController = MessageController.Instance;
    try {
        const ack = await msgController.setRegion(fileId, regionId, region);
        return { success: ack.success, regionId: ack.regionId, message: ack.message };
    } catch (message) {
        return { success: false, regionId: -1, message: String(message) };
    }
}

function extractNumPixels(statsData: CARTA.IRegionStatsData): number | null | undefined {
    const stat = statsData.statistics?.find((f) => f.statsType === CARTA.StatsType.NumPixels);
    return stat?.value;
}

async function requestNumPixels(regionId: number): Promise<number | null | undefined> {
    const msgController = MessageController.Instance;
    const statsPromise = Stream(CARTA.RegionStatsData, 1);
    msgController.setStatsRequirements({
        fileId,
        regionId,
        statsConfigs: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.NumPixels] }],
    });
    const statsData: CARTA.RegionStatsData[] = await statsPromise;
    return extractNumPixels(statsData[0]);
}

const rotationCheckTypes = [
    { label: 'ELLIPSE', type: CARTA.RegionType.ELLIPSE },
    { label: 'RECTANGLE', type: CARTA.RegionType.RECTANGLE },
    { label: 'ANNELLIPSE', type: CARTA.RegionType.ANNELLIPSE },
];

const nonFiniteRotations = [
    { label: 'NaN', value: NaN },
    { label: 'Infinity', value: Infinity },
    { label: '-Infinity', value: -Infinity },
];

describe('REGION_STATE_CHECKS: Testing region type change detection and non-finite rotation rejection', () => {
    const msgController = MessageController.Instance;

    describe('Register a session', () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();

        test('Get basepath', async () => {
            const fileListResponse = await msgController.getFileList('$BASE', 0);
            openFile.directory = fileListResponse.directory + '/' + testSubdirectory;
        });

        test(
            `Should open image ${openFile.file}`,
            async () => {
                msgController.closeFile(-1);
                const openFileResponse = await msgController.loadFile(openFile);
                expect(openFileResponse.success).toEqual(true);
                await Stream(CARTA.RegionHistogramData, 1);
            },
            openFileTimeout
        );

        describe('Type change resets region mask', () => {
            let rectanglePixels: number;
            let ellipsePixels: number;
            let typeRegionId: number;

            test(
                'Should measure baseline NumPixels for fresh rectangle and ellipse with identical points',
                async () => {
                    const rectAck = await setRegionAck(-1, makeRegion(CARTA.RegionType.RECTANGLE, 0));
                    expect(rectAck.success).toEqual(true);
                    const rectCount = await requestNumPixels(rectAck.regionId);
                    expect(rectCount).toBeGreaterThan(0);

                    const ellipseAck = await setRegionAck(-1, makeRegion(CARTA.RegionType.ELLIPSE, 0));
                    expect(ellipseAck.success).toEqual(true);
                    const ellipseCount = await requestNumPixels(ellipseAck.regionId);
                    expect(ellipseCount).toBeGreaterThan(0);

                    rectanglePixels = rectCount as number;
                    ellipsePixels = ellipseCount as number;
                    expect(rectanglePixels).not.toEqual(ellipsePixels);
                },
                regionTimeout
            );

            test(
                'Should create a rectangle and get rectangle NumPixels',
                async () => {
                    const ack = await setRegionAck(-1, makeRegion(CARTA.RegionType.RECTANGLE, 0));
                    expect(ack.success).toEqual(true);
                    typeRegionId = ack.regionId;
                    expect(typeRegionId).toBeGreaterThan(0);

                    const numPixels = await requestNumPixels(typeRegionId);
                    expect(numPixels).toEqual(rectanglePixels);
                },
                regionTimeout
            );

            test(
                'Changing the rectangle to an ellipse with the same points should return ellipse NumPixels',
                async () => {
                    const ellipseStatsPromise = Stream(CARTA.RegionStatsData, 1);
                    const ack = await setRegionAck(typeRegionId, makeRegion(CARTA.RegionType.ELLIPSE, 0));
                    expect(ack.success).toEqual(true);
                    const statsData: CARTA.RegionStatsData[] = await ellipseStatsPromise;
                    expect(extractNumPixels(statsData[0])).toEqual(ellipsePixels);
                },
                regionTimeout
            );

            test(
                'Changing the ellipse back to a rectangle with the same points should return rectangle NumPixels',
                async () => {
                    const rectStatsPromise = Stream(CARTA.RegionStatsData, 1);
                    const ack = await setRegionAck(typeRegionId, makeRegion(CARTA.RegionType.RECTANGLE, 0));
                    expect(ack.success).toEqual(true);
                    const statsData: CARTA.RegionStatsData[] = await rectStatsPromise;
                    expect(extractNumPixels(statsData[0])).toEqual(rectanglePixels);
                },
                regionTimeout
            );
        });

        describe('Non-finite rotation is rejected', () => {
            for (const regionType of rotationCheckTypes) {
                for (const rot of nonFiniteRotations) {
                    test(
                        `Creating ${regionType.label} with rotation ${rot.label} should get a failed SET_REGION_ACK`,
                        async () => {
                            const ack = await setRegionAck(-1, makeRegion(regionType.type, rot.value));
                            expect(ack.success).toEqual(false);
                            expect(ack.message).toContain('failed');
                        },
                        regionTimeout
                    );
                }

                describe(`Updating existing ${regionType.label}`, () => {
                    let existingRegionId: number;

                    test(
                        `Should create valid ${regionType.label} with rotation 30`,
                        async () => {
                            const ack = await setRegionAck(-1, makeRegion(regionType.type, 30));
                            expect(ack.success).toEqual(true);
                            existingRegionId = ack.regionId;
                            expect(existingRegionId).toBeGreaterThan(0);
                        },
                        regionTimeout
                    );

                    for (const rot of nonFiniteRotations) {
                        test(
                            `Updating ${regionType.label} with rotation ${rot.label} should get a failed SET_REGION_ACK`,
                            async () => {
                                const ack = await setRegionAck(
                                    existingRegionId,
                                    makeRegion(regionType.type, rot.value)
                                );
                                expect(ack.success).toEqual(false);
                                expect(ack.message).toContain('failed');
                            },
                            regionTimeout
                        );
                    }

                    test(
                        `${regionType.label} should still accept a valid rotation 45 update`,
                        async () => {
                            const ack = await setRegionAck(existingRegionId, makeRegion(regionType.type, 45));
                            expect(ack.success).toEqual(true);
                            expect(ack.regionId).toEqual(existingRegionId);
                        },
                        regionTimeout
                    );
                });
            }
        });

        afterAll(() => msgController.closeConnection());
    });
});
