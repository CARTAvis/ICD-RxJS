import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

// Probe for carta-backend PR 1708: after a burst of moves, the last statistics and histogram that
// the backend sends for the region must be those of the region's final position, also when the
// region comes back to a position it had before (the cache must not hand out stale results).

const testServerUrl = config.serverURL0;
const connectTimeout = config.timeout.connection;
const file = process.env.ICD_STRESS_FILE ?? 'HD163296_CO_2_1.fits';
const bursts = Number(process.env.ICD_LAST_BURSTS ?? 20);
const movesPerBurst = Number(process.env.ICD_LAST_MOVES ?? 20);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const statsTypes = [CARTA.StatsType.NumPixels, CARTA.StatsType.Sum, CARTA.StatsType.Mean, CARTA.StatsType.Max];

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

function statsKey(s: CARTA.IRegionStatsData) {
    return s.statistics.map((x) => `${x.statsType}:${x.value}`).join(',');
}
function histKey(h: CARTA.IRegionHistogramData) {
    const hist = h.histograms;
    return `${hist.numBins}:${hist.firstBinCenter}:${hist.binWidth}:${hist.bins.join(',')}`;
}

describe('REGION_ANALYSIS_LAST_RESULT_AFTER_MOVES: the last statistics and histogram match the final region', () => {
    const msgController = MessageController.Instance;
    const lastStats = new Map<number, CARTA.RegionStatsData>();
    const lastHist = new Map<number, CARTA.RegionHistogramData>();
    let lastMessageTime = Date.now();

    beforeAll(async () => {
        await msgController.connect(testServerUrl);
        msgController.statsStream.subscribe((d) => {
            lastStats.set(d.regionId, d);
            lastMessageTime = Date.now();
        });
        msgController.histogramStream.subscribe((d) => {
            lastHist.set(d.regionId, d);
            lastMessageTime = Date.now();
        });
    }, connectTimeout);

    checkConnection();

    const waitQuiet = async (ms = 1000) => {
        while (Date.now() - lastMessageTime < ms) {
            await sleep(100);
        }
    };

    const setReqs = (id: number) => {
        msgController.setStatsRequirements({
            fileId: 0,
            regionId: id,
            statsConfigs: [{ coordinate: 'z', statsTypes }],
        });
        msgController.setHistogramRequirements({
            fileId: 0,
            regionId: id,
            histograms: [{ coordinate: 'z', channel: -1, fixedNumBins: false, numBins: -1, fixedBounds: false }],
        });
    };

    test('open image', async () => {
        const fileList = await msgController.getFileList('$BASE', 0);
        msgController.closeFile(-1);
        const ack = await msgController.loadFile({
            directory: `${fileList.directory}/${config.path.QA}`,
            file,
            fileId: 0,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        });
        expect(ack.success).toBe(true);
        await Stream(CARTA.RegionHistogramData, 1);
    }, 30000);

    test(`${bursts} bursts of ${movesPerBurst} moves`, async () => {
        // Reference results for the two final positions, from regions that never moved
        const positions = [rectangle(200, 200, 300, 300), rectangle(230, 170, 300, 300)];
        const reference: { stats: string; hist: string }[] = [];
        for (const position of positions) {
            const ack = await msgController.setRegion(0, -1, position);
            setReqs(ack.regionId);
            await sleep(300);
            await waitQuiet();
            reference.push({ stats: statsKey(lastStats.get(ack.regionId)), hist: histKey(lastHist.get(ack.regionId)) });
            msgController.removeRegion(ack.regionId);
        }
        expect(reference[0].stats).not.toEqual(reference[1].stats);

        const ack = await msgController.setRegion(0, -1, positions[0]);
        const id = ack.regionId;
        setReqs(id);
        await sleep(300);
        await waitQuiet();

        const failures: string[] = [];
        for (let burst = 0; burst < bursts; burst++) {
            const target = burst % 2;
            for (let move = 0; move < movesPerBurst; move++) {
                // move back and forth between the two positions, then end on the target
                const p = positions[(move + target + 1) % 2];
                msgController.spectialSetRegion(0, id, p);
            }
            msgController.spectialSetRegion(0, id, positions[target]);
            await sleep(300);
            await waitQuiet();
            if (statsKey(lastStats.get(id)) !== reference[target].stats) {
                failures.push(`burst ${burst}: stats ${statsKey(lastStats.get(id))} != ${reference[target].stats}`);
            }
            if (histKey(lastHist.get(id)) !== reference[target].hist) {
                failures.push(`burst ${burst}: histogram differs from the final position`);
            }
        }
        if (failures.length) {
            console.log(failures.join('\n'));
        }
        expect(failures).toEqual([]);
    }, 600000);

    afterAll(() => msgController.closeConnection());
});
