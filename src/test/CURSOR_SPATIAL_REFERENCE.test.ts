import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { CONNECTION_TIMEOUT, OPEN_FILE_TIMEOUT } from './CommonHelpers';
import { spatialProfile, spatialProfileValues } from './CursorHelpers';
import { MessageController } from './MessageController';
import { checkSamples, openGradient } from './SpatialRasterHelpers';
import reference from './fixtures/spatial-raster.json';

const controller = MessageController.Instance;

function nextProfile(regionId: number) {
    return firstValueFrom(
        controller.spatialProfileStream.pipe(
            filter((data) => data.fileId === 0 && data.regionId === regionId),
            timeout(5000)
        )
    );
}

describe('Spatial profiles from the FITS gradient', () => {
    beforeEach(openGradient, CONNECTION_TIMEOUT + OPEN_FILE_TIMEOUT);
    afterEach(() => controller.closeConnection());

    test.each(reference.cursors.map((c) => ({ ...c, mip: c.profiles[0].mip, start: c.profiles[0].start })))(
        'Cursor ($x, $y) mip $mip start $start',
        async ({ x, y, value, profiles }) => {
            const moved = nextProfile(0);
            controller.setCursor(0, x, y);
            expect((await moved).value).toEqual(value ?? NaN);
            const received = nextProfile(0);
            controller.setSpatialRequirements({
                fileId: 0,
                regionId: 0,
                spatialProfiles: profiles.map(({ coordinate, start, end, mip }) => ({ coordinate, start, end, mip })),
            });
            const data = await received;
            expect(data).toMatchObject({ x, y, channel: 0, stokes: 0 });
            expect(data.profiles).toHaveLength(2);
            for (const { coordinate, start, end, mip, values } of profiles) {
                const profile = spatialProfile(data, coordinate);
                expect(profile).toMatchObject({ start, end, mip });
                checkSamples(spatialProfileValues(profile), values, 0);
            }
        }
    );

    const lineTitle = 'Cut $path with averaging width $width';
    const checkLine = async ({ points, width, values }: (typeof reference.lines)[number]) => {
        const polyline = points.length > 2;
        const ack = await controller.setRegion(0, -1, {
            regionType: polyline ? CARTA.RegionType.POLYLINE : CARTA.RegionType.LINE,
            controlPoints: points,
            rotation: 0,
        });
        expect(ack.success).toBe(true);
        const received = nextProfile(ack.regionId);
        controller.setSpatialRequirements({
            fileId: 0,
            regionId: ack.regionId,
            spatialProfiles: [{ coordinate: 'x', width }],
        });
        const data = await received;
        const profile = spatialProfile(data, 'x');
        expect(profile).toMatchObject({
            start: 0,
            end: values.length - 1,
            lineAxis: { axisType: polyline ? CARTA.ProfileAxisType.Distance : CARTA.ProfileAxisType.Offset },
        });
        checkSamples(spatialProfileValues(profile), values, 0);
    };
    // CARTAvis/carta-backend#1750: the averaging width runs along the cut, so wider apertures on
    // axis-aligned segments differ. Remove `.fails` when these tests start failing because the
    // backend has been fixed.
    const widthAlongCut = new Set([
        '0,8 to 516,8 width 3',
        '0,8 to 516,8 width 5',
        '516,0 to 516,18 width 3',
        '10,8 to 20,8 to 20,16 to 6,16 width 3',
    ]);
    const lines = reference.lines.map((line) => ({
        ...line,
        path: line.points.map((p) => [p.x, p.y].join(',')).join(' to '),
    }));
    const knownFailure = ({ path, width }: (typeof lines)[number]) => widthAlongCut.has(`${path} width ${width}`);
    test.each(lines.filter((line) => !knownFailure(line)))(lineTitle, checkLine, 10000);
    test.fails.each(lines.filter(knownFailure))(lineTitle, checkLine, 10000);
});
