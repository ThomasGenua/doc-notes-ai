/**
 * One synthetic encounter, used to preview a note style before it is saved.
 *
 * A style preference is unreviewable in the abstract. "Brief" and "bullets"
 * describe a difference nobody can picture, and the alternative to a preview is
 * for a clinician to find out on a real patient — change the setting, see it
 * next Tuesday, discover it dropped the negatives they rely on, and have a
 * signed note in the chart by then.
 *
 * Deliberately the *same* encounter every time. A preview generated from
 * whatever the clinician last recorded would compare two styles on two
 * different consultations, which measures the consultation. Holding the
 * transcript fixed is what makes the before-and-after diff readable as the
 * effect of the setting.
 *
 * Entirely invented. No patient, no clinician, no clinic, and it never touches
 * a chart: the preview is sent with no patient id, so nothing about it is
 * filed, attached, or attributable to anyone.
 *
 * Written the way transcription actually arrives — one microphone, no
 * punctuation the speaker did not make audible, a self-correction left in —
 * because a preview generated from clean prose would flatter the style and
 * misrepresent what a real encounter produces.
 *
 * It carries, on purpose, one of each thing a style change puts at risk: a dose
 * with a frequency, a pertinent negative, a hedge, a measurement, and a second
 * problem that a "brief" note is tempted to drop.
 */

export const STYLE_PREVIEW_TRANSCRIPT = `
clinician morning come on in what's been going on
patient it's this cough it's been about ten days now and it's not shifting
clinician any fever
patient no I don't think so I did feel a bit hot on the weekend but I never took my temperature
clinician any chest pain or breathlessness
patient no pain no I'm not short of breath at all I can still do the stairs fine
clinician bringing anything up
patient a bit of yellowy stuff in the mornings
clinician okay and you're still on the ramipril
patient yes five milligrams every morning
clinician right let me have a listen deep breaths for me
clinician chest is clear both sides no crackles no wheeze temperature is thirty seven point one sats are ninety eight on room air blood pressure one thirty two over eighty
patient is it a chest infection
clinician it doesn't look like one to me the chest is clear so this is most likely a post viral cough sorry I should say I'd want to keep an eye on it rather than treat it today
patient so no antibiotics
clinician not today no they wouldn't help a viral cough and they'd give you side effects for nothing if it's still going in another two weeks or if you spike a fever or start getting short of breath then come straight back
patient okay
clinician the other thing while you're here your blood pressure has been creeping up we said last time we'd recheck it we're at one thirty two over eighty today which is fine so let's leave the ramipril where it is and recheck in three months
patient that's fine
clinician and I'll book you a follow up in three months for the blood pressure
`.trim();

/** Shown above the preview so nobody mistakes it for their own recording. */
export const STYLE_PREVIEW_CAPTION =
  'A fixed, invented encounter — no patient is involved and nothing is saved to a chart. The same transcript is used every time so the two notes differ only by style.';
