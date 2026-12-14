import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

let testServerUrl: string = config.serverURL0;
let testSubdirectory: string = config.path.QA;
let connectTimeout: number = config.timeout.connection;
let openFileTimeout: number = config.timeout.openFile;
let imageFittingTimeout: number = config.timeout.imageFitting;

interface AssertItem {
    register: CARTA.IRegisterViewer;
    filelist: CARTA.IFileListRequest;
    fileOpen: CARTA.IOpenFile;
    addTilesReq: CARTA.IAddRequiredTiles;
    setCursor: CARTA.ISetCursor;
    fittingRequest: CARTA.IFittingRequest[];
}

let assertItem: AssertItem = {
    register: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },
    filelist: { directory: testSubdirectory },
    fileOpen: {
        directory: testSubdirectory,
        file: 'ThreeComponent-inclined-2d-gaussian.fits',
        hdu: '0',
        fileId: 0,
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
    fittingRequest: [
        {
            createModelImage: false,
            createResidualImage: false,
            fileId: 0,
            fixedParams: [false, false, false, false, false, false, false, false, false, false, false, false, true],
            fovInfo: null,
            regionId: -1,
            initialValues: [
                {
                    amp: 1,
                    center: { x: 164, y: 280 },
                    fwhm: { x: 100, y: 5 },
                    pa: 270,
                },
                {
                    amp: 1,
                    center: { x: 220, y: 270 },
                    fwhm: { x: 30, y: 100 },
                    pa: 45,
                },
            ],
            solver: 1,
            offset: 0,
        },
        {
            createModelImage: false,
            createResidualImage: false,
            fileId: 0,
            fixedParams: [false, false, false, false, false, false, true],
            fovInfo: null,
            regionId: -1,
            initialValues: [
                {
                    amp: 10,
                    center: { x: 1000, y: 280 },
                    fwhm: { x: 100, y: 5 },
                    pa: 270,
                },
            ],
            solver: 1,
            offset: 0,
        },
    ],
};

let basepath: string;
describe('IMAGE_FITTING_BAD: Nonconvergent Gaussian fits', () => {
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            await msgController.connect(testServerUrl);
        }, connectTimeout);

        checkConnection();
        test(`Get basepath`, async () => {
            let fileListResponse = await msgController.getFileList('$BASE', 0);
            basepath = fileListResponse.directory;
            assertItem.fileOpen.directory = basepath + '/' + assertItem.filelist.directory;
        });

        describe(`Go to "${assertItem.filelist.directory}" folder`, () => {
            describe(`(Step 0) Initialization: open the image`, () => {
                test(
                    `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${openFileTimeout} ms`,
                    async () => {
                        msgController.closeFile(-1);
                        msgController.closeFile(0);
                        let OpenFileResponse = await msgController.loadFile(assertItem.fileOpen);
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
                        msgController.setCursor(
                            assertItem.setCursor.fileId,
                            assertItem.setCursor.point.x,
                            assertItem.setCursor.point.y
                        );
                        let SpatialProfileDataResponse = await Stream(CARTA.SpatialProfileData, 1);
                    },
                    openFileTimeout
                );
            });
        });

        test(
            'The iteration limit returns two components and a warning',
            async () => {
                const response = await msgController.requestFitting(assertItem.fittingRequest[0]);
                expect(response.success).toBe(true);
                expect(response.log).toContain('Gaussian fitting with 2 component');
                expect(response.message).toContain('exceeded max number of iterations');
                expect(response.resultValues).toHaveLength(2);
                expect(response.resultErrors).toHaveLength(2);

                // The first component collapses below a pixel. Its last iterate varies with
                // floating-point evaluation even between builds on the same OS and CPU.
                const [unresolved, peak] = response.resultValues;
                for (const value of [
                    unresolved.center.x,
                    unresolved.center.y,
                    unresolved.amp,
                    unresolved.fwhm.x,
                    unresolved.fwhm.y,
                    unresolved.pa,
                ]) {
                    expect(Number.isFinite(value)).toBe(true);
                }
                expect(Math.min(Math.abs(unresolved.fwhm.x), Math.abs(unresolved.fwhm.y))).toBeLessThan(1);

                // The resolved component stays at the same peak across the reference fits.
                expect(peak.center.x).toBeCloseTo(324.35, 1);
                expect(peak.center.y).toBeCloseTo(324.35, 1);
                expect(peak.amp).toBeCloseTo(10, 2);
                expect(peak.fwhm.x).toBeCloseTo(29.4, 1);
                expect(peak.fwhm.y).toBeCloseTo(117.48, 1);
                expect(peak.pa).toBeCloseTo(0.54, 1);
                const error = response.resultErrors[1];
                for (const value of [error.center.x, error.center.y, error.amp, error.fwhm.x, error.fwhm.y, error.pa]) {
                    expect(value).toBeGreaterThanOrEqual(0);
                    expect(value).toBeLessThan(0.01);
                }

                // No brightness unit or beam, and the request fixes the background to zero.
                expect(response.integratedFluxValues).toEqual([]);
                expect(response.integratedFluxErrors).toEqual([]);
                expect(response.offsetValue).toBe(0);
                expect(response.offsetError).toBe(0);
            },
            imageFittingTimeout
        );

        test(
            'A fit that cannot converge rejects the request',
            async () => {
                await expect(msgController.requestFitting(assertItem.fittingRequest[1])).rejects.toEqual(
                    'fit did not converge'
                );
            },
            imageFittingTimeout
        );

        test(
            `close file`,
            async () => {
                msgController.closeFile(-1);
            },
            connectTimeout
        );

        afterAll(() => msgController.closeConnection());
    });
});
