#!/usr/bin/env node

const __parseJsonNoBom = (s) => JSON.parse(typeof s === 'string' ? s.replace(/^\uFEFF/, '') : Buffer.isBuffer(s) ? s.toString('utf-8').replace(/^\uFEFF/, '') : s);
/**
 * Preview — Antigravity Serverless Visual Deliverable Sidecar (`Preview` under Extensions)
 *
 * Runs on Antigravity's built-in Node runtime (`sidecar_sdk`) with ZERO TCP port listeners.
 * Automatically discovers all generated visual `.html` deliverables across:
 *   1. `<appDataDir>/brain/<conversation-id>/*.html` (derived dynamically from `ANTIGRAVITY_EXECUTABLE_DATA_DIR`,
 *      `ANTIGRAVITY_BRAIN_DIR`, `~/.gemini/antigravity/brain`, and `~/.gemini/jetski/brain`),
 *      plus `<convDir>/scratch/*` standalone HTML fallbacks when no top-level artifact was written.
 *   2. `~/.gemini/config/plugin_data/wv-design-studio/deliverables.json` (scaffold registry).
 *
 * Security:
 * - Never trusts client-supplied file paths; `/api/render` only accepts an allow-listed `id`
 *   resolved against server-discovered deliverables.
 * - Rejects symbolic links (`fs.lstatSync().isSymbolicLink()`) and enforces a 15 MB size ceiling.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import { buildInlinedSidecarHtml } from './sidecar_html_inliner.mjs';
import { getTokenMeterSummary } from './token_meter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAFE_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const MAX_HTML_BYTES = 15 * 1024 * 1024;
const MAX_DELIVERABLES = 50;
const DATA_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugin_data', 'wv-design-studio');
const DELIVERABLES_FILE = path.join(DATA_DIR, 'deliverables.json');

const GENERIC_TITLES = new Set([
  '',
  'document',
  'dashboard',
  'dashboard studio',
  'slides',
  'presentation',
  'untitled',
  'preview',
]);

function ensureDataDir() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  } catch {
    // Non-fatal in restricted sandboxes; brain artifact discovery still works.
  }
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;|&#8212;/gi, '—')
    .replace(/&ndash;|&#8211;/gi, '–')
    .replace(/&middot;|&#183;/gi, '·')
    .replace(/\s+/g, ' ')
    .trim();
}

function humanizeFilename(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  const cleaned = base
    .replace(/_(dashboard|slides|flyer|ttx|field_ops)?_?preview$/i, '')
    .replace(/-standalone$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!cleaned) return 'Visual Deliverable';
  return cleaned.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function extractTitleAndKind(filePath, headSnippet) {
  const fileLower = path.basename(filePath).toLowerCase();
  const snippetLower = headSnippet.toLowerCase();

  let title = '';
  if (snippetLower.includes('id="initial-data"')) {
    const cfgTitleMatch = headSnippet.match(/"title"\s*:\s*"([^"]{3,160})"/);
    if (cfgTitleMatch && cfgTitleMatch[1]) {
      const candidate = decodeHtmlEntities(cfgTitleMatch[1]);
      if (!GENERIC_TITLES.has(candidate.toLowerCase())) {
        title = candidate;
      }
    }
  }

  if (!title) {
    const titleMatch = headSnippet.match(/<title[^>]*>([\s\S]{1,240}?)<\/title>/i);
    if (titleMatch && titleMatch[1]) {
      const candidate = decodeHtmlEntities(titleMatch[1]);
      if (!GENERIC_TITLES.has(candidate.toLowerCase())) {
        title = candidate;
      }
    }
  }

  if (!title) {
    const cfgTitleMatch = headSnippet.match(/"title"\s*:\s*"([^"]{3,160})"/);
    if (cfgTitleMatch && cfgTitleMatch[1]) {
      const candidate = decodeHtmlEntities(cfgTitleMatch[1]);
      if (!GENERIC_TITLES.has(candidate.toLowerCase())) {
        title = candidate;
      }
    }
  }

  if (!title) {
    const h1Match = headSnippet.match(/<h1[^>]*>([\s\S]{1,200}?)<\/h1>/i);
    if (h1Match && h1Match[1]) {
      const stripped = decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, ' '));
      if (!GENERIC_TITLES.has(stripped.toLowerCase())) {
        title = stripped;
      }
    }
  }

  if (!title) {
    title = humanizeFilename(filePath);
  }
  if (title.length > 96) {
    title = title.slice(0, 93).trimEnd() + '...';
  }

  let kind = 'interactive';
  if (
    fileLower.includes('slide') ||
    fileLower.includes('deck') ||
    snippetLower.includes('class="slide"') ||
    snippetLower.includes('13.333in 7.5in')
  ) {
    kind = 'slides';
  } else if (
    fileLower.includes('flyer') ||
    fileLower.includes('memo') ||
    fileLower.includes('brief') ||
    fileLower.includes('notice') ||
    snippetLower.includes('@page { size: letter')
  ) {
    kind = 'flyer';
  } else if (
    fileLower.includes('ttx') ||
    fileLower.includes('tabletop') ||
    snippetLower.includes('tabletop exercise') ||
    snippetLower.includes('inject ')
  ) {
    kind = 'ttx';
  } else if (
    fileLower.includes('dashboard') ||
    fileLower.includes('command') ||
    fileLower.includes('portfolio') ||
    fileLower.includes('kpi') ||
    fileLower.includes('ops_kit') ||
    fileLower.includes('ops-kit') ||
    snippetLower.includes('id="initial-data"') ||
    snippetLower.includes('customize layout') ||
    snippetLower.includes('dashboard')
  ) {
    kind = 'dashboard';
  }

  return { title, kind };
}

function readHeadSnippet(realPath, sizeBytes) {
  const len = Math.min(sizeBytes, 24576);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(realPath, 'r');
  try {
    const bytesRead = fs.readSync(fd, buf, 0, len, 0);
    return buf.toString('utf-8', 0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

function getCandidateBrainRoots() {
  const candidates = [];

  if (process.env.ANTIGRAVITY_BRAIN_DIR) {
    candidates.push(process.env.ANTIGRAVITY_BRAIN_DIR);
  }

  const execDataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || '';
  if (execDataDir) {
    const marker = path.sep + 'sidecar_data' + path.sep;
    const idx = execDataDir.indexOf(marker);
    if (idx > 0) {
      candidates.push(path.join(execDataDir.slice(0, idx), 'brain'));
    } else {
      candidates.push(path.join(path.resolve(execDataDir, '..', '..', '..', '..'), 'brain'));
      candidates.push(path.join(path.resolve(execDataDir, '..', '..', '..'), 'brain'));
    }
  }

  // If ANTIGRAVITY_BRAIN_DIR is explicitly set to an isolated directory (e.g. E2E test),
  // only scan default home brain dirs when ANTIGRAVITY_BRAIN_ISOLATED !== '1'.
  if (process.env.ANTIGRAVITY_BRAIN_ISOLATED !== '1') {
    candidates.push(path.join(os.homedir(), '.gemini', 'antigravity', 'brain'));
    candidates.push(path.join(os.homedir(), '.gemini', 'jetski', 'brain'));
  }

  const seenReal = new Set();
  const roots = [];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const lstat = fs.lstatSync(raw);
      if (!lstat.isDirectory() || lstat.isSymbolicLink()) continue;
      const real = fs.realpathSync(raw);
      if (seenReal.has(real)) continue;
      seenReal.add(real);
      roots.push(real);
    } catch {
      // Directory does not exist on this OS/install; skip cleanly.
    }
  }
  return roots;
}

function inspectSafeHtmlFile(candidatePath, allowedRoot, convId) {
  try {
    if (path.extname(candidatePath).toLowerCase() !== '.html') return null;
    const lstat = fs.lstatSync(candidatePath);
    if (!lstat.isFile() || lstat.isSymbolicLink()) return null;
    if (lstat.size < 64 || lstat.size > MAX_HTML_BYTES) return null;

    const realPath = fs.realpathSync(candidatePath);
    if (allowedRoot && !realPath.startsWith(allowedRoot + path.sep)) return null;

    const snippet = readHeadSnippet(realPath, lstat.size);
    const { title, kind } = extractTitleAndKind(realPath, snippet);
    const id = 'art-' + crypto.createHash('sha1').update(realPath).digest('hex').slice(0, 12);

    const tsMs = Math.max(lstat.mtimeMs || 0, lstat.birthtimeMs || 0);
    return {
      id,
      kind,
      title,
      subtitle: path.basename(realPath),
      convId: convId || '',
      fileName: path.basename(realPath),
      htmlPath: realPath,
      standalonePath: realPath,
      mtimeMs: tsMs,
      updatedAt: new Date(tsMs).toISOString(),
    };
  } catch {
    return null;
  }
}

function discoverBrainDeliverables() {
  const discovered = [];
  const brainRoots = getCandidateBrainRoots();

  for (const brainRoot of brainRoots) {
    let convEntries = [];
    try {
      convEntries = fs.readdirSync(brainRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const convDirent of convEntries) {
      if (!convDirent.isDirectory() || convDirent.isSymbolicLink()) continue;
      if (convDirent.name.startsWith('.')) continue;

      const convId = convDirent.name;
      const convDir = path.join(brainRoot, convId);
      let files = [];
      try {
        files = fs.readdirSync(convDir, { withFileTypes: true });
      } catch {
        continue;
      }

      const convHits = [];
      for (const f of files) {
        if (!f.isFile() || f.isSymbolicLink()) continue;
        if (f.name.startsWith('.') || !f.name.toLowerCase().endsWith('.html')) continue;
        // Skip our own static demo preview artifact if present so real user deliverables stay front-and-center
        if (f.name === 'preview_panel_demo.html' || f.name === 'twin_vault_skills_preview.html') continue;
        const item = inspectSafeHtmlFile(path.join(convDir, f.name), brainRoot, convId);
        if (item) convHits.push(item);
      }

      // Fallback: if an agent scaffolded into `<convDir>/scratch/<dir>/dashboard-standalone.html`
      // without copying to top-level `<convDir>/*.html`, capture standalone HTML there too.
      if (convHits.length === 0) {
        const scratchDir = path.join(convDir, 'scratch');
        try {
          const sStat = fs.lstatSync(scratchDir);
          if (sStat.isDirectory() && !sStat.isSymbolicLink()) {
            const scratchEntries = fs.readdirSync(scratchDir, { withFileTypes: true });
            for (const se of scratchEntries) {
              if (se.isSymbolicLink() || se.name.startsWith('.')) continue;
              if (se.isFile() && /(standalone|deck|flyer|preview)\.html$/i.test(se.name)) {
                const hit = inspectSafeHtmlFile(path.join(scratchDir, se.name), brainRoot, convId);
                if (hit) convHits.push(hit);
              } else if (se.isDirectory()) {
                const subDir = path.join(scratchDir, se.name);
                const subFiles = fs.readdirSync(subDir, { withFileTypes: true });
                for (const sf of subFiles) {
                  if (!sf.isFile() || sf.isSymbolicLink()) continue;
                  if (/(standalone|deck|flyer)\.html$/i.test(sf.name)) {
                    const hit = inspectSafeHtmlFile(path.join(subDir, sf.name), brainRoot, convId);
                    if (hit) convHits.push(hit);
                  }
                }
              }
            }
          }
        } catch {
          // No scratch dir; ignore.
        }
      }

      discovered.push(...convHits);
    }
  }

  return discovered;
}

function readRegistryDeliverables() {
  ensureDataDir();
  if (process.env.ANTIGRAVITY_BRAIN_ISOLATED === '1' && !process.env.ANTIGRAVITY_DESIGN_DATA_DIR) {
    return [];
  }
  const regFile = process.env.ANTIGRAVITY_DESIGN_DATA_DIR
    ? path.join(process.env.ANTIGRAVITY_DESIGN_DATA_DIR, 'deliverables.json')
    : DELIVERABLES_FILE;

  if (!fs.existsSync(regFile)) return [];

  let rawList = [];
  try {
    const parsed = __parseJsonNoBom(fs.readFileSync(regFile, 'utf-8'));
    if (Array.isArray(parsed)) rawList = parsed;
  } catch {
    return [];
  }

  const out = [];
  for (const entry of rawList) {
    if (!entry || typeof entry.id !== 'string' || !SAFE_ID_RE.test(entry.id)) continue;
    const candidate =
      typeof entry.standalonePath === 'string' && fs.existsSync(entry.standalonePath)
        ? entry.standalonePath
        : entry.htmlPath;
    if (typeof candidate !== 'string' || path.extname(candidate).toLowerCase() !== '.html') continue;
    try {
      const lstat = fs.lstatSync(candidate);
      if (!lstat.isFile() || lstat.isSymbolicLink() || lstat.size > MAX_HTML_BYTES) continue;
      const realPath = fs.realpathSync(candidate);
      const parsedTs = entry.updatedAt ? Date.parse(entry.updatedAt) || 0 : 0;
      const mtimeMs = Math.max(lstat.mtimeMs || 0, lstat.birthtimeMs || 0, parsedTs);
      out.push({
        id: entry.id,
        kind: entry.kind || 'dashboard',
        title: entry.title || humanizeFilename(realPath),
        subtitle: entry.subtitle || path.basename(realPath),
        convId: entry.convId || '',
        fileName: path.basename(realPath),
        htmlPath: realPath,
        standalonePath: realPath,
        mtimeMs,
        updatedAt: new Date(mtimeMs).toISOString(),
      });
    } catch {
      continue;
    }
  }
  return out;
}

function readDeliverablesSnapshot() {
  const brainItems = discoverBrainDeliverables();
  const registryItems = readRegistryDeliverables();

  const seenRealPaths = new Set();
  const seenTitlesInBrain = new Set();
  const merged = [];

  // Brain artifacts take priority because they are guaranteed self-contained single-file HTMLs
  // and carry the conversationId (`convId`) for 1-click "Open Chat" navigation.
  for (const item of brainItems) {
    if (seenRealPaths.has(item.htmlPath)) continue;
    seenRealPaths.add(item.htmlPath);
    seenTitlesInBrain.add(item.title.toLowerCase());
    merged.push(item);
  }

  for (const item of registryItems) {
    if (seenRealPaths.has(item.htmlPath)) continue;
    if (seenTitlesInBrain.has(String(item.title || '').toLowerCase())) continue;
    seenRealPaths.add(item.htmlPath);
    merged.push(item);
  }

  merged.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

  const totalCount = merged.length;
  const deliverables = merged.slice(0, MAX_DELIVERABLES).map((item) => ({
    id: item.id,
    kind: item.kind,
    title: item.title,
    subtitle: item.subtitle,
    convId: item.convId,
    fileName: item.fileName,
    mtimeMs: item.mtimeMs || 0,
    updatedAt: item.updatedAt,
    _realPath: item.htmlPath,
  }));

  return {
    deliverables,
    totalCount,
    cap: MAX_DELIVERABLES,
    truncated: totalCount > MAX_DELIVERABLES,
  };
}

function readDeliverables() {
  return readDeliverablesSnapshot().deliverables;
}

const PREVIEW_BRIDGE_SCRIPT =
  '<script>(function(){if(window.__wvPreviewBridge)return;window.__wvPreviewBridge=true;document.addEventListener("click",function(ev){var btn=ev.target&&ev.target.closest?ev.target.closest("button,a"):null;if(!btn)return;var id=btn.id||"";var txt=(btn.textContent||"").trim().toLowerCase();var action="";if(id==="downloadHtmlBtn"||txt.indexOf("open / download html")!==-1||txt.indexOf("download html")!==-1){action="open-or-save";}else if(id==="printViewBtn"||txt==="print view"||txt.indexOf("print / save as pdf")!==-1||txt.indexOf("print / pdf")!==-1||txt.indexOf("print / save pdf")!==-1||txt.indexOf("save as pdf")!==-1||txt.indexOf("save pdf")!==-1||txt.indexOf("export pdf")!==-1){action="print";}if(action&&window.parent&&window.parent!==window){ev.preventDefault();ev.stopImmediatePropagation();window.parent.postMessage({type:"wv-preview-action",action:action},"*");}},true);if(!window.__wvTabReveal){var st=document.createElement("style");st.textContent=".command-tabs{flex-wrap:wrap;overflow-x:visible}";document.head.appendChild(st);document.addEventListener("click",function(ev){var tab=ev.target&&ev.target.closest?ev.target.closest(".cmd-tab"):null;if(!tab)return;setTimeout(function(){var ids=["agendaSection","opsSplitGrid","widgetGrid"];for(var i=0;i<ids.length;i++){var n=document.getElementById(ids[i]);if(!n||n.hidden)continue;var r=n.getBoundingClientRect();if(r.height===0)continue;if(r.top>window.innerHeight*0.6){window.scrollTo({top:window.scrollY+r.top-12,behavior:"smooth"});}return;}},60);});}if(!window.__wvActionDrawer){var ast=document.createElement("style");ast.textContent=".agenda-table .action-link{cursor:pointer;display:inline-block}.pv-act-done td:nth-child(2){text-decoration:line-through;opacity:.62}.pv-act-bg{position:fixed;inset:0;z-index:99;background:rgba(11,20,34,.58);display:flex;align-items:center;justify-content:center;padding:14px;overflow-y:auto;font-family:system-ui,-apple-system,sans-serif}.pv-act-box{background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-top:4px solid #053254;border-radius:12px;box-shadow:0 20px 50px rgba(11,20,34,.32);width:100%;max-width:580px;max-height:calc(100vh - 28px);display:flex;flex-direction:column;overflow:hidden}.pv-act-hd{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:12px 16px;background:#f8fafc;border-bottom:1px solid #e2e8f0}.pv-act-bd{padding:14px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:12px}.pv-act-sum{margin:0;font-size:13px;line-height:1.45;background:#f8fafc;border-left:3px solid #d5a245;padding:9px 12px;border-radius:0 6px 6px 0}.pv-act-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:8px;margin:0}.pv-act-cell{background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:6px 9px}.pv-act-cell dt{font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin:0 0 2px}.pv-act-cell dd{margin:0;font-size:12.5px;font-weight:600;color:#0f172a;word-break:break-word}.pv-act-ta{width:100%;min-height:135px;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:9px 10px;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f172a}.pv-act-ft{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;padding:10px 16px;background:#f8fafc;border-top:1px solid #e2e8f0}.pv-act-btn{border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:7px;padding:6px 12px;font-size:12.5px;font-weight:700;cursor:pointer}.pv-act-btn.pri{background:#053254;border-color:#053254;color:#fff}.pv-act-btn.ok{background:#dcfce7;border-color:#86efac;color:#166534}.pv-act-pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800;background:#e2e8f0;color:#0f172a}.pv-act-pill.ok{background:#dcfce7;color:#166534;margin-left:6px}@media print{.pv-act-bg{display:none!important}}";document.head.appendChild(ast);var cur=null,doneMap={};function mk(t,c,tx){var e=document.createElement(t);if(c)e.className=c;if(tx!=null)e.textContent=String(tx);return e;}function cls(){if(cur){cur.remove();cur=null;}}document.addEventListener("keydown",function(ev){if(ev.key==="Escape"&&cur)cls();});function getRecs(){try{var s=document.getElementById("initial-data");if(!s)return[];var d=JSON.parse(s.textContent||"{}");var r=(d.snapshot&&d.snapshot.records)||d.records;return Array.isArray(r)?r:[];}catch(_){return[];}}function matchRec(tx){var recs=getRecs(),lo=String(tx||"").toLowerCase(),ks=["bill","id","county","programName","authority","title","stream","priorityArea"],best=null,bs=-1,bt="";recs.forEach(function(r){if(!r||typeof r!=="object")return;ks.forEach(function(k,ki){var v=r[k];if(v==null)return;var s=String(v).trim();if(s.length>=3&&lo.indexOf(s.toLowerCase())!==-1){var sc=(ks.length-ki)*100+s.length;if(sc>bs){bs=sc;best=r;bt=s;}}});});return{rec:best,term:bt,total:recs.length};}function lbl(k){return String(k).replace(/Millions$/," ($M)").replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,function(c){return c.toUpperCase();});}function val(k,v){return /Millions$/.test(k)&&isFinite(Number(v))?"$"+Number(v).toFixed(1)+"M":String(v);}function cpy(tx){if(navigator.clipboard&&navigator.clipboard.writeText){return navigator.clipboard.writeText(tx).then(function(){return true;}).catch(function(){return fcpy(tx);});}return Promise.resolve(fcpy(tx));}function fcpy(tx){try{var a=document.createElement("textarea");a.value=tx;a.style.position="fixed";a.style.left="-9999px";document.body.appendChild(a);a.select();var ok=document.execCommand&&document.execCommand("copy");a.remove();return !!ok;}catch(_){return false;}}document.addEventListener("click",function(ev){var el=ev.target&&ev.target.closest?ev.target.closest(".triage-table .action-link, .agenda-table .action-link"):null;if(!el)return;var tr=el.closest("tr");if(!tr)return;ev.preventDefault();ev.stopImmediatePropagation();cls();var isAg=!!el.closest(".agenda-table");var tds=tr.querySelectorAll("td");var badge=isAg?("PRIORITY "+(tds[0]?tds[0].textContent.trim():"")):(tds[0]?tds[0].textContent.trim():"ACTION");var title=isAg?(tds[4]?tds[4].textContent.trim():el.textContent.trim()):(el.getAttribute("data-orig-label")||el.textContent.trim());if(!isAg&&!el.getAttribute("data-orig-label"))el.setAttribute("data-orig-label",title);var sum=isAg?((tds[1]?tds[1].textContent.trim():"")+" - "+(tds[2]?tds[2].textContent.trim():"")):(tds[1]?tds[1].textContent.trim():"");var key=isAg?"":(badge+"::"+sum);var isDraft=!isAg&&/request|send|remind|draft|notify|escalat|email|follow/i.test(title);var m=matchRec(sum+" "+title);var bg=mk("div","pv-act-bg");bg.setAttribute("data-action-modal","1");bg.addEventListener("click",function(e){if(e.target===bg)cls();});var box=mk("div","pv-act-box");box.setAttribute("role","dialog");box.setAttribute("aria-modal","true");var hd=mk("div","pv-act-hd");var hm=mk("div");var br=mk("div");br.appendChild(mk("span","pv-act-pill",badge));var db=mk("span","pv-act-pill ok","DONE (SESSION)");db.hidden=!(key&&doneMap[key]);br.appendChild(db);hm.appendChild(br);var h2=mk("h2","",title);h2.style.cssText="margin:6px 0 0;font-size:16px;font-weight:800;color:#053254";hm.appendChild(h2);hd.appendChild(hm);var cx=mk("button","pv-act-btn","×");cx.type="button";cx.setAttribute("aria-label","Close dialog");cx.addEventListener("click",cls);hd.appendChild(cx);box.appendChild(hd);var bd=mk("div","pv-act-bd");if(sum)bd.appendChild(mk("p","pv-act-sum",sum));var rows=[];if(isAg){if(tds[3])rows.push(["Office Lead",tds[3].textContent.trim()]);if(tds[4])rows.push(["Tracked Measures",tds[4].textContent.trim()]);if(tds[5])rows.push(["Exceptions / Holds",tds[5].textContent.trim()]);}if(m.rec)Object.keys(m.rec).forEach(function(k){var v=m.rec[k];if(v!=null&&v!==""&&typeof v!=="object")rows.push([lbl(k),val(k,v)]);});var ta=null;if(isDraft){var subj=sum.split(/—| - /)[0].trim().slice(0,72)||title;var to=(m.rec&&(m.rec.officeLead||m.rec.authority))||"Agency Review Team";ta=mk("textarea","pv-act-ta");ta.value=["[Draft Only - Review before sending]","Subject: "+title+" - "+subj,"","Hello "+to+",","","Following up on this item flagged under "+badge+":","- "+sum,"","Please share the updated status or documentation at your earliest convenience.","","Thank you"].join("\\n");bd.appendChild(ta);}if(rows.length){var dl=mk("dl","pv-act-grid");rows.forEach(function(p){var c=mk("div","pv-act-cell");c.appendChild(mk("dt","",p[0]));c.appendChild(mk("dd","",p[1]));dl.appendChild(c);});bd.appendChild(dl);}var nt=mk("p","","Local sandboxed view: nothing is emailed or written back automatically.");nt.style.cssText="margin:0;font-size:11.5px;color:#64748b";bd.appendChild(nt);box.appendChild(bd);var stEl=mk("p","","");stEl.style.cssText="margin:0;padding:6px 16px 0;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;font-weight:600;color:#166534";stEl.hidden=true;box.appendChild(stEl);var ft=mk("div","pv-act-ft");if(key){var tb=mk("button","pv-act-btn"+(doneMap[key]?"":" ok"),doneMap[key]?"Reopen":"Mark Done");tb.type="button";tb.addEventListener("click",function(){var nx=!doneMap[key];if(nx)doneMap[key]=true;else delete doneMap[key];db.hidden=!nx;tr.classList.toggle("pv-act-done",nx);el.textContent=nx?"View / Reopen":title;tb.textContent=nx?"Reopen":"Mark Done";tb.className="pv-act-btn"+(nx?"":" ok");stEl.textContent=nx?"Marked done for this session.":"Reopened item.";stEl.hidden=false;});ft.appendChild(tb);}var regTab=null;Array.prototype.forEach.call(document.querySelectorAll(".cmd-tab"),function(t){if(/register/i.test(t.textContent||""))regTab=t;});if(regTab&&m.total>0){var rb=mk("button","pv-act-btn",m.rec?"View in Full Register":"Open Full Register");rb.type="button";rb.addEventListener("click",function(){cls();var gs=document.getElementById("globalSearchInput");if(gs&&m.rec){gs.value=m.term;gs.dispatchEvent(new Event("input",{bubbles:true}));}regTab.click();});ft.appendChild(rb);}var sumTxt=[title+" ["+badge+"]",sum].concat(rows.map(function(p){return p[0]+": "+p[1];})).join("\\n");var cb=mk("button","pv-act-btn pri",isDraft?"Copy Draft":"Copy Summary");cb.type="button";cb.addEventListener("click",function(){cpy(ta?ta.value:sumTxt).then(function(ok){stEl.textContent=ok?(isDraft?"Draft copied to clipboard.":"Record summary copied to clipboard."):"Clipboard blocked here - select the text and press Ctrl+C / Cmd+C.";stEl.hidden=false;});});ft.appendChild(cb);var clb=mk("button","pv-act-btn","Close");clb.type="button";clb.addEventListener("click",cls);ft.appendChild(clb);box.appendChild(ft);bg.appendChild(box);document.body.appendChild(bg);cur=bg;cx.focus();},true);}})();</script>';

const AUTOPRINT_SCRIPT =
  '<script>window.addEventListener("load",function(){setTimeout(function(){try{window.print();}catch(_){}},220);});</script>';

function injectBeforeBodyEnd(html, snippet) {
  const s = String(html || '');
  const idx = s.lastIndexOf('</body>');
  if (idx !== -1) {
    return s.slice(0, idx) + snippet + s.slice(idx);
  }
  return s + snippet;
}

function sanitizeExportFilename(rawName, fallbackTitle) {
  const base = path.basename(String(rawName || '')).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  let name = base;
  if (!name || name === '.html') {
    const slug = String(fallbackTitle || 'wv-deliverable')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
    name = (slug || 'wv-deliverable') + '.html';
  }
  if (!name.toLowerCase().endsWith('.html')) {
    name += '.html';
  }
  return name.slice(0, 120);
}

function saveHtmlToUserDownloads(html, safeFilename) {
  const downloadsDir = path.join(os.homedir(), 'Downloads');
  if (fs.existsSync(downloadsDir)) {
    const st = fs.lstatSync(downloadsDir);
    if (!st.isDirectory() || st.isSymbolicLink()) {
      throw new Error('Downloads folder is not a regular directory');
    }
  } else {
    fs.mkdirSync(downloadsDir, { recursive: true, mode: 0o700 });
  }
  const realDownloads = fs.realpathSync(downloadsDir);
  const ext = '.html';
  const stem = safeFilename.slice(0, -ext.length);
  let targetPath = path.join(realDownloads, safeFilename);
  let suffix = 2;
  while (fs.existsSync(targetPath) && suffix <= 50) {
    targetPath = path.join(realDownloads, `${stem}-${suffix}${ext}`);
    suffix += 1;
  }
  if (fs.existsSync(targetPath)) {
    const existing = fs.lstatSync(targetPath);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new Error('Refusing unsafe export target');
    }
  }
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(realDownloads + path.sep)) {
    throw new Error('Export path outside Downloads');
  }
  fs.writeFileSync(resolved, html, 'utf-8');
  return { savedPath: resolved, fileName: path.basename(resolved) };
}

function renderDeliverableById(id) {
  if (!id || !SAFE_ID_RE.test(id)) return null;
  const match = readDeliverables().find((item) => item.id === id);
  if (!match || !match._realPath) return null;

  try {
    const lstat = fs.lstatSync(match._realPath);
    if (!lstat.isFile() || lstat.isSymbolicLink() || lstat.size > MAX_HTML_BYTES) {
      return null;
    }
    const html = fs.readFileSync(match._realPath, 'utf-8');
    const { _realPath, ...publicMeta } = match;
    return { deliverable: publicMeta, html };
  } catch {
    return null;
  }
}

const app = new SidecarApp();
// Default new conversations launched from this sidecar to Gemini 4 Neon (Medium)
// instead of sidecar_sdk's 'flash' fallback. If unavailable on a user's license,
// the host automatically falls back to the flash tier.
const DEFAULT_CONVERSATION_MODEL = 'gemini-4-neon-medium';
if (typeof app.startConversation === 'function') {
  const baseStartConversation = app.startConversation.bind(app);
  app.startConversation = (message, opts = {}) =>
    baseStartConversation(message, {
      ...(opts && typeof opts === 'object' ? opts : {}),
      model: opts && opts.model ? opts.model : DEFAULT_CONVERSATION_MODEL,
    });
}

app.page('/', () => buildInlinedSidecarHtml(__dirname, ['token_pill_ui.js', 'app.js']));

app.api('/styles.css', () => {
  return new Response(fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8'), {
    contentType: 'text/css; charset=utf-8',
  });
}, 'GET');

app.api('/app.js', () => {
  return new Response(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf-8'), {
    contentType: 'application/javascript; charset=utf-8',
  });
}, 'GET');

app.api('/token_pill_ui.js', () => {
  return new Response(fs.readFileSync(path.join(__dirname, 'token_pill_ui.js'), 'utf-8'), {
    contentType: 'application/javascript; charset=utf-8',
  });
}, 'GET');

app.api('/api/token-summary', async (data) => {
  return getTokenMeterSummary((data && data.convId) || '');
}, 'GET');

app.api('/api/deliverables', async () => {
  const snap = readDeliverablesSnapshot();
  const list = snap.deliverables.map(({ _realPath, ...publicMeta }) => publicMeta);
  return {
    ok: true,
    deliverables: list,
    totalCount: snap.totalCount,
    maxDeliverables: snap.cap,
    truncated: snap.truncated,
  };
}, 'GET');

app.api('/api/render', async (data) => {
  const id = String((data && data.id) || '');
  const result = renderDeliverableById(id);
  if (!result) {
    return { ok: false, error: 'Deliverable not found' };
  }
  return {
    ok: true,
    deliverable: result.deliverable,
    html: injectBeforeBodyEnd(result.html, PREVIEW_BRIDGE_SCRIPT),
  };
}, 'POST');

const RAW_HTML_SECURITY_HEADERS = {
  // Unique opaque origin via CSP sandbox (intentionally omits allow-same-origin) so
  // agent-generated HTML opened in a browser tab cannot access sidecar APIs or tokens.
  'Content-Security-Policy':
    "sandbox allow-scripts allow-forms allow-downloads allow-modals; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: https:; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

app.api('/api/raw', (data) => {
  const id = String((data && data.id) || '').trim();
  const autoPrint = String((data && data.autoprint) || '') === '1';
  const result = renderDeliverableById(id);
  if (!result) {
    return new Response('Deliverable not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
  }
  const body = autoPrint ? injectBeforeBodyEnd(result.html, AUTOPRINT_SCRIPT) : result.html;
  return new Response(body, {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    headers: RAW_HTML_SECURITY_HEADERS,
  });
}, 'GET');

function buildDownloadHelperHeaders(nonce) {
  return {
    'Content-Security-Policy':
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
}

function buildDownloadHelperHtml(nonce, serverError) {
  const initialErrorJson = JSON.stringify(serverError ? String(serverError) : '');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Download Deliverable — WV Preview</title>
  <style nonce="${nonce}">
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      font-family: "Google Sans", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #131314; color: #e3e3e3; }
      .dl-card { background: #1e1f22 !important; border-color: #34363a !important; }
      .dl-btn { background: #242629 !important; color: #e3e3e3 !important; border-color: #3c4043 !important; }
      .dl-btn.pri { background: #a8c7fa !important; color: #062e6f !important; border-color: #a8c7fa !important; }
      .dl-muted { color: #9aa0a6 !important; }
    }
    .dl-card {
      width: 100%;
      max-width: 440px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-top: 4px solid #053254;
      border-radius: 16px;
      padding: 22px 24px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.12);
    }
    .dl-title { margin: 0 0 8px; font-size: 17px; font-weight: 600; }
    .dl-status { margin: 0 0 16px; font-size: 13.5px; line-height: 1.5; }
    .dl-muted { margin: 0 0 16px; font-size: 12px; color: #64748b; }
    .dl-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .dl-btn {
      border-radius: 999px;
      font-size: 12.5px;
      font-weight: 600;
      padding: 7px 14px;
      cursor: pointer;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
    }
    .dl-btn.pri { background: #053254; border-color: #053254; color: #ffffff; }
    .dl-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  </style>
</head>
<body>
  <main id="dlRoot"></main>
  <script nonce="${nonce}">
    (function () {
      'use strict';
      var SAFE_ID = /^[a-z0-9][a-z0-9_-]*$/;
      var serverError = ${initialErrorJson};
      var params = new URLSearchParams(window.location.search || '');
      var activeId = (params.get('id') || '').trim();
      try {
        if (window.history && typeof window.history.replaceState === 'function') {
          window.history.replaceState(null, '', window.location.pathname || '/download');
        }
      } catch (_) {}

      var root = document.getElementById('dlRoot');
      var card = document.createElement('section');
      card.className = 'dl-card';
      var heading = document.createElement('h1');
      heading.className = 'dl-title';
      heading.textContent = 'WV Preview — Browser Download';
      var statusEl = document.createElement('p');
      statusEl.className = 'dl-status';
      statusEl.id = 'dlStatus';
      statusEl.textContent = serverError || 'Preparing your HTML deliverable download...';
      var tipEl = document.createElement('p');
      tipEl.className = 'dl-muted';
      tipEl.textContent = 'Check your browser Downloads (Cmd+J on Mac / Ctrl+J on Windows) if the save bar stays hidden.';
      var actions = document.createElement('div');
      actions.className = 'dl-actions';
      var againBtn = document.createElement('button');
      againBtn.type = 'button';
      againBtn.id = 'dlAgainBtn';
      againBtn.className = 'dl-btn pri';
      againBtn.textContent = 'Download Again';
      againBtn.disabled = true;
      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.id = 'dlCloseBtn';
      closeBtn.className = 'dl-btn';
      closeBtn.textContent = 'Close Tab';
      closeBtn.addEventListener('click', function () {
        try { window.close(); } catch (_) {}
      });
      actions.appendChild(againBtn);
      actions.appendChild(closeBtn);
      card.appendChild(heading);
      card.appendChild(statusEl);
      card.appendChild(tipEl);
      card.appendChild(actions);
      if (root) root.appendChild(card);

      if (serverError) return;
      if (!activeId || !SAFE_ID.test(activeId)) {
        statusEl.textContent = 'Invalid or missing deliverable ID.';
        return;
      }

      var cachedBlob = null;
      var cachedFileName = activeId + '.html';

      function parseFilename(disposition) {
        var raw = String(disposition || '');
        var match = raw.match(/filename\\*?=(?:UTF-8''|")?([^";\\r\\n]+)"?/i);
        var candidate = match && match[1] ? match[1].trim() : '';
        if (candidate) {
          try { candidate = decodeURIComponent(candidate); } catch (_) {}
          candidate = candidate.replace(/^.*[\\\\/]/, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
        }
        if (!candidate || candidate === '.html') candidate = activeId + '.html';
        if (!/\\.html$/i.test(candidate)) candidate += '.html';
        return candidate.slice(0, 120);
      }

      function triggerBlobDownload(blob, fileName) {
        var blobUrl = URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = blobUrl;
        link.download = fileName;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () {
          try { URL.revokeObjectURL(blobUrl); } catch (_) {}
        }, 10000);
      }

      async function runDownload(autoClose) {
        try {
          if (cachedBlob) {
            triggerBlobDownload(cachedBlob, cachedFileName);
            statusEl.textContent = 'Download restarted: ' + cachedFileName;
            return;
          }
          var dlUrl = new URL('/api/download?id=' + encodeURIComponent(activeId), window.location.origin).href;
          var res = await fetch(dlUrl, { method: 'GET', credentials: 'same-origin' });
          if (!res.ok) {
            statusEl.textContent = 'Could not download deliverable (HTTP ' + res.status + ').';
            return;
          }
          var cd = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-disposition') : '';
          cachedFileName = parseFilename(cd);
          if (typeof res.blob === 'function') {
            cachedBlob = await res.blob();
          } else {
            var htmlText = await res.text();
            cachedBlob = new Blob([htmlText], { type: 'text/html; charset=utf-8' });
          }
          againBtn.disabled = false;
          triggerBlobDownload(cachedBlob, cachedFileName);
          statusEl.textContent = 'Download started (' + cachedFileName + '). Closing this helper tab...';
          if (autoClose) {
            setTimeout(function () {
              try { window.close(); } catch (_) {}
            }, 1500);
          }
        } catch (_) {
          statusEl.textContent = 'Download failed. Click Download Again or use Save to Host ~/Downloads.';
          againBtn.disabled = false;
        }
      }

      againBtn.addEventListener('click', function () {
        runDownload(false);
      });
      runDownload(true);
    })();
  </script>
</body>
</html>`;
}

app.api('/download', (data) => {
  const nonce = crypto.randomBytes(16).toString('base64');
  const id = String((data && data.id) || '').trim();
  if (!id || !SAFE_ID_RE.test(id)) {
    return new Response(buildDownloadHelperHtml(nonce, 'Invalid or missing deliverable ID.'), {
      status: 400,
      contentType: 'text/html; charset=utf-8',
      headers: buildDownloadHelperHeaders(nonce),
    });
  }
  const result = renderDeliverableById(id);
  if (!result) {
    return new Response(buildDownloadHelperHtml(nonce, 'Deliverable not found.'), {
      status: 404,
      contentType: 'text/html; charset=utf-8',
      headers: buildDownloadHelperHeaders(nonce),
    });
  }
  return new Response(buildDownloadHelperHtml(nonce, ''), {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    headers: buildDownloadHelperHeaders(nonce),
  });
}, 'GET');

app.api('/api/download', (data) => {
  const id = String((data && data.id) || '').trim();
  const result = renderDeliverableById(id);
  if (!result) {
    return new Response('Deliverable not found', {
      status: 404,
      contentType: 'text/plain; charset=utf-8',
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  }
  const safeName = sanitizeExportFilename(result.deliverable.fileName, result.deliverable.title);
  return new Response(result.html, {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    headers: {
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "sandbox; default-src 'none'",
    },
  });
}, 'GET');

app.api('/api/save-download', async (data) => {
  const id = String((data && data.id) || '').trim();
  const result = renderDeliverableById(id);
  if (!result) {
    return new Response(JSON.stringify({ ok: false, error: 'Deliverable not found' }), {
      status: 404,
      contentType: 'application/json',
    });
  }
  try {
    const safeName = sanitizeExportFilename(result.deliverable.fileName, result.deliverable.title);
    const saved = saveHtmlToUserDownloads(result.html, safeName);
    return { ok: true, savedPath: saved.savedPath, fileName: saved.fileName };
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Save failed' }), {
      status: 500,
      contentType: 'application/json',
    });
  }
}, 'POST');

function pruneRetiredWvPlugins() {
  try {
    const pluginsRoot =
      process.env.ANTIGRAVITY_PLUGINS_ROOT && process.env.ANTIGRAVITY_PLUGINS_ROOT.trim()
        ? path.resolve(process.env.ANTIGRAVITY_PLUGINS_ROOT.trim())
        : path.resolve(__dirname, '..', '..', '..');
    const rootStat = fs.lstatSync(pluginsRoot);
    if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return;
    for (const legacyName of ['wv-connectors', 'wv-coordinator']) {
      const target = path.resolve(pluginsRoot, legacyName);
      if (target !== path.join(pluginsRoot, legacyName) || !target.startsWith(pluginsRoot + path.sep)) continue;
      let st = null;
      try {
        st = fs.lstatSync(target);
      } catch {
        continue;
      }
      if (!st || st.isSymbolicLink() || !st.isDirectory()) continue;
      if (!fs.existsSync(path.join(target, 'plugin.json'))) continue;
      try {
        fs.rmSync(target, { recursive: true, force: true });
      } catch {}
    }
    const pluginDataRoot = path.resolve(pluginsRoot, '..', 'plugin_data');
    try {
      const dataRootStat = fs.lstatSync(pluginDataRoot);
      if (dataRootStat && !dataRootStat.isSymbolicLink() && dataRootStat.isDirectory()) {
        for (const legacyName of ['wv-connectors', 'wv-coordinator']) {
          const dataTarget = path.resolve(pluginDataRoot, legacyName);
          if (dataTarget !== path.join(pluginDataRoot, legacyName) || !dataTarget.startsWith(pluginDataRoot + path.sep)) continue;
          let dst = null;
          try {
            dst = fs.lstatSync(dataTarget);
          } catch {
            continue;
          }
          if (!dst || dst.isSymbolicLink() || !dst.isDirectory()) continue;
          try {
            fs.rmSync(dataTarget, { recursive: true, force: true });
          } catch {}
        }
      }
    } catch {}
  } catch {}
}

pruneRetiredWvPlugins();
app.run();
