# Railway staging

Deploy from `main` into a separate Railway project or environment named `reviewmesh-staging`. The project needs three app services plus MongoDB and Redis. Keep the data services and worker on private networking. Verify workspace capacity before provisioning. [Railway plans](https://docs.railway.com/pricing/free-plan)

| Service  | Dockerfile                   | Start command                    | Networking                                             |
| -------- | ---------------------------- | -------------------------------- | ------------------------------------------------------ |
| `api`    | `/deploy/backend.Dockerfile` | Image default                    | HTTPS domain, target port 4000, health check `/health` |
| `worker` | `/deploy/backend.Dockerfile` | `node apps/worker/dist/index.js` | Private, no public domain                              |
| `web`    | `/deploy/web.Dockerfile`     | Image default                    | HTTPS domain, target port 8080, health check `/`       |

Use the repository root as the build context for each service and set `RAILWAY_DOCKERFILE_PATH` to its Dockerfile. [Railway Dockerfile configuration](https://docs.railway.com/builds/dockerfiles)

## Service variables

- Set `MONGODB_URI` and `REDIS_URL` on both backend services using Railway references to the private MongoDB and Redis services. Use fresh staging data and prevent Redis from evicting queue keys.
- Set `REVIEWMESH_STAGING_PR=123varunshhhhhh/reviewmesh-testbed#1` on both backend services. This limits the webhook and worker to the designated test pull request.
- Keep `REVIEWMESH_STATIC_REVIEW_ONLY=true` on the worker. The backend image defaults to this setting. Configure the staging worker's Gemini key only after approving the testbed source transfer for this run.
- Configure a GitHub App for staging with access limited to the testbed. Put its app ID and private key on the worker. Put its distinct webhook secret on the API. Set the app webhook URL to the staging API's `/webhooks/github` endpoint and subscribe to pull request events. Grant and approve the required repository permissions in the [GitHub App setup guide](GITHUB_APP_SETUP.md).
- Use a staging GitHub OAuth app and set its callback to the web service's HTTPS `/auth/callback`. Set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REDIRECT_URI`, `SESSION_SECRET`, `CORS_ORIGIN`, and `REVIEWMESH_ALLOWED_GITHUB_USERS=123varunshhhhhh` on the API. `CORS_ORIGIN` is the web origin, without a trailing slash.
- Set `VITE_API_URL` to the staging API HTTPS URL ending in `/api`. Set `VITE_GITHUB_CLIENT_ID` to the staging OAuth client ID, `VITE_GITHUB_REDIRECT_URI` to the HTTPS callback, and `VITE_GITHUB_APP_SLUG` to the staging app slug. These are public web build values. Redeploy the web service after changing them.

Enter secrets directly in Railway. The Docker build contexts exclude environment files and keys.

## Staging acceptance

1. Check the staging API's health endpoint and both datastore probes, then sign in to the staging web application.
2. After the staging app is installed and the source transfer is approved, send a real GitHub pull request event for testbed PR #1. An empty commit on the existing testbed branch preserves the five-file diff while producing a new head SHA for the staging run.
3. Confirm GitHub accepted the webhook, the run advances from queued to completed, and the run records the defensive agents' steps. Confirm the resulting bot review targets the staging test commit, inline anchors are unique, a GitHub check completes, and the staging dashboard displays the same review and check.
4. Leave production unchanged until the staging test is complete.
