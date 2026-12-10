import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import {
    assertBasePath,
    CONNECTION_TIMEOUT,
    EXPORT_REGION_TIMEOUT,
    LIST_FILE_TIMEOUT,
    OPEN_FILE_TIMEOUT,
    READ_FILE_TIMEOUT,
    REGION_SUBDIRECTORY,
    SAVE_SUBDIRECTORY,
    SET_REGION_TIMEOUT,
    TEST_SERVER_URL,
    TEST_SUBDIRECTORY,
} from './CommonHelpers';
import { runFileName } from './RegionHelpers';

/**
 * The region file browser: REGION_LIST_REQUEST lists the region files of a folder, and
 * REGION_FILE_INFO_REQUEST returns the name, type, size and lines of the one selected, which the
 * frontend shows before the file is imported.
 *
 * The folder is given relative to the top-level folder, as the frontend sends the directory a list
 * response returned. The two files are DS9 region files written by CARTA, one in world and one in
 * pixel coordinates, which DS9_REGION_IMPORT_INTERNAL imports.
 *
 * The list is asked for in Content mode, in which the backend tells a region file by its first line
 * rather than by its extension. To show that, a point region is exported as a DS9 file named ".txt",
 * under a name unique to the run: Content mode has to list it as DS9_REG, and Extension mode not at all.
 */
interface RegionFileCase {
    name: string;
    size: number;
    /** Every line of the file; the last is empty, as the file ends with a newline */
    contents: string[];
}

interface AssertItem {
    openFile: CARTA.IOpenFile;
    regionList: {
        directory: string;
        parent: string;
    };
    regionFiles: RegionFileCase[];
    /** A region file named for neither DS9 nor CRTF, but which starts with the DS9 header */
    neutralExport: CARTA.IExportRegion;
    neutralRegion: CARTA.IRegionInfo;
}

const HEADER = [
    `# Region file format: DS9 CARTA 4.0.0-rc.0`,
    `global color=green dashlist=8 3 width=1 font="helvetica 10 normal roman" select=1 highlite=1 dash=0 fixed=0 edit=1 move=1 delete=1 include=1 source=1`,
];

