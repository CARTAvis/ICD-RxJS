import { CARTA } from 'carta-protobuf';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    MOMENT_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    runFileName,
    SAVE_FILE_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { MessageController } from './MessageController';
import { checkConnection } from './MyClient';
import { openImage, saveDirectory, saveImage } from './SaveImageHelpers';

/**
 * The HISTORY a moment image is saved with logs its spectral selection (CARTAvis/carta-backend#1491):
 * the spectral system, the rest frequency of the request, the channel range, and the frequency,
 * velocity and wavelength ranges of those channels in that system.
 *
 * HISTORY is not in the header entries of the generated image, so each case saves the moment image as
 * FITS and reads the saved file's header back with FILE_INFO_REQUEST.
 *
 * HD163296_CO_2_1.fits is an LSRK cube with a rest frequency of 230.538 GHz, channel 0 at
 * 230.5120801231 GHz and 244.1261095581 kHz per channel. The expected values were computed apart from
 * the backend, with Astropy: the frequencies from the header, the BARYCENT ones with SpectralCoord from
 * LSRK to ICRS, radio velocity c(1 - f/f0), optical velocity c(f0/f - 1), vacuum wavelength c/f, and
 * air wavelength with the refractive index of Greisen et al. (2006), eq. 65.
 */

const FILE_ID = 0;
const IMAGE_REST_FREQUENCY = 230538000000;

const openFile: CARTA.IOpenFile = {
    directory: TEST_SUBDIRECTORY,
    file: 'HD163296_CO_2_1.fits',
    hdu: '0',
    fileId: FILE_ID,
    renderMode: CARTA.RenderMode.RASTER,
};

// The ranges of all 250 channels in the image's own LSRK system, with its own rest frequency
const LSRK_RANGES = [
    'Frequency range: [230.512080, 230.572868](GHz)',
    'Radio velocity range: [33.7063, -45.3419](km/s)',
    'Optical velocity range: [33.7101, -45.3350](km/s)',
    'Vacuum wavelength range: [1.300550E+00, 1.300207E+00](mm)',
    'Air wavelength range: [1.300176E+00, 1.299833E+00](mm)',
];

interface HistoryCase {
    name: string;
    /** Omitted: the request leaves spectral_system empty, as a frontend without the field does */
    spectralSystem?: string;
    restFreq: number;
    spectralRange: { min: number; max: number };
    /** The HISTORY lines between the region and the polarization */
    expected: string[];
}

const cases: HistoryCase[] = [
    {
        name: 'a requested BARYCENT system converts the ranges of an LSRK cube',
        spectralSystem: 'BARYCENT',
        restFreq: IMAGE_REST_FREQUENCY,
        spectralRange: { min: 0, max: 249 },
        expected: [
            'System: BARYCENT',
            'Rest Frequency: 230.538000 GHz',
            'Channel range: [0, 249]',
            'Frequency range: [230.521550, 230.582340](GHz)',
            'Radio velocity range: [21.3920, -57.6594](km/s)',
            'Optical velocity range: [21.3935, -57.6483](km/s)',
            'Vacuum wavelength range: [1.300496E+00, 1.300154E+00](mm)',
            'Air wavelength range: [1.300123E+00, 1.299780E+00](mm)',
        ],
    },
    {
        name: 'an omitted system logs the ranges in the image system, by its FITS name',
        restFreq: IMAGE_REST_FREQUENCY,
        spectralRange: { min: 0, max: 249 },
        expected: ['System: LSRK', 'Rest Frequency: 230.538000 GHz', 'Channel range: [0, 249]', ...LSRK_RANGES],
    },
    {
        name: 'the velocities use the requested rest frequency, not the image one',
        restFreq: 231000000000,
        spectralRange: { min: 0, max: 249 },
        expected: [
            'System: LSRK',
            'Rest Frequency: 231.000000 GHz',
            'Channel range: [0, 249]',
            'Frequency range: [230.512080, 230.572868](GHz)',
            'Radio velocity range: [633.2238, 554.3337](km/s)',
            'Optical velocity range: [634.5641, 555.3606](km/s)',
            'Vacuum wavelength range: [1.300550E+00, 1.300207E+00](mm)',
            'Air wavelength range: [1.300176E+00, 1.299833E+00](mm)',
        ],
    },
    {
        name: 'a sub-range of channels logs the ranges of those channels',
        restFreq: IMAGE_REST_FREQUENCY,
        spectralRange: { min: 73, max: 114 },
        expected: [
            'System: LSRK',
            'Rest Frequency: 230.538000 GHz',
            'Channel range: [73, 114]',
            'Frequency range: [230.529901, 230.539910](GHz)',
            'Radio velocity range: [10.5315, -2.4844](km/s)',
            'Optical velocity range: [10.5319, -2.4844](km/s)',
            'Vacuum wavelength range: [1.300449E+00, 1.300393E+00](mm)',
            'Air wavelength range: [1.300075E+00, 1.300019E+00](mm)',
        ],
    },
    {
        name: 'no rest frequency logs it as unknown, without velocities',
        restFreq: 0,
        spectralRange: { min: 0, max: 249 },
        expected: [
            'System: LSRK',
            'Rest Frequency: Unknown',
            'Channel range: [0, 249]',
            'Frequency range: [230.512080, 230.572868](GHz)',
            'Vacuum wavelength range: [1.300550E+00, 1.300207E+00](mm)',
            'Air wavelength range: [1.300176E+00, 1.299833E+00](mm)',
        ],
    },
    {
        // The image has an observatory position and date, so a conversion to TOPOCENT would succeed:
        // the source rest frame fails because the image has no radial velocity of the source.
        name: 'a failed conversion logs the reason, then the ranges in the image system',
        spectralSystem: 'SOURCE',
        restFreq: IMAGE_REST_FREQUENCY,
        spectralRange: { min: 0, max: 249 },
        expected: [
            'System: LSRK',
            'Requested system SOURCE unavailable: Conversion to or from the source rest frame requires radial velocity',
            'Rest Frequency: 230.538000 GHz',
            'Channel range: [0, 249]',
            ...LSRK_RANGES,
        ],
    },
    {
        name: 'an unknown system name logs the reason, then the ranges in the image system',
        spectralSystem: 'NOT_A_SYSTEM',
        restFreq: IMAGE_REST_FREQUENCY,
        spectralRange: { min: 0, max: 249 },
        expected: [
            'System: LSRK',
            'Requested system NOT_A_SYSTEM unavailable: Unknown spectral system',
            'Rest Frequency: 230.538000 GHz',
            'Channel range: [0, 249]',
            ...LSRK_RANGES,
        ],
    },
];

