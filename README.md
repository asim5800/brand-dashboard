# Brand performance dashboard

A web app on GitHub Pages showing, for every brand, day by day:

- **Leads**: fresh leads by created date, the loans they produced, and lead → loan %, with the top lead sources per day
- **Disbursal**: fresh and repeat, amount and count, by disbursal date
- **Collection**: amount due and received by due date, collection % against the 85% floor
- **Targets**: month to date against target, a month-end projection, and the daily pace needed
- **AUM** by DPD bucket and a monthly fresh/repeat and collection trend for each brand

## Features

- Date presets (today, yesterday, last 7 days, this month, last month) and any custom range
- Brand chips: pick any set of brands; shift-click a chip to see that brand alone
- KPI cards with change against the previous period of the same length
- Alerts: stale data, collection well under the floor, brands far behind target, sudden drops in lead → loan
- Sortable brand table with totals; click a brand for its daily charts, AUM buckets, monthly trend and lead sources
- Day-by-day table
- CSV download of both tables
- Light and dark themes; your filters stay in the address bar, so a link opens the same view
- Optional password: the data file is encrypted (AES-256-GCM) and the page asks for the password

## How it works

```
Metabase public dashboards ──► GitHub Action (every 2 h) ──► docs/data/dashboard(.enc).json ──► GitHub Pages site
```

The page can't read Metabase directly: GitHub Pages is HTTPS and Metabase is plain HTTP on port 3000, so browsers block the request. A scheduled job reads Metabase and saves a data file next to the page instead.

The fetcher (`scripts/fetch_data.mjs`, logic in `scripts/lib.mjs`) uses only Metabase's public dashboard API, so it needs no Metabase login. It recognises each card by its columns, so it handles both dashboard layouts in use. Each run merges into the previous data, so days that have dropped off the month-to-date cards are kept.

## Set up (about 10 minutes)

1. **Create a private repository** on GitHub, for example `brand-dashboard`, and upload the contents of this folder (keep the folder structure, including `.github`).
2. **Set the password** (required): repository **Settings › Secrets and variables › Actions › New repository secret**, name `DASHBOARD_PASSWORD`, value of your choice. Only the encrypted file is ever committed; the update stops with an error if the secret is missing.
3. **Allow the workflow to push**: **Settings › Actions › General › Workflow permissions** › *Read and write permissions* › Save.
4. **Run it once**: **Actions › Update dashboard data › Run workflow**, tick *backfill*. It reads every day of the month for 13 brands; Metabase answers each lead query in 10–20 seconds, so the first run takes about 15–20 minutes. Regular runs read only the last 3 days and take a couple of minutes.
5. **Turn on Pages**: **Settings › Pages** › Source *Deploy from a branch* › Branch `main`, folder `/docs` › Save. The site appears at `https://<your-user>.github.io/brand-dashboard/`.

After that it updates itself every 2 hours. To change the schedule, edit the `cron` line in `.github/workflows/update-data.yml` (times are UTC).

### If the workflow can't reach Metabase

If step 4 fails with *No brand could be read*, the Metabase server only accepts connections from certain IP addresses, and GitHub's servers aren't among them. Run the update from your EC2 server instead:

```bash
# on the EC2 box
sudo dnf install -y nodejs git
git clone git@github.com:<your-user>/brand-dashboard.git && cd brand-dashboard
echo 'DASHBOARD_PASSWORD=your-password' > .env && chmod 600 .env
./scripts/ec2_update.sh --backfill          # first run
crontab -e                                   # then add:
# 30 */2 * * * /home/ec2-user/brand-dashboard/scripts/ec2_update.sh >> /home/ec2-user/brand-dashboard/update.log 2>&1
```

Give the server push access with a deploy key (repository **Settings › Deploy keys**, *Allow write access*), and disable the scheduled workflow so the two don't clash.

## Privacy

GitHub Pages sites are public, even from a private repository (except on GitHub Enterprise with private Pages). With `DASHBOARD_PASSWORD` set, the data file is encrypted, so anyone without the password sees only the login box. The page also asks search engines not to index it. The data is brand-level totals only, with no customer details. If you really want it unencrypted, add `ALLOW_UNENCRYPTED: true` to the workflow's `env`; anyone who finds the URL can then read the numbers.

## Changing brands or targets

Edit `config/brands.json`:

- `target_cr`: the month's disbursal target in ₹ crore
- `dashboard`: the brand's Metabase public dashboard id (the part after `/public/dashboard/`)
- `marketing_card`: the card name for that brand on the marketing dashboard (Jhatpat uses "JhatPat Marketing", the card that reports loans)
- `target_only: true`: include a target without a Metabase mapping; live metrics remain blank until dashboard details are added

Commit the change; the next run picks it up.

## Notes on the numbers

- **Leads** are fresh (non-reloan) leads by created date. Loans from leads count against the day the lead came in, so recent days rise as those leads convert.
- **Disbursal** is by disbursal date, from each brand's daily disbursal card. The `user_type=NEW` filter in the marketing link isn't connected to most cards, so it isn't used.
- **Collection** is by due date, using loan amount received ÷ loan amount due (the same basis as the dashboards' collection cards). Recent due dates rise as payments come in, and future due dates are left out of totals.
- **Projection** = disbursed so far + today at the larger of today's amount or the last-7-day average + the rest of the month at that average.
- **Monthly trend** amounts come from the dashboards' month cards, which are rounded to ₹0.01 crore.

## Run locally

```bash
DASHBOARD_PASSWORD=yourpass node scripts/fetch_data.mjs --backfill   # needs network access to Metabase
npx serve docs                            # then open http://localhost:3000
```
