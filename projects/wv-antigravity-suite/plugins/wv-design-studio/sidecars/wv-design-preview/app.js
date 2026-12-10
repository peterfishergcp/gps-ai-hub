/**
 * WV Preview — Antigravity Visual Deliverable Frontend (v2.5.2)
 * - Auto-refreshes deliverable index on focus/visibility without losing selection
 * - Request ordering guard + explicit HTTP/network/sidecar-restart error surfacing
 * - Working Open in Browser, Print / PDF (unsandboxed tab), and Save HTML (~/Downloads)
 * - postMessage bridge so buttons inside embedded dashboards/slides/flyers work too!
 * - 100% Pure DOM API construction (createElement + textContent + replaceChildren).
 */
(function () {
  'use strict';

  var AUTO_REFRESH_THROTTLE_MS = 4000;
  var deliverables = [];
  var totalDeliverablesCount = 0;
  var maxDeliverablesCap = 50;
  var selectedKind = 'all';
  var searchQuery = '';
  var sortMode = 'newest';
  var dropdownOpen = false;
  var activeId = '';
  var activeDeliverable = null;
  var currentHtml = '';
  var loadedArtifactId = '';
  var loadedArtifactMtimeMs = 0;
  var staleUpdateAvailable = false;
  var isLoadingPreview = false;
  var listRequestSeq = 0;
  var renderRequestSeq = 0;
  var retryErrorHandler = null;
  var lastAutoRefreshMs = 0;
  var lastSavedPath = '';
  var toastTimer = null;

  var STARTERS = [
    {
      cmd: '/wv-dashboard',
      label: 'Executive Dashboard',
      desc: 'KPI cards, charts & Customize Layout',
      prompt: '/wv-dashboard Spin up a West Virginia branded executive dashboard I can customize visually in Chrome or Edge.'
    },
    {
      cmd: '/slides',
      label: '16:9 Slide Deck',
      desc: 'Executive presentation + speaker notes',
      prompt: '/slides Build a 6-slide 16:9 West Virginia executive briefing deck with key metrics, roadmap, and decisions needed.'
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

  function hidePreviewErrorBanner() {
    var banner = document.getElementById('previewErrorBanner');
    if (banner) banner.hidden = true;
    retryErrorHandler = null;
  }

  function hideStaleUpdateBanner() {
    staleUpdateAvailable = false;
    var banner = document.getElementById('staleUpdateBanner');
    if (banner) banner.hidden = true;
  }

  function showStaleUpdateBanner(title) {
    staleUpdateAvailable = true;
    var banner = document.getElementById('staleUpdateBanner');
    var tip = document.getElementById('staleUpdateTip');
    if (!banner) return;
    if (tip) {
      tip.textContent =
        '"' + (title || 'This artifact') + '" changed on disk. Click Reload Artifact when you are ready to view the update.';
    }
    banner.hidden = false;
  }

  function isSessionDisconnectedError(err) {
    if (!err) return false;
    if (err.isSessionStale) return true;
    var status = Number(err.httpStatus || 0);
    if (status === 401 || status === 403 || status === 502 || status === 503) return true;
    if (!status) {
      var msg = String(err.message || '');
      if (err.name === 'TypeError' || /failed to fetch|network|load failed|connection|abort|fetch/i.test(msg)) {
        return true;
      }
    }
    return false;
  }

  async function parseSidecarResponse(res, fallbackLabel) {
    if (!res) {
      var emptyErr = new Error((fallbackLabel || 'Request failed') + ' (no response)');
      emptyErr.isSessionStale = true;
      throw emptyErr;
    }
    var rawText = '';
    try {
      if (typeof res.text === 'function') {
        rawText = await res.text();
      } else if (typeof res.json === 'function') {
        var direct = await res.json();
        rawText = JSON.stringify(direct);
      }
    } catch (_) {
      rawText = '';
    }
    var parsed = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch (_) {
        parsed = null;
      }
    }
    var serverText =
      parsed && parsed.error
        ? String(parsed.error)
        : rawText
          ? String(rawText).replace(/\s+/g, ' ').trim().slice(0, 180)
          : '';
    if (res.ok === false) {
      var httpErr = new Error('HTTP ' + (res.status || 'Error') + (serverText ? ' (' + serverText + ')' : ''));
      httpErr.httpStatus = res.status || 0;
      httpErr.serverMessage = serverText;
      httpErr.isSessionStale =
        httpErr.httpStatus === 401 ||
        httpErr.httpStatus === 403 ||
        httpErr.httpStatus === 502 ||
        httpErr.httpStatus === 503;
      throw httpErr;
    }
    if (!parsed || typeof parsed !== 'object') {
      var badJson = new Error((fallbackLabel || 'Invalid server response') + (serverText ? ' (' + serverText + ')' : ' (non-JSON response)'));
      badJson.httpStatus = res.status || 0;
      throw badJson;
    }
    if (parsed.ok === false) {
      var apiErr = new Error(serverText || fallbackLabel || 'Request failed');
      apiErr.httpStatus = res.status || 200;
      apiErr.serverMessage = serverText;
      throw apiErr;
    }
    return parsed;
  }

  function showPreviewError(err, actionLabel, onRetry) {
    var banner = document.getElementById('previewErrorBanner');
    var badgeEl = document.getElementById('previewErrorBadge');
    var msgEl = document.getElementById('previewErrorMsg');
    var retryBtn = document.getElementById('retryErrorBtn');
    var stale = isSessionDisconnectedError(err);
    var reason = (err && err.message) ? String(err.message) : 'Unknown error';
    var frameNotice = '';
    if (loadedArtifactId && activeId && loadedArtifactId !== activeId) {
      var loadedItem = deliverables.find(function (d) { return d.id === loadedArtifactId; });
      frameNotice = ' Frame still displays "' + ((loadedItem && loadedItem.title) || loadedArtifactId) + '".';
    }
    var fullMessage = stale
      ? (actionLabel || 'Preview request') + ' failed: ' + reason + '. The Preview sidecar may have restarted or disconnected — close and reopen WV Preview to reconnect.' + frameNotice
      : (actionLabel || 'Preview request') + ' failed: ' + reason + '.' + frameNotice;

    retryErrorHandler = typeof onRetry === 'function' ? onRetry : null;
    if (badgeEl) badgeEl.textContent = stale ? '! Preview Disconnected' : '! Sync Error';
    if (msgEl) msgEl.textContent = fullMessage;
    if (retryBtn) retryBtn.hidden = !retryErrorHandler;
    if (banner) banner.hidden = false;
    showToast(fullMessage);
  }

  function showDownloadBannerState(opts) {
    var banner = document.getElementById('saveConfirmBanner');
    var badgeEl = document.getElementById('saveConfirmBadge');
    var pathEl = document.getElementById('saveConfirmPath');
    var tipEl = document.getElementById('saveConfirmTip');
    var copyBtn = document.getElementById('copySavedPathBtn');
    var hostBtn = document.getElementById('saveToHostBtn');
    if (!banner || !pathEl) return;

    var mode = opts && opts.mode === 'browser' ? 'browser' : 'host';
    if (mode === 'browser') {
      lastSavedPath = '';
      if (badgeEl) badgeEl.textContent = '\u2713 Download started in your browser';
      pathEl.textContent = (opts && opts.fileName) || 'deliverable.html';
      if (tipEl) {
        tipEl.textContent =
          (opts && opts.customTip) ||
          'Check your browser Downloads (Cmd+J on Mac / Ctrl+J on Windows).';
      }
      if (copyBtn) copyBtn.hidden = true;
      if (hostBtn) hostBtn.hidden = false;
    } else {
      lastSavedPath = String((opts && opts.savedPath) || '');
      if (badgeEl) badgeEl.textContent = '\u2713 Saved to Downloads';
      pathEl.textContent = lastSavedPath || ('Downloads/' + ((opts && opts.fileName) || 'deliverable.html'));
      if (tipEl) {
        tipEl.textContent =
          (opts && opts.customTip) ||
          'Open Finder / File Explorer \u2192 Downloads and double-click to view or print in Chrome, Safari, or Edge.';
      }
      if (copyBtn) copyBtn.hidden = false;
      if (hostBtn) hostBtn.hidden = true;
    }
    banner.hidden = false;
  }

  function showSaveConfirmBanner(savedPath, fileName, customTip) {
    showDownloadBannerState({
      mode: 'host',
      savedPath: savedPath,
      fileName: fileName,
      customTip: customTip
    });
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
    var isCapped = totalDeliverablesCount > deliverables.length && deliverables.length > 0;
    if (finderBar) finderBar.hidden = deliverables.length === 0;
    if (pickerBtn) {
      pickerBtn.textContent =
        isCapped
          ? 'All Artifacts (' + visible.length + ' of ' + totalDeliverablesCount + ') \u25BE'
          : 'All Artifacts (' + visible.length + ') \u25BE';
      pickerBtn.setAttribute('aria-expanded', String(dropdownOpen));
    }
    if (searchIn && deliverables.length > 0) {
      searchIn.placeholder = 'Search ' + deliverables.length + ' artifacts by title, type, or date...';
    }
    if (clearBtn) {
      clearBtn.hidden = !String(searchQuery || '').trim();
    }

    if (sub) {
      if (deliverables.length === 0) {
        sub.textContent = 'Dashboards, 16:9 Slides & Branded Docs';
      } else {
        var latestStamp = activeDeliverable ? formatRelativeStamp(getTimestampMs(activeDeliverable)) : '';
        var countSummary = isCapped
          ? 'Showing newest ' + deliverables.length + ' of ' + totalDeliverablesCount + ' artifacts'
          : deliverables.length + (deliverables.length === 1 ? ' artifact' : ' artifacts') + ' \u00B7 Newest first';
        sub.textContent =
          countSummary +
          (isLoadingPreview ? ' \u00B7 Loading...' : (latestStamp ? ' \u00B7 Viewing: ' + latestStamp : ''));
      }
    }

    var hasActive = Boolean(activeDeliverable && currentHtml && loadedArtifactId === activeId);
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
    if (totalDeliverablesCount > deliverables.length && deliverables.length > 0) {
      menu.appendChild(
        el(
          'div',
          'artifact-cap-notice',
          'Showing newest ' + deliverables.length + ' of ' + totalDeliverablesCount + ' artifacts'
        )
      );
    }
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
        renderDropdown();
        renderTabs();
        loadSelectedPreview();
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
        if (activeId && activeId !== loadedArtifactId) {
          loadSelectedPreview();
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
      if (empty) empty.hidden = false;
      if (frame) frame.hidden = true;
      updateSubtitleAndButtons();
      return;
    }

    if (!activeId || !visible.some(function (d) { return d.id === activeId; })) {
      activeId = visible[0].id;
    }
    activeDeliverable = visible.find(function (d) { return d.id === activeId; }) || visible[0];
    if (loadedArtifactId && loadedArtifactId === activeId && currentHtml) {
      if (empty) empty.hidden = true;
      if (frame) frame.hidden = false;
    }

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
        renderTabs();
        renderDropdown();
        loadSelectedPreview();
      });
      bar.appendChild(btn);
    });

    updateSubtitleAndButtons();
  }

  function loadSelectedPreview() {
    var empty = document.getElementById('emptyState');
    var frame = document.getElementById('previewFrame');
    var targetId = activeId;
    if (!targetId || !frame) return Promise.resolve(false);

    var seq = ++renderRequestSeq;
    isLoadingPreview = true;
    hidePreviewErrorBanner();
    hideStaleUpdateBanner();
    updateSubtitleAndButtons();

    return sidecarFetch('/api/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: targetId })
    })
      .then(function (r) { return parseSidecarResponse(r, 'Could not load artifact'); })
      .then(function (data) {
        if (seq !== renderRequestSeq || targetId !== activeId) {
          return false;
        }
        isLoadingPreview = false;
        currentHtml = data.html || '';
        activeDeliverable = data.deliverable || activeDeliverable;
        loadedArtifactId = targetId;
        loadedArtifactMtimeMs = getTimestampMs(activeDeliverable);
        hideStaleUpdateBanner();
        hidePreviewErrorBanner();
        if (empty) empty.hidden = true;
        frame.hidden = false;
        frame.srcdoc = currentHtml;
        updateSubtitleAndButtons();
        return true;
      })
      .catch(function (err) {
        if (seq !== renderRequestSeq || targetId !== activeId) {
          return false;
        }
        isLoadingPreview = false;
        var label = (activeDeliverable && activeDeliverable.title) || targetId;
        showPreviewError(err, 'Could not load "' + label + '"', function () {
          loadSelectedPreview();
        });
        updateSubtitleAndButtons();
        return false;
      });
  }

  function fetchDeliverables(refreshMode) {
    var mode =
      refreshMode === true
        ? 'manual'
        : refreshMode === false || !refreshMode
          ? 'initial'
          : String(refreshMode);
    var seq = ++listRequestSeq;
    lastAutoRefreshMs = Date.now();

    return sidecarFetch('/api/deliverables')
      .then(function (r) { return parseSidecarResponse(r, 'Could not load artifact list'); })
      .then(async function (data) {
        if (seq !== listRequestSeq) return false;
        lastAutoRefreshMs = Date.now();
        hidePreviewErrorBanner();

        var prevActiveId = activeId;
        var hadPrevSelection = Boolean(prevActiveId);
        deliverables = Array.isArray(data.deliverables) ? data.deliverables : [];
        totalDeliverablesCount =
          typeof data.totalCount === 'number' && data.totalCount >= deliverables.length
            ? data.totalCount
            : deliverables.length;
        maxDeliverablesCap = typeof data.maxDeliverables === 'number' ? data.maxDeliverables : 50;

        if (selectedKind !== 'all' && !deliverables.some(function (d) { return d.kind === selectedKind; })) {
          selectedKind = 'all';
        }

        if (deliverables.length === 0) {
          activeId = '';
          activeDeliverable = null;
          currentHtml = '';
          loadedArtifactId = '';
          loadedArtifactMtimeMs = 0;
          hideStaleUpdateBanner();
          renderKindFilter();
          renderTabs();
          renderDropdown();
          if (mode === 'manual') {
            showToast('No HTML deliverables found yet');
          }
          return true;
        }

        var matchedPrev = prevActiveId
          ? deliverables.find(function (d) { return d.id === prevActiveId; })
          : null;

        if (!matchedPrev) {
          // Jump to newest deliverable only when nothing is selected or the previous selection is gone.
          activeId = deliverables[0].id;
          activeDeliverable = deliverables[0];
          hideStaleUpdateBanner();
          renderKindFilter();
          renderTabs();
          renderDropdown();
          var jumpedOk = await loadSelectedPreview();
          if (jumpedOk && hadPrevSelection) {
            showToast('Previous artifact was removed — showing newest artifact');
          } else if (jumpedOk && mode === 'manual') {
            showToast(
              totalDeliverablesCount > deliverables.length
                ? 'Refreshed — showing newest ' + deliverables.length + ' of ' + totalDeliverablesCount + ' artifacts'
                : 'Refreshed — ' + deliverables.length + ' artifacts sorted newest first'
            );
          }
          return jumpedOk;
        }

        // Preserve existing selection when it still exists.
        activeDeliverable = matchedPrev;
        var diskMtime = getTimestampMs(matchedPrev);
        var changedOnDisk = Boolean(
          loadedArtifactId === activeId &&
          loadedArtifactMtimeMs > 0 &&
          diskMtime > loadedArtifactMtimeMs
        );
        if (changedOnDisk) {
          showStaleUpdateBanner(matchedPrev.title || matchedPrev.fileName);
        }

        renderKindFilter();
        renderTabs();
        renderDropdown();

        if (loadedArtifactId !== activeId && mode !== 'auto') {
          await loadSelectedPreview();
        }

        if (mode === 'manual') {
          if (changedOnDisk) {
            showToast('Newer version of "' + (matchedPrev.title || 'artifact') + '" is ready — click Reload Artifact');
          } else {
            showToast(
              totalDeliverablesCount > deliverables.length
                ? 'Refreshed — showing newest ' + deliverables.length + ' of ' + totalDeliverablesCount + ' artifacts'
                : 'Refreshed — ' + deliverables.length + ' artifacts sorted newest first'
            );
          }
        } else if (mode === 'auto' && changedOnDisk) {
          showToast('Newer version available on disk — click Reload Artifact to update');
        }
        return true;
      })
      .catch(function (err) {
        if (seq !== listRequestSeq) return false;
        showPreviewError(err, 'Could not load artifact list', function () {
          fetchDeliverables(mode === 'auto' ? 'auto' : 'manual');
        });
        updateSubtitleAndButtons();
        return false;
      });
  }

  function maybeAutoRefresh() {
    if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') {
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
      var data = await parseSidecarResponse(res, 'Could not write to Downloads');
      showSaveConfirmBanner(data.savedPath, data.fileName, customTip);
      showToast('Saved to Downloads/' + data.fileName);
      return true;
    } catch (err) {
      showPreviewError(err, 'Save to Host Downloads', function () {
        saveToUserDownloads(customTip);
      });
    }
    return false;
  }

  function handleSaveToDownloads(customTip) {
    if (!activeId) return Promise.resolve(false);
    // Call synchronously inside click/postMessage so allow-popups-to-escape-sandbox works in Web/Chrome/Edge.
    if (openInUnsandboxedTab('/download?id=' + encodeURIComponent(activeId))) {
      var fileName =
        (activeDeliverable && activeDeliverable.fileName) ||
        (activeId + '.html');
      showDownloadBannerState({
        mode: 'browser',
        fileName: fileName,
        customTip: customTip
      });
      showToast('Download started in your browser: ' + fileName);
      return Promise.resolve(true);
    }
    return saveToUserDownloads(customTip);
  }

  function handleOpenInBrowser(autoPrint) {
    if (!activeId) return;
    var rawUrl = '/api/raw?id=' + encodeURIComponent(activeId) + (autoPrint ? '&autoprint=1' : '');
    if (openInUnsandboxedTab(rawUrl)) {
      showToast(autoPrint ? 'Opened print view in browser tab' : 'Opened full-screen in browser tab');
      return;
    }
    saveToUserDownloads(
      autoPrint
        ? 'Saved to Downloads — open in Chrome, Safari, or Edge and press Cmd+P / Ctrl+P to print or save as PDF.'
        : 'This app did not hand back a browser tab, so the file was saved to Downloads. Double-click it there to open it in Chrome, Safari, or Edge.'
    );
  }

  function init() {
    renderStarterCards();
    var tokenMeter = window.AGYTokenPill ? window.AGYTokenPill.mount(document.querySelector('.header-actions')) : null;

    var refreshBtn = document.getElementById('refreshListBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        if (tokenMeter) tokenMeter.refresh();
        fetchDeliverables('manual');
      });
    }

    var retryErrorBtn = document.getElementById('retryErrorBtn');
    if (retryErrorBtn) {
      retryErrorBtn.addEventListener('click', function () {
        var fn = retryErrorHandler;
        hidePreviewErrorBanner();
        if (typeof fn === 'function') {
          fn();
        } else {
          fetchDeliverables('manual');
        }
      });
    }

    var dismissErrorBtn = document.getElementById('dismissErrorBtn');
    if (dismissErrorBtn) {
      dismissErrorBtn.addEventListener('click', function () {
        hidePreviewErrorBanner();
        // Never leave the selected pill and rendered frame silently disagreeing after dismissing an error.
        if (loadedArtifactId && activeId && loadedArtifactId !== activeId) {
          var loadedItem = deliverables.find(function (d) { return d.id === loadedArtifactId; });
          if (loadedItem) {
            activeId = loadedArtifactId;
            activeDeliverable = loadedItem;
            renderTabs();
            renderDropdown();
          }
        }
      });
    }

    var reloadStaleBtn = document.getElementById('reloadStaleArtifactBtn');
    if (reloadStaleBtn) {
      reloadStaleBtn.addEventListener('click', function () {
        loadSelectedPreview();
      });
    }

    var dismissStaleBtn = document.getElementById('dismissStaleBannerBtn');
    if (dismissStaleBtn) {
      dismissStaleBtn.addEventListener('click', hideStaleUpdateBanner);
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

    var saveToHostBtn = document.getElementById('saveToHostBtn');
    if (saveToHostBtn) {
      saveToHostBtn.addEventListener('click', function () {
        saveToUserDownloads();
      });
    }

    var openBrowserBtn = document.getElementById('openBrowserBtn');
    if (openBrowserBtn) {
      openBrowserBtn.addEventListener('click', function () {
        handleOpenInBrowser(false);
      });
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

    var searchIn = document.getElementById('artifactSearchInput');
    if (searchIn) {
      searchIn.addEventListener('input', function () {
        searchQuery = searchIn.value || '';
        renderTabs();
        renderDropdown();
        if (filteredDeliverables().length > 0 && activeId && activeId !== loadedArtifactId) {
          loadSelectedPreview();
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
        if (filteredDeliverables().length > 0 && activeId && activeId !== loadedArtifactId) {
          loadSelectedPreview();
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
      if (!ev.data || ev.data.type !== 'wv-preview-action') return;
      if (ev.data.action === 'print') {
        handleOpenInBrowser(true);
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

    fetchDeliverables('initial');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
