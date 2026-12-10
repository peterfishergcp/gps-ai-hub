# Example Partner Submission #1 (AI + Geospatial)

**Partner Name (Fictional Sample):** Summit Civic Cloud Partners  
**Submission Title:** CivicPermits AI & Spatial Analytics Accelerator (`v1.4`)  
**Submission Date:** December 2026  
**Target Sector:** State & Local Government (Municipal Permitting, Zoning & Code Enforcement)  
**Primary Solution Pillars:** **AI**, **Geospatial**  
**Secondary Solution Pillars:** **Security**, **Infrastructure**, **Data Analytics**, **Application Modernization**

---

## 1. Executive Summary (Partner Pitch)

Municipal permitting teams spend weeks cross-checking PDF architectural site plans, flood-zone shapefiles, historic-district overlays, and legacy permit databases. **CivicPermits AI & Spatial Analytics Accelerator** replaces a monolithic 12-year-old Java/Oracle permitting portal with:

- **Geospatial:** BigQuery GIS parcel/flood-zone spatial joins paired with Google Maps Platform address validation and Earth Engine impervious-surface change detection.
- **Application Modernization:** Strangler-fig decomposition of the legacy SOAP/Java monolith into stateless Node.js/Python microservices with automated CI/CD.
- **Infrastructure:** Serverless container hosting on **Cloud Run** (scale-to-zero dev/test, min-instances prod) with an optional **GKE Autopilot** Helm chart for high-throughput county GIS tile rendering.
- **Data Analytics:** **Cloud Data Fusion** + **BigQuery** partitioned parcel/permit warehouse refreshing nightly from legacy county GIS shapefiles and PostgreSQL feeds.
- **AI:** Portable **Gemini Enterprise** `SKILL.md` capability bundle (`permit-compliance-reviewer`) + Streamable HTTP MCP server exposing read-only BigQuery GIS parcel lookup and zoning rule verification.
- **Security & Identity:** Microsoft Entra ID & Okta Workforce Identity Federation (WIF) setup templates for agency staff plus agent tool-call audit logging to Cloud Logging.

---

## 2. Attached Artifacts & Inspectable Evidence

| Artifact | Sample Path / Reference | Inspectable Details |
| :--- | :--- | :--- |
| **Public Open-Source Repo** | `<PARTNER_ORG>/civicpermits-accelerator` (Apache 2.0) | **`2,480` GitHub stars**, `312` forks, `47` merged PRs in last 90 days, clean unit tests (`38/38` passing). |
| **Infrastructure & Deploy Scripts** | `deploy/deploy.sh`, `infra/terraform/` | Deploys Cloud Run API, BigQuery GIS schema, and MCP server in ~40 minutes on a clean GCP project. **Issue caught during code review:** `deploy/deploy.sh` line 64 currently passes `--allow-unauthenticated` on `civicpermits-mcp` and pilot docs mention granting `roles/editor` to the deployer group. |
| **Portable Gemini Skill Bundle** | `skills/permit-compliance-reviewer/SKILL.md` | Clean 95-line `SKILL.md` with explicit fail-closed zoning conflict checks and zero hardcoded project IDs or secrets. |
| **Benchmark Dataset & Script** | `benchmarks/triage_latency_eval.py` | Reproducible run across 250 anonymized public permit packets showing **42% reduction in first-pass zoning check time** (`18.4 min` -> `10.6 min`). |
| **Customer Deployment Reference** | `docs/pilot_summary_midwest_cities.md` | Two named municipal pilots live in staging/prod; clean architecture diagrams and Okta/Entra WIF claim-mapping guide. |

---

## 3. Partner-Reported Business Impact Claims

1. **"Unblocked 3,500 municipal seats across 4 state/local agencies."** *(Self-reported only - no signed customer letter, license telemetry screenshot, or anonymized seat export attached in submission packet.)*
2. **"42% faster initial permit zoning review."** *(Verified via reproducible benchmark script and anonymized 250-packet eval log in `benchmarks/`.)*
3. **"Strong community adoption: 2,480 GitHub stars and 2 live municipal deployments."** *(Verified via repo metadata and pilot documentation.)*
4. **"<45-minute repeatable deployment for new cities."** *(Verified via clean dry-run Terraform plan and end-to-end deploy logs.)*

---

## 4. Why This Sample Submission Tests the Dual-Layer Skill Well

- **Catches real engineering nuance (Lens 1):** Clean architecture and strong `SKILL.md` packaging, **but** both models independently catch a genuine blocking security/identity issue (`--allow-unauthenticated` + `roles/editor` pilot shortcut) and surface a real human architecture tradeoff (Cloud Data Fusion idle cost vs. BigQuery-only SQL for smaller cities).
- **Catches unverified marketing hype (Lens 2):** Rewards verified proof (`2,480` stars, reproducible `42%` triage speedup, `<45 min` repeatable deploy) while capping the unverified `"3,500 seats unblocked"` claim at `50%` credit until the partner supplies evidence.
