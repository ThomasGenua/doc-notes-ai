import type { IntakeKey } from './connectedWorkflows';
import type { Translate } from './uiMessages';

/** Literal catalog keys, so the translation check can see every label. */
export const intakeFieldLabel = (key: IntakeKey, ui: Translate) => {
  switch (key) {
    case 'concerns': return ui('Main concerns');
    case 'timeline': return ui('When symptoms started and how they changed');
    case 'medications': return ui('Medicines you report taking');
    case 'allergies': return ui('Allergies you report');
    case 'changes': return ui('Other changes since your last visit');
    case 'questions': return ui('Questions for your clinician');
  }
};
