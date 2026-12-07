import { CARTA } from 'carta-protobuf';
import { MessageController } from './MessageController';

/**
 * Shared steps for the CURSOR_* tests. A profile arrives as the bytes of a float array, so the tests
 * decode it the way the frontend does (ProtobufProcessing in Processed.ts) before checking anything
 * about it. Comparing the bytes themselves ties a test to how the backend happens to encode a value:
 * a NaN read from a FITS file and the NaN the backend writes itself are both NaN, but their bytes
 * differ.
 *
 * These are plain assertions rather than jest tests: the test titles and timeouts belong to the test
 * files, so that every test( ) a file registers can be read there.
 */

/**
 * A profile can hold thousands of values. Each check collects the offenders in a plain loop and asserts
 * once that there are none, reporting the first few if there are.
 */
function firstFew<T>(offenders: T[]): T[] {
    return offenders.slice(0, 10);
}

/**
 * The little-endian float32 values of raw_values_fp32. The bytes are copied first: a protobuf bytes
 * field is a view into the whole message buffer, at an offset which need not be a multiple of 4.
 */
export function decodeFp32(bytes: Uint8Array): Float32Array {
    if (bytes.length % 4 !== 0) {
        throw new Error(`raw_values_fp32 holds ${bytes.length} bytes, which is not a whole number of float32 values`);
    }
    return new Float32Array(bytes.slice().buffer);
}

/** The values of a spatial profile, as the frontend reads them. */
export function spatialProfileValues(profile: CARTA.ISpatialProfile): Float32Array {
    return decodeFp32(profile.rawValuesFp32 ?? new Uint8Array(0));
}

/**
 * The values of a spectral profile, as the frontend reads them: raw_values_fp64 when the backend
 * computed statistics in double precision, raw_values_fp32 otherwise. A cursor profile is pixel values,
 * which the backend sends as float32.
 */
export function spectralProfileValues(profile: CARTA.ISpectralProfile): Float64Array | Float32Array {
    const fp64 = profile.rawValuesFp64;
    if (fp64 && fp64.length) {
        if (fp64.length % 8 !== 0) {
            throw new Error(
                `raw_values_fp64 holds ${fp64.length} bytes, which is not a whole number of float64 values`
            );
        }
        return new Float64Array(fp64.slice().buffer);
    }
    return decodeFp32(profile.rawValuesFp32 ?? new Uint8Array(0));
}

/** The one profile of the given coordinate in a SPATIAL_PROFILE_DATA. */
export function spatialProfile(message: CARTA.ISpatialProfileData, coordinate: string): CARTA.ISpatialProfile {
    const profiles = (message.profiles ?? []).filter((profile) => profile.coordinate === coordinate);
    expect(profiles.length).toEqual(1);
    return profiles[0];
}

/**
 * The values have to be the expected ones, one for one. Exact equality, since a cursor profile is
 * pixel values passed through unchanged and the expected values are float32 values written out in
 * full; and NaN where the image is NaN, which toEqual( ) alone would accept anywhere in a long array
 * only by luck of reporting.
 */
export function assertSameValues(values: ArrayLike<number>, expected: ArrayLike<number>) {
    expect(values.length).toEqual(expected.length);
    const different: { index: number; value: number; expected: number }[] = [];
    for (let i = 0; i < Math.min(values.length, expected.length); i++) {
        const same = Number.isNaN(expected[i]) ? Number.isNaN(values[i]) : values[i] === expected[i];
        if (!same) {
            different.push({ index: i, value: values[i], expected: expected[i] });
        }
    }
    expect(firstFew(different)).toEqual([]);
}

/** One value, NaN-aware: toEqual( ) treats NaN as equal to NaN, but toBe( ) does not. */
export function assertSameValue(value: number, expected: number) {
    if (Number.isNaN(expected)) {
        expect(value).toBeNaN();
    } else {
        expect(value).toEqual(expected);
    }
}

/**
 * What a long profile is checked against when writing out every value would bury the test in numbers:
 * how many values are NaN, the sum of the others in index order, and a few values written out in full.
 * Together these change if any value moves, appears or disappears.
 */
export interface ProfileSummary {
    length: number;
    nanCount: number;
    finiteSum: number;
    samples: { [index: number]: number };
}

export function assertProfileSummary(values: ArrayLike<number>, summary: ProfileSummary) {
    expect(values.length).toEqual(summary.length);

    let nanCount = 0;
    let finiteSum = 0;
    for (let i = 0; i < values.length; i++) {
        if (Number.isNaN(values[i])) {
            nanCount++;
        } else {
            finiteSum += values[i];
        }
    }
    expect(nanCount).toEqual(summary.nanCount);
    // Added in the same order as the expected sum, so the two agree to the last few bits
    expect(finiteSum).toBeCloseTo(summary.finiteSum, 12);

    Object.entries(summary.samples).forEach(([index, expected]) => assertSameValue(values[Number(index)], expected));
}

