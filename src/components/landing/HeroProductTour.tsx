import { useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, Circle, FileText, Mic, Pause, Play, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const steps = [
  { icon: Mic, title: 'Ambient scribe', subtitle: 'Capture the visit', kind: 'scribe' },
  { icon: FileText, title: 'Structured note', subtitle: 'Review the draft', kind: 'note' },
  { icon: CalendarDays, title: 'Clinical day', subtitle: 'Track every visit', kind: 'day' },
  { icon: ShieldCheck, title: 'Doctor review', subtitle: 'Approve before export', kind: 'review' },
] as const;

function TourPanel({ kind }: { kind: (typeof steps)[number]['kind'] }) {
  if (kind === 'scribe') return <div className="space-y-5 p-6"><div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75"/><span className="relative inline-flex h-2 w-2 rounded-full bg-destructive"/></span>Recording · 08:42</div><div className="flex h-12 items-end gap-1">{[8,18,30,22,38,16,28,42,20,34,14,26,36,18,10].map((height,index)=><span key={index} className="w-1.5 animate-pulse rounded-full bg-primary/70" style={{height,animationDelay:`${index*70}ms`}}/>)}</div><div className="rounded-xl bg-muted/50 p-4 text-sm leading-6"><span className="text-muted-foreground">Transcript · </span>Patient reports improved breathing since the medication adjustment…</div></div>;
  if (kind === 'note') return <div className="space-y-3 p-6"><p className="text-xs text-muted-foreground">SOAP draft generated</p>{[['Subjective','Symptoms improving; no new concerns.'],['Assessment','Response to therapy remains favourable.'],['Plan','Continue treatment and review in four weeks.']].map(([title,text])=><div key={title} className="rounded-xl border border-border p-3"><p className="text-xs font-semibold text-primary">{title}</p><p className="mt-1 text-sm text-muted-foreground">{text}</p></div>)}</div>;
  if (kind === 'day') return <div className="space-y-2 p-6"><p className="mb-4 text-xs text-muted-foreground">Today · 8 visits</p>{[['09:00','A. Morgan','Note signed'],['09:30','J. Patel','Ready to review'],['10:15','S. Williams','Transcribing'],['11:00','R. Chen','Upcoming']].map(([time,name,status])=><div key={time} className="flex items-center justify-between rounded-xl border border-border p-3 text-sm"><div className="flex gap-3"><span className="font-mono text-xs text-muted-foreground">{time}</span><span className="font-medium">{name}</span></div><span className="text-xs text-primary">{status}</span></div>)}</div>;
  return <div className="space-y-4 p-6"><p className="text-xs text-muted-foreground">Review before it enters the medical record</p>{['Confirm clinical details','Edit assessment and plan','Approve the final note','Download for manual EMR filing'].map((item,index)=><div key={item} className="flex items-center gap-3 rounded-xl border border-border p-3 text-sm"><CheckCircle2 className={cn('h-4 w-4',index<2?'text-primary':'text-muted-foreground')}/>{item}</div>)}</div>;
}

export function HeroProductTour() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setActive(value => (value + 1) % steps.length), 4200);
    return () => window.clearInterval(timer);
  }, [playing]);

  const current = steps[active];
  return <div className="relative"><div className="absolute -inset-6 -z-10 bg-gradient-to-tr from-primary/20 via-transparent to-primary/20 blur-3xl"/><div className="overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"><div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5"><div className="flex gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-destructive/70"/><span className="h-2.5 w-2.5 rounded-full bg-warning/70"/><span className="h-2.5 w-2.5 rounded-full bg-primary/70"/></div><span className="text-[11px] text-muted-foreground">GPTDoc clinical workflow</span><button type="button" onClick={()=>setPlaying(value=>!value)} aria-label={playing?'Pause animation':'Play animation'}>{playing?<Pause className="h-3.5 w-3.5"/>:<Play className="h-3.5 w-3.5"/>}</button></div><div className="grid min-h-[360px] md:grid-cols-[180px_1fr]"><div className="flex gap-1 overflow-x-auto border-b border-border bg-muted/20 p-2 md:flex-col md:border-b-0 md:border-r">{steps.map((step,index)=>{const Icon=step.icon;return <button type="button" key={step.kind} onClick={()=>{setActive(index);setPlaying(false)}} className={cn('flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left md:w-full',index===active?'bg-primary/10 text-foreground':'text-muted-foreground hover:bg-muted/60')}><Icon className={cn('h-4 w-4',index===active&&'text-primary')}/><span><span className="block text-xs font-medium">{step.title}</span><span className="hidden text-[10px] text-muted-foreground md:block">{step.subtitle}</span></span></button>})}</div><div key={current.kind} className="animate-in fade-in slide-in-from-right-2 duration-500"><TourPanel kind={current.kind}/></div></div><div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-2.5"><div className="flex gap-1.5">{steps.map((step,index)=><Circle key={step.kind} className={cn('h-2 w-2',index===active?'fill-primary text-primary':'fill-muted-foreground/30 text-muted-foreground/30')}/>)}</div><Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={()=>setActive(value=>(value+1)%steps.length)}>Next →</Button></div></div></div>;
}
