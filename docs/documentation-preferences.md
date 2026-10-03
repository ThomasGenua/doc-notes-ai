# Approved documentation preferences

On a scribe-generated saved note, expand **Documentation preferences** beneath
the clinical note editor. **Check presentation edits** compares the original AI
draft with the current editor text in the browser. It submits only supported
presentation rule IDs; it does not submit either text for learning.

Supported observations are deliberately narrow:

- Add at least three bullet markers while preserving the complete word sequence,
  or remove at least three markers to return to prose.
- In an explicitly English note, expand BP, HR and RR to blood pressure, heart
  rate and respiratory rate. Every other word, measurement and unit must match.

Changes to diagnoses, patient names, doses, negatives, uncertainty, attribution,
arbitrary abbreviations or general wording do not qualify. Changing clinical
content alongside formatting also disqualifies the comparison. Existing note
style, terminology dictionary and reusable phrases remain the controls for
other presentation choices.

Check the same presentation edit in two different notes with the same ordered
section headings and declared note language. Rechecking or saving one note
multiple times contributes only one observation. **Approve for this structure**
then becomes available. No preference is enabled by an observation alone.

Approved rules affect subsequent `voice-to-note` requests, including the live
draft, only when the section structure and declared output language match.
Section-scoped format takes precedence over the general note-format preference.
The existing house-style preservation instruction accompanies every rule: keep
facts, medication details, negatives, uncertainty and attribution; exceed the
presentation preference if necessary. Vital-name expansion additionally excludes
ambiguous abbreviations. The system does not mechanically replace chart text.

Existing notes, signed records, addenda, refinement requests, regeneration of
an existing note and patient-facing documents are not rewritten by changing a
preference. Disable, enable, undo the previous enable/disable state, or delete
a preference from a note with the same structure/language. Deleting also clears
that rule's observations for this scope. Unapproved suggestions can be dismissed
to clear their observations. Changes use record ID, optimistic
version and a retry ID to reject stale tabs and recover ambiguous responses.

The two physician-scoped tables store rule IDs, enable state, version, hashes of
the heading structure and encounter identity, and timestamps. They contain no
note text, raw headings, patient names or arbitrary learned phrases, and are not
exposed through generic table endpoints. Account deletion clears them. A clinician
can hold up to 200 preferences and 2,000 distinct observations; delete unused
preferences or dismiss suggestions to clear their associated observations.

Apply `0037_documentation_preferences.sql` before starting the updated API.
Generation refuses to continue if approved preferences cannot be read, rather
than silently ignoring settings. Automated checks cover local detection,
explicit approval, independent encounters, retries, stale record versions,
physician isolation, scope/language matching and preservation instructions.
These checks do not demonstrate that a live model always obeys a presentation
instruction. Use the existing style evaluations and clinician pilot before
claiming measured model performance.
