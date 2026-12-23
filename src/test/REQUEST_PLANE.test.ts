import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import { openImage } from './SaveImageHelpers';
import { readReferenceTile } from './ScientificReferenceHelpers';
import config from './config.json';

const FILE_ID = 0;
const LINE_REGION_ID = 1;
/** The plane that the source shows while each request is made. */
const CURRENT_PLANE = { channel: 0, stokes: 0 };
/** The plane that the requests ask for. It is not the first plane, which a request without a plane uses. */
const REQUEST_PLANE = { channel: 100, stokes: 1 };

const momentRequest: CARTA.IMomentRequest = {
    fileId: FILE_ID,
    regionId: -1,
    axis: CARTA.MomentAxis.SPECTRAL,
    mask: CARTA.MomentMask.None,
    moments: [CARTA.Moment.MEAN_OF_THE_SPECTRUM],
    spectralRange: { min: 90, max: 110 },
    keep: true,
    stokes: REQUEST_PLANE.stokes,
};

const pvRequest: CARTA.IPvRequest = {
    fileId: FILE_ID,
    regionId: LINE_REGION_ID,
    width: 3,
    spectralRange: { min: 90, max: 110 },
    keep: true,
    stokes: REQUEST_PLANE.stokes,
};

const previewRequest = (previewId: number): CARTA.IPvRequest => ({
    ...pvRequest,
    previewSettings: {
        previewId,
        regionId: -1,
        rebinXy: 1,
        rebinZ: 1,
        compressionType: CARTA.CompressionType.NONE,
        imageCompressionQuality: 11,
        animationCompressionQuality: 9,
    },
});

const fittingRequest: CARTA.IFittingRequest = {
    fileId: FILE_ID,
    regionId: -1,
    initialValues: [{ center: { x: 128, y: 128 }, amp: 0.5, fwhm: { x: 20, y: 20 }, pa: 0 }],
    fixedParams: [false, false, false, false, false, false, true],
    createModelImage: true,
    ...REQUEST_PLANE,
};

/**
 * Each request asks for a plane other than the plane that the source shows. Its result must be the
 * same as the result of the same request made while the source shows the requested plane.
 */
describe('REQUEST_PLANE: moment, PV, PV preview and fitting requests that choose their plane', () => {
    const msgController = MessageController.Instance;

    /** Shows a plane of the source, and waits until the backend has changed to it. */
    const showPlane = (plane: { channel: number; stokes: number }) =>
        readReferenceTile(msgController, FILE_ID, plane.channel, plane.stokes);

    beforeAll(async () => {
        await msgController.connect(config.serverURL0);
    }, config.timeout.connection);

    checkConnection();

    test(
        'open a cube with Stokes IQUV and set a line region',
        async () => {
            msgController.closeFile(-1);
            const { directory } = await msgController.getFileList('$BASE', 0);
            const ack = await openImage({
                directory: `${directory}/${config.path.QA}`,
                file: 'IRCp10216_sci.spw0.cube.IQUV.manual.pbcor.fits',
                hdu: '0',
                fileId: FILE_ID,
                renderMode: CARTA.RenderMode.RASTER,
            });
            expect(ack.success).toBe(true);
            const region = await msgController.setRegion(FILE_ID, -1, {
                regionType: CARTA.RegionType.LINE,
                controlPoints: [
                    { x: 100, y: 100 },
                    { x: 156, y: 156 },
                ],
                rotation: 135,
            });
            expect(region.regionId).toEqual(LINE_REGION_ID);
        },
        config.timeout.openFile
    );

    describe.each([
        [
            'moment',
            config.timeout.momentLargeCube,
            async () => {
                const response = await msgController.requestMoment(momentRequest);
                expect(response.success).toBe(true);
                const { values } = await readReferenceTile(msgController, response.openFileAcks[0].fileId);
                return values;
            },
        ],
        [
            'PV',
            config.timeout.pvRequest,
            async () => {
                const response = await msgController.requestPV(pvRequest);
                expect(response.success).toBe(true);
                const { values } = await readReferenceTile(msgController, response.openFileAck.fileId);
                return values;
            },
        ],
        [
            'PV preview',
            config.timeout.pvRequest,
            async () => {
                const previewId = 1;
                const response = await msgController.requestPV(previewRequest(previewId));
                expect(response.success).toBe(true);
                msgController.closePvPreview(previewId);
                return response.previewData.imageData;
            },
        ],
        [
            'fitting',
            config.timeout.imageFitting,
            async () => {
                const response = await msgController.requestFitting(fittingRequest);
                expect(response.success).toBe(true);
                return response.resultValues;
            },
        ],
    ])('a %s request', (_name, requestTimeout, request) => {
        test(
            'uses the plane in the request',
            async () => {
                await showPlane(REQUEST_PLANE);
                const expected = await request();

                await showPlane(CURRENT_PLANE);
                const actual = await request();
                expect(actual.length).toBeGreaterThan(0);
                expect(actual).toEqual(expected);
            },
            requestTimeout * 2
        );
    });

    test('a request for a Stokes that the image does not have fails', async () => {
        await expect(msgController.requestPV({ ...pvRequest, stokes: 9 })).rejects.toContain('Stokes 9 is invalid');
    });

    afterAll(() => {
        msgController.closeFile(-1);
        msgController.closeConnection();
    });
});
