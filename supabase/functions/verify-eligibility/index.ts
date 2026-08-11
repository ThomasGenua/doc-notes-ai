import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface EligibilityRequest {
  payerId: string;
  memberId: string;
  subscriberDob: string;
  serviceDate: string;
  serviceType?: string;
}

interface EligibilityResponse {
  success: boolean;
  status: 'active' | 'inactive' | 'unknown';
  memberId?: string;
  error?: string;
}

const NOT_CONFIGURED =
  "Eligibility verification is not configured. No clearinghouse or payer EDI 270/271 connection exists on this deployment, so coverage, copays and deductibles cannot be checked.";

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: "Invalid or expired token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body: EligibilityRequest = await req.json();
    const { payerId, memberId } = body;

    // Validate required fields
    if (!payerId || !memberId) {
      return new Response(
        JSON.stringify({
          success: false,
          status: 'unknown',
          error: 'Payer ID and Member ID are required'
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
      );
    }

    // There is no clearinghouse here, so the only honest answer is that the
    // check could not be performed. This function previously returned invented
    // coverage: a per-payer table of copays, deductibles and out-of-pocket
    // maximums, plus a group number built from Math.random(). Front-desk staff
    // quoted patients those amounts, and a patient could be told their
    // deductible was met and be billed for the whole visit instead.
    const response: EligibilityResponse = {
      success: false,
      status: 'unknown',
      memberId,
      error: NOT_CONFIGURED,
    };

    // Deliberately does not log memberId: an insurance member ID identifies a
    // patient, and function logs are not part of the PHI audit trail.
    console.log('Eligibility check refused, no clearinghouse configured');

    return new Response(
      JSON.stringify(response),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 501 }
    );

  } catch (error) {
    console.error('Eligibility verification error:', error);
    return new Response(
      JSON.stringify({
        success: false,
        status: 'unknown',
        error: 'Failed to verify eligibility'
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 500 }
    );
  }
});
