import { CARTA } from 'carta-protobuf';
import { MessageController } from './MessageController';
import { QUIET_TIME } from './CommonHelpers';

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

/** A LIST_PROGRESS sent under the id of another request than the listing's own */
export interface StrayProgress {
    requestId: number;
    progress: CARTA.ListProgress;
    arrivedMs: number;
}

export interface TimedListing {
    requestId: number;
    response: CARTA.IFileListResponse;
    /** The LIST_PROGRESS sent under this listing's request id, until PROGRESS_SETTLE_MS after the response */
    progress: TimedProgress[];
    /** Any LIST_PROGRESS sent under another request id in that time; there should be none */
    strayProgress: StrayProgress[];
    /** ms from the FILE_LIST_REQUEST to the FILE_LIST_RESPONSE */
    elapsedMs: number;
}

/** The first LIST_PROGRESS cannot come before the listing has run 6 s; leave 1 s for timer jitter */
export const FIRST_PROGRESS_AFTER_MS = 5000;

/**
 * How long LIST_PROGRESS is still watched for after FILE_LIST_RESPONSE, so that one sent late, under
 * this listing's id or another, is caught rather than left for the next listing to receive.
 */
export const PROGRESS_SETTLE_MS = QUIET_TIME;

/**
 * A listing which is past its limit but sent LIST_PROGRESS within this long is still making progress.
 * The backend reports about every 3 s (whenever more than 2 whole seconds have passed).
 */
export const PROGRESS_STALL_MS = 10000;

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
 * FILE_LIST_REQUEST, after subscribing to LIST_PROGRESS, recording each message, when it came and the
 * request id it was sent under, and logging each one as it arrives. After FILE_LIST_RESPONSE, keep
 * watching for PROGRESS_SETTLE_MS, so that a LIST_PROGRESS sent after the response is caught.
 *
 * If no FILE_LIST_RESPONSE arrives within timeoutMs, the listing may go on while it is still making
 * progress, that is while its last LIST_PROGRESS came less than PROGRESS_STALL_MS ago, but no longer
 * than maxTimeoutMs in all. Once it runs out of time, send STOP_FILE_LIST and reject. The backend goes
 * on listing after the client gives up, and lists one folder at a time for every session, so an
 * abandoned listing would hold up every later FILE_LIST_REQUEST, of any folder, until it ends. Give the
 * jest test maxTimeoutMs + PROGRESS_SETTLE_MS + STOP_MARGIN_MS, so that this runs before jest times the
 * test out.
 */
export async function listWithProgress(
    directory: string,
    filterMode: CARTA.FileListFilterMode,
    timeoutMs: number,
    maxTimeoutMs: number = timeoutMs
): Promise<TimedListing> {
    const msgController = MessageController.Instance;
    const progress: TimedProgress[] = [];
    const strayProgress: StrayProgress[] = [];
    const mode = CARTA.FileListFilterMode[filterMode];
    let requestId = -1;
    let responded = false;
    let timer: ReturnType<typeof setTimeout>;
    const start = Date.now();
    const subscription = msgController.listProgressEventStream.subscribe((event) => {
        const arrivedMs = Date.now() - start;
        const message = event.progress;
        if (event.requestId === requestId) {
            progress.push({ progress: message, arrivedMs, afterResponse: responded });
        } else {
            strayProgress.push({ requestId: event.requestId, progress: message, arrivedMs });
        }
        logNow(
            `LIST_PROGRESS of request ${event.requestId} ("${directory}" (${mode}) is request ${requestId}): ${message.checkedCount}/${message.totalCount} at ${arrivedMs} ms${responded ? ', after the response' : ''}`
        );
    });
    const request = msgController.requestFileList(directory, filterMode);
    requestId = request.requestId;
    logNow(
        `FILE_LIST_REQUEST ${requestId} of "${directory}" (${mode}), allowed ${timeoutMs} ms${maxTimeoutMs > timeoutMs ? `, or up to ${maxTimeoutMs} ms while making progress` : ''}`
    );
    const timedOut = new Promise<never>((_, reject) => {
        const giveUp = (why: string) => {
            logNow(`no FILE_LIST_RESPONSE of "${directory}" (${mode}) ${why}; sending STOP_FILE_LIST`);
            msgController.cancelRequestingFileList(CARTA.FileListType.Image);
            reject(
                new Error(
                    `No FILE_LIST_RESPONSE of "${directory}" ${why}, after ${progress.length} LIST_PROGRESS; sent STOP_FILE_LIST`
                )
            );
        };
        const check = () => {
            const now = Date.now();
            const last = progress[progress.length - 1];
            const lastAt = last ? start + last.arrivedMs : undefined;
            if (now - start >= maxTimeoutMs) {
                giveUp(`after ${now - start} ms, the most allowed (${maxTimeoutMs} ms)`);
            } else if (lastAt === undefined || now - lastAt > PROGRESS_STALL_MS) {
                giveUp(
                    `after ${now - start} ms, with no LIST_PROGRESS in the last ${PROGRESS_STALL_MS} ms (allowed ${timeoutMs} ms)`
                );
            } else {
                const next = Math.min(lastAt + PROGRESS_STALL_MS, start + maxTimeoutMs) - now + 1;
                logNow(
                    `"${directory}" (${mode}) is past ${timeoutMs} ms but still sending LIST_PROGRESS (${last.progress.checkedCount}/${last.progress.totalCount}); waiting on`
                );
                timer = setTimeout(check, next);
            }
        };
        timer = setTimeout(check, timeoutMs);
    });
    try {
        const response = await Promise.race([request.response, timedOut]);
        responded = true;
        const elapsedMs = Date.now() - start;
        logNow(
            `FILE_LIST_RESPONSE ${requestId} of "${directory}" (${mode}) after ${elapsedMs} ms and ${progress.length} LIST_PROGRESS`
        );
        clearTimeout(timer);
        await new Promise((resolve) => setTimeout(resolve, PROGRESS_SETTLE_MS));
        return { requestId, response, progress, strayProgress, elapsedMs };
    } finally {
        clearTimeout(timer);
        subscription.unsubscribe();
    }
}

/**
 * Every LIST_PROGRESS of a listing has to be about image files, count the same entries, check more of
 * them each time, give the fraction checked as its percentage, and come before the FILE_LIST_RESPONSE,
 * no sooner than the backend's first report. None may come under another request id.
 *
 * A listing is not required to have sent any: the backend starts its clock only once it has counted
 * the folder's entries, so how long the client waited does not show how long the timed part ran.
 */
export function assertListProgress(listing: TimedListing, maxTotalCount: number) {
    const messages = listing.progress;
    expect(
        listing.strayProgress.map(
            ({ requestId, progress, arrivedMs }) =>
                `request ${requestId}: ${progress.checkedCount}/${progress.totalCount} at ${arrivedMs} ms`
        )
    ).toEqual([]);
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

/**
 * A directory as the backend echoes it: relative to the top-level folder, with no leading "/". A
 * request's directory, once assertBasePath has prefixed it, gives the directory the response has to
 * echo, wherever the base folder is.
 */
export function relativeDirectory(directory: string): string {
    return directory.replace(/^\/+/, '');
}
