import { useEffect, useState } from "react";

/**
 * Debounce a fast-changing value (e.g. search input) so downstream
 * effects fire at most once per `delayMs` of quiet time.
 *
 * Usage:
 *   const [q, setQ] = useState("");
 *   const dq = useDebounce(q, 300);
 *   useEffect(() => { runSearch(dq); }, [dq]);
 */
export function useDebounce<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}
