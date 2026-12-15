import { assertMomentCoordinates, reopenFits, SAVED_IMAGE_FILE_ID } from './ScientificWcsHelpers';
import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';
import reference from './fixtures/moment-maps.json';
import smallMap from './fixtures/small-moment-map.json';
import { assertDispersionVariance, assertReferencePixel, readReferenceTile } from './ScientificReferenceHelpers';
import { execSync } from 'child_process';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { spectralProfileValues } from './CursorHelpers';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let readFileTimeout = config.timeout.readFile;
let regionTimeout = config.timeout.region;
let momentTimeout = config.timeout.moment;
const setFileId = 200;
interface AssertItem {
    precisionDigit: number;
    registerViewer: CARTA.IRegisterViewer;
    openFile: CARTA.IOpenFile;
    setRegion: CARTA.ISetRegion;
    setSpectralRequirements: CARTA.ISetSpectralRequirements;
    momentRequest: CARTA.IMomentRequest;
    imageDataLength: number[];
    imageDataLength_ubuntu: number[];
    nanEncodingsLength: number[];
}

let assertItem: AssertItem = {
    precisionDigit: 4,
    registerViewer: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },
    openFile: {
        directory: testSubdirectory,
        file: reference.source.file,
        hdu: '',
        fileId: setFileId,
        renderMode: CARTA.RenderMode.RASTER,
    },
    setRegion: {
        fileId: setFileId,
        regionId: -1,
        regionInfo: {
            regionType: CARTA.RegionType.RECTANGLE,
            controlPoints: [reference.center, reference.size],
            rotation: 0,
        },
    },
    setSpectralRequirements: {
        fileId: setFileId,
        regionId: 1,
        spectralProfiles: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.Sum] }],
    },
    momentRequest: {
        fileId: setFileId,
        regionId: 1,
        axis: CARTA.MomentAxis.SPECTRAL,
        mask: CARTA.MomentMask.Include,
        moments: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        pixelRange: reference.pixelRange,
        spectralRange: reference.spectralRange,
        restFreq: reference.restFrequency,
    },
    imageDataLength: [72560, 72480, 59320, 67560, 74128, 32720, 68424, 72080, 70576, 67496, 32752, 76904, 61848],
    imageDataLength_ubuntu: [72553, 72476, 59320, 67554, 74127, 32719, 68420, 72076, 70573, 67495, 32746, 76902, 61846],
    nanEncodingsLength: [1424, 1424, 1424, 1424, 1424, 1424, 1448, 1424, 1424, 1424, 1424, 1424, 1424],
};
const momentName = [
    'average',
    'integrated',
    'weighted_coord',
    'weighted_dispersion_coord',
    'median',
    'median_coord',
    'standard_deviation',
    'rms',
    'abs_mean_dev',
    'maximum',
    'maximum_coord',
    'minimum',
    'minimum_coord',
];
const imageData5000 = [
    // Testing the compressed imageData[5000] of each moment image
    109, 213, 248, 83, 124, 15, 0, 99, 31, 97, 0, 175, 26,
];

const imageData10000 = [
    // Testing the compressed imageData[10000] of each moment image
    124, 177, 5, 42, 229, 1, 121, 15, 8, 228, 21, 92, 199,
];

const imageData20000 = [
    // Testing the compressed imageData[20000] of each moment image
    174, 31, 4, 12, 151, 82, 226, 141, 131, 101, 60, 103, 0,
];

const imageData30000 = [
    // Testing the compressed imageData[30000] of each moment image
    23, 44, 145, 127, 180, 64, 63, 51, 202, 67, 160, 25, 227,
];

