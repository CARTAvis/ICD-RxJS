import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    CONNECTION_TIMEOUT,
    LIST_FILE_TIMEOUT,
    SAVE_SUBDIRECTORY,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { relativeDirectory } from './FileListHelpers';

/**
 * FILE_LIST_REQUEST of the folders the file browser walks through, and of paths it cannot list.
 *
 * Directories are compared as the backend echoes them: relative to its top-level folder, with no
 * leading "/". The base folder ($BASE) may itself be a subfolder of the top-level folder, so the
 * folders below it are requested, and compared, with the base folder's path in front.
 *
 * In the default filter mode (Content) the backend lists images only, and lists an image which is a
 * folder (CASA, MIRIAD) as a file of its type, not as a folder to open.
 *
 * A request for a path which cannot be listed has to fail with a message which says why, and which
 * names the path as it was requested. Those paths are below the base folder, so they are echoed the
 * same whatever the top-level folder is.
 *
 * ".." must not leave the top-level folder. Under a top-level folder such as /images it is a forbidden
 * path; under the default top-level folder "/", ".." of "/" is "/" itself, which is allowed. Either way
 * it may not list anything but the top-level folder.
 */
interface ExpectedFile {
    name: string;
    type: CARTA.FileType;
    /** Omitted for an image which is a folder, whose size the backend sums from its files */
    size?: number;
    /**
     * For a FITS file, the bytes of its data, padded to whole blocks, in place of an exact size. The
     * header in front of the data varies between copies of the same image: M17_SWex.fits is 67 blocks
     * longer where its 2315 HISTORY cards were kept than where they were stripped.
     */
    fitsDataBytes?: number;
}

/** A FITS file is made of blocks of this many bytes */
const FITS_BLOCK = 2880;

interface FailingList {
    title: string;
    /** Below the base folder, so requested with the base folder's path in front */
    directory: string;
    /** The message, given the directory as requested */
    message: (directory: string) => string;
}

/** The four formats of M17_SWex, which most of the tests open */
const M17_FILES: ExpectedFile[] = [
    // 640 x 800 pixels x 25 channels of float32, padded to 17778 blocks
    { name: 'M17_SWex.fits', type: CARTA.FileType.FITS, fitsDataBytes: 17778 * FITS_BLOCK },
    { name: 'M17_SWex.image', type: CARTA.FileType.CASA },
    { name: 'M17_SWex.miriad', type: CARTA.FileType.MIRIAD },
    { name: 'M17_SWex.hdf5', type: CARTA.FileType.HDF5, size: 185333128 },
];

/** Folders under the test folder which other tests read from */
const TEST_SUBFOLDERS = ['regionTest', 'carta_artificial_catalog'];

const FAILING_LISTS: FailingList[] = [
    {
        title: 'a folder which does not exist',
        directory: `${TEST_SUBDIRECTORY}/unknown/path`,
        message: (directory) => `File list failed: Directory ${directory} does not exist.`,
    },
    {
        title: 'a FITS file',
        directory: `${TEST_SUBDIRECTORY}/M17_SWex.fits`,
        message: (directory) => `File list failed: requested path ${directory} is not a directory.`,
    },
];

/** The names of the folders and files a listing gives, sorted */
function entryNames(response: CARTA.IFileListResponse) {
    const names = (entries: { name?: string }[]) => entries.map((entry) => entry.name).sort();
    return { folders: names(response.subdirectories), files: names(response.files) };
}

/** The folder a directory is in, e.g. "set_QA" for "set_QA/tmp" */
function parentOf(directory: string): string {
    return directory.slice(0, directory.lastIndexOf('/'));
}

