import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

// Probe for carta-backend PR 1708: while a region spectral profile (Mean) is still being calculated,
// the client also asks for RMS of the same region and Stokes. The second request should still get
// partial profiles about once per second, not one message after the first calculation ends.
// Needs a cube big enough that the whole profile takes a few seconds.

const testServerUrl = config.serverURL0;
const connectTimeout = config.timeout.connection;
const file = process.env.ICD_SPECTRAL_FILE ?? 'cube_600x600x1000.fits';
const size = Number(process.env.ICD_SPECTRAL_SIZE ?? 600);
const secondDelay = Number(process.env.ICD_SPECTRAL_DELAY ?? 600);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Received {
    t: number;
    progress: number;
    types: CARTA.StatsType[];
}

describe('REGION_SPECTRAL_PROFILE_SECOND_REQUEST: a second request during a running spectral profile gets partial profiles', () => {
    const msgController = MessageController.Instance;
    let regionId: number;
    const received: Received[] = [];
    let t0 = 0;
    let tSecond = 0;

    beforeAll(async () => {
        await msgController.connect(testServerUrl);
        msgController.spectralProfileStream.subscribe((data) => {
            if (data.regionId === regionId) {
                received.push({
                    t: Date.now() - t0,
                    progress: data.progress,
                    types: data.profiles.map((p) => p.statsType),
                });
            }
        });
    }, connectTimeout);

    checkConnection();

    test('open image and create a region', async () => {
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
        const regionAck = await msgController.setRegion(0, -1, {
            regionType: CARTA.RegionType.RECTANGLE,
            controlPoints: [
                { x: size / 2, y: size / 2 },
                { x: size - 20, y: size - 20 },
            ],
            rotation: 0,
        });
        expect(regionAck.success).toBe(true);
        regionId = regionAck.regionId;
    }, 60000);

    test('request Mean, then Mean and RMS while Mean runs', async () => {
        t0 = Date.now();
        msgController.setSpectralRequirements({
            fileId: 0,
            regionId,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.Mean] }],
        });
        await sleep(secondDelay);
        tSecond = Date.now() - t0;
        msgController.setSpectralRequirements({
            fileId: 0,
            regionId,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.Mean, CARTA.StatsType.RMS] }],
        });
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
            const done = received.filter((r) => r.types.includes(CARTA.StatsType.RMS) && r.progress >= 1);
            if (done.length) {
                break;
            }
            await sleep(50);
        }
        await sleep(500);
        console.log(
            `second request sent at ${tSecond} ms\n` +
                received
                    .map(
                        (r) =>
                            `${r.t} ms progress ${r.progress.toFixed(3)} types ${r.types.map((t) => CARTA.StatsType[t])}`
                    )
                    .join('\n')
        );

        const first = received.filter((r) => !r.types.includes(CARTA.StatsType.RMS));
        const second = received.filter((r) => r.types.includes(CARTA.StatsType.RMS));
        // The first request was still running when the second was sent
        expect(first[first.length - 1].t).toBeGreaterThan(tSecond);
        expect(first[first.length - 1].progress).toBe(1);
        expect(second.length).toBeGreaterThan(0);
        expect(second[second.length - 1].progress).toBe(1);
        // The second request gets a partial profile within about 1.5 s
        expect(second[0].t - tSecond).toBeLessThan(1500);
        expect(second[0].progress).toBeLessThan(1);
    }, 90000);

    afterAll(() => msgController.closeConnection());
});
