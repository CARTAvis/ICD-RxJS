import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import { assertBackendIsAlive, assertOpenFile, assertTilesAndProfiles } from './CloseFileHelpers';
import {
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    PLAY_ANIMATOR_TIMEOUT,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
    imageFormats,
    assertBasePath,
} from './CommonHelpers';
import { firstValueFrom } from 'rxjs';
import { filter, take, toArray } from 'rxjs/operators';
import Long from 'long';

interface AssertItem {
    registerViewer: CARTA.IRegisterViewer;
    addRequiredTiles: CARTA.IAddRequiredTiles[];
    setCursor: CARTA.ISetCursor;
    setSpatialReq: CARTA.ISetSpatialRequirements;
    startAnimation: CARTA.IStartAnimation;
    AnimatorStopChannel: number;
}

let assertItem: AssertItem = {
    registerViewer: {
        sessionId: 0,
        clientFeatureFlags: 5,
    },
    addRequiredTiles: [
        {
            fileId: 0,
            compressionQuality: 11,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [
                33558529, 33558528, 33562625, 33554433, 33562624, 33558530, 33554432, 33562626, 33554434, 33566721,
                33566720, 33566722,
            ],
        },
        {
            fileId: 0,
            compressionQuality: 9,
            compressionType: CARTA.CompressionType.ZFP,
            tiles: [
                33558529, 33558528, 33562625, 33554433, 33562624, 33558530, 33554432, 33562626, 33554434, 33566721,
                33566720, 33566722,
            ],
        },
    ],
    setCursor: {
        fileId: 0,
        point: { x: 320, y: 400 },
    },
    setSpatialReq: {
        fileId: 0,
        regionId: 0,
        spatialProfiles: [{ coordinate: 'x' }, { coordinate: 'y' }],
    },
    startAnimation: {
        fileId: 0,
        startFrame: { channel: 1, stokes: 0 },
        firstFrame: { channel: 0, stokes: 0 },
        lastFrame: { channel: 24, stokes: 0 },
        deltaFrame: { channel: 1, stokes: 0 },
        requiredTiles: {
            fileId: 0,
            tiles: [
                33558529, 33558528, 33562625, 33554433, 33562624, 33558530, 33554432, 33562626, 33554434, 33566721,
                33566720, 33566722,
            ],
            compressionType: CARTA.CompressionType.ZFP,
            compressionQuality: 9,
        },
    },
    AnimatorStopChannel: 2,
};

describe.each(imageFormats('M17_SWex'))('CLOSE_FILE_ANIMATION ($file)', (openFile) => {
    const filelist = { directory: TEST_SUBDIRECTORY };
    const msgController = MessageController.Instance;
    describe(`Register a session`, () => {
        beforeAll(async () => {
            msgController.sessionId = 0;
            await msgController.connect(TEST_SERVER_URL);
        }, CONNECTION_TIMEOUT);

        checkConnection();
        test(`Get basepath and modify the directory path`, async () => {
            await assertBasePath([openFile, filelist]);
        });

        test(
            `(Step 1) OPEN_FILE_ACK and REGION_HISTOGRAM_DATA of "${openFile.file}" should arrive within ${OPEN_FILE_TIMEOUT} ms | `,
            async () => {
                await assertOpenFile(openFile, -1);
            },
            OPEN_FILE_TIMEOUT
        );

        test(
            `(Step 2) RASTER_TILE_DATA and SPATIAL_PROFILE_DATA of file id ${assertItem.addRequiredTiles[0].fileId} | `,
            async () => {
                await assertTilesAndProfiles(
                    assertItem.addRequiredTiles[0],
                    assertItem.setCursor,
                    assertItem.setSpatialReq
                );
            },
            READ_FILE_TIMEOUT
        );

        test(
            `(Step 3) START_ANIMATION & ANIMATION_FLOW_CONTROL, then CLOSE_FILE during the animation streaming & Check whether the backend is alive:`,
            async () => {
                // A fast loader can deliver a frame before START_ANIMATION_ACK is handled.
                const count = assertItem.AnimatorStopChannel;
                const histograms = firstValueFrom(msgController.histogramStream.pipe(take(count), toArray()));
                const frames = firstValueFrom(
                    msgController.rasterSyncStream.pipe(
                        filter((sync) => sync.endSync && sync.animationId > 0),
                        take(count),
                        toArray()
                    )
                );
                const ack = await msgController.startAnimation({
                    ...assertItem.startAnimation,
                    looping: true,
                    reverse: false,
                    frameRate: 5,
                });
                expect(ack.success).toBe(true);
                msgController.addRequiredTiles(assertItem.addRequiredTiles[1]);
                const [syncs, data] = await Promise.all([frames, histograms]);
                expect(data.map((item) => item.channel)).toEqual([1, 2]);
                expect(syncs.map((sync) => sync.channel)).toEqual([1, 2]);
                for (const sync of syncs) {
                    expect(sync.tileCount).toBe(assertItem.addRequiredTiles[1].tiles.length);
                    msgController.sendAnimationFlowControl({
                        fileId: sync.fileId,
                        animationId: sync.animationId,
                        receivedFrame: { channel: sync.channel, stokes: sync.stokes },
                        timestamp: Long.fromNumber(Date.now()),
                    });
                }

                // CLOSE_FILE before STOP_ANIMATION (NO STOP_ANIMATION in this test!)
                msgController.closeFile(0);

                // The backend may still returning the remain message
                // To check whether the backend is still alive
                await assertBackendIsAlive(filelist);
            },
            PLAY_ANIMATOR_TIMEOUT
        );

        afterAll(() => msgController.closeConnection());
    });
});
