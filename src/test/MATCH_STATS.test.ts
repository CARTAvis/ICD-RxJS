import { CARTA } from 'carta-protobuf';
import { describeMatchStats } from './MatchHelpers';

/**
 * Region statistics of HD163296_CO_2_1 as FITS, the reference, and of the same regions applied to the
 * image as CASA and as HDF5, as the frontend asks for them once the images are matched.
 *
 * The four regions lie inside the 432 x 432 image: a rectangle, a rotated rectangle, a rotated ellipse
 * and a polygon. The rectangle's edges are on pixel centres, which it includes: 100 to 400 in x and
 * 50 to 350 in y, 301 x 301 pixels.
 */
describeMatchStats({
    name: 'MATCH_STATS',
    description: 'Testing the statistics of regions inside the image',
    referenceFile: 'HD163296_CO_2_1.fits',
    matchedFiles: ['HD163296_CO_2_1.image', 'HD163296_CO_2_1.hdf5'],
    shape: [432, 432, 250],
    regions: [
        {
            title: 'a rectangle',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 0,
                controlPoints: [
                    { x: 250, y: 200 },
                    { x: 300, y: 300 },
                ],
            },
            numPixels: 90601,
        },
        {
            title: 'a rectangle rotated by 25°',
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                rotation: 25,
                controlPoints: [
                    { x: 350, y: 350 },
                    { x: 100, y: 150 },
                ],
            },
            numPixels: 14922,
        },
        {
            title: 'an ellipse rotated by 25°',
            regionInfo: {
                regionType: CARTA.RegionType.ELLIPSE,
                rotation: 25,
                controlPoints: [
                    { x: 150, y: 150 },
                    { x: 60, y: 100 },
                ],
            },
            numPixels: 18847,
        },
        {
            title: 'a polygon',
            regionInfo: {
                regionType: CARTA.RegionType.POLYGON,
                rotation: 0,
                controlPoints: [
                    { x: 100, y: 150 },
                    { x: 400, y: 400 },
                    { x: 300, y: 30 },
                ],
            },
            numPixels: 43051,
        },
    ],
});
