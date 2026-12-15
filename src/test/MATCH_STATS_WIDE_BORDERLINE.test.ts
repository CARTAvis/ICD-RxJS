import { CARTA } from 'carta-protobuf';
import { describeMatchStats, MatchTolerance } from './MatchHelpers';

/**
 * As MATCH_STATS_WIDE, with regions over the edges of the 3600 x 2400 wide-field image.
 *
 * The rectangle crosses the bottom edge. Its edges are off pixel centres, so no row or column is a tie:
 * 100.25 to 500.25 in x and -0.25 to 399.75 in y, which covers pixels 101 to 500 and 0 to 399, 400 x 400
 * pixels.
 *
 * Applied to the matched image, the regions which cross an edge slanting can gain or lose a pixel
 * or two there: converted to world coordinates and back, a point on the edge can fall either side of
 * a pixel centre, and which side depends on the platform's floating point. On macOS the rotated
 * rectangle and the polygon cover one pixel fewer; on Linux the ellipse also covers 2 pixels more or
 * fewer. Up to 2 pixels are allowed for these three, and the other statistics may differ by what so
 * few pixels of a million or more change, up to 1 part in 10^5.
 */
const EDGE_OF_WIDE_FIELD: MatchTolerance = { pixels: 2, relative: 1e-5 };

describeMatchStats({
    name: 'MATCH_STATS_WIDE_BORDERLINE',
    description: 'Testing the statistics of regions over the edges of a wide-field image',
    referenceFile: 'casa_wideField.fits',
    matchedFiles: ['casa_wideField.image'],
    shape: [3600, 2400, 1],
    regions: [
        {
            title: 'a rectangle over the bottom edge',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 0,
                controlPoints: [
                    { x: 300.25, y: 199.75 },
                    { x: 400, y: 400 },
                ],
            },
            numPixels: 160000,
        },
        {
            title: 'a rectangle rotated by 25° over the bottom edge',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 25,
                controlPoints: [
                    { x: 1800, y: 659.2 },
                    { x: 1000, y: 1000 },
                ],
            },
            numPixels: 999991,
            tolerance: EDGE_OF_WIDE_FIELD,
        },
        {
            title: 'an ellipse rotated by 330° over the top and bottom edges',
            regionInfo: {
                regionType: CARTA.RegionType.ELLIPSE,
                rotation: 330,
                controlPoints: [
                    { x: 1800, y: 1200 },
                    { x: 800, y: 2000 },
                ],
            },
            numPixels: 5016999,
            tolerance: EDGE_OF_WIDE_FIELD,
        },
        {
            title: 'a polygon with a vertex below the bottom edge',
            regionInfo: {
                regionType: CARTA.RegionType.POLYGON,
                rotation: 0,
                controlPoints: [
                    { x: 3500, y: 1300 },
                    { x: 3599, y: -1.5 },
                    { x: 2200, y: 100 },
                ],
            },
            numPixels: 905441,
            tolerance: EDGE_OF_WIDE_FIELD,
        },
    ],
});
