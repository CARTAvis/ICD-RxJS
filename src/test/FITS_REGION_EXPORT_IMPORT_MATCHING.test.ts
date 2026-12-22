import { CARTA } from 'carta-protobuf';
import { describeFitsRegionMatching } from './FitsRegionMatchingHelpers';
import { withoutCrtfParameters } from './RegionHelpers';

/** The properties the CRTF exporter writes after a region in the style of FITS_MATCHING_STYLE */
const CRTF_STYLE =
    'coord=ICRS, corr=[I], linewidth=2, linestyle=-, symsize=1, symthick=1, color=2ee6d6, font=Helvetica, fontsize=10, fontstyle=bold, usetex=false';

describeFitsRegionMatching({
    title: 'FITS_REGION_EXPORT_IMPORT_MATCHING: Testing that regions on M17_SWex as FITS, CASA and HDF5 exported to CRTF in world coordinates import where they were set',
    type: CARTA.FileType.CRTF,
    file: 'M17_SWex_test_world.crtf',
    headerPattern: /^#CRTFv0 CASA Region Text Format version 0$/,
    // A rotated rectangle is a rotbox, the others are centerboxes
    expectedLines: [
        ...['symbol', 'centerbox', 'rotbox', 'ellipse', 'ellipse', 'poly'].map((name) => `${name} [] ${CRTF_STYLE}`),
        '',
    ],
    withoutParameters: withoutCrtfParameters,
});
