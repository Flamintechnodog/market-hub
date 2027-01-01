# Market Hub

Your phone market app. Stage 1: Home screen with the pinned ticker strips (My list and Yahoo trending), search, the S&P 500 chart that switches to any symbol you tap, index sector donuts, My list, and a Refresh button.

How it works: a Python script (`scripts/fetch.py`, using yfinance like your Steam Deck hub) runs on GitHub's servers every 15 minutes during market hours, saves the results to `docs/data/home.json`, and GitHub Pages serves the app. Nothing runs on your phone or at home, and it's free.

---

## One-time setup (about 15 minutes)

### 1. Create the repository
1. Sign up at github.com if you don't have an account (free).
2. Click **+** (top right) › **New repository**.
3. Name it `market-hub`, choose **Public**, leave everything else unticked, click **Create repository**.

### 2. Upload the code
Easiest with Claude Code on your computer: unzip this folder, open it in Claude Code and say *"push this folder to my new GitHub repo market-hub on the main branch"*.

Or in a terminal, inside the unzipped `market-hub` folder (replace `YOUR-USERNAME`):

```
git init -b main
git add .
git commit -m "Market Hub stage 1"
git remote add origin https://github.com/YOUR-USERNAME/market-hub.git
git push -u origin main
```

Check on GitHub that you can see a `.github/workflows/fetch.yml` file. (If you uploaded through the website and it's missing, use **Add file › Create new file**, type `.github/workflows/fetch.yml` as the name and paste the file's contents.)

### 3. Turn on the website
Repository **Settings › Pages**: Source **Deploy from a branch**, Branch **main**, folder **/docs**, **Save**.
After a minute your app lives at `https://YOUR-USERNAME.github.io/market-hub/`.

### 4. Let the data script save its results
Repository **Settings › Actions › General › Workflow permissions**: choose **Read and write permissions**, **Save**.

### 5. Get the first real data
Open the **Actions** tab (click the green button to enable workflows if asked), choose **Fetch market data**, then **Run workflow**. It takes about 2 minutes. When it's done, the yellow "sample numbers" banner in the app disappears.

### 6. Put it on your iPhone
1. Open `https://YOUR-USERNAME.github.io/market-hub/` in Safari.
2. Tap **Share** › **Add to Home Screen** › **Add**.
3. Open it from the new icon. It runs full screen like an app.

### 7. Turn on Refresh and list editing (token)
The Refresh button and editing My list ask GitHub to do things for you, so the app needs a token. It's saved only on your phone.

1. On GitHub: your photo › **Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token**.
2. Name: `Market Hub phone`. Expiration: up to a year (put a reminder in your calendar to renew it).
3. **Repository access**: *Only select repositories* › `market-hub`.
4. **Permissions › Repository permissions**: **Actions: Read and write**, **Contents: Read and write**.
5. **Generate token**, copy it.
6. In the app: scroll to the bottom of Home › **Settings**, paste the token, check the repository says `YOUR-USERNAME/market-hub`, **Save**. You should see "Connected to GitHub".

---

