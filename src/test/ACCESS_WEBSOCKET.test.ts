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
            await new Promise<void>((resolve, reject) => {
                Connection.onerror = (ev) => reject(ev.error);
                Connection.onopen = () => resolve();
            });
            if (config.log.event) {
                console.log(testRemoteWebsocketSite + '  opened');
            }
            Connection.close();
        },
        CONNECTION_TIMEOUT + 2000
    );

    test(
        `should connect to "${TEST_SERVER_URL}".`,
        async () => {
            let Connection = new WebSocket(TEST_SERVER_URL);
            expect(Connection.readyState).toBe(WebSocket.CONNECTING);

            await new Promise<void>((resolve, reject) => {
                Connection.onerror = (ev) => reject(ev.error);
                Connection.onopen = () => resolve();
            });
            expect(Connection.readyState).toBe(WebSocket.OPEN);
            if (config.log.event) {
                console.log(TEST_SERVER_URL + '  opened');
            }

            const closed = new Promise<void>((resolve) => {
                Connection.onclose = () => resolve();
            });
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
