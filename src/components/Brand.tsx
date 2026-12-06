import logoUrl from "@/assets/gptdoc-logo.png";
import { cn } from "@/lib/utils";

/**
 * The GPTDoc logo (the original wordmark artwork), sized by the surrounding
 * font size so existing `text-*` classes keep controlling its scale.
 *
 * The artwork is dark navy on transparent, so on dark surfaces it sits on a
 * light chip: always when `onDark` is set (the teal sidebars), and only in
 * dark mode otherwise.
 */
export function Brand({ className, onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center text-[1.7rem] leading-none",
        onDark
          ? "rounded-xl bg-white px-2.5 py-1 shadow-sm"
          : "dark:rounded-xl dark:bg-white dark:px-2.5 dark:py-1",
        className,
      )}
    >
      <img src={logoUrl} width={2087} height={754} alt="GPTDoc" className="h-[1.35em] w-auto max-w-[9em] object-contain" />
    </span>
  );
}