## Using it
- **Tap any symbol** in either ticker strip (or in My list or search) to chart it. "Back to S&P 500" returns to the default.
- **Refresh** asks GitHub to fetch new data right away. New numbers show up in 1 to 2 minutes; the app checks every 15 seconds and updates itself.
- **Search** finds anything the app already tracks. For a new symbol, tap **Add to My list** (Canadian stocks end in `.TO`, e.g. `BNS.TO`).
- **My list › Edit** to reorder, remove or add symbols.
- **Equity tab**: pick a stock in Search, tap a row in My list, or tap "Indicators, analysts and news" under the Home chart. It shows the price with its 50 and 200-day averages, technical indicators, the 52-week range, analyst ratings and targets, fair value against industry peers, dividends and news. While you're on Equity, tapping a symbol in either ticker strip opens it there. The star adds or removes the stock from My list.
- **My list tab**: filter by group (grouped automatically by sector, with Banks and ETFs on their own), sort by % change, A to Z or closeness to the 52-week high. Amber notes show your alerts and earnings or ex-dividend dates in the next 3 weeks. The + button opens Search to add a symbol.
- **Alerts**: tap the bell on a My list row. Choose price above or below, a big daily move, a new 52-week high or low, crossing the 50 or 200-day average, a golden or death cross, RSI above 70 or below 30, a reminder before earnings or the ex-dividend date, or an analyst rating or target change. Each alert fires once or every time, and can stay quiet outside market hours. The bell at the top of My list opens the Alerts screen: setup, an inbox of everything that fired, and all your alerts with pause and delete.
- **ETFs tab › Screen ETFs**: filter by type, sort by 1-year return, lowest fee (MER) or yield, and tap a card for its top 10 holdings, sector mix and returns. "Add an ETF to this list" saves a new symbol to `config/etfs.json`; fees and holdings fill in over the next few runs.
- **ETFs tab › Build a portfolio**: change each ETF's weight in 5% steps until the total is 100%, then Save. It shows the blended fee and yield, growth of $10,000 over 5 years against XIU (real monthly prices, rebalanced yearly), the combined sectors, largest holdings and country split. Portfolios are saved on your phone only; use ••• to copy a backup into Notes.
- **Rotation tab**: ranks the 11 BMO sector ETFs (ZXLK, ZXLF and so on) by the average of their 1, 3 and 6-month returns. Your rotation holds the top 4 equally and keeps a holding while it stays in the top 5. On review days (Tuesday and Thursday) the Next review card shows any swap your rules call for: tap **Log this swap** after you place the trade, **Wait** to skip it, or log a no-change review. It also shows your rotation's value against all 11 sectors at equal weight, a rotation graph against the S&P 500 (VFV) with a 5-week tail per sector, and your review log. **+ New rotation** starts a paper version with 3, 4 or 5 holdings on any date in the past year, or with the ETFs you actually hold. Rotations are saved on your phone only; use **Manage** to back them up. Tap a sector to open it in Equity.
- Alerts are checked each time the data updates, so they can be up to about 15 minutes behind the market.
- Equity details cover stocks on My list and the Trending list. Prices and indicators update with every run. Analyst ratings, peers and dividends refresh about twice a day, and news for My list every few hours. A newly added stock fills in over the next few runs.
- Data refreshes on its own on weekdays: about every 5 minutes from 9:30 to 4:00 Toronto time, and every 15 minutes in pre-market (from 4:00 am) and after hours (until 8:00 pm). Each scheduled GitHub run keeps fetching for about an hour, because GitHub often starts scheduled runs late. The newest prices go to the `live` branch right away, and the app reads them from there (this needs the GitHub token in Settings); without a token it reads the website's copy, which is saved about every 15 minutes. While the app is open it checks for new prices every minute. TSX prices from Yahoo are themselves 15 minutes behind.
- **Pre-market and after-hours prices** appear under the regular price, labelled Pre-market (Pre) or After hours (After hrs, AH in the ticker strips), with the time of the last trade. Only US-listed stocks have them; the TSX has no extended session on Yahoo, and indexes don't trade then.

## Alerts on your iPhone (ntfy)
Alerts are sent through ntfy, a free notification app. The topic name works like a password: anyone who knows it can read your alerts.
1. Install **ntfy** from the App Store. In Market Hub, open **My list › bell › Set up**, copy your topic, then in ntfy tap **+** and subscribe to it.
2. On GitHub: repository **Settings › Secrets and variables › Actions › New repository secret**. Name `NTFY_TOPIC`, value: your topic.
3. In Market Hub, tap **Send test**. Fired alerts also appear in the app's inbox, even without ntfy.

## Changing things
- **My list**: `config/watchlist.json` (or edit from the app).
- **Alerts**: `config/alerts.json` (or edit from the app). What fired, and each alert's state, is in `docs/data/alerts.json`.
- **ETF list**: `config/etfs.json` (or add from the app). `geo` is the rough Canada / US / International / Emerging split.
- **Rotation sectors and benchmark**: `ROTATION_ETFS` and `ROTATION_BENCH` near the Rotation section of `scripts/fetch.py`.
- **Index sector weights**: `config/indexes.json`. They're approximate, so update them a few times a year. TSX sectors without their own ETF use a few large stocks as a stand-in.
- **App icon**: replace the three files in `docs/icons/` with square PNGs of the same sizes (180, 192, 512 pixels), for example a photo of Charlie. Then delete and re-add the Home Screen icon.

## If something looks wrong
- **Numbers stopped updating**: open the **Actions** tab and look at the latest run. A red run shows what failed. If Yahoo was rate-limiting (a "Too Many Requests" error), the app keeps the last good data and the next run usually works.
- **Scheduled runs stopped**: GitHub can pause schedules on quiet repositories. The Actions tab will show a button to turn them back on.
- **Refresh says GitHub said 401 or 403**: the token expired or is missing a permission. Make a new one (step 7).

Data comes from Yahoo Finance through yfinance. It's unofficial and delayed, so keep this for personal use, not client work.
