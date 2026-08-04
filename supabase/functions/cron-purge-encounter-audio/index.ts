// Deletes encounter recordings past their practice's retention period.
//
// The ambient scribe keeps the audio a note was generated from so the note can
// be checked against what was actually said. Nothing removed it except
// deleting the note, which meant the most identifying artefact in the chart —
// the patient's voice — accumulated indefinitely.
//
// Only physicians who have chosen a retention period are touched. A NULL
// setting means "keep", and this job skips them entirely rather than applying
// a default it invented. Destroying PHI on a number nobody chose is worse than
// keeping it.
//
// The transcript and the note are left alone. Those are the clinical record;
// the recording is the working material that produced it, and the point of a
// retention period is that the working material can go once the note is
// settled.
//
// Deletion is audited without any code here doing so: patient_notes is covered
// by the server-side PHI audit triggers, so nulling audio_path writes an
// update row naming the physician and patient.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

const BUCKET = "patient-documents";

/** Bounded so one run cannot hold a connection open against a large backlog. */
const MAX_PER_RUN = 500;

/** Constant-time compare so a wrong secret can't be recovered by timing the response. */
function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    // Fail closed: an unset CRON_SECRET disables the endpoint rather than
    // leaving a bulk PHI deletion reachable by any authenticated caller.
    const CRON_SECRET = Deno.env.get("CRON_SECRET");
    if (!CRON_SECRET || !secretMatches(req.headers.get("x-cron-secret"), CRON_SECRET)) {
      return json({ error: "Forbidden" }, 403);
    }

    // Reports what would be removed without removing it. This job destroys
    // PHI, so there has to be a way to see its effect before trusting it.
    const dryRun = new URL(req.url).searchParams.get("dryRun") === "true";

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Only physicians who have chosen a period. A NULL setting is not a
    // default to be filled in — it is an explicit "keep indefinitely".
    const { data: profiles, error: profileError } = await admin
      .from("profiles")
      .select("user_id, encounter_audio_retention_days")
      .not("encounter_audio_retention_days", "is", null);
    if (profileError) throw profileError;

    if (!profiles || profiles.length === 0) {
      return json({ purged: 0, physicians: 0, dryRun, note: "No retention periods configured." });
    }

    let purged = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const profile of profiles) {
      const days = profile.encounter_audio_retention_days as number;
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

      const { data: expired, error: selectError } = await admin
        .from("patient_notes")
        .select("id, audio_path")
        .eq("physician_id", profile.user_id)
        .not("audio_path", "is", null)
        .lt("created_at", cutoff)
        .limit(MAX_PER_RUN);

      if (selectError) {
        errors.push(`physician ${profile.user_id}: ${selectError.message}`);
        continue;
      }
      if (!expired || expired.length === 0) continue;

      if (dryRun) {
        purged += expired.length;
        continue;
      }

      for (const note of expired) {
        // Object first, then the row. The reverse order would drop the only
        // reference to the object on a failure and leak it in the bucket
        // forever; this way a failure leaves a row still pointing at audio
        // that is already gone, which the next run retries and playback
        // handles as a missing object.
        const { error: storageError } = await admin.storage
          .from(BUCKET)
          .remove([note.audio_path as string]);
        if (storageError) {
          failed++;
          errors.push(`note ${note.id}: ${storageError.message}`);
          continue;
        }

        const { error: updateError } = await admin
          .from("patient_notes")
          .update({ audio_path: null, audio_duration_seconds: null })
          .eq("id", note.id);
        if (updateError) {
          failed++;
          errors.push(`note ${note.id}: ${updateError.message}`);
          continue;
        }
        purged++;
      }
    }

    console.log(
      `cron-purge-encounter-audio: ${dryRun ? "would purge" : "purged"} ${purged}, failed ${failed}`,
    );

    return json({
      purged,
      failed,
      physicians: profiles.length,
      dryRun,
      // Truncated: a run against a large backlog could otherwise return
      // thousands of lines, and the log already has all of them.
      errors: errors.slice(0, 20),
      truncatedErrors: Math.max(0, errors.length - 20),
    });
  } catch (e) {
    console.error("cron-purge-encounter-audio error", e);
    return json({ error: e instanceof Error ? e.message : "unknown" }, 500);
  }
});
