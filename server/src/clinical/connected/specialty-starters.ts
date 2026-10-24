/** Workflow scaffolds, not validated instruments, scoring systems or care protocols. */
export const SPECIALTY_STARTERS=[
  {key:'general-followup',name:'Primary care follow-up',specialty:'Primary care',
    questions:['What has changed since your last appointment?','Which concerns would you like to discuss?','What difficulties have you had following the agreed plan?']},
  {key:'function-followup',name:'Musculoskeletal function follow-up',specialty:'Musculoskeletal care',
    questions:['How have your usual activities changed since the last visit?','What has helped or been difficult with the agreed plan?','Which activities or goals would you like to discuss?']},
  {key:'wellbeing-followup',name:'Mental health visit preparation',specialty:'Mental health',
    questions:['What would you like your clinician to understand before your visit?','What changes in daily functioning would you like to discuss?','What support or questions would you like to discuss?']},
].map(item=>({...item,version:1,status:'draft',instructions:'Share what you would like discussed at your scheduled visit. This form is not monitored for emergencies or urgent concerns; contact the clinic separately. It does not change your existing care plan.',
  questions:item.questions.map((label,i)=>({key:`q${i+1}`,label})),
  staffPreparation:'Confirm the intended patient, preferred language, accessibility needs and appointment details. Do not interpret responses or recommend treatment.',
  followupInstructions:'The responsible clinician reviews the attributed responses, agrees the next action with the patient and chooses a due date. No automatic triage, scoring or screening interval.',
  limitation:'Draft English workflow scaffold. Not a validated questionnaire or guideline. Clinician adaptation, source/revision verification and review date are required before assignment.'}));
