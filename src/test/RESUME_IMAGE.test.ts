import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let resumeTimeout = config.timeout.resume;
let renderTimeout = config.timeout.renderImages;

interface AssertItem {
    precisionDigits: number;
    resumeSession?: CARTA.IResumeSession;
    resumeSessionAck?: CARTA.IResumeSessionAck;
    addRequiredTiles?: CARTA.IAddRequiredTiles[];
}
let assertItem: AssertItem = {
    precisionDigits: 4,
    resumeSession: {
        images: [
            {
                directory: testSubdirectory,
                file: 'M17_SWex.fits',
                fileId: 0,
                hdu: '',
                renderMode: CARTA.RenderMode.RASTER,
                channel: 0,
                stokes: 0,
            },
            {
                directory: testSubdirectory,
                file: 'M17_SWex.image',
                fileId: 1,
                hdu: '',
                renderMode: CARTA.RenderMode.RASTER,
                channel: 0,
                stokes: 0,
            },
            {
                directory: testSubdirectory,
                file: 'M17_SWex.hdf5',
                fileId: 2,
                hdu: '',
                renderMode: CARTA.RenderMode.RASTER,
                channel: 0,
                stokes: 0,
            },
        ],
    },
    resumeSessionAck: {
        success: true,
        message: '',
    },
    addRequiredTiles: [
        {
            fileId: 0,
            tiles: [0],
            compressionType: CARTA.CompressionType.ZFP,
            compressionQuality: 11,
        },
        {
            fileId: 1,
            tiles: [0],
            compressionType: CARTA.CompressionType.ZFP,
            compressionQuality: 11,
        },
        {
            fileId: 2,
            tiles: [0],
            compressionType: CARTA.CompressionType.ZFP,
            compressionQuality: 11,
        },
    ],
};

let basepath: string;
describe('RESUME IMAGE: Test to resume images', () => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath and modify the assertItem.resumeSession.image.directory`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            for (let i = 0; i < assertItem.resumeSession.images.length; i++) {
                assertItem.resumeSession.images[i].directory =
                    basepath + '/' + assertItem.resumeSession.images[i].directory;
            }
        });

        test(
            `Resume Image: 3 REGION_HISTOGRAM_DATA & RESUME_SESSION_ACK should arrive within ${resumeTimeout} ms`,
            async () => {
                const histogram = Stream(CARTA.RegionHistogramData, assertItem.resumeSession.images.length);
                const ResumeAck = await msgController.resumeSession(assertItem.resumeSession);
                expect(ResumeAck.success).toBe(assertItem.resumeSessionAck.success);
                expect((await histogram).map((data) => data.fileId).sort()).toEqual(
                    assertItem.resumeSession.images.map((image) => image.fileId)
                );
                if (ResumeAck.message) {
                    console.log(`RESUME_SESSION_ACK error message: 
                        ${ResumeAck.message}`);
                }
            },
            resumeTimeout
        );

        describe(`Register another session`, () => {
            test(
                `Resume Images again: 3 REGION_HISTOGRAM_DATA & RESUME_SESSION_ACK should arrive within ${resumeTimeout} ms`,
                async () => {
                    await msgController.connect(testServerUrl);
                    const histogram = Stream(CARTA.RegionHistogramData, assertItem.resumeSession.images.length);
                    const ResumeAck = await msgController.resumeSession(assertItem.resumeSession);
                    expect(ResumeAck.success).toBe(assertItem.resumeSessionAck.success);
                    expect((await histogram).map((data) => data.fileId).sort()).toEqual(
                        assertItem.resumeSession.images.map((image) => image.fileId)
                    );
                },
                resumeTimeout
            );

            assertItem.resumeSession.images.map((image, index) => {
                test(
                    `Try to render file ID ${image.fileId}`,
                    async () => {
                        msgController.addRequiredTiles(assertItem.addRequiredTiles[index]);
                        let RasterTileDataResponse = await Stream(
                            CARTA.RasterTileData,
                            assertItem.addRequiredTiles[index].tiles.length + 2
                        );
                        expect(RasterTileDataResponse[1].fileId).toBe(image.fileId);
                    },
                    renderTimeout
                );
            });
        });

        afterAll(() => msgController.closeConnection());
    });
});
