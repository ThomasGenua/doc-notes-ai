import { toast } from "@/hooks/use-toast";

/**
 * Wrap a Supabase (or any async) call so failures surface a consistent toast.
 * Returns `{ data, error }` so call sites can branch without throwing.
 *
 * Usage:
 *   const { data, error } = await safeQuery(
 *     () => supabase.from('patients').select('*'),
 *     { errorMessage: "Couldn't load patients" }
 *   );
 */
export async function safeQuery<T>(
  fn: () => Promise<{ data: T | null; error: { message: string } | null } | T>,
  opts: { errorMessage?: string; silent?: boolean } = {}
): Promise<{ data: T | null; error: Error | null }> {
  try {
    const result = await fn();
    // Supabase-style { data, error }
    if (result && typeof result === "object" && "error" in (result as object)) {
      const r = result as { data: T | null; error: { message: string } | null };
      if (r.error) {
        if (!opts.silent) {
          toast({
            title: opts.errorMessage ?? "Something went wrong",
            description: r.error.message,
            variant: "destructive",
          });
        }
        return { data: null, error: new Error(r.error.message) };
      }
      return { data: r.data, error: null };
    }
    return { data: result as T, error: null };
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    if (!opts.silent) {
      toast({
        title: opts.errorMessage ?? "Something went wrong",
        description: err.message,
        variant: "destructive",
      });
    }
    return { data: null, error: err };
  }
}
