import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController, ConnectionStatus } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let connectTimeout = config.timeout.connection;
let readFileTimeout = config.timeout.readFile;
let momentTimeout = config.timeout.moment;

interface AssertItem {
    precisionDigit: number;
    registerViewer: CARTA.IRegisterViewer;
    momentRequest: CARTA.IMomentRequest[];
    setCursor: CARTA.ISetCursor;
}

let assertItem: AssertItem = {
    precisionDigit: 4,
    registerViewer: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },
    momentRequest: [
        {
            fileId: 0,
            regionId: -1,
            axis: CARTA.MomentAxis.SPECTRAL,
            keep: false,
            mask: CARTA.MomentMask.Include,
            moments: [1, 0, 2],
            pixelRange: { min: 0.1, max: 1.0 },
            spectralRange: { min: 73, max: 114 },
            restFreq: 230538000000,
        },
        {
            fileId: 0,
            regionId: -1,
            axis: CARTA.MomentAxis.SPECTRAL,
            keep: false,
            mask: CARTA.MomentMask.Include,
            moments: [0, 1],
            pixelRange: { min: 0.1, max: 1.0 },
            spectralRange: { min: 73, max: 114 },
            restFreq: 230538000000,
        },
    ],
    setCursor: {
        point: { x: 218, y: 218 },
    },
};

let basepath: string;
describe.each(imageFormats('HD163296_CO_2_1'))('MOMENTS_GENERATOR_EXCEPTION ($file)', (openFile) => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath and modify the directory path`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            openFile.directory = basepath + '/' + openFile.directory;
        });

        describe(`Preparation`, () => {
            test(
                `Open image`,
                async () => {
                    msgController.closeFile(-1);
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(openFile.file);
                },
                readFileTimeout
            );
        });

        let momentFileIds: number[];
        for (const request of assertItem.momentRequest) {
            test(
                `Generate ${request.moments.length} moment images and match their histograms to the file acknowledgements`,
                async () => {
                    const histograms = Stream(CARTA.RegionHistogramData, request.moments.length);
                    const progress = Stream(CARTA.MomentProgress, 1);
                    const response = await msgController.requestMoment(request);
                    expect(response.success).toBe(true);
                    expect(response.openFileAcks).toHaveLength(request.moments.length);
                    momentFileIds = response.openFileAcks.map((ack) => {
                        expect(ack.success).toBe(true);
                        return ack.fileId;
                    });
                    expect(new Set(momentFileIds).size).toBe(request.moments.length);
                    expect((await histograms).map((data) => data.fileId).sort()).toEqual([...momentFileIds].sort());
                    expect((await progress)[0].progress).toBeLessThanOrEqual(1);
                },
                momentTimeout
            );
        }

        describe(`Request the second moment image`, () => {
            let SpatialProfileData: any;
            test(`Receive the image data until RasterTileSync.endSync = true`, async () => {
                msgController.addRequiredTiles({
                    fileId: momentFileIds[1],
                    tiles: [0],
                    compressionType: CARTA.CompressionType.ZFP,
                    compressionQuality: 11,
                });
                let RasterTileDataResponse = await Stream(CARTA.RasterTileData, 3);
            });

            test(`Receive SpatialProfileData`, async () => {
                msgController.setCursor(momentFileIds[1], assertItem.setCursor.point.x, assertItem.setCursor.point.y);
                SpatialProfileData = await Stream(CARTA.SpatialProfileData, 1);
            });

            test(`Assert SpatialProfileData[0].value`, () => {
                expect(SpatialProfileData[0].value).toBeCloseTo(1.8132938, assertItem.precisionDigit);
            });

            test(`Assert backend is still alive`, () => {
                let checkConnectionStatus = msgController.checkConnectionStatus();
                expect(checkConnectionStatus).toEqual(ConnectionStatus.ACTIVE);
            });
        });
        afterAll(() => msgController.closeConnection());
    });
});