let assertItem: AssertItem = {
    openFile: {
        directory: TEST_SUBDIRECTORY,
        file: 'M17_SWex.image',
        fileId: 0,
        hdu: '',
        renderMode: CARTA.RenderMode.RASTER,
    },
    regionList: {
        directory: REGION_SUBDIRECTORY,
        parent: TEST_SUBDIRECTORY,
    },
    neutralExport: {
        directory: SAVE_SUBDIRECTORY,
        file: runFileName('DS9_REGION_INFO_content.txt'),
        type: CARTA.FileType.DS9_REG,
        coordType: CARTA.CoordinateType.PIXEL,
        fileId: 0,
    },
    neutralRegion: {
        regionType: CARTA.RegionType.POINT,
        controlPoints: [{ x: 320, y: 400 }],
        rotation: 0,
    },
    regionFiles: [
        {
            name: 'M17_SWex_regionSet1_world_v4.reg',
            size: 1536,
            contents: [
                ...HEADER,
                `icrs`,
                `point(275.136530737, -16.179094380) # color=#2EE6D6 width=2`,
                `box(275.136833877, -16.188449861, 30.0400", 30.0400", 0) # color=#2EE6D6 width=2`,
                `box(275.138179306, -16.201393995, 54.8800", 21.7600", 0) # color=#2EE6D6 width=2`,
                `box(275.138484755, -16.219227256, 69.4000", 17.6000", 45) # color=#2EE6D6 width=2`,
                `circle(275.036792342, -16.176649544, 20.2000") # color=#2EE6D6 width=2`,
                `ellipse(275.037829405, -16.193194229, 11.9200", 27.9600", 90) # color=#2EE6D6 width=2`,
                `ellipse(275.038277405, -16.206138778, 7.2400", 31.6000", 135) # color=#2EE6D6 width=2`,
                `polygon(275.036932344, -16.217205132, 275.041719054, -16.234039546, 275.028540344, -16.225980761) # color=#2EE6D6 width=2`,
                `point(275.104183150, -16.181543796) # color=#2EE6D6 width=2`,
                `box(275.105086273, -16.189454829, 22.8000", 22.8000", 0) # color=#2EE6D6 width=2`,
                `box(275.109426110, -16.199521099, 48.6800", 14.4832", 0) # color=#2EE6D6 width=2`,
                `box(275.112876196, -16.215631829, 54.8800", 14.4800", 45) # color=#2EE6D6 width=2`,
                `circle(275.067045016, -16.183410134, 19.6800") # color=#2EE6D6 width=2`,
                `ellipse(275.062843342, -16.198809688, 10.3600", 27.9600", 90) # color=#2EE6D6 width=2`,
                `ellipse(275.064044973, -16.213043157, 8.8000", 32.1200", 135) # color=#2EE6D6 width=2`,
                `polygon(275.067642763, -16.221821300, 275.076332455, -16.234910821, 275.056705285, -16.235342229) # color=#2EE6D6 width=2`,
                ``,
            ],
        },
        {
            name: 'M17_SWex_regionSet1_pix_v4.reg',
            size: 1201,
            contents: [
                ...HEADER,
                `image`,
                `point(-102.80, 614.10) # color=#2EE6D6 width=2`,
                `box(-105.40, 529.90, 75.10, 75.10, 0) # color=#2EE6D6 width=2`,
                `box(-117.00, 413.40, 137.20, 54.40, 0) # color=#2EE6D6 width=2`,
                `box(-119.60, 252.90, 173.50, 44.00, 45) # color=#2EE6D6 width=2`,
                `circle(759.30, 636.10, 50.50) # color=#2EE6D6 width=2`,
                `ellipse(750.30, 487.20, 29.80, 69.90, 90) # color=#2EE6D6 width=2`,
                `ellipse(746.40, 370.70, 18.10, 79.00, 135) # color=#2EE6D6 width=2`,
                `polygon(758.00, 271.10, 716.60, 119.60, 830.50, 192.10) # color=#2EE6D6 width=2`,
                `point(176.80, 592.10) # color=#2EE6D6 width=2`,
                `box(169.00, 520.90, 57.00, 57.00, 0) # color=#2EE6D6 width=2`,
                `box(131.50, 430.30, 121.70, 36.21, 0) # color=#2EE6D6 width=2`,
                `box(101.70, 285.30, 137.20, 36.20, 45) # color=#2EE6D6 width=2`,
                `circle(497.80, 575.30, 49.20) # color=#2EE6D6 width=2`,
                `ellipse(534.10, 436.70, 25.90, 69.90, 90) # color=#2EE6D6 width=2`,
                `ellipse(523.70, 308.60, 22.00, 80.30, 135) # color=#2EE6D6 width=2`,
                `polygon(492.60, 229.60, 417.50, 111.80, 587.10, 107.90) # color=#2EE6D6 width=2`,
                ``,
            ],
        },
    ],
};