describe('GET_FILELIST: Testing the file list of the base folder, of folders below it, and of paths which cannot be listed', () => {
    const msgController = MessageController.Instance;
    let basePath: string;
    let testFolder: CARTA.IFileListResponse;

    /** A directory below the base folder, as it has to be requested and as it is echoed */
    const belowBase = (directory: string) => relativeDirectory(`${basePath}/${directory}`);

    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(
        `FILE_LIST_RESPONSE of "$BASE" should arrive within ${LIST_FILE_TIMEOUT} ms, with the folder "${TEST_SUBDIRECTORY}"`,
        async () => {
            const response = await msgController.getFileList('$BASE', CARTA.FileListFilterMode.Content);
            expect(response.success).toBe(true);
            expect(response.message ?? '').toEqual('');
            expect(response.subdirectories.map((folder) => folder.name)).toContain(TEST_SUBDIRECTORY);
            basePath = response.directory;
        },
        LIST_FILE_TIMEOUT
    );

    test(
        `FILE_LIST_RESPONSE of "${TEST_SUBDIRECTORY}" should arrive within ${LIST_FILE_TIMEOUT} ms, with its directory and parent`,
        async () => {
            expect(basePath).toBeDefined();
            testFolder = await msgController.getFileList(
                belowBase(TEST_SUBDIRECTORY),
                CARTA.FileListFilterMode.Content
            );
            expect(testFolder.success).toBe(true);
            expect(testFolder.message ?? '').toEqual('');
            expect(relativeDirectory(testFolder.directory)).toEqual(belowBase(TEST_SUBDIRECTORY));
            // The base folder is the parent; at the top-level folder, the backend gives "."
            expect(relativeDirectory(testFolder.parent)).toEqual(relativeDirectory(basePath) || '.');
        },
        LIST_FILE_TIMEOUT
    );

    test(`"${TEST_SUBDIRECTORY}" should hold ${M17_FILES.map((file) => file.name).join(', ')} as files of their types`, () => {
        expect(testFolder).toBeDefined();
        M17_FILES.forEach((expected) => {
            const file = testFolder.files.find((entry) => entry.name === expected.name);
            expect(file).toBeDefined();
            expect(CARTA.FileType[file.type]).toEqual(CARTA.FileType[expected.type]);
            if (expected.size !== undefined) {
                expect(Number(file.size)).toEqual(expected.size);
            }
            if (expected.fitsDataBytes !== undefined) {
                // Whole blocks: the data, and a header of at least one block
                expect(Number(file.size) % FITS_BLOCK).toEqual(0);
                expect(Number(file.size)).toBeGreaterThan(expected.fitsDataBytes);
            }
        });
    });

    test(`"${TEST_SUBDIRECTORY}" should hold the folders ${TEST_SUBFOLDERS.join(', ')}, and no image among its folders`, () => {
        expect(testFolder).toBeDefined();
        const folders = testFolder.subdirectories.map((folder) => folder.name);
        expect(folders).toEqual(expect.arrayContaining(TEST_SUBFOLDERS));
        M17_FILES.forEach((file) => expect(folders).not.toContain(file.name));
    });

    test(
        `FILE_LIST_RESPONSE of the save folder "${SAVE_SUBDIRECTORY}" should arrive within ${LIST_FILE_TIMEOUT} ms, with its directory and parent`,
        async () => {
            expect(basePath).toBeDefined();
            const response = await msgController.getFileList(
                belowBase(SAVE_SUBDIRECTORY),
                CARTA.FileListFilterMode.Content
            );
            expect(response.success).toBe(true);
            expect(relativeDirectory(response.directory)).toEqual(belowBase(SAVE_SUBDIRECTORY));
            expect(relativeDirectory(response.parent)).toEqual(belowBase(parentOf(SAVE_SUBDIRECTORY)));
        },
        LIST_FILE_TIMEOUT
    );

    FAILING_LISTS.forEach((failing) => {
        test(
            `FILE_LIST_REQUEST of ${failing.title}, "${failing.directory}", should fail within ${LIST_FILE_TIMEOUT} ms with "${failing.message(failing.directory)}"`,
            async () => {
                expect(basePath).toBeDefined();
                const directory = belowBase(failing.directory);
                await expect(msgController.getFileList(directory, CARTA.FileListFilterMode.Content)).rejects.toEqual(
                    failing.message(directory)
                );
            },
            LIST_FILE_TIMEOUT
        );
    });

    test(
        `FILE_LIST_REQUEST of "..", above the top-level folder, should fail within ${LIST_FILE_TIMEOUT} ms with "File list failed: Forbidden path.", or, if the top-level folder is "/", list it`,
        async () => {
            const topFolder = await msgController.getFileList('.', CARTA.FileListFilterMode.Content);
            expect(topFolder.success).toBe(true);
            let above: CARTA.IFileListResponse;
            try {
                above = await msgController.getFileList('..', CARTA.FileListFilterMode.Content);
            } catch (message) {
                expect(message).toEqual('File list failed: Forbidden path.');
                return;
            }
            // Only ".." of "/" is allowed, and it is "/" again: a listing of anything else left the top-level folder
            expect(entryNames(above)).toEqual(entryNames(topFolder));
        },
        LIST_FILE_TIMEOUT * 2
    );

    afterAll(() => msgController.closeConnection());
});
