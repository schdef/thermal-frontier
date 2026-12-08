import { describe, expect, it } from 'vitest';
import { createRoundSession, setDispatchPolicy } from '../../src/game/session';
import {
  clearRoundSession,
  clearSavedSession,
  getSaveSlotInfo,
  hasSavedSession,
  loadRoundSession,
  loadSession,
  ROUND_SESSION_KEY,
  saveRoundSession,
  saveSession,
} from '../../src/game/storage';
import { GAME_SESSION_SCHEMA_VERSION } from '../../src/game/types';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

describe('local round persistence (SaveSystem)', () => {
  it('round-trips a v2 session and exposes SaveSlotInfo helpers', () => {
    const storage = memoryStorage();
    expect(hasSavedSession(storage)).toBe(false);
    expect(getSaveSlotInfo(storage).hasSave).toBe(false);

    const session = createRoundSession(99);
    saveSession(session, storage);

    expect(hasSavedSession(storage)).toBe(true);
    const slot = getSaveSlotInfo(storage);
    expect(slot.hasSave).toBe(true);
    expect(slot.schemaVersion).toBe(GAME_SESSION_SCHEMA_VERSION);
    expect(slot.planetId).toBe('zephyr-7');

    expect(loadSession(storage)).toEqual(session);

    clearSavedSession(storage);
    expect(hasSavedSession(storage)).toBe(false);
  });

  it('ignores malformed or unrelated saved values', () => {
    const storage = memoryStorage();
    storage.setItem(ROUND_SESSION_KEY, '{bad json');
    expect(loadRoundSession(storage)).toBeUndefined();
    expect(hasSavedSession(storage)).toBe(false);
  });

  it('migrates v1 legacy sessions cleanly without injecting fake depletion metrics', () => {
    const storage = memoryStorage();
    const session = createRoundSession(42);
    const legacy = { ...session } as Record<string, unknown>;
    delete legacy.schemaVersion;
    delete legacy.upgrades;
    delete legacy.pipeType;
    delete legacy.plant;
    delete legacy.wells;
    delete legacy.surveys;
    delete legacy.echoScans;
    delete legacy.drillSpeedLevel;
    delete legacy.ledger;
    delete legacy.resourceDepletion;
    storage.setItem(ROUND_SESSION_KEY, JSON.stringify(legacy));

    const loaded = loadSession(storage);
    expect(loaded?.schemaVersion).toBe(GAME_SESSION_SCHEMA_VERSION);
    expect(loaded?.upgrades).toEqual({ drill: 0, pipes: 0, exchanger: 0 });
    expect(loaded?.pipeType).toBe('basic');
    expect(loaded?.wells).toEqual([]);
    expect(loaded?.surveys).toEqual([]);
    expect(loaded?.echoScans).toEqual([]);
    expect(loaded?.drillSpeedLevel).toBe(1);
    expect(loaded?.ledger).toEqual([]);
    expect(loaded?.plant.roundDurationSeconds).toBe(600);
    expect(loaded?.resourceDepletion.thermalDepletionPercent).toBe(0);

    // Legacy alias compatibility
    saveRoundSession(session, storage);
    expect(loadRoundSession(storage)?.seed).toBe(42);
    clearRoundSession(storage);
    expect(loadRoundSession(storage)).toBeUndefined();
  });

  it('migrates v2 sessions missing Turmoil live-ops fields (markets, rovers, scanCars, depotLevel, roverCapacityLevel, dispatchPolicy)', () => {
    const storage = memoryStorage();
    const session = createRoundSession(77);
    const partialPlant = { ...(session.plant as unknown as Record<string, unknown>) };
    delete partialPlant.markets;
    delete partialPlant.rovers;
    delete partialPlant.scanCars;
    delete partialPlant.depotLevel;
    delete partialPlant.roverCapacityLevel;
    delete partialPlant.dispatchPolicy;
    delete partialPlant.depotX;
    delete partialPlant.wellheadBufferTH;
    delete partialPlant.wellheadCapacityTH;
    delete partialPlant.wellheadX;
    delete partialPlant.marketAllocations;
    delete partialPlant.overflowTH;

    const partialSession = {
      ...(session as unknown as Record<string, unknown>),
      plant: partialPlant,
    };
    delete partialSession.scanCars;
    delete partialSession.rovers;
    delete partialSession.markets;
    delete partialSession.marketAllocations;
    delete partialSession.assignedParcelByCompany;
    delete partialSession.companyParcels;
    delete partialSession.depotLevel;
    delete partialSession.roverCapacityLevel;

    storage.setItem(ROUND_SESSION_KEY, JSON.stringify(partialSession));
    const loaded = loadSession(storage);

    expect(loaded).toBeDefined();
    expect(loaded?.plant.depotLevel).toBe(0);
    expect(loaded?.plant.roverCapacityLevel).toBe(1);
    expect(loaded?.plant.dispatchPolicy).toBe('auto');
    expect(loaded?.plant.markets.west.side).toBe('west');
    expect(loaded?.plant.markets.east.side).toBe('east');
    expect(loaded?.plant.rovers).toHaveLength(1);
    expect(loaded?.plant.rovers[0].duty).toBe('depot');
    expect(loaded?.plant.scanCars).toEqual([]);
    expect(loaded?.plant.depotX).toBe(36);
    expect(loaded?.plant.wellheadBufferTH).toBe(0);
    expect(loaded?.plant.wellheadCapacityTH).toBe(120);
    expect(loaded?.plant.wellheadX).toBe(50);
    expect(loaded?.plant.marketAllocations).toEqual({ west: 0, east: 0 });
    expect(loaded?.plant.overflowTH).toBe(0);
    expect(loaded?.depotLevel).toBe(0);
    expect(loaded?.roverCapacityLevel).toBe(1);
    expect(loaded?.rovers).toHaveLength(1);
    expect(loaded?.marketAllocations).toEqual({ west: 0, east: 0 });
    expect(loaded?.assignedParcelByCompany).toEqual({});
    expect(loaded?.companyParcels).toEqual({});
    expect(loaded?.scanCars).toEqual([]);
  });

  it('migrates legacy 240s saved sessions to the 600s round duration while preserving completed rounds', () => {
    const storage = memoryStorage();
    const session = createRoundSession(88);

    const activeLegacy = {
      ...session,
      roundDurationSeconds: 240,
      plant: {
        ...session.plant,
        operatingState: 'running' as const,
        roundDurationSeconds: 240,
        roundTimeRemainingSeconds: 200,
      },
      plantTelemetry: {
        ...session.plantTelemetry,
        roundTimeRemainingSeconds: 200,
      },
    };
    storage.setItem(ROUND_SESSION_KEY, JSON.stringify(activeLegacy));
    const migratedActive = loadSession(storage);
    expect(migratedActive?.roundDurationSeconds).toBe(600);
    expect(migratedActive?.plant.roundDurationSeconds).toBe(600);
    expect(migratedActive?.plant.roundTimeRemainingSeconds).toBe(560);
    expect(migratedActive?.plantTelemetry.roundTimeRemainingSeconds).toBe(560);

    const completedLegacy = {
      ...session,
      roundDurationSeconds: 240,
      plant: {
        ...session.plant,
        operatingState: 'completed' as const,
        roundDurationSeconds: 240,
        roundTimeRemainingSeconds: 0,
      },
      plantTelemetry: {
        ...session.plantTelemetry,
        roundTimeRemainingSeconds: 0,
      },
    };
    storage.setItem(ROUND_SESSION_KEY, JSON.stringify(completedLegacy));
    const migratedCompleted = loadSession(storage);
    expect(migratedCompleted?.roundDurationSeconds).toBe(600);
    expect(migratedCompleted?.plant.roundDurationSeconds).toBe(600);
    expect(migratedCompleted?.plant.operatingState).toBe('completed');
    expect(migratedCompleted?.plant.roundTimeRemainingSeconds).toBe(0);
  });

  it('normalizes loaded rovers from older sessions to current tier capacities and clamps cargoTH', () => {
    const storage = memoryStorage();
    const session = createRoundSession(101);
    const legacySession = {
      ...session,
      roverCapacityLevel: 1,
      plant: {
        ...session.plant,
        roverCapacityLevel: 1,
        rovers: [
          {
            ...session.plant.rovers[0],
            capacityTH: 80,
            speedUnitsPerSec: 12,
            cargoTH: 65,
          },
        ],
      },
    };
    storage.setItem(ROUND_SESSION_KEY, JSON.stringify(legacySession));
    const loadedLv1 = loadSession(storage);
    expect(loadedLv1?.plant.rovers[0].capacityTH).toBe(24);
    expect(loadedLv1?.plant.rovers[0].speedUnitsPerSec).toBe(16);
    expect(loadedLv1?.plant.rovers[0].cargoTH).toBe(24);
    expect(loadedLv1?.rovers?.[0].capacityTH).toBe(24);
    expect(loadedLv1?.rovers?.[0].cargoTH).toBe(24);

    const legacyLv2 = {
      ...session,
      roverCapacityLevel: 2,
      plant: {
        ...session.plant,
        roverCapacityLevel: 2,
        rovers: [
          {
            ...session.plant.rovers[0],
            capacityTH: 130,
            speedUnitsPerSec: 18,
            cargoTH: 15,
          },
        ],
      },
    };
    storage.setItem(ROUND_SESSION_KEY, JSON.stringify(legacyLv2));
    const loadedLv2 = loadSession(storage);
    expect(loadedLv2?.plant.rovers[0].capacityTH).toBe(39);
    expect(loadedLv2?.plant.rovers[0].speedUnitsPerSec).toBe(21);
    expect(loadedLv2?.plant.rovers[0].cargoTH).toBe(15);
  });

  it('persists autoFollowBestMarket and per-side marketSeed across save/load roundtrips', () => {
    const storage = memoryStorage();
    let session = createRoundSession(123);
    expect(session.plant.autoFollowBestMarket).toBe(false);
    expect(typeof session.plant.markets.west.marketSeed).toBe('number');
    expect(typeof session.plant.markets.east.marketSeed).toBe('number');

    session = setDispatchPolicy(session, 'auto');
    expect(session.plant.autoFollowBestMarket).toBe(true);
    const westSeed = session.plant.markets.west.marketSeed;
    const eastSeed = session.plant.markets.east.marketSeed;

    saveSession(session, storage);
    const loaded = loadSession(storage);

    expect(loaded?.plant.autoFollowBestMarket).toBe(true);
    expect(loaded?.plant.markets.west.marketSeed).toBe(westSeed);
    expect(loaded?.plant.markets.east.marketSeed).toBe(eastSeed);
    expect(loaded?.markets?.west.marketSeed).toBe(westSeed);
    expect(loaded?.markets?.east.marketSeed).toBe(eastSeed);
  });
});
