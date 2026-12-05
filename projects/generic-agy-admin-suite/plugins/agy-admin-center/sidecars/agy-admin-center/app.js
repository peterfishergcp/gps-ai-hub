// AGY Admin Center Frontend v1.1.1 (Strict Safe DOM Construction, Info Center, Project Switcher & 1-Click Run)
'use strict';

let STATE = null;
let ACTIVE_TAB = 'home';
let ACTIVE_CAT = 'All';
let SEARCH_QUERY = '';
let PROJECT_DRAWER_OPEN = false;
let EDIT_CARD_ID = null;
let DOC_CARD_ID = null;
let DOC_CACHE = {};

const REGIONS = ['us-east4', 'us-central1', 'us-east1', 'us-west1', 'us-south1'];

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
  setTimeout(() => t.classList.remove('show'), 2400);
}

async function copyText(txt, label) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(txt);
      showToast('Copied: ' + label);
      return true;
    }
  } catch {}
  showToast('Clipboard unavailable - copy prompt manually');
  return false;
}

function hasActiveProject() {
  const pid = STATE && STATE.config && STATE.config.projectId;
  return Boolean(pid && !String(pid).startsWith('<'));
}

function interpolatePrompt(rawPrompt) {
  const cfg = (STATE && STATE.config) || {};
  let out = String(rawPrompt || '');
  if (hasActiveProject()) {
    out = out.replace(/<YOUR_PROJECT_ID>/g, cfg.projectId);
  }
  if (cfg.region && !String(cfg.region).startsWith('<')) {
    out = out.replace(/<YOUR_REGION>/g, cfg.region);
  }
  return out;
}

async function dispatchPrompt(promptText, title) {
  const finalPrompt = interpolatePrompt(promptText);
  try {
    if (window.sidecar && window.sidecar.agent) {
      if (window.sidecar.conversationId) {
        await window.sidecar.agent.sendMessage(finalPrompt);
        showToast('Sent to active conversation: ' + (title || 'Playbook'));
      } else {
        const created = await window.sidecar.agent.startConversation(finalPrompt, title || 'AGY Admin Center');
        if (created && created.conversationId && window.sidecar.ui && window.sidecar.ui.toggleConversation) {
          window.sidecar.ui.toggleConversation(created.conversationId);
        }
        showToast('Launched 1-click run: ' + (title || 'Playbook'));
      }
      return;
    }
    await copyText(finalPrompt, (title || 'Prompt') + ' (copied - paste into chat)');
  } catch (err) {
    showToast('Error launching prompt: ' + (err && err.message ? err.message : String(err)));
  }
}

async function setActiveProject(projectId, region) {
  const pid = String(projectId || '').trim();
  if (!pid) {
    showToast('Enter a GCP Project ID first');
    return;
  }
  try {
    const res = await fetch('/api/project/set', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: pid, region: region || (STATE.config && STATE.config.region) || 'us-east4' })
    });
    const out = await res.json();
    if (!out.ok) {
      showToast(out.error || 'Invalid Project ID');
      return;
    }
    STATE.config = out.config;
    PROJECT_DRAWER_OPEN = false;
    showToast('Active project set to ' + out.config.projectId);
    render();
  } catch {
    STATE.config = {
      ...(STATE.config || {}),
      projectId: pid,
      region: region || 'us-east4',
      runtimeSa: 'agyapp-runtime@' + pid + '.iam.gserviceaccount.com'
    };
    PROJECT_DRAWER_OPEN = false;
    showToast('Active project set to ' + pid);
    render();
  }
}

async function loadState() {
  try {
    const res = await fetch('/api/state');
    STATE = await res.json();
  } catch {
    STATE = { ok: false, config: {}, gcloud: { configs: [] }, tasks: [], announcements: { announcements: [] }, playbooks: [], roles: [], auditTail: [] };
  }
  render();
}

function makeWaveSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 1200 24');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '16');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M0,16 Q150,0 300,12 T600,12 T900,12 T1200,12 L1200,24 L0,24 Z');
  path.setAttribute('fill', 'currentColor');
  svg.appendChild(path);
  return el('div', { className: 'ai-wave-sep', 'aria-hidden': 'true' }, [svg]);
}

