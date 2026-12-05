// AGY Admin Center Frontend (Strict Safe DOM Construction)
'use strict';

let STATE = null;
let ACTIVE_TAB = 'health';
let ACTIVE_CAT = 'All';

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, String(v));
    }
  }
  if (children) {
    for (const c of children) {
      if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else if (c) node.appendChild(c);
    }
  }
  return node;
}

function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}

function copyText(txt, label) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(() => showToast('Copied: ' + label)).catch(() => showToast('Copy prompt manually'));
  } else {
    showToast('Clipboard unavailable');
  }
}

async function loadState() {
  try {
    const res = await fetch('/api/state');
    STATE = await res.json();
  } catch {
    STATE = { ok: false, config: {}, playbooks: [], roles: [], auditTail: [] };
  }
  render();
}

function renderHealth(root) {
  const cfg = STATE.config || {};
  const kpis = [
    { label: 'Target Project', val: cfg.projectId || '<YOUR_PROJECT_ID>', note: 'Region: ' + (cfg.region || 'us-east4') },
    { label: 'Playbooks Ready', val: String((STATE.playbooks || []).length), note: '6 governance categories' },
    { label: 'Least-Privilege Roles', val: String((STATE.roles || []).length), note: '0 owner / 0 editor' },
    { label: 'Access Guardrail', val: 'IAP Only', note: 'Dry-run + Confirm enforced' }
  ];
  const grid = el('div', { className: 'kpi-grid' }, kpis.map((k) =>
    el('div', { className: 'card' }, [
      el('div', { className: 'kpi-label', text: k.label }),
      el('div', { className: 'kpi-val', text: k.val }),
      el('div', { className: 'kpi-note', text: k.note })
    ])
  ));
  root.appendChild(grid);

  const auditCard = el('div', { className: 'card' }, [
    el('div', { className: 'pb-head' }, [
      el('strong', { text: 'Local Change-Control Ledger (admin_audit_log.md)' }),
      el('span', { className: 'badge badge-ok', text: 'Zero-Telemetry Local Log' })
    ]),
    el('div', { className: 'code-box', text: (STATE.auditTail || []).join('\n') })
  ]);
  root.appendChild(auditCard);
}

function renderPlaybooks(root) {
  const pbs = STATE.playbooks || [];
  const cats = ['All', ...Array.from(new Set(pbs.map((p) => p.category)))];
  const pillRow = el('div', { className: 'pill-row' }, cats.map((c) =>
    el('button', {
      type: 'button',
      className: 'pill' + (ACTIVE_CAT === c ? ' active' : ''),
      text: c,
      onClick: () => { ACTIVE_CAT = c; render(); }
    })
  ));
  root.appendChild(pillRow);

  const filtered = ACTIVE_CAT === 'All' ? pbs : pbs.filter((p) => p.category === ACTIVE_CAT);
  const grid = el('div', { className: 'pb-grid' }, filtered.map((pb) =>
    el('div', { className: 'card' }, [
      el('div', { className: 'pb-head' }, [
        el('strong', { text: '/' + pb.id }),
        el('span', { className: 'badge ' + (pb.risk.includes('Confirm') ? 'badge-warn' : 'badge-ok'), text: pb.risk })
      ]),
      el('div', { className: 'kpi-note', text: pb.category + ' · ' + pb.roles }),
      el('p', { style: 'font-size:12px;margin:8px 0 10px;line-height:1.45;', text: pb.summary }),
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        text: 'Copy Preflight Prompt',
        onClick: () => copyText(pb.prompt, '/' + pb.id)
      })
    ])
  ));
  root.appendChild(grid);
}

function renderPermissions(root) {
  const cfg = STATE.config || {};
  const banner = el('div', { className: 'card' }, [
    el('strong', { text: 'Least-Privilege Security Group & Shared Runtime SA Pattern' }),
    el('div', { className: 'kpi-note', style: 'margin-top:4px;', text: 'Security Group: ' + (cfg.groupEmail || '') + '  |  Runtime SA: ' + (cfg.runtimeSa || '') + '  |  Zero roles/owner or roles/editor' })
  ]);
  root.appendChild(banner);

  const tbody = el('tbody', null, (STATE.roles || []).map((r) =>
    el('tr', null, [
      el('td', { style: 'font-family:monospace;font-size:11.5px;', text: r.role }),
      el('td', { text: r.group }),
      el('td', { text: r.scope })
    ])
  ));
  const tbl = el('table', null, [
    el('thead', null, [el('tr', null, [el('th', { text: 'IAM Role' }), el('th', { text: 'Bundle' }), el('th', { text: 'Scope & Lifecycle Coverage' })])]),
    tbody
  ]);
  root.appendChild(el('div', { className: 'card' }, [tbl]));
}

