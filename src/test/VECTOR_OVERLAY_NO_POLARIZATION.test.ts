import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl: string = config.serverURL0;
let testSubdirectory: string = config.path.QA;
let openFileTimeout: number = config.timeout.openFile;
let connectTimeout: number = config.timeout.connection;
let vectorOverlayTimeout: number = config.timeout.vectorOverlay;

interface IVectorOverlayTileDataExt extends CARTA.IVectorOverlayTileData {
    totalAngleImageDataLength?: Number;
    totalIntensityImageDataLength?: Number;
}

interface AssertItem {
    registerViewer: CARTA.IRegisterViewer;
    filelist: CARTA.IFileListRequest;
    addTilesReq: CARTA.IAddRequiredTiles;
    setVectorOverlayParameters: CARTA.ISetVectorOverlayParameters[];
    VectorOverlayTileData: IVectorOverlayTileDataExt[];
}

let assertItem: AssertItem = {
    registerViewer: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },
    filelist: { directory: testSubdirectory },
    addTilesReq: {
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
        tiles: [0],
    },
    setVectorOverlayParameters: [
        {
            compressionQuality: 8,
            compressionType: CARTA.CompressionType.NONE,
            debiasing: false,
            fileId: 0,
            fractional: false,
            imageBounds: { xMin: 0, xMax: 650, yMin: 0, yMax: 800 },
            qError: undefined,
            smoothingFactor: 2,
            stokesAngle: 0,
            stokesIntensity: 0,
            threshold: NaN,
            uError: undefined,
        },
        {
            fileId: 0,
            stokesAngle: -1,
            stokesIntensity: -1,
        },
    ],
    VectorOverlayTileData: [
        {
            progress: 1,
            compressionQuality: 8,
            totalAngleImageDataLength: 36864,
            angleTiles: [
                {
                    height: 144,
                    mip: 2,
                    layer: -1,
                    width: 64,
                    x: 1,
                    y: 1,
                },
            ],
            totalIntensityImageDataLength: 36864,
            intensityTiles: [
                {
                    height: 144,
                    layer: -1,
                    mip: 2,
                    width: 64,
                    x: 1,
                    y: 1,
                },
            ],
        },
    ],
};

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms)).then(() => {});
}

let basepath: string;
// Both components use Stokes I. Each pixel averages a 2x2 block starting at (512, 512).
function checkTile(bytes: Uint8Array) {
    const pixels = new Float32Array(bytes.slice().buffer);
    expect(pixels[0]).toBeCloseTo(0.00402322717, 8);
    expect(pixels[2]).toBeCloseTo(-0.00436376105, 8);
    expect(pixels[16]).toBeCloseTo(-0.00750802422, 8);
    for (const index of [250, 1250, 5000, 7575, 8750]) {
        expect(pixels[index]).toBeNaN();
    }
}