function renderProjectHeader() {
  const pill = document.getElementById('btn-project-pill');
  const label = document.getElementById('project-pill-label');
  const drawer = document.getElementById('project-drawer');
  if (!pill || !label || !drawer || !STATE) return;

  const cfg = STATE.config || {};
  if (hasActiveProject()) {
    pill.classList.remove('unset');
    label.textContent = cfg.projectId + ' (' + (cfg.region || 'us-east4') + ')';
  } else {
    pill.classList.add('unset');
    label.textContent = 'Set Project ID';
  }

  drawer.classList.toggle('hidden', !PROJECT_DRAWER_OPEN);
  if (!PROJECT_DRAWER_OPEN) return;

  drawer.replaceChildren();
  const inp = el('input', {
    type: 'text',
    placeholder: 'e.g. agy-admin-prod-01',
    value: hasActiveProject() ? cfg.projectId : ''
  });
  const regSel = el('select', null, REGIONS.map((r) => {
    const opt = el('option', { value: r, text: r });
    if ((cfg.region || 'us-east4') === r) opt.selected = true;
    return opt;
  }));
  const btnSave = el('button', {
    type: 'button',
    className: 'ai-sky-pill',
    text: 'Set Active Project',
    onClick: () => setActiveProject(inp.value, regSel.value)
  });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') setActiveProject(inp.value, regSel.value);
  });
  const btnClose = el('button', {
    type: 'button',
    className: 'link-btn',
    text: 'Close',
    onClick: () => { PROJECT_DRAWER_OPEN = false; renderProjectHeader(); }
  });

  drawer.appendChild(el('div', { className: 'card-header', style: 'margin-bottom:0;' }, [
    el('strong', { text: 'Active GCP Project Switcher (Auto-Injected Into All 1-Click Playbooks & Handoff)' }),
    btnClose
  ]));
  drawer.appendChild(el('div', { className: 'project-drawer-row' }, [inp, regSel, btnSave]));

  // 1-click chips from local gcloud configs + recent projects
  const gcloudConfigs = (STATE.gcloud && STATE.gcloud.configs) || [];
  const recents = (cfg.recentProjects || []).filter((p) => !gcloudConfigs.some((g) => g.project === p));
  if (gcloudConfigs.length || recents.length) {
    const chipWrap = el('div', { className: 'skills-chip-row', style: 'margin-bottom:0;' });
    gcloudConfigs.forEach((g) => {
      chipWrap.appendChild(el('button', {
        type: 'button',
        className: 'skill-chip' + (cfg.projectId === g.project ? ' active' : ''),
        text: 'gcloud (' + g.name + '): ' + g.project,
        onClick: () => setActiveProject(g.project, g.region)
      }));
    });
    recents.forEach((pid) => {
      chipWrap.appendChild(el('button', {
        type: 'button',
        className: 'skill-chip' + (cfg.projectId === pid ? ' active' : ''),
        text: 'Recent: ' + pid,
        onClick: () => setActiveProject(pid, cfg.region)
      }));
    });
    drawer.appendChild(chipWrap);
  }
}

