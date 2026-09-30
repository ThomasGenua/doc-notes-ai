import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { PlayCircle, X, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DemoExplainer, DemoLimitsNotice } from '@/components/DemoExplainer';
import { useDemoMode } from '@/hooks/useDemoMode';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';

/**
 * Persistent demo banner plus the listener that turns a blocked demo write
 * into a single readable toast instead of a silent permission failure.
 */
export function DemoBanner() {
  const { isDemoMode, exitDemoMode } = useDemoMode();
  const { toast } = useToast();
  const ui = useUiTranslation();

  useEffect(() => {
    if (!isDemoMode) return;
    let last = 0;
    const onBlocked = () => {
      // Views often fire several writes at once; one toast is enough.
      if (Date.now() - last < 3000) return;
      last = Date.now();
      toast({ title: ui('Demo mode'), description: ui("Demo mode — changes aren't saved. Create an account to save your work.") });
    };
    window.addEventListener('gptdoc:demo-write-blocked', onBlocked);
    return () => window.removeEventListener('gptdoc:demo-write-blocked', onBlocked);
  }, [isDemoMode, toast, ui]);

  if (!isDemoMode) return null;

  return (
    <div className="relative z-50 shrink-0 bg-primary/10 backdrop-blur border-b border-primary/20 px-3 pb-2 pt-safe flex flex-wrap items-center gap-x-3 gap-y-2">
      <PlayCircle className="w-4 h-4 text-primary shrink-0" />
      <p className="text-xs sm:text-sm text-foreground flex-1 min-w-[12rem]">
        <span className="font-medium">{ui('Demo mode')}</span> — {ui('sample patients and data. Nothing you change is saved.')}
      </p>
      <Dialog>
        <DialogTrigger asChild>
          <Button size="sm" variant="ghost" className="h-7 text-xs">
            <Info className="w-3 h-3 mr-1" /> {ui("What's this?")}
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{ui('Demo mode vs. a real account')}</DialogTitle>
            <DialogDescription>
              {ui("You're browsing a fictional sample practice. No real patient data is involved and nothing is stored.")}
            </DialogDescription>
          </DialogHeader>
          <DemoExplainer />
          <DemoLimitsNotice />
          <Button asChild className="w-full">
            <Link to="/auth?mode=signup">{ui('Create account')}</Link>
          </Button>
        </DialogContent>
      </Dialog>
      <Button asChild size="sm" className="h-7 text-xs">
        <Link to="/auth?mode=signup">{ui('Create account')}</Link>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        onClick={() => {
          exitDemoMode();
          window.location.href = '/auth';
        }}
      >
        <X className="w-3 h-3 mr-1" /> {ui('Exit demo')}
      </Button>
    </div>
  );
}

