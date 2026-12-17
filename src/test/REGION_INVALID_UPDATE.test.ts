import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;
let regionTimeout = config.timeout.region;

// An update of an existing region with an invalid shape is rejected, and the region keeps its shape.
// The backend must answer it with a failed SET_REGION_ACK, not a successful one (carta-backend#1677).
const fileId = 0;
const openFile: CARTA.IOpenFile = {
    directory: testSubdirectory,
    file: 'HD163296_CO_2_1.fits',
    fileId,
    hdu: '',
    renderMode: CARTA.RenderMode.RASTER,
};

const rectangle = (center: CARTA.IPoint, size: CARTA.IPoint) => ({
    regionType: CARTA.RegionType.RECTANGLE,
    rotation: 0,
    controlPoints: [center, size],
});

const validRegion = rectangle({ x: 250, y: 250 }, { x: 40, y: 20 });
const invalidUpdates = [
    { name: 'a negative width', region: rectangle({ x: 250, y: 250 }, { x: -10, y: 20 }) },
    { name: 'a zero height', region: rectangle({ x: 250, y: 250 }, { x: 40, y: 0 }) },
    { name: 'a NaN center', region: rectangle({ x: NaN, y: 250 }, { x: 40, y: 20 }) },
];
const validUpdate = rectangle({ x: 260, y: 240 }, { x: 30, y: 30 });

// Resolves to the SET_REGION_ACK, whether it succeeded or failed
async function setRegionAck(regionId: number, region: CARTA.IRegionInfo) {
    const msgController = MessageController.Instance;
    try {
        const ack = await msgController.setRegion(fileId, regionId, region);
        return { success: ack.success, regionId: ack.regionId, message: ack.message };
    } catch (message) {
        return { success: false, message: String(message) };
    }
}

let basepath: string;
describe('REGION_INVALID_UPDATE: Testing an update of a region with an invalid shape', () => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            openFile.directory = basepath + '/' + openFile.directory;
        });

        test(
            `Should open image ${openFile.file}`,
            async () => {
                msgController.closeFile(-1);
                let OpenFileResponse = await msgController.loadFile(openFile);
                expect(OpenFileResponse.success).toEqual(true);
                await Stream(CARTA.RegionHistogramData, 1);
            },
            openFileTimeout
        );

        let regionId: number;
        test(
            `Should create a rectangle`,
            async () => {
                const ack = await setRegionAck(-1, validRegion);
                expect(ack.success).toEqual(true);
                regionId = ack.regionId;
                expect(regionId).toBeGreaterThan(0);
            },
            regionTimeout
        );

        for (const update of invalidUpdates) {
            test(
                `An update with ${update.name} should get a failed SET_REGION_ACK`,
                async () => {
                    const ack = await setRegionAck(regionId, update.region);
                    expect(ack.success).toEqual(false);
                    expect(ack.message).toContain('failed');
                },
                regionTimeout
            );
        }

        test(
            `The region should still accept a valid update`,
            async () => {
                const ack = await setRegionAck(regionId, validUpdate);
                expect(ack.success).toEqual(true);
                expect(ack.regionId).toEqual(regionId);
            },
            regionTimeout
        );

        afterAll(() => msgController.closeConnection());
    });
});
