import { CARTA } from 'carta-protobuf';
import { assertBasePath, CONNECTION_TIMEOUT, OPEN_FILE_TIMEOUT, TEST_SUBDIRECTORY } from './CommonHelpers';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { checkConnection, Stream } from './MyClient';
import config from './config.json';
import cuts from './fixtures/pv-cuts.json';
import previews from './fixtures/pv-previews.json';
import { assertReferenceRows, readReferenceTile } from './ScientificReferenceHelpers';
import { assertPvCoordinates } from './ScientificWcsHelpers';

const PV_TIMEOUT: number = config.timeout.pvRequest;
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
        await msgController.connect(config.serverURL0);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(
        'Open the source cube and a cube with the same sky grid',
        async () => {
            await assertBasePath(openFiles);
            msgController.closeFile(-1);
            for (const file of openFiles) {
                const ack = await msgController.loadFile(file);
                expect(ack.success).toBe(true);
                await Stream(CARTA.RegionHistogramData, 1);
            }
        },
        OPEN_FILE_TIMEOUT * openFiles.length
    );

    const cutTitle = 'PV cut agrees with the FITS reference ($title)';
    const checkCut = async (cut: (typeof cuts.cases)[number]) => {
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
        assertReferenceRows(values, cut.rows, (x, y) => `${cut.name}: offset ${x}, channel ${y}`);
    };
    // CARTAvis/carta-backend#1750: the averaging width runs along the cut, so widths 1, 2 and 4 on
    // the angled cut and width 2 on the horizontal cut differ. Remove `.fails` when these tests
    // start failing because the backend has been fixed.
    const widthAlongCut = new Set(['angled, width 1', 'angled, width 2', 'angled, width 4', 'horizontal, width 2']);
    const cutCases = cuts.cases.map((cut) => ({ ...cut, title: cut.name }));
    test.each(cutCases.filter((cut) => !widthAlongCut.has(cut.name)))(cutTitle, checkCut, PV_TIMEOUT);
    test.fails.each(cutCases.filter((cut) => widthAlongCut.has(cut.name)))(cutTitle, checkCut, PV_TIMEOUT);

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
            msgController.closePvPreview(previewId);
        },
        PV_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
