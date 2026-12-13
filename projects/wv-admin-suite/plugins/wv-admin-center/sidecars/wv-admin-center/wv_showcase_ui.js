/* Shared Pure-DOM Showcase & Mini Schematic SVG Builders for WV Admin Center Sidecar */
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const THUMB_PALETTES = {
    blue: { bg: '#0c2766', panel: '#143d96', bar: '#3b82f6', hi: '#93c5fd', chip: '#1d4ed8', ink: '#eff6ff', dot: '#60a5fa' },
    red: { bg: '#5c1412', panel: '#8c1d18', bar: '#ea4335', hi: '#fca5a5', chip: '#b3261e', ink: '#fef2f2', dot: '#f87171' },
    green: { bg: '#0b3819', panel: '#135728', bar: '#2ea44f', hi: '#86efac', chip: '#15803d', ink: '#f0fdf4', dot: '#4ade80' },
    amber: { bg: '#4f2405', panel: '#7c3a09', bar: '#f59e0b', hi: '#fde68a', chip: '#b45309', ink: '#fffbeb', dot: '#fbbf24' },
  };

  const CATEGORY_THEMES = {
    'my-skills': { accent: 'green', label: 'Personal', order: 1 },
    'workspace-skills': { accent: 'green', label: 'Workspace', order: 2 },
    'wv-design-studio': { accent: 'red', label: 'Design Studio', order: 3 },
    public_sector: { accent: 'amber', label: 'WV State', order: 4 },
    'wv-state-workflows': { accent: 'amber', label: 'WV State', order: 4 },
    'wv-second-brain': { accent: 'green', label: 'Memory & Ops', order: 5 },
    'wv-engineering-cloud': { accent: 'blue', label: 'Cloud & Data', order: 6 },
    'wv-onboarding': { accent: 'blue', label: 'Onboarding', order: 7 },
    'wv-security': { accent: 'red', label: 'Security', order: 8 },
    'wv-automations': { accent: 'green', label: 'Automations', order: 9 },
  };

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'text') node.textContent = String(v);
        else if (k === 'className') node.className = String(v);
        else if (k === 'style' && typeof v === 'object') {
          for (const [sk, sv] of Object.entries(v)) {
            node.style[sk] = String(sv);
          }
        } else if (k === 'dataset' && typeof v === 'object') {
          for (const [dk, dv] of Object.entries(v)) {
            if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
          }
        } else if (k.startsWith('on') && typeof v === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k === 'value') {
          node.value = String(v);
        } else if (k === 'checked') {
          node.checked = Boolean(v);
        } else {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (Array.isArray(children)) {
      for (const ch of children) {
        if (ch === null || ch === undefined || ch === false) continue;
        node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
      }
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node =
      typeof document.createElementNS === 'function'
        ? document.createElementNS(SVG_NS, tag)
        : document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'text') node.textContent = String(v);
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const ch of children) {
        if (ch === null || ch === undefined || ch === false) continue;
        node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
      }
    }
    return node;
  }

  function formatCardIndex(num, total) {
    const pad = String(num).padStart(2, '0');
    return total ? pad + ' / ' + String(total).padStart(2, '0') : pad;
  }

  function getCategoryTheme(categoryId, pluginId) {
    if (categoryId && CATEGORY_THEMES[categoryId]) return CATEGORY_THEMES[categoryId];
    if (pluginId && CATEGORY_THEMES[pluginId]) return CATEGORY_THEMES[pluginId];
    return { accent: 'blue', label: 'Extension', order: 50 };
  }

  function pickPreviewKind(slugOrCommand) {
    const s = String(slugOrCommand || '').toLowerCase();
    if (s.includes('dashboard') || s.includes('adoption') || s.includes('token') || s.includes('metric')) return 'dashboard';
    if (s.includes('slide') || s.includes('deck')) return 'slides';
    if (s.includes('sheet') || s.includes('expense') || s.includes('budget')) return 'sheet';
    if (s.includes('bigquery') || s.includes('sql') || s.includes('datastore')) return 'database';
    if (s.includes('frontend') || s.includes('port-prototype') || s.includes('browser') || s.includes('web')) return 'browser';
    if (s.includes('security') || s.includes('iam') || s.includes('scrub') || s.includes('drift') || s.includes('badge') || s.includes('wif') || s.includes('spend') || s.includes('cap') || s.includes('mdm')) return 'shield';
    if (s.includes('sharepoint') || s.includes('preflight') || s.includes('connector') || s.includes('memory') || s.includes('swarm') || s.includes('research') || s.includes('meeting') || s.includes('followup') || s.includes('contacts')) return 'graph';
    if (s.includes('automat') || s.includes('refresh') || s.includes('modernize') || s.includes('replace-demo') || s.includes('workflow')) return 'workflow';
    if (s.includes('voice') || s.includes('slop') || s.includes('brief') || s.includes('impact') || s.includes('inbox') || s.includes('live')) return 'voice';
    if (s.includes('foia') || s.includes('redact')) return 'redact';
    if (s.includes('doc') || s.includes('flyer') || s.includes('notice') || s.includes('policy') || s.includes('legal') || s.includes('rfp') || s.includes('grant') || s.includes('intake') || s.includes('statute') || s.includes('medicaid')) return 'doc';
    if (s.includes('cloud') || s.includes('deploy') || s.includes('update') || s.includes('bootstrap') || s.includes('model') || s.includes('config') || s.includes('onboard') || s.includes('find-cloud') || s.includes('orchestrator')) return 'terminal';
    return 'skills';
  }

  function buildSearchIcon() {
    return svgEl('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: '#4285f4', 'stroke-width': '2.3', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
      svgEl('circle', { cx: '11', cy: '11', r: '7' }),
      svgEl('line', { x1: '20', y1: '20', x2: '16.2', y2: '16.2' }),
    ]);
  }

  function buildSparkleIcon() {
    return svgEl('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: '#4285f4', 'aria-hidden': 'true' }, [
      svgEl('path', { d: 'M12 2C12.8 7.5 16.5 11.2 22 12C16.5 12.8 12.8 16.5 12 22C11.2 16.5 7.5 12.8 2 12C7.5 11.2 11.2 7.5 12 2Z' }),
    ]);
  }

  function buildLiveWaveIcon() {
    return svgEl('svg', { width: '13', height: '13', viewBox: '0 0 16 16', fill: 'currentColor', class: 'wv-live-wave-icon', 'aria-hidden': 'true' }, [
      svgEl('rect', { x: '1.5', y: '5.5', width: '2', height: '5', rx: '1' }),
      svgEl('rect', { x: '5', y: '3', width: '2', height: '10', rx: '1' }),
      svgEl('rect', { x: '8.5', y: '1.5', width: '2', height: '13', rx: '1' }),
      svgEl('rect', { x: '12', y: '4.5', width: '2', height: '7', rx: '1' }),
    ]);
  }

  function svgLabel(x, y, text, fill, size, anchor) {
    return svgEl('text', {
      x: String(x),
      y: String(y),
      fill: fill || '#ffffff',
      'font-size': String(size || 7),
      'font-weight': '700',
      'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      'text-anchor': anchor || 'start',
      text,
    });
  }

  function windowChrome(p, title) {
    return [
      svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bg }),
      svgEl('rect', { x: '7', y: '7', width: '134', height: '78', rx: '7', fill: '#0b101b', 'fill-opacity': '0.52', stroke: p.hi, 'stroke-opacity': '0.28', 'stroke-width': '1' }),
      svgEl('circle', { cx: '16', cy: '15', r: '2.1', fill: '#f87171' }),
      svgEl('circle', { cx: '23', cy: '15', r: '2.1', fill: '#fbbf24' }),
      svgEl('circle', { cx: '30', cy: '15', r: '2.1', fill: '#4ade80' }),
      title ? svgLabel(134, 17.5, title, p.hi, 6.2, 'end') : null,
      svgEl('line', { x1: '8', y1: '22', x2: '140', y2: '22', stroke: p.hi, 'stroke-opacity': '0.18', 'stroke-width': '1' }),
    ];
  }

  function buildMiniPreview(kind, accent) {
    const p = THUMB_PALETTES[accent] || THUMB_PALETTES.blue;
    let shapes = [];
    if (kind === 'dashboard') {
      shapes = [
        ...windowChrome(p, 'KPI'),
        svgEl('rect', { x: '15', y: '28', width: '36', height: '16', rx: '3.5', fill: p.panel }),
        svgEl('rect', { x: '56', y: '28', width: '36', height: '16', rx: '3.5', fill: p.panel }),
        svgEl('rect', { x: '97', y: '28', width: '36', height: '16', rx: '3.5', fill: p.panel }),
        svgEl('rect', { x: '20', y: '33', width: '18', height: '4', rx: '2', fill: p.hi }),
        svgEl('rect', { x: '61', y: '33', width: '22', height: '4', rx: '2', fill: '#fde68a' }),
        svgEl('rect', { x: '102', y: '33', width: '16', height: '4', rx: '2', fill: '#86efac' }),
        svgEl('rect', { x: '20', y: '63', width: '14', height: '14', rx: '2.5', fill: p.bar, 'fill-opacity': '0.75' }),
        svgEl('rect', { x: '42', y: '56', width: '14', height: '21', rx: '2.5', fill: p.bar }),
        svgEl('rect', { x: '64', y: '60', width: '14', height: '17', rx: '2.5', fill: '#fbbf24' }),
        svgEl('rect', { x: '86', y: '51', width: '14', height: '26', rx: '2.5', fill: '#34d399' }),
        svgEl('rect', { x: '108', y: '48', width: '14', height: '29', rx: '2.5', fill: p.hi }),
      ];
    } else if (kind === 'slides') {
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bg }),
        svgEl('rect', { x: '12', y: '10', width: '124', height: '56', rx: '6', fill: '#ffffff', 'fill-opacity': '0.95' }),
        svgEl('rect', { x: '12', y: '10', width: '124', height: '12', rx: '6', fill: p.panel }),
        svgEl('rect', { x: '12', y: '17', width: '124', height: '5', fill: p.panel }),
        svgEl('rect', { x: '21', y: '30', width: '48', height: '6', rx: '2.5', fill: p.bg }),
        svgEl('rect', { x: '21', y: '40', width: '38', height: '3.5', rx: '1.5', fill: '#94a3b8' }),
        svgEl('rect', { x: '21', y: '47', width: '30', height: '3.5', rx: '1.5', fill: '#cbd5e1' }),
        svgEl('rect', { x: '21', y: '54', width: '24', height: '6', rx: '3', fill: p.bar }),
        svgEl('rect', { x: '80', y: '29', width: '46', height: '30', rx: '4', fill: p.bar, 'fill-opacity': '0.18', stroke: p.bar, 'stroke-width': '1' }),
        svgEl('rect', { x: '88', y: '45', width: '7', height: '10', rx: '1.5', fill: p.bar }),
        svgEl('rect', { x: '99', y: '39', width: '7', height: '16', rx: '1.5', fill: p.panel }),
        svgEl('rect', { x: '110', y: '34', width: '7', height: '21', rx: '1.5', fill: '#f59e0b' }),
        svgEl('rect', { x: '36', y: '73', width: '22', height: '10', rx: '2.5', fill: p.hi }),
        svgEl('rect', { x: '63', y: '73', width: '22', height: '10', rx: '2.5', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.45' }),
        svgEl('rect', { x: '90', y: '73', width: '22', height: '10', rx: '2.5', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.45' }),
      ];
    } else if (kind === 'sheet') {
      shapes = [
        ...windowChrome(p, '=SUM()'),
        svgEl('rect', { x: '14', y: '28', width: '120', height: '11', rx: '2.5', fill: p.chip }),
        svgEl('rect', { x: '14', y: '42', width: '48', height: '9', rx: '2', fill: p.panel, 'fill-opacity': '0.75' }),
        svgEl('rect', { x: '65', y: '42', width: '32', height: '9', rx: '2', fill: p.panel, 'fill-opacity': '0.55' }),
        svgEl('rect', { x: '100', y: '42', width: '34', height: '9', rx: '2', fill: '#15803d', 'fill-opacity': '0.8' }),
        svgEl('rect', { x: '14', y: '54', width: '48', height: '9', rx: '2', fill: p.panel, 'fill-opacity': '0.75' }),
        svgEl('rect', { x: '65', y: '54', width: '32', height: '9', rx: '2', fill: p.panel, 'fill-opacity': '0.55' }),
        svgEl('rect', { x: '100', y: '54', width: '34', height: '9', rx: '2', fill: p.panel, 'fill-opacity': '0.7' }),
        svgEl('rect', { x: '14', y: '66', width: '83', height: '10', rx: '2', fill: p.panel, 'fill-opacity': '0.9' }),
        svgEl('rect', { x: '100', y: '66', width: '34', height: '10', rx: '2', fill: '#f59e0b' }),
        svgLabel(19, 36, 'ITEM', p.ink, 5.5),
        svgLabel(71, 36, 'PLAN', p.ink, 5.5),
        svgLabel(105, 36, 'CHECK', p.ink, 5.5),
        svgLabel(110, 73.5, 'OK', '#111827', 6),
      ];
    } else if (kind === 'database') {
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: '#0b101b' }),
        svgEl('rect', { x: '12', y: '12', width: '54', height: '4', rx: '2', fill: p.hi }),
        svgEl('rect', { x: '18', y: '21', width: '68', height: '3.5', rx: '1.5', fill: '#94a3b8' }),
        svgEl('rect', { x: '18', y: '29', width: '58', height: '3.5', rx: '1.5', fill: '#64748b' }),
        svgEl('rect', { x: '12', y: '38', width: '46', height: '4', rx: '2', fill: '#fbbf24' }),
        svgEl('rect', { x: '18', y: '47', width: '76', height: '3.5', rx: '1.5', fill: '#86efac' }),
        svgEl('rect', { x: '10', y: '62', width: '42', height: '18', rx: '5', fill: '#0d3b22', stroke: '#4ade80', 'stroke-width': '1' }),
        svgEl('rect', { x: '56', y: '62', width: '40', height: '18', rx: '5', fill: '#102a63', stroke: '#60a5fa', 'stroke-width': '1' }),
        svgEl('rect', { x: '100', y: '62', width: '38', height: '18', rx: '5', fill: '#452103', stroke: '#fbbf24', 'stroke-width': '1' }),
        svgLabel(31, 73.5, 'BigQuery', '#86efac', 6, 'middle'),
        svgLabel(76, 73.5, 'SQL', '#93c5fd', 6.2, 'middle'),
        svgLabel(119, 73.5, '@param', '#fde68a', 6, 'middle'),
      ];
    } else if (kind === 'browser') {
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bar }),
        svgEl('rect', { x: '10', y: '10', width: '128', height: '72', rx: '7', fill: '#ffffff' }),
        svgEl('circle', { cx: '19', cy: '18', r: '2.2', fill: '#ef4444' }),
        svgEl('circle', { cx: '26', cy: '18', r: '2.2', fill: '#f59e0b' }),
        svgEl('circle', { cx: '33', cy: '18', r: '2.2', fill: '#22c55e' }),
        svgEl('rect', { x: '42', y: '14.5', width: '84', height: '7', rx: '3.5', fill: '#f1f5f9' }),
        svgEl('rect', { x: '18', y: '28', width: '68', height: '24', rx: '4', fill: '#e2e8f0' }),
        svgEl('rect', { x: '92', y: '28', width: '38', height: '24', rx: '4', fill: p.hi, 'fill-opacity': '0.45' }),
        svgEl('rect', { x: '18', y: '58', width: '112', height: '15', rx: '4.5', fill: p.bar }),
        svgLabel(74, 68, 'WCAG AA · Web UI', '#ffffff', 6.4, 'middle'),
      ];
    } else if (kind === 'shield') {
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bg }),
        svgEl('path', { d: 'M74 12L106 23V46C106 64 92 75 74 81C56 75 42 64 42 46V23L74 12Z', fill: p.panel, stroke: p.hi, 'stroke-width': '2' }),
        svgEl('path', { d: 'M61 46L70 55L88 36', fill: 'none', stroke: '#86efac', 'stroke-width': '4.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        svgEl('rect', { x: '12', y: '28', width: '22', height: '5', rx: '2.5', fill: p.hi, 'fill-opacity': '0.5' }),
        svgEl('rect', { x: '12', y: '39', width: '18', height: '5', rx: '2.5', fill: p.hi, 'fill-opacity': '0.32' }),
        svgEl('rect', { x: '114', y: '28', width: '22', height: '5', rx: '2.5', fill: p.hi, 'fill-opacity': '0.5' }),
        svgEl('rect', { x: '118', y: '39', width: '18', height: '5', rx: '2.5', fill: p.hi, 'fill-opacity': '0.32' }),
      ];
    } else if (kind === 'graph') {
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bg }),
        svgEl('line', { x1: '40', y1: '28', x2: '74', y2: '47', stroke: p.hi, 'stroke-opacity': '0.6', 'stroke-width': '1.6' }),
        svgEl('line', { x1: '110', y1: '28', x2: '74', y2: '47', stroke: p.hi, 'stroke-opacity': '0.6', 'stroke-width': '1.6' }),
        svgEl('line', { x1: '40', y1: '68', x2: '74', y2: '47', stroke: p.hi, 'stroke-opacity': '0.6', 'stroke-width': '1.6' }),
        svgEl('line', { x1: '110', y1: '68', x2: '74', y2: '47', stroke: p.hi, 'stroke-opacity': '0.6', 'stroke-width': '1.6' }),
        svgEl('rect', { x: '14', y: '18', width: '48', height: '18', rx: '9', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.7' }),
        svgEl('rect', { x: '86', y: '18', width: '48', height: '18', rx: '9', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.7' }),
        svgEl('rect', { x: '14', y: '58', width: '48', height: '18', rx: '9', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.7' }),
        svgEl('rect', { x: '86', y: '58', width: '48', height: '18', rx: '9', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.7' }),
        svgEl('circle', { cx: '74', cy: '47', r: '10', fill: p.bar, stroke: '#ffffff', 'stroke-width': '1.6' }),
        svgLabel(38, 29.5, 'Notes', p.ink, 6.2, 'middle'),
        svgLabel(110, 29.5, 'Tasks', p.ink, 6.2, 'middle'),
        svgLabel(38, 69.5, 'People', p.ink, 6.2, 'middle'),
        svgLabel(110, 69.5, 'Context', p.ink, 6, 'middle'),
      ];
    } else if (kind === 'workflow') {
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bg }),
        svgEl('line', { x1: '64', y1: '30', x2: '84', y2: '30', stroke: p.hi, 'stroke-width': '1.8' }),
        svgEl('line', { x1: '109', y1: '41', x2: '109', y2: '51', stroke: p.hi, 'stroke-width': '1.8' }),
        svgEl('line', { x1: '84', y1: '62', x2: '64', y2: '62', stroke: p.hi, 'stroke-width': '1.8' }),
        svgEl('rect', { x: '14', y: '19', width: '50', height: '22', rx: '5', fill: p.bar }),
        svgEl('rect', { x: '84', y: '19', width: '50', height: '22', rx: '5', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.6' }),
        svgEl('rect', { x: '84', y: '51', width: '50', height: '22', rx: '5', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.6' }),
        svgEl('rect', { x: '14', y: '51', width: '50', height: '22', rx: '5', fill: p.chip, stroke: '#86efac', 'stroke-opacity': '0.75' }),
        svgLabel(39, 32.5, 'Trigger', '#ffffff', 6.4, 'middle'),
        svgLabel(109, 32.5, 'Verify', p.ink, 6.4, 'middle'),
        svgLabel(109, 64.5, 'Stage', p.ink, 6.4, 'middle'),
        svgLabel(39, 64.5, 'Done ✓', '#ffffff', 6.4, 'middle'),
      ];
    } else if (kind === 'voice') {
      const bars = [10, 18, 28, 16, 36, 24, 40, 20, 32, 14, 26, 34, 18, 12];
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bg }),
        svgEl('rect', { x: '18', y: '14', width: '30', height: '15', rx: '4', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.5' }),
        svgEl('rect', { x: '59', y: '14', width: '30', height: '15', rx: '4', fill: p.bar }),
        svgEl('rect', { x: '100', y: '14', width: '30', height: '15', rx: '4', fill: p.panel, stroke: p.hi, 'stroke-opacity': '0.5' }),
        svgLabel(33, 24, 'IN', p.ink, 6.4, 'middle'),
        svgLabel(74, 24, 'AI', '#ffffff', 6.4, 'middle'),
        svgLabel(115, 24, 'OUT', p.ink, 6.4, 'middle'),
        ...bars.map((h, idx) =>
          svgEl('rect', {
            x: String(20 + idx * 8),
            y: String(60 - h / 2),
            width: '4.2',
            height: String(h),
            rx: '2.1',
            fill: idx % 3 === 0 ? p.hi : p.bar,
          })
        ),
      ];
    } else if (kind === 'redact' || kind === 'doc') {
      const isRedact = kind === 'redact';
      shapes = [
        svgEl('rect', { x: '0', y: '0', width: '148', height: '92', fill: p.bg }),
        svgEl('rect', { x: '26', y: '9', width: '96', height: '74', rx: '6', fill: '#ffffff', 'fill-opacity': '0.96' }),
        svgEl('rect', { x: '36', y: '18', width: '48', height: '6', rx: '2.5', fill: p.panel }),
        svgEl('rect', { x: '92', y: '18', width: '20', height: '6', rx: '3', fill: p.bar }),
        svgEl('rect', { x: '36', y: '31', width: '76', height: '4', rx: '2', fill: '#cbd5e1' }),
        svgEl('rect', { x: '36', y: '40', width: '34', height: '4.5', rx: '2', fill: isRedact ? '#111827' : '#94a3b8' }),
        svgEl('rect', { x: '75', y: '40', width: '37', height: '4', rx: '2', fill: '#cbd5e1' }),
        svgEl('rect', { x: '36', y: '49', width: '72', height: '4', rx: '2', fill: '#cbd5e1' }),
        svgEl('rect', { x: '36', y: '58', width: '42', height: '4.5', rx: '2', fill: isRedact ? '#111827' : p.bar, 'fill-opacity': isRedact ? '1' : '0.45' }),
        svgEl('rect', { x: '83', y: '58', width: '26', height: '4.5', rx: '2', fill: isRedact ? '#f59e0b' : '#cbd5e1' }),
        svgEl('rect', { x: '36', y: '69', width: '30', height: '6', rx: '3', fill: p.panel, 'fill-opacity': '0.2' }),
      ];
    } else if (kind === 'terminal') {
      shapes = [
        ...windowChrome(p, 'CLI'),
        svgLabel(15, 36, '$ wv-suite run --dry-run', p.hi, 6.2),
        svgEl('rect', { x: '15', y: '43', width: '72', height: '3.5', rx: '1.5', fill: '#94a3b8' }),
        svgEl('rect', { x: '15', y: '52', width: '58', height: '3.5', rx: '1.5', fill: '#64748b' }),
        svgLabel(15, 67, '✓ checks passed', '#86efac', 6.4),
        svgEl('path', { d: 'M122 39C122.8 44 126 47.2 131 48C126 48.8 122.8 52 122 57C121.2 52 118 48.8 113 48C118 47.2 121.2 44 122 39Z', fill: p.hi }),
      ];
    } else {
      shapes = [
        ...windowChrome(p, 'SKILL.md'),
        svgEl('rect', { x: '15', y: '29', width: '42', height: '6', rx: '3', fill: p.bar }),
        svgEl('rect', { x: '22', y: '40', width: '64', height: '4', rx: '2', fill: p.hi }),
        svgEl('rect', { x: '22', y: '49', width: '52', height: '4', rx: '2', fill: '#94a3b8' }),
        svgEl('rect', { x: '22', y: '58', width: '70', height: '4', rx: '2', fill: p.hi, 'fill-opacity': '0.7' }),
        svgEl('rect', { x: '22', y: '67', width: '44', height: '4', rx: '2', fill: '#86efac' }),
      ];
    }
    return el('div', { className: 'wv-mini-thumb', 'aria-hidden': 'true' }, [
      svgEl('svg', { viewBox: '0 0 148 92', width: '148', height: '92', xmlns: SVG_NS }, shapes),
    ]);
  }

  window.WVShowcaseUI = {
    el,
    svgEl,
    formatCardIndex,
    getCategoryTheme,
    pickPreviewKind,
    buildMiniPreview,
    buildSearchIcon,
    buildSparkleIcon,
    buildLiveWaveIcon,
  };
})();
