# ReviewMesh

ReviewMesh reviews GitHub pull requests and puts repository activity, agent steps, and findings in one workspace. The API handles OAuth and GitHub App webhooks, the worker processes queued reviews, and the web app displays the results.

## Run locally

1. Install Node.js 22 or later, pnpm 12, and Docker with Compose.
2. Copy `.env.example` to `.env` and follow the [GitHub App setup](docs/GITHUB_APP_SETUP.md). Keep the GitHub private key and service credentials in local environment files.
3. Configure the web app in `apps/web/.env.local` using `VITE_GITHUB_CLIENT_ID`, `VITE_GITHUB_REDIRECT_URI`, and `VITE_GITHUB_APP_SLUG`. Set the OAuth callback to `http://localhost:5173/auth/callback` for local development. Vite proxies `/api` to port 4000 by default.
4. Start MongoDB and Redis, install dependencies, and build the workspace.

   ```sh
   docker compose up -d
   pnpm install --frozen-lockfile
   pnpm build
   ```

5. Run each process in its own terminal from the repository root.

   ```sh
   pnpm --filter @reviewmesh/api dev
   pnpm --filter @reviewmesh/worker dev
   pnpm --filter @reviewmesh/web dev
   ```

6. Open [ReviewMesh](http://localhost:5173), sign in with GitHub, and install the GitHub App on a repository you control. Open a pull request with an ordinary code change and follow it in **Runs**. Check [API health](http://localhost:4000/health) if no runs appear.

## Workspace access

ReviewMesh uses a shared workspace. Set `REVIEWMESH_ALLOWED_GITHUB_USERS` in the API environment to a comma-separated list of trusted GitHub usernames before exposing the API. With the variable unset, any authenticated GitHub account can access the shared workspace. Each allowed user can access every repository connected to that instance.

## Checks

Run `pnpm typecheck`, `pnpm lint`, and `pnpm build` before committing. The repository and worker suites use fixture data. Live review verification additionally requires a GitHub App installation, delivered webhooks, database and queue services, and a working Gemini configuration.
