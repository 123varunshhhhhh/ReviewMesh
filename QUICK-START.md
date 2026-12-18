# ReviewMesh - Quick Start Guide ⚡

## 🚀 Right Now - 3 Steps to See Your App

### Step 1: Open Your Browser

```
http://localhost:5173
```

### Step 2: Sign In with GitHub

1. Click the purple **"Sign in with GitHub"** button
2. Authorize the app on GitHub
3. You'll be redirected back to the dashboard

### Step 3: Explore the Dashboard

- Click through all the pages in the sidebar
- You'll see empty states (normal - no data yet!)

---

## ⚡ Want to See It With Data? (2 Options)

### Option A: Mock Data Demo (5 minutes)

**Just tell me: "Add mock data"**

I'll instantly add:

- 4 sample repositories
- 15 review runs
- 30 findings (bugs, security issues, etc.)
- Charts and analytics

Then refresh your browser and explore everything!

### Option B: Real GitHub Reviews (30 minutes)

Follow the detailed steps in `DEMO-GUIDE.md` to:

1. Create a GitHub App
2. Set up webhooks
3. Install on your repos
4. Get real PR reviews!

---

## 🎯 What You Should See Now

### Landing Page (Not Logged In):

```
┌─────────────────────────────────────┐
│   ReviewMesh Logo                   │
│                                     │
│   Automate Your Code Reviews        │
│   with AI-Powered Analysis          │
│                                     │
│   [Sign in with GitHub] ←── Click   │
└─────────────────────────────────────┘
```

### Dashboard (After Login):

```
┌─────────────────────────────────────────────┐
│ ☰  ReviewMesh          👤 YourUsername  ⏷  │
├─────────┬───────────────────────────────────┤
│ 📊 Dash │  Welcome back, YourUsername!      │
│ 📁 Repos│                                   │
│ 🔄 Runs │  Stats Cards:                     │
│ 🐛 Finds│  Total Repos: 0                   │
│ 📈 Analy│  Active Reviews: 0                │
│         │  Total Findings: 0                │
│         │                                   │
│         │  Recent Activity: (empty)         │
└─────────┴───────────────────────────────────┘
```

### Repositories Page:

```
┌────────────────────────────────────────┐
│  Repositories                          │
│                                        │
│  🤷 No repositories found              │
│  Add repositories to start reviewing   │
│                                        │
│  [+ Add Repository]                    │
└────────────────────────────────────────┘
```

**This is NORMAL!** No data = empty states.

---

## ✅ What's Working vs What's Empty

### ✅ Working Right Now:

- Authentication (login/logout)
- Navigation between pages
- API endpoints responding
- Database connected
- Redis connected
- UI rendering properly

### 📦 Empty (But Ready):

- No repositories configured
- No review runs executed
- No findings to display
- No analytics data

---

## 🤔 What Should I Do?

### If You Want Quick Demo:

Say: **"Add mock data for demo"**

- I'll populate everything
- You can explore the full UI
- Takes 2 minutes

### If You Want Real Reviews:

Say: **"Help me set up GitHub App"**

- I'll guide you step-by-step
- Takes 20-30 minutes
- You'll get real PR reviews

### If You're Happy Just Testing:

You're done! Everything works.

- Try logging in/out
- Navigate around
- When ready for data, just ask

---

## 🐛 Any Issues?

### Auth not working?

- Check both terminals are running
- Refresh the page
- Clear browser cache

### Can't see logout button?

- Look top right corner
- It says "Sign Out" (white button)
- Click your username dropdown

### API errors?

```powershell
# Check Docker containers:
docker ps

# Should see: reviewmesh-mongodb, reviewmesh-redis
# If not running:
docker-compose up -d
```

---

## 📂 Project Structure Reminder

```
ReviewMesh/
├── apps/
│   ├── api/          ← Backend (runs on :4000)
│   └── web/          ← Frontend (runs on :5173)
├── packages/
│   └── shared/       ← Shared types
├── docker-compose.yml ← MongoDB + Redis
├── .env              ← Your secrets (OAuth, DB)
└── DEMO-GUIDE.md     ← Full detailed guide
```

---

## 🎉 Your App is 100% Ready!

All you need now is **data** to display.

**Choose your adventure:**

1. 🎭 Mock data for instant demo
2. 🔧 GitHub App for real reviews
3. 🧪 Keep testing as-is

Just tell me what you want to do next! 🚀

---

**Quick Links:**

- 🌐 App: http://localhost:5173
- 🔧 API: http://localhost:4000
- 📖 Full Guide: DEMO-GUIDE.md
- 🐙 GitHub Settings: https://github.com/settings/apps