function renderHome(root) {
  const cfg = STATE.config || {};
  const tasks = STATE.tasks || [];
  const openTasks = tasks.filter((t) => !t.done);
  const doneCount = tasks.length - openTasks.length;
  const pct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;
  const anns = (STATE.announcements && STATE.announcements.announcements) || [];

  const hero = el('h1', { className: 'skills-hero-title' }, [
    hasActiveProject() ? 'Admin Info Center for ' : 'Welcome to ',
    el('span', { className: 'ai-blue-count', text: hasActiveProject() ? cfg.projectId : 'AGY Admin Center' }),
    ' - ',
    el('span', { className: 'ai-blue-count', text: openTasks.length + (openTasks.length === 1 ? ' action' : ' actions') }),
    ' open.'
  ]);
  root.appendChild(hero);

  // Ask Admin Assistant bar (1-click launch)
  const askInp = el('input', {
    type: 'text',
    placeholder: hasActiveProject()
      ? 'Ask anything about ' + cfg.projectId + ' (IAM, WIF, Cloud Run, model retirement, SharePoint)...'
      : 'Ask an admin question or paste a task to run with dry-run guardrails...'
  });
  const runAsk = () => {
    const q = askInp.value.trim();
    if (!q) return showToast('Type an admin question or command first');
    const prefix = hasActiveProject() ? '[Target GCP Project: ' + cfg.projectId + ' | Region: ' + (cfg.region || 'us-east4') + '] ' : '';
    dispatchPrompt(prefix + q, 'AGY Admin Center Ask');
    askInp.value = '';
  };
  askInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') runAsk(); });
  root.appendChild(el('div', { className: 'ai-search-bar' }, [
    el('span', { className: 'muted', text: '\u2315' }),
    askInp,
    el('button', { type: 'button', className: 'ai-sky-pill', text: 'Ask \u2192', onClick: runAsk })
  ]));

  // Quick-set banner if Project ID is not yet set
  if (!hasActiveProject()) {
    root.appendChild(el('div', { className: 'card-white', style: 'border-color:rgba(245,158,11,0.5);background:var(--tv-amber-bg);' }, [
      el('div', { className: 'card-header', style: 'margin-bottom:4px;' }, [
        el('strong', { text: 'Step 1: Set Your Active GCP Project ID' }),
        el('button', {
          type: 'button',
          className: 'ai-sky-pill',
          text: 'Set Project ID Now',
          onClick: () => { PROJECT_DRAWER_OPEN = true; renderProjectHeader(); }
        })
      ]),
      el('div', { className: 'muted', text: 'Set it once in the topbar switcher (or click a detected gcloud config) and every 1-click playbook, audit query, and Antigravity Templates handoff auto-fills automatically.' })
    ]));
  }

  // How Things Are Going (4 Status KPIs)
  const kpiGrid = el('div', { className: 'kpi-grid' }, [
    el('div', { className: 'kpi-card', style: 'cursor:pointer;', onClick: () => { PROJECT_DRAWER_OPEN = !PROJECT_DRAWER_OPEN; renderProjectHeader(); } }, [
      el('div', { className: 'kpi-label', text: 'Active Project (Click to Switch)' }),
      el('div', { className: 'kpi-val', text: hasActiveProject() ? cfg.projectId : 'Not Set' }),
      el('div', { className: 'kpi-note', text: 'Region: ' + (cfg.region || 'us-east4') + (cfg.autoDetected ? ' · Auto-detected from gcloud' : '') })
    ]),
    el('div', { className: 'kpi-card' }, [
      el('div', { className: 'kpi-label', text: 'Admin Readiness Checklist' }),
      el('div', { className: 'kpi-val', text: doneCount + ' / ' + tasks.length + ' Done (' + pct + '%)' }),
      el('div', { className: 'progress-bar' }, [el('div', { className: 'progress-fill', style: 'width:' + pct + '%;' })])
    ]),
    el('div', { className: 'kpi-card' }, [
      el('div', { className: 'kpi-label', text: 'Security Posture Baseline' }),
      el('div', { className: 'kpi-val', text: 'IAP + 0 Owner' }),
      el('div', { className: 'kpi-note', text: '15 least-privilege roles · Dry-run first' })
    ]),
    el('div', { className: 'kpi-card' }, [
      el('div', { className: 'kpi-label', text: 'Admin Suite & Advisories' }),
      el('div', { className: 'kpi-val', text: 'v' + ((STATE.suite && STATE.suite.version) || '1.1.1') }),
      el('div', { className: 'kpi-note', text: (STATE.playbooks || []).length + ' playbooks · ' + anns.length + ' announcements' })
    ])
  ]);
  root.appendChild(kpiGrid);

  // What Needs to Get Done (Action Queue Stack)
  const addInp = el('input', {
    type: 'text',
    placeholder: '+ Add an admin task or reminder...',
    style: 'padding:5px 11px;border-radius:999px;border:1px solid var(--tv-border);background:var(--tv-card);color:var(--tv-fg);font-size:12px;width:230px;'
  });
  const addTaskFn = async () => {
    const title = addInp.value.trim();
    if (!title) return;
    try {
      const res = await fetch('/api/tasks/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, prio: 'P1' })
      });
      const out = await res.json();
      if (out.ok) STATE.tasks = out.tasks;
    } catch {
      STATE.tasks.unshift({ id: 't-' + Date.now(), prio: 'P1', title, desc: 'Custom admin task.', done: false });
    }
    addInp.value = '';
    showToast('Added admin task');
    render();
  };
  addInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTaskFn(); });

  root.appendChild(el('div', { className: 'ai-section-head' }, [
    el('h2', { className: 'ai-section-label', text: 'What Needs to Get Done (' + openTasks.length + ' open)' }),
    el('div', { className: 'topbar-actions' }, [
      addInp,
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: '+ Add', onClick: addTaskFn })
    ])
  ]));

  const stack = el('div', { className: 'ai-todos-stack' }, tasks.map((t) => {
    const checkBtn = el('button', {
      type: 'button',
      className: 'ai-circle-btn' + (t.done ? ' done' : ''),
      text: t.done ? '\u2713' : '',
      title: t.done ? 'Mark open' : 'Mark complete',
      onClick: async () => {
        try {
          const res = await fetch('/api/tasks/toggle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: t.id })
          });
          const out = await res.json();
          if (out.ok) STATE.tasks = out.tasks;
        } catch {
          t.done = !t.done;
        }
        render();
      }
    });
    const rightBtns = [
      el('span', { className: t.prio === 'P0' ? 'badge badge-amber' : 'badge badge-blue', text: t.prio || 'P1' })
    ];
    if (t.prompt) {
      rightBtns.push(el('button', {
        type: 'button',
        className: 'ai-sky-pill',
        text: (t.actionLabel || 'Run \u2192').replace('->', '\u2192'),
        onClick: () => dispatchPrompt(t.prompt, t.title)
      }));
    } else if (t.tabTarget) {
      rightBtns.push(el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        text: t.actionLabel || 'Open',
        onClick: () => { ACTIVE_TAB = t.tabTarget; render(); }
      }));
    }
    return el('div', { className: 'ai-todo-row' }, [
      checkBtn,
      el('div', { className: 'ai-todo-main' }, [
        el('div', { className: 'ai-todo-title' + (t.done ? ' done' : ''), text: t.title }),
        el('div', { className: 'ai-todo-desc', text: t.desc || '' })
      ]),
      el('div', { className: 'ai-todo-actions' }, rightBtns)
    ]);
  }));
  root.appendChild(stack);

  // Announcements & Governance Advisories below wave separator
  root.appendChild(makeWaveSvg());
  const btnSyncAnn = el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    text: 'Check Announcements',
    onClick: async () => {
      try {
        const res = await fetch('/api/announcements/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const out = await res.json();
        if (out.announcements) STATE.announcements = out.announcements;
        showToast(out.synced ? 'Announcements synced from GitHub' : 'Using latest cached announcements');
        render();
      } catch {
        showToast('Showing bundled announcements');
      }
    }
  });

  const annGrid = el('div', { className: 'ann-grid' }, anns.map((a) => {
    const badgeCls = a.badge === 'ACTION' || a.badge === 'GUARDRAIL' ? 'badge badge-amber' : a.badge === 'NEW' ? 'badge badge-green' : 'badge badge-blue';
    return el('div', { className: 'ann-card' }, [
      el('div', null, [
        el('div', { className: 'seed-card-top', style: 'margin-bottom:6px;' }, [
          el('span', { className: badgeCls, text: (a.badge || a.kind || 'INFO') }),
          el('span', { className: 'muted', text: a.date || '' })
        ]),
        el('div', { className: 'seed-card-title', text: a.title }),
        el('p', { className: 'seed-card-sub', text: a.body })
      ]),
      a.actionPrompt ? el('div', { style: 'margin-top:4px;' }, [
        el('button', {
          type: 'button',
          className: 'ai-sky-pill',
          text: (a.actionLabel || 'Run \u2192').replace('->', '\u2192'),
          onClick: () => dispatchPrompt(a.actionPrompt, a.title)
        })
      ]) : null
    ]);
  }));

  const auditCard = el('div', { className: 'card-white', style: 'margin-bottom:0;' }, [
    el('div', { className: 'card-header' }, [
      el('h3', { className: 'card-title', text: 'Recent Change-Control Ledger (admin_audit_log.md)' }),
      el('span', { className: 'badge badge-green', text: 'Zero-Telemetry Local Log' })
    ]),
    el('div', { className: 'code-box', text: (STATE.auditTail || []).join('\n') })
  ]);

  root.appendChild(el('div', { className: 'ai-topics-section' }, [
    el('div', { className: 'card-header', style: 'margin-bottom:0;' }, [
      el('h3', { className: 'card-title', text: 'Admin Announcements & Advisories' }),
      btnSyncAnn
    ]),
    annGrid,
    auditCard
  ]));
}

