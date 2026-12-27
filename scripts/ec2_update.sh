#!/usr/bin/env bash
# Fallback if GitHub's servers cannot reach Metabase (e.g. port 3000 is open only to your IPs).
# Run this from cron on the EC2 box instead; it fetches the data and pushes it to GitHub.
#   crontab -e  ->  30 */2 * * * /home/ec2-user/brand-dashboard/scripts/ec2_update.sh >> /home/ec2-user/brand-dashboard/update.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a      # DASHBOARD_PASSWORD=...  (chmod 600 .env)
git pull --rebase --quiet
node scripts/fetch_data.mjs "$@"
git add -A docs/data
git diff --cached --quiet || { git commit -qm "Data update $(TZ=Asia/Kolkata date '+%d %b %Y %H:%M') IST"; git push -q; }
