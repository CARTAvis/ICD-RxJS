import { CARTA } from 'carta-protobuf';
import { checkConnection } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    SET_REGION_TIMEOUT,
    SPECTRAL_PROFILE_TIMEOUT,
    TEST_SERVER_URL,
} from './CommonHelpers';
import { completeSpectralProfile, spectralProfileValues } from './CursorHelpers';
import {
    assertRelativelyCloseValues,
    CO_COPIES,
    createRegion,
    LINE_IMAGE_SIZE,
    lineImages,
    openFileRequest,
    openImage,
    SAME_PIXELS_RELATIVE,
} from './MatchHelpers';
import { headerEntry } from './SaveImageHelpers';
import matching from './fixtures/matching.json';

/**
 * Spectral profiles of a region on images matched in space and in spectral axis: the HD163296 CO, 13CO
 * and C18O cubes, with 250, 110 and 150 channels, and a copy of the CO cube as CASA or HDF5, open as
 * files 100 to 103. They share their spatial coordinates.
 *
 * A 200 x 200 rectangle centred at (200, 200) is set on the CO cube, region 1, and its mean and pixel
 * count asked for of each of the four images, as the frontend's spectral profiler of each matched image
 * asks for the reference image's region. The backend applies the region to each image, so it has to
 * cover the same pixels in each, in every channel: 201 x 201, its edges being on pixel centres.
 *
 * The copy of the CO cube has to give the profile of the CO cube. The 13CO and C18O cubes hold other
 * data; the same rectangle is drawn on each of them as well, regions 2 and 3, and the region matched
 * from the CO cube has to give the profile of the one drawn on the cube itself.
 *
 * Rotating the three rectangles by 30° has to send all six profiles again, now over 40001 pixels, and
 * they have to match in the same way.
 */
const FIRST_FILE_ID = 100;
const RECTANGLE: CARTA.IPoint[] = [
    { x: 200, y: 200 },
    { x: 200, y: 200 },
];
const STEPS = [
    { title: 'the rectangle', rotation: 0, numPixels: 40401 },
    { title: 'the rectangle rotated by 30°', rotation: 30, numPixels: 40001 },
];

/** The region set on each file: 1 on the CO cube; 2 and 3, the same, on the 13CO and C18O cubes */
const REGIONS = [
    { fileId: 100, regionId: 1 },
    { fileId: 101, regionId: 2 },
    { fileId: 102, regionId: 3 },
];

/** A spectral profile asked for: of a file and region, and the one it has to match */
interface ProfileRequest {
    fileId: number;
    regionId: number;
    /** The request whose mean this one's has to equal, if not itself */
    sameAs?: number;
}

/** Region 1 applied to all four; regions 2 and 3 on their own files */
const PROFILES: ProfileRequest[] = [
    { fileId: 100, regionId: 1 },
    { fileId: 101, regionId: 1, sameAs: 4 },
    { fileId: 102, regionId: 1, sameAs: 5 },
    { fileId: 103, regionId: 1, sameAs: 0 },
    { fileId: 101, regionId: 2 },
    { fileId: 102, regionId: 3 },
];

const STATS_TYPES = [CARTA.StatsType.Mean, CARTA.StatsType.Sum, CARTA.StatsType.NumPixels];

function rectangle(rotation: number): CARTA.IRegionInfo {
    return { regionType: CARTA.RegionType.RECTANGLE, rotation, controlPoints: RECTANGLE };
}

function headerNumericEntry(ack: CARTA.IOpenFileAck, name: string): number | undefined {
    return ack.fileInfoExtended.headerEntries.find((entry) => entry.name === name)?.numericValue;
}

function describeProfile({ fileId, regionId }: ProfileRequest) {
    return `region ${regionId} on file ${fileId}`;
}

/**
 * Of the file and region, complete, of Stokes 0, with the mean and pixel count of each channel: the
 * pixel count the region covers in every channel, and a finite mean. The means are returned.
 */
function assertSpectralProfile(
    data: CARTA.ISpectralProfileData,
    { fileId, regionId }: ProfileRequest,
    channels: number,
    numPixels: number,
    stepIndex: number
): Float64Array | Float32Array {
    expect(data.fileId).toEqual(fileId);
    expect(data.regionId).toEqual(regionId);
    expect(data.stokes).toEqual(0);
    expect(data.progress).toEqual(1);
    expect(data.profiles.map((profile) => [profile.coordinate, CARTA.StatsType[profile.statsType]]).sort()).toEqual(
        STATS_TYPES.map((type) => ['z', CARTA.StatsType[type]]).sort()
    );
    const values = (type: CARTA.StatsType) =>
        spectralProfileValues(data.profiles.find((profile) => profile.statsType === type));
    const pixelCounts = Array.from(values(CARTA.StatsType.NumPixels));
    expect(pixelCounts.length).toEqual(channels);
    const otherCounts = pixelCounts
        .map((count, channel) => ({ channel, count }))
        .filter(({ count }) => count !== numPixels);
    expect(otherCounts.slice(0, 10)).toEqual([]);
    const sums = values(CARTA.StatsType.Sum);
    const expectedSums = matching.profiles[fileId === 103 ? 0 : fileId - FIRST_FILE_ID][stepIndex];
    expect(sums.length).toEqual(expectedSums.length);
    sums.forEach((sum, channel) => {
        const expected = expectedSums[channel];
        if (expected === null) {
            expect(sum, `file ${fileId} channel ${channel}`).toBeNaN();
        } else {
            const tolerance = Math.max(1e-7, 1e-10 * Math.abs(expected));
            expect(Math.abs(sum - expected), `file ${fileId} channel ${channel}`).toBeLessThanOrEqual(tolerance);
        }
    });
    expect(numPixels).toEqual(matching.counts[stepIndex]);
    const means = values(CARTA.StatsType.Mean);
    expect(means.length).toEqual(channels);
    const notFinite = Array.from(means)
        .map((mean, channel) => ({ channel, mean }))
        .filter(({ mean }) => !Number.isFinite(mean));
    expect(notFinite.slice(0, 10)).toEqual([]);
    return means;
}

