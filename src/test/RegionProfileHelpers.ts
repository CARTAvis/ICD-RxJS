import { CARTA } from 'carta-protobuf';
import { spectralProfileValues } from './CursorHelpers';

type ProfileSamples = Partial<Record<keyof typeof CARTA.StatsType, number[]>>;

/** Compare decoded doubles. Different summation orders change low mantissa bits. */
export function assertRegionProfiles(data: CARTA.ISpectralProfileData, expected: ProfileSamples) {
    for (const [name, samples] of Object.entries(expected)) {
        const statsType = CARTA.StatsType[name as keyof typeof CARTA.StatsType];
        const profile = data.profiles.find((p) => p.statsType === statsType);
        expect(profile).toMatchObject({ coordinate: 'z', statsType });
        const values = spectralProfileValues(profile);
        expect(values).toHaveLength(25);
        samples.forEach((sample, index) => {
            const value = values[index * 6];
            if (Number.isNaN(sample)) {
                expect(value).toBeNaN();
            } else {
                expect(value).toBeCloseTo(sample, 9);
            }
        });
    }
}
