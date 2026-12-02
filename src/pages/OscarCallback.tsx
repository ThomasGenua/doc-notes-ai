import { useEffect, useState } from 'react';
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
    void api.oscar.callback({ state, oauthToken, oauthVerifier }).then(({ data, error }) => {
      if (error) setResult({ state: 'error', message: error.message });
      else setResult({ state: 'done', message: `Connected as ${data?.provider?.displayName ?? 'an OSCAR provider'}.` });
    });
  }, [loading, user, params]);

  if (!loading && !user) return <Navigate to="/auth" replace />;
  return <div className="flex min-h-dvh items-center justify-center workspace-canvas p-5"><Card className="w-full max-w-lg"><CardContent className="p-8 text-center">{isTest && <div className="mb-5 rounded-lg border border-sun-ink/30 bg-sun-wash p-3 text-sm font-medium text-sun-ink">Mock/Test OSCAR — no clinical system will be contacted.</div>}{result.state === 'working' ? <Loader2 className="mx-auto h-9 w-9 animate-spin text-primary" /> : result.state === 'done' ? <CheckCircle2 className="mx-auto h-10 w-10 text-primary" /> : <ShieldAlert className="mx-auto h-10 w-10 text-destructive" />}<h1 className="mt-5 text-xl font-semibold">{result.state === 'working' ? 'Authorizing OSCAR Pro' : result.state === 'done' ? 'OSCAR connected' : 'Connection not completed'}</h1><p className="mt-2 text-sm text-muted-foreground">{result.message}</p>{result.state !== 'working' && <Button asChild className="mt-6"><Link to="/app?view=settings">Return to Settings</Link></Button>}</CardContent></Card></div>;
}

