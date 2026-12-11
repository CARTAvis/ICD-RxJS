import { CARTA } from 'carta-protobuf';
import { checkConnection, Stream } from './MyClient';
import { MessageController } from './MessageController';
import config from './config.json';
import { ProtobufProcessing } from './Processed';

let testServerUrl = config.serverURL0;
let testSubdirectory = config.path.QA;
let connectTimeout = config.timeout.connection;
let openFileTimeout: number = config.timeout.openFile;
let readFileTimeout: number = config.timeout.readFile;
let regionTimeout = config.timeout.region;

interface IProfilesExt extends CARTA.ISpectralProfile {
    profileLength?: number;
    selectedValues: number[];
}
interface ISpectralProfileData extends CARTA.ISpectralProfileData {
    profile?: IProfilesExt[];
}
interface AssertItem {
    openFile: CARTA.IOpenFile[];
    setCursor: CARTA.ISetCursor;
    addRequiredTiles: CARTA.IAddRequiredTiles;
    setRegion: CARTA.ISetRegion[];
    regionAck: CARTA.ISetRegionAck[];
    setSpectralRequirements: CARTA.ISetSpectralRequirements[];
    spectralProfileData: ISpectralProfileData[];
    spectralProfileDataHdf5: ISpectralProfileData[];
    checkChannels: number[];
}
let assertItem: AssertItem = {
    openFile: [
        {
            directory: testSubdirectory,
            file: 'M17_SWex.image',
            fileId: 0,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
        {
            directory: testSubdirectory,
            file: 'M17_SWex.hdf5',
            fileId: 0,
            hdu: '',
            renderMode: CARTA.RenderMode.RASTER,
        },
    ],
    setCursor: {
        fileId: 0,
        point: { x: 1.0, y: 1.0 },
        spatialRequirements: {
            fileId: 0,
            regionId: 0,
            spatialProfiles: [],
        },
    },
    addRequiredTiles: {
        tiles: [0],
        fileId: 0,
        compressionQuality: 11,
        compressionType: CARTA.CompressionType.ZFP,
    },
    setRegion: [
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 83, y: 489 },
                    { x: 4, y: 6 },
                ],
                rotation: 0.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 92, y: 522 },
                    { x: 4, y: 6 },
                ],
                rotation: 50.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 360, y: 490 },
                    { x: 0.5, y: 0.5 },
                ],
                rotation: 0.0,
            },
        },
        {
            fileId: 0,
            regionId: -1,
            regionInfo: {
                regionType: CARTA.RegionType.RECTANGLE,
                controlPoints: [
                    { x: 0, y: 522 },
                    { x: 4, y: 6 },
                ],
                rotation: 50.0,
            },
        },
    ],
    regionAck: [
        {
            success: true,
            regionId: 1,
        },
        {
            success: true,
            regionId: 2,
        },
        {
            success: true,
            regionId: 3,
        },
        {
            success: true,
            regionId: 4,
        },
    ],
    setSpectralRequirements: [
        {
            fileId: 0,
            regionId: 1,
            spectralProfiles: [
                {
                    coordinate: 'z',
                    statsTypes: [
                        CARTA.StatsType.NumPixels,
                        CARTA.StatsType.Sum,
                        CARTA.StatsType.FluxDensity,
                        CARTA.StatsType.Mean,
                        CARTA.StatsType.RMS,
                        CARTA.StatsType.Sigma,
                        CARTA.StatsType.SumSq,
                        CARTA.StatsType.Min,
                        CARTA.StatsType.Max,
                        CARTA.StatsType.Extrema,
                    ],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 2,
            spectralProfiles: [
                {
                    coordinate: 'z',
                    statsTypes: [
                        CARTA.StatsType.NumPixels,
                        CARTA.StatsType.Sum,
                        CARTA.StatsType.FluxDensity,
                        CARTA.StatsType.Mean,
                        CARTA.StatsType.RMS,
                        CARTA.StatsType.Sigma,
                        CARTA.StatsType.SumSq,
                        CARTA.StatsType.Min,
                        CARTA.StatsType.Max,
                        CARTA.StatsType.Extrema,
                    ],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 3,
            spectralProfiles: [
                {
                    coordinate: 'z',
                    statsTypes: [
                        CARTA.StatsType.NumPixels,
                        CARTA.StatsType.Sum,
                        CARTA.StatsType.FluxDensity,
                        CARTA.StatsType.Mean,
                        CARTA.StatsType.RMS,
                        CARTA.StatsType.Sigma,
                        CARTA.StatsType.SumSq,
                        CARTA.StatsType.Min,
                        CARTA.StatsType.Max,
                        CARTA.StatsType.Extrema,
                    ],
                },
            ],
        },
        {
            fileId: 0,
            regionId: 4,
            spectralProfiles: [
                {
                    coordinate: 'z',
                    statsTypes: [
                        CARTA.StatsType.NumPixels,
                        CARTA.StatsType.Sum,
                        CARTA.StatsType.FluxDensity,
                        CARTA.StatsType.Mean,
                        CARTA.StatsType.RMS,
                        CARTA.StatsType.Sigma,
                        CARTA.StatsType.SumSq,
                        CARTA.StatsType.Min,
                        CARTA.StatsType.Max,
                        CARTA.StatsType.Extrema,
                    ],
                },
            ],
        },
    ],
    checkChannels: [0, 6, 12, 18, 24],
    spectralProfileData: [
        {
            regionId: 1,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [
                        0.007449530879966915, -0.0694509485620074, -0.18637064332142472, 0.01939675040921429,
                        -0.1345646675908938,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [
                        0.00034224974760917637, -0.0031907471758369954, -0.00856232515392979, 0.0008911343598620352,
                        -0.006182231372977497,
                    ],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [
                        0.00046559567999793217, -0.00463006323746716, -0.012424709554761649, 0.0012931166939476194,
                        -0.00897097783939292,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [
                        0.00326122149449951, 0.005722306433845884, 0.014627967151895323, 0.01023222416723551,
                        0.01017010270003092,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [
                        0.00333367243731321, 0.0034806565031895633, 0.007991335633904985, 0.010506439764471466,
                        0.004959033347955162,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [
                        0.00017016905017896988, 0.00049117186384251, 0.003209661344953929, 0.0015704761711283766,
                        0.0015514648339376436,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [
                        -0.005906142294406891, -0.010745979845523834, -0.029929563403129578, -0.023366529494524002,
                        -0.01461119670420885,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [
                        0.006545555777847767, -0.0005826029810123146, -0.004447650630027056, 0.013531222008168697,
                        0.000737902068067342,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [
                        0.006545555777847767, -0.010745979845523834, -0.029929563403129578, -0.023366529494524002,
                        -0.01461119670420885,
                    ],
                },
            ],
        },
        {
            regionId: 2,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [
                        -0.011368251231033355, -0.09804585058009252, 0.1304764999076724, 0.049832548131234944,
                        -0.0627293205470778,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [
                        -0.0005222853864586107, -0.004504467214895646, 0.005994410907459441, 0.0022894296695247793,
                        -0.0028819390738639167,
                    ],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [
                        -0.0007105157019395847, -0.0061278656612557825, 0.008154781244229525, 0.003114534258202184,
                        -0.003920582534192363,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [
                        0.004402592370060913, 0.00961615982237102, 0.011291325726474566, 0.004816100106246274,
                        0.005945987746020888,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [
                        0.004487373332865275, 0.007653829875238454, 0.00806596676392365, 0.0037939596226358413,
                        0.004616931505647191,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [
                        0.000310125113230697, 0.0014795284756701221, 0.0020399045865815424, 0.00037111712373416594,
                        0.000565676324413289,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [
                        -0.010008513927459717, -0.01685650646686554, -0.003966810647398233, -0.0037974780425429344,
                        -0.011720708571374416,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [
                        0.006729725748300552, 0.0073013692162930965, 0.023652417585253716, 0.008677548728883266,
                        0.004836936481297016,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [
                        -0.010008513927459717, -0.01685650646686554, 0.023652417585253716, 0.008677548728883266,
                        -0.011720708571374416,
                    ],
                },
            ],
        },
        {
            regionId: 3,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [
                        5.831225696672734e-5, -0.0001559136679529845, -0.0001775478198472629, -0.00014906382552664594,
                        0.00013661580670063363,
                    ],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [
                        0.0012692455292750663, 0.0033936729352661336, 0.0038645695737449495, 0.003244576766118642,
                        0.0029736287008532707,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [0, 0, 0, 0, 0],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [
                        1.610984213584743e-6, 1.1517015991557855e-5, 1.4934897990315221e-5, 1.0527278391236905e-5,
                        8.84246765053831e-6,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
            ],
        },
        {
            regionId: 4,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
            ],
        },
    ],
    spectralProfileDataHdf5: [
        {
            regionId: 1,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [
                        0.007449530879966915, -0.0694509485620074, -0.18637064332142472, 0.01939675040921429,
                        -0.1345646675908938,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [
                        0.0003422497476091763, -0.0031907471758369954, -0.00856232515392979, 0.000891134359862035,
                        -0.006182231372977496,
                    ],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [
                        0.00046559567999793217, -0.00463006323746716, -0.012424709554761649, 0.0012931166939476194,
                        -0.00897097783939292,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [
                        0.003261221475395097, 0.0057223064082524994, 0.014627967153811577, 0.01023222404336754,
                        0.010170102639170765,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [
                        0.00333367243731321, 0.003480656503189562, 0.007991335633904986, 0.010506439764471465,
                        0.004959033347955161,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [
                        0.00017016904818525078, 0.0004911718594489143, 0.0032096613457948554, 0.0015704761331050315,
                        0.0015514648153690223,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [
                        -0.005906142294406891, -0.010745979845523834, -0.029929563403129578, -0.023366529494524002,
                        -0.01461119670420885,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [
                        0.006545555777847767, -0.0005826029810123146, -0.004447650630027056, 0.013531222008168697,
                        0.000737902068067342,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [
                        0.006545555777847767, -0.010745979845523834, -0.029929563403129578, -0.023366529494524002,
                        -0.01461119670420885,
                    ],
                },
            ],
        },
        {
            regionId: 2,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [
                        -0.011368251231033355, -0.09804585058009252, 0.1304764999076724, 0.049832548131234944,
                        -0.0627293205470778,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [
                        -0.0005222853864586107, -0.004504467214895646, 0.005994410907459441, 0.0022894296695247793,
                        -0.0028819390738639167,
                    ],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [
                        -0.0007105157019395847, -0.0061278656612557825, 0.008154781244229525, 0.003114534258202184,
                        -0.003920582534192363,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [
                        0.004402592364383876, 0.009616159827943125, 0.011291325796298836, 0.004816100098894247,
                        0.005945987756652547,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [
                        0.0044873733328652755, 0.007653829875238454, 0.008065966763923649, 0.003793959622635841,
                        0.00461693150564719,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [
                        0.0003101251124308993, 0.0014795284773847545, 0.0020399046118106164, 0.00037111712260110686,
                        0.0005656763264361919,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [
                        -0.010008513927459717, -0.01685650646686554, -0.003966810647398233, -0.0037974780425429344,
                        -0.011720708571374416,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [
                        0.006729725748300552, 0.0073013692162930965, 0.023652417585253716, 0.008677548728883266,
                        0.004836936481297016,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [
                        -0.010008513927459717, -0.01685650646686554, 0.023652417585253716, 0.008677548728883266,
                        -0.011720708571374416,
                    ],
                },
            ],
        },
        {
            regionId: 3,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [
                        5.831225696672734e-5, -0.0001559136679529845, -0.00017754781984726287, -0.00014906382552664594,
                        0.0001366158067006336,
                    ],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [
                        0.001269245520234108, 0.0033936728723347187, 0.003864569589495659, 0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [0, 0, 0, 0, 0],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [
                        1.6109841906343514e-6, 1.151701556442058e-5, 1.4934898112054645e-5, 1.0527278240389743e-5,
                        8.842467621997122e-6,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [
                        0.001269245520234108, -0.0033936728723347187, -0.003864569589495659, -0.003244576742872596,
                        0.00297362869605422,
                    ],
                },
            ],
        },
        {
            regionId: 4,
            progress: 1,
            profile: [
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sum,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.FluxDensity,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    profileLength: 25,
                    statsType: CARTA.StatsType.Mean,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.RMS,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Sigma,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.SumSq,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Min,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Max,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
                {
                    coordinate: 'z',
                    statsType: CARTA.StatsType.Extrema,
                    selectedValues: [NaN, NaN, NaN, NaN, NaN],
                },
            ],
        },
    ],
};

// The values of a profile at the checked channels. A sum of the pixels in another order changes the last digits,
// so the values are compared with a relative tolerance and not byte by byte.
function checkProfileValues(profile: CARTA.ISpectralProfile, expectedValues: number[]) {
    const values = ProtobufProcessing.ProcessSpectralProfile(profile, 1).values;
    assertItem.checkChannels.forEach((channel, index) => {
        if (Number.isNaN(expectedValues[index])) {
            expect(values[channel]).toBeNaN();
        } else {
            expect(Math.abs(values[channel] - expectedValues[index])).toBeLessThanOrEqual(
                1e-12 * Math.abs(expectedValues[index])
            );
        }
    });
}

let basepath: string;
describe('REGION_SPECTRAL_PROFILE_RECTANGLE: Testing spectral profiler with rectangle regions', () => {
    const msgController = MessageController.Instance;
    assertItem.openFile.map((openFile, index) => {
        describe(`Register a session`, () => {
            beforeAll(async () => {
                await msgController.connect(testServerUrl);
            }, connectTimeout);

            checkConnection();
            test(`Get basepath and modify the directory path`, async () => {
                msgController.closeFile(-1);
                let fileListResponse = await msgController.getFileList('$BASE', 0);
                basepath = fileListResponse.directory;
                assertItem.openFile[index].directory = basepath + '/' + assertItem.openFile[index].directory;
            });

            let regionHistogramData = [];
            test(
                `[Preparatio of "${openFile.file}"] Open file and Check OPEN_FILE_ACK and REGION_HISTOGRAM_DATA should arrive within ${openFileTimeout} ms | `,
                async () => {
                    let regionHistogramDataPromise = new Promise((resolve) => {
                        msgController.histogramStream.subscribe({
                            next: (data) => {
                                regionHistogramData.push(data);
                                resolve(regionHistogramData);
                            },
                        });
                    });
                    let OpenFileResponse = await msgController.loadFile(openFile);
                    let RegionHistogramData = await regionHistogramDataPromise;

                    expect(OpenFileResponse.success).toBe(true);
                    expect(OpenFileResponse.fileInfo.name).toEqual(openFile.file);
                },
                openFileTimeout
            );

            test(
                `[Preparatio of "${openFile.file}"] Return RASTER_TILE_DATA(Stream) and check total length | `,
                async () => {
                    msgController.addRequiredTiles(assertItem.addRequiredTiles);
                    let RasterTileDataResponse = await Stream(
                        CARTA.RasterTileData,
                        assertItem.addRequiredTiles.tiles.length + 2
                    );

                    msgController.setCursor(
                        assertItem.setCursor.fileId,
                        assertItem.setCursor.point.x,
                        assertItem.setCursor.point.y
                    );
                    let SpatialProfileDataResponse1 = await Stream(CARTA.SpatialProfileData, 1);

                    expect(RasterTileDataResponse.length).toEqual(3); //RasterTileSync: start & end + 1 Tile returned
                },
                readFileTimeout
            );

            assertItem.setRegion.map((region, index) => {
                describe(`${region.regionId < 0 ? 'Creating' : 'Modify'} ${CARTA.RegionType[region.regionInfo.regionType]} region #${assertItem.regionAck[index].regionId} on ${JSON.stringify(region.regionInfo.controlPoints)} for ${openFile.file}`, () => {
                    let SetRegionAck: any;
                    test(
                        `SET_REGION_ACK should return within ${regionTimeout} ms`,
                        async () => {
                            SetRegionAck = await msgController.setRegion(
                                region.fileId,
                                region.regionId,
                                region.regionInfo
                            );
                        },
                        regionTimeout
                    );

                    test(`SET_REGION_ACK.success = ${assertItem.regionAck[index].success}`, () => {
                        expect(SetRegionAck.success).toBe(assertItem.regionAck[index].success);
                    });

                    test(`SET_REGION_ACK.region_id = ${assertItem.regionAck[index].regionId}`, () => {
                        expect(SetRegionAck.regionId).toEqual(assertItem.regionAck[index].regionId);
                    });
                });

                describe(`SET SPECTRAL REQUIREMENTS on ${CARTA.RegionType[region.regionInfo.regionType]} region #${assertItem.regionAck[index].regionId}`, () => {
                    let SpectralProfileData: any;
                    test(
                        `SPECTRAL_PROFILE_DATA should return within ${regionTimeout} ms`,
                        async () => {
                            msgController.setSpectralRequirements(assertItem.setSpectralRequirements[index]);
                            SpectralProfileData = await Stream(CARTA.SpectralProfileData, 1);
                            SpectralProfileData = SpectralProfileData[0];
                        },
                        regionTimeout
                    );

                    test(`SPECTRAL_PROFILE_DATA.region_id = ${assertItem.spectralProfileData[index].regionId}`, () => {
                        expect(SpectralProfileData.regionId).toEqual(assertItem.spectralProfileData[index].regionId);
                    });

                    test(`SPECTRAL_PROFILE_DATA.progress = ${assertItem.spectralProfileData[index].progress}`, () => {
                        expect(SpectralProfileData.progress).toEqual(assertItem.spectralProfileData[index].progress);
                    });

                    test('Assert SPECTRAL_PROFILE_DATA.profiles of CARTA.StatsType.Mean', () => {
                        let meanProfile = SpectralProfileData.profiles.find(
                            (f) => f.statsType === CARTA.StatsType.Mean
                        );
                        let assertProfile = assertItem.spectralProfileData[index].profile.find(
                            (f) => f.statsType === CARTA.StatsType.Mean
                        );
                        let assertProfileHdf5 = assertItem.spectralProfileDataHdf5[index].profile.find(
                            (f) => f.statsType === CARTA.StatsType.Mean
                        );
                        if (openFile.file.includes('image')) {
                            checkProfileValues(meanProfile, assertProfile.selectedValues);
                        } else if (openFile.file.includes('hdf5')) {
                            checkProfileValues(meanProfile, assertProfileHdf5.selectedValues);
                        }
                    });

                    test('Assert other SPECTRAL_PROFILE_DATA.profiles', () => {
                        if (openFile.file.includes('image')) {
                            assertItem.spectralProfileData[index].profile.map((profile) => {
                                let returnedProfile = SpectralProfileData.profiles.find(
                                    (f) => f.statsType === profile.statsType
                                );
                                checkProfileValues(returnedProfile, profile.selectedValues);
                            });
                        } else if (openFile.file.includes('hdf5')) {
                            assertItem.spectralProfileDataHdf5[index].profile.map((profile) => {
                                let returnedProfile = SpectralProfileData.profiles.find(
                                    (f) => f.statsType === profile.statsType
                                );
                                checkProfileValues(returnedProfile, profile.selectedValues);
                            });
                        }
                    });
                });
            });

            afterAll(() => msgController.closeConnection());
        });
    });
});
