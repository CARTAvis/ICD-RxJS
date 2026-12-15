import { CARTA } from 'carta-protobuf';
import { describeMatchStats } from './MatchHelpers';

/**
 * As MATCH_STATS, on casa_wideField as FITS, the reference, and as CASA: a 3600 x 2400 image, 60° x 40°
 * of sky in a SIN projection, so far from its centre a region converted through world coordinates and
 * back would show any loss of precision.
 *
 * The rectangle includes its edges, on pixel centres: 0 to 800 in x and 1400 to 2200 in y, 801 x 801
 * pixels; its left edge is the edge of the image.
 */
describeMatchStats({
    name: 'MATCH_STATS_WIDE',
    description: 'Testing the statistics of regions on a wide-field image',
    referenceFile: 'casa_wideField.fits',
    matchedFiles: ['casa_wideField.image'],
    shape: [3600, 2400, 1],
    regions: [
        {
            title: 'a rectangle',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 0,
                controlPoints: [
                    { x: 400, y: 1800 },
                    { x: 800, y: 800 },
                ],
            },
            numPixels: 641601,
        },
        {
            title: 'a rectangle rotated by 45°',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 45,
                controlPoints: [
                    { x: 1800, y: 800 },
                    { x: 1000, y: 1000 },
                ],
            },
            numPixels: 1001113,
        },
        {
            title: 'an ellipse rotated by 22°',
            regionInfo: {
                regionType: CARTA.RegionType.ELLIPSE,
                rotation: 22,
                controlPoints: [
                    { x: 1800, y: 1300 },
                    { x: 230, y: 300 },
                ],
            },
            numPixels: 216777,
        },
        {
            title: 'a polygon',
            regionInfo: {
                regionType: CARTA.RegionType.POLYGON,
                rotation: 0,
                controlPoints: [
                    { x: 3300, y: 1300 },
                    { x: 3400, y: 120 },
                    { x: 2200, y: 100 },
                ],
            },
            numPixels: 709071,
        },
    ],
});
