import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let resumeTimeout = config.timeout.resume;

interface AssertItem {
    precisionDigits: number;
    resumeSession?: CARTA.IResumeSession;
    resumeSessionAck?: CARTA.IResumeSessionAck;
    setImageChannels: CARTA.ISetImageChannels;
}
const template: AssertItem = {
    precisionDigits: 4,
    resumeSession: {
        images: [
            {
                directory: testSubdirectory,
                file: 'M17_SWex.fits',
                fileId: 0,
                hdu: '',
                lelExpr: undefined,
                renderMode: CARTA.RenderMode.RASTER,
                channel: 0,
                stokes: 0,
                contourSettings: {
                    fileId: 0,
                    referenceFileId: 0,
                    imageBounds: { xMin: 0, xMax: 800, yMin: 0, yMax: 800 },
                    levels: [1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 6.5, 7.0],
                    smoothingMode: CARTA.SmoothingMode.GaussianBlur,
                    smoothingFactor: 4,
                    decimationFactor: 4,
                    compressionLevel: 8,
                    contourChunkSize: 100000,
                },
            },
        ],
    },
    resumeSessionAck: {
        success: true,
        message: '',
    },
    setImageChannels: {
        fileId: 0,
        channel: 1,
        stokes: 0,
    },
};

let basepath: string;
describe.each(imageFormats('M17_SWex'))('RESUME_CONTOUR ($file)', (openFile) => {
    const image = { ...template.resumeSession.images[0], ...openFile };
    const assertItem = { ...template, resumeSession: { images: [image] } };
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath and modify the assertItem.resumeSession.image.directory`, async () => {
            msgController.closeFile(-1);
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            assertItem.resumeSession.images[0].directory =
                basepath + '/' + assertItem.resumeSession.images[0].directory;
        });

        test(
            `Resume Image: REGION_HISTOGRAM_DATA & RESUME_SESSION_ACK should arrive within ${resumeTimeout} ms`,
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
                `Resume Images again: REGION_HISTOGRAM_DATA & RESUME_SESSION_ACK should arrive within ${resumeTimeout} ms`,
                async () => {
                    msgController.closeFile(-1);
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

            test(`Receive ${assertItem.resumeSession.images[0].contourSettings.levels.length} set of contour lines and REGION_HISTOGRAM_DATA(channel of 1)`, async () => {
                const contours = Stream(CARTA.ContourImageData, image.contourSettings.levels.length);
                const histogram = Stream(CARTA.RegionHistogramData, 1);
                msgController.setChannels(assertItem.setImageChannels);
                const [ContourImageResponse, regionHistogramDataResponse3] = await Promise.all([contours, histogram]);
                expect(ContourImageResponse.length).toEqual(
                    assertItem.resumeSession.images[0].contourSettings.levels.length
                );
                expect(regionHistogramDataResponse3[0].channel).toEqual(assertItem.setImageChannels.channel);
            });
        });

        afterAll(() => msgController.closeConnection());
    });
});