describe('DS9_REGION_INFO: Testing the list and info of DS9 region files', () => {
    const msgController = MessageController.Instance;
    beforeAll(async () => {
        await msgController.connect(TEST_SERVER_URL);
    }, CONNECTION_TIMEOUT);

    checkConnection();

    test(`Get the base path and prefix the image and save directories with it`, async () => {
        await assertBasePath([assertItem.openFile, assertItem.neutralExport]);
    });

    // The frontend browses region files for an open image
    test(
        `OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${OPEN_FILE_TIMEOUT} ms`,
        async () => {
            msgController.closeFile(-1);
            const regionHistogramDataStream = Stream(CARTA.RegionHistogramData, 1);
            const openFileAck = await msgController.loadFile(assertItem.openFile);
            await regionHistogramDataStream;

            expect(openFileAck.success).toBe(true);
            expect(openFileAck.fileInfo.name).toEqual(assertItem.openFile.file);
        },
        OPEN_FILE_TIMEOUT
    );

    describe(`REGION_LIST_REQUEST for "${assertItem.regionList.directory}"`, () => {
        let regionListResponse: CARTA.IRegionListResponse;

        test(
            `REGION_LIST_RESPONSE should arrive within ${LIST_FILE_TIMEOUT} ms`,
            async () => {
                regionListResponse = await msgController.getRegionList(
                    assertItem.regionList.directory,
                    CARTA.FileListFilterMode.Content
                );
            },
            LIST_FILE_TIMEOUT
        );

        test(`REGION_LIST_RESPONSE should succeed, in "${assertItem.regionList.directory}" with parent "${assertItem.regionList.parent}" and no subdirectories`, () => {
            expect(regionListResponse.success).toBe(true);
            expect(regionListResponse.directory).toEqual(assertItem.regionList.directory);
            expect(regionListResponse.parent).toEqual(assertItem.regionList.parent);
            expect(regionListResponse.subdirectories ?? []).toEqual([]);
        });

        test(`every file listed should be of type DS9_REG or CRTF`, () => {
            expect(regionListResponse.files.length).toBeGreaterThan(0);
            const mistyped = regionListResponse.files
                .filter((file) => file.type !== CARTA.FileType.DS9_REG && file.type !== CARTA.FileType.CRTF)
                .map((file) => `${file.name}: ${CARTA.FileType[file.type]}`);
            expect(mistyped).toEqual([]);
        });

        assertItem.regionFiles.forEach((regionFile) => {
            test(`"${regionFile.name}" should be listed as DS9_REG of ${regionFile.size} bytes`, () => {
                const listed = regionListResponse.files.filter((file) => file.name === regionFile.name);
                expect(listed.length).toEqual(1);
                expect(listed[0].type).toEqual(CARTA.FileType.DS9_REG);
                expect(Number(listed[0].size)).toEqual(regionFile.size);
            });
        });
    });

    assertItem.regionFiles.forEach((regionFile) => {
        describe(`REGION_FILE_INFO_REQUEST for "${regionFile.name}"`, () => {
            let regionFileInfoResponse: CARTA.IRegionFileInfoResponse;

            test(
                `REGION_FILE_INFO_RESPONSE should arrive within ${READ_FILE_TIMEOUT} ms`,
                async () => {
                    regionFileInfoResponse = await msgController.getRegionFileInfo(
                        assertItem.regionList.directory,
                        regionFile.name
                    );
                },
                READ_FILE_TIMEOUT
            );

            test(`REGION_FILE_INFO_RESPONSE should succeed, for a DS9_REG file of ${regionFile.size} bytes`, () => {
                expect(regionFileInfoResponse.success).toBe(true);
                expect(regionFileInfoResponse.message ?? '').toEqual('');
                expect(regionFileInfoResponse.fileInfo.name).toEqual(regionFile.name);
                expect(regionFileInfoResponse.fileInfo.type).toEqual(CARTA.FileType.DS9_REG);
                expect(Number(regionFileInfoResponse.fileInfo.size)).toEqual(regionFile.size);
            });

            test(`REGION_FILE_INFO_RESPONSE.contents should be the ${regionFile.contents.length} lines of the file`, () => {
                expect(regionFileInfoResponse.contents).toEqual(regionFile.contents);
            });
        });
    });

    describe(`A DS9 region file named "${assertItem.neutralExport.file}"`, () => {
        const request = assertItem.neutralExport;
        const listed = (response: CARTA.IRegionListResponse) =>
            (response.files ?? []).filter((file) => file.name === request.file);

        test(
            `SET_REGION and EXPORT_REGION of a point in pixel coordinates should succeed`,
            async () => {
                const setRegionAck = await msgController.setRegion(request.fileId, -1, assertItem.neutralRegion);
                expect(setRegionAck.success).toBe(true);
                const exportRegionAck = await msgController.exportRegion(
                    request.directory,
                    request.file,
                    request.type,
                    request.coordType,
                    request.fileId,
                    new Map([[setRegionAck.regionId, { color: '#2EE6D6', lineWidth: 2, dashList: [], name: '' }]])
                );
                expect(exportRegionAck.success).toBe(true);
            },
            SET_REGION_TIMEOUT + EXPORT_REGION_TIMEOUT
        );

        test(
            `REGION_LIST_REQUEST in Content mode should list it once, as DS9_REG, by its header`,
            async () => {
                const response = await msgController.getRegionList(request.directory, CARTA.FileListFilterMode.Content);
                expect(response.success).toBe(true);
                expect(listed(response).map((file) => CARTA.FileType[file.type])).toEqual(['DS9_REG']);
            },
            LIST_FILE_TIMEOUT
        );

        test(
            `REGION_LIST_REQUEST in Extension mode should not list it, as ".txt" names no region file`,
            async () => {
                const response = await msgController.getRegionList(
                    request.directory,
                    CARTA.FileListFilterMode.Extension
                );
                expect(response.success).toBe(true);
                expect(listed(response)).toEqual([]);
            },
            LIST_FILE_TIMEOUT
        );
    });

    afterAll(() => msgController.closeConnection());
});
