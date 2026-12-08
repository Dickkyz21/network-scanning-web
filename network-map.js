/* Peta Network (tab "Network" di Maps Infrastruktur).
   Data: network-scene.js (window.NETWORK_SCENE). Gaya dan interaksi mengikuti peta CCTV:
   drag & drop perangkat, posisi tersimpan di browser, zoom, animasi trafik. */
const NetworkMap = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const KEY = 'netMapPositions_v1';
  const LOW_MBPS = 1;
  let svg, legendEl, selEl, scene, zoomK = 1, anim = true, drag = null, packets = [], selId = null, built = false;

  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const rnd = (seed) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
  const fmtMbps = (v) => (v >= 1 ? v.toFixed(1) + ' Mbps' : (v * 1000).toFixed(0) + ' Kbps');
  const rateOf = (id) => { const r = rnd(hash('rate' + id)); return r() < 0.18 ? +(0.1 + r() * 0.8).toFixed(2) : +(1.2 + r() * 38).toFixed(2); };
  const kindColor = (n) => {
    const t = (n.text || '').toUpperCase();
    if (t.includes('ISP') || t.includes('INTERNET')) return '#2563eb';
    if (t.includes('MIKROTIK') || t.includes('SERVER')) return '#0f172a';
    if (/RUIJIE|TP-LINK|TOTO|ROUTER|SSID/.test(t)) return '#0f766e';
    if (t.startsWith('SW')) return '#64748b';
    if (t.includes('CCTV')) return '#16a34a';
    return null;
  };
  const linesOf = (text) => (text || '').split('\n');

  function getSaved() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { return {}; } }
  function saveNode(n) { try { const all = getSaved(); all[n.id] = { x: n.x, y: n.y }; localStorage.setItem(KEY, JSON.stringify(all)); } catch (_) {} }

  function pill(parent, cx, cy, text, size, color, weight) {
    const lines = linesOf(text);
    const longest = Math.max(...lines.map((l) => l.length));
    const w = longest * size * 0.58 + 12, h = lines.length * size * 1.3 + 6;
    const g = el('g', {}, parent);
    el('rect', { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: 5, fill: '#0f1b2d', stroke: color || '#38506f', 'stroke-width': 1, opacity: 0.97 }, g);
    const t = el('text', { x: cx, y: cy, 'text-anchor': 'middle', 'font-size': size, fill: '#e2e8f0', 'font-family': 'Arial, Helvetica, sans-serif', 'font-weight': weight || 600 }, g);
    lines.forEach((ln, i) => { const ts = el('tspan', { x: cx, dy: i === 0 ? -((lines.length - 1) * size * 1.3) / 2 + size * 0.35 : size * 1.3 }, t); ts.textContent = ln; });
    return g;
  }
  // Ikon WiFi (tiga busur + titik) dan kartu SSID bergaya placeholder CCTV
  function wifiIcon(parent, x, y, s, color) {
    const g = el('g', { transform: `translate(${x},${y}) scale(${s})` }, parent);
    el('path', { d: 'M-10,-2 Q0,-12 10,-2', fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round' }, g);
    el('path', { d: 'M-6.5,2 Q0,-4 6.5,2', fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round' }, g);
    el('path', { d: 'M-3,6 Q0,2 3,6', fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round' }, g);
    el('circle', { cx: 0, cy: 9, r: 1.8, fill: color }, g);
    return g;
  }
  function ssidCard(parent, cx, cy, text, router) {
    const name = linesOf(text).join(' ').replace(/^\s*SSID[^:]*:\s*/i, '').trim() || text;
    const col = '#22d3ee';
    const w = Math.max(120, name.length * 6.4 + 42), h = 34;
    const g = el('g', {}, parent);
    el('rect', { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: 6, fill: '#0f1b2d', stroke: col, 'stroke-width': 1.2 }, g);
    wifiIcon(g, cx - w / 2 + 18, cy, 0.9, col);
    const t1 = el('text', { x: cx - w / 2 + 34, y: cy - 4, 'font-size': 7.5, fill: '#94a3b8', 'font-family': 'Arial, Helvetica, sans-serif', 'font-weight': 700, 'letter-spacing': '0.6' }, g);
    t1.textContent = 'WIFI SSID';
    const t2 = el('text', { x: cx - w / 2 + 34, y: cy + 9, 'font-size': 10.5, fill: '#e2e8f0', 'font-family': 'Arial, Helvetica, sans-serif', 'font-weight': 700 }, g);
    t2.textContent = name;
    if (router) {
      const pg = pill(parent, cx, cy + h / 2 + 12, router.text, 9, '#0f766e', 700);
      router.el = pg;
      bindNode(router, pg);
    }
    return g;
  }
  function labelText(parent, n, cx, cy, size, fill, weight) {
    const g = el('g', {}, parent);
    const t = el('text', { x: cx, y: cy, 'text-anchor': 'middle', 'font-size': size, fill, 'font-family': 'Arial, Helvetica, sans-serif', 'font-weight': weight || 600 }, g);
    if (n.rot === 90 || n.rot === 270) t.setAttribute('transform', `rotate(-90 ${cx} ${cy})`);
    const lh = size * 1.25;
    linesOf(n.text).forEach((ln, i) => { const ts = el('tspan', { x: cx, dy: i === 0 ? -((linesOf(n.text).length - 1) * lh) / 2 + size * 0.35 : lh }, t); ts.textContent = ln; });
    return g;
  }

  function nodeEnd(node, tx, ty) {
    const cx = node.x + node.w / 2, cy = node.y + node.h / 2, dx = tx - cx, dy = ty - cy;
    if (dx === 0 && dy === 0) return { x: cx, y: cy };
    const s = Math.min(dx ? (node.w / 2) / Math.abs(dx) : Infinity, dy ? (node.h / 2) / Math.abs(dy) : Infinity);
    return { x: cx + dx * s, y: cy + dy * s };
  }
  function anchor(node, frac, toward) {
    if (frac && frac[0] !== null && frac[1] !== null) return { x: node.x + frac[0] * node.w, y: node.y + frac[1] * node.h };
    return nodeEnd(node, toward.x, toward.y);
  }
  function edgePoints(e, byId) {
    const src = byId[e.src], tgt = byId[e.tgt];
    const mids = e.pts.map((p) => ({ x: p.x, y: p.y }));
    let s0 = null, t0 = null;
    if (!src && mids.length) s0 = mids.shift();
    if (!tgt && mids.length) t0 = mids.pop();
    const cen = (n) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });
    if (src) s0 = anchor(src, e.exit, mids[0] || t0 || (tgt ? cen(tgt) : s0));
    if (tgt) t0 = anchor(tgt, e.entry, mids[mids.length - 1] || s0 || cen(src || tgt));
    if (!s0 || !t0) return [];
    if (mids.length) return [s0, ...mids, t0];
    if (Math.abs(s0.x - t0.x) < 2 || Math.abs(s0.y - t0.y) < 2) return [s0, t0];
    const sideExit = e.exit && (e.exit[0] === 0 || e.exit[0] === 1) && e.exit[1] !== 0 && e.exit[1] !== 1;
    if (sideExit) { const mx = (s0.x + t0.x) / 2; return [s0, { x: mx, y: s0.y }, { x: mx, y: t0.y }, t0]; }
    const my = (s0.y + t0.y) / 2;
    return [s0, { x: s0.x, y: my }, { x: t0.x, y: my }, t0];
  }
  const pathD = (pts) => 'M' + pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L');

  function build() {
    svg.innerHTML = '';
    const b = scene.bounds;
    svg.setAttribute('viewBox', `${b[0]} ${b[1]} ${(b[2] - b[0]) / zoomK} ${(b[3] - b[1]) / zoomK}`);
    const defs = el('defs', {}, svg);
    defs.innerHTML = '<pattern id="netGrid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#1b2a40" stroke-width="1"/></pattern><filter id="netSh" x="-10%" y="-10%" width="130%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-opacity=".16"/></filter><marker id="netArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#64748b"/></marker>';
    el('rect', { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1], fill: 'url(#netGrid)' }, svg);
    const layerEdges = el('g', {}, svg), layerNodes = el('g', {}, svg), layerLabels = el('g', {}, svg);
    const saved = getSaved();
    scene.nodes.forEach((n) => { if (saved[n.id]) { n.x = saved[n.id].x; n.y = saved[n.id].y; } });
    const byId = Object.fromEntries(scene.nodes.map((n) => [n.id, n]));
    packets = [];

    // kotak ruang dulu, lalu perangkat
    // Router (TP-LINK / Ruijie / TOTOLINK) digabung ke bawah kartu SSID terdekat
    const isRouterNode = (n) => n.text && !/SSID/i.test(n.text) && /ROUTER|RUIJIE|TP-LINK|TOTO/i.test(n.text) && (n.h <= 20 || n.isText);
    const isSsidNode = (n) => n.text && /SSID/i.test(n.text);
    const routers = scene.nodes.filter(isRouterNode);
    const absorbed = new Set(), under = new Map();
    for (const sN of scene.nodes.filter(isSsidNode)) {
      const sx = sN.x + sN.w / 2, sy = sN.y + sN.h / 2;
      let best = null, bd = Infinity;
      for (const r of routers) {
        if (absorbed.has(r.id)) continue;
        const d = Math.hypot(r.x + r.w / 2 - sx, r.y + r.h / 2 - sy);
        if (d < bd) { bd = d; best = r; }
      }
      if (best && bd < 160) { absorbed.add(best.id); under.set(sN.id, best); }
    }
    const sorted = scene.nodes.slice().sort((a, c) => c.w * c.h - a.w * a.h);
    for (const n of sorted) {
      if (n.w < 0.5 && n.h < 0.5) continue;
      if (absorbed.has(n.id)) continue; // ditampilkan di bawah kartu SSID
      const isFrame = n.group || (!n.text && n.w > 120 && n.h > 60);
      const g = el('g', { class: 'net-node', 'data-id': n.id }, layerNodes);
      n.el = g;
      if (!n.text && (/^#0{3,6}$/i.test(n.fill || '') || (n.w < 70 && n.h < 70))) continue; // ikon gambar draw.io tidak dibawa
      if (n.isText && /SSID/i.test(n.text || '')) { ssidCard(g, n.x + n.w / 2, n.y + n.h / 2, n.text, under.get(n.id)); bindNode(n, g); continue; }
      if (n.isText) { labelText(g, n, n.x + n.w / 2, n.y + n.h / 2, n.font || 11, '#94a3b8', 700); continue; }
      if (n.text && n.h <= 14 && !n.group && /SSID/i.test(n.text)) {
        ssidCard(g, n.x + n.w / 2, n.y + n.h / 2, n.text, under.get(n.id));
        bindNode(n, g);
        continue;
      }
      if (n.text && n.h <= 14 && !n.group) {
        const tu = n.text.toUpperCase();
        pill(g, n.x + n.w / 2, n.y + n.h / 2, n.text, 9, /SSID/.test(tu) ? '#94a3b8' : (/ROUTER|RUIJIE|TP-LINK|TOTO/.test(tu) ? '#0f766e' : '#cbd5e1'), 600);
        bindNode(n, g);
        continue;
      }
      const noFill = /PARKIR/i.test(n.text || '');
      const fill = noFill ? 'none' : (n.fill && n.fill !== 'none' ? n.fill : (isFrame ? 'none' : '#0f1b2d'));
      const stroke = isFrame ? '#2c3e5c' : (kindColor(n) || '#38506f');
      if (n.ellipse) el('ellipse', { cx: n.x + n.w / 2, cy: n.y + n.h / 2, rx: n.w / 2, ry: n.h / 2, fill: fill === 'none' ? '#0f1b2d' : fill, stroke, 'stroke-width': 1.3, filter: isFrame ? null : 'url(#netSh)' }, g);
      else el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: isFrame ? 0 : 6, fill, stroke, 'stroke-width': isFrame ? 1.2 : 1.6, 'stroke-dasharray': n.dashed ? '6 4' : null, filter: isFrame ? null : 'url(#netSh)' }, g);
      if (n.text) {
        const size = Math.max(9, Math.min(14, n.font || 11));
        if (isFrame && n.h > 150 && n.w < n.h) labelText(g, n, n.x + n.w / 2, n.y + n.h / 2, size, '#94a3b8', 600);
        else if (isFrame) labelText(g, n, n.x + n.w / 2, n.y + 14 + size * 0.5, size, '#94a3b8', 600);
        else labelText(g, n, n.x + n.w / 2, n.y + n.h / 2, size, '#e2e8f0', 600);
      }
      if (!isFrame) bindNode(n, g);
    }

    // kabel
    for (const e of scene.edges) {
      const pts = edgePoints(e, byId);
      if (pts.length < 2) continue;
      const eg = el('g', { 'data-edge': e.id }, layerEdges);
      const d = pathD(pts);
      const rate = rateOf(e.id), low = rate < LOW_MBPS;
      const dlCol = low ? '#f59e0b' : '#059669', ulCol = low ? '#fbbf24' : '#1d6fd9';
      const srcN = byId[e.src], tgtN = byId[e.tgt];
      const isWifi = /WIFI|WISP|SSID/i.test(e.label || '') || [srcN, tgtN].some((x) => x && /SSID/i.test(x.text || ''));
      const base = el('path', { d, fill: 'none', stroke: isWifi ? '#22d3ee' : '#94a3b8', 'stroke-width': 4, 'stroke-dasharray': isWifi ? '4 6' : '10 7', class: 'net-flow', 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: 0.55 }, eg);
      const dl = el('path', { d, fill: 'none', stroke: dlCol, 'stroke-width': 3, 'stroke-linecap': 'round', class: 'net-flow', opacity: 0.9 }, eg);
      const ul = el('path', { d, fill: 'none', stroke: ulCol, 'stroke-width': 1.6, 'stroke-dasharray': '3 12', class: 'net-flow rev', opacity: 0.75 }, eg);
      if (e.arrow !== false) {
        const a = pts[pts.length - 2], z = pts[pts.length - 1];
        el('path', { d: 'M0,-5 L10,0 L0,5 z', fill: '#64748b', transform: `translate(${z.x},${z.y}) rotate(${Math.atan2(z.y - a.y, z.x - a.x) * 180 / Math.PI})`, 'data-arrow': e.id }, eg);
      }
      const mi = Math.floor(pts.length / 2);
      const lm = pts.length % 2 === 0 ? { x: (pts[mi - 1].x + pts[mi].x) / 2, y: (pts[mi - 1].y + pts[mi].y) / 2 } : pts[mi];
      el('title', {}, eg).textContent = `${e.label || 'Jalur'}\nDownload ${fmtMbps(rate)} · Upload ${fmtMbps(rate * 0.2)}${low ? '\n(traffic rendah)' : ''}`;
      if (e.label) pill(layerLabels, lm.x, lm.y, e.label.replace(/ /g, ' '), 10, '#94a3b8', 700);
      const len = base.getTotalLength();
      const speed = low ? 0.25 : 0.6 + Math.min(1, rate / 30);
      const pk = [
        { c: el('circle', { r: 3.6, fill: dlCol, class: 'net-pk' }, eg), off: 0, dir: 1 },
        { c: el('circle', { r: 3.6, fill: dlCol, class: 'net-pk' }, eg), off: 0.5, dir: 1 },
        { c: el('circle', { r: 2.8, fill: ulCol, class: 'net-pk' }, eg), off: 0.25, dir: -1 },
        { c: el('circle', { r: 2.8, fill: ulCol, class: 'net-pk' }, eg), off: 0.75, dir: -1 },
      ];
      packets.push({ base, dl, ul, len, speed, pk, eg, e, byId });
    }
    if (selId) { const n = byId[selId]; if (n && n.el) n.el.classList.add('net-sel'); }
    legend();
  }

  function bindNode(n, g) {
    g.classList.add('net-drag');
    g.addEventListener('pointerdown', (ev) => onDown(ev, n, g));
    g.addEventListener('click', () => { if (n.moved) { n.moved = false; return; } select(n); });
    el('title', {}, g).textContent = (n.text || 'Perangkat') + '\nKlik untuk detail · drag untuk pindah';
  }

  function toSvg(ev) {
    const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY;
    return p.matrixTransform(svg.getScreenCTM().inverse());
  }
  function onDown(ev, n, g) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const p = toSvg(ev);
    drag = { n, g, sx: p.x, sy: p.y, ox: n.x, oy: n.y, moved: false, x0: ev.clientX, y0: ev.clientY };
    g.setPointerCapture(ev.pointerId);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  }
  function onMove(ev) {
    if (!drag) return;
    if (!drag.moved && Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 4) return;
    drag.moved = true;
    const p = toSvg(ev), n = drag.n;
    const oldX = n.x, oldY = n.y;
    n.x = drag.ox + (p.x - drag.sx); n.y = drag.oy + (p.y - drag.sy);
    scene.edges.forEach((e) => {
      if (e.src !== n.id && e.tgt !== n.id) return;
      e.pts = e.pts.map((q) => (q.x > oldX - 40 && q.x < oldX + n.w + 40 && q.y > oldY - 40 && q.y < oldY + n.h + 40 ? { x: q.x + (n.x - oldX), y: q.y + (n.y - oldY) } : q));
    });
    build();
  }
  function onUp() {
    window.removeEventListener('pointermove', onMove);
    if (drag && drag.moved) { drag.n.moved = true; saveNode(drag.n); }
    drag = null;
  }

  function select(n) {
    selId = n.id;
    svg.querySelectorAll('.net-sel').forEach((x) => x.classList.remove('net-sel'));
    if (n.el) n.el.classList.add('net-sel');
    if (selEl) selEl.textContent = (n.text || 'Perangkat').replace(/\n/g, ' · ');
  }

  function legend() {
    if (!legendEl) return;
    legendEl.innerHTML = '<span><i class="topo-line" style="border-color:#059669"></i> Download (internet → perangkat)</span><span><i class="topo-line" style="border-color:#1d6fd9"></i> Upload (perangkat → internet)</span><span><i class="topo-line" style="border-color:#f59e0b"></i> Traffic rendah (&lt; 1 Mbps)</span><span><i class="topo-line" style="border-color:#94a3b8;border-top-style:dashed"></i> WISP Mode</span>';
  }

  let last = 0;
  function frame(t) {
    const dt = Math.min(0.1, (t - last) / 1000); last = t;
    if (anim && built && svg && svg.isConnected && !svg.closest('[hidden]')) {
      for (const p of packets) for (const k of p.pk) {
        k.off = (k.off + dt * p.speed * 0.18 * k.dir + 1) % 1;
        const pos = p.base.getPointAtLength(k.off * p.len);
        k.c.setAttribute('cx', pos.x); k.c.setAttribute('cy', pos.y);
      }
    }
    requestAnimationFrame(frame);
  }

  return {
    init(svgId, legendId, selId2) {
      svg = document.getElementById(svgId);
      legendEl = document.getElementById(legendId);
      selEl = document.getElementById(selId2);
      scene = JSON.parse(JSON.stringify(window.NETWORK_SCENE));
      built = true;
      build();
      requestAnimationFrame((t) => { last = t; requestAnimationFrame(frame); });
    },
    zoom(k) { zoomK = Math.max(0.4, Math.min(3, zoomK * k)); build(); },
    fit() { zoomK = 1; build(); },
    resetPositions() { try { localStorage.removeItem(KEY); } catch (_) {} scene = JSON.parse(JSON.stringify(window.NETWORK_SCENE)); build(); },
    toggleAnim() { anim = !anim; return anim; },
    rebuild() { if (built) build(); },
  };
})();
