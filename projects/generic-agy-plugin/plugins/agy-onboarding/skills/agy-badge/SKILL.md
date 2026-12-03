---
name: agy-badge
description: Creates a personalized celebration Antigravity Certified Workshop Completion Badge for the Generic Antigravity Suite with the user's exact name, role, agency/organization, and completion date. Renders an interactive offline HTML/SVG badge artifact in the Side Pane with confetti, live spelling controls, and 1-click high-resolution PNG downloads (1800x1800 Square Emblem & 1600x900 Wide LinkedIn/Teams Card), plus optional AI-generated PNG artwork when available. Trigger on /agy-badge, "AGY Badge", "workshop completion badge", "Antigravity certified badge", "celebration badge", "create my certificate", or "generate my completion badge". Don't use for editing external HR records, fabricating unverified professional licenses, or writing raw HTML code blocks in chat.
---

# Antigravity Certified Workshop Completion Badge (`/agy-badge`)

Celebrate completing the 10-step Quick Adoption Checklist by generating a personalized, print-ready **Antigravity Certified** badge with instant **`.png`** export.

> **Dual-install rule:** Default to the **Generic Antigravity Suite** template (`~/.gemini/config/plugins/agy-onboarding/skills/agy-badge/assets/badge-template.html`). If the user's prompt explicitly names **West Virginia Antigravity Suite**, load that suite's matching `assets/badge-template.html` instead.

## Step 1 - Confirm Recipient Name, Title & Organization

1. Read `~/.gemini/antigravity/plugin_data/my-antigravity/memory/profile/identity.md` (or the explicit memory path passed in the prompt) if it exists to check `Name`, `Role`, and `Organization / Team`.
2. **If `Name` is blank, `"Me"`, `"Workshop Graduate"`, or clearly a placeholder** (and the user did not already include their name in the prompt): ask one quick, friendly question for:
   - **Full Name** (exact spelling to print on the badge)
   - **Role / Title** *(optional)*
   - **Agency / Team** *(optional; defaults to `Public Sector Operations`)*
3. Wait for their reply before generating so the badge prints their real name cleanly on the first try.
4. Use today's formatted date (for example `December 2, 2026`).

## Step 2 - Render the Offline Interactive Badge Artifact (Exact-Spelling PNG Export)

1. Read the bundled zero-dependency template via `read_file`:
   `~/.gemini/config/plugins/agy-onboarding/skills/agy-badge/assets/badge-template.html`
2. **HTML/XML-escape** all 4 replacement strings (`&` -> `&amp;`, `<` -> `&lt;`, `>` -> `&gt;`, `"` -> `&quot;`, `'` -> `&#39;`) and replace every occurrence of:
   - `{{USER_NAME}}` -> escaped full name
   - `{{USER_TITLE}}` -> escaped role/title (or empty string if omitted)
   - `{{USER_ORG}}` -> escaped agency/organization (default `Public Sector Operations`)
   - `{{COMPLETION_DATE}}` -> escaped formatted date
3. **Never** add external CDN scripts, external fonts, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `localStorage`, or `sessionStorage`.
4. Use `write_file` to save the self-contained HTML directly into the conversation artifact directory (`<appDataDir>/brain/<conversation-id>/<name_slug>_agy_certified_badge.html`) with:
   - `ArtifactMetadata: { UserFacing: true, RequestFeedback: false, Summary: "Personalized Antigravity Certified Workshop Completion Badge for <Full Name> with 1-click Square (1800x1800) and LinkedIn (1600x900) PNG downloads." }`

## Step 3 - Present the Celebration Inline

1. Embed the badge right inside your reply:
   `<agent-embed src="file:///<appDataDir>/brain/<conversation-id>/<name_slug>_agy_certified_badge.html"></agent-embed>`
2. Include a clickable link to open the rendered preview in the Side Pane (`[Open Rendered Badge in Side Pane](file:///...)`). Never paste raw HTML source in chat.
3. Add a brief celebratory 2-sentence congratulations noting the toolbar controls:
   - **`Download Badge PNG (1800x1800)`** - crisp square emblem PNG for email signatures, Teams avatars, or slides.
   - **`Download LinkedIn PNG (1600x900)`** - wide executive certificate card PNG for LinkedIn / internal announcements.
   - **Inline quick-edit fields** below the badge to tweak name, title, agency, or date live before exporting, plus **`Copy Share Post`** and **`Print / PDF`**.

## Step 4 - Optional Bonus AI-Illustrated PNG Artwork

Only if the user asks for an **AI-illustrated / 3D PNG image** directly in chat AND your Antigravity host includes an image generation tool (such as `image-generator` / `generate_image`):
- Prompt it for a polished circular/shield metallic gold enamel **Antigravity Certified** workshop completion badge styled in Civic Navy (#053254), Gold (#D5A245), Antigravity Blue (#2563EB), displaying the exact text **`ANTIGRAVITY CERTIFIED`**, **`Public Sector · Workshop Graduate`**, **`10/10 QUICK ADOPTION`**, and the user's exact confirmed name and date.
- Visually inspect the generated `.png` before replying to verify the user's name is spelled accurately (if misspelled, note that the vector HTML badge above exports a guaranteed typo-free `.png`).
