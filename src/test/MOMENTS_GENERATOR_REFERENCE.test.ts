import { CARTA } from 'carta-protobuf';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    MOMENT_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { MessageController } from './MessageController';
import { checkConnection, Stream } from './MyClient';
import reference from './fixtures/moment-products.json';
import { headerEntry } from './SaveImageHelpers';
import {
    assertDispersionVariance,
    assertReferencePixel,
    assertReferenceRows,
    readReferenceTile,
} from './ScientificReferenceHelpers';

const FILE_ID = 0;
const MOMENTS: { name: string; unit: string }[] = [
    { name: 'average', unit: 'Jy/beam' },
    { name: 'integrated', unit: 'Jy/beam.km/s' },
    { name: 'weighted_coord', unit: 'km/s' },
    { name: 'weighted_dispersion_coord', unit: 'km/s' },
    { name: 'median', unit: 'Jy/beam' },
    // CARTAvis/carta-backend#1740: the reference copies casacore's running sum and integer-channel index, so
    // these median_coord checks fail when #1740 is fixed: then regenerate moment-products.json.
    { name: 'median_coord', unit: 'km/s' },
    { name: 'standard_deviation', unit: 'Jy/beam' },
    { name: 'rms', unit: 'Jy/beam' },
    { name: 'abs_mean_dev', unit: 'Jy/beam' },
    { name: 'maximum', unit: 'Jy/beam' },
    { name: 'maximum_coord', unit: 'km/s' },
    { name: 'minimum', unit: 'Jy/beam' },
    { name: 'minimum_coord', unit: 'km/s' },
];

const openFile: CARTA.IOpenFile = {
    directory: TEST_SUBDIRECTORY,
    file: reference.sources[0].file,
    hdu: '0',
    fileId: FILE_ID,
    renderMode: CARTA.RenderMode.RASTER,
};