function riskBadgeClass(risk) {
  if (String(risk).includes('Confirm')) return 'badge badge-amber';
  if (String(risk).includes('Sync')) return 'badge badge-blue';
  return 'badge badge-green';
}

function buildEditDrawer(pb) {
  const ta = el('textarea', { className: 'seed-edit-textarea' });
  ta.value = pb.prompt;
  const btnSaveRun = el('button', {
    type: 'button',
    className: 'ai-sky-pill',
    text: 'Save & Run \u2192',
    onClick: async () => {
      const txt = ta.value.trim();
      if (!txt) return showToast('Prompt cannot be empty');
      try {
        await fetch('/api/prompts/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: pb.id, prompt: txt })
        });
        pb.prompt = txt;
        pb.customized = true;
        EDIT_CARD_ID = null;
        render();
        await dispatchPrompt(txt, '/' + pb.id);
      } catch {
        await dispatchPrompt(txt, '/' + pb.id);
      }
    }
  });
  const btnSave = el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    text: 'Save',
    onClick: async () => {
      const txt = ta.value.trim();
      if (!txt) return showToast('Prompt cannot be empty');
      try {
        await fetch('/api/prompts/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: pb.id, prompt: txt })
        });
        pb.prompt = txt;
        pb.customized = true;
        EDIT_CARD_ID = null;
        showToast('Saved custom prompt for /' + pb.id);
        render();
      } catch {
        showToast('Could not save prompt');
      }
    }
  });
  const btnReset = el('button', {
    type: 'button',
    className: 'link-btn',
    text: 'Reset Default',
    onClick: async () => {
      try {
        await fetch('/api/prompts/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: pb.id, reset: true })
        });
      } catch {}
      pb.prompt = pb.defaultPrompt || pb.prompt;
      pb.customized = false;
      EDIT_CARD_ID = null;
      showToast('Restored default prompt');
      render();
    }
  });
  const btnCancel = el('button', {
    type: 'button',
    className: 'link-btn',
    text: 'Close',
    onClick: () => { EDIT_CARD_ID = null; render(); }
  });
  return el('div', { className: 'fork-drawer' }, [
    el('div', { className: 'prompt-box-label', text: 'Customize prompt (saved locally across updates):' }),
    ta,
    el('div', { className: 'seed-card-actions' }, [
      el('div', { className: 'topbar-actions' }, [btnReset, btnCancel]),
      el('div', { className: 'topbar-actions' }, [btnSave, btnSaveRun])
    ])
  ]);
}

