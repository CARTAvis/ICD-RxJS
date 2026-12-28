import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import {
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { MessageController } from './MessageController';

/**
 * Cursor profiles of an HDF5 image at a mip that is not a power of two. The file stores averages for
 * the powers of two only, and the backend answers with those of the next lower one that halving gives.
 */
const controller = MessageController.Instance;
const FILE = 'M17_SWex.hdf5';

async function profileX(mip: number): Promise<CARTA.ISpatialProfile> {
    const received = firstValueFrom(
        controller.spatialProfileStream.pipe(
            filter(({ profiles }) => profiles.length === 1),
            timeout(READ_FILE_TIMEOUT)
        )
    );
    controller.setSpatialRequirements({
        fileId: 0,
        regionId: 0,
        spatialProfiles: [{ coordinate: 'x', mip, start: 0, end: 640 }],
    });
    return (await received).profiles[0];
}

describe('CURSOR_SPATIAL_HDF5_MIP: mips that are not a power of two', () => {
    beforeEach(async () => {
        await controller.connect(TEST_SERVER_URL);
        const { directory } = await controller.getFileList('$BASE', 0);
        await controller.loadFile({
            directory: `${directory}/${TEST_SUBDIRECTORY}`,
            file: FILE,
            hdu: '0',
            fileId: 0,
            renderMode: CARTA.RenderMode.RASTER,
        });
        controller.setCursor(0, 320, 400);
    }, CONNECTION_TIMEOUT + OPEN_FILE_TIMEOUT);
    afterEach(() => controller.closeConnection());

    test.each([3, 6, 12])(
        'The profile at mip %i has the values of mip 2',
        async (mip) => {
            const expected = await profileX(2);
            expect(expected.rawValuesFp32.length).toBe(4 * 320);
            const profile = await profileX(mip);
            expect(profile.mip).toBe(2);
            expect(profile.rawValuesFp32).toEqual(expected.rawValuesFp32);
        },
        3 * READ_FILE_TIMEOUT
    );
});
