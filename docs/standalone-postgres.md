# Standalone PostgreSQL architecture

GPTDoc uses PostgreSQL directly through the Express API in `server/`. Browser
code never receives database credentials and never connects to PostgreSQL.

The migration runner applies three groups in order:

1. `server/migrations/0001_bootstrap_standalone.sql`
2. `database/migrations/*.sql`
3. the remaining `server/migrations/*.sql`

Applied files and checksums are stored in `public.schema_migrations`. The runner
recognizes matching historical entries by filename and checksum, which prevents
a directory rename from replaying an already-applied schema.

Application requests use an actor-scoped PostgreSQL transaction. The server
sets the authenticated user claim locally for that transaction and applies its
authorization policy registry before issuing queries. Administrative flows
such as registration, password reset, scheduled work, and account deletion use
the separately configured administrative connection.

Use a normal, non-superuser role for `DATABASE_URL`. Set `DATABASE_ADMIN_URL` to
a tightly controlled administrative role when database row-level security is
enabled. Never expose either value through a `VITE_*` variable.
