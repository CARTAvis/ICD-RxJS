import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CATALOG_ARTIFICIAL_SUBDIRECTORY,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
} from './CommonHelpers';
import {
    assertCatalogFilterResponse,
    assertOpenCatalogFile,
    columnSlice,
    expectPreviewData,
    IOpenCatalogFileAckExt,
    requestCatalogFilter,
} from './CatalogHelpers';

/**
 * Import of several catalog files over one image, one after another, as the frontend does when several
 * files are selected in its file browser: four VOTables of the same 29 sources, each in another
 * coordinate system.
 *
 * Each OPEN_CATALOG_FILE_ACK has to describe its own file: its name, size, coordinate system, its 235
 * columns and 29 rows, and a preview of all 29 rows, since the frontend asks for 50. The four files
 * give the sources' positions in their own systems, so their position columns differ.
 *
 * Once all four are open, each has to still answer a CATALOG_FILTER_REQUEST under its own file id, with
 * the rows its preview gave: opening the next one must not replace it, nor answer for it.
 *
 * Asking for the file info of an image, or opening it as a catalog, has to fail with a message.
 */
interface CatalogCase {
    openCatalogFile: CARTA.IOpenCatalogFile;
    expected: IOpenCatalogFileAckExt;
}

const COLUMN_COUNT = 235;
const ROW_COUNT = 29;
/** The rows the frontend asks for when it opens a catalog (CatalogProfileStore.INIT_TABLE_ROWS) */
const PREVIEW_ROWS = 50;
const NOT_A_TABLE = 'File does not contain a FITS table!';
/** The columns RA_d and DEC_d, the positions in the catalog's own system */
const POSITION_COLUMNS = [4, 5];

/** The file name's coordinate system, the COOSYS of the file, and the file's size */
const CATALOGS: [string, CARTA.ICoosys, number][] = [
    ['B1950', { system: 'FK4', equinox: '1950', epoch: 'B1950' }, 113559],
    ['Ecliptic', { system: 'Ecliptic', equinox: '2000', epoch: 'J2000' }, 113564],
    ['Galactic', { system: 'Galactic', equinox: '2000', epoch: 'J2000' }, 113534],
    ['J2000', { system: 'FK5', equinox: '2000', epoch: 'J2000' }, 113559],
];

let assertItem: {
    openFile: CARTA.IOpenFile;
    catalogs: CatalogCase[];
    imageAsCatalog: CARTA.IOpenCatalogFile;
} = {
    openFile: {
        directory: CATALOG_ARTIFICIAL_SUBDIRECTORY,
        file: 'Gaussian_J2000.fits',
        fileId: 0,
        hdu: '',
        renderMode: CARTA.RenderMode.RASTER,
    },
    catalogs: CATALOGS.map(([system, coosys, fileSize], index) => {
        const name = `artificial_catalog_${system}.xml`;
        const fileId = 101 + index;
        return {
            openCatalogFile: {
                directory: CATALOG_ARTIFICIAL_SUBDIRECTORY,
                name,
                fileId,
                previewDataSize: PREVIEW_ROWS,
            },
            expected: {
                success: true,
                fileId,
                fileInfo: { name, type: CARTA.CatalogFileType.VOTable, fileSize, coosys: [coosys] },
                dataSize: ROW_COUNT,
                lengthOfHeaders: COLUMN_COUNT,
            },
        };
    }),
    imageAsCatalog: {
        directory: CATALOG_ARTIFICIAL_SUBDIRECTORY,
        name: 'Gaussian_J2000.fits',
        fileId: 105,
        previewDataSize: PREVIEW_ROWS,
    },
};

