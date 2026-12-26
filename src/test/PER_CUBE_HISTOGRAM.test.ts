import { CARTA } from 'carta-protobuf';
import { firstValueFrom, ReplaySubject } from 'rxjs';
import { filter } from 'rxjs/operators';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';
import reference from './fixtures/supermosaic-cube-histogram.json';

const expectedHistogram = reference.histogram;

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;
let readFileTimeout = config.timeout.readFile;
let cubeHistogramTimeout = config.timeout.cubeHistogram;

interface AssertItem {
    openFile: CARTA.IOpenFile;
    addTilesReq: CARTA.IAddRequiredTiles;
    setCursor: CARTA.ISetCursor;
    setHistogramRequirements: CARTA.ISetHistogramRequirements;
    regionHistogramData: Pick<CARTA.IRegionHistogramData, 'regionId' | 'channel'>;
    precisionDigits: number;
}
let assertItem: AssertItem = {
    openFile: {
        directory: testSubdirectory,
        file: reference.source.file,
        fileId: 0,
        hdu: String(reference.source.hdu),
        renderMode: CARTA.RenderMode.RASTER,
    },
    addTilesReq: {
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
        tiles: [0],
    },
    setCursor: {
        fileId: 0,
        point: { x: 1, y: 1 },
    },
    setHistogramRequirements: {
        fileId: 0,
        regionId: -2,
        histograms: [
            {
                bounds: { min: 0, max: 0 },
                channel: -2,
                numBins: -1,
                fixedBounds: false,
                fixedNumBins: false,
            },
        ],
    },
    regionHistogramData: {
        regionId: -2,
        channel: -2,
    },
    precisionDigits: 4,
};

let basepath: string;
describe('PER_CUBE_HISTOGRAM: Testing calculations of the per-cube histogram', () => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath and modify the directory path`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            assertItem.openFile.directory = basepath + '/' + assertItem.openFile.directory;
        });

        test(
            `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${openFileTimeout} ms | `,
            async () => {
                msgController.closeFile(-1);
                let OpenFileResponse = await msgController.loadFile(assertItem.openFile);
                let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                expect(OpenFileResponse.success).toBe(true);
                expect(OpenFileResponse.fileInfo.name).toEqual(assertItem.openFile.file);
            },
            openFileTimeout
        );

        test(
            `return RASTER_TILE_DATA(Stream) and check total length | `,
            async () => {
                msgController.addRequiredTiles(assertItem.addTilesReq);
                let RasterTileDataResponse = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq.tiles.length + 2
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

        // The first histogram of the cube can already be the complete one, so all of them stay here.
        const cube = new ReplaySubject<CARTA.RegionHistogramData>();
        let ReceiveProgress: number;
        let RegionHistogramData: CARTA.RegionHistogramData;
        describe(`Set histogram requirements:`, () => {
            test(`(Step1) "${assertItem.openFile.file}" REGION_HISTOGRAM_DATA should arrive completely within 3000 ms:`, async () => {
                msgController.histogramStream
                    .pipe(filter((data) => data.regionId === assertItem.regionHistogramData.regionId))
                    .subscribe(cube);
                msgController.setHistogramRequirements(assertItem.setHistogramRequirements);
                RegionHistogramData = await firstValueFrom(cube);
            }, 3000);

            test(`(Step2) REGION_HISTOGRAM_DATA.progress > 0 and REGION_HISTOGRAM_DATA.region_id = ${assertItem.regionHistogramData.regionId}`, () => {
                expect(RegionHistogramData.progress).toBeGreaterThan(0);
                expect(RegionHistogramData.regionId).toEqual(assertItem.regionHistogramData.regionId);
            });

            test(
                '(Step3 & Step4) Assert and check REGION_HISTOGRAM_DATA as the progress be just greater than 0.5',
                async () => {
                    RegionHistogramData = await firstValueFrom(cube.pipe(filter((data) => data.progress > 0.5)));
                    ReceiveProgress = RegionHistogramData.progress;
                    expect(ReceiveProgress).toBeGreaterThanOrEqual(0.5);
                    expect(RegionHistogramData.histograms.binWidth).toBeCloseTo(
                        expectedHistogram.binWidth,
                        assertItem.precisionDigits
                    );
                    expect(RegionHistogramData.histograms.bins.length).toEqual(expectedHistogram.numBins);
                    expect(RegionHistogramData.channel).toEqual(assertItem.regionHistogramData.channel);
                    expect(RegionHistogramData.histograms.firstBinCenter).toBeCloseTo(
                        expectedHistogram.firstBinCenter,
                        assertItem.precisionDigits
                    );
                    expect(RegionHistogramData.histograms.numBins).toEqual(expectedHistogram.numBins);
                    expect(RegionHistogramData.regionId).toEqual(assertItem.regionHistogramData.regionId);
                },
                cubeHistogramTimeout
            );

            test(
                '(Step5) Assert and check REGION_HISTOGRAM_DATA as the progress be just greater than 1',
                async () => {
                    RegionHistogramData = await firstValueFrom(cube.pipe(filter((data) => data.progress === 1)));
                    ReceiveProgress = RegionHistogramData.progress;
                    expect(ReceiveProgress).toEqual(1);
                    expect(RegionHistogramData.histograms.binWidth).toBeCloseTo(
                        expectedHistogram.binWidth,
                        assertItem.precisionDigits
                    );
                    expect(RegionHistogramData.histograms.bins.length).toEqual(expectedHistogram.numBins);
                    expect(Array.from(RegionHistogramData.histograms.bins)).toEqual(expectedHistogram.bins);
                    expect(RegionHistogramData.channel).toEqual(assertItem.regionHistogramData.channel);
                    expect(RegionHistogramData.histograms.firstBinCenter).toBeCloseTo(
                        expectedHistogram.firstBinCenter,
                        assertItem.precisionDigits
                    );
                    expect(RegionHistogramData.histograms.numBins).toEqual(expectedHistogram.numBins);
                    expect(RegionHistogramData.histograms.mean).toBeCloseTo(
                        expectedHistogram.mean,
                        assertItem.precisionDigits
                    );
                    expect(RegionHistogramData.histograms.stdDev).toBeCloseTo(
                        expectedHistogram.stdDev,
                        assertItem.precisionDigits
                    );
                    expect(RegionHistogramData.regionId).toEqual(assertItem.regionHistogramData.regionId);
                },
                cubeHistogramTimeout
            );
        });

        afterAll(() => msgController.closeConnection());
    });
});
