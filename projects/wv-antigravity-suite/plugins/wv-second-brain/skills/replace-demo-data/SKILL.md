---
name: replace-demo-data
description: Replaces starter demo data in WV My Hub (~/.gemini/antigravity/plugin_data/wv-antigravity/memory/) with real action items, contacts, and initiatives pulled from connected Gmail and Calendar (or pasted emails/notes). Deletes only seeded sample initiative folders and demo rows (such as Hannah Kim, Carla Jennings, Robert Vance, and other preset placeholders), preserves real user entries and profile/voice settings, writes exact hub-parsed Markdown formats, and handles Gmail 403 insufficient scope errors. Trigger on /replace-demo-data, "replace demo data", "replace all demo data", "clear sample data", "clear demo tasks", "remove sample initiatives", "remove Hannah Kim", "reset WV My Hub from demo data", or "populate WV My Hub with my real Gmail and Calendar". Don't use for sending emails automatically, wiping profile/voice.md, or deleting user-created initiatives.
---

# Replace All Demo Data With Real Gmail & Calendar (`/replace-demo-data`)

Use this skill after connecting **Gmail** and **Calendar** to clear starter placeholder rows from **`WV My Hub`** and populate it with real, verified follow-ups, contacts, and initiatives.

## Safety & Isolation Rules
- **Target directory (explicit prompt path wins):** Default to `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`. If the user's prompt explicitly names a different suite's `plugin_data/.../memory/` path (for example on a machine with both suites installed), edit strictly that requested path instead. Never modify unrelated folders outside the target memory directory.
- **Keep user profile & real data:** Do **not** overwrite `profile/identity.md` or `profile/voice.md`. Only remove the starter preset sample entries listed below - preserve any real tasks, contacts, or initiatives the user already added.
- **No fabricated items & Draft-Only:** Never invent placeholder tasks, contacts, or dates. Never send emails or create external Drafts without explicit user approval.

## Step 1: Remove Starter Demo Data Only
Inside `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`:
1. **Sample initiative folders (`initiatives/`):** Delete **only** these seeded preset folders if present:
   - `broadband-grant-round-3`, `records-modernization-pilot`, `portal-modernization`, `vendor-sla-renewal`, `claims-ingest-pipeline`, `auth-service-refactor`, `fy27-operating-plan`.
2. **Sample task rows (`action_items.md`):** Remove only lines referencing the sample slugs above, the starter names below, or the starter line `Log 2 CFR Part 200 documentation reminders into topics/lessons-learned.md`.
3. **Sample stakeholder rows (`contacts.md`):** Remove only table rows whose email ends in `@example.org`, `@agency.example.gov`, or `@county.example.gov`, or matching the starter sample names:
   - `Hannah Kim`, `Carla Jennings`, `Robert Vance`, `Dana Morales`, `Marcus Chen`, `Priya Nair`, `Elena Rostova`, `Devon Brooks`, `Samir Patel`, `Jordan Alvarez`, `Claire Bennett`.

## Step 2: Read Real Connected Email & Calendar (Sent-Audit First)
1. **Sent / completed check first:** If Gmail (or a connected Mail/M365 MCP) is available, check recent sent messages (`in:sent`) and latest thread replies first so already-answered items are not flagged as open.
2. **Open inbox & drafts:** Read recent inbox threads (`in:inbox`) and drafts to identify real unanswered follow-ups, commitments, and key contacts.
3. **Upcoming calendar:** Check upcoming Calendar events (next 7 days) for action items, scheduling overlaps, or meetings missing a video link/location.
4. **If Gmail returns `403 ACCESS_TOKEN_SCOPE_INSUFFICIENT` (`Insufficient Permission`):**
   - Finish Step 1 (or confirm demo removal), then give the user these 3 recovery steps and stop the email sweep:
     1. Open **`Customizations -> Plugins -> Gmail`** in the left sidebar, **Disconnect**, and click **Sign in** again.
     2. On the Google consent screen, check **Select all** (ensure the read/modify Gmail checkbox is selected) before clicking **Continue**. *(Do **not** run `gmail auth login` in a terminal - Antigravity manages plugin sign-in internally.)*
     3. If `403` persists, check with WV Office of Technology (OT) / agency IT about Workspace Admin Console **`API controls -> App access control`** for Gmail, or paste 2-3 emails directly into chat instead.