describe('IMPORT_MULTIPLE_CATALOG: Testing the import of several catalog files over one image, one after another', () => {
    const msgController = MessageController.Instance;
    /** The preview of each catalog, by file id */
    const previews = new Map<number, CARTA.IOpenCatalogFileAck>();

    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image and catalog directories with it`, async () => {
        await assertBasePath([
            assertItem.openFile,
            ...assertItem.catalogs.map((item) => item.openCatalogFile),
            assertItem.imageAsCatalog,
        ]);
    });

    test(
        `OPEN_FILE_ACK of "${assertItem.openFile.file}" and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
            const openFileAck = await msgController.loadFile(assertItem.openFile);
            await regionHistogramDataStream;

            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileInfo.name).toEqual(assertItem.openFile.file);
        },
        OPEN_FILE_TIMEOUT
    );

    assertItem.catalogs.forEach(({ openCatalogFile, expected }) => {
        const coosys = expected.fileInfo.coosys[0];
        test(
            `OPEN_CATALOG_FILE_ACK of "${openCatalogFile.name}" as catalog ${openCatalogFile.fileId} should arrive within ${READ_FILE_TIMEOUT} ms, with ${coosys.system} (equinox ${coosys.equinox}, epoch ${coosys.epoch}), ${COLUMN_COUNT} columns and a preview of all ${ROW_COUNT} rows`,
            async () => {
                const ack = await assertOpenCatalogFile(openCatalogFile, expected);
                expect(ack.message ?? '').toEqual('');
                expect(ack.fileInfo.coosys).toEqual([coosys]);
                expectPreviewData(ack, COLUMN_COUNT, ROW_COUNT);
                previews.set(openCatalogFile.fileId, ack);
            },
            READ_FILE_TIMEOUT
        );
    });

    test(`the four previews should give the sources at different positions, in columns ${POSITION_COLUMNS.join(' and ')}`, () => {
        expect(previews.size).toEqual(assertItem.catalogs.length);
        const positions = [...previews.values()].map((ack) =>
            JSON.stringify(POSITION_COLUMNS.map((column) => columnSlice(ack.previewData[column], 0, ROW_COUNT)))
        );
        expect(new Set(positions).size).toEqual(positions.length);
    });

    assertItem.catalogs.forEach(({ openCatalogFile }) => {
        const filterRequest: CARTA.ICatalogFilterRequest = {
            fileId: openCatalogFile.fileId,
            columnIndices: [0, 1, 2, 3, 4, 5],
            filterConfigs: [],
            imageBounds: {},
            subsetDataSize: ROW_COUNT,
            subsetStartIndex: 0,
        };
        test(
            `with all four open, CATALOG_FILTER_RESPONSE of catalog ${openCatalogFile.fileId} should arrive within ${READ_FILE_TIMEOUT} ms, with the ${ROW_COUNT} rows of its preview`,
            async () => {
                const responses = await requestCatalogFilter(filterRequest);
                assertCatalogFilterResponse(
                    responses,
                    {
                        fileId: openCatalogFile.fileId,
                        lengthOfColumns: filterRequest.columnIndices.length,
                        numberOfResponses: 1,
                        subsetDataSize: ROW_COUNT,
                        subsetEndIndex: ROW_COUNT,
                        filterDataSize: ROW_COUNT,
                        requestEndIndex: ROW_COUNT,
                        progress: 1,
                    },
                    filterRequest
                );
                const preview = previews.get(openCatalogFile.fileId);
                expect(preview).toBeDefined();
                const columns = responses[responses.length - 1].columns;
                filterRequest.columnIndices.forEach((column) => {
                    expect(columnSlice(columns[column], 0, ROW_COUNT)).toEqual(
                        columnSlice(preview.previewData[column], 0, ROW_COUNT)
                    );
                });
            },
            READ_FILE_TIMEOUT
        );
    });

    test(
        `CATALOG_FILE_INFO_REQUEST of the image "${assertItem.imageAsCatalog.name}" should fail within ${READ_FILE_TIMEOUT} ms with "${NOT_A_TABLE}"`,
        async () => {
            await expect(
                msgController.getCatalogFileInfo(assertItem.imageAsCatalog.directory, assertItem.imageAsCatalog.name)
            ).rejects.toEqual(NOT_A_TABLE);
        },
        READ_FILE_TIMEOUT
    );

    test(
        `OPEN_CATALOG_FILE of the image "${assertItem.imageAsCatalog.name}" should fail within ${READ_FILE_TIMEOUT} ms with "${NOT_A_TABLE}"`,
        async () => {
            const request = assertItem.imageAsCatalog;
            await expect(
                msgController.loadCatalogFile(request.directory, request.name, request.fileId, request.previewDataSize)
            ).rejects.toEqual(NOT_A_TABLE);
        },
        READ_FILE_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
