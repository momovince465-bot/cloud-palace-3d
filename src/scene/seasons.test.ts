import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEASON_ORDER,
  SEASONS,
  normalizeCycleProgress,
  sampleSeasonState,
  shortestSeasonDelta,
} from './seasons';

test('SEASON_ORDER contains all four seasons in canonical cycle order', () => {
  assert.deepEqual(SEASON_ORDER, ['spring', 'summer', 'autumn', 'winter']);
});

test('normalizeCycleProgress wraps negative and >= 4 values cleanly into [0, 4)', () => {
  assert.equal(normalizeCycleProgress(0), 0);
  assert.equal(normalizeCycleProgress(4), 0);
  assert.equal(normalizeCycleProgress(-1), 3);
  assert.ok(Math.abs(normalizeCycleProgress(5.25) - 1.25) < 1e-9);
});

test('sampleSeasonState returns exact pure season colors at integer boundaries', () => {
  const spring = sampleSeasonState(0);
  assert.equal(spring.primarySeason, 'spring');
  assert.equal(spring.snowAmount, 0);
  assert.equal(spring.petalAmount, 1);
  assert.equal(spring.leafAmount, 0);
  assert.equal(spring.snowFallAmount, 0);
  assert.ok(Math.abs(spring.blossomCanopy.r - SEASONS.spring.blossomCanopy.r) < 1e-6);

  const autumn = sampleSeasonState(2);
  assert.equal(autumn.primarySeason, 'autumn');
  assert.equal(autumn.leafAmount, 1);
  assert.equal(autumn.petalAmount, 0);

  const winter = sampleSeasonState(3);
  assert.equal(winter.primarySeason, 'winter');
  assert.equal(winter.snowAmount, 1);
  assert.equal(winter.snowFallAmount, 1);
  assert.equal(winter.blossomScale, 1.0);
  assert.ok(winter.leafRetention > 0 && winter.leafRetention < 0.5);
  assert.ok(Math.abs(winter.skyHorizon.b - SEASONS.winter.skyHorizon.b) < 1e-6);
});

test('sampleSeasonState smoothly interpolates snowAmount and colors between autumn and winter', () => {
  const midAutumnWinter = sampleSeasonState(2.65);
  assert.ok(midAutumnWinter.snowAmount > 0 && midAutumnWinter.snowAmount < 1);
  assert.ok(
    midAutumnWinter.sunIntensity > SEASONS.winter.sunIntensity &&
      midAutumnWinter.sunIntensity < SEASONS.autumn.sunIntensity,
  );
});

test('shortestSeasonDelta chooses shortest wrap-around direction across winter->spring', () => {
  assert.ok(Math.abs(shortestSeasonDelta(3.2, 0.0) - 0.8) < 1e-9);
  assert.ok(Math.abs(shortestSeasonDelta(0.2, 3.8) - -0.4) < 1e-9);
});
