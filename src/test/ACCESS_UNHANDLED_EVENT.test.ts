import { CARTA } from 'carta-protobuf';
import { CONNECTION_TIMEOUT, READ_FILE_TIMEOUT, TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { nextError } from './RequestCaseHelpers';

/** A client may send a valid event type that only the backend sends. It is refused, and the session goes on. */
const controller = MessageController.Instance;

describe('ACCESS_UNHANDLED_EVENT: a message type the backend does not handle', () => {
    beforeAll(async () => {
        await controller.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);
    afterAll(() => controller.closeConnection());

    test(
        'REGISTER_VIEWER_ACK from the client returns ERROR_DATA',
        async () => {
            const error = nextError('Handler not found for event type: REGISTER_VIEWER_ACK');
            // sendEvent is private, as no request of the frontend has this type
            controller['sendEvent'](CARTA.EventType.REGISTER_VIEWER_ACK, new Uint8Array());
            expect(await error).toMatchObject({ severity: CARTA.ErrorSeverity.ERROR, tags: ['event'] });
            expect((await controller.getFileList('$BASE', 0)).success).toBe(true);
        },
        2 * READ_FILE_TIMEOUT
    );
});