function buildDocDrawer(pb) {
  const content = DOC_CACHE[pb.id] || 'Loading SKILL.md...';
  return el('div', { className: 'fork-drawer' }, [
    el('div', { className: 'prompt-box-head' }, [
      el('span', { className: 'prompt-box-label', text: 'skills/' + pb.id + '/SKILL.md (Read-Only)' }),
      el('button', {
        type: 'button',
        className: 'link-btn',
        text: 'Close',
        onClick: () => { DOC_CARD_ID = null; render(); }
      })
    ]),
    el('div', { className: 'code-box', text: content })
  ]);
}

function renderPlaybooks(root) {
  const pbs = STATE.playbooks || [];
  const customCount = pbs.filter((p) => p.customized).length;

  const hero = el('h1', { className: 'skills-hero-title' }, [
    'Explore ',
    el('span', { className: 'ai-blue-count', text: pbs.length + ' admin playbooks' }),
    ' ready to run',
    customCount > 0 ? ' (' + customCount + ' customized).' : '.'
  ]);
  root.appendChild(hero);

  const searchInp = el('input', {
    type: 'text',
    placeholder: 'Search admin playbooks by name, /command, or prompt...',
    value: SEARCH_QUERY
  });
  searchInp.addEventListener('input', (e) => {
    SEARCH_QUERY = e.target.value || '';
    renderPlaybookResults();
  });
  root.appendChild(el('div', { className: 'ai-search-bar' }, [
    el('span', { className: 'muted', text: '\u2315' }),
    searchInp
  ]));

  const catCounts = new Map();
  pbs.forEach((p) => catCounts.set(p.category, (catCounts.get(p.category) || 0) + 1));
  const cats = ['All', ...Array.from(catCounts.keys())];
  const chipRow = el('div', { className: 'skills-chip-row' }, cats.map((c) => {
    const count = c === 'All' ? pbs.length : (catCounts.get(c) || 0);
    return el('button', {
      type: 'button',
      className: 'skill-chip' + (ACTIVE_CAT === c ? ' active' : ''),
      text: c + ' (' + count + ')',
      onClick: () => { ACTIVE_CAT = c; render(); }
    });
  }));
  root.appendChild(chipRow);

  root.appendChild(makeWaveSvg());
  const resultsWrap = el('div', { className: 'ai-topics-section', id: 'playbook-results' });
  root.appendChild(resultsWrap);

  function renderPlaybookResults() {
    resultsWrap.replaceChildren();
    const q = SEARCH_QUERY.trim().toLowerCase();
    const filtered = pbs.filter((p) => {
      if (ACTIVE_CAT !== 'All' && p.category !== ACTIVE_CAT) return false;
      if (!q) return true;
      return (
        p.id.toLowerCase().includes(q) ||
        (p.title || '').toLowerCase().includes(q) ||
        (p.summary || '').toLowerCase().includes(q) ||
        (p.prompt || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });

    if (!filtered.length) {
      resultsWrap.appendChild(el('div', { className: 'card-white', text: 'No admin playbooks match "' + SEARCH_QUERY + '".' }));
      return;
    }

    const groups = new Map();
    filtered.forEach((p) => {
      if (!groups.has(p.category)) groups.set(p.category, []);
      groups.get(p.category).push(p);
    });

    for (const [catName, list] of groups.entries()) {
      const grid = el('div', { className: 'skills-seed-grid' }, list.map((pb) => {
        const topRow = el('div', { className: 'seed-card-top' }, [
          el('div', null, [
            el('div', { className: 'seed-card-title', text: pb.title || pb.id })
          ]),
          el('div', { className: 'topbar-actions' }, [
            el('span', { className: 'prompt-cmd', text: '/' + pb.id }),
            el('span', { className: riskBadgeClass(pb.risk), text: pb.risk })
          ])
        ]);

        const bodyBlock = el('div', null, [
          topRow,
          el('p', { className: 'seed-card-sub', text: pb.summary })
        ]);

        const promptBox = el('div', { className: 'prompt-box' }, [
          el('div', { className: 'prompt-box-head' }, [
            el('span', { className: 'prompt-box-label', text: 'Prompt' }),
            el('div', { className: 'topbar-actions' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                text: 'Copy',
                onClick: () => copyText(interpolatePrompt(pb.prompt), '/' + pb.id)
              }),
              el('button', {
                type: 'button',
                className: 'ai-sky-pill',
                text: 'Run \u2192',
                onClick: () => dispatchPrompt(pb.prompt, '/' + pb.id)
              })
            ])
          ]),
          el('button', {
            type: 'button',
            className: 'seed-prompt-btn',
            text: interpolatePrompt(pb.prompt),
            title: 'Click to launch this playbook with 1 click',
            onClick: () => dispatchPrompt(pb.prompt, '/' + pb.id)
          })
        ]);

        const actionRow = el('div', { className: 'seed-card-actions' }, [
          el('div', { className: 'topbar-actions' }, [
            el('button', {
              type: 'button',
              className: 'link-btn',
              text: EDIT_CARD_ID === pb.id ? 'Close Editor' : 'Edit Prompt',
              onClick: () => {
                DOC_CARD_ID = null;
                EDIT_CARD_ID = EDIT_CARD_ID === pb.id ? null : pb.id;
                renderPlaybookResults();
              }
            }),
            el('span', { className: 'muted', text: pb.roles })
          ]),
          el('button', {
            type: 'button',
            className: 'link-btn',
            text: DOC_CARD_ID === pb.id ? 'Hide SKILL.md' : 'SKILL.md',
            onClick: async () => {
              EDIT_CARD_ID = null;
              if (DOC_CARD_ID === pb.id) {
                DOC_CARD_ID = null;
                renderPlaybookResults();
                return;
              }
              DOC_CARD_ID = pb.id;
              renderPlaybookResults();
              if (!DOC_CACHE[pb.id]) {
                try {
                  const res = await fetch('/api/skill-doc?id=' + encodeURIComponent(pb.id));
                  const out = await res.json();
                  DOC_CACHE[pb.id] = out && out.content ? out.content : 'Unable to load SKILL.md';
                } catch {
                  DOC_CACHE[pb.id] = 'Preview mode: SKILL.md loads automatically inside Antigravity.';
                }
                renderPlaybookResults();
              }
            }
          })
        ]);

        const drawer = EDIT_CARD_ID === pb.id ? buildEditDrawer(pb) : DOC_CARD_ID === pb.id ? buildDocDrawer(pb) : null;
        return el('div', { className: 'seed-skill-card' + (pb.customized ? ' is-customized' : '') }, [
          bodyBlock,
          promptBox,
          actionRow,
          drawer
        ]);
      }));

      resultsWrap.appendChild(el('div', null, [
        el('div', { className: 'card-header' }, [
          el('h3', { className: 'card-title', text: catName }),
          el('span', { className: 'muted', text: list.length + (list.length === 1 ? ' skill' : ' skills') })
        ]),
        grid
      ]));
    }
  }

  renderPlaybookResults();
}

