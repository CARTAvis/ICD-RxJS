import { CARTA } from 'carta-protobuf';
import { assertBasePath, CONNECTION_TIMEOUT, OPEN_FILE_TIMEOUT, TEST_SUBDIRECTORY } from './CommonHelpers';
import { MessageController } from './MessageController';
import { checkConnection, Stream } from './MyClient';
import config from './config.json';
import reference from './fixtures/moment-products.json';
import { assertReferenceRows, readReferenceTile } from './ScientificReferenceHelpers';

const MOMENT_TIMEOUT: number = config.timeout.moment;
const FILE_ID = 0;
const MOMENTS = [
    'average',
    'integrated',
    'weighted_coord',
    'weighted_dispersion_coord',
    'median',
    'median_coord',
    'standard_deviation',
    'rms',
    'abs_mean_dev',
    'maximum',
    'maximum_coord',
    'minimum',
    'minimum_coord',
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
        await msgController.connect(config.serverURL0);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(
        'Open the cube and set the moment region',
        async () => {
            await assertBasePath([openFile]);
            msgController.closeFile(-1);
            expect((await msgController.loadFile(openFile)).success).toBe(true);
            await Stream(CARTA.RegionHistogramData, 1);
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
                    MOMENTS.map((moment) => `${openFile.file}.moment.${moment}`)
                );
            },
            MOMENT_TIMEOUT
        );

        const title = 'Every pixel of the $moment map agrees with the FITS reference';
        const checkMap = async ({ moment, index }: { moment: string; index: number }) => {
            const { width, height, values } = await readReferenceTile(msgController, acks[index].fileId);
            expect([width, height]).toEqual([reference.size.x + 1, reference.size.y + 1]);
            assertReferenceRows(
                values,
                maps[index],
                (x, y) => `Moment ${moment} (${name}) at (${x}, ${y})`,
                // The backend subtracts two float32 spectral second-moment terms.
                index === CARTA.Moment.INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD ? 1e-5 : undefined
            );
        };
        // CARTAvis/carta-backend#1740: the include-mask dispersion is finite at single-channel pixels.
        // Remove `.fails` when this test starts failing because the backend has been fixed.
        const knownFailure = ({ index }: { index: number }) =>
            name === 'include' && index === CARTA.Moment.INTENSITY_WEIGHTED_DISPERSION_OF_THE_COORD;
        const cases = MOMENTS.map((moment, index) => ({ moment, index }));
        test.each(cases.filter((item) => !knownFailure(item)))(title, checkMap, MOMENT_TIMEOUT);
        test.fails.each(cases.filter(knownFailure))(title, checkMap, MOMENT_TIMEOUT);
    });

    afterAll(() => msgController.closeConnection());
});
