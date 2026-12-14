import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { assertBasePath, SAVE_SUBDIRECTORY, TEST_SUBDIRECTORY } from './CommonHelpers';
import { decodeFp32 } from './CursorHelpers';
import { MessageController } from './MessageController';
import { checkProfile, checkSamples } from './PolarizationHelpers';
import { openImage } from './SaveImageHelpers';
import config from './config.json';
import reference from './fixtures/polarization.json';

const controller = MessageController.Instance;

async function checkVectors(expected: typeof reference.vectors.linear) {
    const { mip, width, height, fractional, errors, threshold, gate, indices } = expected;
    const response = firstValueFrom(
        controller.vectorTileStream.pipe(
            filter((data) => data.fileId === 0 && data.progress === 1),
            timeout(config.timeout.vectorOverlay)
        )
    );
    controller.setVectorOverlayParameters({
        fileId: 0,
        stokesIntensity: 1,
        stokesAngle: 1,
        compressionType: CARTA.CompressionType.NONE,
        compressionQuality: 8,
        smoothingFactor: mip,
        threshold: threshold ?? NaN,
        thresholdOption: gate === 'I' ? CARTA.PolarizationType.I : CARTA.PolarizationType.Plinear,
        fractional,
        debiasing: !!errors,
        qError: errors?.[0],
        uError: errors?.[1],
    });
    const data = await response;
    expect(data).toMatchObject({
        channel: 0,
        compressionType: CARTA.CompressionType.NONE,
        stokesIntensity: 1,
        stokesAngle: 1,
    });
    for (const field of ['intensity', 'angle'] as const) {
        const tiles = field === 'angle' ? data.angleTiles : data.intensityTiles;
        expect(tiles).toHaveLength(1);
        expect(tiles[0]).toMatchObject({ width, height, mip, x: 0, y: 0 });
        const values = decodeFp32(tiles[0].imageData);
        expect(values).toHaveLength(width * height);
        checkSamples(
            indices.map((index) => values[index]),
            expected[field],
            field === 'angle'
        );
    }
}

describe.each([
    { directory: SAVE_SUBDIRECTORY, file: 'polarization.fits', vectors: reference.vectors },
    { directory: TEST_SUBDIRECTORY, file: 'HH211_IQU.fits', vectors: { linear: reference.qa.vectors } },
])('Polarization references for $file', ({ directory, file, vectors }) => {
    beforeAll(async () => {
        await controller.connect(config.serverURL0);
        const source = { directory, file, fileId: 0, hdu: '', renderMode: CARTA.RenderMode.RASTER };
        await assertBasePath([source]);
        const opened = await openImage(source);
        if (!opened.success) throw new Error(`Cannot open ${file}: ${opened.message}`);
    }, config.timeout.connection + config.timeout.openFile);
    afterAll(() => controller.closeConnection());

    if (file === 'polarization.fits') {
        describe('IQUV region spectra', () => {
            let regionId: number;
            beforeAll(async () => {
                const region = await controller.setRegion(0, -1, {
                    regionType: CARTA.RegionType.RECTANGLE,
                    controlPoints: [
                        { x: 1, y: 1 },
                        { x: 2, y: 2 },
                    ],
                    rotation: 0,
                });
                if (!region.success) throw new Error(`Cannot set polarization region: ${region.message}`);
                regionId = region.regionId;
            });
            for (const [coordinate, expected] of Object.entries(reference.profiles)) {
                test(coordinate, () =>
                    checkProfile(coordinate, expected, {
                        fileId: 0,
                        regionId,
                        spectralProfiles: [{ coordinate, statsTypes: [CARTA.StatsType.Mean] }],
                    })
                );
            }
        });
    }
    for (const [name, expected] of Object.entries(vectors)) {
        test(name, () => checkVectors(expected), config.timeout.vectorOverlay);
    }
});
