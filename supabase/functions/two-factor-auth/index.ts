import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// TOTP implementation (RFC 6238)
function generateTOTPSecret(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let secret = '';
  const randomValues = new Uint8Array(32);
  crypto.getRandomValues(randomValues);
  for (let i = 0; i < 32; i++) {
    secret += chars[randomValues[i] % 32];
  }
  return secret;
}

function base32Decode(base32: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleanedInput = base32.toUpperCase().replace(/=+$/, '');
  
  const bytes: number[] = [];
  let buffer = 0;
  let bitsInBuffer = 0;

  for (const char of cleanedInput) {
    const value = alphabet.indexOf(char);
    if (value === -1) continue;
    
    buffer = (buffer << 5) | value;
    bitsInBuffer += 5;

    while (bitsInBuffer >= 8) {
      bitsInBuffer -= 8;
      bytes.push((buffer >> bitsInBuffer) & 0xff);
    }
  }

  return new Uint8Array(bytes);
}

async function generateHOTP(secret: string, counter: bigint): Promise<string> {
  const key = base32Decode(secret);
  
  // Convert counter to 8-byte buffer (big-endian)
  const counterBuffer = new ArrayBuffer(8);
  const counterView = new DataView(counterBuffer);
  counterView.setBigUint64(0, counter, false);

  // Create a new ArrayBuffer from the key to satisfy TypeScript
  const keyBuffer = new ArrayBuffer(key.length);
  const keyView = new Uint8Array(keyBuffer);
  keyView.set(key);

  // Import key for HMAC-SHA1
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBuffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );

  // Generate HMAC
  const hmac = await crypto.subtle.sign('HMAC', cryptoKey, counterBuffer);
  const hmacArray = new Uint8Array(hmac);

  // Dynamic truncation
  const offset = hmacArray[hmacArray.length - 1] & 0x0f;
  const code =
    ((hmacArray[offset] & 0x7f) << 24) |
    ((hmacArray[offset + 1] & 0xff) << 16) |
    ((hmacArray[offset + 2] & 0xff) << 8) |
    (hmacArray[offset + 3] & 0xff);

  // Get 6-digit code
  return String(code % 1000000).padStart(6, '0');
}

async function generateTOTP(secret: string, timeStep = 30): Promise<string> {
  const counter = BigInt(Math.floor(Date.now() / 1000 / timeStep));
  return generateHOTP(secret, counter);
}

async function verifyTOTP(secret: string, code: string, window = 1): Promise<boolean> {
  const timeStep = 30;
  const currentCounter = BigInt(Math.floor(Date.now() / 1000 / timeStep));
  
  // Check current and adjacent time windows
  for (let i = -window; i <= window; i++) {
    const counter = currentCounter + BigInt(i);
    const expectedCode = await generateHOTP(secret, counter);
    if (code === expectedCode) {
      return true;
    }
  }
  return false;
}

function generateBackupCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const randomBytes = new Uint8Array(4);
    crypto.getRandomValues(randomBytes);
    const code = Array.from(randomBytes)
      .map(b => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    codes.push(code.slice(0, 4) + '-' + code.slice(4, 8));
  }
  return codes;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // Get the authorization header
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'No authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Verify the JWT
    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: userError } = await supabase.auth.getUser(token);
    
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { action, code } = await req.json();

    switch (action) {
      case 'setup': {
        // Generate new TOTP secret
        const secret = generateTOTPSecret();
        
        // Create QR code data URL (otpauth URI)
        const issuer = 'docnotes.ai';
        const accountName = user.email || user.id;
        const otpauthUrl = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
        
        // Store the secret temporarily (not enabled yet)
        const { error: updateError } = await supabase
          .from('profiles')
          .update({ two_factor_secret: secret })
          .eq('user_id', user.id);

        if (updateError) {
          console.error('Error storing 2FA secret:', updateError);
          return new Response(
            JSON.stringify({ error: 'Failed to setup 2FA' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({ 
            success: true, 
            secret,
            otpauthUrl,
            message: 'Scan the QR code with your authenticator app'
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'verify-setup': {
        // Get the stored secret
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('two_factor_secret')
          .eq('user_id', user.id)
          .single();

        if (profileError || !profile?.two_factor_secret) {
          return new Response(
            JSON.stringify({ error: 'No 2FA setup in progress' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Verify the code
        const isValid = await verifyTOTP(profile.two_factor_secret, code);
        
        if (!isValid) {
          return new Response(
            JSON.stringify({ error: 'Invalid verification code' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Generate backup codes
        const backupCodes = generateBackupCodes(10);

        // Enable 2FA
        const { error: enableError } = await supabase
          .from('profiles')
          .update({ 
            two_factor_enabled: true,
            backup_codes: backupCodes
          })
          .eq('user_id', user.id);

        if (enableError) {
          return new Response(
            JSON.stringify({ error: 'Failed to enable 2FA' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({ 
            success: true, 
            backupCodes,
            message: '2FA enabled successfully'
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'verify': {
        // Get the user's 2FA settings
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('two_factor_secret, two_factor_enabled, backup_codes')
          .eq('user_id', user.id)
          .single();

        if (profileError || !profile?.two_factor_enabled || !profile?.two_factor_secret) {
          return new Response(
            JSON.stringify({ error: '2FA not enabled' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Try TOTP code first
        const isValidTOTP = await verifyTOTP(profile.two_factor_secret, code);
        
        if (isValidTOTP) {
          return new Response(
            JSON.stringify({ success: true, message: 'Code verified' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Try backup code
        const normalizedCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const formattedCode = normalizedCode.slice(0, 4) + '-' + normalizedCode.slice(4, 8);
        const backupCodes = profile.backup_codes || [];
        const backupIndex = backupCodes.indexOf(formattedCode);

        if (backupIndex !== -1) {
          // Remove used backup code
          backupCodes.splice(backupIndex, 1);
          await supabase
            .from('profiles')
            .update({ backup_codes: backupCodes })
            .eq('user_id', user.id);

          return new Response(
            JSON.stringify({ 
              success: true, 
              message: 'Backup code verified',
              usedBackupCode: true,
              remainingBackupCodes: backupCodes.length
            }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({ error: 'Invalid code' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'disable': {
        // Verify the code before disabling
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('two_factor_secret, two_factor_enabled')
          .eq('user_id', user.id)
          .single();

        if (profileError || !profile?.two_factor_enabled || !profile?.two_factor_secret) {
          return new Response(
            JSON.stringify({ error: '2FA not enabled' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const isValid = await verifyTOTP(profile.two_factor_secret, code);
        
        if (!isValid) {
          return new Response(
            JSON.stringify({ error: 'Invalid verification code' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Disable 2FA
        const { error: disableError } = await supabase
          .from('profiles')
          .update({ 
            two_factor_enabled: false,
            two_factor_secret: null,
            backup_codes: null
          })
          .eq('user_id', user.id);

        if (disableError) {
          return new Response(
            JSON.stringify({ error: 'Failed to disable 2FA' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({ success: true, message: '2FA disabled' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'status': {
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('two_factor_enabled')
          .eq('user_id', user.id)
          .single();

        return new Response(
          JSON.stringify({ 
            enabled: profile?.two_factor_enabled || false 
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'regenerate-backup': {
        // Verify the code before regenerating
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('two_factor_secret, two_factor_enabled')
          .eq('user_id', user.id)
          .single();

        if (profileError || !profile?.two_factor_enabled || !profile?.two_factor_secret) {
          return new Response(
            JSON.stringify({ error: '2FA not enabled' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const isValid = await verifyTOTP(profile.two_factor_secret, code);
        
        if (!isValid) {
          return new Response(
            JSON.stringify({ error: 'Invalid verification code' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Generate new backup codes
        const backupCodes = generateBackupCodes(10);

        const { error: updateError } = await supabase
          .from('profiles')
          .update({ backup_codes: backupCodes })
          .eq('user_id', user.id);

        if (updateError) {
          return new Response(
            JSON.stringify({ error: 'Failed to regenerate backup codes' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({ 
            success: true, 
            backupCodes,
            message: 'Backup codes regenerated'
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      default:
        return new Response(
          JSON.stringify({ error: 'Invalid action' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }
  } catch (error) {
    console.error('2FA Error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
