# Switch root route off Demo Mode → require Lovable Cloud auth

Right now visiting `/` auto-flips visitors into demo mode (mock data, nothing saved). You want the app to require a real Lovable Cloud account at the root, while keeping a way to preview without signing up.

## Behavior after this change

- `/` → if signed in, load the real app with their Lovable Cloud data. If not signed in, redirect to `/auth`.
- `/auth` → unchanged (Email + Password, Google, Magic Link).
- Demo mode → no longer auto-triggers. Available only as an explicit "Try the demo" button on `/auth` and `/landing` for people who want to look around.
- The yellow "Demo Mode — data is not saved" banner only appears when a user explicitly enters demo mode.

## Changes

1. **`src/hooks/useDemoMode.tsx`** — remove the auto-opt-in. Initial state defaults to `false`. Clear any legacy `demo_mode` localStorage flag from prior visits so returning users get the real auth flow.

2. **`src/pages/Index.tsx`**
   - Remove the `useEffect` that calls `enterDemoMode()` for unauthenticated visitors.
   - After `authLoading` resolves, if there is no `user` and no explicit demo mode → `<Navigate to="/auth" replace />`.
   - Drop the `showDemoFallback` safety net (no longer needed).

3. **`src/pages/Auth.tsx`** — keep/add a small "Continue in demo mode" link that calls `enterDemoMode()` then routes to `/app`, so the demo is still reachable but opt-in only.

4. **`src/pages/Landing.tsx`** — change the "Try Demo" CTA (if it currently relies on auto-demo) to explicitly call `enterDemoMode()` before navigating to `/app`.

## Notes

- All your existing tables, RLS, and edge functions already work with authenticated users — no migration needed.
- Anyone currently signed in keeps their session; only the unauthenticated auto-demo path is removed.
- If you'd rather kill demo mode entirely (no opt-in either), say the word and I'll strip the provider and routes too.

Approve and I'll apply the edits.
