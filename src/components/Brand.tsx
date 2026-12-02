import { cn } from "@/lib/utils";

/** The existing medical cross and stethoscope, drawn in current brand colours. */
export function Brand({ className }: { className?: string }) {
  return (
    <span role="img" aria-label="GPTDoc" className={cn("inline-flex items-center gap-2 font-display text-[1.7rem] font-extrabold leading-none tracking-[-.06em]", className)}>
      <svg viewBox="0 0 40 40" aria-hidden="true" className="size-[1.36em] shrink-0">
        <rect x="1" y="1" width="38" height="38" rx="12" fill="#56e9bc" />
        <path d="M16 7h8v9h9v8h-9v9h-8v-9H7v-8h9z" fill="#00735c" />
        <path d="M11 9v3a6 6 0 0 0 12 0V9m-6 9v5a6 6 0 0 0 12 0v-2" fill="none" stroke="#123c33" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="29" cy="19.5" r="2.5" fill="#ffd166" stroke="#123c33" strokeWidth="1.7" />
      </svg>
      <span aria-hidden="true">GPTDoc</span>
    </span>
  );
}
