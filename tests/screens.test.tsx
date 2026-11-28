import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { LandAuctionScreen } from '../src/components/LandAuctionScreen';
import { LiveOperationScreen } from '../src/components/LiveOperationScreen';
import { PlanetSelectScreen } from '../src/components/PlanetSelectScreen';
import { RoundReportScreen } from '../src/components/RoundReportScreen';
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
    const basePlant = createInitialPlantChainState();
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

    // Turmoil-style bottom action dock + Vehicle Allocation Wheels
    expect(markup).toContain('Scan Car ($35)');
    expect(markup).toContain('Patrol');
    expect(markup).toContain('🚚 + Transport ($75)');
    expect(markup).toContain('Snap');
    expect(markup).toContain('Undo');
    expect(markup).toContain('Clear');
    expect(markup).toContain('Drill ($0)');
    expect(markup).toContain('⚡ Drill Mk II ($80)');
    expect(markup).toContain('tf-wheel-control--west');
    expect(markup).toContain('tf-wheel-control--east');
    expect(markup).toContain('Decrease West vehicles');
    expect(markup).toContain('Increase West vehicles');
    expect(markup).toContain('Decrease East vehicles');
    expect(markup).toContain('Increase East vehicles');
    expect(markup).toContain('🏠 Depot Fallback: 1');
    expect(markup).toContain('Auto');
    expect(markup).toContain('← West');
    expect(markup).toContain('East →');
    expect(markup).toContain('Hold');
    expect(markup).toContain('🚚 Rover+ ($95)');
    expect(markup).toContain('🛢 Depot+ ($90)');
    expect(markup).toContain('+1 Mio');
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
          { label: 'Gross revenue', value: '$3,200', tone: 'positive' },
          { label: 'Total costs', value: '−$720', tone: 'negative' },
          { label: 'Net profit', value: '+$2,480', tone: 'positive' },
        ]}
        onContinue={() => undefined}
      />,
    );

    expect(positiveMarkup).toContain('Round Report');
    expect(positiveMarkup).toContain('Your performance this round');
    expect(positiveMarkup).toContain('Total Profit');
    expect(positiveMarkup).toContain('+$2,480');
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
        lines={[{ label: 'Net profit', value: '−$450', tone: 'negative' }]}
        onContinue={() => undefined}
      />,
    );

    expect(lossMarkup).toContain('−$450');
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

  it('LiveOperationScreen +1 Mio button adds $1,000,000 credits locally and delegates via onAddTestCredits', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    // Standalone uncontrolled mode: starting with $10 leaves upgrades disabled until +1 Mio is clicked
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

    const plusBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '+1 Mio',
    ) as HTMLButtonElement;
    const scanBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Scan Car ($35)'),
    ) as HTMLButtonElement;
    expect(plusBtn).toBeTruthy();
    expect(scanBtn.disabled).toBe(true);

    await act(async () => plusBtn.click());
    expect(scanBtn.disabled).toBe(false);
    expect(container.textContent).toContain('+$1,000,000 credits added');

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
      (b) => b.textContent?.trim() === '+1 Mio',
    ) as HTMLButtonElement;
    await act(async () => controlledPlusBtn.click());
    expect(spy).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
    container.remove();
  });
});
