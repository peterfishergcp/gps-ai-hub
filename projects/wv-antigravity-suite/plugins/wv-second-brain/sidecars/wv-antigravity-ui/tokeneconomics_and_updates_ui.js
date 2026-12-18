/**
 * TokenEconomics Dashboard, 5-Step Mastery Bar, Orchestrator Prompt Optimizer,
 * and "Stay in sync with Google Antigravity" Updates & Video Walkthroughs UI
 * (`tokeneconomics_and_updates_ui.js`).
 *
 * 100% Pure DOM construction (`createElement` + `textContent` — zero `.innerHTML`).
 */
(function () {
  'use strict';

  var activeUpdateTopic = 'all';
  var selectedSubTopics = new Set(['all']);
  var selectedDropDay = '';

  var WV_MWF_DROPS = [
    {
      id: 'wv-2026-12-14-slides',
      daySlot: 'MON',
      publishDate: '2026-12-14',
      pill: "What's New",
      badge: 'Monday Skill Drop \u00B7 /slides',
      title: 'Build 16:9 Executive Decks & Speaker Notes',
      summary:
        'Turn agency memos or notes into West Virginia-branded 16:9 slide decks with speaker notes, keyboard navigation, and 1-click Print-to-PDF or HTML export. Works offline in the Side Pane.',
      ctaLabel: 'Try /slides \u2192',
      ctaTitle: '/slides',
      ctaPrompt:
        '/slides Turn my agency notes into a clean 16:9 West Virginia executive slide deck with speaker notes and a 1-click Print-to-PDF preview.',
    },
    {
      id: 'wv-2026-12-16-wed-learn',
      daySlot: 'WED',
      publishDate: '2026-12-16',
      pill: "What's New",
      badge: 'Wednesday Tip \u00B7 /learn',
      title: 'Save Corrections Permanently With /learn',
      summary:
        'Built into Antigravity Desktop with no install required. After correcting agency formatting or a workflow step, run /learn to propose a reusable rule or skill so you never repeat yourself.',
      ctaLabel: 'Try /learn \u2192',
      ctaTitle: '/learn',
      ctaPrompt: '/learn Review our recent session corrections and propose a reusable rule or skill update.',
    },
    {
      id: 'wv-2026-12-18-fri-budget-audit',
      daySlot: 'FRI',
      publishDate: '2026-12-18',
      pill: "What's New",
      badge: 'Friday Recipe \u00B7 Budget & Audit',
      title: 'Chain Sheets, Audit & Memo in One Pass',
      summary:
        'Combine /wv-sheets-pro, /expense-auditor, and /doc-design to audit a state budget export, flag 2 CFR Part 200 exceptions, and generate a 1-page CFO decision memo.',
      ctaLabel: 'Try /wv-sheets-pro \u2192',
      ctaTitle: '/wv-sheets-pro',
      ctaPrompt:
        '/wv-sheets-pro Audit my agency budget workbook for formula errors, then hand off exceptions to /expense-auditor and draft a 1-page CFO summary with /doc-design.',
    },
    {
      id: 'wv-2026-12-21-doc-design',
      daySlot: 'MON',
      publishDate: '2026-12-21',
      pill: "What's New",
      badge: 'Monday Skill Drop \u00B7 /doc-design',
      title: 'Build Print-Ready 1-Page Memos & Flyers',
      summary:
        'Draft BLUF executive decision memos, stakeholder flyers, and public notices styled in West Virginia Navy, Gold & Rust - rendered visually in the Side Pane with 1-click PDF export.',
      ctaLabel: 'Try /doc-design \u2192',
      ctaTitle: '/doc-design',
      ctaPrompt:
        '/doc-design Draft a 1-page West Virginia executive BLUF decision memo with key recommendations, dates, and a print-ready Side Pane preview.',
    },
    {
      id: 'wv-2026-12-23-wed-weekly-impact',
      daySlot: 'WED',
      publishDate: '2026-12-23',
      pill: "What's New",
      badge: 'Wednesday Recipe \u00B7 Year-End Impact',
      title: 'Capture Your Year-End Impact Ledger Before OOO',
      summary:
        'Roll up completed action items and initiative milestones from your WV workspace memory into a 3-altitude summary for 1:1s, QBRs, and annual reviews before the holiday break.',
      ctaLabel: 'Try /weekly-impact \u2192',
      ctaTitle: '/weekly-impact',
      ctaPrompt:
        '/weekly-impact Generate my 3-altitude year-end accomplishment summary from my West Virginia workspace memory and update my impact ledger.',
    },
    {
      id: 'wv-2026-12-25-fri-btw',
      daySlot: 'FRI',
      publishDate: '2026-12-25',
      pill: "What's New",
      badge: 'Holiday Tip \u00B7 /btw',
      title: 'Ask Side Questions Without Losing Focus',
      summary:
        'Built into Antigravity Desktop with no install required. Prefix a quick tangent with /btw to get a read-only answer without interrupting your main task or cluttering context.',
      ctaLabel: 'Try /btw \u2192',
      ctaTitle: '/btw',
      ctaPrompt: '/btw What is the quickest way to check my open P0 action items without interrupting my active thread?',
    },
    {
      id: 'wv-2026-12-28-daily-brief',
      daySlot: 'MON',
      publishDate: '2026-12-28',
      pill: "What's New",
      badge: 'Monday Skill Drop \u00B7 /daily-brief',
      title: 'Start 2027 With a 60-Second Morning Brief',
      summary:
        'Combine P0/P1 action items, active initiative milestones, and overdue stakeholder check-ins into one crisp morning kickoff brief before your first meeting.',
      ctaLabel: 'Try /daily-brief \u2192',
      ctaTitle: '/daily-brief',
      ctaPrompt:
        '/daily-brief Build my morning kickoff brief from my WV action items, active initiatives, and overdue stakeholder check-ins.',
    },
    {
      id: 'wv-2026-12-30-wed-compact',
      daySlot: 'WED',
      publishDate: '2026-12-30',
      pill: "What's New",
      badge: 'Wednesday Tip \u00B7 /compact',
      title: 'Trim Long Threads & Save Quota With /compact',
      summary:
        'Built into Antigravity Desktop. Summarize long conversations into a clean checkpoint to free up context window space and cut per-turn token burn.',
      ctaLabel: 'Try /compact \u2192',
      ctaTitle: '/compact',
      ctaPrompt: '/compact',
    },
    {
      id: 'wv-2027-01-01-fri-orchestrator',
      daySlot: 'FRI',
      publishDate: '2027-01-01',
      pill: "What's New",
      badge: 'Friday Enablement \u00B7 Orchestrator',
      title: 'Plan Once, Execute Fast With Orchestrator',
      summary:
        'Learn when to pair a frontier Gemini 4 Planner with fast Gemini 4 Hydrogen execution for quicker turnaround and lower quota burn on complex tasks.',
      ctaLabel: 'Try /orchestrator-guide \u2192',
      ctaTitle: '/orchestrator-guide',
      ctaPrompt:
        '/orchestrator-guide Show me when to pick Orchestrator mode vs standalone models and give me a reusable prompt pattern.',
    },
    {
      id: 'wv-2027-01-04-mon-meeting-notes',
      daySlot: 'MON',
      publishDate: '2027-01-04',
      pill: "What's New",
      badge: 'Monday Skill Drop \u00B7 /meeting-notes',
      title: 'Turn Meeting Transcripts Into Tracked Action Items',
      summary:
        'Compact raw transcripts, Teams summaries, or Gemini Meet Notes into your WV workspace memory, extract owner-tagged tasks into action_items.md, and refresh stakeholder touch dates.',
      ctaLabel: 'Try /meeting-notes \u2192',
      ctaTitle: '/meeting-notes',
      ctaPrompt:
        '/meeting-notes Compact my latest agency meeting notes into workspace memory and extract owner-tagged action items.',
    },
    {
      id: 'wv-2027-01-06-wed-plan',
      daySlot: 'WED',
      publishDate: '2027-01-06',
      pill: "What's New",
      badge: 'Wednesday Tip \u00B7 /plan',
      title: 'Map Out Complex Tasks Before Running With /plan',
      summary:
        'Built into Antigravity Desktop with no install required. Start multi-step deliverables with /plan so you can review the steps and assumptions before any edits or runs happen.',
      ctaLabel: 'Try /plan \u2192',
      ctaTitle: '/plan',
      ctaPrompt: '/plan Break down my next agency deliverable into clear, reviewable steps before making changes.',
    },
    {
      id: 'wv-2027-01-08-fri-dashboard',
      daySlot: 'FRI',
      publishDate: '2027-01-08',
      pill: "What's New",
      badge: 'Friday Recipe \u00B7 /wv-dashboard',
      title: 'Build Serverless Executive KPI Dashboards',
      summary:
        'Generate interactive West Virginia-branded KPI dashboards that render visually inside WV Preview with 1-click Chrome/Edge standalone HTML download and zero local servers.',
      ctaLabel: 'Try /wv-dashboard \u2192',
      ctaTitle: '/wv-dashboard',
      ctaPrompt:
        '/wv-dashboard Help me design an interactive serverless West Virginia KPI dashboard with a rendered Side Pane preview.',
    },
    {
      id: 'wv-2027-01-11-mon-foia-expert',
      daySlot: 'MON',
      publishDate: '2027-01-11',
      pill: "What's New",
      badge: 'Monday Skill Drop \u00B7 /foia-expert',
      title: 'Draft Compliant FOIA Queries & Vaughn Indexes',
      summary:
        'Formulate multi-corpus Vault and Purview discovery queries and review statutory segregability redactions under W. Va. Code 29B-1-4 and Federal FOIA with a 4-part Vaughn Index.',
      ctaLabel: 'Try /foia-expert \u2192',
      ctaTitle: '/foia-expert',
      ctaPrompt:
        '/foia-expert Help me structure compliant public records search queries and a W. Va. Code 29B-1-4 segregability checklist.',
    },
    {
      id: 'wv-2027-01-13-wed-grill-me',
      daySlot: 'WED',
      publishDate: '2027-01-13',
      pill: "What's New",
      badge: 'Wednesday Tip \u00B7 /grill-me',
      title: 'Pressure-Test Designs & Memos With /grill-me',
      summary:
        'Built into Antigravity Desktop. Run /grill-me before sending a high-stakes memo or policy proposal to get sharp, one-at-a-time questions that surface hidden gaps early.',
      ctaLabel: 'Try /grill-me \u2192',
      ctaTitle: '/grill-me',
      ctaPrompt: '/grill-me Help me pressure-test my upcoming agency proposal one focused question at a time.',
    },
    {
      id: 'wv-2027-01-15-fri-token-usage',
      daySlot: 'FRI',
      publishDate: '2027-01-15',
      pill: "What's New",
      badge: 'Friday Enablement \u00B7 /token-usage',
      title: 'Inspect Token Burn & Save Weekly Quota',
      summary:
        'Scan your local 5-hour, 7-day, and all-time token consumption, render an interactive Side Pane breakdown, and get concrete /compact and Orchestrator recommendations.',
      ctaLabel: 'Try /token-usage \u2192',
      ctaTitle: '/token-usage',
      ctaPrompt:
        '/token-usage Analyze my recent Antigravity token consumption and show me the top ways to reduce quota burn.',
    },
    {
      id: 'wv-2027-01-18-mon-procurement',
      daySlot: 'MON',
      publishDate: '2027-01-18',
      pill: "What's New",
      badge: 'Monday Skill Drop \u00B7 /legal-procurement-review',
      title: 'Score Vendor Contracts & SOWs With a 1:3:9 Matrix',
      summary:
        'Check SaaS/AI agreements, SOWs, and RFPs against West Virginia public-sector guardrails (sovereign immunity, non-appropriation, public records openness, and AI training opt-outs).',
      ctaLabel: 'Try /legal-procurement-review \u2192',
      ctaTitle: '/legal-procurement-review',
      ctaPrompt:
        '/legal-procurement-review Review this vendor contract or SOW against West Virginia public-sector guardrails with a 1:3:9 risk scorecard.',
    },
    {
      id: 'wv-2027-01-20-wed-automation',
      daySlot: 'WED',
      publishDate: '2027-01-20',
      pill: "What's New",
      badge: 'Wednesday Tip \u00B7 /automation',
      title: 'Schedule Recurring Briefings With /automation',
      summary:
        'Built into Antigravity Desktop. Set up an opt-in recurring schedule (like a Monday morning brief or Friday closeout summary) that stays under your local control.',
      ctaLabel: 'Try /automation \u2192',
      ctaTitle: '/automation',
      ctaPrompt: '/automation Help me design or review a scheduled background automation for my weekly workflow.',
    },
    {
      id: 'wv-2027-01-22-fri-deep-research',
      daySlot: 'FRI',
      publishDate: '2027-01-22',
      pill: "What's New",
      badge: 'Friday Recipe \u00B7 /deep-research',
      title: 'Run Parallel Multi-Agent Research With Citations',
      summary:
        'Fan out parallel subagents to survey regulations, compare agency benchmarks, and synthesize an executive-ready cited report in minutes.',
      ctaLabel: 'Try /deep-research \u2192',
      ctaTitle: '/deep-research',
      ctaPrompt:
        '/deep-research Conduct a multi-angle cited research brief comparing options, risks, and implementation trade-offs.',
    },
  ];

  function toLocalIsoDate(d) {
    var dt = d instanceof Date ? d : new Date(d || Date.now());
    if (Number.isNaN(dt.getTime())) dt = new Date();
    var y = dt.getFullYear();
    var m = String(dt.getMonth() + 1).padStart(2, '0');
    var day = String(dt.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function getWeekCohortKey(publishDateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(publishDateStr || ''));
    if (!m) return 'default';
    var local = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var diffToMon = (local.getDay() + 6) % 7;
    local.setDate(local.getDate() - diffToMon);
    return toLocalIsoDate(local);
  }

  function resolveAutoDrop(drops, nowDate) {
    var list = Array.isArray(drops) && drops.length ? drops.slice() : WV_MWF_DROPS.slice();
    var dt = nowDate === undefined ? new Date() : (nowDate instanceof Date ? nowDate : new Date(nowDate));
    var todayLocalIso = toLocalIsoDate(dt);
    list.sort(function (a, b) {
      return String(a.publishDate || '').localeCompare(String(b.publishDate || ''));
    });
    var chosen = null;
    for (var i = 0; i < list.length; i++) {
      var pd = String(list[i].publishDate || '');
      if (pd && pd <= todayLocalIso) chosen = list[i];
    }
    return chosen || list[0];
  }

  function getAutoDrop(ctx) {
    return resolveAutoDrop(WV_MWF_DROPS, (ctx && ctx.nowDate) || new Date());
  }

  function isWhatsNewDismissed(ctx) {
    var updates = (ctx.appState && ctx.appState.updates) || {};
    var sub = updates.subscription || {};
    var autoDrop = getAutoDrop(ctx);
    return Boolean(autoDrop && sub.dismissedWhatsNewId === autoDrop.id);
  }

  function makeRestoreWhatsNewBtn(ctx, idSuffix) {
    if (!isWhatsNewDismissed(ctx)) return null;
    return ctx.el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      id: 'btn-show-whats-new-' + (idSuffix || 'overview'),
      title: "Restore the What's New banner on Overview",
      text: "Show What's New \u25BE",
      onClick: async function () {
        if (ctx.appState && ctx.appState.updates && ctx.appState.updates.subscription) {
          ctx.appState.updates.subscription.dismissedWhatsNewId = '';
        }
        ctx.rerender();
        await ctx.apiPost('/api/updates/prefs', { dismissedWhatsNewId: '' });
        await ctx.reloadState();
      },
    });
  }

  function buildWhatsNewBanner(ctx) {
    if (isWhatsNewDismissed(ctx)) return null;
    var el = ctx.el;
    var autoDrop = getAutoDrop(ctx);
    var activeCohort = getWeekCohortKey(autoDrop.publishDate);
    var cohortDrops = WV_MWF_DROPS.filter(function (d) {
      return getWeekCohortKey(d.publishDate) === activeCohort;
    });
    if (!cohortDrops.length) cohortDrops = WV_MWF_DROPS;
    var active =
      (selectedDropDay
        ? cohortDrops.find(function (d) {
            return d.daySlot === selectedDropDay;
          })
        : null) || autoDrop;

    var dayPills = cohortDrops.map(function (drop) {
      return el('button', {
        type: 'button',
        className: 'day-pill' + (active.daySlot === drop.daySlot ? ' active' : ''),
        id: 'btn-drop-day-' + drop.daySlot.toLowerCase(),
        'data-cta': 'bulletin-day-' + drop.daySlot.toLowerCase(),
        text: drop.daySlot,
        onClick: function () {
          selectedDropDay = drop.daySlot;
          ctx.rerender();
        },
      });
    });

    return el('div', { className: 'whats-new-banner', id: 'whats-new-banner', role: 'region', 'aria-label': "What's New" }, [
      el('div', { className: 'whats-new-main' }, [
        el('div', { className: 'whats-new-badges' }, [
          el('span', { className: 'whats-new-pill', text: active.pill }),
          el('span', { className: 'badge badge-gold', text: active.badge }),
          el('div', { className: 'day-pills', role: 'group', 'aria-label': 'Enablement drop day' }, dayPills),
        ]),
        el('div', { className: 'whats-new-title', text: active.title }),
        el('p', { className: 'whats-new-text', text: active.summary }),
      ]),
      el('div', { className: 'whats-new-actions' }, [
        el('button', {
          type: 'button',
          className: 'ai-sky-pill whats-new-cta',
          id: 'btn-whats-new-cta',
          'data-cta': 'bulletin-primary',
          text: active.ctaLabel,
          onClick: function () {
            if (typeof ctx.markMasteryStep === 'function') {
              ctx.markMasteryStep('run-skill');
            }
            if (typeof ctx.dispatchPrompt === 'function') {
              ctx.dispatchPrompt(active.ctaPrompt, active.ctaTitle);
            } else if (typeof ctx.openSkillsExtension === 'function') {
              ctx.openSkillsExtension();
            }
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm whats-new-dismiss',
          id: 'btn-dismiss-whats-new',
          'data-cta': 'bulletin-dismiss',
          title: "Dismiss this What's New notice until the next drop",
          text: 'Dismiss \u00D7',
          onClick: async function () {
            var dismissId = autoDrop.id;
            if (ctx.appState && ctx.appState.updates && ctx.appState.updates.subscription) {
              ctx.appState.updates.subscription.dismissedWhatsNewId = dismissId;
            }
            ctx.rerender();
            await ctx.apiPost('/api/updates/prefs', { dismissedWhatsNewId: dismissId });
            await ctx.reloadState();
          },
        }),
      ]),
    ]);
  }

  function fmtTok(n) {
    var v = Number(n) || 0;
    if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
    return String(Math.round(v));
  }

  function fmtUsd(n) {
    return '$' + (Number(n) || 0).toFixed(2);
  }

  function openExternalSafe(url) {
    var s = String(url || '');
    if (!s.startsWith('https://')) return;
    try {
      if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.openExternal === 'function') {
        window.sidecar.ui.openExternal(s);
        return;
      }
    } catch {}
    window.open(s, '_blank', 'noopener,noreferrer');
  }

  function wrapPromptForOrchestrator(rawQuery) {
    var q = String(rawQuery || '').trim();
    if (!q || q.startsWith('/')) return q;
    return [
      'Execute this request using Orchestrator best practices (Plan once, delegate execution cleanly, and keep parent context lean):',
      '',
      '1. **Objective:** ' + q,
      '2. **Explore & Plan First:** Verify exact file paths, schemas, or constraints before mutating anything.',
      '3. **Delegate Heavy Reads/Checks:** Offload broad searches, multi-file scans, or deterministic calculations to fast Hydrogen subagents or scripts so noisy output stays out of our main context window.',
      '4. **Verification Gate:** Confirm outputs deterministically and summarize the result concisely with clickable links and next actions.'
    ].join('\n');
  }

  function buildDailySvgChart(el, dailySeries) {
    var series = Array.isArray(dailySeries) && dailySeries.length > 0 ? dailySeries : [];
    var SVG_NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 560 150');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '150');
    svg.style.display = 'block';

    var maxTok = 1;
    series.forEach(function (d) {
      if ((d.totalTokens || 0) > maxTok) maxTok = d.totalTokens;
    });

    var count = series.length || 14;
    var slotW = 532 / count;
    var barW = Math.max(10, Math.min(24, slotW - 10));

    series.forEach(function (d, idx) {
      var val = Number(d.totalTokens) || 0;
      var h = val > 0 ? Math.max(6, Math.round((val / maxTok) * 96)) : 3;
      var x = 16 + idx * slotW + (slotW - barW) / 2;
      var y = 114 - h;

      var rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(barW));
      rect.setAttribute('height', String(h));
      rect.setAttribute('rx', '5');
      rect.setAttribute('fill', val > 0 ? '#3b78e7' : 'rgba(156,163,175,0.28)');

      var titleNode = document.createElementNS(SVG_NS, 'title');
      titleNode.textContent = d.date + ': ' + fmtTok(val) + ' tokens (' + fmtUsd(d.estUsd) + ', ' + (d.turns || 0) + ' turns)';
      rect.appendChild(titleNode);
      svg.appendChild(rect);

      if (idx % 2 === 0 || idx === count - 1) {
        var lbl = document.createElementNS(SVG_NS, 'text');
        lbl.setAttribute('x', String(x + barW / 2));
        lbl.setAttribute('y', '134');
        lbl.setAttribute('text-anchor', 'middle');
        lbl.setAttribute('font-size', '9.5');
        lbl.setAttribute('fill', '#6b7280');
        lbl.textContent = d.label || '';
        svg.appendChild(lbl);
      }
    });

    return el('div', { className: 'card', style: { marginBottom: '0' } }, [
      el('div', { className: 'card-header' }, [
        el('h3', { className: 'card-title', text: '14-Day Token & Quota Velocity' }),
        el('span', { className: 'muted', text: 'Hover any bar for daily turns & est. $' }),
      ]),
      svg,
    ]);
  }

  function buildMasteryOnboardingBar(ctx) {
    var el = ctx.el;
    var updatesState = (ctx.appState && ctx.appState.updates) || {};
    var sub = updatesState.subscription || {};

    var doneSet = new Set(Array.isArray(sub.completedMasterySteps) ? sub.completedMasterySteps : []);
    if (ctx.appState && ctx.appState.hasPreviewDeliverables) {
      doneSet.add('preview-dash');
    }

    var defaultMemDir = ctx.isWv
      ? '~/.gemini/antigravity/plugin_data/wv-antigravity/memory/'
      : '~/.gemini/antigravity/plugin_data/my-antigravity/memory/';
    var memDir =
      ctx.appState && ctx.appState.vaultRoot
        ? String(ctx.appState.vaultRoot).replace(/[\\/]+$/, '') + '/'
        : defaultMemDir;
    var suiteLabel = ctx.isWv ? 'West Virginia Antigravity Suite' : 'Generic Antigravity Suite';
    var hubName = ctx.isWv ? 'WV My Hub' : 'My Hub';
    var updateCmd = ctx.isWv ? '/wv-update' : '/agy-update';

    var steps = [
      {
        id: 'connect-workspace',
        label: '1. Connect Google Workspace',
        onSelect: function () {
          ctx.markMasteryStep('connect-workspace');
          ctx.showToast('Open Customizations \u2192 Marketplace \u2192 Google Workspace in the left rail to enable Docs, Sheets, Slides, Drive, Calendar & Gmail!');
          ctx.dispatchPrompt(
            'Walk me through connecting Antigravity\'s built-in Google Workspace connectors (Google Docs, Sheets, Slides, Drive, Calendar, and Gmail) under Customizations -> Marketplace -> Google Workspace.',
            'Connect Google Workspace'
          );
        },
      },
      {
        id: 'preview-dash',
        label: '2. Preview a Dashboard',
        onSelect: function () {
          ctx.markMasteryStep('preview-dash');
          var dashCmd = ctx.isWv ? '/wv-dashboard' : '/agy-dashboard';
          ctx.dispatchPrompt(
            dashCmd + ' Spin up an interactive executive KPI dashboard and open the rendered visual in Preview.',
            dashCmd
          );
        },
      },
      {
        id: 'refresh-skills-auto',
        label: '3. Refresh Skills Automation',
        onSelect: function () {
          ctx.markMasteryStep('refresh-skills-auto');
          ctx.dispatchPrompt(
            '/refresh-skills-automation Refresh my installed ' +
              suiteLabel +
              ' skills right now using ' +
              updateCmd +
              ' and set up a weekly scheduled automation (default Mondays at 8:00 AM in my local IANA timezone) to refresh skills automatically.',
            'Refresh Skills Automation'
          );
        },
      },
      {
        id: 'remove-demo-data',
        label: '4. Remove Demo Data',
        onSelect: function () {
          ctx.markMasteryStep('remove-demo-data');
          ctx.dispatchPrompt(
            'Remove ONLY the starter demo data inside ' +
              memDir +
              ' (do NOT sweep Gmail or Calendar yet, and do NOT modify profile/identity.md, profile/voice.md, or any real entries I added). ' +
              'Delete only these seeded sample folders under initiatives/ if present: broadband-grant-round-3, records-modernization-pilot, portal-modernization, vendor-sla-renewal, claims-ingest-pipeline, auth-service-refactor, fy27-operating-plan. ' +
              'Remove only starter sample lines in action_items.md (leaving clean empty ## P0, ## P1, ## P2, and ## Completed Archive headings if no real items remain) and starter sample rows in contacts.md (@example.org, @agency.example.gov, @county.example.gov, or Hannah Kim, Carla Jennings, Robert Vance, Dana Morales, Marcus Chen, Priya Nair, Elena Rostova, Devon Brooks, Samir Patel, Jordan Alvarez, Claire Bennett). ' +
              'Confirm the exact directory cleaned and remind me to click Refresh in ' +
              hubName +
              '.',
            'Remove Demo Data'
          );
        },
      },
      {
        id: 'sync-real-data',
        label: '5. Sync Hub with Real Data',
        onSelect: function () {
          ctx.markMasteryStep('sync-real-data');
          ctx.dispatchPrompt(
            '/replace-demo-data Clear any remaining starter demo items inside ' +
              memDir +
              ', sweep my connected Gmail and Calendar (sent-audit first), write my real open follow-ups, contacts, and initiatives into ' +
              memDir +
              ' in exact parser format, print action_items.md, and confirm the exact directory updated so I can click Refresh in ' +
              hubName +
              '.',
            'Sync Hub with Real Data'
          );
        },
      },
      {
        id: 'check-tokens',
        label: '6. TokenEconomics',
        onSelect: function () {
          ctx.markMasteryStep('check-tokens');
          ctx.switchTab('tokens');
        },
      },
      {
        id: 'personal-skill',
        label: '7. Explore Skills',
        onSelect: function () {
          ctx.markMasteryStep('personal-skill');
          ctx.openSkillsExtension();
        },
      },
      {
        id: 'run-skill',
        label: '8. Run a 1-Click Skill',
        onSelect: function () {
          ctx.markMasteryStep('run-skill');
          ctx.dispatchPrompt(
            '/daily-brief Run my quick morning kickoff brief using ' + memDir + ' with my top 3 priorities.',
            '/daily-brief'
          );
        },
      },
      {
        id: 'watch-guide',
        label: '9. Watch 3-Min Overview',
        onSelect: function () {
          ctx.markMasteryStep('watch-guide');
          activeUpdateTopic = 'videos';
          ctx.rerender();
          var target = document.getElementById('agy-updates-section');
          if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth' });
        },
      },
      {
        id: 'agy-badge',
        label: '10. AGY Badge!',
        isBadgeCta: true,
        onSelect: function () {
          ctx.markMasteryStep('agy-badge');
          ctx.dispatchPrompt(
            '/agy-badge Create my personalized celebration Antigravity Certified Workshop Completion Badge for the ' +
              suiteLabel +
              ' (check ' +
              memDir +
              'profile/identity.md for my name, role, and organization — ask me first if still blank or "Me") with instant Square and LinkedIn PNG download.',
            'AGY Badge!'
          );
        },
      },
    ];

    var totalSteps = steps.length;
    var doneCount = steps.filter(function (s) {
      return doneSet.has(s.id);
    }).length;

    if (sub.dismissedMastery) {
      return el(
        'div',
        {
          className: 'mastery-restore-row',
          id: 'mastery-restore-row',
          style: {
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            margin: '-4px 0 10px 0',
          },
        },
        [
          makeRestoreWhatsNewBtn(ctx, 'checklist'),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            id: 'btn-show-checklist',
            title: 'Show the ' + totalSteps + '-step Quick Adoption Checklist again',
            text: 'Show Checklist (' + doneCount + '/' + totalSteps + ') \u25BE',
            onClick: async function () {
              if (ctx.appState && ctx.appState.updates && ctx.appState.updates.subscription) {
                ctx.appState.updates.subscription.dismissedMastery = false;
              }
              ctx.rerender();
              await ctx.apiPost('/api/updates/prefs', { dismissedMastery: false });
              await ctx.reloadState();
            },
          }),
        ]
      );
    }

    return el('div', { className: 'mastery-bar', id: 'mastery-onboarding-bar' }, [
      el('div', { className: 'mastery-top' }, [
        el('div', { className: 'topbar-actions' }, [
          el('strong', { style: { fontSize: '12.5px' }, text: 'Quick Adoption Checklist' }),
          el('span', {
            className: 'badge ' + (doneCount === totalSteps ? 'badge-gold' : 'badge-blue'),
            text: doneCount + '/' + totalSteps + ' Unlocked',
          }),
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          title: 'Hide quick adoption bar (you can restore it anytime)',
          text: 'Dismiss \u00D7',
          onClick: async function () {
            if (ctx.appState && ctx.appState.updates && ctx.appState.updates.subscription) {
              ctx.appState.updates.subscription.dismissedMastery = true;
            }
            ctx.rerender();
            await ctx.apiPost('/api/updates/prefs', { dismissedMastery: true });
            await ctx.reloadState();
          },
        }),
      ]),
      el(
        'div',
        { className: 'mastery-steps' },
        steps.map(function (st) {
          var isDone = doneSet.has(st.id);
          var cls = 'mastery-pill' + (st.isBadgeCta ? ' mastery-pill-badge' : '') + (isDone ? ' done' : '');
          var prefix = isDone ? '\u2713 ' : st.isBadgeCta ? '\uD83C\uDFC6 ' : '';
          return el('button', {
            type: 'button',
            className: cls,
            text: prefix + st.label,
            onClick: st.onSelect,
          });
        })
      ),
    ]);
  }

  function buildOverviewSpendMiniStrip(ctx) {
    var el = ctx.el;
    var tm = (ctx.appState && ctx.appState.tokenEconomics) || null;
    if (!tm || !tm.spendingCap) return null;
    var cap = tm.spendingCap;
    var w30 = (tm.windows && tm.windows.last30d) || {};

    return el('div', { className: 'overview-spend-strip' }, [
      el('div', { className: 'overview-spend-left' }, [
        el('strong', { style: { fontSize: '12.5px' }, text: 'Monthly Pooled Quota:' }),
        el('span', {
          className: 'badge ' + (cap.status === 'red' ? 'badge-red' : cap.status === 'amber' ? 'badge-amber' : 'badge-green'),
          text: fmtUsd(cap.estSpend30dUsd) + ' / ' + fmtUsd(cap.capUsd) + ' (' + cap.capUsedPct + '%)',
        }),
        el('div', { className: 'mini-cap-track' }, [
          el('div', {
            className: 'mini-cap-fill ' + (cap.status || 'green'),
            style: { width: Math.min(100, Math.max(3, cap.capUsedPct || 0)) + '%' },
          }),
        ]),
        el('span', {
          className: 'muted',
          text: 'Cache Hit ' + (w30.cacheHitPct || '0%') + ' (saved ~' + fmtUsd(cap.cacheSaved30dUsd) + ')',
        }),
      ]),
      el('div', { className: 'topbar-actions' }, [
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          text: ctx.isWv ? 'Open WV Skills \u2728' : 'Open Skills \u2728',
          onClick: function () {
            ctx.openSkillsExtension();
          },
        }),
        el('button', {
          type: 'button',
          className: 'ai-sky-pill',
          text: 'TokenEconomics \u2192',
          onClick: function () {
            ctx.switchTab('tokens');
          },
        }),
      ]),
    ]);
  }

  function buildUpdatesAndSubscribeSection(ctx) {
    var el = ctx.el;
    var updates = (ctx.appState && ctx.appState.updates) || { topics: [], items: [], subscription: {} };
    var topics = updates.topics || [
      { id: 'all', label: 'All Updates' },
      { id: 'videos', label: 'Video Walkthroughs' },
      { id: 'app', label: 'Antigravity App' },
      { id: 'cli', label: 'Antigravity CLI' },
      { id: 'extensions', label: 'IDE Extensions' },
      { id: 'sdk', label: 'Antigravity SDK' },
    ];
    var items = updates.items || [];
    var filtered = items.filter(function (it) {
      if (activeUpdateTopic === 'all') return true;
      return it.topic === activeUpdateTopic;
    });

    var topicFilterRow = el(
      'div',
      { className: 'skills-chip-row', style: { marginBottom: '14px' } },
      topics.map(function (tp) {
        var count =
          tp.id === 'all'
            ? items.length
            : items.filter(function (i) {
                return i.topic === tp.id;
              }).length;
        return el('button', {
          type: 'button',
          className: 'skill-chip' + (activeUpdateTopic === tp.id ? ' active' : ''),
          text: (tp.id === 'videos' ? '\uD83C\uDFA5 ' : '') + tp.label + ' (' + count + ')',
          onClick: function () {
            activeUpdateTopic = tp.id;
            ctx.rerender();
          },
        });
      })
    );

    var cardsGrid = el(
      'div',
      { className: 'ai-topics-grid' },
      filtered.slice(0, 9).map(function (item) {
        var isVideo = item.kind === 'video';
        var safeItemUrl =
          typeof item.url === 'string' && item.url.startsWith('https://')
            ? item.url
            : 'https://www.youtube.com/@PeterFisher-gps-google';
        return el('div', { className: 'ai-topic-card' }, [
          el('div', { className: 'ai-topic-top' }, [
            el('span', {
              className: 'badge ' + (isVideo ? 'badge-blue' : 'badge-neutral'),
              text: item.badge || (isVideo ? '3–4 Min Video' : 'Antigravity Blog'),
            }),
            el('span', { className: 'muted', style: { fontSize: '11px' }, text: item.dateLabel || '' }),
          ]),
          el('h4', { className: 'ai-topic-title', text: item.title }),
          el('p', { className: 'ai-topic-body', text: item.summary }),
          el('div', { className: 'ai-topic-foot' }, [
            el('a', {
              href: safeItemUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              className: 'btn btn-secondary btn-sm',
              style: { textDecoration: 'none', display: 'inline-flex', alignItems: 'center' },
              text: isVideo ? '\u25B6 Watch Video \u2197' : 'Read Post \u2197',
              onClick: function (ev) {
                if (isVideo) ctx.markMasteryStep('watch-guide');
                if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.openExternal === 'function') {
                  ev.preventDefault();
                  window.sidecar.ui.openExternal(safeItemUrl);
                }
              },
            }),
            item.tryPrompt
              ? el('button', {
                  type: 'button',
                  className: 'ai-sky-pill',
                  text: item.tryLabel || 'Try It \u2192',
                  onClick: function () {
                    ctx.markMasteryStep('run-skill');
                    ctx.dispatchPrompt(item.tryPrompt, item.title);
                  },
                })
              : el('span'),
          ]),
        ]);
      })
    );

    // Subscribe Banner modeled directly on Screenshot 1 ("Stay in sync with Google Antigravity")
    var savedSub = updates.subscription || {};
    if (Array.isArray(savedSub.topics) && savedSub.topics.length > 0 && selectedSubTopics.size === 1 && selectedSubTopics.has('all')) {
      selectedSubTopics = new Set(savedSub.topics);
    }

    var subPills = [
      { id: 'all', label: 'All Updates' },
      { id: 'app', label: 'Antigravity App' },
      { id: 'cli', label: 'Antigravity CLI' },
      { id: 'extensions', label: 'IDE Extensions' },
      { id: 'sdk', label: 'Antigravity SDK' },
    ];

    var emailInput = el('input', {
      type: 'email',
      placeholder: 'Enter your email address for Google Antigravity updates',
      value: savedSub.emailHint || '',
    });
    var termsCheck = el('input', {
      type: 'checkbox',
      checked: Boolean(savedSub.emailHint),
    });

    var subscribeCard = el('div', { className: 'agy-subscribe-card' }, [
      el('h3', { className: 'agy-subscribe-title', text: 'Stay in sync with Google Antigravity' }),
      el('p', {
        className: 'agy-subscribe-sub',
        text: 'Get the latest product updates, releases, feature drops, and 3–4 minute video walkthroughs.',
      }),
      el(
        'div',
        { className: 'agy-subscribe-pills' },
        subPills.map(function (sp) {
          var isSel = selectedSubTopics.has(sp.id);
          return el('button', {
            type: 'button',
            className: 'skill-chip' + (isSel ? ' active' : ''),
            text: (isSel ? '\u2713 ' : '') + sp.label,
            onClick: function () {
              if (sp.id === 'all') {
                selectedSubTopics = new Set(['all']);
              } else {
                selectedSubTopics.delete('all');
                if (selectedSubTopics.has(sp.id)) selectedSubTopics.delete(sp.id);
                else selectedSubTopics.add(sp.id);
                if (selectedSubTopics.size === 0) selectedSubTopics.add('all');
              }
              activeUpdateTopic = sp.id;
              ctx.rerender();
            },
          });
        })
      ),
      el('div', { className: 'agy-subscribe-form' }, [
        emailInput,
        el('button', {
          type: 'button',
          className: 'btn',
          text: 'Subscribe',
          onClick: async function () {
            if (!termsCheck.checked) {
              ctx.showToast('Please check the Terms & Privacy box to subscribe.');
              return;
            }
            await ctx.apiPost('/api/updates/prefs', {
              email: emailInput.value.trim(),
              topics: Array.from(selectedSubTopics),
            });
            await ctx.reloadState();
            ctx.showToast('Saved topic filters & opening official Google Antigravity Blog signup');
            openExternalSafe(updates.officialBlogUrl || 'https://antigravity.google/blog');
          },
        }),
      ]),
      el('div', { style: { display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '14px', flexWrap: 'wrap' } }, [
        el('label', { className: 'agy-subscribe-terms' }, [
          termsCheck,
          el('span', { text: 'I accept Google Terms & Privacy Policy. Unsubscribe anytime.' }),
        ]),
        el('a', {
          href:
            typeof updates.youtubeChannelUrl === 'string' && updates.youtubeChannelUrl.startsWith('https://')
              ? updates.youtubeChannelUrl
              : 'https://www.youtube.com/@PeterFisher-gps-google',
          target: '_blank',
          rel: 'noopener noreferrer',
          className: 'btn btn-secondary btn-sm',
          style: { textDecoration: 'none', display: 'inline-flex', alignItems: 'center' },
          text: '\u25B6 Subscribe to 3–4 Min Video Channel (@PeterFisher-gps-google) \u2197',
          onClick: function (ev) {
            ctx.apiPost('/api/updates/prefs', { subscribedYoutube: true }).catch(function () {});
            var chUrl =
              typeof updates.youtubeChannelUrl === 'string' && updates.youtubeChannelUrl.startsWith('https://')
                ? updates.youtubeChannelUrl
                : 'https://www.youtube.com/@PeterFisher-gps-google';
            if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.openExternal === 'function') {
              ev.preventDefault();
              window.sidecar.ui.openExternal(chUrl);
            }
          },
        }),
      ]),
    ]);

    var syncBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      id: 'btn-sync-rss',
      text: '\u21BB Check Latest Updates',
      onClick: async function () {
        syncBtn.textContent = 'Checking...';
        try {
          var res = await ctx.apiPost('/api/updates/sync', {});
          await ctx.reloadState();
          ctx.showToast(
            res.syncedLive
              ? 'Synced live updates from antigravity.google/blog'
              : 'Showing bundled updates snapshot (offline-safe)'
          );
        } catch (err) {
          ctx.showToast('Using offline updates snapshot');
        } finally {
          syncBtn.textContent = '\u21BB Check Latest Updates';
        }
      },
    });

    return el('div', { className: 'ai-topics-section', id: 'agy-updates-section' }, [
      el('div', { className: 'card-header', style: { marginBottom: '10px' } }, [
        el('p', {
          className: 'ai-section-label',
          style: { margin: '0' },
          text: 'What’s New in Antigravity & 3–4 Min Video Walkthroughs',
        }),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, [
          makeRestoreWhatsNewBtn(ctx, 'updates'),
          syncBtn,
        ]),
      ]),
      topicFilterRow,
      cardsGrid,
      subscribeCard,
    ]);
  }

  function buildTokenEconomicsView(ctx) {
    var el = ctx.el;
    var tm = (ctx.appState && ctx.appState.tokenEconomics) || null;
    if (!tm || !tm.spendingCap || !tm.windows) {
      return [
        el('div', { className: 'ai-inbox-wrap' }, [
          el('div', { className: 'card muted', text: 'Loading TokenEconomics telemetry...' }),
        ]),
      ];
    }

    var cap = tm.spendingCap;
    var w5 = tm.windows.last5h || {};
    var w24 = tm.windows.last24h || {};
    var w7 = tm.windows.last7d || {};
    var w30 = tm.windows.last30d || {};
    var orch = tm.orchestrationStats || {};

    var headRow = el('div', { className: 'ai-inbox-head' }, [
      el('h2', { className: 'ai-inbox-greeting' }, [
        'Manage your pooled quota ',
        ctx.makeAnimatedEmoji('1f48e', '\uD83D\uDC8E', 'Gem'),
        ' \u2014 ',
        el('span', { className: 'ai-blue-count', text: fmtUsd(cap.estSpend30dUsd) + ' of ' + fmtUsd(cap.capUsd) }),
        ' estimated (',
        el('span', { className: 'ai-blue-count', text: (w30.cacheHitPct || '0%') + ' cache hit' }),
        ').',
      ]),
      el('div', { className: 'ai-inbox-meta-actions' }, [
        el('button', {
          type: 'button',
          className: 'ai-sky-pill',
          text: 'Full HTML Report \u2192',
          onClick: function () {
            ctx.dispatchPrompt(
              '/token-usage Retrieve my exact Antigravity token consumption across 5-hour, 24-hour, and 7-day windows and render the interactive Token Consumption report.',
              '/token-usage'
            );
          },
        }),
        el('button', {
          type: 'button',
          className: 'ai-updated-pill',
          text: 'Recalculate \u21BB',
          onClick: function () {
            ctx.reloadState().then(function () {
              ctx.showToast('Recalculated local TokenEconomics telemetry');
            });
          },
        }),
      ]),
    ]);

    // Plan & Rate Profile Bar
    var planSelect = el(
      'select',
      { id: 'te-plan-select' },
      (tm.planTiers || []).map(function (pt) {
        var opt = el('option', { value: pt.id, text: pt.label });
        if (pt.id === cap.planTier) opt.selected = true;
        return opt;
      })
    );

    var customCapInput = el('input', {
      type: 'text',
      id: 'te-custom-cap',
      value: String((tm.prefs && tm.prefs.customCapUsd) || cap.capUsd || 50),
      placeholder: 'Custom $ cap',
      style: { width: '95px', display: cap.planTier === 'custom' ? 'inline-block' : 'none' },
    });

    planSelect.addEventListener('change', function () {
      customCapInput.style.display = planSelect.value === 'custom' ? 'inline-block' : 'none';
    });

    var rateSelect = el(
      'select',
      { id: 'te-rate-select' },
      (tm.rateProfiles || []).map(function (rp) {
        var opt = el('option', { value: rp.id, text: rp.label });
        if (rp.id === cap.rateProfile) opt.selected = true;
        return opt;
      })
    );

    var planCard = el('div', { className: 'card', style: { marginBottom: '16px' } }, [
      el('div', { className: 'card-header', style: { marginBottom: '8px' } }, [
        el('h3', { className: 'card-title', text: 'Subscription Plan & Spending Cap Estimator' }),
        el('span', {
          className: 'badge ' + (cap.includesPooledQuota ? 'badge-green' : 'badge-amber'),
          text: cap.includesPooledQuota
            ? '1P Pooled $ Quota Included'
            : '3P Pay-As-You-Go (Outside Pooled Quota)',
        }),
      ]),
      el('div', { className: 'form-row', style: { marginBottom: '8px', alignItems: 'center' } }, [
        planSelect,
        customCapInput,
        rateSelect,
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          id: 'btn-save-token-prefs',
          text: 'Save Cap Settings',
          onClick: async function () {
            await ctx.apiPost('/api/token-prefs', {
              planTier: planSelect.value,
              customCapUsd: Number(customCapInput.value) || 50,
              rateProfile: rateSelect.value,
            });
            ctx.markMasteryStep('check-tokens');
            await ctx.reloadState();
            ctx.showToast('Updated TokenEconomics plan & rate profile');
          },
        }),
      ]),
      el('div', { className: 'te-gauge-track' }, [
        el('div', {
          className: 'te-gauge-fill ' + (cap.status || 'green'),
          style: { width: Math.min(100, Math.max(2, cap.capUsedPct || 0)) + '%' },
        }),
      ]),
      el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '4px' } }, [
        el('span', {
          className: 'muted',
          text:
            'Estimated 30d Usage: ' +
            fmtUsd(cap.estSpend30dUsd) +
            ' (' +
            cap.capUsedPct +
            '% of ' +
            fmtUsd(cap.capUsd) +
            ')',
        }),
        el('span', {
          className: 'muted',
          text: 'Remaining Headroom: ' + fmtUsd(cap.remainingUsd) + ' \u00B7 30d Pace: ' + fmtUsd(cap.projected30dUsd),
        }),
      ]),
    ]);

    // 4 KPI Cards
    var kpiGrid = el('div', { className: 'te-kpi-grid' }, [
      el('div', { className: 'te-kpi-card' }, [
        el('span', { className: 'te-kpi-label', text: '30-Day Est. Spend vs Cap' }),
        el('span', { className: 'te-kpi-value', text: fmtUsd(cap.estSpend30dUsd) }),
        el('span', { className: 'te-kpi-sub', text: 'of ' + fmtUsd(cap.capUsd) + ' cap \u00B7 ' + (w30.turns || 0) + ' turns' }),
      ]),
      el('div', { className: 'te-kpi-card' }, [
        el('span', { className: 'te-kpi-label', text: 'Prompt Cache Savings (30d)' }),
        el('span', { className: 'te-kpi-value', text: fmtUsd(cap.cacheSaved30dUsd) }),
        el('span', { className: 'te-kpi-sub', text: (w30.cacheHitPct || '0%') + ' cache hit (' + fmtTok(w30.cacheReadTokens) + ' read)' }),
      ]),
      el('div', { className: 'te-kpi-card' }, [
        el('span', { className: 'te-kpi-label', text: '5-Hour Burst Window' }),
        el('span', { className: 'te-kpi-value', text: fmtTok(w5.totalTokens) }),
        el('span', {
          className: 'te-kpi-sub',
          text: fmtTok(w5.inputTokens) + ' in \u00B7 ' + fmtTok(w5.outputTokens) + ' out \u00B7 ' + fmtTok(w5.thinkingTokens) + ' think',
        }),
      ]),
      el('div', { className: 'te-kpi-card' }, [
        el('span', { className: 'te-kpi-label', text: 'Delegation & Context Hygiene' }),
        el('span', {
          className: 'te-kpi-value',
          text: (orch.subagentCalls || 0) + (orch.workflowCalls || 0) + ' delegated',
        }),
        el('span', {
          className: 'te-kpi-sub',
          text:
            (orch.subagentCalls || 0) +
            ' subagents \u00B7 ' +
            (orch.workflowCalls || 0) +
            ' workflows \u00B7 ' +
            (orch.highContextConvs || 0) +
            ' heavy threads (>160k)',
        }),
      ]),
    ]);

    // Personalized Optimization Coach
    var coachStack = el(
      'div',
      { className: 'ai-todos-stack', style: { marginBottom: '18px' } },
      (tm.suggestions || []).map(function (sg) {
        var badgeCls = sg.severity === 'red' ? 'badge-red' : sg.severity === 'amber' ? 'badge-amber' : 'badge-green';
        return el('div', { className: 'ai-todo-row' }, [
          el('div', { className: 'ai-todo-main' }, [
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px' } }, [
              el('span', { className: 'badge ' + badgeCls, text: sg.badge }),
              el('p', { className: 'ai-todo-title', style: { margin: '0' }, text: sg.title }),
            ]),
            el('p', { className: 'ai-todo-desc', text: sg.detail }),
          ]),
          el('div', { className: 'ai-todo-actions' }, [
            el('button', {
              type: 'button',
              className: 'ai-sky-pill',
              text: sg.actionLabel || 'Apply \u2192',
              onClick: function () {
                ctx.dispatchPrompt(sg.prompt, sg.title);
              },
            }),
          ]),
        ]);
      })
    );

    // Windows Table + Daily SVG Chart side-by-side
    var winTable = el('div', { className: 'card', style: { marginBottom: '0' } }, [
      el('div', { className: 'card-header' }, [
        el('h3', { className: 'card-title', text: 'Rolling Quota Windows' }),
        el('span', { className: 'muted', text: 'Local transcript telemetry' }),
      ]),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [
            el('tr', null, [
              el('th', { text: 'Window' }),
              el('th', { text: 'Uncached In' }),
              el('th', { text: 'Cached' }),
              el('th', { text: 'Out + Think' }),
              el('th', { text: 'Est. $' }),
            ]),
          ]),
          el(
            'tbody',
            null,
            [
              ['Last 5h (Burst)', w5],
              ['Last 24h (Daily)', w24],
              ['Last 7d (Weekly)', w7],
              ['Last 30d (Billing)', w30],
            ].map(function (row) {
              var w = row[1] || {};
              return el('tr', null, [
                el('td', { text: row[0] }),
                el('td', { text: fmtTok(w.inputTokens) }),
                el('td', { text: fmtTok(w.cacheReadTokens) + ' (' + (w.cacheHitPct || '0%') + ')' }),
                el('td', { text: fmtTok((w.outputTokens || 0) + (w.thinkingTokens || 0)) }),
                el('td', { text: fmtUsd(w.estUsd) }),
              ]);
            })
          ),
        ]),
      ]),
    ]);

    var twoCol = el('div', { className: 'te-two-col' }, [
      buildDailySvgChart(el, tm.dailySeries),
      winTable,
    ]);

    // Top Token-Consuming Conversations
    var topConvs = tm.topRecentConversations || [];
    var convsCard =
      topConvs.length > 0
        ? el('div', { className: 'card' }, [
            el('div', { className: 'card-header' }, [
              el('h3', { className: 'card-title', text: 'Highest-Burn Recent Conversations (30d)' }),
              el('span', { className: 'muted', text: 'Threads >160k peak context benefit most from /compact' }),
            ]),
            el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [
                  el('tr', null, [
                    el('th', { text: 'Conversation' }),
                    el('th', { text: 'Turns' }),
                    el('th', { text: 'Peak Context' }),
                    el('th', { text: 'Cache Hit' }),
                    el('th', { text: 'Est. $' }),
                  ]),
                ]),
                el(
                  'tbody',
                  null,
                  topConvs.map(function (c) {
                    var heavy = (c.peakContextTokens || 0) >= 160000;
                    return el('tr', null, [
                      el('td', { text: c.preview }),
                      el('td', { text: String(c.turns || 0) }),
                      el('td', null, [
                        document.createTextNode(fmtTok(c.peakContextTokens) + ' '),
                        heavy ? el('span', { className: 'badge badge-amber', text: '/compact' }) : null,
                      ]),
                      el('td', { text: c.cacheHitPct || '0%' }),
                      el('td', { text: fmtUsd(c.estUsd) }),
                    ]);
                  })
                ),
              ]),
            ]),
          ])
        : null;

    // Spend-Smart Playbook: Orchestrator vs Workflows vs Swarm vs 3P Claude
    var playbookCards = [
      {
        badge: 'Lowest Burn · Save 50–65%',
        badgeCls: 'badge-green',
        title: '1. Orchestrator (Argon/Neon Planner + Hydrogen)',
        body:
          'Default choice for multi-step work. A frontier Gemini 4 model plans the architecture once, while fast Hydrogen workers run iterative file reads, edits, and tests at a fraction of frontier token cost.',
        actionLabel: 'Run Orchestrator Guide \u2192',
        prompt:
          '/orchestrator-guide Show me how to select Orchestrator (Argon or Neon) and structure my next multi-step task so Hydrogen handles execution loops.',
      },
      {
        badge: 'Zero Thinking Waste',
        badgeCls: 'badge-blue',
        title: '2. Deterministic Workflows (Scripts + Pipelines)',
        body:
          'Never burn LLM thinking tokens on math, CSV/SQL transforms, or 50-file regex checks. Offload structured fan-out and validation to deterministic scripts or run_workflow stages.',
        actionLabel: 'Build a Workflow \u2192',
        prompt:
          'Help me convert a repetitive multi-file audit or data check into a deterministic workflow script so it runs in seconds with minimal token burn.',
      },
      {
        badge: 'Targeted vs High-Burn',
        badgeCls: 'badge-amber',
        title: '3. Stateless Subagents vs Full /swarm',
        body:
          'Spawning 1–4 focused subagents (/swarm-prep) SAVES parent tokens by keeping large file reads out of your main context window. Reserve full multi-agent board /swarm only for major parallel builds.',
        actionLabel: 'Run 4-Agent /swarm-prep \u2192',
        prompt:
          '/swarm-prep Run a 4-agent parallel 360 prep pack for my top active initiative while keeping my main conversation context compact.',
      },
      {
        badge: 'PayGo Outside Quota',
        badgeCls: 'badge-neutral',
        title: '4. 1P Pooled Quota vs 3P Claude 5.5 Pass-2 Review',
        body:
          '1P Gemini 4, Antigravity, and Notebook draw from your included pooled $ quota. Opt-in 3P Anthropic Claude bills Pay-As-You-Go at list price—use Gemini/Orchestrator for Pass 1 and Claude for Pass-2 review.',
        actionLabel: 'Dual-Model Playbook \u2192',
        prompt:
          '/model-guide Give me a 2-Pass Dual-Model workflow (Pass 1 on Orchestrator inside pooled quota, Pass 2 surgical review on Claude Sonnet/Opus).',
      },
    ];

    var playbookSection = el('div', { className: 'ai-topics-section' }, [
      el('p', {
        className: 'ai-section-label',
        text: 'Best Practices: Managing Spend Across Orchestrator, Workflows & Swarm',
      }),
      el(
        'div',
        { className: 'ai-topics-grid' },
        playbookCards.map(function (pc) {
          return el('div', { className: 'ai-topic-card' }, [
            el('div', { className: 'ai-topic-top' }, [
              el('span', { className: 'badge ' + pc.badgeCls, text: pc.badge }),
              el('button', {
                type: 'button',
                className: 'ai-sky-pill',
                text: pc.actionLabel,
                onClick: function () {
                  ctx.dispatchPrompt(pc.prompt, pc.title);
                },
              }),
            ]),
            el('h4', { className: 'ai-topic-title', text: pc.title }),
            el('p', { className: 'ai-topic-body', text: pc.body }),
          ]);
        })
      ),
    ]);

    return [
      el('div', { className: 'ai-inbox-wrap' }, [
        headRow,
        planCard,
        kpiGrid,
        el('p', { className: 'ai-section-label', text: 'Personalized Optimization Suggestions' }),
        coachStack,
        twoCol,
        convsCard,
        el('div', { className: 'ai-wave-sep' }, [ctx.makeWaveSvg()]),
        playbookSection,
      ]),
    ];
  }

  window.AGYTokenAndUpdatesUI = {
    wrapPromptForOrchestrator: wrapPromptForOrchestrator,
    buildMasteryOnboardingBar: buildMasteryOnboardingBar,
    resolveAutoDrop: resolveAutoDrop,
    buildWhatsNewBanner: buildWhatsNewBanner,
    buildOverviewSpendMiniStrip: buildOverviewSpendMiniStrip,
    buildUpdatesAndSubscribeSection: buildUpdatesAndSubscribeSection,
    buildTokenEconomicsView: buildTokenEconomicsView,
  };
})();
