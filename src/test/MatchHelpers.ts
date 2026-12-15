import { filter, firstValueFrom } from 'rxjs';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    SET_REGION_TIMEOUT,
    SPECTRAL_PROFILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';

/**
 * Steps shared by the MATCH_* tests, which check what the backend sends for images matched to a
 * reference image, as the frontend matches them.
 *
 * The frontend keeps the regions of matched images on the reference image: SET_REGION names the
 * reference file. A widget of a matched image asks for that region's statistics or profiles with
 * the matched image's file id, and the backend applies the region to that image through the world
 * coordinates of both (RegionConverter). The cursor is not matched by the backend: the frontend
 * converts it, and sends SET_CURSOR in the pixels of the image under it.
 *
 * In these tests the images share their spatial coordinates, so a region applied to a matched image
 * has to cover the same pixels as on the reference image. Where the matched image holds the same data
 * as the reference, in another format, its statistics and profiles have to be the same; where it holds
 * other data, they have to be those of the same region drawn on the matched image itself.
 */

/** The statistics the frontend's statistics widget asks for (AppStore.DEFAULT_STATS_TYPES) */
export const STATS_TYPES: CARTA.StatsType[] = [
    CARTA.StatsType.NumPixels,
    CARTA.StatsType.Sum,
    CARTA.StatsType.FluxDensity,
    CARTA.StatsType.Mean,
    CARTA.StatsType.RMS,
    CARTA.StatsType.Sigma,
    CARTA.StatsType.SumSq,
    CARTA.StatsType.Min,
    CARTA.StatsType.Max,
    CARTA.StatsType.Extrema,
];

/**
 * Values computed from the same pixels may still differ in their last bits, as the order in which
 * they are summed differs between file formats: 1 part in 10^12 is far below any change of pixels.
 */
export const SAME_PIXELS_RELATIVE = 1e-12;

/** An OPEN_FILE request for a file in the test folder */
export function openFileRequest(file: string, fileId: number): CARTA.IOpenFile {
    return { directory: TEST_SUBDIRECTORY, file, fileId, hdu: '', renderMode: CARTA.RenderMode.RASTER };
}

/**
 * OPEN_FILE, and the REGION_HISTOGRAM_DATA which follows it. The ack has to give the file its id and
 * name, and the image the shape given (width, height, channels).
 */
export async function openImage(request: CARTA.IOpenFile, shape: number[]): Promise<CARTA.IOpenFileAck> {
    const msgController = MessageController.Instance;
    const histogram = Stream(CARTA.RegionHistogramData, 1);
    const ack = await msgController.loadFile(request);
    const [histogramData] = await histogram;
    expect(ack.success).toBe(true);
    expect(ack.message ?? '').toEqual('');
    expect(ack.fileId).toEqual(request.fileId);
    expect(ack.fileInfo.name).toEqual(request.file);
    const info = ack.fileInfoExtended;
    expect([info.width, info.height, info.depth]).toEqual(shape);
    expect(histogramData.fileId).toEqual(request.fileId);
    return ack;
}

/**
 * SET_REGION of a new region (region id -1, as the frontend creates one): the ack has to succeed and
 * give the region the id expected.
 */
export async function createRegion(fileId: number, regionInfo: CARTA.IRegionInfo, expectedRegionId: number) {
    const ack = await MessageController.Instance.setRegion(fileId, -1, regionInfo);
    expect(ack.success).toBe(true);
    expect(ack.message ?? '').toEqual('');
    expect(ack.regionId).toEqual(expectedRegionId);
}

/**
 * Whether a value is the same NaN as the expected one, or within the given part of it. The bound is
 * relative only, so an expected 0 has to be matched exactly.
 */
function isRelativelyClose(value: number, expected: number, relative: number): boolean {
    return Number.isNaN(expected)
        ? Number.isNaN(value)
        : Number.isFinite(value) && Math.abs(value - expected) <= relative * Math.abs(expected);
}

/**
 * Values against expected ones, one for one, each within the given part of its expected value. The
 * offenders are collected and asserted once, as a profile can hold hundreds of values.
 */
