---
name: connect-google-cloud
description: Fast, plain-English Google Cloud sign-in and Application Default Credentials (ADC) helper using gcloud auth login --update-adc. Handles authentication only (no service or MCP server checks, avoiding post-auth restarts) with an OS-specific terminal cheat sheet when Sandbox mode blocks browser launch. Trigger on /connect-google-cloud, "sign in to Google Cloud", "log in to Google Cloud", "connect my Google Cloud account", "help me run gcloud auth login", "how do I open the terminal", "fix gcloud login", or "my Google Cloud session expired". Don't use for Google Workspace connectors (Drive, Gmail, Docs, Sheets, Slides, Calendar), GitHub auth, IAM changes, or checking downstream MCP servers.
---

# Guided Google Cloud Sign-In (`/connect-google-cloud`)

## Fast-Path Rules (Follow Strictly to Keep This Fast)
- **Authentication only - skip all service/MCP checks:** Do **not** check, load, query, enable, or restart any MCP server or cloud service (leave downstream services for when the user actually asks to use them, so Antigravity does not prompt for a restart after ADC sign-in).
- **Minimal thinking, immediate answer:** Run **one** local check command below, then immediately return the result or the `gcloud auth login --update-adc` step. Do **not** run `gcloud projects list`, read Google Drive, or call network APIs unless the user explicitly asks to set a project.
- **End-user identity only:** Never print access tokens or `application_default_credentials.json`, never ask the user to paste credentials into chat, and never use a service-account `.json` key file.

## Step 1: One Fast Local Check (Offline, <1s)
Run only the snippet for the user's OS (checks presence and active email only - never tokens):

**macOS / Linux:**
```bash
command -v gcloud >/dev/null 2>&1 && echo "GCLOUD=ok" || echo "GCLOUD=missing"
gcloud auth list --filter=status:ACTIVE --format="value(account)" 2>/dev/null | sed 's/^/ACCOUNT=/'
test -f "$HOME/.config/gcloud/application_default_credentials.json" && echo "ADC=present" || echo "ADC=missing"
```

**Windows PowerShell:**
```powershell
if (Get-Command gcloud -ErrorAction SilentlyContinue) { "GCLOUD=ok" } else { "GCLOUD=missing" }
$a = gcloud auth list --filter="status:ACTIVE" --format="value(account)" 2>$null; "ACCOUNT=$a"
if (Test-Path "$env:APPDATA\gcloud\application_default_credentials.json") { "ADC=present" } else { "ADC=missing" }
```

- **If `GCLOUD=ok`, `ACCOUNT` shows their work email, and `ADC=present`:** Reply in 1-2 lines confirming they are already signed in and **stop**.
- **If `GCLOUD=missing`:** Tell them in one sentence that sign-in needs the official Google Cloud CLI (`https://cloud.google.com/sdk/docs/install`). Only install with their OK; if blocked by device policy or admin rights, stop and give a 2-sentence note to send to IT.
- **If `ACCOUNT` is empty or `ADC=missing`:** Go straight to Step 2.

## Step 2: Run One Browser Sign-In Command
In 2 short lines, let the user know: their browser will open to pick their **work account** (not personal Gmail), and it may ask them to click **Allow** twice (once for CLI, once for ADC).

Offer the command immediately:
```bash
gcloud auth login --update-adc
```

- **Option A (fastest):** Ask them to click **Accept** to run `gcloud auth login --update-adc` directly.
- **Option B (if Sandbox mode blocks the browser popup or localhost callback):** Show **only** the line for their OS so they can paste `gcloud auth login --update-adc`:
  - **Inside Antigravity:** Press `` Ctrl + ` `` (or **Terminal -> New Terminal**), paste, press **Enter**.
  - **Mac Terminal:** `Cmd + Space` -> type `Terminal` -> **Enter** -> paste -> **Enter**.
  - **Windows PowerShell:** Start button -> type `PowerShell` -> **Enter** -> paste -> **Enter**.

## Step 3: Quick Confirm & Stop (No Restart Needed)
When the user says they finished signing in, re-run Step 1 once to confirm `ACCOUNT=<work email>` and `ADC=present`. Report ready in one short line and **stop** - do not test downstream services, do not probe MCP servers, and do not trigger a restart. *(Only if the user explicitly asks to set or change their default project later: `gcloud config set project YOUR_PROJECT_ID` and `gcloud auth application-default set-quota-project YOUR_PROJECT_ID`.)*

## Troubleshooting (Only If an Error Occurs)
- **`gcloud` not found after install:** Close and reopen Terminal (or run **Reload Window** once).
- **Browser won't open / localhost blocked:** Run the command in normal Mac Terminal or Windows PowerShell outside the sandbox (or add `--no-launch-browser` on a remote machine).
- **Picked personal Gmail by mistake:** Run `gcloud auth login --update-adc --force` and pick the work account (or `gcloud config set account you@agency.gov`).
- **`UREQ_TOS_NOT_ACCEPTED`:** Visit `https://console.cloud.google.com/` once, sign in with the work account, and accept the one-time terms.
- **`Access blocked` / IT policy error:** Stop and share the exact error text with agency IT.
