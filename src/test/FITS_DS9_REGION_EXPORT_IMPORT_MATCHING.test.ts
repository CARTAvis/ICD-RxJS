import { CARTA } from 'carta-protobuf';
import { describeFitsRegionMatching } from './FitsRegionMatchingHelpers';
import { DS9_GLOBAL_LINE, DS9_HEADER_PATTERN, withoutDs9Parameters } from './RegionHelpers';

describeFitsRegionMatching({
    title: 'FITS_DS9_REGION_EXPORT_IMPORT_MATCHING: Testing that regions on M17_SWex as FITS, CASA and HDF5 exported to DS9 in world coordinates import where they were set',
    type: CARTA.FileType.DS9_REG,
    file: 'M17_SWex_test_world.reg',
    headerPattern: DS9_HEADER_PATTERN,
    expectedLines: [
        DS9_GLOBAL_LINE,
        'icrs',
        ...['point', 'box', 'box', 'ellipse', 'ellipse', 'polygon'].map((name) => `${name}() # color=#2EE6D6 width=2`),
        '',
    ],
    withoutParameters: withoutDs9Parameters,
});
