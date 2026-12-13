import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_KOLKATA_PRESET,
  KOLKATA_PRESETS,
  checkKolkataServiceArea,
} from '../src/lib/emergency-location.ts';

test('P1-11: all Kolkata presets are inside the 60 km ambulance service area', () => {
  for (const preset of KOLKATA_PRESETS) {
    const check = checkKolkataServiceArea(preset.lat, preset.lng);
    assert.equal(check.withinServiceArea, true, `${preset.label} should be within service area`);
    assert.ok(check.distanceKm < 15);
  }
  assert.equal(DEFAULT_KOLKATA_PRESET.label, 'Park Street');
});

test('P1-11: outside-Kolkata GPS coordinates are flagged outside service area', () => {
  // Bengaluru coordinates (~1560 km away from Kolkata)
  const check = checkKolkataServiceArea(12.9716, 77.5946);
  assert.equal(check.withinServiceArea, false);
  assert.ok(check.distanceKm > 1000);
});
