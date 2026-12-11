// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TreatmentSuggestionsWidget } from './TreatmentSuggestionsWidget';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke } } }));

it('formats headings, emphasis and nested lists without rendering supplied HTML or loading remote images', async () => {
  invoke.mockResolvedValue({ data: { suggestions: [
    '### Synthetic review', '', '1. **First point** [1]', '   - Nested point', '2. Second point', '',
    '[Reference](https://example.test/source) · [Email](mailto:synthetic@example.test) · [Relative](/local)', '',
    '<button>Not an app control</button>', '', '![External image](https://example.test/image.png)',
  ].join('\n'), citations: [] } });
  const { container } = render(<TreatmentSuggestionsWidget diagnosis="Synthetic example" patientName="Test patient" />);
  fireEvent.click(screen.getByRole('button', { name: 'Get Suggestions' }));
  expect(await screen.findByRole('heading', { name: 'Synthetic review', level: 3 })).toBeTruthy();
  expect(screen.getByText('First point').tagName).toBe('STRONG');
  const list = container.querySelector('ol')!;
  expect(within(list).getByRole('list').tagName).toBe('UL');
  expect(list.textContent).toContain('[1]');
  const link = screen.getByRole('link', { name: 'Reference' });
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(screen.getAllByRole('link')).toEqual([link]);
  expect(screen.queryByRole('button', { name: 'Not an app control' })).toBeNull();
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).not.toContain('###');
  expect(container.textContent).not.toContain('**');
});