/**
 * What a backend without a mipmap dataset sends for a profile requested at mip >= 2: the pixels are
 * taken in blocks of 2 * mip, and each block becomes the pair of its lowest and highest value, in the
 * order they occur, so that the plotted shape keeps its peaks (Frame::FillSpatialProfileData). A block
 * of NaN alone becomes a pair of NaN, and one with a single distinct value repeats it.
 *
 * The range is widened to whole blocks first: start and end are rounded up to a multiple of 2 * mip,
 * and the result holds 2 values per block between them.
 */
export function decimatedProfile(fullProfile: ArrayLike<number>, start: number, end: number, mip: number): number[] {
    const decimatedStart = Math.ceil(start / (mip * 2)) * 2;
    const decimatedEnd = Math.ceil(end / (mip * 2)) * 2;
    const fetchEnd = Math.min(decimatedEnd * mip, fullProfile.length);
    const fetchStart = Math.min(decimatedStart * mip, fetchEnd);

    const decimated: number[] = [];
    for (let blockStart = fetchStart; blockStart < fetchEnd; blockStart += mip * 2) {
        let minIndex = -1;
        let maxIndex = -1;
        for (let i = blockStart; i < Math.min(blockStart + mip * 2, fetchEnd); i++) {
            const value = fullProfile[i];
            if (Number.isNaN(value)) {
                continue;
            }
            if (minIndex < 0 || value < fullProfile[minIndex]) {
                minIndex = i;
            }
            if (maxIndex < 0 || value > fullProfile[maxIndex]) {
                maxIndex = i;
            }
        }
        if (minIndex < 0) {
            decimated.push(NaN, NaN);
        } else if (minIndex < maxIndex) {
            decimated.push(fullProfile[minIndex], fullProfile[maxIndex]);
        } else {
            decimated.push(fullProfile[maxIndex], fullProfile[minIndex]);
        }
    }
    return decimated.slice(0, decimatedEnd - decimatedStart);
}

/** What one cursor move, or one change of requirements, draws from the backend. */
export interface CursorResponse {
    spatial: CARTA.SpatialProfileData[];
    /** Every SPECTRAL_PROFILE_DATA, partial and final, in the order they arrived. */
    spectral: CARTA.SpectralProfileData[];
}

/**
 * Collect the response to a request: the given number of SPATIAL_PROFILE_DATA, and for each spectral
 * coordinate given, its messages up to the one reporting progress = 1. Call this before sending the
 * request: the streams have to be subscribed first, or a quick response arrives before anything is
 * listening.
 */
export function collectCursorResponse(
    spatialCount: number,
    spectralCoordinates: string[] = []
): Promise<CursorResponse> {
    const msgController = MessageController.Instance;
    const response: CursorResponse = { spatial: [], spectral: [] };
    const pendingCoordinates = new Set(spectralCoordinates);

    return new Promise((resolve) => {
        const done = () => response.spatial.length >= spatialCount && pendingCoordinates.size === 0;
        const finish = () => {
            if (done()) {
                spatialSubscription.unsubscribe();
                spectralSubscription.unsubscribe();
                resolve(response);
            }
        };
        const spatialSubscription = msgController.spatialProfileStream.subscribe((data) => {
            response.spatial.push(data);
            finish();
        });
        const spectralSubscription = msgController.spectralProfileStream.subscribe((data) => {
            response.spectral.push(data);
            if (data.progress === 1) {
                (data.profiles ?? []).forEach((profile) => pendingCoordinates.delete(profile.coordinate!));
            }
            finish();
        });
        finish();
    });
}

/** The final SPECTRAL_PROFILE_DATA of one coordinate, which has to be the only one reporting progress = 1. */
export function finalSpectralProfileData(response: CursorResponse, coordinate: string): CARTA.SpectralProfileData {
    const finals = response.spectral.filter(
        (data) => data.progress === 1 && (data.profiles ?? []).some((profile) => profile.coordinate === coordinate)
    );
    expect(finals.length).toEqual(1);
    return finals[0];
}

/**
 * A cursor spectral profile may be sent in parts while the backend reads the cube: each part reports
 * the share of channels read so far, so the progress of one coordinate never falls, and only its last
 * message reports 1.
 */
export function assertSpectralProgress(response: CursorResponse, coordinate: string) {
    const progress = response.spectral
        .filter((data) => (data.profiles ?? []).some((profile) => profile.coordinate === coordinate))
        .map((data) => data.progress);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[progress.length - 1]).toEqual(1);
    progress.slice(0, -1).forEach((value, index) => {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(1);
        if (index > 0) {
            expect(value).toBeGreaterThanOrEqual(progress[index - 1]);
        }
    });
}

/**
 * Send a request and check that the backend answers it with nothing at all within the given time.
 * The count is taken before sending, so an answer however quick is counted.
 */
export async function assertNoResponse(send: () => void, quietTime: number) {
    const msgController = MessageController.Instance;
    const countBefore = msgController.messageReceiving();
    send();
    await new Promise((resolve) => setTimeout(resolve, quietTime));
    expect(msgController.messageReceiving()).toEqual(countBefore);
}
