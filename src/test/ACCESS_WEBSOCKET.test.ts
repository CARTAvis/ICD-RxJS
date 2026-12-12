import { once } from 'node:events';
import config from './config.json';
import WebSocket from 'ws';
import { CONNECTION_TIMEOUT, TEST_SERVER_URL } from './CommonHelpers';

describe('ACCESS_WEBSOCKET: Testing connections to the websocket server', () => {
    test(
        'The CARTA WebSocket replies to PING with a text PONG',
        async () => {
            const socket = new WebSocket(TEST_SERVER_URL);
            try {
                const reply = await new Promise<string>((resolve, reject) => {
                    socket.once('error', reject);
                    socket.once('open', () => socket.send('PING'));
                    socket.once('message', (data, binary) => {
                        if (binary) {
                            reject(new Error('Expected a text frame'));
                        } else {
                            resolve(data.toString());
                        }
                    });
                });
                expect(reply).toBe('PONG');
            } finally {
                socket.close();
            }
        },
        CONNECTION_TIMEOUT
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
