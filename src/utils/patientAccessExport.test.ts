import { beforeEach, describe, expect, it, vi } from 'vitest';
const apiPost = vi.fn();
vi.mock('@/lib/api/client', () => ({ apiPost: (...args: unknown[]) => apiPost(...args) }));
import { buildPatientAccessBundle, bundleToMarkdown, type PatientAccessBundle } from './patientAccessExport';
beforeEach(() => apiPost.mockReset());
describe('patient export client', () => {
  it('does not substitute empty data after errors', async () => {
    apiPost.mockResolvedValue({ data: null, error: { message: 'Unavailable' } });
    await expect(buildPatientAccessBundle('patient')).rejects.toThrow('Unavailable');
  });
  it('requests one server-scoped snapshot', async () => {
    const bundle = { schema_version: '2.0' };
    apiPost.mockResolvedValue({ data: bundle, error: null });
    expect(await buildPatientAccessBundle('id/other')).toBe(bundle);
    expect(apiPost).toHaveBeenCalledWith('/patients/id%2Fother/access-export', {});
  });
  it('escapes clinical markdown and lists history and scope limitations', () => {
    const bundle: PatientAccessBundle = {
      generated_at: '2026-09-19', schema_version: '2.0', patient: { first_name: '<script>', last_name: '**Name**' },
      allergies: ['latex'], problems: [], medications: [], vitals: [], lab_orders: [], lab_results: [], immunizations: [], notes: [], appointments: [], documents_manifest: [], insurance: [], care_plans: [],
      instructions: [], instruction_versions: [], instruction_reviews: [], instruction_drafts: [], note_revisions: [], note_addenda: [{ body: '[link](https://example.test)' }], note_cosignatures: [],
      manifest: { snapshot: 'repeatable-read', counts: {}, included_tables: ['patient_notes'], exclusions: ['Attachment contents'] },
    };
    const markdown = bundleToMarkdown(bundle);
    expect(markdown).toContain('\\<script\\>');
    expect(markdown).toContain('\\[link\\]');
    expect(markdown).toContain('Not included: Attachment contents');
    expect(markdown).toContain('Note addenda (1)');
    expect(markdown).toContain('- latex');
    expect(markdown).not.toContain('HIPAA');
  });
});
