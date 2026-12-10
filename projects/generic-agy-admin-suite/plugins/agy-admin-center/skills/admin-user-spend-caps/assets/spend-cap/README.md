# Antigravity per-user spend cap (server-side) - deploy guide

Use this when the project is billed through a reseller and Cloud Billing per-user spend caps are not available. It caps each Antigravity user without installing anything on their laptop.

## How it works

1. Gemini Enterprise writes one usage log entry per Antigravity model call (user, tokens, WTU, estimated cost).
2. A log sink sends those entries to Pub/Sub.
3. A small Cloud Run service adds up each user's spend for the month in Firestore.
4. At the cap, the service adds the user to one security group.
5. One IAM deny policy blocks that group from Antigravity model calls. Gemini Enterprise web chat keeps working.
6. On the 1st of the month the service lets everyone back in. A 5-minute job lifts cooldowns and applies cap increases.

## What to know before you deploy

- **The block lands after the spend, not before it.** Expect a short overshoot: usage keeps flowing until the group change reaches IAM. In our test the block reached Antigravity about 35 seconds after the user crossed the line. After release, access returned in a little over a minute and flickered between allowed and denied on the way. Google documents that group changes can take longer than this.
- **The running total can read slightly low.** Usage log entries are written on a best-effort basis.
- **The user's email is processed and stored.** The usage log identifies users by email, and the service needs it to manage the group. Prompts, code and responses are never stored or logged by the service.
- **Keep "Prompt and response logging" off if you can.** With it on, full log entries (including content) pass through Pub/Sub on their way to the service. The service ignores the content, and the subscription keeps unprocessed messages for 10 minutes at most.
- **Start in monitor mode.** `ENFORCEMENT_MODE=monitor` meters and logs who would be capped without blocking anyone. Switch to `enforce` when the numbers look right.
- **Not covered:** users who reach models through a different route (direct Vertex AI access, a custom gateway, or a personal Google Account).

## Values to confirm first

| Value | Example |
| --- | --- |
| `YOUR_PROJECT_ID` | the project that holds the Gemini Enterprise licenses |
| `YOUR_REGION` | `us-central1` |
| `YOUR_ORG_ID` | numeric organization ID |
| `YOUR_CAP_GROUP_EMAIL` | `agy-spend-capped@` your domain |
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
gcloud run deploy agy-spend-cap --source=./service --region=YOUR_REGION --no-allow-unauthenticated --ingress=internal --service-account=agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --max-instances=2 --set-env-vars=PROJECT_ID=YOUR_PROJECT_ID,FIRESTORE_DB=agy-spend-caps,CAP_GROUP_EMAIL=YOUR_CAP_GROUP_EMAIL,MONTHLY_CAP_USD=25,ENFORCEMENT_MODE=monitor --project=YOUR_PROJECT_ID --quiet
gcloud run services add-iam-policy-binding agy-spend-cap --region=YOUR_REGION --member=serviceAccount:agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --role=roles/run.invoker --project=YOUR_PROJECT_ID --quiet

gcloud pubsub subscriptions create agy-spend-cap-push --topic=agy-spend-cap-usage --push-endpoint=SERVICE_URL/pubsub --push-auth-service-account=agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --ack-deadline=30 --message-retention-duration=10m --expiration-period=never --project=YOUR_PROJECT_ID --quiet

gcloud logging sinks create agy-spend-cap-sink pubsub.googleapis.com/projects/YOUR_PROJECT_ID/topics/agy-spend-cap-usage --log-filter='logName="projects/YOUR_PROJECT_ID/logs/businessaicode.googleapis.com%2Finference_response"' --project=YOUR_PROJECT_ID --quiet
gcloud pubsub topics add-iam-policy-binding agy-spend-cap-usage --member=SINK_WRITER_IDENTITY --role=roles/pubsub.publisher --project=YOUR_PROJECT_ID --quiet

gcloud identity groups create YOUR_CAP_GROUP_EMAIL --organization=YOUR_ORG_ID --group-type=security --with-initial-owner=empty --display-name="Antigravity spend capped" --billing-project=YOUR_PROJECT_ID --quiet
gcloud identity groups memberships add --group-email=YOUR_CAP_GROUP_EMAIL --member-email=agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --roles=MEMBER --billing-project=YOUR_PROJECT_ID --quiet
gcloud identity groups memberships modify-membership-roles --group-email=YOUR_CAP_GROUP_EMAIL --member-email=agy-spend-cap@YOUR_PROJECT_ID.iam.gserviceaccount.com --add-roles=MANAGER --billing-project=YOUR_PROJECT_ID --quiet

