import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CHANGE_CHANNEL_TIMEOUT,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';

/**
 * Opening images one after another without closing the ones before, as the frontend's "Append" does:
 * M17_SWex in its four formats, FITS, CASA, MIRIAD and HDF5, as files 0 to 3.
 *
 * Each OPEN_FILE_ACK has to give the file its id, name, type and shape, and its REGION_HISTOGRAM_DATA
 * has to be that of its first channel. The four formats hold the same data, so their histograms have to
 * be the same, and so have their tiles.
 *
 * Once all four are open, each has to still answer for itself: SET_IMAGE_CHANNELS of channel 12 of each
 * file has to send that file's tile and histogram of channel 12. Opening the next file must not have
 * closed it. The four tiles of channel 12 have to be the same, and their pixels differ from those of
 * channel 0, so a tile of channel 0 sent again under channel 12 would fail.
 *
 * The HDF5 histograms differ from the others in the last digits of their bin width and statistics,
 * so a few pixels on the edge of two bins fall in the next one: statistics are compared to 7
 * significant digits, and bins to 1 count, with the same total. FITS, CASA and MIRIAD agree exactly.
 */
interface ImageCase {
    openFile: CARTA.IOpenFile;
    type: CARTA.FileType;
}

const FILES: [string, CARTA.FileType][] = [
    ['M17_SWex.fits', CARTA.FileType.FITS],
    ['M17_SWex.image', CARTA.FileType.CASA],
    ['M17_SWex.miriad', CARTA.FileType.MIRIAD],
    ['M17_SWex.hdf5', CARTA.FileType.HDF5],
];

/** Width, height, channels and Stokes of M17_SWex */
const SHAPE = [640, 800, 25, 1];
/** Tile 0 of layer 0 is the whole image, downsampled by 4 */
const TILE = { x: 0, y: 0, layer: 0, width: 160, height: 200 };
const LATER_CHANNEL = 12;
const HISTOGRAM_BINS = 715;

let assertItem: { images: ImageCase[] } = {
    images: FILES.map(([file, type], fileId) => ({
        openFile: { directory: TEST_SUBDIRECTORY, file, hdu: '', fileId, renderMode: CARTA.RenderMode.RASTER },
        type,
    })),
};

function setImageChannels(fileId: number, channel: number): CARTA.ISetImageChannels {
    return {
        fileId,
        channel,
        stokes: 0,
        requiredTiles: {
            fileId,
            compressionType: CARTA.CompressionType.ZFP,
            compressionQuality: 11,
            tiles: [0],
        },
    };
}

/**
 * SET_IMAGE_CHANNELS, and the RASTER_TILE_DATA it draws: a sync message, the tile, and another sync
 * message, all of the file and channel. The tile message is returned.
 */
async function requestTile(fileId: number, channel: number): Promise<CARTA.IRasterTileData> {
    const tileStream = Stream(CARTA.RasterTileData, 3);
    MessageController.Instance.setChannels(setImageChannels(fileId, channel));
    const messages = await tileStream;
    messages.forEach((message) => {
        expect(message.fileId).toEqual(fileId);
        expect(message.channel).toEqual(channel);
        expect(message.stokes).toEqual(0);
    });
    const tileMessages = messages.filter((message) => message.tiles?.length);
    expect(tileMessages.length).toEqual(1);
    const tileData = tileMessages[0];
    expect(tileData.compressionType).toEqual(CARTA.CompressionType.ZFP);
    expect(tileData.compressionQuality).toEqual(11);
    expect(tileData.tiles.length).toEqual(1);
    expect(tileData.tiles[0]).toMatchObject(TILE);
    expect(tileData.tiles[0].imageData.length).toBeGreaterThan(0);
    expect(tileData.tiles[0].nanEncodings.length).toBeGreaterThan(0);
    return tileData;
}

function assertHistogram(data: CARTA.IRegionHistogramData, fileId: number, channel: number) {
    expect(data.fileId).toEqual(fileId);
    expect(data.regionId).toEqual(-1);
    expect(data.channel).toEqual(channel);
    expect(data.stokes).toEqual(0);
    expect(data.progress).toEqual(1);
    expect(data.histograms.numBins).toEqual(HISTOGRAM_BINS);
    expect(data.histograms.bins.length).toEqual(HISTOGRAM_BINS);
}

/**
 * Statistics to 7 significant digits. Bins within 1 count, with the same total: a pixel on the edge of
 * two bins may fall in either.
 */
function sameHistogram(actual: CARTA.IHistogram, expected: CARTA.IHistogram) {
    for (const key of ['binWidth', 'firstBinCenter', 'mean', 'stdDev'] as const) {
        expect(actual[key]).toBeCloseTo(expected[key], -Math.floor(Math.log10(Math.abs(expected[key]))) + 6);
    }
    expect(actual.bins.length).toEqual(expected.bins.length);
    actual.bins.forEach((count, bin) => {
        expect(Math.abs(count - expected.bins[bin])).toBeLessThanOrEqual(1);
    });
    const total = (bins: number[]) => bins.reduce((sum, count) => sum + count, 0);
    expect(total(actual.bins)).toEqual(total(expected.bins));
}