export function assertRelativelyCloseValues(values: ArrayLike<number>, expected: ArrayLike<number>, relative: number) {
    expect(values.length).toEqual(expected.length);
    const different: { index: number; value: number; expected: number }[] = [];
    for (let i = 0; i < Math.min(values.length, expected.length); i++) {
        if (!isRelativelyClose(values[i], expected[i], relative)) {
            different.push({ index: i, value: values[i], expected: expected[i] });
        }
    }
    expect(different.slice(0, 10)).toEqual([]);
}

/**
 * Statistics against expected ones, type by type, each within the given part of its expected value.
 * The offenders are collected with their type's name, so a failure says which statistic moved.
 */
export function assertRelativelyCloseStats(
    stats: RegionStats,
    expected: RegionStats,
    types: CARTA.StatsType[],
    relative: number
) {
    const different = types
        .map((type) => ({ statsType: CARTA.StatsType[type], value: stats.get(type), expected: expected.get(type) }))
        .filter(({ value, expected }) => !isRelativelyClose(value, expected, relative));
    expect(different).toEqual([]);
}

/** The statistics of a REGION_STATS_DATA, by type */
export type RegionStats = Map<CARTA.StatsType, number>;

/**
 * SET_STATS_REQUIREMENTS of STATS_TYPES of the current channel, and the REGION_STATS_DATA it draws,
 * of the file and region, channel 0 and Stokes 0, with each type asked for once.
 *
 * Requests are sent one at a time, each awaited: SET_STATS_REQUIREMENTS has no ack, and overlapping
 * requests for one region can crash the backend, which does not lock a region's requirements.
 */
export async function requestStats(fileId: number, regionId: number): Promise<RegionStats> {
    const msgController = MessageController.Instance;
    const response = firstValueFrom(
        msgController.statsStream.pipe(filter((data) => data.fileId === fileId && data.regionId === regionId))
    );
    expect(
        msgController.setStatsRequirements({
            fileId,
            regionId,
            statsConfigs: [{ coordinate: 'z', statsTypes: STATS_TYPES }],
        })
    ).toBe(true);
    const data = await response;
    expect(data.channel).toEqual(0);
    expect(data.stokes).toEqual(0);
    const types = data.statistics.map((value) => CARTA.StatsType[value.statsType]);
    expect([...types].sort()).toEqual(STATS_TYPES.map((type) => CARTA.StatsType[type]).sort());
    return new Map(data.statistics.map((value) => [value.statsType, value.value]));
}

/** How far the statistics of a region applied to a matched image may be from those on the reference */
export interface MatchTolerance {
    /** Pixels which may be gained or lost where the region crosses the edge of the image */
    pixels: number;
    /** Part of the reference value each other statistic may differ by */
    relative: number;
}

export const SAME_PIXELS: MatchTolerance = { pixels: 0, relative: SAME_PIXELS_RELATIVE };

export interface MatchedRegion {
    title: string;
    regionInfo: CARTA.IRegionInfo;
    /** Pixels the region covers on the reference image, none of which is NaN in these tests */
    numPixels: number;
    /** SAME_PIXELS if not given */
    tolerance?: MatchTolerance;
}

export interface MatchStatsCase {
    name: string;
    description: string;
    /** Opened as file 0, which the regions are set on */
    referenceFile: string;
    /** Each opened as file 1, in a session of its own; each holds the same image as the reference */
    matchedFiles: string[];
    /** Width, height and channels of the reference and matched images */
    shape: number[];
    regions: MatchedRegion[];
}

function describeTolerance(tolerance: MatchTolerance): string {
    return tolerance.pixels === 0 && tolerance.relative === SAME_PIXELS_RELATIVE
        ? 'the same statistics'
        : `the statistics within ${tolerance.pixels} pixels and ${tolerance.relative} of each value`;
}

/**
 * The MATCH_STATS tests: regions are set on the reference image, and their statistics asked for, of
 * the reference and of a matched copy of it in another format.
 *
 * On the reference, each region has to cover the number of pixels expected, and give finite
 * statistics. Applied to the matched copy, it has to give the same statistics: the same pixels, of the
 * same data. Where a region crosses the edge of a wide-field image, a converted region can gain or
 * lose a pixel, so a case can allow a few.
 */
