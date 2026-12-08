import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { LandAuctionScreen } from '../src/components/LandAuctionScreen';
import {
  LiveOperationScreen,
  simXToWorldX,
  simYToWorldY,
} from '../src/components/LiveOperationScreen';
import { PlanetSelectScreen } from '../src/components/PlanetSelectScreen';
import { RoundReportScreen } from '../src/components/RoundReportScreen';
import { StationHubScreen } from '../src/components/StationHubScreen';
import { createAuctionSet } from '../src/simulation/auction';
import { generateCaldera7Parcels } from '../src/simulation/generation';
import { createInitialPlantChainState } from '../src/simulation/update';

describe('4-Step UI & Screen Experience Specifications', () => {
  it('Step 1: Planet Select renders brand lockup, 2D Zephyr-7 art, sector buttons, specs, and Start Round', () => {
    const markup = renderToStaticMarkup(
      <PlanetSelectScreen
        campaignRound={1}
        playerCash={1000}
        hasSavedGame={true}
        onStartRound={() => undefined}
        onNewGame={() => undefined}
        onContinue={() => undefined}
        onResetGame={() => undefined}
      />,
    );

    expect(markup).toContain('THERM');
    expect(markup).toContain('FRONTIER');
    expect(markup).toContain('Dig. Harness. Prosper.');

    expect(markup).toContain('Zephyr-7');
    expect(markup).toContain('tf-planet-svg');
    expect(markup).toContain('tf-volcano-feature');

    expect(markup).toContain('Thermal Energy:');
    expect(markup).toContain('High');
    expect(markup).toContain('Resources:');
    expect(markup).toContain('Rich');
    expect(markup).toContain('Terrain:');
    expect(markup).toContain('Varied');

    expect(markup).toContain('Start Round ▶');
    expect(markup).toContain('Continue');
    expect(markup).toContain('New Game');
    expect(markup).toContain('Reset');
    expect(markup).toContain('tf-pagination-dots');

    expect(markup).toContain('Frost-3');
    expect(markup).toContain('Magma-9');
    expect(markup).toContain('Terra-Nova');
    expect(markup).toContain('Basalt-Prime');
  });

  it('Step 2: Land Auction renders 2x3 grid of 6 isometric parcel cards, 4 operators, 1-parcel rule, and Start Live Ops CTA', () => {
    const dummyParcels = [
      { id: 'p-1', name: 'Ignis Caldera', region: 'Zephyr-7', terrain: 'Volcanic vents', clue: 'clue', temperature: '140°C', depth: '3 fissures', potential: 'High', marketDistance: '12km', currentBid: 420, nextBid: 460, bidder: 'Rival', timeLeft: '42s', trend: 'rising' as const },
      { id: 'p-2', name: 'Glacial Rift', region: 'Zephyr-7', terrain: 'Ice permafrost', clue: 'clue', temperature: '20°C', depth: '2 fissures', potential: 'Medium', marketDistance: '8km', currentBid: 300, nextBid: 330, bidder: 'Rival', timeLeft: '42s', trend: 'steady' as const },
      { id: 'p-3', name: 'Sylvan Canopy', region: 'Zephyr-7', terrain: 'Forest bedrock', clue: 'clue', temperature: '55°C', depth: '2 fissures', potential: 'High', marketDistance: '15km', currentBid: 250, nextBid: 280, bidder: 'Rival', timeLeft: '42s', trend: 'steady' as const },
      { id: 'p-4', name: 'Prismatic Quartz', region: 'Zephyr-7', terrain: 'Crystal shards', clue: 'clue', temperature: '90°C', depth: '3 fissures', potential: 'High', marketDistance: '10km', currentBid: 380, nextBid: 410, bidder: 'Rival', timeLeft: '42s', trend: 'watched' as const },
      { id: 'p-5', name: 'Dune Basin', region: 'Zephyr-7', terrain: 'Desert sandstone', clue: 'clue', temperature: '110°C', depth: '2 fissures', potential: 'Medium', marketDistance: '20km', currentBid: 340, nextBid: 370, bidder: 'Rival', timeLeft: '42s', trend: 'steady' as const },
      { id: 'p-6', name: 'Obsidian Monolith', region: 'Zephyr-7', terrain: 'Basalt fissures', clue: 'clue', temperature: '150°C', depth: '4 fissures', potential: 'High', marketDistance: '18km', currentBid: 450, nextBid: 490, bidder: 'Rival', timeLeft: '42s', trend: 'rising' as const },
    ];

    const markup = renderToStaticMarkup(
      <LandAuctionScreen
        parcels={dummyParcels}
        budget={1200}
        selectedParcelId="p-1"
        currentBid={420}
        timeRemainingSeconds={42}
        isOpen={true}
        auctionEnded={false}
        playerWon={true}
        onSelectParcel={() => undefined}
        onBid={() => undefined}
        onWithdraw={() => undefined}
        onProceedToOperations={() => undefined}
      />,
    );

    expect(markup).toContain('tf-parcels-grid-2x3');
    expect(markup).toContain('#1');
    expect(markup).toContain('#6');
    expect(markup).toContain('tf-art-volcanic');
    expect(markup).toContain('tf-art-ice');
    expect(markup).toContain('tf-art-forest');
    expect(markup).toContain('tf-art-crystal');
    expect(markup).toContain('tf-art-desert');
    expect(markup).toContain('tf-art-basalt');

    expect(markup).toContain('1 Parcel per Company · All 4 Operators Get Land');
    expect(markup).toContain('You');
    expect(markup).toContain('Caelum');
    expect(markup).toContain('Vanguard');
    expect(markup).toContain('Helios');
    expect(markup).toContain('Current Bid');
    expect(markup).toContain('Your Bid');
    expect(markup).toContain('Place Bid');
    expect(markup).toContain('All Operators Secured Land — Start Live Ops ▶');
    expect(markup).toContain('Highest Bidder Gets the Parcel!');

    // Verify 1-parcel-per-company secured badges & disabled bidding on other open parcels
    const simParcels = generateCaldera7Parcels(42);
    const auctions = createAuctionSet(simParcels, { playerCash: 1000, seed: 42 });
    auctions[simParcels[0].id] = {
      ...auctions[simParcels[0].id],
      status: 'ended',
      winnerId: 'player',
      finalPrice: 200,
    };
    auctions[simParcels[1].id] = {
      ...auctions[simParcels[1].id],
      status: 'ended',
      winnerId: 'rival-1',
      finalPrice: 180,
    };
    const lockedMarkup = renderToStaticMarkup(
      <LandAuctionScreen
        parcels={simParcels.map((p, idx) => ({
          id: p.id,
          name: p.name ?? `Parcel ${idx + 1}`,
          region: 'Zephyr-7',
          terrain: 'Basalt',
          clue: '100°C',
          temperature: '100°C',
          depth: '2 fissures',
          potential: 'High',
          marketDistance: '10 km',
          currentBid: auctions[p.id].currentBid,
          nextBid: auctions[p.id].nextMinimumBid,
          bidder: 'None',
          timeLeft: '40s',
          trend: 'steady' as const,
        }))}
        auctions={auctions}
        budget={800}
        selectedParcelId={simParcels[2].id}
        playerWon={true}
        onSelectParcel={() => undefined}
        onBid={() => undefined}
        onWithdraw={() => undefined}
        onProceedToOperations={() => undefined}
      />,
    );
    expect(lockedMarkup).toContain('#1 Won');
    expect(lockedMarkup).toContain('#2 Won');
    expect(lockedMarkup).toContain('1-parcel limit reached — bidding on other parcels is locked.');
  });

  it('Step 3: LiveOperationScreen renders widescreen 180x94 world, clear drill-head sign, exit vat, Turmoil wheels, and bottom-to-top lava fill', () => {
    const basePlant = createInitialPlantChainState({ depotLevel: 1 });
    basePlant.storageTankTH = 180;
    basePlant.wellheadBufferTH = 42;
    basePlant.scanCars = [
      {
        id: 'scan-car-1',
        x: 34,
        targetX: 34,
        state: 'scanning',
        patrolDir: 1,
        scanCooldownSec: 6,
        pulseProgress: 0.45,
        totalScansDone: 1,
      },
    ];
    basePlant.rovers = [
      {
        ...basePlant.rovers[0],
        x: 72,
        targetSide: 'east',
        state: 'outbound',
        cargoTH: 40,
      },
    ];

    const markup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={965}
        plant={basePlant}
        wells={[
          {
            id: 'well-01',
            name: 'W-01',
            parcelId: 'p-1',
            path: [
              { x: 50, y: 18 },
              { x: 50, y: 55 },
              { x: 64, y: 78 },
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
            drillProgress01: 0.5,
            drillDurationSeconds: 10,
          },
        ]}
        echoScans={[
          {
            id: 'echo-1',
            parcelId: 'p-1',
            scanX: 34,
            radiusX: 28,
            cost: 35,
            timestamp: 1,
            pings: [
              {
                id: 'ping-1',
                kind: 'thermal',
                approxX: 38,
                approxY: 74,
                radius: 10,
                strength: 0.85,
                tempBand: '240–300°C',
                label: 'Thermal Anomaly Echo',
              },
            ],
          },
        ]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );

    // Unified 2D Widescreen World SVG elements
    expect(markup).toContain('viewBox="0 0 180 94"');
    expect(markup).toContain('tf-live-world-svg');
    expect(markup).toContain('WEST');
    expect(markup).toContain('EAST');
    expect(markup).toContain('180/500');
    expect(markup).toContain('tf-wellhead-buffer-vat');
    expect(markup).toContain('EXIT VAT');
    expect(markup).toContain('42/120');
    expect(markup).toContain('0m');
    expect(markup).toContain('250m');
    expect(markup).toContain('500m');
    expect(markup).toContain('tf-surface-rig');
    expect(markup).toContain('tf-surface-scan-car');
    expect(markup).toContain('tf-surface-rover');
    expect(markup).toContain('tf-echo-ping--thermal');
    expect(markup).toContain('~240–300°C');

    // Live animated drill head, sign clearance (>= 13 horizontally & <= -4 vertically), and fog-of-war
    expect(markup).toContain('tf-live-drilling-well');
    expect(markup).toContain('tf-drill-head');
    expect(markup).toContain('tf-drill-head-vibrate');
    expect(markup).toContain('tf-drill-head-sign');
    expect(markup).not.toContain('tf-magma-chamber');

    const headMatch = markup.match(/class="tf-drill-head" transform="translate\(([^,]+),\s*([^)]+)\)/);
    const signMatch = markup.match(/class="tf-drill-head-sign" transform="translate\(([^,]+),\s*([^)]+)\)/);
    expect(headMatch).toBeTruthy();
    expect(signMatch).toBeTruthy();
    if (headMatch && signMatch) {
      const hx = parseFloat(headMatch[1]);
      const hy = parseFloat(headMatch[2]);
      const sx = parseFloat(signMatch[1]);
      const sy = parseFloat(signMatch[2]);
      expect(Math.abs(sx - hx)).toBeGreaterThanOrEqual(13);
      expect(sy - hy).toBeLessThanOrEqual(-4);
    }

    // Turmoil-style left/right Exchange Vehicle Allocation Wheels (redundant top-bar Routes menu removed)
    expect(markup).toContain('Scan Car (€150) [1]');
    expect(markup).not.toContain('Stop Patrol');
    expect(markup).not.toContain('Patrol (€');
    expect(markup).toContain('tf-ops-swimlane');
    expect(markup).toContain('scale(1.18)');
    expect(markup).toContain('Move Rig (€250)');
    expect(markup).toContain('🚚 + Transport (€75)');
    expect(markup).toContain('Snap');
    expect(markup).toContain('Undo');
    expect(markup).toContain('Clear');
    expect(markup).toContain('Drill (€0)');
    expect(markup).toContain('⚡ Drill Mk II (€80)');
    expect(markup).not.toContain('tf-wheel-control--west');
    expect(markup).not.toContain('tf-wheel-control--east');
    expect(markup).toContain('tf-svg-wheel--west');
    expect(markup).toContain('tf-svg-wheel--east');
    expect(markup).toContain('Decrease West vehicles');
    expect(markup).toContain('Increase West vehicles');
    expect(markup).toContain('Decrease East vehicles');
    expect(markup).toContain('Increase East vehicles');
    expect(markup).toContain('🏠 Depot Fallback: 1');
    expect(markup).toContain('Auto');
    expect(markup).toContain('← West');
    expect(markup).toContain('East →');
    expect(markup).toContain('Hold');
    expect(markup).toContain('🚚 Rover+ (€95)');
    expect(markup).toContain('Pressurized cargo bay &amp; boosted drive (39 TH, 21 u/s)');
    expect(markup).toContain('🛢 Depot+ (€140)');
    expect(markup).toContain('+1k');
    expect(markup).toContain('10:00');
    expect(markup).toContain('tf-ops-toolbar');
    expect(markup).toContain('Finish ▶');

    // Bottom-to-top lava pipe fill on active parent + branch wells
    const lavaMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={800}
        plant={basePlant}
        wells={[
          {
            id: 'well-parent',
            name: 'W-01',
            parcelId: 'p-1',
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
            flowContribution: 0,
            wellheadTempC: 0,
            status: 'dry',
            drillProgress01: 1,
          },
          {
            id: 'well-branch',
            name: 'W-02',
            parcelId: 'p-1',
            parentWellId: 'well-parent',
            branchFromPoint: { x: 50, y: 50 },
            path: [
              { x: 50, y: 50 },
              { x: 65, y: 82 },
            ],
            totalLength: 35,
            maxDepth: 410,
            cost: 60,
            crossedLayers: ['obsidian'],
            intersectedFaults: [],
            intersectedAquifers: [],
            tappedReservoirIds: ['res-1'],
            flowContribution: 8,
            wellheadTempC: 260,
            status: 'active',
            drillProgress01: 1,
            lavaFillProgress01: 0.45,
          },
        ]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(lavaMarkup).toContain('tf-lava-column');
  });

  it('Step 4: Round Report renders real profit/loss without hiding negatives, depletion bars, and Continue', () => {
    const positiveMarkup = renderToStaticMarkup(
      <RoundReportScreen
        campaignRound={1}
        totalProfit={2480}
        profitPercentage={24}
        depletion={{
          thermalDepletionPercent: 68,
          thermalRemainingPercent: 32,
          mineralsDepletionPercent: 42,
          stableGroundDepletionPercent: 29,
          stableGroundRemainingPercent: 71,
        }}
        lines={[
          { label: 'Gross revenue', value: '€3,200', tone: 'positive' },
          { label: 'Total costs', value: '−€720', tone: 'negative' },
          { label: 'Net profit', value: '+€2,480', tone: 'positive' },
        ]}
        onContinue={() => undefined}
      />,
    );

    expect(positiveMarkup).toContain('Round Report');
    expect(positiveMarkup).toContain('Your performance this round');
    expect(positiveMarkup).toContain('Total Profit');
    expect(positiveMarkup).toContain('+€2,480');
    expect(positiveMarkup).toContain('+24%');
    expect(positiveMarkup).toContain('Resource Depletion');
    expect(positiveMarkup).toContain('Thermal Energy');
    expect(positiveMarkup).toContain('68%');
    expect(positiveMarkup).toContain('Minerals');
    expect(positiveMarkup).toContain('42%');
    expect(positiveMarkup).toContain('Stable Ground');
    expect(positiveMarkup).toContain('71%');
    expect(positiveMarkup).toContain('Continue ▶');

    const lossMarkup = renderToStaticMarkup(
      <RoundReportScreen
        campaignRound={2}
        totalProfit={-450}
        profitPercentage={-18}
        depletion={{
          thermalDepletionPercent: 10,
          thermalRemainingPercent: 90,
          mineralsDepletionPercent: 0,
          stableGroundDepletionPercent: 5,
          stableGroundRemainingPercent: 95,
        }}
        lines={[{ label: 'Net profit', value: '−€450', tone: 'negative' }]}
        onContinue={() => undefined}
      />,
    );

    expect(lossMarkup).toContain('−€450');
    expect(lossMarkup).toContain('-18%');
    expect(lossMarkup).toContain('is-negative');
  });

  it('App renders PlanetSelectScreen when initialPhase is planet', () => {
    const markup = renderToStaticMarkup(<App initialPhase="planet" />);

    expect(markup).toContain('THERM');
    expect(markup).toContain('FRONTIER');
    expect(markup).toContain('Dig. Harness. Prosper.');
    expect(markup).toContain('Zephyr-7');
  });

  it('LiveOperationScreen +1k button adds $1,000 credits locally and delegates via onAddTestCredits', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    // Standalone uncontrolled mode: starting with $10 leaves Scan Car disabled until +1k is clicked
    await act(async () =>
      root.render(
        <LiveOperationScreen
          cash={10}
          isPaused={false}
          speed={1}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      ),
    );

    expect(container.textContent).toContain('10:00');

    const plusBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '+1k',
    ) as HTMLButtonElement;
    const scanBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Scan Car (€150)'),
    ) as HTMLButtonElement;
    expect(plusBtn).toBeTruthy();
    expect(scanBtn.disabled).toBe(true);

    await act(async () => plusBtn.click());
    expect(scanBtn.disabled).toBe(false);
    expect(container.textContent).toContain('+€1,000 credits added');

    // Controlled mode with onAddTestCredits callback
    const spy = vi.fn();
    await act(async () =>
      root.render(
        <LiveOperationScreen
          cash={500}
          isPaused={false}
          speed={1}
          onAddTestCredits={spy}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      ),
    );

    const controlledPlusBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '+1k',
    ) as HTMLButtonElement;
    await act(async () => controlledPlusBtn.click());
    expect(spy).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
    container.remove();
  });

  it('LiveOperationScreen merges echo pings by targetId, shows confidence percentage, shrinks halo, and matches reservoir ellipse scale', () => {
    const parcel = generateCaldera7Parcels(42)[0];
    const targetRes = parcel.reservoirs[0];

    const lowConfMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        parcel={parcel}
        discoveredReservoirIds={[targetRes.id]}
        echoScans={[
          {
            id: 'scan-1',
            parcelId: parcel.id,
            scanX: 40,
            radiusX: 28,
            cost: 35,
            timestamp: 1,
            pings: [
              {
                id: 'ping-res-1',
                targetId: 'res-1',
                kind: 'thermal',
                approxX: 40,
                approxY: 70,
                radius: 12,
                strength: 0.7,
                scanCount: 1,
                confidence: 0.42,
                tempBand: '260–320°C',
              },
            ],
          },
        ]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );

    const mergedHighConfMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        parcel={parcel}
        echoScans={[
          {
            id: 'scan-1',
            parcelId: parcel.id,
            scanX: 40,
            radiusX: 28,
            cost: 35,
            timestamp: 1,
            pings: [
              {
                id: 'ping-res-1',
                targetId: 'res-1',
                kind: 'thermal',
                approxX: 43,
                approxY: 73,
                radius: 12,
                strength: 0.7,
                scanCount: 1,
                confidence: 0.42,
                tempBand: '260–320°C',
              },
            ],
          },
          {
            id: 'scan-2',
            parcelId: parcel.id,
            scanX: 41,
            radiusX: 28,
            cost: 35,
            timestamp: 2,
            pings: [
              {
                id: 'ping-res-2',
                targetId: 'res-1',
                kind: 'thermal',
                approxX: 41,
                approxY: 71,
                radius: 12,
                strength: 0.85,
                scanCount: 2,
                confidence: 0.7,
                tempBand: '260–320°C',
              },
              {
                id: 'ping-min-2',
                targetId: 'min-1',
                kind: 'mineral',
                approxX: 55,
                approxY: 50,
                radius: 9,
                strength: 0.8,
                scanCount: 2,
                confidence: 0.7,
              },
              {
                id: 'ping-fault-2',
                targetId: 'fault-1',
                kind: 'fault',
                approxX: 60,
                approxY: 45,
                radius: 8,
                strength: 0.75,
                scanCount: 2,
                confidence: 0.7,
              },
            ],
          },
        ]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );

    // Merged: only 1 thermal ping for res-1 (never stacked duplicates)
    expect(mergedHighConfMarkup.match(/tf-echo-ping--thermal/g)?.length).toBe(1);
    expect(mergedHighConfMarkup).toContain('~260–320°C · 70%');
    expect(mergedHighConfMarkup).toContain('◆ Mineral · 70%');
    expect(mergedHighConfMarkup).toContain('⚠ Fault · 70%');
    expect(mergedHighConfMarkup).not.toContain('· 42%');

    // Halo radius shrinks as confidence grows
    const lowR = parseFloat(
      lowConfMarkup.match(/class="tf-echo-ping tf-echo-ping--thermal"[^>]*><circle[^>]*r="([^"]+)"/)?.[1] ?? '0',
    );
    const highR = parseFloat(
      mergedHighConfMarkup.match(/class="tf-echo-ping tf-echo-ping--thermal"[^>]*><circle[^>]*r="([^"]+)"/)?.[1] ?? '0',
    );
    expect(lowR).toBeGreaterThan(highR);

    // Exact reservoir ellipse scaling: rx = r * (150 / 100), ry = r * 0.72 * (74 / 82)
    const expectedRx = targetRes.radius * 1.5;
    const expectedRy = targetRes.radius * 0.72 * (74 / 82);
    const ellipseMatch = lowConfMarkup.match(
      /class="tf-magma-chamber"[^>]*><ellipse[^>]*rx="([^"]+)" ry="([^"]+)"/,
    );
    expect(ellipseMatch).toBeTruthy();
    if (ellipseMatch) {
      expect(parseFloat(ellipseMatch[1])).toBeCloseTo(expectedRx, 4);
      expect(parseFloat(ellipseMatch[2])).toBeCloseTo(expectedRy, 4);
    }
  });

  it('LiveOperationScreen drops the molten lava fill level inside revealed reservoirs as remainingHeat drains', () => {
    const baseParcel = generateCaldera7Parcels(42)[0];
    const baseRes = baseParcel.reservoirs[0];

    const renderWithHeat = (remainingHeat: number) => {
      const parcel = {
        ...baseParcel,
        reservoirs: [
          { ...baseRes, initialHeat: 1_000, remainingHeat },
          ...baseParcel.reservoirs.slice(1),
        ],
      };
      return renderToStaticMarkup(
        <LiveOperationScreen
          cash={1000}
          parcel={parcel}
          discoveredReservoirIds={[baseRes.id]}
          isPaused={false}
          speed={1}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      );
    };

    const fullMarkup = renderWithHeat(1_000);
    const halfMarkup = renderWithHeat(500);
    const emptyMarkup = renderWithHeat(0);

    const fullRect = fullMarkup.match(/class="tf-magma-level-fill"[^>]*y="([^"]+)"[^>]*height="([^"]+)"/);
    const halfRect = halfMarkup.match(/class="tf-magma-level-fill"[^>]*y="([^"]+)"[^>]*height="([^"]+)"/);
    expect(fullRect).toBeTruthy();
    expect(halfRect).toBeTruthy();

    if (fullRect && halfRect) {
      const fullY = parseFloat(fullRect[1]);
      const fullH = parseFloat(fullRect[2]);
      const halfY = parseFloat(halfRect[1]);
      const halfH = parseFloat(halfRect[2]);
      expect(halfY).toBeGreaterThan(fullY);
      expect(halfH).toBeLessThan(fullH);
    }

    expect(fullMarkup).toContain('100%');
    expect(halfMarkup).toContain('50%');
    expect(halfMarkup).toContain('tf-magma-surface');
    expect(emptyMarkup).toContain('EMPTY');
    expect(emptyMarkup).toContain('0%');
    expect(emptyMarkup).not.toContain('tf-magma-level-fill');
  });

  it('LiveOperationScreen hides unbuilt depot until constructed, shows Scan Car cost, and renders the 10s lava flood clock & pool', () => {
    const noCarMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        plant={createInitialPlantChainState()}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(noCarMarkup).toContain('Scan Car (€150)');
    expect(noCarMarkup).not.toContain('Patrol (€');
    expect(noCarMarkup).not.toContain('Stop Patrol');
    expect(noCarMarkup).toContain('🛢 Build Depot (€90)');
    expect(noCarMarkup).not.toContain('tf-thermal-depot-silo');
    expect(noCarMarkup).not.toContain('tf-lava-flood-clock');

    const idleCarPlant = createInitialPlantChainState();
    idleCarPlant.scanCars = [
      {
        id: 'scan-1',
        x: 50,
        targetX: 50,
        state: 'idle',
        patrolDir: 1,
        scanCooldownSec: 0,
        pulseProgress: 0,
        totalScansDone: 1,
      },
    ];
    idleCarPlant.wellheadFloodTimerSec = 5.5;
    idleCarPlant.wellheadFloodMaxSec = 10;
    idleCarPlant.isLavaFlooding = false;

    const warningMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={0}
        plant={idleCarPlant}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(warningMarkup).toContain('Scan Car (€150)');
    expect(warningMarkup).not.toContain('Patrol (€');
    expect(warningMarkup).not.toContain('tf-surface-scan-car');
    expect(warningMarkup).toContain('tf-lava-flood-clock');
    expect(warningMarkup).toContain('tf-lava-flood-pool');
    expect(warningMarkup).toContain('5.5s');
    expect(warningMarkup).not.toContain('tf-lava-flood-spray');

    const floodingPlant = createInitialPlantChainState();
    floodingPlant.scanCars = [
      {
        id: 'scan-1',
        x: 50,
        targetX: 94,
        state: 'driving',
        patrolDir: 1,
        scanCooldownSec: 3,
        pulseProgress: 0,
        totalScansDone: 1,
      },
    ];
    floodingPlant.wellheadFloodTimerSec = 10;
    floodingPlant.wellheadFloodMaxSec = 10;
    floodingPlant.isLavaFlooding = true;

    const floodingMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        plant={floodingPlant}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(floodingMarkup).not.toContain('Stop Patrol');
    expect(floodingMarkup).toContain('Scan Car (€150) [1]');
    expect(floodingMarkup).toContain('FLOOD!');
    expect(floodingMarkup).toContain('tf-lava-flood-spray');
    expect(floodingMarkup).toContain('Lava flooding at drill hole!');
    expect(floodingMarkup).toContain('−€8/s minus credits');

    // Multiple active wellheads render individual 10s countdown clocks cleanly
    const multiHolePlant = createInitialPlantChainState();
    multiHolePlant.isLavaFlooding = true;
    multiHolePlant.wellheadFloodTimerSec = 10;
    multiHolePlant.wellheads = [
      {
        id: 'hole-240',
        x: 24,
        bufferTH: 45,
        capacityTH: 120,
        floodTimerSec: 4.2,
        floodMaxSec: 10,
        isLavaFlooding: false,
      },
      {
        id: 'hole-760',
        x: 76,
        bufferTH: 120,
        capacityTH: 120,
        floodTimerSec: 10,
        floodMaxSec: 10,
        isLavaFlooding: true,
      },
    ];
    const multiHoleMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={500}
        plant={multiHolePlant}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(multiHoleMarkup.match(/tf-lava-flood-clock/g)?.length).toBe(2);
    expect(multiHoleMarkup).toContain('4.2s');
    expect(multiHoleMarkup).toContain('FLOOD!');

    // Scan car facing left (patrolDir = -1, mid-scan after right-wall bounce) renders cleanly without scale(-1, 1)
    const leftScanningPlant = createInitialPlantChainState();
    leftScanningPlant.scanCars = [
      {
        id: 'scan-left',
        x: 78,
        targetX: 6,
        state: 'scanning',
        patrolDir: -1,
        scanCooldownSec: 3.6,
        pulseProgress: 0.5,
        totalScansDone: 2,
      },
    ];
    const leftMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        plant={leftScanningPlant}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(leftMarkup).toContain('tf-surface-scan-car');
    expect(leftMarkup).toContain('tf-echo-sweep');
    expect(leftMarkup).toContain('Scan Car (€150) [1]');
    expect(leftMarkup).not.toContain('Stop Patrol');
    expect(leftMarkup).not.toContain('scale(-1, 1)');

    // Already-revealed reservoirs hide their stale/jittering echo ping halo
    const parcelForHide = generateCaldera7Parcels(42)[0];
    const revealedRes = parcelForHide.reservoirs[0];
    const hiddenPingMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        parcel={parcelForHide}
        discoveredReservoirIds={[revealedRes.id]}
        echoScans={[
          {
            id: 'scan-revealed',
            parcelId: parcelForHide.id,
            scanX: revealedRes.center.x,
            radiusX: 18,
            cost: 0,
            timestamp: 1,
            pings: [
              {
                id: 'ping-revealed',
                targetId: revealedRes.id,
                kind: 'thermal',
                approxX: revealedRes.center.x + 2,
                approxY: revealedRes.center.y + 2,
                radius: 12,
                strength: 0.9,
                scanCount: 2,
                confidence: 0.7,
                tempBand: '240–300°C',
              },
            ],
          },
        ]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(hiddenPingMarkup).toContain('tf-magma-chamber');

    // Drilled diamond renders distinct diamond crystal artwork and +$ bonus label
    const diamondParcel = {
      ...parcelForHide,
      minerals: [
        ...(parcelForHide.minerals ?? []),
        {
          id: 'diamond-test-1',
          type: 'diamond' as const,
          name: 'Flawless Diamond Vein',
          position: { x: 42, y: 54 },
          depthMeters: 270,
          abundance: 95,
          value: 2_000,
          bonusCash: 2_000,
          claimedByWellId: 'well-diamond',
        },
      ],
    };
    const diamondMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={3000}
        parcel={diamondParcel}
        wells={[
          {
            id: 'well-diamond',
            name: 'W-01',
            parcelId: diamondParcel.id,
            path: [
              { x: 42, y: 18 },
              { x: 42, y: 60 },
            ],
            totalLength: 42,
            maxDepth: 300,
            cost: 70,
            crossedLayers: ['ashstone'],
            intersectedFaults: [],
            intersectedAquifers: [],
            tappedReservoirIds: [],
            flowContribution: 0,
            wellheadTempC: 0,
            status: 'dry',
            drillProgress01: 1,
          },
        ]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(diamondMarkup).toContain('tf-diamond-cluster');
    expect(diamondMarkup).toContain('Flawless Diamond Vein (+€2,000)');
    expect(hiddenPingMarkup).not.toContain('tf-echo-ping--thermal');
  });

  it('LandAuctionScreen renders 24-sector spatial map, post-round drilled lava field & credit badges, and adjacent hotspot markers', () => {
    const rawParcels = generateCaldera7Parcels(42).map((p, idx) =>
      idx === 0
        ? {
            ...p,
            alreadyDrilled: true,
            previousRoundInfo: {
              cellIndex: 0,
              col: 0,
              row: 0,
              roundDrilled: 1,
              drilledBy: 'player' as const,
              lavaFieldCount: 7,
              potentialCredits: 2_850,
              earnedCredits: 2_900,
            },
          }
        : p,
    );
    const auctions = createAuctionSet(rawParcels, { playerCash: 1_000, seed: 42 });
    const uiParcels = rawParcels.map((p, idx) => ({
      id: p.id,
      name: p.name ?? `Sector ${idx + 1}`,
      region: 'Zephyr-7',
      terrain: 'Basalt',
      clue: '120°C',
      temperature: '120°C',
      depth: '3 fissures',
      potential: 'High',
      marketDistance: '15 km',
      currentBid: auctions[p.id].currentBid,
      nextBid: auctions[p.id].nextMinimumBid,
      bidder: 'None',
      timeLeft: '60s',
      trend: 'steady' as const,
    }));

    const markup = renderToStaticMarkup(
      <LandAuctionScreen
        parcels={uiParcels}
        rawParcels={rawParcels}
        auctions={auctions}
        budget={1_000}
        selectedParcelId={rawParcels[0].id}
        onSelectParcel={() => undefined}
        onBid={() => undefined}
        onWithdraw={() => undefined}
      />,
    );

    expect(markup).toContain('#24 · F4');
    expect(markup).toContain('DRILLED R1');
    expect(markup).toContain('🔥 7 fields');
    expect(markup).toContain('€2.9k');
    expect(markup).toContain('Previous R1:');
    // Neighboring open parcel (B1 / A2 / B2) highlights adjacency to €2.9k drilled field
    expect(markup).toContain('★ €2.9k');
  });

  it('LiveOperationScreen renders upward bottom-to-top animated lava flow for any pipe inside a live bubble and stops when outside or empty', () => {
    const parcel = generateCaldera7Parcels(42)[0];
    const halfRes = {
      ...parcel.reservoirs[0],
      initialHeat: 1_000,
      remainingHeat: 500,
    };
    const parcelWithHalf = {
      ...parcel,
      reservoirs: [halfRes, ...parcel.reservoirs.slice(1)],
    };
    const shallowInsideWell = {
      id: 'well-shallow-inside',
      name: 'W-01',
      parcelId: parcel.id,
      path: [
        { x: halfRes.center.x, y: 18 },
        { x: halfRes.center.x, y: halfRes.center.y - halfRes.radius * 0.35 },
      ],
      totalLength: 55,
      maxDepth: 375,
      cost: 80,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [halfRes.id],
      flowContribution: halfRes.flowPotential,
      wellheadTempC: halfRes.temperature,
      status: 'active' as const,
      drillProgress01: 1,
      lavaFillProgress01: 1,
    };

    const insideMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        parcel={parcelWithHalf}
        plant={createInitialPlantChainState()}
        wells={[shallowInsideWell]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(insideMarkup).toContain('tf-lava-column');
    expect(insideMarkup).toContain('tf-lava-flow-up');
    expect(insideMarkup).toContain('tf-lava-flow-up-fast');

    const emptyResParcel = {
      ...parcel,
      reservoirs: [{ ...halfRes, remainingHeat: 0 }, ...parcel.reservoirs.slice(1)],
    };
    const depletedMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        parcel={emptyResParcel}
        plant={createInitialPlantChainState()}
        wells={[shallowInsideWell]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(depletedMarkup).not.toContain('tf-lava-column');
    expect(depletedMarkup).not.toContain('tf-lava-flow-up');
  });

  it('StationHubScreen renders syndicate standings, Xenotech R&D cards, and Jump-Ring planet unlocks', () => {
    const markup = renderToStaticMarkup(
      <StationHubScreen
        campaignRound={1}
        cash={5_600}
        playerNetWorth={6_200}
        totalCampaignProfit={5_200}
        careerRevenue={8_400}
        selectedCommanderId="solis"
        permanentUpgrades={{
          plasmaCutterHead: true,
          stasisAquiferSeal: false,
          tachyonEchoArray: false,
          subspaceMagmaConduit: false,
        }}
        currentPlanetId="zephyr-7"
        unlockedPlanetIds={['zephyr-7', 'frost-3']}
        onPurchaseTech={() => undefined}
        onSwitchPlanet={() => undefined}
        onLaunchNextAuction={() => undefined}
      />,
    );

    expect(markup).toContain('Orbital Jump-Station Concourse');
    expect(markup).toContain('Cmdr. Talia Solis');
    expect(markup).toContain('Plasma Cutter Head');
    expect(markup).toContain('Installed ✓');
    expect(markup).toContain('Frost-3');
    expect(markup).toContain('Select World');
    expect(markup).toContain('Magma-9');
    expect(markup).toContain('Launch Round 2 Auction ▶');
  });

  it('RoundReportScreen switches interactively between Overview, Telemetry SVG chart, and Expenses donut tabs', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <RoundReportScreen
          campaignRound={1}
          totalProfit={1_425}
          profitPercentage={95}
          depletion={{
            thermalDepletionPercent: 55,
            thermalRemainingPercent: 45,
            mineralsDepletionPercent: 20,
            stableGroundDepletionPercent: 10,
            stableGroundRemainingPercent: 90,
          }}
          lines={[{ label: 'Profit', value: '+€1,425', tone: 'positive' }]}
          settlement={{
            revenue: 2_500,
            totalCosts: 1_075,
            profit: 1_425,
            profitPercentage: 132,
            roiPercent: 132.6,
            depletionFraction: 0.55,
            unsoldValue: 0,
            costs: { land: 400, survey: 150, drilling: 300, pipes: 50, upgrades: 90, operating: 10 },
            depletion: {
              thermalDepletionPercent: 55,
              thermalRemainingPercent: 45,
              mineralsDepletionPercent: 20,
              stableGroundDepletionPercent: 10,
              stableGroundRemainingPercent: 90,
            },
            powerGeneratedMWh: 22,
            wellsDrilled: 1,
            reservoirsTapped: 1,
            loanPrincipal: 500,
            loanInterest: 75,
          }}
          telemetryHistory={[
            { tSec: 0, cash: 1000, revenue: 0, westPrice: 38, eastPrice: 41, storedTH: 0, spillPenaltyTotal: 0 },
            { tSec: 15, cash: 1800, revenue: 1200, westPrice: 44, eastPrice: 37, storedTH: 140, spillPenaltyTotal: 0 },
          ]}
          onContinue={() => undefined}
        />,
      );
    });

    const telemetryTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Telemetry',
    ) as HTMLButtonElement;
    expect(telemetryTab).toBeTruthy();
    await act(async () => telemetryTab.click());
    expect(container.querySelector('.tf-telemetry-svg')).toBeTruthy();

    const expensesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Expenses',
    ) as HTMLButtonElement;
    await act(async () => expensesTab.click());
    expect(container.textContent).toContain('Loan Interest');
    expect(container.textContent).toContain('€75');

    await act(async () => root.unmount());
    container.remove();
  });

  it('LiveOperationScreen renders Final-60s alert, End-of-Shift Lidar Reveal of untouched pockets, Loan button, and Holotutorial', () => {
    const parcel = generateCaldera7Parcels(42)[0];
    const plant = createInitialPlantChainState();
    plant.roundTimeRemainingSeconds = 42;

    const markup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={800}
        parcel={parcel}
        plant={plant}
        isPaused={false}
        speed={1}
        isShiftRevealActive={true}
        showTutorial={true}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );

    expect(markup).toContain('End-of-Shift Subsurface Lidar Reveal');
    expect(markup).toContain('Open Shift Report ▶');
    expect(markup).toContain('Skip Tutorial');
    expect(markup).toContain('💳 Loan');
    // Lidar reveal exposes every reservoir chamber even before drilling
    expect(markup.match(/tf-magma-chamber/g)?.length).toBe(parcel.reservoirs.length);
  });

  it('LiveOperationScreen renders connectToPoint junction collar and active lava glow across connected pipe components', () => {
    const parcel = generateCaldera7Parcels(42)[0];
    const halfRes = {
      ...parcel.reservoirs[0],
      initialHeat: 1_000,
      remainingHeat: 500,
    };
    const parcelWithHalf = {
      ...parcel,
      reservoirs: [halfRes, ...parcel.reservoirs.slice(1)],
    };
    const otherX = halfRes.center.x > 50 ? 25 : 75;
    const activeWell = {
      id: 'well-active',
      name: 'W-01',
      parcelId: parcel.id,
      path: [
        { x: halfRes.center.x, y: 18 },
        { x: halfRes.center.x, y: halfRes.center.y },
      ],
      totalLength: Math.abs(halfRes.center.y - 18),
      maxDepth: 400,
      cost: 80,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [halfRes.id],
      flowContribution: halfRes.flowPotential,
      wellheadTempC: halfRes.temperature,
      status: 'active' as const,
      drillProgress01: 1,
      lavaFillProgress01: 1,
    };
    const dryWell = {
      id: 'well-dry',
      name: 'W-02',
      parcelId: parcel.id,
      path: [
        { x: otherX, y: 18 },
        { x: otherX, y: 78 },
      ],
      totalLength: 60,
      maxDepth: 400,
      cost: 70,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: 0,
      status: 'dry' as const,
      drillProgress01: 1,
    };
    const connectorWell = {
      id: 'well-connector',
      name: 'W-03',
      parcelId: parcel.id,
      parentWellId: dryWell.id,
      branchFromPoint: { x: otherX, y: 45 },
      connectedWellId: activeWell.id,
      connectToPoint: { x: halfRes.center.x, y: 45 },
      path: [
        { x: otherX, y: 45 },
        { x: halfRes.center.x, y: 45 },
      ],
      totalLength: Math.abs(halfRes.center.x - otherX),
      maxDepth: 250,
      cost: 40,
      crossedLayers: ['obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: halfRes.temperature,
      status: 'active' as const,
      drillProgress01: 1,
      lavaFillProgress01: 1,
    };

    const connectedMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        parcel={parcelWithHalf}
        plant={createInitialPlantChainState()}
        wells={[activeWell, dryWell, connectorWell]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );

    expect(connectedMarkup).toContain('tf-pipe-connect-collar');
    expect(connectedMarkup.match(/tf-lava-column/g)?.length).toBe(3);

    const emptyResParcel = {
      ...parcel,
      reservoirs: [{ ...halfRes, remainingHeat: 0 }, ...parcel.reservoirs.slice(1)],
    };
    const depletedMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        parcel={emptyResParcel}
        plant={createInitialPlantChainState()}
        wells={[activeWell, dryWell, connectorWell]}
        isPaused={false}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );

    expect(depletedMarkup).toContain('tf-pipe-connect-collar');
    expect(depletedMarkup).not.toContain('tf-lava-column');
  });

  it('LiveOperationScreen pointer plotting supports BRANCH on Pipe A -> CONNECT on Pipe B -> Drill', async () => {
    const parcel = generateCaldera7Parcels(42)[0];
    const onStartDrilling = vi.fn();
    const pipeA = {
      id: 'well-a',
      name: 'W-01',
      parcelId: parcel.id,
      path: [
        { x: 30, y: 18 },
        { x: 30, y: 80 },
      ],
      totalLength: 62,
      maxDepth: 400,
      cost: 80,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [parcel.reservoirs[0].id],
      flowContribution: 8,
      wellheadTempC: 260,
      status: 'active' as const,
      drillProgress01: 1,
      lavaFillProgress01: 1,
    };
    const pipeB = {
      id: 'well-b',
      name: 'W-02',
      parcelId: parcel.id,
      path: [
        { x: 60, y: 18 },
        { x: 60, y: 80 },
      ],
      totalLength: 62,
      maxDepth: 400,
      cost: 80,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: 0,
      status: 'dry' as const,
      drillProgress01: 1,
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <LiveOperationScreen
          cash={2000}
          parcel={parcel}
          plant={createInitialPlantChainState()}
          wells={[pipeA, pipeB]}
          isPaused={false}
          speed={1}
          onStartDrilling={onStartDrilling}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      );
    });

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

    const pipeAX = simXToWorldX(30, 180);
    const pipeAY = simYToWorldY(50);
    const pipeBX = simXToWorldX(60, 180);
    const pipeBY = simYToWorldY(50);

    const makePointerEvent = (type: string, clientX: number, clientY: number) =>
      Object.assign(
        new MouseEvent(type, { clientX, clientY, bubbles: true }),
        { pointerId: 1 },
      );

    // 1. Hover over Pipe A -> shows BRANCH snap indicator
    await act(async () => {
      svg.dispatchEvent(makePointerEvent('pointermove', pipeAX, pipeAY));
    });
    expect(container.querySelector('.tf-branch-snap-indicator')?.textContent).toContain('BRANCH');

    // 2. Click Pipe A -> locks branch start
    await act(async () => {
      svg.dispatchEvent(makePointerEvent('pointerdown', pipeAX, pipeAY));
    });
    await act(async () => {
      svg.dispatchEvent(makePointerEvent('pointerup', pipeAX, pipeAY));
    });

    // 3. Hover over Pipe B -> shows CONNECT snap indicator (not BRANCH)
    await act(async () => {
      svg.dispatchEvent(makePointerEvent('pointermove', pipeBX, pipeBY));
    });
    expect(container.querySelector('.tf-branch-snap-indicator')).toBeNull();
    expect(container.querySelector('.tf-connect-snap-indicator')?.textContent).toContain('CONNECT');

    // 4. Click Pipe B -> plots connector segment
    await act(async () => {
      svg.dispatchEvent(makePointerEvent('pointerdown', pipeBX, pipeBY));
    });
    await act(async () => {
      svg.dispatchEvent(makePointerEvent('pointerup', pipeBX, pipeBY));
    });
    expect(container.querySelector('.tf-planned-borehole')).toBeTruthy();

    // 5. Click Drill -> submits path connecting Pipe A (30,50) to Pipe B (60,50)
    const drillBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Drill ('),
    ) as HTMLButtonElement;
    expect(drillBtn).toBeTruthy();
    expect(drillBtn.disabled).toBe(false);

    await act(async () => {
      drillBtn.click();
    });

    expect(onStartDrilling).toHaveBeenCalledTimes(1);
    expect(onStartDrilling).toHaveBeenCalledWith([
      { x: 30, y: 50 },
      { x: 60, y: 50 },
    ]);

    await act(async () => root.unmount());
    container.remove();
  });

  it('LiveOperationScreen renders Ground Fog of War mask during live play, clears only drilled paths, and lifts on Shift Reveal', async () => {
    const parcel = generateCaldera7Parcels(42)[0];
    const plant = createInitialPlantChainState();

    // 1) Untapped parcel & planned-only well during live play
    const plannedWell = {
      id: 'well-planned',
      name: 'W-Plan',
      parcelId: parcel.id,
      path: [
        { x: 40, y: 18 },
        { x: 40, y: 88 },
      ],
      totalLength: 70,
      maxDepth: 440,
      cost: 80,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: 0,
      status: 'planned' as const,
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <LiveOperationScreen
          cash={1000}
          parcel={parcel}
          plant={plant}
          wells={[plannedWell]}
          echoScans={[
            {
              id: 'echo-fog-test',
              parcelId: parcel.id,
              scanX: 34,
              radiusX: 28,
              cost: 35,
              timestamp: 1,
              pings: [
                {
                  id: 'ping-fog-1',
                  kind: 'thermal',
                  approxX: 38,
                  approxY: 74,
                  radius: 10,
                  strength: 0.85,
                  tempBand: '240–300°C',
                  label: 'Thermal Anomaly Echo',
                },
              ],
            },
          ]}
          isPaused={true}
          speed={1}
          isShiftRevealActive={false}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      );
    });

    const fogGroup = container.querySelector('.tf-ground-fog-of-war');
    const fogMask = container.querySelector('#liveGroundFogMask');
    expect(fogGroup).toBeTruthy();
    expect(fogGroup?.getAttribute('mask')).toBe('url(#liveGroundFogMask)');
    expect(fogMask).toBeTruthy();
    // Neither untapped parcel nor planned well creates any drilled cutout inside the fog mask
    expect(fogMask?.querySelectorAll('polyline').length).toBe(0);
    expect(fogMask?.querySelectorAll('circle').length).toBe(0);

    // Layer ordering: fog overlay sits above rock strata/snap guides and below depth ticks & echo pings
    const html = container.innerHTML;
    const strataIdx = html.indexOf('×');
    const fogIdx = html.indexOf('tf-ground-fog-of-war');
    const depthTickIdx = html.indexOf('250m');
    const echoPingIdx = html.indexOf('tf-echo-ping');
    expect(strataIdx).toBeGreaterThan(-1);
    expect(fogIdx).toBeGreaterThan(strataIdx);
    expect(depthTickIdx).toBeGreaterThan(fogIdx);
    expect(echoPingIdx).toBeGreaterThan(fogIdx);

    // 2) Drilling well clears fog ONLY up to live drill bit (not planned tip at y=90)
    const drillingWell = {
      id: 'well-drilling-fog',
      name: 'W-Drill',
      parcelId: parcel.id,
      path: [
        { x: 50, y: 18 },
        { x: 50, y: 90 },
      ],
      totalLength: 72,
      maxDepth: 450,
      cost: 90,
      crossedLayers: ['ashstone', 'obsidian'],
      intersectedFaults: [],
      intersectedAquifers: [],
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: 0,
      status: 'drilling' as const,
      drillProgress01: 0.5,
      drillDurationSeconds: 10,
    };

    await act(async () => {
      root.render(
        <LiveOperationScreen
          cash={1000}
          parcel={parcel}
          plant={plant}
          wells={[plannedWell, drillingWell]}
          isPaused={true}
          speed={1}
          isShiftRevealActive={false}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      );
    });

    const maskWithDrill = container.querySelector('#liveGroundFogMask');
    const polylines = Array.from(maskWithDrill?.querySelectorAll('polyline') ?? []);
    const circles = Array.from(maskWithDrill?.querySelectorAll('circle') ?? []);
    // Only the 1 drilling well (not the planned well) produces the 2 concentric cutout polylines + 2 circles
    expect(polylines.length).toBe(2);
    expect(circles.length).toBe(2);

    const expectedMidY = simYToWorldY(54); // 18 + 0.5 * (90 - 18) = 54
    const expectedTipY = simYToWorldY(90);
    const pointsAttr = polylines[1]?.getAttribute('points') ?? '';
    expect(pointsAttr).toContain(expectedMidY.toFixed(2));
    expect(pointsAttr).not.toContain(expectedTipY.toFixed(2));
    expect(Number(circles[1]?.getAttribute('cy'))).toBeCloseTo(expectedMidY, 1);

    // 3) Shift-End Reveal lifts the ground fog of war completely
    await act(async () => {
      root.render(
        <LiveOperationScreen
          cash={1000}
          parcel={parcel}
          plant={plant}
          wells={[plannedWell, drillingWell]}
          isPaused={true}
          speed={1}
          isShiftRevealActive={true}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      );
    });

    expect(container.querySelector('.tf-ground-fog-of-war')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  it('renders animated AlienAvatar characters across PlanetSelect, LandAuction, and RoundReport', () => {
    const planetMarkup = renderToStaticMarkup(
      <PlanetSelectScreen
        campaignRound={1}
        playerCash={1000}
        selectedCommanderId="kel"
        onStartRound={() => undefined}
      />,
    );
    expect(planetMarkup).toContain('tf-alien-avatar');
    expect(planetMarkup).toContain('tf-alien-avatar--kel');
    expect(planetMarkup).toContain('tf-commander-showcase');

    const simParcels = generateCaldera7Parcels(42);
    const auctions = createAuctionSet(simParcels, { playerCash: 1000, seed: 42 });
    const uiParcels = simParcels.map((p, idx) => ({
      id: p.id,
      name: p.name ?? `Parcel ${idx + 1}`,
      region: 'Zephyr-7',
      terrain: 'Basalt',
      clue: '100°C',
      temperature: '100°C',
      depth: '2 fissures',
      potential: 'High',
      marketDistance: '10 km',
      currentBid: auctions[p.id].currentBid,
      nextBid: auctions[p.id].nextMinimumBid,
      bidder: 'None',
      timeLeft: '40s',
      trend: 'steady' as const,
    }));

    const auctionMarkup = renderToStaticMarkup(
      <LandAuctionScreen
        parcels={uiParcels}
        auctions={auctions}
        selectedCommanderId="ordo"
        budget={900}
        selectedParcelId={simParcels[0].id}
        onSelectParcel={() => undefined}
        onBid={() => undefined}
        onWithdraw={() => undefined}
      />,
    );
    expect(auctionMarkup).toContain('tf-alien-avatar--ordo');
    expect(auctionMarkup).toContain('tf-alien-avatar--kel');
    expect(auctionMarkup).toContain('tf-alien-avatar--krell');

    const reportMarkup = renderToStaticMarkup(
      <RoundReportScreen
        campaignRound={1}
        totalProfit={-320}
        profitPercentage={-15}
        selectedCommanderId="solis"
        rivalNetWorth={{ 'Vanguard Thermal': 1420 }}
        depletion={{
          thermalDepletionPercent: 20,
          thermalRemainingPercent: 80,
          mineralsDepletionPercent: 10,
          stableGroundDepletionPercent: 5,
          stableGroundRemainingPercent: 95,
        }}
        lines={[{ label: 'Net profit', value: '−€320', tone: 'negative' }]}
        onContinue={() => undefined}
      />,
    );
    expect(reportMarkup).toContain('tf-alien-avatar--solis');
    expect(reportMarkup).toContain('tf-alien-mood--sad');
    expect(reportMarkup).toContain('tf-report-aliens-strip');
    expect(reportMarkup).toContain('1,420');
  });

  it('enforces single-field active bid lock in LandAuctionScreen when player leads another open parcel', () => {
    const simParcels = generateCaldera7Parcels(42);
    const auctions = createAuctionSet(simParcels, { playerCash: 1000, seed: 42 });
    auctions[simParcels[0].id] = {
      ...auctions[simParcels[0].id],
      status: 'open',
      highBidder: 'player',
      currentBid: 100,
    };
    const uiParcels = simParcels.map((p, idx) => ({
      id: p.id,
      name: p.name ?? `Parcel ${idx + 1}`,
      region: 'Zephyr-7',
      terrain: 'Basalt',
      clue: '100°C',
      temperature: '100°C',
      depth: '2 fissures',
      potential: 'High',
      marketDistance: '10 km',
      currentBid: auctions[p.id].currentBid,
      nextBid: auctions[p.id].nextMinimumBid,
      bidder: auctions[p.id].highBidder ?? 'None',
      timeLeft: '40s',
      trend: 'steady' as const,
    }));

    const markup = renderToStaticMarkup(
      <LandAuctionScreen
        parcels={uiParcels}
        auctions={auctions}
        budget={900}
        selectedParcelId={simParcels[1].id}
        onSelectParcel={() => undefined}
        onBid={() => undefined}
        onWithdraw={() => undefined}
      />,
    );
    expect(markup).toContain(
      'Active bid on Parcel #1 — wait to be outbid or withdraw before bidding elsewhere',
    );
    expect(markup).toMatch(/class="tf-btn-place-bid"[^>]*disabled=""/);
  });

  it('renders Pipe Widening tool, widened spans, active ream drill head, and parallel falling-markets Depot hint', async () => {
    const basePlant = createInitialPlantChainState({ depotLevel: 1 });
    basePlant.markets.west.priceTrend = 'falling';
    basePlant.markets.east.priceTrend = 'falling';

    // 1. No completed wells -> Widen Pipe button is disabled
    const noWellsMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        plant={basePlant}
        wells={[]}
        isPaused={true}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(noWellsMarkup).toContain('🔩 Widen Pipe');
    expect(noWellsMarkup).toMatch(/tf-dock-pill--ream[^>]*disabled=""/);
    expect(noWellsMarkup).toContain('📉 Both markets falling — park lava in Depot (Hold)');

    // 2. Widened span + active reaming visuals
    const wellsMarkup = renderToStaticMarkup(
      <LiveOperationScreen
        cash={1000}
        plant={basePlant}
        wells={[
          {
            id: 'well-wide',
            name: 'W-01',
            parcelId: 'p-1',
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
            flowContribution: 10,
            wellheadTempC: 250,
            status: 'active',
            drillProgress01: 1,
            lavaFillProgress01: 1,
            wideSpans: [{ start01: 0.1, end01: 0.45 }],
            activeReam: {
              start01: 0.5,
              end01: 0.9,
              progress01: 0.4,
              durationSeconds: 3,
              cost: 65,
            },
          },
        ]}
        isPaused={true}
        speed={1}
        onTogglePause={() => undefined}
        onSetSpeed={() => undefined}
        onFinishRound={() => undefined}
      />,
    );
    expect(wellsMarkup).toContain('tf-well-wide-span');
    expect(wellsMarkup).toContain('tf-live-ream-well');
    expect(wellsMarkup).toContain('tf-ream-bit');

    // 3. Interactive Widen Pipe Point A -> Point B -> onStartReam
    const onStartReam = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <LiveOperationScreen
          cash={1000}
          plant={basePlant}
          wells={[
            {
              id: 'well-completed',
              name: 'W-01',
              parcelId: 'p-1',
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
              status: 'active',
              drillProgress01: 1,
              lavaFillProgress01: 1,
            },
          ]}
          isPaused={true}
          speed={1}
          onStartReam={onStartReam}
          onTogglePause={() => undefined}
          onSetSpeed={() => undefined}
          onFinishRound={() => undefined}
        />,
      );
    });

    const widenToggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Widen Pipe'),
    ) as HTMLButtonElement;
    expect(widenToggle).toBeTruthy();
    expect(widenToggle.disabled).toBe(false);
    await act(async () => widenToggle.click());

    const svg = container.querySelector('.tf-live-world-svg') as SVGSVGElement;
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

    const ptAX = simXToWorldX(50, 180);
    const ptAY = simYToWorldY(28);
    const ptBX = simXToWorldX(50, 180);
    const ptBY = simYToWorldY(68);
    const evt = (type: string, x: number, y: number) =>
      Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }), {
        pointerId: 1,
      });

    await act(async () => {
      svg.dispatchEvent(evt('pointerdown', ptAX, ptAY));
      svg.dispatchEvent(evt('pointerup', ptAX, ptAY));
    });
    await act(async () => {
      svg.dispatchEvent(evt('pointerdown', ptBX, ptBY));
      svg.dispatchEvent(evt('pointerup', ptBX, ptBY));
    });

    const confirmWidenBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Widen (€'),
    ) as HTMLButtonElement;
    expect(confirmWidenBtn).toBeTruthy();
    expect(confirmWidenBtn.disabled).toBe(false);

    await act(async () => confirmWidenBtn.click());
    expect(onStartReam).toHaveBeenCalledTimes(1);
    expect(onStartReam.mock.calls[0][0]).toBe('well-completed');
    expect(onStartReam.mock.calls[0][1]).toBeLessThan(onStartReam.mock.calls[0][2]);

    await act(async () => root.unmount());
    container.remove();
  });
});
