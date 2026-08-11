// The CORS preamble every function returns, in one place.
//
// Two functions previously imported this from 'npm:@supabase/supabase-js@2/cors'.
// That subpath is real, but the specifier form is not viable here: this
// repository has a package.json at its root, which puts Deno into node
// compatibility mode, and in that mode an `npm:` specifier is resolved out of
// node_modules rather than Deno's own cache. The edge-function CI job only
// runs `deno check` — it has no reason to install npm dependencies — so the
// import failed there with "Could not find "@supabase/supabase-js" in a
// node_modules folder", which is what took CI red the first time it ever ran.
//
// A four-line object is not worth a dependency that resolves differently
// depending on whether someone happened to run npm install first. The other
// twenty-two functions each declare these headers inline; this module exists
// so the two that wanted to share them can, without reaching off-machine.
export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
