'use strict';

const { ORB_CSS } = require('./orb-css.cjs');

const BINDING_NAME = '__agGuardianOrbCall';
const WIDGET_VERSION = '1.2.0';

function buildOrbInjectSource(initialState = {}) {
  const initJson = JSON.stringify({
    version: WIDGET_VERSION,
    binding: BINDING_NAME,
    css: ORB_CSS,
    pos: initialState.pos || null,
    report: initialState.report || null
  });

  return `(() => {
  const CFG = ${initJson};
  const HOST_ID = 'agy-guardian-orb-host';
  const LS_POS = '__ag_guardian_orb_pos_v1';
  const ORB_SIZE = 28;
  const PAD = 8;

  if (window.__AG_GUARDIAN_ORB__ && window.__AG_GUARDIAN_ORB__.version === CFG.version && document.getElementById(HOST_ID)) {
    if (CFG.report) window.__AG_GUARDIAN_ORB__.applyReport(CFG.report, false);
    return 'already-mounted';
  }
  const prev = document.getElementById(HOST_ID);
  if (prev) prev.remove();
  if (window.__AG_GUARDIAN_ORB__ && typeof window.__AG_GUARDIAN_ORB__.destroy === 'function') {
    try { window.__AG_GUARDIAN_ORB__.destroy(); } catch {}
  }

  let seq = 1;
  const pending = new Map();
  let curReport = CFG.report || null;
  let savedPos = (() => { try { return JSON.parse(localStorage.getItem(LS_POS) || 'null'); } catch { return null; } })() || CFG.pos;
  let curPos = null;
  let checking = false;
  let cardOpen = false;
  let pillTimer = null;

  function callHost(action, payload = {}) {
    const fn = window[CFG.binding];
    if (typeof fn !== 'function') return Promise.reject(new Error('守护通道未就绪'));
    const id = 'g' + (seq++) + '_' + Date.now();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(id); reject(new Error('检测超时')); }, 15000);
      pending.set(id, { resolve, reject, t });
      try { fn(JSON.stringify({ id, action, ...payload })); }
      catch (err) { clearTimeout(t); pending.delete(id); reject(err); }
    });
  }

  function detectDefaultPos() {
    let sidebarW = 0;
    try {
      const vh = window.innerHeight || 800;
      const nodes = document.querySelectorAll('aside, nav, [class*="sidebar"], [data-testid*="sidebar"]');
      for (const el of nodes) {
        const r = el.getBoundingClientRect();
        if (r.left <= 6 && r.width >= 150 && r.width <= 420 && r.height >= vh * 0.55) {
          sidebarW = Math.max(sidebarW, Math.round(r.right));
        }
      }
    } catch {}
    if (!sidebarW && window.innerWidth >= 900) sidebarW = 268;
    const x = Math.min(Math.max(sidebarW + 20, PAD), window.innerWidth - ORB_SIZE - PAD);
    const y = Math.max(PAD, window.innerHeight - ORB_SIZE - 26);
    return { x, y };
  }

  function clampPos(p) {
    const maxX = Math.max(PAD, window.innerWidth - ORB_SIZE - PAD);
    const maxY = Math.max(PAD, window.innerHeight - ORB_SIZE - PAD);
    return { x: Math.min(Math.max(Math.round(p.x), PAD), maxX), y: Math.min(Math.max(Math.round(p.y), PAD), maxY) };
  }
  const host = document.createElement('div');
  host.id = HOST_ID;
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CFG.css;
  shadow.appendChild(style);

  const orb = document.createElement('div');
  orb.className = 'orb';
  orb.title = '插件守护 · 点击检测 / 拖动固定位置';
  orb.innerHTML = '<div class="ball"></div><span class="dot"></span>';
  const pill = document.createElement('div');
  pill.className = 'pill';
  const card = document.createElement('div');
  card.className = 'card';
  shadow.append(orb, pill, card);

  function mountHost() {
    if (!document.getElementById(HOST_ID) && document.documentElement) {
      document.documentElement.appendChild(host);
    }
  }

  function applyPosition(p) {
    curPos = clampPos(p);
    orb.style.transform = 'translate3d(' + curPos.x + 'px,' + curPos.y + 'px,0)';
    if (cardOpen || pill.classList.contains('show')) positionOverlays();
  }

  function positionOverlays() {
    if (!curPos) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const pillLeft = curPos.x + ORB_SIZE + 8 + 150 < vw ? curPos.x + ORB_SIZE + 8 : Math.max(PAD, curPos.x - 156);
    pill.style.left = pillLeft + 'px';
    pill.style.top = Math.max(PAD, curPos.y + 1) + 'px';

    if (!cardOpen) return;
    const cw = 292;
    const ch = Math.max(card.offsetHeight || 220, 140);
    const left = (curPos.x + cw <= vw - PAD) ? curPos.x : Math.max(PAD, curPos.x + ORB_SIZE - cw);
    const top = (curPos.y - ch - 10 >= PAD) ? (curPos.y - ch - 10) : Math.min(vh - ch - PAD, curPos.y + ORB_SIZE + 10);
    card.style.left = Math.max(PAD, left) + 'px';
    card.style.top = Math.max(PAD, top) + 'px';
  }

  function getStateKind(rep) {
    if (!rep) return 'idle';
    if (!rep.healthy) return 'warn';
    if (rep.hasNewPlugins || (rep.newPlugins && rep.newPlugins.length > 0)) return 'new';
    if (rep.hasUpdates || (rep.updates && rep.updates.length > 0)) return 'update';
    return 'ok';
  }

  function fmtTime(iso) {
    if (!iso) return '未检测';
    try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch { return ''; }
  }

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function renderCard(errMsg = '') {
    const rep = curReport;
    const kind = errMsg ? 'warn' : getStateKind(rep);
    let headText = '插件启动守护';
    let sumText = checking ? '正在巡检各插件运行状态与版本...' : '点击小球随时复检';
    if (errMsg) { headText = '检测失败'; sumText = errMsg; }
    else if (rep) {
      const updN = (rep.updates || []).length;
      const newN = (rep.newPlugins || []).length;
      const probN = (rep.issues || []).length + (rep.drifts || []).length;
      if (probN > 0) { headText = '检测到异常或漂移'; sumText = '共 ' + probN + ' 项需要关注，请查看下方详情。'; }
      else if (newN > 0) { headText = '发现 ' + newN + ' 个新安装插件'; sumText = '已自动纳入守护与巡检' + (updN > 0 ? '，另有 ' + updN + ' 个插件有新版本。' : '，当前运行状态正常。'); }
      else if (updN > 0) { headText = '发现 ' + updN + ' 个插件新版本'; sumText = '全部插件运行正常，无冲突漂移；点击蓝色标签前往发布页。'; }
      else {
        const totalN = Array.isArray(rep.items) ? rep.items.length : 0;
        headText = '全部正常 · 均为最新';
        sumText = totalN > 0 ? '共 ' + totalN + ' 个已安装插件运行稳定，配置正常，无新版本。' : '守护已就绪，暂未检测到其他已安装插件。';
      }
    }
    const rows = (rep && Array.isArray(rep.items) ? rep.items : []).map((it) => {
      const hasUpd = Boolean(it.update && it.update.hasUpdate);
      const newTag = it.isNew ? '<span class="tag-new">NEW</span>' : '';
      const updBtn = hasUpd
        ? '<button class="upd" data-url="' + esc(it.update.url || '') + '">新 ' + esc(it.update.latestTag) + ' ↗</button>'
        : '<span class="meta">' + (it.ok ? '正常' : '异常') + '</span>';
      return '<div class="row"><div class="row-l"><span class="st ' + (it.ok ? 'ok' : 'err') + '"></span><span class="name">' + esc(it.label) + '</span>' + newTag + '</div><div class="meta"><span>v' + esc(it.version) + '</span>' + updBtn + '</div></div>';
    }).join('');
    const probs = rep ? [...(rep.issues || []), ...(rep.drifts || [])] : [];
    const alertHtml = probs.length ? '<div class="alerts">' + probs.map((p) => '<div>• ' + esc(p) + '</div>').join('') + '</div>' : '';

    card.innerHTML =
      '<div class="head"><div class="title"><span class="badge ' + kind + '"></span><span>' + esc(headText) + '</span></div><button class="xbtn" data-act="close" title="关闭">×</button></div>' +
      '<div class="summary">' + esc(sumText) + '</div>' +
      (rows ? '<div class="list">' + rows + '</div>' : '') +
      alertHtml +
      '<div class="foot"><span>' + (checking ? '检测中...' : '更新于 ' + fmtTime(rep && rep.checkedAt)) + '</span>' +
      '<div class="acts"><button class="btn" data-act="force"' + (checking ? ' disabled' : '') + '>检查更新</button><button class="btn" data-act="reset">归位</button></div></div>';
    requestAnimationFrame(positionOverlays);
  }

  function applyReport(rep, showBanner) {
    curReport = rep;
    const kind = getStateKind(rep);
    orb.dataset.state = kind;
    if (cardOpen) renderCard();
    if (showBanner && (kind === 'warn' || kind === 'new' || kind === 'update')) {
      if (kind === 'warn') pill.textContent = '插件检测到异常 · 点击查看';
      else if (kind === 'new') {
        const list = Array.isArray(rep.newPlugins) ? rep.newPlugins : [];
        pill.textContent = list.length === 1 ? ('发现新插件 ' + list[0].label + ' · 点击查看') : ('发现 ' + list.length + ' 个新插件 · 点击查看');
      } else pill.textContent = '发现插件新版本 · 点击查看';
      pill.classList.add('show');
      positionOverlays();
      clearTimeout(pillTimer);
      pillTimer = setTimeout(() => pill.classList.remove('show'), 8000);
    }
  }

  async function triggerRecheck(forceUpdates = false) {
    if (checking) return;
    checking = true;
    orb.classList.add('checking');
    pill.classList.remove('show');
    openCard();
    renderCard();
    try {
      const res = await callHost('recheck', { forceUpdates });
      checking = false;
      orb.classList.remove('checking');
      if (res && res.report) applyReport(res.report, false);
      else renderCard('未获取到巡检结果');
    } catch (err) {
      checking = false;
      orb.classList.remove('checking');
      renderCard(err && err.message ? err.message : String(err));
    }
  }
  let docBound = false;
  function openCard() {
    if (cardOpen) return;
    cardOpen = true;
    card.classList.add('open');
    if (!docBound) {
      docBound = true;
      document.addEventListener('pointerdown', onDocDown, true);
      document.addEventListener('keydown', onKeyDown, true);
    }
  }
  function closeCard() {
    const hadNew = Boolean(cardOpen && curReport && (curReport.hasNewPlugins || (curReport.newPlugins && curReport.newPlugins.length > 0)));
    cardOpen = false;
    card.classList.remove('open');
    if (docBound) {
      docBound = false;
      document.removeEventListener('pointerdown', onDocDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    }
    if (hadNew) {
      callHost('ackNew').catch(() => {});
    }
  }

  let drag = null;
  orb.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    orb.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: curPos.x, oy: curPos.y, moved: false };
  });
  orb.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true;
      orb.classList.add('dragging');
      pill.classList.remove('show');
    }
    if (drag.moved) applyPosition({ x: drag.ox + dx, y: drag.oy + dy });
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const wasMoved = drag.moved;
    drag = null;
    orb.classList.remove('dragging');
    try { orb.releasePointerCapture(e.pointerId); } catch {}
    if (wasMoved) {
      savedPos = { x: curPos.x, y: curPos.y };
      try { localStorage.setItem(LS_POS, JSON.stringify(savedPos)); } catch {}
      callHost('savePos', { pos: savedPos }).catch(() => {});
    } else {
      triggerRecheck(false);
    }
  }
  orb.addEventListener('pointerup', endDrag);
  orb.addEventListener('pointercancel', endDrag);
  pill.addEventListener('click', () => triggerRecheck(false));

  card.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'close') closeCard();
    else if (act === 'force') triggerRecheck(true);
    else if (act === 'reset') {
      savedPos = null;
      try { localStorage.removeItem(LS_POS); } catch {}
      callHost('savePos', { pos: null }).catch(() => {});
      applyPosition(detectDefaultPos());
    } else if (btn.dataset.url) {
      callHost('openUrl', { url: btn.dataset.url }).catch(() => { try { window.open(btn.dataset.url, '_blank'); } catch {} });
    }
  });

  const onDocDown = (e) => {
    if (!cardOpen) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (!path.includes(host)) closeCard();
  };
  const onKeyDown = (e) => { if (cardOpen && e.key === 'Escape') closeCard(); };
  let resizeRaf = 0;
  const onResize = () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; applyPosition(savedPos || detectDefaultPos()); });
  };
  window.addEventListener('resize', onResize, { passive: true });

  window.__AG_GUARDIAN_ORB__ = {
    version: CFG.version,
    applyReport,
    resolveRpc(id, ok, data, err) {
      const item = pending.get(id);
      if (!item) return;
      pending.delete(id);
      clearTimeout(item.t);
      if (ok) item.resolve(data);
      else item.reject(new Error(err || '操作失败'));
    },
    destroy() {
      clearTimeout(pillTimer);
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      closeCard();
      window.removeEventListener('resize', onResize);
      host.remove();
    }
  };

  mountHost();
  applyPosition(savedPos || detectDefaultPos());
  if (!savedPos) setTimeout(() => { if (!savedPos) applyPosition(detectDefaultPos()); }, 1500);
  if (curReport) applyReport(curReport, false);
  callHost('getState').then((st) => {
    if (!st) return;
    if (st.pos) {
      savedPos = st.pos;
      try { localStorage.setItem(LS_POS, JSON.stringify(savedPos)); } catch {}
      applyPosition(savedPos);
    }
    if (st.report) applyReport(st.report, false);
  }).catch(() => {});
  return 'mounted';
})();`;
}

module.exports = { BINDING_NAME, WIDGET_VERSION, buildOrbInjectSource };
