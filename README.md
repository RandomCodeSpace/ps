# Task Workspace

A private task manager with ChatGPT sign-in. The dashboard supports task counts, title search, status and priority filters, and task creation, editing, completion, and deletion.

## Architecture

The official OpenAI Sites starter supplies React, TypeScript, Vite and Vinext. The interface uses Tailwind CSS and shadcn/ui. TypeScript REST handlers run on the Sites Cloudflare Worker. Drizzle queries the persistent Sites-managed D1 database. Sites dispatch authenticates users and supplies a stable, Site-scoped identity to the server. The API uses that identity to scope all task operations.

## Local development

Use Node.js 22.13+ and the pinned pnpm version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

Run `pnpm test:routes` to build the Worker and exercise the real API route handlers against a fresh, throwaway local D1 database with all `drizzle/*.sql` migrations applied (without touching `.wrangler/state`).

Apply each pending `drizzle/*.sql` migration in filename order to the local database. Replace the last argument with the migration filename and apply each file once.

```sh
pnpm exec wrangler d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/<migration>.sql
pnpm dev
```

Open the loopback URL from the dev server. The official Sites Vite plugin simulates one local ChatGPT user via the sign-in link. Local D1 and sign-in are separate from production. `pnpm start` runs the built Worker locally without simulated sign-in.

## Environment and migrations

Task management needs no application environment variables or custom auth secrets. `.openai/hosting.json` tracks the Sites project ID and D1 binding name. To change the schema, edit `db/schema.ts`, run `pnpm db:generate`, and commit the generated SQL and Drizzle metadata. Apply the migration locally before publishing. Sites applies pending production migrations during deployment. Keep the same Site ID and binding to use the existing database on redeployment.

## Test Ollama Cloud

Save `OLLAMA_API_KEY` as a secret in the Site’s environment settings, then deploy to apply the new environment revision. For local development, use an ignored `.dev.vars` file. Never commit the key.

Sign in and open **Test Ollama** in the workspace header. One run checks Clef’s decision API and DeepSeek V4.1 Flash 1017’s chat API using fixed sample inputs. The results are independent and use your Ollama allowance. The check sends no task text and makes no database changes. [Ollama authentication](https://docs.ollama.com/api/authentication)

## Changes and releases

1. Open a checkout of [RandomCodeSpace/ps](https://github.com/RandomCodeSpace/ps) in Claude Code, Codex CLI, or another coding agent. Start from current GitHub `main` and follow `AGENTS.md`.
2. Edit, run `pnpm typecheck` and `pnpm build`, then commit and push to GitHub. Include migrations when changing the schema.
3. From the ChatGPT web or desktop app, ask `@Sites` to redeploy the existing Task Workspace project from the full GitHub commit SHA. In a Sites-enabled session with the checkout, sync the exact commit to the Site’s configured source branch, save the build artifact for that SHA, and deploy the saved version privately. Use the Sites connector for source access and publication. Confirm the resulting deployment SHA and verify health and an authenticated workflow.

GitHub is the canonical development repository. The Sites-managed repository receives the release commit. Commits pushed to GitHub take effect after a Sites release. Sites management and publishing are available via ChatGPT web or desktop. A standalone coding CLI can edit and test the source.

## Install on iPhone or iPad

Open the deployed private Site in Safari and sign in with the authorized ChatGPT account. In Safari, choose **Share → Add to Home Screen**, leave **Open as Web App** on if shown, and launch **Tasks** from the Home Screen.

Use iPhone 17 Pro Max and iPhone 18 Pro Max as the primary mobile preview devices. Both use a 440 × 956 CSS-pixel portrait viewport at 3×. Also check the 956 × 440 landscape viewport, a narrower phone, and a desktop viewport. The layout adapts to viewport size and the device’s reported safe areas.

The app checks for a new deployment when it returns to the foreground or comes online, and every minute while visible. It reloads within the app after open task dialogs, saves, and focused form fields are clear. Task management needs a connection to the Site. ChatGPT handles sign-in and returns to the workspace.

## Estimated hosting usage

About 27 credits/month at 10,000 requests and 1 MiB of stored data, calculated from 25 credits/month for D1, 15 credits per 100,000 requests, and 150 credits per GiB-month of database storage. This estimate excludes coding-agent usage. Plan allowances and billing dates are in the [Sites usage and cost guide](https://learn.chatgpt.com/docs/sites/usage-and-cost).

## Platform limits

The Site’s owner-only audience restricts hosted verification to an authorized account. The local starter simulates one user. Verifying isolation with two independently signed-in hosted users requires authorized access for a second account. The available Sites publishing workflow requires the Sites-managed release remote even when the build originates from GitHub. [OpenAI Sites documentation](https://learn.chatgpt.com/docs/sites/)
