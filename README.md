# Welcome to your Lovable project

## Project info

**URL**: https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID

## How can I edit this code?

There are several ways of editing your application.

**Use Lovable**

Simply visit the [Lovable Project](https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID) and start prompting.

Changes made via Lovable will be committed automatically to this repo.

**Use your preferred IDE**

If you want to work locally using your own IDE, you can clone this repo and push changes. Pushed changes will also be reflected in Lovable.

The only requirement is having Node.js & npm installed - [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)

Follow these steps:

```sh
# Step 1: Clone the repository using the project's Git URL.
git clone <YOUR_GIT_URL>

# Step 2: Navigate to the project directory.
cd <YOUR_PROJECT_NAME>

# Step 3: Install the necessary dependencies.
npm i

# Step 4: Create your local environment file.
cp .env.example .env

# Step 5: Start the development server with auto-reloading and an instant preview.
npm run dev
```

`.env` is not tracked, so step 4 is required — the app cannot reach Supabase
without it. `.env.example` carries the project's public client values, so
copying it is enough to run locally; nothing needs filling in.

Every `VITE_`-prefixed variable is compiled into the browser bundle and is
readable by anyone who opens devtools on the deployed site. Secrets belong in
`server/.env` or the Supabase function environment, never here — see the header
of `.env.example`.

## Running the checks

```sh
npm test                          # vitest: frontend + edge function shared modules
npm run test:watch                # the same, in watch mode
npx tsc -p tsconfig.app.json --noEmit
npm run lint

cd server && npm test             # API server (node --test)
deno check supabase/functions/*/index.ts   # edge functions, needs Deno
```

`npm test` covers the pure logic under `src/lib` and
`supabase/functions/_shared` — audio resampling, citation title matching,
registry response parsing, and PHI disclosure records. The edge functions
themselves are Deno programs, so only `deno check` resolves the remote
`https://` and `npm:` imports their handlers use.

All of this runs on every pull request; see `.github/workflows/ci.yml`.

**Edit a file directly in GitHub**

- Navigate to the desired file(s).
- Click the "Edit" button (pencil icon) at the top right of the file view.
- Make your changes and commit the changes.

**Use GitHub Codespaces**

- Navigate to the main page of your repository.
- Click on the "Code" button (green button) near the top right.
- Select the "Codespaces" tab.
- Click on "New codespace" to launch a new Codespace environment.
- Edit files directly within the Codespace and commit and push your changes once you're done.

## What technologies are used for this project?

This project is built with:

- Vite
- TypeScript
- React
- shadcn-ui
- Tailwind CSS

## How can I deploy this project?

Simply open [Lovable](https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID) and click on Share -> Publish.

## Can I connect a custom domain to my Lovable project?

Yes, you can!

To connect a domain, navigate to Project > Settings > Domains and click Connect Domain.

Read more here: [Setting up a custom domain](https://docs.lovable.dev/features/custom-domain#custom-domain)
