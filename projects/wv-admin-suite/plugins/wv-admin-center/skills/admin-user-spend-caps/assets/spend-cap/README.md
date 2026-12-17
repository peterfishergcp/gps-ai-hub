# Antigravity per-user spend cap (server-side) - deploy guide

Use this when the project is billed through a reseller and Cloud Billing per-user spend caps are not available. It caps each Antigravity user without installing anything on their laptop.

## How it works

1. Gemini Enterprise writes one usage log entry per Antigravity model call (Metadata-only logging: user, `client_name`, model, `quotaType`, tokens, WTU, estimated cost; never prompts, code or responses).
2. A log sink sends those entries to Pub/Sub.
3. A small Cloud Run service filters Antigravity calls (`CLIENT_NAME_REGEX`), classifies `NOOP_QUOTA` / `REGULAR_QUOTA` / `OVERAGE_QUOTA` and 3P models (`claude-*` / `gpt-*`), falls back to a built-in per-model token rate card if log cost fields are omitted, and adds up each user's spend for the Pacific Time billing month (plus optional 7-day weekly in-quota pool cap) in Firestore.
4. At the cap, the service enforces the block using the configured `ENFORCEMENT_BACKEND`:
   - `cloud_identity_group` *(default)*: adds the user to one Cloud-only Cloud Identity security group referenced by one IAM deny policy.
   - `iam_deny_policy` *(Workforce Identity Federation / WIF-native)*: updates the project IAM v2 deny policy (`DENY_POLICY_ID`) directly via optimistic-concurrency `etag` to add/remove the user's canonical `principal://iam.googleapis.com/locations/global/workforcePools/<pool>/subject/<subject>` (no Cloud Identity group required).
   - `auto` *(mixed fleet)*: uses the Cloud Identity security group for Google/Cloud Identity users and updates the IAM v2 deny policy directly for WIF principals.
5. The IAM deny policy blocks capped principals from Antigravity model calls (`businessaicode.googleapis.com/locations.generateContent`). Gemini Enterprise web chat keeps working.
6. On the 1st of the month at **00:00 Pacific Time (`America/Los_Angeles`)** — matching Google Cloud Billing — the service lets everyone back in. A 5-minute job lifts cooldowns, weekly pool resets, and cap increases.

## What to know before you deploy

- **GCDS Group Exclusion Rule (CRITICAL if using Active Directory + Google Cloud Directory Sync):** If your organization runs GCDS with `cloud_identity_group` or `auto`, the deny group (`YOUR_CAP_GROUP_EMAIL`) **must be Cloud-only and explicitly excluded from GCDS group sync** (add a Group Exclusion Rule matching `YOUR_CAP_GROUP_EMAIL`). Otherwise GCDS will wipe the group on its next sync and silently unblock capped users.
- **Deny scope trade-off (`locations.generateContent` vs. `*.*`):** The default `deploy/deny-policy.json` denies `businessaicode.googleapis.com/locations.generateContent`, which stops Antigravity model generation while leaving Gemini Enterprise web chat and non-generation metadata APIs working. Widening the rule to `businessaicode.googleapis.com/*.*` blocks every `businessaicode` endpoint (including auxiliary completion/metadata APIs) and can trigger noisier client errors; use `*.*` only if your security policy explicitly requires blocking all `businessaicode` methods.
- **The block lands after the spend, not before it.** Expect a short overshoot: usage keeps flowing until the group or deny policy change reaches IAM. In our test the block reached Antigravity about 35 seconds after the user crossed the line. After release, access returned in a little over a minute and flickered between allowed and denied on the way. Google documents that group or policy changes can take longer than this.
- **The running total can read slightly low.** Usage log entries are written on a best-effort basis.
- **The user's email or WIF subject identifier is processed and stored.** The usage log identifies users by email (Cloud Identity) or canonical Workforce Identity principal (`principal://iam.googleapis.com/locations/global/workforcePools/...`), and the service needs it to manage enforcement. Prompts, code and responses are never stored or logged by the service.
- **Keep "Prompt and response logging" off if you can.** With it on, full log entries (including content) pass through Pub/Sub on their way to the service. The service ignores the content, and the subscription keeps unprocessed messages for 10 minutes at most.
- **Start in monitor mode.** `ENFORCEMENT_MODE=monitor` meters and logs who would be capped without blocking anyone. Switch to `enforce` when the numbers look right.
- **Not covered:** users who reach models through a different route (direct Vertex AI access, a custom gateway, or a personal Google Account).

