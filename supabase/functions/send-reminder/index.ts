import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { reminderId } = await req.json();
    if (!reminderId) throw new Error("reminderId is required");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    // Use the caller's own JWT (not the service-role key) so RLS restricts
    // this to reminders the authenticated physician actually owns.
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: "Invalid or expired token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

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

    // Marks the reminder failed and tells the caller why. Every early exit
    // below goes through here, so no path can leave a reminder reading "sent"
    // without something having actually been handed to a provider.
    const fail = async (message: string) => {
      await supabase
        .from("appointment_reminders")
        .update({ status: "failed", error_message: message })
        .eq("id", reminderId);

      return new Response(JSON.stringify({ success: false, error: message }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    };

    const channel = (reminder.channel ?? "email").toLowerCase();

    // SMS has no provider in this codebase at all — no Twilio, no dependency,
    // no credentials. Saying so is the only honest response.
    if (channel === "sms" || channel === "text") {
      return await fail("SMS delivery is not configured. No SMS provider is connected.");
    }

    if (!reminder.patient_email) {
      return await fail("No email address on file for this patient.");
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) {
      // Previously this path wrote status:'sent' with a timestamp and returned
      // success. A practice would watch a clean green reminder log while no
      // patient had ever been contacted, and read the resulting no-shows as
      // patients ignoring them.
      return await fail(
        "Email delivery is not configured. Set RESEND_API_KEY on this function to send reminders.",
      );
    }

    // Appointment time is what the patient actually needs; scheduled_for is
    // only when we intended to nudge them.
    let appointmentLine = "";
    if (reminder.appointment_id) {
      const { data: appt } = await supabase
        .from("appointments")
        .select("scheduled_at, appointment_type")
        .eq("id", reminder.appointment_id)
        .maybeSingle();
      if (appt?.scheduled_at) {
        appointmentLine = `\n\nAppointment: ${new Date(appt.scheduled_at).toLocaleString("en-CA", {
          dateStyle: "full",
          timeStyle: "short",
        })}${appt.appointment_type ? `\nType: ${appt.appointment_type}` : ""}`;
      }
    }

    const from = Deno.env.get("MAIL_FROM") ?? "GPTDoc <no-reply@gptdoc.example>";
    const emailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: reminder.patient_email,
        subject: "Appointment reminder",
        text:
          `Hello ${reminder.patient_name},\n\n` +
          `This is a reminder about your upcoming appointment.${appointmentLine}\n\n` +
          `If you need to reschedule, please contact the clinic.`,
      }),
    });

    if (!emailResponse.ok) {
      const detail = await emailResponse.text();
      console.error("send-reminder delivery failed:", emailResponse.status, detail);
      return await fail(`Delivery failed (${emailResponse.status}).`);
    }

    await supabase
      .from("appointment_reminders")
      .update({ status: "sent", sent_at: new Date().toISOString(), error_message: null })
      .eq("id", reminderId);

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("send-reminder error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : 'Unknown error' }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
