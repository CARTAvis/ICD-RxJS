import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import {
    TEST_SERVER_URL,
    runFileName,
    CONNECTION_TIMEOUT,
    READ_FILE_TIMEOUT,
    SAVE_FILE_TIMEOUT,
} from './CommonHelpers';
import { MessageController } from './MessageController';
import { openSavedImage, saveImage, imageShape, headerEntry } from './SaveImageHelpers';
import { openFixtureImage, readReferenceTile } from './ScientificReferenceHelpers';
import { assertSkyCoordinates } from './ScientificWcsHelpers';
import reference from './fixtures/exports.json';

const controller = MessageController.Instance;
const fileId = 1;
const { file, center, size, cases, channelStride } = reference.saved;

/** Open the source cube and save a crop of it with the rectangle of the reference. */
async function saveCrop(name: string, channels: number[], stokes: number[], keepDegenerate: boolean) {
    await openFixtureImage(file, 0);
    const region = await controller.setRegion(0, -1, {
        regionType: CARTA.RegionType.RECTANGLE,
        controlPoints: [center, size],
    });
    if (!region.success) throw new Error(region.message);
    const outputFileName = runFileName(name);
    // saveImage rejects with the SAVE_FILE_ACK when the save fails.
    await saveImage(
        {
            fileId: 0,
            regionId: region.regionId,
            outputFileName,
            outputFileType: CARTA.FileType.FITS,
            channels,
            stokes,
            keepDegenerate,
        },
        false
    );
    return openSavedImage(outputFileName, CARTA.FileType.FITS, fileId);
}

/** The world coordinate of 0-based pixel i along 1-based FITS axis `axis`. */
function linearWorld(saved: CARTA.IOpenFileAck, axis: number, i: number) {
    const header = (key: string) => Number(headerEntry(saved, key + axis));
    return header('CRVAL') + (i + 1 - header('CRPIX')) * header('CDELT');
}

/** Flux density of the whole image, plane by plane, through REGION_STATS_DATA for the image region. */
async function fluxDensity(id: number, channel: number, stokes: number, first: boolean) {
    const pending = firstValueFrom(
        controller.statsStream.pipe(
            filter(
                (data) =>
                    data.fileId === id && data.regionId === -1 && data.channel === channel && data.stokes === stokes
            ),
            timeout(READ_FILE_TIMEOUT)
        )
    );
    if (first) {
        controller.setStatsRequirements({
            fileId: id,
            regionId: -1,
            statsConfigs: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.FluxDensity] }],
        });
    } else {
        await readReferenceTile(controller, id, channel, stokes);
    }
    const value = (await pending).statistics.find((s) => s.statsType === CARTA.StatsType.FluxDensity)?.value;
    expect(value).toBeDefined();
    return value!;
}

describe.each(cases.map((item, index) => ({ ...item, index })))(
    'Saved FITS of channels $channels, Stokes $stokes, keepDegenerate $keepDegenerate',
    ({
        index,
        channels,
        stokes,
        keepDegenerate,
        shape,
        axes,
        planes,
        frequenciesHz,
        stokesCodes,
        sky,
        pixelAreaArcsec2,
    }) => {
        let saved: CARTA.IOpenFileAck;
        beforeAll(
            async () => {
                await controller.connect(TEST_SERVER_URL);
                saved = await saveCrop(`reference-${index}.fits`, channels, stokes, keepDegenerate);
            },
            CONNECTION_TIMEOUT + SAVE_FILE_TIMEOUT + 2 * READ_FILE_TIMEOUT
        );
        afterAll(() => controller.closeConnection());

        test(
            'Retains axis order, frequency and Stokes coordinates, projected area and sky positions',
            async () => {
                expect(imageShape(saved)).toEqual(shape);
                const header = (key: string) => headerEntry(saved, key);
                expect(Number(header('NAXIS'))).toBe(shape.length);
                expect(axes.map((_, i) => header('CTYPE' + (i + 1)))).toEqual(axes);
                // Dropped axes leave no coordinate behind.
                expect(header('CTYPE' + (axes.length + 1))).toBeUndefined();
                expect(header('BUNIT')).toBe('Jy/beam');
                const pc = (i: number, j: number) => Number(header('PC' + i + '_' + j) ?? Number(i === j));
                const area =
                    Math.abs(
                        (pc(1, 1) * pc(2, 2) - pc(1, 2) * pc(2, 1)) *
                            Number(header('CDELT1')) *
                            Number(header('CDELT2'))
                    ) *
                    3600 ** 2;
                expect(area).toBeCloseTo(pixelAreaArcsec2, 9);
                expect(header('CUNIT1')).toBe('deg');
                expect(header('CUNIT2')).toBe('deg');
                const freqAxis = axes.indexOf('FREQ') + 1;
                const stokesAxis = axes.indexOf('STOKES') + 1;
                expect(freqAxis > 0).toBe(frequenciesHz.length > 0);
                expect(stokesAxis > 0).toBe(stokesCodes.length > 0);
                if (freqAxis) expect(header('CUNIT' + freqAxis)).toBe('Hz');
                for (let axis = 3; axis <= axes.length; axis++) {
                    for (let j = 1; j <= axes.length; j++) {
                        expect(pc(axis, j)).toBe(Number(axis === j));
                        expect(pc(j, axis)).toBe(Number(axis === j));
                    }
                }
                frequenciesHz.forEach((value, i) => expect(linearWorld(saved, freqAxis, i)).toBeCloseTo(value, 5));
                stokesCodes.forEach((value, i) => expect(linearWorld(saved, stokesAxis, i)).toBeCloseTo(value, 9));
                await assertSkyCoordinates(fileId, 'ICRS', sky);
            },
            READ_FILE_TIMEOUT
        );

        test('Reindexes the selected beam table', () => {
            expect(saved.beamTable).toHaveLength(planes.length);
            for (const { channel, stokes, majorAxis, minorAxis, pa } of planes) {
                const single = planes.length === 1;
                const beam = saved.beamTable.find(
                    (b) => b.channel === (single ? -1 : channel) && b.stokes === (single ? -1 : stokes)
                );
                expect(beam).toBeDefined();
                expect(beam!.majorAxis).toBeCloseTo(majorAxis, 5);
                expect(beam!.minorAxis).toBeCloseTo(minorAxis, 5);
                expect(beam!.pa).toBeCloseTo(pa, 5);
            }
        });

        test(
            'Preserves every selected plane and NaN',
            async () => {
                for (const { channel, stokes, values } of planes) {
                    const tile = await readReferenceTile(controller, fileId, channel, stokes);
                    expect([tile.width, tile.height]).toEqual(shape.slice(0, 2));
                    expect(Array.from(tile.values)).toEqual(values.map((v) => v ?? NaN));
                }
            },
            READ_FILE_TIMEOUT
        );

        test(
            'Converts Jy/beam to Jy with each selected beam',
            async () => {
                await readReferenceTile(controller, fileId, 0, 0);
                for (const { channel, stokes, fluxJy } of planes) {
                    const actual = await fluxDensity(fileId, channel, stokes, !channel && !stokes);
                    expect(Math.abs(actual - fluxJy)).toBeLessThan(fluxJy * 1e-6);
                }
            },
            READ_FILE_TIMEOUT * planes.length
        );
    }
);

