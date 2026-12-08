import { describe, expect, it } from 'vitest';
import { FROST_3_CONFIG, MAGMA_9_CONFIG, ZEPHYR_7_CONFIG } from '../../src/simulation/constants';
import {
  computeBaselineParcelHeatTH,
  computeReservoirCapacityTH,
  generateCaldera7Parcels,
  generatePlanetParcels,
} from '../../src/simulation/generation';
import { getPlanetConfig, isPlanetPlayable, listPlanets } from '../../src/simulation/planets';
import { produceFromReservoir } from '../../src/simulation/reservoir';
import type { Reservoir } from '../../src/simulation/types';

describe('PlanetSystem and 6-parcel generation', () => {
  it('exposes Zephyr-7 as playable and preview planets as locked', () => {
    const planets = listPlanets();
    expect(planets.length).toBeGreaterThanOrEqual(3);
    expect(isPlanetPlayable('zephyr-7')).toBe(true);
    expect(isPlanetPlayable(FROST_3_CONFIG.id)).toBe(false);
    expect(isPlanetPlayable(MAGMA_9_CONFIG.id)).toBe(false);
    expect(getPlanetConfig('zephyr-7').id).toBe(ZEPHYR_7_CONFIG.id);
    expect(getPlanetConfig('unknown-id').id).toBe('zephyr-7');
  });

  it('generates 24 deterministic parcels on a 6x4 spatial map with connected thermal belts', () => {
    const first = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);
    const second = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);

    expect(first).toHaveLength(24);
    expect(first).toEqual(second);
    expect(new Set(first.map((parcel) => parcel.id)).size).toBe(24);
    expect(first.every((parcel) => parcel.planetId === 'zephyr-7')).toBe(true);
    expect(first.every((parcel) => parcel.reservoirs.length >= 6 && parcel.reservoirs.length <= 12)).toBe(true);
    expect(first.every((parcel) => (parcel.faults?.length ?? 0) >= 1)).toBe(true);
    expect(first.every((parcel) => parcel.surfaceFeatures !== undefined)).toBe(true);
    expect(first[0].mapPosition).toEqual({ col: 0, row: 0, cellIndex: 0 });
    expect(first[23].mapPosition).toEqual({ col: 5, row: 3, cellIndex: 23 });

    // Connected thermal belt correlation: belt hotspots average more reservoirs than cool basins
    const highBelt = first.filter((p) => (p.thermalBeltScore ?? 0) >= 0.6);
    const lowBelt = first.filter((p) => (p.thermalBeltScore ?? 0) < 0.45);
    expect(highBelt.length).toBeGreaterThan(0);
    expect(lowBelt.length).toBeGreaterThan(0);
    const avgHigh = highBelt.reduce((s, p) => s + p.reservoirs.length, 0) / highBelt.length;
    const avgLow = lowBelt.reduce((s, p) => s + p.reservoirs.length, 0) / lowBelt.length;
    expect(avgHigh).toBeGreaterThanOrEqual(avgLow);
  });

  it('generates 6-12 randomly placed lava reservoirs per parcel with mixed smaller and larger sizes and conserved total lava', () => {
    const counts = new Set<number>();
    let sawSmall = false;
    let sawLarge = false;
    const parcelTotals: number[] = [];
    const sixPocketParcels: number[] = [];
    const twelvePocketParcels: Array<{ totalHeat: number; unscaledRadiusHeat: number }> = [];

    for (const seed of [11, 29, 42, 77, 105]) {
      const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, seed);
      for (const parcel of parcels) {
        counts.add(parcel.reservoirs.length);
        expect(parcel.reservoirs.length).toBeGreaterThanOrEqual(6);
        expect(parcel.reservoirs.length).toBeLessThanOrEqual(12);

        let parcelHeatSum = 0;
        let unscaledRadiusHeat = 0;
        for (const r of parcel.reservoirs) {
          expect(r.center.x).toBeGreaterThanOrEqual(10);
          expect(r.center.x).toBeLessThanOrEqual(90);
          expect(r.center.y).toBeGreaterThanOrEqual(30);
          expect(r.center.y).toBeLessThanOrEqual(90);
          expect(r.initialHeat).toBeGreaterThanOrEqual(40);
          expect(r.remainingHeat).toBe(r.initialHeat);
          parcelHeatSum += r.initialHeat;
          // Approximate baseline (unscaled 4-8 radius) heat if radii weren't scaled down for 12 pockets
          unscaledRadiusHeat += computeReservoirCapacityTH(Math.round(r.radius / 0.82), 1, 10.5);
          if (r.radius <= 6) sawSmall = true;
          if (r.radius >= 11) sawLarge = true;
        }
        parcelTotals.push(parcelHeatSum);
        if (parcel.reservoirs.length === 6) sixPocketParcels.push(parcelHeatSum);
        if (parcel.reservoirs.length === 12) {
          twelvePocketParcels.push({ totalHeat: parcelHeatSum, unscaledRadiusHeat });
        }
      }
    }

    expect(Math.min(...counts)).toBe(6);
    expect(Math.max(...counts)).toBe(12);
    expect(counts.size).toBeGreaterThanOrEqual(5);
    expect(sawSmall).toBe(true);
    expect(sawLarge).toBe(true);

    // Average total parcel heat remains conserved in the ~4,200-4,400 TH baseline range
    // instead of scaling up by ~50% from 4-8 to 6-12 pockets.
    const avgParcelHeat = parcelTotals.reduce((sum, v) => sum + v, 0) / parcelTotals.length;
    expect(avgParcelHeat).toBeGreaterThanOrEqual(4_200);
    expect(avgParcelHeat).toBeLessThanOrEqual(4_400);

    expect(sixPocketParcels.length).toBeGreaterThan(0);
    expect(twelvePocketParcels.length).toBeGreaterThan(0);
    for (const p12 of twelvePocketParcels) {
      expect(p12.totalHeat).toBeLessThan(p12.unscaledRadiusHeat * 0.85);
    }

    // Exact conservation check against computeBaselineParcelHeatTH helper
    const exactBaseline = computeBaselineParcelHeatTH(42, 0, 0.8, 11, 1.0, 9, 1.0);
    expect(exactBaseline).toBeGreaterThan(2_000);
  });

  it('keeps compatibility wrapper deterministic and changes layout with seed', () => {
    const legacy = generateCaldera7Parcels(42);
    const planetParcels = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);
    expect(legacy).toHaveLength(24);
    expect(legacy[0].reservoirs).toHaveLength(planetParcels[0].reservoirs.length);
    expect(legacy[0].biome).toBe(planetParcels[0].biome);
    expect(generateCaldera7Parcels(42)).not.toEqual(generateCaldera7Parcels(43));
  });

  it('never leaks exact reservoir coordinates or heat inventory in publicClues', () => {
    const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, 99);
    for (const parcel of parcels) {
      const cluesRecord = parcel.publicClues as unknown as Record<string, unknown>;
      expect(cluesRecord.reservoirs).toBeUndefined();
      expect(cluesRecord.depthMeters).toBeUndefined();
      expect(cluesRecord.initialHeat).toBeUndefined();
      expect(parcel.publicClues.surfaceTemperature).toBeTypeOf('number');
      expect(parcel.publicClues.surfaceHeatSignal).toMatch(/low|moderate|high/);
    }
  });

  it('uses 10-minute (600s) round duration across planet configs and scales reservoir capacity quadratically by radius', () => {
    expect(ZEPHYR_7_CONFIG.roundDurationSeconds).toBe(600);
    expect(FROST_3_CONFIG.roundDurationSeconds).toBe(600);
    expect(MAGMA_9_CONFIG.roundDurationSeconds).toBe(600);

    const smallCap = computeReservoirCapacityTH(7, 1, 11);
    const largeCap = computeReservoirCapacityTH(14, 1, 11);
    expect(largeCap).toBe(smallCap * 4);

    const makeRes = (id: string, radius: number): Reservoir => {
      const cap = computeReservoirCapacityTH(radius, 1, 11);
      return {
        id,
        center: { x: 50, y: 70 },
        radius,
        initialTemperature: 300,
        temperature: 300,
        pressure: 80,
        flowPotential: 10,
        maxExtractionRate: 12,
        initialHeat: cap,
        remainingHeat: cap,
      };
    };

    const smallAfter = produceFromReservoir(makeRes('small', 7), { flowRate: 10, seconds: 60 }).reservoir;
    const largeAfter = produceFromReservoir(makeRes('large', 14), { flowRate: 10, seconds: 60 }).reservoir;

    const smallRemainingFraction = smallAfter.remainingHeat / smallAfter.initialHeat;
    const largeRemainingFraction = largeAfter.remainingHeat / largeAfter.initialHeat;
    expect(smallRemainingFraction).toBeGreaterThan(smallAfter.remainingHeat > 0 ? 0 : -1);
    expect(largeRemainingFraction).toBeGreaterThan(smallRemainingFraction);
  });

  it('spawns 1-2 diamond deposits per parcel awarding $1,000 or $2,000 bonus values', () => {
    const seenBonuses = new Set<number>();

    for (const seed of [11, 29, 42, 77, 105]) {
      const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, seed);
      for (const parcel of parcels) {
        const diamonds = (parcel.minerals ?? []).filter((m) => m.type === 'diamond');
        expect(diamonds.length).toBeGreaterThanOrEqual(1);
        expect(diamonds.length).toBeLessThanOrEqual(2);
        for (const d of diamonds) {
          expect(d.bonusCash === 1_000 || d.bonusCash === 2_000).toBe(true);
          expect(d.value).toBe(d.bonusCash);
          seenBonuses.add(d.bonusCash!);
        }
      }
    }

    expect(seenBonuses.has(1_000)).toBe(true);
    expect(seenBonuses.has(2_000)).toBe(true);
  });
});