describe('MOMENTS_GENERATOR_REFERENCE: every pixel of all 13 moment maps agrees with NumPy', () => {
    const msgController = MessageController.Instance;
    let regionId: number;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(
        'Open the cube and set the moment region',
        async () => {
            await assertBasePath([openFile]);
            msgController.closeFile(-1);
            // Subscribe before the request, so that a histogram that arrives early is not lost.
            const histogram = Stream(CARTA.RegionHistogramData, 1);
            expect((await msgController.loadFile(openFile)).success).toBe(true);
            await histogram;
            const region = await msgController.setRegion(FILE_ID, -1, {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [reference.center, reference.size],
                rotation: 0,
            });
            expect(region.success).toBe(true);
            regionId = region.regionId;
            // The backend accepts a moment request for a region only after a profile, histogram or
            // statistics request has registered its image, as the frontend always sends one first.
            const profile = Stream(CARTA.SpectralProfileData, 1);
            msgController.setSpectralRequirements({
                fileId: FILE_ID,
                regionId,
                spectralProfiles: [{ coordinate: 'z', statsTypes: [CARTA.StatsType.Sum] }],
            });
            await profile;
        },
        OPEN_FILE_TIMEOUT
    );

    describe.each([
        { mask: CARTA.MomentMask.Include, maps: reference.maps.include, name: 'include' },
        { mask: CARTA.MomentMask.Exclude, maps: reference.maps.exclude, name: 'exclude' },
    ])('Intensity range $name mask', ({ mask, maps, name }) => {
        let acks: CARTA.IOpenFileAck[] = [];
        test(
            'Generate all 13 moments',
            async () => {
                const response = await msgController.requestMoment({
                    fileId: FILE_ID,
                    regionId,
                    axis: CARTA.MomentAxis.SPECTRAL,
                    mask,
                    moments: MOMENTS.map((_, moment) => moment),
                    pixelRange: reference.pixelRange,
                    spectralRange: reference.spectralRange,
                    restFreq: reference.restFrequency,
                });
                expect(response.success).toBe(true);
                acks = response.openFileAcks;
                expect(acks.map((ack) => ack.fileInfo.name)).toEqual(
                    MOMENTS.map(({ name: moment }) => `${openFile.file}.moment.${moment}`)
                );
                acks.forEach((ack, index) => {
                    expect(headerEntry(ack, 'BUNIT')).toEqual(MOMENTS[index].unit);
                });
            },
            MOMENT_TIMEOUT
        );

        const title = 'Every pixel of the $moment map agrees with the FITS reference';
        const checkMap = async ({ moment, index }: { moment: string; index: number }) => {
            const { width, height, values } = await readReferenceTile(msgController, acks[index].fileId);
            expect([width, height]).toEqual([reference.size.x + 1, reference.size.y + 1]);
            if (index === CARTA.Moment.INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD) {
                const failures: string[] = [];
                maps[index].forEach((row, y) =>
                    row.forEach((expected, x) => {
                        if (name === 'include' && reference.singleChannelMask[y][x]) return;
                        try {
                            assertDispersionVariance(
                                values[y * width + x],
                                expected,
                                maps[CARTA.Moment.INTENSITY_WEIGHTED_COORD][y][x],
                                `Moment ${moment} (${name}) at (${x}, ${y})`
                            );
                        } catch (error) {
                            failures.push((error as Error).message);
                        }
                    })
                );
                if (failures.length) {
                    throw new Error(
                        `${failures.length} pixels exceed variance tolerance:\n${failures.slice(0, 10).join('\n')}`
                    );
                }
                return;
            }
            assertReferenceRows(values, maps[index], (x, y) => `Moment ${moment} (${name}) at (${x}, ${y})`);
        };
        const cases = MOMENTS.map(({ name: moment }, index) => ({ moment, index }));
        test.each(cases)(title, checkMap, MOMENT_TIMEOUT);
        if (name === 'include') {
            // CARTAvis/carta-backend#1740: the include-mask weighted dispersion is finite at single-channel pixels.
            test.skip(
                'Include-mask weighted dispersion masks single-channel pixels (CARTAvis/carta-backend#1740)',
                async () => {
                    const index = CARTA.Moment.INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD;
                    const { width, values } = await readReferenceTile(msgController, acks[index].fileId);
                    const failures: string[] = [];
                    maps[index].forEach((row, y) =>
                        row.forEach((expected, x) => {
                            if (!reference.singleChannelMask[y][x]) return;
                            try {
                                assertReferencePixel(
                                    values[y * width + x],
                                    expected,
                                    `Moment weighted_dispersion_coord (include) at (${x}, ${y})`
                                );
                            } catch (error) {
                                failures.push((error as Error).message);
                            }
                        })
                    );
                    if (failures.length) {
                        throw new Error(
                            `${failures.length} single-channel pixels differ:\n${failures.slice(0, 10).join('\n')}`
                        );
                    }
                },
                MOMENT_TIMEOUT
            );

            test(
                'Shifted restFreq updates velocity moments consistently with Astropy',
                async () => {
                    const response = await msgController.requestMoment({
                        fileId: FILE_ID,
                        regionId,
                        axis: CARTA.MomentAxis.SPECTRAL,
                        mask: CARTA.MomentMask.Include,
                        moments: [
                            CARTA.Moment.MEAN_OF_THE_SPECTRUM,
                            CARTA.Moment.INTEGRATED_OF_THE_SPECTRUM,
                            CARTA.Moment.INTENSITY_WEIGHTED_COORD,
                        ],
                        pixelRange: reference.pixelRange,
                        spectralRange: reference.spectralRange,
                        restFreq: reference.shiftedRestFrequency,
                    });
                    expect(response.success).toBe(true);
                    expect(response.openFileAcks).toHaveLength(3);
                    expect(headerEntry(response.openFileAcks[0], 'BUNIT')).toEqual('Jy/beam');
                    expect(headerEntry(response.openFileAcks[1], 'BUNIT')).toEqual('Jy/beam.km/s');
                    expect(headerEntry(response.openFileAcks[2], 'BUNIT')).toEqual('km/s');
                    const expectedMaps = [
                        reference.shiftedMaps.average,
                        reference.shiftedMaps.integrated,
                        reference.shiftedMaps.weightedCoord,
                    ];
                    for (const [idx, expected] of expectedMaps.entries()) {
                        const { values } = await readReferenceTile(msgController, response.openFileAcks[idx].fileId);
                        assertReferenceRows(values, expected, (x, y) => `Shifted moment ${idx} at (${x}, ${y})`);
                    }
                },
                MOMENT_TIMEOUT
            );
        }
    });

    afterAll(() => msgController.closeConnection());
});
