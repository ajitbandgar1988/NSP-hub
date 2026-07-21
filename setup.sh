#!/usr/bin/env bash
# Campus Hub — guided local setup + push + (optional) deploy.
# Run this from inside the campus-hub folder: bash setup.sh

set -euo pipefail

BOLD="\033[1m"; GREEN="\033[32m"; YELLOW="\033[33m"; RED="\033[31m"; RESET="\033[0m"
info()  { echo -e "${BOLD}==>${RESET} $1"; }
ok()    { echo -e "${GREEN}✓${RESET} $1"; }
warn()  { echo -e "${YELLOW}!${RESET} $1"; }
fail()  { echo -e "${RED}✗${RESET} $1"; exit 1; }

echo -e "${BOLD}Campus Hub setup${RESET}"
echo "This will configure your .env, install dependencies, and optionally"
echo "push to GitHub and deploy with Vercel. Ctrl+C any time to stop."
echo ""

# ---------------------------------------------------------------------------
# 0. Sanity checks
# ---------------------------------------------------------------------------
command -v node >/dev/null 2>&1 || fail "Node.js isn't installed. Get it from https://nodejs.org (v18+) and re-run this script."
command -v npm  >/dev/null 2>&1 || fail "npm isn't installed (it usually comes with Node.js)."
NODE_MAJOR=$(node -e "console.log(process.versions.node.split('.')[0])")
if [ "$NODE_MAJOR" -lt 18 ]; then
  warn "Node $NODE_MAJOR detected — Vite prefers Node 18+. Things may still work, but consider upgrading."
fi
ok "Node $(node -v) / npm $(npm -v) found"

if [ ! -f "package.json" ] || [ ! -f "src/App.jsx" ]; then
  fail "Run this script from inside the campus-hub folder (the one with package.json and src/App.jsx)."
fi

# ---------------------------------------------------------------------------
# 1. .env — Supabase project URL + anon key
# ---------------------------------------------------------------------------
info "Step 1 of 4: Supabase connection"
if [ -f ".env" ]; then
  ok ".env already exists — leaving it as is. Delete it first if you want to re-enter these values."
else
  echo "You need a Supabase project first: https://supabase.com -> New project."
  echo "Then run supabase/schema.sql in its SQL Editor before continuing here."
  echo ""
  read -rp "Supabase Project URL (e.g. https://abcxyz.supabase.co): " SUPABASE_URL
  read -rp "Supabase anon public key: " SUPABASE_ANON_KEY

  if [[ -z "$SUPABASE_URL" || -z "$SUPABASE_ANON_KEY" ]]; then
    fail "Both values are required. Find them under Project Settings -> API in Supabase."
  fi

  cat > .env << EOF
VITE_SUPABASE_URL=${SUPABASE_URL}
VITE_SUPABASE_ANON_KEY=${SUPABASE_ANON_KEY}
EOF
  ok "Wrote .env"
fi
echo ""

# ---------------------------------------------------------------------------
# 2. Install dependencies
# ---------------------------------------------------------------------------
info "Step 2 of 4: Installing dependencies"
npm install
ok "Dependencies installed"
echo ""

read -rp "Start the local dev server now to test it? [y/N] " RUN_DEV
if [[ "$RUN_DEV" =~ ^[Yy]$ ]]; then
  info "Starting dev server — press Ctrl+C when you're done testing to continue setup."
  npm run dev || true
fi
echo ""

# ---------------------------------------------------------------------------
# 3. Git init + commit + push to GitHub
# ---------------------------------------------------------------------------
info "Step 3 of 4: Git & GitHub"
command -v git >/dev/null 2>&1 || fail "git isn't installed. Get it from https://git-scm.com and re-run."

if [ ! -d ".git" ]; then
  git init -q
  ok "Initialized git repo"
fi

if [ ! -f ".gitignore" ]; then
  cat > .gitignore << 'EOF'
node_modules
dist
.env
.DS_Store
EOF
  ok "Wrote .gitignore (node_modules, dist, and .env are excluded — never commit .env)"
fi

git add -A
if git diff --cached --quiet; then
  ok "Nothing new to commit"
else
  git commit -q -m "Campus Hub setup" || true
  ok "Committed local changes"
fi

if git remote get-url origin >/dev/null 2>&1; then
  EXISTING_REMOTE=$(git remote get-url origin)
  ok "git remote 'origin' already set to: $EXISTING_REMOTE"
  read -rp "Push to it now? [y/N] " DO_PUSH
  if [[ "$DO_PUSH" =~ ^[Yy]$ ]]; then
    git branch -M main
    git push -u origin main
    ok "Pushed to $EXISTING_REMOTE"
  fi
else
  echo "Create an empty repo on GitHub first (github.com/new — don't add a README),"
  echo "then paste its URL below. Leave blank to skip this step."
  read -rp "GitHub repo URL (e.g. https://github.com/you/campus-hub.git): " REPO_URL
  if [[ -n "$REPO_URL" ]]; then
    git remote add origin "$REPO_URL"
    git branch -M main
    git push -u origin main
    ok "Pushed to $REPO_URL"
  else
    warn "Skipped GitHub push. Run this later:"
    echo "    git remote add origin <your-repo-url>"
    echo "    git branch -M main && git push -u origin main"
  fi
fi
echo ""

# ---------------------------------------------------------------------------
# 4. Deploy with Vercel (optional)
# ---------------------------------------------------------------------------
info "Step 4 of 4: Deploy"
read -rp "Deploy now with the Vercel CLI? [y/N] " DO_VERCEL
if [[ "$DO_VERCEL" =~ ^[Yy]$ ]]; then
  if ! command -v vercel >/dev/null 2>&1; then
    info "Installing Vercel CLI (one-time)..."
    npm install -g vercel
  fi
  info "Vercel will open a browser login if you're not already signed in,"
  echo "then ask a few setup questions — defaults are fine for all of them."
  vercel --yes || warn "Vercel deploy didn't finish — you can re-run 'vercel' any time from this folder."

  echo ""
  warn "Important: after this deploy, add your two env vars in the Vercel dashboard"
  echo "  (Project -> Settings -> Environment Variables):"
  echo "    VITE_SUPABASE_URL"
  echo "    VITE_SUPABASE_ANON_KEY"
  echo "  then trigger a redeploy from the Vercel dashboard so they take effect."
  echo ""
  warn "Also update Supabase -> Authentication -> URL Configuration with your new"
  echo "  Vercel URL (Site URL + Redirect URLs), or email confirmation links will break."
else
  echo "No problem — deploy manually anytime:"
  echo "  1. https://vercel.com -> New Project -> import your GitHub repo"
  echo "  2. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY as env vars"
  echo "  3. Deploy"
  echo "  4. Update Supabase's Site URL / Redirect URLs to match the deployed URL"
fi

echo ""
ok "Setup script finished."