function renderPermissions(root) {
  const cfg = STATE.config || {};
  root.appendChild(el('div', { className: 'card-white' }, [
    el('div', { className: 'card-header' }, [
      el('h3', { className: 'card-title', text: 'Least-Privilege Security Group & Shared Runtime SA' }),
      el('button', {
        type: 'button',
        className: 'ai-sky-pill',
        text: 'Run Dry-Run Bootstrap \u2192',
        onClick: () => dispatchPrompt('/admin-project-bootstrap Inspect project <YOUR_PROJECT_ID> (region <YOUR_REGION>) read-only and print the dry-run provisioning plan.', '/admin-project-bootstrap')
      })
    ]),
    el('div', { className: 'muted', text: 'Security Group: ' + (cfg.groupEmail || '') + '  |  Runtime SA: ' + (cfg.runtimeSa || '') + '  |  Zero roles/owner or roles/editor' })
  ]));

  const tbody = el('tbody', null, (STATE.roles || []).map((r) =>
    el('tr', null, [
      el('td', { className: 'prompt-cmd', text: r.role }),
      el('td', null, [el('span', { className: r.group.includes('Core') ? 'badge badge-blue' : 'badge badge-green', text: r.group })]),
      el('td', { text: r.scope })
    ])
  ));
  root.appendChild(el('div', { className: 'card-white' }, [
    el('table', null, [
      el('thead', null, [el('tr', null, [el('th', { text: 'IAM Role' }), el('th', { text: 'Bundle' }), el('th', { text: 'Scope & Lifecycle Coverage' })])]),
      tbody
    ])
  ]));
}

