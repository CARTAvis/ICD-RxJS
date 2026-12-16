import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertPvCoordinates,
    reopenFits,
    SAVED_IMAGE_FILE_ID,
    SECOND_SAVED_IMAGE_FILE_ID,
} from './ScientificWcsHelpers';
import config from './config.json';
import reference from './fixtures/pv-diagram.json';
import wideReference from './fixtures/wide-pv-diagram.json';
import { assertReferencePixel, readReferenceTile } from './ScientificReferenceHelpers';

let testServerUrl: string = config.serverURL0;
let testSubdirectory: string = config.path.QA;
let connectTimeout: number = config.timeout.connection;
let PVTimeout: number = config.timeout.pvRequest;

interface AssertItem {
    registerViewer: CARTA.IRegisterViewer;
    filelist: CARTA.IFileListRequest;
    openFile: CARTA.IOpenFile;
    addTilesReq: CARTA.IAddRequiredTiles[];
    setCursor: CARTA.ISetCursor[];
    setSpatialReq: CARTA.ISetSpatialRequirements[];
    setRegion: CARTA.ISetRegion[];
    setPVRequest: CARTA.IPvRequest;
    imageDataIndex: number[];
    imageData1: number[];
    imageDataSequence1: number[];
    imageData2: number[];
    imageDataSequence2: number[];
}

let assertItem: AssertItem = {
    registerViewer: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },
    filelist: { directory: testSubdirectory },
    openFile: {
        directory: testSubdirectory,
        file: 'HD163296_CO_2_1.fits',
        hdu: '0',
        fileId: 0,
        renderMode: CARTA.RenderMode.RASTER,
    },
    addTilesReq: [
        {
            fileId: 0,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [0],
        },
        {
            fileId: 1,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [16777216, 16777217],
        },
    ],
    setCursor: [
        {
            fileId: 0,
            point: { x: 1, y: 1 },
        },
        {
            fileId: 1,
            point: { x: 175, y: 125 },
        },
    ],
    setSpatialReq: [
        {
            fileId: 0,
            regionId: 0,
            spatialProfiles: [
                { coordinate: 'x', mip: 1 },
                { coordinate: 'y', mip: 1 },
            ],
        },
        {
            fileId: 1,
            regionId: 0,
            spatialProfiles: [
                { coordinate: 'x', mip: 1 },
                { coordinate: 'y', mip: 1 },
            ],
        },
    ],
    setRegion: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.LINE,
                controlPoints: [
                    { x: 79, y: 77 },
                    { x: 362, y: 360 },
                ],
                rotation: 135,
            },
        },
    ],
    setPVRequest: {
        fileId: 0,
        regionId: 1,
        width: 3,
    },
    imageDataIndex: [0, 2500, 5000, 7500, 10000, 15000, 20000, 25000],
    imageData1: [241, 125, 53, 100, 216, 50, 129, 121],
    imageDataSequence1: [83, 243, 72, 117, 76, 88, 203, 166, 92, 176, 89],
    imageData2: [241, 165, 145, 83, 25, 175, 7, 188],
    imageDataSequence2: [105, 233, 60, 28, 2, 164, 208, 104, 130, 43, 234],
};

