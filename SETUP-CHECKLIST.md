# ✅ GitHub App Setup Checklist

Print this or keep it open while setting up!

---

## 📋 Part 1: Create GitHub App

Go to: https://github.com/settings/apps/new

- [ ] **App Name**: `ReviewMesh-Dev-YourUsername` (make it unique!)
- [ ] **Description**: `AI-powered code review system`
- [ ] **Homepage URL**: `http://localhost:5173`
- [ ] **Callback URL**: `http://localhost:5173/auth/callback`
- [ ] **Webhook URL**: `https://smee.io/placeholder` (we'll update this)
- [ ] **Webhook Secret**: Generate using PowerShell command below

```powershell
# Run this to generate webhook secret:
-join ((65..90) + (97..122) + (48..57) | Get-Random -Count 32 | ForEach-Object {[char]$_})
```

**Write down the secret**: `_________________________________`

### Permissions:

- [ ] **Contents**: Read-only
- [ ] **Issues**: Read & write
- [ ] **Pull requests**: Read & write
- [ ] **Metadata**: Read-only (auto)

### Events:

- [ ] ✅ Pull request
- [ ] ✅ Pull request review
- [ ] ✅ Pull request review comment

### Installation:

- [ ] 🔘 Only on this account

- [ ] **Click "Create GitHub App"**

---

## 📝 Part 2: Get Credentials

After creation, you'll be on the app settings page.

- [ ] **Copy App ID**: `_________________________________`

- [ ] **Generate Private Key** (click button)
  - [ ] `.pem` file downloaded
  - [ ] Moved to ReviewMesh folder
  - [ ] Renamed to `github-app-private-key.pem`

```powershell
# Move the downloaded key:
Move-Item ~/Downloads/reviewmesh-*.pem ./github-app-private-key.pem

# Verify it exists:
Test-Path ./github-app-private-key.pem
```

---

## 🌐 Part 3: Setup Webhooks

- [ ] Go to https://smee.io/
- [ ] Click "Start a new channel"
- [ ] **Copy smee URL**: `_________________________________`

### Update GitHub App:

- [ ] Go to https://github.com/settings/apps
- [ ] Click your app → Edit
- [ ] Update "Webhook URL" with your smee.io URL
- [ ] Save changes

### Install smee-client:

```powershell
npm install -g smee-client
```

- [ ] smee-client installed

### Start forwarder (keep this terminal open!):

```powershell
smee -u YOUR_SMEE_URL -t http://localhost:4000/webhooks/github
```

- [ ] Webhook forwarder running
- [ ] Shows "Connected"

---

## 📄 Part 4: Update .env File

Open: `C:\Users\Varun\OneDrive\Desktop\ReviewMesh\.env`

Add at the bottom:

```env
# GitHub App Configuration
GITHUB_APP_ID=your_app_id_here
GITHUB_APP_PRIVATE_KEY_PATH=./github-app-private-key.pem
GITHUB_WEBHOOK_SECRET=your_webhook_secret_here
```

- [ ] Added GITHUB_APP_ID
- [ ] Added GITHUB_APP_PRIVATE_KEY_PATH
- [ ] Added GITHUB_WEBHOOK_SECRET
- [ ] Saved file

---

## 🔄 Part 5: Restart Servers

API Server terminal:

```powershell
# Press Ctrl+C, then:
cd apps/api
pnpm dev
```

- [ ] API server restarted
- [ ] No errors in logs
- [ ] GitHub App config loaded

---

## 📦 Part 6: Install App

- [ ] Go to https://github.com/settings/apps
- [ ] Click your app → "Install App"
- [ ] Choose your account
- [ ] Select repositories (or "All repositories")
- [ ] Click "Install"
- [ ] Installation confirmed

---

## 🧪 Part 7: Test

### Create Test PR:

```bash
git checkout -b test-reviewmesh
echo "// Test" >> README.md
git add README.md
git commit -m "test: trigger ReviewMesh"
git push origin test-reviewmesh
```

Then create PR on GitHub.

### Verify:

- [ ] smee-client shows webhook received
- [ ] API logs show "Received webhook: pull_request.opened"
- [ ] API logs show "Queued review job"
- [ ] Dashboard shows new review run (http://localhost:5173/runs)

---

## ✅ Final Check

**3 Terminals Running**:

1. [ ] API server (apps/api)
2. [ ] Web frontend (apps/web)
3. [ ] smee webhook forwarder

**Files Created**:

- [ ] `.env` has GitHub App config
- [ ] `github-app-private-key.pem` exists

**Services Running**:

- [ ] MongoDB container
- [ ] Redis container
- [ ] Docker available

**GitHub**:

- [ ] App created
- [ ] App installed on repo(s)
- [ ] Webhooks configured

---

## 🎉 You're Done!

Create a PR and watch ReviewMesh analyze it automatically!

**Dashboard**: http://localhost:5173

---

## ⚠️ Common Issues

**404 on GitHub App page?**
→ App doesn't exist yet, complete Part 1

**Private key not found?**
→ Run: `Test-Path ./github-app-private-key.pem`
→ If false, move the .pem file from Downloads

**smee not working?**
→ Check the URL matches in GitHub App settings
→ Restart smee-client

**No webhooks received?**
→ Check smee-client is running
→ Verify webhook URL in GitHub App
→ Check API server on :4000

---

**Need help at any step? Just ask!**