let basepath: string;
let platformOS: String;
let isUbuntu: boolean;
describe('MOMENTS_GENERATOR_FITS: Testing moments generator for a given region on a fits image', () => {
    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            let registerViewerAck = await msgController.connect(testServerUrl);
            platformOS = registerViewerAck.platformStrings.platform;
            if (platformOS === 'Linux') {
                let Response = String(execSync('lsb_release -a', { encoding: 'utf-8' }));
                isUbuntu = Response.includes('Ubuntu');
            }
        }, connectTimeout);

        checkConnection();
        test(`Get basepath and modify the directory path`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            assertItem.openFile.directory = basepath + '/' + assertItem.openFile.directory;
        });

        describe(`Preparation`, () => {
            test(
                `Open image`,
                async () => {
                    msgController.closeFile(-1);
                    let OpenFileResponse = await msgController.loadFile(assertItem.openFile);
                    let RegionHistogramData = await Stream(CARTA.RegionHistogramData, 1);

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(assertItem.openFile.file);
                },
                readFileTimeout
            );

            test(
                'Set region and compare its complete spectral sum with the FITS reference',
                async () => {
                    const region = await msgController.setRegion(
                        assertItem.setRegion.fileId,
                        assertItem.setRegion.regionId,
                        assertItem.setRegion.regionInfo
                    );
                    expect(region.success).toBe(true);
                    expect(region.regionId).toEqual(assertItem.setSpectralRequirements.regionId);
                    const completedProfile = firstValueFrom(
                        msgController.spectralProfileStream.pipe(
                            filter(
                                (data) =>
                                    data.fileId === setFileId &&
                                    data.regionId === region.regionId &&
                                    data.progress === 1
                            ),
                            timeout(regionTimeout * 10)
                        )
                    );
                    msgController.setSpectralRequirements(assertItem.setSpectralRequirements);
                    const data = await completedProfile;
                    expect(data.profiles).toHaveLength(1);
                    expect(data.profiles[0]).toMatchObject({ coordinate: 'z', statsType: CARTA.StatsType.Sum });
                    const values = spectralProfileValues(data.profiles[0]);
                    expect(values).toHaveLength(reference.regionSum.length);
                    reference.regionSum.forEach((expected, channel) => {
                        assertReferencePixel(values[channel], expected, `Region spectral sum at channel ${channel}`);
                    });
                },
                regionTimeout * 10
            );
        });

        let FileId: number[] = [];
        let regionHistogramDataArray = [];
        let momentResponse: any;
        let regionHistogramDataResponse: any;
        describe(`Moment generator`, () => {
            test(
                `Receive a series of moment progress`,
                async () => {
                    await sleep(200);
                    let regionHistogramDataPromise = new Promise((resolve) => {
                        msgController.histogramStream.subscribe({
                            next: (data) => {
                                regionHistogramDataArray.push(data);
                                resolve(regionHistogramDataArray);
                            },
                        });
                    });
                    momentResponse = await msgController.requestMoment(assertItem.momentRequest);
                    regionHistogramDataResponse = await regionHistogramDataPromise;
                    FileId = regionHistogramDataResponse.map((data) => data.fileId);
                },
                momentTimeout
            );

            test(`Receive ${assertItem.momentRequest.moments.length} REGION_HISTOGRAM_DATA`, () => {
                expect(regionHistogramDataResponse.length).toEqual(assertItem.momentRequest.moments.length);
            });

            test(`Assert MomentResponse.success = true`, () => {
                expect(momentResponse.success).toBe(true);
            });

            test(`Assert MomentResponse.openFileAcks.length = ${assertItem.momentRequest.moments.length}`, () => {
                expect(momentResponse.openFileAcks.length).toEqual(assertItem.momentRequest.moments.length);
            });

            test(`Assert all MomentResponse.openFileAcks[].success = true`, () => {
                momentResponse.openFileAcks.map((ack) => {
                    expect(ack.success).toBe(true);
                });
            });

            test(`Assert all openFileAcks[].fileId > 0`, () => {
                momentResponse.openFileAcks.map((ack) => {
                    expect(ack.fileId).toBeGreaterThan(0);
                });
            });

            test(`Assert openFileAcks[].fileInfo.name`, () => {
                momentResponse.openFileAcks.map((ack, index) => {
                    expect(ack.fileInfo.name).toEqual(assertItem.openFile.file + '.moment.' + momentName[index]);
                });
            });

            test(`Assert openFileAcks[].fileInfoExtended`, () => {
                momentResponse.openFileAcks.map((ack) => {
                    const coord = assertItem.setRegion.regionInfo.controlPoints;
                    expect(ack.fileInfoExtended.height).toEqual(coord[1].y + 1);
                    expect(ack.fileInfoExtended.width).toEqual(coord[1].x + 1);
                    expect(ack.fileInfoExtended.dimensions).toEqual(4);
                    expect(ack.fileInfoExtended.depth).toEqual(1);
                    expect(ack.fileInfoExtended.stokes).toEqual(1);
                });
            });

            test(`Assert openFileAcks[].fileInfoExtended.headerEntries.length = 73`, () => {
                momentResponse.openFileAcks.map((ack, index) => {
                    expect(ack.fileInfoExtended.headerEntries.length).toEqual(73);
                });
            });

            test(`Assert openFileAcks[].fileInfoExtended.computedEntries.length = 21`, () => {
                momentResponse.openFileAcks.map((ack, index) => {
                    expect(ack.fileInfoExtended.computedEntries.length).toEqual(21);
                });
            });
        });

        describe(`Requset moment image`, () => {
            let RasterTileSync: CARTA.RasterTileSync[] = [];
            let RasterTileData: CARTA.RasterTileData[] = [];
            test(
                `Receive all image data until RasterTileSync.endSync = true`,
                async () => {
                    for (let idx = 0; idx < FileId.length; idx++) {
                        msgController.addRequiredTiles({
                            fileId: FileId[idx],
                            tiles: [0],
                            compressionType: CARTA.CompressionType.ZFP,
                            compressionQuality: 0,
                        });
                        let RasterTileDataResponse = await Stream(CARTA.RasterTileData, 3);
                        RasterTileSync.push(RasterTileDataResponse[2]);
                        RasterTileData.push(RasterTileDataResponse[1]);
                    }
                    RasterTileSync.map((ack) => {
                        expect(ack.endSync).toBe(true);
                    });
                },
                readFileTimeout * FileId.length
            );

            test(`Assert RASTER_TILE_SYNC.fileId`, () => {
                RasterTileSync.map((ack, index) => {
                    expect(ack.fileId).toEqual(FileId[index]);
                });
            });

            test(`Receive RASTER_TILE_DATA`, () => {
                expect(RasterTileData.length).toEqual(FileId.length);
            });

            test(`Assert RASTER_TILE_DATA.fileId`, () => {
                RasterTileData.map((ack, index) => {
                    expect(ack.fileId).toEqual(FileId[index]);
                });
            });

            test(`Assert RASTER_TILE_DATA.tiles`, () => {
                RasterTileData.map((ack, index) => {
                    expect(ack.tiles[0].height).toEqual(201);
                    expect(ack.tiles[0].width).toEqual(201);
                    if (platformOS === 'Linux' && isUbuntu === true) {
                        expect(ack.tiles[0].imageData.length).toEqual(assertItem.imageDataLength_ubuntu[index]);
                    } else {
                        expect(ack.tiles[0].imageData.length).toEqual(assertItem.imageDataLength[index]);
                    }
                    expect(ack.tiles[0].nanEncodings.length).toEqual(assertItem.nanEncodingsLength[index]);
                });
            });

            test(`Assert RASTER_TILE_DATA.tiles[0].imageData[5000], imageData[10000], imageData[20000], and imageData[30000]`, () => {
                RasterTileData.map((ack, index) => {
                    expect(ack.tiles[0].imageData[5000]).toEqual(imageData5000[index]);
                    expect(ack.tiles[0].imageData[10000]).toEqual(imageData10000[index]);
                    expect(ack.tiles[0].imageData[20000]).toEqual(imageData20000[index]);
                    expect(ack.tiles[0].imageData[30000]).toEqual(imageData30000[index]);
                });
            });
        });

        test.each(
            assertItem.momentRequest.moments.map((moment, index) => ({ moment, index, name: momentName[index] }))
        )(
            'Moment map pixels agree with the FITS reference ($name)',
            async ({ index, moment, name }) => {
                const { width, height, values } = await readReferenceTile(
                    msgController,
                    momentResponse.openFileAcks[index].fileId
                );
                expect(width).toEqual(reference.size.x + 1);
                expect(height).toEqual(reference.size.y + 1);
                for (const sample of reference.samples) {
                    if (moment === CARTA.Moment.INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD) {
                        if (sample.singleChannel) continue;
                        assertDispersionVariance(
                            values[sample.y * width + sample.x],
                            sample.values[moment],
                            sample.values[CARTA.Moment.INTENSITY_WEIGHTED_COORD],
                            `Moment ${name} at (${sample.x}, ${sample.y})`
                        );
                        continue;
                    }
                    assertReferencePixel(
                        values[sample.y * width + sample.x],
                        sample.values[moment],
                        `Moment ${name} at (${sample.x}, ${sample.y})`
                    );
                }
            },
            readFileTimeout
        );

        // CARTAvis/carta-backend#1740: single-channel spectra return a small finite dispersion instead of NaN.
        test.skip(
            'Weighted dispersion masks single-channel pixels (CARTAvis/carta-backend#1740)',
            async () => {
                const index = assertItem.momentRequest.moments.indexOf(
                    CARTA.Moment.INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD
                );
                const { width, values } = await readReferenceTile(
                    msgController,
                    momentResponse.openFileAcks[index].fileId
                );
                for (const sample of reference.samples.filter((entry) => entry.singleChannel)) {
                    assertReferencePixel(
                        values[sample.y * width + sample.x],
                        null,
                        `Moment weighted_dispersion_coord at (${sample.x}, ${sample.y})`
                    );
                }
            },
            readFileTimeout
        );

        test.each([
            { name: 'include', mask: CARTA.MomentMask.Include, rows: smallMap.rows },
            { name: 'exclude', mask: CARTA.MomentMask.Exclude, rows: smallMap.excludedRows },
            { name: 'no mask', mask: CARTA.MomentMask.None, rows: smallMap.unmaskedRows },
        ])(
            'The complete integrated moment map agrees with FITS ($name)',
            async ({ mask, rows }) => {
                const region = await msgController.setRegion(setFileId, -1, {
                    regionType: CARTA.RegionType.RECTANGLE,
                    controlPoints: [smallMap.center, smallMap.size],
                });
                expect(region.success).toBe(true);
                const result = await msgController.requestMoment({
                    ...assertItem.momentRequest,
                    mask,
                    regionId: region.regionId,
                    moments: [CARTA.Moment.INTEGRATED_OF_THE_SPECTRUM],
                    spectralRange: smallMap.spectralRange,
                    pixelRange: smallMap.pixelRange,
                    restFreq: smallMap.restFrequency,
                });
                expect(result.success).toBe(true);
                expect(result.openFileAcks).toHaveLength(1);
                const ack = result.openFileAcks[0];
                await assertMomentCoordinates(ack, smallMap.coordinates);
                if (mask === CARTA.MomentMask.Include) {
                    const saved = await reopenFits(ack, 'small-moment-map', SAVED_IMAGE_FILE_ID);
                    await assertMomentCoordinates(saved, smallMap.coordinates);
                }
                const { width, height, values } = await readReferenceTile(msgController, result.openFileAcks[0].fileId);
                expect(height).toEqual(rows.length);
                expect(width).toEqual(rows[0].length);
                rows.forEach((row, y) =>
                    row.forEach((expected, x) =>
                        assertReferencePixel(values[y * width + x], expected, `Integrated moment at (${x}, ${y})`)
                    )
                );
            },
            momentTimeout
        );

        afterAll(() => msgController.closeConnection());
    });
});
