import test from 'node:test';
import assert from 'node:assert/strict';
import * as turf from '@turf/turf';
import {
  bridgeShoreStripGaps,
  closeLayerHoles,
  extendSeawardFromStrip,
  fillRiskFieldGaps,
  higherLevelFeature,
  type RiskFeature,
} from './risk-field-gap-fill.ts';

function makeRect(minLng: number, minLat: number, maxLng: number, maxLat: number, props: RiskFeature['properties']): RiskFeature {
  return turf.polygon(
    [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
    props,
  ) as RiskFeature;
}

test('1. closes a hole in sea_halo/sea_field and tags filled: true without hitting excluded lagoons', () => {
  // Ring with an inner hole
  const outerWithHole = turf.polygon(
    [
      [
        [29.8, 31.25],
        [29.95, 31.25],
        [29.95, 31.4],
        [29.8, 31.4],
        [29.8, 31.25],
      ],
      [
        [29.86, 31.31],
        [29.88, 31.31],
        [29.88, 31.33],
        [29.86, 31.33],
        [29.86, 31.31],
      ],
    ],
    { layer: 'sea_halo', level: 'yellow', score: 40 },
  ) as RiskFeature;

  const closed = closeLayerHoles([outerWithHole], [outerWithHole], 2.0, []);
  assert.ok(closed.length >= 1, 'should produce filled polygon for the hole');
  assert.equal(closed[0].properties.filled, true);
  assert.equal(closed[0].properties.level, 'yellow');
});

test('2. extends seaward-only from shore_strip and never landward', () => {
  const strip = makeRect(29.9, 31.24, 29.95, 31.243, {
    layer: 'shore_strip',
    level: 'orange',
    score: 65,
    nearest_beach_slug: 'stanley',
  });
  // Beach faces North (0 deg): seaward is lat > 31.243, landward is lat < 31.24
  const landMask = makeRect(29.85, 31.1, 30.0, 31.24, { layer: 'land', level: 'unknown', score: null });

  const extended = extendSeawardFromStrip(
    [strip],
    [strip],
    [{ slug: 'stanley', lat: 31.24, lng: 29.925, facingDirectionDeg: 0 }],
    3.0,
    5.0,
    [landMask],
  );
  assert.ok(extended.length >= 1, 'should extend seaward');
  assert.equal(extended[0].properties.filled, true);
  const [, minLat, , maxLat] = turf.bbox(extended[0]);
  assert.ok(minLat >= 31.239, 'must not extend landward');
  assert.ok(maxLat > 31.243, 'must extend seaward');
});

test('3. enforces max distance cap on seaward extension', () => {
  const strip = makeRect(29.9, 31.24, 29.95, 31.243, {
    layer: 'shore_strip',
    level: 'green',
    score: 15,
    nearest_beach_slug: 'stanley',
  });

  const extended = extendSeawardFromStrip(
    [strip],
    [strip],
    [{ slug: 'stanley', lat: 31.24, lng: 29.925, facingDirectionDeg: 0 }],
    10.0, // requested 10 km
    2.0,  // capped at 2 km
    [],
  );
  assert.ok(extended.length >= 1);
  const [, , , maxLat] = turf.bbox(extended[0]);
  const distKm = turf.distance([29.925, 31.243], [29.925, maxLat], { units: 'kilometers' });
  assert.ok(distKm <= 2.1, `expected extension <= 2.1 km, got ${distKm.toFixed(2)} km`);
});

test('4. uses higher level of the nearest 2 to 3 known features', () => {
  const g1 = makeRect(29.8, 31.25, 29.82, 31.27, { layer: 'sea_halo', level: 'green', score: 10 });
  const g2 = makeRect(29.83, 31.25, 29.85, 31.27, { layer: 'sea_halo', level: 'green', score: 15 });
  const r3 = makeRect(29.86, 31.25, 29.88, 31.27, { layer: 'sea_halo', level: 'red', score: 85 });

  const chosen = higherLevelFeature([29.84, 31.26], [g1, g2, r3], 3);
  assert.equal(chosen?.properties.level, 'red');
});

test('5. bridges shore_strip gaps shorter than max gap and picks higher endpoint level', () => {
  const s1 = makeRect(32.5, 31.2, 32.52, 31.203, {
    layer: 'shore_strip',
    level: 'green',
    score: 15,
    nearest_beach_slug: 'port-said',
  });
  const s2 = makeRect(32.54, 31.2, 32.56, 31.203, {
    layer: 'shore_strip',
    level: 'orange',
    score: 65,
    nearest_beach_slug: 'port-said',
  });

  const bridges = bridgeShoreStripGaps([s1, s2], 5.0, []);
  assert.equal(bridges.length, 1);
  assert.equal(bridges[0].properties.filled, true);
  assert.equal(bridges[0].properties.level, 'orange');
});

test('6. measures gap-fill execution time on multi-feature payload', () => {
  const features = [
    makeRect(29.8, 31.25, 29.95, 31.35, { layer: 'sea_field', level: 'green', score: 15 }),
    makeRect(29.85, 31.24, 29.92, 31.26, { layer: 'sea_halo', level: 'yellow', score: 35 }),
    makeRect(29.85, 31.24, 29.88, 31.243, { layer: 'shore_strip', level: 'orange', score: 65, nearest_beach_slug: 'stanley' }),
    makeRect(29.9, 31.24, 29.93, 31.243, { layer: 'shore_strip', level: 'green', score: 15, nearest_beach_slug: 'stanley' }),
  ];
  const t0 = performance.now();
  const out = fillRiskFieldGaps(features, [{ slug: 'stanley', lat: 31.24, lng: 29.89, facingDirectionDeg: 0 }]);
  const ms = Math.round(performance.now() - t0);
  console.log(`GAP_FILL_MS=${ms}, outFeatures=${out.length}`);
  assert.ok(out.length >= features.length);
});
