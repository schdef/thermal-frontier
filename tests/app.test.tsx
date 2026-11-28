import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import App from '../src/App';

describe('Thermal Frontier game shell', () => {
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
    expect(markup).toContain('$1,000');
    expect(markup).toContain('tf-hud-menu-popover');
    expect(markup).toContain('hidden=""');
    expect(markup).toContain('Thermal Frontier · Zephyr-7');
    expect(markup).toContain('Round 01');
    expect(markup).toContain('New Game');
    expect(markup).toContain('Reset');
    expect(markup).toContain('Ledger');
    expect(markup).toContain('tf-phase-rail');
  });
});
