## Switch default theme to light with a dark-mode toggle

### Changes
1. **`src/App.tsx`** — change `ThemeProvider` `defaultTheme="dark"` → `defaultTheme="light"`.
2. **Theme toggle component** — add `src/components/ThemeToggle.tsx` using `next-themes` `useTheme()` with a sun/moon icon button (shadcn Button, `variant="ghost"`, `size="icon"`).
3. **Landing header** (`src/pages/Landing.tsx`) — mount `<ThemeToggle />` next to the existing `<LanguageToggle />` in the top nav.
4. **App header** (`src/pages/Index.tsx` and `src/pages/PatientPortal.tsx`) — mount `<ThemeToggle />` alongside existing header actions so the toggle is reachable inside the authenticated app and portal too.

### Notes
- `next-themes` already handles persistence in `localStorage`, so the user's choice sticks across sessions.
- Existing semantic tokens in `index.css` already define both `:root` (light) and `.dark` variants — no color work needed.
- No changes to business logic, assets, or copy.
