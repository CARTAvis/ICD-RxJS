import { CARTA } from 'carta-protobuf';
import { spectralProfileValues } from './CursorHelpers';

const statistics = [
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
];

export function regionProfileRequest(fileId: number, regionId: number): CARTA.ISetSpectralRequirements {
    return { fileId, regionId, spectralProfiles: [{ coordinate: 'z', statsTypes: statistics }] };
}

type Profiles = Record<string, (number | null)[]>;

export function assertRegionProfiles(data: CARTA.ISpectralProfileData, expected: Profiles, file: string) {
    const hdf5 = file.endsWith('.hdf5');
    const float64Squares = !file.endsWith('.image');
    expect(data.profiles).toHaveLength(statistics.length);
    for (const statsType of statistics) {
        const name = CARTA.StatsType[statsType];
        const profile = data.profiles.find((p) => p.statsType === statsType);
        expect(profile).toMatchObject({ coordinate: 'z', statsType });
        const values = spectralProfileValues(profile);
        const samples = expected[name];
        expect(values).toHaveLength(samples.length);
        samples.forEach((sample, channel) => {
            const value = values[channel];
            // On empty channels/regions, casacore (FITS/CASA) currently returns NaN for NumPixels,
            // whereas Hdf5Loader returns 0. Accept 0 or NaN on FITS/CASA until the mismatch is resolved.
            if (name === 'NumPixels' && sample === 0) {
                if (hdf5 ? value === 0 : value === 0 || Number.isNaN(value)) return;
            } else if (sample === null) {
                if (Number.isNaN(value)) return;
            } else {
                // The HDF5 and FITS loaders square the pixels as doubles.
                // casacore, for a CASA image, squares them as floats.
                const target =
                    float64Squares && (name === 'RMS' || name === 'SumSq')
                        ? expected[`${name}Float64`][channel]!
                        : sample;
                const exact = ['NumPixels', 'Min', 'Max', 'Extrema'].includes(name);
                const tolerance = exact ? 0 : Math.max(1e-14, Math.abs(target) * 1e-10);
                if (Math.abs(value - target) <= tolerance) return;
            }
            throw new Error(
                `${file} region ${data.regionId}, ${name} channel ${channel}: expected ${sample ?? 'NaN'}, received ${value}`
            );
        });
    }
}
