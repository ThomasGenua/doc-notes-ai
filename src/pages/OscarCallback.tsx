import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export default function OscarCallback() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const [result, setResult] = useState<{ state: 'working' | 'done' | 'error'; message: string }>({ state: 'working', message: 'Completing OSCAR authorization…' });
  const exchange = useRef<{key:string; response:ReturnType<typeof api.oscar.callback>} | null>(null);
  const isTest = params.get('test') === '1';

  useEffect(() => {
    if (loading || !user) return;
    const state = params.get('state') ?? '';
    const oauthToken = params.get('oauth_token') ?? '';
    const oauthVerifier = params.get('oauth_verifier') ?? '';
    if (!state || !oauthToken || !oauthVerifier) {
      setResult({ state: 'error', message: 'OSCAR returned an incomplete authorization response.' });
      return;
    }
    const key = JSON.stringify([user.id,state,oauthToken,oauthVerifier]);
    if (exchange.current?.key !== key) {
      exchange.current = {key,response:api.oscar.callback({state,oauthToken,oauthVerifier})};
    }
    let active = true;
    void exchange.current.response.then(({ data, error }) => {
      if (!active) return;
      if (error) setResult({ state: 'error', message: error.message });
      else setResult({ state: 'done', message: `Connected as ${data?.provider?.displayName ?? 'an OSCAR provider'}.` });
    });
    return () => { active=false; };
  }, [loading, user, params]);

  if (!loading && !user) return <Navigate to="/auth" replace />;
  return <div className="flex min-h-dvh items-center justify-center bg-muted/30 p-5"><Card className="w-full max-w-lg"><CardContent className="p-8 text-center">{isTest && <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-amber-900">Mock/Test OSCAR — no clinical system will be contacted.</div>}{result.state === 'working' ? <Loader2 className="mx-auto h-9 w-9 animate-spin text-primary" /> : result.state === 'done' ? <CheckCircle2 className="mx-auto h-10 w-10 text-primary" /> : <ShieldAlert className="mx-auto h-10 w-10 text-destructive" />}<h1 className="mt-5 text-xl font-semibold">{result.state === 'working' ? 'Authorizing OSCAR Pro' : result.state === 'done' ? 'OSCAR connected' : 'Connection not completed'}</h1><p className="mt-2 text-sm text-muted-foreground">{result.message}</p>{result.state !== 'working' && <Button asChild className="mt-6"><Link to="/oscar/filing">Return to OSCAR filing</Link></Button>}</CardContent></Card></div>;
}

