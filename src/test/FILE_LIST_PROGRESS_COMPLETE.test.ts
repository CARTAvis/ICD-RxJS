import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    LARGE_FILES_SUBDIRECTORY,
    LIST_FILE_TIMEOUT,
    LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT,
    LIST_LARGE_FOLDER_COLD_TIMEOUT,
    OPEN_LARGE_FILES_TIMEOUT,
    TEST_SUBDIRECTORY,
    TEST_SERVER_URL,
} from './CommonHelpers';
import {
    assertListProgress,
    entryNames,
    IMAGE_FILE_TYPES,
    listWithProgress,
    PROGRESS_SETTLE_MS,
    relativeDirectory,
    STOP_MARGIN_MS,
    TimedListing,
} from './FileListHelpers';

/**
 * A listing of a folder of many files, run to the end, as the file browser requests it: filter mode
 * Content, the frontend's default, which reads each file to tell whether it is an image.
 *
 * The folder holds FITS, CASA and MIRIAD images, copies of them, and text, CRTF region, Python and
 * log files. The listing is checked against the AllFiles listing of the same folder, which lists
 * every entry, so the test holds for any copy of the folder: the Content listing has to hold only
 * images and folders, every one of them an entry of the folder, and every FITS file of the folder.
 *
 * LIST_PROGRESS arrives only if the listing runs more than 5 s; on a fast machine none does. Each
 * one which arrives under the listing's request id is checked, up to PROGRESS_SETTLE_MS after the
 * response, and none may arrive under another. A listing is not required to send any, as the client
 * cannot tell how long the backend's timed scan ran.
 *
 * The first listing may find the file system cache cold, so it is allowed
 * LIST_LARGE_FOLDER_COLD_TIMEOUT, and up to LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT while it still sends
 * LIST_PROGRESS; the AllFiles listing which follows, OPEN_LARGE_FILES_TIMEOUT. A listing which runs out
 * of time is stopped, and once one has failed no other is sent, so that the backend is not left
 * listing for the tests which follow.
 *
 * The response's directory and parent are compared with the requests' directories, once
 * assertBasePath has prefixed them: the backend echoes them relative to its top-level folder, which
 * may be above the base folder.
 */
interface AssertItem {
    largeFolder: CARTA.IFileListRequest;
    otherFolder: CARTA.IFileListRequest;
}

let assertItem: AssertItem = {
    largeFolder: { directory: LARGE_FILES_SUBDIRECTORY, filterMode: CARTA.FileListFilterMode.Content },
    otherFolder: { directory: TEST_SUBDIRECTORY, filterMode: CARTA.FileListFilterMode.Content },
};

/** A FITS file of the folder or a copy of one, e.g. "image_7.fits" or "image_7.fits copy" */
const FITS_NAME = /\.fits( copy)?$/;
/** The files of the folder which are not images */
const NON_IMAGE_NAME = /\.(txt|crtf|py|log|last)( copy)?$/;