5. **If no email/calendar connector is enabled yet:** Complete Step 1, note that connectors can be enabled under **`Customizations -> Marketplace -> Google Workspace`**, and offer to process pasted emails or meeting notes right away.

## Step 3: Write Real Data in Exact `WV My Hub` Parser Formats
Use today's real date (`YYYY-MM-DD`). Follow these exact schemas so `WV My Hub` renders every row cleanly:

1. **`~/.gemini/antigravity/plugin_data/wv-antigravity/memory/action_items.md`** *(MUST use hyphen checkboxes `- [ ]` under `## P0`, `## P1`, `## P2` - never `* [ ]`, `1. [ ]`, or Unicode checkboxes)*:
   ```markdown
   # Action Items

   ## P0 - Immediate / Today
   - [ ] [topic-slug] Concrete action item [Owner: Me] (Added: YYYY-MM-DD)

   ## P1 - Active This Week
   - [ ] [topic-slug] Concrete action item [Owner: Me] (Added: YYYY-MM-DD)

   ## P2 - Backlog & Hygiene
   - [ ] [topic-slug] Concrete action item [Owner: Me] (Added: YYYY-MM-DD)

   ## Completed Archive
   ```
   *(If there are 0 real open follow-ups, leave the sections empty and say so honestly.)*

2. **`~/.gemini/antigravity/plugin_data/wv-antigravity/memory/contacts.md`** *(exact 7-column Markdown pipe table; contacts older than 21 days automatically show as `STALE (>21d)`)*:
   ```markdown
   # Key Stakeholders & Contacts

   | Name | Email | Role | Initiative | Key Priorities | Last_Touch_Date | Status |
   | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
   | Real Name | name@wv.gov | Title or Team | topic-slug | Short focus note | YYYY-MM-DD | Active |
   ```

3. **`~/.gemini/antigravity/plugin_data/wv-antigravity/memory/initiatives/<slug>/status.md`** *(optional: create 1-3 folders only when clear real projects/workstreams appear in email/calendar)*:
   ```markdown
   # Project Title - Rolling RAG Status

   - **Last Updated:** `YYYY-MM-DD`
   - **RAG Status:** GREEN
   - **Next Milestone:** Concrete milestone (Date)
   - **Summary:** 1-2 sentence factual summary grounded in real threads or meetings.
   ```

4. **`~/.gemini/antigravity/plugin_data/wv-antigravity/memory/followups/latest_action_plan.md`:** Save concise `[Draft-Only]` replies for any real open `P0`/`P1` items (prefix each with `[Draft: Email -> Recipient | Subject: ...]`).

## Step 4: Verify & Prompt the User to Refresh
1. Confirm in 1 line the **exact directory updated** (default `~/.gemini/antigravity/plugin_data/wv-antigravity/memory/`, or the explicit path requested in the prompt), plus counts of starter demo entries removed and real entries added (`action_items.md`, `contacts.md`, `initiatives/`).
2. Print the updated `action_items.md` contents directly in chat so the user can verify every row.
3. Remind the user to open **`WV My Hub`** in the left sidebar and click **`Refresh`** (top-right) or **`Updated just now`** to display their real items immediately. *(Note: `Topics to catch up on` shows `initiatives/` folders and contacts over 21 days overdue; recent real contacts appear under the **`Stakeholders`** tab.)*
4. **If a host policy ever denies `write_file`:** Output the complete updated `action_items.md` (preserving `## P0`/`## P1`/`## P2` headings and exact `- [ ]` checkbox lines) and `contacts.md` as raw fenced Markdown blocks, and instruct the user to open **`WV My Hub` -> Customize** (sliders icon top-right), paste into the matching file, click **Save**, and click **Refresh**.
