import { CARTA } from 'carta-protobuf';
import { MessageController } from './MessageController';
import config from './config.json';

/**
 * Settings and steps which are shared by test files of unrelated features, so that neither a
 * test file nor a feature helper such as CloseFileHelpers or CatalogHelpers has to read
 * config.json or carry a copy of its own.
 */

export const TEST_SERVER_URL: string = config.serverURL0;
export const TEST_SUBDIRECTORY: string = config.path.QA;
export const LARGE_FILES_SUBDIRECTORY: string = config.path.large_files;
export const REGION_SUBDIRECTORY: string = config.path.region;
export const SAVE_SUBDIRECTORY: string = config.path.save;
export const CATALOG_LARGE_SUBDIRECTORY: string = config.path.catalogLarge;
export const CATALOG_ARTIFICIAL_SUBDIRECTORY: string = config.path.catalogArtificial;
export const CONNECTION_TIMEOUT: number = config.timeout.connection;
export const LIST_FILE_TIMEOUT: number = config.timeout.listFile;
export const OPEN_FILE_TIMEOUT: number = config.timeout.openFile;
export const READ_FILE_TIMEOUT: number = config.timeout.readFile;
export const READ_LARGE_IMAGE_TIMEOUT: number = config.timeout.readLargeImage;
export const OPEN_LARGE_FILES_TIMEOUT: number = config.timeout.openLargeFiles;
/** The first listing of a large folder, which may find the file system cache cold */
export const LIST_LARGE_FOLDER_COLD_TIMEOUT: number = config.timeout.listLargeFolderCold;
/** How long that listing may go on past LIST_LARGE_FOLDER_COLD_TIMEOUT while it still sends LIST_PROGRESS */
export const LIST_LARGE_FOLDER_COLD_MAX_TIMEOUT: number = config.timeout.listLargeFolderColdMax;
export const OPEN_CATALOG_LARGE_TIMEOUT: number = config.timeout.openCatalogLarge;
export const PLAY_ANIMATOR_TIMEOUT: number = config.timeout.playAnimator;
export const CONCAT_STOKES_TIMEOUT: number = config.timeout.concatStokes;
export const CHANGE_CHANNEL_TIMEOUT: number = config.timeout.changeChannel;
export const CONTOUR_TIMEOUT: number = config.timeout.contour;
// For an image as large as h_m51_b_s05_drz_sci.fits (8600 x 12200), where one level takes CI's
// sanitizer build 20-40 s to trace
export const CONTOUR_LARGE_TIMEOUT: number = config.timeout.contourLarge;
export const MOMENT_TIMEOUT: number = config.timeout.moment;
export const PV_TIMEOUT: number = config.timeout.pvRequest;
export const PLAY_IMAGES_TIMEOUT: number = config.timeout.playImages;
export const SAVE_FILE_TIMEOUT: number = config.timeout.saveFile;
// For the profiles which one SET_CURSOR, or one change of profile requirements, draws
export const CURSOR_TIMEOUT: number = config.timeout.mouseEvent;
export const IMPORT_REGION_TIMEOUT: number = config.timeout.import;
export const EXPORT_REGION_TIMEOUT: number = config.timeout.export;
export const SET_REGION_TIMEOUT: number = config.timeout.region;
export const SPATIAL_PROFILE_TIMEOUT: number = config.timeout.spatralProfile;
// Also used for REGION_STATS_DATA, which is computed over the same pixels as a region's spectral profile
export const SPECTRAL_PROFILE_TIMEOUT: number = config.timeout.spectralProfile;
export const VECTOR_OVERLAY_TIMEOUT: number = config.timeout.vectorOverlay;
// How long silence is waited for, where a request draws no acknowledgement of its own and the
// only thing which can be observed after it is that nothing arrives.
export const QUIET_TIME: number = config.timeout.messageEvent;
export const IMAGE_FITTING_TIMEOUT: number = config.timeout.imageFitting;

/** Unique to this test file's run: the time it started and its process id */
const RUN_ID = `${Date.now().toString(36)}_${process.pid.toString(36)}`;

/**
 * The name with a suffix unique to this run before its extension, e.g. "regions_<run>.reg". There is
 * no message to delete a file, so a file written in an earlier run is left behind: a file written
 * under a fresh name (a region export or a saved image) is read back only if this run wrote it.
 */
export function runFileName(name: string): string {
    const dot = name.lastIndexOf('.');
    return `${name.slice(0, dot)}_${RUN_ID}${name.slice(dot)}`;
}

/**
 * Resolve "$BASE" and prepend it to the directory of every request given. The requests are
 * modified in place, so a file which registers more than one describe block has to pass each
 * of them once only.
 */
export async function assertBasePath(requests: { directory?: string }[]) {
    const fileListResponse = await MessageController.Instance.getFileList('$BASE', 0);
    const basepath = fileListResponse.directory;
    requests.forEach((request) => {
        request.directory = basepath + '/' + request.directory;
    });
}

/** Each case gets its own request because assertBasePath updates the directory in place. */
export function imageFormats(
    name: 'M17_SWex' | 'HH211_IQU' | 'HD163296_CO_2_1' | 'M17_SWex-channel0-addOneGaussian'
): CARTA.IOpenFile[] {
    return ['fits', 'image', 'hdf5'].map((extension) => ({
        directory: TEST_SUBDIRECTORY,
        file: `${name}.${extension}`,
        fileId: 0,
        hdu: '0',
        renderMode: CARTA.RenderMode.RASTER,
    }));
}
