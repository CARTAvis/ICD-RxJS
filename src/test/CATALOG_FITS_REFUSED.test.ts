import { CONNECTION_TIMEOUT, READ_FILE_TIMEOUT, SAVE_SUBDIRECTORY, TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { ensureFixtureStaged } from './ScientificReferenceHelpers';

/** FITS catalogs whose rows cannot be read are refused with a message, not opened with wrong values. */
const controller = MessageController.Instance;

const CASES = [
    { file: 'request-table-cut-off.fits', message: 'Table is incomplete or cannot be read!' },
    {
        file: 'request-table-ascii.fits',
        message: 'ASCII FITS tables are not supported, please use a binary FITS table or a VOTable!',
    },
];

describe('CATALOG_FITS_REFUSED: OPEN_CATALOG_FILE_ACK of FITS tables that cannot be read', () => {
    beforeAll(async () => {
        await controller.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);
    afterAll(() => controller.closeConnection());

    test.each(CASES)(
        '$file is refused',
        async ({ file, message }) => {
            const { directory } = await controller.getFileList('$BASE', 0);
            ensureFixtureStaged(file, directory);
            await expect(controller.loadCatalogFile(`${directory}/${SAVE_SUBDIRECTORY}`, file, 1, 50)).rejects.toBe(
                message
            );
        },
        READ_FILE_TIMEOUT
    );
});