gcloud iam policies create agy-spend-cap-deny --attachment-point=cloudresourcemanager.googleapis.com/projects/YOUR_PROJECT_ID --kind=denypolicies --policy-file=deploy/deny-policy.json --quiet

gcloud scheduler jobs create http agy-spend-cap-sweep --location=YOUR_REGION --schedule="*/5 * * * *" --uri=SERVICE_URL/sweep --http-method=post --oidc-service-account-email=agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --oidc-token-audience=SERVICE_URL --project=YOUR_PROJECT_ID --quiet
gcloud scheduler jobs create http agy-spend-cap-reset --location=YOUR_REGION --schedule="5 0 1 * *" --time-zone=Etc/UTC --uri=SERVICE_URL/reset --http-method=post --oidc-service-account-email=agy-spend-cap-invoker@YOUR_PROJECT_ID.iam.gserviceaccount.com --oidc-token-audience=SERVICE_URL --project=YOUR_PROJECT_ID --quiet
```

`SERVICE_URL` is printed by the deploy step. `SINK_WRITER_IDENTITY` is printed by the sink step. Replace `YOUR_CAP_GROUP_EMAIL` inside `deploy/deny-policy.json` before creating the policy.

### Things that tripped us up in testing

- **Create the group with `--with-initial-owner=empty`.** By default the admin who creates the group becomes a member, and would be blocked the moment the deny policy exists.
- **The manager role takes two commands.** Adding the service account with both roles in one command is rejected; add it as a member, then add the manager role.
- **Push deliveries fail with 403 for about a minute** after the invoker binding is created. Pub/Sub retries; nothing is lost.
- **`--condition=None` on the project binding** keeps later `add-iam-policy-binding` commands working in scripts. A conditional binding is tighter but changes how those commands behave for the whole project.

## What a blocked user sees

Antigravity shows a generic message: "Agent execution terminated due to error". The reason is only in the debug details (Copy debug info): HTTP 403, `Permission 'businessaicode.locations.generateContent' denied ... due to an IAM deny policy`. Tell users in advance that a cap exists and who to contact, because the client does not say so. Gemini Enterprise web chat uses a different permission and is not blocked by this policy.

## Settings (Cloud Run environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `MONTHLY_CAP_USD` | required | Monthly cap per user |
| `ENFORCEMENT_MODE` | `monitor` | `monitor` meters only; `enforce` blocks |
| `COST_BASIS` | `estimated` | `estimated` counts every call at pay-as-you-go price; `overage` counts only billed overage |
| `VELOCITY_CAP_USD` | `0` (off) | Spend within the window that triggers a cooldown |
| `VELOCITY_WINDOW_MIN` | `5` | Window for the velocity check |
| `COOLDOWN_MIN` | `60` | Length of a cooldown |
| `FALLBACK_USD_PER_MILLION_WTU` | unset | Price to use when an entry has no cost field |
| `EXEMPT_USERS` | unset | Comma-separated emails that are metered but never blocked |

The service records its own state in Firestore, document `status/service`: `mode` (`monitor` or `enforce`), `monthlyCapUsd` (the default cap), `costBasis` and `updatedAt` (refreshed every 5 minutes). Dashboards read this to show whether blocking is on. Per-user documents are in collection `usage`, with ID `YYYY-MM_email`.

Per-user changes live in Firestore, collection `overrides`, document ID = the user's email: `monthlyCapUsd` (number) raises or lowers one user's cap, `exempt` (true) exempts one user. Changes apply within 5 minutes.

## Optional: keep no usage logs in Cloud Logging

```bash
gcloud logging sinks update _Default --add-exclusion=name=agy-spend-cap-zero-retention,filter='logName="projects/YOUR_PROJECT_ID/logs/businessaicode.googleapis.com%2Finference_response"' --project=YOUR_PROJECT_ID --quiet
```

The cap service still receives every entry, because each sink is evaluated separately. Dashboards that read these logs from Cloud Logging will stop showing per-user rows; read per-user totals from the `usage` collection instead. Undo with `--remove-exclusions=agy-spend-cap-zero-retention`.

## Let one user back in right now

```bash
gcloud identity groups memberships delete --group-email=YOUR_CAP_GROUP_EMAIL --member-email=USER_EMAIL --billing-project=YOUR_PROJECT_ID --quiet
```

The user stays unblocked for the rest of the month. Also raise that user's cap in `overrides`, so the stored record matches what you did.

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
