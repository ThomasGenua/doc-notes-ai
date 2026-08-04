import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

/**
 * Resolving the caller of an edge function.
 *
 * Most functions here inline this block. Four did not resolve the caller at
 * all: `verify_jwt` defaults on, so the platform checked that *a* valid token
 * was present, but the function never asked *whose*. That is enough to keep
 * strangers out and not enough to attribute anything — which is why those four
 * could not record a PHI disclosure even in principle. There was no physician
 * to name.
 *
 * The returned client carries the caller's JWT, so anything done through it is
 * still subject to RLS. That matters for the disclosure audit specifically:
 * `log_phi_disclosure` uses auth.uid() to decide whose audit chain a row joins,
 * and a service-role client would let the caller name someone else.
 */
export interface AuthenticatedCaller {
  user: { id: string };
  client: SupabaseClient;
}

/**
 * Returns the caller, or a 401 Response the handler must return.
 *
 * The union is deliberate: `if (caller instanceof Response) return caller;` is
 * one line and the type system will not let the user be read without it.
 */
export async function authenticate(
  req: Request,
  corsHeaders: Record<string, string>,
): Promise<AuthenticatedCaller | Response> {
  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'Missing authorization header' }, 401);

  const client = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  );

  const { data: { user } } = await client.auth.getUser();
  if (!user) return json({ error: 'Invalid or expired token' }, 401);

  return { user, client };
}