describe.each(CO_COPIES)(
    'MATCH_SPECTRAL: Testing the spectral profiles of a region on images matched in space and in spectral axis, with "%s"',
    (copyOfCo) => {
        const msgController = MessageController.Instance;
        const images = lineImages(copyOfCo);
        const openFiles = images.map((image, index) => openFileRequest(image.file, FIRST_FILE_ID + index));
        const channels = (fileId: number) => images[fileId - FIRST_FILE_ID].channels;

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
                const acks: CARTA.IOpenFileAck[] = [];
                for (const [index, request] of openFiles.entries()) {
                    acks.push(await openImage(request, [LINE_IMAGE_SIZE, LINE_IMAGE_SIZE, images[index].channels]));
                }
                for (const key of ['CTYPE3', 'CUNIT3', 'SPECSYS']) {
                    expect(headerEntry(acks[3], key)).toEqual(headerEntry(acks[0], key));
                }
                for (const key of ['CRVAL3', 'CDELT3', 'CRPIX3', 'RESTFRQ']) {
                    expect(headerNumericEntry(acks[3], key)).toBeCloseTo(headerNumericEntry(acks[0], key), 9);
                }
            },
            OPEN_FILE_TIMEOUT * openFiles.length
        );

        test(
            `SET_REGION_ACK of the rectangle on files ${REGIONS.map((region) => region.fileId).join(', ')} should arrive within ${SET_REGION_TIMEOUT} ms each, with region ids ${REGIONS.map((region) => region.regionId).join(', ')}`,
            async () => {
                for (const { fileId, regionId } of REGIONS) {
                    await createRegion(fileId, rectangle(STEPS[0].rotation), regionId);
                }
            },
            SET_REGION_TIMEOUT * REGIONS.length
        );

        STEPS.forEach((step, stepIndex) => {
            const action =
                stepIndex === 0
                    ? 'SET_SPECTRAL_REQUIREMENTS of the mean and pixel count of'
                    : `SET_REGION of regions ${REGIONS.map((region) => region.regionId).join(', ')} rotated by ${step.rotation}°, with the requirements kept, for`;
            test(
                `${action} ${PROFILES.map(describeProfile).join(', ')}: SPECTRAL_PROFILE_DATA should arrive within ${SPECTRAL_PROFILE_TIMEOUT} ms each, of ${step.title} over ${step.numPixels} pixels in every channel, region 1 giving each file the profile of its own region`,
                async () => {
                    const received: CARTA.ISpectralProfileData[] = [];
                    if (stepIndex === 0) {
                        for (const request of PROFILES) {
                            const response = completeSpectralProfile(request);
                            expect(
                                msgController.setSpectralRequirements({
                                    fileId: request.fileId,
                                    regionId: request.regionId,
                                    spectralProfiles: [{ coordinate: 'z', statsTypes: STATS_TYPES }],
                                })
                            ).toBe(true);
                            received.push(await response);
                        }
                    } else {
                        const responses = Promise.all(PROFILES.map(completeSpectralProfile));
                        for (const { fileId, regionId } of REGIONS) {
                            const ack = await msgController.setRegion(fileId, regionId, rectangle(step.rotation));
                            expect(ack.success).toBe(true);
                            expect(ack.regionId).toEqual(regionId);
                            expect(ack.message ?? '').toEqual('');
                        }
                        received.push(...(await responses));
                    }

                    const means = PROFILES.map((request, index) =>
                        assertSpectralProfile(
                            received[index],
                            request,
                            channels(request.fileId),
                            step.numPixels,
                            stepIndex
                        )
                    );
                    PROFILES.forEach((request, index) => {
                        if (request.sameAs !== undefined) {
                            assertRelativelyCloseValues(means[index], means[request.sameAs], SAME_PIXELS_RELATIVE);
                        }
                    });
                },
                SET_REGION_TIMEOUT * REGIONS.length + SPECTRAL_PROFILE_TIMEOUT * PROFILES.length
            );
        });

        afterAll(() => msgController.closeConnection());
    }
);
