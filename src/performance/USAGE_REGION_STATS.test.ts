import { appendFileSync } from 'node:fs';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from '../test/MyClient';
import { MessageController } from '../test/MessageController';
import config from '../test/config.json';

// A scenario to record with carta-usage (carta-tools/measure/carta-usage), which samples the CPU and memory
// of the backend while it runs. It repeats a user's steps on a large image: statistics of the whole image,
// of a region over most of it, of the region moved, then removing the region and closing the image. If
// CARTA_USAGE_MARKS names a file, it writes a line with the time and the step's name to it when a step
// starts, and a line with only the time when it ends. A pause follows each step, in which the backend is
// idle, so that carta-usage counts the work of each step for that step alone. Removing a region and
// closing an image get no reply, so these steps end after a fixed second.
//
// Settings, from the environment:
//   CARTA_USAGE_SERVER       the backend's WebSocket URL (default: serverURL0 in config.json)
//   CARTA_USAGE_DIRECTORY    the image's folder, relative to the backend's base folder (default: config.path.performance)
//   CARTA_USAGE_FILE         the image (default: large_16384.fits; make it with carta-usage make-image)
//   CARTA_USAGE_EXTRA_STATS  1 to request Median, MedAbsDevMed, Quartile, Q1 and Q3 too
//   CARTA_USAGE_REGION       the region's width and height as a fraction of the image's (default 0.9)
//   CARTA_USAGE_PAUSE_MS     the pause after each step (default 2000; carta-usage needs 200 or more)

const serverUrl = process.env.CARTA_USAGE_SERVER || config.serverURL0;
const directory = process.env.CARTA_USAGE_DIRECTORY || config.path.performance;
const file = process.env.CARTA_USAGE_FILE || 'large_16384.fits';
const extraStats = process.env.CARTA_USAGE_EXTRA_STATS === '1';
const regionFraction = Number(process.env.CARTA_USAGE_REGION || 0.9);
const pauseMs = Number(process.env.CARTA_USAGE_PAUSE_MS || 2000);
const connectTimeout = config.timeout.connection;
// Statistics of a large image can take minutes.
const stepTimeout = 30 * 60 * 1000;
// The time given to a step that gets no reply.
const noReplyMs = 1000;

const basicStats = [
    CARTA.StatsType.NumPixels,
    CARTA.StatsType.Sum,
    CARTA.StatsType.FluxDensity,
    CARTA.StatsType.Mean,
    CARTA.StatsType.RMS,
    CARTA.StatsType.Sigma,
    CARTA.StatsType.SumSq,
    CARTA.StatsType.Min,
    CARTA.StatsType.Max,
];
// Median, MedAbsDevMed, Quartile, Q1 and Q3, by number: older carta-protobuf versions do not name them.
const robustStats = [19, 20, 21, 22, 23] as unknown as CARTA.StatsType[];
const statsTypes = extraStats ? [...basicStats, ...robustStats] : basicStats;

function mark(label: string) {
    const path = process.env.CARTA_USAGE_MARKS;
    if (path) {
        appendFileSync(path, label ? `${Date.now() / 1000} ${label}\n` : `${Date.now() / 1000}\n`);
    }
}

function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Checks that each requested statistic arrived with a value. A backend that does not know a statistic returns
// NaN for it, and a recording of it would then leave out that work. Only FluxDensity can be NaN: it needs a beam.
function expectStats(data: CARTA.IRegionStatsData) {
    expect(data.statistics.map((stat) => stat.statsType).sort()).toEqual([...statsTypes].sort());
    const missing = data.statistics
        .filter((stat) => stat.statsType !== CARTA.StatsType.FluxDensity && !Number.isFinite(stat.value))
        .map((stat) => stat.statsType);
    expect(missing, 'the types of the statistics without a value').toEqual([]);
}

// Marks the start and the end of a step, and pauses after it.
async function step(label: string, work: () => Promise<void>) {
    mark(label);
    await work();
    mark('');
    await sleep(pauseMs);
}

describe('USAGE_REGION_STATS: statistics of a large image and of a large region', () => {
    const msgController = MessageController.Instance;
    let imageOpen = false;
    let width = 0;
    let height = 0;
    let regionId = 0;

    // Without the image or the region, the backend sends no statistics, and a test would wait until its timeout.
    function requireImage() {
        expect(imageOpen, 'the image is open').toBe(true);
    }

    function requireRegion() {
        requireImage();
        expect(regionId, 'the region is set').toBeGreaterThan(0);
    }

    // The region, moved by a fraction of the image's width and height.
    function rectangle(offset: number): CARTA.IRegionInfo {
        return {
            regionType: CARTA.RegionType.RECTANGLE,
            rotation: 0,
            controlPoints: [
                { x: width / 2 + Math.round(width * offset), y: height / 2 + Math.round(height * offset) },
                { x: width * regionFraction, y: height * regionFraction },
            ],
        };
    }

    beforeAll(async () => {
        await msgController.connect(serverUrl);
    }, connectTimeout);

    checkConnection();

    test(
        `open ${file}`,
        async () => {
            const basepath = (await msgController.getFileList('$BASE', 0)).directory;
            msgController.closeFile(-1);
            await step('open image', async () => {
                const ack = await msgController.loadFile({
                    directory: `${basepath}/${directory}`,
                    file,
                    hdu: '',
                    fileId: 0,
                    renderMode: CARTA.RenderMode.RASTER,
                });
                expect(ack.success).toEqual(true);
                imageOpen = true;
                width = ack.fileInfoExtended.width;
                height = ack.fileInfoExtended.height;
                await Stream(CARTA.RegionHistogramData, 1);
            });
        },
        stepTimeout
    );

    test(
        'statistics of the image',
        async () => {
            requireImage();
            await step('image stats', async () => {
                msgController.setStatsRequirements({
                    fileId: 0,
                    regionId: -1,
                    statsConfigs: [{ coordinate: 'z', statsTypes }],
                });
                const data = (await Stream(CARTA.RegionStatsData, 1))[0];
                expectStats(data);
            });
        },
        stepTimeout
    );

    test(
        `statistics of a region over ${regionFraction * 100}% of each axis`,
        async () => {
            requireImage();
            await step('region stats', async () => {
                const ack = await msgController.setRegion(0, -1, rectangle(0));
                expect(ack.success).toEqual(true);
                regionId = ack.regionId;
                msgController.setStatsRequirements({
                    fileId: 0,
                    regionId,
                    statsConfigs: [{ coordinate: 'z', statsTypes }],
                });
                const data = (await Stream(CARTA.RegionStatsData, 1))[0];
                expect(data.regionId).toEqual(regionId);
                expectStats(data);
            });
        },
        stepTimeout
    );

    test(
        'statistics of the region moved',
        async () => {
            requireRegion();
            await step('move region', async () => {
                const ack = await msgController.setRegion(0, regionId, rectangle(0.02));
                expect(ack.success).toEqual(true);
                const data = (await Stream(CARTA.RegionStatsData, 1))[0];
                expect(data.regionId).toEqual(regionId);
                expectStats(data);
            });
        },
        stepTimeout
    );

    test(
        'remove the region and close the image',
        async () => {
            requireRegion();
            await step('remove region', async () => {
                msgController.removeRegion(regionId);
                await sleep(noReplyMs);
            });
            await step('close image', async () => {
                msgController.closeFile(0);
                await sleep(noReplyMs);
            });
        },
        stepTimeout
    );

    afterAll(() => msgController.closeConnection());
});
