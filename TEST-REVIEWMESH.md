# 🧪 Test ReviewMesh - Complete Guide

## ✅ Your Setup is Complete!

Everything is configured and ready. Now let's test it!

---

## 🔄 Pre-Test Checklist

Before creating a test PR, make sure all these are running:

### 1. Check Docker Containers
```powershell
docker ps
```
Should show:
- ✅ reviewmesh-mongodb (healthy)
- ✅ reviewmesh-redis (healthy)

### 2. Restart API Server (Important!)
Since you just added the Gemini API key, restart the API server:

**In your API terminal:**
1. Press `Ctrl+C`
2. Run:
   ```powershell
   cd apps/api
   pnpm dev
   ```
3. Wait for logs:
   ```
   INFO: Connected to MongoDB
   INFO: Connected to Redis
   INFO: ReviewMesh API listening port:4000
   ```

### 3. Check Web Frontend
**In your Web terminal**, it should still be running:
```
VITE ready in XXX ms
Local: http://localhost:5173
```

If not, restart it:
```powershell
cd apps/web
pnpm dev
```

### 4. Fix smee.io Target (Critical!)
**In your smee terminal**, it should show:
```
Forwarding https://smee.io/LyWDXIL6bP7qUw9n to http://localhost:4000/webhooks/github
```

⚠️ **If it shows port 3000**, press `Ctrl+C` and run:
```powershell
smee -u https://smee.io/LyWDXIL6bP7qUw9n -t http://localhost:4000/webhooks/github
```

---

## 🚀 Test 1: Create a Test Pull Request

### Option A: Use an Existing Repository

Pick any repository from your GitHub account where the app is installed.

### Option B: Create a New Test Repository

1. Go to: https://github.com/new
2. Name: `reviewmesh-test`
3. Make it **Public** or **Private** (both work)
4. ✅ Check "Add a README file"
5. Click **"Create repository"**

---

## 📝 Create the Test PR

### Step 1: Clone the Repository (if needed)

```powershell
# Clone your test repo:
cd C:\Users\Varun\OneDrive\Desktop
git clone https://github.com/123varunshhhhhh/YOUR-REPO-NAME.git
cd YOUR-REPO-NAME
```

### Step 2: Create a New Branch

```powershell
git checkout -b test-reviewmesh
```

### Step 3: Make a Test Change

```powershell
# Add a simple test file:
echo "// Test file for ReviewMesh" > test.js
echo "function hello() { console.log('Hello ReviewMesh!'); }" >> test.js

# Or modify README:
echo "" >> README.md
echo "## Testing ReviewMesh" >> README.md
echo "This is a test change to trigger code review." >> README.md
```

### Step 4: Commit and Push

```powershell
git add .
git commit -m "test: trigger ReviewMesh code review"
git push origin test-reviewmesh
```

### Step 5: Create Pull Request on GitHub

1. Go to your repository on GitHub
2. You'll see a yellow banner: **"test-reviewmesh had recent pushes"**
3. Click **"Compare & pull request"**
4. Title: `Test ReviewMesh Integration`
5. Click **"Create pull request"**

---

## 👀 What to Watch For

After creating the PR, watch these places:

### 1. smee.io Terminal
You should see:
```
POST /LyWDXIL6bP7qUw9n - 200
```

This means GitHub sent the webhook!

### 2. API Server Terminal
You should see logs like:
```
INFO: Received webhook: pull_request.opened
INFO: Repository: 123varunshhhhhh/YOUR-REPO
INFO: PR #1: Test ReviewMesh Integration
INFO: Queued review job: job-xxxxx
```

### 3. GitHub Pull Request Page
After a few seconds/minutes:
- 🔄 ReviewMesh should post a comment
- 💬 Comment will contain analysis results
- 🏷️ Labels might be added
- ✅ Check marks should appear

### 4. ReviewMesh Dashboard
Go to: http://localhost:5173

1. Click **"Review Runs"** in sidebar
2. You should see a new run:
   - Status: "reviewing" or "completed"
   - PR: #1 Test ReviewMesh Integration
   - Repository: YOUR-REPO-NAME

3. Click on the run to see details:
   - Files analyzed
   - Findings detected
   - Agent steps
   - Tokens used

---

## 🐛 Troubleshooting

### No Webhook Received (smee.io shows nothing)

**Check:**
1. smee.io URL in GitHub App settings matches your terminal
2. GitHub App is installed on the repository
3. smee-client is running

**Fix:**
- Go to: https://github.com/settings/apps
- Click your app → Edit
- Verify "Webhook URL" is: `https://smee.io/LyWDXIL6bP7qUw9n`
- Save changes

### Webhook Received but API Shows Nothing

**Check:**
1. smee is forwarding to port **4000** (not 3000)
2. API server is running
3. No firewall blocking localhost:4000

