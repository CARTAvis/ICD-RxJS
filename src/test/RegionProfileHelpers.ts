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
            // On all-NaN regions, the casacore path (FITS/CASA) returns NaN for NumPixels,
            // whereas Hdf5Loader leaves NumPixels as 0 when num_pixels[z] == 0.
            const missingCount = name === 'NumPixels' && sample === 0 && !hdf5;
            if (sample === null || missingCount) {
                if (Number.isNaN(value)) return;
            } else {
                // HDF5 squares in double precision. FITS and CASA use float32 products.
                const relative = hdf5 && (name === 'RMS' || name === 'SumSq') ? 6e-8 : 1e-10;
                const exact = ['NumPixels', 'Min', 'Max', 'Extrema'].includes(name);
                const tolerance = exact ? 0 : Math.max(1e-14, Math.abs(sample) * relative);
                if (Math.abs(value - sample) <= tolerance) return;
            }
            throw new Error(
                `${file} region ${data.regionId}, ${name} channel ${channel}: expected ${missingCount ? 'NaN' : (sample ?? 'NaN')}, received ${value}`
            );
        });
    }
}
