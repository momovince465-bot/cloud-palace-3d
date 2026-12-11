import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCH_ELEVATIONS,
  ARCH_LAYOUT,
  CAMERA_PRESETS,
  distanceToUpperPalaceEnvelope,
  groundHeightAt,
  isClearForPlant,
  isInRiverChannel,
  islandRadiusAt,
  riverCenterXAt,
  sampleRidgeSpine,
  type RidgeStation,
} from './terrainMath';

test('CAMERA_PRESETS has 5 distinct named presets with finite coordinates', () => {
  assert.equal(CAMERA_PRESETS.length, 5);
  const ids = new Set(CAMERA_PRESETS.map((p) => p.id));
  assert.equal(ids.size, 5);
  for (const preset of CAMERA_PRESETS) {
    assert.ok(preset.position.every((n) => Number.isFinite(n)));
    assert.ok(preset.target.every((n) => Number.isFinite(n)));
  }
});

test('islandRadiusAt returns positive organic radii within expected bounds', () => {
  for (let a = 0; a < Math.PI * 2; a += 0.3) {
    const r = islandRadiusAt(a);
    assert.ok(r > 15 && r < 24, `Unexpected radius ${r} at angle ${a}`);
  }
});

test('groundHeightAt produces elevated rear mountain peaks cleanly behind level palace terrace', () => {
  const palaceCenter = groundHeightAt(-2.6, -1.6);
  const palaceNearby = groundHeightAt(-2.1, -1.4);
  const rearPeak = groundHeightAt(-12.4, -9.8);
  assert.ok(Math.abs(palaceCenter - palaceNearby) < 0.45);
  assert.ok(rearPeak > palaceCenter + 5.0);
});

test('distanceToUpperPalaceEnvelope separates palace+corridor envelope from setback mountain peaks', () => {
  assert.ok(distanceToUpperPalaceEnvelope(-2.6, -1.6) < 0);
  assert.ok(distanceToUpperPalaceEnvelope(3.5, -1.0) < 0);
  assert.ok(distanceToUpperPalaceEnvelope(8.4, -0.4) < 0);
  assert.ok(distanceToUpperPalaceEnvelope(-12.4, -10.2) > 1.6);
  assert.ok(distanceToUpperPalaceEnvelope(-15.0, -3.6) > 1.6);
});

test('river channel carves lower elevation than adjacent courtyard banks', () => {
  const z = 7.0;
  const rx = riverCenterXAt(z);
  assert.equal(isInRiverChannel(rx, z), true);
  assert.equal(isInRiverChannel(rx + 6, z), false);
  const riverY = groundHeightAt(rx, z);
  const bankY = groundHeightAt(rx - 4.5, z);
  assert.ok(riverY < bankY);
});

test('isClearForPlant rejects river, corridor, palace wings, terrace, bridge, and stair spots and accepts dry-land vegetation points', () => {
  // Old problematic placements (river, corridor tree (3.5, -2.6), courtyard, bridge, east pavilion) must be rejected
  const forbiddenSpots: Array<[number, number]> = [
    [3.5, -2.6],
    [3.8, -0.9],
    [-2.6, -1.6],
    [8.4, -0.4],
    [2.9, 11.4],
    [-7.95, 7.6],
    [-2.4, 5.4],
    [2.5, 5.4],
    [7.4, 5.4],
    [riverCenterXAt(9.0), 9.0],
  ];
  for (const [x, z] of forbiddenSpots) {
    assert.equal(isClearForPlant(x, z), false, `Expected (${x}, ${z}) to be rejected`);
  }

  // Verified dry-land ground placements across framing, masking, foreground accent & shrubs
  const safeDryLandSpots: Array<[number, number]> = [
    [-12.2, 0.9],
    [-12.0, 3.4],
    [-12.4, 5.0],
    [2.8, -7.4],
    [13.6, -0.8],
    [13.2, 3.1],
    [-13.2, 3.6],
    [-13.8, 5.1],
    [-12.0, 2.2],
    [14.2, -1.7],
    [13.6, 1.4],
    [11.8, 5.6],
    [-12.6, 6.9],
    [9.0, 11.2],
    [-12.3, 8.2],
    [-11.0, 11.2],
    [-3.6, 11.2],
    [11.4, 5.2],
    [9.2, 9.8],
    [-11.6, 8.8],
    [-11.2, 10.2],
    [-10.4, 12.2],
    [-13.1, 5.9],
    [-9.8, 13.8],
    [10.6, 8.6],
    [11.8, 8.1],
    [12.2, 6.2],
    [8.6, 12.6],
    [7.6, 10.4],
    [-3.2, 12.6],
    [-2.2, 8.4],
    [12.8, 2.9],
  ];
  for (const [x, z] of safeDryLandSpots) {
    assert.equal(isClearForPlant(x, z), true, `Expected dry-land spot (${x}, ${z}) to be clear`);
  }
});

