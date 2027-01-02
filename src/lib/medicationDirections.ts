import type { DirectionChange } from '../../server/src/shared/medicationDirections';
export * from '../../server/src/shared/medicationDirections';

export const directionLabels: Record<DirectionChange, string> = {
  dose: 'Dose or strength',
  action: 'Medication action',
  route: 'Route of administration',
  frequency: 'Dosing frequency',
  timing: 'Timing',
  duration: 'Duration',
  prn: 'As-needed use',
  count: 'Number of mentions',
  multiple: 'Multiple directions',
  added: 'Added to draft',
  missing: 'Missing from draft',
};