function renderDashboards(root) {
  root.appendChild(el('div', { className: 'card-white' }, [
    el('div', { className: 'card-header' }, [
      el('h3', { className: 'card-title', text: 'Project-Wide Adoption, IAM & Model Lifecycle Dashboards' }),
      el('span', { className: 'badge badge-green', text: '100% Serverless HTML' })
    ]),
    el('p', { className: 'seed-card-sub', style: 'margin-bottom:12px;', text: 'Launch with 1 click to build an interactive standalone HTML dashboard from live read-only gcloud/BigQuery snapshots or CSV exports - renders directly in Antigravity with 1-click Chrome/Edge download.' }),
    el('div', { className: 'topbar-actions' }, [
      el('button', {
        type: 'button',
        className: 'ai-sky-pill',
        text: 'Run Adoption Dashboard \u2192',
        onClick: () => dispatchPrompt('/admin-adoption-dashboard Build a project-wide serverless HTML Adoption Funnel, IAM Hygiene & Cloud Run IAP dashboard for project <YOUR_PROJECT_ID>.', '/admin-adoption-dashboard')
      }),
      el('button', {
        type: 'button',
        className: 'ai-sky-pill',
        text: 'Run _AllSpans Model Report \u2192',
        onClick: () => dispatchPrompt('/admin-model-lifecycle Run the read-only _AllSpans SQL check for project <YOUR_PROJECT_ID> to list active agents by Gemini model.', '/admin-model-lifecycle')
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        text: 'Copy Dashboard Prompt',
        onClick: () => copyText(interpolatePrompt('/admin-adoption-dashboard Build a project-wide serverless HTML Adoption Funnel, IAM Hygiene & Cloud Run IAP dashboard for project <YOUR_PROJECT_ID>.'), 'Adoption Dashboard')
      })
    ])
  ]));
}