export function describeMatchStats(c: MatchStatsCase) {
    c.matchedFiles.forEach((matchedFile) => {
        describe(`${c.name}: ${c.description}, on "${c.referenceFile}" and applied to "${matchedFile}"`, () => {
            const msgController = MessageController.Instance;
            const openFiles = [c.referenceFile, matchedFile].map((file, fileId) => openFileRequest(file, fileId));
            const referenceStats: RegionStats[] = [];

            beforeAll(async () => {
                await msgController.connect(TEST_SERVER_URL);
            }, CONNECTION_TIMEOUT);

            checkConnection();

            test(`Get the base path and prefix the image directories with it`, async () => {
                await assertBasePath(openFiles);
            });

            test(
                `OPEN_FILE_ACK of "${c.referenceFile}" as file 0, the reference, and of "${matchedFile}" as file 1 should arrive within ${OPEN_FILE_TIMEOUT} ms each, with shape ${c.shape.join(' x ')}`,
                async () => {
                    msgController.closeFile(-1);
                    for (const request of openFiles) {
                        await openImage(request, c.shape);
                    }
                },
                OPEN_FILE_TIMEOUT * openFiles.length
            );

            test(
                `SET_REGION_ACK of the ${c.regions.length} regions on file 0 should arrive within ${SET_REGION_TIMEOUT} ms each, with region ids 1 to ${c.regions.length}`,
                async () => {
                    for (const [index, region] of c.regions.entries()) {
                        await createRegion(0, region.regionInfo, index + 1);
                    }
                },
                SET_REGION_TIMEOUT * c.regions.length
            );

            c.regions.forEach((region, index) => {
                const regionId = index + 1;
                const tolerance = region.tolerance ?? SAME_PIXELS;

                test(
                    `REGION_STATS_DATA of region ${regionId}, ${region.title}, on file 0 should arrive within ${SPECTRAL_PROFILE_TIMEOUT} ms, over ${region.numPixels} pixels`,
                    async () => {
                        const stats = await requestStats(0, regionId);
                        expect(stats.get(CARTA.StatsType.NumPixels)).toEqual(region.numPixels);
                        const notFinite = [...stats]
                            .filter(([, value]) => !Number.isFinite(value))
                            .map(([type, value]) => ({ statsType: CARTA.StatsType[type], value }));
                        expect(notFinite).toEqual([]);
                        referenceStats[regionId] = stats;
                    },
                    SPECTRAL_PROFILE_TIMEOUT
                );

                test(
                    `REGION_STATS_DATA of region ${regionId} applied to file 1 should arrive within ${SPECTRAL_PROFILE_TIMEOUT} ms, with ${describeTolerance(tolerance)} as on file 0`,
                    async () => {
                        const reference = referenceStats[regionId];
                        expect(reference).toBeDefined();
                        const stats = await requestStats(1, regionId);
                        const numPixels = stats.get(CARTA.StatsType.NumPixels);
                        expect(Math.abs(numPixels - region.numPixels)).toBeLessThanOrEqual(tolerance.pixels);
                        assertRelativelyCloseStats(
                            stats,
                            reference,
                            STATS_TYPES.filter((type) => type !== CARTA.StatsType.NumPixels),
                            tolerance.relative
                        );
                    },
                    SPECTRAL_PROFILE_TIMEOUT
                );
            });

            afterAll(() => msgController.closeConnection());
        });
    });
}

/** An image of the HD163296 set, which share their spatial coordinates: 432 x 432 pixels */
export interface LineImage {
    file: string;
    channels: number;
}

/**
 * The four images the MATCH_SPATIAL and MATCH_SPECTRAL tests open as files 100 to 103: the CO, 13CO and
 * C18O cubes, with their own spectral axes, and a copy of the CO cube in another format. Only the CO
 * cube and its copy hold the same data.
 */
export function lineImages(copyOfCo: string): LineImage[] {
    return [
        { file: 'HD163296_CO_2_1.fits', channels: 250 },
        { file: 'HD163296_13CO_2-1.fits', channels: 110 },
        { file: 'HD163296_C18O_2-1.fits', channels: 150 },
        { file: copyOfCo, channels: 250 },
    ];
}

/** The copies of HD163296_CO_2_1.fits which the MATCH_SPATIAL and MATCH_SPECTRAL tests match it with */
export const CO_COPIES = ['HD163296_CO_2_1.image', 'HD163296_CO_2_1.hdf5'];

/** Width and height of the HD163296 images */
export const LINE_IMAGE_SIZE = 432;
