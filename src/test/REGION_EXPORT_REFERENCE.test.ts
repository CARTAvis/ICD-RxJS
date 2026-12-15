import { CARTA } from 'carta-protobuf';
import { assertBasePath, SAVE_SUBDIRECTORY, TEST_SERVER_URL, READ_FILE_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { openImage } from './SaveImageHelpers';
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

describe.each(reference.regions)(
    '$frame world regions',
    ({ file, frame, center, size, rotation, lon, lat, arcsec, angle }) => {
        beforeAll(async () => {
            await controller.connect(TEST_SERVER_URL);
            const source = { fileId: 0, file, directory: SAVE_SUBDIRECTORY, hdu: '0' };
            await assertBasePath([source]);
            const opened = await openImage(source);
            if (!opened.success) throw new Error(opened.message);
        }, READ_FILE_TIMEOUT);
        afterAll(() => controller.closeConnection());

        const cases = [CARTA.RegionType.RECTANGLE, CARTA.RegionType.ELLIPSE].flatMap((regionType) =>
            formats.map((format) => ({ ...format, regionType, shape: CARTA.RegionType[regionType] }))
        );
        // One export per region and format, shared by its geometry and angle tests.
        const exports = new Map<string, Promise<RegExpMatchArray>>();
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
                        return match!;
                    })()
                );
            }
            return exports.get(key)!;
        }

        test.each(cases)(
            '$shape in $name: centre and size',
            async (format) => {
                const match = await exported(format);
                const ds9 = format.type === CARTA.FileType.DS9_REG;
                const ellipse = format.regionType === CARTA.RegionType.ELLIPSE;
                expect(match[1]).toBe(ellipse ? 'ellipse' : ds9 ? 'box' : 'rotbox');
                const [x, y, width, height] = match.slice(2).map(Number);
                expect(x).toBeCloseTo(lon, 7);
                expect(y).toBeCloseTo(lat, 7);
                expect(width).toBeCloseTo(arcsec[0], 4);
                expect(height).toBeCloseTo(arcsec[1], 4);
            },
            READ_FILE_TIMEOUT
        );

        const checkAngle = async (format: (typeof cases)[number]) => {
            const match = await exported(format);
            const rotationDeg = Number(match[6]);
            // DS9 measures the first ellipse radius from +x. CRTF uses north.
            // A half-turn gives the same geometry for both shapes.
            const ds9Ellipse = format.type === CARTA.FileType.DS9_REG && format.regionType === CARTA.RegionType.ELLIPSE;
            const expected = angle + (ds9Ellipse ? 90 : 0);
            const error = rotationDeg - expected;
            const normalized = rotationDeg - 180 * Math.round(error / 180);
            // Allow local sky curvature across the small region.
            if (!(Math.abs(normalized - expected) < 0.001)) {
                throw new Error(
                    'Expected world angle ' + expected + ' deg modulo 180, received ' + rotationDeg + ' deg'
                );
            }
        };
        // CARTAvis/carta-backend#1752: exports keep the pixel rotation instead of adding the rotation
        // of the image axes, so every angle on the rotated ICRS cube differs. Remove `.fails` when
        // these tests start failing because the backend has been fixed.
        const angleTitle = '$shape in $name: world angle';
        if (file === 'export-ref-cube.fits') test.fails.each(cases)(angleTitle, checkAngle, READ_FILE_TIMEOUT);
        else test.each(cases)(angleTitle, checkAngle, READ_FILE_TIMEOUT);
    }
);
