import { CARTA } from 'carta-protobuf';
import { firstValueFrom } from 'rxjs';
import { assertBasePath } from './CommonHelpers';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';

const testServerUrl: string = config.serverURL0;
const connectTimeout: number = config.timeout.connection;
const openFileTimeout: number = config.timeout.openFile;
const imageFittingTimeout: number = config.timeout.imageFitting;

const openFile: CARTA.IOpenFile = {
    directory: config.path.QA,
    file: 'ThreeComponent-inclined-2d-gaussian.fits',
    hdu: '0',
    fileId: 0,
    renderMode: CARTA.RenderMode.RASTER,
};

type Component = [amp: number, x: number, y: number, fwhmX: number, fwhmY: number, pa: number];

function fittingRequest(components: Component[], fovInfo: CARTA.IRegionInfo | null = null): CARTA.IFittingRequest {
    return {
        fileId: 0,
        createModelImage: false,
        createResidualImage: false,
        // Fit every parameter except the background offset
        fixedParams: [...new Array<boolean>(components.length * 6).fill(false), true],
        fovInfo,
        regionId: fovInfo ? 0 : -1,
        initialValues: components.map(([amp, x, y, fwhmX, fwhmY, pa]) => ({
            amp,
            center: { x, y },
            fwhm: { x: fwhmX, y: fwhmY },
            pa,
        })),
        solver: CARTA.FittingSolverType.Cholesky,
        offset: 0,
    };
}

function square(x: number, y: number, size: number): CARTA.IRegionInfo {
    return {
        regionType: CARTA.RegionType.RECTANGLE,
        controlPoints: [
            { x, y },
            { x: size, y: size },
        ],
        rotation: 0,
    };
}

// Two components that do not match the sources, so that the fit runs up to the iteration limit
const slowComponents: Component[] = [
    [1, 164, 280, 100, 5, 270],
    [1, 220, 270, 30, 100, 45],
];
const quickComponents: Component[] = [[9, 125, 125, 110, 32, 135]];
const slowRequest = fittingRequest(slowComponents);

const msgController = MessageController.Instance;

/** The answer to a request, whether the fit succeeded or not. requestFitting rejects with the message of a failed fit. */
async function fit(request: CARTA.IFittingRequest): Promise<CARTA.IFittingResponse | string> {
    try {
        return await msgController.requestFitting(request);
    } catch (message) {
        return String(message);
    }
}

/** Sends the second request once the backend reports progress of the first one. */
async function fitDuringFit(first: CARTA.IFittingRequest, second: CARTA.IFittingRequest) {
    const progress = firstValueFrom(msgController.fittingProgressStream);
    const firstResponse = fit(first);
    await progress;
    return { firstResponse, secondResponse: fit(second) };
}

describe('IMAGE_FITTING_CONCURRENT: Requests to fit an image that is still being fitted', () => {
    beforeAll(async () => {
        await msgController.connect(testServerUrl);
        await assertBasePath([openFile]);
    }, connectTimeout);

    checkConnection();

    test(
        'Open the image',
        async () => {
            msgController.closeFile(-1);
            const histogram = Stream(CARTA.RegionHistogramData, 1);
            const response = await msgController.loadFile(openFile);
            expect(response.success).toBe(true);
            await histogram;
        },
        openFileTimeout
    );

    test.each([
        { name: 'the whole image', request: fittingRequest(quickComponents) },
        { name: 'a field of view', request: fittingRequest(quickComponents, square(125, 125, 200)) },
    ])(
        'Both requests get the answer they get alone, when the second one fits $name',
        async ({ request }) => {
            const firstAlone = await fit(slowRequest);
            const secondAlone = await fit(request);
            expect(secondAlone).toMatchObject({ success: true });

            const { firstResponse, secondResponse } = await fitDuringFit(slowRequest, request);
            expect(await secondResponse).toEqual(secondAlone);
            expect(await firstResponse).toEqual(firstAlone);
        },
        imageFittingTimeout
    );

    test(
        'STOP_FITTING stops both fits, and the image can be fitted again',
        async () => {
            const { firstResponse, secondResponse } = await fitDuringFit(slowRequest, slowRequest);
            // Progress of the second fit cannot be told from that of the first one, so give it time to start
            await new Promise((resolve) => setTimeout(resolve, 500));
            msgController.cancelRequestingFitting(0);
            expect(await firstResponse).toContain('task cancelled');
            expect(await secondResponse).toContain('task cancelled');

            expect(await fit(fittingRequest(quickComponents))).toMatchObject({ success: true });
        },
        imageFittingTimeout
    );

    afterAll(() => {
        msgController.closeFile(-1);
        msgController.closeConnection();
    });
});
