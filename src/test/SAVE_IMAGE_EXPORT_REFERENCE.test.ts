import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import {
    assertBasePath,
    SAVE_SUBDIRECTORY,
    TEST_SERVER_URL,
    runFileName,
    READ_FILE_TIMEOUT,
    SAVE_FILE_TIMEOUT,
} from './CommonHelpers';
import { MessageController } from './MessageController';
import { openImage, openSavedImage, saveImage, imageShape, headerEntry } from './SaveImageHelpers';
import { readReferenceTile } from './ScientificReferenceHelpers';
import { assertSkyCoordinates } from './ScientificWcsHelpers';
import reference from './fixtures/exports.json';

const controller = MessageController.Instance;
const fileId = 1;
const { file, center, size, cases } = reference.saved;

describe.each(cases)(
    'Saved FITS $shape',
    ({ channels, stokes, shape, axes, planes, frequenciesHz, stokesCodes, sky, pixelAreaArcsec2 }) => {
        let saved: CARTA.IOpenFileAck;
        beforeAll(async () => {
            await controller.connect(TEST_SERVER_URL);
            const source = { fileId: 0, file, directory: SAVE_SUBDIRECTORY, hdu: '0' };
            await assertBasePath([source]);
            const opened = await openImage(source);
            if (!opened.success) throw new Error(opened.message);
            const region = await controller.setRegion(0, -1, {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [center, size],
            });
            if (!region.success) throw new Error(region.message);
            const outputFileName = runFileName('reference-' + shape.length + 'd.fits');
            const result = await saveImage(
                {
                    fileId: 0,
                    regionId: region.regionId,
                    outputFileName,
                    outputFileType: CARTA.FileType.FITS,
                    channels,
                    stokes,
                    keepDegenerate: false,
                },
                false
            );
            if (!result.success) throw new Error(result.message);
            saved = await openSavedImage(outputFileName, CARTA.FileType.FITS, fileId);
        }, SAVE_FILE_TIMEOUT + READ_FILE_TIMEOUT);
        afterAll(() => controller.closeConnection());

        test(
            'Retains axis order, frequency and Stokes coordinates, projected area and sky positions',
            async () => {
                expect(imageShape(saved)).toEqual(shape);
                const header = (key: string) => headerEntry(saved, key);
                expect(Number(header('NAXIS'))).toBe(shape.length);
                expect(axes.map((_, i) => header('CTYPE' + (i + 1)))).toEqual(axes);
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
                if (axes.includes('FREQ')) expect(header('CUNIT3')).toBe('Hz');
                for (let axis = 3; axis <= axes.length; axis++) {
                    for (let j = 1; j <= axes.length; j++) {
                        expect(pc(axis, j)).toBe(Number(axis === j));
                        expect(pc(j, axis)).toBe(Number(axis === j));
                    }
                    const expected = axis === 3 ? frequenciesHz : stokesCodes;
                    expected.forEach((value, i) => {
                        const actual =
                            Number(header('CRVAL' + axis)) +
                            (i + 1 - Number(header('CRPIX' + axis))) * Number(header('CDELT' + axis));
                        expect(actual).toBeCloseTo(value, 5);
                    });
                }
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
                    const pending = firstValueFrom(
                        controller.statsStream.pipe(
                            filter(
                                (data) =>
                                    data.fileId === fileId &&
                                    data.regionId === -1 &&
                                    data.channel === channel &&
                                    data.stokes === stokes
                            ),
                            timeout(READ_FILE_TIMEOUT)
                        )
                    );
                    if (!channel && !stokes) {
                        controller.setStatsRequirements({
                            fileId,
                            regionId: -1,
                            statsConfigs: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.FluxDensity] }],
                        });
                    } else {
                        await readReferenceTile(controller, fileId, channel, stokes);
                    }
                    const actual = (await pending).statistics.find(
                        (s) => s.statsType === CARTA.StatsType.FluxDensity
                    )?.value;
                    expect(actual).toBeDefined();
                    expect(Math.abs(actual! - fluxJy)).toBeLessThan(fluxJy * 1e-6);
                }
            },
            READ_FILE_TIMEOUT * planes.length
        );
    }
);
