import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

// Probe for carta-backend PR 1708 (issue 1641): region statistics and histograms are calculated on
// worker threads while the region keeps moving, and is removed and created again. The backend must
// not crash, and must keep answering.

const testServerUrl = config.serverURL0;
const connectTimeout = config.timeout.connection;
const file = process.env.ICD_STRESS_FILE ?? 'HD163296_CO_2_1.fits';
const rounds = Number(process.env.ICD_STRESS_ROUNDS ?? 40);
const movesPerRound = Number(process.env.ICD_STRESS_MOVES ?? 15);
const withHistogram = process.env.ICD_STRESS_HISTOGRAM !== '0';
const withStats = process.env.ICD_STRESS_STATS !== '0';
const withRemove = process.env.ICD_STRESS_REMOVE !== '0';

const statsTypes = [
    CARTA.StatsType.NumPixels,
    CARTA.StatsType.Sum,
    CARTA.StatsType.Mean,
    CARTA.StatsType.RMS,
    CARTA.StatsType.Sigma,
    CARTA.StatsType.Min,
    CARTA.StatsType.Max,
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what}: no reply in ${ms} ms`)), ms)),
    ]);
}

function rectangle(cx: number, cy: number, w: number, h: number) {
    return {
        regionType: CARTA.RegionType.RECTANGLE,
        controlPoints: [
            { x: cx, y: cy },
            { x: w, y: h },
        ],
        rotation: 0,
    };
}

describe('REGION_ANALYSIS_REMOVE_RECREATE_STRESS: move, remove and recreate a region while its statistics and histogram are calculated', () => {
    const msgController = MessageController.Instance;
    let basepath: string;
    let regionId = -1;
    let statsCount = 0;
    let histogramCount = 0;
    let errors: string[] = [];

    beforeAll(async () => {
        await msgController.connect(testServerUrl);
        msgController.statsStream.subscribe(() => statsCount++);
        msgController.histogramStream.subscribe(() => histogramCount++);
        msgController.errorStream.subscribe((e) => errors.push(e.message));
    }, connectTimeout);

    checkConnection();

    test('open image', async () => {
        const fileList = await msgController.getFileList('$BASE', 0);
        basepath = fileList.directory;
        msgController.closeFile(-1);
        const ack = await msgController.loadFile({
            directory: `${basepath}/${config.path.QA}`,
            file,
            fileId: 0,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        });
        expect(ack.success).toBe(true);
        await Stream(CARTA.RegionHistogramData, 1);
    }, 30000);

    const setRequirements = (id: number) => {
        if (withStats) {
            msgController.setStatsRequirements({
                fileId: 0,
                regionId: id,
                statsConfigs: [{ coordinate: 'z', statsTypes }],
            });
        }
        if (withHistogram) {
            msgController.setHistogramRequirements({
                fileId: 0,
                regionId: id,
                histograms: [{ coordinate: 'z', channel: -1, fixedNumBins: false, numBins: -1, fixedBounds: false }],
            });
        }
    };

    test(`${rounds} rounds of ${movesPerRound} moves, remove, recreate`, async () => {
        const first = await msgController.setRegion(0, -1, rectangle(200, 200, 300, 300));
        expect(first.success).toBe(true);
        regionId = first.regionId;
        setRequirements(regionId);
        await sleep(200);

        for (let round = 0; round < rounds; round++) {
            for (let move = 0; move < movesPerRound; move++) {
                const shift = ((round * movesPerRound + move) % 40) - 20;
                msgController.spectialSetRegion(0, regionId, rectangle(200 + shift, 200 - shift, 300, 300));
            }
            if (withRemove) {
                msgController.removeRegion(regionId);
            }
            const ack = await withTimeout(
                msgController.setRegion(0, withRemove ? -1 : regionId, rectangle(210, 190, 280, 320)),
                10000,
                `round ${round} SET_REGION_ACK`
            );
            expect(ack.success).toBe(true);
            regionId = ack.regionId;
            if (withRemove) {
                setRequirements(regionId);
            }
        }
    }, 600000);

    test('backend still answers after the stress', async () => {
        await sleep(2000);
        const ack = await withTimeout(
            msgController.setRegion(0, -1, rectangle(100, 100, 20, 20)),
            10000,
            'final SET_REGION_ACK'
        );
        expect(ack.success).toBe(true);
        console.log(
            `stats messages: ${statsCount}, histogram messages: ${histogramCount}, errors: ${JSON.stringify(errors.slice(0, 5))}`
        );
    }, 20000);

    afterAll(() => msgController.closeConnection());
});
