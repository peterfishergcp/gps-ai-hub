/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/* Pure-DOM, Export-Only Antigravity GA MDM (admin_settings.json) Builder for WV Admin Center
 * NEVER writes to OS MDM directories (/Library/Application Support/Antigravity,
 * C:\ProgramData\Antigravity, or /etc/antigravity). Strictly validates in memory,
 * previews schema-compliant JSON, and exports dry-run MDM deploy & rollback commands.
 */
(function () {
  'use strict';

  const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
  const WIF_PROVIDER_RE = /^(?:\/\/iam\.googleapis\.com\/)?locations\/[^/\s]+\/workforcePools\/[^/\s]+\/providers\/[^/\s]+$/;
  const VALID_LOCATIONS = new Set(['global', 'us', 'eu']);
  const VALID_LICENSE_TYPES = new Set(['enterprise', 'paygo']);
  const VALID_PERMISSIONS = new Set(['request_review', 'auto', 'turbo']);
  const VALID_JS_POLICIES = new Set(['disabled', 'request_review', 'not_enforced']);
  const UNSAFE_CTRL_RE = /[\x00-\x1f\x7f]/;

  const MDM_PATHS = Object.freeze({
    macos: '/Library/Application Support/Antigravity/admin_settings.json',
    windows: 'C:\\ProgramData\\Antigravity\\admin_settings.json',
    linux: '/etc/antigravity/admin_settings.json',
  });

  function makePresetDraft(kind, activeProject) {
    const proj = PROJECT_ID_RE.test(String(activeProject || '').trim())
      ? String(activeProject).trim()
      : 'your-sandbox-project-id';
    const base = {
      disableConsumerLogin: true,
      wifProvider: '',
      gcpProjectId: proj,
      gcpLocation: 'global',
      licenseType: 'enterprise',
      caCertPath: '',
      proxyAddress: '',
      includeRuntimeGovernance: false,
      permissionPreset: '',
      remotePermissionPreset: '',
      remoteControlEnabled: 'omit',
      remoteAgentsEnabled: 'omit',
      boostCommandDisabled: 'omit',
      teamworkPreviewCommandDisabled: 'omit',
      browserEnabled: 'omit',
      javascriptExecutionPolicy: '',
      actuationAllowedUrlsText: '',
      mcpEnabled: 'omit',
      pluginsDisabled: 'omit',
      marketplaceDisabled: 'omit',
      gatewayEnabled: false,
      gatewayEndpoint: '',
    };
    if (kind === 'enterprise-wif') {
      return Object.assign(base, {
        wifProvider: 'locations/global/workforcePools/your-wif-pool/providers/your-idp-provider',
      });
    }
    if (kind === 'enterprise-marketplace-lock') {
      return Object.assign(base, {
        includeRuntimeGovernance: true,
        pluginsDisabled: 'false',
        marketplaceDisabled: 'true',
      });
    }
    if (kind === 'paygo-hardened') {
      return Object.assign(base, {
        licenseType: 'paygo',
        includeRuntimeGovernance: true,
        permissionPreset: 'request_review',
        remotePermissionPreset: 'request_review',
        remoteControlEnabled: 'false',
        remoteAgentsEnabled: 'false',
        browserEnabled: 'true',
        javascriptExecutionPolicy: 'request_review',
        mcpEnabled: 'true',
        pluginsDisabled: 'false',
        marketplaceDisabled: 'true',
      });
    }
    return base;
  }

  function parseTriBool(v) {
    if (v === true || v === 'true') return true;
    if (v === false || v === 'false') return false;
    return null;
  }

  function validateUrl(raw, { requireHttps = false, label = 'URL' } = {}) {
    const s = String(raw || '').trim();
    if (!s) return { ok: true, value: '' };
    if (UNSAFE_CTRL_RE.test(s) || /\s/.test(s)) {
      return { ok: false, error: label + ' contains invalid whitespace or control characters.' };
    }
    let u;
    try {
      u = new URL(s);
    } catch {
      return { ok: false, error: label + ' must be a valid URL (for example https://gateway.agency.example.gov).' };
    }
    if (requireHttps && u.protocol !== 'https:') {
      return { ok: false, error: label + ' must use https://.' };
    }
    if (!requireHttps && u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { ok: false, error: label + ' must use https:// or http://.' };
    }
    if (u.username || u.password) {
      return { ok: false, error: label + ' must not contain embedded credentials.' };
    }
    const h = u.hostname.toLowerCase();
    if (requireHttps && (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '169.254.169.254' || h === 'metadata.google.internal')) {
      return { ok: false, error: label + ' cannot target loopback or cloud metadata endpoints.' };
    }
    return { ok: true, value: u.toString().replace(/\/$/, u.pathname === '/' ? '' : '/') };
  }

  function buildAndValidate(rawDraft) {
    const d = Object.assign(makePresetDraft('enterprise-minimal', ''), rawDraft || {});
    const errors = [];
    const warnings = [];
    const payload = {};

    // 1. Pre-login authControls (applies everywhere before sign-in)
    const authControls = {};
    if (Boolean(d.disableConsumerLogin)) {
      authControls.disableConsumerLogin = true;
    }

    const wifProvider = String(d.wifProvider || '').trim();
    if (wifProvider) {
      if (UNSAFE_CTRL_RE.test(wifProvider) || wifProvider.includes('..') || !WIF_PROVIDER_RE.test(wifProvider)) {
        errors.push(
          'authControls.wifProvider must match ^(//iam.googleapis.com/)?locations/<location>/workforcePools/<pool>/providers/<provider>$ (no spaces or "..").'
        );
      } else {
        authControls.wifProvider = wifProvider;
      }
    }

    const gcpProjectId = String(d.gcpProjectId || '').trim();
    const gcpLocation = String(d.gcpLocation || '').trim();
    const licenseType = String(d.licenseType || '').trim();

    if (gcpProjectId && !PROJECT_ID_RE.test(gcpProjectId)) {
      errors.push('authControls.gcpProjectId must be a valid lowercase GCP project ID (6-30 chars: letters, digits, hyphens).');
    }
    if (gcpLocation && !VALID_LOCATIONS.has(gcpLocation)) {
      errors.push('authControls.gcpLocation must be one of "global", "us", or "eu".');
    }
    if (licenseType && !VALID_LICENSE_TYPES.has(licenseType)) {
      errors.push('authControls.licenseType must be either "enterprise" or "paygo".');
    }

    // Strict dependentRequired rule: if gcpProjectId or gcpLocation is set, all three must be set together.
    if ((gcpProjectId || gcpLocation) && !(gcpProjectId && gcpLocation && licenseType)) {
      errors.push(
        'dependentRequired: when authControls.gcpProjectId or authControls.gcpLocation is set, all three of gcpProjectId, gcpLocation ("global"|"us"|"eu"), and licenseType ("enterprise"|"paygo") must be set together.'
      );
    } else if (gcpProjectId && gcpLocation && licenseType) {
      authControls.gcpProjectId = gcpProjectId;
      authControls.gcpLocation = gcpLocation;
      authControls.licenseType = licenseType;
    } else if (licenseType) {
      authControls.licenseType = licenseType;
      warnings.push(
        'authControls.licenseType is set without gcpProjectId and gcpLocation; add both to pin endpoints to a specific GCP project.'
      );
    }

    if (Object.keys(authControls).length > 0) {
      payload.authControls = authControls;
    }

    // 2. Network / TLS (optional, applies pre-login everywhere)
    const caCertPath = String(d.caCertPath || '').trim();
    if (caCertPath) {
      if (UNSAFE_CTRL_RE.test(caCertPath) || caCertPath.includes('..') || !/^(\/|[A-Za-z]:\\)/.test(caCertPath)) {
        errors.push('caCertPath must be an absolute filesystem path (no ".." traversal or control characters).');
      } else {
        payload.caCertPath = caCertPath;
      }
    }

    const proxyCheck = validateUrl(d.proxyAddress, { requireHttps: false, label: 'proxy.address' });
    if (!proxyCheck.ok) {
      errors.push(proxyCheck.error);
    } else if (proxyCheck.value) {
      payload.proxy = { address: proxyCheck.value };
    }

    // 3. Optional PayGo / Enterprise Gateway / Air-Gapped runtime governance blocks
    const includeGov = Boolean(d.includeRuntimeGovernance);
    if (includeGov) {
      const agentControls = {};
      const perm = String(d.permissionPreset || '').trim();
      const remotePerm = String(d.remotePermissionPreset || '').trim();
      if (perm) {
        if (!VALID_PERMISSIONS.has(perm)) errors.push('agentControls.permissionPreset must be request_review, auto, or turbo.');
        else agentControls.permissionPreset = perm;
      }
      if (remotePerm) {
        if (!VALID_PERMISSIONS.has(remotePerm)) errors.push('agentControls.remotePermissionPreset must be request_review, auto, or turbo.');
        else agentControls.remotePermissionPreset = remotePerm;
      }
      if (Object.keys(agentControls).length > 0) payload.agentControls = agentControls;

      const featureControls = {};
      const rc = parseTriBool(d.remoteControlEnabled);
      const ra = parseTriBool(d.remoteAgentsEnabled);
      if (rc !== null) featureControls.remoteControlEnabled = rc;
      if (ra !== null) featureControls.remoteAgentsEnabled = ra;
      const multiagentControls = {};
      const boostDis = parseTriBool(d.boostCommandDisabled);
      const teamDis = parseTriBool(d.teamworkPreviewCommandDisabled);
      if (boostDis !== null) multiagentControls.boostCommandDisabled = boostDis;
      if (teamDis !== null) multiagentControls.teamworkPreviewCommandDisabled = teamDis;
      if (Object.keys(multiagentControls).length > 0) featureControls.multiagentControls = multiagentControls;
      if (Object.keys(featureControls).length > 0) payload.featureControls = featureControls;

      const browserControls = {};
      const brEn = parseTriBool(d.browserEnabled);
      if (brEn !== null) browserControls.browserEnabled = brEn;
      const jsPol = String(d.javascriptExecutionPolicy || '').trim();
      if (jsPol) {
        if (!VALID_JS_POLICIES.has(jsPol)) errors.push('browserControls.javascriptExecutionPolicy must be disabled, request_review, or not_enforced.');
        else browserControls.javascriptExecutionPolicy = jsPol;
      }
      const rawUrls = String(d.actuationAllowedUrlsText || '')
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (rawUrls.length > 0) {
        const cleanUrls = [];
        for (const item of rawUrls) {
          const check = validateUrl(item, { requireHttps: true, label: 'browserControls.actuationAllowedUrls entry' });
          if (!check.ok) errors.push(check.error);
          else cleanUrls.push(check.value);
        }
        if (cleanUrls.length > 0) browserControls.actuationAllowedUrls = cleanUrls;
      }
      if (Object.keys(browserControls).length > 0) payload.browserControls = browserControls;

      const mcpControls = {};
      const mcpEn = parseTriBool(d.mcpEnabled);
      if (mcpEn !== null) mcpControls.mcpEnabled = mcpEn;
      if (Object.keys(mcpControls).length > 0) payload.mcpControls = mcpControls;

      const pluginControls = {};
      const plDis = parseTriBool(d.pluginsDisabled);
      const mpDis = parseTriBool(d.marketplaceDisabled);
      if (plDis !== null) pluginControls.pluginsDisabled = plDis;
      if (mpDis !== null) pluginControls.marketplaceDisabled = mpDis;
      if (Object.keys(pluginControls).length > 0) payload.pluginControls = pluginControls;
    }

    // 4. Optional custom gateway (OFF by default; bypasses Gemini Enterprise BAIC Metadata-only logging)
    const gatewayEnabled = Boolean(d.gatewayEnabled);
    if (gatewayEnabled) {
      const gwUrl = String(d.gatewayEndpoint || '').trim();
      if (!gwUrl) {
        errors.push('gateway.endpoint is required when custom gateway is enabled.');
      } else {
        const gwCheck = validateUrl(gwUrl, { requireHttps: true, label: 'gateway.endpoint' });
        if (!gwCheck.ok) errors.push(gwCheck.error);
        else payload.gateway = { endpoint: gwCheck.value };
      }
    }

    if (Object.keys(payload).length === 0 && errors.length === 0) {
      errors.push('Enable at least one control (for example disableConsumerLogin) before exporting admin_settings.json.');
    }

    // Metadata-only logging preservation & precedence checks
    const metadataLoggingBypassed = gatewayEnabled || licenseType === 'paygo';
    if (metadataLoggingBypassed) {
      warnings.push(
        'Metadata logging bypass: enabling a custom gateway or licenseType="paygo" bypasses Gemini Enterprise businessaicode.googleapis.com/inference_response Metadata-only logging (no prompts, code or responses; includes each user\'s email), which feeds WV Admin Center Tokenomics and /admin-user-spend-caps. Keep licenseType="enterprise" with custom gateway OFF to preserve Metadata-only logging 100%.'
      );
    }

    const hasLocalGovBlocks = Boolean(
      payload.agentControls ||
        payload.featureControls ||
        payload.browserControls ||
        payload.mcpControls ||
        payload.pluginControls
    );
    if (licenseType === 'enterprise' && !gatewayEnabled && hasLocalGovBlocks) {
      warnings.push(
        'Precedence reminder: for signed-in Gemini Enterprise subscriptions, Cloud Console AI developer tools policy stays authoritative and ignores local runtime governance blocks; those blocks enforce on PayGo, custom gateway, or air-gapped deployments. authControls, proxy, and caCertPath still apply pre-login everywhere.'
      );
    }

    const jsonText = JSON.stringify(payload, null, 2) + '\n';
    return {
      ok: errors.length === 0,
      errors,
      warnings,
      metadataLoggingBypassed,
      metadataLoggingPreserved: licenseType === 'enterprise' && !gatewayEnabled,
      payload,
      jsonText,
    };
  }

  function buildMdmDeployCommands() {
    return {
      macosDeploy:
        '# macOS Jamf Pro / MDM dry-run check & hardened deploy (run as root)\n' +
        'plutil -lint ./admin_settings.json\n' +
        'sudo install -d -m 0755 -o root -g wheel "/Library/Application Support/Antigravity"\n' +
        'sudo install -m 0644 -o root -g wheel ./admin_settings.json "/Library/Application Support/Antigravity/admin_settings.json"\n' +
        '# Verify read-only permissions & JSON:\n' +
        'ls -la "/Library/Application Support/Antigravity/admin_settings.json" && plutil -lint "/Library/Application Support/Antigravity/admin_settings.json"',
      macosRollback:
        '# macOS immediate rollback / post-demo cleanup (removes OS MDM lock)\n' +
        'sudo rm -f "/Library/Application Support/Antigravity/admin_settings.json"',
      windowsDeploy:
        '# Windows Intune (64-bit SYSTEM) / GPO hardened deploy\n' +
        '$src = ".\\admin_settings.json"\n' +
        '$null = (Get-Content -LiteralPath $src -Raw -Encoding UTF8) | ConvertFrom-Json\n' +
        '$dir = Join-Path $env:ProgramData "Antigravity"\n' +
        '$dst = Join-Path $dir "admin_settings.json"\n' +
        'New-Item -ItemType Directory -Path $dir -Force | Out-Null\n' +
        'Copy-Item -LiteralPath $src -Destination $dst -Force\n' +
        '$acl = Get-Acl -LiteralPath $dst; $acl.SetAccessRuleProtection($true, $false)\n' +
        '$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new("NT AUTHORITY\\SYSTEM","FullControl","Allow"))\n' +
        '$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new("BUILTIN\\Administrators","FullControl","Allow"))\n' +
        '$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new("BUILTIN\\Users","ReadAndExecute","Allow"))\n' +
        'Set-Acl -LiteralPath $dst -AclObject $acl',
      windowsRollback:
        '# Windows immediate rollback / post-demo cleanup\n' +
        'Remove-Item -LiteralPath "$env:ProgramData\\Antigravity\\admin_settings.json" -Force -ErrorAction SilentlyContinue',
      linuxDeploy:
        '# Linux / Workstation dry-run & deploy (/etc/antigravity/admin_settings.json)\n' +
        'jq -e \'type == "object"\' ./admin_settings.json >/dev/null\n' +
        'sudo install -d -m 0755 -o root -g root /etc/antigravity\n' +
        'sudo install -m 0644 -o root -g root ./admin_settings.json /etc/antigravity/admin_settings.json',
      linuxRollback:
        '# Linux immediate rollback / post-demo cleanup\n' +
        'sudo rm -f /etc/antigravity/admin_settings.json',
    };
  }

  let draft = null;
  let lastProjSeed = '';
  let activeOsCmdTab = 'macos';

  function resetDraft() {
    draft = null;
    lastProjSeed = '';
    activeOsCmdTab = 'macos';
  }

  function ensureDraft(activeProject) {
    const proj = String(activeProject || '').trim();
    if (!draft) {
      draft = makePresetDraft('enterprise-minimal', proj);
      lastProjSeed = proj;
    } else if (proj && proj !== lastProjSeed && (!draft.gcpProjectId || draft.gcpProjectId === 'your-sandbox-project-id')) {
      draft.gcpProjectId = proj;
      lastProjSeed = proj;
    }
  }

  function resolveUi(opts) {
    const wv = (opts && opts.ui) || window.WVAdminUI || {};
    const makeEl =
      wv.el ||
      function (tag, attrs, children) {
        const node = document.createElement(tag);
        if (attrs) {
          for (const [k, v] of Object.entries(attrs)) {
            if (v === undefined || v === null || v === false) continue;
            if (k === 'className') node.className = v;
            else if (k === 'text') node.textContent = String(v);
            else if (k === 'style' && typeof v === 'string') node.setAttribute('style', v);
            else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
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
      };
    return {
      el: makeEl,
      showToast: wv.showToast || function () {},
      copyText: wv.copyText || function () {},
      dispatchPrompt: wv.dispatchPrompt || function () {},
    };
  }

  function render(opts) {
    const options = opts || {};
    const UI = resolveUi(options);
    const el = UI.el;
    const state = options.state || {};
    const activeProject = options.activeProject;
    const rerender = typeof options.rerender === 'function' ? options.rerender : function () {};

    const projSeed = activeProject || (state && state.config && state.config.projectId) || '';
    ensureDraft(projSeed);
    const result = buildAndValidate(draft);
    const cmds = buildMdmDeployCommands();

    function field(label, help, control) {
      return el('div', { className: 'wiz-field' }, [
        el('label', { className: 'wiz-label', text: label }),
        control,
        help ? el('span', { className: 'wiz-help', text: help }) : null,
      ]);
    }

    function textInput(val, placeholder, onChange, fieldId) {
      const attrs = { className: 'input', type: 'text', placeholder: placeholder || '', value: val || '' };
      if (fieldId) attrs.id = fieldId;
      const inp = el('input', attrs);
      inp.value = val || '';
      inp.addEventListener('input', (ev) => onChange(ev.target.value));
      return inp;
    }

    function selectField(val, items, onChange, fieldId) {
      const attrs = { className: 'select' };
      if (fieldId) attrs.id = fieldId;
      const sel = el(
        'select',
        attrs,
        items.map((o) => el('option', { value: o.value, text: o.label }))
      );
      sel.value = val || '';
      sel.addEventListener('change', (ev) => onChange(ev.target.value));
      return sel;
    }

    function triSelect(val, onChange, fieldId) {
      return selectField(
        val || 'omit',
        [
          { value: 'omit', label: 'Omit (inherit default)' },
          { value: 'true', label: 'true (Enabled / Disabled per key)' },
          { value: 'false', label: 'false' },
        ],
        onChange,
        fieldId
      );
    }

    function downloadMdmJson(jsonText) {
      try {
        const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = el('a', { href: url, download: 'admin_settings.json' });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        UI.showToast('Downloaded validated admin_settings.json (export-only; never written to OS MDM folders).');
      } catch {
        UI.showToast('Copy the validated admin_settings.json block below.');
      }
    }

    const nodes = [];

    // Header card
    nodes.push(
      el('div', { className: 'card card-row' }, [
        el('div', null, [
          el('div', { className: 'sb-badge-row', style: 'margin-bottom:6px;' }, [
            el('span', { className: 'pill pill-navy', text: 'Export-Only · Fail-Closed Validated' }),
            result.metadataLoggingPreserved
              ? el('span', {
                  id: 'mdm-metadata-badge',
                  className: 'pill pill-ok',
                  text: 'Metadata-Only Logging Preserved (100%)',
                })
              : result.metadataLoggingBypassed
                ? el('span', {
                    id: 'mdm-metadata-badge',
                    className: 'pill pill-err',
                    text: 'Metadata Logging Bypassed (Gateway / PayGo)',
                  })
                : el('span', {
                    id: 'mdm-metadata-badge',
                    className: 'pill pill-gold',
                    text: 'Pre-Login Auth Only',
                  }),
          ]),
          el('h2', { className: 'card-title', text: 'Antigravity GA MDM Pre-Login & Central Configuration (admin_settings.json)' }),
          el('p', {
            className: 'card-sub',
            text:
              'Builds and validates Antigravity Desktop admin_settings.json strictly in memory. Never writes to /Library/Application Support/Antigravity, C:\\ProgramData\\Antigravity, or /etc/antigravity - download or copy dry-run MDM commands below.',
          }),
        ]),
        el('div', { className: 'header-actions' }, [
          el('button', {
            type: 'button',
            className: 'btn btn-cta',
            id: 'btn-mdm-run-playbook',
            'data-cta': 'mdm-chat-playbook',
            text: 'Run /admin-mdm-policy \u2192',
            onClick: () =>
              UI.dispatchPrompt(
                '/admin-mdm-policy Check read-only whether any OS admin_settings.json exists, then help me validate a safe Antigravity MDM pilot plan with rollback commands for project ' +
                  (draft.gcpProjectId || '<YOUR_PROJECT_ID>') +
                  '.',
                'Antigravity MDM Policy'
              ),
          }),
        ]),
      ])
    );

    // Quick Starter Presets + Form Card
    nodes.push(
      el('div', { className: 'card' }, [
        el('div', { className: 'wiz-presets' }, [
          el('span', { className: 'card-sub', style: 'margin:0;', text: 'Starter presets:' }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            id: 'btn-mdm-preset-enterprise',
            'data-cta': 'mdm-preset-enterprise',
            text: 'Enterprise Safe Minimal',
            onClick: () => {
              draft = makePresetDraft('enterprise-minimal', projSeed);
              UI.showToast('Loaded Enterprise Safe Minimal preset (preserves Metadata-only logging 100%).');
              rerender();
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            id: 'btn-mdm-preset-wif',
            'data-cta': 'mdm-preset-wif',
            text: 'Enterprise + WIF (Entra / Okta)',
            onClick: () => {
              draft = makePresetDraft('enterprise-wif', projSeed);
              UI.showToast('Loaded Enterprise + WIF provider preset - replace pool and provider IDs.');
              rerender();
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            id: 'btn-mdm-preset-marketplace-lock',
            'data-cta': 'mdm-preset-marketplace-lock',
            text: 'WV Suite Marketplace Lock',
            onClick: () => {
              draft = makePresetDraft('enterprise-marketplace-lock', projSeed);
              UI.showToast('Set pluginControls: pluginsDisabled=false, marketplaceDisabled=true.');
              rerender();
            },
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            id: 'btn-mdm-preset-paygo',
            'data-cta': 'mdm-preset-paygo',
            text: 'PayGo / Gateway Hardened',
            onClick: () => {
              draft = makePresetDraft('paygo-hardened', projSeed);
              UI.showToast('Loaded PayGo runtime governance preset (review Metadata logging warning).');
              rerender();
            },
          }),
        ]),
        el('div', { className: 'hub-notice' }, [
          el('strong', { text: 'Precedence & Fail-Closed Rule: ' }),
          'authControls, proxy, and caCertPath apply pre-login everywhere. For signed-in Gemini Enterprise subscriptions (licenseType="enterprise", custom gateway OFF), Cloud Console AI developer tools policy stays authoritative and ignores local runtime governance blocks; local blocks enforce on PayGo, custom gateway, and air-gapped deployments. Antigravity fails closed on malformed JSON or schema violations - never push an unvalidated file.',
        ]),

        // Section 1: Pre-Login authControls
        el('h4', { className: 'tele-chart-title', style: 'margin-top:12px;', text: '1. Pre-Login Identity & Project Pinning (authControls)' }),
        el('div', { className: 'wiz-stack', style: 'margin-bottom:10px;' }, [
          el('label', { className: 'wiz-switch-row' }, [
            el('div', null, [
              el('strong', { text: 'Disable consumer Gmail login (authControls.disableConsumerLogin)' }),
              el('div', { className: 'wiz-help', text: 'Blocks personal Google Accounts before sign-in completes across all deployment types.' }),
            ]),
            el('input', {
              id: 'mdm-disable-consumer',
              className: 'wiz-switch',
              type: 'checkbox',
              role: 'switch',
              checked: Boolean(draft.disableConsumerLogin),
              onChange: (ev) => {
                draft.disableConsumerLogin = Boolean(ev.target.checked);
                rerender();
              },
            }),
          ]),
        ]),
        el('div', { className: 'wiz-grid' }, [
          field(
            'GCP Project ID (authControls.gcpProjectId)',
            'dependentRequired: setting gcpProjectId or gcpLocation requires gcpProjectId + gcpLocation + licenseType together.',
            textInput(
              draft.gcpProjectId,
              'your-sandbox-project-id',
              (v) => {
                draft.gcpProjectId = v.trim();
                rerender();
              },
              'mdm-gcp-project-id'
            )
          ),
          field(
            'GCP Location (authControls.gcpLocation)',
            'Gemini Enterprise / Antigravity endpoint location (global, us, or eu).',
            selectField(
              draft.gcpLocation,
              [
                { value: '', label: '(unset)' },
                { value: 'global', label: 'global' },
                { value: 'us', label: 'us' },
                { value: 'eu', label: 'eu' },
              ],
              (v) => {
                draft.gcpLocation = v;
                rerender();
              },
              'mdm-gcp-location'
            )
          ),
          field(
            'License Type (authControls.licenseType)',
            'enterprise preserves Metadata-only logging (no prompts, code or responses; includes each user\'s email); paygo bypasses BAIC inference_response logging.',
            selectField(
              draft.licenseType,
              [
                { value: '', label: '(unset)' },
                { value: 'enterprise', label: 'enterprise (Gemini Enterprise - preserves Metadata-only logging)' },
                { value: 'paygo', label: 'paygo (Pay-as-you-go - bypasses BAIC Metadata logging)' },
              ],
              (v) => {
                draft.licenseType = v;
                rerender();
              },
              'mdm-license-type'
            )
          ),
          field(
            'Optional WIF Provider (authControls.wifProvider)',
            'Format: locations/<loc>/workforcePools/<pool>/providers/<provider> (optional //iam.googleapis.com/ prefix).',
            textInput(
              draft.wifProvider,
              'locations/global/workforcePools/your-pool/providers/your-provider',
              (v) => {
                draft.wifProvider = v.trim();
                rerender();
              },
              'mdm-wif-provider'
            )
          ),
        ]),

        // Section 2: Network / TLS
        el('h4', { className: 'tele-chart-title', style: 'margin-top:12px;', text: '2. Pre-Login Network & Enterprise TLS (Optional)' }),
        el('div', { className: 'wiz-grid' }, [
          field(
            'Enterprise CA Bundle Path (caCertPath)',
            'Absolute OS path to agency root CA PEM file (e.g. /etc/ssl/certs/agency-root-ca.pem).',
            textInput(
              draft.caCertPath,
              '/etc/ssl/certs/agency-root-ca.pem',
              (v) => {
                draft.caCertPath = v.trim();
                rerender();
              },
              'mdm-ca-cert-path'
            )
          ),
          field(
            'Corporate Proxy Address (proxy.address)',
            'Proxy URL without embedded credentials (e.g. https://proxy.agency.example.gov:8080).',
            textInput(
              draft.proxyAddress,
              'https://proxy.agency.example.gov:8080',
              (v) => {
                draft.proxyAddress = v.trim();
                rerender();
              },
              'mdm-proxy-address'
            )
          ),
        ]),

        // Section 3: Optional Local Runtime Governance Blocks (PayGo / Gateway / Air-Gapped)
        el('div', { className: 'card-row', style: 'margin-top:12px;margin-bottom:6px;' }, [
          el('h4', { className: 'tele-chart-title', style: 'margin:0;', text: '3. Optional Runtime Governance Blocks (PayGo / Gateway / Air-Gapped)' }),
          el('span', { className: 'pill pill-gold', text: 'Cloud Console overrides on Gemini Enterprise' }),
        ]),
        el('label', { className: 'wiz-switch-row', style: 'margin-bottom:10px;' }, [
          el('div', null, [
            el('strong', { text: 'Include local runtime governance blocks (agentControls, featureControls, browserControls, mcpControls, pluginControls)' }),
            el('div', {
              className: 'wiz-help',
              text:
                'Applies on PayGo, custom gateway, and air-gapped deployments. Signed-in Gemini Enterprise subscriptions use Cloud Console AI developer tools policy instead.',
            }),
          ]),
          el('input', {
            id: 'mdm-include-runtime-gov',
            className: 'wiz-switch',
            type: 'checkbox',
            role: 'switch',
            checked: Boolean(draft.includeRuntimeGovernance),
            onChange: (ev) => {
              draft.includeRuntimeGovernance = Boolean(ev.target.checked);
              rerender();
            },
          }),
        ]),
        draft.includeRuntimeGovernance
          ? el('div', { className: 'wiz-stack' }, [
              el('div', { className: 'hub-notice hub-notice-ok' }, [
                el('strong', { text: 'Recommended WV Admin Center Plugin Posture: ' }),
                'Set pluginControls.pluginsDisabled = false and pluginControls.marketplaceDisabled = true so IT-deployed WV Antigravity Suite and WV Admin Center plugins remain active while public marketplace installs stay blocked.',
              ]),
              el('div', { className: 'wiz-grid' }, [
                field(
                  'agentControls.permissionPreset',
                  'Local execution approval level.',
                  selectField(
                    draft.permissionPreset,
                    [
                      { value: '', label: 'Omit' },
                      { value: 'request_review', label: 'request_review (Strictest)' },
                      { value: 'auto', label: 'auto' },
                      { value: 'turbo', label: 'turbo' },
                    ],
                    (v) => {
                      draft.permissionPreset = v;
                      rerender();
                    }
                  )
                ),
                field(
                  'agentControls.remotePermissionPreset',
                  'Remote / SSH sandbox execution approval level.',
                  selectField(
                    draft.remotePermissionPreset,
                    [
                      { value: '', label: 'Omit' },
                      { value: 'request_review', label: 'request_review (Strictest)' },
                      { value: 'auto', label: 'auto' },
                      { value: 'turbo', label: 'turbo' },
                    ],
                    (v) => {
                      draft.remotePermissionPreset = v;
                      rerender();
                    }
                  )
                ),
                field(
                  'featureControls.remoteControlEnabled',
                  'Allow or block remote session control.',
                  triSelect(draft.remoteControlEnabled, (v) => {
                    draft.remoteControlEnabled = v;
                    rerender();
                  })
                ),
                field(
                  'featureControls.remoteAgentsEnabled',
                  'Allow or block remote background agents.',
                  triSelect(draft.remoteAgentsEnabled, (v) => {
                    draft.remoteAgentsEnabled = v;
                    rerender();
                  })
                ),
                field(
                  'multiagentControls.boostCommandDisabled',
                  'Disable /boost multi-agent command.',
                  triSelect(draft.boostCommandDisabled, (v) => {
                    draft.boostCommandDisabled = v;
                    rerender();
                  })
                ),
                field(
                  'multiagentControls.teamworkPreviewCommandDisabled',
                  'Disable /teamwork preview command.',
                  triSelect(draft.teamworkPreviewCommandDisabled, (v) => {
                    draft.teamworkPreviewCommandDisabled = v;
                    rerender();
                  })
                ),
                field(
                  'browserControls.browserEnabled',
                  'Enable or disable built-in browser agent.',
                  triSelect(draft.browserEnabled, (v) => {
                    draft.browserEnabled = v;
                    rerender();
                  })
                ),
                field(
                  'browserControls.javascriptExecutionPolicy',
                  'Controls JavaScript execution in browser actuation.',
                  selectField(
                    draft.javascriptExecutionPolicy,
                    [
                      { value: '', label: 'Omit' },
                      { value: 'disabled', label: 'disabled' },
                      { value: 'request_review', label: 'request_review' },
                      { value: 'not_enforced', label: 'not_enforced' },
                    ],
                    (v) => {
                      draft.javascriptExecutionPolicy = v;
                      rerender();
                    }
                  )
                ),
                field(
                  'browserControls.actuationAllowedUrls',
                  'Comma-separated https:// URLs permitted for browser actuation.',
                  textInput(draft.actuationAllowedUrlsText, 'https://portal.agency.example.gov', (v) => {
                    draft.actuationAllowedUrlsText = v;
                    rerender();
                  })
                ),
                field(
                  'mcpControls.mcpEnabled',
                  'Enable/disable MCP servers (manage server allowlists in your approved JSON policy if required).',
                  triSelect(draft.mcpEnabled, (v) => {
                    draft.mcpEnabled = v;
                    rerender();
                  })
                ),
                field(
                  'pluginControls.pluginsDisabled',
                  'Keep false so IT-deployed WV Suite plugins remain active.',
                  triSelect(draft.pluginsDisabled, (v) => {
                    draft.pluginsDisabled = v;
                    rerender();
                  })
                ),
                field(
                  'pluginControls.marketplaceDisabled',
                  'Set true to block unapproved public Marketplace installs.',
                  triSelect(draft.marketplaceDisabled, (v) => {
                    draft.marketplaceDisabled = v;
                    rerender();
                  })
                ),
              ]),
            ])
          : null,

        // Section 4: Optional Custom Gateway (OFF by default)
        el('h4', { className: 'tele-chart-title', style: 'margin-top:12px;', text: '4. Optional Enterprise Gateway Override (OFF by Default)' }),
        el('label', { className: 'wiz-switch-row', style: 'margin-bottom:8px;' }, [
          el('div', null, [
            el('strong', { text: 'Enable custom Enterprise Gateway (gateway.endpoint)' }),
            el('div', {
              className: 'wiz-help',
              text:
                'WARNING: Enabling a custom gateway (or licenseType="paygo") bypasses Gemini Enterprise businessaicode.googleapis.com/inference_response Metadata-only logging (no prompts, code or responses; includes each user\'s email). Leave OFF for standard Gemini Enterprise deployments.',
            }),
          ]),
          el('input', {
            id: 'mdm-gateway-enabled',
            className: 'wiz-switch',
            type: 'checkbox',
            role: 'switch',
            checked: Boolean(draft.gatewayEnabled),
            onChange: (ev) => {
              draft.gatewayEnabled = Boolean(ev.target.checked);
              rerender();
            },
          }),
        ]),
        draft.gatewayEnabled
          ? field(
              'Custom Gateway Endpoint (gateway.endpoint)',
              'Must be a public/private agency https:// endpoint (never http:// or metadata IPs).',
              textInput(
                draft.gatewayEndpoint,
                'https://ai-gateway.agency.example.gov',
                (v) => {
                  draft.gatewayEndpoint = v.trim();
                  rerender();
                },
                'mdm-gateway-endpoint'
              )
            )
          : null,
      ])
    );

    // Validation Errors & Warnings
    if (result.errors.length > 0) {
      nodes.push(
        el('div', { id: 'mdm-validation-errors', className: 'hub-notice hub-notice-err' }, [
          el('strong', { text: 'Blocking Schema Validation Errors (Export Blocked - Fail-Closed Protection):' }),
          el(
            'ul',
            { style: 'margin:6px 0 0 18px;padding:0;' },
            result.errors.map((err) => el('li', { text: err }))
          ),
        ])
      );
    }
    if (result.warnings.length > 0) {
      nodes.push(
        el('div', { id: 'mdm-validation-warnings', className: 'hub-notice' }, [
          el('strong', { text: 'Governance & Telemetry Notes:' }),
          el(
            'ul',
            { style: 'margin:6px 0 0 18px;padding:0;' },
            result.warnings.map((w) => el('li', { text: w }))
          ),
        ])
      );
    }

    // Validated JSON Preview + Export Buttons
    nodes.push(
      el('div', { className: 'card' }, [
        el('div', { className: 'card-row' }, [
          el('h3', { className: 'card-title', text: 'Validated admin_settings.json Preview' }),
          el('div', { className: 'header-actions' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              id: 'btn-mdm-copy-json',
              'data-cta': 'mdm-copy-json',
              disabled: !result.ok,
              text: 'Copy JSON',
              onClick: () => UI.copyText(result.jsonText, 'Copied validated admin_settings.json.'),
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-cta btn-sm',
              id: 'btn-mdm-download-json',
              'data-cta': 'mdm-download-json',
              disabled: !result.ok,
              text: 'Download admin_settings.json',
              onClick: () => downloadMdmJson(result.jsonText),
            }),
          ]),
        ]),
        el('div', { className: 'wiz-mdm-paths muted' }, [
          el('div', null, [el('strong', { text: 'macOS (Jamf Pro): ' }), MDM_PATHS.macos]),
          el('div', null, [el('strong', { text: 'Windows (Intune / GPO): ' }), MDM_PATHS.windows]),
          el('div', null, [el('strong', { text: 'Linux: ' }), MDM_PATHS.linux]),
          el('div', {
            className: 'wiz-help',
            text: 'Note: admin_settings.json uses the Antigravity directory on macOS/Windows, separate from Layer 3 Antigravity Templates (Google/Antigravity).',
          }),
        ]),
        el('pre', { id: 'mdm-json-preview', className: 'code-view', text: result.jsonText }),
      ])
    );

    // Compact Collapsible Safe 2-Minute Pilot & Demo Guide
    nodes.push(
      el('div', { className: 'card' }, [
        el('details', { id: 'mdm-pilot-guide', className: 'tele-details', style: 'margin-top:0;' }, [
          el('summary', { text: 'Safe 2-Minute Pilot & Demo Guide (Sandbox / Evaluation Project)' }),
          el('div', { className: 'wiz-stack', style: 'margin-top:10px;font-size:12.5px;' }, [
            el('div', null, [
              el('strong', { text: '(a) Start with the Enterprise-Safe Minimal Payload: ' }),
              'Export authControls with disableConsumerLogin: true, your sandbox or evaluation GCP project (<YOUR_PROJECT_ID>), gcpLocation: "global", and licenseType: "enterprise" (leave custom gateway OFF). This keeps businessaicode.googleapis.com/inference_response Metadata-only logging (no prompts, code or responses; includes each user\'s email) 100% intact.',
            ]),
            el('div', null, [
              el('strong', { text: '(b) Prove Consumer Block & Fail-Closed Protection: ' }),
              'Place admin_settings.json in the OS MDM path (root/Administrator-owned 0644), relaunch Antigravity Desktop, and attempt sign-in with a personal Gmail account to confirm pre-login rejection. Optionally test a malformed JSON file on an evaluation profile to confirm Antigravity fails closed rather than silently bypassing policy.',
            ]),
            el('div', null, [
              el('strong', { text: '(c) Verify Metadata-Only Logging in WV Admin Center -> Tokenomics: ' }),
              'Sign in with your agency/evaluation business account, send one test prompt, and confirm inference_response entries continue arriving in WV Admin Center -> Tokenomics (and /admin-user-spend-caps if enabled).',
            ]),
            el('div', null, [
              el('strong', { text: '(d) Always Run Post-Demo Cleanup on Daily Laptops: ' }),
              'Remove the test admin_settings.json file immediately after your evaluation using the exact OS rollback command below so your daily workstation is never left locked.',
            ]),
          ]),
        ]),
      ])
    );

    // Dry-Run MDM Deploy & Rollback Commands by OS
    const activeDeployCmd =
      activeOsCmdTab === 'windows' ? cmds.windowsDeploy : activeOsCmdTab === 'linux' ? cmds.linuxDeploy : cmds.macosDeploy;
    const activeRollbackCmd =
      activeOsCmdTab === 'windows' ? cmds.windowsRollback : activeOsCmdTab === 'linux' ? cmds.linuxRollback : cmds.macosRollback;

    nodes.push(
      el('div', { className: 'card' }, [
        el('div', { className: 'card-row' }, [
          el('h3', { className: 'card-title', text: 'Dry-Run MDM Deploy & Rollback Commands' }),
          el('div', { className: 'chip-row' }, [
            ...[
              { id: 'macos', label: 'macOS Jamf' },
              { id: 'windows', label: 'Windows Intune / GPO' },
              { id: 'linux', label: 'Linux Workstation' },
            ].map((osTab) =>
              el('button', {
                type: 'button',
                className: 'btn btn-sm' + (activeOsCmdTab === osTab.id ? ' btn-primary' : ''),
                id: 'btn-mdm-os-' + osTab.id,
                'data-cta': 'mdm-os-' + osTab.id,
                text: osTab.label,
                onClick: () => {
                  activeOsCmdTab = osTab.id;
                  rerender();
                },
              })
            ),
          ]),
        ]),
        el('div', { className: 'hub-cmd-section' }, [
          el('div', { className: 'card-row' }, [
            el('strong', { style: 'font-size:12px;', text: 'Deploy (Hardened Read-Only Install)' }),
            el('button', {
              type: 'button',
              className: 'btn btn-sm',
              id: 'btn-mdm-copy-deploy-cmd',
              'data-cta': 'mdm-copy-deploy-cmd',
              text: 'Copy Deploy Command',
              onClick: () => UI.copyText(activeDeployCmd, 'Copied dry-run deploy commands.'),
            }),
          ]),
          el('pre', { id: 'mdm-deploy-cmd', className: 'code-view', text: activeDeployCmd }),
        ]),
        el('div', { className: 'hub-cmd-section' }, [
          el('div', { className: 'card-row' }, [
            el('strong', { style: 'font-size:12px;', text: 'Immediate Rollback / Post-Demo Cleanup' }),
            el('button', {
              type: 'button',
              className: 'btn btn-sm',
              id: 'btn-mdm-copy-rollback-cmd',
              'data-cta': 'mdm-copy-rollback-cmd',
              text: 'Copy Rollback Command',
              onClick: () => UI.copyText(activeRollbackCmd, 'Copied OS rollback command.'),
            }),
          ]),
          el('pre', { id: 'mdm-rollback-cmd', className: 'code-view', text: activeRollbackCmd }),
        ]),
      ])
    );

    return nodes;
  }

  window.WVMdmSettings = {
    WIF_PROVIDER_RE,
    MDM_PATHS,
    makePresetDraft,
    buildAndValidate,
    buildMdmDeployCommands,
    resetDraft,
    render,
  };
})();