## Values to confirm first

| Value | Example |
| --- | --- |
| `YOUR_PROJECT_ID` | the project that holds the Gemini Enterprise licenses |
| `YOUR_REGION` | `us-east4` or `us-central1` |
| `YOUR_ORG_ID` | numeric organization ID |
| `YOUR_CAP_GROUP_EMAIL` | `agy-spend-capped@` your domain *(Cloud-only; exclude from GCDS)* |
| `MONTHLY_CAP_USD` | `25` |

Roles needed by the admin who runs the commands: Project Owner (or the matching service admin roles), **Deny Admin** (`roles/iam.denyAdmin`) for the deny policy, and permission to create groups in Cloud Identity.

Deny Admin can only be granted on the organization, not on a project (a project-level grant is rejected), and Project Owner does not include it. An organization admin grants it with:

```bash
gcloud organizations add-iam-policy-binding YOUR_ORG_ID --member=user:ADMIN_EMAIL --role=roles/iam.denyAdmin --condition=None --quiet
```

In **Gemini Enterprise > Settings > AI developer tools**, turn on **Metadata logging**.

## Deploy (run one command at a time, from this folder)

```bash
gcloud services enable firestore.googleapis.com cloudidentity.googleapis.com cloudscheduler.googleapis.com pubsub.googleapis.com run.googleapis.com cloudbuild.googleapis.com --project=YOUR_PROJECT_ID --quiet

gcloud iam service-accounts create agy-spend-cap --display-name="Antigravity spend cap runtime" --project=YOUR_PROJECT_ID --quiet
gcloud iam service-accounts create agy-spend-cap-invoker --display-name="Antigravity spend cap invoker" --project=YOUR_PROJECT_ID --quiet

gcloud firestore databases create --database=agy-spend-caps --location=YOUR_REGION --type=firestore-native --project=YOUR_PROJECT_ID --quiet
gcloud firestore fields ttls update expireAt --collection-group=seen --database=agy-spend-caps --enable-ttl --async --project=YOUR_PROJECT_ID --quiet
gcloud projects add-iam-policy-binding YOUR_PROJECT_ID --member=serviceAccount:agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --role=roles/datastore.user --condition=None --quiet

gcloud pubsub topics create agy-spend-cap-usage --project=YOUR_PROJECT_ID --quiet

# The upload exclusion list ships as gcloudignore.txt. Copy it into place before deploying.
cp ./service/gcloudignore.txt ./service/.gcloudignore
gcloud run deploy agy-spend-cap --source=./service --region=YOUR_REGION --no-allow-unauthenticated --ingress=internal --service-account=agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --max-instances=2 --set-env-vars=PROJECT_ID=YOUR_PROJECT_ID,FIRESTORE_DB=agy-spend-caps,CAP_GROUP_EMAIL=YOUR_CAP_GROUP_EMAIL,MONTHLY_CAP_USD=25,BILLING_TIMEZONE=America/Los_Angeles,ENFORCEMENT_MODE=monitor --project=YOUR_PROJECT_ID --quiet
gcloud run services add-iam-policy-binding agy-spend-cap --region=YOUR_REGION --member=serviceAccount:agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --role=roles/run.invoker --project=YOUR_PROJECT_ID --quiet

gcloud pubsub subscriptions create agy-spend-cap-push --topic=agy-spend-cap-usage --push-endpoint=SERVICE_URL/pubsub --push-auth-service-account=agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --ack-deadline=30 --message-retention-duration=10m --expiration-period=never --project=YOUR_PROJECT_ID --quiet

gcloud logging sinks create agy-spend-cap-sink pubsub.googleapis.com/projects/YOUR_PROJECT_ID/topics/agy-spend-cap-usage --log-filter='logName="projects/YOUR_PROJECT_ID/logs/businessaicode.googleapis.com%2Finference_response"' --project=YOUR_PROJECT_ID --quiet
gcloud pubsub topics add-iam-policy-binding agy-spend-cap-usage --member=SINK_WRITER_IDENTITY --role=roles/pubsub.publisher --project=YOUR_PROJECT_ID --quiet

gcloud identity groups create YOUR_CAP_GROUP_EMAIL --organization=YOUR_ORG_ID --group-type=security --with-initial-owner=empty --display-name="Antigravity spend capped" --billing-project=YOUR_PROJECT_ID --quiet
gcloud identity groups memberships add --group-email=YOUR_CAP_GROUP_EMAIL --member-email=agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --roles=MEMBER --billing-project=YOUR_PROJECT_ID --quiet
gcloud identity groups memberships modify-membership-roles --group-email=YOUR_CAP_GROUP_EMAIL --member-email=agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --add-roles=MANAGER --billing-project=YOUR_PROJECT_ID --quiet

gcloud iam policies create agy-spend-cap-deny --attachment-point=cloudresourcemanager.googleapis.com/projects/YOUR_PROJECT_ID --kind=denypolicies --policy-file=deploy/deny-policy.json --quiet

gcloud scheduler jobs create http agy-spend-cap-sweep --location=YOUR_REGION --schedule="*/5 * * * *" --uri=SERVICE_URL/sweep --http-method=post --oidc-service-account-email=agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --oidc-token-audience=SERVICE_URL --project=YOUR_PROJECT_ID --quiet
gcloud scheduler jobs create http agy-spend-cap-reset --location=YOUR_REGION --schedule="5 0 1 * *" --time-zone=America/Los_Angeles --uri=SERVICE_URL/reset --http-method=post --oidc-service-account-email=agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --oidc-token-audience=SERVICE_URL --project=YOUR_PROJECT_ID --quiet
```

