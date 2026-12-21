import { appendFileSync } from 'node:fs';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from '../test/MyClient';
import { MessageController } from '../test/MessageController';
import config from '../test/config.json';

// A scenario to record with carta-usage (carta-tools/measure/carta-usage), which samples the CPU and memory
// of the backend while it runs. It repeats a user's steps on a large image: statistics of the whole image,
// of a region over most of it, of the region moved, then removing the region and closing the image. After
// each step it writes a mark to the file that CARTA_USAGE_MARKS names, if it is set.
//
// Settings, from the environment:
//   CARTA_USAGE_SERVER       the backend's WebSocket URL (default: serverURL0 in config.json)
//   CARTA_USAGE_DIRECTORY    the image's folder, relative to the backend's base folder (default: config.path.performance)
//   CARTA_USAGE_FILE         the image (default: large_16384.fits; make it with carta-usage make-image)
//   CARTA_USAGE_EXTRA_STATS  1 to request Median, MedAbsDevMed, Quartile, Q1 and Q3 too
//   CARTA_USAGE_REGION       the region's width and height as a fraction of the image's (default 0.9)
//   CARTA_USAGE_PAUSE_MS     the pause after each step, to separate the steps in the plot (default 2000)

const serverUrl = process.env.CARTA_USAGE_SERVER || config.serverURL0;
const directory = process.env.CARTA_USAGE_DIRECTORY || config.path.performance;
const file = process.env.CARTA_USAGE_FILE || 'large_16384.fits';
const extraStats = process.env.CARTA_USAGE_EXTRA_STATS === '1';
const regionFraction = Number(process.env.CARTA_USAGE_REGION || 0.9);
const pauseMs = Number(process.env.CARTA_USAGE_PAUSE_MS || 2000);
const connectTimeout = config.timeout.connection;
// Statistics of a large image can take minutes.
const stepTimeout = 30 * 60 * 1000;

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
        appendFileSync(path, `${Date.now() / 1000} ${label}\n`);
    }
}

function pause() {
    return new Promise((resolve) => setTimeout(resolve, pauseMs));
}

describe('USAGE_REGION_STATS: statistics of a large image and of a large region', () => {
    const msgController = MessageController.Instance;
    let width = 0;
    let height = 0;
    let regionId = 0;

    function rectangle(offset: number): CARTA.IRegionInfo {
        return {
            regionType: CARTA.RegionType.RECTANGLE,
            rotation: 0,
            controlPoints: [
                { x: width / 2 + offset, y: height / 2 + offset },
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
            const ack = await msgController.loadFile({
                directory: `${basepath}/${directory}`,
                file,
                hdu: '',
                fileId: 0,
                renderMode: CARTA.RenderMode.RASTER,
            });
            expect(ack.success).toEqual(true);
            width = ack.fileInfoExtended.width;
            height = ack.fileInfoExtended.height;
            await Stream(CARTA.RegionHistogramData, 1);
            mark('image opened');
            await pause();
        },
        stepTimeout
    );

    test(
        'statistics of the image',
        async () => {
            msgController.setStatsRequirements({
                fileId: 0,
                regionId: -1,
                statsConfigs: [{ coordinate: 'z', statsTypes }],
            });
            const data = (await Stream(CARTA.RegionStatsData, 1))[0];
            expect(data.statistics.length).toEqual(statsTypes.length);
            mark('image stats');
            await pause();
        },
        stepTimeout
    );

    test(
        `statistics of a region over ${regionFraction * 100}% of each axis`,
        async () => {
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
            mark('region stats');
            await pause();
        },
        stepTimeout
    );

    test(
        'statistics of the region moved',
        async () => {
            const ack = await msgController.setRegion(0, regionId, rectangle(Math.round(width * 0.02)));
            expect(ack.success).toEqual(true);
            const data = (await Stream(CARTA.RegionStatsData, 1))[0];
            expect(data.regionId).toEqual(regionId);
            mark('region moved');
            await pause();
        },
        stepTimeout
    );

    test(
        'remove the region and close the image',
        async () => {
            msgController.removeRegion(regionId);
            await pause();
            mark('region removed');
            msgController.closeFile(0);
            await pause();
            mark('image closed');
        },
        stepTimeout
    );

    afterAll(() => msgController.closeConnection());
});
