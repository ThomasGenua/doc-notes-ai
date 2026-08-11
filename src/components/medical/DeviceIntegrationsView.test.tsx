// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, cleanup } from '@testing-library/react';

import { DeviceIntegrationsView } from './DeviceIntegrationsView';

/**
 * This screen used to seed three "paired" devices belonging to named patients
 * and offer a Sync button that generated a week of blood pressures, glucose
 * values, oxygen saturations, weights and heart rates with `Math.random()` —
 * then reported them as "Synced 7 readings from Dexcom" and charted them as a
 * trend. No remote monitoring integration exists anywhere in this codebase, so
 * every reading a physician saw was invented in the browser and stored under a
 * real patient's name.
 *
 * Vitals are titration evidence. These tests exist so nothing quietly puts a
 * generator back.
 */

afterEach(cleanup);

describe('DeviceIntegrationsView', () => {
  it('says plainly that no device feed is connected', () => {
    render(<DeviceIntegrationsView />);
    expect(screen.getByText(/isn't connected yet/i)).toBeTruthy();
  });

  it('offers no control that could produce a reading', () => {
    // Pair, sync and manual entry are all absent. A reading rendered here would
    // have to come from a device feed, and there is none.
    render(<DeviceIntegrationsView />);
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('textbox')).toEqual([]);
  });

  it('shows no patient name, device or measurement', () => {
    render(<DeviceIntegrationsView />);
    const text = document.body.textContent ?? '';
    // The old seeds. Naming them keeps the assertion specific enough to fail
    // if the fixtures are restored rather than merely reworded.
    for (const seeded of ['Robert Chen', 'Maria Rodriguez', 'mg/dL', 'mmHg', 'Synced']) {
      expect(text.includes(seeded), `"${seeded}" is back on the screen`).toBe(false);
    }
  });

  it('contains no randomness and no storage, which is where the fabricated vitals came from', () => {
    // A source-level check rather than a behavioural one: the generator was a
    // handful of `Math.random()` calls writing to localStorage, and the
    // cheapest way to keep it out is to fail the build if one reappears.
    //
    // Comments are stripped first — the file's header describes the removed
    // generator by name, and that description is the point of it.
    const code = readFileSync('src/components/medical/DeviceIntegrationsView.tsx', 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');

    expect(code.includes('Math.random'), 'a random generator is back').toBe(false);
    expect(code.includes('localStorage'), 'patient data is being written to the browser again').toBe(false);
  });
});