describe('FILE_LIST_PROGRESS_COMPLETE: Testing a listing of a folder of many files, run to the end', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the folders with it`, async () => {
        await assertBasePath([assertItem.largeFolder, assertItem.otherFolder]);
    });

    let listing: TimedListing;
    let allFilesListing: TimedListing;
    let allFiles: CARTA.IFileListResponse;

    describe(`FILE_LIST_REQUEST of "${LARGE_FILES_SUBDIRECTORY}"`, () => {
        test(
            `FILE_LIST_RESPONSE should arrive within ${LIST_LARGE_FOLDER_COLD_TIMEOUT} ms, or ${LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT} ms while sending LIST_PROGRESS, with success = true`,
            async () => {
                listing = await listWithProgress(
                    assertItem.largeFolder.directory,
                    assertItem.largeFolder.filterMode,
                    LIST_LARGE_FOLDER_COLD_TIMEOUT,
                    LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT
                );
                expect(listing.response.success).toBe(true);
                expect(listing.response.message ?? '').toEqual('');
            },
            LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT + PROGRESS_SETTLE_MS + STOP_MARGIN_MS
        );

        test(`FILE_LIST_RESPONSE.directory should be the requested "${LARGE_FILES_SUBDIRECTORY}" and its parent "${TEST_SUBDIRECTORY}", under the base folder`, () => {
            expect(relativeDirectory(listing.response.directory)).toEqual(
                relativeDirectory(assertItem.largeFolder.directory)
            );
            expect(relativeDirectory(listing.response.parent)).toEqual(
                relativeDirectory(assertItem.otherFolder.directory)
            );
        });

        test(
            `FILE_LIST_RESPONSE of the same folder in AllFiles mode should arrive within ${OPEN_LARGE_FILES_TIMEOUT} ms`,
            async () => {
                // Another listing would only keep the backend busy for the tests which follow
                expect(listing).toBeDefined();
                allFilesListing = await listWithProgress(
                    assertItem.largeFolder.directory,
                    CARTA.FileListFilterMode.AllFiles,
                    OPEN_LARGE_FILES_TIMEOUT
                );
                allFiles = allFilesListing.response;
                expect(allFiles.success).toBe(true);
                // Without these, the checks below would hold for an empty folder
                expect(allFiles.files.filter((file) => FITS_NAME.test(file.name)).length).toBeGreaterThan(0);
                expect(allFiles.files.filter((file) => NON_IMAGE_NAME.test(file.name)).length).toBeGreaterThan(0);
            },
            OPEN_LARGE_FILES_TIMEOUT + PROGRESS_SETTLE_MS + STOP_MARGIN_MS
        );

        test(`every entry listed should be an entry of the folder, listed once, and not hidden`, () => {
            const names = entryNames(listing.response);
            const folderEntries = new Set(entryNames(allFiles));
            expect(names.length).toBeGreaterThan(0);
            expect(new Set(names).size).toEqual(names.length);
            expect(names.filter((name) => !folderEntries.has(name))).toEqual([]);
            expect(names.filter((name) => name.startsWith('.'))).toEqual([]);
        });

        test(`every subdirectory listed should be a folder`, () => {
            const folders = new Set(allFiles.subdirectories.map((dir) => dir.name));
            expect(listing.response.subdirectories.filter((dir) => !folders.has(dir.name))).toEqual([]);
        });

        test(`every file listed should be a FITS, CASA, MIRIAD or HDF5 image, and no text, region, Python or log file`, () => {
            const files = listing.response.files;
            expect(files.filter((file) => !IMAGE_FILE_TYPES.includes(file.type))).toEqual([]);
            expect(files.filter((file) => NON_IMAGE_NAME.test(file.name))).toEqual([]);
        });

        test(`every FITS file of the folder should be listed, as FITS`, () => {
            const fitsInFolder = allFiles.files
                .filter((file) => FITS_NAME.test(file.name))
                .map((file) => file.name)
                .sort();
            const fitsListed = listing.response.files
                .filter((file) => file.type === CARTA.FileType.FITS)
                .map((file) => file.name)
                .sort();
            expect(fitsListed).toEqual(fitsInFolder);
        });

        // The AllFiles listing is a listing too: its LIST_PROGRESS is held to the same rules
        [
            { mode: 'Content', timedListing: () => listing },
            { mode: 'AllFiles', timedListing: () => allFilesListing },
        ].forEach(({ mode, timedListing }) => {
            test(`each LIST_PROGRESS of the ${mode} listing should come before FILE_LIST_RESPONSE and count the entries checked, and none should come under another request id`, () => {
                expect(timedListing()).toBeDefined();
                const folderEntryCount = allFiles.files.length + allFiles.subdirectories.length;
                // nEntries also counts hidden entries, which AllFiles leaves out
                assertListProgress(timedListing(), Number.MAX_SAFE_INTEGER);
                timedListing().progress.forEach(({ progress }) => {
                    expect(progress.totalCount).toBeGreaterThanOrEqual(folderEntryCount);
                });
            });
        });
    });

    test(
        `FILE_LIST_REQUEST of "${TEST_SUBDIRECTORY}" afterwards should succeed within ${LIST_FILE_TIMEOUT} ms`,
        async () => {
            const response = await msgController.getFileList(
                assertItem.otherFolder.directory,
                assertItem.otherFolder.filterMode
            );
            expect(response.success).toBe(true);
            expect(relativeDirectory(response.directory)).toEqual(relativeDirectory(assertItem.otherFolder.directory));
            expect(response.subdirectories.map((dir) => dir.name)).toContain('set_lotsFiles2');
        },
        LIST_FILE_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
