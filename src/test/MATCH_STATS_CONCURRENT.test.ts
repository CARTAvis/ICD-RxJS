import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;
let regionTimeout = config.timeout.region;

// A light curve asks for the statistics of one region in several matched images at once.
// The backend handles each request in its own thread, so the replies must not depend on timing.
const referenceFileId = 100;
const matchedFileIds = [101, 102, 103, 104, 105, 106];
const rounds = 30;
// Time to wait for all replies of one round before checking which arrived.
const replyTimeout = 5000;
const statsTypes = [CARTA.StatsType.NumPixels, CARTA.StatsType.Sum];

const openFiles: CARTA.IOpenFile[] = [referenceFileId, ...matchedFileIds].map((fileId) => ({
    directory: testSubdirectory,
    file: 'HD163296_CO_2_1.fits',
    fileId,
    hdu: '',
    renderMode: CARTA.RenderMode.RASTER,
}));

const rectangle = {
    regionType: CARTA.RegionType.RECTANGLE,
    rotation: 0,
    controlPoints: [
        { x: 250, y: 250 },
        { x: 60, y: 40 },
    ],
};

const statsRequirements = (fileId: number, regionId: number): CARTA.ISetStatsRequirements => ({
    fileId,
    regionId,
    statsConfigs: [{ coordinate: 'z', statsTypes }],
});

const values = (data: CARTA.IRegionStatsData) =>
    statsTypes.map((type) => data.statistics.find((statistic) => statistic.statsType === type)?.value);

// Collects RegionStatsData of a region until one has arrived for each file, or the time is up.
function collectStats(regionId: number, fileIds: number[]) {
    const msgController = MessageController.Instance;
    const received = new Map<number, CARTA.RegionStatsData>();
    return new Promise<Map<number, CARTA.RegionStatsData>>((resolve) => {
        const subscription = msgController.statsStream.subscribe((data) => {
            if (data.regionId === regionId && fileIds.includes(data.fileId)) {
                received.set(data.fileId, data);
                if (received.size === fileIds.length) {
                    finish();
                }
            }
        });
        const timer = setTimeout(() => finish(), replyTimeout);
        function finish() {
            clearTimeout(timer);
            subscription.unsubscribe();
            resolve(received);
        }
    });
}

let basepath: string;
describe('MATCH_STATS_CONCURRENT: Testing region stats requested for several matched images at once', () => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            for (const file of openFiles) {
                file.directory = basepath + '/' + file.directory;
            }
        });

        describe(`Prepare images`, () => {
            msgController.closeFile(-1);
            for (const file of openFiles) {
                test(
                    `Should open image ${file.file} as file_id: ${file.fileId}`,
                    async () => {
                        let OpenFileResponse = await msgController.loadFile(file);
                        expect(OpenFileResponse.success).toEqual(true);
                        await Stream(CARTA.RegionHistogramData, 1);
                    },
                    openFileTimeout
                );
            }
        });

        describe(`Request stats of each new region for all matched images at once`, () => {
            for (let round = 0; round < rounds; round++) {
                test(
                    `Round ${round}: every matched image should get the stats of the reference image`,
                    async () => {
                        const ack = await msgController.setRegion(referenceFileId, -1, rectangle);
                        expect(ack.success).toEqual(true);
                        const regionId = ack.regionId;

                        // Reference stats, requested alone
                        const referenceReply = collectStats(regionId, [referenceFileId]);
                        msgController.setStatsRequirements(statsRequirements(referenceFileId, regionId));
                        const reference = (await referenceReply).get(referenceFileId);
                        expect(reference).toBeDefined();
                        const expected = values(reference);
                        expect(expected[0]).toBeGreaterThan(0);

                        // Matched images, requested back to back as a light curve does
                        const matchedReplies = collectStats(regionId, matchedFileIds);
                        for (const fileId of matchedFileIds) {
                            msgController.setStatsRequirements(statsRequirements(fileId, regionId));
                        }
                        const received = await matchedReplies;

                        expect([...received.keys()].sort()).toEqual(matchedFileIds);
                        for (const fileId of matchedFileIds) {
                            expect({ fileId, values: values(received.get(fileId)) }).toEqual({
                                fileId,
                                values: expected,
                            });
                        }
                    },
                    regionTimeout + 2 * replyTimeout
                );
            }
        });

        afterAll(() => msgController.closeConnection());
    });
});
