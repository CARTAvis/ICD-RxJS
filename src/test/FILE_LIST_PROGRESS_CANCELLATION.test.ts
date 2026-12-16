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
import { listWithProgress, logNow, PROGRESS_SETTLE_MS, relativeDirectory, STOP_MARGIN_MS } from './FileListHelpers';

/**
 * STOP_FILE_LIST in the middle of a listing of a folder of many files.
 *
 * The frontend offers to cancel only once LIST_PROGRESS has arrived, which needs a listing of more
 * than 5 s; on a fast machine this folder lists in less. So the test times the stop instead: it
 * lists the folder twice to learn how long a listing takes, then lists it again and sends
 * STOP_FILE_LIST a third of the way through.
 *
 * A listing which is stopped sends no FILE_LIST_RESPONSE at all. The backend lists one folder at a
 * time, so a FILE_LIST_REQUEST of another folder sent after the stop is answered as soon as the
 * stopped listing ends, well before the whole folder could have been listed. The stop must not
 * carry over: the next listing of the folder has to run to the end.
 *
 * A stop sent before the backend starts the listing is lost (the backend clears the stop flag when
 * a listing starts), so it is not sent sooner than MIN_STOP_DELAY_MS.
 *
 * The first listing may find the file system cache cold, so it is allowed
 * LIST_LARGE_FOLDER_COLD_TIMEOUT, and up to LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT while it still sends
 * LIST_PROGRESS; later ones, OPEN_LARGE_FILES_TIMEOUT. A listing which runs out of
 * time is stopped, and once the timing listings have failed no other large listing is sent, so that
 * the backend is not left listing for the tests which follow.
 */
interface AssertItem {
    largeFolder: CARTA.IFileListRequest;
    otherFolder: CARTA.IFileListRequest;
}

let assertItem: AssertItem = {
    largeFolder: { directory: LARGE_FILES_SUBDIRECTORY, filterMode: CARTA.FileListFilterMode.Content },
    otherFolder: { directory: TEST_SUBDIRECTORY, filterMode: CARTA.FileListFilterMode.Content },
};

const MIN_STOP_DELAY_MS = 100;
/** A listing quicker than this cannot be stopped a third of the way through with any confidence */
const MIN_LISTING_MS = 3 * MIN_STOP_DELAY_MS;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('FILE_LIST_PROGRESS_CANCELLATION: Testing STOP_FILE_LIST in the middle of a listing of a folder of many files', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the folders with it`, async () => {
        await assertBasePath([assertItem.largeFolder, assertItem.otherFolder]);
    });

    let listingMs: number;
    let fileCount: number;
    test(
        `FILE_LIST_RESPONSE of "${LARGE_FILES_SUBDIRECTORY}", listed twice to the end, should succeed with the same entries, taking at least ${MIN_LISTING_MS} ms`,
        async () => {
            const first = await listWithProgress(
                assertItem.largeFolder.directory,
                assertItem.largeFolder.filterMode,
                LIST_LARGE_FOLDER_COLD_TIMEOUT,
                LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT
            );
            const second = await listWithProgress(
                assertItem.largeFolder.directory,
                assertItem.largeFolder.filterMode,
                OPEN_LARGE_FILES_TIMEOUT
            );
            expect(first.response.success).toBe(true);
            expect(second.response.success).toBe(true);
            expect(second.response.files.length).toEqual(first.response.files.length);
            expect(second.response.subdirectories.length).toEqual(first.response.subdirectories.length);
            // The second listing has the warm file system cache the stopped one will have
            listingMs = Math.min(first.elapsedMs, second.elapsedMs);
            fileCount = first.response.files.length;
            logNow(`listing "${LARGE_FILES_SUBDIRECTORY}" took ${first.elapsedMs} and ${second.elapsedMs} ms`);
            expect(listingMs).toBeGreaterThanOrEqual(MIN_LISTING_MS);
        },
        LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT + OPEN_LARGE_FILES_TIMEOUT + 2 * (PROGRESS_SETTLE_MS + STOP_MARGIN_MS)
    );

    describe(`FILE_LIST_REQUEST of "${LARGE_FILES_SUBDIRECTORY}", then STOP_FILE_LIST a third of the way through`, () => {
        let stoppedListing: { state: 'pending' | 'resolved' | 'rejected' };
        let requestSentAt: number;

        test(
            `FILE_LIST_REQUEST of "${TEST_SUBDIRECTORY}" sent after STOP_FILE_LIST should succeed before the whole folder could have been listed`,
            async () => {
                // Without a timing there is nothing to stop a third of the way through
                expect(listingMs).toBeDefined();
                stoppedListing = { state: 'pending' };
                requestSentAt = Date.now();
                logNow(`FILE_LIST_REQUEST of "${assertItem.largeFolder.directory}", to be stopped`);
                msgController.getFileList(assertItem.largeFolder.directory, assertItem.largeFolder.filterMode).then(
                    () => (stoppedListing.state = 'resolved'),
                    () => (stoppedListing.state = 'rejected')
                );
                await sleep(Math.max(Math.round(listingMs / 3), MIN_STOP_DELAY_MS));
                expect(stoppedListing.state).toEqual('pending');
                logNow(`sending STOP_FILE_LIST after ${Date.now() - requestSentAt} ms`);
                expect(msgController.cancelRequestingFileList(CARTA.FileListType.Image)).toBe(true);

                const response = await msgController.getFileList(
                    assertItem.otherFolder.directory,
                    assertItem.otherFolder.filterMode
                );
                logNow(
                    `FILE_LIST_RESPONSE of "${assertItem.otherFolder.directory}" ${Date.now() - requestSentAt} ms after the stopped request`
                );
                expect(response.success).toBe(true);
                expect(relativeDirectory(response.directory)).toEqual(
                    relativeDirectory(assertItem.otherFolder.directory)
                );
                expect(Date.now() - requestSentAt).toBeLessThan(listingMs);
            },
            OPEN_LARGE_FILES_TIMEOUT
        );

        test(
            `no FILE_LIST_RESPONSE should arrive for the stopped listing, even after twice the time a whole listing takes`,
            async () => {
                expect(stoppedListing).toBeDefined();
                await sleep(Math.max(0, requestSentAt + 2 * listingMs + 1000 - Date.now()));
                expect(stoppedListing.state).toEqual('pending');
            },
            3 * OPEN_LARGE_FILES_TIMEOUT
        );
    });

    test(
        `FILE_LIST_REQUEST of "${LARGE_FILES_SUBDIRECTORY}" again should run to the end, with every file`,
        async () => {
            // Another listing would only keep the backend busy for the tests which follow
            expect(fileCount).toBeDefined();
            const listing = await listWithProgress(
                assertItem.largeFolder.directory,
                assertItem.largeFolder.filterMode,
                OPEN_LARGE_FILES_TIMEOUT
            );
            expect(listing.response.success).toBe(true);
            expect(listing.response.files.length).toEqual(fileCount);
        },
        OPEN_LARGE_FILES_TIMEOUT + PROGRESS_SETTLE_MS + STOP_MARGIN_MS
    );

    test(
        `FILE_LIST_REQUEST of "${TEST_SUBDIRECTORY}" should succeed within ${LIST_FILE_TIMEOUT} ms`,
        async () => {
            const response = await msgController.getFileList(
                assertItem.otherFolder.directory,
                assertItem.otherFolder.filterMode
            );
            expect(response.success).toBe(true);
            expect(relativeDirectory(response.directory)).toEqual(relativeDirectory(assertItem.otherFolder.directory));
        },
        LIST_FILE_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
