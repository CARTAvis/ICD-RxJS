import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { CONNECTION_TIMEOUT, CURSOR_TIMEOUT, OPEN_FILE_TIMEOUT, SET_REGION_TIMEOUT } from './CommonHelpers';
import { spatialProfile, spatialProfileValues } from './CursorHelpers';
import { MessageController } from './MessageController';
import { checkSamples, openGradient } from './SpatialRasterHelpers';
import reference from './fixtures/spatial-raster.json';

const controller = MessageController.Instance;
const LINE_TEST_TIMEOUT = SET_REGION_TIMEOUT * 6;
const LINE_STREAM_TIMEOUT = SET_REGION_TIMEOUT * 5;

function nextProfile(regionId: number, waitMs: number) {
    return firstValueFrom(
        controller.spatialProfileStream.pipe(
            filter((data) => data.fileId === 0 && data.regionId === regionId),
            timeout(waitMs)
        )
    );
}

describe('Spatial profiles from the FITS gradient', () => {
    beforeEach(() => openGradient(), CONNECTION_TIMEOUT + OPEN_FILE_TIMEOUT);
    afterEach(() => controller.closeConnection());

    test.each(
        reference.cursors.map((c) => ({
            ...c,
            mip: c.profiles[0].mip,
            start: c.profiles[0].start,
            end: c.profiles[0].end,
        }))
    )(
        'Cursor ($x, $y) mip $mip start $start end $end',
        async ({ x, y, value, profiles }) => {
            const moved = nextProfile(0, CURSOR_TIMEOUT);
            controller.setCursor(0, x, y);
            expect((await moved).value).toEqual(value ?? NaN);
            const received = nextProfile(0, CURSOR_TIMEOUT);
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
        },
        CURSOR_TIMEOUT * 2
    );

    const requestLineProfile = async ({ points, width, values }: (typeof reference.lines)[number]) => {
        const polyline = points.length > 2;
        const ack = await controller.setRegion(0, -1, {
            regionType: polyline ? CARTA.RegionType.POLYLINE : CARTA.RegionType.LINE,
            controlPoints: points,
            rotation: 0,
        });
        expect(ack.success).toBe(true);
        const received = nextProfile(ack.regionId, LINE_STREAM_TIMEOUT);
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
        const decoded = spatialProfileValues(profile);
        expect(decoded).toHaveLength(values.length);
        return decoded;
    };

    // CARTAvis/carta-backend#1750: the averaging width runs along the cut, so wider apertures on
    // axis-aligned segments and width != 3 on oblique segments differ.
    const widthAlongCut = new Set([
        '0,8 to 516,8 width 3',
        '0,8 to 516,8 width 5',
        '30,4 to 38,12 width 1',
        '30,4 to 38,12 width 5',
        '516,0 to 516,18 width 3',
        '10,8 to 20,8 to 20,16 to 6,16 width 3',
    ]);
    const lines = reference.lines.map((line) => ({
        ...line,
        path: line.points.map((p) => [p.x, p.y].join(',')).join(' to '),
    }));
    const knownFailure = ({ path, width }: (typeof lines)[number]) => widthAlongCut.has(`${path} width ${width}`);

    test.each(lines)(
        'Cut $path with averaging width $width',
        async (line) => {
            const decoded = await requestLineProfile(line);
            if (!knownFailure(line)) {
                checkSamples(decoded, line.values, 0);
            }
        },
        LINE_TEST_TIMEOUT
    );

    test.skip.each(lines.filter(knownFailure))(
        'Cut $path with averaging width $width pixels match across-cut reference (CARTAvis/carta-backend#1750)',
        async (line) => {
            const decoded = await requestLineProfile(line);
            checkSamples(decoded, line.values, 0);
        },
        LINE_TEST_TIMEOUT
    );
});