`SERVICE_URL` is printed by the deploy step. `SINK_WRITER_IDENTITY` is printed by the sink step. Replace `YOUR_CAP_GROUP_EMAIL` inside `deploy/deny-policy.json` before creating the policy.

### Things that tripped us up in testing

- **Exclude the deny group from GCDS.** If your domain syncs groups from Active Directory via GCDS, add an explicit GCDS Group Exclusion Rule for `YOUR_CAP_GROUP_EMAIL` so AD never wipes blocked members.
- **Create the group with `--with-initial-owner=empty`.** By default the admin who creates the group becomes a member, and would be blocked the moment the deny policy exists.
- **The manager role takes two commands.** Adding the service account with both roles in one command is rejected; add it as a member, then add the manager role.
- **Push deliveries fail with 403 for about a minute** after the invoker binding is created. Pub/Sub retries; nothing is lost.
- **`--condition=None` on the project binding** keeps later `add-iam-policy-binding` commands working in scripts. A conditional binding is tighter but changes how those commands behave for the whole project.

## What a blocked user sees

Antigravity shows a generic message: "Agent execution terminated due to error". The reason is only in the debug details (Copy debug info): HTTP 403, `Permission 'businessaicode.locations.generateContent' denied ... due to an IAM deny policy`. Tell users in advance that a cap exists and who to contact, because the client does not say so. Gemini Enterprise web chat uses a different permission and is not blocked by this policy.

