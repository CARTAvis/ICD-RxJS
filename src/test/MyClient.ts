import { CARTA } from 'carta-protobuf';
import { MessageController, ConnectionStatus } from './MessageController';
import { firstValueFrom, Subject, Subscription } from 'rxjs';
import { take } from 'rxjs/operators';

function checkConnection() {
    const msgController = MessageController.Instance;
    test('check connection', () => {
        expect(msgController.connectionStatus).toBe(ConnectionStatus.ACTIVE);
    });
}

function Stream(cartaType: any, InputNum?: number) {
    return new Promise<any>((resolve, reject) => {
        const msgController = MessageController.Instance;
        let count = 0;
        switch (cartaType) {
            case CARTA.RegionHistogramData:
                let RegionHistogramData: CARTA.RegionHistogramData[] = [];
                let resRegionHistogramData = msgController.histogramStream.pipe(take(InputNum));
                resRegionHistogramData.subscribe((data) => {
                    RegionHistogramData.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(RegionHistogramData);
                    }
                });
                break;
            case CARTA.SpatialProfileData:
                let SpatialProfileData: CARTA.SpatialProfileData[] = [];
                let resSpatialProfileData = msgController.spatialProfileStream.pipe(take(InputNum));
                resSpatialProfileData.subscribe((data) => {
                    SpatialProfileData.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(SpatialProfileData);
                    }
                });
                break;
            case CARTA.RasterTileData:
                let ack: any[] = [];
                let ex1 = msgController.rasterSyncStream.pipe(take(2));
                ex1.subscribe((data) => {
                    count++;
                    ack.push(data);
                    if (data.endSync && count === InputNum) {
                        resolve(ack);
                    }
                });
                let ex2 = msgController.rasterTileStream.pipe(take(InputNum - 2));
                ex2.subscribe((data) => {
                    count++;
                    ack.push(data);
                });
                break;
            case CARTA.ListProgress:
                let ListProgressData: any[] = [];
                let resListProgressData = msgController.listProgressStream.pipe(take(InputNum));
                resListProgressData.subscribe((data) => {
                    ListProgressData.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(ListProgressData);
                    }
                });
                break;
            case CARTA.MomentProgress:
                let MomentProgressData: any[] = [];
                let resMomentProgressData = msgController.momentProgressStream.pipe(take(InputNum));
                resMomentProgressData.subscribe((data) => {
                    MomentProgressData.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(MomentProgressData);
                    }
                });
                break;
            case CARTA.ErrorData:
                let ErrorData: CARTA.IErrorData[] = [];
                let resErrorData = msgController.errorStream.pipe(take(InputNum));
                resErrorData.subscribe((data) => {
                    ErrorData.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(ErrorData);
                    }
                });
                break;
            case CARTA.ContourImageData:
                let ContourImageData: CARTA.ContourImageData[] = [];
                let resContourImageData = msgController.contourStream.pipe(take(InputNum));
                resContourImageData.subscribe((data) => {
                    ContourImageData.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(ContourImageData);
                    }
                });
                break;
            case CARTA.RegionStatsData:
                let RegionStatsData: CARTA.RegionStatsData[] = [];
                let resRegionStatsData = msgController.statsStream.pipe(take(InputNum));
                resRegionStatsData.subscribe((data) => {
                    RegionStatsData.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(RegionStatsData);
                    }
                });
                break;
            case CARTA.SpectralProfileData:
                let SpectralProfileData: any[] = [];
                let resSpectralProfileData = msgController.spectralProfileStream.subscribe({
                    next: (data) => {
                        SpectralProfileData.push(data);
                        if (data.progress === 1) {
                            resolve(SpectralProfileData);
                        }
                    },
                });
                break;
            case CARTA.CatalogFilterResponse:
                let catalogStream: any[] = [];
                let resCatalogStream = msgController.catalogStream.subscribe({
                    next: (data) => {
                        catalogStream.push(data);
                        if (data.progress === 1) {
                            resolve(catalogStream);
                        }
                    },
                });
                break;
            case CARTA.PvPreviewData:
                let pvPreviewStream: any[] = [];
                let resPvPreviewStream = msgController.pvPreviewStream.pipe(take(InputNum));
                resPvPreviewStream.subscribe((data) => {
                    pvPreviewStream.push(data);
                    count++;
                    if (count === InputNum) {
                        resolve(pvPreviewStream);
                    }
                });
                break;
        }
    });
}

/**
 * Collects the frames of an animation. Create it before START_ANIMATION: the first frame can come together with the
 * answer, and a frame that starts before the test listens would shift the messages of all later ones.
 */
export class AnimationFrames {
    private readonly frames = new Subject<any[]>();
    private readonly waiting: any[][] = [];
    private messages: any[] = [];
    private readonly subscriptions: Subscription[];

    /** `tileCount`: how many tiles each frame has */
    constructor(private readonly tileCount: number) {
        const msgController = MessageController.Instance;
        this.subscriptions = [
            msgController.rasterSyncStream.subscribe((sync) => {
                if (!sync.endSync) {
                    this.messages = [sync];
                    return;
                }
                this.waiting.push([...this.messages, sync]);
                this.frames.next(this.messages);
            }),
            msgController.rasterTileStream.subscribe((tile) => this.messages.push(tile)),
        ];
    }

    /** The messages of the next frame: RASTER_TILE_SYNC, each RASTER_TILE_DATA, RASTER_TILE_SYNC */
    async next(): Promise<any[]> {
        if (this.waiting.length === 0) {
            await firstValueFrom(this.frames);
        }
        const frame = this.waiting.shift()!;
        expect(frame).toHaveLength(this.tileCount + 2);
        return frame;
    }

    stop() {
        this.subscriptions.forEach((subscription) => subscription.unsubscribe());
    }
}

/** A tile stream is bracketed by sync messages. Tiles can arrive in either order. */
export async function requestTilePair(request: CARTA.IAddRequiredTiles): Promise<CARTA.ITileData[]> {
    expect(request.tiles).toHaveLength(2);
    const response = Stream(CARTA.RasterTileData, 4);
    MessageController.Instance.addRequiredTiles(request);
    const [start, first, second, end] = await response;
    expect(start).toMatchObject({ fileId: request.fileId, tileCount: 2, endSync: false });
    expect(end).toMatchObject({ fileId: request.fileId, syncId: start.syncId, endSync: true });
    return [first, second]
        .map((message) => {
            expect(message).toMatchObject({ fileId: request.fileId, syncId: start.syncId });
            expect(message.tiles).toHaveLength(1);
            return message.tiles[0];
        })
        .sort((a, b) => a.x - b.x);
}

function ChannelMapStream(rasterTileDataLen: number, channels: number) {
    return new Promise<any>((resolve, reject) => {
        const msgController = MessageController.Instance;
        const rasterTileMsgLen = (rasterTileDataLen + 2) * channels; // # of RasterTileData + 2 RasterTileSync per channel
        let count = 0;
        let rasterTileMsgs: any[] = [];
        let rasterTileSyncStream = msgController.rasterSyncStream.pipe(take(2 * channels)); // 2 RasterTileSync per channel
        rasterTileSyncStream.subscribe((data) => {
            count++;
            rasterTileMsgs.push(data);
            if (data.endSync && count === rasterTileMsgLen) {
                resolve(rasterTileMsgs);
            }
        });
        let rasterTileDataStream = msgController.rasterTileStream.pipe(take(rasterTileDataLen * channels));
        rasterTileDataStream.subscribe((data) => {
            count++;
            rasterTileMsgs.push(data);
        });
    });
}

export { checkConnection, Stream, ChannelMapStream };
