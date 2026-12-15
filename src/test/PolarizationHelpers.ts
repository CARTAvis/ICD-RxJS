import { CARTA } from 'carta-protobuf';
import { SPECTRAL_PROFILE_TIMEOUT } from './CommonHelpers';
import { completeSpectralProfile, spectralProfileValues } from './CursorHelpers';
import { MessageController } from './MessageController';

export function checkSamples(actual: number[], expected: (number | null)[], angle: boolean) {
    expect(actual.map(Number.isNaN)).toEqual(expected.map((value) => value === null));
    expected.forEach((value, index) => {
        if (value === null) return;
        const delta = actual[index] - value;
        // A polarization axis repeats every 180 degrees.
        const error = angle ? Math.abs(delta - 180 * Math.round(delta / 180)) : Math.abs(delta);
        const tolerance = angle ? 2e-5 : 1e-10 + 2e-6 * Math.abs(value);
        expect(error, `sample ${index}: received ${actual[index]}, expected ${value}`).toBeLessThanOrEqual(tolerance);
    });
}

export async function checkProfile(
    coordinate: string,
    expected: (number | null)[],
    request: CARTA.ISetSpectralRequirements
) {
    const promise = completeSpectralProfile(request);
    MessageController.Instance.setSpectralRequirements(request);
    let timer: ReturnType<typeof setTimeout>;
    const data = await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
            timer = setTimeout(
                () => reject(new Error(`Timed out waiting for ${coordinate} spectral profile`)),
                SPECTRAL_PROFILE_TIMEOUT
            );
        }),
    ]).finally(() => clearTimeout(timer));
    const profile = data.profiles[0];
    expect(profile).toMatchObject({ coordinate, statsType: CARTA.StatsType.Mean });
    checkSamples(Array.from(spectralProfileValues(profile)), expected, coordinate === 'Panglez');
}