function renderHandoff(root) {
  const cfg = STATE.config || {};
  const pidDefault = hasActiveProject() ? cfg.projectId : '<YOUR_PROJECT_ID>';
  const fields = [
    { id: 'f-project', label: 'Project ID', val: pidDefault },
    { id: 'f-region', label: 'Region', val: cfg.region || 'us-east4' },
    { id: 'f-domain', label: 'Identity Domain', val: cfg.domain || '<YOUR_DOMAIN>' },
    { id: 'f-group', label: 'Deployers Security Group', val: cfg.groupEmail || 'agy-cloudrun-deployers@<YOUR_DOMAIN>' },
    { id: 'f-sa', label: 'Pre-Bound Runtime SA', val: cfg.runtimeSa || ('agyapp-runtime@' + pidDefault + '.iam.gserviceaccount.com') }
  ];
  const inputs = {};
  const form = el('div', { className: 'form-grid' }, fields.map((f) => {
    const inp = el('input', { id: f.id, value: f.val, type: 'text' });
    inputs[f.id] = inp;
    return el('div', { className: 'field' }, [el('label', { for: f.id, text: f.label }), inp]);
  }));

  const preview = el('div', { className: 'code-box', style: 'margin-top:12px;' });
  function updatePreview() {
    const p = inputs['f-project'].value.trim() || '<YOUR_PROJECT_ID>';
    const r = inputs['f-region'].value.trim() || 'us-east4';
    const d = (inputs['f-domain'].value.trim() || '<YOUR_DOMAIN>').replace(/^@/, '');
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
    className: 'ai-sky-pill',
    text: 'Save Config & Copy Handoff',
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
      renderProjectHeader();
      await copyText(preview.textContent, 'Antigravity Templates Config');
    }
  });

  root.appendChild(el('div', { className: 'card-white' }, [
    el('div', { className: 'card-header' }, [
      el('h3', { className: 'card-title', text: 'End-User Handoff: Antigravity Templates Google Drive Config' }),
      el('span', { className: 'badge badge-blue', text: 'Closed-Loop /deploy-cloudrun' })
    ]),
    el('p', { className: 'seed-card-sub', style: 'margin-bottom:12px;', text: 'Share this config doc into the Google Drive "Antigravity Templates" folder so authorized deployers can run /deploy-cloudrun with zero manual IAM edits.' }),
    form,
    preview,
    el('div', { style: 'margin-top:12px;' }, [btnSave])
  ]));
}

function render() {
  renderProjectHeader();
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-tab') === ACTIVE_TAB);
  });
  const root = document.getElementById('view-root');
  if (!root || !STATE) return;
  root.replaceChildren();
  if (ACTIVE_TAB === 'home') renderHome(root);
  else if (ACTIVE_TAB === 'playbooks') renderPlaybooks(root);
  else if (ACTIVE_TAB === 'permissions') renderPermissions(root);
  else if (ACTIVE_TAB === 'dashboards') renderDashboards(root);
  else if (ACTIVE_TAB === 'handoff') renderHandoff(root);
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    ACTIVE_TAB = btn.getAttribute('data-tab') || 'home';
    render();
  });
});
const pillBtn = document.getElementById('btn-project-pill');
if (pillBtn) pillBtn.addEventListener('click', () => {
  PROJECT_DRAWER_OPEN = !PROJECT_DRAWER_OPEN;
  renderProjectHeader();
});
const refBtn = document.getElementById('btn-refresh');
if (refBtn) refBtn.addEventListener('click', loadState);

loadState();
