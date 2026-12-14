import { describe, expect, it } from 'vitest';
import { isInsideNepal } from '@etarkari/shared/constants';
import {
  AREA_PRESETS,
  parseManualPin,
  requestCurrentPosition,
  type GeolocationLike,
} from './geolocation';

function fakeGeolocation(
  outcome: { coords: { latitude: number; longitude: number } } | { errorCode: number },
): GeolocationLike {
  return {
    getCurrentPosition(success, error) {
      if ('coords' in outcome) success({ coords: outcome.coords });
      else error({ code: outcome.errorCode });
    },
  };
}

describe('requestCurrentPosition', () => {
  it('accepts a fix inside Nepal (the Dhangadhi pin)', async () => {
    await expect(
      requestCurrentPosition(fakeGeolocation({ coords: { latitude: 28.687, longitude: 80.589 } })),
    ).resolves.toEqual({ ok: true, lat: 28.687, lng: 80.589 });
  });

  it('maps denied / unavailable / timeout to fallback reasons', async () => {
    await expect(requestCurrentPosition(fakeGeolocation({ errorCode: 1 }))).resolves.toEqual({
      ok: false,
      reason: 'denied',
    });
    await expect(requestCurrentPosition(fakeGeolocation({ errorCode: 2 }))).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
    });
    await expect(requestCurrentPosition(fakeGeolocation({ errorCode: 3 }))).resolves.toEqual({
      ok: false,
      reason: 'timeout',
    });
  });

  it('unsupported browser and out-of-Nepal fixes fall back, never pin', async () => {
    await expect(requestCurrentPosition(null)).resolves.toEqual({
      ok: false,
      reason: 'unsupported',
    });
    await expect(requestCurrentPosition(undefined)).resolves.toEqual({
      ok: false,
      reason: 'unsupported',
    });
    await expect(
      requestCurrentPosition(fakeGeolocation({ coords: { latitude: 28.6139, longitude: 77.209 } })),
    ).resolves.toEqual({ ok: false, reason: 'outsideNepal' });
    await expect(
      requestCurrentPosition(
        fakeGeolocation({ coords: { latitude: Number.NaN, longitude: 80.589 } }),
      ),
    ).resolves.toEqual({ ok: false, reason: 'outsideNepal' });
  });
});

describe('parseManualPin', () => {
  it('parses ASCII and Devanagari coordinates', () => {
    expect(parseManualPin('28.6870', '80.5890', 'Home')).toEqual({
      lat: 28.687,
      lng: 80.589,
      label: 'Home',
    });
    expect(parseManualPin('२८.६८७', '८०.५८९', 'घर')).toEqual({
      lat: 28.687,
      lng: 80.589,
      label: 'घर',
    });
  });

  it('rejects blank, malformed and out-of-Nepal input', () => {
    expect(parseManualPin('', '80.589', 'x')).toBeNull();
    expect(parseManualPin('north', '80.589', 'x')).toBeNull();
    expect(parseManualPin('28.687', '77.209', 'Delhi')).toBeNull();
    expect(parseManualPin('0', '0', 'Null Island')).toBeNull();
  });
});

describe('AREA_PRESETS', () => {
  it('every preset is a valid Nepal pin, Dhangadhi first (pilot)', () => {
    expect(AREA_PRESETS[0]?.key).toBe('dhangadhi');
    for (const preset of AREA_PRESETS) {
      expect(isInsideNepal(preset.lat, preset.lng), preset.key).toBe(true);
    }
  });
});
