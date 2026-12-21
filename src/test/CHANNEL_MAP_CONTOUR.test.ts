import { CARTA } from 'carta-protobuf';
import { firstValueFrom } from 'rxjs';
import { MessageController } from './MessageController';
import config from './config.json';

describe('Channel map contours', () => {
    const client = MessageController.Instance;
    const fileId = 1;
    const parameters = {
        fileId,
        referenceFileId: fileId,
        levels: [0.5],
        smoothingMode: CARTA.SmoothingMode.NoSmoothing,
        smoothingFactor: 1,
        decimationFactor: 1,
    };

    beforeAll(async () => {
        await client.connect(config.serverURL0);
        const base = await client.getFileList('$BASE', 0);
        const histogram = firstValueFrom(client.histogramStream);
        const ack = await client.loadFile({
            directory: base.directory + '/' + config.path.QA,
            file: 'HD163296_CO_2_1.fits',
            hdu: '',
            fileId,
            renderMode: CARTA.RenderMode.RASTER,
        });
        expect(ack.success).toBe(true);
        await histogram;
    }, config.timeout.openFile);

    afterAll(() => client.closeConnection());

    test(
        'unavailable computed Stokes is rejected before a tile stream starts',
        async () => {
            const sync: CARTA.RasterTileSync[] = [];
            const subscription = client.rasterSyncStream.subscribe((event) => sync.push(event));
            try {
                const response = firstValueFrom(client.channelMapFlowControlStream);
                expect(
                    client.setChannels({
                        fileId,
                        channel: 1,
                        stokes: CARTA.PolarizationType.Plinear,
                        channelMapEnabled: true,
                        requiredTiles: { fileId, tiles: [0] },
                    })
                ).toBe(true);
                expect((await response).status).toBe(CARTA.ChannelMapFlowControl.Status.REJECTED);
                expect(sync).toHaveLength(0);
            } finally {
                subscription.unsubscribe();
            }
        },
        config.timeout.readFile
    );

    test(
        'rejecting a map channel preserves the levels used for the next main view channel',
        async () => {
            const initial = firstValueFrom(client.contourStream);
            expect(client.setContourParameters(parameters)).toBe(true);
            expect((await initial).channel).toBe(0);

            const rejection = firstValueFrom(client.channelMapFlowControlStream);
            expect(
                client.setContourParameters({
                    ...parameters,
                    channelMapTarget: { channel: -1, stokes: 0 },
                    levels: [0.75],
                })
            ).toBe(true);
            expect(await rejection).toMatchObject({
                fileId,
                completedChannel: -1,
                status: CARTA.ChannelMapFlowControl.Status.REJECTED,
            });

            const next = firstValueFrom(client.contourStream);
            expect(client.setChannels({ fileId, channel: 1, stokes: 0 })).toBe(true);
            expect(await next).toMatchObject({ fileId, channel: 1, contourSets: [{ level: 0.5 }] });
        },
        config.timeout.readFile
    );

    test(
        'a channel map channel change sends no contours, and a main view channel change does',
        async () => {
            const contours: CARTA.ContourImageData[] = [];
            const subscription = client.contourStream.subscribe((event) => contours.push(event));
            try {
                // A panel click sets the current channel of the channel map. The channel map requests the
                // contours of each channel itself, so the backend sends none for the new channel.
                const response = firstValueFrom(client.channelMapFlowControlStream);
                expect(client.setChannels({ fileId, channel: 2, stokes: 0, channelMapEnabled: true })).toBe(true);
                expect(await response).toMatchObject({
                    fileId,
                    completedChannel: 2,
                    status: CARTA.ChannelMapFlowControl.Status.COMPLETED,
                });
                await new Promise((resolve) => setTimeout(resolve, 500));
                expect(contours).toHaveLength(0);

                const next = firstValueFrom(client.contourStream);
                expect(client.setChannels({ fileId, channel: 3, stokes: 0 })).toBe(true);
                expect(await next).toMatchObject({ fileId, channel: 3, contourSets: [{ level: 0.5 }] });
            } finally {
                subscription.unsubscribe();
            }
        },
        config.timeout.readFile
    );
});
