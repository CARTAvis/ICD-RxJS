import { CARTA } from 'carta-protobuf';
import { MessageController } from './MessageController';

/**
 * Steps and assertions shared by the FILE_LIST_PROGRESS tests.
 *
 * While it lists a folder, the backend sends LIST_PROGRESS once the listing has run for more than
 * 5 whole seconds (FILE_LIST_FIRST_PROGRESS_AFTER_SECS), then each time more than 2 whole seconds
 * have passed since the last one (FILE_LIST_PROGRESS_INTERVAL_SECS). A listing which ends sooner
 * sends none, so whether a listing sends any depends on how fast the machine lists the folder.
 */

/** A LIST_PROGRESS and when it arrived, in ms after the FILE_LIST_REQUEST was sent */
export interface TimedProgress {
    progress: CARTA.ListProgress;
    arrivedMs: number;
    /** Whether the FILE_LIST_RESPONSE had already arrived */
    afterResponse: boolean;
}

export interface TimedListing {
    response: CARTA.IFileListResponse;
    progress: TimedProgress[];
    /** ms from the FILE_LIST_REQUEST to the FILE_LIST_RESPONSE */
    elapsedMs: number;
}

/** The first LIST_PROGRESS cannot come before the listing has run 6 s; leave 1 s for timer jitter */
export const FIRST_PROGRESS_AFTER_MS = 5000;
/** A listing this long has to have sent at least one LIST_PROGRESS */
export const PROGRESS_EXPECTED_AFTER_MS = 7000;

/** The file types a listing in Content or Extension mode may hold */
export const IMAGE_FILE_TYPES = [CARTA.FileType.FITS, CARTA.FileType.CASA, CARTA.FileType.MIRIAD, CARTA.FileType.HDF5];

/** Time the jest test needs beyond a listing's own limit, to send STOP_FILE_LIST and fail cleanly */
export const STOP_MARGIN_MS = 5000;

/**
 * Write a line to stdout at once. Jest holds console.log output until the test file ends, and loses
 * it if CI cancels the job first, which is when it is needed most.
 */
export function logNow(line: string) {
    process.stdout.write(`[FILE_LIST] ${new Date().toISOString()} ${line}\n`);
}

/**
 * FILE_LIST_REQUEST, after subscribing to LIST_PROGRESS, recording each message and when it came,
 * and logging each one as it arrives.
 *
 * If no FILE_LIST_RESPONSE arrives within timeoutMs, send STOP_FILE_LIST and reject. The backend
 * goes on listing after the client gives up, and lists one folder at a time for every session, so an
 * abandoned listing would hold up every later FILE_LIST_REQUEST, of any folder, until it ends. Give
 * the jest test timeoutMs + STOP_MARGIN_MS, so that this runs before jest times the test out.
 */
export async function listWithProgress(
    directory: string,
    filterMode: CARTA.FileListFilterMode,
    timeoutMs: number
): Promise<TimedListing> {
    const msgController = MessageController.Instance;
    const progress: TimedProgress[] = [];
    const mode = CARTA.FileListFilterMode[filterMode];
    let responded = false;
    let timer: ReturnType<typeof setTimeout>;
    const start = Date.now();
    const subscription = msgController.listProgressStream.subscribe((message) => {
        const arrivedMs = Date.now() - start;
        progress.push({ progress: message, arrivedMs, afterResponse: responded });
        logNow(
            `LIST_PROGRESS of "${directory}" (${mode}): ${message.checkedCount}/${message.totalCount} at ${arrivedMs} ms`
        );
    });
    logNow(`FILE_LIST_REQUEST of "${directory}" (${mode}), allowed ${timeoutMs} ms`);
    const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            logNow(`no FILE_LIST_RESPONSE of "${directory}" (${mode}) after ${timeoutMs} ms; sending STOP_FILE_LIST`);
            msgController.cancelRequestingFileList(CARTA.FileListType.Image);
            reject(
                new Error(
                    `No FILE_LIST_RESPONSE of "${directory}" within ${timeoutMs} ms, after ${progress.length} LIST_PROGRESS; sent STOP_FILE_LIST`
                )
            );
        }, timeoutMs);
    });
    try {
        const response = await Promise.race([msgController.getFileList(directory, filterMode), timedOut]);
        responded = true;
        const elapsedMs = Date.now() - start;
        logNow(
            `FILE_LIST_RESPONSE of "${directory}" (${mode}) after ${elapsedMs} ms and ${progress.length} LIST_PROGRESS`
        );
        return { response, progress, elapsedMs };
    } finally {
        clearTimeout(timer);
        subscription.unsubscribe();
    }
}

/**
 * Every LIST_PROGRESS of a listing has to be about image files, count the same entries, check
 * more of them each time, give the fraction checked as its percentage, and come before the
 * FILE_LIST_RESPONSE, no sooner than the backend's first report. A listing long enough has to
 * have sent at least one.
 */
export function assertListProgress(listing: TimedListing, maxTotalCount: number) {
    const messages = listing.progress;
    if (listing.elapsedMs >= PROGRESS_EXPECTED_AFTER_MS) {
        expect(messages.length).toBeGreaterThan(0);
    }
    messages.forEach(({ progress, arrivedMs, afterResponse }, index) => {
        expect(afterResponse).toBe(false);
        expect(progress.fileListType).toEqual(CARTA.FileListType.Image);
        expect(progress.totalCount).toEqual(messages[0].progress.totalCount);
        expect(progress.totalCount).toBeGreaterThan(0);
        expect(progress.totalCount).toBeLessThanOrEqual(maxTotalCount);
        expect(progress.checkedCount).toBeGreaterThan(index ? messages[index - 1].progress.checkedCount : 0);
        expect(progress.checkedCount).toBeLessThanOrEqual(progress.totalCount);
        expect(progress.percentage).toBeCloseTo(progress.checkedCount / progress.totalCount, 6);
        if (index === 0) {
            expect(arrivedMs).toBeGreaterThanOrEqual(FIRST_PROGRESS_AFTER_MS);
        }
    });
}

/** All names in a listing, files and subdirectories */
export function entryNames(response: CARTA.IFileListResponse): string[] {
    return [...response.files.map((file) => file.name), ...response.subdirectories.map((dir) => dir.name)];
}

/** The requested directory as the backend echoes it: relative to the top folder */
export function relativeDirectory(directory: string): string {
    return directory.replace(/^\/+/, '');
}
