import type { ReactNode } from "react";
import { Download, Ellipsis, Eye, Mail, MessageCircle, Save, Sparkles, Trash2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

interface NoteHeaderActionsProps {
  onView?: () => void;
  onDownload: () => void;
  onEmail?: () => void;
  onTreatment?: () => void;
  onAsk?: () => void;
  onDelete?: () => void;
  onFinalize?: () => void;
  onSave?: () => void;
  changed: boolean;
}

interface Action {
  label: string;
  icon: LucideIcon;
  run?: () => void;
  destructive?: boolean;
}

function IconAction({ label, icon: Icon, run, destructive }: Action) {
  return <Tooltip>
    <TooltipTrigger asChild>
      <Button variant="ghost" size="icon" className={destructive ? "size-11 text-destructive hover:text-destructive" : "size-11"}
        aria-label={label} onClick={run}><Icon /></Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>;
}

function MenuAction({ label, icon: Icon, run, destructive }: Action) {
  return <DropdownMenuItem className={destructive ? "min-h-11 text-destructive focus:text-destructive" : "min-h-11"} onSelect={run}>
    <Icon className="mr-2 size-4" />{label}
  </DropdownMenuItem>;
}

function ActionMenu({ label, icon: Icon, children }: { label: string; icon: LucideIcon; children: ReactNode }) {
  return <DropdownMenu>
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-11" aria-label={label}><Icon /></Button>
        </DropdownMenuTrigger>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
    <DropdownMenuContent align="end" className="min-w-48">{children}</DropdownMenuContent>
  </DropdownMenu>;
}

export function NoteHeaderActions({ onView, onDownload, onEmail, onTreatment, onAsk, onDelete, onFinalize, onSave, changed }: NoteHeaderActionsProps) {
  const documents: Action[] = [
    { label: "View note", icon: Eye, run: onView },
    { label: "Download", icon: Download, run: onDownload },
    { label: "Send to email", icon: Mail, run: onEmail },
  ].filter(action => action.run);
  const ai: Action[] = [
    { label: "Treatment suggestions", icon: Sparkles, run: onTreatment },
    { label: "Ask AI", icon: MessageCircle, run: onAsk },
  ].filter(action => action.run);
  const remove: Action = { label: "Delete note", icon: Trash2, run: onDelete, destructive: true };
  const aiItems = ai.map(action => <MenuAction key={action.label} {...action} />);

  return <TooltipProvider delayDuration={250}>
    <div role="group" aria-label="Note actions" className="flex w-full flex-wrap items-center justify-end gap-2 [@media(min-width:641px)]:w-auto">
      <div className="mr-auto rounded-full border border-border [@media(min-width:641px)]:hidden">
        <ActionMenu label="More" icon={Ellipsis}>
          {documents.map(action => <MenuAction key={action.label} {...action} />)}
          {ai.length > 0 && <DropdownMenuSeparator />}{aiItems}
          {onDelete && <><DropdownMenuSeparator /><MenuAction {...remove} /></>}
        </ActionMenu>
      </div>
      <div className="hidden items-center rounded-full border border-border px-1 [@media(min-width:641px)]:flex">
        {documents.map(action => <IconAction key={action.label} {...action} />)}
        {ai.length > 0 && <><span aria-hidden="true" className="mx-1 h-5 border-l" /><ActionMenu label="AI actions" icon={Sparkles}>{aiItems}</ActionMenu></>}
        {onDelete && <><span aria-hidden="true" className="mx-1 h-5 border-l" /><IconAction {...remove} /></>}
      </div>
      {onFinalize && <Button variant="outline" className="min-h-11" onClick={onFinalize}>Finalize</Button>}
      {onSave && <Button variant="medical" className="min-h-11" disabled={!changed} onClick={onSave}><Save />Save changes</Button>}
    </div>
  </TooltipProvider>;
}
