---
name: connect-google-cloud
description: Plain-English, step-by-step guided Google Cloud sign-in helper for non-technical West Virginia state staff and engineers alike. Checks whether the Google Cloud CLI (gcloud) is installed and signed in, walks through one browser sign-in (gcloud auth login --update-adc) covering Cloud Run, BigQuery, and Clawy Live voice, provides an OS-specific terminal cheat sheet when manual sign-in is needed, selects the active project, and troubleshoots common login errors without ever exposing tokens or using service-account JSON keys. Trigger on /connect-google-cloud, "sign in to Google Cloud", "log in to Google Cloud", "connect my Google Cloud account", "help me run gcloud auth login", "how do I open the terminal", "fix gcloud login", "my Google Cloud session expired", or "set up Clawy Live voice login". Don't use for Google Workspace connectors (Drive, Gmail, Docs, Sheets, Slides, Calendar - connect those under Antigravity's Marketplace), GitHub authentication, or changing IAM roles.
---

# Guided Google Cloud Sign-In (`/connect-google-cloud`)

Walk West Virginia state staff through signing in to Google Cloud in plain English - zero jargon, zero token leaks, and zero service-account key files. One browser sign-in (`gcloud auth login --update-adc`) unlocks **Cloud Run** (`/deploy-cloudrun`), **BigQuery** (`/bigquery-architect`), and real-time **Clawy Live** voice in **WV Skills**.

## Security Rules (Always Enforce)
- **End-user identity only:** Always sign in with the user's own work account (Google Workspace or Entra-synced SSO). Never download, create, or ask for a service-account `.json` key file.
- **Never expose secrets or tokens:** Never run `gcloud auth print-access-token` to display a token, never print `application_default_credentials.json`, and never ask the user to paste a password, access token, or credential file into chat.
- **No policy bypasses:** If device policy blocks installing `gcloud` or blocks Google Cloud sign-in, stop, keep deliverables local (WV Preview or Google Drive), and give the user a short message to send to IT.

---

## Step 1: Run a Silent Readiness Check First

Do not ask the user to open a terminal until you check what is already set up. Run the read-only check matching their OS (only reports presence, email, and project ID - never secrets):

**macOS / Linux:**
```bash
command -v gcloud >/dev/null 2>&1 && echo "GCLOUD=ok" || echo "GCLOUD=missing"
gcloud auth list --filter=status:ACTIVE --format="value(account)" 2>/dev/null | sed 's/^/ACCOUNT=/'
gcloud config get-value project --quiet 2>/dev/null | sed 's/^/PROJECT=/'
test -f "$HOME/.config/gcloud/application_default_credentials.json" && echo "ADC=present" || echo "ADC=missing"
```

**Windows PowerShell:**
```powershell
if (Get-Command gcloud -ErrorAction SilentlyContinue) { "GCLOUD=ok" } else { "GCLOUD=missing" }
$acct = gcloud auth list --filter="status:ACTIVE" --format="value(account)" 2>$null; "ACCOUNT=$acct"
$proj = gcloud config get-value project --quiet 2>$null; "PROJECT=$proj"
if (Test-Path "$env:APPDATA\gcloud\application_default_credentials.json") { "ADC=present" } else { "ADC=missing" }
```

- **If `GCLOUD=ok`, `ACCOUNT` is their work email, `PROJECT` is set (not `(unset)`), and `ADC=present`:** Confirm in one friendly sentence that they are already connected (show account email and project ID) and ask if they want to jump straight back to their task (`/deploy-cloudrun`, `/bigquery-architect`, or **Clawy Live**).
- **If `GCLOUD=missing`:** Go to Step 2.
- **If `ACCOUNT` is empty, wrong, expired, or `ADC=missing`:** Go to Step 3.

---

## Step 2: If the Google Cloud CLI (`gcloud`) Is Missing

Explain in one plain-English sentence: *"Connecting to Google Cloud services needs Google's free official sign-in tool (Google Cloud CLI)."*

- Ask for the user's OK before downloading anything.
- Install **only** from Google's official documentation (`https://cloud.google.com/sdk/docs/install`) - never a third-party mirror or unofficial script.
- If the install fails because of admin rights, software allowlisting, or corporate device policy, **stop immediately** and hand them a 2-sentence note for IT requesting installation of the Google Cloud CLI. Remind them that local dashboards, slides, flyers (WV Preview), and Google Drive still work without it.
- After installation completes, note that they may need to close and reopen the terminal (or reload Antigravity) so `gcloud` is recognized.

---

