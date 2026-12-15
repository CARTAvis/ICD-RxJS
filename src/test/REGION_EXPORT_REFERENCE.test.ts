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

        for (const regionType of [CARTA.RegionType.RECTANGLE, CARTA.RegionType.ELLIPSE]) {
            test.each(formats)(
                CARTA.RegionType[regionType] + ' in $name',
                async ({ type, pattern }) => {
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
                    const ds9 = type === CARTA.FileType.DS9_REG;
                    if (ds9) expect(contents.split('\n')).toContain(frame);
                    else expect(contents).toContain('coord=' + frame.toUpperCase());
                    const match = contents.match(pattern);
                    expect(match).not.toBeNull();
                    const ellipse = regionType === CARTA.RegionType.ELLIPSE;
                    expect(match![1]).toBe(ellipse ? 'ellipse' : ds9 ? 'box' : 'rotbox');
                    const [x, y, width, height, rotationDeg] = match!.slice(2).map(Number);
                    expect(x).toBeCloseTo(lon, 7);
                    expect(y).toBeCloseTo(lat, 7);
                    expect(width).toBeCloseTo(arcsec[0], 4);
                    expect(height).toBeCloseTo(arcsec[1], 4);
                    // DS9 measures the first ellipse radius from +x. CRTF uses north.
                    // A half-turn gives the same geometry for both shapes.
                    const expected = angle + (ds9 && ellipse ? 90 : 0);
                    const error = rotationDeg - expected;
                    const normalized = rotationDeg - 180 * Math.round(error / 180);
                    // Allow local sky curvature across the small region.
                    if (!(Math.abs(normalized - expected) < 0.001)) {
                        throw new Error(
                            'Expected world angle ' + expected + ' deg modulo 180, received ' + rotationDeg + ' deg'
                        );
                    }
                },
                READ_FILE_TIMEOUT
            );
        }
    }
);
