import { CARTA } from 'carta-protobuf';
import { Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    runFileName,
    SAVE_FILE_TIMEOUT,
    SAVE_SUBDIRECTORY,
} from './CommonHelpers';

/**
 * Steps and assertions shared by the SAVE_IMAGE tests: save an image with SAVE_FILE, open the saved
 * file, and check its shape, header and pixels.
 *
 * The pixels are checked through REGION_STATS_DATA of the whole image (region -1): for each plane
 * listed, the number of finite pixels, their sum, minimum and maximum have to be those of the plane
 * of the source image it was cut from. The expected values were computed from the source FITS files.
 *
 * Each image is saved under a name unique to the run (runFileName), so that it is read back only if
 * this run wrote it: there is no message to delete a file, and the one an earlier run saved under the
 * same name would otherwise pass the checks whether or not this run's save wrote anything.
 */

/** The statistics of one plane of an image: its finite pixels, their sum, minimum and maximum */
export interface PlaneStats {
    channel: number;
    stokes: number;
    numPixels: number;
    sum: number;
    min: number;
    max: number;
}

export interface ExpectedImage {
    shape: number[];
    /** Header entries which have to have these values, e.g. CRPIX1 */
    headerEntries?: { [name: string]: string };
    /** Computed entries which have to have these values, e.g. "Stokes coverage" */
    computedEntries?: { [name: string]: string };
    planes: PlaneStats[];
}

export interface SaveCase {
    /**
     * SAVE_FILE, without output_file_directory, which is the save folder. The image is saved under
     * output_file_name with a suffix unique to the run.
     */
    saveFile: CARTA.ISaveFile;
    /** The file id the saved image is opened with */
    openFileId: number;
    expected: ExpectedImage;
}

/** The header entries of a save which keeps the spectral axis of M17_SWex as it is */
export const M17_SPECTRAL_HEADER = { RESTFRQ: '8.675429000000E+10', SPECSYS: 'LSRK' };

const STATS_TYPES = [CARTA.StatsType.NumPixels, CARTA.StatsType.Sum, CARTA.StatsType.Min, CARTA.StatsType.Max];
const SUM_RELATIVE_TOLERANCE = 1e-9;

/** OPEN_FILE, after subscribing to the REGION_HISTOGRAM_DATA which follows it */
export async function openImage(openFile: CARTA.IOpenFile): Promise<CARTA.IOpenFileAck> {
    const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
    const openFileAck = await MessageController.Instance.loadFile(openFile);
    await regionHistogramDataStream;
    return openFileAck;
}

let saveDirectoryPromise: Promise<string> | undefined;

/**
 * The save folder under the backend's base folder, as a directory relative to its top-level folder,
 * which is how both SAVE_FILE and OPEN_FILE take a directory. The save and the read-back use this one
 * directory, so they find the same file wherever the base folder is. The DS9 region exports, whose
 * directories assertBasePath prefixes the same way, write to the same folder.
 */
export function saveDirectory(): Promise<string> {
    if (!saveDirectoryPromise) {
        saveDirectoryPromise = MessageController.Instance.getFileList('$BASE', 0).then(
            (response) => `${response.directory}/${SAVE_SUBDIRECTORY}`
        );
    }
    return saveDirectoryPromise;
}

/**
 * SAVE_FILE to the save folder, under saveFile.outputFileName as it is. The rest frequency is NaN
 * unless given, as the frontend sends it when the user has not changed it: any other value, 0
 * included, replaces the rest frequency of the image. MessageController rejects a failed save with its
 * SAVE_FILE_ACK.
 */
export async function saveImage(saveFile: CARTA.ISaveFile, overwrite: boolean = true): Promise<CARTA.ISaveFileAck> {
    return MessageController.Instance.saveFile(
        saveFile.fileId,
        await saveDirectory(),
        saveFile.outputFileName,
        saveFile.outputFileType,
        saveFile.regionId ?? 0,
        saveFile.channels ?? [],
        saveFile.stokes ?? [],
        saveFile.keepDegenerate ?? true,
        saveFile.restFreq ?? NaN,
        overwrite
    );
}

/**
 * OPEN_FILE of an image in the save folder. The file info has to name the file and give the type it
 * was saved as: the other checks can all pass on an image written in the wrong format.
 */
export async function openSavedImage(
    fileName: string,
    fileType: CARTA.FileType,
    fileId: number
): Promise<CARTA.IOpenFileAck> {
    const openFileAck = await openImage({
        directory: await saveDirectory(),
        file: fileName,
        hdu: '',
        fileId,
        renderMode: CARTA.RenderMode.RASTER,
    });
    expect(openFileAck.success).toBe(true);
    expect(openFileAck.fileId).toEqual(fileId);
    expect(openFileAck.fileInfo.name).toEqual(fileName);
    expect(CARTA.FileType[openFileAck.fileInfo.type]).toEqual(CARTA.FileType[fileType]);
    return openFileAck;
}

/** The shape in the "Shape" computed entry, e.g. [640, 800, 25, 1] */
export function imageShape(openFileAck: CARTA.IOpenFileAck): number[] {
    const shape = computedEntry(openFileAck, 'Shape');
    const match = /^\[([^\]]*)\]/.exec(shape ?? '');
    return match ? match[1].split(',').map(Number) : [];
}

export function headerEntry(openFileAck: CARTA.IOpenFileAck, name: string): string | undefined {
    return openFileAck.fileInfoExtended.headerEntries.find((entry) => entry.name === name)?.value;
}

export function computedEntry(openFileAck: CARTA.IOpenFileAck, name: string): string | undefined {
    return openFileAck.fileInfoExtended.computedEntries.find((entry) => entry.name === name)?.value;
}