## Settings (Cloud Run environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `MONTHLY_CAP_USD` | required | Default monthly cap per user (compared against cycle-scoped `effectiveMonthlyUsd`) |
| `WEEKLY_QUOTA_CAP_USD` | `0` (off) | Optional 7-day in-quota (`REGULAR_QUOTA`) USD cap per user so one power user cannot drain the shared org pool early; independent of `MONTHLY_CAP_USD` |
| `WEEKLY_WINDOW_ANCHOR_EPOCH_SEC` | `0` (auto) | Optional Unix epoch seconds anchor for the 7-day weekly window (when unset and `WEEKLY_QUOTA_CAP_USD > 0`, the service attempts to read the live `ratev2` `window_start_time` on `/sweep` and falls back to Monday-anchored billing-timezone weeks) |
| `BILLING_TIMEZONE` | `America/Los_Angeles` | DST-aware IANA time zone for monthly bucket boundaries (defaults to Pacific Time to match Google Cloud Billing's 1st-of-month 00:00 PT reset) |
| `ENFORCEMENT_MODE` | `monitor` | `monitor` meters only; `enforce` blocks |
| `ENFORCEMENT_BACKEND` | `cloud_identity_group` | `cloud_identity_group` (default), `iam_deny_policy` (WIF-native, no group required), or `auto` (group for Google users + deny policy for WIF principals) |
| `DENY_POLICY_ID` | `agy-spend-cap-deny` | Project IAM v2 deny policy ID updated by `iam_deny_policy` / `auto` backends |
| `WIF_POOL_ID` | unset | Optional Workforce Identity Pool ID used for sentinel formatting and `GET /me` email-to-WIF doc lookup |
| `CAP_GROUP_EMAIL` | required unless `iam_deny_policy` | Cloud-only Cloud Identity security group email (required for `cloud_identity_group` and `auto`; optional for `iam_deny_policy`) |
| `CLIENT_NAME_REGEX` | `^antigravity($\|_)` | Case-insensitive regex matched against `labels.client_name` when present so non-Antigravity clients (Android Studio / GE web app) are skipped |
| `ALLOW_EMPTY_CLIENT_NAME` | `true` | Allow entries where `labels.client_name` is omitted/empty (set `false` to strictly require `labels.client_name`) |
| `COST_BASIS` | `estimated` | `estimated` counts every non-NOOP call at pay-as-you-go price; `overage` counts only billed overage + 3P PayGo |
| `CONTRACT_DISCOUNT_MULTIPLIER` | `1.0` | Optional multiplier applied to **1P Google models only** in the built-in Model Garden token rate card fallback (for example `0.85` for a 15% FSP/contract discount; 3P partner models always use `1.0` since FSP discounts are 0% on 3P models — verified 2026-12-17 against [1P Model Garden pricing](https://cloud.google.com/model-garden/pricing), [3P Partner pricing](https://cloud.google.com/model-garden/partner-models/pricing), and [Gemini Enterprise overages](https://docs.cloud.google.com/gemini/enterprise/docs/overages)) |
| `MODEL_PRICING_JSON` | unset | Optional JSON map overriding built-in Model Garden per-model token rates (`{"model":{"inPer1M":...,"outPer1M":...,"cacheReadPer1M":...,"longCtxThreshold":...,"longCtxInclusive":false,"noRegionalUplift":false}}`) |
| `VELOCITY_CAP_USD` | `0` (off) | Spend within the window that triggers a runaway-loop cooldown |
| `VELOCITY_WINDOW_MIN` | `5` | Window for the velocity check |
| `COOLDOWN_MIN` | `60` | Length of a cooldown |
| `FALLBACK_USD_PER_MILLION_WTU` | unset | Last-resort WTU price when both log cost fields and the token rate card cannot price an entry |
| `EXEMPT_USERS` | unset | Comma-separated emails or canonical WIF `principal://...` URIs that are metered but never blocked |
| `ADMIN_EMAILS` | unset (disabled) | Opt-in comma-separated IAP admin emails/principals authorized to call `POST /admin/unblock` (endpoint fails closed `403` when unset) |
| `ALERT_WEBHOOK_URL` | unset | Optional HTTPS webhook (`https://` public endpoint only; rejects `http://`, `file://`, private IP, and metadata URLs) notified on 50%, 80%, `user_capped`, and `user_cooldown` events (fail-open) |
| `IT_CONTACT_EMAIL` | unset | Optional IT support email included in webhook alerts and `GET /me` responses |

The service records its own state in Firestore, document `status/service`: `mode` (`monitor` or `enforce`), `enforcementBackend`, `monthlyCapUsd`, `weeklyQuotaCapUsd`, `velocityCapUsd`, `costBasis`, `billingTimezone`, `currentMonth`, `currentWeekKey`, `adminUnblockEnabled`, and `updatedAt` (refreshed every 5 minutes). Per-user documents live in collection `usage` (`YYYY-MM_email` or `YYYY-MM_wif_<pool>_<subject>`) and preserve historical `usd`, `inQuotaUsd`, `overageUsd`, and `thirdPartyUsd` alongside cycle-scoped `effectiveMonthlyUsd`, `resetOffsetMonthlyUsd`, `weeklyInQuotaUsd`, `effectiveWeeklyUsd`, `resetOffsetWeeklyUsd`, and `capReason` (`monthly` | `weekly` | `cooldown`).

Per-user overrides live in Firestore, collection `overrides`, document ID = the user's email (or `wif_<pool>_<subject>` for WIF): `monthlyCapUsd` (number), optional `weeklyQuotaCapUsd` (number), or `exempt` (true). Changes apply within 5 minutes.

## Workforce Identity Federation (WIF / Entra ID / Okta) Setup

When Antigravity users authenticate through **Workforce Identity Federation** (so `labels.user_id` arrives as `principal://iam.googleapis.com/locations/global/workforcePools/YOUR_WIF_POOL_ID/subject/<subject>` rather than a Cloud Identity `user:` account), deploy with `ENFORCEMENT_BACKEND=iam_deny_policy` (or `ENFORCEMENT_BACKEND=auto` for mixed Google + WIF fleets):

1. **Create the initial WIF deny policy** (uses a non-matching sentinel principal `__agy-spend-cap-sentinel__` because IAM v2 rejects an empty `deniedPrincipals` list; replace `YOUR_WIF_POOL_ID` in `deploy/deny-policy-wif.json` first):
   ```bash
   gcloud iam policies create agy-spend-cap-deny \
     --attachment-point=cloudresourcemanager.googleapis.com/projects/YOUR_PROJECT_ID \
     --kind=denypolicies \
     --policy-file=deploy/deny-policy-wif.json \
     --quiet
   ```
   *(For `ENFORCEMENT_BACKEND=auto` mixed fleets, start from `deploy/deny-policy.json` with `principalSet://goog/group/YOUR_CAP_GROUP_EMAIL`; the service preserves that group entry while adding/removing individual WIF `principal://...` entries.)*

2. **Grant least-privilege deny-policy update permissions to the Cloud Run runtime SA (`agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com`):**
   - **Recommended least-privilege custom org role** (grants only read + update on deny policies, not create/delete):
     ```bash
     gcloud iam roles create agySpendCapDenyUpdater \
       --organization=YOUR_ORG_ID \
       --title="Antigravity Spend Cap Deny Policy Updater" \
       --description="Reads and updates project IAM v2 deny policies for per-user spend caps" \
       --permissions=iam.denypolicies.get,iam.denypolicies.update \
       --stage=GA

     gcloud organizations add-iam-policy-binding YOUR_ORG_ID \
       --member=serviceAccount:agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com \
       --role=organizations/YOUR_ORG_ID/roles/agySpendCapDenyUpdater \
       --condition=None --quiet
     ```
   - **Alternative built-in org role** (broader, includes create/delete): grant `roles/iam.denyAdmin` at the **organization** level to `serviceAccount:agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com` (`roles/iam.denyAdmin` cannot be bound at project scope).

3. **Deploy Cloud Run in WIF monitor mode first** (no `CAP_GROUP_EMAIL` required for `iam_deny_policy`):
   ```bash
   cp ./service/gcloudignore.txt ./service/.gcloudignore
   gcloud run deploy agy-spend-cap --source=./service --region=YOUR_REGION --no-allow-unauthenticated --ingress=internal \
     --service-account=agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --max-instances=2 \
     --set-env-vars=PROJECT_ID=YOUR_PROJECT_ID,FIRESTORE_DB=agy-spend-caps,ENFORCEMENT_BACKEND=iam_deny_policy,DENY_POLICY_ID=agy-spend-cap-deny,WIF_POOL_ID=YOUR_WIF_POOL_ID,MONTHLY_CAP_USD=25,BILLING_TIMEZONE=America/Los_Angeles,ENFORCEMENT_MODE=monitor \
     --project=YOUR_PROJECT_ID --quiet
   ```
   Skip the three `gcloud identity groups ...` commands when using `ENFORCEMENT_BACKEND=iam_deny_policy`.

4. **Large capped cohorts (Entra ID / Okta group `principalSet` note):** IAM v2 deny policies enforce per-policy principal limits (the service logs a `WARNING` once `deniedPrincipals` reaches 400 entries). If an agency expects hundreds of concurrently capped WIF users in a single month, route `ALERT_WEBHOOK_URL` to an Entra ID / Okta automation hook that adds capped users to an IdP security group and deny that group via `principalSet://iam.googleapis.com/locations/global/workforcePools/YOUR_WIF_POOL_ID/group/YOUR_IDP_GROUP_ID` instead of listing hundreds of individual subjects in the deny policy.

5. **Manual WIF release & rollback:**
   - **Release one WIF user immediately:** Export the policy, remove the user's `principal://.../subject/<subject>` entry (leaving the `__agy-spend-cap-sentinel__` entry in place so `deniedPrincipals` is never empty), and apply with the current `etag`:
     ```bash
     gcloud iam policies get agy-spend-cap-deny \
       --attachment-point=cloudresourcemanager.googleapis.com/projects/YOUR_PROJECT_ID \
       --kind=denypolicies --format=json > deny-policy-current.json
     # Edit deny-policy-current.json to remove the user's principal://... entry (keep sentinel), then:
     gcloud iam policies update agy-spend-cap-deny \
       --attachment-point=cloudresourcemanager.googleapis.com/projects/YOUR_PROJECT_ID \
       --kind=denypolicies --policy-file=deny-policy-current.json --quiet
     ```
     Also raise that user's cap or set `exempt: true` in Firestore `overrides` (or use `POST /admin/unblock`), so `/sweep` does not re-add them.
   - **WIF teardown:** Follow `Remove everything (reverse order)` below, skipping `gcloud identity groups delete`, and remove the org-level custom role / `roles/iam.denyAdmin` binding on `serviceAccount:agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com`.

## Optional: User Spend Alerts (`ALERT_WEBHOOK_URL`), `GET /me`, & `POST /admin/unblock`

### Outbound Alert Webhook (Fail-Open, Metadata-Only)
Set `ALERT_WEBHOOK_URL` (strictly `https://`, public host only) and optional `IT_CONTACT_EMAIL` on the Cloud Run service to notify Google Chat, Slack, Teams, or an IT automation hook whenever a user crosses `50%`, `80%`, `user_capped` (`100%`), or `user_cooldown` (`100%`):

```json
{
  "event": "spend_alert",
  "user": "analyst@agency.example.gov",
  "percent": 80,
  "monthlyCapUsd": 25,
  "mode": "enforce",
  "itContactEmail": "ai-helpdesk@agency.example.gov"
}
```

Webhook calls are strictly fail-open (timeouts or non-2xx responses are logged as `WARNING` and never block metering or enforcement) and never include prompts, code, or responses.

### Optional Read-Only `GET /me` Endpoint (for WV My Hub `Usage & Hygiene`)
If you expose a read-only IAP-authenticated route to the service (or front it with Cloud Run + IAP using `--ingress=internal-and-cloud-load-balancing` and `--no-allow-unauthenticated`), `GET /me` reads the IAP header `x-goog-authenticated-user-email` (failing closed with `HTTP 401` if missing or invalid) and returns **only** that authenticated user's current billing-month (`BILLING_TIMEZONE`) `usage/YYYY-MM_<email>` totals (`usd`, `effectiveMonthlyUsd`, `resetOffsetMonthlyUsd`, `inQuotaUsd`, `overageUsd`, `thirdPartyUsd`, `weeklyInQuotaUsd`, `capReason`), `capUsd`, `percent`, `state`, `mode`, and `itContactEmail`. Point Layer 3 `agency-config.json` (`guardrails.spendCapStatusUrl`) to that `https://.../me` URL to display amber (`>=80%`) and red (`100%` — `Monthly cap reached - contact IT`) banners in **WV My Hub -> Usage & Hygiene**.

### Optional IAP-Authenticated `POST /admin/unblock` (Cycle-Scoped Reset Offsets)
Disabled by default (fail-closed `HTTP 403`) unless `ADMIN_EMAILS` is configured. When enabled behind Cloud Run + IAP:
- Validates the verified `x-goog-authenticated-user-email` IAP header against `ADMIN_EMAILS`.
- Requires `X-Requested-With: agy-finops` (CSRF guard) and `Content-Type: application/json`.
- Removes the target user from the Cloud Identity deny group or WIF IAM v2 deny policy, writes cycle-scoped `resetOffsetMonthlyUsd` / `resetOffsetWeeklyUsd` (resetting the user's effective cap meter to `$0` while keeping exact historical `usd`, `inQuotaUsd`, `overageUsd`, and `thirdPartyUsd` untouched for finance reconciliation), clears `capped` / `cooldown` state, and writes an immutable `audit_log` entry in Firestore plus a structured Cloud Logging record.

```bash
curl -X POST "https://YOUR_IAP_SERVICE_URL/admin/unblock" \
  -H "Content-Type: application/json" \
  -H "X-Requested-With: agy-finops" \
  -d '{"user":"analyst@agency.example.gov","reason":"Approved Q4 top-up","resetScope":"both"}'
```

## Optional: keep no usage logs in Cloud Logging

```bash
gcloud logging sinks update _Default --add-exclusion=name=agy-spend-cap-zero-retention,filter='logName="projects/YOUR_PROJECT_ID/logs/businessaicode.googleapis.com%2Finference_response"' --project=YOUR_PROJECT_ID --quiet
```

The cap service still receives every entry, because each sink is evaluated separately. Dashboards that read these logs from Cloud Logging will stop showing per-user rows; read per-user totals from the `usage` collection instead. Undo with `--remove-exclusions=agy-spend-cap-zero-retention`.

## Let one user back in right now

```bash
gcloud identity groups memberships delete --group-email=YOUR_CAP_GROUP_EMAIL --member-email=USER_EMAIL --billing-project=YOUR_PROJECT_ID --quiet
```

The user stays unblocked for the rest of the month. Also raise that user's cap in `overrides` (or use `POST /admin/unblock`), so the stored record matches what you did.

## Remove everything (reverse order)

```bash
gcloud scheduler jobs delete agy-spend-cap-reset --location=YOUR_REGION --project=YOUR_PROJECT_ID --quiet
gcloud scheduler jobs delete agy-spend-cap-sweep --location=YOUR_REGION --project=YOUR_PROJECT_ID --quiet
gcloud iam policies delete agy-spend-cap-deny --attachment-point=cloudresourcemanager.googleapis.com/projects/YOUR_PROJECT_ID --kind=denypolicies --quiet
gcloud identity groups delete YOUR_CAP_GROUP_EMAIL --billing-project=YOUR_PROJECT_ID --quiet
gcloud logging sinks delete agy-spend-cap-sink --project=YOUR_PROJECT_ID --quiet
gcloud pubsub subscriptions delete agy-spend-cap-push --project=YOUR_PROJECT_ID --quiet
gcloud pubsub topics delete agy-spend-cap-usage --project=YOUR_PROJECT_ID --quiet
gcloud run services delete agy-spend-cap --region=YOUR_REGION --project=YOUR_PROJECT_ID --quiet
gcloud firestore databases delete --database=agy-spend-caps --project=YOUR_PROJECT_ID --quiet
gcloud projects remove-iam-policy-binding YOUR_PROJECT_ID --member=serviceAccount:agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --role=roles/datastore.user --condition=None --quiet
gcloud iam service-accounts delete agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --project=YOUR_PROJECT_ID --quiet
gcloud iam service-accounts delete agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --project=YOUR_PROJECT_ID --quiet
```
