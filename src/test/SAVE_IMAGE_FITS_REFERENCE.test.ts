import { assertRadioVelocity, assertSkyCoordinates } from './ScientificWcsHelpers';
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
            // Read back to channel zero after a different channel.
            for (const [channel, plane] of Array.from(reference.planes.entries()).reverse()) {
                const { width, height, values } = await readReferenceTile(controller, savedId, channel);
                expect([width, height]).toEqual(reference.shape.slice(0, 2));
                expect(Array.from(values)).toEqual(plane.map((value) => value ?? NaN));
            }
        },
        READ_FILE_TIMEOUT * reference.planes.length
    );

    test('Preserves descending frequencies and applies the requested radio velocity zero point', () => {
        // The linear frequency formula below requires an uncoupled PC/CDELT axis in Hz.
        expect(headerEntry(saved, 'CUNIT3')).toEqual('Hz');
        const spectralRow = reference.axes.map((_, index) => {
            const coefficient = headerEntry(saved, `PC3_${index + 1}`);
            // FITS defaults omitted PC entries to the identity matrix.
            return coefficient === undefined ? Number(index === 2) : Number(coefficient);
        });
        expect(spectralRow).toEqual([0, 0, 1, 0]);
        expect(saved.fileInfoExtended.headerEntries.some((entry) => /^CD\d+_\d+$/.test(entry.name))).toBe(false);

        const rest = Number(headerEntry(saved, 'RESTFRQ'));
        const referencePixel = Number(headerEntry(saved, 'CRPIX3'));
        const referenceFrequency = Number(headerEntry(saved, 'CRVAL3'));
        const channelWidth = Number(headerEntry(saved, 'CDELT3'));
        expect(rest).toEqual(reference.restFrequency);
        expect(channelWidth).toBeLessThan(0);
        reference.frequenciesHz.forEach((expected, channel) => {
            const frequency = referenceFrequency + (channel + 1 - referencePixel) * channelWidth;
            expect(Math.abs(frequency - expected)).toBeLessThan(0.2);
        });
        assertRadioVelocity(saved, reference.velocitiesKmS);
    });

    test(
        'Exports the saved sky positions in ICRS',
        () => assertSkyCoordinates(savedId, 'ICRS', reference.sky),
        READ_FILE_TIMEOUT
    );

    afterAll(() => controller.closeConnection());
});
