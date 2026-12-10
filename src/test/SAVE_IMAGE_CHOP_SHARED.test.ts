import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    SET_REGION_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { describeSavedImage, M17_SPECTRAL_HEADER, openImage, PlaneStats, SaveCase } from './SaveImageHelpers';

/**
 * Save of the part of an image inside a region, as the frontend does when a region is chosen in the
 * save dialog. The regions are drawn on M17_SWex.fits (file 0) and the image saved is M17_SWex.image
 * (file 1), the same cube in CASA format: the backend has to carry each region over to file 1.
 *
 * The rectangle centred on (200, 600) with size 350 x 350 covers pixels 25 to 375 in x and 425 to 775
 * in y, so the saved image is 351 x 351. The polygon has the same corners. The spatial reference
 * pixels move by the corner, from (321, 401) to (321 - 25, 401 - 425) = (296, -24), so each pixel keeps
 * its world coordinates, and the pixels have to be those of the box in the source image.
 */
const sourceFiles: CARTA.IOpenFile[] = [
    {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.fits',
        hdu: '',
        fileId: 0,
        renderMode: CARTA.RenderMode.RASTER,
    },
    {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        hdu: '',
        fileId: 1,
        renderMode: CARTA.RenderMode.RASTER,
    },
];

const regions: CARTA.IRegionInfo[] = [
    {
        regionType: CARTA.RegionType.RECTANGLE,
        controlPoints: [
            { x: 200, y: 600 },
            { x: 350, y: 350 },
        ],
        rotation: 0,
    },
    {
        regionType: CARTA.RegionType.POLYGON,
        controlPoints: [
            { x: 25, y: 775 },
            { x: 375, y: 775 },
            { x: 375, y: 425 },
            { x: 25, y: 425 },
        ],
        rotation: 0,
    },
];

/** Pixels 25 to 375 in x and 425 to 775 in y of channels 0 and 24 of M17_SWex.fits, computed from the file */
const CHOP_CHANNEL_0: PlaneStats = {
    channel: 0,
    stokes: 0,
    numPixels: 61833,
    sum: -0.05308750101945492,
    min: -0.028237944468855858,
    max: 0.03493321314454079,
};
const CHOP_CHANNEL_24: PlaneStats = {
    channel: 24,
    stokes: 0,
    numPixels: 61811,
    sum: 2.281100309002184,
    min: -0.03328254818916321,
    max: 0.02802731841802597,
};

const CHOP_EXPECTED = {
    shape: [351, 351, 25, 1],
    headerEntries: { CRPIX1: '296', CRPIX2: '-24', CRPIX3: '1', ...M17_SPECTRAL_HEADER },
    planes: [CHOP_CHANNEL_0, CHOP_CHANNEL_24],
};

const saveCases: SaveCase[] = [
    {
        saveFile: {
            fileId: 1,
            outputFileName: 'M17_SWex_Chop_Shared_Rectangle.fits',
            outputFileType: CARTA.FileType.FITS,
            regionId: 1,
            keepDegenerate: true,
        },
        openFileId: 2,
        expected: CHOP_EXPECTED,
    },
    {
        saveFile: {
            fileId: 1,
            outputFileName: 'M17_SWex_Chop_Shared_Rectangle.image',
            outputFileType: CARTA.FileType.CASA,
            regionId: 1,
            keepDegenerate: true,
        },
        openFileId: 2,
        expected: CHOP_EXPECTED,
    },
    {
        saveFile: {
            fileId: 1,
            outputFileName: 'M17_SWex_Chop_Shared_Polygon.fits',
            outputFileType: CARTA.FileType.FITS,
            regionId: 2,
            keepDegenerate: true,
        },
        openFileId: 2,
        expected: CHOP_EXPECTED,
    },
    {
        saveFile: {
            fileId: 1,
            outputFileName: 'M17_SWex_Chop_Shared_Polygon.image',
            outputFileType: CARTA.FileType.CASA,
            regionId: 2,
            keepDegenerate: true,
        },
        openFileId: 2,
        expected: CHOP_EXPECTED,
    },
];

describe('SAVE_IMAGE_CHOP_SHARED: Testing save of the part of an image inside a region, drawn on another image', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image directory with it`, async () => {
        await assertBasePath(sourceFiles);
        msgController.closeFile(-1);
    });

    sourceFiles.forEach((sourceFile) => {
        test(
            `OPEN_FILE_ACK of "${sourceFile.file}" and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
            async () => {
                const openFileAck = await openImage(sourceFile);
                expect(openFileAck.success).toBe(true);
                expect(openFileAck.fileInfo.name).toEqual(sourceFile.file);
            },
            OPEN_FILE_TIMEOUT
        );
    });

    test(
        `SET_REGION_ACK should succeed for a rectangle and a polygon on file 0, with ids 1 and 2`,
        async () => {
            const regionIds: number[] = [];
            for (const region of regions) {
                const setRegionAck = await msgController.setRegion(0, -1, region);
                expect(setRegionAck.success).toBe(true);
                regionIds.push(setRegionAck.regionId);
            }
            expect(regionIds).toEqual([1, 2]);
        },
        SET_REGION_TIMEOUT
    );

    saveCases.forEach(describeSavedImage);

    afterAll(() => msgController.closeConnection());
});
