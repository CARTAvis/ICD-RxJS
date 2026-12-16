import { CARTA } from 'carta-protobuf';
import { describeMatchStats } from './MatchHelpers';

/**
 * As MATCH_STATS, with regions on or over the edges of the 432 x 432 image of HD163296_CO_2_1: the
 * rectangle's bottom edge is at pixel 0, the rotated rectangle's corner and the polygon's vertex at
 * (429, 429) are near the top right corner, and the ellipse reaches past the left edge.
 * The part outside the image is left out, on the reference and on the matched image alike.
 *
 * The rectangle includes its edges, on pixel centres: 50 to 350 in x and 0 to 300 in y, 301 x 301
 * pixels.
 */
describeMatchStats({
    name: 'MATCH_STATS_BORDERLINE',
    description: 'Testing the statistics of regions on the edges of the image',
    referenceFile: 'HD163296_CO_2_1.fits',
    matchedFiles: ['HD163296_CO_2_1.image', 'HD163296_CO_2_1.hdf5'],
    shape: [432, 432, 250],
    regions: [
        {
            title: 'a rectangle on the bottom edge',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 0,
                controlPoints: [
                    { x: 200, y: 150 },
                    { x: 300, y: 300 },
                ],
            },
            numPixels: 90601,
        },
        {
            title: 'a rectangle rotated by 25° near the top right corner',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 25,
                controlPoints: [
                    { x: 354, y: 343 },
                    { x: 100, y: 150 },
                ],
            },
            numPixels: 14997,
        },
        {
            title: 'an ellipse rotated by 45° over the left edge',
            regionInfo: {
                regionType: CARTA.RegionType.ELLIPSE,
                rotation: 45,
                controlPoints: [
                    { x: 110, y: 250 },
                    { x: 100, y: 200 },
                ],
            },
            numPixels: 56892,
        },
        {
            title: 'a polygon with a vertex near the top right corner',
            regionInfo: {
                regionType: CARTA.RegionType.POLYGON,
                rotation: 0,
                controlPoints: [
                    { x: 100, y: 150 },
                    { x: 429, y: 429 },
                    { x: 300, y: 30 },
                ],
            },
            numPixels: 47663,
        },
    ],
});
