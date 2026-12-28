import { CARTA } from 'carta-protobuf';
import { IMPORT_REGION_TIMEOUT } from './CommonHelpers';
import { MessageController } from './MessageController';
import { OPEN_FIXTURES_TIMEOUT, openFixtures } from './RequestCaseHelpers';

/**
 * IMPORT_REGION with the contents of a region file, for syntax that DS9 and CASA write or accept:
 * composite regions, more than one global line, excluded regions, and the style of text regions.
 * The image is request-cube.fits, 10 x 10 pixels.
 */
const controller = MessageController.Instance;
const { DS9_REG, CRTF } = CARTA.FileType;

/** The backend joins the contents as they are, so each line needs its line break */
const importContents = (type: CARTA.FileType, lines: string[]) =>
    controller.importRegion(
        '',
        '',
        type,
        0,
        lines.map((line) => `${line}\n`)
    );
/** Regions and styles in the order of their ids, which is the order in the file */
const regionsOf = (ack: CARTA.IImportRegionAck) => Object.values(ack.regions ?? {});
const stylesOf = (ack: CARTA.IImportRegionAck) => Object.values(ack.regionStyles ?? {});

describe('REGION_IMPORT_SYNTAX: regions, styles and messages of IMPORT_REGION_ACK', () => {
    beforeAll(() => openFixtures('request-cube.fits'), OPEN_FIXTURES_TIMEOUT);
    afterAll(() => controller.closeConnection());

    test(
        'Every shape of a DS9 composite region is imported',
        async () => {
            // DS9 writes || after every shape except the last one
            const ack = await importContents(DS9_REG, [
                'image',
                '# composite(5,5,0) || composite=1',
                'circle(5,5,2) || # color=red',
                'box(5,5,4,2,0)|| # color=red',
                'polygon(2,2,4,2,3,4) ||',
                'ellipse(5,5,3,2,0)',
            ]);
            expect(ack.message).toBe('');
            const { ELLIPSE, RECTANGLE, POLYGON } = CARTA.RegionType;
            expect(regionsOf(ack).map((region) => region.regionType)).toEqual([ELLIPSE, RECTANGLE, POLYGON, ELLIPSE]);
        },
        IMPORT_REGION_TIMEOUT
    );

    test.each(['circle(7,3) # color=red', 'circle(4,abc,2)', 'blob(1,2)'])(
        'The message shows the DS9 line that cannot be read: %s',
        async (line) => {
            const ack = await importContents(DS9_REG, ['image', 'circle(5,5,2)', line]);
            expect(ack.success).toBe(true);
            expect(regionsOf(ack)).toHaveLength(1);
            expect(ack.message).toContain(line);
        },
        IMPORT_REGION_TIMEOUT
    );

    test.each([
        {
            format: 'DS9',
            type: DS9_REG,
            lines: ['global width=3 color=red', 'global color=yellow', 'image', 'circle(5,5,2)'],
        },
        {
            format: 'CRTF',
            type: CRTF,
            lines: ['#CRTFv0', 'global linewidth=3, color=red', 'global color=yellow', 'circle [[5pix, 5pix], 2pix]'],
        },
    ])(
        'A second $format global line keeps the other settings of the first one',
        async ({ type, lines }) => {
            const [style] = stylesOf(await importContents(type, lines));
            expect(style).toMatchObject({ lineWidth: 3, color: 'yellow' });
        },
        IMPORT_REGION_TIMEOUT
    );

    test(
        'The font of a CRTF global line applies to a text region, unless the region has its own',
        async () => {
            const ack = await importContents(CRTF, [
                '#CRTFv0',
                'global font=Courier, fontsize=14, fontstyle=bold',
                "text [[5pix, 5pix], 'hello'], fontsize=20",
            ]);
            const [style] = stylesOf(ack);
            expect(style.annotationStyle).toMatchObject({ font: 'Courier', fontStyle: 'bold', fontSize: 20 });
        },
        IMPORT_REGION_TIMEOUT
    );

    test.each(['centerbox [[5pix, 5pix], [4pix, 2pix]]', 'box [[2pix, 2pix], [6pix, 4pix]]'])(
        'An excluded CRTF region is refused with a message, and an included one is imported: %s',
        async (region) => {
            const plain = await importContents(CRTF, ['#CRTFv0', region]);
            const included = await importContents(CRTF, ['#CRTFv0', `+${region}`]);
            expect(regionsOf(included)).toHaveLength(1);
            expect(regionsOf(included)).toEqual(regionsOf(plain));

            const excluded = await importContents(CRTF, ['#CRTFv0', `-${region}`, region]);
            expect(regionsOf(excluded)).toEqual(regionsOf(plain));
            expect(excluded.message).toContain('not supported');
        },
        3 * IMPORT_REGION_TIMEOUT
    );

    test(
        'A text region keeps the line width and dashes of its text line',
        async () => {
            const ack = await importContents(DS9_REG, [
                'image',
                '# textbox(5,5,4,2,0) width=3',
                '# text(5,5) width=4 dash=1 dashlist=8 3 text={hello}',
            ]);
            const [style] = stylesOf(ack);
            expect(style).toMatchObject({ lineWidth: 4, dashList: [8, 3] });
        },
        IMPORT_REGION_TIMEOUT
    );
});
