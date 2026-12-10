import { CARTA } from 'carta-protobuf';

/**
 * Assertions for regions as IMPORT_REGION_ACK returns them, shared by the region import and export
 * tests.
 */

export interface ExpectedRegion {
    regionType: CARTA.RegionType;
    /** Centre, then size, for a rectangle or ellipse; the point, ends or vertices otherwise */
    controlPoints: CARTA.IPoint[];
    rotation: number;
}

/**
 * The first line of a DS9 region file CARTA writes. It ends with the backend's version, which the
 * tests do not pin.
 */
export const DS9_HEADER_PATTERN = /^# Region file format: DS9 CARTA \S+$/;

/** Unique to this test file's run: the time it started and its process id */
const RUN_ID = `${Date.now().toString(36)}_${process.pid.toString(36)}`;

/**
 * The name with a suffix unique to this run before its extension, e.g. "regions_<run>.reg". There is
 * no message to delete a file, so a file written in an earlier run is left behind: an export written
 * under a fresh name is read back only if this run wrote it.
 */
export function runFileName(name: string): string {
    const dot = name.lastIndexOf('.');
    return `${name.slice(0, dot)}_${RUN_ID}${name.slice(dot)}`;
}

/** The global properties line CARTA writes after the header of a DS9 region file */
export const DS9_GLOBAL_LINE =
    'global color=green dashlist=8 3 width=1 font="helvetica 10 normal roman" select=1 highlite=1 dash=0 fixed=0 edit=1 move=1 delete=1 include=1 source=1';

export function describeRegion(region: ExpectedRegion): string {
    const points = region.controlPoints.map((point) => `(${point.x ?? 0}, ${point.y ?? 0})`).join(', ');
    return `${CARTA.RegionType[region.regionType]} [${points}], rotation ${region.rotation}`;
}

/**
 * A control point coordinate or rotation, which travels as float32: equal to the expected value as
 * float32 when no tolerance is given, otherwise within the tolerance of it.
 */
export function assertRegionValue(actual: number, expected: number, tolerance?: number) {
    if (tolerance === undefined) {
        expect(actual).toEqual(Math.fround(expected));
    } else {
        expect(actual).toBeGreaterThanOrEqual(expected - tolerance);
        expect(actual).toBeLessThanOrEqual(expected + tolerance);
    }
}

/** The ids of the regions and of their styles, which have to be the same consecutive run. */
export function assertRegionIds(ack: CARTA.IImportRegionAck, firstRegionId: number, count: number) {
    const expectedIds = Array.from({ length: count }, (_, index) => String(firstRegionId + index));
    expect(Object.keys(ack.regions ?? {})).toEqual(expectedIds);
    expect(Object.keys(ack.regionStyles ?? {})).toEqual(expectedIds);
}

export function assertRegion(actual: CARTA.IRegionInfo, expected: ExpectedRegion, tolerance?: number) {
    expect(actual.regionType).toEqual(expected.regionType);
    assertRegionValue(actual.rotation, expected.rotation, tolerance);
    expect(actual.controlPoints.length).toEqual(expected.controlPoints.length);
    actual.controlPoints.forEach((point, index) => {
        assertRegionValue(point.x, expected.controlPoints[index].x ?? 0, tolerance);
        assertRegionValue(point.y, expected.controlPoints[index].y ?? 0, tolerance);
    });
}

/**
 * The name, color, line width and dash list of a style, and, if the expected style has one, the
 * fields of its annotation style it lists.
 */
export function assertRegionStyle(actual: CARTA.IRegionStyle, expected: CARTA.IRegionStyle) {
    expect(actual.name).toEqual(expected.name ?? '');
    expect(actual.color).toEqual(expected.color);
    expect(actual.lineWidth).toEqual(expected.lineWidth);
    expect(actual.dashList).toEqual(expected.dashList ?? []);
    if (expected.annotationStyle) {
        expect(actual.annotationStyle).toMatchObject(expected.annotationStyle);
    }
}
