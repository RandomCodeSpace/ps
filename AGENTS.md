# Working on Task Workspace

- Use GitHub `RandomCodeSpace/ps` and its `main` branch as the source of truth. Start from the latest `origin/main`. Use conventional commits and review the diff before pushing. The Sites-managed remote carries release commits. Make source edits in the GitHub checkout.
- Use Node.js 22.13+ and the pnpm version pinned in `package.json`. Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, and `pnpm build`. Follow [README.md](README.md) to apply migrations to local D1 and start the dev server.
- Keep task access in `app/api/` and derive ownership from `app/chatgpt-auth.ts`. Every task query or mutation must use the signed-in user’s stable Sites ID. Keep identity and task data server-side except for the display fields and task records the UI needs.
- When changing the database, edit `db/schema.ts` and run `pnpm db:generate`. Review and commit the SQL and Drizzle metadata together. Append new migrations and preserve files already applied to a database.
- Preserve the Sites project ID and `DB` binding in `.openai/hosting.json`. Keep credentials in Sites secret settings and keep local environment files, builds, and database state out of Git.
- When authorized to release, publish the exact GitHub commit through `@Sites` as described in the README. Preserve the Site’s private audience. Record the deployment SHA and report only checks performed. GitHub pushes do not automatically update the live Site.