**Fix:**
```powershell
# Restart smee with correct target:
smee -u https://smee.io/LyWDXIL6bP7qUw9n -t http://localhost:4000/webhooks/github
```

### API Receives Webhook but Crashes

**Check API terminal for errors:**

**Common issues:**

1. **"Private key not found"**
   ```powershell
   # Verify file exists:
   Test-Path ./github-app-private-key.pem
   ```

2. **"MongoDB connection failed"**
   ```powershell
   # Check Docker:
   docker ps | Select-String mongodb
   ```

3. **"Redis connection failed"**
   ```powershell
   # Check Docker:
   docker ps | Select-String redis
   ```

4. **"Invalid Gemini API key"**
   - Check `.env` file has correct key
   - Try without Gemini first (comment out GEMINI_API_KEY line)

### No Comment on GitHub PR

**Possible reasons:**

1. **Analysis is still running** - Check API logs
2. **GitHub token issue** - App might need to generate installation token
3. **No findings** - Analysis completed but found no issues
4. **Error in analysis** - Check API logs for errors

### Dashboard Shows Nothing

**Check:**

1. You're logged in (top right shows your GitHub avatar)
2. Try refreshing the page
3. Check browser console (F12) for errors
4. Verify API is accessible: http://localhost:4000/health

---

## 📊 Expected Results

### On Success, You Should See:

✅ **smee.io**: Webhook delivered (200 OK)
✅ **API Logs**: 
   - Webhook received
   - Job queued
   - Analysis started
   - Analysis completed

✅ **GitHub PR**: Comment from ReviewMesh with findings
✅ **Dashboard**: New review run listed

### Timeline:
- **Instant**: Webhook delivery
- **1-5 seconds**: Job queued
- **10-60 seconds**: Analysis running
- **Result**: Comment posted, dashboard updated

---

## 🎉 Success Example

**What a successful run looks like:**

### API Logs:
```
INFO: Webhook received: pull_request.opened
INFO: Validating webhook signature... ✓
INFO: Repository: 123varunshhhhhh/reviewmesh-test
INFO: PR #1: Test ReviewMesh Integration
INFO: Creating review job...
INFO: Job queued: review-abc123
INFO: Starting multi-agent analysis...
INFO: Planner agent analyzing changes...
INFO: Security agent checking for vulnerabilities...
INFO: Code quality agent running...
INFO: Analysis complete! Found 3 findings
INFO: Posting review comment to GitHub...
INFO: Review posted successfully ✓
```

### GitHub PR Comment:
```
🤖 ReviewMesh Analysis

**Files Analyzed**: 2
**Findings**: 3
**Severity**: 1 Medium, 2 Low

### Medium Severity
- **test.js:2** - Missing semicolon could cause issues
  Suggested fix: Add semicolon at end of line

### Low Severity
- **README.md:5** - Spelling suggestion: "Reveiw" → "Review"
- **test.js:1** - Consider adding JSDoc comment

---
Powered by ReviewMesh • Analyzed in 15.3s
```

### Dashboard:
```
Review Runs

┌─────────────────────────────────────────┐
│ #1 Test ReviewMesh Integration          │
│ Status: ✅ Completed                     │
│ Repository: reviewmesh-test              │
│ Findings: 3 (1 medium, 2 low)           │
│ Duration: 15.3s                          │
│ Tokens: 2,547                            │
└─────────────────────────────────────────┘
```

---

## 🔄 Test Again

To test multiple times:

```powershell
# Make another change:
echo "// Another test" >> test.js
git add test.js
git commit -m "test: second review trigger"
git push origin test-reviewmesh

# Update the PR (or create a new one)
```

Each push to the PR branch will trigger a new review!

---

## 🎯 Next Steps After Successful Test

Once you confirm it works:

1. **Configure agents** - Customize which agents run
2. **Set severity thresholds** - Control what gets reported
3. **Enable auto-fix** - Let ReviewMesh fix issues automatically
4. **Add more repositories** - Install on other repos
5. **Customize rules** - Adjust analysis settings
6. **Invite team members** - Share access

---

## 📞 Need Help?

If something doesn't work:

1. **Check all 3 terminals** are running (API, Web, smee)
2. **Look for error messages** in API logs
3. **Verify webhook delivery** in smee terminal
4. **Check GitHub App permissions** are correct
5. **Ask me!** I can help debug specific issues

---

## ✅ Quick Verification Commands

```powershell
# Check everything is running:
.\check-status.ps1

# Check Docker:
docker ps

# Test API health:
curl http://localhost:4000/health

# Test webhook endpoint:
curl http://localhost:4000/health

# Check if smee is running:
Get-Process | Select-String smee
```

---
#TESTING ONCE MORE 
**Ready to test? Create that PR and watch the magic happen! 🚀**