describe.each(imageFormats('M17_SWex'))('VECTOR_OVERLAY_NO_POLARIZATION ($file)', (openFile) => {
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

        describe(`Initialization: open the image`, () => {
            test(
                `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${openFileTimeout} ms`,
                async () => {
                    msgController.closeFile(-1);
                    msgController.closeFile(0);
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    expect(OpenFileResponse.success).toEqual(true);
                    let RegionHistrogramDataResponse = await Stream(CARTA.RegionHistogramData, 1);
                },
                openFileTimeout
            );

            test(
                `return RASTER_TILE_DATA(Stream) and check total length `,
                async () => {
                    msgController.addRequiredTiles(assertItem.addTilesReq);
                    let RasterTileData = await Stream(CARTA.RasterTileData, 3); //RasterTileData * 1 + RasterTileSync * 2
                    expect(RasterTileData[2].tileCount).toEqual(assertItem.addTilesReq.tiles.length);
                },
                openFileTimeout
            );
        });

        describe(`Request Vector Overlay ICD messages with image without polarization (${openFile.file})`, () => {
            let VectorOverlayTileDataArray = [];
            let VectorOverlayTileDataResponse: any;
            test(
                `(Step 1) Request and Response should arrived within ${vectorOverlayTimeout} ms`,
                async () => {
                    msgController.setVectorOverlayParameters(assertItem.setVectorOverlayParameters[0]);
                    let VectorOverlayTileDataPromise = new Promise((resolve) => {
                        msgController.vectorTileStream.subscribe({
                            next: (data) => {
                                VectorOverlayTileDataArray.push(data);
                                if (data.progress === 1) {
                                    resolve(VectorOverlayTileDataArray);
                                }
                            },
                        });
                    });

                    VectorOverlayTileDataResponse = await VectorOverlayTileDataPromise;
                },
                vectorOverlayTimeout
            );

            test(`(Step 2) Verify the Response (the last VECTOR_OVERLAY_TILE_DATA) correctness`, () => {
                let lastVectorOverlayTileDataResponse = VectorOverlayTileDataResponse.slice(-1)[0];
                expect(lastVectorOverlayTileDataResponse.progress).toEqual(
                    assertItem.VectorOverlayTileData[0].progress
                );
                expect(lastVectorOverlayTileDataResponse.compressionQuality).toEqual(
                    assertItem.VectorOverlayTileData[0].compressionQuality
                );

                expect(lastVectorOverlayTileDataResponse.angleTiles[0].height).toEqual(
                    assertItem.VectorOverlayTileData[0].angleTiles[0].height
                );
                expect(lastVectorOverlayTileDataResponse.angleTiles[0].mip).toEqual(
                    assertItem.VectorOverlayTileData[0].angleTiles[0].mip
                );
                expect(lastVectorOverlayTileDataResponse.angleTiles[0].layer).toEqual(
                    assertItem.VectorOverlayTileData[0].angleTiles[0].layer
                );
                expect(lastVectorOverlayTileDataResponse.angleTiles[0].width).toEqual(
                    assertItem.VectorOverlayTileData[0].angleTiles[0].width
                );
                expect(lastVectorOverlayTileDataResponse.angleTiles[0].x).toEqual(
                    assertItem.VectorOverlayTileData[0].angleTiles[0].x
                );
                expect(lastVectorOverlayTileDataResponse.angleTiles[0].imageData.length).toEqual(
                    assertItem.VectorOverlayTileData[0].totalAngleImageDataLength
                );
                checkTile(lastVectorOverlayTileDataResponse.angleTiles[0].imageData);

                expect(lastVectorOverlayTileDataResponse.intensityTiles[0].height).toEqual(
                    assertItem.VectorOverlayTileData[0].intensityTiles[0].height
                );
                expect(lastVectorOverlayTileDataResponse.intensityTiles[0].layer).toEqual(
                    assertItem.VectorOverlayTileData[0].intensityTiles[0].layer
                );
                expect(lastVectorOverlayTileDataResponse.intensityTiles[0].mip).toEqual(
                    assertItem.VectorOverlayTileData[0].intensityTiles[0].mip
                );
                expect(lastVectorOverlayTileDataResponse.intensityTiles[0].width).toEqual(
                    assertItem.VectorOverlayTileData[0].intensityTiles[0].width
                );
                expect(lastVectorOverlayTileDataResponse.intensityTiles[0].x).toEqual(
                    assertItem.VectorOverlayTileData[0].intensityTiles[0].x
                );
                expect(lastVectorOverlayTileDataResponse.intensityTiles[0].imageData.length).toEqual(
                    assertItem.VectorOverlayTileData[0].totalIntensityImageDataLength
                );
                checkTile(lastVectorOverlayTileDataResponse.intensityTiles[0].imageData);
            });

            test(`(Step 3) Clear Vector Overlay ICD`, async () => {
                msgController.setVectorOverlayParameters(assertItem.setVectorOverlayParameters[1]);
                let receiveNumberCurrent = msgController.messageReceiving();
                await new Promise((resolve) => setTimeout(resolve, 500));
                let receiveNumberLatter = msgController.messageReceiving();
                expect(receiveNumberCurrent).toEqual(receiveNumberLatter); //Have received number is equal during 1000 ms
            });
        });

        afterAll(() => msgController.closeConnection());
    });
});
