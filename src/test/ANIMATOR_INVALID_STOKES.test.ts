import { CARTA } from 'carta-protobuf';
import { READ_FILE_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { nextError, OPEN_FIXTURES_TIMEOUT, openFixtures } from './RequestCaseHelpers';

/** An animation frame gives its polarization as an index into stokes_indices, which can lack it. */
const controller = MessageController.Instance;

describe('ANIMATOR_INVALID_STOKES: an animation of a polarization that is not in its list', () => {
    beforeAll(() => openFixtures('export-ref-cube.fits'), OPEN_FIXTURES_TIMEOUT);
    afterAll(() => controller.closeConnection());

    test(
        'The animation stops with ERROR_DATA, and the session goes on',
        async () => {
            const error = nextError('Animation stopped: polarization index 1 is not in its list');
            const ack = await controller.startAnimation({
                fileId: 0,
                startFrame: { channel: 0, stokes: 1 },
                firstFrame: { channel: 0, stokes: 0 },
                lastFrame: { channel: 3, stokes: 0 },
                deltaFrame: { channel: 1, stokes: 0 },
                stokesIndices: [0],
                requiredTiles: { fileId: 0, tiles: [0], compressionType: CARTA.CompressionType.NONE },
                frameRate: 5,
            });
            expect(ack.success).toBe(true);
            expect(await error).toMatchObject({ severity: CARTA.ErrorSeverity.ERROR, tags: ['animation'] });
            expect((await controller.getFileList('$BASE', 0)).success).toBe(true);
        },
        2 * READ_FILE_TIMEOUT
    );
});