/**
 * The lines of the HISTORY cards, each with the cards that continue it (they start with ">") joined
 * back on. The whole card is the entry's name, as the backend lists a HISTORY card.
 */
function historyLines(headerEntries: CARTA.IHeaderEntry[]): string[] {
    const lines: string[] = [];
    headerEntries
        .filter((entry) => entry.name.startsWith('HISTORY'))
        .forEach((entry) => {
            const text = entry.name.replace(/^HISTORY ?/, '');
            if (text.startsWith('>') && lines.length) {
                lines[lines.length - 1] += text.slice(1);
            } else {
                lines.push(text);
            }
        });
    return lines;
}

/** The lines of the moment generator log after its region and before its polarization */
function spectralLines(lines: string[]): string[] {
    const start = lines.indexOf('CARTA MOMENT MAP GENERATOR LOG');
    expect(start).toBeGreaterThanOrEqual(0);
    const log = lines.slice(start);
    const region = log.findIndex((line) => line.startsWith('Region:'));
    const polarization = log.findIndex((line) => line.startsWith('Polarization:'));
    expect(region).toBeGreaterThan(0);
    expect(polarization).toBeGreaterThan(region);
    return log.slice(region + 1, polarization);
}

describe('MOMENTS_GENERATOR_HISTORY: the saved moment image logs its spectral system and ranges', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(
        `Open ${openFile.file}`,
        async () => {
            await assertBasePath([openFile]);
            msgController.closeFile(-1);
            const openFileAck = await openImage(openFile);
            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileInfo.name).toEqual(openFile.file);
        },
        OPEN_FILE_TIMEOUT
    );

    test.each(cases)(
        '$name',
        async ({ spectralSystem, restFreq, spectralRange, expected }) => {
            const momentResponse = await msgController.requestMoment({
                fileId: FILE_ID,
                regionId: 0,
                axis: CARTA.MomentAxis.SPECTRAL,
                mask: CARTA.MomentMask.None,
                moments: [CARTA.Moment.INTEGRATED_OF_THE_SPECTRUM],
                pixelRange: { min: 0, max: 0 },
                spectralRange,
                restFreq,
                spectralSystem,
            });
            expect(momentResponse.success).toBe(true);
            expect(momentResponse.openFileAcks).toHaveLength(1);
            expect(momentResponse.openFileAcks[0].success).toBe(true);

            const outputFileName = runFileName(`${openFile.file}.moment.integrated.fits`);
            const saveFileAck = await saveImage({
                fileId: momentResponse.openFileAcks[0].fileId,
                outputFileName,
                outputFileType: CARTA.FileType.FITS,
            });
            expect(saveFileAck.success).toBe(true);

            const fileInfoResponse = await msgController.getFileInfo(await saveDirectory(), outputFileName, '');
            expect(fileInfoResponse.success).toBe(true);
            const headerEntries = fileInfoResponse.fileInfoExtended['0'].headerEntries;
            expect(spectralLines(historyLines(headerEntries))).toEqual(expected);
        },
        MOMENT_TIMEOUT + SAVE_FILE_TIMEOUT + READ_FILE_TIMEOUT
    );

    afterAll(() => msgController.closeConnection());
});
