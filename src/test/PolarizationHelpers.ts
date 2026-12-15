import { CARTA } from 'carta-protobuf';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { SPECTRAL_PROFILE_TIMEOUT } from './CommonHelpers';
import { spectralProfileValues } from './CursorHelpers';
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
    const controller = MessageController.Instance;
    const response = firstValueFrom(
        controller.spectralProfileStream.pipe(
            filter(
                (data) =>
                    data.fileId === request.fileId &&
                    data.regionId === request.regionId &&
                    data.progress === 1 &&
                    data.profiles.some((entry) => entry.coordinate === coordinate)
            ),
            timeout(SPECTRAL_PROFILE_TIMEOUT)
        )
    );
    controller.setSpectralRequirements(request);
    const data = await response;
    const profile = data.profiles.find((entry) => entry.coordinate === coordinate)!;
    expect(profile).toMatchObject({ coordinate, statsType: CARTA.StatsType.Mean });
    checkSamples(Array.from(spectralProfileValues(profile)), expected, coordinate === 'Panglez');
}