function renderDashboards(root) {
  const card = el('div', { className: 'card' }, [
    el('div', { className: 'pb-head' }, [
      el('strong', { text: 'Project-Wide Adoption, IAM & Model Lifecycle Dashboards' }),
      el('span', { className: 'badge badge-ok', text: '100% Serverless HTML' })
    ]),
    el('p', { style: 'font-size:12px;line-height:1.5;margin:6px 0 10px;', text: 'Run /admin-adoption-dashboard or /admin-model-lifecycle in chat to build an interactive standalone HTML dashboard from live read-only gcloud/BigQuery snapshots or CSV exports.' }),
    el('div', { className: 'pill-row' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        text: 'Copy Adoption Dashboard Prompt',
        onClick: () => copyText('/admin-adoption-dashboard Build a project-wide Adoption Funnel, IAM Hygiene & Cloud Run IAP dashboard.', 'Adoption Dashboard')
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        text: 'Copy _AllSpans Model Query Prompt',
        onClick: () => copyText('/admin-model-lifecycle Run the read-only _AllSpans SQL check to list active agents by Gemini model.', 'Model Lifecycle')
      })
    ])
  ]);
  root.appendChild(card);
}

function renderHandoff(root) {
  const cfg = STATE.config || {};
  const fields = [
    { id: 'f-project', label: 'Project ID', val: cfg.projectId || '<YOUR_PROJECT_ID>' },
    { id: 'f-region', label: 'Region', val: cfg.region || 'us-east4' },
    { id: 'f-domain', label: 'Identity Domain', val: cfg.domain || '<YOUR_DOMAIN>' },
    { id: 'f-group', label: 'Deployers Security Group', val: cfg.groupEmail || 'agy-cloudrun-deployers@<YOUR_DOMAIN>' },
    { id: 'f-sa', label: 'Pre-Bound Runtime SA', val: cfg.runtimeSa || 'agyapp-runtime@<YOUR_PROJECT_ID>.iam.gserviceaccount.com' }
  ];
  const inputs = {};
  const form = el('div', { className: 'form-grid' }, fields.map((f) => {
    const inp = el('input', { id: f.id, value: f.val, type: 'text' });
    inputs[f.id] = inp;
    return el('div', { className: 'field' }, [el('label', { for: f.id, text: f.label }), inp]);
  }));

  const preview = el('div', { className: 'code-box', style: 'margin-top:10px;' });
  function updatePreview() {
    const p = inputs['f-project'].value.trim() || '<YOUR_PROJECT_ID>';
    const r = inputs['f-region'].value.trim() || 'us-east4';
    const d = inputs['f-domain'].value.trim() || '<YOUR_DOMAIN>';
    const sa = inputs['f-sa'].value.trim() || ('agyapp-runtime@' + p + '.iam.gserviceaccount.com');
    preview.textContent = [
      '* Project ID: ' + p,
      '* Region: ' + r,
      '* Access Mode: iap',
      '* Authorized Principals / Entra Groups (if internal/IAP): @' + d,
      '* Runtime Service Account: ' + sa,
      '* Create Service Account if Missing?: no'
    ].join('\n');
  }
  Object.values(inputs).forEach((i) => i.addEventListener('input', updatePreview));
  updatePreview();

  const btnSave = el('button', {
    type: 'button',
    className: 'btn btn-primary btn-sm',
    text: 'Save Locally & Copy Antigravity Templates Snippet',
    onClick: async () => {
      const payload = {
        projectId: inputs['f-project'].value,
        region: inputs['f-region'].value,
        domain: inputs['f-domain'].value,
        groupEmail: inputs['f-group'].value,
        runtimeSa: inputs['f-sa'].value,
        accessMode: 'iap'
      };
      try {
        const res = await fetch('/api/handoff/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const out = await res.json();
        if (out.ok) STATE.config = out.config;
      } catch {}
      copyText(preview.textContent, 'Antigravity Templates Config');
    }
  });

  root.appendChild(el('div', { className: 'card' }, [
    el('strong', { text: 'End-User Handoff: Antigravity Templates Google Drive Config' }),
    el('div', { className: 'kpi-note', style: 'margin:4px 0 10px;', text: 'Share this config doc into each deployer\'s Google Drive "Antigravity Templates" folder so /deploy-cloudrun runs with zero manual IAM edits.' }),
    form,
    preview,
    el('div', { style: 'margin-top:10px;' }, [btnSave])
  ]));
}

function render() {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-tab') === ACTIVE_TAB);
  });
  const root = document.getElementById('view-root');
  if (!root || !STATE) return;
  root.replaceChildren();
  if (ACTIVE_TAB === 'health') renderHealth(root);
  else if (ACTIVE_TAB === 'playbooks') renderPlaybooks(root);
  else if (ACTIVE_TAB === 'permissions') renderPermissions(root);
  else if (ACTIVE_TAB === 'dashboards') renderDashboards(root);
  else if (ACTIVE_TAB === 'handoff') renderHandoff(root);
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    ACTIVE_TAB = btn.getAttribute('data-tab') || 'health';
    render();
  });
});
const refBtn = document.getElementById('btn-refresh');
if (refBtn) refBtn.addEventListener('click', loadState);

loadState();