test('architectural terrace and gallery elevations form a level upper datum and continuous walkable progression', () => {
  const lowerExitGround = groundHeightAt(-7.95, 12.15);

  assert.ok(ARCH_ELEVATIONS.UPPER_DECK_WORLD_Y > ARCH_ELEVATIONS.COURTYARD_Y);
  assert.ok(ARCH_ELEVATIONS.COURTYARD_Y > ARCH_ELEVATIONS.LOWER_TERRACE_Y);
  assert.ok(ARCH_ELEVATIONS.LOWER_TERRACE_Y > lowerExitGround);
  assert.ok(Math.abs(ARCH_ELEVATIONS.COURTYARD_Y - ARCH_ELEVATIONS.EAST_BANK_Y) < 0.05);

  // Every corner of rectilinear West Viewing Terrace must sit cleanly above the sculpted ground
  for (const [tx, tz] of [
    [-9.2, 4.1],
    [-6.7, 4.1],
    [-9.2, 10.6],
    [-6.7, 10.6],
    [-7.95, 7.6],
  ] as Array<[number, number]>) {
    assert.ok(
      ARCH_ELEVATIONS.LOWER_TERRACE_Y > groundHeightAt(tx, tz) + 0.12,
      `West viewing terrace at (${tx}, ${tz}) must sit cleanly above terrain`,
    );
  }
});

test('upper palace and east pavilion sit on unified 0-degree orthogonal grid', () => {
  assert.equal(ARCH_LAYOUT.PALACE_ROT_Y, 0);
  assert.equal(ARCH_LAYOUT.EAST_ROT_Y, 0);
  assert.equal(ARCH_LAYOUT.PALACE_Z, ARCH_LAYOUT.EAST_Z);
});

test('sampleRidgeSpine produces asymmetric sub-peak to main-peak ridge profiles with unit normals', () => {
  const spine: RidgeStation[] = [
    { x: -15.4, z: -10.8, y: 10.2, steepSpan: 2.6, gentleSpan: 4.2, crestHalfWidth: 0.6 },
    { x: -12.8, z: -9.8, y: 16.5, steepSpan: 3.4, gentleSpan: 5.4, crestHalfWidth: 0.9 },
    { x: -11.0, z: -10.6, y: 14.2, steepSpan: 3.0, gentleSpan: 4.8, crestHalfWidth: 0.75 },
    { x: -7.8, z: -12.4, y: 21.8, steepSpan: 3.8, gentleSpan: 6.2, crestHalfWidth: 1.05 },
  ];

  const subPeak = sampleRidgeSpine(spine, 1 / 3);
  const saddle = sampleRidgeSpine(spine, 2 / 3);
  const mainPeak = sampleRidgeSpine(spine, 1.0);

  assert.ok(subPeak.y > saddle.y, 'Sub-peak must sit higher than the saddle');
  assert.ok(mainPeak.y > subPeak.y, 'Main peak must tower above sub-peak');
  assert.ok(mainPeak.gentleSpan > mainPeak.steepSpan * 1.4, 'Gentle slope must be wider than steep cliff');
  assert.ok(Math.abs(Math.hypot(saddle.nx, saddle.nz) - 1) < 1e-5, 'Cross-ridge normal must be unit length');
  assert.ok(saddle.crestHalfWidth > 0.5, 'Summit crest must not pinch to a zero-width cone needle');
});


