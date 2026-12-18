# GitHub App Setup Guide - Step by Step

## 📋 Prerequisites Checklist

Before we start, make sure you have:

- ✅ GitHub account
- ✅ ReviewMesh running locally (http://localhost:5173)
- ✅ Docker containers running (MongoDB + Redis)
- ✅ Both dev servers running (API + Web)

---

## 🎯 Part 1: Create GitHub App (10 minutes)

### Step 1: Go to GitHub App Creation Page

**Click this link**: https://github.com/settings/apps/new

This will open the "Register new GitHub App" page.

---

### Step 2: Fill in Basic Information

**GitHub App Name**:

```
ReviewMesh-Dev-YourGitHubUsername
```

(Replace `YourGitHubUsername` with your actual username to make it unique)

Example: If your username is `varun123`, use: `ReviewMesh-Dev-varun123`

**Description** (optional):

```
AI-powered code review system that analyzes pull requests and provides automated feedback.
```

**Homepage URL**:

```
http://localhost:5173
```

---

### Step 3: Callback URL (Important!)

**Callback URL**:

```
http://localhost:5173/auth/callback
```

✅ This must match exactly what's in your `.env` file!

---

### Step 4: Setup URL (Optional - Skip for Now)

Leave this **empty** or put:

```
http://localhost:5173
```

---

### Step 5: Webhook Configuration

#### Webhook Active:

✅ **Check this box** (make sure it's enabled)

#### Webhook URL:

**IMPORTANT**: We'll set this up with smee.io in Part 2. For now, put a placeholder:

```
https://smee.io/placeholder
```

We'll update this in a few minutes!

#### Webhook Secret:

Generate a random secret. Run this in PowerShell:

```powershell
-join ((65..90) + (97..122) + (48..57) | Get-Random -Count 32 | ForEach-Object {[char]$_})
```

**Copy the output** and paste it in the "Webhook secret" field.

**SAVE THIS SECRET!** Write it down, we'll need it later.

Example output: `K7mN9pQrS2tUvW3xY5zA8bC4dE6fG1hJ`

---

### Step 6: Repository Permissions

Scroll down to **"Permissions"** section.

#### Repository permissions (select these):

| Permission        | Access Level              |
| ----------------- | ------------------------- |
| **Contents**      | Read-only                 |
| **Issues**        | Read & write              |
| **Metadata**      | Read-only (auto-selected) |
| **Pull requests** | Read & write              |

#### How to set:

1. Find "Contents" → Click dropdown → Select **"Read-only"**
2. Find "Issues" → Click dropdown → Select **"Read & write"**
3. Find "Pull requests" → Click dropdown → Select **"Read & write"**
4. "Metadata" will be automatically set to "Read-only"

---

### Step 7: Subscribe to Events

Scroll down to **"Subscribe to events"** section.

Check these boxes:

- ✅ **Pull request**
- ✅ **Pull request review**
- ✅ **Pull request review comment**
- ✅ **Push** (optional, for future features)

---

### Step 8: Where Can This App Be Installed?

Select:

- 🔘 **Only on this account**

(This keeps it private to your GitHub account)

---

### Step 9: Create the App!

Scroll to the bottom and click:

```
Create GitHub App
```

🎉 **Success!** Your GitHub App is created!

---

## 🔑 Part 2: Get App Credentials (5 minutes)

After creating the app, you'll be on the app's settings page.

### Step 1: Copy App ID

At the top of the page, you'll see:

```
App ID: 123456
```

**Copy this number!** Write it down.

---

### Step 2: Generate Private Key

Scroll down to **"Private keys"** section.

1. Click **"Generate a private key"**
2. A `.pem` file will download automatically
3. The file will be named something like: `reviewmesh-dev-varun123.2024-12-15.private-key.pem`

**Move this file** to your ReviewMesh folder:

```powershell
# Run this from your ReviewMesh folder:
Move-Item ~/Downloads/reviewmesh-*.pem ./github-app-private-key.pem
```

Or manually:

1. Open Downloads folder
2. Find the `.pem` file
3. Copy it to `C:\Users\Varun\OneDrive\Desktop\ReviewMesh\`
4. Rename it to: `github-app-private-key.pem`

---

### Step 3: Note Your Client ID and Secret

Scroll down to find:

**Client ID**: (looks like `Iv1.1234567890abcdef`)

- You might already have this if you created an OAuth app earlier
- If different from your current one, copy it

**Client Secret**:

- If you don't have one, click **"Generate a new client secret"**
- Copy the secret immediately (you can't see it again!)

---

## 🌐 Part 3: Set Up Webhook Forwarding with smee.io (5 minutes)

Since GitHub can't reach `localhost` directly, we need a webhook proxy.

### Step 1: Get a smee.io Channel

1. Go to: https://smee.io/
2. Click **"Start a new channel"**
3. You'll get a URL like: `https://smee.io/abc123xyz456`

**Copy this URL!** Write it down.

---

### Step 2: Update GitHub App Webhook URL

1. Go back to your GitHub App settings: https://github.com/settings/apps
2. Click on your app name (ReviewMesh-Dev-...)
3. Click **"Edit"** button (top right)
4. Scroll to **"Webhook URL"**
5. Replace the placeholder with your smee.io URL:
   ```
   https://smee.io/YOUR_CHANNEL_ID
   ```
6. Click **"Save changes"** at the bottom

---

### Step 3: Install smee-client

Open a **new PowerShell terminal** (keep your other servers running) and run:

```powershell
npm install -g smee-client
```

Wait for installation to complete...

---

### Step 4: Start Webhook Forwarder

In the same terminal, run:

```powershell
smee -u https://smee.io/YOUR_CHANNEL_ID -t http://localhost:4000/webhooks/github
```

(Replace `YOUR_CHANNEL_ID` with your actual smee URL)

You should see:

```
Forwarding https://smee.io/abc123xyz → http://localhost:4000/webhooks/github
Connected
```

**Keep this terminal open!** It needs to run while you're developing.

---

## 📝 Part 4: Update Environment Variables (3 minutes)

Now let's add all the credentials to your `.env` file.

### Open your `.env` file

The file is at: `C:\Users\Varun\OneDrive\Desktop\ReviewMesh\.env`

### Add These Lines

Add the following at the bottom of your `.env` file:

```env
# GitHub App Configuration (from Part 2)
GITHUB_APP_ID=123456  # Replace with your App ID from Step 2.1
GITHUB_APP_PRIVATE_KEY_PATH=./github-app-private-key.pem
GITHUB_WEBHOOK_SECRET=your_webhook_secret_here  # From Step 1 Step 5

# Optional: Gemini API for AI Analysis
# Get key from: https://makersuite.google.com/app/apikey
GEMINI_API_KEY=your_gemini_api_key_here
```

**Replace these values**:

- `123456` → Your actual App ID
- `your_webhook_secret_here` → The webhook secret you generated
- `your_gemini_api_key_here` → Your Gemini API key (optional for now)

### Example of Complete `.env`:

```env
# Database
MONGODB_URI=mongodb://localhost:27017/reviewmesh
REDIS_URL=redis://localhost:6379

# GitHub OAuth (existing)
GITHUB_CLIENT_ID=Ov23libZDELvtudnnNIL
GITHUB_CLIENT_SECRET=94c763c3c0612b3d7a0a85ec55abc824e0bde21a
GITHUB_REDIRECT_URI=http://localhost:5173/auth/callback

# GitHub App (NEW!)
GITHUB_APP_ID=123456
GITHUB_APP_PRIVATE_KEY_PATH=./github-app-private-key.pem
GITHUB_WEBHOOK_SECRET=K7mN9pQrS2tUvW3xY5zA8bC4dE6fG1hJ

# Optional: AI
GEMINI_API_KEY=AIzaSy...
```

**Save the file!**

---

## 🔄 Part 5: Restart API Server (1 minute)

The API needs to reload the new environment variables.

### In Your API Terminal:

1. Press `Ctrl+C` to stop the server
2. Run again:
   ```powershell
   cd apps/api
   pnpm dev
   ```

You should see logs confirming GitHub App configuration loaded.

---

## 📦 Part 6: Install App on a Repository (2 minutes)

Now install your GitHub App on a test repository!

### Step 1: Go to Installation Page

Go to: https://github.com/settings/apps

Click on your app name → Click **"Install App"** (left sidebar)

---

### Step 2: Choose Where to Install

You'll see your GitHub account. Click **"Install"**.

---

### Step 3: Select Repositories

Choose one of:

**Option A: All repositories** (easiest for testing)

- ⚠️ ReviewMesh will monitor ALL your repos

**Option B: Only select repositories** (recommended)

- Select a test repository (preferably one with pull requests)
- You can add more later

Click **"Install"**

---

### Step 4: Verify Installation

After installation, you should see:

- ✅ App installed on your account
- ✅ Webhook events will start flowing

Check your smee-client terminal - you might already see events!

---

## 🧪 Part 7: Test It! (5 minutes)

Let's make sure everything works!

### Test 1: Check Webhook Connection

In your smee-client terminal, you should see:

```
Connected
```

### Test 2: Create a Test Pull Request

1. Go to one of your installed repositories
2. Create a new branch:
   ```bash
   git checkout -b test-reviewmesh
   echo "// Test change" >> README.md
   git add README.md
   git commit -m "test: trigger ReviewMesh"
   git push origin test-reviewmesh
   ```
3. Create a pull request on GitHub

### Test 3: Watch the Magic!

**What should happen:**

1. GitHub sends webhook to smee.io
2. smee.io forwards to your local API
3. ReviewMesh receives webhook
4. Job queued in BullMQ (check API logs)
5. Analysis starts in Docker sandbox
6. Findings posted as PR comments
7. Results appear in your dashboard!

**Check your terminals:**

- **smee-client**: Should show webhook delivery
- **API server**: Should show logs like:
  ```
  INFO: Received webhook: pull_request.opened
  INFO: Queued review job for PR #123
  ```

**Check your dashboard:**

- Go to http://localhost:5173
- Navigate to **"Review Runs"** page
- You should see a new review in progress!

---

## ✅ Verification Checklist

After completing all steps, verify:

- ✅ GitHub App created
- ✅ Private key downloaded and saved as `github-app-private-key.pem`
- ✅ smee.io channel created
- ✅ Webhook URL updated in GitHub App settings
- ✅ smee-client installed and running
- ✅ `.env` file updated with App ID, webhook secret
- ✅ API server restarted
- ✅ GitHub App installed on at least one repository
- ✅ Test PR created
- ✅ Webhook delivered successfully

---

## 🐛 Troubleshooting

### "GitHub App not found" (404)

**Problem**: The app doesn't exist yet.
**Solution**: Complete Part 1 to create it.

### "Private key not found"

**Problem**: The `.pem` file isn't in the right location.
**Solution**:

```powershell
# Check if file exists:
Test-Path ./github-app-private-key.pem

# If false, find it:
Get-ChildItem ~/Downloads/*.pem

# Move it:
Move-Item ~/Downloads/reviewmesh-*.pem ./github-app-private-key.pem
```

### "smee-client: command not found"

**Problem**: Not installed or PATH issue.
**Solution**:

```powershell
# Install globally:
npm install -g smee-client

# Check installation:
smee --version

# If still not working, restart PowerShell
```

### "Webhook not received"

**Problem**: smee.io not forwarding, or URL mismatch.
**Solution**:

1. Check smee-client is running
2. Verify webhook URL in GitHub App settings matches smee.io URL
3. Check API server is running on port 4000
4. Try redelivering webhook from GitHub App settings → "Advanced" → "Recent Deliveries" → "Redeliver"

### "API Server Crashes"

**Problem**: Missing environment variables or private key.
**Solution**:

1. Check `.env` has all required fields
2. Verify `github-app-private-key.pem` exists
3. Check API logs for specific error
4. Restart API server

### "No Reviews Appearing"

**Problem**: Webhook delivered but job not processing.
**Solution**:

1. Check API logs for errors
2. Verify BullMQ workers are running
3. Check Redis connection
4. Look for Docker sandbox errors
5. Try Redis CLI: `redis-cli ping` (should return PONG)

---

## 📚 Summary

**You will need 3 terminals running**:

1. **Terminal 1**: API server (`cd apps/api && pnpm dev`)
2. **Terminal 2**: Web frontend (`cd apps/web && pnpm dev`)
3. **Terminal 3**: smee webhook forwarder (`smee -u <your-url> -t http://localhost:4000/webhooks/github`)

**Key Files**:

- `.env` - All secrets and configuration
- `github-app-private-key.pem` - GitHub App authentication

**Key URLs**:

- GitHub App: https://github.com/settings/apps
- smee.io: https://smee.io/
- Dashboard: http://localhost:5173
- API: http://localhost:4000

---

## 🎉 What's Next?

Once everything is working:

1. Create more pull requests to test
2. Explore the dashboard to see findings
3. Configure agent settings
4. Add more repositories
5. Customize review rules

---

**Need help?** Just ask! I'm here to debug any issues you encounter.
