import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Risk calculation formulas
function calculateASCVD(params: {
  age: number;
  gender: string;
  race: string;
  totalCholesterol: number;
  hdl: number;
  systolicBP: number;
  onBPMeds: boolean;
  diabetic: boolean;
  smoker: boolean;
}): { score: number; riskLevel: string } {
  // Simplified ASCVD calculation (Pooled Cohort Equations)
  // In production, use full PCE formulas
  const { age, gender, totalCholesterol, hdl, systolicBP, onBPMeds, diabetic, smoker } = params;
  
  let baseRisk = 0;
  
  // Age factor
  if (age >= 40 && age < 50) baseRisk += 2;
  else if (age >= 50 && age < 60) baseRisk += 5;
  else if (age >= 60 && age < 70) baseRisk += 10;
  else if (age >= 70) baseRisk += 15;
  
  // Cholesterol factors
  if (totalCholesterol > 240) baseRisk += 3;
  else if (totalCholesterol > 200) baseRisk += 1;
  
  if (hdl < 40) baseRisk += 2;
  else if (hdl < 50) baseRisk += 1;
  
  // BP factor
  if (systolicBP >= 160) baseRisk += 4;
  else if (systolicBP >= 140) baseRisk += 2;
  else if (systolicBP >= 130) baseRisk += 1;
  
  if (onBPMeds) baseRisk += 1;
  if (diabetic) baseRisk += 4;
  if (smoker) baseRisk += 3;
  
  // Gender adjustment
  if (gender?.toLowerCase() === 'male') baseRisk *= 1.2;
  
  const score = Math.min(Math.round(baseRisk * 10) / 10, 100);
  
  let riskLevel = 'low';
  if (score >= 20) riskLevel = 'high';
  else if (score >= 7.5) riskLevel = 'intermediate';
  else if (score >= 5) riskLevel = 'borderline';
  
  return { score, riskLevel };
}

function calculateCKDProgression(params: {
  eGFR: number;
  proteinuria: number;
  age: number;
  diabetic: boolean;
  hypertensive: boolean;
}): { score: number; riskLevel: string; stage: string } {
  const { eGFR, proteinuria, diabetic, hypertensive } = params;
  
  // CKD Stage
  let stage = 'G1';
  if (eGFR < 15) stage = 'G5';
  else if (eGFR < 30) stage = 'G4';
  else if (eGFR < 45) stage = 'G3b';
  else if (eGFR < 60) stage = 'G3a';
  else if (eGFR < 90) stage = 'G2';
  
  let riskScore = 0;
  
  // eGFR contribution
  if (eGFR < 30) riskScore += 40;
  else if (eGFR < 45) riskScore += 25;
  else if (eGFR < 60) riskScore += 15;
  else if (eGFR < 90) riskScore += 5;
  
  // Proteinuria contribution
  if (proteinuria > 300) riskScore += 30;
  else if (proteinuria > 30) riskScore += 15;
  
  if (diabetic) riskScore += 15;
  if (hypertensive) riskScore += 10;
  
  const score = Math.min(riskScore, 100);
  
  let riskLevel = 'low';
  if (score >= 50) riskLevel = 'high';
  else if (score >= 25) riskLevel = 'moderate';
  
  return { score, riskLevel, stage };
}

function calculateFallRisk(params: {
  age: number;
  previousFalls: number;
  mobilityIssues: boolean;
  medications: number;
  cognitiveImpairment: boolean;
  visionProblems: boolean;
}): { score: number; riskLevel: string } {
  const { age, previousFalls, mobilityIssues, medications, cognitiveImpairment, visionProblems } = params;
  
  let score = 0;
  
  if (age >= 80) score += 3;
  else if (age >= 70) score += 2;
  else if (age >= 65) score += 1;
  
  score += Math.min(previousFalls * 2, 6);
  
  if (mobilityIssues) score += 2;
  if (medications >= 4) score += 2;
  if (cognitiveImpairment) score += 2;
  if (visionProblems) score += 1;
  
  let riskLevel = 'low';
  if (score >= 8) riskLevel = 'high';
  else if (score >= 4) riskLevel = 'moderate';
  
  return { score, riskLevel };
}

serve(async (req) => {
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

    const { riskType, params } = await req.json();

    if (!riskType || !params) {
      return new Response(JSON.stringify({ error: "Missing riskType or params" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("Calculating risk:", riskType);

    let result;
    const factors: string[] = [];

    switch (riskType) {
      case 'ascvd':
        result = calculateASCVD(params);
        if (params.smoker) factors.push('Active smoker');
        if (params.diabetic) factors.push('Diabetes mellitus');
        if (params.systolicBP >= 140) factors.push('Hypertension');
        if (params.totalCholesterol > 240) factors.push('Hypercholesterolemia');
        if (params.hdl < 40) factors.push('Low HDL');
        break;
        
      case 'ckd':
        result = calculateCKDProgression(params);
        if (params.eGFR < 60) factors.push(`CKD Stage ${result.stage}`);
        if (params.proteinuria > 30) factors.push('Proteinuria');
        if (params.diabetic) factors.push('Diabetic nephropathy risk');
        if (params.hypertensive) factors.push('Hypertensive nephropathy risk');
        break;
        
      case 'fall':
        result = calculateFallRisk(params);
        if (params.previousFalls > 0) factors.push(`${params.previousFalls} previous fall(s)`);
        if (params.mobilityIssues) factors.push('Mobility impairment');
        if (params.medications >= 4) factors.push('Polypharmacy');
        if (params.cognitiveImpairment) factors.push('Cognitive impairment');
        break;
        
      default:
        return new Response(JSON.stringify({ error: `Unknown risk type: ${riskType}` }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    }

    console.log("Risk calculation complete:", result);

    return new Response(JSON.stringify({ 
      ...result, 
      factors,
      calculatedAt: new Date().toISOString() 
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Risk calculator error:", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
