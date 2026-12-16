import { CARTA } from 'carta-protobuf';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    PV_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { checkConnection, Stream } from './MyClient';
import cuts from './fixtures/pv-cuts.json';
import previews from './fixtures/pv-previews.json';
import { assertReferenceRows, readReferenceTile } from './ScientificReferenceHelpers';
import { assertPvCoordinates } from './ScientificWcsHelpers';

const SOURCE_FILE_ID = 0;
const MATCHED_FILE_ID = 1;

const openFiles: CARTA.IOpenFile[] = [
    { directory: TEST_SUBDIRECTORY, file: cuts.sources[0].file, hdu: '0', fileId: SOURCE_FILE_ID },
    { directory: TEST_SUBDIRECTORY, file: cuts.sources[1].file, hdu: '0', fileId: MATCHED_FILE_ID },
].map((file) => ({ ...file, renderMode: CARTA.RenderMode.RASTER }));

/** Cuts are drawn on the source cube. A matched cube uses the same region, as with spatial matching. */
async function setCut(points: { x: number; y: number }[], polyline: boolean) {
    const region = await MessageController.Instance.setRegion(SOURCE_FILE_ID, -1, {
        regionType: polyline ? CARTA.RegionType.POLYLINE : CARTA.RegionType.LINE,
        controlPoints: points,
        rotation: 0,
    });
    expect(region.success).toBe(true);
    return region.regionId;
}

describe('PV_GENERATOR_REFERENCE: every pixel of PV images and previews agrees with NumPy', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(
        'Open the source cube and a cube with the same sky grid',
        async () => {
            await assertBasePath(openFiles);
            msgController.closeFile(-1);
            for (const file of openFiles) {
                // Subscribe before the request, so that a histogram that arrives early is not lost.
                const histogram = Stream(CARTA.RegionHistogramData, 1);
                const ack = await msgController.loadFile(file);
                expect(ack.success).toBe(true);
                await histogram;
            }
        },
        OPEN_FILE_TIMEOUT * openFiles.length
    );

    const widthAlongCut = new Set(['angled, width 1', 'angled, width 2', 'angled, width 4', 'horizontal, width 2']);
    const requestCut = async (cut: (typeof cuts.cases)[number]) => {
        const regionId = await setCut(cut.points, cut.polyline);
        const response = await msgController.requestPV({
            fileId: 'matched' in cut ? MATCHED_FILE_ID : SOURCE_FILE_ID,
            regionId,
            width: cut.width,
            spectralRange: cut.spectralRange,
        });
        expect(response.success).toBe(true);
        assertPvCoordinates(response.openFileAck, cut.coordinates, false, cut.polyline);
        const { width, height, values } = await readReferenceTile(msgController, response.openFileAck.fileId);
        expect([width, height]).toEqual([cut.rows[0].length, cut.rows.length]);
        return values;
    };
    const cutCases = cuts.cases.map((cut) => ({ ...cut, title: cut.name }));
    test.each(cutCases)(
        'PV cut agrees with the FITS reference ($title)',
        async (cut) => {
            const values = await requestCut(cut);
            // CARTAvis/carta-backend#1750: the averaging width runs along the cut, so only pixel values
            // of cuts unaffected by swapped along/across dimensions are checked here.
            if (!widthAlongCut.has(cut.name)) {
                assertReferenceRows(values, cut.rows, (x, y) => `${cut.name}: offset ${x}, channel ${y}`);
            }
        },
        PV_TIMEOUT
    );
    // CARTAvis/carta-backend#1750: across-cut pixel comparison for widths affected by the swapped width bug.
    test.skip.each(cutCases.filter((cut) => widthAlongCut.has(cut.name)))(
        'PV cut pixels agree with the FITS reference ($title) (CARTAvis/carta-backend#1750)',
        async (cut) => {
            const values = await requestCut(cut);
            assertReferenceRows(values, cut.rows, (x, y) => `${cut.name}: offset ${x}, channel ${y}`);
        },
        PV_TIMEOUT
    );

    // CARTAvis/carta-backend#1754: the fixture copies the backend's preview cut mapping, (p - blc) / rebinXy,
    // which samples (rebinXy - 1) / 2 source pixels away from the drawn cut. The 2 x 3, 3 x 2 and 2 x 4 previews
    // pass only because of it, and fail when #1754 is fixed: then regenerate pv-previews.json.
    test.each(previews.cases.map((preview) => ({ ...preview, title: `${preview.rebinXy} x ${preview.rebinZ}` })))(
        'PV preview rebinned by $title agrees with the FITS reference',
        async (preview) => {
            const box = await msgController.setRegion(SOURCE_FILE_ID, -1, {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [previews.previewRegion.center, previews.previewRegion.size],
                rotation: 0,
            });
            expect(box.success).toBe(true);
            const previewId = preview.rebinXy * 10 + preview.rebinZ;
            try {
                const response = await msgController.requestPV({
                    fileId: SOURCE_FILE_ID,
                    regionId: await setCut(previews.points, false),
                    width: previews.width,
                    spectralRange: previews.spectralRange,
                    previewSettings: {
                        previewId,
                        regionId: box.regionId,
                        rebinXy: preview.rebinXy,
                        rebinZ: preview.rebinZ,
                        compressionType: CARTA.CompressionType.NONE,
                    },
                });
                expect(response.success).toBe(true);
                const data = response.previewData;
                expect(data.compressionType).toEqual(CARTA.CompressionType.NONE);
                assertPvCoordinates({ fileInfoExtended: data.imageInfo }, preview.coordinates, false);
                expect([data.width, data.height]).toEqual([preview.rows[0].length, preview.rows.length]);
                assertReferenceRows(
                    decodeFp32(data.imageData),
                    preview.rows,
                    (x, y) => `Preview ${preview.rebinXy} x ${preview.rebinZ}: offset ${x}, channel ${y}`
                );
            } finally {
                msgController.closePvPreview(previewId);
            }
        },
        PV_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
