# Health Canada: is this a medical device?

> **Status: draft for regulatory counsel. Not a determination, and not legal
> advice.**
>
> Written by reading the source, which is the half that can be established
> without a lawyer: what the software actually computes, what it sends where,
> and what it tells a clinician. The regulatory conclusion is counsel's, and the
> section references below must be checked against the current Act, Regulations
> and guidance before anyone relies on them.
>
> Every factual claim carries a file reference. Every gap is marked
> **NEEDS INPUT**. Nothing here is inferred from what the product intends to be.

Roadmap priority 7. Companion to `phipa-privacy-impact-assessment.md`.

## The framework, in outline

Medical devices in Canada are regulated under the *Food and Drugs Act* and the
*Medical Devices Regulations* (SOR/98-282), administered by Health Canada.
Software can be a device in its own right — "Software as a Medical Device" —
and Health Canada has published guidance on when it is and how it classifies
(Classes I through IV, with licensing obligations from Class II upward).

The question is not whether software touches health data. It is whether it has
a **medical purpose**: whether it is intended for diagnosis, treatment,
mitigation or prevention of a disease, or to be relied on for a clinical
decision. Record-keeping and administrative software generally is not a device;
software that produces a diagnosis or a treatment recommendation generally is.

Between those poles sits clinical decision support, where the usual question is
whether the clinician can independently review the basis for the software's
output rather than relying on it. That distinction is where this product sits,
and it is the reason this assessment matters.

**NEEDS INPUT / counsel:** confirm the current guidance version and its exact
wording, and whether Health Canada's position on decision-support software has
moved since. The analysis below is structured so that the facts stay valid even
if the framework wording changes.

## What the software actually does

### The documentation workflow — the part that ships

The pilot ships one workflow (`src/lib/viewReadiness.ts`): record an encounter,
have a note drafted from the transcript, let the clinician edit and approve it,
export it.

Facts relevant to the medical-purpose question:

| Fact | Where |
|---|---|
| The note is drafted from the clinician's own encounter transcript, not from the chart | `server/src/ai/registry.ts` `voice-to-note` |
| The system prompt instructs the model never to invent findings, vitals or diagnoses not stated or clearly implied | same |
| The draft lands in `pending_review` and requires an explicit human approval step | `src/components/medical/NoteDetailView.tsx` |
| The transcript is stored with the note, so the clinician can check the draft against what was said | `patient_notes.transcript` |
| A grounding check exists that compares the note against its transcript | `verify-note-grounding` |

That combination — output derived from the clinician's own words, an explicit
approval gate, and the source retained for review — is the shape that argues
**against** a medical purpose. The software transcribes and formats; the
clinician remains the author of the clinical content and cannot avoid reading
it before it is filed.

**This is the boundary the product should be claiming.** The rest of this
document is about the fact that it does not currently hold.

### The part that undercuts it

`server/src/ai/registry.ts` defines fifteen AI functions. Four of them are not
documentation:

| Function | What it produces |
|---|---|
| `differential-diagnosis` | Ranked differential diagnoses with probabilities, red flags and suggested workup |
| `treatment-suggestions` | Treatment recommendations |
| `clinical-decision-support` | Decision support output |
| `drug-interaction` | Interaction analysis |

`differential-diagnosis` returns structured output including `probability` per
diagnosis and `suggestedWorkup`. That is a clinical recommendation, produced by
a model, for a named patient — the patient's name, age, allergies, medications
and active problems are all in the prompt (`registry.ts:111`).

**These are reachable regardless of the pilot gate.** The gate in
`src/lib/viewReadiness.ts` hides *screens*. The API route accepts any function
in the registry with no per-function authorization at all:

```ts
// server/src/ai/routes.ts
if (!isAiFunction(name)) {
  return void response.status(404).json({ error: 'No such function' });
}
```

`isAiFunction` is a registry lookup. There is no check of what the deployment
is licensed or intended to offer. Any authenticated user can `POST
/ai/differential-diagnosis` today.

So the claim "this product drafts documentation and does not diagnose or
recommend treatment" is true of the user interface the pilot ships, and false
of the software. Hiding a screen is not a product boundary, and it is
especially not a regulatory one: what matters is what the software is capable
of and what it is represented as doing, not which buttons are currently
rendered.

## The recommendation

**Enforce the boundary on the server, not in the view layer.**

Concretely: an allowlist of AI functions the deployment offers, checked in
`server/src/ai/routes.ts` before the disclosure is written. A function outside
it answers 404 whether it exists in the registry or not — the same pattern
`server/src/data/rpc.ts` already uses for database functions, and for the same
reason.

The documentation set, by system prompt rather than by name:

| Function | Prompt describes it as |
|---|---|
| `voice-to-note` | Medical transcription; convert transcript to a structured note |
| `regenerate-soap-from-transcript` | Clinical documentation assistant; transcript to structured note |
| `refine-note` | Clinical documentation assistant; revise a note against its transcript |
| `diarize-transcript` | Medical transcription editor; split a transcript into speaker turns |
| `verify-note-grounding` | Clinical documentation auditor; check a note against its transcript |

**Two more need a decision rather than a default**, and grouping them with the
documentation set would have been an error:

- `clinical-documentation` is a *Clinical Documentation Improvement* function.
  Its prompt asks the model to find "undiagnosed conditions mentioned in
  passing" and "HCC/RAF-relevant conditions". Surfacing an undiagnosed
  condition is closer to diagnostic suggestion than to formatting, and HCC/RAF
  is US Medicare Advantage risk adjustment, which has no Canadian meaning
  (see also issue #10 on US code sets).
- `ai-coding-suggestions` proposes ICD-10-CM and CPT codes — again US code
  sets, and a diagnosis code attached to a record is a clinical assertion even
  when it arrives as billing support.

That makes the regulatory claim checkable rather than aspirational, and it
makes turning diagnosis support back on a deliberate, reviewable act rather
than a consequence of un-hiding a menu item.

This has not been implemented. It is a scope decision with regulatory weight
and belongs to whoever owns the submission, not to a refactor.

## Questions counsel needs answered, and what only you can answer

1. **What is the product represented as doing?** Regulatory classification
   follows the manufacturer's stated intended use as much as the code. The
   marketing site, the sales deck and the clinic-facing description all form
   part of that representation. **NEEDS INPUT:** the current intended-use
   statement, if one exists.
2. **Is the documentation workflow alone a device?** The argument above says
   no. Counsel should test it, particularly the transcription step: the
   transcript is generated by a model and becomes part of the clinical record.
3. **If the diagnosis functions stay, what class?** They produce
   recommendations for a named patient, which is likely to place them well
   above Class I, with licensing and quality-system obligations that follow.
4. **Does the AI eval harness constitute evidence?** `server/src/ai/evals`
   scores note quality against a corpus. If a submission is ever made, that is
   the beginning of a performance evidence base — worth knowing early whether
   it is the right shape.
5. **NEEDS INPUT:** who is the manufacturer of record, and in which
   jurisdictions is the product to be offered?

## What this document does not do

It does not classify the software, because that is a regulatory determination
and this is a reading of source code. It does not address Quebec, the EU MDR,
or the FDA. It does not cover the privacy analysis, which is in the companion
PHIPA document — though the two overlap at one point worth naming here:
identifiable patient information is transmitted to a third-party AI gateway
outside Canada, which is a privacy question and, if diagnosis functions remain,
a regulatory one too.
