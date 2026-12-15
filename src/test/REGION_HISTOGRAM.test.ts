import reference from './fixtures/region-profiles.json';
import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl = config.serverURL0;
let connectTimeout = config.timeout.connection;
let openFileTimeout: number = config.timeout.openFile;
let readFileTimeout: number = config.timeout.readFile;
let regionTimeout = config.timeout.region;

interface AssertItem {
    openFile: CARTA.IOpenFile[];
    setCursor: CARTA.ISetCursor;
    addTilesRequire: CARTA.IAddRequiredTiles;
}

const assertItem: AssertItem = {
    openFile: imageFormats('M17_SWex'),
    setCursor: {
        fileId: 0,
        point: { x: 1.0, y: 1.0 },
    },
    addTilesRequire: {
        tiles: [0],
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
    },
};

let basepath: string;
describe('REGION_HISTOGRAM test: Comparing region histograms with NumPy references', () => {
    assertItem.openFile.forEach((openFile) => {
        const msgController = MessageController.Instance;
        describe(`Register a session for ${openFile.file}`, () => {
            beforeAll(async () => {
                await msgController.connect(testServerUrl);
            }, connectTimeout);

            checkConnection();
            test(`Get basepath and modify the directory path`, async () => {
                msgController.closeFile(-1);
                let fileListResponse = await msgController.getFileList('$BASE', 0);
                basepath = fileListResponse.directory;
                openFile.directory = basepath + '/' + openFile.directory;
            });

            let regionHistogramData = [];
            test(
                `Open file of "${openFile.file}" and Check OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${openFileTimeout} ms | `,
                async () => {
                    let regionHistogramDataPromise = new Promise((resolve) => {
                        msgController.histogramStream.subscribe({
                            next: (data) => {
                                regionHistogramData.push(data);
                                resolve(regionHistogramData);
                            },
                        });
                    });
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    let RegionHistogramData = await regionHistogramDataPromise;

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(openFile.file);
                },
                openFileTimeout
            );

            test(
                `Return RASTER_TILE_DATA(Stream) and check total length | `,
                async () => {
                    msgController.addRequiredTiles(assertItem.addTilesRequire);
                    let RasterTileDataResponse = await Stream(
                        CARTA.RasterTileData,
                        assertItem.addTilesRequire.tiles.length + 2
                    );

                    msgController.setCursor(
                        assertItem.setCursor.fileId,
                        assertItem.setCursor.point.x,
                        assertItem.setCursor.point.y
                    );
                    let SpatialProfileDataResponse1 = await Stream(CARTA.SpatialProfileData, 1);

                    expect(RasterTileDataResponse.length).toEqual(3); //RasterTileSync: start & end + 1 Tile returned
                },
                readFileTimeout
            );

            reference.histograms.forEach(({ kind, controlPoints, rotation, config, expected }, index) => {
                const regionId = index + 1;
                describe(`${kind} region #${regionId}, rotation ${rotation}`, () => {
                    test(
                        'Creates the requested region',
                        async () => {
                            const ack = await msgController.setRegion(openFile.fileId, -1, {
                                regionType: CARTA.RegionType[kind as keyof typeof CARTA.RegionType],
                                controlPoints,
                                rotation,
                            });
                            expect(ack.success).toBe(true);
                            expect(ack.regionId).toBe(regionId);
                        },
                        regionTimeout
                    );

                    test(
                        'Checks every bin and the statistics of the finite pixels',
                        async () => {
                            const response = Stream(CARTA.RegionHistogramData, 1);
                            msgController.setHistogramRequirements({
                                fileId: openFile.fileId,
                                regionId,
                                histograms: [config],
                            });
                            const [data] = await response;
                            expect(data).toMatchObject({
                                fileId: openFile.fileId,
                                regionId,
                                channel: 0,
                                stokes: 0,
                                progress: 1,
                            });
                            const histogram = data.histograms;
                            expect(histogram.numBins).toEqual(expected.bins.length);
                            expect(histogram.bins).toEqual(expected.bins);
                            expect(histogram.binWidth).toEqual(expected.binWidth);
                            expect(histogram.firstBinCenter).toEqual(expected.firstBinCenter);
                            for (const key of ['mean', 'stdDev'] as const) {
                                if (expected[key] === null) {
                                    expect(histogram[key]).toBeNaN();
                                } else {
                                    expect(histogram[key]).toBeCloseTo(expected[key], 12);
                                }
                            }
                        },
                        regionTimeout
                    );
                });
            });

            afterAll(() => msgController.closeConnection());
        });
    });
});