## Step 3: Sign In With One Browser Click

Tell the user what is about to happen **before** running anything:
1. Their normal web browser (Chrome, Edge, or Safari) will open to the standard Google / agency SSO sign-in page.
2. Pick their **work account** (for example `you@wv.gov`), **not** a personal Gmail account.
3. Click **Allow** when asked - because `--update-adc` signs in both the command-line tool (Cloud Run / BigQuery) and local app credentials (**Clawy Live** voice), the browser may ask them to click **Allow** twice. That is normal.
4. When the browser says *"You are now authenticated"*, close that browser tab and come back to Antigravity.

### Option A: Launch directly from Antigravity (fastest - try first with user's OK)
Ask the user to click **Accept** on:
```bash
gcloud auth login --update-adc
```

### Option B: Manual Terminal Cheat Sheet (if Sandbox mode blocks the browser popup or redirect)
If Antigravity's sandbox blocks the browser from opening or blocks the local callback port, reassure the user nothing is broken and show **only the steps for their OS**:

- **Inside Antigravity (Mac or Windows):** Press `` Ctrl + ` `` (the backtick key next to `1`) - or click **Terminal -> New Terminal** in the top menu bar. Paste the command below and press **Enter**.
- **On Mac (separate window):** Press `Cmd + Space`, type `Terminal`, press **Enter**, paste the command below, and press **Enter**.
- **On Windows (separate window):** Click the **Start** button, type `PowerShell`, press **Enter**, paste the command below, and press **Enter**.

Command to paste:
```bash
gcloud auth login --update-adc
```

*(If the user **only** needs Cloud Run or BigQuery CLI and declines the second prompt, `gcloud auth login` alone works for CLI commands; **Clawy Live** voice specifically requires ADC via `--update-adc` or `gcloud auth application-default login`.)*

---

## Step 4: Set the Active Project & Verify

Once the user says they finished signing in:
1. Re-run the Step 1 read-only check to confirm their active account email and `ADC=present`.
2. If `PROJECT` is empty or `(unset)`:
   - If the user is publishing a web app or dashboard and has the Google Drive connector enabled, check their `Antigravity Templates` folder first for an IT-provided deployment project ID.
   - Otherwise, list up to 20 projects they already have access to and ask them to pick one by name:
     ```bash
     gcloud projects list --format="table(projectId,name)" --limit=20
     ```
   - Set it with their confirmation:
     ```bash
     gcloud config set project YOUR_PROJECT_ID
     ```
   - If they plan to use **Clawy Live** voice (Vertex AI), also set the ADC quota project:
     ```bash
     gcloud auth application-default set-quota-project YOUR_PROJECT_ID
     ```
3. Finish with a clean 3-line summary:
   - **Signed in as:** `<work email>`
   - **Active project:** `<project id>`
   - **Ready for:** Cloud Run, BigQuery, and Clawy Live voice *(or note if ADC was skipped)* - plus a direct offer to continue whatever they were trying to do.

---

## Step 5: Plain-English Rescue Guide (Common Errors)

| What the user sees | Plain-English cause | Exact fix |
| :--- | :--- | :--- |
| `gcloud: command not found` or `"not recognized"` right after installing | The open window hasn't refreshed its program list yet. | Close and reopen the terminal (or run **Reload Window** in Antigravity) and retry. |
| Browser does not open or localhost callback fails (`ERR_CONNECTION_REFUSED` / sandbox error) | Antigravity's sandbox or a local firewall blocked the automatic browser handoff. | Run `gcloud auth login --update-adc` in a normal Mac Terminal or Windows PowerShell window. On remote/headless machines without a local browser, add `--no-launch-browser` and follow the printed instructions. |
| Signed in with a personal `@gmail.com` account by mistake | Chrome defaulted to a personal profile. | Run `gcloud auth login --update-adc --force` and pick the work email, or switch an already-logged-in account with `gcloud config set account you@wv.gov`. |
| `UREQ_TOS_NOT_ACCEPTED` | First-time Google Cloud terms haven't been clicked yet. | Open `https://console.cloud.google.com/` once in the browser, sign in with the work account, accept the one-time terms prompt, and retry. |
| `Reauthentication failed` / `invalid_grant` / session expired | Agency security policies expire cloud sign-ins periodically (often daily). | Run `gcloud auth login --update-adc` again - same quick browser click. |
| `Access blocked` / admin approval required / empty `projects list` | IT has not assigned a Google Cloud project or enabled this sign-in for the user's account yet. | Stop and share the exact error message with agency IT so they can grant access. |
