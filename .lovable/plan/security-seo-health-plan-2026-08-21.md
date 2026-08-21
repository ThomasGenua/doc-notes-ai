# Security & SEO Health Plan

## Current state

### Security
- Existing scan results are stale (`up_to_date: false`) and currently report **zero findings** across Supabase, Lovable Supabase, and supply-chain scanners.
- `SECURITY.md` documents the project's threat model, but no running scanner has validated the current codebase recently.
- No security memory file exists yet, so any ignored or accepted-risk findings are not persisted for future scans.

### SEO
- **No SEO scan has been run** (`status: not_scanned` for every scanner: agent_content, agent_metadata, GSC, http, lint).
- `index.html` already has good on-page hygiene: title, description, canonical, Open Graph, Twitter cards, JSON-LD (Organization + SoftwareApplication + FAQPage), PWA manifest tags.
- `public/robots.txt` allows all crawlers but omits a `Sitemap:` directive (correct, because no project URL / custom domain is configured yet).
- `public/sitemap.xml` does **not exist**, so crawlers currently have no explicit route map.

## Plan

1. **Refresh security scans**
   - Run a full security scan (code + dependency) to get current findings against the current commit.
   - Read the security memory file if it exists after the scan; create/update it only for any accepted-risk or ignored findings.

2. **Run SEO scan**
   - Trigger an SEO scan and read the actionable findings.
   - Treat findings as current only when the scanner status is `current`.

3. **Create `public/sitemap.xml`**
   - Add a sitemap with one `<url>` entry per public route (`/`, `/landing`, `/privacy`, `/terms`, `/auth`, etc.).
   - Leave `BASE_URL` empty / use relative paths until a project name or custom domain is set, matching the existing relative canonical and OG URL strategy.

4. **Fix findings**
   - Address every failing security finding that is actionable in code, configuration, or schema.
   - Address every failing SEO finding (metadata, links, canonical, headings, performance, etc.).
   - Mark fixed findings via `update_findings` only after the concrete change is in place.

5. **Verify**
   - Re-read scan results after fixes where the tool supports it.
   - Confirm the app still builds cleanly.
   - Summarize the final state for the user.

## Expected outcome
- Security: current scan results with zero unresolved findings, or documented accepted risks in security memory.
- SEO: current scan results with zero unresolved findings, plus a sitemap ready for submission once a project URL is set.
