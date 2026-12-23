import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

// Probe for carta-backend PR 1708: one spectral profile request runs, a second for the same region
// and Stokes waits for it, then the region is removed (or moved). The backend must stay responsive,
// and must not keep sending profiles of the removed region.

const testServerUrl = config.serverURL0;
const connectTimeout = config.timeout.connection;
const file = process.env.ICD_SPECTRAL_FILE ?? 'cube_600x600x1000.fits';
const size = Number(process.env.ICD_SPECTRAL_SIZE ?? 600);
const action = process.env.ICD_SPECTRAL_ACTION ?? 'remove';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe(`REGION_SPECTRAL_PROFILE_REMOVE_WHILE_WAITING: ${action} a region while two spectral requests run`, () => {
    const msgController = MessageController.Instance;
    let regionId: number;
    const received: string[] = [];
    let t0 = 0;
    let tAction = 0;
    let lastAfterAction = 0;
    const typesAfterAction: string[] = [];

    beforeAll(async () => {
        await msgController.connect(testServerUrl);
        msgController.spectralProfileStream.subscribe((data) => {
            const t = Date.now() - t0;
            const types = data.profiles.map((p) => CARTA.StatsType[p.statsType]).join(',');
            received.push(`${t} ms region ${data.regionId} progress ${data.progress.toFixed(3)} ${types}`);
            if (tAction && t > tAction) {
                lastAfterAction = t;
                typesAfterAction.push(types);
            }
        });
    }, connectTimeout);

    checkConnection();

    const region = (shift: number) => ({
        regionType: CARTA.RegionType.RECTANGLE,
        controlPoints: [
            { x: size / 2 + shift, y: size / 2 },
            { x: size - 40, y: size - 40 },
        ],
        rotation: 0,
    });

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
        regionId = (await msgController.setRegion(0, -1, region(0))).regionId;
    }, 60000);

    test(`Mean, then Mean and RMS, then ${action}`, async () => {
        t0 = Date.now();
        msgController.setSpectralRequirements({
            fileId: 0,
            regionId,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.Mean] }],
        });
        await sleep(600);
        msgController.setSpectralRequirements({
            fileId: 0,
            regionId,
            spectralProfiles: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.Mean, CARTA.StatsType.RMS] }],
        });
        await sleep(1500);
        tAction = Date.now() - t0;
        if (action === 'remove') {
            msgController.removeRegion(regionId);
        } else {
            msgController.spectialSetRegion(0, regionId, region(10));
        }
        // The next message is handled after the remove or move returns
        const ack = await msgController.setRegion(0, -1, region(-10));
        const tAck = Date.now() - t0;
        await sleep(action === 'remove' ? 3000 : 15000);
        console.log(`${action} at ${tAction} ms, next SET_REGION_ACK at ${tAck} ms\n${received.join('\n')}`);
        expect(ack.success).toBe(true);
        expect(tAck - tAction).toBeLessThan(1000);
        if (action === 'remove') {
            // No profiles of the removed region after the remove
            expect(lastAfterAction - tAction).toBeLessThan(1000);
        } else {
            // After the move, only the moved region's requirement (Mean and RMS) is calculated: the
            // request that waited for the first one must not calculate the profile a second time
            expect(typesAfterAction.length).toBeGreaterThan(0);
            expect(typesAfterAction.filter((types) => types !== 'Mean,RMS')).toEqual([]);
        }
    }, 60000);

    afterAll(() => msgController.closeConnection());
});
