/**
 * Preview — Antigravity Visual Deliverable Frontend (v2.0.0)
 * - Newest-first sorting with Search, Sort toggle & Today/Yesterday/Earlier dropdown picker
 * - Working Open in Browser, Print / PDF (unsandboxed tab), and Save HTML (~/Downloads)
 * - postMessage bridge so buttons inside embedded dashboards/slides/flyers work too!
 * - 100% Pure DOM API construction (createElement + textContent + replaceChildren).
 */
(function () {
  'use strict';

  var deliverables = [];
  var totalDeliverablesCount = 0;
  var deliverablesCap = 50;
  var deliverablesTruncated = false;
  var selectedKind = 'all';
  var searchQuery = '';
  var sortMode = 'newest';
  var dropdownOpen = false;
  var activeId = '';
  var activeDeliverable = null;
  var renderedId = '';
  var renderedMtimeMs = 0;
  var currentHtml = '';
  var lastSavedPath = '';
  var toastTimer = null;
  var previewRequestSeq = 0;
  var listRequestSeq = 0;
  var lastAutoRefreshMs = 0;
  var lastFailureContext = null;
  var AUTO_REFRESH_THROTTLE_MS = 4000;

  var STARTERS = [
    {
      cmd: '/agy-dashboard',
      label: 'Executive Dashboard',
      desc: 'KPI cards, charts & Customize Layout',
      prompt: '/agy-dashboard Spin up a branded public sector executive dashboard I can customize visually in Chrome or Edge.'
    },
    {
      cmd: '/slides',
      label: '16:9 Slide Deck',
      desc: 'Executive presentation + speaker notes',
      prompt: '/slides Build a 6-slide 16:9 public sector executive briefing deck with key metrics, roadmap, and decisions needed.'
    },
    {
      cmd: '/doc-design',
      label: 'Branded Flyer / Memo',
      desc: 'Print-ready 1-2 page brief or PDF flyer',
      prompt: '/doc-design Create a print-ready 1-page executive decision memo and stakeholder fact sheet.'
    }
  ];

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showToast(msg) {
    var t = document.getElementById('statusToast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3400);
  }

  function sidecarFetch(url, opts) {
    var fn = (window.sidecar && window.sidecar.fetch) ? window.sidecar.fetch : window.fetch.bind(window);
    return fn(url, opts);
  }

  function getTimestampMs(d) {
    if (!d) return 0;
    if (typeof d.mtimeMs === 'number' && d.mtimeMs > 0) return d.mtimeMs;
    if (d.updatedAt) {
      var parsed = Date.parse(d.updatedAt);
      if (!isNaN(parsed)) return parsed;
    }
    return 0;
  }

  function formatRelativeStamp(tsMs) {
    if (!tsMs) return '';
    var now = Date.now();
    var diff = Math.max(0, now - tsMs);
    var mins = Math.floor(diff / 60000);
    if (mins < 2) return 'Just now';
    if (mins < 60) return mins + 'm ago';
    var dt = new Date(tsMs);
    var today = new Date(now);
    var sameDay =
      dt.getFullYear() === today.getFullYear() &&
      dt.getMonth() === today.getMonth() &&
      dt.getDate() === today.getDate();
    if (sameDay) {
      return 'Today ' + dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    var yest = new Date(now - 86400000);
    var isYest =
      dt.getFullYear() === yest.getFullYear() &&
      dt.getMonth() === yest.getMonth() &&
      dt.getDate() === yest.getDate();
    if (isYest) return 'Yesterday';
    return dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function dateGroupLabel(tsMs) {
    if (!tsMs) return 'Earlier';
    var now = Date.now();
    var dt = new Date(tsMs);
    var today = new Date(now);
    if (
      dt.getFullYear() === today.getFullYear() &&
      dt.getMonth() === today.getMonth() &&
      dt.getDate() === today.getDate()
    ) {
      return 'Today';
    }
    var yest = new Date(now - 86400000);
    if (
      dt.getFullYear() === yest.getFullYear() &&
      dt.getMonth() === yest.getMonth() &&
      dt.getDate() === yest.getDate()
    ) {
      return 'Yesterday';
    }
    if (now - tsMs < 7 * 86400000) return 'This Week';
    return 'Earlier';
  }

  async function launchStarterPrompt(promptText, cmd) {
    try {
      if (window.sidecar && window.sidecar.agent) {
        if (window.sidecar.conversationId) {
          await window.sidecar.agent.sendMessage(promptText);
          showToast('Sent ' + cmd + ' to active conversation');
        } else {
          var created = await window.sidecar.agent.startConversation(promptText, cmd);
          if (created && created.conversationId && window.sidecar.ui) {
            window.sidecar.ui.toggleConversation(created.conversationId);
          }
          showToast('Started ' + cmd + ' — click Refresh here once generated');
        }
        return;
      }
    } catch {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(promptText);
      showToast('Copied prompt: ' + cmd);
    }
  }

  function renderStarterCards() {
    var grid = document.getElementById('starterGrid');
    if (!grid || grid.childElementCount > 0) return;
    STARTERS.forEach(function (s) {
      var btn = el('button', 'starter-card');
      btn.type = 'button';
      btn.appendChild(el('span', 'starter-cmd', s.cmd));
      btn.appendChild(el('span', 'starter-label', s.label));
      btn.appendChild(el('span', 'starter-desc', s.desc));
      btn.addEventListener('click', function () {
        launchStarterPrompt(s.prompt, s.cmd);
      });
      grid.appendChild(btn);
    });
  }

  function kindShortLabel(kind) {
    if (kind === 'dashboard') return 'Dashboard';
    if (kind === 'slides') return 'Slides';
    if (kind === 'flyer') return 'Doc';
    if (kind === 'ttx') return 'TTX';
    return 'App';
  }

  function filteredDeliverables() {
    var q = (searchQuery || '').trim().toLowerCase();
    var list = deliverables.filter(function (d) {
      if (selectedKind !== 'all' && d.kind !== selectedKind) return false;
      if (!q) return true;
      var hay = [
        d.title || '',
        d.fileName || '',
        kindShortLabel(d.kind),
        formatRelativeStamp(getTimestampMs(d)),
        d.updatedAt || ''
      ].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    list.sort(function (a, b) {
      if (sortMode === 'oldest') return getTimestampMs(a) - getTimestampMs(b);
      if (sortMode === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
      return getTimestampMs(b) - getTimestampMs(a);
    });
    return list;
  }

  function isVeryRecent(tsMs) {
    if (!tsMs) return false;
    return Math.max(0, Date.now() - tsMs) <= 20 * 60 * 1000;
  }

  function hideSaveConfirmBanner() {
    var banner = document.getElementById('saveConfirmBanner');
    if (banner) banner.hidden = true;
  }

  function showSaveConfirmBanner(savedPath, fileName, customTip) {
    lastSavedPath = String(savedPath || '');
    var banner = document.getElementById('saveConfirmBanner');
    var badgeEl = document.getElementById('saveConfirmBadge');
    var pathEl = document.getElementById('saveConfirmPath');
    var tipEl = document.getElementById('saveConfirmTip');
    var copyBtn = document.getElementById('copySavedPathBtn');
    var hostBtn = document.getElementById('saveHostDownloadsBtn');
    if (!banner || !pathEl) return;
    if (badgeEl) badgeEl.textContent = '\u2713 Saved to Downloads';
    pathEl.textContent = lastSavedPath || ('Downloads/' + (fileName || 'deliverable.html'));
    if (tipEl) {
      tipEl.textContent =
        customTip ||
        'Open Finder / File Explorer \u2192 Downloads and double-click to view or print in Chrome, Safari, or Edge.';
    }
    if (copyBtn) copyBtn.hidden = false;
    if (hostBtn) hostBtn.hidden = true;
    banner.hidden = false;
  }

  function showBrowserDownloadBanner(fileName, customTip) {
    lastSavedPath = '';
    var banner = document.getElementById('saveConfirmBanner');
    var badgeEl = document.getElementById('saveConfirmBadge');
    var pathEl = document.getElementById('saveConfirmPath');
    var tipEl = document.getElementById('saveConfirmTip');
    var copyBtn = document.getElementById('copySavedPathBtn');
    var hostBtn = document.getElementById('saveHostDownloadsBtn');
    if (!banner || !pathEl) return;
    if (badgeEl) badgeEl.textContent = '\u2713 Download started in your browser';
    pathEl.textContent = fileName || 'deliverable.html';
    if (tipEl) {
      tipEl.textContent =
        customTip ||
        'Check your browser Downloads (Cmd+J / Ctrl+J). If needed, use Save to Host ~/Downloads to write a copy on the sidecar host.';
    }
    if (copyBtn) copyBtn.hidden = true;
    if (hostBtn) hostBtn.hidden = false;
    banner.hidden = false;
  }

  function copyTextSafe(text) {
    var str = String(text || '');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(str).then(
        function () { return true; },
        function () { return fallbackCopy(str); }
      );
    }
    return Promise.resolve(fallbackCopy(str));
  }

  function fallbackCopy(str) {
    try {
      var ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function isLikelyRestartNetworkError(err) {
    if (!err) return false;
    var msg = String(err.message || err || '').toLowerCase();
    var name = String(err.name || '').toLowerCase();
    return (
      msg.indexOf('failed to fetch') !== -1 ||
      msg.indexOf('networkerror') !== -1 ||
      msg.indexOf('load failed') !== -1 ||
      msg.indexOf('econnrefused') !== -1 ||
      msg.indexOf('fetch failed') !== -1 ||
      name === 'typeerror'
    );
  }

  function createSidecarError(status, message, restartLikely) {
    var err = new Error(message || 'Request failed');
    err.status = typeof status === 'number' ? status : 0;
    err.restartLikely = Boolean(restartLikely);
    return err;
  }

  function formatErrorReason(err) {
    if (!err) return 'Unknown error';
    if (typeof err === 'string') return err;
    return err.message || String(err);
  }

  async function readSidecarJsonResponse(res) {
    if (!res) {
      throw createSidecarError(0, 'No response from Preview sidecar', true);
    }
    var status = typeof res.status === 'number' ? res.status : 0;
    var restartStatus = status === 401 || status === 403 || status === 502 || status === 503;
    var text = '';
    try {
      if (typeof res.text === 'function') {
        text = await res.text();
      } else if (typeof res.json === 'function') {
        var jsonFallback = await res.json();
        text = JSON.stringify(jsonFallback);
      }
    } catch (readErr) {
      throw createSidecarError(
        status,
        (status ? 'HTTP ' + status + ' — ' : '') + ((readErr && readErr.message) || 'Failed to read response'),
        restartStatus
      );
    }

    var parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        parsed = null;
      }
    }

    if ((typeof res.ok === 'boolean' && !res.ok) || (parsed && parsed.ok === false)) {
      var serverMsg = (parsed && parsed.error) || String(text || '').trim();
      var fullMsg = status
        ? 'HTTP ' + status + (serverMsg ? ' \u2014 ' + serverMsg : '')
        : (serverMsg || 'Request failed');
      throw createSidecarError(status, fullMsg, restartStatus);
    }

    if (!parsed || typeof parsed !== 'object') {
      var previewText = String(text || '').trim().slice(0, 120);
      var nonJsonMsg =
        (status ? 'HTTP ' + status + ' \u2014 ' : '') +
        'Unexpected response' +
        (previewText ? ': ' + previewText : '');
      throw createSidecarError(status, nonJsonMsg, restartStatus);
    }

    return parsed;
  }

  function hideErrorBanner(kindFilterArg) {
    if (kindFilterArg && lastFailureContext && lastFailureContext.kind !== kindFilterArg) {
      return;
    }
    lastFailureContext = null;
    var banner = document.getElementById('previewErrorBanner');
    if (banner) banner.hidden = true;
  }

  function showErrorBanner(summaryMsg, ctx) {
    var banner = document.getElementById('previewErrorBanner');
    var badgeEl = document.getElementById('previewErrorBadge');
    var msgEl = document.getElementById('previewErrorMessage');
    var reconnectBtn = document.getElementById('reconnectPreviewBtn');
    var retryBtn = document.getElementById('retryErrorBtn');
    var err = ctx && ctx.err;
    var status = err && typeof err.status === 'number' ? err.status : 0;
    var restartLikely = Boolean((err && err.restartLikely) || (!status && isLikelyRestartNetworkError(err)));
    lastFailureContext = ctx || null;

    if (!banner || !msgEl) return;

    if (badgeEl) {
      if (status === 401 || status === 403) {
        badgeEl.textContent = 'Preview Session Expired';
      } else if (restartLikely) {
        badgeEl.textContent = 'Preview Disconnected';
      } else {
        badgeEl.textContent = 'Preview Error';
      }
    }

    var textOut = String(summaryMsg || 'Request failed');
    if (restartLikely) {
      textOut += ' Preview may have restarted with a new session token. Close and reopen Preview from Plugins to reconnect.';
    }
    msgEl.textContent = textOut;

    if (reconnectBtn) {
      var canToggle = Boolean(
        restartLikely &&
        window.sidecar &&
        window.sidecar.ui &&
        typeof window.sidecar.ui.toggleAuxPane === 'function'
      );
      reconnectBtn.hidden = !canToggle;
    }
    if (retryBtn) {
      retryBtn.hidden = !lastFailureContext;
    }
    banner.hidden = false;
  }

  function hideUpdateBanner() {
    var banner = document.getElementById('updateNoticeBanner');
    if (banner) banner.hidden = true;
  }

  function showUpdateBanner(item) {
    var banner = document.getElementById('updateNoticeBanner');
    var textEl = document.getElementById('updateNoticeText');
    if (!banner || !textEl || !item) return;
    var stamp = formatRelativeStamp(getTimestampMs(item));
    textEl.textContent =
      'Newer version of "' + (item.title || item.id) + '" saved' + (stamp ? ' (' + stamp + ')' : '') + '. Reload when ready.';
    banner.hidden = false;
  }

  function updateSubtitleAndButtons() {
    var sub = document.getElementById('previewSubtitle');
    var openBrowserBtn = document.getElementById('openBrowserBtn');
    var saveBtn = document.getElementById('saveDownloadsBtn');
    var openConvBtn = document.getElementById('openConvBtn');
    var finderBar = document.getElementById('artifactFinderBar');
    var pickerBtn = document.getElementById('artifactPickerBtn');
    var searchIn = document.getElementById('artifactSearchInput');
    var clearBtn = document.getElementById('clearSearchBtn');

    var visible = filteredDeliverables();
    var isTruncated = Boolean(deliverablesTruncated || totalDeliverablesCount > deliverables.length);
    if (finderBar) finderBar.hidden = deliverables.length === 0;
    if (pickerBtn) {
      if (isTruncated) {
        pickerBtn.textContent =
          visible.length === deliverables.length
            ? 'Newest ' + visible.length + ' of ' + totalDeliverablesCount + ' \u25BE'
            : 'Showing ' + visible.length + ' of newest ' + deliverables.length + ' (' + totalDeliverablesCount + ' total) \u25BE';
      } else {
        pickerBtn.textContent = 'All Artifacts (' + visible.length + ') \u25BE';
      }
      pickerBtn.setAttribute('aria-expanded', String(dropdownOpen));
    }
    if (searchIn && deliverables.length > 0) {
      searchIn.placeholder = isTruncated
        ? 'Search newest ' + deliverables.length + ' of ' + totalDeliverablesCount + ' artifacts...'
        : 'Search ' + deliverables.length + ' artifacts by title, type, or date...';
    }
    if (clearBtn) {
      clearBtn.hidden = !String(searchQuery || '').trim();
    }

    if (sub) {
      if (deliverables.length === 0) {
        sub.textContent = 'Dashboards, 16:9 Slides & Branded Docs';
      } else {
        var latestStamp = activeDeliverable ? formatRelativeStamp(getTimestampMs(activeDeliverable)) : '';
        if (isTruncated) {
          sub.textContent =
            'Showing newest ' +
            deliverables.length +
            ' of ' +
            totalDeliverablesCount +
            ' artifacts' +
            (latestStamp ? ' \u00B7 Viewing: ' + latestStamp : '');
        } else {
          sub.textContent =
            deliverables.length +
            (deliverables.length === 1 ? ' artifact' : ' artifacts') +
            ' \u00B7 Newest first' +
            (latestStamp ? ' \u00B7 Viewing: ' + latestStamp : '');
        }
      }
    }

    var hasActive = Boolean(activeDeliverable && currentHtml);
    if (openBrowserBtn) openBrowserBtn.disabled = !hasActive;
    if (saveBtn) saveBtn.disabled = !hasActive;
    if (openConvBtn) {
      var canJump = Boolean(
        activeDeliverable &&
        activeDeliverable.convId &&
        window.sidecar &&
        window.sidecar.ui &&
        typeof window.sidecar.ui.toggleConversation === 'function'
      );
      openConvBtn.hidden = !canJump;
    }
  }

  function renderDropdown() {
    var menu = document.getElementById('artifactDropdown');
    if (!menu) return;
    menu.hidden = !dropdownOpen;
    if (!dropdownOpen) return;
    menu.replaceChildren();

    var visible = filteredDeliverables();
    if (!visible.length) {
      menu.appendChild(el('div', 'artifact-group-label', 'No matching artifacts'));
      return;
    }

    var lastGroup = '';
    visible.forEach(function (d) {
      var ts = getTimestampMs(d);
      var grp = sortMode === 'title' ? 'Alphabetical' : dateGroupLabel(ts);
      if (grp !== lastGroup) {
        lastGroup = grp;
        menu.appendChild(el('div', 'artifact-group-label', grp));
      }
      var item = el('button', 'artifact-dropdown-item' + (d.id === activeId ? ' active' : ''));
      item.type = 'button';
      var left = el('span', 'artifact-dropdown-left');
      left.appendChild(el('span', 'tab-kind-tag', kindShortLabel(d.kind)));
      left.appendChild(el('span', 'artifact-dropdown-title', d.title || d.id));
      if (isVeryRecent(ts)) {
        left.appendChild(el('span', 'artifact-new-badge', 'NEW'));
      }
      item.appendChild(left);
      item.appendChild(el('span', 'artifact-time-tag', formatRelativeStamp(ts)));
      item.addEventListener('click', function () {
        activeId = d.id;
        activeDeliverable = d;
        dropdownOpen = false;
        hideSaveConfirmBanner();
        hideUpdateBanner();
        renderDropdown();
        renderTabs();
        loadSelectedPreview(d.id);
      });
      menu.appendChild(item);
    });
  }

  function renderKindFilter() {
    var bar = document.getElementById('kindFilterBar');
    if (!bar) return;
    bar.replaceChildren();

    if (deliverables.length < 2) {
      bar.hidden = true;
      return;
    }

    var counts = { all: deliverables.length };
    deliverables.forEach(function (d) {
      var k = d.kind || 'interactive';
      counts[k] = (counts[k] || 0) + 1;
    });

    var kinds = Object.keys(counts).filter(function (k) { return k !== 'all' && counts[k] > 0; });
    if (kinds.length < 2) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;
    var labels = {
      all: 'All (' + counts.all + ')',
      dashboard: 'Dashboards (' + (counts.dashboard || 0) + ')',
      slides: 'Slides (' + (counts.slides || 0) + ')',
      flyer: 'Docs & Flyers (' + (counts.flyer || 0) + ')',
      ttx: 'TTX (' + (counts.ttx || 0) + ')',
      interactive: 'Interactive (' + (counts.interactive || 0) + ')'
    };

    ['all'].concat(kinds).forEach(function (k) {
      var chip = el('button', 'kind-chip' + (selectedKind === k ? ' active' : ''), labels[k] || k);
      chip.type = 'button';
      chip.addEventListener('click', function () {
        selectedKind = k;
        renderKindFilter();
        renderTabs();
        renderDropdown();
        if (filteredDeliverables().length > 0 && (activeId !== renderedId || !currentHtml)) {
          loadSelectedPreview(activeId);
        }
      });
      bar.appendChild(chip);
    });
  }

  function renderTabs() {
    var bar = document.getElementById('deliverableTabs');
    var empty = document.getElementById('emptyState');
    var frame = document.getElementById('previewFrame');
    if (!bar) return;

    bar.replaceChildren();
    var visible = filteredDeliverables();

    if (!visible.length) {
      activeDeliverable = null;
      renderedId = '';
      renderedMtimeMs = 0;
      currentHtml = '';
      if (empty) empty.hidden = false;
      if (frame) frame.hidden = true;
      updateSubtitleAndButtons();
      return;
    }

    if (!activeId || !visible.some(function (d) { return d.id === activeId; })) {
      activeId = visible[0].id;
    }
    activeDeliverable = visible.find(function (d) { return d.id === activeId; }) || visible[0];

    visible.forEach(function (d) {
      var ts = getTimestampMs(d);
      var stamp = formatRelativeStamp(ts);
      var btn = el('button', 'tab-pill' + (d.id === activeId ? ' active' : ''));
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(d.id === activeId));
      btn.title = (d.title || d.id) + (stamp ? ' · ' + stamp : '') + (d.fileName ? ' (' + d.fileName + ')' : '');
      btn.appendChild(el('span', 'tab-kind-tag', kindShortLabel(d.kind)));
      btn.appendChild(el('span', '', d.title || d.id));
      if (isVeryRecent(ts)) {
        btn.appendChild(el('span', 'artifact-new-badge', 'NEW'));
      }
      if (stamp) {
        btn.appendChild(el('span', 'artifact-time-tag', stamp));
      }
      btn.addEventListener('click', function () {
        activeId = d.id;
        activeDeliverable = d;
        hideSaveConfirmBanner();
        hideUpdateBanner();
        renderTabs();
        renderDropdown();
        loadSelectedPreview(d.id);
      });
      bar.appendChild(btn);
    });

    updateSubtitleAndButtons();
  }

  function loadSelectedPreview(explicitId) {
    var empty = document.getElementById('emptyState');
    var frame = document.getElementById('previewFrame');
    var visible = filteredDeliverables();
    var targetId = String(explicitId || activeId || '');
    if (!visible.length || !targetId || !frame) return Promise.resolve(false);

    var requestedMeta =
      visible.find(function (d) { return d.id === targetId; }) ||
      deliverables.find(function (d) { return d.id === targetId; }) ||
      activeDeliverable;
    var seq = ++previewRequestSeq;

    return sidecarFetch('/api/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: targetId })
    })
      .then(readSidecarJsonResponse)
      .then(function (data) {
        if (seq !== previewRequestSeq) return false;
        var loadedDeliverable = data.deliverable || requestedMeta || activeDeliverable;
        activeId = (loadedDeliverable && loadedDeliverable.id) || targetId;
        activeDeliverable = loadedDeliverable;
        renderedId = activeId;
        renderedMtimeMs = getTimestampMs(loadedDeliverable);
        currentHtml = data.html || '';
        if (empty) empty.hidden = true;
        frame.hidden = false;
        frame.srcdoc = currentHtml;
        hideErrorBanner('render');
        hideUpdateBanner();
        renderTabs();
        renderDropdown();
        return true;
      })
      .catch(function (err) {
        if (seq !== previewRequestSeq) return false;
        var reason = formatErrorReason(err);
        var requestedTitle = (requestedMeta && (requestedMeta.title || requestedMeta.id)) || targetId;
        var visibleAfter = filteredDeliverables();
        var fallbackMatch = renderedId && currentHtml
          ? visibleAfter.find(function (d) { return d.id === renderedId; })
          : null;
        if (fallbackMatch) {
          activeId = fallbackMatch.id;
          activeDeliverable = fallbackMatch;
          renderTabs();
          renderDropdown();
          showErrorBanner(
            'Could not load "' + requestedTitle + '" (' + reason + '). Still showing "' + (fallbackMatch.title || fallbackMatch.id) + '".',
            { kind: 'render', targetId: targetId, err: err }
          );
        } else {
          renderedId = '';
          renderedMtimeMs = 0;
          currentHtml = '';
          frame.hidden = true;
          if (empty) empty.hidden = false;
          updateSubtitleAndButtons();
          showErrorBanner(
            'Could not load "' + requestedTitle + '" (' + reason + ').',
            { kind: 'render', targetId: targetId, err: err }
          );
        }
        return false;
      });
  }

  function fetchDeliverables(modeArg) {
    var mode = modeArg === true ? 'manual' : (modeArg === false || !modeArg ? 'init' : String(modeArg));
    var seq = ++listRequestSeq;
    if (mode === 'manual' || mode === 'init') {
      lastAutoRefreshMs = Date.now();
    }

    return sidecarFetch('/api/deliverables')
      .then(readSidecarJsonResponse)
      .then(function (data) {
        if (seq !== listRequestSeq) return false;
        var nextList = Array.isArray(data.deliverables) ? data.deliverables : [];
        deliverables = nextList;
        totalDeliverablesCount = typeof data.totalCount === 'number' ? data.totalCount : nextList.length;
        deliverablesCap = typeof data.cap === 'number' && data.cap > 0 ? data.cap : 50;
        deliverablesTruncated = Boolean(data.truncated) || totalDeliverablesCount > nextList.length;

        var hasSelection = Boolean(activeId && deliverables.some(function (d) { return d.id === activeId; }));
        if (!hasSelection) {
          activeId = deliverables.length > 0 ? deliverables[0].id : '';
        }
        if (selectedKind !== 'all' && !deliverables.some(function (d) { return d.kind === selectedKind; })) {
          selectedKind = 'all';
        }

        hideErrorBanner('list');
        renderKindFilter();
        renderTabs();
        renderDropdown();

        if (deliverables.length > 0) {
          var selectedItem = deliverables.find(function (d) { return d.id === activeId; }) || deliverables[0];
          var selectedTs = getTimestampMs(selectedItem);
          var needsRender = !hasSelection || renderedId !== activeId || !currentHtml;

          if (mode === 'auto') {
            if (needsRender) {
              loadSelectedPreview(activeId);
            } else if (renderedMtimeMs > 0 && selectedTs > renderedMtimeMs) {
              showUpdateBanner(selectedItem);
            }
          } else if (mode === 'manual') {
            hideUpdateBanner();
            loadSelectedPreview(activeId);
          } else if (needsRender) {
            loadSelectedPreview(activeId);
          }
        } else {
          renderedId = '';
          renderedMtimeMs = 0;
          currentHtml = '';
          hideUpdateBanner();
        }

        if (mode === 'manual') {
          var countLabel = deliverablesTruncated
            ? 'Showing newest ' + deliverables.length + ' of ' + totalDeliverablesCount + ' artifacts'
            : deliverables.length + (deliverables.length === 1 ? ' artifact' : ' artifacts') + ' sorted newest first';
          showToast(
            deliverables.length > 0
              ? 'Refreshed \u2014 ' + countLabel
              : 'No HTML deliverables found yet'
          );
        }
        return true;
      })
      .catch(function (err) {
        if (seq !== listRequestSeq) return false;
        var reason = formatErrorReason(err);
        showErrorBanner(
          'Could not refresh deliverable list (' + reason + ').',
          { kind: 'list', mode: mode, err: err }
        );
        if (mode === 'manual') {
          showToast('Refresh failed: ' + reason);
        }
        return false;
      });
  }

  function maybeAutoRefresh() {
    if (typeof document.visibilityState === 'string' && document.visibilityState !== 'visible') {
      return;
    }
    var now = Date.now();
    if (now - lastAutoRefreshMs < AUTO_REFRESH_THROTTLE_MS) {
      return;
    }
    lastAutoRefreshMs = now;
    fetchDeliverables('auto');
  }

  // Returns true only when the host actually handed back a window. window.open(..., 'noopener') always
  // returns null by spec, so it cannot be used to detect a blocked pop-out; open without it and drop the
  // opener reference immediately instead. The raw page is served with a CSP sandbox (opaque origin).
  function openInUnsandboxedTab(urlPath) {
    var fullUrl = new URL(urlPath, window.location.origin).href;
    var opened = null;
    try {
      opened = window.open(fullUrl, '_blank');
    } catch (_) {
      opened = null;
    }
    if (!opened) return false;
    try { opened.opener = null; } catch (_) {}
    return true;
  }

  async function saveToUserDownloads(customTip) {
    if (!activeId) return false;
    try {
      var res = await sidecarFetch('/api/save-download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: activeId })
      });
      var data = await res.json();
      if (data && data.ok) {
        showSaveConfirmBanner(data.savedPath, data.fileName, customTip);
        showToast('Saved to Downloads/' + data.fileName);
        return true;
      }
      showToast('Save failed: ' + ((data && data.error) || 'Could not write to Downloads'));
    } catch (err) {
      showToast('Could not save to Downloads — try Open in Browser instead.');
    }
    return false;
  }

  function handleSaveToDownloads(customTip) {
    if (!activeId) return Promise.resolve(false);
    if (openInUnsandboxedTab('/download?id=' + encodeURIComponent(activeId))) {
      var fileName = (activeDeliverable && (activeDeliverable.fileName || activeDeliverable.subtitle)) || 'deliverable.html';
      showBrowserDownloadBanner(fileName, customTip);
      showToast('Download started in your browser: ' + fileName);
      return Promise.resolve(true);
    }
    return saveToUserDownloads(customTip);
  }

  function handleOpenInBrowser() {
    if (!activeId) return;
    if (openInUnsandboxedTab('/api/raw?id=' + encodeURIComponent(activeId))) {
      showToast('Opened full-screen in browser tab');
      return;
    }
    saveToUserDownloads('This app did not hand back a browser tab, so the file was saved to Downloads. Double-click it there to open it in Chrome, Safari, or Edge.');
  }

  function init() {
    renderStarterCards();
    var tokenMeter = window.AGYTokenPill ? window.AGYTokenPill.mount(document.querySelector('.header-actions')) : null;

    var refreshBtn = document.getElementById('refreshListBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        if (tokenMeter) tokenMeter.refresh();
        fetchDeliverables(true);
      });
    }

    var openConvBtn = document.getElementById('openConvBtn');
    if (openConvBtn) {
      openConvBtn.addEventListener('click', function () {
        if (activeDeliverable && activeDeliverable.convId && window.sidecar && window.sidecar.ui) {
          window.sidecar.ui.toggleConversation(activeDeliverable.convId);
        }
      });
    }

    var saveBtn = document.getElementById('saveDownloadsBtn');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        handleSaveToDownloads();
      });
    }

    var saveHostBtn = document.getElementById('saveHostDownloadsBtn');
    if (saveHostBtn) {
      saveHostBtn.addEventListener('click', function () {
        saveToUserDownloads();
      });
    }

    var openBrowserBtn = document.getElementById('openBrowserBtn');
    if (openBrowserBtn) {
      openBrowserBtn.addEventListener('click', handleOpenInBrowser);
    }

    var copyPathBtn = document.getElementById('copySavedPathBtn');
    if (copyPathBtn) {
      copyPathBtn.addEventListener('click', function () {
        if (!lastSavedPath) return;
        copyTextSafe(lastSavedPath).then(function (copied) {
          showToast(copied ? 'Copied Downloads path to clipboard' : lastSavedPath);
        });
      });
    }

    var dismissSaveBtn = document.getElementById('dismissSaveBannerBtn');
    if (dismissSaveBtn) {
      dismissSaveBtn.addEventListener('click', hideSaveConfirmBanner);
    }

    var dismissErrBtn = document.getElementById('dismissErrorBannerBtn');
    if (dismissErrBtn) {
      dismissErrBtn.addEventListener('click', function () {
        hideErrorBanner();
      });
    }

    var retryErrBtn = document.getElementById('retryErrorBtn');
    if (retryErrBtn) {
      retryErrBtn.addEventListener('click', function () {
        var ctx = lastFailureContext;
        if (ctx && ctx.kind === 'render') {
          loadSelectedPreview(ctx.targetId || activeId);
        } else {
          fetchDeliverables('manual');
        }
      });
    }

    var reconnectBtn = document.getElementById('reconnectPreviewBtn');
    if (reconnectBtn) {
      reconnectBtn.addEventListener('click', function () {
        if (window.sidecar && window.sidecar.ui && typeof window.sidecar.ui.toggleAuxPane === 'function') {
          try {
            window.sidecar.ui.toggleAuxPane({
              tabType: 'sidecarView',
              uri: 'sidecar://agy-design-studio/agy-design-preview/'
            });
            showToast('Requested Preview reconnect — if the pane does not reload, close and reopen Preview from Plugins.');
          } catch (_) {
            showToast('Close and reopen Preview from Plugins to reconnect.');
          }
        } else {
          showToast('Close and reopen Preview from Plugins to reconnect.');
        }
      });
    }

    var reloadUpdatedBtn = document.getElementById('reloadUpdatedBtn');
    if (reloadUpdatedBtn) {
      reloadUpdatedBtn.addEventListener('click', function () {
        hideUpdateBanner();
        loadSelectedPreview(renderedId || activeId);
      });
    }

    var dismissUpdateBtn = document.getElementById('dismissUpdateBannerBtn');
    if (dismissUpdateBtn) {
      dismissUpdateBtn.addEventListener('click', hideUpdateBanner);
    }

    var searchIn = document.getElementById('artifactSearchInput');
    if (searchIn) {
      searchIn.addEventListener('input', function () {
        searchQuery = searchIn.value || '';
        renderTabs();
        renderDropdown();
        if (filteredDeliverables().length > 0 && (activeId !== renderedId || !currentHtml)) {
          loadSelectedPreview(activeId);
        }
      });
    }

    var clearSearchBtn = document.getElementById('clearSearchBtn');
    if (clearSearchBtn) {
      clearSearchBtn.addEventListener('click', function () {
        searchQuery = '';
        if (searchIn) searchIn.value = '';
        renderTabs();
        renderDropdown();
        if (filteredDeliverables().length > 0 && (activeId !== renderedId || !currentHtml)) {
          loadSelectedPreview(activeId);
        }
        if (searchIn) searchIn.focus();
      });
    }

    var sortSel = document.getElementById('artifactSortSelect');
    if (sortSel) {
      sortSel.addEventListener('change', function () {
        sortMode = sortSel.value || 'newest';
        renderTabs();
        renderDropdown();
      });
    }

    var pickerBtn = document.getElementById('artifactPickerBtn');
    if (pickerBtn) {
      pickerBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        dropdownOpen = !dropdownOpen;
        renderDropdown();
        updateSubtitleAndButtons();
      });
    }

    document.addEventListener('click', function (ev) {
      if (!dropdownOpen) return;
      var wrap = document.querySelector('.artifact-picker-wrap');
      if (wrap && !wrap.contains(ev.target)) {
        dropdownOpen = false;
        renderDropdown();
        updateSubtitleAndButtons();
      }
    });

    // Listen for action delegation from embedded dashboards, slides & flyers inside previewFrame
    window.addEventListener('message', function (ev) {
      var frame = document.getElementById('previewFrame');
      if (!frame || ev.source !== frame.contentWindow) return;
      if (!ev.data || (ev.data.type !== 'agy-preview-action' && ev.data.type !== 'wv-preview-action')) return;
      if (ev.data.action === 'print') {
        handleSaveToDownloads('Download started in your browser (or saved to Downloads) — open and press Cmd+P / Ctrl+P to print or save as PDF.');
      } else if (
        ev.data.action === 'save-downloads' ||
        ev.data.action === 'open' ||
        ev.data.action === 'open-or-save' ||
        ev.data.action === 'download'
      ) {
        handleSaveToDownloads();
      }
    });

    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', maybeAutoRefresh);
    }
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('focus', maybeAutoRefresh);
    }

    lastAutoRefreshMs = Date.now();
    fetchDeliverables('init');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
