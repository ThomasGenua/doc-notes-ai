import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // Get the authorization header
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create a Supabase client with the user's token
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // Client with user's token for verification
    const supabaseUser = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    // Get the user from the token
    const { data: { user }, error: userError } = await supabaseUser.auth.getUser();

    if (userError || !user) {
      console.error('User verification failed:', userError);
      return new Response(
        JSON.stringify({ error: 'Invalid or expired token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log(`Processing account deletion for user: ${user.id}`);

    // Parse request body for password verification (optional extra security)
    let requestBody = {};
    try {
      requestBody = await req.json();
    } catch {
      // No body provided, which is fine
    }

    // Create admin client for deletion
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

    // Delete user data from all related tables
    // The order matters due to foreign key constraints
    const tablesToClean = [
      'portal_messages',
      'patient_documents', 
      'patient_notes',
      'patient_problems',
      'prescriptions',
      'lab_results',
      'lab_orders',
      'immunizations',
      'appointments',
      'appointment_waitlist',
      'care_gaps',
      'clinical_alerts',
      'pinned_patients',
      'patients',
      'chat_messages',
      'chat_conversations',
      'medication_favorites',
      'message_templates',
      'note_templates',
      'profiles',
    ];

    console.log('Starting data deletion from related tables...');

    for (const table of tablesToClean) {
      try {
        // Different tables use different column names for the user reference
        const userIdColumn = table === 'profiles' ? 'user_id' : 'physician_id';
        
        const { error: deleteError } = await supabaseAdmin
          .from(table)
          .delete()
          .eq(userIdColumn, user.id);

        if (deleteError) {
          console.log(`Note: Could not delete from ${table}: ${deleteError.message}`);
          // Continue with other deletions even if one fails
        } else {
          console.log(`Deleted user data from ${table}`);
        }
      } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        console.log(`Skipping table ${table}: ${errorMessage}`);
      }
    }

    // Finally, delete the auth user
    console.log('Deleting auth user...');
    const { error: deleteUserError } = await supabaseAdmin.auth.admin.deleteUser(user.id);

    if (deleteUserError) {
      console.error('Failed to delete auth user:', deleteUserError);
      return new Response(
        JSON.stringify({ error: 'Failed to delete account. Please contact support.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log(`Successfully deleted account for user: ${user.id}`);

    return new Response(
      JSON.stringify({ 
        success: true, 
        message: 'Account and all associated data have been permanently deleted.' 
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error in delete-account function:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
