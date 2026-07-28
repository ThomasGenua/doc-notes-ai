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

    // In a production environment, this would make a real API call to a clearinghouse
    // such as Availity, Change Healthcare, or directly to the payer's EDI 270/271 endpoint
    
    // For demonstration, we'll return mock data based on the payer ID
    // This simulates what a real eligibility response would look like
    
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

    const mockData = payerKey ? mockResponses[payerKey] : {
      status: 'active' as const,
      planName: 'Standard Health Plan',
      copay: { office: 25, specialist: 40, urgent: 75, er: 250 },
      deductible: { individual: 1500, family: 3000, remaining: 1000 },
      outOfPocketMax: { individual: 6000, family: 12000, remaining: 5000 },
      coinsurance: 20,
      priorAuthRequired: false,
    };

    const response: EligibilityResponse = {
      success: true,
      status: mockData.status || 'active',
      memberId,
      groupNumber: 'GRP' + Math.random().toString(36).substring(7).toUpperCase(),
      effectiveDate: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      ...mockData,
    };

    console.log('Eligibility check completed:', { payerId, memberId, status: response.status });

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