// Frame::ValidateChannelStokes reads the Stokes stride of SAVE_FILE but not the channel stride, so a
// channel stride saves every channel in the range. The frontend always sends a channel stride of 1.
// CARTAvis/carta-backend#1762.
describe('Saved FITS with a channel stride', () => {
    let saved: CARTA.IOpenFileAck;
    beforeAll(
        async () => {
            await controller.connect(TEST_SERVER_URL);
            saved = await saveCrop(
                'reference-channel-stride.fits',
                channelStride.channels,
                channelStride.stokes,
                false
            );
        },
        CONNECTION_TIMEOUT + SAVE_FILE_TIMEOUT + 2 * READ_FILE_TIMEOUT
    );
    afterAll(() => controller.closeConnection());

    const frequencies = () => Array.from({ length: imageShape(saved)[2] ?? 0 }, (_, i) => linearWorld(saved, 3, i));

    test('Saves every channel in the range today, ignoring the stride (CARTAvis/carta-backend#1762)', () => {
        expect(headerEntry(saved, 'CTYPE3')).toBe('FREQ');
        const actual = frequencies();
        expect(actual).toHaveLength(channelStride.unstridedFrequenciesHz.length);
        actual.forEach((value, i) => expect(value).toBeCloseTo(channelStride.unstridedFrequenciesHz[i], 5));
    });

    test.skip('Saves only the channels of the stride (CARTAvis/carta-backend#1762)', () => {
        const actual = frequencies();
        expect(actual).toHaveLength(channelStride.frequenciesHz.length);
        actual.forEach((value, i) => expect(value).toBeCloseTo(channelStride.frequenciesHz[i], 5));
    });
});

// CARTA's pixel area for flux density is |CDELT1 CDELT2| times the lengths of the two PC rows
// (ComputeFluxDensity in StatsCalculator.cc multiplies casacore's increments). That is the projected area |det CD|
// only when the PC rows are orthogonal, as on the cube above. This image has sheared pixels.
// CARTAvis/carta-backend#1761.
describe('Flux density of an image with sheared pixels', () => {
    const { file: skewFile, fluxJy, incrementFluxJy } = reference.skew;
    let flux: number;
    beforeAll(
        async () => {
            await controller.connect(TEST_SERVER_URL);
            await openFixtureImage(skewFile, 0);
            flux = await fluxDensity(0, 0, 0, true);
        },
        CONNECTION_TIMEOUT + 2 * READ_FILE_TIMEOUT
    );
    afterAll(() => controller.closeConnection());

    test('Uses the product of the CDELT and PC row lengths today (CARTAvis/carta-backend#1761)', () => {
        expect(Math.abs(flux - incrementFluxJy)).toBeLessThan(incrementFluxJy * 1e-6);
    });

    test.skip('Uses the projected pixel area |det CD| (CARTAvis/carta-backend#1761)', () => {
        expect(Math.abs(flux - fluxJy)).toBeLessThan(fluxJy * 1e-6);
    });
});
