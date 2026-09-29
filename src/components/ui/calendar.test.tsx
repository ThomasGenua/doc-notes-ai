// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Calendar } from './calendar';

/**
 * The date picker behind the schedule, booking and task screens.
 *
 * react-day-picker 8 supports date-fns only up to v3, and a major bump of
 * either one lands as a routine dependency PR. Nothing else renders this
 * component, so without a test a broken picker would first be noticed by a
 * clinician trying to move a visit. Local dates throughout: the picker hands
 * back midnight in the browser's zone, which is what the screens want.
 */
afterEach(cleanup);

describe('Calendar', () => {
  it('shows the month it was given, with its weekday headings and every day', () => {
    render(<Calendar mode="single" month={new Date(2026, 1, 1)} />);
    expect(screen.getByText('February 2026')).toBeTruthy();
    expect(screen.getAllByRole('gridcell').filter((c) => c.textContent === '28').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Su')).toBeTruthy();
  });

  it('hands back the day that was clicked, as a local date', () => {
    const onSelect = vi.fn();
    render(<Calendar mode="single" month={new Date(2026, 1, 1)} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('gridcell', { name: '14' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    const picked = onSelect.mock.calls[0]![0] as Date;
    expect([picked.getFullYear(), picked.getMonth(), picked.getDate()]).toEqual([2026, 1, 14]);
  });

  it('marks the selected day and moves between months', () => {
    render(<Calendar mode="single" defaultMonth={new Date(2026, 1, 1)} selected={new Date(2026, 1, 14)} />);
    expect(screen.getByRole('gridcell', { name: '14' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /next month/i }));
    expect(screen.getByText('March 2026')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /previous month/i }));
    fireEvent.click(screen.getByRole('button', { name: /previous month/i }));
    expect(screen.getByText('January 2026')).toBeTruthy();
  });

  it('does not offer a disabled day', () => {
    const onSelect = vi.fn();
    render(
      <Calendar
        mode="single"
        month={new Date(2026, 1, 1)}
        disabled={{ before: new Date(2026, 1, 10) }}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByRole('gridcell', { name: '5' }));
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('gridcell', { name: '12' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
