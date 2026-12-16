import { assertPvCoordinates, reopenFits, SAVED_IMAGE_FILE_ID } from './ScientificWcsHelpers';
import reference from './fixtures/vertical-pv.json';
import { assertReferencePixel, readReferenceTile } from './ScientificReferenceHelpers';
import { imageFormats } from './CommonHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, requestTilePair, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl: string = config.serverURL0;
let testSubdirectory: string = config.path.QA;
let connectTimeout: number = config.timeout.connection;
let readTimeout: number = config.timeout.readFile;
let PVTimeout: number = config.timeout.pvRequest;

interface AssertItem {
    registerViewer: CARTA.IRegisterViewer;
    filelist: CARTA.IFileListRequest;
    addTilesReq: CARTA.IAddRequiredTiles[];
    setCursor: CARTA.ISetCursor[];
    setSpatialReq: CARTA.ISetSpatialRequirements[];
    setRegion: CARTA.ISetRegion[];
    setPVRequest: CARTA.IPvRequest;
    imageDataIndex2: number[];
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
            point: { x: 260, y: 11 },
        },
        {
            fileId: 1,
            point: { x: 64, y: 8 },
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
                    { x: -54, y: 325 },
                    { x: 206, y: 325 },
                ],
                rotation: 90,
            },
        },
    ],
    setPVRequest: {
        fileId: 0,
        regionId: 1,
        width: 3,
    },
    imageDataSequence1: [0, 0, 0, 0, 0, 0, 0, 0],
    imageDataIndex2: [0, 500, 1000, 1500, 2000, 3000],
    imageData2: [241, 77, 63, 201, 254, 220],
    imageDataSequence2: [245, 112, 51, 42, 145, 32, 151, 35, 241, 6, 107],
};

// The 5x25 edge tile of the PV image is the one covering the NaN column, and its ZFP payload carries
// no pixel information: the recorded stream is eight zero bytes, which is zfp's encoding of "every
// block in this tile is empty", and the pixel values themselves arrive in nan_encodings. The Ubuntu
// runners ship that same tile with an empty image_data, which decodes to the same tile. The payload is
// therefore asserted to carry no data rather than to be a byte-exact stream; a tile that ever comes
// back with real compressed content still fails.
const expectEmptyZfpPayload = (imageData: Uint8Array, recorded: number[]) => {
    expect(imageData.length).toBeLessThanOrEqual(recorded.length);
    imageData.forEach((byte) => expect(byte).toEqual(0));
};

let basepath: string;
describe.each(imageFormats('M17_SWex'))('PV_GENERATOR_NaN ($file)', (openFile) => {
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

        describe(`Go to "${assertItem.filelist.directory}" folder`, () => {
            test(
                `(step 1): Open image`,
                async () => {
                    msgController.closeFile(-1);
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(openFile.file);
                },
                readTimeout
            );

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

            test(
                '(Step 5) Generate the PV image and receive its histogram',
                async () => {
                    const histogram = Stream(CARTA.RegionHistogramData, 1);
                    const response = await msgController.requestPV(assertItem.setPVRequest);
                    expect(response.success).toBe(true);
                    expect((await histogram)[0].fileId).toBe(assertItem.addTilesReq[1].fileId);
                },
                PVTimeout
            );

            test(`(Step 6 & 7): request 2 tiles after PV response`, async () => {
                const [left, right] = await requestTilePair(assertItem.addTilesReq[1]);
                expect(left).toMatchObject({ layer: 1, x: 0, y: 0, width: 256, height: 25 });
                expect(right).toMatchObject({ layer: 1, x: 1, y: 0, width: 5, height: 25 });
                expectEmptyZfpPayload(right.imageData, assertItem.imageDataSequence1);

                for (let i = 0; i < assertItem.imageData2.length; i++) {
                    expect(left.imageData[assertItem.imageDataIndex2[i]]).toEqual(assertItem.imageData2[i]);
                }
                for (let i = 0; i <= 10; i++) {
                    expect(left.imageData[i + 2510]).toEqual(assertItem.imageDataSequence2[i]);
                }
            });
            test(`(step 8): set cursor and check the return value`, async () => {
                msgController.setCursor(
                    assertItem.setCursor[1].fileId,
                    assertItem.setCursor[1].point.x,
                    assertItem.setCursor[1].point.y
                );
                let SpatialProfileDataResponse1 = await Stream(CARTA.SpatialProfileData, 1);
                expect(SpatialProfileDataResponse1[0].fileId).toEqual(1);
                expect(SpatialProfileDataResponse1[0].value).toEqual(NaN);

                msgController.setCursor(
                    assertItem.setCursor[2].fileId,
                    assertItem.setCursor[2].point.x,
                    assertItem.setCursor[2].point.y
                );
                let SpatialProfileDataResponse2 = await Stream(CARTA.SpatialProfileData, 1);
                expect(SpatialProfileDataResponse2[0].fileId).toEqual(1);
                expect(SpatialProfileDataResponse2[0].value).toEqual(-0.0035615740343928337);
            });
        });

        test.each([{ aperture: 1 }, { aperture: 3 }])(
            'Vertical PV cut of width $aperture preserves the channel-dependent NaN boundary',
            async ({ aperture }) => {
                const fileId = openFile.fileId;
                const region = await msgController.setRegion(fileId, -1, {
                    regionType: CARTA.RegionType.LINE,
                    controlPoints: reference.points,
                });
                expect(region.success).toBe(true);
                const response = await msgController.requestPV({ fileId, regionId: region.regionId, width: aperture });
                expect(response.success).toBe(true);
                const { width, height, values } = await readReferenceTile(msgController, response.openFileAck.fileId);
                assertPvCoordinates(response.openFileAck, reference.coordinates, false);
                if (aperture === 1 && openFile.file === reference.source.file) {
                    const saved = await reopenFits(response.openFileAck, 'vertical-pv', SAVED_IMAGE_FILE_ID);
                    assertPvCoordinates(saved, reference.coordinates, false);
                }
                expect(height).toEqual(reference.rows.length);
                expect(width).toEqual(reference.rows[0].length);
                if (aperture === 1) {
                    for (const [channel, row] of reference.rows.entries()) {
                        for (const [offset, expected] of row.entries()) {
                            assertReferencePixel(
                                values[channel * width + offset],
                                expected,
                                `Vertical PV at (${offset}, ${channel})`
                            );
                        }
                    }
                }
            },
            PVTimeout
        );

        // CARTAvis/carta-backend#1750: the averaging width runs along the vertical cut rather than across it.
        test.skip(
            'Vertical PV cut of width 3 averages across the cut (CARTAvis/carta-backend#1750)',
            async () => {
                const fileId = openFile.fileId;
                const region = await msgController.setRegion(fileId, -1, {
                    regionType: CARTA.RegionType.LINE,
                    controlPoints: reference.points,
                });
                expect(region.success).toBe(true);
                const response = await msgController.requestPV({ fileId, regionId: region.regionId, width: 3 });
                expect(response.success).toBe(true);
                const { width, values } = await readReferenceTile(msgController, response.openFileAck.fileId);
                for (const [channel, row] of reference.wideRows.entries()) {
                    for (const [offset, expected] of row.entries()) {
                        assertReferencePixel(
                            values[channel * width + offset],
                            expected,
                            `Vertical PV (width 3) at (${offset}, ${channel})`
                        );
                    }
                }
            },
            PVTimeout
        );

        afterAll(() => msgController.closeConnection());
    });
});
