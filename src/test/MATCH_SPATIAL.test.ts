import { filter, firstValueFrom } from 'rxjs';
import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    SET_REGION_TIMEOUT,
    SPATIAL_PROFILE_TIMEOUT,
    TEST_SERVER_URL,
} from './CommonHelpers';
import { assertSameValue, assertSameValues, spatialProfile, spatialProfileValues } from './CursorHelpers';
import { CO_COPIES, createRegion, LINE_IMAGE_SIZE, lineImages, openFileRequest, openImage } from './MatchHelpers';

/**
 * Spatial profiles of images matched in space: the HD163296 CO, 13CO and C18O cubes, and a copy of the
 * CO cube as CASA or HDF5, open as files 100 to 103. They share their spatial coordinates, so a
 * position on the sky is the same pixel in all four.
 *
 * The cursor is matched by the frontend, which sends SET_CURSOR in the pixels of each image. At
 * (200, 200) each image has to give its own value there, and x and y profiles through that pixel
 * across the whole image, which hold that value at index 200. The CO cube and its copy have to give
 * the same profiles.
 *
 * A point region is matched by the backend. Set on the CO cube, it is the region the frontend's
 * spatial profiler of each matched image asks for, with that image's file id. Applied to each image,
 * the point at (200, 200) has to give the same value and profiles as the cursor there.
 */
const CURSOR = { x: 200, y: 200 };
const FIRST_FILE_ID = 100;
const CURSOR_REGION_ID = 0;
const POINT_REGION_ID = 1;

/** The value of channel 0 at (200, 200) of the CO, 13CO and C18O cubes, and of the copy of the CO cube */
const CURSOR_VALUES = [-0.0023265306372195482, -0.003293930785730481, 0.00045203242916613817, -0.0023265306372195482];

const SPATIAL_PROFILES: CARTA.SetSpatialRequirements.ISpatialConfig[] = [
    { coordinate: 'x', mip: 1 },
    { coordinate: 'y', mip: 1 },
];

/** The next SPATIAL_PROFILE_DATA of the file and region. Subscribe before the request that causes it. */
function nextSpatialProfile(fileId: number, regionId: number) {
    return firstValueFrom(
        MessageController.Instance.spatialProfileStream.pipe(
            filter((data) => data.fileId === fileId && data.regionId === regionId)
        )
    );
}

/**
 * SET_CURSOR at (200, 200), and its SPATIAL_PROFILE_DATA. The cursor has no requirements yet, so it
 * holds the value there but no profiles. Waiting for it keeps the backend from handling SET_CURSOR
 * and SET_SPATIAL_REQUIREMENTS at once: both use the frame's cursor requirements, unguarded.
 */
async function setCursor(fileId: number, value: number) {
    const response = nextSpatialProfile(fileId, CURSOR_REGION_ID);
    expect(MessageController.Instance.setCursor(fileId, CURSOR.x, CURSOR.y)).toBe(true);
    const data = await response;
    expect([data.x, data.y]).toEqual([CURSOR.x, CURSOR.y]);
    assertSameValue(data.value, value);
    expect(data.profiles.length).toEqual(0);
}

/** SET_SPATIAL_REQUIREMENTS of x and y profiles, and the SPATIAL_PROFILE_DATA with them */
async function requestSpatialProfiles(fileId: number, regionId: number) {
    const response = nextSpatialProfile(fileId, regionId);
    expect(
        MessageController.Instance.setSpatialRequirements({ fileId, regionId, spatialProfiles: SPATIAL_PROFILES })
    ).toBe(true);
    return response;
}

/**
 * Of the file and region, at (200, 200) of channel 0 and Stokes 0, with the value there, and x and y
 * profiles of the whole width and height, which hold that value where they cross.
 */
function assertProfilesAtCursor(data: CARTA.ISpatialProfileData, fileId: number, regionId: number, value: number) {
    expect(data.fileId).toEqual(fileId);
    expect(data.regionId).toEqual(regionId);
    expect([data.x, data.y]).toEqual([CURSOR.x, CURSOR.y]);
    expect(data.channel).toEqual(0);
    expect(data.stokes).toEqual(0);
    assertSameValue(data.value, value);
    expect(data.profiles.length).toEqual(2);
    for (const [coordinate, crossing] of [
        ['x', CURSOR.x],
        ['y', CURSOR.y],
    ] as const) {
        const profile = spatialProfile(data, coordinate);
        expect([profile.start, profile.end, profile.mip]).toEqual([0, LINE_IMAGE_SIZE, 1]);
        const values = spatialProfileValues(profile);
        expect(values.length).toEqual(LINE_IMAGE_SIZE);
        assertSameValue(values[crossing], value);
    }
}

