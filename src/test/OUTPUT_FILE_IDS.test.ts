import { CARTA } from 'carta-protobuf';
import { firstValueFrom } from 'rxjs';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import { openImage } from './SaveImageHelpers';
import { readReferenceTile } from './ScientificReferenceHelpers';
import config from './config.json';

const FILE_ID = 3;
const LINE_REGION_ID = 1;

const momentRequest: CARTA.IMomentRequest = {
    fileId: FILE_ID,
    regionId: -1,
    axis: CARTA.MomentAxis.SPECTRAL,
    mask: CARTA.MomentMask.None,
    moments: [CARTA.Moment.MEAN_OF_THE_SPECTRUM, CARTA.Moment.MAX_OF_THE_SPECTRUM],
    spectralRange: { min: 90, max: 110 },
    keep: true,
};

const pvRequest: CARTA.IPvRequest = {
    fileId: FILE_ID,
    regionId: LINE_REGION_ID,
    width: 3,
    spectralRange: { min: 90, max: 110 },
    keep: true,
};

const fittingRequest: CARTA.IFittingRequest = {
    fileId: FILE_ID,
    regionId: -1,
    initialValues: [{ center: { x: 128, y: 128 }, amp: 0.5, fwhm: { x: 20, y: 20 }, pa: 0 }],
    fixedParams: [false, false, false, false, false, false, true],
};

/** Moment, PV and fitting requests choose the file IDs of the images that the backend makes. */
describe('OUTPUT_FILE_IDS: requests that choose the file IDs of their images', () => {
    const msgController = MessageController.Instance;

    /** Checks that the backend sends the pixels of an image by its file ID. */
    const expectOpen = async (fileId: number) => {
        const { values } = await readReferenceTile(msgController, fileId);
        expect(values.length).toBeGreaterThan(0);
    };

    let cubeDirectory: string;

    const cubeFile = (fileId: number): CARTA.IOpenFile => ({
        directory: cubeDirectory,
        file: 'IRCp10216_sci.spw0.cube.I.manual.pbcor.fits',
        hdu: '0',
        fileId,
        renderMode: CARTA.RenderMode.RASTER,
    });

    beforeAll(async () => {
        await msgController.connect(config.serverURL0);
        const { directory } = await msgController.getFileList('$BASE', 0);
        cubeDirectory = `${directory}/${config.path.QA}`;
    }, config.timeout.connection);

    checkConnection();

    beforeEach(async () => {
        msgController.closeFile(-1);
        await openImage(cubeFile(FILE_ID));
        await msgController.setRegion(FILE_ID, LINE_REGION_ID, {
            regionType: CARTA.RegionType.LINE,
            controlPoints: [
                { x: 100, y: 100 },
                { x: 156, y: 156 },
            ],
            rotation: 135,
        });
    }, config.timeout.openFile);

    test(
        'moment images get the requested IDs, in the order of the moments',
        async () => {
            const response = await msgController.requestMoment({ ...momentRequest, outputFileIds: [12, 10] });
            expect(response.openFileAcks.map((ack) => ack.fileId)).toEqual([12, 10]);
            await expectOpen(12);
            await expectOpen(10);
        },
        config.timeout.momentLargeCube
    );

    test(
        'a PV image gets the requested ID',
        async () => {
            const response = await msgController.requestPV({ ...pvRequest, outputFileIds: [12] });
            expect(response.openFileAck.fileId).toEqual(12);
            await expectOpen(12);
        },
        config.timeout.pvRequest
    );

    test.each([
        ['a model and a residual image', true, true, [12, 10]],
        ['only a residual image', false, true, [12]],
    ])(
        'an image fitting that makes %s uses the requested IDs',
        async (_name, createModelImage, createResidualImage, outputFileIds) => {
            const response = await msgController.requestFitting({
                ...fittingRequest,
                createModelImage,
                createResidualImage,
                outputFileIds,
            });
            expect(response.success).toBe(true);
            const images = [response.modelImage, response.residualImage].filter((image) => image);
            expect(images.map((image) => image.fileId)).toEqual(outputFileIds);
            for (const fileId of outputFileIds) {
                await expectOpen(fileId);
            }
        },
        config.timeout.imageFitting
    );

    test(
        'the backend chooses the next unused ID when the request has none',
        async () => {
            // The last opened image does not have the highest ID.
            await openImage(cubeFile(20));
            await openImage(cubeFile(15));
            const response = await msgController.requestPV(pvRequest);
            expect(response.openFileAck.fileId).toEqual(21);
            await expectOpen(21);
        },
        config.timeout.openFile + config.timeout.pvRequest
    );

    test(
        'the other moment images keep their IDs when the backend leaves out the median coordinate',
        async () => {
            // There is no median coordinate without a mask.
            const response = await msgController.requestMoment({
                ...momentRequest,
                moments: [
                    CARTA.Moment.MEAN_OF_THE_SPECTRUM,
                    CARTA.Moment.MEDIAN_COORDINATE,
                    CARTA.Moment.MAX_OF_THE_SPECTRUM,
                ],
                outputFileIds: [12, 11, 10],
            });
            expect(response.openFileAcks.map((ack) => ack.fileId)).toEqual([12, 10]);
        },
        config.timeout.momentLargeCube
    );

    test(
        'a file cannot be opened with the ID of an image that a request is making',
        async () => {
            const hasStarted = firstValueFrom(msgController.momentProgressStream);
            const request = msgController.requestMoment({
                ...momentRequest,
                spectralRange: { min: 0, max: 479 },
                outputFileIds: [12, 10],
            });
            await hasStarted;
            await expect(msgController.loadFile(cubeFile(12))).rejects.toMatch(/file id 12/i);
            const response = await request;
            expect(response.openFileAcks.map((ack) => ack.fileId)).toEqual([12, 10]);
            await expectOpen(12);
        },
        config.timeout.openFile + config.timeout.momentLargeCube
    );

    test.each([
        ['the ID of an open image', [FILE_ID]],
        ['a negative ID', [-1]],
        ['more IDs than images', [12, 10]],
    ])('a request with %s fails, and leaves the open image as it is', async (_name, outputFileIds) => {
        await expect(msgController.requestPV({ ...pvRequest, outputFileIds })).rejects.toMatch(/file id/i);
        await expectOpen(FILE_ID);
    });

    afterAll(() => {
        msgController.closeFile(-1);
        msgController.closeConnection();
    });
});
