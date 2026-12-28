import { CARTA } from 'carta-protobuf';
import { CONNECTION_TIMEOUT, READ_FILE_TIMEOUT, SAVE_SUBDIRECTORY, TEST_SERVER_URL } from './CommonHelpers';
import { MessageController } from './MessageController';
import { ensureFixtureStaged } from './ScientificReferenceHelpers';

/**
 * FILE_INFO_REQUEST for .fits.gz images, whose headers the backend reads itself instead of with
 * casacore. The headers are written by scientific_reference/request_cases.py.
 */
const controller = MessageController.Instance;

async function fileInfo(file: string): Promise<CARTA.IFileInfoExtended> {
    const { directory } = await controller.getFileList('$BASE', 0);
    ensureFixtureStaged(file, directory);
    const response = await controller.getFileInfo(`${directory}/${SAVE_SUBDIRECTORY}`, file, '');
    expect(response.success).toBe(true);
    return response.fileInfoExtended['0'];
}
const computed = (info: CARTA.IFileInfoExtended, name: string) =>
    info.computedEntries.find((entry) => entry.name === name)?.value;
const header = (info: CARTA.IFileInfoExtended, name: string) => info.headerEntries.find((entry) => entry.name === name);

describe('FILEINFO_COMPRESSED_FITS: FILE_INFO_RESPONSE of .fits.gz images', () => {
    beforeAll(async () => {
        await controller.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);
    afterAll(() => controller.closeConnection());

    test(
        'The computed entries have the name, frequency range and reference position',
        async () => {
            const file = 'request-info-frequency.fits.gz';
            const info = await fileInfo(file);
            expect(computed(info, 'Name')).toBe(file);
            // Channel 0 is at 1.4 GHz and channel 1 is 1 MHz higher
            expect(computed(info, 'Frequency range')).toBe('[1.4000, 1.4010] (GHz)');
            expect(computed(info, 'Image ref coords (deg)')).toBe('[275.0875 deg, -16.2022 deg]');
        },
        READ_FILE_TIMEOUT
    );

    test(
        'A velocity cube without a rest frequency has file information',
        async () => {
            const info = await fileInfo('request-info-velocity.fits.gz');
            expect(computed(info, 'Shape')).toBe('[2, 2, 2] (RA, DEC, VRAD)');
        },
        READ_FILE_TIMEOUT
    );

    test(
        'The header entries keep whole values and tell comments from values',
        async () => {
            const info = await fileInfo('request-info-cards.fits.gz');
            expect(header(info, 'NSCANS')).toMatchObject({ value: '1024', comment: 'number of scans' });
            expect(header(info, 'NSCANS').numericValue).toBe(1024);
            expect(header(info, 'DATE-END')).toMatchObject({ value: '', comment: 'not known yet' });
            expect(header(info, 'WAT1_001')).toMatchObject({ value: 'wtype=tan axtype=ra', comment: 'a=b' });
        },
        READ_FILE_TIMEOUT
    );

    test(
        'A keyword such as NAXIS2B does not change the shape',
        async () => {
            const info = await fileInfo('request-info-cards.fits.gz');
            expect(computed(info, 'Shape')).toMatch(/^\[2, 2\]/);
        },
        READ_FILE_TIMEOUT
    );
});