function assertSameProfiles(data: CARTA.ISpatialProfileData, expected: CARTA.ISpatialProfileData) {
    assertSameValue(data.value, expected.value);
    for (const coordinate of ['x', 'y']) {
        assertSameValues(
            spatialProfileValues(spatialProfile(data, coordinate)),
            spatialProfileValues(spatialProfile(expected, coordinate))
        );
    }
}

describe.each(CO_COPIES)(
    'MATCH_SPATIAL: Testing the spatial profiles of the cursor and of a point region on images matched in space, with "%s"',
    (copyOfCo) => {
        const msgController = MessageController.Instance;
        const images = lineImages(copyOfCo);
        const openFiles = images.map((image, index) => openFileRequest(image.file, FIRST_FILE_ID + index));
        const cursorProfiles: CARTA.ISpatialProfileData[] = [];

        beforeAll(async () => {
            await msgController.connect(TEST_SERVER_URL);
        }, CONNECTION_TIMEOUT);

        checkConnection();

        test(`Get the base path and prefix the image directories with it`, async () => {
            await assertBasePath(openFiles);
        });

        test(
            `OPEN_FILE_ACK of ${images.map((image) => `"${image.file}"`).join(', ')} as files ${FIRST_FILE_ID} to ${FIRST_FILE_ID + images.length - 1} should arrive within ${OPEN_FILE_TIMEOUT} ms each`,
            async () => {
                msgController.closeFile(-1);
                for (const [index, request] of openFiles.entries()) {
                    await openImage(request, [LINE_IMAGE_SIZE, LINE_IMAGE_SIZE, images[index].channels]);
                }
            },
            OPEN_FILE_TIMEOUT * openFiles.length
        );

        openFiles.forEach((request, index) => {
            test(
                `SPATIAL_PROFILE_DATA of SET_CURSOR at (${CURSOR.x}, ${CURSOR.y}) on file ${request.fileId}, then of its x and y profiles, should arrive within ${SPATIAL_PROFILE_TIMEOUT} ms each, with value ${CURSOR_VALUES[index]} and profiles through it`,
                async () => {
                    await setCursor(request.fileId, CURSOR_VALUES[index]);
                    const data = await requestSpatialProfiles(request.fileId, CURSOR_REGION_ID);
                    assertProfilesAtCursor(data, request.fileId, CURSOR_REGION_ID, CURSOR_VALUES[index]);
                    cursorProfiles[index] = data;
                },
                SPATIAL_PROFILE_TIMEOUT * 2
            );
        });

        test(`the cursor profiles of "${copyOfCo}" should be those of "${images[0].file}"`, () => {
            expect(cursorProfiles[0]).toBeDefined();
            expect(cursorProfiles[3]).toBeDefined();
            assertSameProfiles(cursorProfiles[3], cursorProfiles[0]);
        });

        test(
            `SET_REGION_ACK of a point at (${CURSOR.x}, ${CURSOR.y}) on file ${FIRST_FILE_ID} should arrive within ${SET_REGION_TIMEOUT} ms, with region id ${POINT_REGION_ID}`,
            async () => {
                await createRegion(
                    FIRST_FILE_ID,
                    { regionType: CARTA.RegionType.POINT, rotation: 0, controlPoints: [CURSOR] },
                    POINT_REGION_ID
                );
            },
            SET_REGION_TIMEOUT
        );

        openFiles.forEach((request, index) => {
            test(
                `SPATIAL_PROFILE_DATA of point region ${POINT_REGION_ID} applied to file ${request.fileId} should arrive within ${SPATIAL_PROFILE_TIMEOUT} ms, with the value and profiles of the cursor on it`,
                async () => {
                    expect(cursorProfiles[index]).toBeDefined();
                    const data = await requestSpatialProfiles(request.fileId, POINT_REGION_ID);
                    assertProfilesAtCursor(data, request.fileId, POINT_REGION_ID, CURSOR_VALUES[index]);
                    assertSameProfiles(data, cursorProfiles[index]);
                },
                SPATIAL_PROFILE_TIMEOUT
            );
        });

        afterAll(() => msgController.closeConnection());
    }
);
