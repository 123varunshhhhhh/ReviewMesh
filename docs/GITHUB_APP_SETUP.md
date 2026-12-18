# Registering the ReviewMesh GitHub App

Follow these steps to create and configure the **ReviewMesh** GitHub App for local development and testing.

## 1. Create the GitHub App

1. Open **GitHub Settings** -> **Developer settings** -> **GitHub Apps** -> **New GitHub App** (or navigate to `https://github.com/settings/apps/new`).
2. Fill in the basic details:
   - **GitHub App name**: `ReviewMesh-Local-<your-handle>` (must be globally unique on GitHub)
   - **Homepage URL**: `http://localhost:5173`
   - **Callback URL** (for Phase 7 dashboard OAuth): `http://localhost:4000/api/auth/github/callback`
   - Check **Request user authorization (OAuth) during installation** (optional, convenient for Phase 7).
3. **Webhook** (required in Phase 2):
   - Leave **Active** checked.
   - **Webhook URL**: Use a local forwarding tunnel such as `https://smee.io/new` (or Cloudflare Tunnel) pointing to `http://localhost:4000/webhooks/github`.
   - **Webhook secret**: Generate a strong random string (`openssl rand -hex 32`) and save it as `GITHUB_WEBHOOK_SECRET` in `.env`.

## 2. Repository Permissions & Events

Under **Permissions -> Repository permissions**, grant **only** these exact permissions:

| Permission        | Access             | Why ReviewMesh needs it                                                                           |
| :---------------- | :----------------- | :------------------------------------------------------------------------------------------------ |
| **Contents**      | **Read and write** | Fetch changed files/code snapshots and create `reviewmesh/fix-*` branches for verified Fixer PRs. |
| **Pull requests** | **Read and write** | Fetch PR diffs/metadata, post inline review comments, and open follow-up Fixer PRs.               |
| **Checks**        | **Read and write** | Publish Check Run status (`queued`, `in_progress`, `completed`) directly on PR commits.           |
| **Metadata**      | **Read-only**      | Automatically selected by GitHub.                                                                 |

Under **Subscribe to events**, check:

- [x] **Pull request**

Under **Where can this GitHub App be installed?**:

- Select **Only on this account** for development (switch to **Any account** later when deploying).

Click **Create GitHub App**.

If an existing installation returns HTTP 403 when ReviewMesh creates a check, verify that **Checks** is set to **Read and write** on the app registration and approved on the installation. Each installed account must approve new repository permissions before its installation tokens gain access. The review and inline comments can still succeed with **Pull requests** write access while the check is missing. [GitHub App permission updates](https://docs.github.com/en/apps/using-github-apps/approving-updated-permissions-for-a-github-app)

## 3. Generate Credentials & Configure `.env`

1. On the newly created app's **General** page, copy the **App ID** (numeric) -> set `GITHUB_APP_ID` in your root `.env`.
2. Scroll to **Private keys** -> click **Generate a private key**. A `.pem` file downloads automatically.
3. Convert the `.pem` newlines into `\n` for single-line `.env` storage (PowerShell):
   ```powershell
   (Get-Content .\your-app.private-key.pem -Raw).Trim() -replace "`r?`n", "\n"
   ```
   Paste the output into `GITHUB_PRIVATE_KEY="..."` in `.env`.
4. (For Phase 7) Under **General -> Client secrets**, click **Generate a new client secret** and copy **Client ID** (`GITHUB_CLIENT_ID`) and **Client secret** (`GITHUB_CLIENT_SECRET`) into `.env`.

## 4. Install on an Isolated Test Repository

1. Create a private or public test repository (e.g., `your-handle/reviewmesh-sandbox-test`).
2. In your GitHub App settings, click **Install App** -> select **Only select repositories** -> pick your test repository -> **Install**.
3. Note the **Installation ID** from the resulting URL (`https://github.com/settings/installations/<INSTALLATION_ID>`). You can use this ID to verify installation token generation in Phase 1.

## 5. Verify Token Generation (Phase 1 Check)

Once your `.env` has `GITHUB_APP_ID` and `GITHUB_PRIVATE_KEY`, run:

```powershell
pnpm --filter @reviewmesh/shared exec tsx ../../scripts/verify-github-auth.ts <INSTALLATION_ID>
```

It will mint an RS256 App JWT, authenticate as the App (`GET /app`), and if an `<INSTALLATION_ID>` is supplied, exchange it for a short-lived installation access token (`POST /app/installations/:id/access_tokens`).
