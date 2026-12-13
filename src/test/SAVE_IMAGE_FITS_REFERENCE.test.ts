import { CARTA } from 'carta-protobuf';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    READ_FILE_TIMEOUT,
    runFileName,
    SAVE_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { MessageController } from './MessageController';
import { headerEntry, imageShape, openImage, openSavedImage, saveImage } from './SaveImageHelpers';
import { readReferenceTile } from './ScientificReferenceHelpers';
import reference from './fixtures/saved-crop.json';

describe('Saved FITS crop agrees with the source pixels and WCS', () => {
    const controller = MessageController.Instance;
    const sourceId = 0;
    const savedId = 1;
    const filename = runFileName('scientific-reference-crop.fits');
    let saved: CARTA.IOpenFileAck;

    beforeAll(async () => {
        await controller.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    test(
        'Writes and opens the FITS crop',
        async () => {
            const source: CARTA.IOpenFile = {
                fileId: sourceId,
                file: reference.source.file,
                directory: TEST_SUBDIRECTORY,
                hdu: '0',
            };
            await assertBasePath([source]);
            expect((await openImage(source)).success).toBe(true);
            const region = await controller.setRegion(sourceId, -1, {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [reference.center, reference.size],
            });
            expect(region.success).toBe(true);
            const result = await saveImage(
                {
                    fileId: sourceId,
                    outputFileName: filename,
                    outputFileType: CARTA.FileType.FITS,
                    regionId: region.regionId,
                    channels: reference.channels,
                    restFreq: reference.restFrequency,
                },
                false
            );
            expect(result.success).toBe(true);
            saved = await openSavedImage(filename, CARTA.FileType.FITS, savedId);
        },
        SAVE_FILE_TIMEOUT + READ_FILE_TIMEOUT
    );

    test(
        'Preserves axis order, shape, every selected pixel, and its NaN mask',
        async () => {
            expect(imageShape(saved)).toEqual(reference.shape);
            expect(reference.axes.map((_, axis) => headerEntry(saved, `CTYPE${axis + 1}`))).toEqual(reference.axes);
            for (const [channel, plane] of reference.planes.entries()) {
                const { width, height, values } = await readReferenceTile(controller, savedId, channel);
                expect([width, height]).toEqual(reference.shape.slice(0, 2));
                expect(Array.from(values)).toEqual(plane.map((value) => value ?? NaN));
            }
        },
        READ_FILE_TIMEOUT * reference.planes.length
    );

    test('Preserves descending frequencies and applies the requested radio velocity zero point', () => {
        const rest = Number(headerEntry(saved, 'RESTFRQ'));
        const referencePixel = Number(headerEntry(saved, 'CRPIX3'));
        const referenceFrequency = Number(headerEntry(saved, 'CRVAL3'));
        const channelWidth = Number(headerEntry(saved, 'CDELT3'));
        expect(rest).toEqual(reference.restFrequency);
        expect(channelWidth).toBeLessThan(0);
        reference.frequenciesHz.forEach((expected, channel) => {
            const frequency = referenceFrequency + (channel + 1 - referencePixel) * channelWidth;
            expect(Math.abs(frequency - expected)).toBeLessThan(0.2);
            const radioVelocity = 299792.458 * (1 - frequency / rest);
            expect(Math.abs(radioVelocity - reference.velocitiesKmS[channel])).toBeLessThan(1e-6);
        });
    });

    test(
        'Exports the saved sky positions in ICRS',
        async () => {
            for (const sample of reference.sky) {
                const region = await controller.setRegion(savedId, -1, {
                    regionType: CARTA.RegionType.POINT,
                    controlPoints: [sample.point],
                });
                expect(region.success).toBe(true);
                const exported = await controller.exportRegion(
                    '',
                    '',
                    CARTA.FileType.DS9_REG,
                    CARTA.CoordinateType.WORLD,
                    savedId,
                    new Map([[region.regionId, { color: 'green', lineWidth: 1 }]])
                );
                expect(exported.success).toBe(true);
                const contents = exported.contents.join('\n');
                expect(contents).toMatch(/^icrs$/m);
                const point = contents.match(/point\(([-\d.]+),\s*([-\d.]+)\)/);
                expect(point).not.toBeNull();
                expect(Number(point![1])).toBeCloseTo(sample.raDeg, 7);
                expect(Number(point![2])).toBeCloseTo(sample.decDeg, 7);
            }
        },
        READ_FILE_TIMEOUT
    );

    afterAll(() => controller.closeConnection());
});
