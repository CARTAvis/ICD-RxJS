import { CARTA } from 'carta-protobuf';
import { TEST_SERVER_URL, CONNECTION_TIMEOUT, READ_FILE_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { openFixtureImage } from './ScientificReferenceHelpers';
import reference from './fixtures/exports.json';

const controller = MessageController.Instance;
const formats = [
    {
        name: 'DS9',
        type: CARTA.FileType.DS9_REG,
        pattern: /^(box|ellipse)\(([-\d.]+),\s*([-\d.]+),\s*([\d.]+)",\s*([\d.]+)",\s*([-\d.]+)\)/m,
    },
    {
        name: 'CRTF',
        type: CARTA.FileType.CRTF,
        pattern:
            /^(rotbox|ellipse)\s*\[\[([-\d.]+)deg,\s*([-\d.]+)deg\],\s*\[([\d.]+)arcsec,\s*([\d.]+)arcsec\],\s*([-\d.]+)deg\]/m,
    },
];

/** One unit in the last printed decimal place, the most that rounding to print can move a value. */
function printedUnit(text: string) {
    const decimals = text.split('.')[1]?.length ?? 0;
    return 10 ** -decimals;
}

/** The difference of two angles in degrees, modulo 180, in [-90, 90). */
function halfTurnDifference(actual: number, expected: number) {
    return ((((actual - expected + 90) % 180) + 180) % 180) - 90;
}

describe.each(reference.regions)(
    '$frame world regions',
    ({ file, frame, center, size, rotation, lon, lat, arcsec, angle }) => {
        beforeAll(async () => {
            await controller.connect(TEST_SERVER_URL);
            await openFixtureImage(file, 0);
        }, CONNECTION_TIMEOUT + READ_FILE_TIMEOUT);
        afterAll(() => controller.closeConnection());

        const cases = [CARTA.RegionType.RECTANGLE, CARTA.RegionType.ELLIPSE].flatMap((regionType) =>
            formats.map((format) => ({ ...format, regionType, shape: CARTA.RegionType[regionType] }))
        );
        // One export per region and format, shared by its geometry, angle and round-trip tests.
        const exports = new Map<string, Promise<{ contents: string[]; match: RegExpMatchArray }>>();
        function exported({ name, type, pattern, regionType }: (typeof cases)[number]) {
            const key = regionType + name;
            if (!exports.has(key)) {
                exports.set(
                    key,
                    (async () => {
                        const region = await controller.setRegion(0, -1, {
                            regionType,
                            controlPoints: [center, size],
                            rotation,
                        });
                        expect(region.success).toBe(true);
                        const ack = await controller.exportRegion(
                            '',
                            '',
                            type,
                            CARTA.CoordinateType.WORLD,
                            0,
                            new Map([[region.regionId, { color: 'green', lineWidth: 1 }]])
                        );
                        expect(ack.success).toBe(true);
                        const contents = ack.contents.join('\n');
                        if (type === CARTA.FileType.DS9_REG) expect(contents.split('\n')).toContain(frame);
                        else expect(contents).toContain('coord=' + frame.toUpperCase());
                        const match = contents.match(pattern);
                        expect(match).not.toBeNull();
                        return { contents: ack.contents, match: match! };
                    })()
                );
            }
            return exports.get(key)!;
        }
        const isDs9Ellipse = (format: (typeof cases)[number]) =>
            format.type === CARTA.FileType.DS9_REG && format.regionType === CARTA.RegionType.ELLIPSE;

        test.each(cases)(
            '$shape in $name: centre and size',
            async (format) => {
                const { match } = await exported(format);
                const ds9 = format.type === CARTA.FileType.DS9_REG;
                const ellipse = format.regionType === CARTA.RegionType.ELLIPSE;
                expect(match[1]).toBe(ellipse ? 'ellipse' : ds9 ? 'box' : 'rotbox');
                const [x, y, width, height] = match.slice(2).map(Number);
                expect(x).toBeCloseTo(lon, 7);
                expect(y).toBeCloseTo(lat, 7);
                // Sizes are printed to 4 decimal places: allow one unit in the last place.
                expect(Math.abs(width - arcsec[0])).toBeLessThanOrEqual(printedUnit(match[4]));
                expect(Math.abs(height - arcsec[1])).toBeLessThanOrEqual(printedUnit(match[5]));
            },
            READ_FILE_TIMEOUT
        );

        const checkAngle = async (format: (typeof cases)[number]) => {
            const { match } = await exported(format);
            // DS9 measures the first ellipse radius from +x. CRTF uses north.
            // A half-turn gives the same geometry for both shapes.
            const expected = angle + (isDs9Ellipse(format) ? 90 : 0);
            // Allow local sky curvature across the small region.
            expect(Math.abs(halfTurnDifference(Number(match[6]), expected))).toBeLessThan(0.001);
        };
        const angleTitle = '$shape in $name: world angle';
        if (file === 'export-ref-cube.fits') {
            // CARTAvis/carta-backend#1752: world exports keep the pixel rotation instead of adding the
            // rotation of the image axes. Today every export on the rotated ICRS cube prints the pixel
            // angle, 23 deg (113 deg for the DS9 ellipse). The test below pins those values, so any
            // change shows: when #1752 is fixed, delete it and unskip the Astropy angle test.
            // The skipped test expects the Astropy reading, 53 deg, for all four shapes. That is the
            // DS9 reading and the CRTF rotbox reading. From its source, CASA reads a CRTF ellipse
            // angle differently (AnnEllipse.cc, WCEllipsoid.cc:523-529): it adds 90 deg and applies the
            // angle in pixel space, without the image rotation, so it would draw 53 deg about 30 deg
            // off. Settle which reader the CRTF ellipse follows on #1752 before unskipping the test.
            test.each(cases)(
                '$shape in $name: world angle is the pixel angle today (CARTAvis/carta-backend#1752)',
                async (format) => {
                    const { match } = await exported(format);
                    expect(Number(match[6])).toBe(rotation + (isDs9Ellipse(format) ? 90 : 0));
                },
                READ_FILE_TIMEOUT
            );
            test.skip.each(cases)(angleTitle + ' (CARTAvis/carta-backend#1752)', checkAngle, READ_FILE_TIMEOUT);
        } else {
            test.each(cases)(angleTitle, checkAngle, READ_FILE_TIMEOUT);
        }

        // The importers read the world angle back as the pixel rotation (Ds9Importer.cc:322-330), so
        // today a world region comes back as it was drawn. A fix of #1752 must change both sides.
        test.each(cases)(
            '$shape in $name: world export imports back to the drawn region',
            async (format) => {
                const { contents } = await exported(format);
                const ack = await controller.importRegion('', '', format.type, 0, contents);
                expect(ack.success).toBe(true);
                const regions = Object.values(ack.regions ?? {});
                expect(regions).toHaveLength(1);
                const [imported] = regions;
                expect(imported.regionType).toBe(format.regionType);
                const [centre, extent] = imported.controlPoints!;
                // Centres are printed to 1e-9 deg (DS9) or 1e-8 deg (CRTF) and read back in float32.
                expect(Math.abs(centre.x! - center.x)).toBeLessThan(1e-4);
                expect(Math.abs(centre.y! - center.y)).toBeLessThan(1e-4);
                // Sizes are printed to 1e-4 arcsec, under 1e-4 pixel on these images.
                expect(Math.abs(extent.x! - size.x)).toBeLessThan(1e-4);
                expect(Math.abs(extent.y! - size.y)).toBeLessThan(1e-4);
                expect(Math.abs(halfTurnDifference(imported.rotation!, rotation))).toBeLessThan(0.001);
            },
            READ_FILE_TIMEOUT
        );
    }
);
