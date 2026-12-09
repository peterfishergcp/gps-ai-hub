#!/usr/bin/env node
/**
 * AGY Admin Center — Deterministic Zero-Clipping Adoption, IAM & Model Dashboard Renderer (v1.4.1)
 * Zero npm dependencies, zero unsafe DOM sinks, works offline & opens directly in Chrome/Edge or Antigravity Side Pane.
 * Provenance: Peter Fisher (github.com/peterfishergcp/gps-ai-hub) | PF-AGY-ADMIN
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const dataPath = getArg('--data', '');
const outPath = getArg('--out', path.join(process.cwd(), 'adoption_dashboard.html'));

const DEFAULT_DATA = {
  projectId: '<YOUR_PROJECT_ID>',
  region: 'us-east4',
  generatedAt: new Date().toISOString().slice(0, 10),
  sampleData: true,
  funnel: {
    provisioned: 5660,
    active: 1558,
    mau: 1332
  },
  cohorts: [
    { name: 'Core Operations & Policy', provisioned: 1840, active: 890, mau: 790 },
    { name: 'IT & Cloud Engineering', provisioned: 620, active: 412, mau: 368 },
    { name: 'Field & Constituent Services', provisioned: 3200, active: 256, mau: 174 }
  ],
  posture: {
    primitiveRoles: 0,
    iapProtected: 14,
    totalCloudRun: 14,
    dedicatedRuntimeSa: 14,
    userManagedSaKeys: 0
  },
  models: [
    { model: 'gemini-3.8-flash', calls: 48210, status: 'GA Recommended' },
    { model: 'gemini-3.5-flash-lite', calls: 19430, status: 'GA Recommended' },
    { model: 'gemini-2.5-pro', calls: 4120, status: 'Check Retirement' },
    { model: 'gemini-3.1-pro-preview', calls: 860, status: 'Preview - Migrate to Auto' }
  ],
  watchlist: [
    { item: 'BigQuery maximumBytesBilled Guardrail', target: '<= 10 GB / query', status: 'Enforced' },
    { item: 'Shared Runtime SA (agyapp-runtime)', target: '0 Default Compute SAs', status: 'Compliant' },
    { item: 'Pooled Quota Pacing (Month-to-Date)', target: '< 80% monthly run-rate', status: 'On Track (54%)' }
  ]
};

let data = DEFAULT_DATA;
if (dataPath && fs.existsSync(dataPath)) {
  const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf-8').replace(/^\uFEFF/, ''));
  data = {
    ...DEFAULT_DATA,
    ...parsed,
    sampleData: Boolean(parsed.sampleData),
    funnel: { ...DEFAULT_DATA.funnel, ...(parsed.funnel || {}) },
    posture: { ...DEFAULT_DATA.posture, ...(parsed.posture || {}) }
  };
}

const safeJson = JSON.stringify(data).replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--');

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AGY Admin Center — Project Adoption &amp; Posture Dashboard</title>
  <style>
    :root {
      --bg: #f6f9fd;
      --card: #ffffff;
      --surface: #f0f4fa;
      --fg: #111827;
      --muted: #6b7280;
      --border: #e5e7eb;
      --primary: #111827;
      --primary-fg: #ffffff;
      --blue: #2563eb;
      --navy: #053254;
      --mid-blue: #1d6396;
      --teal: #0f766e;
      --sky-bg: #c2e7ff;
      --sky-fg: #001d35;
      --green-bg: rgba(16, 185, 129, 0.12);
      --green-fg: #047857;
      --amber-bg: rgba(245, 158, 11, 0.15);
      --amber-fg: #b45309;
      --red-bg: rgba(220, 38, 38, 0.12);
      --red-fg: #b91c1c;
    }
    :root[data-theme="dark"] {
      --bg: #131314;
      --card: #1b1c1f;
      --surface: #22252d;
      --fg: #e3e3e3;
      --muted: #9aa0a6;
      --border: #34363a;
      --primary: #a8c7fa;
      --primary-fg: #062e6f;
      --blue: #8ab4f8;
      --navy: #60a5fa;
      --mid-blue: #38bdf8;
      --teal: #34d399;
      --sky-bg: #004a77;
      --sky-fg: #c2e7ff;
      --green-bg: rgba(16, 185, 129, 0.22);
      --green-fg: #a7f3d0;
      --amber-bg: rgba(245, 158, 11, 0.22);
      --amber-fg: #fde68a;
      --red-bg: rgba(239, 68, 68, 0.22);
      --red-fg: #fca5a5;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px;
      background: var(--bg);
      color: var(--fg);
      font-family: "Google Sans", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.48;
      -webkit-font-smoothing: antialiased;
    }
    .wrap { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
    .header {
      display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
      background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 14px 18px;
    }
    .h-title { font-size: 17px; font-weight: 700; margin: 0; letter-spacing: -0.015em; }
    .h-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pill-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--fg);
      border-radius: 999px; padding: 5px 12px; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .pill-btn.sky { background: var(--sky-bg); color: var(--sky-fg); border-color: transparent; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 14px; align-items: start; }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 16px 18px;
      height: auto;
    }
    .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
    .card-title { font-size: 15px; font-weight: 700; margin: 0; color: var(--fg); }
    .kpi-label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; font-weight: 600; }
    .kpi-val { font-size: 24px; font-weight: 700; margin: 4px 0 2px; }
    .kpi-note { font-size: 11.5px; color: var(--muted); }
    .badge {
      display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px;
      font-size: 11px; font-weight: 600; white-space: nowrap;
    }
    .b-blue { background: var(--surface); color: var(--fg); border: 1px solid var(--border); }
    .b-green { background: var(--green-bg); color: var(--green-fg); }
    .b-amber { background: var(--amber-bg); color: var(--amber-fg); }
    .b-red { background: var(--red-bg); color: var(--red-fg); }

    /* Zero-Clipping Horizontal Funnel Rows (Labels & Metrics ALWAYS Outside Proportional Fill) */
    .funnel-list { display: flex; flex-direction: column; gap: 14px; }
    .funnel-stage { display: flex; flex-direction: column; gap: 6px; }
    .funnel-meta {
      display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    }
    .funnel-name { font-size: 13px; font-weight: 600; color: var(--fg); }
    .funnel-nums { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .funnel-count { font-size: 14px; font-weight: 700; color: var(--fg); font-variant-numeric: tabular-nums; }
    .track {
      width: 100%; height: 22px; border-radius: 999px; background: var(--surface);
      overflow: hidden; border: 1px solid var(--border);
    }
    .fill {
      height: 100%; border-radius: 999px; min-width: 8px; transition: width 0.25s ease;
    }
    .fill-prov { background: var(--navy); }
    .fill-act { background: var(--mid-blue); }
    .fill-mau { background: var(--teal); }
    .fill-model { background: var(--blue); }

    .blocker-box {
      margin-top: 14px; padding: 10px 12px; border-radius: 10px;
      background: var(--amber-bg); color: var(--amber-fg); font-size: 12px; font-weight: 500;
    }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 8px 9px; border-bottom: 1px solid var(--border); }
    th { font-size: 11px; color: var(--muted); font-weight: 600; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; }
    .footer {
      display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;
      font-size: 11px; color: var(--muted); padding: 6px 4px; opacity: 0.82;
    }
    @media print {
      .actions { display: none !important; }
      body { padding: 0; background: #ffffff; }
    }
  </style>
</head>
<body>
  <div class="wrap" id="app"></div>
  <script>
    'use strict';
    const DATA = ${safeJson};

    function el(tag, attrs, children) {
      const n = document.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (k === 'className') n.className = v;
          else if (k === 'text') n.textContent = v;
          else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2).toLowerCase(), v);
          else n.setAttribute(k, String(v));
        }
      }
      if (children) {
        for (const c of children) {
          if (typeof c === 'string') n.appendChild(document.createTextNode(c));
          else if (c) n.appendChild(c);
        }
      }
      return n;
    }

    function pct(num, den) {
      if (!den || den <= 0) return 0;
      return Math.round((num / den) * 1000) / 10;
    }

    function fmt(n) {
      return Number(n || 0).toLocaleString('en-US');
    }

    function render() {
      const root = document.getElementById('app');
      root.replaceChildren();

      const f = DATA.funnel || { provisioned: 0, active: 0, mau: 0 };
      const actPct = pct(f.active, f.provisioned);
      const mauProvPct = pct(f.mau, f.provisioned);
      const mauActPct = pct(f.mau, f.active);
      const p = DATA.posture || { primitiveRoles: 0, iapProtected: 0, totalCloudRun: 0, dedicatedRuntimeSa: 0, userManagedSaKeys: 0 };
      const iapPct = pct(p.iapProtected, p.totalCloudRun || 1);

      const btnTheme = el('button', {
        type: 'button', className: 'pill-btn', text: 'Light / Dark',
        onClick: () => {
          const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
          document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
        }
      });
      const btnPrint = el('button', {
        id: 'printViewBtn', type: 'button', className: 'pill-btn', text: 'Print / Save as PDF',
        onClick: () => {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'agy-preview-action', action: 'print' }, '*');
            return;
          }
          window.print();
        }
      });
      const btnDl = el('button', {
        id: 'downloadHtmlBtn', type: 'button', className: 'pill-btn sky', text: 'Open / Download HTML \u2197',
        onClick: () => {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'agy-preview-action', action: 'open-or-save' }, '*');
            return;
          }
          const serialized = new XMLSerializer().serializeToString(document);
          const blob = new Blob([serialized], { type: 'text/html;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'adoption_dashboard_' + (DATA.generatedAt || 'snapshot') + '.html';
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }
      });

      root.appendChild(el('header', { className: 'header' }, [
        el('div', null, [
          el('h1', { className: 'h-title', text: 'AGY Admin Center — Adoption, IAM & Model Dashboard' }),
          el('div', { className: 'h-sub', text: 'Project: ' + DATA.projectId + '  |  Region: ' + DATA.region + '  |  Updated: ' + DATA.generatedAt + (DATA.sampleData ? '  |  Sample Snapshot' : '  |  Live Snapshot') })
        ]),
        el('div', { className: 'actions' }, [btnTheme, btnPrint, btnDl])
      ]));

      root.appendChild(el('section', { className: 'kpi-grid' }, [
        el('div', { className: 'card' }, [
          el('div', { className: 'kpi-label', text: 'Provisioned Seats' }),
          el('div', { className: 'kpi-val', text: fmt(f.provisioned) }),
          el('div', { className: 'kpi-note', text: 'Total licensed baseline' })
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'kpi-label', text: 'Assigned / Active Seats' }),
          el('div', { className: 'kpi-val', text: fmt(f.active) }),
          el('div', { className: 'kpi-note', text: actPct.toFixed(1) + '% of provisioned' })
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'kpi-label', text: 'Monthly Active Users (MAU)' }),
          el('div', { className: 'kpi-val', text: fmt(f.mau) }),
          el('div', { className: 'kpi-note', text: mauProvPct.toFixed(1) + '% Prov. · ' + mauActPct.toFixed(1) + '% of Active' })
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'kpi-label', text: 'IAM & IAP Hygiene' }),
          el('div', { className: 'kpi-val', text: p.primitiveRoles === 0 && p.userManagedSaKeys === 0 ? 'Compliant' : 'Action Needed' }),
          el('div', { className: 'kpi-note', text: p.primitiveRoles + ' owner/editor · ' + iapPct.toFixed(0) + '% IAP · ' + p.userManagedSaKeys + ' SA keys' })
        ])
      ]));

      const stages = [
        { name: 'Provisioned Seats', count: f.provisioned, barPct: 100, fillCls: 'fill-prov', badge: '100.0% Baseline', badgeCls: 'b-blue' },
        { name: 'Assigned / Active Seats', count: f.active, barPct: actPct, fillCls: 'fill-act', badge: actPct.toFixed(1) + '% of Provisioned', badgeCls: actPct < 20 ? 'b-amber' : 'b-blue' },
        { name: 'Monthly Active Users (MAU)', count: f.mau, barPct: mauProvPct, fillCls: 'fill-mau', badge: mauProvPct.toFixed(1) + '% Prov.  |  ' + mauActPct.toFixed(1) + '% of Active', badgeCls: mauActPct >= 75 ? 'b-green' : 'b-amber' }
      ];

      const funnelCard = el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h2', { className: 'card-title', text: 'Activation Funnel Conversion' }),
          el('span', { className: 'badge b-green', text: 'MAU / Active: ' + mauActPct.toFixed(1) + '%' })
        ]),
        el('div', { className: 'funnel-list' }, stages.map((st) =>
          el('div', { className: 'funnel-stage' }, [
            el('div', { className: 'funnel-meta' }, [
              el('span', { className: 'funnel-name', text: st.name }),
              el('div', { className: 'funnel-nums' }, [
                el('span', { className: 'funnel-count', text: fmt(st.count) }),
                el('span', { className: 'badge ' + st.badgeCls, text: st.badge })
              ])
            ]),
            el('div', { className: 'track' }, [
              el('div', { className: 'fill ' + st.fillCls, style: 'width:' + Math.max(0, Math.min(100, st.barPct)) + '%;' })
            ])
          ])
        ))
      ]);

      const blockers = (DATA.cohorts || []).filter((c) => c.provisioned > 1000 && pct(c.active, c.provisioned) < 10);
      if (blockers.length) {
        funnelCard.appendChild(el('div', {
          className: 'blocker-box',
          text: 'Activation Blocker Detected (>1,000 seats & <10% active): ' + blockers.map((b) => b.name + ' (' + pct(b.active, b.provisioned).toFixed(1) + '% of ' + fmt(b.provisioned) + ')').join('; ')
        }));
      }

      const maxCalls = Math.max(1, ...(DATA.models || []).map((m) => m.calls || 0));
      const modelCard = el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h2', { className: 'card-title', text: 'Model Utilization (_AllSpans)' }),
          el('span', { className: 'badge b-blue', text: (DATA.models || []).length + ' Active Models' })
        ]),
        el('div', { className: 'funnel-list' }, (DATA.models || []).map((m) =>
          el('div', { className: 'funnel-stage' }, [
            el('div', { className: 'funnel-meta' }, [
              el('span', { className: 'mono', text: m.model }),
              el('div', { className: 'funnel-nums' }, [
                el('span', { className: 'funnel-count', text: fmt(m.calls) + ' calls' }),
                el('span', { className: 'badge ' + (String(m.status).includes('GA') ? 'b-green' : 'b-amber'), text: m.status })
              ])
            ]),
            el('div', { className: 'track', style: 'height:14px;' }, [
              el('div', { className: 'fill fill-model', style: 'width:' + pct(m.calls, maxCalls) + '%;' })
            ])
          ])
        ))
      ]);

      root.appendChild(el('section', { className: 'grid-2' }, [funnelCard, modelCard]));

      const cohortCard = el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h2', { className: 'card-title', text: 'Cohort Activation & Spend Watchlist' }),
          el('span', { className: 'badge b-blue', text: 'Read-Only Snapshot' })
        ]),
        el('table', null, [
          el('thead', null, [el('tr', null, [el('th', { text: 'Agency / Cohort' }), el('th', { text: 'Provisioned' }), el('th', { text: 'Active (%)' }), el('th', { text: 'MAU (Stickiness)' }), el('th', { text: 'Status' })])]),
          el('tbody', null, (DATA.cohorts || []).map((c) => {
            const ap = pct(c.active, c.provisioned);
            const sp = pct(c.mau, c.active);
            const isBlk = c.provisioned > 1000 && ap < 10;
            return el('tr', null, [
              el('td', { text: c.name }),
              el('td', { text: fmt(c.provisioned) }),
              el('td', { text: fmt(c.active) + ' (' + ap.toFixed(1) + '%)' }),
              el('td', { text: fmt(c.mau) + ' (' + sp.toFixed(1) + '%)' }),
              el('td', null, [el('span', { className: 'badge ' + (isBlk ? 'b-amber' : 'b-green'), text: isBlk ? 'Activation Blocker' : 'Healthy' })])
            ]);
          }))
        ])
      ]);
      root.appendChild(cohortCard);

      root.appendChild(el('footer', { className: 'footer' }, [
        el('span', { text: 'Created by Peter Fisher · github.com/peterfishergcp/gps-ai-hub' }),
        el('span', { text: 'PF-AGY-ADMIN · v1.4.1' })
      ]));
    }

    render();
  <\/script>
</body>
</html>
`;

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, html, 'utf-8');
console.log(`Rendered zero-clipping dashboard -> ${outPath} (${Buffer.byteLength(html, 'utf-8')} bytes)`);
