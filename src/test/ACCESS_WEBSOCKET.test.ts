import { once } from 'node:events';
import config from './config.json';
import WebSocket from 'ws';
import { CONNECTION_TIMEOUT, TEST_SERVER_URL } from './CommonHelpers';

describe('ACCESS_WEBSOCKET: Testing connections to the websocket server', () => {
    let testRemoteWebsocketSite = 'wss://echo.websocket.org';
    test.skip(
        `should connect to "${testRemoteWebsocketSite}".`,
        async () => {
            // Construct a Websocket
            let Connection = new WebSocket(testRemoteWebsocketSite);

            // Wait until the Websocket opens
            await once(Connection, 'open');
            if (config.log.event) {
                console.log(testRemoteWebsocketSite + '  opened');
            }
            const closed = once(Connection, 'close');
            Connection.close();
            await closed;
        },
        CONNECTION_TIMEOUT + 2000
    );

    test(
        `should connect to "${TEST_SERVER_URL}".`,
        async () => {
            let Connection = new WebSocket(TEST_SERVER_URL);
            expect(Connection.readyState).toBe(WebSocket.CONNECTING);

            await once(Connection, 'open');
            expect(Connection.readyState).toBe(WebSocket.OPEN);
            if (config.log.event) {
                console.log(TEST_SERVER_URL + '  opened');
            }

            const closed = once(Connection, 'close');
            Connection.close();
            expect(Connection.readyState).toBe(WebSocket.CLOSING);

            await closed;
            expect(Connection.readyState).toBe(WebSocket.CLOSED);
            if (config.log.event) {
                console.log(TEST_SERVER_URL + '  closed');
            }
        },
        CONNECTION_TIMEOUT
    );
});
