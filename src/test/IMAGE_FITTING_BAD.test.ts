import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import { openFixtureImage } from './ScientificReferenceHelpers';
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
        {
            // Five components for one source: four of them have only noise to fit
            fileId: 1,
            fixedParams: [...Array(30).fill(false), true],
            regionId: -1,
            initialValues: [
                { amp: 1, center: { x: 5, y: 25 }, fwhm: { x: 3, y: 5 }, pa: 0 },
                { amp: 1, center: { x: 12, y: 10 }, fwhm: { x: 5, y: 3 }, pa: 0 },
                { amp: 2, center: { x: 25, y: 25 }, fwhm: { x: 5, y: 3 }, pa: 0 },
                { amp: 3, center: { x: 28, y: 28 }, fwhm: { x: 5, y: 3 }, pa: 0 },
                { amp: 1, center: { x: 16, y: 16 }, fwhm: { x: 5, y: 5 }, pa: 0 },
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
            'A fit of an image without a brightness unit or beam has no integrated flux',
            async () => {
                const response = await msgController.requestFitting(assertItem.fittingRequest[0]);
                expect(response.success).toBe(true);
                expect(response.log).toContain('Gaussian fitting with 2 component');
                expect(response.resultValues).toHaveLength(2);
                expect(response.resultErrors).toHaveLength(2);
                expect(response.integratedFluxValues).toEqual([]);
                expect(response.integratedFluxErrors).toEqual([]);
                // The request fixes the background to zero
                expect(response.offsetValue).toBe(0);
                expect(response.offsetError).toBe(0);
            },
            imageFittingTimeout
        );

        test(
            'The iteration limit returns every component and a warning',
            async () => {
                await openFixtureImage('fitting-zero-background.fits', 1);
                const response = await msgController.requestFitting(assertItem.fittingRequest[2]);
                expect(response.success).toBe(true);
                expect(response.log).toContain('Gaussian fitting with 5 component');
                expect(response.message).toContain('exceeded max number of iterations');
                expect(response.resultValues).toHaveLength(5);
                expect(response.resultErrors).toHaveLength(5);

                // The components on noise still move at the limit, so their last iterates vary between builds.
                for (const { center, amp, fwhm, pa } of response.resultValues) {
                    for (const value of [center.x, center.y, amp, fwhm.x, fwhm.y, pa]) {
                        expect(Number.isFinite(value)).toBe(true);
                    }
                }

                // The last component starts at the source and finds it: see image-fitting.json for the truth.
                const source = response.resultValues[4];
                expect(source.center.x).toBeCloseTo(15.25, 1);
                expect(source.center.y).toBeCloseTo(16.75, 1);
                expect(source.amp).toBeCloseTo(4, 1);
                expect(source.fwhm.x).toBeCloseTo(7, 1);
                expect(source.fwhm.y).toBeCloseTo(4, 1);
            },
            openFileTimeout + imageFittingTimeout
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
