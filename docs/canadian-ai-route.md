# Canadian AI route

`AI_CANADA_ROUTE=aws` sends note text and recordings to AWS in Canada for every
practice that is not a US one. One switch covers both, and every other AI
provider setting is ignored while it is on. Nothing fails over to another
provider: if AWS is unavailable, the AI request fails.

| | Service | Where |
|---|---|---|
| Notes and other text | Claude Sonnet 5.5 on Amazon Bedrock, through the Canada (`ca.`) inference profile | Called in Montréal (`ca-central-1`); AWS may run it there or in Calgary (`ca-west-1`) |
| Recordings | Amazon Transcribe streaming | Montréal (`ca-central-1`) |

The region and the `ca.` prefix are fixed in `server/src/ai/canada.ts`. The same
model under a `us.` or `global.` id can run outside Canada even when called from
Montréal, so the server refuses those.

## Set it up

1. In the AWS account, enable access to Claude Sonnet 5.5 in Bedrock.
2. Turn off AWS's use of your recordings. **By default Amazon Transcribe may keep
   voice input to improve the service and may store it in another region.** In AWS
   Organizations, attach an
   [AI services opt-out policy](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out.html)
   to this account.
3. Set Bedrock [data retention](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html)
   to `none` in `ca-central-1`. The setting is per region.
4. Give the server's AWS identity `bedrock:InvokeModel` on the `ca.` inference
   profile and on the model in both Canadian regions, and
   `transcribe:StartStreamTranscription`.
5. Complete the [privacy assessment](regulatory/phipa-privacy-impact-assessment.md)
   and the agreement with AWS. Save evidence of steps 2 and 3.
6. Set these, then restart the server:

   ```text
   AI_CANADA_ROUTE=aws
   AI_CANADA_DATA_TERMS_CONFIRMED=true
   AI_DATA_BOUNDARY_ACKNOWLEDGED=true
   ```

The server cannot check steps 2 and 3. Production refuses AI until the two
statements are `true`, and the consent screen does not say "in Canada" without
the first.

Patients whose AI consent was recorded under the cross-border notice must be
asked again, because the notice changes.

Before real visits, draft one note and transcribe one recording with synthetic
data, then run the [note quality evaluation](note-quality-evaluation.md).

## Limits

- **Languages:** English, French and Spanish audio. Other languages are refused
  before anything is sent.
- **Recordings:** the app's own format only (mono 16 kHz WAV). No speaker labels,
  timestamps or chart vocabulary yet.
- **Assistant replies** arrive all at once instead of word by word.
- **Cut-off answers** are reported as errors, never shown as a finished note.
- **Model choice:** AWS offers few models through Canada profiles, and newer ones
  may come late or not at all. AWS lists Sonnet 5.5 as available until at least
  2027-09-28. `AI_CANADA_MODEL_FLASH` and `AI_CANADA_MODEL_PRO` accept another
  `ca.anthropic.claude-` profile, such as `ca.anthropic.claude-haiku-5-5`.
- AWS is a US-owned company. Processing in Canada does not by itself settle
  questions about foreign access; that belongs in the privacy assessment.
