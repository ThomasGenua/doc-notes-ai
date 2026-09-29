/**
 * Saving an insurance plan, and keeping exactly one of a patient's plans primary.
 *
 * The first plan a patient ever had could not be saved. The form cleared the
 * other primaries BEFORE saving, excluding "the plan being edited" — and for a
 * new plan there is none, so it sent `id <> ''`, which the database rejects as
 * an invalid uuid. Every first insurance failed with "Failed to update primary
 * insurance", and the plan the clinician typed was lost.
 *
 * So: save first, and clear the other primaries afterwards, excluding the id
 * that was just saved. There is always a real id to exclude, for an edit and
 * for a new plan alike. If the second step fails the plan IS saved, and the
 * caller is told exactly that, rather than being told nothing was.
 */
export interface InsuranceWrite {
  is_primary: boolean;
  [column: string]: unknown;
}

interface Failure {
  error: { message: string } | null;
}

/** The slice of the query builder this needs; the app's client satisfies it. */
export interface InsuranceClient {
  from(table: 'patient_insurance'): {
    insert(values: InsuranceWrite): {
      select(columns: string): {
        single(): PromiseLike<{ data: { id: string } | null; error: { message: string } | null }>;
      };
    };
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): PromiseLike<Failure> & {
        neq(column: string, value: string): PromiseLike<Failure>;
      };
    };
  };
}

export type InsuranceSaveResult =
  | { stage: 'done'; id: string }
  /** Nothing was written. */
  | { stage: 'save' }
  /** The plan was saved, but another plan is still marked primary. */
  | { stage: 'primary'; id: string };

export async function saveInsurance(
  client: InsuranceClient,
  input: { patientId: string; editingId: string | null; values: InsuranceWrite },
): Promise<InsuranceSaveResult> {
  let id: string;

  if (input.editingId) {
    const { error } = await client.from('patient_insurance').update(input.values).eq('id', input.editingId);
    if (error) return { stage: 'save' };
    id = input.editingId;
  } else {
    const { data, error } = await client.from('patient_insurance').insert(input.values).select('id').single();
    if (error || !data) return { stage: 'save' };
    id = data.id;
  }

  if (input.values.is_primary) {
    const { error } = await client
      .from('patient_insurance')
      .update({ is_primary: false })
      .eq('patient_id', input.patientId)
      .neq('id', id);
    if (error) return { stage: 'primary', id };
  }

  return { stage: 'done', id };
}
