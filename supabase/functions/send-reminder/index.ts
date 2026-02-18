import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { reminderId } = await req.json();
    if (!reminderId) throw new Error("reminderId is required");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    const { data: reminder, error: fetchError } = await supabase
      .from("appointment_reminders")
      .select("*")
      .eq("id", reminderId)
      .single();

    if (fetchError || !reminder) {
      return new Response(JSON.stringify({ error: "Reminder not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Simulate sending - in production, integrate with email/SMS provider
    const hasContact = reminder.patient_email || reminder.patient_phone;
    
    if (!hasContact) {
      await supabase
        .from("appointment_reminders")
        .update({ status: "failed", error_message: "No contact information available" })
        .eq("id", reminderId);

      return new Response(JSON.stringify({ success: false, error: "No contact info" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Mark as sent (simulated)
    await supabase
      .from("appointment_reminders")
      .update({ status: "sent", sent_at: new Date().toISOString(), error_message: null })
      .eq("id", reminderId);

    console.log(`Reminder sent to ${reminder.patient_name} via ${reminder.channel}`);

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("send-reminder error:", e);
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
