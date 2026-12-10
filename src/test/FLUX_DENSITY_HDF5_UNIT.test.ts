import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import { Subscription } from 'rxjs';
import config from './config.json';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let openFileTimeout = config.timeout.openFile;
let regionTimeout = config.timeout.region;

// supermosaic.10 has BUNIT = 'K' and no beam. Its pixels are 0.005 deg, or 18 arcsec, wide.
// The flux density of a K image is the sum times the pixel area in arcsec2, whether the image is FITS or HDF5.
// The HDF5 image reads the spectral profile of a small region from its swizzled data,
// and its image statistics from the statistics stored in the file.
const pixelAreaArcsec2 = 18 * 18;

interface AssertItem {
    openFile: CARTA.IOpenFile[];
    setRegion: CARTA.ISetRegion;
    regionAck: CARTA.ISetRegionAck;
    setSpectralRequirements: CARTA.ISetSpectralRequirements;
    setStatsRequirements: CARTA.ISetStatsRequirements;
    checkedChannels: number[];
    spectralSum: number[];
    imageSum: number;
}

let assertItem: AssertItem = {
    openFile: [
        {
            directory: testSubdirectory,
            file: 'supermosaic.10.fits',
            fileId: 0,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: testSubdirectory,
            file: 'supermosaic.10.hdf5',
            fileId: 0,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
    ],
    setRegion: {
        fileId: 0,
        regionId: -1,
        regionInfo: {
            regionType: CARTA.RegionType.RECTANGLE,
            controlPoints: [
                { x: 2112, y: 912 },
                { x: 4, y: 4 },
            ],
            rotation: 0.0,
        },
    },
    regionAck: {
        success: true,
        regionId: 1,
    },
    setSpectralRequirements: {
        fileId: 0,
        regionId: 1,
        spectralProfiles: [
            {
                coordinate: 'z',
                statsTypes: [CARTA.StatsType.Sum, CARTA.StatsType.FluxDensity],
            },
        ],
    },
    setStatsRequirements: {
        fileId: 0,
        regionId: -1,
        statsConfigs: [
            {
                coordinate: 'z',
                statsTypes: [CARTA.StatsType.Sum, CARTA.StatsType.FluxDensity],
            },
        ],
    },
    checkedChannels: [0, 50, 100, 150, 221],
    spectralSum: [],
    imageSum: NaN,
};

// Checks that `received` is within `tolerance` × |expected| of `expected`, which must be finite and not zero
function expectRelativelyClose(received: number, expected: number, tolerance: number) {
    expect(isFinite(expected)).toBe(true);
    expect(expected).not.toEqual(0);
    expect(isFinite(received)).toBe(true);
    expect(Math.abs(received - expected)).toBeLessThanOrEqual(tolerance * Math.abs(expected));
}

let basepath: string;
describe('FLUX_DENSITY_HDF5_UNIT: FluxDensity of an HDF5 image follows the image unit, as for FITS', () => {
    const msgController = MessageController.Instance;
    assertItem.openFile.map((openFile, fileIndex) => {
        describe(`Open "${openFile.file}"`, () => {
            beforeAll(async () => {
                await msgController.connect(testServerUrl);
            }, connectTimeout);

            checkConnection();

            test(
                `OPEN_FILE_ACK.success = true`,
                async () => {
                    msgController.closeFile(-1);
                    let fileListResponse = await msgController.getFileList('$BASE', 0);
                    basepath = fileListResponse.directory;
                    // The backend sends REGION_HISTOGRAM_DATA right after OPEN_FILE_ACK, so listen before opening
                    let histogramPromise = Stream(CARTA.RegionHistogramData, 1);
                    let OpenFileResponse = await msgController.loadFile({
                        ...openFile,
                        directory: basepath + '/' + openFile.directory,
                    });
                    expect(OpenFileResponse.success).toBe(true);
                    await histogramPromise;
                },
                openFileTimeout
            );

            let SetRegionAck: CARTA.ISetRegionAck;
            test(
                `SET_REGION_ACK.success = true`,
                async () => {
                    SetRegionAck = await msgController.setRegion(
                        assertItem.setRegion.fileId,
                        assertItem.setRegion.regionId,
                        assertItem.setRegion.regionInfo
                    );
                    expect(SetRegionAck.success).toBe(assertItem.regionAck.success);
                    expect(SetRegionAck.regionId).toEqual(assertItem.regionAck.regionId);
                },
                regionTimeout
            );

            let spectralProfileData: CARTA.ISpectralProfileData;
            let spectralSubscription: Subscription;
            test(
                `SPECTRAL_PROFILE_DATA should reach progress 1 within ${regionTimeout} ms`,
                async () => {
                    let completed = new Promise<CARTA.ISpectralProfileData>((resolve) => {
                        spectralSubscription = msgController.spectralProfileStream.subscribe((data) => {
                            if (data.regionId === assertItem.regionAck.regionId && data.progress >= 1) {
                                spectralSubscription.unsubscribe();
                                resolve(data);
                            }
                        });
                    });
                    msgController.setSpectralRequirements(assertItem.setSpectralRequirements);
                    spectralProfileData = await completed;
                    expect(spectralProfileData.regionId).toEqual(assertItem.regionAck.regionId);
                },
                regionTimeout
            );

            test(`SPECTRAL_PROFILE_DATA FluxDensity = Sum × pixel area in arcsec2`, () => {
                let sum = spectralProfileData.profiles.find((p) => p.statsType === CARTA.StatsType.Sum);
                let flux = spectralProfileData.profiles.find((p) => p.statsType === CARTA.StatsType.FluxDensity);
                let sumValues = new Float64Array(sum.rawValuesFp64.slice().buffer);
                let fluxValues = new Float64Array(flux.rawValuesFp64.slice().buffer);
                expect(fluxValues.length).toEqual(sumValues.length);

                assertItem.checkedChannels.map((channel, i) => {
                    expect(isFinite(sumValues[channel])).toBe(true);
                    if (fileIndex === 0) {
                        assertItem.spectralSum[i] = sumValues[channel];
                    } else {
                        // The HDF5 image has the same data as the FITS image
                        expectRelativelyClose(sumValues[channel], assertItem.spectralSum[i], 1e-6);
                    }
                    let expected = sumValues[channel] * pixelAreaArcsec2;
                    expectRelativelyClose(fluxValues[channel], expected, 1e-6);
                });
            });

            let RegionStatsData: CARTA.IRegionStatsData;
            let statsSubscription: Subscription;
            test(
                `REGION_STATS_DATA of the image should return within ${regionTimeout} ms`,
                async () => {
                    let received = new Promise<CARTA.IRegionStatsData>((resolve) => {
                        statsSubscription = msgController.statsStream.subscribe((data) => {
                            if (data.regionId === assertItem.setStatsRequirements.regionId) {
                                statsSubscription.unsubscribe();
                                resolve(data);
                            }
                        });
                    });
                    msgController.setStatsRequirements(assertItem.setStatsRequirements);
                    RegionStatsData = await received;
                },
                regionTimeout
            );

            test(`REGION_STATS_DATA FluxDensity = Sum × pixel area in arcsec2`, () => {
                let sum = RegionStatsData.statistics.find((s) => s.statsType === CARTA.StatsType.Sum).value;
                let flux = RegionStatsData.statistics.find((s) => s.statsType === CARTA.StatsType.FluxDensity).value;
                expect(isFinite(sum)).toBe(true);
                if (fileIndex === 0) {
                    assertItem.imageSum = sum;
                } else {
                    // The HDF5 file stores the sum in single precision
                    expectRelativelyClose(sum, assertItem.imageSum, 1e-5);
                }
                let expected = sum * pixelAreaArcsec2;
                expectRelativelyClose(flux, expected, 1e-6);
            });

            afterAll(() => {
                spectralSubscription?.unsubscribe();
                statsSubscription?.unsubscribe();
                msgController.closeConnection();
            });
        });
    });
});
