/* Cloud Admin Dashboards Browser Client (Zero Unsafe DOM Sinks, Zero Inline Styles, Strict CSP Safe) */
(function () {
  'use strict';

  const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
  const PRIVACY_NOTICE = "Metadata-only logging (no prompts, code or responses; includes each user's email)";

  const state = {
    projectId: '',
    windowDays: 30,
    activeTab: 'adoption',
    loading: false,
    error: '',
    snapshot: null,
    config: null,
    darkMode: false,
    maskEmails: false,
    userSearch: '',
    userFilter: 'all',
    runFilter: 'all',
    unblockModal: null, // { row, capReason, submitting, error, reasonInput }
    sim: {
      seats: 250,
      activePct: 60,
      pupm: 30,
      cloudFloor: 3500,
    },
  };

  let toastTimer = null;
  let countdownTimer = null;

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) {
        if (val === null || val === undefined || val === false) continue;
        if (key === 'className') {
          node.className = String(val);
        } else if (key === 'text') {
          node.textContent = String(val);
        } else if (key === 'value') {
          node.value = String(val);
        } else if (key === 'disabled' && val === true) {
          node.disabled = true;
        } else if (key.startsWith('on') && typeof val === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else {
          node.setAttribute(key, String(val));
        }
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child === null || child === undefined || child === false) continue;
        if (typeof child === 'string' || typeof child === 'number') {
          node.appendChild(document.createTextNode(String(child)));
        } else {
          node.appendChild(child);
        }
      }
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) {
        if (val === null || val === undefined) continue;
        node.setAttribute(key, String(val));
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child) node.appendChild(child);
      }
    }
    return node;
  }

  function showToast(msg) {
    const node = document.getElementById('toast');
    if (!node) return;
    node.textContent = String(msg || '');
    node.classList.add('visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.classList.remove('visible');
    }, 3200);
  }

  function pct(part, total) {
    const p = Number(part || 0);
    const t = Number(total || 0);
    if (!Number.isFinite(p) || !Number.isFinite(t) || t <= 0) return 0;
    return Math.max(0, Math.min(100, (p / t) * 100));
  }

  function fmtNum(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '0';
    return Math.round(n).toLocaleString('en-US');
  }

  function fmtOptNum(val, fallback) {
    if (val === null || val === undefined) return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : fallback;
  }

  function fmtUsd(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '$0';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function fmtUsdExact(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '$0.00';
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtCompactTokens(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }

  function displayEmail(raw) {
    const str = String(raw || '-');
    if (!state.maskEmails || !str.includes('@')) return str;
    const at = str.indexOf('@');
    const local = str.slice(0, at);
    const domain = str.slice(at);
    const prefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    return prefix + '***' + domain;
  }

  function formatCountdownText(resetAtIso) {
    if (!resetAtIso) return 'No active 7d reset clock';
    const targetMs = Date.parse(resetAtIso);
    if (!Number.isFinite(targetMs)) return 'Reset time unavailable';
    const diffMs = targetMs - Date.now();
    if (diffMs <= 0) return 'Window expired (awaiting next request)';
    const totalMins = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMins / 1440);
    const hours = Math.floor((totalMins % 1440) / 60);
    const mins = totalMins % 60;
    return 'Resets in ' + days + 'd ' + hours + 'h ' + mins + 'm';
  }

  function formatResetClockDisplay(resetAtIso) {
    if (!resetAtIso) return '—';
    const d = new Date(resetAtIso);
    if (Number.isNaN(d.getTime())) return String(resetAtIso);
    let ptStr = '';
    try {
      ptStr = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      }).format(d);
    } catch {
      ptStr = '';
    }
    const utcStr = d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    return ptStr ? ptStr + ' (' + utcStr + ')' : utcStr;
  }

  function refreshLiveCountdowns() {
    document.querySelectorAll('[data-reset-at]').forEach((node) => {
      const iso = node.getAttribute('data-reset-at') || '';
      if (iso) {
        node.textContent = formatCountdownText(iso);
      }
    });
  }

  function formatBackendBadge(backend) {
    const b = String(backend || '').trim().toLowerCase();
    if (b === 'iam_deny_policy') return { text: 'Backend: WIF-Native IAM Deny Policy', cls: 'badge-green' };
    if (b === 'auto') return { text: 'Backend: Auto (Cloud Identity + WIF IAM Deny)', cls: 'badge-blue' };
    if (b === 'cloud_identity_group') return { text: 'Backend: Cloud Identity Group + Deny Policy', cls: 'badge-blue' };
    return { text: 'Backend: Cloud Identity Group (v1 default)', cls: 'badge-neutral' };
  }

  function buildOrgWtuPoolCard(snap) {
    const pool = (snap.tokenomics && snap.tokenomics.orgWtuPool) || (snap.usageSpend && snap.usageSpend.orgWtuPool) || {};
    const plus = pool.enterprisePlus || { tierId: 'enterprise_plus', label: 'Enterprise Plus', available: false };
    const std = pool.enterpriseStandard || { tierId: 'enterprise_standard', label: 'Enterprise Standard', available: false };
    const tiers = [plus, std];

    const headBadge = pool.ok
      ? el('span', { className: 'badge badge-green', text: 'Cloud Monitoring ratev2 (7d)' })
      : el('span', { className: 'badge badge-amber', text: 'Monitoring Unavailable' });

    return el('section', { className: 'card', id: 'org-wtu-pool-card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Org Pooled Quota % & Floating 7-Day WTU Reset Clock' }),
          el('p', {
            className: 'card-sub',
            text: 'Live Cloud Monitoring ratev2 weekly regional WTU net_usage vs limit (expired windows where window_start_time + 7d <= now are excluded).',
          }),
        ]),
        headBadge,
      ]),
      !pool.ok && pool.error
        ? el('p', { className: 'card-sub', text: pool.error })
        : el(
            'div',
            { className: 'grid-2' },
            tiers.map((t) => {
              const isPlus = t.tierId === 'enterprise_plus';
              if (!t.available) {
                return el('div', { className: 'wtu-tier-box' }, [
                  el('div', { className: 'bar-meta' }, [
                    el('span', { className: 'bar-label', text: t.label + ' Weekly Regional WTU Pool' }),
                    el('span', { className: 'badge badge-neutral', text: 'No Active 7d Telemetry' }),
                  ]),
                  el('div', {
                    className: 'muted-cell',
                    text:
                      t.expiredWindowCount > 0
                        ? t.expiredWindowCount + ' expired window(s) filtered · no active 7d bucket currently open.'
                        : 'No ratev2 series returned in the last 7 days for this tier.',
                  }),
                ]);
              }
              const pctVal = t.usedPct !== null && t.usedPct !== undefined ? Number(t.usedPct) : 0;
              const barVariant = pctVal >= 85 ? 'amber' : isPlus ? 'navy' : 'teal';
              const badgeCls = pctVal >= 85 ? 'badge-red' : pctVal >= 65 ? 'badge-amber' : 'badge-green';
              const countdownNode = el('span', {
                className: 'wtu-countdown',
                'data-reset-at': t.resetAt || '',
                text: formatCountdownText(t.resetAt),
              });
              return el('div', { className: 'wtu-tier-box' }, [
                el('div', { className: 'bar-meta' }, [
                  el('span', { className: 'bar-label', text: t.label + ' Weekly Regional WTU Pool' }),
                  el('div', { className: 'bar-right' }, [
                    el('span', { className: 'badge badge-neutral', text: (t.locations && t.locations.length ? t.locations.join(', ') : 'global') }),
                    el('span', {
                      className: 'badge ' + badgeCls,
                      text: t.usedPct !== null ? pctVal.toFixed(2) + '% used' : 'Usage Active',
                    }),
                  ]),
                ]),
                buildProgressBar(pctVal, barVariant),
                el('div', { className: 'bar-meta' }, [
                  el('span', {
                    className: 'mono strong-cell',
                    text: fmtNum(t.netUsageWtu) + ' / ' + fmtNum(t.limitWtu) + ' WTU',
                  }),
                  el('span', {
                    className: 'muted-cell',
                    text:
                      (t.remainingWtu !== null ? fmtNum(t.remainingWtu) + ' WTU remaining · ' : '') +
                      t.activeWindowCount +
                      ' active window(s)' +
                      (t.expiredWindowCount > 0 ? ' (' + t.expiredWindowCount + ' expired filtered)' : ''),
                  }),
                ]),
                el('div', { className: 'wtu-clock-row' }, [
                  countdownNode,
                  el('span', { className: 'mono', text: 'Next Reset: ' + formatResetClockDisplay(t.resetAt) }),
                ]),
              ]);
            })
          ),
    ]);
  }

  function buildProgressBar(valuePct, variant) {
    const clamped = Math.max(0, Math.min(100, Number(valuePct || 0)));
    return el('progress', {
      className: 'bar-progress' + (variant ? ' ' + variant : ''),
      max: '100',
      value: clamped.toFixed(1),
    });
  }

  function buildLineChart(series, opts) {
    const vals = Array.isArray(series) && series.length ? series.map((v) => Number(v) || 0) : [0, 0];
    const w = 340;
    const h = 112;
    const padL = 8;
    const padR = 40;
    const padT = 12;
    const padB = 18;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxVal = Math.max((opts && opts.max) || 1, ...vals);
    const minVal = (opts && typeof opts.min === 'number') ? opts.min : 0;
    const span = Math.max(0.0001, maxVal - minVal);
    const strokeColor = (opts && opts.color) || '#0b57d0';

    const gridLines = [];
    for (let i = 0; i <= 2; i++) {
      const y = padT + (plotH * i) / 2;
      const tickVal = maxVal - (span * i) / 2;
      gridLines.push(
        svgEl('line', {
          x1: padL,
          y1: y.toFixed(1),
          x2: padL + plotW,
          y2: y.toFixed(1),
          stroke: '#c2cedf',
          'stroke-opacity': '0.5',
          'stroke-width': '1',
        })
      );
      const lbl = svgEl('text', {
        x: padL + plotW + 5,
        y: (y + 3).toFixed(1),
        fill: '#526072',
        'font-size': '9.5',
      });
      lbl.textContent = tickVal >= 10 ? fmtNum(tickVal) : tickVal.toFixed(1);
      gridLines.push(lbl);
    }

    const pts = vals.map((v, idx) => {
      const x = padL + (vals.length > 1 ? (plotW * idx) / (vals.length - 1) : plotW / 2);
      const y = padT + plotH - ((v - minVal) / span) * plotH;
      return [x, y];
    });
    const polyPts = pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const areaPts = `${padL},${padT + plotH} ${polyPts} ${pts[pts.length - 1][0].toFixed(1)},${padT + plotH}`;

    const svg = svgEl(
      'svg',
      {
        class: 'chart-svg',
        viewBox: `0 0 ${w} ${h}`,
        preserveAspectRatio: 'none',
        role: 'img',
        'aria-label': (opts && opts.legend) || 'Telemetry trend chart',
      },
      [
        ...gridLines,
        svgEl('polygon', { points: areaPts, fill: strokeColor, 'fill-opacity': '0.1' }),
        svgEl('polyline', {
          points: polyPts,
          fill: 'none',
          stroke: strokeColor,
          'stroke-width': '2.2',
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        }),
        svgEl('circle', {
          cx: pts[pts.length - 1][0].toFixed(1),
          cy: pts[pts.length - 1][1].toFixed(1),
          r: '3.5',
          fill: strokeColor,
        }),
      ]
    );

    return el('div', { className: 'chart-box' }, [
      svg,
      el('div', { className: 'chart-legend' }, [
        el('span', { text: (opts && opts.legend) || '' }),
        el('span', { text: 'Latest: ' + fmtNum(vals[vals.length - 1]) }),
      ]),
    ]);
  }

  function syncSimFromSnapshot(snap) {
    if (!snap) return;
    const tk = snap.tokenomics || {};
    const f = snap.funnel || {};
    const seats = Number(tk.seats || f.provisioned || f.active || 0);
    if (seats > 0) {
      state.sim.seats = Math.max(10, Math.min(10000, seats));
    }
    const activePct = f.provisioned > 0 ? Math.round(pct(f.active, f.provisioned)) : 60;
    state.sim.activePct = Math.max(5, Math.min(100, activePct || 60));
    state.sim.pupm = Number(tk.listPupmUsd || 30);
    state.sim.cloudFloor = Math.max(500, Math.min(25000, Number(tk.monthlyCloudFloorUsd || 3500)));
  }

  function renderTelemetryStrip() {
    const strip = document.getElementById('telemetry-strip');
    const errBanner = document.getElementById('error-banner');
    if (!strip || !errBanner) return;

    if (state.error) {
      errBanner.textContent = state.error;
      errBanner.classList.remove('hidden');
    } else {
      errBanner.textContent = '';
      errBanner.classList.add('hidden');
    }

    strip.replaceChildren();
    const sources = state.snapshot && state.snapshot.telemetrySources;
    if (!sources || typeof sources !== 'object') return;

    const order = ['discoveryEngine', 'orgWtuPool', 'cloudRunAndIam', 'traceBigQuery', 'billing', 'userCaps'];
    for (const key of order) {
      const src = sources[key];
      if (!src) continue;
      const lbl = String(src.statusLabel || (src.ok ? 'Live' : 'Unavailable'));
      const isWarn = /partial|permission|not configured|not reporting|disabled/i.test(lbl);
      const isErr = /unavailable|error/i.test(lbl) && !src.ok;
      const dotCls = src.ok && !isWarn ? 'ok' : isErr ? 'err' : 'warn';
      const badgeCls = src.ok && !isWarn ? 'badge-green' : isErr ? 'badge-red' : 'badge-amber';

      strip.appendChild(
        el('div', { className: 'telemetry-pill' }, [
          el('div', { className: 'telemetry-pill-head' }, [
            el('span', { className: 'telemetry-pill-title' }, [
              el('span', { className: 'telemetry-dot ' + dotCls }),
              el('span', { text: src.label || key }),
            ]),
            el('span', { className: 'badge ' + badgeCls, text: lbl }),
          ]),
          el('div', { className: 'telemetry-pill-detail', text: src.detail || '' }),
        ])
      );
    }
  }

  function renderHeaderMeta() {
    const sub = document.getElementById('header-sub');
    const footer = document.getElementById('footer-meta');
    const refreshBtn = document.getElementById('btn-refresh');
    const maskBtn = document.getElementById('btn-mask-emails');
    const iapBadge = document.getElementById('iap-user-badge');

    if (refreshBtn) {
      refreshBtn.disabled = state.loading;
      refreshBtn.textContent = state.loading ? 'Refreshing...' : 'Refresh Live';
    }
    if (maskBtn) {
      maskBtn.textContent = state.maskEmails ? 'Emails Masked' : 'Mask Emails';
      maskBtn.className = state.maskEmails ? 'btn btn-sm btn-active' : 'btn btn-sm';
    }
    if (iapBadge && state.config && state.config.userBadge) {
      iapBadge.textContent = 'IAP: ' + state.config.userBadge;
      iapBadge.classList.remove('hidden');
    }
    if (state.snapshot) {
      const s = state.snapshot;
      if (sub) {
        sub.textContent =
          'Project: ' +
          s.projectId +
          ' · ' +
          (s.generatedAt || '') +
          ' · Auth: ' +
          ((s.liveMeta && s.liveMeta.authSource) || 'keyless');
      }
      if (footer) {
        footer.textContent =
          'Live GCP REST (' +
          s.projectId +
          ') · Window: ' +
          s.windowDays +
          'd · BigQuery Cap: 1 GB · Keyless Metadata Auth';
      }
    }
  }

  /* ---- Tab 1: Adoption & Rollout ---- */
  function renderAdoptionTab(root, snap) {
    const f = snap.funnel || {};
    const z = snap.zones || {};
    const tk = snap.tokenomics || {};
    const prov = typeof f.provisioned === 'number' ? f.provisioned : 0;
    const active = typeof f.active === 'number' ? f.active : 0;
    const mau = typeof f.mau === 'number' ? f.mau : 0;
    const actPct = pct(active, prov);
    const mauProvPct = pct(mau, prov);
    const mauActPct = pct(mau, active);

    root.appendChild(
      el('section', { className: 'grid-4' }, [
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Provisioned Seats' }),
          el('div', { className: 'kpi-val', text: fmtOptNum(f.provisioned, 'Not Configured') }),
          el('div', {
            className: 'kpi-note',
            text: fmtNum(tk.paidSeats || 0) + ' paid · ' + fmtNum(tk.trialSeats || 0) + ' free trial',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Assigned / Active Seats' }),
          el('div', { className: 'kpi-val', text: fmtOptNum(f.active, 'Not Configured') }),
          el('div', {
            className: 'kpi-note',
            text: prov > 0 ? actPct.toFixed(1) + '% of provisioned seats' : 'Discovery Engine userLicenses',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: '30d Active Users (MAU)' }),
          el('div', { className: 'kpi-val positive', text: fmtOptNum(f.mau, '0') }),
          el('div', {
            className: 'kpi-note',
            text:
              (active > 0 ? mauActPct.toFixed(1) + '% stickiness · ' : '') +
              '90d active: ' +
              fmtOptNum(f.active90d, '0'),
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Cloud Run Services' }),
          el('div', { className: 'kpi-val', text: fmtOptNum(z.zone2InternalApps, '0') }),
          el('div', {
            className: 'kpi-note',
            text: fmtNum(z.iapProtectedApps || 0) + ' IAP-protected · ' + (snap.discoveryEngines || []).length + ' GE engines',
          }),
        ]),
      ])
    );

    const stages = [
      {
        name: 'Provisioned Seats (Active Configs)',
        countText: fmtOptNum(f.provisioned, 'N/A'),
        barPct: prov > 0 ? 100 : 0,
        variant: 'navy',
        badge: prov > 0 ? '100.0% Baseline' : 'No Active Configs',
        bCls: prov > 0 ? 'badge-blue' : 'badge-neutral',
      },
      {
        name: 'Assigned User Licenses (Deduplicated)',
        countText: fmtOptNum(f.active, 'N/A'),
        barPct: prov > 0 ? actPct : active > 0 ? 100 : 0,
        variant: '',
        badge: prov > 0 ? actPct.toFixed(1) + '% of Provisioned' : 'Live Count',
        bCls: actPct < 20 && prov > 0 ? 'badge-amber' : 'badge-blue',
      },
      {
        name: '30-Day Active Users (MAU)',
        countText: fmtOptNum(f.mau, '0'),
        barPct: prov > 0 ? mauProvPct : active > 0 ? mauActPct : 0,
        variant: 'teal',
        badge: prov > 0 ? mauProvPct.toFixed(1) + '% Prov. · ' + mauActPct.toFixed(1) + '% of Assigned' : 'Last Login <= 30d',
        bCls: mauActPct >= 50 ? 'badge-green' : 'badge-amber',
      },
    ];

    const funnelCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Seat Activation Funnel (Multi-Region Deduped)' }),
          el('p', {
            className: 'card-sub',
            text: 'Deduplicated across Discovery Engine locations (' + ((snap.liveMeta && snap.liveMeta.activeLocations) || ['global', 'us']).join(' + ') + ').',
          }),
        ]),
        el('span', { className: 'badge badge-green', text: active > 0 ? 'MAU / Assigned: ' + mauActPct.toFixed(1) + '%' : 'Live REST' }),
      ]),
      el(
        'div',
        { className: 'bar-list' },
        stages.map((st) =>
          el('div', { className: 'bar-row' }, [
            el('div', { className: 'bar-meta' }, [
              el('span', { className: 'bar-label', text: st.name }),
              el('div', { className: 'bar-right' }, [
                el('strong', { text: st.countText }),
                el('span', { className: 'badge ' + st.bCls, text: st.badge }),
              ]),
            ]),
            buildProgressBar(st.barPct, st.variant),
          ])
        )
      ),
    ]);

    const editions = Array.isArray(tk.editionBreakdown) ? tk.editionBreakdown : [];
    const footprintCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h2', { className: 'card-title', text: 'Active License Editions & Cloud Footprint' }),
          el('p', { className: 'card-sub', text: 'Active Discovery Engine subscriptions and deployed services.' }),
        ]),
        el('span', { className: 'badge badge-blue', text: editions.length + ' Active Config(s)' }),
      ]),
      editions.length
        ? el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [
                el('tr', null, [
                  el('th', { text: 'Edition / Tier' }),
                  el('th', { text: 'Type' }),
                  el('th', { text: 'Locations' }),
                  el('th', { text: 'Seats' }),
                ]),
              ]),
              el(
                'tbody',
                null,
                editions.map((ed) =>
                  el('tr', null, [
                    el('td', { className: 'strong-cell', text: ed.tier }),
                    el('td', null, [
                      el('span', {
                        className: 'badge ' + (ed.freeTrial ? 'badge-amber' : 'badge-green'),
                        text: ed.freeTrial ? 'Free Trial' : 'Paid Pool',
                      }),
                    ]),
                    el('td', { className: 'mono', text: (ed.locations || []).join(', ') }),
                    el('td', { className: 'mono strong-cell', text: fmtNum(ed.seats) }),
                  ])
                )
              ),
            ]),
          ])
        : el('p', { className: 'card-sub', text: 'No active Discovery Engine license configurations found for this project.' }),
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [funnelCard, footprintCard]));
  }

  /* ---- Tab 2: Developer Tools & Metrics ---- */
  function renderDevToolsTab(root, snap) {
    const dt = snap.devTools || {};
    const traceSrc = snap.telemetrySources && snap.telemetrySources.traceBigQuery;

    if (!dt.available) {
      root.appendChild(
        el('section', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('div', null, [
              el('h2', { className: 'card-title', text: 'Cloud Trace -> BigQuery _AllSpans Unavailable' }),
              el('p', {
                className: 'card-sub',
                text: (traceSrc && traceSrc.detail) || 'No linked _AllSpans dataset was queried. Zero fabricated metrics are shown.',
              }),
            ]),
            el('span', { className: 'badge badge-amber', text: (traceSrc && traceSrc.statusLabel) || 'Not Configured' }),
          ]),
          el('p', {
            className: 'card-sub',
            text: 'Verify that Cloud Trace Log Analytics is linked (trace_link._AllSpans) and the runtime service account holds bigquery.jobs.create if BigQuery SQL execution is desired.',
          }),
          el('pre', {
            className: 'code-block',
            text:
              'gcloud logging links create trace_link --bucket=_Trace --location=global --project=' +
              snap.projectId,
          }),
        ])
      );
      return;
    }

    const totalSpans = Number(dt.totalOtelSpans || 0);
    const spanSeries = Array.isArray(dt.apiCallsSeries) && dt.apiCallsSeries.length ? dt.apiCallsSeries : [totalSpans];
    const llmSeries = Array.isArray(dt.toolCallsSeries) && dt.toolCallsSeries.length ? dt.toolCallsSeries : [Number(dt.llmSpans || 0)];
    const toolSeries = Array.isArray(dt.toolAcceptedSeries) && dt.toolAcceptedSeries.length ? dt.toolAcceptedSeries : [Number(dt.toolSpans || 0)];

    root.appendChild(
      el('section', { className: 'grid-4' }, [
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Total OTel Spans (' + snap.windowDays + 'd)' }),
          el('div', { className: 'kpi-val positive', text: fmtNum(totalSpans) }),
          el('div', { className: 'kpi-note', text: dt.bqTable || 'trace_link._AllSpans' }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'LLM generate_content Spans' }),
          el('div', { className: 'kpi-val', text: fmtNum(dt.llmSpans) }),
          el('div', {
            className: 'kpi-note',
            text: fmtNum(dt.agentSpans) + ' agent invokes · ' + pct(dt.llmSpans, Math.max(1, totalSpans)).toFixed(1) + '% of spans',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Tool / Connector / MCP Spans' }),
          el('div', {
            className: 'kpi-val',
            text: fmtNum(Number(dt.toolSpans || 0) + Number(dt.connectorSpans || 0) + Number(dt.mcpSpans || 0)),
          }),
          el('div', {
            className: 'kpi-note',
            text: fmtNum(dt.toolSpans) + ' tool · ' + fmtNum(dt.connectorSpans) + ' conn · ' + fmtNum(dt.mcpSpans) + ' mcp',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Active Licensed Users (30d)' }),
          el('div', { className: 'kpi-val positive', text: fmtOptNum(dt.mau, 'N/A') }),
          el('div', { className: 'kpi-note', text: 'BigQuery query cap: 1 GB maximumBytesBilled' }),
        ]),
      ])
    );

    root.appendChild(
      el('section', { className: 'grid-3' }, [
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('h3', { className: 'card-title', text: 'Daily OTel Spans' }),
            el('span', { className: 'badge badge-green', text: 'BigQuery Live' }),
          ]),
          buildLineChart(spanSeries, { legend: 'All Spans (' + spanSeries.length + 'd)', color: '#0b57d0' }),
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('h3', { className: 'card-title', text: 'Daily LLM Spans' }),
            el('span', { className: 'badge badge-blue', text: fmtNum(dt.llmSpans) + ' total' }),
          ]),
          buildLineChart(llmSeries, { legend: 'generate_content', color: '#0f766e' }),
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('h3', { className: 'card-title', text: 'Daily Tool & MCP Spans' }),
            el('span', { className: 'badge badge-green', text: fmtNum(dt.toolSpans) + ' tool' }),
          ]),
          buildLineChart(toolSeries, { legend: 'Tools / Connectors / MCP', color: '#137333' }),
        ]),
      ])
    );

    const topOps = Array.isArray(dt.topSkills) ? dt.topSkills : [];
    root.appendChild(
      el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: 'Top Traced Operations (_AllSpans)' }),
          el('span', { className: 'badge badge-blue', text: dt.bqTable || 'trace_link._AllSpans' }),
        ]),
        topOps.length
          ? el(
              'div',
              { className: 'bar-list' },
              topOps.map((op) =>
                el('div', { className: 'bar-row' }, [
                  el('div', { className: 'bar-meta' }, [
                    el('span', { className: 'mono strong-cell', text: op.name }),
                    el('span', { className: 'bar-right', text: fmtNum(op.calls) + ' spans (' + op.pct + '%)' }),
                  ]),
                  buildProgressBar(Math.max(3, op.pct || 0), 'teal'),
                ])
              )
            )
          : el('p', { className: 'card-sub', text: 'No span names recorded in the selected window.' }),
      ])
    );
  }

  /* ---- Tab 3: Usage & Spend ---- */
  function renderSpendTab(root, snap) {
    const us = snap.usageSpend || {};
    root.appendChild(
      el('div', { className: 'notice-box info' }, [
        el('strong', { text: 'Pooled Quotas & Billing (' + (us.location || 'global + us') + '): ' }),
        el('span', { text: us.dailyResetNote || '' }),
      ])
    );

    root.appendChild(buildOrgWtuPoolCard(snap));

    const pooledLayers = Array.isArray(us.pooledLayers) ? us.pooledLayers : [];
    root.appendChild(
      el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h2', { className: 'card-title', text: 'Pooled Quota & Infrastructure Utilization' }),
          el('span', { className: 'badge badge-blue', text: 'Read-Only Live REST' }),
        ]),
        el(
          'div',
          { className: 'stack-md' },
          pooledLayers.map((grp) =>
            el('div', null, [
              el('h3', { className: 'subhead', text: grp.layer }),
              el(
                'div',
                { className: 'bar-list' },
                (grp.items || []).map((item) => {
                  const p = pct(item.used, item.limit);
                  return el('div', { className: 'bar-row' }, [
                    el('div', { className: 'bar-meta' }, [
                      el('span', { className: 'bar-label', text: item.name }),
                      el('div', { className: 'bar-right' }, [
                        el('span', { text: fmtNum(item.used) + ' of ' + fmtNum(item.limit) + ' ' + item.unit }),
                        el('span', { className: 'badge ' + (p > 80 ? 'badge-amber' : 'badge-blue'), text: p.toFixed(0) + '%' }),
                      ]),
                    ]),
                    buildProgressBar(p, p > 80 ? 'amber' : ''),
                  ]);
                })
              ),
            ])
          )
        ),
      ])
    );

    const byService = Array.isArray(us.byService) ? us.byService : [];
    const budgets = Array.isArray(us.budgets) ? us.budgets : [];

    root.appendChild(
      el('section', { className: 'grid-2' }, [
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('h3', { className: 'card-title', text: 'Billing & Service Summary' }),
            el('span', {
              className: 'badge ' + (us.billingEnabled ? 'badge-green' : 'badge-amber'),
              text: us.billingEnabled ? 'Billing Active' : 'Billing Unlinked',
            }),
          ]),
          el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [
                el('tr', null, [
                  el('th', { text: 'Layer' }),
                  el('th', { text: 'Status / Estimate' }),
                  el('th', { text: 'Notes' }),
                ]),
              ]),
              el(
                'tbody',
                null,
                byService.map((row) =>
                  el('tr', null, [
                    el('td', { className: 'strong-cell', text: row.service }),
                    el('td', { className: 'mono', text: row.statusText || '-' }),
                    el('td', { className: 'muted-cell', text: row.note || '' }),
                  ])
                )
              ),
            ]),
          ]),
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('h3', { className: 'card-title', text: 'Cloud Billing Budgets (' + budgets.length + ')' }),
            el('span', {
              className: 'badge ' + (us.budgetsStatus === 'configured' ? 'badge-green' : 'badge-amber'),
              text: us.budgetsStatus || 'unavailable',
            }),
          ]),
          budgets.length
            ? el('div', { className: 'table-wrap' }, [
                el('table', null, [
                  el('thead', null, [
                    el('tr', null, [
                      el('th', { text: 'Budget' }),
                      el('th', { text: 'Limit' }),
                      el('th', { text: 'State' }),
                    ]),
                  ]),
                  el(
                    'tbody',
                    null,
                    budgets.map((b) =>
                      el('tr', null, [
                        el('td', { className: 'strong-cell', text: b.name }),
                        el('td', { className: 'mono', text: b.amountUsd !== null ? fmtUsd(b.amountUsd) : 'Dynamic' }),
                        el('td', null, [el('span', { className: 'badge badge-blue', text: b.outputState || 'CONFIGURED' })]),
                      ])
                    )
                  ),
                ]),
              ])
            : el('p', {
                className: 'card-sub',
                text: us.budgetsError || 'No project-scoped Cloud Billing budgets found.',
              }),
        ]),
      ])
    );
  }

  /* ---- Tab 4: Managed Users ---- */
  function renderUsersTab(root, snap) {
    const mu = snap.managedUsers || {};
    const subs = Array.isArray(mu.subscriptions) ? mu.subscriptions : [];
    const allUsers = Array.isArray(mu.users) ? mu.users : [];

    root.appendChild(
      el('div', { className: 'notice-box info' }, [
        el('strong', { text: 'Governance Privacy Notice: ' }),
        el('span', {
          text: PRIVACY_NOTICE + '. Use the "Mask Emails" toggle in the top toolbar before screen-sharing or printing PDF reports.',
        }),
      ])
    );

    root.appendChild(
      el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h2', { className: 'card-title', text: 'Discovery Engine License Configurations (' + subs.length + ')' }),
          el('span', { className: 'badge badge-blue', text: 'global + us union' }),
        ]),
        subs.length
          ? el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [
                  el('tr', null, [
                    el('th', { text: 'Config ID' }),
                    el('th', { text: 'Subscription Tier' }),
                    el('th', { text: 'Locations' }),
                    el('th', { text: 'Assigned / Total' }),
                    el('th', { text: 'Status' }),
                    el('th', { text: 'Start / Term' }),
                  ]),
                ]),
                el(
                  'tbody',
                  null,
                  subs.map((s) =>
                    el('tr', null, [
                      el('td', { className: 'mono strong-cell', text: s.id }),
                      el('td', { text: s.tier }),
                      el('td', { className: 'mono', text: (s.locations || []).join(', ') }),
                      el('td', { className: 'mono strong-cell', text: fmtNum(s.assigned) + ' / ' + fmtNum(s.total) }),
                      el('td', null, [
                        el('span', {
                          className: 'badge ' + (s.status === 'Active' ? 'badge-green' : 'badge-neutral'),
                          text: s.status,
                        }),
                      ]),
                      el('td', { className: 'muted-cell', text: s.start + (s.renewal ? ' · ' + s.renewal : '') }),
                    ])
                  )
                ),
              ]),
            ])
          : el('p', { className: 'card-sub', text: 'No Discovery Engine license configurations found.' }),
      ])
    );

    const q = state.userSearch.trim().toLowerCase();
    const filteredUsers = allUsers.filter((u) => {
      const st = String(u.state || '').toLowerCase();
      if (state.userFilter === 'active' && st !== 'active') return false;
      if (state.userFilter === 'dormant' && !st.startsWith('dormant')) return false;
      if (state.userFilter === 'nologin' && !st.includes('no login')) return false;
      if (q && !String(u.email || '').toLowerCase().includes(q) && !String(u.license || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const searchInput = el('input', {
      type: 'search',
      className: 'input search-input',
      placeholder: 'Filter by email or license ID...',
      value: state.userSearch,
      'aria-label': 'Filter managed users',
      onInput: (e) => {
        state.userSearch = e.target.value || '';
        renderView();
      },
    });

    const filterChips = [
      { id: 'all', label: 'All (' + allUsers.length + ')' },
      { id: 'active', label: 'Active <=30d' },
      { id: 'dormant', label: 'Dormant >30d' },
      { id: 'nologin', label: 'No Login Yet' },
    ];

    root.appendChild(
      el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h2', { className: 'card-title', text: 'Licensed Users (' + filteredUsers.length + ' shown of ' + allUsers.length + ')' }),
          el('span', { className: 'badge badge-green', text: 'Deduplicated Principal List' }),
        ]),
        el('div', { className: 'filter-bar no-print' }, [
          searchInput,
          el(
            'div',
            { className: 'chip-row' },
            filterChips.map((fc) =>
              el('button', {
                type: 'button',
                className: 'chip' + (state.userFilter === fc.id ? ' active' : ''),
                text: fc.label,
                onClick: () => {
                  state.userFilter = fc.id;
                  renderView();
                },
              })
            )
          ),
        ]),
        filteredUsers.length
          ? el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [
                  el('tr', null, [
                    el('th', { text: 'User Principal' }),
                    el('th', { text: 'License Config' }),
                    el('th', { text: 'Locations' }),
                    el('th', { text: 'Assigned' }),
                    el('th', { text: 'Last Login' }),
                    el('th', { text: 'State' }),
                  ]),
                ]),
                el(
                  'tbody',
                  null,
                  filteredUsers.map((u) => {
                    const isAct = u.state === 'Active';
                    return el('tr', null, [
                      el('td', { className: 'mono strong-cell', text: displayEmail(u.email) }),
                      el('td', { className: 'mono', text: u.license || '-' }),
                      el('td', { className: 'mono', text: (u.locations || []).join(', ') }),
                      el('td', { className: 'muted-cell', text: u.assigned || '-' }),
                      el('td', { className: 'muted-cell', text: u.lastUsed || 'Never' }),
                      el('td', null, [
                        el('span', { className: 'badge ' + (isAct ? 'badge-green' : 'badge-amber'), text: u.state || 'Unknown' }),
                      ]),
                    ]);
                  })
                ),
              ]),
            ])
          : el('p', { className: 'card-sub', text: 'No managed users match the current filter.' }),
      ])
    );
  }

  /* ---- Tab 5: Data Stores ---- */
  function renderDataStoresTab(root, snap) {
    const stores = Array.isArray(snap.dataStores) ? snap.dataStores : [];
    const engines = Array.isArray(snap.discoveryEngines) ? snap.discoveryEngines : [];

    root.appendChild(
      el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h2', { className: 'card-title', text: 'Connected Data Stores & Grounding Connectors (' + stores.length + ')' }),
            el('p', { className: 'card-sub', text: 'Audits Discovery Engine data stores, SDP protection policies, and attached apps across global + us.' }),
          ]),
          el('span', { className: 'badge badge-blue', text: stores.length + ' Data Store(s)' }),
        ]),
        stores.length
          ? el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [
                  el('tr', null, [
                    el('th', { text: 'Data Store' }),
                    el('th', { text: 'Location' }),
                    el('th', { text: 'Industry / Type' }),
                    el('th', { text: 'Attached Engines' }),
                    el('th', { text: 'ACL / SDP' }),
                    el('th', { text: 'Status' }),
                    el('th', { text: 'Created' }),
                  ]),
                ]),
                el(
                  'tbody',
                  null,
                  stores.map((d) =>
                    el('tr', null, [
                      el('td', { className: 'mono strong-cell', text: d.name }),
                      el('td', null, [
                        el('span', {
                          className: 'badge ' + (d.location === 'us' ? 'badge-blue' : 'badge-neutral'),
                          text: d.location || 'global',
                        }),
                      ]),
                      el('td', { text: d.connector || 'GENERIC' }),
                      el('td', { text: d.engines || 'Unattached' }),
                      el('td', null, [
                        el('span', {
                          className: 'badge ' + (d.sdpProtected ? 'badge-green' : 'badge-neutral'),
                          text: d.aclMode || 'Standard ACL',
                        }),
                      ]),
                      el('td', null, [
                        el('span', {
                          className: 'badge ' + (d.syncStatus === 'Active' ? 'badge-green' : 'badge-amber'),
                          text: d.syncStatus || 'Active',
                        }),
                      ]),
                      el('td', { className: 'muted-cell', text: d.lastSync || '-' }),
                    ])
                  )
                ),
              ]),
            ])
          : el('p', { className: 'card-sub', text: 'No Discovery Engine data stores detected across global or us.' }),
      ])
    );

    root.appendChild(
      el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h2', { className: 'card-title', text: 'Gemini Enterprise Apps & Engines (' + engines.length + ')' }),
            el('p', { className: 'card-sub', text: 'Multi-region union across locations/global and locations/us.' }),
          ]),
          el('span', { className: 'badge badge-blue', text: engines.length + ' Engine(s)' }),
        ]),
        engines.length
          ? el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [
                  el('tr', null, [
                    el('th', { text: 'Engine Name' }),
                    el('th', { text: 'Location' }),
                    el('th', { text: 'Solution Type' }),
                    el('th', { text: 'Attached Data Stores' }),
                    el('th', { text: 'Created' }),
                  ]),
                ]),
                el(
                  'tbody',
                  null,
                  engines.map((e) =>
                    el('tr', null, [
                      el('td', { className: 'mono strong-cell', text: e.displayName || e.id }),
                      el('td', null, [
                        el('span', {
                          className: 'badge ' + (e.location === 'us' ? 'badge-blue' : 'badge-neutral'),
                          text: e.location || 'global',
                        }),
                      ]),
                      el('td', { text: e.solutionType || '-' }),
                      el('td', { className: 'mono', text: fmtNum(e.dataStoreCount || 0) }),
                      el('td', { className: 'muted-cell', text: e.createdAt || '-' }),
                    ])
                  )
                ),
              ]),
            ])
          : el('p', { className: 'card-sub', text: 'No Discovery Engine apps detected across global or us.' }),
      ])
    );
  }

  /* ---- Tab 6: Security & IAM ---- */
  function renderSecurityTab(root, snap) {
    const sec = snap.security || {};
    const runServices = Array.isArray(sec.cloudRunServices) ? sec.cloudRunServices : [];

    root.appendChild(
      el('section', { className: 'grid-3' }, [
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Primitive IAM Bindings' }),
          el('div', {
            className: 'kpi-val ' + (sec.primitiveRoles === 0 ? 'positive' : 'warn'),
            text: sec.primitiveRoles === null || sec.primitiveRoles === undefined ? 'Unavailable' : fmtNum(sec.primitiveRoles),
          }),
          el('div', {
            className: 'kpi-note',
            text:
              sec.iamLive
                ? fmtNum(sec.ownerBindings || 0) + ' owner · ' + fmtNum(sec.editorBindings || 0) + ' editor · ' + fmtNum(sec.saAdminBindings || 0) + ' SA Admin'
                : 'IAM policy read requires roles/viewer or iam.securityReviewer',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Cloud Run IAP Posture' }),
          el('div', { className: 'kpi-val compact', text: sec.authMode || 'Unavailable' }),
          el('div', {
            className: 'kpi-note',
            text:
              sec.runLive
                ? fmtNum(sec.defaultComputeSaServices || 0) + ' using default Compute SA · ' + fmtNum(sec.unauthenticatedServices || 0) + ' non-IAP ALL ingress'
                : 'Cloud Run v2 API unavailable',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Data Protection / SDP' }),
          el('div', { className: 'kpi-val compact', text: sec.resourceAccessControl || 'Checked' }),
          el('div', { className: 'kpi-note', text: 'Discovery Engine dataProtectionPolicy coverage' }),
        ]),
      ])
    );

    const primDetail =
      typeof sec.primitiveRoles === 'number'
        ? sec.primitiveRoles + ' (' + (sec.ownerBindings || 0) + ' owner · ' + (sec.editorBindings || 0) + ' editor)'
        : 'Unavailable';

    const controls = [
      {
        name: 'Primitive Roles (roles/owner, roles/editor)',
        observed: primDetail,
        known: typeof sec.primitiveRoles === 'number',
        ok: sec.primitiveRoles === 0,
      },
      {
        name: 'Project-Wide roles/iam.serviceAccountAdmin',
        observed: typeof sec.saAdminBindings === 'number' ? String(sec.saAdminBindings) : 'Unavailable',
        known: typeof sec.saAdminBindings === 'number',
        ok: sec.saAdminBindings === 0,
      },
      {
        name: 'Default Compute SA on Cloud Run Services',
        observed: typeof sec.defaultComputeSaServices === 'number' ? String(sec.defaultComputeSaServices) + ' service(s)' : 'Unavailable',
        known: typeof sec.defaultComputeSaServices === 'number',
        ok: sec.defaultComputeSaServices === 0,
      },
      {
        name: 'Cloud Run Services with Ingress ALL & No IAP',
        observed: typeof sec.unauthenticatedServices === 'number' ? String(sec.unauthenticatedServices) + ' service(s)' : 'Unavailable',
        known: typeof sec.unauthenticatedServices === 'number',
        ok: sec.unauthenticatedServices === 0,
      },
    ];

    const filteredServices = runServices.filter((s) => {
      if (state.runFilter === 'compliant') return s.status === 'Compliant';
      if (state.runFilter === 'review') return s.status !== 'Compliant';
      return true;
    });

    root.appendChild(
      el('section', { className: 'grid-2' }, [
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('h2', { className: 'card-title', text: 'IAM & Runtime Hygiene Matrix' }),
            el('span', { className: 'badge ' + (snap.auditCompleted ? 'badge-green' : 'badge-amber'), text: snap.auditCompleted ? 'Live Check' : 'Pending' }),
          ]),
          el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [
                el('tr', null, [
                  el('th', { text: 'Security Control' }),
                  el('th', { text: 'Observed' }),
                  el('th', { text: 'Status' }),
                ]),
              ]),
              el(
                'tbody',
                null,
                controls.map((c) =>
                  el('tr', null, [
                    el('td', { className: 'strong-cell', text: c.name }),
                    el('td', { className: 'mono', text: c.observed }),
                    el('td', null, [
                      el('span', {
                        className: 'badge ' + (!c.known ? 'badge-amber' : c.ok ? 'badge-green' : 'badge-red'),
                        text: !c.known ? 'CHECK' : c.ok ? 'PASS' : 'REVIEW',
                      }),
                    ]),
                  ])
                )
              ),
            ]),
          ]),
        ]),
        el('div', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('h2', { className: 'card-title', text: 'Cloud Run + IAP Service Inventory (' + filteredServices.length + '/' + runServices.length + ')' }),
            el('div', { className: 'chip-row no-print' }, [
              { id: 'all', label: 'All' },
              { id: 'compliant', label: 'Compliant' },
              { id: 'review', label: 'Review' },
            ].map((fc) =>
              el('button', {
                type: 'button',
                className: 'chip' + (state.runFilter === fc.id ? ' active' : ''),
                text: fc.label,
                onClick: () => {
                  state.runFilter = fc.id;
                  renderView();
                },
              })
            )),
          ]),
          filteredServices.length
            ? el('div', { className: 'table-wrap' }, [
                el('table', null, [
                  el('thead', null, [
                    el('tr', null, [
                      el('th', { text: 'Service' }),
                      el('th', { text: 'Runtime SA' }),
                      el('th', { text: 'Auth / Ingress' }),
                      el('th', { text: 'Posture' }),
                    ]),
                  ]),
                  el(
                    'tbody',
                    null,
                    filteredServices.map((s) =>
                      el('tr', null, [
                        el('td', { className: 'mono strong-cell', text: s.name }),
                        el('td', { className: 'mono muted-cell', text: s.sa }),
                        el('td', { text: s.auth }),
                        el('td', null, [
                          el('span', {
                            className: 'badge ' + (s.status === 'Compliant' ? 'badge-green' : 'badge-amber'),
                            text: s.status,
                          }),
                        ]),
                      ])
                    )
                  ),
                ]),
              ])
            : el('p', { className: 'card-sub', text: 'No Cloud Run services match this filter.' }),
        ]),
      ])
    );
  }

  /* ---- Tab 7: Tokenomics ---- */
  function renderTokenomicsTab(root, snap) {
    const tk = snap.tokenomics || {};
    const baic = tk.baicTokenomics || {};
    const baicSummary = baic.summary || {};
    const baicUsers = Array.isArray(baic.perUserBreakdown) ? baic.perUserBreakdown : [];
    const baicModels = Array.isArray(baic.baicModels) ? baic.baicModels : [];
    const geModels = Array.isArray(tk.geModels) ? tk.geModels : [];
    const sc = tk.spendCaps || {};
    const uc = tk.userCaps || {};
    const ucRows = Array.isArray(uc.rows) ? uc.rows : [];
    const ucSummary = uc.summary || {};
    const billingTz = uc.billingTimezone || 'America/Los_Angeles';
    const billingTzShort = billingTz === 'America/Los_Angeles' ? 'PT' : billingTz;
    const currentBillingMonth = uc.currentMonth || new Date().toISOString().slice(0, 7);
    const unblockEnabled = Boolean(state.config && state.config.unblockEnabled);
    const callerIsAdmin = Boolean(state.config && state.config.callerIsAdmin);

    root.appendChild(
      el('div', { className: 'notice-box' }, [
        el('strong', { text: 'Tokenomics & Logging Posture (' + snap.projectId + '): ' }),
        el('span', {
          text:
            PRIVACY_NOTICE +
            '. 1P Gemini runs inside pooled seat quotas (cached tokens are a subset of input tokens); 3P Anthropic models bill PayGo outside pooled quota.',
        }),
      ])
    );

    root.appendChild(buildOrgWtuPoolCard(snap));

    const kpi1Val = tk.paidSeats === 0 && (tk.trialSeats || 0) > 0 ? 'Trial ($0 Pool)' : fmtUsd(tk.pooledQuotaUsd || 0);
    const has3p = Boolean(tk.allow3pModels) || Number(tk.anthropicCalls || 0) > 0;
    let capVal = 'No Cap Set';
    if (sc.status === 'configured') {
      capVal = sc.aiplatformCap
        ? 'AI Cap: ' + fmtUsd(sc.aiplatformCap.amountUsd) + ' (' + sc.aiplatformCap.outputState + ')'
        : 'Budgets (' + ((sc.budgets && sc.budgets.length) || 0) + ')';
    } else if (sc.status === 'api-disabled') {
      capVal = 'Budgets API Off';
    } else if (sc.status === 'permission-denied') {
      capVal = 'Permission Needed';
    } else if (sc.status === 'no-billing') {
      capVal = 'No Billing Account';
    }

    const ucStatusLine = uc.available
      ? 'User caps (' +
        currentBillingMonth +
        ' ' +
        billingTzShort +
        '): ' +
        (uc.mode === 'enforce' ? 'blocking on' : uc.mode === 'monitor' ? 'metering only' : 'mode unknown') +
        ' · ' +
        ucRows.length +
        ' user(s)' +
        (uc.monthlyCapUsd !== null ? ' · cap $' + uc.monthlyCapUsd : '') +
        (uc.stale ? ' · stale' : '')
      : 'Firestore agy-spend-caps: not configured';

    root.appendChild(
      el('section', { className: 'grid-4' }, [
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Paid vs Trial Seat Pool' }),
          el('div', { className: 'kpi-val positive compact', text: kpi1Val }),
          el('div', {
            className: 'kpi-note',
            text: fmtNum(tk.paidSeats || 0) + ' paid · ' + fmtNum(tk.trialSeats || 0) + ' free trial ($' + (tk.listPupmUsd || 30) + ' list PUPM)',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Combined AI Tokens & Est. PayGo' }),
          el('div', { className: 'kpi-val compact', text: fmtCompactTokens(tk.combinedTokens || baicSummary.totalTokens || 0) }),
          el('div', {
            className: 'kpi-note',
            text:
              'Cache Hit: ' +
              (baicSummary.cacheHitPct || 0) +
              '% (~' +
              fmtUsdExact(baicSummary.estCacheSavingsUsd || 0) +
              ' saved) · Est. PayGo: ' +
              fmtUsdExact(baicSummary.totalEstPaygUsd || 0),
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: '3P Models (Anthropic)' }),
          el('div', { className: 'kpi-val compact', text: has3p ? 'Active (PayGo)' : '1P Only (Live)' }),
          el('div', {
            className: 'kpi-note',
            text:
              '3P Est.: ' +
              fmtUsdExact(tk.claudePaygoUsd || 0) +
              ' · ' +
              fmtCompactTokens(tk.anthropicTokens || 0) +
              ' tok (' +
              fmtNum(tk.anthropicCalls || 0) +
              ' calls)',
          }),
        ]),
        el('div', { className: 'kpi-card' }, [
          el('div', { className: 'kpi-label', text: 'Spend Caps & User Caps' }),
          el('div', { className: 'kpi-val compact', text: capVal }),
          el('div', {
            className: 'kpi-note',
            text:
              (baicSummary.quotaTypes && baicSummary.quotaTypes.length ? baicSummary.quotaTypes.join(', ') : 'Single-User: 1x-10x Console'),
          }),
          el('div', { className: 'kpi-note kpi-divider', text: ucStatusLine }),
        ]),
      ])
    );

    // Per-User Tokenomics Leaderboard (BAIC BigQuery or Cloud Logging fallback)
    if (baicUsers.length > 0) {
      root.appendChild(
        el('section', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('div', null, [
              el('h2', { className: 'card-title', text: 'Per-User Token, WTU & Est. Cost Leaderboard (' + baicUsers.length + ')' }),
              el('p', {
                className: 'card-sub',
                text: 'Source: ' + (baic.sourceTable || baic.sourceMode) + ' · ' + PRIVACY_NOTICE + '.',
              }),
            ]),
            el('span', {
              className: 'badge badge-green',
              text: fmtNum(baicSummary.totalCalls || 0) + ' calls · ' + fmtCompactTokens(baicSummary.totalTokens || 0) + ' tok',
            }),
          ]),
          el('div', { className: 'table-wrap' }, [
            el('table', null, [
              el('thead', null, [
                el('tr', null, [
                  el('th', { text: 'User' }),
                  el('th', { text: 'Provider' }),
                  el('th', { text: 'Models' }),
                  el('th', { text: 'Calls / Sess' }),
                  el('th', { text: 'Input (Cache %)' }),
                  el('th', { text: 'Output + Thoughts' }),
                  el('th', { text: 'Total Tokens' }),
                  el('th', { text: 'WTU' }),
                  el('th', { text: 'Est. PayGo' }),
                ]),
              ]),
              el(
                'tbody',
                null,
                baicUsers.map((u) =>
                  el('tr', null, [
                    el('td', { className: 'mono strong-cell', text: displayEmail(u.user) }),
                    el('td', null, [
                      el('span', {
                        className: 'badge ' + (String(u.provider || '').toLowerCase() === 'google' ? 'badge-blue' : 'badge-amber'),
                        text: u.provider || 'Google',
                      }),
                    ]),
                    el('td', { className: 'muted-cell', text: u.models || '-' }),
                    el('td', { className: 'mono', text: fmtNum(u.calls) + ' / ' + fmtNum(u.sessions) }),
                    el('td', { className: 'mono', text: fmtCompactTokens(u.inputTokens) + ' (' + (u.cacheHitPct || 0) + '%)' }),
                    el('td', { className: 'mono', text: fmtCompactTokens(Number(u.outputTokens || 0) + Number(u.thoughtsTokens || 0)) }),
                    el('td', { className: 'mono strong-cell', text: fmtCompactTokens(u.totalTokens) }),
                    el('td', { className: 'mono', text: fmtNum(Math.round(u.wtu || 0)) }),
                    el('td', { className: 'mono', text: fmtUsdExact(u.estPaygUsd || 0) }),
                  ])
                )
              ),
            ]),
          ]),
        ])
      );
    } else {
      root.appendChild(
        el('section', { className: 'card' }, [
          el('div', { className: 'card-head' }, [
            el('div', null, [
              el('h2', { className: 'card-title', text: 'Per-User Inference Tokenomics' }),
              el('p', {
                className: 'card-sub',
                text: (baic.error || 'No businessaicode.googleapis.com/inference_response records found in window.') + ' ' + PRIVACY_NOTICE + '.',
              }),
            ]),
            el('span', { className: 'badge badge-amber', text: baic.sourceMode || 'not-configured' }),
          ]),
        ])
      );
    }

    // Firestore agy-spend-caps Status Card (v1 + v2 Enhanced Spend-Cap Telemetry + Opt-In 1-Click Unblock)
    const modeBadgeCls = uc.mode === 'enforce' ? 'badge-red' : uc.mode === 'monitor' ? 'badge-amber' : 'badge-neutral';
    const modeBadgeText = uc.mode === 'enforce' ? 'Blocking On' : uc.mode === 'monitor' ? 'Metering Only' : 'Mode Unknown';
    const backendBadge = formatBackendBadge(uc.enforcementBackend);
    const hasActionableRows = ucRows.some((r) => r.state === 'capped' || r.state === 'cooldown');

    const statusMetaBadges = [
      el('span', { className: 'badge badge-blue', text: 'Billing Cycle: ' + billingTz + ' (' + billingTzShort + ') · ' + currentBillingMonth }),
      el('span', { className: 'badge ' + backendBadge.cls, text: backendBadge.text }),
      unblockEnabled
        ? el('span', {
            className: 'badge ' + (callerIsAdmin ? 'badge-green' : 'badge-amber'),
            text: callerIsAdmin ? '1-Click Unblock Enabled (IAP Admin)' : '1-Click Unblock Enabled (Admin Role Required)',
          })
        : el('span', {
            className: 'badge badge-amber',
            id: 'unblock-readonly-pill',
            text: 'Read-Only Mode (set SPEND_CAP_SERVICE_URL + ADMIN_EMAILS to enable 1-click Unblock)',
          }),
    ];
    if (uc.weeklyCapUsd !== null && uc.weeklyCapUsd !== undefined) {
      statusMetaBadges.push(el('span', { className: 'badge badge-neutral', text: 'Weekly In-Quota Cap: $' + uc.weeklyCapUsd }));
    }
    if (uc.monthlyCapUsd !== null && uc.monthlyCapUsd !== undefined) {
      statusMetaBadges.push(el('span', { className: 'badge badge-neutral', text: 'Monthly Cap: $' + uc.monthlyCapUsd }));
    }
    if (uc.wifPoolId) {
      statusMetaBadges.push(el('span', { className: 'badge badge-neutral', text: 'WIF Pool: ' + uc.wifPoolId }));
    }

    const gcdsReminderText =
      uc.enforcementBackend === 'iam_deny_policy'
        ? 'WIF-Native IAM Deny Policy backend active: blocks are enforced directly on the project IAM v2 Deny policy without modifying Cloud Identity groups (GCDS exclusion not required for WIF-only mode).'
        : 'GCDS / Directory Sync Reminder: Exclude the spend-cap security group' +
          (uc.capGroupEmail ? ' (' + uc.capGroupEmail + ')' : ' (agy-spend-capped@...)') +
          ' from Google Cloud Directory Sync (GCDS) or Entra ID group provisioning so periodic sync does not remove capped users from the deny group.';

    root.appendChild(
      el('section', { className: 'card', id: 'spend-caps-card' }, [
        el('div', { className: 'card-head' }, [
          el('div', null, [
            el('h2', {
              className: 'card-title',
              text: 'Server-Side User Spend Caps (Firestore agy-spend-caps · ' + currentBillingMonth + ' ' + billingTzShort + ')',
            }),
            el('p', {
              className: 'card-sub',
              text: PRIVACY_NOTICE + '. Filtered to active billing cycle (' + billingTz + ') from databases/agy-spend-caps.',
            }),
          ]),
          el('div', { className: 'inline-badges' }, [
            el('span', { className: 'badge ' + (uc.available ? modeBadgeCls : 'badge-amber'), text: uc.available ? modeBadgeText : 'Not Configured' }),
            uc.stale ? el('span', { className: 'badge badge-amber', text: 'Service Not Reporting' }) : null,
            uc.available
              ? el('span', {
                  className: 'badge badge-neutral',
                  text:
                    fmtUsdExact(ucSummary.effectiveUsd !== undefined ? ucSummary.effectiveUsd : (ucSummary.totalUsd || 0)) +
                    ' Effective / ' +
                    fmtUsdExact(ucSummary.totalUsd || 0) +
                    ' Gross MTD · ' +
                    fmtNum(ucSummary.cappedCount || 0) +
                    ' capped',
                })
              : null,
          ]),
        ]),
        el('div', { className: 'spend-cap-meta-strip' }, statusMetaBadges),
        el('div', { className: 'gcds-reminder' }, [
          el('strong', { text: 'Enforcement & Sync Guardrail: ' }),
          el('span', { text: gcdsReminderText }),
        ]),
        ucRows.length > 0
          ? el('div', { className: 'table-wrap' }, [
              el('table', null, [
                el('thead', null, [
                  el('tr', null, [
                    el('th', { text: 'User' }),
                    el('th', { text: 'Cycle' }),
                    el('th', { text: 'Weekly In-Quota $' }),
                    el('th', { text: 'Monthly Overage / 3P $' }),
                    el('th', { text: 'Reset Offset $' }),
                    el('th', { text: 'Effective Meter $' }),
                    el('th', { text: 'State & Cap Reason' }),
                    el('th', { text: 'WTU / Calls' }),
                    hasActionableRows ? el('th', { className: 'no-print', text: 'Action' }) : null,
                  ]),
                ]),
                el(
                  'tbody',
                  null,
                  ucRows.map((r) => {
                    const stCls = r.state === 'capped' ? 'badge-red' : r.state === 'cooldown' ? 'badge-amber' : 'badge-green';
                    const reasonCls =
                      r.capReason === 'Monthly'
                        ? 'badge-red'
                        : r.capReason === 'Weekly'
                          ? 'badge-amber'
                          : r.capReason === 'Cooldown'
                            ? 'badge-blue'
                            : 'badge-neutral';
                    const weeklyTxt = r.weeklyInQuotaUsd !== null && r.weeklyInQuotaUsd !== undefined ? fmtUsdExact(r.weeklyInQuotaUsd) : '—';
                    const monthlyTxt =
                      r.monthlyOverageUsd !== null && r.monthlyOverageUsd !== undefined
                        ? fmtUsdExact(r.monthlyOverageUsd) +
                          (r.thirdPartyUsd !== null && r.thirdPartyUsd > 0 ? ' (3P ' + fmtUsdExact(r.thirdPartyUsd) + ')' : '')
                        : fmtUsdExact(r.usd) + ' (v1)';
                    const offsetVal = Number(r.resetOffsetUsd || 0);
                    const offsetTxt = offsetVal > 0 ? '-' + fmtUsdExact(offsetVal) : '$0.00';
                    const effVal = r.effectiveMeterUsd !== undefined ? Number(r.effectiveMeterUsd) : Number(r.usd || 0);
                    const effTxt = uc.monthlyCapUsd !== null ? fmtUsdExact(effVal) + ' / $' + uc.monthlyCapUsd : fmtUsdExact(effVal);
                    const isBlocked = r.state === 'capped' || r.state === 'cooldown';
                    const canUnblock = Boolean(isBlocked && unblockEnabled && callerIsAdmin);

                    const actionCell = hasActionableRows
                      ? el('td', { className: 'no-print' }, [
                          isBlocked
                            ? el('button', {
                                type: 'button',
                                className: canUnblock ? 'btn btn-danger btn-sm' : 'btn btn-sm',
                                disabled: !canUnblock,
                                title: canUnblock
                                  ? 'Unblock user and apply a cycle-scoped reset offset'
                                  : !unblockEnabled
                                    ? 'Read-Only Mode (set SPEND_CAP_SERVICE_URL + ADMIN_EMAILS to enable 1-click Unblock)'
                                    : 'Your IAP account is not listed in ADMIN_EMAILS',
                                text: 'Unblock & Reset',
                                onClick: () => openUnblockModal(r),
                              })
                            : el('span', { className: 'muted-cell', text: '—' }),
                        ])
                      : null;

                    return el('tr', null, [
                      el('td', null, [
                        el('div', { className: 'cell-badges' }, [
                          el('span', { className: 'mono strong-cell', text: displayEmail(r.user) }),
                          r.principalKind === 'wif' ? el('span', { className: 'badge badge-blue', text: 'WIF' }) : null,
                        ]),
                      ]),
                      el('td', { className: 'mono', text: r.month }),
                      el('td', { className: 'mono', text: weeklyTxt }),
                      el('td', { className: 'mono', text: monthlyTxt }),
                      el('td', { className: 'mono muted-cell', text: offsetTxt }),
                      el('td', { className: 'mono strong-cell', text: effTxt }),
                      el('td', null, [
                        el('div', { className: 'cell-badges' }, [
                          el('span', { className: 'badge ' + stCls, text: r.state }),
                          r.capReason ? el('span', { className: 'badge ' + reasonCls, text: r.capReason }) : null,
                        ]),
                      ]),
                      el('td', { className: 'mono muted-cell', text: fmtNum(Math.round(r.wtu || 0)) + ' / ' + fmtNum(r.calls || 0) }),
                      actionCell,
                    ]);
                  })
                ),
              ]),
            ])
          : el('p', {
              className: 'card-sub',
              text: uc.available
                ? 'No user cap usage records logged for ' + currentBillingMonth + ' (' + billingTzShort + ') yet.'
                : 'Firestore agy-spend-caps is not configured or unavailable for this project.',
            }),
      ])
    );

    // Interactive Quota Simulator + 3P Model Posture
    const simSeatsVal = el('strong', { text: fmtNum(state.sim.seats) });
    const simActiveVal = el('strong', { text: '' });
    const simFloorVal = el('strong', { text: '' });
    const simHeadline = el('div', { className: 'sim-headline', text: '' });

    function refreshSimText() {
      const poolUsd = state.sim.seats * state.sim.pupm;
      const builders = Math.max(1, Math.round(state.sim.seats * (state.sim.activePct / 100)));
      const floorPerBuilder = state.sim.cloudFloor / builders;
      simSeatsVal.textContent = fmtNum(state.sim.seats);
      simActiveVal.textContent = state.sim.activePct + '% (' + fmtNum(builders) + ' active)';
      simFloorVal.textContent = fmtUsd(state.sim.cloudFloor) + ' / mo';
      simHeadline.textContent =
        'Pooled Quota: ' + fmtUsd(poolUsd) + ' / mo · Cloud Floor / Active User: ' + fmtUsdExact(floorPerBuilder);
    }
    refreshSimText();

    const simCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('h3', { className: 'card-title', text: 'Pooled Quota & Cloud Floor Simulator' }),
        el('span', { className: 'badge badge-blue', text: 'Interactive What-If' }),
      ]),
      el('div', { className: 'stack-sm' }, [
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Licensed Seats' }), simSeatsVal]),
          el('input', {
            type: 'range',
            className: 'slider-input',
            min: '10',
            max: '10000',
            step: '10',
            value: String(state.sim.seats),
            'aria-label': 'Licensed Seats',
            onInput: (e) => {
              state.sim.seats = Number(e.target.value);
              refreshSimText();
            },
          }),
        ]),
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Active Builder %' }), simActiveVal]),
          el('input', {
            type: 'range',
            className: 'slider-input',
            min: '5',
            max: '100',
            step: '1',
            value: String(state.sim.activePct),
            'aria-label': 'Active Builder Percentage',
            onInput: (e) => {
              state.sim.activePct = Number(e.target.value);
              refreshSimText();
            },
          }),
        ]),
        el('div', { className: 'slider-row' }, [
          el('div', { className: 'bar-meta' }, [el('span', { text: 'Monthly Cloud Floor Budget' }), simFloorVal]),
          el('input', {
            type: 'range',
            className: 'slider-input',
            min: '500',
            max: '25000',
            step: '250',
            value: String(state.sim.cloudFloor),
            'aria-label': 'Monthly Cloud Floor Budget',
            onInput: (e) => {
              state.sim.cloudFloor = Number(e.target.value);
              refreshSimText();
            },
          }),
        ]),
        el('div', { className: 'notice-box info' }, [
          simHeadline,
          el('div', {
            className: 'muted-cell',
            text: '1P Gemini Frontier runs inside pooled quotas; 3P models bill separately on PayGo.',
          }),
        ]),
      ]),
    ]);

    const modelsCard = el('section', { className: 'card' }, [
      el('div', { className: 'card-head' }, [
        el('div', null, [
          el('h3', { className: 'card-title', text: '3P Model Governance Posture (Read-Only)' }),
          el('p', { className: 'card-sub', text: 'Default policy: 1P Gemini first; 3P models PayGo with explicit budget cap.' }),
        ]),
        el('span', { className: 'badge ' + (has3p ? 'badge-amber' : 'badge-green'), text: has3p ? '3P Observed' : '1P Only' }),
      ]),
      el(
        'div',
        { className: 'toggle-list' },
        (tk.thirdPartyModels || []).map((m) =>
          el('div', { className: 'toggle-row' }, [
            el('span', { text: m.name }),
            el('span', {
              className: 'badge ' + (m.enabled ? 'badge-amber' : 'badge-neutral'),
              text: m.enabled ? 'ON (PayGo)' : 'OFF / None Observed',
            }),
          ])
        )
      ),
    ]);

    root.appendChild(el('div', { className: 'grid-2' }, [simCard, modelsCard]));

    // Dual-Source Model Utilization
    const maxBaic = Math.max(1, ...baicModels.map((m) => m.calls || 0));
    const maxGe = Math.max(1, ...geModels.map((m) => m.calls || 0));

    root.appendChild(
      el('section', { className: 'card' }, [
        el('div', { className: 'card-head' }, [
          el('h3', { className: 'card-title', text: 'Model Utilization — Inference Logs & Trace _AllSpans' }),
          el('span', { className: 'badge badge-green', text: 'Dual-Source Inventory' }),
        ]),
        el('div', { className: 'grid-2' }, [
          el('div', null, [
            el('h4', { className: 'subhead', text: 'BAIC Inference Models (' + baicModels.length + ')' }),
            baicModels.length
              ? el(
                  'div',
                  { className: 'bar-list' },
                  baicModels.map((m) =>
                    el('div', { className: 'bar-row' }, [
                      el('div', { className: 'bar-meta' }, [
                        el('span', { className: 'mono strong-cell', text: m.model }),
                        el('span', {
                          className: 'bar-right',
                          text: fmtNum(m.calls) + ' calls · ' + fmtCompactTokens(m.totalTokens) + ' tok (' + (m.cacheHitPct || 0) + '% cache)',
                        }),
                      ]),
                      buildProgressBar(pct(m.calls, maxBaic), ''),
                    ])
                  )
                )
              : el('p', { className: 'card-sub', text: 'No BAIC inference_response models logged in window.' }),
          ]),
          el('div', null, [
            el('h4', { className: 'subhead', text: 'Trace _AllSpans Models (' + geModels.length + ')' }),
            geModels.length
              ? el(
                  'div',
                  { className: 'bar-list' },
                  geModels.map((m) =>
                    el('div', { className: 'bar-row' }, [
                      el('div', { className: 'bar-meta' }, [
                        el('span', { className: 'mono strong-cell', text: m.model }),
                        el('span', {
                          className: 'bar-right',
                          text: fmtNum(m.calls) + ' calls · ' + fmtCompactTokens(m.totalTokens || 0) + ' tok',
                        }),
                      ]),
                      buildProgressBar(pct(m.calls, maxGe), 'teal'),
                    ])
                  )
                )
              : el('p', { className: 'card-sub', text: 'No _AllSpans model telemetry observed in window.' }),
          ]),
        ]),
      ])
    );
  }

  function openUnblockModal(row) {
    state.unblockModal = {
      row,
      capReason: row.capReason || (row.state === 'cooldown' ? 'Cooldown' : 'Monthly'),
      submitting: false,
      error: '',
      reasonInput: '',
    };
    renderUnblockModal();
  }

  function closeUnblockModal() {
    state.unblockModal = null;
    renderUnblockModal();
  }

  async function submitUnblockRequest() {
    const m = state.unblockModal;
    if (!m || m.submitting) return;
    m.submitting = true;
    m.error = '';
    renderUnblockModal();

    const targetIdentity = m.row.principal && m.row.principalKind === 'wif' ? m.row.principal : m.row.user;
    const resetScope = m.capReason === 'Weekly' ? 'weekly' : m.capReason === 'Monthly' ? 'monthly' : 'both';
    try {
      const res = await fetch('/api/spend-caps/unblock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'agy-finops',
        },
        body: JSON.stringify({
          user: targetIdentity,
          resetScope,
          reason: m.reasonInput.trim() || 'Admin dashboard 1-click unblock & cycle reset',
        }),
      });
      const out = await res.json().catch(() => ({ ok: false, error: 'Invalid response from unblock endpoint.' }));
      if (!res.ok || !out.ok) {
        m.error = (out && out.error) || 'Unblock request failed (HTTP ' + res.status + ').';
        m.submitting = false;
        renderUnblockModal();
        return;
      }
      closeUnblockModal();
      showToast('Unblocked and reset active meter for ' + displayEmail(m.row.user));
      await refreshLive(state.projectId, state.windowDays);
    } catch {
      m.error = 'Network error while calling /api/spend-caps/unblock.';
      m.submitting = false;
      renderUnblockModal();
    }
  }

  function renderUnblockModal() {
    const host = document.getElementById('modal-root');
    if (!host) return;
    host.replaceChildren();
    const m = state.unblockModal;
    if (!m) return;

    const r = m.row;
    const isMonthly = m.capReason === 'Monthly' || r.state === 'capped';
    const reasonEl = el('input', {
      type: 'text',
      className: 'input',
      maxLength: '200',
      placeholder: 'Optional audit note (e.g., ticket # or manager approval)',
      value: m.reasonInput,
      disabled: m.submitting,
      'aria-label': 'Unblock audit reason',
      onInput: (e) => {
        m.reasonInput = e.target.value || '';
      },
    });

    const dialog = el(
      'div',
      {
        className: 'modal-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'unblock-modal-title',
        onClick: (e) => e.stopPropagation(),
      },
      [
        el('div', { className: 'modal-header' }, [
          el('h2', { className: 'modal-title', id: 'unblock-modal-title', text: 'Confirm Unblock & Cycle-Scoped Meter Reset' }),
          el('button', {
            type: 'button',
            className: 'icon-btn',
            'aria-label': 'Close modal',
            text: '\u00D7',
            disabled: m.submitting,
            onClick: closeUnblockModal,
          }),
        ]),
        el('div', { className: 'modal-kv-grid' }, [
          el('div', null, [
            el('span', { className: 'modal-kv-label', text: 'Target User' }),
            el('span', { className: 'mono strong-cell', text: displayEmail(r.user) }),
          ]),
          el('div', null, [
            el('span', { className: 'modal-kv-label', text: 'Billing Cycle & Cap Reason' }),
            el('span', { className: 'mono', text: r.month + ' · ' + m.capReason }),
          ]),
          el('div', null, [
            el('span', { className: 'modal-kv-label', text: 'Gross Historical Spend' }),
            el('span', { className: 'mono', text: fmtUsdExact(r.usd) }),
          ]),
          el('div', null, [
            el('span', { className: 'modal-kv-label', text: 'Current Effective Meter' }),
            el('span', { className: 'mono strong-cell', text: fmtUsdExact(r.effectiveMeterUsd !== undefined ? r.effectiveMeterUsd : r.usd) }),
          ]),
        ]),
        el('div', { className: 'notice-box info' }, [
          el('strong', { text: 'Cycle-Scoped Reset Offset: ' }),
          el('span', {
            text: 'Unblocking records a cycle-scoped reset offset that resets the active meter to $0.00 while preserving gross historical spend and billing reconciliation totals.',
          }),
        ]),
        isMonthly
          ? el('div', { className: 'modal-warning' }, [
              el('strong', { text: 'Paid Overage Notice (Monthly Cap): ' }),
              el('span', {
                text: 'Unblocking a monthly cap allows additional paid overage and/or 3P model consumption for the remainder of this billing cycle.',
              }),
            ])
          : null,
        el('div', { className: 'modal-field' }, [
          el('label', { className: 'modal-field-label', text: 'Audit Reason (optional)' }),
          reasonEl,
        ]),
        m.error ? el('div', { className: 'error-banner', text: m.error }) : null,
        el('div', { className: 'modal-actions' }, [
          el('button', {
            type: 'button',
            className: 'btn',
            disabled: m.submitting,
            text: 'Cancel',
            onClick: closeUnblockModal,
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-danger',
            disabled: m.submitting,
            text: m.submitting ? 'Unblocking...' : 'Confirm Unblock & Reset',
            onClick: submitUnblockRequest,
          }),
        ]),
      ]
    );

    const backdrop = el(
      'div',
      {
        className: 'modal-backdrop',
        onClick: () => {
          if (!m.submitting) closeUnblockModal();
        },
      },
      [dialog]
    );

    host.appendChild(backdrop);
  }

  function renderView() {
    renderHeaderMeta();
    renderTelemetryStrip();
    renderUnblockModal();

    const root = document.getElementById('view-root');
    if (!root) return;
    root.replaceChildren();

    if (state.loading && !state.snapshot) {
      root.appendChild(
        el('section', { className: 'card loading-card' }, [
          el('div', { className: 'spinner', 'aria-hidden': 'true' }),
          el('div', null, [
            el('strong', { text: 'Querying live read-only GCP telemetry...' }),
            el('div', {
              className: 'card-sub',
              text: 'Collecting Discovery Engine (global + us), Cloud Run v2, IAM, Billing, BigQuery _AllSpans, Logging, and Firestore user caps.',
            }),
          ]),
        ])
      );
      return;
    }

    if (!state.snapshot) {
      root.appendChild(
        el('section', { className: 'card' }, [
          el('h2', { className: 'card-title', text: 'Enter a GCP Project ID to Load Live Telemetry' }),
          el('p', {
            className: 'card-sub',
            text: 'Provide a valid GCP Project ID above and click Refresh Live to pull keyless read-only admin dashboards.',
          }),
        ])
      );
      return;
    }

    const snap = state.snapshot;
    if (state.activeTab === 'adoption') renderAdoptionTab(root, snap);
    else if (state.activeTab === 'devtools') renderDevToolsTab(root, snap);
    else if (state.activeTab === 'spend') renderSpendTab(root, snap);
    else if (state.activeTab === 'users') renderUsersTab(root, snap);
    else if (state.activeTab === 'datastores') renderDataStoresTab(root, snap);
    else if (state.activeTab === 'security') renderSecurityTab(root, snap);
    else if (state.activeTab === 'tokenomics') renderTokenomicsTab(root, snap);
  }

  async function refreshLive(projectIdOverride, windowOverride) {
    if (state.loading) return;
    const pid = String(projectIdOverride !== undefined ? projectIdOverride : state.projectId).trim();
    if (!PROJECT_ID_RE.test(pid)) {
      state.error = 'Invalid GCP Project ID. Use 6-30 lowercase letters, digits, or hyphens starting with a letter.';
      renderView();
      return;
    }
    const winDays = [7, 30, 90].includes(Number(windowOverride)) ? Number(windowOverride) : state.windowDays;
    state.projectId = pid;
    state.windowDays = winDays;
    state.loading = true;
    state.error = '';
    renderView();

    try {
      const res = await fetch('/api/dashboards/live', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'AdminDashboardsUI',
        },
        body: JSON.stringify({ projectId: pid, windowDays: winDays }),
      });
      const out = await res.json().catch(() => ({ ok: false, error: 'Invalid response from telemetry API.' }));
      if (!res.ok || !out.ok || !out.snapshot) {
        state.error = (out && out.error) || 'Live refresh failed (HTTP ' + res.status + ').';
        showToast('Refresh failed');
      } else {
        state.snapshot = out.snapshot;
        syncSimFromSnapshot(out.snapshot);
        showToast('Refreshed live telemetry for ' + pid);
      }
    } catch {
      state.error = 'Network error while querying live telemetry endpoint.';
      showToast('Network error');
    } finally {
      state.loading = false;
      renderView();
    }
  }

  function exportJsonSnapshot() {
    if (!state.snapshot) {
      showToast('Load a live snapshot first');
      return;
    }
    try {
      const payload = JSON.stringify(state.snapshot, null, 2);
      const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = 'admin-dashboard-' + state.snapshot.projectId + '-' + stamp + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Exported JSON snapshot');
    } catch {
      showToast('Export blocked by browser');
    }
  }

  function bindEvents() {
    const form = document.getElementById('project-form');
    const projInput = document.getElementById('project-input');
    const winSelect = document.getElementById('window-select');
    const tabsEl = document.getElementById('main-tabs');
    const themeBtn = document.getElementById('btn-theme');
    const printBtn = document.getElementById('btn-print');
    const exportBtn = document.getElementById('btn-export-json');
    const maskBtn = document.getElementById('btn-mask-emails');

    if (form && projInput && winSelect) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        refreshLive(projInput.value, Number(winSelect.value));
      });
      winSelect.addEventListener('change', () => {
        state.windowDays = Number(winSelect.value) || 30;
        if (PROJECT_ID_RE.test(projInput.value.trim())) {
          refreshLive(projInput.value, state.windowDays);
        }
      });
    }

    if (tabsEl) {
      tabsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-tab]');
        if (!btn) return;
        const tabId = btn.getAttribute('data-tab');
        if (!tabId) return;
        state.activeTab = tabId;
        tabsEl.querySelectorAll('button[data-tab]').forEach((b) => {
          const isActive = b.getAttribute('data-tab') === tabId;
          b.classList.toggle('active', isActive);
          b.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });
        renderView();
      });
    }

    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        state.darkMode = !state.darkMode;
        if (state.darkMode) {
          document.documentElement.setAttribute('data-theme', 'dark');
        } else {
          document.documentElement.removeAttribute('data-theme');
        }
      });
    }

    if (maskBtn) {
      maskBtn.addEventListener('click', () => {
        state.maskEmails = !state.maskEmails;
        renderView();
        showToast(state.maskEmails ? 'User emails masked for screen-sharing' : 'User emails unmasked');
      });
    }

    if (exportBtn) {
      exportBtn.addEventListener('click', exportJsonSnapshot);
    }

    if (printBtn) {
      printBtn.addEventListener('click', () => {
        if (typeof window.print === 'function') {
          window.print();
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.unblockModal && !state.unblockModal.submitting) {
        closeUnblockModal();
      }
    });

    if (!countdownTimer) {
      countdownTimer = setInterval(refreshLiveCountdowns, 30000);
    }
  }

  async function init() {
    bindEvents();
    const projInput = document.getElementById('project-input');
    try {
      const res = await fetch('/api/config');
      const cfg = await res.json();
      state.config = cfg;
      if (cfg && cfg.defaultProjectId && PROJECT_ID_RE.test(cfg.defaultProjectId)) {
        state.projectId = cfg.defaultProjectId;
        if (projInput) projInput.value = cfg.defaultProjectId;
      }
    } catch {
      state.error = 'Unable to load initial configuration.';
    }
    renderView();
    if (state.projectId) {
      await refreshLive(state.projectId, state.windowDays);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
