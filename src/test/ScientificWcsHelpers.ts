import { CARTA } from 'carta-protobuf';
import { runFileName } from './CommonHelpers';
import { MessageController } from './MessageController';
import { computedEntry, headerEntry, openSavedImage, saveImage } from './SaveImageHelpers';
import type moment from './fixtures/small-moment-map.json';
import type pv from './fixtures/pv-diagram.json';

export const SAVED_IMAGE_FILE_ID = 89;
export const SECOND_SAVED_IMAGE_FILE_ID = 90;

export async function reopenFits(ack: CARTA.IOpenFileAck, name: string, savedId: number) {
    const outputFileName = runFileName(name + '.fits');
    const result = await saveImage({ fileId: ack.fileId, outputFileName, outputFileType: CARTA.FileType.FITS }, false);
    expect(result.success).toBe(true);
    return openSavedImage(outputFileName, CARTA.FileType.FITS, savedId);
}

export async function assertSkyCoordinates(fileId: number, frame: string, sky: typeof moment.coordinates.sky) {
    const controller = MessageController.Instance;
    for (const sample of sky) {
        const region = await controller.setRegion(fileId, -1, {
            regionType: CARTA.RegionType.POINT,
            controlPoints: [sample.point],
        });
        expect(region.success).toBe(true);
        const exported = await controller.exportRegion(
            '',
            '',
            CARTA.FileType.DS9_REG,
            CARTA.CoordinateType.WORLD,
            fileId,
            new Map([[region.regionId, { color: 'green', lineWidth: 1 }]])
        );
        expect(exported.success).toBe(true);
        const contents = exported.contents.join('\n');
        expect(contents.split('\n')).toContain(frame.toLowerCase());
        const point = contents.match(/point\(([-\d.]+),\s*([-\d.]+)\)/);
        expect(point).not.toBeNull();
        expect(Number(point![1])).toBeCloseTo(sample.raDeg, 7);
        expect(Number(point![2])).toBeCloseTo(sample.decDeg, 7);
    }
}

/** CARTA reports a single velocity or the two endpoints to four decimal places. */
export function assertRadioVelocity(ack: CARTA.IOpenFileAck, velocities: number[]) {
    expect(computedEntry(ack, 'Velocity definition')).toEqual('RADIO');
    if (velocities.length === 1) {
        const entry = computedEntry(ack, 'Velocity');
        const match = /^([-\d.]+) \(km\/s\)$/.exec(entry);
        expect(match, `Unexpected Velocity entry: ${entry}`).not.toBeNull();
        expect(Math.abs(Number(match![1]) - velocities[0])).toBeLessThanOrEqual(5.5e-5);
    } else {
        const entry = computedEntry(ack, 'Velocity range');
        const match = /^\[([-\d.]+), ([-\d.]+)\] \(km\/s\)$/.exec(entry);
        expect(match, `Unexpected Velocity range entry: ${entry}`).not.toBeNull();
        expect(Math.abs(Number(match![1]) - velocities[0])).toBeLessThanOrEqual(5.5e-5);
        expect(Math.abs(Number(match![2]) - velocities[velocities.length - 1])).toBeLessThanOrEqual(5.5e-5);
    }
}

// These QA cubes have independent axes. FITS defaults omitted PC entries to identity.
function assertSpectrum(
    ack: CARTA.IOpenFileAck,
    axis: number,
    expected: typeof moment.coordinates | typeof pv.coordinates
) {
    for (const entry of ack.fileInfoExtended.headerEntries) {
        expect(entry.name).not.toMatch(/^CD\d+_\d+$/);
        const pc = /^PC(\d+)_(\d+)$/.exec(entry.name);
        if (pc) {
            const diagonal = Number(pc[1]) === Number(pc[2]);
            expect(Number(entry.value)).toEqual(diagonal ? 1 : 0);
        }
    }
    // casacore writes units in its own case, such as Jy/beam for JY/BEAM.
    expect(headerEntry(ack, 'BUNIT').toLowerCase()).toEqual(expected.brightnessUnit.toLowerCase());
    expect(headerEntry(ack, 'SPECSYS')).toEqual(expected.spectralFrame);
    const rest = Number(headerEntry(ack, 'RESTFRQ'));
    expect(rest).toEqual(expected.restFrequency);
    expect(headerEntry(ack, `CTYPE${axis}`)).toEqual('FREQ');
    expect(headerEntry(ack, `CUNIT${axis}`)).toEqual('Hz');
    expect(Number(headerEntry(ack, `NAXIS${axis}`))).toEqual(expected.frequenciesHz.length);
    const frequency = Number(headerEntry(ack, `CRVAL${axis}`));
    const increment = Number(headerEntry(ack, `CDELT${axis}`));
    const referencePixel = Number(headerEntry(ack, `CRPIX${axis}`));
    for (const [channel, hz] of expected.frequenciesHz.entries()) {
        // ICD header values are rounded to 0.1 Hz at 230 GHz.
        const actual = frequency + (channel + 1 - referencePixel) * increment;
        expect(Math.abs(actual - hz)).toBeLessThan(0.1);
    }
    assertRadioVelocity(ack, expected.velocitiesKmS);
}

/** A line cut's offsets are centered on its midpoint. A polyline's distances start at its first point. */
export function assertPvCoordinates(
    ack: CARTA.IOpenFileAck,
    expected: typeof pv.coordinates,
    reverse: boolean,
    polyline = false
) {
    assertSpectrum(ack, reverse ? 1 : 2, expected);
    const axis = reverse ? 2 : 1;
    expect(headerEntry(ack, `CTYPE${axis}`)).toEqual(polyline ? 'DISTANCE' : 'OFFSET');
    expect(headerEntry(ack, `CUNIT${axis}`)).toEqual('arcsec');
    expect(Number(headerEntry(ack, `NAXIS${axis}`))).toEqual(expected.offsetsArcsec.length);
    const center = Number(headerEntry(ack, `CRPIX${axis}`));
    const origin = Number(headerEntry(ack, `CRVAL${axis}`));
    const step = Number(headerEntry(ack, `CDELT${axis}`));
    expect(center).toEqual(polyline ? 1 : (expected.offsetsArcsec.length + 1) / 2);
    expect(origin).toEqual(0);
    expected.offsetsArcsec.forEach((value, index) => {
        expect(origin + (index + 1 - center) * step).toBeCloseTo(value, 7);
    });
}

export async function assertMomentCoordinates(ack: CARTA.IOpenFileAck, expected: typeof moment.coordinates) {
    assertSpectrum(ack, 3, expected);
    expect(headerEntry(ack, 'RADESYS')).toEqual(expected.frame);
    expect(Number(headerEntry(ack, 'EQUINOX'))).toEqual(expected.equinox);
    expected.axes.forEach((type, index) => {
        const axis = index + 1;
        expect(headerEntry(ack, `CTYPE${axis}`)).toEqual(type);
        expect(headerEntry(ack, `CUNIT${axis}`)).toEqual('deg');
        expect(Number(headerEntry(ack, `CRPIX${axis}`))).toEqual(expected.referencePixel[index]);
        expect(Number(headerEntry(ack, `CRVAL${axis}`))).toBeCloseTo(expected.referenceDeg[index], 8);
        expect(Number(headerEntry(ack, `CDELT${axis}`))).toBeCloseTo(expected.stepDeg[index], 12);
    });
    await assertSkyCoordinates(ack.fileId, expected.frame, expected.sky);
}
