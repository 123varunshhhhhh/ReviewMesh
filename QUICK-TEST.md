# ⚡ Quick Test - ReviewMesh

## 🎯 You're Almost There!

Your ReviewMesh is fully configured. Just follow these 5 steps:

---

## ✅ Step 1: Restart API Server

**Terminal 1** (API):

```powershell
# Press Ctrl+C to stop, then:
cd apps/api
pnpm dev
```

Wait for: `ReviewMesh API listening port:4000`

---

## ✅ Step 2: Fix smee.io (Important!)

**Terminal 3** (smee):

```powershell
# Press Ctrl+C, then run:
smee -u https://smee.io/LyWDXIL6bP7qUw9n -t http://localhost:4000/webhooks/github
```

Wait for: `Forwarding https://smee.io/LyWDXIL6bP7qUw9n to http://localhost:4000/webhooks/github`

---

## ✅ Step 3: Create Test PR

Pick ANY repository from your GitHub account, then:

```powershell
# Clone it (or use existing local copy):
cd C:\Users\Varun\OneDrive\Desktop
git clone https://github.com/123varunshhhhhh/YOUR-REPO.git
cd YOUR-REPO

# Create test branch:
git checkout -b test-reviewmesh

# Make a change:
echo "// Test ReviewMesh" > test.js
git add test.js
git commit -m "test: trigger ReviewMesh"
git push origin test-reviewmesh
```

Then go to GitHub and **create a Pull Request**!

---

## ✅ Step 4: Watch It Work!

### Check smee Terminal:

Should show: `POST /LyWDXIL6bP7qUw9n - 200`

### Check API Terminal:

Should show:

```
INFO: Received webhook: pull_request.opened
INFO: Queued review job
```

### Check GitHub PR:

Wait 10-60 seconds for ReviewMesh to post a comment!

### Check Dashboard:

http://localhost:5173 → Click "Review Runs" → See your new review!

---

## ⚠️ Troubleshooting

**No webhook?**
→ Make sure smee shows port **4000** not 3000

**API error?**
→ Check terminal for red error messages
→ Verify Docker containers running: `docker ps`

**Dashboard empty?**
→ Sign in with GitHub (top right)
→ Refresh the page

---

## 🎉 That's It!

If you see the webhook come through and API logs show job queued, **IT'S WORKING!** 🚀

The analysis takes 10-60 seconds, then you'll see results on GitHub and in your dashboard.

---

**Full guide**: See `TEST-REVIEWMESH.md` for detailed troubleshooting.
