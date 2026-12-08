import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test } from 'vitest';
import App from '../src/App';
import { createRoundSession } from '../src/game/session';
import { saveSession } from '../src/game/storage';

describe('Thermal Frontier game shell', () => {
  afterEach(() => {
    localStorage.clear();
  });
  test('starts on Planet Introduction (Zephyr-7) with 4-step navigation', () => {
    const markup = renderToStaticMarkup(<App />);

    expect(markup).toContain('Zephyr-7');
    expect(markup).toContain('Start Round ▶');
    expect(markup).toContain('Planet');
    expect(markup).toContain('Auction');
    expect(markup).toContain('Live Ops');
    expect(markup).toContain('Report');
  });

  test('renders Land Auction with 3 rivals, 1-parcel-per-company rule, and zero hidden reservoir leaks', () => {
    const markup = renderToStaticMarkup(<App initialPhase="auction" />);

    expect(markup).toContain('Land Auction');
    expect(markup).toContain('1 Parcel per Company · All 4 Operators Get Land');
    expect(markup).toContain('Choose land before you build anything.');
    expect(markup).toContain('Caelum');
    expect(markup).toContain('Vanguard');
    expect(markup).toContain('Helios');
    expect(markup).not.toContain('Market &amp; storage');
    expect(markup).not.toContain('MAGMA POOL');
  });

  test('renders minimal top bar with hidden ☰ menu popover containing title, PhaseRail, New Game, Reset, and Ledger', () => {
    const markup = renderToStaticMarkup(<App initialPhase="auction" />);

    expect(markup).toContain('aria-label="Menu"');
    expect(markup).toContain('€1,000');
    expect(markup).toContain('tf-hud-menu-popover');
    expect(markup).toContain('hidden=""');
    expect(markup).toContain('Thermal Frontier · Zephyr-7');
    expect(markup).toContain('Round 01');
    expect(markup).toContain('New Game');
    expect(markup).toContain('Reset');
    expect(markup).toContain('Ledger');
    expect(markup).toContain('tf-phase-rail');
  });

  test('renders Live Ops with 10:00 round clock, +1k grant button, and rebalanced rover capacity tiers', () => {
    const base = createRoundSession(42, 1000, { initialPhase: 'operate' });
    const ownedId = base.parcels[0].id;
    saveSession({
      ...base,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
    });

    const markup = renderToStaticMarkup(<App />);

    expect(markup).toContain('10:00');
    expect(markup).toContain('+1k');
    expect(markup).not.toContain('+1 Mio');
    expect(markup).toContain('39 TH, 21 u/s');
  });

  test('supports German (de) language with € currency across Planet Select and Land Auction', () => {
    localStorage.setItem('thermal-frontier-lang', 'de');
    const planetMarkup = renderToStaticMarkup(<App initialPhase="planet" />);
    expect(planetMarkup).toContain('Runde starten ▶');
    expect(planetMarkup).toContain('€1.000');

    const auctionMarkup = renderToStaticMarkup(<App initialPhase="auction" />);
    expect(auctionMarkup).toContain('Landauktion (24 Sektoren)');
    expect(auctionMarkup).toContain('Guthaben');
    expect(auctionMarkup).toContain('Aktuelles Gebot');
  });
});
