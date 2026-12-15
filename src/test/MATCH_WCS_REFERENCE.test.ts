import { CARTA } from 'carta-protobuf';
import Long from 'long';
import { filter, firstValueFrom, take, timeout, toArray } from 'rxjs';
import { assertBasePath, CONNECTION_TIMEOUT, SAVE_SUBDIRECTORY, TEST_SERVER_URL } from './CommonHelpers';
import { completeSpectralProfile, spectralProfileValues } from './CursorHelpers';
import { MessageController } from './MessageController';
import { headerEntry, openImage } from './SaveImageHelpers';
import { readReferenceTile } from './ScientificReferenceHelpers';
import reference from './fixtures/matching.json';
import config from './config.json';

const controller = MessageController.Instance;
const { NumPixels, Mean, Sum, Min, Max } = CARTA.StatsType;

async function setRegion(regionType: CARTA.RegionType, controlPoints: CARTA.IPoint[]) {
    const ack = await controller.setRegion(0, -1, { regionType, controlPoints, rotation: 0 });
    expect(ack.success).toBe(true);
    return ack.regionId;
}

async function spectrum(fileId: number, regionId: number, statsType: CARTA.StatsType) {
    const request = { fileId, regionId, spectralProfiles: [{ coordinate: 'z', statsTypes: [statsType] }] };
    const response = completeSpectralProfile(request);
    controller.setSpectralRequirements(request);
    const [profile] = (await response).profiles;
    expect(profile).toMatchObject({ coordinate: 'z', statsType });
    return Array.from(spectralProfileValues(profile));
}

function stats(fileId: number, regionId: number) {
    return controller.statsStream.pipe(
        filter((data) => data.fileId === fileId && data.regionId === regionId),
        timeout(config.timeout.region)
    );
}

function value(data: CARTA.IRegionStatsData, type: CARTA.StatsType) {
    return data.statistics.find((stat) => stat.statsType === type)?.value;
}

async function initialStats(fileId: number, regionId: number) {
    const response = firstValueFrom(stats(fileId, regionId));
    controller.setStatsRequirements({
        fileId,
        regionId,
        statsConfigs: [{ coordinate: 'z', statsTypes: [NumPixels, Mean, Sum, Min, Max] }],
    });
    return response;
}

describe('WCS matching on coordinate grids', () => {
    const images: CARTA.IOpenFileAck[] = [];
    beforeEach(
        async () => {
            images.length = 0;
            await controller.connect(TEST_SERVER_URL);
            const sources = ['match-source.fits', 'match-target.fits'].map((file, fileId) => ({
                file,
                fileId,
                directory: SAVE_SUBDIRECTORY,
                hdu: '0',
                renderMode: CARTA.RenderMode.RASTER,
            }));
            await assertBasePath(sources);
            for (const source of sources) {
                const ack = await openImage(source);
                images.push(ack);
                if (!ack.success) throw new Error(ack.message);
            }
        },
        CONNECTION_TIMEOUT + 2 * config.timeout.openFile
    );
    afterEach(() => controller.closeConnection());

    test.each(reference.points)(
        'Source ($x, $y) selects target pixel $targetPixel',
        async ({ x, y, spectrum: expected }) => {
            const id = await setRegion(CARTA.RegionType.POINT, [{ x, y }]);
            expect(await spectrum(1, id, Mean)).toEqual(expected);
        }
    );

    test.each(reference.regions)('Rectangle at $center with size $size', async ({ center, size, images }) => {
        const id = await setRegion(CARTA.RegionType.RECTANGLE, [
            { x: center[0], y: center[1] },
            { x: size[0], y: size[1] },
        ]);
        for (const [fileId, expected] of images.entries()) {
            const data = await initialStats(fileId, id);
            expect(data.channel).toBe(0);
            expect(value(data, NumPixels)).toBe(expected.count);
            expect(value(data, Sum)).toBe(expected.sums[0]);
            expect(value(data, Mean)).toBeCloseTo(expected.means[0], 7);
            expect(value(data, Min)).toBe(expected.minimum);
            expect(value(data, Max)).toBe(expected.maximum);
            expect(await spectrum(fileId, id, Sum)).toEqual(expected.sums);
        }
    });

    test('Apply the fractional Astropy channel map during playback', async () => {
        // START_ANIMATION receives a client-computed map. Use the actual ICD
        // headers for both axes and Astropy's barycentric-to-LSRK frequency ratio.
        const { frequencyRatio, channels, means } = reference.animation;
        const [source, target] = images;
        expect(headerEntry(source, 'SPECSYS')).toBe('BARYCENT');
        expect(headerEntry(target, 'SPECSYS')).toBe('LSRK');
        expect(headerEntry(source, 'CTYPE3')).toBe('VRAD');
        expect(headerEntry(target, 'CTYPE3')).toBe('VOPT');
        for (const image of images) expect(headerEntry(image, 'CUNIT3')).toBe('m/s');
        const c = 299792458;
        const frameNumbers = reference.animation.frameNumbers.map((expected, channel) => {
            const radio =
                Number(headerEntry(source, 'CRVAL3')) +
                (channel + 1 - Number(headerEntry(source, 'CRPIX3'))) * Number(headerEntry(source, 'CDELT3'));
            const frequency = Number(headerEntry(source, 'RESTFRQ')) * (1 - radio / c) * frequencyRatio;
            const optical = c * (Number(headerEntry(target, 'RESTFRQ')) / frequency - 1);
            const pixel =
                (optical - Number(headerEntry(target, 'CRVAL3'))) / Number(headerEntry(target, 'CDELT3')) +
                Number(headerEntry(target, 'CRPIX3')) -
                1;
            expect(pixel).toBeCloseTo(expected, 6);
            return pixel;
        });
        const id = await setRegion(CARTA.RegionType.RECTANGLE, [
            { x: 7, y: 7 },
            { x: 6, y: 4 },
        ]);
        // A frame is emitted only when the active channel changes. Move off
        // channel zero first so both endpoints are exercised.
        await readReferenceTile(controller, 0, channels.length - 1);
        await initialStats(1, id);
        const frames = firstValueFrom(stats(1, id).pipe(take(channels.length), toArray()));
        const flow = controller.rasterTileStream.pipe(filter((data) => data.fileId === 0)).subscribe((data) => {
            controller.sendAnimationFlowControl({
                fileId: 0,
                animationId: data.animationId,
                receivedFrame: { channel: data.channel, stokes: 0 },
                timestamp: Long.fromNumber(Date.now()),
            });
        });
        try {
            const ack = await controller.startAnimation({
                fileId: 0,
                firstFrame: { channel: 0, stokes: 0 },
                startFrame: { channel: 0, stokes: 0 },
                lastFrame: { channel: channels.length - 1, stokes: 0 },
                deltaFrame: { channel: 1, stokes: 0 },
                requiredTiles: { fileId: 0, tiles: [0], compressionType: CARTA.CompressionType.NONE },
                frameRate: 5,
                looping: false,
                reverse: false,
                matchedFrames: { 1: { frameNumbers } },
            });
            expect(ack.success).toBe(true);
            const results = await frames;
            expect(results.map((data) => data.channel)).toEqual(channels);
            expect(results.map((data) => value(data, Mean))).toEqual(means);
        } finally {
            flow.unsubscribe();
        }
    }, 10000);
});
