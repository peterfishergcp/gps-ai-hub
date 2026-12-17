// AGY Admin Center Frontend v1.6.3 (Spend-Cap v2, ratev2 Weekly Pooled WTU Clock, Corp CA Trust, HTTPS_PROXY & Live Diagnostics)
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PLAYBOOK_LAYOUT_KEY = 'agy-admin-playbooks-layout';
  let STATE = null;
  let ACTIVE_TAB = 'admin';
  let ACTIVE_DASH_SUBTAB = 'adoption';
  let ACTIVE_CAT = 'All';
  let ACTIVE_ROLE_TIER = 'strict';
  let SEARCH_QUERY = '';
  let USER_FILTER = '';
  let USER_STATE_FILTER = 'all';
  let TIME_RANGE = '7d';
  let SELECTED_DROP_DAY = 'MON';
  let PLAYBOOK_LAYOUT = 'grid';
  try {
    const savedLayout = window.localStorage.getItem(PLAYBOOK_LAYOUT_KEY);
    if (savedLayout === 'list' || savedLayout === 'grid') PLAYBOOK_LAYOUT = savedLayout;
  } catch {}
  let PROJECT_DRAWER_OPEN = false;
  let EDIT_CARD_ID = null;
  let VIEW_DOC_ID = null;
  let VIEW_DOC_CONTENT = '';
  let CONFIRM_PLAYBOOK_ID = null;
  let LAYER3_OPEN = false;
  let IMPORT_OPEN = false;
  let LIVE_LOADING = false;
  let LIVE_WINDOW_DAYS = 30;
  let LIVE_ERROR = '';

  // Interactive Tokenomics estimator state (initialized from active project snapshot)
  let SIM = { seats: 1558, activePct: 28, pupm: 30, cloudFloor: 3500, softCap: 35 };

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = String(v);
        else if (k === 'style' && typeof v === 'string') node.setAttribute('style', v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'value') node.value = String(v);
        else if (k === 'checked') node.checked = Boolean(v);
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) {
        if (c === undefined || c === null || c === false) continue;
        if (typeof c === 'string' || typeof c === 'number') node.appendChild(document.createTextNode(String(c)));
        else node.appendChild(c);
      }
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) {
        if (c) node.appendChild(c);
      }
    }
    return node;
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function fmtUsd(n) {
    return '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function fmtUsdExact(n) {
    const val = Number(n || 0);
    if (val === 0) return '$0.00';
    if (Math.abs(val) < 100) return '$' + val.toFixed(2);
    return '$' + val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtCompactTokens(n) {
    const val = Number(n || 0);
    if (val >= 1e9) return (val / 1e9).toFixed(2) + 'B';
    if (val >= 1e6) return (val / 1e6).toFixed(2) + 'M';
    if (val >= 1e3) return (val / 1e3).toFixed(1) + 'K';
    return String(Math.round(val));
  }

  function pct(part, total) {
    return total > 0 ? Math.max(0, Math.min(100, (part / total) * 100)) : 0;
  }

  function fmtCountdownMs(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return 'now';
    const totalMin = Math.floor(n / 60000);
    const days = Math.floor(totalMin / 1440);
    const hrs = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days > 0) return days + 'd ' + hrs + 'h';
    if (hrs > 0) return hrs + 'h ' + mins + 'm';
    return Math.max(1, mins) + 'm';
  }

  function fmtPtTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      }).format(d);
    } catch {
      return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    }
  }

  function buildPooledQuotaPanel(pooledQuota, elementId) {
    if (!pooledQuota || (!pooledQuota.available && pooledQuota.status !== 'live')) return null;
    const tiers = Array.isArray(pooledQuota.tiers) ? pooledQuota.tiers : [];
    if (tiers.length === 0) return null;

    const tierRows = tiers.map((t) => {
      const uPct = Math.max(0, Math.min(100, Number(t.utilizationPct) || 0));
      const barColor = uPct >= 85 ? '#C1452C' : uPct >= 60 ? '#D5A245' : '#1E7E4A';
      const pctCls = uPct >= 85 ? 'badge-red' : uPct >= 60 ? 'badge-amber' : 'badge-green';
      const resetText =
        t.windowState === 'active' && t.windowResetAt
          ? 'Floating 7d window resets in ' +
            fmtCountdownMs(t.msUntilReset) +
            ' (' +
            fmtPtTimestamp(t.windowResetAt) +
            ') \u00B7 Started ' +
            fmtPtTimestamp(t.windowStartAt)
          : 'Window idle (0 active WTU in current 7d window; floating reset clock starts on first call)';
      return el('div', { style: 'margin-bottom:12px;' }, [
        el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;' }, [
          el('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' }, [
            el('strong', { style: 'font-size:12.5px;', text: t.tierLabel || t.tierId }),
            el('span', { className: 'badge badge-blue', text: (t.location || 'global') + ' \u00B7 ' + (t.windowSize || '7d') }),
          ]),
          el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
            el('span', {
              className: 'mono',
              style: 'font-size:12px;color:var(--text-muted);',
              title: fmtNum(t.netUsage || 0) + ' / ' + fmtNum(t.limit || 0) + ' WTU',
              text: fmtCompactTokens(t.netUsage || 0) + ' / ' + fmtCompactTokens(t.limit || 0) + ' WTU',
            }),
            el('span', { className: 'badge ' + pctCls, text: uPct.toFixed(uPct >= 10 ? 1 : 2) + '% used' }),
          ]),
        ]),
        el('div', { className: 'bar-track', style: 'height:8px;margin-bottom:4px;' }, [
          el('div', {
            className: 'bar-fill',
            style: 'width:' + Math.max(uPct > 0 ? 1.5 : 0, Math.min(100, uPct)) + '%;background:' + barColor + ';',
          }),
        ]),
        el('div', { style: 'font-size:11.5px;color:var(--text-muted);', title: t.windowResetAt || '', text: resetText }),
      ]);
    });

    return el('section', { className: 'card', id: elementId || 'pooled-quota-panel' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:8px;' }, [
        el('h3', { className: 'card-title', style: 'margin:0;', text: 'Org Pooled WTU Quota & Floating 7-Day Reset Clock (ratev2)' }),
        el('span', {
          className: 'badge badge-green',
          text: 'LIVE \u00B7 ' + Number(pooledQuota.overallUtilizationPct || 0).toFixed(2) + '% pooled',
        }),
      ]),
      ...tierRows,
    ]);
  }

  function hasActiveProject() {
    const pid = STATE && STATE.config && STATE.config.projectId;
    return Boolean(pid && !String(pid).startsWith('<'));
  }

  function applyProjectContext(promptText) {
    let out = String(promptText || '');
    const cfg = (STATE && STATE.config) || {};
    if (hasActiveProject()) {
      out = out.replace(/<YOUR_PROJECT_ID>/g, cfg.projectId);
      out = out.replace(/<YOUR_REGION>/g, cfg.region || 'us-east4');
    }
    return out;
  }

  async function copyTextSafely(text) {
    const str = String(text || '');
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(str);
        return true;
      } catch {}
    }
    try {
      if (typeof document !== 'undefined' && document.body && typeof document.execCommand === 'function') {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', '');
        ta.setAttribute('aria-hidden', 'true');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        if (typeof ta.focus === 'function') ta.focus();
        if (typeof ta.select === 'function') ta.select();
        const ok = Boolean(document.execCommand('copy'));
        if (typeof ta.remove === 'function') ta.remove();
        else if (ta.parentNode) ta.parentNode.removeChild(ta);
        if (ok) return true;
      }
    } catch {}
    return false;
  }

  async function runInAgent(rawPrompt, title) {
    const finalPrompt = applyProjectContext(rawPrompt);
    const convTitle = title || 'AGY Admin Center';
    try {
      if (window.sidecar && window.sidecar.agent) {
        if (window.sidecar.conversationId && typeof window.sidecar.agent.sendMessage === 'function') {
          await window.sidecar.agent.sendMessage(finalPrompt);
          if (window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
            window.sidecar.ui.toggleConversation(window.sidecar.conversationId);
          }
          showToast('Sent to Antigravity chat');
          return;
        }
        if (typeof window.sidecar.agent.startConversation === 'function') {
          const created = await window.sidecar.agent.startConversation(finalPrompt, convTitle);
          if (created && created.conversationId && window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
            window.sidecar.ui.toggleConversation(created.conversationId);
          }
          showToast('Started new Antigravity conversation');
          return;
        }
      }
    } catch {}
    try {
      if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.toggleConversation === 'function') {
        window.sidecar.ui.toggleConversation('new', { initialPrompt: finalPrompt, title: convTitle });
        showToast('Opened conversation with prompt');
        return;
      }
    } catch {}
    if (await copyTextSafely(finalPrompt)) {
      showToast('Copied prompt to clipboard');
      return;
    }
    showToast('Ready: paste prompt into Antigravity chat');
  }

  function buildLineChart(series, opts) {
    const vals = Array.isArray(series) && series.length ? series.map(Number) : [0, 0];
    const w = 320;
    const h = 104;
    const padL = 8;
    const padR = 32;
    const padT = 10;
    const padB = 18;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxVal = Math.max(opts && opts.max ? opts.max : 1, ...vals);
    const minVal = opts && typeof opts.min === 'number' ? opts.min : 0;
    const span = Math.max(0.0001, maxVal - minVal);
    const strokeColor = (opts && opts.color) || '#1a73e8';

    const gridLines = [];
    for (let i = 0; i <= 2; i++) {
      const y = padT + (plotH * i) / 2;
      const tickVal = maxVal - (span * i) / 2;
      gridLines.push(svgEl('line', { x1: padL, y1: y, x2: padL + plotW, y2: y, stroke: 'var(--border)', 'stroke-width': '1' }));
      const lbl = svgEl('text', { x: padL + plotW + 4, y: y + 3, fill: 'var(--text-muted)', 'font-size': '9' });
      lbl.textContent = (opts && opts.suffix) ? Math.round(tickVal) + opts.suffix : (tickVal >= 10 ? Math.round(tickVal) : tickVal.toFixed(1));
      gridLines.push(lbl);
    }

    const pts = vals.map((v, idx) => {
      const x = padL + (vals.length > 1 ? (plotW * idx) / (vals.length - 1) : plotW / 2);
      const y = padT + plotH - ((v - minVal) / span) * plotH;
      return [x, y];
    });
    const polyPts = pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const areaPts = `${padL},${padT + plotH} ${polyPts} ${pts[pts.length - 1][0].toFixed(1)},${padT + plotH}`;

    const children = [
      ...gridLines,
      svgEl('polygon', { points: areaPts, fill: strokeColor, 'fill-opacity': '0.09' }),
      svgEl('polyline', { points: polyPts, fill: 'none', stroke: strokeColor, 'stroke-width': '2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
      svgEl('circle', { cx: pts[pts.length - 1][0].toFixed(1), cy: pts[pts.length - 1][1].toFixed(1), r: '3.2', fill: strokeColor })
    ];

    const svg = svgEl('svg', { class: 'chart-svg', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': (opts && opts.label) || 'Trend chart' }, children);
    return el('div', { className: 'chart-box' }, [
      svg,
      el('div', { className: 'chart-legend' }, [
        el('span', { text: (opts && opts.legend) || '' }),
        el('span', { text: 'Latest: ' + vals[vals.length - 1] + ((opts && opts.suffix) || '') })
      ])
    ]);
  }

  async function setActiveProject(projectId, region) {
    const pid = String(projectId || '').trim();
    if (!pid) { showToast('Enter a valid GCP Project ID'); return; }
    try {
      const res = await fetch('/api/project/set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: pid, region: region || 'us-east4' })
      });
      const out = await res.json();
      if (!out.ok) { showToast(out.error || 'Invalid Project ID'); return; }
      STATE.config = out.config;
      if (out.snapshot) {
        STATE.snapshot = out.snapshot;
        syncSimFromSnapshot();
      }
      PROJECT_DRAWER_OPEN = false;
      renderProjectHeader();
      render();
      showToast('Active project switched to ' + pid);
    } catch {
      showToast('Could not update project');
    }
  }

  function syncSimFromSnapshot() {
    const snap = STATE && STATE.snapshot;
    if (!snap) return;
    const f = snap.funnel || {};
    const tk = snap.tokenomics || {};
    const simSeats = Number(tk.paidSeats) > 0 ? Number(tk.paidSeats) : Number(tk.seats || f.active || 50);
    SIM = {
      seats: simSeats || 50,
      activePct: Math.round(pct(f.active || 1558, f.provisioned || 5660)) || 28,
      pupm: Number(tk.listPupmUsd || 30),
      cloudFloor: Number(tk.monthlyCloudFloorUsd || 3500),
      softCap: Number(tk.perUserSoftCapUsd || 35)
    };
  }

  async function loadState() {
    try {
      const res = await fetch('/api/state');
      STATE = await res.json();
      syncSimFromSnapshot();
    } catch {
      STATE = { ok: false, config: {}, prefs: {}, gcloud: { configs: [] }, tasks: [], announcements: { announcements: [] }, playbooks: [], roleTiers: [], auditTail: [] };
    }
    renderProjectHeader();
    render();
  }

  async function refreshLiveDashboards(windowDaysOverride) {
    if (LIVE_LOADING) return;
    const cfg = (STATE && STATE.config) || {};
    if (!hasActiveProject()) {
      PROJECT_DRAWER_OPEN = true;
      renderProjectHeader();
      showToast('Select or enter a GCP Project ID first');
      return;
    }
    const days = [7, 30, 90].includes(Number(windowDaysOverride)) ? Number(windowDaysOverride) : LIVE_WINDOW_DAYS;
    LIVE_WINDOW_DAYS = days;
    LIVE_LOADING = true;
    LIVE_ERROR = '';
    render();
    try {
      const res = await fetch('/api/dashboards/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: cfg.projectId,
          region: cfg.region || 'us-east4',
          windowDays: days
        })
      });
      const out = await res.json();
      if (out && out.corpCa) STATE.corpCa = out.corpCa;
      if (!res.ok || !out.ok || !out.snapshot) {
        LIVE_ERROR = (out && out.error) || ('Could not refresh live GCP REST dashboards (HTTP ' + res.status + ').');
        LIVE_LOADING = false;
        render();
        showToast(LIVE_ERROR);
        return;
      }
      STATE.snapshot = out.snapshot;
      if (out.config) STATE.config = out.config;
      IMPORT_OPEN = false;
      LIVE_LOADING = false;
      syncSimFromSnapshot();
      renderProjectHeader();
      render();
      showToast('Refreshed & saved live GCP snapshot for ' + cfg.projectId);
    } catch (err) {
      const detail = (err && err.message) ? (' (' + err.message + ')') : '';
      LIVE_ERROR = 'Failed to reach /api/dashboards/live' + detail + ' — check TLS Root CA (~/.gemini/config/.corp-ca.pem), HTTPS_PROXY, or gcloud / ADC session.';
      LIVE_LOADING = false;
      render();
      showToast(LIVE_ERROR);
    }
  }

  function renderProjectHeader() {
    const pill = document.getElementById('project-pill-label');
    const dot = document.getElementById('project-dot');
    const drawer = document.getElementById('project-drawer');
    if (!pill || !dot || !drawer) return;
    const cfg = (STATE && STATE.config) || {};
    if (hasActiveProject()) {
      pill.textContent = cfg.projectId + ' (' + (cfg.region || 'us-east4') + ')';
      dot.classList.add('active');
    } else {
      pill.textContent = 'Set Project ID';
      dot.classList.remove('active');
    }
    drawer.textContent = '';
    if (!PROJECT_DRAWER_OPEN) {
      drawer.classList.add('hidden');
      return;
    }
    drawer.classList.remove('hidden');

    const inp = el('input', { className: 'input', style: 'max-width:240px;', placeholder: 'my-agency-project-id', value: hasActiveProject() ? cfg.projectId : '' });
    const regSel = el('select', {
      id: 'default-deploy-region-select',
      className: 'select',
      style: 'max-width:140px;',
      'aria-label': 'Default Deploy Region',
      title: 'Default Cloud Run / Playbook deploy region. Dashboards & Tokenomics are project-wide across global + us.'
    }, ['us-east4', 'us-central1', 'us-west1', 'us-east1', 'us-south1'].map((r) => {
      const o = el('option', { value: r, text: r });
      if ((cfg.region || 'us-east4') === r) o.selected = true;
      return o;
    }));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') setActiveProject(inp.value, regSel.value); });

    drawer.appendChild(el('div', { className: 'project-drawer-row' }, [
      el('strong', { style: 'font-size:12px;', text: 'Active GCP Project:' }),
      inp,
      el('label', {
        style: 'display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-muted);font-weight:600;',
        title: 'Dashboards & Tokenomics query project-wide (global + us); this sets default Cloud Run / Playbook deploy region.'
      }, ['Default Deploy Region:', regSel]),
      el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: 'Apply Project', onClick: () => setActiveProject(inp.value, regSel.value) }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'Close', onClick: () => { PROJECT_DRAWER_OPEN = false; renderProjectHeader(); } })
    ]));
    drawer.appendChild(el('div', {
      style: 'font-size:11px;color:var(--text-muted);',
      text: 'Dashboards & Tokenomics are project-wide across Discovery Engine global + us locations; Default Deploy Region sets the target region for Cloud Run & Playbook dry-runs.'
    }));

    const gcloudConfigs = (STATE && STATE.gcloud && STATE.gcloud.configs) || [];
    const recents = (cfg.recentProjects || []).filter((p) => !gcloudConfigs.some((g) => g.project === p));
    if (gcloudConfigs.length || recents.length) {
      const chips = el('div', { className: 'chip-row' });
      gcloudConfigs.forEach((g) => {
        chips.appendChild(el('button', {
          type: 'button',
          className: 'chip' + (cfg.projectId === g.project ? ' active' : ''),
          text: g.project + ' (' + g.name + ')',
          onClick: () => setActiveProject(g.project, g.region)
        }));
      });
      recents.forEach((pid) => {
        chips.appendChild(el('button', {
          type: 'button',
          className: 'chip' + (cfg.projectId === pid ? ' active' : ''),
          text: pid,
          onClick: () => setActiveProject(pid, cfg.region)
        }));
      });
      drawer.appendChild(el('div', { className: 'project-drawer-row' }, [
        el('span', { style: 'font-size:11.5px;color:var(--text-muted);', text: 'Detected / Recent:' }),
        chips
      ]));
    }
  }

  function buildWhatsNewBanner() {
    const wn = STATE && STATE.whatsNew;
    if (!wn || !wn.id) return null;
    const dismissedId = (STATE && STATE.prefs && STATE.prefs.dismissedWhatsNewId) || '';
    if (dismissedId === wn.id) {
      return el('div', { className: 'whats-new-restore-row' }, [
        el('button', {
          type: 'button',
          id: 'btn-restore-whats-new',
          className: 'btn btn-ghost btn-sm',
          text: "Show M-W-F Admin Drop (" + (wn.badge || 'v1.6.3') + ')',
          onClick: async () => {
            STATE.prefs = { ...(STATE.prefs || {}), dismissedWhatsNewId: '' };
            render();
            await fetch('/api/prefs/whats-new', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ dismissedWhatsNewId: '' })
            }).catch(() => {});
          }
        })
      ]);
    }
    const drops = (STATE && Array.isArray(STATE.mwfDrops) && STATE.mwfDrops.length) ? STATE.mwfDrops : [
      {
        daySlot: 'MON',
        publishDate: wn.date || '2026-12-08',
        badge: wn.badge || 'Monday Drop',
        title: wn.title,
        summary: wn.body,
        playbookId: wn.playbookId || 'admin-adoption-dashboard',
        ctaLabel: wn.ctaLabel || 'Review Dry-Run',
      }
    ];
    const activeDrop = drops.find((d) => d.daySlot === SELECTED_DROP_DAY) || drops[0];
    const dayPills = el('span', { className: 'agy-day-pills' }, drops.map((d) =>
      el('button', {
        type: 'button',
        className: 'agy-day-pill' + (activeDrop.daySlot === d.daySlot ? ' active' : ''),
        text: d.daySlot,
        onClick: () => {
          SELECTED_DROP_DAY = d.daySlot;
          render();
        }
      })
    ));

    const actions = [];
    if (activeDrop.playbookId) {
      actions.push(el('button', {
        type: 'button',
        className: 'ai-sky-pill',
        'data-cta': 'banner-review-' + activeDrop.playbookId,
        text: (activeDrop.ctaLabel || 'Review Dry-Run') + ' \u2192',
        onClick: () => {
          CONFIRM_PLAYBOOK_ID = activeDrop.playbookId;
          render();
        }
      }));
    } else if (wn.targetTab) {
      actions.push(el('button', {
        type: 'button',
        className: 'ai-sky-pill',
        text: (wn.ctaLabel || 'Explore') + ' \u2192',
        onClick: () => switchTab(wn.targetTab)
      }));
    }
    actions.push(el('button', {
      type: 'button',
      id: 'btn-dismiss-whats-new',
      className: 'btn btn-ghost btn-sm',
      title: "Dismiss What's New drop until the next release",
      text: 'Dismiss \u00D7',
      onClick: async () => {
        STATE.prefs = { ...(STATE.prefs || {}), dismissedWhatsNewId: wn.id };
        render();
        await fetch('/api/prefs/whats-new', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dismissedWhatsNewId: wn.id })
        }).catch(() => {});
      }
    }));

    return el('div', { className: 'agy-bulletin-banner', id: 'whats-new-banner' }, [
      el('div', { className: 'agy-bulletin-body' }, [
        el('div', { className: 'agy-bulletin-meta' }, [
          el('span', { className: 'agy-pill agy-pill-navy', text: 'M-W-F SCHEDULED DROP' }),
          drops.length > 1 ? dayPills : null,
          el('span', { className: 'badge badge-amber', text: (activeDrop.badge || 'DROP') + (activeDrop.publishDate ? ' \u00B7 ' + activeDrop.publishDate : '') })
        ]),
        el('div', { className: 'agy-bulletin-title', text: activeDrop.title || wn.title }),
        el('p', { className: 'agy-bulletin-summary', text: activeDrop.summary || wn.body })
      ]),
      el('div', { className: 'agy-bulletin-actions' }, actions)
    ]);
  }

  function buildConfirmPlaybookDrawer(playbookId) {
    const pbs = (STATE && STATE.playbooks) || [];
    const pb = pbs.find((p) => p.id === playbookId);
    if (!pb) return null;
    const resolvedPrompt = applyProjectContext(pb.prompt);
    return el('div', { className: 'confirm-drawer', id: 'confirm-playbook-drawer' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:0;' }, [
        el('strong', { style: 'font-size:12px;', text: 'Review Local Playbook Prompt Before Running: ' + pb.title }),
        el('span', { className: 'badge badge-blue', text: pb.risk })
      ]),
      el('pre', { className: 'pre-code', text: resolvedPrompt }),
      el('div', { style: 'display:flex;gap:8px;justify-content:flex-end;' }, [
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'Cancel', onClick: () => { CONFIRM_PLAYBOOK_ID = null; render(); } }),
        el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: 'Confirm & Send to Chat', onClick: () => { CONFIRM_PLAYBOOK_ID = null; render(); runInAgent(pb.prompt, pb.title); } })
      ])
    ]);
  }

  function renderAdminHome(root) {
    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const tasks = (STATE && STATE.tasks) || [];
    const openTasks = tasks.filter((t) => !t.done);
    const SUI = (typeof window !== 'undefined' && window.AGYShowcaseUI) || null;
    const clawyApi = (typeof window !== 'undefined' && window.AGYClawyLive) || null;
    const clawyUi = clawyApi && typeof clawyApi.getUiState === 'function' ? clawyApi.getUiState() : { drawerOpen: false, liveState: 'idle' };

    // Top Frosted Clawy Ask Pill (matches My Hub, Skills, and reference screenshot)
    const askInp = el('input', {
      type: 'text',
      id: 'admin-ask-input',
      placeholder: hasActiveProject()
        ? 'Ask Admin Center about ' + cfg.projectId + ' or match a /admin-* dry-run playbook...'
        : 'Set a Project ID above or ask an IT Admin governance question...'
    });
    const sendAsk = () => {
      const q = askInp.value.trim();
      const target = hasActiveProject() ? cfg.projectId : '<YOUR_PROJECT_ID>';
      if (!q) {
        CONFIRM_PLAYBOOK_ID = 'admin-iam-drift-audit';
        render();
        return;
      }
      const prefix = hasActiveProject() ? '[Target GCP Project: ' + cfg.projectId + ' | Region: ' + (cfg.region || 'us-east4') + '] ' : '';
      askInp.value = '';
      runInAgent(prefix + q, 'AGY Admin Center');
    };
    askInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendAsk(); } });

    const mascotUri = (STATE && STATE.clawyMascotDataUri) || '/api/clawy-mascot';
    const leadingBadge = el('button', {
      type: 'button',
      id: 'btn-clawy-mascot-pill',
      className: 'ask-clawy-btn',
      title: 'Toggle Ask Clawy admin playbook matcher',
      onClick: () => {
        if (clawyApi && typeof clawyApi.toggleDrawer === 'function') clawyApi.toggleDrawer(askInp.value);
        else showToast('Reload AGY Admin Center to load Ask Clawy inline.');
      }
    }, [el('img', { className: 'ask-clawy-avatar', src: mascotUri, alt: 'Clawy' })]);

    const liveLabel = clawyUi.liveState === 'live' ? 'Stop Live' : clawyUi.liveState === 'connecting' ? 'Connecting...' : 'Live';
    const liveIcon = SUI && typeof SUI.buildLiveWaveformIcon === 'function' ? SUI.buildLiveWaveformIcon() : '\u25B6';

    root.appendChild(el('div', null, [
      el('div', { className: 'agy-search-pill hub-ask-pill' }, [
        leadingBadge,
        askInp,
        el('div', { className: 'hub-ask-actions' }, [
          el('button', {
            type: 'button',
            id: 'btn-ask-clawy',
            className: 'btn btn-secondary btn-sm btn-clawy' + (clawyUi.drawerOpen ? ' active' : ''),
            'data-cta': 'admin-ask-clawy',
            title: 'Match any typed question against local /admin-* governance playbooks',
            text: 'Clawy',
            onClick: () => {
              if (clawyApi && typeof clawyApi.toggleDrawer === 'function') clawyApi.toggleDrawer(askInp.value);
              else showToast('Reload AGY Admin Center to load Ask Clawy inline.');
            }
          }),
          el('button', {
            type: 'button',
            id: 'btn-clawy-live',
            className: 'btn btn-secondary btn-sm btn-live' + (clawyUi.liveState === 'live' ? ' is-live' : clawyUi.liveState === 'connecting' ? ' is-connecting' : ''),
            'data-cta': 'admin-clawy-live',
            title: 'Start or stop two-way voice with Vertex AI Gemini Live',
            onClick: () => {
              if (clawyApi && typeof clawyApi.toggleLive === 'function') clawyApi.toggleLive();
              else showToast('Reload AGY Admin Center to launch Vertex AI Gemini Live.');
            }
          }, [liveIcon, el('span', { className: 'live-btn-label', text: liveLabel })]),
          el('button', {
            type: 'button',
            id: 'btn-admin-ask',
            className: 'ai-sky-pill',
            'data-cta': 'admin-ask',
            text: 'Run Dry-Run \u2192',
            onClick: sendAsk
          })
        ])
      ]),
      clawyApi && typeof clawyApi.buildDrawer === 'function' ? clawyApi.buildDrawer() : null
    ]));

    const wnBanner = buildWhatsNewBanner();
    if (wnBanner) root.appendChild(wnBanner);

    if (CONFIRM_PLAYBOOK_ID) {
      const confirmBox = buildConfirmPlaybookDrawer(CONFIRM_PLAYBOOK_ID);
      if (confirmBox) root.appendChild(confirmBox);
    }

    // Honest Computed KPI Strip (no static green posture claim before audit)
    const sec = snap.security || {};
    const auditDone = Boolean(snap.auditCompleted);
    const totalViolations = Number(sec.primitiveRoles || 0) + Number(sec.defaultComputeSaServices || 0) + Number(sec.unauthenticatedServices || 0) + Number(sec.userManagedSaKeys || 0);
    const postureVal = !auditDone ? 'Pending Audit' : (totalViolations === 0 ? 'Compliant' : totalViolations + ' Findings');
    const postureNote = !auditDone
      ? 'Run /admin-iam-drift-audit or import a live JSON snapshot'
      : (sec.primitiveRoles + ' primitive · ' + sec.unauthenticatedServices + ' public · ' + sec.userManagedSaKeys + ' SA keys');

    root.appendChild(el('section', { className: 'grid-3' }, [
      el('div', { className: 'kpi-card', style: 'cursor:pointer;', onClick: () => { PROJECT_DRAWER_OPEN = !PROJECT_DRAWER_OPEN; renderProjectHeader(); } }, [
        el('div', { className: 'kpi-label', text: 'Active GCP Project' }),
        el('div', { className: 'kpi-val', style: 'font-size:16px;', text: hasActiveProject() ? cfg.projectId : 'Not Configured' }),
        el('div', { className: 'kpi-note', text: hasActiveProject() ? 'Region: ' + (cfg.region || 'us-east4') + ' · Click to switch' : 'Click topbar dropdown to select' })
      ]),
      el('div', { className: 'kpi-card', style: 'cursor:pointer;', onClick: () => switchTab('security') }, [
        el('div', { className: 'kpi-label', text: 'Security Posture (Computed)' }),
        el('div', { className: 'kpi-val', style: 'font-size:16px;color:' + (!auditDone ? 'var(--amber)' : totalViolations === 0 ? 'var(--green)' : 'var(--red)') + ';', text: postureVal }),
        el('div', { className: 'kpi-note', text: postureNote })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Open Admin Actions' }),
        el('div', { className: 'kpi-val', style: 'font-size:16px;', text: openTasks.length + ' of ' + tasks.length + ' Open' }),
        el('div', { className: 'kpi-note', text: 'All mutating actions require dry-run & confirm' })
      ])
    ]));

    // Action Queue + Advisories side by side
    const addInp = el('input', { id: 'admin-task-add-input', className: 'input', style: 'max-width:260px;', placeholder: 'Add admin action item...' });
    const addTask = async () => {
      const title = addInp.value.trim();
      if (!title) return;
      try {
        const res = await fetch('/api/tasks/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, prio: 'P1' }) });
        const out = await res.json();
        if (!res.ok || !out.ok) { showToast((out && out.error) || 'Failed to add action item'); return; }
        STATE.tasks = out.tasks;
        addInp.value = '';
        render();
      } catch {
        showToast('Failed to add action item');
      }
    };
    addInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTask(); });

    const taskList = el('div', { style: 'display:flex;flex-direction:column;gap:8px;' }, tasks.map((t) => {
      const right = [el('span', { className: t.prio === 'P0' ? 'badge badge-amber' : 'badge badge-blue', text: t.prio || 'P1' })];
      if (t.targetTab) {
        right.push(el('button', { type: 'button', className: 'btn btn-sm', text: t.actionLabel || 'Open', onClick: () => switchTab(t.targetTab) }));
      } else if (t.playbookId) {
        right.push(el('button', { type: 'button', className: 'btn btn-sky btn-sm', text: t.actionLabel || 'Preview & Run', onClick: () => { CONFIRM_PLAYBOOK_ID = t.playbookId; render(); } }));
      }
      return el('div', { className: 'task-row' + (t.done ? ' done' : '') }, [
        el('div', { className: 'task-left' }, [
          el('button', {
            type: 'button',
            className: 'task-check',
            text: t.done ? '\u2713' : '',
            onClick: async () => {
              try {
                const res = await fetch('/api/tasks/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id }) });
                const out = await res.json();
                if (!res.ok || !out.ok) { showToast((out && out.error) || 'Could not update task'); return; }
                STATE.tasks = out.tasks;
                render();
              } catch {
                showToast('Could not update task');
              }
            }
          }),
          el('div', null, [
            el('div', { style: 'font-weight:600;font-size:12.5px;', text: t.title }),
            el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: t.desc || '' })
          ])
        ]),
        el('div', { style: 'display:flex;align-items:center;gap:6px;flex-shrink:0;' }, right)
      ]);
    }));

    const taskCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h2', { className: 'card-title', text: 'What Needs to Get Done' }),
        el('div', { style: 'display:flex;gap:6px;align-items:center;' }, [
          addInp,
          el('button', { type: 'button', className: 'btn btn-sm', text: '+ Add', onClick: addTask })
        ])
      ]),
      taskList
    ]);

    // Advisories (Display-only remote metadata; buttons map strictly to local allowlisted tabs/playbooks with confirm preview)
    const anns = (STATE && STATE.announcements && STATE.announcements.announcements) || [];
    const annCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Admin Advisories & Releases' }),
          el('p', { className: 'card-sub', text: 'Pinned tag ' + ((STATE && STATE.suite && STATE.suite.releaseTag) || '') + ' · Display-only feed (zero remote prompt execution)' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Sync Tag Feed',
          onClick: async () => {
            try {
              const res = await fetch('/api/announcements/sync', { method: 'POST' });
              const out = await res.json();
              if (out.announcements) STATE.announcements = out.announcements;
              render();
              showToast(out.synced ? 'Synced advisories from pinned release tag' : (out.error || 'Using bundled advisories'));
            } catch {
              showToast('Could not reach advisory feed — using bundled advisories');
            }
          }
        })
      ]),
      el('div', { style: 'display:flex;flex-direction:column;gap:8px;' }, anns.map((a) => {
        const badgeCls = a.badge === 'ACTION' || a.badge === 'GUARDRAIL' ? 'badge-amber' : a.badge === 'NEW' ? 'badge-green' : 'badge-blue';
        const cta = [];
        if (a.targetTab) {
          cta.push(el('button', { type: 'button', className: 'btn btn-sm', text: 'Open ' + a.targetTab, onClick: () => switchTab(a.targetTab) }));
        } else if (a.playbookId) {
          cta.push(el('button', { type: 'button', className: 'btn btn-sky btn-sm', text: 'Review Local Playbook', onClick: () => { CONFIRM_PLAYBOOK_ID = a.playbookId; render(); } }));
        }
        return el('div', { className: 'task-row' }, [
          el('div', null, [
            el('div', { style: 'display:flex;gap:6px;align-items:center;margin-bottom:3px;flex-wrap:wrap;' }, [
              el('span', { className: 'badge ' + badgeCls, text: a.badge || 'INFO' }),
              el('strong', { style: 'font-size:12.5px;', text: a.title }),
              el('span', { style: 'font-size:11px;color:var(--text-muted);', text: a.date || '' })
            ]),
            el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: a.body })
          ]),
          el('div', { style: 'flex-shrink:0;' }, cta)
        ]);
      }))
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [taskCard, annCard]));

    // Local Change-Control Ledger
    const auditTail = (STATE && STATE.auditTail) || [];
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h2', { className: 'card-title', text: 'Local Change-Control Ledger' }),
        el('span', { className: 'badge badge-neutral', text: 'admin_audit_log.md' })
      ]),
      el('pre', { className: 'pre-code', text: auditTail.join('\n') })
    ]));
  }

  function getPlaybookAccent(pb, idx) {
    const slug = String((pb && pb.id) || '').toLowerCase();
    if (slug.includes('iam') || slug.includes('wif')) return 'red';
    if (slug.includes('adoption') || slug.includes('model')) return 'blue';
    if (slug.includes('config') || slug.includes('update') || slug.includes('sharepoint')) return 'green';
    if (slug.includes('deploy') || slug.includes('bootstrap') || slug.includes('spend') || slug.includes('cap')) return 'amber';
    return ['blue', 'red', 'green', 'amber'][idx % 4];
  }

  function renderPlaybooks(root) {
    const pbs = (STATE && STATE.playbooks) || [];
    const cats = ['All', ...Array.from(new Set(pbs.map((p) => p.category)))];
    const SUI = (typeof window !== 'undefined' && window.AGYShowcaseUI) || null;

    const searchInp = el('input', {
      type: 'search',
      id: 'playbooks-search-input',
      className: 'input',
      style: 'max-width:280px;',
      placeholder: 'Filter playbooks by name, /command, or risk...',
      value: SEARCH_QUERY,
      onInput: (e) => { SEARCH_QUERY = e.target.value || ''; render(); }
    });

    const layoutToggleBtn = el('button', {
      type: 'button',
      className: 'agy-layout-btn' + (PLAYBOOK_LAYOUT === 'list' ? ' active' : ''),
      'data-cta': 'toggle-playbooks-layout',
      text: PLAYBOOK_LAYOUT === 'grid' ? 'Detailed List' : '2-Col Grid',
      onClick: () => {
        PLAYBOOK_LAYOUT = PLAYBOOK_LAYOUT === 'grid' ? 'list' : 'grid';
        try { window.localStorage.setItem(PLAYBOOK_LAYOUT_KEY, PLAYBOOK_LAYOUT); } catch {}
        render();
      }
    });

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:8px;' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'IT Admin Governance Playbooks (' + pbs.length + ')' }),
          el('p', { className: 'card-sub', text: 'All prompts automatically inject active GCP Project ID & Region. Mutating playbooks enforce dry-run & confirm.' })
        ]),
        el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;' }, [
          searchInp,
          layoutToggleBtn
        ])
      ]),
      el('div', { className: 'chip-row' }, cats.map((c) => el('button', {
        type: 'button',
        className: 'chip' + (ACTIVE_CAT === c ? ' active' : ''),
        text: c,
        onClick: () => { ACTIVE_CAT = c; render(); }
      })))
    ]));

    const q = SEARCH_QUERY.trim().toLowerCase();
    const filtered = pbs.filter((p) => {
      if (ACTIVE_CAT !== 'All' && p.category !== ACTIVE_CAT) return false;
      if (!q) return true;
      return (p.title + ' ' + p.id + ' ' + p.summary + ' ' + p.category + ' ' + p.risk).toLowerCase().includes(q);
    });

    const gridClass = PLAYBOOK_LAYOUT === 'list' ? 'agy-cat-list' : 'agy-cat-grid';
    root.appendChild(el('div', { className: gridClass, id: 'admin-playbooks-grid' }, filtered.map((pb, idx) => {
      const accent = getPlaybookAccent(pb, idx);
      const numBadge = SUI ? SUI.formatCardIndex(idx + 1, PLAYBOOK_LAYOUT === 'list' ? filtered.length : 0) : String(idx + 1).padStart(2, '0');
      const previewKind = SUI ? SUI.pickPreviewKind(pb.id + ' ' + pb.title) : 'terminal';
      const previewNode = SUI ? SUI.buildMiniPreview(previewKind, accent) : null;

      const card = el('article', { className: 'agy-cat-card', 'data-accent': accent }, [
        el('div', { className: 'agy-cat-card-main' }, [
          el('div', { className: 'agy-cat-card-copy' }, [
            el('div', { className: 'agy-cat-meta-row' }, [
              el('span', { className: 'agy-num-badge', text: numBadge }),
              el('span', { className: 'agy-cat-pill' }, [
                el('span', { className: 'agy-cat-dot', 'aria-hidden': 'true' }),
                pb.risk || 'Read-Only'
              ]),
              el('span', { className: 'badge badge-neutral', text: pb.category })
            ]),
            el('strong', { style: 'display:block;font-size:13.5px;margin-bottom:2px;', text: pb.title }),
            el('div', { className: 'mono', style: 'color:var(--accent);font-size:11px;margin-bottom:4px;', text: '/' + pb.id }),
            el('p', { style: 'margin:0;font-size:12px;color:var(--agy-muted);line-height:1.42;', text: pb.summary })
          ]),
          previewNode
        ]),
        el('div', { className: 'agy-cat-card-foot' }, [
          el('span', { style: 'font-size:11px;color:var(--agy-muted);', text: pb.roles }),
          el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              'data-cta': 'inspect-' + pb.id,
              text: VIEW_DOC_ID === pb.id ? 'Hide SKILL.md' : 'SKILL.md',
              onClick: async () => {
                if (VIEW_DOC_ID === pb.id) { VIEW_DOC_ID = null; VIEW_DOC_CONTENT = ''; render(); return; }
                try {
                  const res = await fetch('/api/skill-doc?id=' + encodeURIComponent(pb.id));
                  const out = await res.json();
                  VIEW_DOC_ID = pb.id;
                  VIEW_DOC_CONTENT = out.ok ? out.content : (out.error || 'Unavailable');
                  render();
                } catch {
                  showToast('Failed to load SKILL.md');
                }
              }
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-sm',
              'data-cta': 'edit-prompt-' + pb.id,
              text: EDIT_CARD_ID === pb.id ? 'Close Edit' : 'Edit Prompt',
              onClick: () => { EDIT_CARD_ID = EDIT_CARD_ID === pb.id ? null : pb.id; render(); }
            }),
            el('button', {
              type: 'button',
              className: 'ai-sky-pill',
              'data-cta': 'run-' + pb.id,
              text: 'Run \u2192',
              onClick: () => runInAgent(pb.prompt, pb.title)
            })
          ])
        ])
      ]);

      if (EDIT_CARD_ID === pb.id) {
        const ta = el('textarea', { className: 'textarea', style: 'margin-top:8px;', value: pb.prompt });
        card.appendChild(el('div', { style: 'margin-top:8px;display:flex;flex-direction:column;gap:6px;' }, [
          ta,
          el('div', { style: 'display:flex;gap:6px;justify-content:flex-end;' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              text: 'Reset Default',
              onClick: async () => {
                try {
                  const res = await fetch('/api/prompts/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pb.id, reset: true }) });
                  const out = await res.json();
                  if (!res.ok || !out.ok) { showToast((out && out.error) || 'Failed to reset prompt'); return; }
                  pb.prompt = pb.defaultPrompt || pb.prompt;
                  EDIT_CARD_ID = null;
                  render();
                  showToast('Reset prompt to default');
                } catch {
                  showToast('Failed to reset prompt');
                }
              }
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              text: 'Save & Run',
              onClick: async () => {
                const txt = ta.value.trim();
                if (!txt) return;
                try {
                  const res = await fetch('/api/prompts/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pb.id, prompt: txt }) });
                  const out = await res.json();
                  if (!res.ok || !out.ok) { showToast((out && out.error) || 'Failed to save custom prompt'); return; }
                  pb.prompt = txt;
                  EDIT_CARD_ID = null;
                  render();
                  runInAgent(txt, pb.title);
                } catch {
                  showToast('Failed to save custom prompt');
                }
              }
            })
          ])
        ]));
      }

      if (VIEW_DOC_ID === pb.id) {
        card.appendChild(el('pre', { className: 'pre-code', style: 'margin-top:8px;', text: VIEW_DOC_CONTENT }));
      }
      return card;
    })));
  }

  function triggerPrint() {
    const actionType = (STATE && STATE.suite && STATE.suite.previewActionType) || 'agy-preview-action';
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: actionType, action: 'print' }, '*');
    }
    window.print();
  }

  function triggerDownloadHtml() {
    const actionType = (STATE && STATE.suite && STATE.suite.previewActionType) || 'agy-preview-action';
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: actionType, action: 'open-or-save' }, '*');
    }
    try {
      const rootEl = document.documentElement;
      const clone = rootEl && typeof rootEl.cloneNode === 'function' ? rootEl.cloneNode(true) : rootEl;
      if (clone && typeof clone.querySelectorAll === 'function') {
        clone.querySelectorAll('script').forEach((s) => {
          if (typeof s.remove === 'function') s.remove();
          else if (s.parentNode) s.parentNode.removeChild(s);
        });
        clone.querySelectorAll('#toast, .project-drawer.hidden').forEach((n) => {
          if (typeof n.remove === 'function') n.remove();
          else if (n.parentNode) n.parentNode.removeChild(n);
        });
      }
      const htmlBody = typeof XMLSerializer === 'function'
        ? '<!doctype html>\n' + new XMLSerializer().serializeToString(clone || rootEl)
        : '';
      if (!htmlBody) {
        showToast('Could not serialize standalone HTML');
        return;
      }
      const blob = new Blob([htmlBody], { type: 'text/html;charset=utf-8' });
      const a = document.createElement('a');
      const pid = (STATE && STATE.config && STATE.config.projectId) || 'admin-snapshot';
      const objUrl = URL.createObjectURL(blob);
      a.href = objUrl;
      a.download = 'admin_dashboard_' + pid + '.html';
      a.style.display = 'none';
      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(a);
      }
      a.click();
      if (typeof a.remove === 'function') a.remove();
      else if (a.parentNode) a.parentNode.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
      showToast('Downloaded offline HTML dashboard');
    } catch {
      showToast('HTML export unavailable in this frame');
    }
  }

  function openResellerUserSpendCapsSetup() {
    const prompt =
      '/admin-user-spend-caps Inspect project <YOUR_PROJECT_ID> (region <YOUR_REGION>) read-only first (check whether businessaicode.googleapis.com/inference_response usage entries exist, warn if any recent entry has jsonPayload.output, list existing deny policies, and check roles/iam.denyAdmin), then walk me through the dry-run & rollback plan for the server-side per-user spend cap (applied within minutes; starts in monitor mode; stores user email and usage totals only, never prompts, code or responses) from the bundled README.';
    runInAgent(prompt, 'Setup: Reseller Per-User Spend Caps');
  }

  function openTokenomicsLoggingSetup() {
    const prompt =
      '/admin-adoption-dashboard Walk me step-by-step (strictly dry-run first, pausing before ANY mutation) through setting up Metadata-only logging (no prompts, code or responses; includes each user\'s email) & Project Spend Caps for project <YOUR_PROJECT_ID>:\n' +
      'IAM prerequisites (read-only viewer): Grant roles/viewer + roles/serviceusage.serviceUsageConsumer (required for x-goog-user-project quota billing; not included in roles/viewer), plus roles/bigquery.jobUser and roles/logging.viewer. Note: roles/discoveryengine.viewer / agentspaceViewer omit discoveryengine.licenseConfigs.list and discoveryengine.userStores.listUserLicenses (grant roles/discoveryengine.admin or a custom read-only role with those two permissions for full seat telemetry).\n' +
      'Locked-down Windows option: If IT does not want gcloud installed locally on Windows laptops, deploy the read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, SSO via IAP, zero local gcloud/Python/OAuth setup).\n' +
      'Step 1 (Console Metadata Logging): In Gemini Enterprise -> Settings -> AI developer tools -> Compliance settings, set Metadata logging -> Enabled (keep Prompts & responses logging OFF unless formally eDiscovery approved).\n' +
      'Step 2 (Route businessaicode.googleapis.com/inference_response to BigQuery): Choose Option A (_Default Log Analytics: `gcloud logging buckets update _Default --location=global --enable-analytics --project=<YOUR_PROJECT_ID>` + `gcloud logging links create default_logs_link --bucket=_Default --location=global --project=<YOUR_PROJECT_ID>`) OR Option B (>30d FinOps sink: `bq mk --dataset <YOUR_PROJECT_ID>:ai_token_analytics` + `gcloud logging sinks create ai-token-usage-bq-sink bigquery.googleapis.com/projects/<YOUR_PROJECT_ID>/datasets/ai_token_analytics --log-filter=\'logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"\' --use-partitioned-tables --project=<YOUR_PROJECT_ID>` and grant roles/bigquery.dataEditor to the sink writerIdentity).\n' +
      'Step 3 (Link Cloud Trace _AllSpans): Print dry-run + rollback for `gcloud logging links create trace_link --bucket=_Trace --location=global --project=<YOUR_PROJECT_ID>`.\n' +
      'Step 4 (Project Monthly Spend Cap & Single-User Quota + Reseller Branch): Print dry-run check/enable for `billingbudgets.googleapis.com`, configure Gemini Enterprise -> Usage & spend -> Usage -> Project monthly spend limit on Vertex AI (aiplatform.googleapis.com / services/C7E2-9256-1C43) + optional Cloud Run (run.googleapis.com / services/152E-C115-5142), and set Single-User Quota Multiplier (1x-10x). If this project is billed through a reseller or channel partner where Cloud Billing per-user spend caps are not available (or Budgets API returns permission denied), offer `/admin-user-spend-caps` to deploy the server-side per-user cap (applied within minutes; starts in monitor mode; stores the user\'s email and usage totals, never prompts, code or responses).\n' +
      'After review/approval, instruct me to click Refresh Live (GCP REST) in Tokenomics or Dashboards to verify live per-user rows, GE models, Spend Caps, and User Caps.';
    runInAgent(prompt, 'Setup: Per-User Token Logging & Spend Caps');
  }

  function openGuidedTelemetrySetup(sourceKey) {
    if (sourceKey === 'baicTokenomics') {
      openTokenomicsLoggingSetup();
      return;
    }
    if (sourceKey === 'userCaps') {
      openResellerUserSpendCapsSetup();
      return;
    }
    const focusMap = {
      discoveryEngine: 'Priority focus: Discovery Engine (note: roles/discoveryengine.viewer / agentspaceViewer omit discoveryengine.licenseConfigs.list and discoveryengine.userStores.listUserLicenses — grant roles/discoveryengine.admin or custom read-only role + roles/serviceusage.serviceUsageConsumer). ',
      cloudRunIam: 'Priority focus: Cloud Run & IAM (roles/viewer + roles/serviceusage.serviceUsageConsumer, roles/run.viewer, roles/iam.securityReviewer + run/cloudresourcemanager APIs). ',
      traceBigQuery: 'Priority focus: Cloud Trace -> BigQuery _AllSpans link (trace_link._AllSpans + roles/bigquery.jobUser + roles/logging.viewer + roles/serviceusage.serviceUsageConsumer). ',
      billing: 'Priority focus: Cloud Billing & Spend Caps (roles/billing.viewer, roles/serviceusage.serviceUsageConsumer, cloudbilling.googleapis.com + billingbudgets.googleapis.com). ',
      pooledQuota: 'Priority focus: Org Pooled WTU Quota ratev2 Cloud Monitoring metrics (roles/monitoring.viewer + discoveryengine.googleapis.com/quota/ratev2/agentic_wtu_*). ',
    };
    const titleMap = {
      discoveryEngine: 'Setup: Discovery Engine Telemetry',
      cloudRunIam: 'Setup: Cloud Run & IAM Telemetry',
      traceBigQuery: 'Setup: Trace -> BQ _AllSpans',
      billing: 'Setup: Billing & Spend Caps',
      pooledQuota: 'Setup: Pooled WTU (ratev2)',
    };
    const focusNote = (sourceKey && focusMap[sourceKey]) || '';
    const prompt =
      '/admin-adoption-dashboard ' +
      focusNote +
      'Guide me step-by-step (strictly dry-run first, pausing before ANY mutation) through setting up Live Telemetry, Metadata-only logging (no prompts, code or responses; includes each user\'s email) & Project Spend Caps for project <YOUR_PROJECT_ID>: ' +
      '(1) verify active gcloud sign-in (or on Windows check gcloud.cmd / ADC; for locked-down Windows laptops where IT does not want gcloud installed locally, the zero-workstation-setup option is deploying the read-only Admin Dashboards web app on Cloud Run + IAP for single corporate browser URL SSO with zero local gcloud/Python/OAuth setup) and audit required read-only viewer IAM roles: roles/viewer + roles/serviceusage.serviceUsageConsumer (required for x-goog-user-project quota billing; not included in roles/viewer), plus roles/bigquery.jobUser, roles/logging.viewer, roles/run.viewer, roles/iam.securityReviewer, roles/billing.viewer — noting that roles/discoveryengine.viewer / agentspaceViewer omit discoveryengine.licenseConfigs.list and discoveryengine.userStores.listUserLicenses (grant roles/discoveryengine.admin or custom read-only role with those two permissions) — and required APIs (discoveryengine, run, cloudresourcemanager, bigquery, logging, cloudbilling, billingbudgets); ' +
      '(2) Console: Gemini Enterprise -> Settings -> AI developer tools -> Compliance settings -> Metadata logging -> Enabled (keep Prompts & responses logging OFF unless eDiscovery approved), plus export inference_response via Option A (`gcloud logging buckets update _Default --location=global --enable-analytics` + `gcloud logging links create default_logs_link --bucket=_Default --location=global`) OR Option B (`bq mk --dataset <YOUR_PROJECT_ID>:ai_token_analytics` + `gcloud logging sinks create ai-token-usage-bq-sink ... --log-filter=\'logName="projects/<YOUR_PROJECT_ID>/logs/businessaicode.googleapis.com%2Finference_response"\' --use-partitioned-tables`); ' +
      '(3) Cloud Trace Log Analytics link dry-run + rollback (`gcloud logging links create trace_link --bucket=_Trace --location=global --project=<YOUR_PROJECT_ID>`); ' +
      '(4) Configure Project Monthly Spend Cap (Vertex AI aiplatform.googleapis.com / Cloud Run run.googleapis.com) + Single-User Quota Multiplier (1x-10x) in Usage & spend — or if reseller/channel-billed where Cloud Billing per-user caps are unavailable, offer `/admin-user-spend-caps` (server-side cap, applied within minutes); ' +
      '(5) instruct me to click Refresh Live (GCP REST) in Dashboards & Tokenomics to confirm all telemetry pills, Spend Caps, and User Caps.';
    runInAgent(prompt, (sourceKey && titleMap[sourceKey]) || 'Set Up Live Telemetry');
  }

  function renderTelemetrySourcePills(snap) {
    const ls = snap && snap.liveSources;
    const deLocs = ls && ls.discoveryEngine && Array.isArray(ls.discoveryEngine.activeLocations) && ls.discoveryEngine.activeLocations.length
      ? ' (' + ls.discoveryEngine.activeLocations.join(' + ') + ')'
      : '';
    const items = ls
      ? [
          {
            key: 'discoveryEngine',
            label: 'Discovery Engine' + deLocs,
            ok: Boolean(ls.discoveryEngine && ls.discoveryEngine.ok),
            warn: false,
            title: (ls.discoveryEngine && ls.discoveryEngine.status) || ''
          },
          {
            key: 'cloudRunIam',
            label: 'Cloud Run & IAM',
            ok: Boolean(ls.cloudRunIam && ls.cloudRunIam.ok),
            warn: Boolean(ls.cloudRunIam && ls.cloudRunIam.partial),
            title: (ls.cloudRunIam && ls.cloudRunIam.status) || ''
          },
          {
            key: 'traceBigQuery',
            label: ls.traceBigQuery && ls.traceBigQuery.ok
              ? 'Trace -> BQ (' + (ls.traceBigQuery.dataset || '_AllSpans') + ')'
              : 'Trace -> BQ _AllSpans',
            ok: Boolean(ls.traceBigQuery && ls.traceBigQuery.ok),
            warn: true,
            title: (ls.traceBigQuery && ls.traceBigQuery.status) || 'Not linked'
          },
          ...(ls.baicTokenomics ? [{
            key: 'baicTokenomics',
            label: ls.baicTokenomics.ok && ls.baicTokenomics.dataset
              ? 'Tokenomics (' + ls.baicTokenomics.dataset + ')'
              : 'Tokenomics (BAIC)',
            ok: Boolean(ls.baicTokenomics.ok),
            warn: true,
            title: ls.baicTokenomics.status || 'Metadata logging not configured'
          }] : []),
          {
            key: 'billing',
            label: 'Billing',
            ok: Boolean(ls.billing && ls.billing.ok && ls.billing.enabled),
            warn: false,
            title: (ls.billing && ls.billing.status) || ''
          },
          ...(ls.pooledQuota ? [{
            key: 'pooledQuota',
            label: 'Pooled WTU (ratev2)',
            ok: Boolean(ls.pooledQuota.ok),
            warn: true,
            title: ls.pooledQuota.status || 'Cloud Monitoring ratev2 check'
          }] : []),
          ...(ls.userCaps ? [{
            key: 'userCaps',
            label: 'User Caps',
            ok: Boolean(ls.userCaps.ok),
            warn: true,
            title: ls.userCaps.status || 'Not set up'
          }] : [])
        ]
      : [
          { key: 'discoveryEngine', label: 'Discovery Engine', ok: false, warn: true, title: 'Sample baseline — click Refresh Live (GCP REST)' },
          { key: 'cloudRunIam', label: 'Cloud Run & IAM', ok: false, warn: true, title: 'Sample baseline — click Refresh Live (GCP REST)' },
          { key: 'traceBigQuery', label: 'Trace -> BQ _AllSpans', ok: false, warn: true, title: 'Click Refresh Live (GCP REST) to auto-discover _AllSpans' },
          { key: 'baicTokenomics', label: 'Tokenomics (BAIC)', ok: false, warn: true, title: 'Click Refresh Live (GCP REST) to auto-discover inference_response' },
          { key: 'billing', label: 'Billing', ok: false, warn: true, title: 'Sample baseline — click Refresh Live (GCP REST)' },
          { key: 'pooledQuota', label: 'Pooled WTU (ratev2)', ok: false, warn: true, title: 'Click Refresh Live (GCP REST) for Cloud Monitoring ratev2' },
          { key: 'userCaps', label: 'User Caps', ok: false, warn: true, title: 'Click Refresh Live (GCP REST) to check Firestore agy-spend-caps' }
        ];

    const strip = el('div', { id: 'telemetry-sources-strip', className: 'telemetry-sources-strip' }, items.map((item) => {
      const dotCls = item.ok ? 'badge-green' : (ls ? 'badge-amber' : 'badge-neutral');
      const stateWord = item.ok
        ? 'Live'
        : (ls ? (item.key === 'traceBigQuery' ? 'Not Linked' : item.key === 'userCaps' ? 'Not Set Up' : 'Setup Needed') : 'Sample');
      const wrap = el('div', { className: 'telemetry-source-pill', title: item.title }, [
        el('span', { className: 'badge ' + dotCls, text: item.label + ': ' + stateWord })
      ]);
      if (ls && !item.ok) {
        wrap.appendChild(el('button', {
          type: 'button',
          id: 'btn-setup-pill-' + item.key,
          className: 'btn btn-ghost btn-sm',
          text: 'Walk Me Through Setup \u2192',
          onClick: () => openGuidedTelemetrySetup(item.key)
        }));
      }
      return wrap;
    }));
    const corpCa = (STATE && STATE.corpCa) || (snap && snap.telemetryMeta && snap.telemetryMeta.corpCaTrusted
      ? {
          trusted: true,
          corpLoadedPaths: snap.telemetryMeta.corpCaLoadedPaths || [],
          extraCertCount: (snap.telemetryMeta.corpCaLoadedPaths || []).length,
          proxyConfigured: Boolean(snap.telemetryMeta.proxyConfigured),
        }
      : null);
    if (corpCa && corpCa.trusted) {
      const caPaths = Array.isArray(corpCa.corpLoadedPaths) ? corpCa.corpLoadedPaths : [];
      strip.appendChild(el('div', {
        className: 'telemetry-source-pill',
        title: 'Corporate Root CA PEM bundle(s) merged with Node TLS trust store: ' + caPaths.join(', '),
      }, [
        el('span', {
          id: 'corp-ca-trusted-badge',
          className: 'badge badge-green',
          text: 'Corp Root CA Trusted (' + (corpCa.extraCertCount || caPaths.length || 1) + ')',
        }),
      ]));
    }
    if (corpCa && corpCa.proxyConfigured) {
      strip.appendChild(el('div', {
        className: 'telemetry-source-pill',
        title: 'Tunneling GCP REST traffic over configured HTTPS_PROXY (' + (corpCa.proxyHost || 'proxy') + ')',
      }, [
        el('span', {
          id: 'https-proxy-status-badge',
          className: 'badge badge-blue',
          text: 'HTTPS_PROXY Active',
        }),
      ]));
    }
    return strip;
  }

  function renderTelemetryDiagnosticsBoxes(snap) {
    const boxes = [];
    if (LIVE_ERROR) {
      boxes.push(el('div', { id: 'live-telemetry-error-banner', className: 'notice-box warn', style: 'margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;' }, [
        el('span', { text: LIVE_ERROR }),
        el('button', {
          id: 'btn-error-setup-telemetry',
          type: 'button',
          className: 'btn btn-sky btn-sm',
          text: 'Set Up Live Telemetry \u2192',
          onClick: () => openGuidedTelemetrySetup()
        })
      ]));
    }
    const iamDiags = snap && snap.telemetryMeta && Array.isArray(snap.telemetryMeta.iamDiagnostics) ? snap.telemetryMeta.iamDiagnostics : [];
    if (iamDiags.length > 0) {
      boxes.push(el('div', { id: 'live-iam-diagnostics-banner', className: 'notice-box warn', style: 'margin-top:8px;' }, [
        el('strong', { text: 'Live IAM / Telemetry Diagnostics: ' }),
        el('span', { text: iamDiags.slice(0, 2).join(' | ') })
      ]));
    }
    boxes.push(el('div', {
      id: 'telemetry-setup-note',
      className: 'notice-box info',
      style: 'margin-top:8px;font-size:11.5px;'
    }, [
      el('strong', { text: 'Set Up Live Telemetry — IAM & Locked-Down Windows Note: ' }),
      el('span', { text: 'Read-only REST requires roles/viewer + roles/serviceusage.serviceUsageConsumer (for x-goog-user-project quota billing; not in roles/viewer); roles/discoveryengine.viewer omits discoveryengine.licenseConfigs.list and discoveryengine.userStores.listUserLicenses. For locked-down Windows laptops where IT does not want gcloud installed locally, deploy the read-only Admin Dashboards web app on Cloud Run + IAP (single corporate browser URL, SSO via IAP, zero local gcloud/Python/OAuth setup).' })
    ]));
    return boxes;
  }

  function renderDashboards(root) {
    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const pidLabel = hasActiveProject() ? cfg.projectId : (snap.projectId || 'Set Project ID');

    const winSel = el('select', {
      id: 'dash-window-select',
      className: 'select',
      style: 'max-width:128px;',
      'aria-label': 'Live Telemetry Window',
      onChange: (e) => {
        const nextDays = Number(e.target.value) || 30;
        LIVE_WINDOW_DAYS = nextDays;
        if (!snap.sampleData) refreshLiveDashboards(nextDays);
        else render();
      }
    }, [7, 30, 90].map((d) => {
      const opt = el('option', { value: String(d), text: 'Last ' + d + 'd' });
      if (LIVE_WINDOW_DAYS === d) opt.selected = true;
      return opt;
    }));

    // Top Project-Scoped Dashboards Bar
    const toolbarCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:8px;' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Project Analytics & Dashboards · ' + pidLabel }),
          el('p', { className: 'card-sub', text: (snap.sampleData ? 'Labeled Sample Baseline — click Refresh Live (GCP REST) or Set Up Live Telemetry' : 'Live GCP Snapshot (' + snap.generatedAt + ') · Multi-region (global + us)') + ' · Default Deploy Region: ' + (cfg.region || snap.region || 'us-east4') })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' }, [
          winSel,
          el('button', {
            id: 'btn-refresh-live-gcp',
            type: 'button',
            className: 'btn btn-primary btn-sm',
            disabled: LIVE_LOADING,
            text: LIVE_LOADING ? 'Fetching GCP REST...' : 'Refresh Live (GCP REST)',
            onClick: () => refreshLiveDashboards()
          }),
          el('button', {
            id: 'btn-setup-live-telemetry',
            type: 'button',
            className: 'btn btn-sky btn-sm',
            text: 'Set Up Live Telemetry \u2192',
            onClick: () => openGuidedTelemetrySetup()
          }),
          el('button', { type: 'button', className: 'btn btn-sm', text: IMPORT_OPEN ? 'Close Import' : 'Import JSON', onClick: () => { IMPORT_OPEN = !IMPORT_OPEN; render(); } }),
          el('button', { type: 'button', className: 'btn btn-sm', text: 'Deep Audit via Agent \u2192', onClick: () => runInAgent('/admin-adoption-dashboard Collect read-only adoption, developer metrics, Usage & Spend, Managed Users, Data Stores, and IAM hygiene telemetry for project <YOUR_PROJECT_ID> and write the snapshot directly to ~/.gemini/antigravity/plugin_data/agy-admin/snapshots/<YOUR_PROJECT_ID>.json.', 'Adoption Dashboard Deep Audit') }),
          el('button', { id: 'printViewBtn', type: 'button', className: 'btn btn-sm', text: 'Print / Save as PDF', onClick: triggerPrint }),
          el('button', { id: 'downloadHtmlBtn', type: 'button', className: 'btn btn-sm', text: 'Open / Download HTML \u2197', onClick: triggerDownloadHtml })
        ])
      ]),
      renderTelemetrySourcePills(snap),
      ...renderTelemetryDiagnosticsBoxes(snap),
      el('div', { className: 'subtabs', role: 'tablist', style: 'margin-top:10px;' }, [
        { id: 'adoption', label: 'Adoption & Rollout' },
        { id: 'devtools', label: 'Developer Tools & Metrics' },
        { id: 'spend', label: 'Usage & Spend' },
        { id: 'users', label: 'Managed Users' },
        { id: 'datastores', label: 'Data Stores' }
      ].map((st) => el('button', {
        type: 'button',
        className: 'subtab-btn' + (ACTIVE_DASH_SUBTAB === st.id ? ' active' : ''),
        text: st.label,
        onClick: () => { ACTIVE_DASH_SUBTAB = st.id; render(); }
      })))
    ]);

    if (IMPORT_OPEN) {
      const ta = el('textarea', { id: 'import-snapshot-textarea', className: 'textarea', style: 'margin-top:10px;', placeholder: 'Paste read-only metrics JSON snapshot for project ' + pidLabel + '...' });
      toolbarCard.appendChild(el('div', { style: 'margin-top:8px;display:flex;flex-direction:column;gap:8px;' }, [
        ta,
        el('div', { style: 'display:flex;gap:8px;justify-content:flex-end;' }, [
          el('button', {
            type: 'button',
            id: 'btn-save-import-snapshot',
            className: 'btn btn-primary btn-sm',
            text: 'Save Snapshot for ' + pidLabel,
            onClick: async () => {
              let parsed;
              try { parsed = JSON.parse(ta.value.trim()); } catch { showToast('Invalid JSON syntax'); return; }
              try {
                const targetPid = cfg.projectId || (parsed && typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '');
                const res = await fetch('/api/snapshots/import', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ projectId: targetPid, snapshot: parsed })
                });
                const out = await res.json();
                if (!res.ok || !out.ok) { showToast((out && out.error) || 'Import failed'); return; }
                STATE.snapshot = out.snapshot;
                IMPORT_OPEN = false;
                syncSimFromSnapshot();
                render();
                showToast('Imported live snapshot for ' + (out.snapshot && out.snapshot.projectId ? out.snapshot.projectId : targetPid));
              } catch {
                showToast('Import failed');
              }
            }
          })
        ])
      ]));
    }
    root.appendChild(toolbarCard);

    if (ACTIVE_DASH_SUBTAB === 'adoption') renderDashAdoption(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'devtools') renderDashDevTools(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'spend') renderDashUsageSpend(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'users') renderDashManagedUsers(root, snap);
    else if (ACTIVE_DASH_SUBTAB === 'datastores') renderDashDataStores(root, snap);
  }

  function renderDashAdoption(root, snap) {
    const f = snap.funnel || { provisioned: 0, active: 0, mau: 0 };
    const tk = snap.tokenomics || {};
    const z = snap.zones || { zone1LocalPreviews: 0, zone2InternalApps: 0, zone3StagingGraduates: 0 };
    const actPct = pct(f.active, f.provisioned);
    const mauProvPct = pct(f.mau, f.provisioned);
    const mauActPct = pct(f.mau, f.active);

    const z1Note = z.zone1LocalPreviews === null || z.zone1LocalPreviews === undefined
      ? 'Zone 1: Deep Audit'
      : fmtNum(z.zone1LocalPreviews) + ' Zone 1 previews';
    const z3Note = z.zone3StagingGraduates === null || z.zone3StagingGraduates === undefined
      ? 'Zone 3: Deep Audit'
      : fmtNum(z.zone3StagingGraduates) + ' Zone 3 graduates';
    const provSeatNote = (Number(f.trial || tk.trialSeats || 0) > 0)
      ? fmtNum(f.paid ?? tk.paidSeats ?? 0) + ' paid \u00B7 ' + fmtNum(f.trial ?? tk.trialSeats ?? 0) + ' Free Trial'
      : 'Licensed agency baseline';

    root.appendChild(el('section', { className: 'grid-4' }, [
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Provisioned Seats' }),
        el('div', { className: 'kpi-val', text: fmtNum(f.provisioned) }),
        el('div', { className: 'kpi-note', text: provSeatNote })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Assigned / Active Seats' }),
        el('div', { className: 'kpi-val', text: fmtNum(f.active) }),
        el('div', { className: 'kpi-note', text: actPct.toFixed(1) + '% of provisioned' })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Monthly Active Users' }),
        el('div', { className: 'kpi-val ge-green', style: 'font-size:22px;', text: fmtNum(f.mau) }),
        el('div', { className: 'kpi-note', text: mauActPct.toFixed(1) + '% stickiness (MAU / Active)' })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Zone 2 Live IAP Apps' }),
        el('div', { className: 'kpi-val', text: fmtNum(z.zone2InternalApps) }),
        el('div', { className: 'kpi-note', text: z1Note + ' · ' + z3Note })
      ])
    ]));

    // Zero-Clipping Horizontal Track Activation Funnel (Labels & Badges Outside Bars)
    const stages = [
      { name: 'Provisioned Seats', count: f.provisioned, barPct: 100, cls: 'navy', badge: '100.0% Baseline', bCls: 'badge-blue' },
      { name: 'Assigned / Active Seats', count: f.active, barPct: actPct, cls: '', badge: actPct.toFixed(1) + '% of Provisioned', bCls: actPct < 20 ? 'badge-amber' : 'badge-blue' },
      { name: 'Monthly Active Users (MAU)', count: f.mau, barPct: mauProvPct, cls: 'teal', badge: mauProvPct.toFixed(1) + '% Prov. | ' + mauActPct.toFixed(1) + '% of Active', bCls: mauActPct >= 75 ? 'badge-green' : 'badge-amber' }
    ];

    const cohorts = (snap.managedUsers && snap.managedUsers.cohorts) || [];
    const blockers = cohorts.filter((c) => c.provisioned > 1000 && pct(c.active, c.provisioned) < 10);

    const funnelCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Activation Funnel Conversion (Zero-Clipping)' }),
        el('span', { className: 'badge badge-green', text: 'MAU / Active: ' + mauActPct.toFixed(1) + '%' })
      ]),
      el('div', { className: 'bar-list' }, stages.map((st) => el('div', { className: 'bar-row' }, [
        el('div', { className: 'bar-meta' }, [
          el('span', { className: 'bar-label', text: st.name }),
          el('div', { className: 'bar-right' }, [
            el('strong', { text: fmtNum(st.count) }),
            el('span', { className: 'badge ' + st.bCls, text: st.badge })
          ])
        ]),
        el('div', { className: 'bar-track' }, [
          el('div', { className: 'bar-fill ' + st.cls, style: 'width:' + st.barPct.toFixed(1) + '%;' })
        ])
      ])))
    ]);

    if (blockers.length) {
      funnelCard.appendChild(el('div', {
        className: 'notice-box',
        style: 'margin-top:12px;',
        text: 'Activation Blocker (>1,000 seats & <10% active): ' + blockers.map((b) => b.department + ' (' + pct(b.active, b.provisioned).toFixed(1) + '% of ' + fmtNum(b.provisioned) + ')').join(' · ')
      }));
    }

    const zoneCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Three-Zone Portfolio Progression' }),
        el('span', { className: 'badge badge-blue', text: 'Governance Ladder' })
      ]),
      el('div', { className: 'bar-list' }, [
        { label: 'Zone 1: Local Interactive Previews', val: z.zone1LocalPreviews, max: Math.max(1, Number(z.zone1LocalPreviews) || 1), cls: '', note: 'Stage 1 Desktop' },
        { label: 'Zone 2: Governed Cloud Run + IAP Micro-Apps', val: z.zone2InternalApps, max: Math.max(1, (Number(z.zone2InternalApps) || 0) * 3), cls: 'teal', note: 'Team Sandbox' },
        { label: 'Zone 3: Staging+ Production Graduates', val: z.zone3StagingGraduates, max: Math.max(1, Number(z.zone2InternalApps) || 1), cls: 'gold', note: 'Hardened / SI' }
      ].map((r) => {
        const isUnset = r.val === null || r.val === undefined;
        const barW = isUnset ? '0%' : Math.max(6, pct(r.val, r.max)).toFixed(1) + '%';
        return el('div', { className: 'bar-row' }, [
          el('div', { className: 'bar-meta' }, [
            el('span', { className: 'bar-label', text: r.label }),
            el('div', { className: 'bar-right' }, [
              el('strong', { text: isUnset ? 'Deep Audit' : fmtNum(r.val) }),
              el('span', { className: 'badge badge-neutral', text: isUnset ? 'Deep Audit' : r.note })
            ])
          ]),
          el('div', { className: 'bar-track' }, [
            el('div', { className: 'bar-fill ' + r.cls, style: 'width:' + barW + ';' })
          ])
        ]);
      }))
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [funnelCard, zoneCard]));
  }

  function renderDashDevTools(root, snap) {
    const dt = snap.devTools || {};
    const isLiveSnapshot = Boolean(snap && snap.liveSources);

    if (isLiveSnapshot && dt.available === false) {
      root.appendChild(el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', { className: 'card-title', text: 'Cloud Trace -> BigQuery _AllSpans Not Linked' }),
            el('p', { className: 'card-sub', text: dt.error || 'No _AllSpans OTel telemetry table found on this project yet.' })
          ]),
          el('button', {
            type: 'button',
            id: 'btn-unlinked-setup-allspans',
            className: 'btn btn-sky btn-sm',
            text: 'Walk Me Through Setup \u2192',
            onClick: () => openGuidedTelemetrySetup('traceBigQuery')
          })
        ]),
        el('div', { className: 'notice-box info' }, [
          el('strong', { text: 'No placeholder zeros displayed: ' }),
          el('span', { text: 'Link Cloud Trace Log Analytics to a BigQuery dataset (trace_link._AllSpans) or run the dry-run setup prompt above, then click Refresh Live (GCP REST).' })
        ])
      ]));
      return;
    }

    if (isLiveSnapshot && dt.available) {
      const dsName = dt.dataset || 'trace_link';
      root.appendChild(el('div', { style: 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;' }, [
        el('strong', { style: 'font-size:13px;', text: 'Live OTel Developer Telemetry · ' + snap.projectId + '.' + dsName + '._AllSpans (1 GB maxBytesBilled cap)' }),
        el('span', { className: 'badge badge-green', text: 'Last ' + (snap.windowDays || LIVE_WINDOW_DAYS) + 'd (UTC)' })
      ]));

      root.appendChild(el('section', { className: 'grid-4' }, [
        { label: 'Total OTel Spans', val: dt.totalOtelSpans, series: dt.apiCallsSeries, legend: 'Daily Spans', color: '#1a73e8' },
        { label: 'LLM Spans (generate_content)', val: dt.llmSpans, series: dt.dailyTokensSeries, legend: 'Daily LLM Spans', color: '#137333' },
        { label: 'Agent Spans (invoke_agent)', val: dt.agentSpans, series: dt.toolCallsSeries, legend: 'Daily Agent/Tool Spans', color: '#0f766e' },
        { label: 'Tool & MCP Spans', val: (Number(dt.toolSpans) || 0) + (Number(dt.mcpSpans) || 0), series: dt.toolAcceptedSeries, legend: 'MCP: ' + fmtNum(dt.mcpSpans || 0), color: '#c1452c' }
      ].map((c) => el('div', { className: 'card' }, [
        el('div', { className: 'kpi-label', text: c.label }),
        el('div', { className: 'kpi-val ge-green', text: fmtNum(c.val) }),
        buildLineChart(c.series, { legend: c.legend, color: c.color })
      ]))));

      root.appendChild(el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: 'Top OTel Operations (' + dsName + '._AllSpans)' }),
          el('span', { className: 'badge badge-green', text: 'Parameterized Read-Only SQL' })
        ]),
        el('div', { className: 'bar-list' }, (dt.topSkills || []).map((sk) => el('div', { className: 'bar-row' }, [
          el('div', { className: 'bar-meta' }, [
            el('span', { className: 'mono', style: 'font-weight:600;', text: sk.name }),
            el('span', { className: 'bar-right', text: fmtNum(sk.calls) + ' spans' })
          ]),
          el('div', { className: 'bar-track' }, [
            el('div', { className: 'bar-fill', style: 'width:' + Math.max(4, sk.pct) + '%;' })
          ])
        ])))
      ]));
      return;
    }

    const acceptRate = pct(dt.dailyToolCallsAccepted || 0, dt.dailyToolCalls || 1);

    // Time range selector mirroring GE Developer Tools Metrics console
    root.appendChild(el('div', { style: 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;' }, [
      el('strong', { style: 'font-size:13px;', text: 'Active Users (Adoption) — Gemini Enterprise & Antigravity' }),
      el('div', { className: 'chip-row' }, ['1d', '7d', '30d'].map((r) => el('button', {
        type: 'button',
        className: 'chip' + (TIME_RANGE === r ? ' active' : ''),
        text: 'Last ' + r + ' (PT)',
        onClick: () => { TIME_RANGE = r; render(); }
      })))
    ]));

    // 4 Big Green Active User Cards + Mini Time-Series Charts (matches Screenshot 5)
    root.appendChild(el('section', { className: 'grid-4' }, [
      { label: 'Hourly active users (avg)', val: dt.hau, series: dt.hauSeries, legend: 'Hourly Active Users' },
      { label: 'Daily active users (avg)', val: dt.dau, series: dt.dauSeries, legend: 'Daily Active Users' },
      { label: 'Weekly active users (avg)', val: dt.wau, series: dt.wauSeries, legend: 'Weekly Active Users' },
      { label: 'Monthly active users (avg)', val: dt.mau, series: dt.mauSeries, legend: 'Monthly Active Users' }
    ].map((c) => el('div', { className: 'card' }, [
      el('div', { className: 'kpi-label', text: c.label }),
      el('div', { className: 'kpi-val ge-green', text: fmtNum(c.val) }),
      buildLineChart(c.series, { legend: c.legend, color: '#1a73e8' })
    ]))));

    // Token Usage & Context Caching (matches Screenshot 4)
    root.appendChild(el('section', { className: 'grid-2' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'kpi-label', text: 'Total tokens (sum)' }),
        el('div', { className: 'kpi-val ge-green', text: dt.totalTokensSum || '0' }),
        buildLineChart(dt.dailyTokensSeries, { legend: 'Daily Token Usage (M)', suffix: 'M', color: '#1a73e8' }),
        el('div', { style: 'margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;' }, [
          el('span', { className: 'badge badge-green', text: 'Cached: ' + ((dt.tokensByType && dt.tokensByType.cachedPct) || 0) + '%' }),
          el('span', { className: 'badge badge-blue', text: 'Input: ' + ((dt.tokensByType && dt.tokensByType.inputPct) || 0) + '%' }),
          el('span', { className: 'badge badge-neutral', text: 'Output: ' + ((dt.tokensByType && dt.tokensByType.outputPct) || 0) + '%' })
        ])
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'kpi-label', text: 'Context cache hit rate (average)' }),
        el('div', { className: 'kpi-val ge-green', text: (dt.contextCacheHitPct || 0) + '%' }),
        buildLineChart(dt.cacheHitSeries, { legend: 'Daily Context Cache Hit Rate (%)', min: 50, max: 100, suffix: '%', color: '#137333' }),
        el('div', { style: 'margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;' }, [
          el('span', { className: 'badge badge-blue', text: 'Pooled Quota: ' + ((dt.tokensByQuota && dt.tokensByQuota.pooledPct) || 0) + '%' }),
          el('span', { className: 'badge badge-amber', text: 'PayGo Overflow: ' + ((dt.tokensByQuota && dt.tokensByQuota.paygoPct) || 0) + '%' })
        ])
      ])
    ]));

    // Tools & API Calls (matches Screenshot 3)
    root.appendChild(el('section', { className: 'grid-3' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
          el('h3', { className: 'card-title', text: 'Daily API Calls' }),
          el('span', { className: 'badge badge-blue', text: fmtNum(dt.dailyApiCalls) + ' / day' })
        ]),
        buildLineChart(dt.apiCallsSeries, { legend: 'Total Calls', color: '#1a73e8' })
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
          el('h3', { className: 'card-title', text: 'Daily Tool Calls' }),
          el('span', { className: 'badge badge-blue', text: fmtNum(dt.dailyToolCalls) + ' / day' })
        ]),
        buildLineChart(dt.toolCallsSeries, { legend: 'Tool Calls Count', color: '#0f766e' })
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
          el('h3', { className: 'card-title', text: 'Daily Tool Calls Accepted' }),
          el('span', { className: 'badge badge-green', text: acceptRate.toFixed(1) + '% accepted' })
        ]),
        buildLineChart(dt.toolAcceptedSeries, { legend: 'Tool Calls Accepted Count', color: '#137333' })
      ])
    ]));

    // Top Skills Invoked
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Top Antigravity Skills & Slash Commands Invoked' }),
        el('span', { className: 'badge badge-neutral', text: 'Project Scope' })
      ]),
      el('div', { className: 'bar-list' }, (dt.topSkills || []).map((sk) => el('div', { className: 'bar-row' }, [
        el('div', { className: 'bar-meta' }, [
          el('span', { className: 'mono', style: 'font-weight:600;', text: sk.name }),
          el('span', { className: 'bar-right', text: fmtNum(sk.calls) + ' invocations' })
        ]),
        el('div', { className: 'bar-track' }, [
          el('div', { className: 'bar-fill', style: 'width:' + Math.max(4, sk.pct) + '%;' })
        ])
      ])))
    ]));
  }

  function renderDashUsageSpend(root, snap) {
    const us = snap.usageSpend || {};
    root.appendChild(el('div', { className: 'notice-box info' }, [
      el('strong', { text: 'Pooled Quotas (Location: ' + (us.location || 'us') + '): ' }),
      el('span', { text: 'Quotas are pooled per subscription tier and shared by all users in this project. ' + (us.dailyResetNote || '') })
    ]));

    const pooledQuotaSpendNode = buildPooledQuotaPanel(us.pooledQuota, 'pooled-quota-spend-panel');
    if (pooledQuotaSpendNode) root.appendChild(pooledQuotaSpendNode);

    // Pooled Quota Layers matching Screenshot 2
    const layersCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Usage & Pooled Quota Utilization by Layer' }),
        el('span', { className: 'badge badge-blue', text: 'Gemini Enterprise + Coding Tools' })
      ]),
      el('div', { style: 'display:flex;flex-direction:column;gap:14px;' }, (us.pooledLayers || []).map((grp) => el('div', null, [
        el('div', { style: 'font-weight:700;font-size:12px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.03em;margin-bottom:8px;padding-bottom:4px;border-bottom:1px solid var(--border);', text: grp.layer }),
        el('div', { className: 'bar-list' }, (grp.items || []).map((item) => {
          const p = pct(item.used, item.limit);
          const usedStr = item.isCurrency ? (fmtUsd(item.used) + ' of ' + fmtUsd(item.limit) + ' / week') : (fmtNum(item.used) + ' of ' + fmtNum(item.limit) + ' ' + item.unit);
          return el('div', { className: 'bar-row' }, [
            el('div', { className: 'bar-meta' }, [
              el('span', { className: 'bar-label', text: item.name }),
              el('div', { className: 'bar-right' }, [
                el('span', { style: 'color:var(--text-muted);', text: usedStr }),
                el('span', { className: 'badge ' + (p > 80 ? 'badge-amber' : 'badge-blue'), text: p.toFixed(0) + '%' })
              ])
            ]),
            el('div', { className: 'bar-track' }, [
              el('div', { className: 'bar-fill ' + (p > 80 ? 'amber' : ''), style: 'width:' + p.toFixed(1) + '%;' })
            ])
          ]);
        }))
      ])))
    ]);
    root.appendChild(layersCard);

    // Zone 2 Cloud Floor Spend Breakdown
    const budgetPct = pct(us.mtdSpendUsd || 0, us.monthlyBudgetFloorUsd || 1);
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Zone 2 Ring-Fenced Cloud Floor & Service Breakdown' }),
        el('span', { className: 'badge ' + (budgetPct > 85 ? 'badge-amber' : 'badge-green'), text: fmtUsd(us.mtdSpendUsd) + ' / ' + fmtUsd(us.monthlyBudgetFloorUsd) + ' MTD (' + budgetPct.toFixed(0) + '%)' })
      ]),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [el('tr', null, [el('th', { text: 'Service / Layer' }), el('th', { text: 'MTD Spend' }), el('th', { text: 'Notes' })])]),
          el('tbody', null, (us.byService || []).map((s) => el('tr', null, [
            el('td', { style: 'font-weight:600;', text: s.service }),
            el('td', { className: 'mono', text: fmtUsd(s.costUsd) }),
            el('td', { style: 'color:var(--text-muted);', text: s.note })
          ])))
        ])
      ])
    ]));
  }

  function renderDashManagedUsers(root, snap) {
    const mu = snap.managedUsers || {};

    // Gemini Enterprise Licenses Table (matches Screenshot 1)
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Gemini Enterprise Licenses' }),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, [
          el('span', { className: 'badge ' + (mu.autoAssignLicenses ? 'badge-green' : 'badge-neutral'), text: 'Auto-assign: ' + (mu.autoAssignLicenses ? 'ON (' + (mu.autoAssignSubId || '') + ')' : 'OFF') }),
          el('span', { className: 'badge ' + (mu.autoUpdateExpired ? 'badge-blue' : 'badge-neutral'), text: 'Auto-update expired: ' + (mu.autoUpdateExpired ? 'ON' : 'OFF') })
        ])
      ]),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [el('tr', null, [
            el('th', { text: 'Subscription ID' }), el('th', { text: 'Status' }), el('th', { text: 'Tier' }),
            el('th', { text: 'Locations' }), el('th', { text: 'Total' }), el('th', { text: 'Assigned' }), el('th', { text: 'Term Start' }), el('th', { text: 'Renewal' })
          ])]),
          el('tbody', null, (mu.subscriptions || []).map((s) => el('tr', null, [
            el('td', { className: 'mono', text: s.id }),
            el('td', null, [el('span', { className: 'badge ' + (s.status === 'Active' ? 'badge-green' : 'badge-neutral'), text: s.status })]),
            el('td', { text: s.tier + (s.freeTrial ? ' (Trial)' : '') }),
            el('td', null, [el('span', { className: 'badge badge-blue', text: Array.isArray(s.locations) && s.locations.length ? s.locations.join(' + ') : 'global' })]),
            el('td', { text: fmtNum(s.total) }),
            el('td', { text: fmtNum(s.assigned) }),
            el('td', { text: s.start }),
            el('td', { style: 'color:var(--text-muted);', text: s.renewal })
          ])))
        ])
      ])
    ]));

    // Users Filter & Roster (matches Screenshot 1 lower table)
    const users = (mu.users || []).filter((u) => {
      if (USER_STATE_FILTER !== 'all' && u.state.toLowerCase().indexOf(USER_STATE_FILTER) < 0) return false;
      if (!USER_FILTER.trim()) return true;
      return (u.email + ' ' + u.license + ' ' + u.state).toLowerCase().includes(USER_FILTER.trim().toLowerCase());
    });

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Licensed Users & Activity' }),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' }, [
          el('input', {
            id: 'managed-users-filter-input',
            className: 'input',
            style: 'max-width:210px;',
            placeholder: 'Filter email or license...',
            value: USER_FILTER,
            onInput: (e) => { USER_FILTER = e.target.value || ''; render(); }
          }),
          ...['all', 'active', 'dormant'].map((st) => el('button', {
            type: 'button',
            className: 'chip' + (USER_STATE_FILTER === st ? ' active' : ''),
            text: st === 'all' ? 'All' : st === 'active' ? 'Active' : 'Dormant >30d',
            onClick: () => { USER_STATE_FILTER = st; render(); }
          }))
        ])
      ]),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [el('tr', null, [
            el('th', { text: 'Email Address' }), el('th', { text: 'License' }),
            el('th', { text: 'Date Assigned' }), el('th', { text: 'Last Used' }), el('th', { text: 'Status' })
          ])]),
          el('tbody', null, users.map((u) => el('tr', null, [
            el('td', { className: 'mono', text: u.email }),
            el('td', { text: u.license }),
            el('td', { text: u.assigned }),
            el('td', { text: u.lastUsed }),
            el('td', null, [el('span', { className: 'badge ' + (u.state === 'Active' ? 'badge-green' : 'badge-amber'), text: u.state })])
          ])))
        ])
      ])
    ]));
  }

  function renderDashDataStores(root, snap) {
    const stores = snap.dataStores || [];
    const engines = snap.engines || [];
    const globalStores = stores.filter((d) => (d.location || 'global') === 'global').length;
    const usStores = stores.filter((d) => d.location === 'us').length;
    const locNote = usStores > 0 ? ' (' + globalStores + ' global + ' + usStores + ' us)' : '';
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'Connected Data Stores & Grounding Connectors (' + stores.length + locNote + ')' }),
          el('p', { className: 'card-sub', text: 'Queries both locations/global and locations/us Discovery Engine endpoints. Audit SharePoint nested SPWeb subsites, Sites.Selected Read-first permissions, and WIF ACL sync before rollout.' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-sky btn-sm',
          text: 'Run SharePoint Pre-Flight \u2192',
          onClick: () => runInAgent('/admin-sharepoint-preflight Generate the 5-section read-only Windows PowerShell Day-0 SharePoint Data Ingestion pre-flight script for project <YOUR_PROJECT_ID>.', 'SharePoint Pre-Flight')
        })
      ]),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [el('tr', null, [
            el('th', { text: 'Data Store' }), el('th', { text: 'Location' }), el('th', { text: 'Connector' }), el('th', { text: 'Indexed Items' }),
            el('th', { text: 'ACL / Grounding Mode' }), el('th', { text: 'Status' }), el('th', { text: 'Last Sync' })
          ])]),
          el('tbody', null, stores.map((d) => {
            const loc = d.location || 'global';
            return el('tr', null, [
              el('td', { className: 'mono', style: 'font-weight:600;', text: d.name }),
              el('td', null, [el('span', { className: 'badge ' + (loc === 'us' ? 'badge-green' : 'badge-blue'), text: loc })]),
              el('td', { text: d.connector }),
              el('td', { text: d.docs === null || d.docs === undefined ? 'Live API' : fmtNum(d.docs) }),
              el('td', { text: d.aclMode }),
              el('td', null, [el('span', { className: 'badge ' + (d.syncStatus === 'Healthy' ? 'badge-green' : 'badge-amber'), text: d.syncStatus })]),
              el('td', { style: 'color:var(--text-muted);', text: d.lastSync })
            ]);
          }))
        ])
      ])
    ]));

    if (engines.length > 0) {
      const globalEng = engines.filter((e) => (e.location || 'global') === 'global').length;
      const usEng = engines.filter((e) => e.location === 'us').length;
      root.appendChild(el('section', { className: 'card', id: 'dash-engines-card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', { className: 'card-title', text: 'Discovery Engine Apps / Engines (' + engines.length + ' · ' + globalEng + ' global + ' + usEng + ' us)' }),
            el('p', { className: 'card-sub', text: 'Project-wide inventory across locations/global and locations/us linked to your data stores.' })
          ]),
          el('span', { className: 'badge badge-blue', text: 'Multi-Region Union' })
        ]),
        el('div', { className: 'table-wrap' }, [
          el('table', null, [
            el('thead', null, [el('tr', null, [
              el('th', { text: 'Engine / App' }), el('th', { text: 'Location' }), el('th', { text: 'Solution Type' }), el('th', { text: 'Linked Stores' })
            ])]),
            el('tbody', null, engines.map((e) => {
              const loc = e.location || 'global';
              return el('tr', null, [
                el('td', { className: 'mono', style: 'font-weight:600;', text: e.displayName }),
                el('td', null, [el('span', { className: 'badge ' + (loc === 'us' ? 'badge-green' : 'badge-blue'), text: loc })]),
                el('td', { text: e.solutionType || '-' }),
                el('td', { className: 'mono', text: fmtNum(e.dataStoreCount || 0) })
              ]);
            }))
          ])
        ])
      ]));
    }
  }

  function renderSecurityTab(root) {
    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const sec = snap.security || {};
    const auditDone = Boolean(snap.auditCompleted);
    const pidLabel = hasActiveProject() ? cfg.projectId : (snap.projectId || 'Set Project ID');

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Security & Compliance Posture · ' + pidLabel }),
          el('p', { className: 'card-sub', text: auditDone ? 'Verified from live imported project audit snapshot.' : 'Showing baseline guardrails (Audit Pending) — run a read-only drift audit to verify live state.' })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
          el('button', {
            type: 'button',
            id: 'btn-security-refresh-live',
            className: 'btn btn-sm',
            disabled: LIVE_LOADING,
            text: LIVE_LOADING ? 'Fetching GCP REST...' : 'Refresh Live (GCP REST)',
            onClick: () => refreshLiveDashboards()
          }),
          el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: 'Run 5-Point IAM Audit \u2192', onClick: () => runInAgent('/admin-iam-drift-audit Run a read-only 5-point IAM, Service Account key, and Cloud Run IAP posture audit on project <YOUR_PROJECT_ID>.', '5-Point IAM Audit') }),
          el('button', { type: 'button', className: 'btn btn-sm', text: 'Check WIF Pools (Err 701) \u2192', onClick: () => runInAgent('/admin-wif-entra-setup List existing Workforce Identity Pools for project <YOUR_PROJECT_ID> org read-only and verify 1-provider IAP compliance.', 'WIF Pool Check') })
        ])
      ]),
      el('div', { className: 'grid-3' }, [
        { k: 'CMEK Encryption', v: sec.cmekStatus || 'Pending Check', ok: auditDone },
        { k: 'Authentication (WIF)', v: sec.authMode || 'Pending Check', ok: auditDone && sec.wifPoolSingleProvider },
        { k: 'Resource Access Control', v: sec.resourceAccessControl || 'Pending Check', ok: auditDone && sec.orgPoliciesEnforced }
      ].map((p) => el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: p.k }),
        el('div', { style: 'font-weight:700;font-size:13.5px;margin:5px 0;', text: p.v }),
        el('span', { className: 'badge ' + (p.ok ? 'badge-green' : 'badge-amber'), text: p.ok ? 'Verified' : 'Pending Live Audit' })
      ])))
    ]));

    const keysPending = Boolean(sec.userManagedSaKeysPending);
    const checks = [
      { name: 'Primitive Roles (roles/owner, roles/editor)', val: sec.primitiveRoles, ok: auditDone && sec.primitiveRoles === 0, target: '0 bindings' },
      { name: 'Default Compute SA on Cloud Run', val: sec.defaultComputeSaServices, ok: auditDone && sec.defaultComputeSaServices === 0, target: '0 services' },
      { name: 'Unauthenticated Cloud Run Endpoints', val: sec.unauthenticatedServices, ok: auditDone && sec.unauthenticatedServices === 0, target: '0 allUsers' },
      { name: 'User-Managed SA JSON Keys', val: keysPending ? 'Run /admin-iam-drift-audit' : sec.userManagedSaKeys, ok: auditDone && !keysPending && sec.userManagedSaKeys === 0, pendingOverride: keysPending, target: '0 keys' },
      { name: 'Org Policies (allowedIngress & Domain Sharing)', val: sec.orgPoliciesEnforced ? 'Configured' : 'Missing', ok: auditDone && sec.orgPoliciesEnforced, target: 'Enforced' },
      { name: 'SharePoint Sites.Selected Least-Privilege', val: sec.sharepointReadOnly ? 'Read-Only Default' : 'Elevated', ok: auditDone && sec.sharepointReadOnly, target: 'Read-First' }
    ];

    root.appendChild(el('section', { className: 'grid-2' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: '6-Point Security Control Matrix' }),
          el('span', { className: 'badge ' + (auditDone ? 'badge-green' : 'badge-amber'), text: auditDone ? 'Live Audit' : 'Pending Audit' })
        ]),
        el('div', { className: 'table-wrap' }, [
          el('table', null, [
            el('thead', null, [el('tr', null, [el('th', { text: 'Control' }), el('th', { text: 'Observed' }), el('th', { text: 'Status' })])]),
            el('tbody', null, checks.map((c) => {
              const showPending = !auditDone || c.pendingOverride;
              return el('tr', null, [
                el('td', { style: 'font-weight:600;', text: c.name }),
                el('td', { className: 'mono', text: auditDone ? String(c.val) : 'Pending (' + c.target + ')' }),
                el('td', null, [el('span', { className: 'badge ' + (showPending ? 'badge-amber' : c.ok ? 'badge-green' : 'badge-red'), text: showPending ? 'Pending' : c.ok ? 'PASS' : 'ACTION' })])
              ]);
            }))
          ])
        ])
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: 'Zone 2 Cloud Run + IAP Service Inventory' }),
          el('span', { className: 'badge badge-blue', text: (sec.cloudRunServices || []).length + ' Services' })
        ]),
        el('div', { className: 'table-wrap' }, [
          el('table', null, [
            el('thead', null, [el('tr', null, [el('th', { text: 'Service' }), el('th', { text: 'Runtime SA' }), el('th', { text: 'Auth' }), el('th', { text: 'Posture' })])]),
            el('tbody', null, (sec.cloudRunServices || []).map((s) => el('tr', null, [
              el('td', { className: 'mono', style: 'font-weight:600;', text: s.name }),
              el('td', { className: 'mono', style: 'font-size:10.5px;', text: s.sa }),
              el('td', { text: s.auth }),
              el('td', null, [el('span', { className: 'badge ' + (s.status === 'Compliant' ? 'badge-green' : 'badge-amber'), text: s.status })])
            ])))
          ])
        ])
      ])
    ]));
  }

  function renderTokenomicsTab(root) {
    const cfg = (STATE && STATE.config) || {};
    const snap = (STATE && STATE.snapshot) || {};
    const tk = snap.tokenomics || {};
    const baic = tk.baicSummary || {};
    const ge = tk.geSummary || {};
    const caps = tk.spendCaps || {};
    const pidLabel = hasActiveProject() ? cfg.projectId : (snap.projectId || 'Set Project ID');

    const paidSeats = Number(tk.paidSeats !== undefined ? tk.paidSeats : (tk.isTrialOnly ? 0 : (tk.seats || 0)));
    const trialSeats = Number(tk.trialSeats || 0);
    const isTrialOnly = Boolean(tk.isTrialOnly || (paidSeats === 0 && trialSeats > 0));
    const listPupm = Number(tk.listPupmUsd || 30);
    const paidPoolUsd = Number(tk.pooledQuotaUsd || (paidSeats * listPupm));

    const combinedTokens = Number(baic.totalTokens || 0) + Number(ge.totalTokens || 0);
    const cachePct = baic.available ? Number(baic.cacheHitPct || 0) : 0;
    const estPaygUsd = Number(baic.estPaygUsd !== undefined ? baic.estPaygUsd : (tk.mtdPoolBurnUsd || 0));
    const cacheSavingsUsd = Number(baic.estCacheSavingsUsd || 0);

    const claudeTokens = Number(tk.claudeTokens || baic.anthropic3pTokens || 0);
    const claudeCalls = Number(tk.claudeCalls || baic.anthropic3pCalls || 0);
    const claudePaygUsd = Number(tk.claudePaygoUsd || baic.anthropic3pPaygUsd || 0);

    const capStatus = String(caps.status || 'sample');
    const aiCap = caps.aiCap || null;
    const runCap = caps.cloudRunCap || null;

    const perUsers = Array.isArray(tk.perUserBreakdown) ? tk.perUserBreakdown : [];
    const userCaps = tk.userCaps || {};
    const userCapsBillingTz = String(userCaps.billingTimezone || 'America/Los_Angeles');
    const currentUtcMonth = String(userCaps.currentMonth || new Date().toISOString().slice(0, 7));
    const rawUserCapRows = Array.isArray(userCaps.rows) ? userCaps.rows : [];
    const userCapRows = rawUserCapRows.filter((r) => String(r.month || '') === currentUtcMonth);
    const userCapsConfigured = Boolean(userCaps.configured || userCaps.available);
    const userCapsModeRaw = String(userCaps.mode || '').toLowerCase();
    const userCapsMode = (userCapsModeRaw === 'monitor' || userCapsModeRaw === 'enforce') ? userCapsModeRaw : 'unknown';
    const userCapsDefaultCapUsd = typeof userCaps.monthlyCapUsd === 'number' && Number.isFinite(userCaps.monthlyCapUsd) && userCaps.monthlyCapUsd > 0
      ? userCaps.monthlyCapUsd
      : null;
    const userCapsWeeklyCapUsd = typeof userCaps.weeklyQuotaCapUsd === 'number' && Number.isFinite(userCaps.weeklyQuotaCapUsd) && userCaps.weeklyQuotaCapUsd > 0
      ? userCaps.weeklyQuotaCapUsd
      : null;
    const userCapsBackend = String(userCaps.enforcementBackend || '');
    const userCapsAdminUnblockEnabled = Boolean(userCaps.adminUnblockEnabled);
    const userCapsUpdatedAt = String(userCaps.updatedAt || '');
    const userCapsUpdatedMs = userCapsUpdatedAt ? Date.parse(userCapsUpdatedAt) : NaN;
    const userCapsServiceStale = userCapsConfigured && (
      userCaps.stale === true ||
      (Number.isFinite(userCapsUpdatedMs) && (Date.now() - userCapsUpdatedMs) > 15 * 60 * 1000) ||
      ((userCapsMode === 'monitor' || userCapsMode === 'enforce') && !Number.isFinite(userCapsUpdatedMs))
    );
    const userCapsCappedCount = userCapRows.filter((r) => String(r.state || '').toLowerCase() === 'capped').length;
    const userCapsUsdTotal = Number(userCapRows.reduce((acc, r) => acc + Number(r.usd || 0), 0).toFixed(2));
    const userCapsTokensTotal = userCapRows.reduce((acc, r) => acc + Number(r.tokens || 0), 0);
    const userCapsWtuTotal = userCapRows.reduce((acc, r) => acc + Number(r.wtu || 0), 0);
    const formatCapUsd = (n) => (Number.isInteger(n) ? fmtUsd(n) : fmtUsdExact(n));
    const userCapsSummaryLine = !userCapsConfigured
      ? 'User caps: Not set up'
      : userCapsMode === 'enforce'
      ? 'User caps (' + currentUtcMonth + '): ' + fmtNum(userCapRows.length) + ' user(s) (' + fmtNum(userCapsCappedCount) + ' capped) \u00B7 blocking is on' + (userCapsServiceStale ? ' \u00B7 service not reporting' : '')
      : userCapsMode === 'monitor'
      ? 'User caps (' + currentUtcMonth + '): ' + fmtNum(userCapRows.length) + ' user(s) \u00B7 metering only (nobody is blocked)' + (userCapsServiceStale ? ' \u00B7 service not reporting' : '')
      : 'User caps (' + currentUtcMonth + '): ' + fmtNum(userCapRows.length) + ' user(s) \u00B7 mode unknown' + (userCapsServiceStale ? ' \u00B7 service not reporting' : '');

    // Header bar with Refresh Live + 1-click Tokenomics Setup button + Telemetry Status Strip
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:4px;' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Tokenomics, Per-User Metering & Spend Caps \u00B7 ' + pidLabel }),
          el('p', {
            className: 'card-sub',
            text: (snap.sampleData
              ? 'Labeled Sample Baseline \u2014 click Refresh Live (GCP REST) or Set Up Per-User Token Logging'
              : 'Live Telemetry (' + (snap.generatedAt || '') + ') \u00B7 Official counting: totalTokenCount is authoritative (cached is subset of prompt)')
          })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' }, [
          el('button', {
            type: 'button',
            id: 'btn-tokenomics-refresh-live',
            className: 'btn btn-primary btn-sm',
            disabled: LIVE_LOADING,
            text: LIVE_LOADING ? 'Fetching GCP REST...' : 'Refresh Live (GCP REST)',
            onClick: () => refreshLiveDashboards()
          }),
          el('button', {
            type: 'button',
            id: 'btn-setup-tokenomics-logging',
            className: 'btn btn-sky btn-sm',
            'data-cta': 'setup-tokenomics-logging',
            text: 'Set Up Per-User Token Logging & Spend Caps \u2192',
            onClick: openTokenomicsLoggingSetup
          })
        ])
      ]),
      renderTelemetrySourcePills(snap),
      ...(LIVE_ERROR ? [el('div', { id: 'tokenomics-live-error-banner', className: 'notice-box warn', style: 'margin-top:8px;' }, [el('span', { text: LIVE_ERROR })])] : [])
    ]));

    // Billing & Quota Notice
    root.appendChild(el('div', { className: 'notice-box' }, [
      el('strong', { text: 'Important Billing & Counting Rules (' + pidLabel + '): ' }),
      el('span', { text: '1P Gemini Frontier models run inside pooled paid seat quotas; Free Trial seats carry $0 paid pool. 3P Anthropic Claude is OFF by default and billed separately PayGo at list price (0% FSP discount). Never add cachedContentTokenCount onto promptTokenCount (totalTokenCount is authoritative).' })
    ]));

    // 4 Upgraded Tokenomics KPI Cards
    const seatKpiTitle = isTrialOnly ? 'Free Trial Seat Pool' : 'Paid vs Trial Seat Pool';
    const seatKpiVal = isTrialOnly
      ? '$0 Paid (' + fmtNum(trialSeats) + ' Trial)'
      : fmtUsd(paidPoolUsd);
    const seatKpiNote = isTrialOnly
      ? fmtNum(trialSeats) + ' Free Trial seat(s) active \u00B7 $0 paid pool (no inflated PUPM claim)'
      : fmtNum(paidSeats) + ' paid \u00D7 ' + fmtUsd(listPupm) + ' PUPM' + (trialSeats > 0 ? ' \u00B7 ' + fmtNum(trialSeats) + ' Free Trial' : '');

    const effectiveCombinedTokens = combinedTokens > 0 ? combinedTokens : userCapsTokensTotal;
    let tokensKpiVal = effectiveCombinedTokens > 0 ? fmtCompactTokens(effectiveCombinedTokens) : ((snap.devTools && snap.devTools.totalTokensSum) || 'Not Configured');
    let tokensKpiNote = baic.available
      ? 'BAIC ' + fmtCompactTokens(baic.totalTokens) + ' (' + cachePct + '% cache hit) \u00B7 Est. PayGo ' + fmtUsdExact(estPaygUsd) + (cacheSavingsUsd > 0 ? ' \u00B7 Cache saved ~' + fmtUsdExact(cacheSavingsUsd) : '') + (ge.totalTokens > 0 ? ' | GE ' + fmtCompactTokens(ge.totalTokens) : '')
      : (userCapsTokensTotal > 0
          ? 'Firestore User Caps (' + currentUtcMonth + '): ' + fmtCompactTokens(userCapsTokensTotal) + ' tokens \u00B7 ' + fmtNum(userCapsWtuTotal) + ' WTU \u00B7 ' + currentUtcMonth + ' MTD ' + fmtUsdExact(userCapsUsdTotal)
          : (ge.totalTokens > 0
              ? 'GE _AllSpans ' + fmtCompactTokens(ge.totalTokens) + ' \u00B7 Enable Metadata logging for BAIC cache stats'
              : 'Enable Metadata logging -> BQ + Trace _AllSpans for live tokens'));

    const anthropicVal = (claudeTokens > 0 || claudePaygUsd > 0)
      ? fmtUsdExact(claudePaygUsd)
      : (tk.allow3pModels ? 'Enabled ($0.00)' : '$0.00 (1P First)');
    const anthropicNote = (claudeTokens > 0 || claudeCalls > 0)
      ? fmtCompactTokens(claudeTokens) + ' tokens \u00B7 ' + fmtNum(claudeCalls) + ' 3P calls (provider != Google)'
      : '0 live 3P Anthropic calls detected (billed outside 1P pool)';

    let capVal = 'Check Pending';
    let capNote = 'Single-User Limit: 1x\u201310x Multiplier (Usage & spend -> Quotas)';
    if (capStatus === 'ok') {
      if (aiCap || runCap) {
        capVal = aiCap ? fmtUsd(aiCap.amountUsd) + '/mo AI Cap' : fmtUsd(runCap.amountUsd) + '/mo Run Cap';
        capNote = 'AI: ' + (aiCap ? fmtUsd(aiCap.amountUsd) + ' (' + aiCap.spendCapState + ')' : 'None') +
          ' \u00B7 Run: ' + (runCap ? fmtUsd(runCap.amountUsd) + ' (' + runCap.spendCapState + ')' : 'None') +
          ' \u00B7 User Cap: 1x\u201310x';
      } else {
        capVal = 'No Project Cap';
        capNote = '0 project budgets found \u00B7 Reseller? Use /admin-user-spend-caps';
      }
    } else if (capStatus === 'api-disabled') {
      capVal = 'Budget API OFF';
      capNote = 'Enable billingbudgets.googleapis.com \u00B7 Reseller? /admin-user-spend-caps';
    } else if (capStatus === 'permission-denied') {
      capVal = 'Viewer Needed';
      capNote = 'Budgets API denied \u00B7 Reseller billing? Use /admin-user-spend-caps';
    } else if (capStatus === 'no-billing') {
      capVal = 'No Billing Linked';
      capNote = 'Link Cloud Billing \u00B7 Reseller? Use /admin-user-spend-caps';
    }

    root.appendChild(el('section', { className: 'grid-4' }, [
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: seatKpiTitle }),
        el('div', { className: 'kpi-val ' + (isTrialOnly ? '' : 'ge-green'), style: 'font-size:20px;', text: seatKpiVal }),
        el('div', { className: 'kpi-note', text: seatKpiNote })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: 'Combined Tokens & Cache' }),
        el('div', { className: 'kpi-val ge-green', style: 'font-size:20px;', text: tokensKpiVal }),
        el('div', { className: 'kpi-note', text: tokensKpiNote })
      ]),
      el('div', { className: 'kpi-card' }, [
        el('div', { className: 'kpi-label', text: '3P Anthropic Spend & Tokens' }),
        el('div', { className: 'kpi-val', style: 'font-size:20px;', text: anthropicVal }),
        el('div', { className: 'kpi-note', text: anthropicNote })
      ]),
      el('div', { className: 'kpi-card', id: 'tokenomics-spend-caps-kpi' }, [
        el('div', { className: 'kpi-label', text: 'Project Spend Caps & User Limit' }),
        el('div', { className: 'kpi-val', style: 'font-size:20px;', text: capVal }),
        el('div', { className: 'kpi-note', text: capNote }),
        el('div', {
          id: 'kpi-user-caps-line',
          className: 'kpi-note',
          style: 'margin-top:4px;padding-top:4px;border-top:1px dashed var(--border);',
          text: userCapsSummaryLine
        })
      ])
    ]));

    function buildUserCapsCardNode(isZeroRetentionFallback) {
      const modeBadgeCls = !userCapsConfigured
        ? 'badge-amber'
        : userCapsMode === 'enforce'
        ? 'badge-green'
        : userCapsMode === 'monitor'
        ? 'badge-amber'
        : 'badge-neutral';
      const modeBadgeText = !userCapsConfigured
        ? 'Not Set Up'
        : userCapsMode === 'enforce'
        ? 'Blocking ON (enforce)'
        : userCapsMode === 'monitor'
        ? 'Metering Only \u00B7 Nobody Blocked'
        : 'Mode: unknown';
      const modeNoticeCls = userCapsServiceStale
        ? 'warn'
        : userCapsMode === 'enforce'
        ? 'info'
        : 'warn';
      const modeBaseMsg = userCapsMode === 'enforce'
        ? 'Blocking is on (ENFORCEMENT_MODE=enforce): users over cap are added to the deny group (server-side cap, applied within minutes).'
        : userCapsMode === 'monitor'
        ? 'Metering only (ENFORCEMENT_MODE=monitor): the service is counting spend and nobody is blocked. Set ENFORCEMENT_MODE=enforce after verifying monthly totals.'
        : 'Service mode is unknown (status/service missing or 404 — older service build). Blocking status cannot be confirmed from status/service.';
      const modeNoticeText = userCapsServiceStale
        ? (modeBaseMsg + ' Service not reporting (status/service updatedAt is more than 15 minutes old).')
        : modeBaseMsg;
      return el('section', { className: 'card', id: 'tokenomics-user-caps-card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', {
              className: 'card-title',
              text: isZeroRetentionFallback
                ? 'Per-User Spend & User Caps (' + currentUtcMonth + ' PT · Firestore Fallback)'
                : 'Server-Side Per-User Spend Caps (' + currentUtcMonth + ' PT · Firestore agy-spend-caps)'
            }),
            el('p', {
              className: 'card-sub',
              text: isZeroRetentionFallback
                ? 'Log-based per-user rows are empty; showing billing cycle ' + currentUtcMonth + ' (' + userCapsBillingTz + ') agy-spend-caps totals. Server-side cap, applied within minutes; metadata-only logging (no prompts, code or responses; includes each user\'s email).'
                : 'Billing cycle ' + currentUtcMonth + ' (' + userCapsBillingTz + ') only \u2014 server-side cap, applied within minutes. Metadata-only logging (no prompts, code or responses; includes each user\'s email).'
            })
          ]),
          el('div', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;' }, [
            el('span', { id: 'badge-user-caps-mode', className: 'badge ' + modeBadgeCls, text: modeBadgeText }),
            userCapsConfigured
              ? el('span', { className: 'badge badge-blue', text: currentUtcMonth + ' \u00B7 ' + fmtNum(userCapRows.length) + ' user(s)' })
              : null,
            userCapsWeeklyCapUsd
              ? el('span', { id: 'user-caps-weekly-badge', className: 'badge badge-neutral', text: 'Weekly pool cap ' + formatCapUsd(userCapsWeeklyCapUsd) })
              : null,
            userCapsBackend
              ? el('span', { className: 'badge badge-neutral', text: 'Backend: ' + userCapsBackend })
              : null,
            userCapsAdminUnblockEnabled
              ? el('span', { className: 'badge badge-blue', text: 'POST /admin/unblock Enabled' })
              : null,
            userCapsServiceStale
              ? el('span', { id: 'badge-user-caps-stale', className: 'badge badge-red', text: 'Service not reporting' })
              : null,
            !userCapsConfigured
              ? el('button', {
                  type: 'button',
                  id: 'btn-user-caps-setup',
                  className: 'btn btn-sky btn-sm',
                  'data-cta': 'setup-user-caps',
                  text: 'Set Up User Caps \u2192',
                  onClick: openResellerUserSpendCapsSetup
                })
              : null
          ])
        ]),
        userCapsConfigured
          ? el('div', { id: 'user-caps-mode-banner', className: 'notice-box ' + modeNoticeCls, style: 'margin-bottom:8px;', text: modeNoticeText })
          : null,
        userCapRows.length > 0
          ? el('div', { className: 'table-wrap' }, [
              el('table', { id: 'tokenomics-user-caps-table' }, [
                el('thead', null, [el('tr', null, [
                  el('th', { text: 'User' }),
                  el('th', { text: 'Month' }),
                  el('th', { text: 'Spend vs default cap (' + currentUtcMonth + ')' }),
                  el('th', { text: 'Weekly Pool' }),
                  el('th', { text: 'Overage / 3P' }),
                  el('th', { text: 'Cap State' }),
                  el('th', { text: 'Tokens / WTU / Calls' }),
                  el('th', { text: 'Updated' })
                ])]),
                el('tbody', null, userCapRows.map((r) => {
                  const st = String(r.state || 'ok').toLowerCase();
                  const stCls = st === 'capped' ? 'badge-red' : st === 'cooldown' ? 'badge-amber' : 'badge-green';
                  const stLabel = st === 'capped' ? 'capped' : st === 'cooldown' ? 'cooldown' : 'ok';
                  const rawUsd = Number(r.usd || 0);
                  const resetOffsetMonthly = Number(r.resetOffsetMonthlyUsd || 0);
                  const effUsd = r.effectiveMonthlyUsd !== undefined && Number.isFinite(Number(r.effectiveMonthlyUsd))
                    ? Number(r.effectiveMonthlyUsd)
                    : Math.max(0, rawUsd - resetOffsetMonthly);
                  const spendText = userCapsDefaultCapUsd
                    ? (fmtUsdExact(effUsd) + ' of ' + formatCapUsd(userCapsDefaultCapUsd))
                    : fmtUsdExact(effUsd);
                  const spendNodes = [el('div', { className: 'mono', style: 'font-weight:700;', text: spendText })];
                  if (resetOffsetMonthly > 0) {
                    spendNodes.push(el('div', {
                      className: 'mono',
                      style: 'font-size:10.5px;color:var(--text-muted);',
                      text: 'Hist: ' + fmtUsdExact(rawUsd) + ' \u00B7 Reset -' + fmtUsdExact(resetOffsetMonthly),
                    }));
                  }
                  const weeklyUsd = Number(r.weeklyInQuotaUsd || 0);
                  const weeklyText = userCapsWeeklyCapUsd
                    ? (fmtUsdExact(weeklyUsd) + ' / ' + formatCapUsd(userCapsWeeklyCapUsd))
                    : (weeklyUsd > 0 ? fmtUsdExact(weeklyUsd) : '--');
                  const overageUsd = Number(r.overageUsd || 0);
                  const thirdPartyUsd = Number(r.thirdPartyUsd || 0);
                  const overageText = overageUsd > 0 || thirdPartyUsd > 0
                    ? (fmtUsdExact(overageUsd) + (thirdPartyUsd > 0 ? ' (3P ' + fmtUsdExact(thirdPartyUsd) + ')' : ''))
                    : '$0.00';
                  const capReason = String(r.capReason || '').toLowerCase();
                  const stampText = r.updatedAt ? String(r.updatedAt).slice(0, 16).replace('T', ' ') : '-';
                  return el('tr', null, [
                    el('td', { className: 'mono', style: 'font-weight:600;', text: r.user }),
                    el('td', { className: 'mono', text: r.month || '-' }),
                    el('td', null, spendNodes),
                    el('td', { className: 'mono', text: weeklyText }),
                    el('td', { className: 'mono', text: overageText }),
                    el('td', null, [
                      el('span', { className: 'badge ' + stCls, text: stLabel }),
                      capReason && (st === 'capped' || st === 'cooldown')
                        ? el('div', { style: 'font-size:10px;color:var(--text-muted);', text: capReason })
                        : null,
                      r.cooldownUntil ? el('div', { style: 'font-size:10px;color:var(--text-muted);', text: 'Until ' + String(r.cooldownUntil).slice(0, 16).replace('T', ' ') }) : null
                    ]),
                    el('td', { className: 'mono', text: fmtCompactTokens(r.tokens) + ' \u00B7 ' + fmtNum(r.wtu) + ' WTU \u00B7 ' + fmtNum(r.calls) + ' calls' }),
                    el('td', { className: 'mono', style: 'font-size:11px;color:var(--text-muted);', text: stampText })
                  ]);
                }))
              ])
            ])
          : el('div', { className: 'notice-box info', text: userCapsConfigured ? ('Firestore agy-spend-caps/usage has 0 user records for ' + currentUtcMonth + ' yet.') : 'User Caps Not Set Up \u2014 deploy /admin-user-spend-caps on reseller-billed projects to meter per-user spend and cap state without Cloud Logging retention.' })
      ]);
    }

    const pooledQuotaTokCard = buildPooledQuotaPanel(tk.pooledQuota, 'pooled-quota-tokenomics-card');
    if (pooledQuotaTokCard) {
      root.appendChild(pooledQuotaTokCard);
    }

    // Per-User Token, WTU & Est. Cost Leaderboard OR Firestore User Caps Fallback OR Setup Readiness Card
    if (perUsers.length > 0) {
      const srcLabel = baic.mode === 'bq-export'
        ? (baic.dataset + '.businessaicode_googleapis_com_inference_response')
        : baic.mode === 'bq-all-logs'
        ? (baic.dataset + '._AllLogs (BAIC inference_response)')
        : baic.mode === 'cloud-logging-live'
        ? 'Cloud Logging entries:list (Live Probe)'
        : 'Sample Baseline';
      root.appendChild(el('section', { className: 'card', id: 'tokenomics-per-user-card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', { className: 'card-title', text: 'Per-User Token, WTU & Est. Cost Leaderboard' }),
            el('div', { className: 'tok-meta-strip' }, [
              el('span', { className: 'badge ' + (snap.sampleData ? 'badge-neutral' : 'badge-green'), text: srcLabel }),
              el('span', { className: 'badge badge-blue', text: fmtNum(baic.uniqueUsers || perUsers.length) + ' user(s) \u00B7 ' + fmtNum(baic.totalCalls || 0) + ' calls \u00B7 ' + fmtNum(baic.totalSessions || 0) + ' sessions' }),
              el('span', { className: 'badge badge-amber', text: fmtNum(baic.totalWtu || 0) + ' WTU \u00B7 Est. Cache Savings ~' + fmtUsdExact(cacheSavingsUsd) })
            ])
          ]),
          el('span', { className: 'badge badge-neutral', text: 'Metadata-only logging (no prompts, code or responses; includes each user\'s email)' })
        ]),
        baic.probeNote
          ? el('div', { className: 'notice-box info', style: 'margin-bottom:8px;', text: baic.probeNote })
          : null,
        el('div', { className: 'table-wrap' }, [
          el('table', null, [
            el('thead', null, [el('tr', null, [
              el('th', { text: 'User' }),
              el('th', { text: 'Provider' }),
              el('th', { text: 'Models & Surfaces' }),
              el('th', { text: 'Calls / Sess' }),
              el('th', { text: 'Input (Cached)' }),
              el('th', { text: 'Output / Thoughts' }),
              el('th', { text: 'Total Tokens' }),
              el('th', { text: 'WTU / Est. PayGo' })
            ])]),
            el('tbody', null, perUsers.map((u) => {
              const prov = u.provider || 'Google';
              const provCls = String(prov).toLowerCase() === 'google' ? 'badge-blue' : 'badge-amber';
              const modelStr = (u.models || []).slice(0, 4).join(', ') + ((u.models || []).length > 4 ? ' +' + ((u.models || []).length - 4) : '');
              const surfStr = (u.surfaces || []).join(', ');
              const quotaStr = (u.quotaTypes || []).join(', ');
              return el('tr', null, [
                el('td', { className: 'mono', style: 'font-weight:600;', text: u.user }),
                el('td', null, [el('span', { className: 'badge ' + provCls, text: prov })]),
                el('td', null, [
                  el('div', { className: 'mono', style: 'font-size:11px;', text: modelStr || '-' }),
                  el('div', { style: 'font-size:10.5px;color:var(--text-muted);', text: surfStr || '-' })
                ]),
                el('td', { className: 'mono', text: fmtNum(u.calls) + ' / ' + fmtNum(u.sessions) }),
                el('td', { className: 'mono', text: fmtCompactTokens(u.inputTokens) + ' (' + (u.cacheHitPct || 0) + '% cached)' }),
                el('td', { className: 'mono', text: fmtCompactTokens(u.outputTokens) + ' / ' + fmtCompactTokens(u.thoughtsTokens) }),
                el('td', { className: 'mono', style: 'font-weight:700;', text: fmtCompactTokens(u.totalTokens) }),
                el('td', null, [
                  el('div', { className: 'mono', style: 'font-weight:600;', text: fmtNum(u.wtu) + ' WTU \u00B7 ' + fmtUsdExact(u.estPaygUsd) }),
                  quotaStr ? el('div', { style: 'font-size:10px;color:var(--text-muted);', text: quotaStr }) : null
                ])
              ]);
            }))
          ])
        ])
      ]));
      if (userCapsConfigured) {
        root.appendChild(buildUserCapsCardNode(false));
      }
    } else if (userCapRows.length > 0) {
      root.appendChild(buildUserCapsCardNode(true));
    } else {
      root.appendChild(el('section', { className: 'card', id: 'tokenomics-setup-readiness' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h3', { className: 'card-title', text: 'Per-User Tokenomics Setup Readiness' }),
            el('p', { className: 'card-sub', text: 'Zero businessaicode.googleapis.com/inference_response records or Firestore User Caps found on this project yet. Keep Prompts & responses OFF.' })
          ]),
          el('button', {
            type: 'button',
            id: 'btn-readiness-setup-tokenomics',
            className: 'btn btn-sky btn-sm',
            text: 'Set Up Per-User Token Logging & Spend Caps \u2192',
            onClick: openTokenomicsLoggingSetup
          })
        ]),
        el('div', { className: 'tok-readiness-list' }, [
          { title: '1. BAIC BQ Inference Table', desc: 'Checked project datasets for businessaicode_googleapis_com_inference_response', badge: 'Not Found' },
          { title: '2. Log Analytics _AllLogs', desc: 'Checked Log Analytics buckets for log_id = businessaicode.../inference_response', badge: 'Not Linked' },
          { title: '3. Cloud Logging Live Probe', desc: 'Checked logging.googleapis.com/v2/entries:list (last ' + (snap.windowDays || LIVE_WINDOW_DAYS) + 'd)', badge: '0 Entries' },
          { title: '4. Firestore User Caps', desc: 'Checked agy-spend-caps/documents/usage for reseller server-side caps', badge: 'Not Set Up' }
        ].map((item) => el('div', { className: 'tok-readiness-item' }, [
          el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:6px;' }, [
            el('strong', { style: 'font-size:12px;', text: item.title }),
            el('span', { className: 'badge badge-amber', text: item.badge })
          ]),
          el('div', { style: 'font-size:11px;color:var(--text-muted);', text: item.desc })
        ])))
      ]));
      if (snap && !snap.sampleData) {
        root.appendChild(buildUserCapsCardNode(false));
      }
    }

    // Project Spend Caps & Single-User Quota Limit Card
    const capStatusBadgeCls = capStatus === 'ok' && (aiCap || runCap)
      ? 'badge-green'
      : capStatus === 'no-billing' ? 'badge-red' : 'badge-amber';
    const showResellerCapPointer = capStatus === 'permission-denied' || capStatus === 'no-billing' || capStatus === 'api-disabled' || (capStatus === 'ok' && !aiCap && !runCap);
    root.appendChild(el('section', { className: 'card', id: 'tokenomics-spend-caps-card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'Project Spend Caps & Single-User Quota Controls' }),
          el('p', { className: 'card-sub', text: 'Read-only check of billingbudgets.googleapis.com + Gemini Enterprise Usage & spend guardrails (for reseller-billed projects where Cloud Billing per-user caps are unavailable, use /admin-user-spend-caps).' })
        ]),
        el('div', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;' }, [
          el('span', { className: 'badge ' + capStatusBadgeCls, text: capStatus === 'ok' ? 'Budgets API Live' : capStatus.toUpperCase() }),
          el('button', {
            type: 'button',
            id: 'btn-spend-caps-reseller-setup',
            className: 'btn btn-sky btn-sm',
            'data-cta': 'setup-reseller-user-caps',
            text: 'Reseller User Caps (/admin-user-spend-caps) \u2192',
            onClick: openResellerUserSpendCapsSetup
          })
        ])
      ]),
      showResellerCapPointer
        ? el('div', { className: 'notice-box warn', id: 'reseller-spend-caps-pointer', style: 'margin-bottom:10px;' }, [
            el('strong', { text: 'Reseller-billed project or Budgets API unavailable: ' }),
            el('span', { text: 'Use /admin-user-spend-caps for a server-side per-user cap, applied within minutes (log sink -> Pub/Sub -> Cloud Run -> Firestore -> group -> IAM deny policy). Stores the user\'s email and usage totals; never prompts, code or responses.' })
          ])
        : null,
      el('div', { className: 'tok-cap-grid' }, [
        el('div', { className: 'tok-cap-item' }, [
          el('div', { className: 'kpi-label', text: 'AI / GE / 3P Claude Cap (Vertex AI)' }),
          el('div', { style: 'font-weight:700;font-size:14px;', text: aiCap ? fmtUsd(aiCap.amountUsd) + ' / mo \u00B7 ' + aiCap.spendCapState : (capStatus === 'api-disabled' ? 'Enable billingbudgets.googleapis.com' : 'Not Configured') }),
          el('div', { style: 'font-size:11px;color:var(--text-muted);', text: aiCap ? aiCap.displayName + ' (aiplatform.googleapis.com)' : 'Service: services/C7E2-9256-1C43 (aiplatform.googleapis.com)' })
        ]),
        el('div', { className: 'tok-cap-item' }, [
          el('div', { className: 'kpi-label', text: 'Zone 2 Cloud Run Floor Cap' }),
          el('div', { style: 'font-weight:700;font-size:14px;', text: runCap ? fmtUsd(runCap.amountUsd) + ' / mo \u00B7 ' + runCap.spendCapState : (capStatus === 'api-disabled' ? 'Enable billingbudgets.googleapis.com' : 'Not Configured') }),
          el('div', { style: 'font-size:11px;color:var(--text-muted);', text: runCap ? runCap.displayName + ' (run.googleapis.com)' : 'Service: services/152E-C115-5142 (run.googleapis.com)' })
        ]),
        el('div', { className: 'tok-cap-item' }, [
          el('div', { className: 'kpi-label', text: 'Single-User Quota Limit' }),
          el('div', { style: 'font-weight:700;font-size:14px;', text: tk.singleUserQuotaMultiplier || '1x\u201310x Multiplier' }),
          el('div', { style: 'font-size:11px;color:var(--text-muted);', text: 'GE Console -> Usage & spend -> Quotas (or /admin-user-spend-caps for reseller)' })
        ])
      ]),
      el('div', {
        id: 'spend-caps-card-user-caps-line',
        style: 'margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);font-size:11.5px;color:var(--text-muted);',
        text: userCapsSummaryLine + (userCapsDefaultCapUsd ? (' \u00B7 Default cap: ' + formatCapUsd(userCapsDefaultCapUsd) + '/mo') : '')
      })
    ]));

    // Interactive What-If Floor & Quota Estimator + 3P Model Governance Matrix
    const simPoolUsd = SIM.seats * SIM.pupm;
    const simActiveUsers = Math.max(1, Math.round(SIM.seats * (SIM.activePct / 100)));
    const simCostPerActive = SIM.cloudFloor / simActiveUsers;

    const simCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Floor-First Commercial & Quota Simulator' }),
        el('span', { className: 'badge ' + (isTrialOnly ? 'badge-amber' : 'badge-blue'), text: isTrialOnly ? 'Trial Snapshot · Scenario Model' : 'Interactive Estimate' })
      ]),
      el('div', { style: 'display:flex;flex-direction:column;gap:10px;' }, [
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Paid Licensed Seats (Scenario)' }), el('strong', { text: fmtNum(SIM.seats) })]),
          el('input', { id: 'sim-seats-range', type: 'range', min: '20', max: '10000', step: '20', value: SIM.seats, onInput: (e) => { SIM.seats = Number(e.target.value); render(); } })
        ]),
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Active Builder %' }), el('strong', { text: SIM.activePct + '% (' + fmtNum(simActiveUsers) + ' builders)' })]),
          el('input', { id: 'sim-active-range', type: 'range', min: '5', max: '100', step: '1', value: SIM.activePct, onInput: (e) => { SIM.activePct = Number(e.target.value); render(); } })
        ]),
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Ring-Fenced Zone 2 Cloud Floor (Monthly)' }), el('strong', { text: fmtUsd(SIM.cloudFloor) + ' / mo' })]),
          el('input', { id: 'sim-floor-range', type: 'range', min: '500', max: '25000', step: '250', value: SIM.cloudFloor, onInput: (e) => { SIM.cloudFloor = Number(e.target.value); render(); } })
        ]),
        el('div', { className: 'notice-box info' }, [
          el('div', { style: 'font-weight:700;margin-bottom:3px;', text: 'Modeled Paid Quota: ' + fmtUsd(simPoolUsd) + ' / mo  |  Zone 2 Floor / Active Builder: $' + simCostPerActive.toFixed(2) }),
          el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: 'Anchor Day-1 activation inside paid pooled seats + ring-fenced floor before expanding into multi-year FSP or GCP commits.' })
        ])
      ])
    ]);

    const modelsCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'AI Developer Tools \u2014 3P Model Posture (Read-Only)' }),
          el('p', { className: 'card-sub', text: 'Default policy: 1P Gemini Frontier first; enable 3P models only on explicit budget approval.' })
        ]),
        el('button', { type: 'button', className: 'btn btn-sm', text: 'Run _AllSpans Check \u2192', onClick: () => runInAgent('/admin-model-lifecycle Run the read-only Cloud Trace _AllSpans SQL query on project <YOUR_PROJECT_ID> to inventory active models.', '_AllSpans Model Check') })
      ]),
      el('div', { style: 'border:1px solid var(--border);border-radius:9px;overflow:hidden;' }, (tk.thirdPartyModels || []).map((m) => el('div', { className: 'toggle-row' }, [
        el('span', { text: m.name }),
        el('div', { style: 'display:flex;align-items:center;gap:8px;' }, [
          el('span', { style: 'font-size:11px;color:var(--text-muted);', text: m.enabled ? 'ON (PayGo)' : 'OFF' }),
          el('span', { className: 'toggle-pill' + (m.enabled ? ' on' : '') })
        ])
      ])))
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [simCard, modelsCard]));

    // Combined Bottom Model Utilization Card (BOTH Antigravity BAIC + GE _AllSpans)
    const allModels = [];
    if (Array.isArray(tk.baicModels) && tk.baicModels.length) allModels.push(...tk.baicModels);
    if (Array.isArray(tk.geModels) && tk.geModels.length) allModels.push(...tk.geModels);
    if (allModels.length === 0 && Array.isArray(tk.models)) allModels.push(...tk.models);

    const maxScaleVal = Math.max(1, ...allModels.map((m) => Number(m.totalTokens || ((m.inputTokens || 0) + (m.outputTokens || 0)) || m.calls || 0)));
    root.appendChild(el('section', { className: 'card', id: 'tokenomics-model-utilization' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'Multi-Model Utilization (Antigravity BAIC + GE _AllSpans)' }),
          el('p', { className: 'card-sub', text: 'Surfaces both Antigravity inference_response models and Gemini Enterprise OTel _AllSpans models with exact input/output tokens and cache hit %.' })
        ]),
        el('span', { className: 'badge badge-green', text: allModels.length + ' Model Series' })
      ]),
      el('div', { className: 'bar-list' }, allModels.map((m) => {
        const tokSum = Number(m.totalTokens || ((m.inputTokens || 0) + (m.outputTokens || 0)) || 0);
        const scaleMetric = tokSum > 0 ? tokSum : Number(m.calls || 0);
        const isBaic = String(m.source || '').includes('BAIC');
        const metricParts = [fmtNum(m.calls || 0) + ' calls'];
        if (m.inputTokens || m.outputTokens) {
          metricParts.push('In ' + fmtCompactTokens(m.inputTokens || 0));
          metricParts.push('Out ' + fmtCompactTokens(m.outputTokens || 0));
        }
        if (isBaic) {
          metricParts.push((m.cacheHitPct || 0) + '% cache');
          if (m.estPaygUsd > 0) metricParts.push(fmtUsdExact(m.estPaygUsd));
        }
        return el('div', { className: 'bar-row' }, [
          el('div', { className: 'bar-meta' }, [
            el('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' }, [
              el('span', { className: 'mono', style: 'font-weight:700;', text: m.model }),
              m.source ? el('span', { className: 'badge ' + (isBaic ? 'badge-blue' : 'badge-neutral'), text: m.source }) : null,
              m.provider && String(m.provider).toLowerCase() !== 'google'
                ? el('span', { className: 'badge badge-amber', text: m.provider })
                : null
            ]),
            el('div', { className: 'bar-right' }, [
              el('strong', { className: 'mono', style: 'font-size:11.5px;', text: metricParts.join(' \u00B7 ') }),
              el('span', { className: 'badge ' + (String(m.status || '').includes('Setup') ? 'badge-amber' : 'badge-green'), text: m.status || 'Live' })
            ])
          ]),
          el('div', { className: 'bar-track' }, [
            el('div', { className: 'bar-fill ' + (isBaic ? 'navy' : 'teal'), style: 'width:' + Math.max(scaleMetric > 0 ? 4 : 0, pct(scaleMetric, maxScaleVal)).toFixed(1) + '%;' })
          ])
        ]);
      }))
    ]));
  }

  function renderPermissionsTab(root) {
    const cfg = (STATE && STATE.config) || {};
    const tiers = (STATE && STATE.roleTiers) || [];
    const filtered = tiers.filter((r) => ACTIVE_ROLE_TIER === 'all' || r.tier === ACTIVE_ROLE_TIER);
    const pid = hasActiveProject() ? cfg.projectId : '<YOUR_PROJECT_ID>';

    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Permissions, Security Groups & Org Policy Guardrails' }),
          el('p', { className: 'card-sub', text: 'Strict Least-Privilege is the default profile: resource-scoped actAs on agyapp-runtime only, zero permanent iam.serviceAccountAdmin for deployers, mandatory Org Policies.' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          text: 'Dry-Run Bootstrap Plan \u2192',
          onClick: () => runInAgent('/admin-project-bootstrap Inspect project <YOUR_PROJECT_ID> (region <YOUR_REGION>) read-only and print the strict least-privilege dry-run provisioning plan.', 'Dry-Run Bootstrap Plan')
        })
      ]),
      el('div', { className: 'chip-row', style: 'margin-bottom:10px;' }, [
        { id: 'strict', label: 'Strict Least-Privilege (Default)' },
        { id: 'sandbox', label: 'Zone 2 Sandbox (Non-Prod Only)' },
        { id: 'bootstrap', label: 'IT Bootstrap-Only (JIT / PAM)' },
        { id: 'all', label: 'All Tiers' }
      ].map((t) => el('button', {
        type: 'button',
        className: 'chip' + (ACTIVE_ROLE_TIER === t.id ? ' active' : ''),
        text: t.label,
        onClick: () => { ACTIVE_ROLE_TIER = t.id; render(); }
      }))),
      el('div', { className: 'table-wrap' }, [
        el('table', null, [
          el('thead', null, [el('tr', null, [el('th', { text: 'Role / Org Policy' }), el('th', { text: 'Profile Tier' }), el('th', { text: 'Purpose & Scope Boundary' })])]),
          el('tbody', null, filtered.map((r) => el('tr', null, [
            el('td', { className: 'mono', style: 'font-weight:600;', text: r.role }),
            el('td', null, [el('span', { className: 'badge ' + (r.tier === 'strict' ? 'badge-green' : r.tier === 'sandbox' ? 'badge-blue' : 'badge-amber'), text: r.group })]),
            el('td', { style: 'color:var(--text-muted);', text: r.scope })
          ])))
        ])
      ])
    ]));

    // Shared Runtime Service Account Card
    root.appendChild(el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Pre-Bound Shared Runtime Service Account' }),
        el('span', { className: 'badge badge-green', text: 'Replaces Default Compute SA' })
      ]),
      el('div', { className: 'mono', style: 'margin-bottom:6px;font-weight:600;', text: 'agyapp-runtime@' + pid + '.iam.gserviceaccount.com' }),
      el('div', { style: 'font-size:12px;color:var(--text-muted);', text: 'Data-plane roles only: roles/datastore.user, roles/cloudsql.client, roles/cloudsql.instanceUser, roles/bigquery.jobUser, roles/bigquery.dataViewer. Deployer group receives roles/iam.serviceAccountUser scoped strictly to this single SA resource.' })
    ]));

    // Collapsible Layer 3 Zero-Code Customer Config Export (replaces removed User Handoff tab)
    const l3Card = el('section', { className: 'card' }, [
      el('div', { className: 'card-head', style: 'margin-bottom:' + (LAYER3_OPEN ? '10px' : '0') + ';' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: 'Layer 3 Zero-Code Customer Config (MDM / Drive Template)' }),
          el('p', { className: 'card-sub', text: 'Export validated agency-config.json (Intune / Jamf / GPO) and Antigravity Templates config for /deploy-cloudrun.' })
        ]),
        el('button', { type: 'button', className: 'btn btn-sm', text: LAYER3_OPEN ? 'Hide Config Generator' : 'Configure & Export', onClick: () => { LAYER3_OPEN = !LAYER3_OPEN; render(); } })
      ])
    ]);

    if (LAYER3_OPEN) {
      const fProj = el('input', { id: 'layer3-proj-input', className: 'input', value: hasActiveProject() ? cfg.projectId : '', placeholder: 'my-agency-project-id' });
      const fReg = el('input', { id: 'layer3-reg-input', className: 'input', value: cfg.region || 'us-east4', placeholder: 'us-east4' });
      const fDom = el('input', { id: 'layer3-dom-input', className: 'input', value: cfg.domain || '', placeholder: 'agency.gov' });
      const fGrp = el('input', { id: 'layer3-grp-input', className: 'input', value: cfg.groupEmail || '', placeholder: 'agy-cloudrun-deployers@agency.gov' });
      const preview = el('pre', { className: 'pre-code', id: 'layer3-json-preview' });

      const refreshPreview = () => {
        const pVal = fProj.value.trim() || '<YOUR_PROJECT_ID>';
        const dVal = (fDom.value.trim() || '<YOUR_DOMAIN>').replace(/^@/, '');
        preview.textContent = JSON.stringify({
          schemaVersion: '1.0',
          org: { displayName: 'Public Sector Agency', domain: dVal },
          gcp: {
            defaultProjectId: pVal,
            region: fReg.value.trim() || 'us-east4',
            accessMode: 'iap',
            authorizedPrincipal: 'group:' + (fGrp.value.trim() || 'agy-cloudrun-deployers@' + dVal),
            runtimeServiceAccount: 'agyapp-runtime@' + pVal + '.iam.gserviceaccount.com',
            createServiceAccountIfMissing: false,
            securityProfile: 'strict-least-privilege'
          }
        }, null, 2);
      };
      [fProj, fReg, fDom, fGrp].forEach((i) => i.addEventListener('input', refreshPreview));
      refreshPreview();

      l3Card.appendChild(el('div', { className: 'grid-2', style: 'margin-bottom:10px;' }, [
        el('label', null, [el('div', { className: 'kpi-label', text: 'GCP Project ID' }), fProj]),
        el('label', null, [el('div', { className: 'kpi-label', text: 'Region' }), fReg]),
        el('label', null, [el('div', { className: 'kpi-label', text: 'Identity Domain' }), fDom]),
        el('label', null, [el('div', { className: 'kpi-label', text: 'Authorized Deployer Security Group' }), fGrp])
      ]));
      l3Card.appendChild(preview);
      l3Card.appendChild(el('div', { style: 'display:flex;gap:8px;justify-content:flex-end;margin-top:8px;' }, [
        el('button', {
          type: 'button',
          id: 'btn-layer3-copy',
          className: 'btn btn-sm',
          text: 'Copy JSON',
          onClick: async () => {
            const copied = await copyTextSafely(preview.textContent);
            showToast(copied ? 'Copied Layer 3 agency-config.json' : 'Copy blocked by host — select JSON above manually');
          }
        }),
        el('button', {
          type: 'button',
          id: 'btn-layer3-save',
          className: 'btn btn-primary btn-sm',
          text: 'Validate & Save Locally',
          onClick: async () => {
            try {
              const res = await fetch('/api/layer3/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  projectId: fProj.value.trim(),
                  region: fReg.value.trim(),
                  domain: fDom.value.trim(),
                  groupEmail: fGrp.value.trim(),
                  accessMode: 'iap',
                  profile: 'strict-least-privilege'
                })
              });
              const out = await res.json();
              if (!res.ok || !out.ok) { showToast((out && out.error) || 'Validation failed'); return; }
              STATE.config = out.config;
              renderProjectHeader();
              showToast('Saved validated Layer 3 config & Antigravity Templates');
            } catch {
              showToast('Could not save Layer 3 config');
            }
          }
        })
      ]));
    }
    root.appendChild(l3Card);
  }

  function switchTab(nextTab) {
    ACTIVE_TAB = nextTab;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tab') === ACTIVE_TAB);
    });
    render();
  }

  function render() {
    const root = document.getElementById('view-root');
    if (!root || !STATE) return;
    const active = document.activeElement;
    const focusId = active && active.id ? active.id : '';
    const selStart = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    const selEnd = active && typeof active.selectionEnd === 'number' ? active.selectionEnd : null;

    root.textContent = '';
    if (ACTIVE_TAB === 'admin') renderAdminHome(root);
    else if (ACTIVE_TAB === 'playbooks') renderPlaybooks(root);
    else if (ACTIVE_TAB === 'dashboards') renderDashboards(root);
    else if (ACTIVE_TAB === 'security') renderSecurityTab(root);
    else if (ACTIVE_TAB === 'tokenomics') renderTokenomicsTab(root);
    else if (ACTIVE_TAB === 'permissions') renderPermissionsTab(root);

    if (focusId) {
      const nextEl = document.getElementById(focusId);
      if (nextEl && typeof nextEl.focus === 'function') {
        nextEl.focus();
        if (selStart !== null && typeof nextEl.setSelectionRange === 'function') {
          try { nextEl.setSelectionRange(selStart, selEnd !== null ? selEnd : selStart); } catch {}
        }
      }
    }
  }

  function init() {
    if (window.AGYClawyLive && typeof window.AGYClawyLive.init === 'function') {
      window.AGYClawyLive.init({
        getState: () => STATE,
        onRender: render,
        apiGet: async (url) => {
          const fn = window.sidecar && window.sidecar.fetch ? window.sidecar.fetch : window.fetch.bind(window);
          const r = await fn(url, { method: 'GET' });
          if (!r.ok) throw new Error(await r.text());
          return r.json();
        },
        apiPost: async (url, bodyObj) => {
          const fn = window.sidecar && window.sidecar.fetch ? window.sidecar.fetch : window.fetch.bind(window);
          const r = await fn(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyObj || {}),
          });
          const txt = await r.text();
          let parsed = null;
          try { parsed = JSON.parse(txt); } catch {}
          if (!r.ok || (parsed && parsed.ok === false && parsed.error)) {
            throw new Error((parsed && parsed.error) || txt || 'Request failed');
          }
          return parsed || { ok: true };
        },
        dispatchPrompt: (prompt, title) => runInAgent(prompt, title),
        showToast,
      });
    }
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab') || 'admin'));
    });
    const pillBtn = document.getElementById('btn-project-pill');
    if (pillBtn) pillBtn.addEventListener('click', () => { PROJECT_DRAWER_OPEN = !PROJECT_DRAWER_OPEN; renderProjectHeader(); });
    const themeBtn = document.getElementById('btn-theme');
    if (themeBtn && !themeBtn.__agyBound) {
      themeBtn.__agyBound = true;
      themeBtn.addEventListener('click', () => {
        if (typeof window.__toggleAgyTheme === 'function') {
          window.__toggleAgyTheme();
          return;
        }
        const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
        document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
        if (document.documentElement.classList) {
          document.documentElement.classList.toggle('dark', dark);
        }
        themeBtn.textContent = dark ? '\u2600\uFE0F' : '\uD83C\uDF19';
      });
    }
    const refBtn = document.getElementById('btn-refresh');
    if (refBtn) refBtn.addEventListener('click', () => { loadState(); showToast('Reloaded local state & gcloud configs'); });
    loadState();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
