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
  planName?: string;
  memberId?: string;
  groupNumber?: string;
  effectiveDate?: string;
  terminationDate?: string;
  copay?: {
    office?: number;
    specialist?: number;
    urgent?: number;
    er?: number;
  };
  deductible?: {
    individual?: number;
    family?: number;
    remaining?: number;
  };
  outOfPocketMax?: {
    individual?: number;
    family?: number;
    remaining?: number;
  };
  coinsurance?: number;
  priorAuthRequired?: boolean;
  error?: string;
  /**
   * True when the figures above are sample data rather than a payer response.
   *
   * Set by the only code that knows, so it disappears on its own the day a
   * real clearinghouse is wired in. Every surface that renders these numbers
   * is expected to say so while it is true — a copay a clinician quotes to a
   * patient must not be one this function made up.
   */
  simulated?: boolean;
  notice?: string;
}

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
    const { payerId, memberId, subscriberDob, serviceDate, serviceType } = body;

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

    // No clearinghouse is connected. A real implementation would issue an EDI
    // 270 to Availity, Change Healthcare, or the payer directly and parse the
    // 271 that comes back.
    //
    // Until then the responses below are sample data, and they are labelled as
    // such in the payload rather than being returned as though a payer had
    // answered. The previous version was indistinguishable from a real
    // verification at every layer above it.
    
    const mockResponses: Record<string, Partial<EligibilityResponse>> = {
      'BCBS': {
        status: 'active',
        planName: 'Blue Cross Blue Shield PPO',
        copay: { office: 25, specialist: 40, urgent: 75, er: 250 },
        deductible: { individual: 1500, family: 3000, remaining: 750 },
        outOfPocketMax: { individual: 6000, family: 12000, remaining: 4500 },
        coinsurance: 20,
        priorAuthRequired: false,
      },
      'AETNA': {
        status: 'active',
        planName: 'Aetna HMO Select',
        copay: { office: 20, specialist: 35, urgent: 50, er: 200 },
        deductible: { individual: 1000, family: 2000, remaining: 500 },
        outOfPocketMax: { individual: 5000, family: 10000, remaining: 3500 },
        coinsurance: 15,
        priorAuthRequired: true,
      },
      'UNITED': {
        status: 'active',
        planName: 'UnitedHealthcare Choice Plus',
        copay: { office: 30, specialist: 50, urgent: 100, er: 300 },
        deductible: { individual: 2000, family: 4000, remaining: 1500 },
        outOfPocketMax: { individual: 8000, family: 16000, remaining: 6000 },
        coinsurance: 25,
        priorAuthRequired: false,
      },
      'MEDICARE': {
        status: 'active',
        planName: 'Medicare Part B',
        copay: { office: 0, specialist: 0, urgent: 0, er: 0 },
        deductible: { individual: 226, family: 0, remaining: 0 },
        outOfPocketMax: { individual: 0, family: 0, remaining: 0 },
        coinsurance: 20,
        priorAuthRequired: false,
      },
    };

    // Find matching mock data or return generic response
    const payerKey = Object.keys(mockResponses).find(key => 
      payerId.toUpperCase().includes(key)
    );

    // An unrecognised payer returns 'unknown' and no figures. It used to fall
    // through to a generic 'active' plan with a $25 copay, which told the
    // clinician the patient had verified coverage for a payer nothing here has
    // ever heard of — the worst answer available, because it is confident.
    if (!payerKey) {
      return new Response(
        JSON.stringify({
          success: true,
          status: 'unknown',
          memberId,
          simulated: true,
          notice:
            'No clearinghouse is connected and this payer has no sample response. ' +
            'Coverage could not be determined — verify with the payer directly.',
        } satisfies EligibilityResponse),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const mockData = mockResponses[payerKey];

    const response: EligibilityResponse = {
      success: true,
      status: mockData.status || 'unknown',
      memberId,
      // groupNumber used to be 'GRP' + a random string, so a clinician saw a
      // plausible group number that meant nothing and changed on every check.
      // Omitted rather than invented.
      effectiveDate: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      ...mockData,
      simulated: true,
      notice:
        'Sample data — no clearinghouse is connected. Do not quote these ' +
        'amounts to a patient without verifying with the payer.',
    };

    console.log('Eligibility check completed (simulated):', {
      payerId,
      memberId,
      status: response.status,
    });

    return new Response(
      JSON.stringify(response),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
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