let basepath: string;
describe('PV_GENERATOR_FITS:Testing PV generator with fits file.', () => {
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

        describe(`Preparation`, () => {
            test(`(step 1): Open image`, async () => {
                msgController.closeFile(-1);
                let OpenFileResponse = await msgController.loadFile(assertItem.openFile);
                let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                expect(OpenFileResponse.success).toBe(true);
                expect(OpenFileResponse.fileInfo.name).toEqual(assertItem.openFile.file);
            });

            test(`(step 2): set cursor and add required tiles`, async () => {
                msgController.setCursor(
                    assertItem.setCursor[0].fileId,
                    assertItem.setCursor[0].point.x,
                    assertItem.setCursor[0].point.y
                );
                let SpatialProfileDataResponse1 = await Stream(CARTA.SpatialProfileData, 1);

                msgController.addRequiredTiles(assertItem.addTilesReq[0]);
                let RasterTileDataResponse = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq[0].tiles.length + 2
                );
            });

            test(`(step 3): set SET_SPATIAL_REQUIREMENTS`, async () => {
                msgController.setSpatialRequirements(assertItem.setSpatialReq[0]);
                let SpatialProfileDataResponse = await Stream(CARTA.SpatialProfileData, 1);
            });

            test(`(Step 4): set SET_REGION`, async () => {
                let setRegionAckResponse = await msgController.setRegion(
                    assertItem.setRegion[0].fileId,
                    assertItem.setRegion[0].regionId,
                    assertItem.setRegion[0].regionInfo
                );
                expect(setRegionAckResponse.regionId).toEqual(1);
                expect(setRegionAckResponse.success).toEqual(true);
            });

            let regionHistogramData = [];
            test(
                `(Step 5): PV Request`,
                async () => {
                    let regionHistogramDataPromise = new Promise((resolve) => {
                        msgController.histogramStream.subscribe({
                            next: (data) => {
                                regionHistogramData.push(data);
                                resolve(regionHistogramData);
                            },
                        });
                    });
                    let PVresponse = await msgController.requestPV(assertItem.setPVRequest);
                    let regionHistogramDataResponse = await regionHistogramDataPromise;
                    expect(PVresponse.success).toBe(true);
                    expect(regionHistogramDataResponse.length).toBe(1);
                },
                PVTimeout
            );

            test(`(Step 6 & 7): request 2 tiles after PV response`, async () => {
                msgController.setCursor(
                    assertItem.setCursor[1].fileId,
                    assertItem.setCursor[1].point.x,
                    assertItem.setCursor[1].point.y
                );
                let SpatialProfileDataResponse2 = await Stream(CARTA.SpatialProfileData, 1);

                msgController.addRequiredTiles(assertItem.addTilesReq[1]);
                let RasterTileDataResponse2 = await Stream(
                    CARTA.RasterTileData,
                    assertItem.addTilesReq[1].tiles.length + 2
                );
                let Tile1 = RasterTileDataResponse2[1];
                let Tile2 = RasterTileDataResponse2[2];

                if (Tile1.tiles[0].width === 145) {
                    expect(Tile1.tiles[0].layer).toEqual(1);
                    expect(Tile1.tiles[0].width).toEqual(145);
                    expect(Tile1.tiles[0].x).toEqual(1);
                    for (let i = 0; i < assertItem.imageData1.length; i++) {
                        expect(Tile1.tiles[0].imageData[assertItem.imageDataIndex[i]]).toEqual(
                            assertItem.imageData1[i]
                        );
                    }
                    for (let i = 0; i <= 10; i++) {
                        expect(Tile1.tiles[0].imageData[i + 18800]).toEqual(assertItem.imageDataSequence1[i]);
                    }

                    expect(Tile2.tiles[0].layer).toEqual(1);
                    expect(Tile2.tiles[0].width).toEqual(256);
                    expect(Tile2.tiles[0].height).toEqual(250);
                    for (let i = 0; i < assertItem.imageData2.length; i++) {
                        expect(Tile2.tiles[0].imageData[assertItem.imageDataIndex[i]]).toEqual(
                            assertItem.imageData2[i]
                        );
                    }
                    for (let i = 0; i <= 10; i++) {
                        expect(Tile2.tiles[0].imageData[i + 35500]).toEqual(assertItem.imageDataSequence2[i]);
                    }
                } else if (Tile1.tiles[0].width === 256) {
                    expect(Tile2.tiles[0].layer).toEqual(1);
                    expect(Tile2.tiles[0].width).toEqual(145);
                    expect(Tile2.tiles[0].x).toEqual(1);
                    for (let i = 0; i < assertItem.imageData2.length; i++) {
                        expect(Tile2.tiles[0].imageData[assertItem.imageDataIndex[i]]).toEqual(
                            assertItem.imageData1[i]
                        );
                    }
                    for (let i = 0; i <= 10; i++) {
                        expect(Tile2.tiles[0].imageData[i + 18800]).toEqual(assertItem.imageDataSequence1[i]);
                    }

                    expect(Tile1.tiles[0].layer).toEqual(1);
                    expect(Tile1.tiles[0].width).toEqual(256);
                    expect(Tile1.tiles[0].height).toEqual(250);
                    for (let i = 0; i < assertItem.imageData1.length; i++) {
                        expect(Tile1.tiles[0].imageData[assertItem.imageDataIndex[i]]).toEqual(
                            assertItem.imageData2[i]
                        );
                    }
                    for (let i = 0; i <= 10; i++) {
                        expect(Tile1.tiles[0].imageData[i + 35500]).toEqual(assertItem.imageDataSequence2[i]);
                    }
                }
            });
        });

        test(
            'Horizontal PV diagram agrees with the FITS reference',
            async () => {
                const fileId = assertItem.openFile.fileId;
                const region = await msgController.setRegion(fileId, -1, {
                    regionType: CARTA.RegionType.LINE,
                    controlPoints: reference.points,
                });
                expect(region.success).toBe(true);
                const response = await msgController.requestPV({
                    fileId,
                    regionId: region.regionId,
                    width: reference.width,
                    spectralRange: reference.spectralRange,
                });
                expect(response.success).toBe(true);
                const { width, height, values } = await readReferenceTile(msgController, response.openFileAck.fileId);
                expect(height).toEqual(reference.rows.length);
                expect(width).toEqual(reference.rows[0].length);
                assertPvCoordinates(response.openFileAck, reference.coordinates, false);
                const saved = await reopenFits(response.openFileAck, 'pv-diagram', SAVED_IMAGE_FILE_ID);
                assertPvCoordinates(saved, reference.coordinates, false);
                for (const [y, row] of reference.rows.entries()) {
                    for (const [x, expected] of row.entries()) {
                        assertReferencePixel(values[y * width + x], expected, `PV pixel at (${x}, ${y})`);
                    }
                }
            },
            PVTimeout
        );

        test(
            'Wide diagonal PV cut averages each aperture with the output axes reversed',
            async () => {
                const fileId = assertItem.openFile.fileId;
                const region = await msgController.setRegion(fileId, -1, {
                    regionType: CARTA.RegionType.LINE,
                    controlPoints: wideReference.points,
                });
                expect(region.success).toBe(true);
                const response = await msgController.requestPV({
                    fileId,
                    regionId: region.regionId,
                    width: wideReference.width,
                    spectralRange: wideReference.spectralRange,
                    reverse: true,
                });
                expect(response.success).toBe(true);
                const { width, height, values } = await readReferenceTile(msgController, response.openFileAck.fileId);
                expect(height).toEqual(wideReference.rows.length);
                expect(width).toEqual(wideReference.rows[0].length);
                assertPvCoordinates(response.openFileAck, wideReference.coordinates, true);
                const saved = await reopenFits(response.openFileAck, 'wide-pv-diagram', SECOND_SAVED_IMAGE_FILE_ID);
                assertPvCoordinates(saved, wideReference.coordinates, true);
                wideReference.rows.forEach((row, y) =>
                    row.forEach((expected, x) =>
                        assertReferencePixel(values[y * width + x], expected, `Wide PV at channel ${x}, offset ${y}`)
                    )
                );
            },
            PVTimeout
        );

        test(
            'Wide diagonal PV cut of width 5 returns the expected shape and reversed coordinates',
            async () => {
                const fileId = assertItem.openFile.fileId;
                const region = await msgController.setRegion(fileId, -1, {
                    regionType: CARTA.RegionType.LINE,
                    controlPoints: wideReference.points,
                });
                expect(region.success).toBe(true);
                const response = await msgController.requestPV({
                    fileId,
                    regionId: region.regionId,
                    width: wideReference.width5.width,
                    spectralRange: wideReference.spectralRange,
                    reverse: true,
                });
                expect(response.success).toBe(true);
                const { width, height } = await readReferenceTile(msgController, response.openFileAck.fileId);
                expect(height).toEqual(wideReference.width5.rows.length);
                expect(width).toEqual(wideReference.width5.rows[0].length);
                assertPvCoordinates(response.openFileAck, wideReference.coordinates, true);
            },
            PVTimeout
        );

        // CARTAvis/carta-backend#1750: diagonal apertures orient line_width along the cut rather than across it.
        test.skip(
            'Wide diagonal PV cut of width 5 averages across the cut (CARTAvis/carta-backend#1750)',
            async () => {
                const fileId = assertItem.openFile.fileId;
                const region = await msgController.setRegion(fileId, -1, {
                    regionType: CARTA.RegionType.LINE,
                    controlPoints: wideReference.points,
                });
                expect(region.success).toBe(true);
                const response = await msgController.requestPV({
                    fileId,
                    regionId: region.regionId,
                    width: wideReference.width5.width,
                    spectralRange: wideReference.spectralRange,
                    reverse: true,
                });
                expect(response.success).toBe(true);
                const { width, values } = await readReferenceTile(msgController, response.openFileAck.fileId);
                wideReference.width5.rows.forEach((row, y) =>
                    row.forEach((expected, x) =>
                        assertReferencePixel(values[y * width + x], expected, `Wide PV (width 5) at (${x}, ${y})`)
                    )
                );
            },
            PVTimeout
        );

        afterAll(() => msgController.closeConnection());
    });
});
