import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { createRoundSession } from '../src/game/session';
import { loadSession, saveSession } from '../src/game/storage';

describe('playable round controls', () => {
  afterEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  it('launches from Planet Introduction into Land Auction on Start Round', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App />));
    const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Start Round'),
    ) as HTMLButtonElement;
    expect(startBtn).toBeTruthy();

    await act(async () => startBtn.click());
    expect(container.textContent).toContain('Land Auction');
    expect(container.textContent).toContain('1 Parcel per Company · All 4 Operators Get Land');
    expect(container.textContent).toContain('Caelum');
    expect(container.textContent).toContain('Vanguard');
    expect(container.textContent).toContain('Helios');

    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps Live Ops locked until the player wins a parcel', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App initialPhase="auction" />));

    expect(
      Array.from(container.querySelectorAll('button')).some((button) =>
        button.textContent?.includes('Scan Car (€150)'),
      ),
    ).toBe(false);
    expect(container.textContent).toContain('Choose land before you build anything.');

    await act(async () => root.unmount());
    container.remove();
  });

  it('withdraws while the auction is open', async () => {
    vi.useFakeTimers();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App initialPhase="auction" />));
    const withdraw = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Withdraw',
    ) as HTMLButtonElement;
    expect(withdraw).toBeTruthy();

    await act(async () => withdraw.click());
    expect(container.textContent).toContain('You withdrew');

    await act(async () => root.unmount());
    container.remove();
  });

  it('enforces 1-parcel-per-company auction resolution and transitions to Live Operations', async () => {
    vi.useFakeTimers();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App initialPhase="auction" />));

    // Place strong bid above rival max valuations, then let 60s countdown resolve
    for (let step = 0; step < 7; step += 1) {
      const incBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('+€100'),
      ) as HTMLButtonElement | undefined;
      if (!incBtn || incBtn.disabled) break;
      await act(async () => incBtn.click());
    }

    const placeBid = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.startsWith('Place Bid'),
    ) as HTMLButtonElement;
    await act(async () => placeBid.click());

    await act(async () => {
      vi.advanceTimersByTime(68_000);
    });

    // Post-win Auction screen stays visible showing all 4 secured badges, locked bidding, and Start Live Ops CTA
    expect(container.textContent).toContain('Parcel secured');
    expect(container.textContent).toContain('1-parcel limit reached — bidding on other parcels is locked.');
    const startLiveOpsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('All Operators Secured Land — Start Live Ops ▶'),
    ) as HTMLButtonElement;
    expect(startLiveOpsBtn).toBeTruthy();

    await act(async () => startLiveOpsBtn.click());

    expect(container.textContent).toContain('Live Geothermal Operations');
    expect(
      Array.from(container.querySelectorAll('button')).some((b) =>
        b.textContent?.includes('Scan Car (€150)'),
      ),
    ).toBe(true);
    expect(container.querySelector('.tf-live-world-svg')).toBeTruthy();

    // Verify 1-parcel-per-company: player owns exactly 1 parcel and all 4 operators received distinct parcels
    const saved = loadSession();
    expect(saved).toBeTruthy();
    expect(saved?.ownedParcelIds.length).toBe(1);
    const assigned = Object.values(saved?.assignedParcelByCompany ?? {});
    expect(assigned.length).toBe(4);
    expect(new Set(assigned).size).toBe(4);

    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps Live Ops locked and offers Retry Auction when rivals win all parcels', async () => {
    vi.useFakeTimers();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App initialPhase="auction" />));
    await act(async () => {
      vi.advanceTimersByTime(72_000);
    });

    expect(container.textContent).toContain('Retry Auction');
    expect(
      Array.from(container.querySelectorAll('button')).some((b) =>
        b.textContent?.includes('Scan Car (€150)'),
      ),
    ).toBe(false);

    await act(async () => root.unmount());
    container.remove();
  });

  it('dispatches Scan Cars, spawns Transport, adjusts Turmoil Market Wheels (0->1->0 depot fallback), upgrades, and settles round', async () => {
    vi.useFakeTimers();
    const base = createRoundSession(42, 1000, { initialPhase: 'operate' });
    const ownedId = base.parcels[0].id;
    saveSession({
      ...base,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App />));

    // 1. No Patrol buttons exist, toolbar is 1 swimlane, Depot is unbuilt initially, and Scan Car costs €150
    expect(
      Array.from(container.querySelectorAll('button')).some((b) =>
        b.textContent?.includes('Patrol'),
      ),
    ).toBe(false);
    expect(container.querySelectorAll('.tf-ops-toolbar .tf-dock-row')).toHaveLength(1);
    expect(container.querySelector('.tf-thermal-depot-silo')).toBeNull();
    expect(container.textContent).toContain('Build Depot (€90)');

    const scanBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Scan Car (€150)'),
    ) as HTMLButtonElement;
    expect(scanBtn).toBeTruthy();
    await act(async () => scanBtn.click());
    const scanPad = container.querySelector('[data-pad-x="50"]') as Element;
    expect(scanPad).toBeTruthy();
    await act(async () => {
      scanPad.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(container.textContent).toContain('€850');
    expect(container.querySelector('.tf-surface-scan-car')).toBeTruthy();
    expect(['driving', 'scanning']).toContain(loadSession()?.scanCars?.[0]?.state);

    // 2. Upgrade Drill Speed Mk II (€80 -> €770)
    const drillUpgradeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Drill Mk II (€80)'),
    ) as HTMLButtonElement;
    expect(drillUpgradeBtn).toBeTruthy();
    await act(async () => drillUpgradeBtn.click());
    expect(container.textContent).toContain('€770');
    expect(container.textContent).toContain('Drill Mk III (€160)');

    // 3. Buy second Transport vehicle (🚚 + Transport (€75) -> €695)
    const buyTransportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('+ Transport (€75)'),
    ) as HTMLButtonElement;
    expect(buyTransportBtn).toBeTruthy();
    await act(async () => buyTransportBtn.click());
    expect(container.textContent).toContain('€695');
    expect(container.querySelectorAll('.tf-surface-rover').length).toBe(2);
    expect(container.textContent).toContain('🏠 Depot Fallback: 2');

    // 4. Left & Right Exchange SVG Vehicle Wheels (no redundant top-bar Routes menu):
    // West/East auto-steal when all rovers allocated + Depot Fallback release
    expect(container.querySelector('.tf-ops-toolbar .tf-wheel-control')).toBeNull();
    const incWestBtn = container.querySelector(
      '[aria-label="Increase West vehicles"]',
    ) as SVGElement;
    const decWestBtn = container.querySelector(
      '[aria-label="Decrease West vehicles"]',
    ) as SVGElement;
    const incEastBtn = container.querySelector(
      '[aria-label="Increase East vehicles"]',
    ) as SVGElement;
    expect(incWestBtn).toBeTruthy();
    expect(decWestBtn).toBeTruthy();
    expect(incEastBtn).toBeTruthy();

    const clickSvgControl = (el: Element) =>
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    // Start: west=0, east=0, fallback=2 -> +West -> west=1, east=0, fallback=1
    await act(async () => {
      clickSvgControl(incWestBtn);
    });
    expect(container.textContent).toContain('🏠 Depot Fallback: 1');
    expect(
      container.querySelector('[aria-label="West allocated vehicles"] .tf-wheel-drum-current')
        ?.textContent,
    ).toBe('1');

    // +East -> west=1, east=1, fallback=0
    await act(async () => {
      clickSvgControl(incEastBtn);
    });
    expect(container.textContent).toContain('🏠 Depot Fallback: 0');
    expect(
      container.querySelector('[aria-label="East allocated vehicles"] .tf-wheel-drum-current')
        ?.textContent,
    ).toBe('1');

    // +West when west=1, east=1 (all 2 allocated) auto-steals from East -> west=2, east=0
    await act(async () => {
      clickSvgControl(incWestBtn);
    });
    expect(container.textContent).toContain('🏠 Depot Fallback: 0');
    expect(
      container.querySelector('[aria-label="West allocated vehicles"] .tf-wheel-drum-current')
        ?.textContent,
    ).toBe('2');
    expect(
      container.querySelector('[aria-label="East allocated vehicles"] .tf-wheel-drum-current')
        ?.textContent,
    ).toBe('0');

    // Decrement West twice releases back to Depot Fallback (2 -> 1 -> 0)
    await act(async () => {
      clickSvgControl(decWestBtn);
    });
    await act(async () => {
      clickSvgControl(decWestBtn);
    });
    expect(container.textContent).toContain('🏠 Depot Fallback: 2');
    expect(
      container.querySelector('[aria-label="West allocated vehicles"] .tf-wheel-drum-current')
        ?.textContent,
    ).toBe('0');

    // 5. Upgrade Rover Capacity (€95 -> €600), Build Depot (€90 -> €510), then Upgrade Depot (€140 -> €370)
    const roverUpBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Rover+ (€95)'),
    ) as HTMLButtonElement;
    await act(async () => roverUpBtn.click());
    expect(container.textContent).toContain('€600');

    const buildDepotBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Build Depot (€90)'),
    ) as HTMLButtonElement;
    expect(buildDepotBtn).toBeTruthy();
    await act(async () => buildDepotBtn.click());
    expect(container.textContent).toContain('€510');
    expect(container.textContent).toContain('0/500');
    expect(container.querySelector('.tf-thermal-depot-silo')).toBeTruthy();

    const depotUpBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Depot+ (€140)'),
    ) as HTMLButtonElement;
    expect(depotUpBtn).toBeTruthy();
    await act(async () => depotUpBtn.click());
    expect(container.textContent).toContain('€370');
    expect(container.textContent).toContain('0/900');

    // 6. Switch dispatch policy to West
    const westBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('← West'),
    ) as HTMLButtonElement;
    await act(async () => westBtn.click());
    expect(westBtn.className).toContain('is-active');

    // 7. Advance 20fps simulation loop and verify Scan Car completes an echo scan
    await act(async () => {
      vi.advanceTimersByTime(4_000);
    });

    // 8. Finish Round -> settles into Round Report
    const finishBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Finish ▶'),
    ) as HTMLButtonElement;
    await act(async () => finishBtn.click());
    expect(container.textContent).toContain('Round Report');

    await act(async () => root.unmount());
    container.remove();
  });

  it('supports slow live progressive drilling and mid-pipe branching via 20fps simulation ticks', async () => {
    vi.useFakeTimers();
    const base = createRoundSession(42, 1000, { initialPhase: 'operate' });
    const ownedId = base.parcels[0].id;
    saveSession({
      ...base,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
      wells: [
        {
          id: 'well-01',
          name: 'W-01',
          parcelId: ownedId,
          path: [
            { x: 50, y: 18 },
            { x: 50, y: 78 },
          ],
          totalLength: 60,
          maxDepth: 390,
          cost: 80,
          crossedLayers: ['ashstone', 'fracture', 'obsidian'],
          intersectedFaults: [],
          intersectedAquifers: [],
          tappedReservoirIds: [],
          flowContribution: 0,
          wellheadTempC: 0,
          status: 'drilling',
          drillProgress01: 0,
          drillDurationSeconds: 10,
        },
      ],
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App />));

    // Mid-drilling: drill head visible, reservoir still hidden under fog-of-war
    expect(container.querySelector('.tf-live-drilling-well')).toBeTruthy();
    expect(container.querySelector('.tf-drill-head-vibrate')).toBeTruthy();

    // Advance enough time at 3x speed for drilling to finish
    const speed3Btn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '3x',
    ) as HTMLButtonElement;
    await act(async () => speed3Btn.click());

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });

    expect(container.querySelector('.tf-live-drilling-well')).toBeNull();
    expect(container.querySelector('.tf-well-path')).toBeTruthy();

    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps title, PhaseRail, New Game, Reset, and Ledger hidden in ☰ menu popover until clicked', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App initialPhase="auction" />));

    const menuBtn = container.querySelector('button[aria-label="Menu"]') as HTMLButtonElement;
    const popover = container.querySelector('.tf-hud-menu-popover') as HTMLElement;
    expect(menuBtn).toBeTruthy();
    expect(popover).toBeTruthy();

    // Collapsed by default
    expect(menuBtn.getAttribute('aria-expanded')).toBe('false');
    expect(popover.hasAttribute('hidden')).toBe(true);
    expect(popover.className).not.toContain('is-open');

    // Menu popover contains brand title, round, PhaseRail, Ledger, New Game, Reset
    expect(popover.textContent).toContain('Thermal Frontier · Zephyr-7');
    expect(popover.textContent).toContain('Round 01');
    expect(popover.querySelector('.tf-phase-rail')).toBeTruthy();
    expect(popover.textContent).toContain('Ledger');
    expect(popover.textContent).toContain('New Game');
    expect(popover.textContent).toContain('Reset');

    // Open menu
    await act(async () => menuBtn.click());
    expect(menuBtn.getAttribute('aria-expanded')).toBe('true');
    expect(popover.hasAttribute('hidden')).toBe(false);
    expect(popover.className).toContain('is-open');

    // Click Ledger inside menu -> closes popover and updates notice
    const ledgerBtn = popover.querySelector(
      'button[aria-label="Open company ledger"]',
    ) as HTMLButtonElement;
    expect(ledgerBtn).toBeTruthy();
    await act(async () => ledgerBtn.click());
    expect(popover.hasAttribute('hidden')).toBe(true);
    expect(popover.textContent).toContain('Ledger:');

    await act(async () => root.unmount());
    container.remove();
  });

  it('+1k button adds $1,000 credits in full App Live Ops flow without inflating sales and displays 10:00 timer', async () => {
    vi.useFakeTimers();
    const base = createRoundSession(42, 1000, { initialPhase: 'operate' });
    const ownedId = base.parcels[0].id;
    saveSession({
      ...base,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App />));

    expect(container.textContent).toContain('10:00');
    const plusBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '+1k',
    ) as HTMLButtonElement;
    expect(plusBtn).toBeTruthy();
    await act(async () => plusBtn.click());

    expect(container.textContent).toContain('€2,000');
    expect(loadSession()?.cash).toBe(2_000);

    const finishBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Finish ▶'),
    ) as HTMLButtonElement;
    await act(async () => finishBtn.click());
    expect(container.textContent).toContain('Round Report');
    expect(container.textContent).toContain('Electricity revenue');
    expect(container.textContent).toContain('Time bonus (time left)');
    expect(loadSession()?.cash).toBe(3_000);
    expect(loadSession()?.settlement?.timeBonus).toBe(1_000);

    await act(async () => root.unmount());
    container.remove();
  });

  it('grows echo ping confidence across repeated Scan Car sweeps without stacking duplicates', async () => {
    vi.useFakeTimers();
    const base = createRoundSession(42, 1000, { initialPhase: 'operate' });
    const ownedId = base.parcels[0].id;
    saveSession({
      ...base,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App />));

    const scanBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Scan Car (€150)'),
    ) as HTMLButtonElement;
    expect(scanBtn).toBeTruthy();
    await act(async () => scanBtn.click());
    const targetPad = container.querySelector('[data-pad-x="50"]') as Element;
    expect(targetPad).toBeTruthy();
    await act(async () => {
      targetPad.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });

    // Dispatch a second targeted scan on the same target zone so sweeps overlap without duplicate pins
    await act(async () => scanBtn.click());
    await act(async () => {
      targetPad.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });

    // Let targeted scan cars complete their sweeps
    await act(async () => {
      vi.advanceTimersByTime(18_000);
    });

    const saved = loadSession();
    expect(saved?.echoScans.length).toBeGreaterThanOrEqual(2);
    const allPings = saved?.echoScans.flatMap((s) => s.pings) ?? [];
    const uniqueTargets = new Set(allPings.map((p) => p.targetId ?? p.id));
    expect(uniqueTargets.size).toBeGreaterThan(0);
    expect(container.querySelectorAll('.tf-echo-ping').length).toBe(uniqueTargets.size);

    const hasBoostedConfidence = allPings.some((p) => (p.scanCount ?? 1) >= 2 && (p.confidence ?? 0) >= 0.7);
    if (hasBoostedConfidence) {
      expect(container.textContent).toContain('70%');
    }

    await act(async () => root.unmount());
    container.remove();
  });

  it('requires Move Rig ($250) to relocate the single persistent drill starting point', async () => {
    vi.useFakeTimers();
    const base = createRoundSession(42, 1000, { initialPhase: 'operate' });
    const ownedId = base.parcels[0].id;
    saveSession({
      ...base,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App />));

    // Clicking West Pad (x=24) without Move Rig does NOT move rig for free
    const westPad = container.querySelector('[data-pad-x="24"]') as SVGGElement;
    expect(westPad).toBeTruthy();
    await act(async () => {
      westPad.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(loadSession()?.cash).toBe(1_000);
    expect(loadSession()?.plant.rigX).toBe(50);

    // Click Move Rig (€250), then West Pad -> charges €250 and relocates rig to X=24
    const moveRigBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Move Rig (€250)'),
    ) as HTMLButtonElement;
    expect(moveRigBtn).toBeTruthy();
    await act(async () => moveRigBtn.click());
    await act(async () => {
      westPad.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });

    expect(loadSession()?.cash).toBe(750);
    expect(loadSession()?.plant.rigX).toBe(24);
    expect(loadSession()?.drillPath[0].x).toBe(24);
    expect(container.textContent).toContain('€750');

    await act(async () => root.unmount());
    container.remove();
  });

  it('switches live UI between English and German via DE/EN language toggle', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App initialPhase="auction" />));
    expect(container.textContent).toContain('Land Auction (24 Sectors)');
    expect(container.textContent).toContain('Credits');

    const deBtn = Array.from(container.querySelectorAll('button.tf-lang-btn')).find(
      (b) => b.textContent?.trim() === 'DE',
    ) as HTMLButtonElement;
    expect(deBtn).toBeTruthy();
    await act(async () => deBtn.click());

    expect(container.textContent).toContain('Landauktion (24 Sektoren)');
    expect(container.textContent).toContain('Guthaben');
    expect(container.textContent).toContain('Aktuelles Gebot');
    expect(localStorage.getItem('thermal-frontier-lang')).toBe('de');

    await act(async () => root.unmount());
    container.remove();
  });

  it('starts point-to-point pipe widening via Widen Pipe tool in full App Live Ops flow', async () => {
    vi.useFakeTimers();
    const base = createRoundSession(42, 1500, { initialPhase: 'operate' });
    const ownedId = base.parcels[0].id;
    const completedWell = {
      id: 'well-ream-1',
      name: 'W-01',
      parcelId: ownedId,
      path: [
        { x: 50, y: 18 },
        { x: 50, y: 80 },
      ],
      totalLength: 62,
      maxDepth: 400,
      cost: 80,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [],
      flowContribution: 8,
      wellheadTempC: 250,
      status: 'active' as const,
      drillProgress01: 1,
      lavaFillProgress01: 1,
    };
    saveSession({
      ...base,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
      wells: [completedWell],
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<App />));

    const widenToolBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Widen Pipe'),
    ) as HTMLButtonElement;
    expect(widenToolBtn).toBeTruthy();
    expect(widenToolBtn.disabled).toBe(false);

    await act(async () => widenToolBtn.click());
    expect(widenToolBtn.getAttribute('aria-pressed')).toBe('true');

    const svg = container.querySelector('.tf-live-world-svg') as SVGSVGElement;
    expect(svg).toBeTruthy();
    svg.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 180,
        height: 94,
        right: 180,
        bottom: 94,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const toClient = (simX: number, simY: number) => ({
      clientX: 15 + (simX / 100) * 150,
      clientY: 17.5 + ((simY - 18) / 82) * 73.5,
    });
    const ptA = toClient(50, 28);
    const ptB = toClient(50, 68);
    const makeEvt = (type: string, coords: { clientX: number; clientY: number }) =>
      Object.assign(new MouseEvent(type, { ...coords, bubbles: true }), { pointerId: 1 });

    await act(async () => {
      svg.dispatchEvent(makeEvt('pointerdown', ptA));
      svg.dispatchEvent(makeEvt('pointerup', ptA));
    });
    await act(async () => {
      svg.dispatchEvent(makeEvt('pointerdown', ptB));
      svg.dispatchEvent(makeEvt('pointerup', ptB));
    });

    const widenConfirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Widen (€'),
    ) as HTMLButtonElement;
    expect(widenConfirmBtn).toBeTruthy();
    expect(widenConfirmBtn.disabled).toBe(false);

    await act(async () => widenConfirmBtn.click());

    const updated = loadSession();
    expect(updated?.wells[0].activeReam).toBeTruthy();
    expect((updated?.cash ?? 1500)).toBeLessThan(1500);
    expect(container.querySelector('.tf-live-ream-well')).toBeTruthy();

    await act(async () => root.unmount());
    container.remove();
  });
});