/**
 * The statistics of the whole image for each plane, in order. The first plane is the one the image
 * opened at, channel 0 and stokes 0, which SET_STATS_REQUIREMENTS returns; each other plane is
 * reached with SET_IMAGE_CHANNELS, as the frontend does, which sends its statistics.
 */
export async function collectPlaneStats(fileId: number, planes: PlaneStats[]): Promise<CARTA.RegionStatsData[]> {
    const msgController = MessageController.Instance;
    const collected: CARTA.RegionStatsData[] = [];
    let current = { channel: 0, stokes: 0 };

    const firstStream = Stream(CARTA.RegionStatsData, 1);
    msgController.setStatsRequirements({
        fileId,
        regionId: -1,
        statsConfigs: [{ coordinate: 'z', statsTypes: STATS_TYPES }],
    });
    const [first] = await firstStream;

    for (const plane of planes) {
        if (plane.channel === current.channel && plane.stokes === current.stokes) {
            collected.push(first);
            continue;
        }
        const statsStream = Stream(CARTA.RegionStatsData, 1);
        const rasterTileStream = Stream(CARTA.RasterTileData, 3);
        msgController.setChannels({
            fileId,
            channel: plane.channel,
            stokes: plane.stokes,
            requiredTiles: {
                fileId,
                tiles: [0],
                compressionType: CARTA.CompressionType.ZFP,
                compressionQuality: 11,
            },
        });
        const [stats] = await statsStream;
        await rasterTileStream;
        collected.push(stats);
        current = { channel: plane.channel, stokes: plane.stokes };
    }
    return collected;
}

export function assertPlaneStats(actual: CARTA.RegionStatsData, expected: PlaneStats) {
    const value = (type: CARTA.StatsType) => actual.statistics.find((stat) => stat.statsType === type)?.value;
    expect(actual.regionId).toEqual(-1);
    expect(actual.channel).toEqual(expected.channel);
    expect(actual.stokes).toEqual(expected.stokes);
    expect(value(CARTA.StatsType.NumPixels)).toEqual(expected.numPixels);
    expect(Math.abs(value(CARTA.StatsType.Sum) - expected.sum)).toBeLessThanOrEqual(
        Math.abs(expected.sum) * SUM_RELATIVE_TOLERANCE
    );
    expect(value(CARTA.StatsType.Min)).toEqual(expected.min);
    expect(value(CARTA.StatsType.Max)).toEqual(expected.max);
}

function describePlane(plane: PlaneStats): string {
    return `channel ${plane.channel}, stokes ${plane.stokes}: ${plane.numPixels} pixels, sum ${plane.sum}, min ${plane.min}, max ${plane.max}`;
}

/**
 * Register the steps of one save: SAVE_FILE, OPEN_FILE of the saved image, its shape and entries,
 * the statistics of its planes, and CLOSE_FILE, so the next save may overwrite the file.
 */
export function describeSavedImage(saveCase: SaveCase) {
    const msgController = MessageController.Instance;
    const { expected } = saveCase;
    const saveFile: CARTA.ISaveFile = {
        ...saveCase.saveFile,
        outputFileName: runFileName(saveCase.saveFile.outputFileName),
    };

    describe(`SAVE_FILE "${saveFile.outputFileName}"`, () => {
        let openFileAck: CARTA.IOpenFileAck;
        let planeStats: CARTA.RegionStatsData[];

        test(
            `SAVE_FILE_ACK should succeed within ${SAVE_FILE_TIMEOUT} ms, with no message`,
            async () => {
                const saveFileAck = await saveImage(saveFile);
                expect(saveFileAck.success).toBe(true);
                expect(saveFileAck.fileId).toEqual(saveFile.fileId);
                expect(saveFileAck.message ?? '').toEqual('');
            },
            SAVE_FILE_TIMEOUT
        );

        test(
            `the saved image should open as file ${saveCase.openFileId}, of type ${CARTA.FileType[saveFile.outputFileType]}, within ${OPEN_FILE_TIMEOUT} ms`,
            async () => {
                openFileAck = await openSavedImage(
                    saveFile.outputFileName,
                    saveFile.outputFileType,
                    saveCase.openFileId
                );
            },
            OPEN_FILE_TIMEOUT
        );

        test(`its shape should be [${expected.shape.join(', ')}]`, () => {
            expect(imageShape(openFileAck)).toEqual(expected.shape);
            expect(headerEntry(openFileAck, 'NAXIS')).toEqual(String(expected.shape.length));
        });

        const entries = { ...expected.headerEntries, ...expected.computedEntries };
        if (Object.keys(entries).length) {
            test(`its header should have ${Object.entries(entries)
                .map(([name, value]) => `${name} = ${value}`)
                .join(', ')}`, () => {
                Object.entries(expected.headerEntries ?? {}).forEach(([name, value]) => {
                    expect([name, headerEntry(openFileAck, name)]).toEqual([name, value]);
                });
                Object.entries(expected.computedEntries ?? {}).forEach(([name, value]) => {
                    expect([name, computedEntry(openFileAck, name)]).toEqual([name, value]);
                });
            });
        }

        test(
            `REGION_STATS_DATA of the whole image should arrive within ${READ_FILE_TIMEOUT} ms for each plane checked`,
            async () => {
                planeStats = await collectPlaneStats(saveCase.openFileId, expected.planes);
            },
            READ_FILE_TIMEOUT
        );

        expected.planes.forEach((plane, index) => {
            test(`${describePlane(plane)}`, () => {
                expect(planeStats[index].fileId).toEqual(saveCase.openFileId);
                assertPlaneStats(planeStats[index], plane);
            });
        });

        test(`CLOSE_FILE of the saved image`, () => {
            expect(msgController.closeFile(saveCase.openFileId)).toBe(true);
        });
    });
}