describe('OPEN_IMAGE_APPEND: Testing that images opened one after another without closing the ones before stay open', () => {
    const msgController = MessageController.Instance;
    const histograms: CARTA.IHistogram[] = [];
    const tiles: CARTA.IRasterTileData[] = [];

    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directories with it`, async () => {
        await assertBasePath(assertItem.images.map((image) => image.openFile));
    });

    assertItem.images.forEach(({ openFile, type }) => {
        const fileId = openFile.fileId;

        describe(`Open "${openFile.file}" as file ${fileId}`, () => {
            test(
                `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA of channel 0 should arrive within ${OPEN_FILE_TIMEOUT} ms, with file id ${fileId}, type ${CARTA.FileType[type]} and shape ${SHAPE.join(' x ')}`,
                async () => {
                    if (fileId === 0) {
                        msgController.closeFile(-1);
                    }
                    const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
                    const openFileAck = await msgController.loadFile(openFile);
                    const [regionHistogramData] = await regionHistogramDataStream;

                    expect(openFileAck.success).toBe(true);
                    expect(openFileAck.message ?? '').toEqual('');
                    expect(openFileAck.fileId).toEqual(fileId);
                    expect(openFileAck.fileInfo.name).toEqual(openFile.file);
                    expect(CARTA.FileType[openFileAck.fileInfo.type]).toEqual(CARTA.FileType[type]);
                    const info = openFileAck.fileInfoExtended;
                    expect([info.width, info.height, info.depth, info.stokes]).toEqual(SHAPE);

                    assertHistogram(regionHistogramData, fileId, 0);
                    histograms[fileId] = regionHistogramData.histograms;
                },
                OPEN_FILE_TIMEOUT
            );

            test(
                `RASTER_TILE_DATA of tile 0 of channel 0 should arrive within ${READ_FILE_TIMEOUT} ms, for file ${fileId}`,
                async () => {
                    tiles[fileId] = await requestTile(fileId, 0);
                },
                READ_FILE_TIMEOUT
            );

            if (fileId > 0) {
                test(`the histogram and tile of channel 0 should be those of "${FILES[0][0]}"`, () => {
                    expect(histograms[0]).toBeDefined();
                    expect(tiles[0]).toBeDefined();
                    sameHistogram(histograms[fileId], histograms[0]);
                    expect(tiles[fileId].tiles[0].imageData).toEqual(tiles[0].tiles[0].imageData);
                    expect(tiles[fileId].tiles[0].nanEncodings).toEqual(tiles[0].tiles[0].nanEncodings);
                });
            }
        });
    });

    describe(`With all ${assertItem.images.length} open, change each to channel ${LATER_CHANNEL}`, () => {
        const laterHistograms: CARTA.IHistogram[] = [];
        const laterTiles: CARTA.IRasterTileData[] = [];

        assertItem.images.forEach(({ openFile }) => {
            const fileId = openFile.fileId;
            test(
                `RASTER_TILE_DATA and REGION_HISTOGRAM_DATA of channel ${LATER_CHANNEL} should arrive within ${CHANGE_CHANNEL_TIMEOUT} ms, for file ${fileId}`,
                async () => {
                    const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
                    laterTiles[fileId] = await requestTile(fileId, LATER_CHANNEL);
                    const [regionHistogramData] = await regionHistogramDataStream;
                    assertHistogram(regionHistogramData, fileId, LATER_CHANNEL);
                    laterHistograms[fileId] = regionHistogramData.histograms;
                },
                CHANGE_CHANNEL_TIMEOUT
            );
        });

        test(`the histograms of channel ${LATER_CHANNEL} should be the same in all four, and differ from channel 0`, () => {
            expect(laterHistograms.length).toEqual(assertItem.images.length);
            laterHistograms.forEach((histogram) => sameHistogram(histogram, laterHistograms[0]));
            expect(laterHistograms[0].bins).not.toEqual(histograms[0].bins);
        });

        test(`the tiles of channel ${LATER_CHANNEL} should be the same in all four, and their pixels differ from channel 0`, () => {
            expect(laterTiles.length).toEqual(assertItem.images.length);
            laterTiles.forEach((tile) => {
                expect(tile.tiles[0].imageData).toEqual(laterTiles[0].tiles[0].imageData);
                expect(tile.tiles[0].nanEncodings).toEqual(laterTiles[0].tiles[0].nanEncodings);
            });
            expect(laterTiles[0].tiles[0].imageData).not.toEqual(tiles[0].tiles[0].imageData);
        });
    });

    afterAll(() => msgController.closeConnection());
});
