'use strict';
/* Happy Birthday scene - full-page starfield, cake, music, candle countdown. */

/* ---------------- helpers ---------------- */
const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';

function el(name, attrs, parent) {
  const n = document.createElementNS(SVGNS, name);
  attrs = attrs || {};
  for (const k of Object.keys(attrs)) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261208);
const rand = (a, b) => a + rng() * (b - a);

/* ---------------- persistent assets (local server -> assets/ -> Vercel static) ---------------- */
const AssetStore = (function () {
  let siteData = { photos: {}, voice: null, bgmCustomList: [], state: {} };
  let hasLocalApi = false;
  let initP = null;

  function checkLocalApi() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return Promise.resolve(false);
    return fetch('/api/ping', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { hasLocalApi = !!(j && j.localServer); return hasLocalApi; })
      .catch(function () { hasLocalApi = false; return false; });
  }

  function loadSiteData() {
    return fetch('assets/site-data.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && typeof j === 'object') {
          siteData = {
            photos: j.photos && typeof j.photos === 'object' ? j.photos : {},
            voice: typeof j.voice === 'string' ? j.voice : null,
            bgmCustomList: Array.isArray(j.bgmCustomList) ? j.bgmCustomList : [],
            state: j.state && typeof j.state === 'object' ? j.state : {}
          };
        }
        return siteData;
      })
      .catch(function () { return siteData; });
  }

  function ready() {
    if (!initP) {
      initP = Promise.all([checkLocalApi(), loadSiteData()]).then(function () { return siteData; });
    }
    return initP;
  }

  function postJson(url, payload) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function savePhoto(key, dataUrl) {
    return ready().then(function () {
      if (!hasLocalApi) {
        return idbSet(key, dataUrl).then(function () { return dataUrl; });
      }
      return postJson('/api/asset/photo', { key: key, dataUrl: dataUrl }).then(function (res) {
        const url = (res && res.url) || dataUrl;
        siteData.photos[key] = url;
        return idbDel(key).then(function () { return url; });
      }).catch(function () {
        return idbSet(key, dataUrl).then(function () { return dataUrl; });
      });
    });
  }

  function deletePhoto(key) {
    delete siteData.photos[key];
    return ready().then(function () {
      const p = idbDel(key);
      if (!hasLocalApi) return p;
      return fetch('/api/asset/photo?key=' + encodeURIComponent(key), { method: 'DELETE' })
        .catch(function () {})
        .then(function () { return p; });
    });
  }

  function saveVoice(file) {
    return ready().then(function () {
      if (!hasLocalApi) {
        return idbSet('voice', file).then(function () { return URL.createObjectURL(file); });
      }
      const q = '?filename=' + encodeURIComponent(file.name || 'voice.mp3');
      return fetch('/api/asset/voice' + q, {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (res) {
        const url = res && res.url;
        if (!url) throw new Error('Missing url');
        siteData.voice = url;
        return idbDel('voice').then(function () { return url; });
      }).catch(function () {
        return idbSet('voice', file).then(function () { return URL.createObjectURL(file); });
      });
    });
  }

  function deleteVoice() {
    siteData.voice = null;
    return ready().then(function () {
      const p = idbDel('voice');
      if (!hasLocalApi) return p;
      return fetch('/api/asset/voice', { method: 'DELETE' })
        .catch(function () {})
        .then(function () { return p; });
    });
  }

  function saveBgm(id, name, file) {
    return ready().then(function () {
      if (!hasLocalApi) return null;
      const q = '?id=' + encodeURIComponent(id) +
        '&name=' + encodeURIComponent(name) +
        '&filename=' + encodeURIComponent(file.name || 'song.mp3');
      return fetch('/api/asset/bgm' + q, {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (res) {
        if (!res || !res.entry) return null;
        siteData.bgmCustomList = siteData.bgmCustomList.filter(function (x) { return x && x.id !== id; });
        siteData.bgmCustomList.push(res.entry);
        return idbDel('bgmCustom:' + id).then(function () { return res.entry; });
      }).catch(function () { return null; });
    });
  }

  function deleteBgm(id) {
    siteData.bgmCustomList = siteData.bgmCustomList.filter(function (x) { return x && x.id !== id; });
    return ready().then(function () {
      if (!hasLocalApi) return;
      return fetch('/api/asset/bgm?id=' + encodeURIComponent(id), { method: 'DELETE' }).catch(function () {});
    });
  }

  function saveState(patch) {
    Object.keys(patch).forEach(function (k) {
      if (patch[k] === null || patch[k] === undefined) delete siteData.state[k];
      else siteData.state[k] = patch[k];
    });
    return ready().then(function () {
      if (!hasLocalApi) return;
      return postJson('/api/state', { patch: patch }).catch(function () {});
    });
  }

  function getPhotoUrl(key) { return siteData.photos[key] || null; }
  function getVoiceUrl() { return siteData.voice || null; }
  function getBgmList() { return siteData.bgmCustomList.slice(); }
  function getState(key) { return siteData.state ? siteData.state[key] : undefined; }
  function isLocal() { return hasLocalApi; }

  return {
    ready: ready,
    savePhoto: savePhoto,
    deletePhoto: deletePhoto,
    saveVoice: saveVoice,
    deleteVoice: deleteVoice,
    saveBgm: saveBgm,
    deleteBgm: deleteBgm,
    saveState: saveState,
    getPhotoUrl: getPhotoUrl,
    getVoiceUrl: getVoiceUrl,
    getBgmList: getBgmList,
    getState: getState,
    isLocal: isLocal
  };
})();

/* ---------------- shared shape paths ---------------- */
function starPath(R, r, points) {
  points = points || 5;
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? R : r;
    const a = -Math.PI / 2 + i * Math.PI / points;
    d += (i ? 'L ' : 'M ') + (rad * Math.cos(a)).toFixed(2) + ' ' + (rad * Math.sin(a)).toFixed(2) + ' ';
  }
  return d + 'Z';
}

function heart(parent, x, y, s, color, rot, cls) {
  const outer = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + (rot || 0) + ')' }, parent);
  const g = el('g', { 'class': cls || '' }, outer);
  el('circle', { cx: -s * 0.28, cy: -s * 0.18, r: s * 0.34, fill: color }, g);
  el('circle', { cx: s * 0.28, cy: -s * 0.18, r: s * 0.34, fill: color }, g);
  el('path', { d: 'M ' + (-s * 0.585) + ' ' + (-s * 0.05) + ' L ' + (s * 0.585) + ' ' + (-s * 0.05) + ' L 0 ' + (s * 0.62) + ' Z', fill: color }, g);
  return g;
}

/* ---------------- decorations layer ---------------- */
const CONFETTI_COLORS = ['#F2A0BE', '#8FB6EF', '#F6C955', '#8ED08B', '#F7B2A0'];

function star(parent, x, y, s, color, rot) {
  const outer = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + (rot || 0) + ')' }, parent);
  const g = el('g', { 'class': 'decor-el' }, outer);
  el('path', {
    d: starPath(s, s * 0.5), fill: color, stroke: color,
    'stroke-width': s * 0.28, 'stroke-linejoin': 'round'
  }, g);
}

function squiggle(parent, x, y, s, rot) {
  const outer = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + (rot || 0) + ') scale(' + s + ')' }, parent);
  const g = el('g', { 'class': 'decor-el' }, outer);
  el('path', { d: 'M -14 0 q 7 -13 14 0 q 7 13 14 0', fill: 'none', stroke: '#FFFFFF', 'stroke-width': 3.6, 'stroke-linecap': 'round' }, g);
}

function sparkleCluster(parent, x, y, s, rot) {
  const outer = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + (rot || 0) + ') scale(' + s + ')' }, parent);
  const g = el('g', { 'class': 'decor-el' }, outer);
  [[-50, 11], [0, 14], [50, 11]].forEach(function (p) {
    const a = p[0] * Math.PI / 180;
    el('line', {
      x1: 0, y1: 0,
      x2: p[1] * Math.sin(a), y2: -p[1] * Math.cos(a),
      stroke: '#FFFFFF', 'stroke-width': 3.4, 'stroke-linecap': 'round'
    }, g);
  });
}

function confettiBit(parent, x, y, color, rot) {
  const outer = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + (rot || 0) + ')' }, parent);
  const g = el('g', { 'class': 'decor-el' }, outer);
  el('rect', { x: -6, y: -2.4, width: 12, height: 4.8, rx: 2.4, fill: color }, g);
}

/* Full-page starfield + confetti: scattered in real screen coordinates
   so the whole viewport (not just the scene) is filled. */
function fitDecor() {
  const svg = $('decor');
  const w = Math.max(360, window.innerWidth || 800);
  const h = Math.max(520, window.innerHeight || 1000);
  svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  while (svg.firstChild) svg.removeChild(svg.firstChild);

  const dotCols = ['rgba(255,255,255,0.95)', '#FFF6D8', '#FFE3EF', '#DCEBFF'];
  const starCols = ['#F6C24E', '#F6A9C6', '#FFFFFF'];
  const heartCols = ['#F29FB9', '#E75C68', '#F6C24E'];
  const area = w * h;

  // tiny twinkling dots everywhere
  const dots = Math.round(area / 8000);
  for (let i = 0; i < dots; i++) {
    el('circle', {
      cx: rand(6, w - 6).toFixed(1), cy: rand(6, h - 6).toFixed(1),
      r: rand(1.1, 2.8).toFixed(2),
      fill: dotCols[Math.floor(rand(0, dotCols.length))],
      'class': 'decor-el'
    }, svg);
  }
  // bigger stars
  const bigStars = Math.max(6, Math.round(area / 60000));
  for (let i = 0; i < bigStars; i++) {
    star(svg, rand(40, w - 40), rand(40, h - 40), rand(10, 20), starCols[Math.floor(rand(0, starCols.length))], rand(-15, 15));
  }
  // hearts (abundant romantic floating hearts across the sky)
  const hearts = Math.max(10, Math.round(area / 42000));
  for (let i = 0; i < hearts; i++) {
    heart(svg, rand(40, w - 40), rand(40, h - 40), rand(11, 20), heartCols[Math.floor(rand(0, heartCols.length))], rand(-18, 18), 'decor-el');
  }
  // squiggles, sparkles and confetti sprinkles
  for (let i = 0; i < 4; i++) squiggle(svg, rand(60, w - 60), rand(60, h - 60), rand(0.8, 1.1), rand(-25, 25));
  for (let i = 0; i < 4; i++) sparkleCluster(svg, rand(60, w - 60), rand(40, h * 0.45), rand(0.8, 1.1), rand(-12, 12));
  const bits = Math.max(10, Math.round(area / 40000));
  for (let i = 0; i < bits; i++) {
    confettiBit(svg, rand(30, w - 30), rand(30, h - 30), CONFETTI_COLORS[Math.floor(rand(0, CONFETTI_COLORS.length))], rand(-40, 40));
  }
  // stagger twinkle timing
  const items = svg.querySelectorAll('.decor-el');
  items.forEach(function (g) {
    g.style.animationDuration = (2 + rand(0, 2.4)).toFixed(2) + 's';
    g.style.animationDelay = (-rand(0, 3)).toFixed(2) + 's';
  });
}

/* ---------------- scene: defs, balloons, cake ---------------- */
const CANDLE_COLORS = [
  ['#6FA8E8', '#EAF3FC'],
  ['#F191B7', '#FDF0F5'],
  ['#F2C44D', '#FDF6E3'],
  ['#7CC283', '#EEF8EF'],
  ['#A98BD6', '#F4EFFB']
];

function buildDefs(svg) {
  const defs = el('defs', {}, svg);
  const grad = el('radialGradient', { id: 'glowGrad' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFE08A', 'stop-opacity': 0.92 }, grad);
  el('stop', { offset: '45%', 'stop-color': '#FFC24D', 'stop-opacity': 0.48 }, grad);
  el('stop', { offset: '100%', 'stop-color': '#FFC24D', 'stop-opacity': 0 }, grad);

  const sg = el('linearGradient', { id: 'spongeGrad', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FCE49A' }, sg);
  el('stop', { offset: '22%', 'stop-color': '#F6D77E' }, sg);
  el('stop', { offset: '72%', 'stop-color': '#F2C963' }, sg);
  el('stop', { offset: '100%', 'stop-color': '#E4B147' }, sg);

  const cg = el('linearGradient', { id: 'creamGrad', x1: '0%', y1: '0%', x2: '100%', y2: '12%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFFFFF' }, cg);
  el('stop', { offset: '35%', 'stop-color': '#FFFAEB' }, cg);
  el('stop', { offset: '82%', 'stop-color': '#FAF0D6' }, cg);
  el('stop', { offset: '100%', 'stop-color': '#EFE0C1' }, cg);

  const pg = el('linearGradient', { id: 'plateGrad', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFFFFF' }, pg);
  el('stop', { offset: '55%', 'stop-color': '#FEFCF3' }, pg);
  el('stop', { offset: '100%', 'stop-color': '#EDE9D8' }, pg);

  const sc = el('linearGradient', { id: 'scrollGrad', x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FDF5E4' }, sc);
  el('stop', { offset: '50%', 'stop-color': '#FBF1DC' }, sc);
  el('stop', { offset: '100%', 'stop-color': '#F4E4C3' }, sc);

  const cs = el('linearGradient', { id: 'candleSheen', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.35 }, cs);
  el('stop', { offset: '32%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.08 }, cs);
  el('stop', { offset: '75%', 'stop-color': '#000000', 'stop-opacity': 0.04 }, cs);
  el('stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': 0.14 }, cs);

  CANDLE_COLORS.forEach(function (c, i) {
    const p = el('pattern', {
      id: 'stripe' + i, width: 14, height: 14,
      patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(38)'
    }, defs);
    el('rect', { x: 0, y: 0, width: 14, height: 14, fill: c[1] }, p);
    el('rect', { x: 0, y: 0, width: 7, height: 14, fill: c[0] }, p);
  });
}

function balloon(parent, cx, cy, r, color, stringSway) {
  const g = el('g', { 'class': 'balloon' }, parent);
  g.style.animationDuration = (3.4 + rand(0, 1.4)).toFixed(2) + 's';
  g.style.animationDelay = (-rand(0, 2)).toFixed(2) + 's';
  const dir = stringSway > 0 ? 1 : -1;
  // curly string
  el('path', {
    d: 'M ' + cx + ' ' + (cy + r + 6) +
       ' C ' + (cx - 26 * dir) + ' ' + (cy + r + 42) + ' ' + (cx + 30 * dir) + ' ' + (cy + r + 60) + ' ' + (cx + 4 * dir) + ' ' + (cy + r + 98) +
       ' C ' + (cx - 14 * dir) + ' ' + (cy + r + 122) + ' ' + (cx + 18 * dir) + ' ' + (cy + r + 128) + ' ' + (cx - 6 * dir) + ' ' + (cy + r + 150),
    stroke: '#FFFFFF', 'stroke-width': 3.4, fill: 'none', 'stroke-linecap': 'round', opacity: 0.92
  }, g);
  el('ellipse', { cx: cx, cy: cy, rx: r * 0.84, ry: r, fill: color }, g);
  // subtle bottom-right crescent shade + rim sheen for glossy 3D depth
  el('ellipse', { cx: cx + r * 0.08, cy: cy + r * 0.06, rx: r * 0.78, ry: r * 0.94, fill: 'none', stroke: 'rgba(255,255,255,0.28)', 'stroke-width': 2.5 }, g);
  el('path', {
    d: 'M ' + (cx - 8) + ' ' + (cy + r - 3) + ' L ' + (cx + 8) + ' ' + (cy + r - 3) + ' L ' + cx + ' ' + (cy + r + 10) + ' Z',
    fill: color
  }, g);
  el('ellipse', {
    cx: cx - r * 0.3, cy: cy - r * 0.42, rx: r * 0.2, ry: r * 0.32,
    fill: '#FFFFFF', opacity: 0.42,
    transform: 'rotate(-24 ' + (cx - r * 0.3) + ' ' + (cy - r * 0.42) + ')'
  }, g);
  el('circle', { cx: cx - r * 0.14, cy: cy - r * 0.64, r: r * 0.055, fill: '#FFFFFF', opacity: 0.55 }, g);
  el('circle', { cx: cx - r * 0.26, cy: cy - r * 0.05, r: 4.6, fill: '#4A3B2A' }, g);
  el('circle', { cx: cx - r * 0.28, cy: cy - r * 0.08, r: 1.5, fill: '#FFFFFF' }, g);
  el('circle', { cx: cx + r * 0.26, cy: cy - r * 0.05, r: 4.6, fill: '#4A3B2A' }, g);
  el('circle', { cx: cx + r * 0.24, cy: cy - r * 0.08, r: 1.5, fill: '#FFFFFF' }, g);
  el('path', {
    d: 'M ' + (cx - r * 0.18) + ' ' + (cy + r * 0.16) + ' Q ' + cx + ' ' + (cy + r * 0.35) + ' ' + (cx + r * 0.18) + ' ' + (cy + r * 0.16),
    stroke: '#4A3B2A', 'stroke-width': 3.4, fill: 'none', 'stroke-linecap': 'round'
  }, g);
  return g;
}

function rr(x, y, w, h, r) {
  return 'M ' + (x + r) + ' ' + y +
         ' H ' + (x + w - r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + (x + w) + ' ' + (y + r) +
         ' V ' + (y + h - r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + (x + w - r) + ' ' + (y + h) +
         ' H ' + (x + r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + x + ' ' + (y + h - r) +
         ' V ' + (y + r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + (x + r) + ' ' + y + ' Z';
}

function strawberry(parent, cx, cy, s, rot) {
  const g = el('g', { transform: 'translate(' + cx + ' ' + cy + ') rotate(' + rot + ') scale(' + s + ')' }, parent);
  el('path', {
    d: 'M 0 -10 C 8 -8 11 0 9 6 C 7 11 3 13 0 13 C -3 13 -7 11 -9 6 C -11 0 -8 -8 0 -10 Z',
    fill: '#E8433E'
  }, g);
  el('path', { d: 'M -5 -4 C -7 -1 -7 3 -5 6', stroke: '#FFFFFF', 'stroke-width': 1.6, fill: 'none', opacity: 0.35, 'stroke-linecap': 'round' }, g);
  // seeds
  [[-5, -2, -20], [3, -3, 15], [0, 3, 0], [6, 3, 20], [-3, 7, -15], [4, 8, 10]].forEach(function (p) {
    el('ellipse', {
      cx: p[0], cy: p[1], rx: 1, ry: 1.5, fill: '#C22F2C',
      transform: 'rotate(' + p[2] + ' ' + p[0] + ' ' + p[1] + ')'
    }, g);
  });
  // calyx
  el('line', { x1: 0, y1: -11, x2: 0, y2: -14.5, stroke: '#4E9445', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, g);
  el('ellipse', { cx: -3.6, cy: -10, rx: 4, ry: 2, fill: '#5CA84F', transform: 'rotate(-32 -3.6 -10)' }, g);
  el('ellipse', { cx: 3.6, cy: -10, rx: 4, ry: 2, fill: '#5CA84F', transform: 'rotate(32 3.6 -10)' }, g);
  el('ellipse', { cx: 0, cy: -11, rx: 4.2, ry: 2, fill: '#6DBB54' }, g);
  // face
  el('path', { d: 'M -5 0.2 Q -4 -2.2 -3 0.2', stroke: '#5B3A29', 'stroke-width': 1.7, fill: 'none', 'stroke-linecap': 'round' }, g);
  el('path', { d: 'M 3 0.2 Q 4 -2.2 5 0.2', stroke: '#5B3A29', 'stroke-width': 1.7, fill: 'none', 'stroke-linecap': 'round' }, g);
  el('path', { d: 'M -1.8 2.6 Q 0 4.6 1.8 2.6', stroke: '#5B3A29', 'stroke-width': 1.6, fill: 'none', 'stroke-linecap': 'round' }, g);
  el('circle', { cx: -6.5, cy: 2.8, r: 1.8, fill: '#F8A8A6', opacity: 0.75 }, g);
  el('circle', { cx: 6.5, cy: 2.8, r: 1.8, fill: '#F8A8A6', opacity: 0.75 }, g);
  return g;
}

function flame(parent, x, y, seed, s) {
  const sc = s && s !== 1 ? ' scale(' + s + ')' : '';
  const g = el('g', { 'class': 'flame-g', transform: 'translate(' + x + ' ' + y + ')' + sc }, parent);
  const pop = el('g', { 'class': 'flame-pop' }, g);
  el('circle', { 'class': 'glow', cx: 0, cy: -9, r: 17, fill: 'url(#glowGrad)' }, pop);
  const f = el('g', { 'class': 'flame' }, pop);
  el('path', { d: 'M 0 0 C -7 -6 -8 -14 0 -22 C 8 -14 7 -6 0 0 Z', fill: '#F2A23B' }, f);
  el('path', { d: 'M 0 -2 C -4 -6 -4.5 -11 0 -16 C 4.5 -11 4 -6 0 -2 Z', fill: '#FBE38A' }, f);
  el('ellipse', { cx: 0, cy: -7, rx: 2.4, ry: 4, fill: '#FFF9E8', opacity: 0.9 }, f);
  el('circle', { 'class': 'smoke s1', cx: 0, cy: -14, r: 4, fill: '#B9C2CC' }, pop);
  el('circle', { 'class': 'smoke s2', cx: 3, cy: -22, r: 5.5, fill: '#A8B2BD' }, pop);
  f.style.animationDuration = (0.26 + seed * 0.05).toFixed(2) + 's';
  f.style.animationDelay = (-seed * 0.13).toFixed(2) + 's';
  return g;
}

const candleGroups = [];
let cakeEl = null, letterScrollEl = null;

function candle(parent, x, baseY, idx) {
  const c = CANDLE_COLORS[idx];
  const g = el('g', { 'class': 'candle unlit', 'data-i': idx }, parent);
  el('rect', {
    x: x - 11, y: baseY - 114, width: 22, height: 114, rx: 8,
    fill: 'url(#stripe' + idx + ')', stroke: c[0], 'stroke-width': 1
  }, g);
  // cylindrical shading overlay + subtle melted wax bead
  el('rect', { x: x - 11, y: baseY - 114, width: 22, height: 114, rx: 8, fill: 'url(#candleSheen)' }, g);
  el('ellipse', { cx: x, cy: baseY - 112, rx: 9.5, ry: 3.5, fill: 'rgba(255,255,255,0.45)' }, g);
  el('path', {
    d: 'M ' + (x - 6) + ' ' + (baseY - 113) + ' Q ' + (x - 7) + ' ' + (baseY - 102) + ' ' + (x - 4) + ' ' + (baseY - 100) + ' Q ' + (x - 1) + ' ' + (baseY - 103) + ' ' + (x - 2) + ' ' + (baseY - 113),
    fill: c[1], opacity: 0.9
  }, g);
  el('line', {
    x1: x, y1: baseY - 114, x2: x, y2: baseY - 123,
    stroke: '#5B4632', 'stroke-width': 2.6, 'stroke-linecap': 'round'
  }, g);
  flame(g, x, baseY - 123, idx, 1.28);
  const hit = el('rect', { x: x - 22, y: baseY - 152, width: 44, height: 160, fill: '#FFFFFF', 'fill-opacity': 0 }, g);
  hit.style.pointerEvents = 'all';
  g.addEventListener('click', function () { onCandleClick(idx); });
  candleGroups[idx] = g;
  return g;
}

/* --- reusable cake parts (also used for the sliceable party snapshot) --- */
let cakeSprinkleLayout = null;
function getSprinkles() {
  if (cakeSprinkleLayout) return cakeSprinkleLayout;
  cakeSprinkleLayout = [];
  for (let i = 0; i < 16; i++) {
    cakeSprinkleLayout.push({
      x: rand(240, 570), y: rand(478, 538), rot: rand(-40, 40),
      col: CONFETTI_COLORS[Math.floor(rand(0, CONFETTI_COLORS.length))],
      round: i % 3 === 0
    });
  }
  return cakeSprinkleLayout;
}

function drawSprinkles(parent) {
  getSprinkles().forEach(function (p) {
    if (p.round) {
      el('circle', { cx: p.x, cy: p.y, r: 2.6, fill: p.col }, parent);
    } else {
      el('rect', { x: p.x - 5, y: p.y - 2, width: 10, height: 4, rx: 2, fill: p.col, transform: 'rotate(' + p.rot + ' ' + p.x + ' ' + p.y + ')' }, parent);
    }
  });
}

function drawPlate(parent, pal) {
  const plateFill = (pal && pal.plate) || 'url(#plateGrad)';
  el('ellipse', { cx: 400, cy: 814, rx: 268, ry: 38, fill: 'rgba(31,54,96,0.14)' }, parent);
  el('ellipse', { cx: 400, cy: 800, rx: 258, ry: 50, fill: plateFill, stroke: '#AFC9EC', 'stroke-width': 3 }, parent);
  el('ellipse', { cx: 400, cy: 797, rx: 214, ry: 36, fill: 'none', stroke: '#9FBEE8', 'stroke-width': 3 }, parent);
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * (0.14 + 0.72 * i / 8);
    heart(parent, 400 + 236 * Math.cos(a), 798 + 44 * Math.sin(a), 9, '#7FA6E6', 0, '');
  }
}

function drawCakeBase(bottom, pal) {
  const CREAM_SH = '#EAD8B6', SPONGE_DK = '#E3B249';
  const spongeFill = (pal && pal.sponge) || 'url(#spongeGrad)';
  const creamFill = (pal && pal.cream) || 'url(#creamGrad)';
  // soft shadow under cake
  el('ellipse', { cx: 400, cy: 794, rx: 232, ry: 24, fill: 'rgba(31,54,96,0.12)' }, bottom);
  // bottom sponge
  el('path', { d: rr(172, 688, 456, 108, 28), fill: spongeFill, stroke: SPONGE_DK, 'stroke-width': 3 }, bottom);
  // cream band
  el('path', { d: rr(186, 618, 428, 82, 26), fill: creamFill }, bottom);
  // scalloped cream drip over bottom sponge
  for (let i = 0; i < 7; i++) {
    el('ellipse', { cx: 232 + i * 45, cy: 694, rx: 24, ry: 15, fill: creamFill }, bottom);
  }
  // strawberry slices in the band -> lower border of the letter scroll
  [255, 314, 373, 432, 491, 550].forEach(function (x) {
    el('ellipse', { cx: x, cy: 690, rx: 27, ry: 20, fill: '#E8504B' }, bottom);
    el('ellipse', { cx: x, cy: 688, rx: 17, ry: 11, fill: '#F48B86' }, bottom);
    el('circle', { cx: x - 9, cy: 684, r: 1.6, fill: '#C93A36' }, bottom);
    el('circle', { cx: x + 8, cy: 686, r: 1.6, fill: '#C93A36' }, bottom);
    el('circle', { cx: x + 1, cy: 694, r: 1.6, fill: '#C93A36' }, bottom);
  });
  // upper sponge
  el('path', { d: rr(204, 545, 392, 80, 24), fill: spongeFill, stroke: SPONGE_DK, 'stroke-width': 3 }, bottom);
  // scalloped cream drip over upper sponge
  for (let i = 0; i < 6; i++) {
    el('ellipse', { cx: 258 + i * 56, cy: 550, rx: 23, ry: 14, fill: creamFill }, bottom);
  }
  // soft shadows between layers
  el('path', { d: 'M 220 545 Q 400 558 580 545', stroke: CREAM_SH, 'stroke-width': 3, fill: 'none' }, bottom);
  el('path', { d: 'M 204 618 Q 400 630 596 618', stroke: CREAM_SH, 'stroke-width': 3, fill: 'none' }, bottom);
  el('path', { d: 'M 190 688 Q 400 700 610 688', stroke: CREAM_SH, 'stroke-width': 3, fill: 'none' }, bottom);
}

function drawDome(top, pal) {
  const creamFill = (pal && pal.cream) || 'url(#creamGrad)';
  // cream dome: base + bumps with 3D cream gradient
  el('path', { d: rr(216, 470, 368, 82, 30), fill: creamFill }, top);
  [[272, 472, 24], [342, 460, 27], [412, 456, 28], [482, 460, 27], [548, 472, 24]].forEach(function (b) {
    el('ellipse', { cx: b[0], cy: b[1], rx: b[2], ry: b[2] * 0.82, fill: creamFill }, top);
  });
  // dome scallops hanging over upper sponge
  [248, 306, 364, 422, 480, 538].forEach(function (x) {
    el('ellipse', { cx: x, cy: 548, rx: 24, ry: 16, fill: creamFill }, top);
  });
}

function drawStrawberries(parent) {
  // back row first, then front
  strawberry(parent, 298, 470, 1.95, -10);
  strawberry(parent, 462, 470, 1.95, 10);
  strawberry(parent, 243, 514, 2.2, -8);
  strawberry(parent, 338, 528, 2.3, 3);
  strawberry(parent, 438, 528, 2.3, -3);
  strawberry(parent, 525, 512, 2.15, 8);
}

const SAMPLE_LETTER = [
  'happiest birthday babyyy!!',
  'can\'t believe you are itneee',
  'big boy now. i loveeeeeee youu',
  'sooo much and i\'m so proud',
  'of you. next birthday,',
  'i\'ll do much more cheeezein',
  'cuz we\'ll be physically',
  'saath mein :)'
];
const LETTER_KEY = 'letterLines';
let letterLineEls = [], letterNoteEl = null;
function getLetterLines() {
  try {
    const raw = localStorage.getItem(LETTER_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        const out = [];
        for (let i = 0; i < 8; i++) out.push(String(arr[i] || '').trim());
        return out;
      }
    }
  } catch (e) {}
  return SAMPLE_LETTER.slice();
}
function applyLetterLines() {
  let custom = false;
  try { custom = !!localStorage.getItem(LETTER_KEY); } catch (e) {}
  const lines = getLetterLines();
  letterLineEls.forEach(function (t, i) {
    const v = lines[i] || '';
    t.textContent = v;
    t.style.opacity = v ? '' : '0';
  });
  if (letterNoteEl) letterNoteEl.textContent = custom ? '( sealed with extra love )' : '( sealed with all my love )';
}

function buildCake(scene) {
  const wrap = el('g', { 'class': 'cake' }, scene);
  cakeEl = wrap;
  const bottom = el('g', { 'class': 'cake-bottom' }, wrap);
  const top = el('g', { 'class': 'cake-top' }, wrap);
  const CREAM = '#FFFAEB';

  drawPlate(bottom);
  drawCakeBase(bottom);

  /* ----- top half: cream dome, smiling strawberries (scroll's upper border), candles ----- */
  drawDome(top);

  // the letter scroll: unrolls from under the dome edge, between the strawberry rows
  const scroll = el('g', { 'class': 'letter-scroll' }, top);
  el('path', { d: rr(150, 520, 500, 423, 12), fill: 'url(#scrollGrad)', stroke: '#E5CE9E', 'stroke-width': 2.5 }, scroll);
  // stitched stationery border + curled scroll rods
  el('path', { d: rr(164, 536, 472, 391, 8), fill: 'none', stroke: 'rgba(196,168,110,0.34)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }, scroll);
  el('rect', { x: 144, y: 516, width: 512, height: 14, rx: 7, fill: '#E8D2A4', stroke: '#D2B47D', 'stroke-width': 1.5 }, scroll);
  el('rect', { x: 144, y: 932, width: 512, height: 14, rx: 7, fill: '#E8D2A4', stroke: '#D2B47D', 'stroke-width': 1.5 }, scroll);
  el('circle', { cx: 146, cy: 523, r: 7, fill: '#F3C75E' }, scroll);
  el('circle', { cx: 654, cy: 523, r: 7, fill: '#F3C75E' }, scroll);
  el('circle', { cx: 146, cy: 939, r: 7, fill: '#F3C75E' }, scroll);
  el('circle', { cx: 654, cy: 939, r: 7, fill: '#F3C75E' }, scroll);
  [640, 720, 800, 860].forEach(function (gy) {
    el('line', { x1: 192, y1: gy, x2: 608, y2: gy, stroke: 'rgba(196,168,110,0.14)', 'stroke-width': 2 }, scroll);
  });
  letterLineEls = [];
  getLetterLines().forEach(function (line, i) {
    const t = el('text', {
      x: 400, y: 588 + i * 42, 'text-anchor': 'middle',
      'font-family': "'Patrick Hand','Segoe Print',cursive",
      'font-size': 26, fill: '#5B4632', 'class': 'letter-line'
    }, scroll);
    t.textContent = line;
    t.style.setProperty('--d', (0.1 + i * 0.13).toFixed(2) + 's');
    letterLineEls.push(t);
  });
  const note = el('text', {
    x: 400, y: 588 + 8 * 42, 'text-anchor': 'middle',
    'font-family': "'Patrick Hand','Segoe Print',cursive",
    'font-size': 17, fill: '#B49B72', 'class': 'letter-line'
  }, scroll);
  note.textContent = '( sample text \u2014 your words will go here )';
  note.style.setProperty('--d', (0.1 + 8 * 0.13).toFixed(2) + 's');
  letterNoteEl = note;
  // crimson wax heart seal at bottom of the love letter scroll
  const seal = el('g', { 'class': 'letter-line', transform: 'translate(585 882)' }, scroll);
  seal.style.setProperty('--d', '1.25s');
  el('circle', { cx: 0, cy: 2, r: 22, fill: 'rgba(140,34,36,0.18)' }, seal);
  el('circle', { cx: 0, cy: 0, r: 21, fill: '#D94346', stroke: '#B62D32', 'stroke-width': 2 }, seal);
  el('circle', { cx: 0, cy: 0, r: 16, fill: 'none', stroke: 'rgba(255,224,220,0.45)', 'stroke-width': 1.5 }, seal);
  heart(seal, 0, 1, 13, '#FFF6E8', 0, '');
  applyLetterLines();
  letterScrollEl = scroll;

  // sprinkles on dome
  drawSprinkles(top);

  // cream mounds under candle bases
  [250, 325, 400, 475, 550].forEach(function (x) {
    el('ellipse', { cx: x, cy: 480, rx: 24, ry: 12, fill: CREAM }, top);
  });

  // candles
  [250, 325, 400, 475, 550].forEach(function (x, i) { candle(top, x, 478, i); });

  // strawberries (back row first, then front) -> upper border of the letter scroll
  drawStrawberries(top);
  return wrap;
}

function drawCornerBunting(svg, side) {
  const g = el('g', { 'class': 'bunting-sway', opacity: 0.9 }, svg);
  const cols = ['#F2A0BE', '#F6C955', '#8FB6EF', '#8ED08B', '#F7B2A0'];
  const pts = side < 0
    ? [[-12, 82], [68, 126], [156, 118], [238, 68]]
    : [[812, 82], [732, 126], [644, 118], [562, 68]];
  const d = 'M ' + pts[0][0] + ' ' + pts[0][1] + ' Q ' + pts[1][0] + ' ' + (pts[1][1] + 22) + ' ' + pts[3][0] + ' ' + pts[3][1];
  el('path', { d: d, fill: 'none', stroke: 'rgba(255,255,255,0.75)', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, g);
  for (let i = 0; i < 4; i++) {
    const t = 0.16 + i * 0.22;
    const x = (1 - t) * (1 - t) * pts[0][0] + 2 * (1 - t) * t * pts[1][0] + t * t * pts[3][0];
    const y = (1 - t) * (1 - t) * pts[0][1] + 2 * (1 - t) * t * (pts[1][1] + 22) + t * t * pts[3][1];
    const ang = side < 0 ? (-10 + i * 7) : (10 - i * 7);
    el('path', {
      d: 'M -13 0 L 13 0 L 0 26 Z',
      fill: cols[(i + (side > 0 ? 2 : 0)) % cols.length],
      stroke: 'rgba(255,255,255,0.65)', 'stroke-width': 1.5, 'stroke-linejoin': 'round',
      transform: 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + ang + ')'
    }, g);
  }
}

function buildScene() {
  const svg = $('scene');
  buildDefs(svg);
  drawCornerBunting(svg, -1);
  drawCornerBunting(svg, 1);
  balloon(svg, 152, 262, 76, '#F7CE4F', -1);
  balloon(svg, 652, 248, 82, '#F291B6', 1);
  // bigger cake: scaled around its centre
  const cakeWrap = el('g', { transform: 'translate(400 655) scale(1.2) translate(-400 -655)' }, svg);
  buildCake(cakeWrap);
}

/* ---------------- audio engine (real SFX samples + synthesized music & fallbacks) ---------------- */
const AE = (function () {
  let ctx = null, master = null, musicBus = null, sfxBus = null, noiseBuf = null;
  let loopTimer = null, playing = false, muted = false, trackKey = null;
  const sfxBufs = {};
  let sfxPreloaded = false;
  const SFX_URLS = {
    applause:  'assets/sfx/applause.mp3',
    claps:     'assets/sfx/claps.ogg',
    cheer:     'assets/sfx/cheer.ogg',
    celebrate: 'assets/sfx/celebrate.ogg',
    pop:       'assets/sfx/pop.ogg',
    boing:     'assets/sfx/boing.ogg',
    drumroll:  'assets/sfx/drumroll.ogg',
    cymbal:    'assets/sfx/cymbal.ogg',
    fanfare:   'assets/sfx/fanfare.ogg',
    chimes:    'assets/sfx/chimes.ogg',
    ding:      'assets/sfx/ding.ogg',
    bark:      'assets/sfx/bark.ogg',
    meow:      'assets/sfx/meow.wav',
    horn:      'assets/sfx/horn.ogg',
    whoosh:    'assets/sfx/whoosh.ogg'
  };

  function preloadSfx() {
    if (sfxPreloaded || !ctx || typeof fetch !== 'function') return;
    sfxPreloaded = true;
    Object.keys(SFX_URLS).forEach(function (name) {
      fetch(SFX_URLS[name]).then(function (r) {
        if (!r.ok) return null;
        return r.arrayBuffer();
      }).then(function (ab) {
        if (!ab || !ctx) return;
        ctx.decodeAudioData(ab).then(function (buf) {
          sfxBufs[name] = buf;
        }).catch(function () {});
      }).catch(function () {});
    });
  }

  function playSfx(name, opts) {
    if (!ctx || !sfxBus) return false;
    const buf = sfxBufs[name];
    if (!buf) return false;
    opts = opts || {};
    const delay = opts.delay || 0;
    const t = ctx.currentTime + 0.01 + delay;
    const offset = Math.max(0, Math.min(buf.duration - 0.05, opts.offset || 0));
    const maxAvail = Math.max(0.05, buf.duration - offset);
    const dur = opts.dur ? Math.min(opts.dur, maxAvail) : maxAvail;
    const vol = opts.vol != null ? opts.vol : 0.7;
    const fadeIn = Math.min(opts.fadeIn != null ? opts.fadeIn : 0.015, dur * 0.3);
    const fadeOut = Math.min(opts.fadeOut != null ? opts.fadeOut : Math.min(0.4, dur * 0.35), dur * 0.65);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (opts.rate) src.playbackRate.value = opts.rate;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + fadeIn);
    if (dur > fadeIn + fadeOut) {
      g.gain.setValueAtTime(vol, t + dur - fadeOut);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(g); g.connect(sfxBus);
    src.start(t, offset, dur + 0.03);
    return true;
  }

  function init() {
    if (ctx) { preloadSfx(); return true; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.9;
      master.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.connect(master);
      const delay = ctx.createDelay(1);
      delay.delayTime.value = 0.27;
      const fb = ctx.createGain(); fb.gain.value = 0.3;
      const wet = ctx.createGain(); wet.gain.value = 0.16;
      musicBus.connect(delay); delay.connect(fb); fb.connect(delay);
      delay.connect(wet); wet.connect(master);
      sfxBus = ctx.createGain();
      sfxBus.connect(master);
      const len = ctx.sampleRate * 2;
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      preloadSfx();
      return true;
    } catch (e) {
      return false;
    }
  }

  function resume() { if (ctx && ctx.state === 'suspended') ctx.resume(); }

  function pluck(f, t, dur, vol, bus, voice) {
    const decay = Math.max(dur, 1.0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    g.connect(bus || musicBus);
    const parts = VOICES[voice || 'bell'];
    parts.forEach(function (p) {
      const o = ctx.createOscillator();
      o.type = p[1]; o.frequency.value = f * p[0];
      const og = ctx.createGain(); og.gain.value = p[2];
      o.connect(og); og.connect(g);
      o.start(t); o.stop(t + decay + 0.1);
    });
  }

  /* instrument flavours for the different tunes (multiplier, wave, gain) */
  const VOICES = {
    bell:  [[1, 'sine', 1], [2, 'sine', 0.32], [3.01, 'triangle', 0.08]],
    box:   [[1, 'sine', 1], [4, 'sine', 0.14], [6.02, 'sine', 0.05]],
    soft:  [[1, 'triangle', 1], [2, 'sine', 0.25]],
    brass: [[1, 'sawtooth', 0.42], [2, 'triangle', 0.2], [3, 'sine', 0.08]]
  };

  /* ----- every note the site can sing ----- */
  const NF = {
    C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.0, A3: 220.0, Bb3: 233.08, B3: 246.94,
    C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, Bb4: 466.16, B4: 493.88,
    C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, Bb5: 932.33, B5: 987.77,
    C6: 1046.5, D6: 1174.66, E6: 1318.5, G6: 1567.98, B6: 1975.53
  };
  const N = NF;

  /* Happy Birthday melody in C major, [beat, note, beats] — the cake page */
  const BEAT = 0.68, TOTAL_BEATS = 32;
  const BIRTHDAY = {
    name: 'Happy Birthday', beat: BEAT, total: TOTAL_BEATS, gain: 0.9, voice: 'bell',
    mel: [
      [0, 'C4', 0.75], [0.75, 'C4', 0.25], [1, 'D4', 1], [2, 'C4', 1], [3, 'F4', 1], [4, 'E4', 2],
      [6.5, 'C4', 0.75], [7.25, 'C4', 0.25], [8, 'D4', 1], [9, 'C4', 1], [10, 'G4', 1], [11, 'F4', 2],
      [13.5, 'C4', 0.75], [14.25, 'C4', 0.25], [15, 'C5', 1], [16, 'A4', 1], [17, 'F4', 1], [18, 'E4', 1], [19, 'D4', 2],
      [21.5, 'Bb4', 0.75], [22.25, 'Bb4', 0.25], [23, 'A4', 1], [24, 'F4', 1], [25, 'G4', 1], [26, 'F4', 2.5]
    ],
    bass: [
      [0, 'C3'], [3, 'F3'], [4, 'C3'],
      [6.5, 'C3'], [10, 'G3'], [11, 'F3'],
      [13.5, 'C3'], [17, 'F3'], [19, 'G3'],
      [21.5, 'F3'], [23, 'F3'], [25, 'G3'], [26, 'C3']
    ]
  };

  /* Starlight Drive — sleepy music box arpeggios for the night road */
  const STARLIGHT = (function () {
    const CH = [['A3', 'C4', 'E4', 'A4'], ['F3', 'A3', 'C4', 'F4'], ['C4', 'E4', 'G4', 'C5'], ['G3', 'B3', 'D4', 'G4']];
    const SEQ = [0, 1, 2, 3, 2, 1, 2, 3, 1, 2, 3, 2];
    const mel = [], bass = [];
    CH.forEach(function (c, ci) {
      const b0 = ci * 8;
      bass.push([b0, c[0], 4.2], [b0 + 4, c[2], 3.4]);
      [0, 0.75, 1.5, 2.25, 3, 3.75, 4.5, 5.25, 6, 6.75, 7, 7.5].forEach(function (t, ti) {
        mel.push([b0 + t, c[SEQ[ti]], 0.9]);
      });
    });
    return { name: 'Starlight Drive', beat: 0.44, total: 32, gain: 0.6, voice: 'box', mel: mel, bass: bass };
  })();

  /* Bakery Waltz — a cosy 3/4 for the midnight cookie date */
  const BAKERY = {
    name: 'Bakery Waltz', beat: 0.5, total: 24, gain: 0.78, voice: 'soft',
    mel: [
      [0, 'F4', 0.9], [1, 'G4', 0.9], [2, 'A4', 2],
      [3, 'Bb4', 0.9], [4, 'A4', 0.9], [5, 'G4', 2],
      [6, 'E4', 0.9], [7, 'F4', 0.9], [8, 'G4', 2],
      [9, 'A4', 0.9], [10, 'G4', 0.9], [11, 'F4', 2],
      [12, 'D4', 0.9], [13, 'F4', 0.9], [14, 'A4', 2],
      [15, 'C5', 0.9], [16, 'Bb4', 0.9], [17, 'A4', 2],
      [18, 'G4', 0.9], [19, 'E4', 0.9], [20, 'G4', 2],
      [21, 'F4', 2.9]
    ],
    bass: [
      [0, 'F3'], [1, 'A3'], [2, 'C4'], [3, 'Bb3'], [4, 'D4'], [5, 'F4'],
      [6, 'C4'], [7, 'E4'], [8, 'G4'], [9, 'F3'], [10, 'A3'], [11, 'C4'],
      [12, 'D3'], [13, 'F3'], [14, 'A3'], [15, 'Bb3'], [16, 'D4'], [17, 'F4'],
      [18, 'C4'], [19, 'E4'], [20, 'G4'], [21, 'F3'], [22, 'C4'], [23, 'F3']
    ]
  };

  /* Award Gala — a tiny golden processional, kept soft so the crowd can shine */
  const GALA = {
    name: 'Award Gala', beat: 0.5, total: 16, gain: 0.5, voice: 'brass',
    mel: [
      [0, 'C4', 0.45], [1, 'C4', 0.45], [2, 'C4', 0.45], [3, 'E4', 0.95],
      [4, 'G4', 1.9], [6, 'A4', 0.45], [7, 'G4', 0.45], [8, 'E4', 0.95],
      [9, 'C4', 0.45], [10, 'D4', 0.45], [11, 'E4', 0.45], [12, 'D4', 0.95],
      [13, 'B3', 0.45], [14, 'C4', 1.9]
    ],
    bass: [
      [0, 'C3'], [2, 'G3'], [4, 'C4'], [6, 'F3'], [8, 'C4'],
      [10, 'A3'], [12, 'G3'], [13, 'G3'], [14, 'C3']
    ]
  };

  /* Internet Boogie — playful pizzicato for a very important search */
  const INTERNET = (function () {
    const SEQ = ['C4', 'D4', 'E4', 'G4', 'E4', 'D4', 'C4', 'E4', 'D4', 'E4', 'G4', 'A5', 'G4', 'E4', 'D4', 'C4'];
    const mel = SEQ.map(function (n, i) { return [i * 0.5, n, 0.22]; });
    mel.push([8, 'C5', 0.5], [9, 'A4', 0.5], [10, 'G4', 0.5], [11, 'E4', 0.5], [12, 'G4', 0.7], [14, 'C4', 0.7]);
    const bass = [[0, 'C3'], [2, 'G3'], [4, 'A3'], [6, 'G3'], [8, 'F3'], [10, 'G3'], [12, 'C3'], [14, 'G3']];
    return { name: 'Internet Boogie', beat: 0.34, total: 16, gain: 0.55, voice: 'box', mel: mel, bass: bass };
  })();

  /* You Are My Yellow — warm and sunny, like Komal's poster */
  const YELLOW_SONG = {
    name: 'You Are My Yellow', beat: 0.5, total: 16, gain: 0.72, voice: 'box',
    mel: [
      [0, 'E4', 0.9], [1, 'G4', 0.9], [2, 'C5', 1.9],
      [4, 'B4', 0.9], [5, 'A4', 0.9], [6, 'G4', 1.9],
      [8, 'A4', 0.9], [9, 'F4', 0.9], [10, 'A4', 1.9],
      [12, 'G4', 0.9], [13, 'E4', 0.9], [14, 'C4', 1.9]
    ],
    bass: [
      [0, 'C3'], [2, 'G3'], [4, 'A3'], [6, 'E3'], [8, 'F3'], [10, 'C4'], [12, 'G3'], [14, 'C3']
    ]
  };

  const TRACKS = { birthday: BIRTHDAY, starlight: STARLIGHT, bakery: BAKERY, gala: GALA, internet: INTERNET, yellow: YELLOW_SONG };
  const TRACK_LIST = [
    ['birthday', 'Happy Birthday', 'the original candle song'],
    ['starlight', 'Starlight Drive', 'soft music box for night roads'],
    ['bakery', 'Bakery Waltz', 'a cosy 3/4 for midnight baking'],
    ['gala', 'Award Gala', 'little golden statuettes marching'],
    ['internet', 'Internet Boogie', 'pizzicato for an important search'],
    ['yellow', 'You Are My Yellow', 'warm and sunny, like her poster']
  ];

  function schedulePass(tr, t0) {
    const voice = tr.voice || 'bell';
    tr.mel.forEach(function (m) { pluck(NF[m[1]], t0 + m[0] * tr.beat, m[2] * tr.beat, m[3] || 0.15, musicBus, voice); });
    (tr.bass || []).forEach(function (b) { pluck(NF[b[1]], t0 + b[0] * tr.beat, 1.4, 0.05, musicBus, 'soft'); });
  }

  function scheduleLoop() {
    if (!playing) return;
    const tr = TRACKS[trackKey];
    if (!tr) return;
    const t0 = ctx.currentTime + 0.12;
    schedulePass(tr, t0);
    const ms = (t0 - ctx.currentTime + tr.total * tr.beat - 0.06) * 1000;
    loopTimer = setTimeout(scheduleLoop, ms);
  }

  function stopSynth() {
    playing = false;
    if (loopTimer) { clearTimeout(loopTimer); loopTimer = null; }
  }

  function pauseClips() {
    Object.keys(customClips).forEach(function (id) {
      try { customClips[id].audio.pause(); } catch (e) {}
    });
  }

  function playTrack(key) {
    if (key && String(key).indexOf('custom:') === 0) { playCustom(key); return; }
    if (!init()) return;
    resume();
    if (!TRACKS[key]) return;
    if (playing && trackKey === key) return;
    stopSynth();
    pauseClips();
    trackKey = key;
    if (musicBus) {
      musicBus.gain.cancelScheduledValues(ctx.currentTime);
      musicBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
    }
    setTimeout(function () {
      if (!trackKey || trackKey !== key) return;
      playing = true;
      if (musicBus) {
        musicBus.gain.cancelScheduledValues(ctx.currentTime);
        musicBus.gain.setTargetAtTime((TRACKS[key].gain || 0.85) * getVol(key), ctx.currentTime, 0.22);
      }
      scheduleLoop();
    }, 250);
  }

  /* her own mp3s: saved to assets/ via the local server (or IndexedDB fallback),
     played through the music bus so fades, mute and per-song volume all work */
  function ensureClip(id) {
    if (customClips[id]) return Promise.resolve(customClips[id]);
    return customList().then(function (arr) {
      const meta = (arr || []).filter(function (m) { return m && m.id === id; })[0];
      if (meta && meta.url) return { url: meta.url, isBlob: false };
      return idbGet('bgmCustom:' + id).then(function (blob) {
        return blob ? { url: URL.createObjectURL(blob), isBlob: true } : null;
      });
    }).then(function (srcInfo) {
      if (!srcInfo || !srcInfo.url || !ctx) return null;
      const audio = new Audio();
      audio.loop = true;
      audio.preload = 'auto';
      audio.src = srcInfo.url;
      let gainNode = null;
      try {
        const src = ctx.createMediaElementSource(audio);
        gainNode = ctx.createGain();
        gainNode.gain.value = getVol('custom:' + id);
        src.connect(gainNode);
        gainNode.connect(musicBus);
      } catch (e) { gainNode = null; }
      if (!gainNode) audio.volume = Math.min(1, getVol('custom:' + id));
      const clip = { url: srcInfo.url, isBlob: srcInfo.isBlob, audio: audio, gainNode: gainNode };
      customClips[id] = clip;
      return clip;
    }).catch(function () { return null; });
  }

  function playCustom(key) {
    if (!init()) return;
    resume();
    const id = String(key).slice(7);
    if (trackKey === key) {
      const c0 = customClips[id];
      if (c0 && c0.audio.paused) { const p = c0.audio.play(); if (p && p.catch) p.catch(function () {}); }
      return;
    }
    stopSynth();
    pauseClips();
    trackKey = key;
    if (musicBus) {
      musicBus.gain.cancelScheduledValues(ctx.currentTime);
      musicBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
    }
    customList().then(function (arr) {
      if (trackKey !== key) return;
      const meta = arr.filter(function (m) { return m.id === id; })[0];
      if (!meta) {              // that song was removed — fall back to the page's tune
        const def = SCENE_DEFAULTS[scene];
        if (def) playTrack(def); else trackKey = null;
        return;
      }
      ensureClip(id).then(function (clip) {
        if (!clip || trackKey !== key) return;
        const pr = clip.audio.play();
        Promise.resolve(pr).then(function () {
          if (trackKey !== key) return;
          playing = false;      // the synth scheduler is not driving anymore
          if (musicBus) {
            musicBus.gain.cancelScheduledValues(ctx.currentTime);
            musicBus.gain.setTargetAtTime(0.85, ctx.currentTime, 0.22);
          }
        }).catch(function () {});
      });
    });
  }

  function stopMusic() {
    stopSynth();
    trackKey = null;
    pauseClips();
    if (musicBus && ctx) {
      musicBus.gain.cancelScheduledValues(ctx.currentTime);
      musicBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
    }
  }

  /* ----- per-page music: every page has its own tune, and Komal can swap it ----- */
  const BGM_KEY = 'bgmChoices';
  const SCENE_DEFAULTS = { cake: 'birthday', drive: 'starlight', cookie: 'bakery', award: 'gala', love: 'internet', yellow: 'yellow' };
  let scene = 'cake';
  let customMeta = null, customListP = null, customClips = {};

  /* ----- how loud each tune plays: a different dial for every song, kept across visits ----- */
  const VOL_KEY = 'bgmVolumes';
  let vols = null;
  function volMap() {
    if (vols) return vols;
    try { vols = JSON.parse(localStorage.getItem(VOL_KEY) || '{}'); } catch (e) { vols = {}; }
    if (!vols || typeof vols !== 'object') vols = {};
    return vols;
  }
  function getVol(key) {
    const v = volMap()[key];
    return typeof v === 'number' && isFinite(v) ? Math.min(1.5, Math.max(0, v)) : 1;
  }
  function setVol(key, val) {
    const v = Math.min(1.5, Math.max(0, Number(val) || 0));
    volMap()[key] = v;
    try { localStorage.setItem(VOL_KEY, JSON.stringify(vols)); } catch (e) {}
    AssetStore.saveState({ [VOL_KEY]: vols });
    applyVol(key);
  }
  function applyVol(key) {
    if (!ctx || trackKey !== key) return;
    if (TRACKS[key] && musicBus) {
      musicBus.gain.setTargetAtTime((TRACKS[key].gain || 0.85) * getVol(key), ctx.currentTime, 0.05);
    } else if (String(key).indexOf('custom:') === 0) {
      const clip = customClips[String(key).slice(7)];
      if (clip && clip.gainNode && ctx) clip.gainNode.gain.setTargetAtTime(getVol(key), ctx.currentTime, 0.04);
      else if (clip) clip.audio.volume = Math.min(1, getVol(key));
    }
  }

  /* ----- the song list she adds herself (mp3s from her device) ----- */
  function mergeCustomLists(serverArr, idbArr) {
    const seen = {};
    const out = [];
    (Array.isArray(serverArr) ? serverArr : []).forEach(function (m) {
      if (m && m.id && !seen[m.id]) { seen[m.id] = true; out.push(m); }
    });
    (Array.isArray(idbArr) ? idbArr : []).forEach(function (m) {
      if (m && m.id && !seen[m.id]) { seen[m.id] = true; out.push(m); }
    });
    return out;
  }
  function customList() {
    if (!customListP) {
      customListP = Promise.all([AssetStore.ready(), idbGet('bgmCustomList')]).then(function (res) {
        customMeta = mergeCustomLists(AssetStore.getBgmList(), res[1]);
        return customMeta;
      }).catch(function () { customMeta = AssetStore.getBgmList(); return customMeta; });
    }
    return customListP;
  }
  function customNow() { return customMeta || []; }
  function trackName(key) {
    if (!key || key === 'none') return 'quiet, please';
    if (String(key).indexOf('custom:') === 0) {
      const id = String(key).slice(7);
      const m = (customMeta || []).filter(function (x) { return x.id === id; })[0];
      return m ? m.name : 'our song';
    }
    const t = TRACK_LIST.filter(function (x) { return x[0] === key; })[0];
    return t ? t[1] : 'our tune';
  }
  function addCustomTrack(file) {
    return new Promise(function (res, rej) {
      if (!file) { rej(new Error('no file')); return; }
      const ok = /^audio\//.test(file.type || '') || /\.(mp3|m4a|aac|ogg|oga|wav|flac|webm)$/i.test(file.name || '');
      if (!ok) { rej(new Error('not audio')); return; }
      customList().then(function (arr) {
        const id = 'c' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
        let name = String(file.name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_.\-]+/g, ' ').trim().slice(0, 30);
        if (!name) name = 'Our song';
        name = name.charAt(0).toUpperCase() + name.slice(1);
        return AssetStore.saveBgm(id, name, file).then(function (savedEntry) {
          if (savedEntry) {
            arr.push(savedEntry);
            return savedEntry;
          }
          const entry = { id: id, name: name };
          return idbSet('bgmCustom:' + id, file).then(function () {
            arr.push(entry);
            const idbOnly = arr.filter(function (x) { return !x.url; });
            return idbSet('bgmCustomList', idbOnly);
          }).then(function () { return entry; });
        });
      }).then(res).catch(rej);
    });
  }
  function removeCustomTrack(id) {
    return customList().then(function (arr) {
      const keep = arr.filter(function (m) { return m.id !== id; });
      arr.length = 0;
      keep.forEach(function (m) { arr.push(m); });
      const clip = customClips[id];
      if (clip) {
        try { clip.audio.pause(); } catch (e) {}
        if (clip.url && clip.isBlob) URL.revokeObjectURL(clip.url);
        delete customClips[id];
      }
      const ch = getChoices();
      let curHit = false;
      Object.keys(ch).forEach(function (scn) {
        if (ch[scn] === 'custom:' + id) { delete ch[scn]; if (scn === scene) curHit = true; }
      });
      try { localStorage.setItem(BGM_KEY, JSON.stringify(ch)); } catch (e) {}
      AssetStore.saveState({ [BGM_KEY]: ch });
      const idbOnly = arr.filter(function (x) { return !x.url; });
      return Promise.all([
        AssetStore.deleteBgm(id),
        idbDel('bgmCustom:' + id),
        idbSet('bgmCustomList', idbOnly)
      ]).then(function () {
        if (curHit) { const def = SCENE_DEFAULTS[scene]; if (def) playTrack(def); }
      });
    });
  }
  function getChoices() {
    try { const v = JSON.parse(localStorage.getItem(BGM_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  function setScene(name) {
    if (SCENE_DEFAULTS[name]) scene = name;
    const ch = getChoices();
    const key = ch[scene] || SCENE_DEFAULTS[scene];
    if (key === 'none') stopMusic(); else playTrack(key);
    return key;
  }
  function setTrackForScene(name, key) {
    const ch = getChoices();
    if (key === SCENE_DEFAULTS[name]) delete ch[name]; else ch[name] = key;
    try { localStorage.setItem(BGM_KEY, JSON.stringify(ch)); } catch (e) {}
    AssetStore.saveState({ [BGM_KEY]: ch });
    if (name === scene) { if (key === 'none') stopMusic(); else playTrack(key); }
  }
  function refreshFromAssets() {
    vols = null;
    customListP = null;
    if (ctx && trackKey) applyVol(trackKey);
  }
  function getScene() { return scene; }
  function startMusic() { setScene(scene); }

  function tick(i) {
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    const freq = [523.25, 587.33, 659.25, 698.46, 783.99][Math.min(i || 0, 4)];
    pluck(freq, t, 0.5, 0.14, sfxBus);
  }

  function whoosh() {
    if (!ctx) return;
    if (playSfx('whoosh', { offset: 0.1, dur: 0.85, vol: 0.42, fadeIn: 0.04, fadeOut: 0.35 })) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 0.9;
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(150, t + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t); src.stop(t + 1);
  }

  function puff() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t); src.stop(t + 0.16);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(280, t);
    o.frequency.exponentialRampToValueAtTime(110, t + 0.12);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.08, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    o.connect(og); og.connect(sfxBus);
    o.start(t); o.stop(t + 0.15);
  }

  function pop() {
    if (!ctx) return;
    if (playSfx('pop', { vol: 0.45, fadeIn: 0.004, fadeOut: 0.05, rate: 0.96 + Math.random() * 0.1 })) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(300, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g); g.connect(sfxBus);
    o.start(t); o.stop(t + 0.22);
  }

  function chime() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    [523.25, 587.33, 659.25, 783.99, 880, 1046.5].forEach(function (f, i) {
      pluck(f, t + i * 0.07, 0.8, 0.1, sfxBus);
    });
    playSfx('chimes', { dur: 1.5, vol: 0.22, fadeIn: 0.04, fadeOut: 0.5 });
  }

  function light(idx) {
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    const freq = [659.25, 739.99, 783.99, 880, 987.77][Math.min(idx, 4)];
    pluck(freq, t, 0.4, 0.12, sfxBus);
    pluck(freq * 1.5, t + 0.04, 0.3, 0.05, sfxBus);
  }

  function sliceSfx() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.setValueAtTime(2400, t);
    f.frequency.exponentialRampToValueAtTime(500, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t); src.stop(t + 0.2);
  }

  function nom() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(260, t);
    o.frequency.exponentialRampToValueAtTime(90, t + 0.13);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.2, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g); g.connect(sfxBus);
    o.start(t); o.stop(t + 0.17);
    pluck(392, t + 0.02, 0.25, 0.06, sfxBus);
  }

  function boing() {
    if (!ctx) return;
    if (playSfx('boing', { vol: 0.48, fadeIn: 0.006, fadeOut: 0.1, rate: 0.95 + Math.random() * 0.1 })) return;
    const t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(170, t);
    o.frequency.exponentialRampToValueAtTime(430, t + 0.12);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.26);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g); g.connect(sfxBus);
    o.start(t); o.stop(t + 0.32);
  }

  function mwah() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 2.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t); src.stop(t + 0.16);
    pluck(1046.5, t + 0.05, 0.5, 0.1, sfxBus);
    pluck(1318.5, t + 0.13, 0.6, 0.08, sfxBus);
  }

  function shutter() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    noiseHit(t, 3600, 1.4, 0.035, 0.28, 'highpass');
    noiseHit(t + 0.055, 2200, 1.8, 0.045, 0.22, 'bandpass');
    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(920, t);
    o.frequency.exponentialRampToValueAtTime(190, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g); g.connect(sfxBus);
    o.start(t); o.stop(t + 0.06);
  }

  function confetti() {
    if (!ctx) return;
    playSfx('pop', { vol: 0.44, fadeIn: 0.005, fadeOut: 0.04, rate: 1.15 });
    playSfx('chimes', { dur: 1.1, vol: 0.24, delay: 0.05, fadeIn: 0.02, fadeOut: 0.4 });
    sparkle();
  }

  /* ----- long-drive sounds: engine hum, horn, flyer paper ----- */
  let eng = null;
  function engineStart() {
    if (!ctx || eng) return;
    try {
      const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 56;
      const o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 88;
      const og2 = ctx.createGain(); og2.gain.value = 0.4;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180; lp.Q.value = 0.7;
      const g = ctx.createGain(); g.gain.value = 0.0001;
      o1.connect(lp); o2.connect(og2); og2.connect(lp); lp.connect(g); g.connect(sfxBus);
      o1.start(); o2.start();
      eng = { o1: o1, o2: o2, lp: lp, g: g };
      engineSet(0);
    } catch (e) { eng = null; }
  }
  function engineSet(v) {
    if (!eng) return;
    const f = 55 + v * 78;
    try {
      eng.o1.frequency.setTargetAtTime(f, ctx.currentTime, 0.06);
      eng.o2.frequency.setTargetAtTime(f * 1.494 + 2, ctx.currentTime, 0.06);
      eng.lp.frequency.setTargetAtTime(160 + v * 560, ctx.currentTime, 0.08);
      eng.g.gain.setTargetAtTime(0.018 + v * 0.05, ctx.currentTime, 0.1);
    } catch (e) {}
  }
  function engineStop() {
    if (!eng) return;
    try {
      eng.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
      eng.o1.stop(ctx.currentTime + 0.25);
      eng.o2.stop(ctx.currentTime + 0.25);
    } catch (e) {}
    eng = null;
  }
  function horn() {
    if (!ctx) return;
    if (playSfx('horn', { offset: 0.05, dur: 0.65, vol: 0.45, fadeIn: 0.01, fadeOut: 0.18 })) return;
    const t0 = ctx.currentTime + 0.01;
    [0, 0.19].forEach(function (dl) {
      const o = ctx.createOscillator(); o.type = 'square';
      o.frequency.setValueAtTime(720, t0 + dl);
      o.frequency.setValueAtTime(540, t0 + dl + 0.085);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0 + dl);
      g.gain.linearRampToValueAtTime(0.1, t0 + dl + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dl + 0.14);
      o.connect(g); g.connect(sfxBus);
      o.start(t0 + dl); o.stop(t0 + dl + 0.16);
    });
  }
  function paperSfx() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2200; f.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t); src.stop(t + 0.2);
  }

  /* ----- dramatic sounds: crowd, applause, gasps, drumroll, fanfare, pets ----- */
  function noiseHit(t, f, q, dur, vol, type) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    src.loop = true; src.loopStart = Math.random() * 1.4; src.loopEnd = 2;
    const fl = ctx.createBiquadFilter();
    fl.type = type || 'bandpass'; fl.frequency.value = f; fl.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.012, dur * 0.4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl); fl.connect(g); g.connect(sfxBus);
    src.start(t, Math.random() * 1.4); src.stop(t + dur + 0.05);
  }

  function crowd(dur, big) {
    if (!ctx) return;
    dur = dur || 3;
    const hasRealApplause = playSfx('applause', { dur: dur, vol: big ? 0.62 : 0.48, fadeIn: 0.12, fadeOut: 0.7 });
    const hasCheer = playSfx('cheer', { dur: dur, vol: big ? 0.56 : 0.4, fadeIn: 0.14, fadeOut: 0.7 });
    if (big) playSfx('celebrate', { dur: dur, vol: 0.42, delay: 0.1, fadeIn: 0.2, fadeOut: 0.75 });
    playSfx('claps', { dur: Math.min(dur, 2.5), vol: big ? 0.36 : 0.26, delay: 0.05, fadeIn: 0.06, fadeOut: 0.5 });
    if (hasRealApplause || hasCheer) return;

    const t = ctx.currentTime + 0.02;
    // fallback: synthesized roar + claps if samples haven't decoded yet
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 920; f.Q.value = 0.7;
    const f2 = ctx.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = 2400;
    const g = ctx.createGain();
    const peak = big ? 0.3 : 0.2;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.45);
    g.gain.setValueAtTime(peak, t + dur - 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(f2); f2.connect(g); g.connect(sfxBus);
    src.start(t, Math.random() * 1.4); src.stop(t + dur + 0.1);
    const wob = ctx.createOscillator(); wob.frequency.value = 8.6;
    const wg = ctx.createGain(); wg.gain.value = peak * 0.34;
    wob.connect(wg); wg.connect(g.gain);
    wob.start(t); wob.stop(t + dur + 0.1);
    const nShouts = big ? 13 : 8;
    for (let i = 0; i < nShouts; i++) {
      const st = t + 0.1 + Math.random() * (dur - 0.7);
      const o = ctx.createOscillator(); o.type = 'sine';
      const f0 = 480 + Math.random() * 420;
      o.frequency.setValueAtTime(f0, st);
      o.frequency.exponentialRampToValueAtTime(f0 * (0.72 + Math.random() * 0.6), st + 0.22);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, st);
      og.gain.linearRampToValueAtTime(0.045, st + 0.05);
      og.gain.exponentialRampToValueAtTime(0.0001, st + 0.26);
      o.connect(og); og.connect(sfxBus);
      o.start(st); o.stop(st + 0.3);
    }
    const nClaps = big ? 26 : 14;
    for (let i = 0; i < nClaps; i++) {
      noiseHit(t + 0.1 + Math.random() * (dur - 1), 1900 + Math.random() * 700, 1.4, 0.045, 0.05, 'highpass');
    }
  }

  function applause(dur) {
    if (!ctx) return;
    dur = dur || 2.6;
    const ok1 = playSfx('applause', { dur: dur, vol: 0.68, fadeIn: 0.08, fadeOut: 0.65 });
    const ok2 = playSfx('claps', { dur: Math.min(dur, 2.4), vol: 0.42, delay: 0.06, fadeIn: 0.04, fadeOut: 0.5 });
    if (ok1 || ok2) return;
    const t = ctx.currentTime + 0.02;
    const end = t + dur;
    let ct = t;
    while (ct < end) {
      noiseHit(ct, 1700 + Math.random() * 900, 1.2, 0.04, 0.055, 'highpass');
      if (Math.random() < 0.7) noiseHit(ct + 0.022, 2100 + Math.random() * 600, 1.2, 0.03, 0.03, 'highpass');
      ct += 0.05 + Math.random() * 0.08;
    }
  }

  function gasp() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 560; f.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.17, t + 0.28);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t, Math.random() * 1.4); src.stop(t + 1.25);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(340, t);
    o.frequency.exponentialRampToValueAtTime(255, t + 0.9);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.03, t + 0.25);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    o.connect(og); og.connect(sfxBus);
    o.start(t); o.stop(t + 1.05);
  }

  function drumroll() {
    if (!ctx) return;
    if (playSfx('drumroll', { dur: 1.9, vol: 0.65, fadeIn: 0.04, fadeOut: 0.25 })) {
      playSfx('cymbal', { dur: 1.2, vol: 0.38, delay: 1.78, fadeIn: 0.01, fadeOut: 0.55 });
      return;
    }
    const t = ctx.currentTime + 0.02;
    let gap = 0.095, ct = t;
    for (let i = 0; i < 26; i++) {
      noiseHit(ct, 640 + Math.random() * 160, 1.1, 0.05, 0.12);
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(182, ct);
      o.frequency.exponentialRampToValueAtTime(120, ct + 0.05);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.09, ct);
      og.gain.exponentialRampToValueAtTime(0.0001, ct + 0.06);
      o.connect(og); og.connect(sfxBus);
      o.start(ct); o.stop(ct + 0.07);
      ct += gap; gap = Math.max(0.05, gap - 0.002);
    }
    noiseHit(ct + 0.05, 4600, 0.8, 0.85, 0.13);
  }

  function tada() {
    if (!ctx) return;
    const hasFanfare = playSfx('fanfare', { dur: 1.85, vol: 0.55, fadeIn: 0.02, fadeOut: 0.35 });
    playSfx('cymbal', { dur: 1.4, vol: 0.42, delay: 0.04, fadeIn: 0.01, fadeOut: 0.6 });
    playSfx('chimes', { dur: 1.5, vol: 0.24, delay: 0.18, fadeIn: 0.04, fadeOut: 0.5 });
    if (hasFanfare) return;
    const t = ctx.currentTime + 0.02;
    const hit = function (f, st, len, vol) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 2100;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(vol, st + 0.025);
      g.gain.setValueAtTime(vol, st + len - 0.09);
      g.gain.exponentialRampToValueAtTime(0.0001, st + len);
      o.connect(fl); fl.connect(g); g.connect(sfxBus);
      o.start(st); o.stop(st + len + 0.05);
    };
    hit(NF.G4, t, 0.16, 0.1);
    hit(NF.C5, t + 0.17, 0.2, 0.11);
    hit(NF.E5, t + 0.35, 0.22, 0.11);
    hit(NF.G4, t + 0.58, 1.15, 0.08);
    hit(NF.C5, t + 0.58, 1.15, 0.09);
    hit(NF.E5, t + 0.58, 1.15, 0.09);
    hit(NF.G5, t + 0.58, 1.15, 0.07);
    noiseHit(t + 0.56, 5600, 0.9, 0.7, 0.08);
  }

  function woof() {
    if (!ctx) return;
    if (playSfx('bark', { offset: 0.05, dur: 0.95, vol: 0.52, fadeIn: 0.015, fadeOut: 0.2 })) return;
    const t = ctx.currentTime + 0.02;
    [0, 0.17].forEach(function (dl, i) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const f0 = i ? 430 : 380;
      o.frequency.setValueAtTime(f0, t + dl);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + dl + 0.09);
      const fl = ctx.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = 740; fl.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + dl);
      g.gain.linearRampToValueAtTime(0.2, t + dl + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dl + 0.11);
      o.connect(fl); fl.connect(g); g.connect(sfxBus);
      o.start(t + dl); o.stop(t + dl + 0.13);
      noiseHit(t + dl, 900, 1.2, 0.05, 0.06);
    });
  }

  function meow() {
    if (!ctx) return;
    if (playSfx('meow', { dur: 1.0, vol: 0.55, fadeIn: 0.02, fadeOut: 0.25 })) return;
    const t = ctx.currentTime + 0.02;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(540, t);
    o.frequency.linearRampToValueAtTime(880, t + 0.16);
    o.frequency.linearRampToValueAtTime(760, t + 0.34);
    o.frequency.linearRampToValueAtTime(470, t + 0.55);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.1, t + 0.07);
    g.gain.setValueAtTime(0.1, t + 0.36);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);
    o.connect(g); g.connect(sfxBus);
    o.start(t); o.stop(t + 0.62);
  }

  function ding() {
    if (!ctx) return;
    if (playSfx('ding', { dur: 1.35, vol: 0.52, fadeIn: 0.006, fadeOut: 0.45 })) return;
    const t = ctx.currentTime + 0.02;
    [[NF.G6, 0.15], [NF.B6, 0.09]].forEach(function (d) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = d[0];
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(d[1], t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);
      o.connect(g); g.connect(sfxBus);
      o.start(t); o.stop(t + 1.2);
    });
    noiseHit(t, 3200, 1.5, 0.03, 0.05, 'highpass');
  }

  function sparkle() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    [NF.E5, NF.G5, NF.A5, NF.C6, NF.D6, NF.E6].forEach(function (f, i) {
      pluck(f, t + i * 0.055, 0.4, 0.08, sfxBus, 'box');
    });
    playSfx('chimes', { dur: 1.1, vol: 0.16, fadeIn: 0.03, fadeOut: 0.45 });
  }

  function setMuted(m) {
    muted = m;
    if (master) master.gain.value = m ? 0 : 0.9;
  }

  return {
    init: init, resume: resume, startMusic: startMusic,
    tick: tick, whoosh: whoosh, puff: puff, pop: pop, chime: chime, light: light, slice: sliceSfx, nom: nom, boing: boing, mwah: mwah,
    shutter: shutter, confetti: confetti,
    engineStart: engineStart, engineSet: engineSet, engineStop: engineStop, horn: horn, paper: paperSfx, setMuted: setMuted,
    crowd: crowd, applause: applause, gasp: gasp, drumroll: drumroll, tada: tada, woof: woof, meow: meow, ding: ding, sparkle: sparkle,
    playTrack: playTrack, stopMusic: stopMusic, setScene: setScene, setTrackForScene: setTrackForScene,
    getChoices: getChoices, getScene: getScene, trackList: TRACK_LIST, sceneDefaults: SCENE_DEFAULTS,
    getVol: getVol, setVol: setVol, trackName: trackName,
    customList: customList, customNow: customNow, addCustomTrack: addCustomTrack, removeCustomTrack: removeCustomTrack,
    refreshFromAssets: refreshFromAssets
  };
})();

/* ---------------- flow: light the candles -> countdown -> blackout ---------------- */
let entered = false, counting = false, lighting = false, recovering = false, allLitOnce = false;
let letterOpening = false, letterOpen = false;
let candlesLit = [false, false, false, false, false];
let timers = [];

function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
function clearTimers() { timers.forEach(clearTimeout); timers = []; }

const countOverlay = $('countOverlay');
const countNumber = $('countNumber');
const countSub = $('countSub');
const countProg = $('countProg');
const COUNT_CIRC = 314.16;
const blackoutEl = $('blackout');
const stageEl = $('stage');
const allLit = () => candlesLit.every(function (v) { return v; });
const allBlown = () => candlesLit.every(function (v) { return !v; });

function popNumber(text, cls, subText, ringFrac) {
  countNumber.textContent = text;
  countNumber.className = 'count-number' + (cls ? ' ' + cls : '');
  void countNumber.offsetWidth;
  countNumber.classList.add('pop');
  if (countOverlay) countOverlay.classList.toggle('wish-mode', ringFrac == null);
  if (countProg && ringFrac != null) {
    const f = Math.max(0, Math.min(1, ringFrac));
    countProg.style.strokeDashoffset = (COUNT_CIRC * (1 - f)).toFixed(2);
  }
  if (countSub) {
    if (subText) {
      countSub.textContent = subText;
      countSub.classList.add('on');
    } else {
      countSub.textContent = '';
      countSub.classList.remove('on');
    }
  }
}

function updateLightPill() {
  const btn = $('lightPill');
  const cut = $('cutPill');
  if (!entered || partyStarted) {
    btn.style.display = 'none'; btn.classList.remove('pulse');
    if (cut) cut.style.display = 'none';
    return;
  }
  if (!entered || counting || lighting || recovering || letterOpening) { btn.style.display = 'none'; btn.classList.remove('pulse'); if (cut) cut.style.display = 'none'; return; }
  btn.style.display = '';
  const dark = blackoutEl.classList.contains('on');
  btn.textContent = (dark || (allLitOnce && allBlown())) ? 'Relight the candles' : 'Light the candles';
  btn.classList.toggle('pulse', !dark && !allLitOnce);
  if (cut) cut.style.display = letterOpen ? '' : 'none';
}

function resetCandles() {
  clearTimers();
  counting = false;
  lighting = false;
  allLitOnce = false;
  candlesLit = [false, false, false, false, false];
  stageEl.classList.remove('candle-zoom');
  candleGroups.forEach(function (g) {
    if (!g) return;
    g.classList.remove('out', 'leaning');
    g.classList.add('unlit');
    const f = g.querySelector('.flame');
    if (f) f.style.animation = '';
  });
  countOverlay.classList.remove('show', 'wish-mode');
  countNumber.textContent = '';
  if (countSub) { countSub.textContent = ''; countSub.classList.remove('on'); }
  if (countProg) countProg.style.strokeDashoffset = '0';
}

function lightCandle(idx, sound) {
  if (candlesLit[idx]) return;
  candlesLit[idx] = true;
  const g = candleGroups[idx];
  if (g) g.classList.remove('unlit');
  if (sound) AE.light(idx);
  if (allLit()) allLitOnce = true;
}

function lightAllCandles() {
  if (!entered || counting || lighting) return;
  lighting = true;
  updateLightPill();
  const unlit = [0, 1, 2, 3, 4].filter(function (i) { return !candlesLit[i]; });
  unlit.forEach(function (idx, k) {
    later(function () { lightCandle(idx, true); }, k * 180);
  });
  later(function () {
    lighting = false;
    confettiBurst(30);
    AE.confetti();
    AE.chime();
    beginWishPhase();
  }, unlit.length * 180 + 560);
}

function blowCandle(idx) {
  if (!candlesLit[idx]) return;
  candlesLit[idx] = false;
  const g = candleGroups[idx];
  g.classList.remove('leaning');
  g.classList.add('out');
  const f = g.querySelector('.flame');
  if (f) f.style.animation = 'flameOut 0.32s ease-in forwards';
  AE.puff();
  if (allLitOnce && allBlown() && !blackoutEl.classList.contains('on') && !partyStarted) {
    counting = false;
    clearTimers();
    popNumber('Blow!', 'word', 'whoosh! make it come true!', 0);
    AE.gasp(); // the room collectively holds its breath
    countOverlay.classList.add('show');
    updateLightPill();
    later(openLetter, 1050);
  }
}

function blowAll() {
  AE.whoosh();
  candleGroups.forEach(function (g, idx) {
    if (g && candlesLit[idx]) g.classList.add('leaning');
  });
  let k = 0;
  candlesLit.forEach(function (lit, idx) {
    if (lit) { later(function () { blowCandle(idx); }, 180 + k * 105); k++; }
  });
}

/* the cake opens and the letter scroll unrolls between the strawberry rows */
function openLetter() {
  if (letterOpening || letterOpen) return;
  letterOpening = true;
  counting = false;
  updateLightPill();
  stageEl.classList.remove('candle-zoom');
  countOverlay.classList.remove('show', 'wish-mode');
  if (countSub) countSub.classList.remove('on');
  later(function () { countNumber.textContent = ''; }, 400);
  stageEl.classList.add('letter-mode');
  $('letterVeil').classList.add('on');
  cakeEl.classList.add('melt');
  AE.whoosh();
  later(function () {
    cakeEl.classList.add('open-top', 'open-bottom');
    letterScrollEl.classList.add('unroll');
  }, 700);
  later(function () {
    letterScrollEl.classList.add('write');
    AE.chime();
    confettiBurst(18);
    letterOpening = false;
    letterOpen = true;
    updateLightPill();
  }, 1950);
}

function beginWishPhase() {
  clearTimers();
  counting = true;
  updateLightPill();
  stageEl.classList.add('candle-zoom');
  countOverlay.classList.add('show');
  popNumber('Make a wish', 'word wish', 'close your eyes & wish upon the flames...');
  later(beginCountdown, 4800);
}

function beginCountdown() {
  clearTimers();
  counting = true;
  updateLightPill();
  stageEl.classList.add('candle-zoom');
  countOverlay.classList.add('show');
  if (countProg) countProg.style.strokeDashoffset = '0';
  [5, 4, 3, 2].forEach(function (n, i) {
    later(function () {
      const sub = n <= 3 ? 'almost time — take a deep breath!' : 'get ready to blow...';
      popNumber(String(n), '', sub, n / 5);
      AE.tick(5 - n);
    }, 350 + i * 880);
  });
  later(function () {
    popNumber('1', '', 'deep breath in...', 0.2);
    AE.tick(4);
  }, 350 + 4 * 880);
  later(function () {
    popNumber('Blow!', 'word', 'whoosh! make it come true!', 0);
    windBurst();
    blowAll();
  }, 350 + 4 * 880 + 520);
}

function confettiBurst(n, layerId) {
  const layer = $(layerId || 'confettiLayer');
  const shapes = ['', ' round', ' ribbon', ' star', ' heart', ' heart'];
  const palette = ['#F2A0BE', '#E8504B', '#F6C955', '#FF8BA7', '#8FB6EF', '#F7B2A0', '#B49AE6'];
  for (let i = 0; i < n; i++) {
    const b = document.createElement('div');
    const shape = shapes[Math.floor(rand(0, shapes.length))];
    b.className = 'confetti-bit' + shape;
    b.style.setProperty('--tx', Math.round(rand(-300, 300)) + 'px');
    b.style.setProperty('--ty', Math.round(rand(-350, 50)) + 'px');
    b.style.setProperty('--r', Math.round(rand(-480, 480)) + 'deg');
    b.style.setProperty('--rx', Math.round(rand(120, 420)) + 'deg');
    b.style.setProperty('--d', (rand(1.6, 2.7)).toFixed(2) + 's');
    b.style.setProperty('--c', palette[Math.floor(rand(0, palette.length))]);
    layer.appendChild(b);
  }
  setTimeout(function () { layer.innerHTML = ''; }, 3500);
}

/* visible gust of wind that sweeps across the zoomed candles */
function windSVG(len, k) {
  const w = Math.max(220, Math.round(len)), h = 64, mid = 32;
  let s = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" fill="none">';
  s += '<path d="M 0 ' + mid + ' Q ' + (w * 0.25) + ' ' + (mid - 22) + ' ' + (w * 0.5) + ' ' + mid + ' T ' + w + ' ' + mid + '" stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="round" opacity="0.92"/>';
  s += '<path d="M ' + (w * 0.16) + ' ' + (mid + 15) + ' Q ' + (w * 0.4) + ' ' + (mid - 1) + ' ' + (w * 0.64) + ' ' + (mid + 11) + '" stroke="#EAF3FF" stroke-width="4.2" stroke-linecap="round" opacity="0.75"/>';
  if (k % 2 === 0) {
    s += '<path d="M ' + (w * 0.08) + ' ' + (mid - 14) + ' Q ' + (w * 0.3) + ' ' + (mid - 31) + ' ' + (w * 0.56) + ' ' + (mid - 12) + '" stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round" opacity="0.6"/>';
  }
  s += '</svg>';
  return s;
}

function windBurst() {
  const layer = $('windLayer');
  if (!layer) return;
  const vw = window.innerWidth || 900, vh = window.innerHeight || 700;
  for (let i = 0; i < 6; i++) {
    const d = document.createElement('div');
    d.className = 'wind-swoosh';
    d.style.left = Math.round(vw * (0.04 + (i % 3) * 0.03)) + 'px';
    d.style.top = Math.round(vh * 0.40 + (i - 2.5) * 18) + 'px';
    d.style.setProperty('--wd', (0.8 + (i % 3) * 0.12).toFixed(2) + 's');
    d.style.animationDelay = (i * 0.05).toFixed(2) + 's';
    d.innerHTML = windSVG(vw * (0.3 + (i % 2) * 0.08), i);
    layer.appendChild(d);
  }
  setTimeout(function () { layer.innerHTML = ''; }, 2400);
}

function onCandleClick(idx) {
  if (!entered || lighting || recovering || letterOpening || letterOpen || partyStarted || blackoutEl.classList.contains('on')) return;
  if (candlesLit[idx]) { blowCandle(idx); return; }
  lightCandle(idx, true);
  if (allLit() && !counting) {
    later(function () {
      confettiBurst(26);
      AE.confetti();
      AE.chime();
      beginWishPhase();
    }, 620);
  }
}

/* ---------------- cake cutting ceremony: Dipanshu & Komal ---------------- */
let partyStarted = false, partyStage = 'idle', pieceCount = 6;
let partyLayer = null, wholeCakeUse = null, slicesGroup = null, sliceEls = [];
let cutLinesG = null, knifeG = null, fxG = null;
let dip = null, kom = null;
let pieceEl = null, piecePos = null;
let komalAudio = null, bannerTimer = null;

function setPieces(n) {
  pieceCount = Math.max(2, Math.min(8, n));
  $('pcCount').textContent = String(pieceCount);
}

function showBanner(text, ms) {
  const b = $('partyBanner');
  b.textContent = text;
  b.classList.add('show');
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = null;
  if (ms) bannerTimer = setTimeout(function () { b.classList.remove('show'); }, ms);
}

/* ----- cute hamster-style friend wearing Dipanshu's / Komal's face ----- */
function drawFriend(parent, who, x, y) {
  const isK = who === 'kom';
  const HAIR = isK ? '#5B4632' : '#4A3728';
  const outer = el('g', { 'class': 'friend f-' + who }, parent);
  outer.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
  el('ellipse', { cx: 0, cy: 100, rx: 74, ry: 13, fill: 'rgba(31,54,96,0.16)' }, outer);

  const g = el('g', { 'class': 'friend-inner' }, outer);

  // ears
  el('circle', { cx: -54, cy: -106, r: 24, fill: '#F3D49A' }, g);
  el('circle', { cx: -54, cy: -106, r: 12, fill: '#F5B8C4' }, g);
  el('circle', { cx: 54, cy: -106, r: 24, fill: '#F3D49A' }, g);
  el('circle', { cx: 54, cy: -106, r: 12, fill: '#F5B8C4' }, g);

  // Komal's long hair, behind the shoulders
  if (isK) {
    el('path', { d: 'M -84 -92 C -104 -36 -102 16 -88 44 C -72 18 -76 -40 -68 -86 Z', fill: HAIR }, g);
    el('path', { d: 'M 84 -92 C 104 -36 102 16 88 44 C 72 18 76 -40 68 -86 Z', fill: HAIR }, g);
  }

  // body + belly
  el('ellipse', { cx: 0, cy: -6, rx: 88, ry: 104, fill: '#F6DFAE' }, g);
  el('ellipse', { cx: 0, cy: 42, rx: 54, ry: 56, fill: '#FFF9EC' }, g);

  // hair: Komal gets a swept cap + red bow, Dipanshu a short spiky fringe
  if (isK) {
    el('path', { d: 'M -86 -30 C -88 -110 -34 -124 0 -124 C 34 -124 88 -110 86 -30 C 62 -72 32 -86 0 -86 C -32 -86 -62 -72 -86 -30 Z', fill: HAIR }, g);
    el('path', { d: 'M -54 -124 L -76 -138 L -76 -108 Z', fill: '#E8504B' }, g);
    el('path', { d: 'M -54 -124 L -32 -138 L -32 -108 Z', fill: '#E8504B' }, g);
    el('circle', { cx: -54, cy: -124, r: 6.5, fill: '#C93A36' }, g);
  } else {
    el('path', { d: 'M -82 -40 C -84 -112 -36 -124 0 -124 C 36 -124 84 -112 82 -40 C 64 -64 54 -50 44 -70 C 32 -50 22 -64 10 -74 C -2 -58 -16 -62 -28 -74 C -42 -58 -62 -62 -82 -40 Z', fill: HAIR }, g);
    el('path', { d: 'M 4 -122 C 10 -138 24 -142 34 -137 C 24 -130 20 -124 17 -117 Z', fill: HAIR }, g);
  }

  // eyes (+ dual catchlights + lashes for Komal)
  el('circle', { cx: -33, cy: -54, r: 10, fill: '#4A3728' }, g);
  el('circle', { cx: -30.5, cy: -57.5, r: 3.3, fill: '#FFFFFF' }, g);
  el('circle', { cx: -35.5, cy: -51.5, r: 1.5, fill: '#FFFFFF', opacity: 0.75 }, g);
  el('circle', { cx: 33, cy: -54, r: 10, fill: '#4A3728' }, g);
  el('circle', { cx: 35.5, cy: -57.5, r: 3.3, fill: '#FFFFFF' }, g);
  el('circle', { cx: 30.5, cy: -51.5, r: 1.5, fill: '#FFFFFF', opacity: 0.75 }, g);
  if (isK) {
    el('path', { d: 'M -44 -66 L -50 -73', stroke: '#4A3728', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, g);
    el('path', { d: 'M -36 -69 L -39 -77', stroke: '#4A3728', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, g);
    el('path', { d: 'M 44 -66 L 50 -73', stroke: '#4A3728', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, g);
    el('path', { d: 'M 36 -69 L 39 -77', stroke: '#4A3728', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, g);
  }

  // blush
  el('ellipse', { cx: -57, cy: -32, rx: 13, ry: 8.5, fill: isK ? '#F798A0' : '#F5C0A2', opacity: 0.85, 'class': 'blush' }, g);
  el('ellipse', { cx: 57, cy: -32, rx: 13, ry: 8.5, fill: isK ? '#F798A0' : '#F5C0A2', opacity: 0.85, 'class': 'blush' }, g);

  // nose + mouth (smile, or open while eating)
  el('ellipse', { cx: 0, cy: -34, rx: 6.2, ry: 4.8, fill: '#E08E7E' }, g);
  el('path', { d: 'M -9 -22 Q 0 -13 9 -22', stroke: '#B98A5E', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round', 'class': 'mouth-s' }, g);
  el('ellipse', { cx: 0, cy: -18, rx: 11, ry: 13, fill: '#8A4638', 'class': 'mouth-o' }, g);
  el('ellipse', { cx: 0, cy: -11, rx: 6.5, ry: 5, fill: '#F0917E', 'class': 'mouth-t' }, g);

  // whiskers
  const wk = el('g', { stroke: '#E0C294', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, g);
  el('line', { x1: -60, y1: -26, x2: -92, y2: -32 }, wk);
  el('line', { x1: -62, y1: -18, x2: -94, y2: -14 }, wk);
  el('line', { x1: 60, y1: -26, x2: 92, y2: -32 }, wk);
  el('line', { x1: 62, y1: -18, x2: 94, y2: -14 }, wk);

  // arms (raised by CSS classes for offering / hugging)
  const armL = el('g', { 'class': 'arm arm-l' }, g);
  el('ellipse', { cx: -80, cy: 18, rx: 16, ry: 31, fill: '#F3D49A', transform: 'rotate(20 -80 18)' }, armL);
  el('circle', { cx: -80, cy: 46, r: 12.5, fill: '#F3D49A' }, armL);
  const armR = el('g', { 'class': 'arm arm-r' }, g);
  el('ellipse', { cx: 80, cy: 18, rx: 16, ry: 31, fill: '#F3D49A', transform: 'rotate(-20 80 18)' }, armR);
  el('circle', { cx: 80, cy: 46, r: 12.5, fill: '#F3D49A' }, armR);

  // feet
  el('ellipse', { cx: -30, cy: 94, rx: 20, ry: 11.5, fill: '#F3D49A' }, g);
  el('ellipse', { cx: 30, cy: 94, rx: 20, ry: 11.5, fill: '#F3D49A' }, g);

  // name tag
  const tag = el('text', {
    x: 0, y: 134, 'text-anchor': 'middle',
    'font-family': "'Patrick Hand','Segoe Print',cursive",
    'font-size': 25, fill: '#FFFFFF',
    stroke: 'rgba(47,86,158,0.4)', 'stroke-width': 5, 'paint-order': 'stroke', 'stroke-linejoin': 'round'
  }, outer);
  tag.textContent = isK ? 'Komal' : 'Dipanshu';

  return { outer: outer, inner: g };
}

function moveFriend(f, x, y) {
  f.outer.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
}

function hopIn(f, x, y, dir) {
  const outer = f.outer;
  outer.style.transition = 'none';
  outer.style.opacity = '0';
  outer.style.transform = 'translate(' + (x - dir * 200) + 'px, ' + (y - 46) + 'px)';
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      outer.style.transition = '';
      outer.style.opacity = '1';
      outer.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
    });
  });
}

/* ----- the slice of cake being handed over ----- */
function drawPiece(parent) {
  const g = el('g', { 'class': 'cake-piece' }, parent);
  el('path', { d: 'M -24 -2 L 24 -2 L 15 46 Q 0 54 -15 46 Z', fill: '#F5D57C', stroke: '#E9BC5A', 'stroke-width': 2.5 }, g);
  el('path', { d: 'M -24 -2 L 24 -2 L 21 12 Q 0 20 -21 12 Z', fill: '#FFFAEB' }, g);
  strawberry(g, 0, -13, 0.62, 8);
  return g;
}

function showPiece(x0, y0, x1, y1) {
  if (!fxG) return;
  if (pieceEl && pieceEl.parentNode) pieceEl.parentNode.removeChild(pieceEl);
  pieceEl = drawPiece(fxG);
  piecePos = { x: x0, y: y0, s: 1, base: 1.35 };
  pieceEl.style.transform = 'translate(' + x0 + 'px, ' + y0 + 'px) scale(' + piecePos.base + ')';
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      if (!pieceEl) return;
      piecePos.x = x1; piecePos.y = y1;
      pieceEl.style.transform = 'translate(' + x1 + 'px, ' + y1 + 'px) scale(' + piecePos.base + ')';
    });
  });
}

function pieceBite(s, op) {
  if (!pieceEl) return;
  piecePos.s = s;
  pieceEl.style.transform = 'translate(' + piecePos.x + 'px, ' + piecePos.y + 'px) scale(' + (piecePos.base * s) + ')';
  if (op != null) pieceEl.style.opacity = String(op);
}

function removePiece() {
  if (pieceEl && pieceEl.parentNode) pieceEl.parentNode.removeChild(pieceEl);
  pieceEl = null;
}

/* ----- floating hearts, popped words, the big kiss heart ----- */
function popText(x, y, str, size, color) {
  if (!fxG) return;
  const t = el('text', {
    x: 0, y: 0, 'text-anchor': 'middle',
    'font-family': "'Patrick Hand','Segoe Print',cursive",
    'font-size': size || 30, fill: color || '#E8504B',
    stroke: 'rgba(255,255,255,0.9)', 'stroke-width': 6, 'paint-order': 'stroke', 'stroke-linejoin': 'round',
    'class': 'pop-txt'
  }, fxG);
  t.textContent = str;
  t.style.setProperty('--tx', x + 'px');
  t.style.setProperty('--ty', y + 'px');
  setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 1700);
}

function heartFloat(x, y, n) {
  if (!fxG) return;
  const cols = ['#F29FB9', '#E75C68', '#F6C24E', '#F7A28B'];
  const made = [];
  for (let i = 0; i < n; i++) {
    const h = heart(fxG, x + rand(-48, 48), y + rand(-14, 14), rand(9, 15), cols[Math.floor(rand(0, cols.length))], rand(-16, 16), 'float-heart');
    h.style.animationDuration = (1.6 + rand(0, 1)).toFixed(2) + 's';
    h.style.animationDelay = (i * 0.08).toFixed(2) + 's';
    made.push(h);
  }
  setTimeout(function () {
    made.forEach(function (h) { if (h.parentNode) h.parentNode.removeChild(h); });
  }, 3400);
}

function bigHeart(x, y) {
  if (!fxG) return;
  const h = heart(fxG, x, y, 34, '#E8504B', 0, 'pop-heart');
  setTimeout(function () { if (h.parentNode) h.parentNode.removeChild(h); }, 2400);
}

/* ----- the knife ----- */
function buildKnife(g) {
  el('path', { d: rr(-10, -9, 122, 18, 9), fill: '#E8EEF7', stroke: '#B9C6D8', 'stroke-width': 2.2 }, g);
  el('path', { d: 'M -8 2 L 110 2', stroke: '#FFFFFF', 'stroke-width': 3, 'stroke-linecap': 'round', opacity: 0.85 }, g);
  el('circle', { cx: 115, cy: 0, r: 8.5, fill: '#C9CFDA' }, g);
  el('path', { d: rr(122, -11, 52, 22, 10), fill: '#8B5E46', stroke: '#6E4632', 'stroke-width': 2 }, g);
  heart(g, 148, 0, 7, '#F2A0BE', 0, '');
}

function addCutLine(x) {
  const ln = el('line', {
    x1: x, y1: 438, x2: x, y2: 792,
    stroke: '#FFFFFF', 'stroke-width': 3.4, 'stroke-dasharray': '9 8',
    'stroke-linecap': 'round', 'class': 'cut-line'
  }, cutLinesG);
  ln.style.opacity = '0';
  requestAnimationFrame(function () { ln.style.opacity = '0.95'; });
}

/* ----- disco ball + multi-angle cake showcase before cutting ----- */
let discoBuilt = false;
function buildDiscoStage() {
  if (discoBuilt) return;
  discoBuilt = true;
  const ball = $('discoBall');
  if (ball) {
    let s = '<svg viewBox="0 0 120 120" aria-hidden="true">';
    s += '<defs><radialGradient id="dbBase" cx="38%" cy="32%" r="65%">';
    s += '<stop offset="0%" stop-color="#FFFFFF"/><stop offset="45%" stop-color="#D7E2F7"/><stop offset="100%" stop-color="#7685B4"/>';
    s += '</radialGradient><clipPath id="dbClip"><circle cx="60" cy="60" r="50"/></clipPath></defs>';
    s += '<circle cx="60" cy="8" r="5" fill="none" stroke="#E8EEF9" stroke-width="2.5"/>';
    s += '<circle cx="60" cy="60" r="50" fill="url(#dbBase)"/>';
    s += '<g clip-path="url(#dbClip)">';
    const tileCols = ['#FFFFFF', '#E6EEFF', '#FDE2E4', '#FFF3B8', '#C6D8FA', '#E5DCFA'];
    for (let r = 0; r < 8; r++) {
      const y = 12 + r * 12;
      const cols = r < 2 || r > 5 ? 7 : 9;
      const w = 102 / cols;
      for (let c = 0; c < cols; c++) {
        const x = 9 + c * w;
        const col = tileCols[(r * 3 + c * 2) % tileCols.length];
        const op = ((r + c) % 3 === 0) ? 0.85 : 0.42;
        const cls = ((r + c) % 4 === 0) ? ' class="disco-shimmer"' : '';
        const del = (((r * 5 + c) % 7) * -0.35).toFixed(2);
        s += '<rect x="' + (x + 0.8).toFixed(1) + '" y="' + (y + 0.8).toFixed(1) + '" width="' + (w - 1.6).toFixed(1) + '" height="10.4" rx="1.6" fill="' + col + '" opacity="' + op + '"' + cls + (cls ? ' style="animation-delay:' + del + 's"' : '') + '/>';
      }
    }
    s += '<ellipse cx="42" cy="36" rx="18" ry="11" fill="#FFFFFF" opacity="0.45" transform="rotate(-24 42 36)"/>';
    s += '</g>';
    s += '<circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="2"/>';
    s += '</svg>';
    ball.innerHTML = s;
  }
  const spots = $('discoSpots');
  if (spots) {
    spots.innerHTML = '';
    const spotCols = ['#FFE08A', '#F2A0BE', '#8FB6EF', '#8ED08B', '#B49AE6', '#FFFFFF'];
    for (let i = 0; i < 20; i++) {
      const d = document.createElement('div');
      d.className = 'disco-spot';
      d.style.left = Math.round(rand(6, 94)) + '%';
      d.style.top = Math.round(rand(12, 88)) + '%';
      d.style.setProperty('--sz', Math.round(rand(8, 22)) + 'px');
      d.style.setProperty('--c', spotCols[i % spotCols.length]);
      d.style.setProperty('--dx', Math.round(rand(-28, 28)) + 'px');
      d.style.setProperty('--dy', Math.round(rand(-22, 22)) + 'px');
      d.style.setProperty('--dur', rand(2.2, 4.0).toFixed(2) + 's');
      d.style.setProperty('--del', (-rand(0, 3)).toFixed(2) + 's');
      spots.appendChild(d);
    }
  }
}

function renderShowcaseAngle(angle) {
  const svg = $('showcaseSvg');
  if (!svg) return;
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  const defs = el('defs', {}, svg);
  const shSponge = el('linearGradient', { id: 'shSpongeGrad', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FCE49A' }, shSponge);
  el('stop', { offset: '30%', 'stop-color': '#F6D77E' }, shSponge);
  el('stop', { offset: '100%', 'stop-color': '#E4B147' }, shSponge);
  const shCream = el('linearGradient', { id: 'shCreamGrad', x1: '0%', y1: '0%', x2: '100%', y2: '12%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFFFFF' }, shCream);
  el('stop', { offset: '45%', 'stop-color': '#FFFAEB' }, shCream);
  el('stop', { offset: '100%', 'stop-color': '#EFE0C1' }, shCream);
  const shPlate = el('linearGradient', { id: 'shPlateGrad', x1: '0%', y1: '0%', x2: '100%', y2: '0%' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFFFFF' }, shPlate);
  el('stop', { offset: '60%', 'stop-color': '#FEFCF3' }, shPlate);
  el('stop', { offset: '100%', 'stop-color': '#EDE9D8' }, shPlate);

  const pal = { sponge: 'url(#shSpongeGrad)', cream: 'url(#shCreamGrad)', plate: 'url(#shPlateGrad)' };
  const g = el('g', { transform: 'translate(400 640) scale(1.2) translate(-400 -655)' }, svg);
  const CREAM = '#FFFAEB', CREAM_SH = '#F1E2C6', SPONGE = '#F5D57C', SPONGE_DK = '#E9BC5A';

  if (angle === 'front') {
    drawPlate(g, pal);
    drawCakeBase(g, pal);
    drawDome(g, pal);
    drawSprinkles(g);
    drawStrawberries(g);
  } else if (angle === 'side') {
    // 90-degree side profile: deeper curve, 3 side strawberries, thick cream band & plate rim
    el('ellipse', { cx: 400, cy: 814, rx: 256, ry: 36, fill: 'rgba(31,54,96,0.12)' }, g);
    el('ellipse', { cx: 400, cy: 800, rx: 244, ry: 46, fill: '#FEFCF3', stroke: '#AFC9EC', 'stroke-width': 3 }, g);
    el('ellipse', { cx: 400, cy: 797, rx: 202, ry: 33, fill: 'none', stroke: '#9FBEE8', 'stroke-width': 3 }, g);
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * (0.18 + 0.64 * i / 6);
      heart(g, 400 + 222 * Math.cos(a), 798 + 40 * Math.sin(a), 8.5, '#7FA6E6', 0, '');
    }
    el('ellipse', { cx: 400, cy: 794, rx: 218, ry: 22, fill: 'rgba(31,54,96,0.10)' }, g);
    el('path', { d: rr(190, 686, 420, 110, 34), fill: SPONGE, stroke: SPONGE_DK, 'stroke-width': 3 }, g);
    el('path', { d: rr(202, 616, 396, 84, 30), fill: CREAM }, g);
    for (let i = 0; i < 6; i++) el('ellipse', { cx: 248 + i * 60, cy: 694, rx: 26, ry: 15, fill: CREAM }, g);
    [262, 326, 392, 458, 524].forEach(function (x) {
      el('ellipse', { cx: x, cy: 690, rx: 25, ry: 19, fill: '#E8504B' }, g);
      el('ellipse', { cx: x, cy: 688, rx: 16, ry: 10, fill: '#F2837E' }, g);
    });
    el('path', { d: rr(218, 544, 364, 82, 28), fill: SPONGE, stroke: SPONGE_DK, 'stroke-width': 3 }, g);
    for (let i = 0; i < 5; i++) el('ellipse', { cx: 268 + i * 66, cy: 550, rx: 25, ry: 14, fill: CREAM }, g);
    el('path', { d: rr(228, 468, 344, 84, 34), fill: CREAM }, g);
    [[284, 466, 26], [352, 456, 30], [424, 456, 30], [496, 466, 26]].forEach(function (b) {
      el('ellipse', { cx: b[0], cy: b[1], rx: b[2], ry: b[2] * 0.82, fill: CREAM }, g);
    });
    [254, 314, 374, 434, 494, 546].forEach(function (x) {
      el('ellipse', { cx: x, cy: 548, rx: 23, ry: 15, fill: CREAM }, g);
    });
    drawSprinkles(g);
    strawberry(g, 272, 498, 2.05, -14);
    strawberry(g, 400, 488, 2.25, 0);
    strawberry(g, 528, 498, 2.05, 14);
  } else if (angle === 'top') {
    // bird's-eye top-down aerial view of the round cake & plate
    el('circle', { cx: 400, cy: 655, r: 262, fill: 'rgba(31,54,96,0.12)' }, g);
    el('circle', { cx: 400, cy: 645, r: 252, fill: '#FEFCF3', stroke: '#AFC9EC', 'stroke-width': 4 }, g);
    el('circle', { cx: 400, cy: 645, r: 212, fill: 'none', stroke: '#9FBEE8', 'stroke-width': 3 }, g);
    for (let i = 0; i < 12; i++) {
      const a = (Math.PI * 2 * i) / 12;
      heart(g, 400 + 232 * Math.cos(a), 645 + 232 * Math.sin(a), 9.5, '#7FA6E6', (i * 30 + 90), '');
    }
    // outer sponge & scalloped cream ring
    el('circle', { cx: 400, cy: 645, r: 194, fill: SPONGE, stroke: SPONGE_DK, 'stroke-width': 3.5 }, g);
    for (let i = 0; i < 16; i++) {
      const a = (Math.PI * 2 * i) / 16;
      el('circle', { cx: 400 + 162 * Math.cos(a), cy: 645 + 162 * Math.sin(a), r: 34, fill: CREAM }, g);
    }
    el('circle', { cx: 400, cy: 645, r: 162, fill: CREAM, stroke: CREAM_SH, 'stroke-width': 2.5 }, g);
    el('circle', { cx: 400, cy: 645, r: 118, fill: '#FFFDF6' }, g);
    // sprinkles across the top
    for (let i = 0; i < 26; i++) {
      const a = i * 2.4, r = 24 + (i * 4.4) % 95;
      const sx = 400 + r * Math.cos(a), sy = 645 + r * Math.sin(a);
      el('rect', {
        x: sx - 5.5, y: sy - 2.2, width: 11, height: 4.4, rx: 2.2,
        fill: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        transform: 'rotate(' + ((i * 37) % 180) + ' ' + sx + ' ' + sy + ')'
      }, g);
    }
    // crown of 6 smiling strawberries + center frosting swirl
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6 - Math.PI / 2;
      strawberry(g, 400 + 108 * Math.cos(a), 645 + 108 * Math.sin(a), 2.05, (i % 2 ? 7 : -7));
    }
    el('circle', { cx: 400, cy: 645, r: 28, fill: '#FFE799', stroke: '#F2C44D', 'stroke-width': 2 }, g);
    heart(g, 400, 646, 15, '#E8504B', 0, '');
  } else if (angle === 'back') {
    // back view with sweet secret icing piped on the back sponge
    drawPlate(g, pal);
    drawCakeBase(g, pal);
    // frosted banner plaque piped on the back sponge
    el('path', { d: rr(252, 712, 296, 62, 18), fill: '#FFF9EC', stroke: '#F2A0BE', 'stroke-width': 3 }, g);
    const msg = el('text', {
      x: 400, y: 751, 'text-anchor': 'middle',
      'font-family': "'Patrick Hand','Segoe Print',cursive",
      'font-size': 28, fill: '#E8504B'
    }, g);
    msg.textContent = 'Made with love';
    heart(g, 282, 743, 8.5, '#F2A0BE', -10, '');
    heart(g, 518, 743, 8.5, '#F2A0BE', 10, '');
    drawDome(g, pal);
    drawSprinkles(g);
    strawberry(g, 298, 472, 1.95, 10);
    strawberry(g, 400, 464, 2.05, -4);
    strawberry(g, 502, 472, 1.95, -10);
  }
}

function runCakeShowcase(done) {
  const wrap = $('cakeShowcase');
  const card = $('showcaseCard');
  const tag = $('showcaseTag');
  if (!wrap || !card || !tag) { done(); return; }

  const steps = [
    { angle: 'front', cls: 'ang-front', label: 'Here comes the cake!', ms: 1050 },
    { angle: 'side',  cls: 'ang-side',  label: 'Side view \u00b7 double cream layers', ms: 1200 },
    { angle: 'top',   cls: 'ang-top',   label: 'Top view \u00b7 strawberry crown', ms: 1200 },
    { angle: 'back',  cls: 'ang-back',  label: 'Back view \u00b7 secret frosting \u2665', ms: 1250 },
    { angle: 'front', cls: 'ang-front', label: 'Ready to celebrate!', ms: 650 }
  ];

  wrap.classList.add('show');
  let i = 0;

  function showStep() {
    if (i >= steps.length) {
      tag.classList.remove('on');
      wrap.classList.remove('show');
      later(done, 320);
      return;
    }
    const st = steps[i];
    if (i > 0) {
      card.classList.add('turning');
      tag.classList.remove('on');
      later(function () {
        renderShowcaseAngle(st.angle);
        card.className = 'showcase-card ' + st.cls;
        tag.textContent = st.label;
        tag.classList.add('on');
        AE.pop();
        i++;
        later(showStep, st.ms);
      }, 240);
    } else {
      renderShowcaseAngle(st.angle);
      card.className = 'showcase-card ' + st.cls;
      tag.textContent = st.label;
      tag.classList.add('on');
      AE.sparkle();
      i++;
      later(showStep, st.ms);
    }
  }
  showStep();
}

function runDiscoParty(done) {
  document.body.classList.add('disco-mode');
  if (dip) dip.outer.classList.add('party-dance', 'offer-r');
  if (kom) kom.outer.classList.add('party-dance', 'offer-l');
  showBanner('Mini party time!', 3600);
  AE.confetti();
  AE.chime();
  AE.crowd(3.4, true);
  confettiBurst(34);
  heartFloat(220, 560, 5);
  heartFloat(580, 560, 5);
  popText(400, 390, 'Woohoo!', 38, '#FFE08A');

  later(function () {
    if (dip) { dip.outer.classList.remove('offer-r'); dip.outer.classList.add('offer-l'); }
    if (kom) { kom.outer.classList.remove('offer-l'); kom.outer.classList.add('offer-r'); }
    AE.confetti();
    confettiBurst(24);
    popText(240, 460, '\u266a', 36, '#F2A0BE');
    popText(560, 460, '\u266b', 36, '#8FB6EF');
  }, 1500);

  later(function () {
    if (dip) dip.outer.classList.remove('offer-l', 'party-dance');
    if (kom) kom.outer.classList.remove('offer-r', 'party-dance');
    document.body.classList.remove('disco-mode');
    showBanner('Back to normal — cake cutting time!', 2400);
  }, 3900);

  later(done, 4850);
}

/* ----- building the cutting stage ----- */
function buildPartyScene() {
  const svg = $('scene');
  const defs = svg.querySelector('defs');

  // static snapshot of the decorated cake (no candles, no scroll)
  const snap = el('g', { id: 'cakeArtSnap' }, defs);
  const sb = el('g', {}, snap);
  drawCakeBase(sb);
  const st = el('g', {}, snap);
  drawDome(st);
  drawSprinkles(st);
  [250, 325, 400, 475, 550].forEach(function (x) {
    el('ellipse', { cx: x, cy: 480, rx: 24, ry: 12, fill: '#FFFAEB' }, st);
  });
  drawStrawberries(st);

  // same transform as the real cake, so everything lines up perfectly
  partyLayer = el('g', { transform: 'translate(400 655) scale(1.2) translate(-400 -655)' }, svg);
  drawPlate(partyLayer);
  wholeCakeUse = el('use', { href: '#cakeArtSnap' }, partyLayer);
  slicesGroup = el('g', { 'class': 'slices' }, partyLayer);
  cutLinesG = el('g', { 'class': 'cut-lines' }, partyLayer);
  knifeG = el('g', { 'class': 'knife', opacity: 0 }, partyLayer);
  buildKnife(knifeG);
  knifeG.style.transform = 'translate(880px, 250px) rotate(-30deg) scale(1.25)';

  fxG = el('g', {}, svg);
  dip = drawFriend(svg, 'dip', 100, 700);
  kom = drawFriend(svg, 'kom', 700, 700);
  hopIn(dip, 100, 700, -1);
  later(function () { AE.boing(); }, 60);
  later(function () { hopIn(kom, 700, 700, 1); AE.boing(); }, 280);
}

function startParty() {
  if (partyStarted || !letterOpen) return;
  partyStarted = true;
  partyStage = 'entering';
  clearTimers();
  letterOpen = false;
  letterOpening = false;
  stageEl.classList.remove('letter-mode', 'candle-zoom');
  $('letterVeil').classList.remove('on');
  cakeEl.classList.remove('open-top', 'open-bottom');
  letterScrollEl.classList.remove('write', 'unroll');
  updateLightPill();
  buildDiscoStage();
  AE.chime();
  later(function () {
    cakeEl.classList.add('cake-hidden');
    runCakeShowcase(function () {
      buildPartyScene();
      later(function () {
        runDiscoParty(function () {
          partyStage = 'ready';
          $('ppStepCut').hidden = false;
          $('ppStepFeed').hidden = true;
          $('partyPanel').classList.add('show');
        });
      }, 650);
    });
  }, 1150);
}

function cutCake() {
  if (partyStage !== 'ready') return;
  partyStage = 'cutting';
  $('partyPanel').classList.remove('show');

  const N = pieceCount;
  const x0 = 172, w = (628 - 172) / N;

  wholeCakeUse.setAttribute('visibility', 'hidden');
  while (slicesGroup.firstChild) slicesGroup.removeChild(slicesGroup.firstChild);
  sliceEls = [];
  const defs = $('scene').querySelector('defs');
  for (let i = 0; i < N; i++) {
    const cp = el('clipPath', { id: 'sliceClip' + i }, defs);
    el('rect', { x: x0 + i * w, y: 418, width: w + 0.8, height: 384 }, cp);
    const sOuter = el('g', { 'class': 'slice' }, slicesGroup);
    const sInner = el('g', { 'clip-path': 'url(#sliceClip' + i + ')' }, sOuter);
    el('use', { href: '#cakeArtSnap' }, sInner);
    sliceEls.push(sOuter);
  }

  knifeG.style.opacity = '1';
  let t = 620;
  for (let k = 1; k < N; k++) {
    const cx = x0 + k * w;
    later(function () {
      knifeG.style.transform = 'translate(' + cx + 'px, 392px) rotate(-30deg) scale(1.25)';
    }, t);
    t += 560;
    later(function () {
      knifeG.style.transform = 'translate(' + cx + 'px, 452px) rotate(-22deg) scale(1.25)';
      AE.slice();
      addCutLine(cx);
      if (partyLayer) {
        partyLayer.classList.remove('cut-bump');
        void partyLayer.getBoundingClientRect();
        partyLayer.classList.add('cut-bump');
      }
      if (fxG) {
        const sx = 400 + (cx - 400) * 1.2;
        const sy = 655 + (470 - 655) * 1.2;
        heartFloat(sx, sy, 2);
      }
    }, t);
    t += 640;
    later(function () {
      knifeG.style.transform = 'translate(' + cx + 'px, 386px) rotate(-30deg) scale(1.25)';
    }, t);
    t += 190;
  }
  later(fanOut, t + 430);
}

function fanOut() {
  knifeG.style.opacity = '0';
  const N = sliceEls.length, mid = (N - 1) / 2;
  sliceEls.forEach(function (s, i) {
    const d = i - mid;
    s.style.transform = 'translate(' + (d * 15).toFixed(1) + 'px, ' + (Math.abs(d) * -2.5).toFixed(1) + 'px) rotate(' + (d * 2.3).toFixed(2) + 'deg)';
  });
  AE.pop();
  AE.applause(2.8);
  later(function () {
    confettiBurst(26);
    AE.confetti();
    AE.chime();
    showBanner('Looks delicious!', 2600);
    partyStage = 'cut';
    $('ppStepCut').hidden = true;
    $('ppStepFeed').hidden = false;
    $('partyPanel').classList.add('show');
  }, 950);
}

/* ----- feeding: first Dipanshu feeds Komal, then she feeds him ----- */
function feedKomal() {
  if (partyStage !== 'cut') return;
  partyStage = 'feeding1';
  $('partyPanel').classList.remove('show');
  moveFriend(dip, 462, 700);
  later(function () { dip.outer.classList.add('offer-r'); AE.boing(); }, 780);
  later(function () { kom.outer.classList.add('lean-l'); }, 920);
  later(function () { showPiece(581, 655, 690, 676); }, 1080);
  later(function () { kom.outer.classList.add('eat'); }, 1800);
  later(function () { pieceBite(0.55); AE.nom(); }, 1950);
  later(function () { pieceBite(0.12, 0); AE.nom(); }, 2450);
  later(function () {
    kom.outer.classList.remove('eat');
    kom.outer.classList.add('blushed', 'yum');
    heartFloat(690, 638, 6);
    popText(706, 594, 'Yum!', 34, '#E8504B');
    removePiece();
  }, 2520);
  later(showVoiceNote, 3150);
}

function komalFeedsDipanshu() {
  partyStage = 'feeding2';
  kom.outer.classList.remove('lean-l');
  moveFriend(kom, 600, 700);
  later(function () { dip.outer.classList.remove('offer-r'); }, 100);
  later(function () { kom.outer.classList.add('offer-l'); AE.boing(); }, 780);
  later(function () { dip.outer.classList.add('lean-r'); }, 920);
  later(function () { showPiece(485, 655, 466, 676); }, 1080);
  later(function () { dip.outer.classList.add('eat'); }, 1800);
  later(function () { pieceBite(0.55); AE.nom(); }, 1950);
  later(function () { pieceBite(0.12, 0); AE.nom(); }, 2450);
  later(function () {
    dip.outer.classList.remove('eat');
    dip.outer.classList.add('blushed', 'yum');
    heartFloat(466, 638, 6);
    popText(448, 594, 'Yum!', 34, '#E8504B');
    removePiece();
  }, 2520);
  later(kissAndHug, 3300);
}

function kissAndHug() {
  partyStage = 'hug';
  dip.outer.classList.remove('lean-r', 'offer-r');
  kom.outer.classList.remove('lean-l', 'offer-l');
  moveFriend(dip, 338, 700);
  moveFriend(kom, 462, 700);
  later(function () {
    dip.outer.classList.add('hugpose', 'lean-r');
    kom.outer.classList.add('hugpose', 'lean-l');
    AE.mwah();
  }, 1200);
  later(function () {
    bigHeart(400, 545);
    popText(400, 490, 'Mwah!', 42, '#E8504B');
    heartFloat(400, 550, 10);
  }, 1550);
  later(function () {
    confettiBurst(42);
    AE.confetti();
    AE.chime();
    AE.crowd(3.6, true); // the whole room claps and cheers for the two of them
    showBanner('Happy Birthday, Dipanshu!');
    heartFloat(400, 550, 12);
  }, 2200);
  later(goOnDrive, 5600);
}

/* ----- Komal's voice note ----- */
function fmtTime(s) {
  if (!isFinite(s) || s <= 0) return '--:--';
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return m + ':' + (r < 10 ? '0' : '') + r;
}

let voiceURL = null;
function currentVoiceSrc() { return voiceURL || 'assets/audio/komal-voice-note.m4a'; }
function setVoiceNoteSource(url, label) {
  voiceURL = url;
  if (komalAudio) { try { komalAudio.src = currentVoiceSrc(); komalAudio.load(); } catch (e) {} }
  const st = $('meVoiceStatus');
  if (st) st.textContent = label || (url ? 'now playing: your own recording \u00b7 survives reloads' : 'now playing: Komal\u2019s voice note');
}
/* tiny IndexedDB so a replaced voice note survives reloads */
function idbTx(mode, fn) {
  return new Promise(function (resolve) {
    if (typeof indexedDB === 'undefined') return resolve(null);
    let rq;
    try { rq = indexedDB.open('birthdaySite', 1); } catch (e) { return resolve(null); }
    rq.onupgradeneeded = function () { try { rq.result.createObjectStore('files'); } catch (e) {} };
    rq.onerror = function () { resolve(null); };
    rq.onsuccess = function () {
      const conn = rq.result;
      try {
        const tx = conn.transaction('files', mode);
        const out = fn(tx.objectStore('files'));
        tx.oncomplete = function () {
          let v = null;
          try { v = out && 'result' in out ? out.result : null; } catch (e) {}
          resolve(v); conn.close();
        };
        tx.onerror = function () { resolve(null); conn.close(); };
      } catch (e) { resolve(null); }
    };
  });
}
function idbSet(k, v) { return idbTx('readwrite', function (st) { return st.put(v, k); }); }
function idbGet(k) { return idbTx('readonly', function (st) { return st.get(k); }); }
function idbDel(k) { return idbTx('readwrite', function (st) { return st.delete(k); }); }

function showVoiceNote() {
  const vn = $('voiceNote');
  vn.classList.add('show');
  if (!komalAudio) {
    komalAudio = new Audio(currentVoiceSrc());
    const setVnDur = function () {
      const d = komalAudio.duration;
      if (d && isFinite(d) && d > 0) $('vnTime').textContent = fmtTime(d);
    };
    komalAudio.addEventListener('loadedmetadata', setVnDur);
    komalAudio.addEventListener('durationchange', setVnDur);
    komalAudio.addEventListener('canplay', setVnDur);
    komalAudio.addEventListener('playing', setVnDur);
    komalAudio.addEventListener('timeupdate', setVnDur);
    komalAudio.addEventListener('ended', onNoteEnded);
    komalAudio.addEventListener('play', function () {
      vn.classList.add('playing');
      if (kom) kom.outer.classList.add('sing');
      setVnDur();
    });
    komalAudio.addEventListener('pause', function () {
      vn.classList.remove('playing');
      if (kom) kom.outer.classList.remove('sing');
    });
    komalAudio.addEventListener('error', function () {
      console.log('vn audio error code:', komalAudio.error && komalAudio.error.code);
      $('vnTime').textContent = '--:--';
    });
  }
  try { komalAudio.currentTime = 0; } catch (e) {}
  const p = komalAudio.play();
  if (p && p.catch) p.catch(function (e) { console.log('vn play blocked:', e && e.name); });
}

function onNoteEnded() {
  const vn = $('voiceNote');
  vn.classList.remove('playing');
  vn.classList.add('played');
  if (kom) kom.outer.classList.remove('sing');
  later(function () { vn.classList.remove('show'); }, 1600);
  later(komalFeedsDipanshu, 1050);
}

/* ============ Komal's date question + the long drive ============ */
const SAMPLE_REASONS = [
  'i love the way you are just yourself',
  'i love the way you care about everyone around you',
  'i love your jokes and the way they make me laugh',
  'i love the mole on your chin',
  'i love your eyes and would love them more when they\'ll have reflections of me'
];
const REASONS_KEY = 'reasons5';
function getReasons() {
  const out = [];
  try {
    const raw = localStorage.getItem(REASONS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (let i = 0; i < 5; i++) out.push(String(arr[i] || SAMPLE_REASONS[i] || ''));
        return out;
      }
    }
  } catch (e) {}
  return SAMPLE_REASONS.slice();
}

const DR = { F0: 2200, GAP: 2400, N: 5, CSX: 490, VMAX: 480, ACC: 300, BRK: 640, FRIC: 105, VREV: 250, RACC: 260 };
const FINALE_X = DR.F0 + DR.N * DR.GAP;
const CAM_MAX = FINALE_X - 620;
const FLYER_ACCENTS = ['#E8504B', '#7FA6E6', '#F2A0BE', '#8ED08B', '#F6C955', '#B49AE6'];
const drive = {
  on: false, built: false, camX: 0, speed: 0,
  gas: false, rev: false, brake: false, steerL: false, steerR: false,
  steer: 0, laneY: 0, spin: 0, passed: 0,
  finale: false, editorOpen: false, hinted: false,
  t: 0, last: 0
};
let DL = null, flyerRows = [], carRefs = null, gaugeRefs = null;
let driveSvg = null, exhaustG = null, exhaustPuffs = [], exhaustClock = 0;
let streakG = null, driveFxG = null, wheelRotG = null;
let meteors = [], meteorClock = 2.4;

/* ----- round avatars (Komal also appears in the voice-note bubble) ----- */
function komalAvatarSVG() {
  return '<svg viewBox="0 0 60 60">' +
    '<circle cx="30" cy="32" r="26" fill="#F6DFAE"/>' +
    '<circle cx="12" cy="14" r="8" fill="#F3D49A"/><circle cx="12" cy="14" r="4" fill="#F5B8C4"/>' +
    '<circle cx="48" cy="14" r="8" fill="#F3D49A"/><circle cx="48" cy="14" r="4" fill="#F5B8C4"/>' +
    '<path d="M 6 30 C 6 10 20 6 30 6 C 40 6 54 10 54 30 C 46 20 38 17 30 17 C 22 17 14 20 6 30 Z" fill="#5B4632"/>' +
    '<path d="M 12 8 L 4 3 L 4 13 Z" fill="#E8504B"/><path d="M 12 8 L 20 3 L 20 13 Z" fill="#E8504B"/><circle cx="12" cy="8" r="2.6" fill="#C93A36"/>' +
    '<circle cx="21" cy="32" r="3.6" fill="#4A3728"/><circle cx="39" cy="32" r="3.6" fill="#4A3728"/>' +
    '<ellipse cx="13" cy="38" rx="4.5" ry="3" fill="#F798A0" opacity="0.85"/><ellipse cx="47" cy="38" rx="4.5" ry="3" fill="#F798A0" opacity="0.85"/>' +
    '<ellipse cx="30" cy="36" rx="3" ry="2.2" fill="#E08E7E"/>' +
    '<path d="M 26 42 Q 30 45.5 34 42" stroke="#B98A5E" stroke-width="2" fill="none" stroke-linecap="round"/>' +
    '</svg>';
}
function dipanshuAvatarSVG() {
  return '<svg viewBox="0 0 60 60">' +
    '<circle cx="30" cy="32" r="26" fill="#F6DFAE"/>' +
    '<circle cx="12" cy="14" r="8" fill="#F3D49A"/><circle cx="12" cy="14" r="4" fill="#F5B8C4"/>' +
    '<circle cx="48" cy="14" r="8" fill="#F3D49A"/><circle cx="48" cy="14" r="4" fill="#F5B8C4"/>' +
    '<path d="M 6 30 C 6 10 20 6 30 6 C 40 6 54 10 54 30 C 44 21 37 18 30 18 C 23 18 16 21 6 30 Z" fill="#4A3728"/>' +
    '<path d="M 17 10 L 13 3 L 23 7 Z" fill="#4A3728"/><path d="M 30 7 L 31 1 L 38 6 Z" fill="#4A3728"/>' +
    '<circle cx="21" cy="32" r="3.6" fill="#4A3728"/><circle cx="39" cy="32" r="3.6" fill="#4A3728"/>' +
    '<ellipse cx="13" cy="38" rx="4.5" ry="3" fill="#F5C0A2" opacity="0.9"/><ellipse cx="47" cy="38" rx="4.5" ry="3" fill="#F5C0A2" opacity="0.9"/>' +
    '<ellipse cx="30" cy="36" rx="3" ry="2.2" fill="#E08E7E"/>' +
    '<path d="M 26 42 Q 30 45.5 34 42" stroke="#B98A5E" stroke-width="2" fill="none" stroke-linecap="round"/>' +
    '</svg>';
}

/* ----- world decor ----- */
function cloudPuff(parent, x, y, s) {
  const outer = el('g', { transform: 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') scale(' + s.toFixed(2) + ')' }, parent);
  const g = el('g', { 'class': 'cloud-bob' }, outer);
  g.style.animationDuration = (4 + rng() * 3).toFixed(2) + 's';
  g.style.animationDelay = (-rng() * 4).toFixed(2) + 's';
  el('ellipse', { cx: -26, cy: 8, rx: 30, ry: 20, fill: '#98A6DB', opacity: 0.8 }, g);
  el('ellipse', { cx: 24, cy: 10, rx: 34, ry: 22, fill: '#98A6DB', opacity: 0.8 }, g);
  el('ellipse', { cx: 0, cy: -6, rx: 36, ry: 26, fill: '#8C99D2' }, g);
  if (rng() < 0.5) {
    el('circle', { cx: -14, cy: -2, r: 2.6, fill: '#2E3A66', opacity: 0.45 }, g);
    el('circle', { cx: 0, cy: -2, r: 2.6, fill: '#2E3A66', opacity: 0.45 }, g);
    el('path', { d: 'M -12 4 Q -7 8 -2 4', stroke: '#2E3A66', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round', opacity: 0.45 }, g);
    el('ellipse', { cx: -21, cy: 4, rx: 5, ry: 3, fill: '#7B84C0', opacity: 0.5 }, g);
    el('ellipse', { cx: 7, cy: 4, rx: 5, ry: 3, fill: '#7B84C0', opacity: 0.5 }, g);
  }
}

function hill(parent, x, w, h, col) {
  el('path', {
    d: 'M ' + (x - w).toFixed(1) + ' 600 Q ' + x.toFixed(1) + ' ' + (600 - h).toFixed(1) + ' ' + (x + w).toFixed(1) + ' 600 Z',
    fill: col
  }, parent);
}

function tree(parent, x, s, cherry) {
  const g = el('g', { transform: 'translate(' + x.toFixed(1) + ' 596) scale(' + s.toFixed(2) + ')' }, parent);
  el('path', { d: 'M -5 0 C -6 -18 -4 -34 0 -44 C 4 -34 6 -18 5 0 Z', fill: '#6E523A' }, g);
  el('circle', { cx: 0, cy: -62, r: 26, fill: cherry ? '#C97FA0' : '#3F7D5F' }, g);
  el('circle', { cx: -17, cy: -52, r: 17, fill: cherry ? '#D692B0' : '#4C9070' }, g);
  el('circle', { cx: 16, cy: -54, r: 15, fill: cherry ? '#B26A8C' : '#336B4F' }, g);
  el('circle', { cx: -6, cy: -74, r: 4, fill: cherry ? '#C94A62' : '#C7E8D2' }, g);
  if (cherry) el('circle', { cx: 12, cy: -66, r: 3, fill: '#C94A62' }, g);
}

function roadside(parent, x) {
  const k = rng();
  if (k < 0.42) {
    const col = ['#D98BA8', '#D9B45C', '#E8E2D0', '#A79AD0'][Math.floor(rng() * 4)];
    el('line', { x1: x.toFixed(1), y1: 600, x2: x.toFixed(1), y2: 591, stroke: '#3E7057', 'stroke-width': 2 }, parent);
    for (let p = 0; p < 5; p++) {
      const a = p * Math.PI * 2 / 5;
      el('circle', { cx: (x + 3.2 * Math.cos(a)).toFixed(1), cy: (589 + 3.2 * Math.sin(a)).toFixed(1), r: 2.2, fill: col }, parent);
    }
    el('circle', { cx: x.toFixed(1), cy: 589, r: 1.7, fill: '#D9B45C' }, parent);
  } else if (k < 0.72) {
    el('path', {
      d: 'M ' + (x - 7).toFixed(1) + ' 599 Q ' + (x - 5).toFixed(1) + ' 590 ' + (x - 2).toFixed(1) + ' 599' +
         ' M ' + x.toFixed(1) + ' 599 Q ' + (x + 2).toFixed(1) + ' 588 ' + (x + 4).toFixed(1) + ' 599' +
         ' M ' + (x + 6).toFixed(1) + ' 599 Q ' + (x + 8).toFixed(1) + ' 591 ' + (x + 10).toFixed(1) + ' 599',
      stroke: '#3E7057', 'stroke-width': 2.2, fill: 'none', 'stroke-linecap': 'round'
    }, parent);
  } else {
    el('circle', { cx: x.toFixed(1), cy: 592, r: 9, fill: '#3E7057' }, parent);
    el('circle', { cx: (x + 9).toFixed(1), cy: 594, r: 6.5, fill: '#4A8063' }, parent);
  }
}

/* ----- night street lamps: one shines on every flyer ----- */
function nightLamp(parent, hx, hy, poleDx, spread) {
  const px = hx + poleDx;
  el('ellipse', { cx: px, cy: 600, rx: 15, ry: 5.5, fill: '#2E3860' }, parent);
  el('rect', { x: px - 4.5, y: hy + 6, width: 9, height: 600 - hy - 6, rx: 4, fill: '#3A4468' }, parent);
  el('path', { d: 'M ' + px + ' ' + (hy + 10) + ' Q ' + (px - poleDx * 0.55).toFixed(1) + ' ' + (hy - 18) + ' ' + hx + ' ' + hy, stroke: '#3A4468', 'stroke-width': 7, fill: 'none', 'stroke-linecap': 'round' }, parent);
  el('path', {
    d: 'M ' + (hx - 11) + ' ' + (hy + 5) + ' L ' + (hx + 11) + ' ' + (hy + 5) + ' L ' + (hx + spread) + ' 600 L ' + (hx - spread) + ' 600 Z',
    fill: 'url(#coneGrad)'
  }, parent);
  el('ellipse', { cx: hx - 8, cy: 642, rx: spread + 6, ry: 17, fill: 'rgba(255,226,150,0.13)' }, parent);
  el('circle', { cx: hx, cy: hy, r: 30, fill: 'url(#lampGlow)' }, parent);
  el('ellipse', { cx: hx, cy: hy, rx: 13, ry: 9, fill: '#FFE9A8', stroke: '#3A4468', 'stroke-width': 3 }, parent);
}

/* ----- the flyers: one per reason, evenly spaced, pinned on roadside boards ----- */
function wrapReason(text, maxW) {
  const c = wrapReason._ctx || (wrapReason._ctx = document.createElement('canvas').getContext('2d'));
  const s = String(text || '');
  if (!s) return [''];
  const long = s.length > 84;
  const size = long ? 16 : 19;
  const w = long ? 160 : 152;
  c.font = size + 'px "Patrick Hand", cursive';
  if (c.measureText(s).width <= w) return [s];
  const words = s.split(/\s+/);
  const lines = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const test = line ? line + ' ' + words[i] : words[i];
    if (c.measureText(test).width > w && line) { lines.push(line); line = words[i]; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines.slice(0, 5);
}

function updateFlyerText(i, text) {
  const row = flyerRows[i];
  if (!row) return;
  while (row.linesG.firstChild) row.linesG.removeChild(row.linesG.firstChild);
  const lines = wrapReason(text, 152);
  lines.forEach(function (ln, k) {
    const t = el('text', {
      x: 0, y: 450 + k * 23, 'text-anchor': 'middle',
      'font-family': "'Patrick Hand','Segoe Print',cursive",
      'font-size': lines.length > 3 ? 16 : 19, fill: '#5B4632'
    }, row.linesG);
    t.textContent = ln;
  });
}

function buildFlyer(parent, wx, i, reason) {
  const accent = FLYER_ACCENTS[i % FLYER_ACCENTS.length];
  const outer = el('g', { transform: 'translate(' + wx + ' 0)' }, parent);
  el('ellipse', { cx: 0, cy: 445, rx: 168, ry: 190, fill: 'url(#flyerGlow)' }, outer);
  el('ellipse', { cx: 0, cy: 598, rx: 34, ry: 10, fill: '#3E7057' }, outer);
  el('rect', { x: -7, y: 330, width: 14, height: 272, rx: 5, fill: '#A9805A', stroke: '#8A6238', 'stroke-width': 2.5 }, outer);
  el('rect', { x: -7, y: 330, width: 5, height: 272, fill: '#97714E' }, outer);
  const board = el('g', { 'class': 'flyer-board', transform: 'rotate(' + (rng() * 4.4 - 2.2).toFixed(2) + ' 0 430)' }, outer);
  el('path', { d: rr(-106, 330, 212, 222, 12), fill: '#C89B6B', stroke: '#A97C4F', 'stroke-width': 3 }, board);
  el('path', { d: rr(-106, 330, 212, 10, 5), fill: '#D8AF7F' }, board);
  el('circle', { cx: -96, cy: 344, r: 3, fill: '#8A6238' }, board);
  el('circle', { cx: 96, cy: 344, r: 3, fill: '#8A6238' }, board);
  const paper = el('g', { transform: 'translate(' + (rng() * 6 - 3).toFixed(1) + ' ' + (rng() * 4 - 2).toFixed(1) + ')' }, board);
  el('path', { d: rr(-92, 344, 184, 196, 7), fill: '#FFFDF4', stroke: '#E4D7B8', 'stroke-width': 2 }, paper);
  el('rect', { x: -82, y: 336, width: 42, height: 17, rx: 3, fill: '#F9E7AC', opacity: 0.72, transform: 'rotate(-8 -61 344)' }, paper);
  el('rect', { x: 40, y: 336, width: 42, height: 17, rx: 3, fill: '#F9E7AC', opacity: 0.72, transform: 'rotate(8 61 344)' }, paper);
  el('circle', { cx: 0, cy: 352, r: 4.5, fill: accent }, paper);
  const mast = el('text', {
    x: 0, y: 378, 'text-anchor': 'middle',
    'font-family': "'Patrick Hand','Segoe Print',cursive",
    'font-size': 17, fill: accent
  }, paper);
  mast.textContent = '5 reasons I love you';
  const num = el('text', {
    x: 0, y: 410, 'text-anchor': 'middle',
    'font-family': "'Baloo 2','Trebuchet MS',sans-serif",
    'font-weight': 800, 'font-size': 30, fill: '#5B4632'
  }, paper);
  num.textContent = 'No. ' + (i + 1);
  heart(paper, 0, 424, 6, accent, 0, '');
  const linesG = el('g', {}, paper);
  flyerRows.push({ wx: wx, board: board, linesG: linesG, accent: accent, passed: false });
  updateFlyerText(i, reason);
}

function buildFinale(parent) {
  const g = el('g', { transform: 'translate(' + FINALE_X + ' 0)' }, parent);
  el('rect', { x: -206, y: 320, width: 14, height: 282, rx: 6, fill: '#B98A5E', stroke: '#9A6F49', 'stroke-width': 2.5 }, g);
  el('rect', { x: 192, y: 320, width: 14, height: 282, rx: 6, fill: '#B98A5E', stroke: '#9A6F49', 'stroke-width': 2.5 }, g);
  el('path', { d: 'M -199 336 Q 0 372 199 336', stroke: '#8A6238', 'stroke-width': 2.5, fill: 'none' }, g);
  const LCOLS = ['#F2A0BE', '#8FB6EF', '#F6C955', '#8ED08B', '#B49AE6'];
  for (let k = 1; k <= 9; k++) {
    const t = k / 10;
    const lx = -199 + 398 * t;
    const ly = (1 - t) * (1 - t) * 336 + 2 * t * (1 - t) * 372 + t * t * 336 + 5;
    el('circle', { cx: lx.toFixed(1), cy: ly.toFixed(1), r: 4.5, fill: LCOLS[k % LCOLS.length] }, g);
  }
  el('path', { d: rr(-226, 380, 452, 92, 18), fill: '#E8504B', stroke: '#C93A36', 'stroke-width': 3 }, g);
  el('path', { d: rr(-226, 380, 452, 14, 7), fill: '#F0605C' }, g);
  const t1 = el('text', {
    x: 0, y: 424, 'text-anchor': 'middle',
    'font-family': "'Patrick Hand','Segoe Print',cursive",
    'font-size': 34, fill: '#FFF9EC'
  }, g);
  t1.textContent = '\u2026and a million more';
  const t2 = el('text', {
    x: 0, y: 454, 'text-anchor': 'middle',
    'font-family': "'Patrick Hand','Segoe Print',cursive",
    'font-size': 20, fill: '#FFE3C8'
  }, g);
  t2.textContent = 'reasons to keep driving with you';
  heart(g, -199, 300, 10, '#F2A0BE', -8, '');
  heart(g, 199, 300, 10, '#F2A0BE', 8, '');
  el('ellipse', { cx: -206, cy: 600, rx: 30, ry: 9, fill: '#3E7057' }, g);
  el('ellipse', { cx: 206, cy: 600, rx: 30, ry: 9, fill: '#3E7057' }, g);
}

/* ----- the cute convertible: Dipanshu drives, Komal rides, Coco & Kyne on the back seat ----- */
function carWheel(tilt, cx, cy) {
  const g = el('g', {}, tilt);
  el('circle', { cx: cx, cy: cy, r: 26, fill: '#4A3728', stroke: '#2E2418', 'stroke-width': 2.5 }, g);
  const spin = el('g', {}, g);
  el('circle', { cx: cx, cy: cy, r: 15.5, fill: '#F2E3C4' }, spin);
  el('path', {
    d: 'M ' + (cx - 12) + ' ' + cy + ' H ' + (cx + 12) + ' M ' + cx + ' ' + (cy - 12) + ' V ' + (cy + 12) +
       ' M ' + (cx - 8.5) + ' ' + (cy - 8.5) + ' L ' + (cx + 8.5) + ' ' + (cy + 8.5),
    stroke: '#C9A96B', 'stroke-width': 3.4, 'stroke-linecap': 'round'
  }, spin);
  el('circle', { cx: cx, cy: cy, r: 4.5, fill: '#C93A36' }, spin);
  return spin;
}

function buildCar() {
  const car = el('g', { 'class': 'drive-car' }, driveSvg);
  const tilt = el('g', {}, car);
  carRefs = { car: car, tilt: tilt };

  // heart balloon tied to the tail
  const bG = el('g', { transform: 'translate(-160 0)' }, tilt);
  el('path', { d: 'M -2 612 Q -18 566 -12 522', stroke: '#FFFFFF', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round', opacity: 0.9 }, bG);
  const bb = el('g', { 'class': 'balloon-bob' }, bG);
  heart(bb, -12, 508, 13, '#E8504B', -6, '');

  // night headlight beam (car keeps facing right)
  el('path', { d: 'M 158 590 L 356 546 L 356 658 L 158 624 Z', fill: 'url(#beamGrad)', opacity: 0.5 }, tilt);

  // bumpers, body, stripe
  el('path', { d: rr(-166, 616, 26, 17, 8), fill: '#FFE9C8', stroke: '#E8C98F', 'stroke-width': 2 }, tilt);
  el('path', { d: rr(150, 616, 26, 17, 8), fill: '#FFE9C8', stroke: '#E8C98F', 'stroke-width': 2 }, tilt);
  el('ellipse', { cx: -136, cy: 612, rx: 20, ry: 27, fill: '#E8504B' }, tilt);
  el('ellipse', { cx: 148, cy: 612, rx: 22, ry: 28, fill: '#E8504B' }, tilt);
  el('path', { d: rr(-140, 584, 290, 56, 24), fill: '#E8504B' }, tilt);
  el('path', { d: rr(-140, 610, 285, 12, 6), fill: '#FFF3DC', opacity: 0.92 }, tilt);
  el('path', { d: rr(-140, 578, 285, 13, 7), fill: '#C93A36' }, tilt);
  el('circle', { cx: 164, cy: 600, r: 14, fill: 'rgba(255,232,150,0.35)' }, tilt);
  el('circle', { cx: 164, cy: 600, r: 7.5, fill: '#FFE08A', stroke: '#E8C98F', 'stroke-width': 2 }, tilt);
  el('circle', { cx: -150, cy: 602, r: 12, fill: 'rgba(255,130,120,0.28)' }, tilt);
  el('circle', { cx: -150, cy: 602, r: 5, fill: '#FF9E8E' }, tilt);
  el('path', { d: 'M -6 588 L -6 636', stroke: '#C93A36', 'stroke-width': 2.5 }, tilt);
  el('path', { d: rr(4, 596, 18, 6, 3), fill: '#FFD9CF' }, tilt);
  heart(tilt, -40, 616, 7, '#FFF3DC', -8, '');

  // seats (wide back bench so Coco & Kyne sit properly)
  el('path', { d: rr(36, 528, 16, 56, 8), fill: '#C93A36' }, tilt);
  el('path', { d: rr(-66, 530, 16, 54, 8), fill: '#C93A36' }, tilt);
  el('path', { d: rr(-174, 550, 106, 40, 10), fill: '#C93A36' }, tilt);
  el('path', { d: rr(-174, 550, 13, 40, 7), fill: '#A83A32' }, tilt);

  /* --- Kyne the cat (back seat, next to Coco) --- */
  const kyne = el('g', { transform: 'translate(0 12)' }, tilt);
  el('path', { d: 'M -158 566 Q -172 562 -170 546 Q -169 537 -160 541', stroke: '#E8A96F', 'stroke-width': 5.5, fill: 'none', 'stroke-linecap': 'round', 'class': 'cat-tail' }, kyne);
  el('ellipse', { cx: -146, cy: 562, rx: 16, ry: 15, fill: '#F4F1EC' }, kyne);
  el('path', { d: 'M -158 528 L -154 514 L -148 526 Z', fill: '#F4F1EC' }, kyne);
  el('path', { d: 'M -156 526 L -154 519 L -150 525 Z', fill: '#F5B8C4' }, kyne);
  el('path', { d: 'M -146 525 L -142 512 L -136 526 Z', fill: '#E8A96F' }, kyne);
  el('circle', { cx: -144, cy: 536, r: 15.5, fill: '#F4F1EC' }, kyne);
  el('path', { d: 'M -154 524 Q -149 519 -144 524', stroke: '#E8A96F', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' }, kyne);
  el('path', { d: 'M -152 535 Q -149 532 -146 535', stroke: '#4A3728', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, kyne);
  el('path', { d: 'M -141 535 Q -138 532 -135 535', stroke: '#4A3728', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, kyne);
  el('path', { d: 'M -146 540 L -142 540 L -144 543 Z', fill: '#F0917E' }, kyne);
  el('path', { d: 'M -158 539 L -166 537 M -158 542 L -165 544 M -132 539 L -126 537', stroke: '#C9C2B4', 'stroke-width': 1.3, 'stroke-linecap': 'round' }, kyne);

  /* --- Coco the golden labrador (back seat) --- */
  const coco = el('g', { transform: 'translate(0 12)' }, tilt);
  el('path', { d: 'M -124 560 Q -136 552 -132 538 Q -129 530 -121 535', stroke: '#D9A75E', 'stroke-width': 8, fill: 'none', 'stroke-linecap': 'round', 'class': 'pet-tail' }, coco);
  el('ellipse', { cx: -100, cy: 556, rx: 26, ry: 24, fill: '#EDC98F' }, coco);
  el('ellipse', { cx: -112, cy: 580, rx: 6.5, ry: 4.5, fill: '#F7E7C8' }, coco);
  el('ellipse', { cx: -96, cy: 580, rx: 6.5, ry: 4.5, fill: '#F7E7C8' }, coco);
  el('ellipse', { cx: -116, cy: 508, rx: 7, ry: 14, fill: '#D9A75E', transform: 'rotate(-18 -116 508)' }, coco);
  el('ellipse', { cx: -86, cy: 508, rx: 7, ry: 14, fill: '#D9A75E', transform: 'rotate(14 -86 508)' }, coco);
  el('circle', { cx: -101, cy: 516, r: 22, fill: '#EDC98F' }, coco);
  el('ellipse', { cx: -95, cy: 524, rx: 11, ry: 8.5, fill: '#F7E7C8' }, coco);
  el('circle', { cx: -91, cy: 519, r: 3.2, fill: '#6E4632' }, coco);
  el('circle', { cx: -108, cy: 511, r: 2.8, fill: '#4A3728' }, coco);
  el('circle', { cx: -96, cy: 511, r: 2.8, fill: '#4A3728' }, coco);
  el('circle', { cx: -107.2, cy: 510.2, r: 0.9, fill: '#FFFFFF' }, coco);
  el('circle', { cx: -95.2, cy: 510.2, r: 0.9, fill: '#FFFFFF' }, coco);
  el('ellipse', { cx: -90, cy: 531, rx: 4, ry: 6, fill: '#F0917E', 'class': 'tongue-out' }, coco);
  el('path', { d: 'M -116 535 Q -101 542 -86 535', stroke: '#E8504B', 'stroke-width': 3.5, fill: 'none' }, coco);
  heart(coco, -101, 544, 4.5, '#FFE08A', 0, '');

  // tiny seatbelts: everyone rides safely
  el('path', { d: 'M -118 550 L -80 582', stroke: '#7FA6E6', 'stroke-width': 6.5, 'stroke-linecap': 'round', opacity: 0.95 }, tilt);
  el('circle', { cx: -99, cy: 566, r: 4.5, fill: '#F6C955', stroke: '#FFF9EC', 'stroke-width': 2 }, tilt);
  el('path', { d: 'M -154 562 L -133 584', stroke: '#E8504B', 'stroke-width': 5, 'stroke-linecap': 'round', opacity: 0.95 }, tilt);
  el('circle', { cx: -143, cy: 573, r: 3.6, fill: '#F6C955', stroke: '#FFF9EC', 'stroke-width': 1.8 }, tilt);

  /* --- Komal (passenger, tucked into her seat) --- */
  const komC = el('g', { transform: 'translate(0 26)' }, tilt);
  el('path', { d: 'M -44 522 C -50 548 -48 562 -42 566 C -36 552 -38 534 -36 522 Z', fill: '#5B4632' }, komC);
  el('path', { d: 'M 0 522 C 6 548 4 562 -2 566 C -8 552 -6 534 -8 522 Z', fill: '#5B4632' }, komC);
  el('ellipse', { cx: -22, cy: 548, rx: 24, ry: 20, fill: '#F2A0BE' }, komC);
  el('circle', { cx: -22, cy: 512, r: 24, fill: '#F6DFAE' }, komC);
  el('path', { d: 'M -46 516 C -46 490 -34 484 -22 484 C -10 484 2 490 2 516 C -4 502 -12 498 -22 498 C -32 498 -40 502 -46 516 Z', fill: '#5B4632' }, komC);
  el('path', { d: 'M -36 494 L -44 486 L -44 502 Z', fill: '#E8504B' }, komC);
  el('path', { d: 'M -36 494 L -28 486 L -28 502 Z', fill: '#E8504B' }, komC);
  el('circle', { cx: -36, cy: 494, r: 3.4, fill: '#C93A36' }, komC);
  el('circle', { cx: -14, cy: 510, r: 3.1, fill: '#4A3728' }, komC);
  el('circle', { cx: -28, cy: 510, r: 3.1, fill: '#4A3728' }, komC);
  el('circle', { cx: -13.2, cy: 509, r: 1, fill: '#FFFFFF' }, komC);
  el('circle', { cx: -27.2, cy: 509, r: 1, fill: '#FFFFFF' }, komC);
  el('ellipse', { cx: -38, cy: 518, rx: 5, ry: 3.2, fill: '#F798A0', opacity: 0.85 }, komC);
  el('ellipse', { cx: -8, cy: 518, rx: 5, ry: 3.2, fill: '#F798A0', opacity: 0.85 }, komC);
  el('path', { d: 'M -26 521 Q -22 525 -18 521', stroke: '#B98A5E', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round' }, komC);

  /* --- Dipanshu (driver, tucked into his seat) --- */
  const dipC = el('g', { transform: 'translate(0 26)' }, tilt);
  el('ellipse', { cx: 64, cy: 548, rx: 27, ry: 21, fill: '#6FA8E6' }, dipC);
  el('circle', { cx: 64, cy: 510, r: 25, fill: '#F6DFAE' }, dipC);
  el('path', { d: 'M 40 514 C 39 490 50 482 64 482 C 78 482 89 490 88 514 C 82 500 76 504 72 494 C 66 502 58 500 54 492 C 50 502 44 502 40 514 Z', fill: '#4A3728' }, dipC);
  el('circle', { cx: 58, cy: 508, r: 3.2, fill: '#4A3728' }, dipC);
  el('circle', { cx: 74, cy: 508, r: 3.2, fill: '#4A3728' }, dipC);
  el('circle', { cx: 58.8, cy: 507, r: 1, fill: '#FFFFFF' }, dipC);
  el('circle', { cx: 74.8, cy: 507, r: 1, fill: '#FFFFFF' }, dipC);
  el('ellipse', { cx: 48, cy: 517, rx: 5, ry: 3.2, fill: '#F5C0A2', opacity: 0.9 }, dipC);
  el('ellipse', { cx: 82, cy: 517, rx: 5, ry: 3.2, fill: '#F5C0A2', opacity: 0.9 }, dipC);
  el('path', { d: 'M 59 518 Q 66 525 73 518', stroke: '#B98A5E', 'stroke-width': 2.6, fill: 'none', 'stroke-linecap': 'round' }, dipC);
  el('path', { d: 'M 86 546 Q 98 542 104 531', stroke: '#6FA8E6', 'stroke-width': 9, fill: 'none', 'stroke-linecap': 'round' }, dipC);

  // windshield + mirror
  el('path', { d: 'M 118 584 L 110 528 L 124 528 L 138 584 Z', fill: 'rgba(255,255,255,0.22)', stroke: '#C93A36', 'stroke-width': 3.2, 'stroke-linejoin': 'round' }, tilt);
  el('path', { d: 'M 99 531 L 111 541', stroke: '#C93A36', 'stroke-width': 3 }, tilt);
  el('path', { d: rr(88, 522, 12, 9, 3), fill: '#C93A36' }, tilt);

  // soft shadow under the car
  el('ellipse', { cx: 0, cy: 668, rx: 152, ry: 9, fill: 'rgba(8, 12, 34, 0.45)' }, tilt);

  // steering wheel in Dipanshu's hands
  const cwr = el('g', {}, tilt);
  const cwRot = el('g', {}, cwr);
  el('circle', { cx: 104, cy: 554, r: 12, fill: 'none', stroke: '#5B4632', 'stroke-width': 4.5 }, cwRot);
  el('path', { d: 'M 104 542 L 104 554 M 94 560 L 104 554 L 114 560', stroke: '#5B4632', 'stroke-width': 3.4, 'stroke-linecap': 'round' }, cwRot);
  el('circle', { cx: 104, cy: 554, r: 4, fill: '#E8504B' }, cwRot);
  carRefs.cw = cwRot;
  el('circle', { cx: 104, cy: 556, r: 6, fill: '#F6DFAE' }, tilt);

  // wheels + fenders
  carRefs.wr = carWheel(tilt, -98, 644);
  carRefs.wf = carWheel(tilt, 118, 644);
  el('path', { d: 'M -130 642 A 32 32 0 0 1 -66 642 Z', fill: '#C93A36' }, tilt);
  el('path', { d: 'M 86 642 A 32 32 0 0 1 150 642 Z', fill: '#C93A36' }, tilt);

  // tiny polaroid of Dipanshu tucked by the mirror, swinging with the ride
  const mph = el('g', { transform: 'translate(96 532)' }, tilt);
  const swing = el('g', { 'class': 'mirror-swing' }, mph);
  el('path', { d: 'M 0 0 Q -2.5 5 -1 9.5', stroke: '#E8C98F', 'stroke-width': 1.6, fill: 'none' }, swing);
  el('path', { d: rr(-11, 9.5, 22, 20, 2.5), fill: '#FFF9EC', stroke: '#E8C98F', 'stroke-width': 1.5 }, swing);
  const mcp = el('clipPath', { id: 'dvMirrorClip' }, swing);
  el('rect', { x: -8.5, y: 12, width: 17, height: 13.5 }, mcp);
  el('image', { x: -8.5, y: 12, width: 17, height: 13.5, href: 'assets/photos/dipanshu-2.jpg', 'clip-path': 'url(#dvMirrorClip)', preserveAspectRatio: 'xMidYMin slice' }, swing);
}

/* ----- assemble the whole drive world: a cosy night ride ----- */
function buildDriveScene() {
  driveSvg = $('driveSvg');
  const WORLD = FINALE_X + 1200;
  const defs = el('defs', {}, driveSvg);
  const sky = el('linearGradient', { id: 'driveSky', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': '#131B40' }, sky);
  el('stop', { offset: '48%', 'stop-color': '#25346F' }, sky);
  el('stop', { offset: '80%', 'stop-color': '#3D4C96' }, sky);
  el('stop', { offset: '100%', 'stop-color': '#5E6CC4' }, sky);
  const moonGlow = el('radialGradient', { id: 'moonGlow' }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,242,205,0.5)' }, moonGlow);
  el('stop', { offset: '55%', 'stop-color': 'rgba(255,242,205,0.18)' }, moonGlow);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,242,205,0)' }, moonGlow);
  const lampGlow = el('radialGradient', { id: 'lampGlow' }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,230,160,0.8)' }, lampGlow);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,230,160,0)' }, lampGlow);
  const coneGrad = el('linearGradient', { id: 'coneGrad', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,226,150,0.4)' }, coneGrad);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,226,150,0)' }, coneGrad);
  const flyerGlow = el('radialGradient', { id: 'flyerGlow' }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,228,160,0.42)' }, flyerGlow);
  el('stop', { offset: '55%', 'stop-color': 'rgba(255,228,160,0.16)' }, flyerGlow);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,228,160,0)' }, flyerGlow);
  const beamGrad = el('linearGradient', { id: 'beamGrad', x1: 0, y1: 0, x2: 1, y2: 0 }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,232,160,0.55)' }, beamGrad);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,232,160,0)' }, beamGrad);
  el('rect', { x: 0, y: 0, width: 1000, height: 600, fill: 'url(#driveSky)' }, driveSvg);

  DL = {};

  // twinkling stars (slow parallax layer)
  DL.star = el('g', {}, driveSvg);
  for (let x = 12; x < 3400; x += 46) {
    const st = el('circle', {
      cx: (x + rng() * 36 - 18).toFixed(1), cy: (85 + rng() * 265).toFixed(1),
      r: (1.1 + rng() * 1.6).toFixed(2), fill: '#FFF7E0', 'class': 'star'
    }, DL.star);
    st.style.animationDuration = (1.7 + rng() * 2.6).toFixed(2) + 's';
    st.style.animationDelay = (-rng() * 3).toFixed(2) + 's';
  }
  for (let k = 0; k < 14; k++) {
    const sp = el('path', {
      d: 'M 0 -7.5 L 2 -2 L 7.5 0 L 2 2 L 0 7.5 L -2 2 L -7.5 0 L -2 -2 Z',
      fill: '#FFF3D0', 'class': 'star',
      transform: 'translate(' + (rng() * 3300).toFixed(1) + ' ' + (95 + rng() * 245).toFixed(1) + ') scale(' + (0.7 + rng() * 0.8).toFixed(2) + ')'
    }, DL.star);
    sp.style.animationDuration = (2 + rng() * 2.4).toFixed(2) + 's';
    sp.style.animationDelay = (-rng() * 3).toFixed(2) + 's';
  }

  // shooting stars (screen space, spawned over time)
  DL.meteor = el('g', {}, driveSvg);

  // sleepy moon
  DL.moon = el('g', {}, driveSvg);
  const moonG = el('g', { transform: 'translate(760 302)' }, DL.moon);
  el('circle', { cx: 0, cy: 0, r: 80, fill: 'url(#moonGlow)', 'class': 'moon-glow' }, moonG);
  el('circle', { cx: 0, cy: 0, r: 46, fill: '#FFF3CE', stroke: '#EAD98E', 'stroke-width': 3.5 }, moonG);
  el('circle', { cx: -16, cy: -14, r: 7, fill: '#F3E3A8' }, moonG);
  el('circle', { cx: 14, cy: 10, r: 5, fill: '#F3E3A8' }, moonG);
  el('circle', { cx: -6, cy: 20, r: 4, fill: '#F3E3A8' }, moonG);
  el('path', { d: 'M -20 -4 Q -15 -9 -10 -4', stroke: '#D9B968', 'stroke-width': 3.4, fill: 'none', 'stroke-linecap': 'round' }, moonG);
  el('path', { d: 'M 10 -4 Q 15 -9 20 -4', stroke: '#D9B968', 'stroke-width': 3.4, fill: 'none', 'stroke-linecap': 'round' }, moonG);
  el('path', { d: 'M -10 8 Q 0 16 10 8', stroke: '#D9B968', 'stroke-width': 3.6, fill: 'none', 'stroke-linecap': 'round' }, moonG);
  el('ellipse', { cx: -28, cy: 6, rx: 7, ry: 4.5, fill: '#F7C9A8', opacity: 0.5 }, moonG);
  el('ellipse', { cx: 28, cy: 6, rx: 7, ry: 4.5, fill: '#F7C9A8', opacity: 0.5 }, moonG);

  const RS = getReasons();
  DL.cloud = el('g', {}, driveSvg);
  for (let x = 240; x < WORLD; x += 1250) cloudPuff(DL.cloud, x + (rng() * 500 - 250), 250 + rng() * 120, 0.7 + rng() * 0.7);
  DL.hill = el('g', {}, driveSvg);
  for (let x = 350; x < WORLD + 500; x += 1150) hill(DL.hill, x, 260 + rng() * 130, 60 + rng() * 70, rng() < 0.5 ? '#3E6E5E' : '#356153');
  DL.tree = el('g', {}, driveSvg);
  for (let x = 420; x < WORLD; x += 820) {
    if (rng() < 0.2) continue;
    tree(DL.tree, x + (rng() * 260 - 130), 0.75 + rng() * 0.6, rng() < 0.4);
  }
  el('rect', { x: 0, y: 588, width: 1000, height: 13, fill: '#3E7057' }, driveSvg);
  DL.props = el('g', {}, driveSvg);
  for (let x = 300; x < WORLD; x += 360) {
    if (rng() < 0.22) continue;
    roadside(DL.props, x + (rng() * 180 - 90));
  }
  el('rect', { x: 0, y: 600, width: 1000, height: 100, fill: '#454F7E' }, driveSvg);
  el('rect', { x: 0, y: 601, width: 1000, height: 6, fill: '#E8E2D0', opacity: 0.35 }, driveSvg);
  el('rect', { x: 0, y: 692, width: 1000, height: 5, fill: '#5A66A0' }, driveSvg);
  DL.dash = el('g', {}, driveSvg);
  el('path', { d: 'M 0 650 H ' + WORLD, stroke: '#F2EBD8', 'stroke-width': 7, 'stroke-dasharray': '54 64', opacity: 0.7, fill: 'none' }, DL.dash);

  // glowing street lamps: one right above every flyer, plus small ones between
  DL.lamps = el('g', {}, driveSvg);
  for (let i = 0; i < DR.N; i++) nightLamp(DL.lamps, DR.F0 + i * DR.GAP + 40, 344, 88, 150);
  for (let fx = DR.F0 - DR.GAP / 2; fx < FINALE_X; fx += DR.GAP) nightLamp(DL.lamps, fx + 50, 368, 60, 95);

  DL.flyers = el('g', {}, driveSvg);
  flyerRows = [];
  for (let i = 0; i < DR.N; i++) buildFlyer(DL.flyers, DR.F0 + i * DR.GAP, i, RS[i]);
  DL.finale = el('g', {}, driveSvg);
  buildFinale(DL.finale);

  exhaustG = el('g', {}, driveSvg);
  streakG = el('g', { opacity: 0 }, driveSvg);
  const SY = [540, 575, 610, 645, 668, 555];
  const SL = [60, 90, 70, 100, 80, 50];
  for (let k = 0; k < 6; k++) {
    el('line', {
      x1: k * 300 + 40, y1: SY[k], x2: k * 300 + 40 + SL[k], y2: SY[k],
      stroke: '#FFFFFF', 'stroke-width': 3.5, 'stroke-linecap': 'round', opacity: 0.8
    }, streakG);
  }
  buildCar();
  driveFxG = el('g', {}, driveSvg);
}

/* ---------------- drive: loop, HUD, controls ---------------- */
function driveHearts(x, y, n) {
  if (!driveFxG) return;
  const cols = ['#F29FB9', '#E75C68', '#F6C24E', '#F7A28B'];
  const made = [];
  for (let i = 0; i < n; i++) {
    const h = heart(driveFxG, x + Math.random() * 120 - 60, y + Math.random() * 40 - 20, 9 + Math.random() * 7, cols[Math.floor(Math.random() * cols.length)], Math.random() * 32 - 16, 'float-heart');
    h.style.animationDuration = (1.6 + Math.random()).toFixed(2) + 's';
    h.style.animationDelay = (i * 0.07).toFixed(2) + 's';
    made.push(h);
  }
  setTimeout(function () {
    made.forEach(function (h) { if (h.parentNode) h.parentNode.removeChild(h); });
  }, 3400);
}

function updateExhaust(dt, gasOn, s01) {
  exhaustClock += dt;
  if (gasOn && s01 > 0.08 && exhaustClock > 0.14 && exhaustG) {
    exhaustClock = 0;
    const node = el('circle', {
      cx: (DR.CSX - 158).toFixed(1), cy: (620 + Math.random() * 8 - 4).toFixed(1),
      r: (4 + Math.random() * 3).toFixed(1), fill: '#FFF3DC', opacity: 0.5
    }, exhaustG);
    exhaustPuffs.push({ x: DR.CSX - 158, y: 620 + Math.random() * 8 - 4, vx: -(40 + drive.speed * 0.5), vy: -6 - Math.random() * 8, life: 0, node: node });
  }
  for (let i = exhaustPuffs.length - 1; i >= 0; i--) {
    const p = exhaustPuffs[i];
    p.life += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.life > 0.9) {
      if (p.node.parentNode) p.node.parentNode.removeChild(p.node);
      exhaustPuffs.splice(i, 1);
    } else {
      p.node.setAttribute('cx', p.x.toFixed(1));
      p.node.setAttribute('cy', p.y.toFixed(1));
      p.node.setAttribute('r', (4 + p.life * 8).toFixed(1));
      p.node.setAttribute('opacity', (0.5 * (1 - p.life / 0.9)).toFixed(2));
    }
  }
}

/* ----- shooting stars: tiny comets that whoosh across the night sky ----- */
function updateMeteors(dt) {
  meteorClock -= dt;
  if (meteorClock <= 0 && DL && DL.meteor) {
    meteorClock = 3.2 + Math.random() * 4.5;
    const g = el('g', { opacity: 0 }, DL.meteor);
    const len = 80 + Math.random() * 80;
    el('line', { x1: 0, y1: 0, x2: -len, y2: (len * 0.44).toFixed(1), stroke: '#FFF6DC', 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
    el('circle', { cx: 0, cy: 0, r: 6.5, fill: '#FFF9E6', opacity: 0.55 }, g);
    el('circle', { cx: 0, cy: 0, r: 3, fill: '#FFFFFF' }, g);
    meteors.push({ x: 140 + Math.random() * 780, y: 150 + Math.random() * 190, life: 0, node: g });
  }
  for (let i = meteors.length - 1; i >= 0; i--) {
    const m = meteors[i];
    m.life += dt;
    if (m.life > 1.25) {
      if (m.node.parentNode) m.node.parentNode.removeChild(m.node);
      meteors.splice(i, 1);
      continue;
    }
    m.node.setAttribute('transform', 'translate(' + (m.x - 300 * m.life).toFixed(1) + ' ' + (m.y + 130 * m.life).toFixed(1) + ')');
    m.node.setAttribute('opacity', (Math.min(1, m.life * 5) * (1 - m.life / 1.25)).toFixed(2));
  }
}

function checkFlyers() {
  for (let i = 0; i < flyerRows.length; i++) {
    const r = flyerRows[i];
    if (r.passed) continue;
    if (r.wx - drive.camX < DR.CSX + 40) {
      r.passed = true;
      drive.passed = i + 1;
      r.board.classList.add('flap');
      AE.paper();
      driveHearts(r.wx - drive.camX, 330, 3);
    }
  }
}

function checkFinale() {
  if (drive.finale) return;
  if (drive.camX + DR.CSX >= FINALE_X - 165) {
    drive.finale = true;
    showBanner('\u2026and a million more where those came from', 6000);
    confettiBurst(46, 'driveConfetti');
    AE.chime();
    driveHearts(FINALE_X - drive.camX, 330, 12);
    setTimeout(function () { goBakeCookies(); }, 6800);
  }
}

function updateHud(s01) {
  gaugeRefs.needle.setAttribute('transform', 'rotate(' + (-105 + 210 * s01).toFixed(1) + ' 75 78)');
  gaugeRefs.speed.textContent = String(Math.round(Math.abs(drive.speed) * 0.22));
  const gtxt = drive.speed < -2 ? 'R' : (drive.speed > 2 ? 'D' : 'N');
  if (gaugeRefs.gear.textContent !== gtxt) {
    gaugeRefs.gear.textContent = gtxt;
    gaugeRefs.gear.setAttribute('fill', gtxt === 'R' ? '#E8504B' : gtxt === 'D' ? '#7FA6E6' : '#B49B72');
  }
  if (!drive.hinted && Math.abs(drive.speed) > 15) {
    drive.hinted = true;
    $('driveHint').classList.add('off');
  }
}

function driveLoop(ts) {
  if (!drive.on) return;
  const dt = Math.min(0.05, drive.last ? (ts - drive.last) / 1000 : 0.016);
  drive.last = ts;
  drive.t += dt;

  const gasOn = drive.gas && !drive.editorOpen;
  const revOn = drive.rev && !drive.editorOpen;
  const brkOn = drive.brake && !drive.editorOpen;
  const steerIn = (drive.steerR ? 1 : 0) - (drive.steerL ? 1 : 0);
  drive.steer += (steerIn - drive.steer) * Math.min(1, dt * 6);

  let acc = 0;
  if (gasOn) acc += DR.ACC;
  else if (revOn) acc -= DR.RACC;
  if (brkOn && !gasOn && !revOn) acc -= (drive.speed > 0 ? 1 : drive.speed < 0 ? -1 : 0) * DR.BRK;
  else if (!gasOn && !revOn && drive.speed !== 0) acc -= (drive.speed > 0 ? 1 : -1) * DR.FRIC;
  drive.speed += acc * dt;
  if (!gasOn && !revOn && Math.abs(drive.speed) < 4) drive.speed = 0;
  drive.speed = Math.max(-DR.VREV, Math.min(DR.VMAX, drive.speed));
  if (drive.camX >= CAM_MAX && drive.speed > 24) drive.speed = 24;
  if (drive.camX <= 0 && drive.speed < -24) drive.speed = -24;
  drive.camX += drive.speed * dt;
  if (drive.camX > CAM_MAX) { drive.camX = CAM_MAX; if (drive.speed > 0) drive.speed = 0; }
  if (drive.camX < 0) { drive.camX = 0; if (drive.speed < 0) drive.speed = 0; }

  const s01 = Math.abs(drive.speed) / DR.VMAX;
  const laneT = drive.steer * -30;
  drive.laneY += (laneT - drive.laneY) * Math.min(1, dt * 4);
  const bounce = Math.sin(drive.t * 9.2) * 1.4 * s01 + Math.sin(drive.t * 17) * 0.6 * s01;
  const tiltDeg = drive.steer * 3.6 + Math.sin(drive.t * 11) * 0.7 * s01;
  drive.spin += (drive.speed * dt / 27) * 57.2958;

  DL.star.setAttribute('transform', 'translate(' + (-drive.camX * 0.08).toFixed(1) + ' 0)');
  DL.moon.setAttribute('transform', 'translate(' + (-drive.camX * 0.015).toFixed(1) + ' 0)');
  DL.cloud.setAttribute('transform', 'translate(' + (-drive.camX * 0.16).toFixed(1) + ' 0)');
  DL.hill.setAttribute('transform', 'translate(' + (-drive.camX * 0.34).toFixed(1) + ' 0)');
  DL.tree.setAttribute('transform', 'translate(' + (-drive.camX * 0.62).toFixed(1) + ' 0)');
  DL.props.setAttribute('transform', 'translate(' + (-drive.camX).toFixed(1) + ' 0)');
  DL.lamps.setAttribute('transform', 'translate(' + (-drive.camX).toFixed(1) + ' 0)');
  DL.flyers.setAttribute('transform', 'translate(' + (-drive.camX).toFixed(1) + ' 0)');
  DL.dash.setAttribute('transform', 'translate(' + (-drive.camX).toFixed(1) + ' 0)');
  DL.finale.setAttribute('transform', 'translate(' + (-drive.camX).toFixed(1) + ' 0)');

  carRefs.car.setAttribute('transform', 'translate(' + DR.CSX + ' ' + (drive.laneY + bounce).toFixed(1) + ')');
  carRefs.tilt.setAttribute('transform', 'rotate(' + tiltDeg.toFixed(2) + ' 0 644)');
  carRefs.wr.setAttribute('transform', 'rotate(' + drive.spin.toFixed(1) + ' -98 644)');
  carRefs.wf.setAttribute('transform', 'rotate(' + drive.spin.toFixed(1) + ' 118 644)');
  carRefs.cw.setAttribute('transform', 'rotate(' + (drive.steer * 100).toFixed(1) + ' 104 554)');
  if (wheelRotG) wheelRotG.setAttribute('transform', 'rotate(' + (drive.steer * 110).toFixed(1) + ' 60 60)');
  carRefs.car.classList.toggle('car-fast', Math.abs(drive.speed) > 240);

  const sOp = Math.max(0, s01 - 0.35) * 1.4;
  streakG.style.opacity = sOp.toFixed(2);
  if (sOp > 0.01) streakG.setAttribute('transform', 'translate(' + (-(drive.camX * 1.22) % 300).toFixed(1) + ' 0)');

  updateExhaust(dt, gasOn, s01);
  updateMeteors(dt);
  AE.engineSet(s01);
  updateHud(s01);
  checkFlyers();
  checkFinale();
  requestAnimationFrame(driveLoop);
}

/* ----- gauge + steering wheel UI ----- */
function buildGaugeUI() {
  let s = '<svg viewBox="0 0 150 98">';
  s += '<path d="M 25 92 A 52 52 0 1 1 125 92" fill="none" stroke="#FFF9EC" stroke-width="11" stroke-linecap="round"/>';
  for (let i = 0; i <= 8; i++) {
    const th = (-105 + i * 26.25) * Math.PI / 180;
    const r1 = 44, r2 = i % 2 === 0 ? 51.5 : 48.5;
    const x1 = 75 + r1 * Math.sin(th), y1 = 78 - r1 * Math.cos(th);
    const x2 = 75 + r2 * Math.sin(th), y2 = 78 - r2 * Math.cos(th);
    s += '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="#C9A96B" stroke-width="' + (i % 2 === 0 ? 3.4 : 2.2) + '" stroke-linecap="round"/>';
  }
  s += '<g id="gNeedle"><line x1="75" y1="78" x2="75" y2="40" stroke="#E8504B" stroke-width="5" stroke-linecap="round"/></g>';
  s += '<circle cx="75" cy="78" r="7.5" fill="#E8504B" stroke="#FFF9EC" stroke-width="3"/>';
  s += '<text id="gSpeed" x="75" y="66" text-anchor="middle" font-family="\'Baloo 2\',sans-serif" font-weight="800" font-size="17" fill="#5B4632">0</text>';
  s += '<text x="75" y="93" text-anchor="middle" font-family="\'Baloo 2\',sans-serif" font-weight="700" font-size="9.5" fill="#B49B72">km/h</text>';
  s += '<text id="gGear" x="113" y="89" text-anchor="middle" font-family="\'Baloo 2\',sans-serif" font-weight="800" font-size="13" fill="#B49B72">N</text>';
  s += '</svg>';
  $('driveGauge').innerHTML = s;
  gaugeRefs = { needle: $('gNeedle'), speed: $('gSpeed'), gear: $('gGear') };
}

function buildWheelUI() {
  let s = '<g id="dwRot">';
  s += '<circle cx="60" cy="60" r="44" fill="none" stroke="#C93A36" stroke-width="13"/>';
  s += '<path d="M 60 60 L 60 20 M 60 60 L 26 78 M 60 60 L 94 78" stroke="#C93A36" stroke-width="9" stroke-linecap="round"/>';
  s += '<circle cx="60" cy="60" r="15" fill="#E8504B" stroke="#FFF9EC" stroke-width="3"/>';
  s += '<path d="M 0 4 C -5.5 -0.8 -4.5 -6.3 0 -3.3 C 4.5 -6.3 5.5 -0.8 0 4 Z" fill="#FFF9EC" transform="translate(60 60) scale(1.1)"/>';
  s += '</g>';
  $('driveWheel').innerHTML = s;
  wheelRotG = $('dwRot');
}

/* ----- keyboard + hold-to-press controls ----- */
function driveKey(e) {
  if (!drive.on) return;
  if (drive.editorOpen) {
    if (e.key === 'Escape') closeEditor(false);
    return;
  }
  const k = e.key;
  let used = false;
  if (k === 'ArrowUp' || k === 'w' || k === 'W') { drive.gas = true; used = true; }
  else if (k === 'ArrowDown' || k === 's' || k === 'S') { drive.rev = true; used = true; }
  else if (k === 'ArrowLeft' || k === 'a' || k === 'A') { drive.steerL = true; used = true; }
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') { drive.steerR = true; used = true; }
  else if (k === 'x' || k === 'X' || k === 'b' || k === 'B') { drive.brake = true; used = true; }
  else if (k === ' ' || k === 'h' || k === 'H') { AE.horn(); used = true; }
  if (!used) return;
  e.preventDefault();
  AE.engineStart();
}
function driveKeyUp(e) {
  const k = e.key;
  if (k === 'ArrowUp' || k === 'w' || k === 'W') drive.gas = false;
  else if (k === 'ArrowDown' || k === 's' || k === 'S') drive.rev = false;
  else if (k === 'ArrowLeft' || k === 'a' || k === 'A') drive.steerL = false;
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') drive.steerR = false;
  else if (k === 'x' || k === 'X' || k === 'b' || k === 'B') drive.brake = false;
}

function bindHold(btn, set) {
  const on = function (e) {
    e.preventDefault();
    AE.engineStart();
    set(true);
    btn.classList.add('held');
  };
  const off = function () {
    set(false);
    btn.classList.remove('held');
  };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointerleave', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
}

/* ---------------- entering the drive ---------------- */
function goOnDrive() {
  if (drive.on) return;
  drive.on = true;
  document.body.classList.remove('disco-mode');
  if (stageEl) stageEl.classList.remove('candle-zoom');
  const b = $('partyBanner');
  if (b) b.classList.remove('show');
  ckHidePrompt();
  AE.init(); AE.resume();
  AE.setScene('drive');
  // leaving any other scene cleanly
  stopLovePage();
  stopYellowPage();
  award.on = false;
  bake.on = false;
  document.body.classList.remove('award-mode');
  const al = $('awardLayer');
  if (al) { al.classList.remove('on'); al.setAttribute('aria-hidden', 'true'); }
  document.body.classList.remove('cookie-mode');
  const cl = $('cookieLayer');
  if (cl) { cl.classList.remove('on'); cl.setAttribute('aria-hidden', 'true'); }
  AE.whoosh();
  const veil = $('driveVeil');
  veil.classList.add('on');
  setTimeout(function () {
    document.body.classList.add('drive-mode');
    $('driveLayer').classList.add('on');
    $('driveLayer').setAttribute('aria-hidden', 'false');
    if (!drive.built) { drive.built = true; buildDriveScene(); }
    AE.engineStart();
    drive.last = 0;
    requestAnimationFrame(driveLoop);
    showBanner('Date drive!', 3000);
  }, 800);
  setTimeout(function () { veil.classList.remove('on'); }, 1700);
}

/* ---------------- the hidden pencil: edit all 5 reasons ---------------- */
/* keeps the corner buttons faded out while any private editor is on screen */
function syncEditorOpen() {
  const any = $('reasonsEditor').classList.contains('show') || $('ckMsgEditor').classList.contains('show') ||
    $('awLetterEditor').classList.contains('show') || $('masterEditor').classList.contains('show');
  document.body.classList.toggle('editor-open', any);
}

function fillEditor(arr) {
  const list = $('reList');
  while (list.firstChild) list.removeChild(list.firstChild);
  arr.forEach(function (val, i) {
    const row = document.createElement('div');
    row.className = 're-row';
    const num = document.createElement('span');
    num.className = 're-num';
    num.textContent = String(i + 1);
    const ta = document.createElement('textarea');
    ta.rows = 2;
    ta.maxLength = 140;
    ta.value = val;
    ta.setAttribute('aria-label', 'Reason ' + (i + 1));
    row.appendChild(num);
    row.appendChild(ta);
    list.appendChild(row);
  });
}

function openEditor() {
  if (!drive.on) return;
  fillEditor(getReasons());
  $('reasonsEditor').classList.add('show');
  drive.editorOpen = true;
  syncEditorOpen();
  AE.pop();
}

function closeEditor(save) {
  const ed = $('reasonsEditor');
  if (!ed.classList.contains('show')) { drive.editorOpen = false; return; }
  if (save) {
    const tas = ed.querySelectorAll('textarea');
    const vals = [];
    tas.forEach(function (t) { vals.push(t.value.trim()); });
    const reasons = SAMPLE_REASONS.map(function (s, i) { return vals[i] || s; });
    try { localStorage.setItem(REASONS_KEY, JSON.stringify(reasons)); } catch (e) {}
    AssetStore.saveState({ [REASONS_KEY]: reasons });
    reasons.forEach(function (r, i) { updateFlyerText(i, r); });
    showBanner('Saved! The flyers just got sweeter', 2800);
    AE.chime();
  }
  ed.classList.remove('show');
  drive.editorOpen = false;
  syncEditorOpen();
}

/* ================= the cookie baking date: a cosy midnight bakery ================= */
function tween(ms, step, done) {
  const t0 = performance.now();
  function frame(t) {
    const k = Math.min(1, (t - t0) / ms);
    step(k);
    if (k < 1) requestAnimationFrame(frame);
    else if (done) done();
  }
  requestAnimationFrame(frame);
}
function easeIO(k) { return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; }

const bake = {
  on: false, built: false, step: -1, view: 'wide',
  ing: [false, false, false, false, false], ingDone: 0,
  stirs: 0, STIRS: 6,
  stamped: 0, STAMPS: 6,
  iced: 0, icing: 'pink',
  dismissed: false, done: false
};

/* ----- the message cookie: Komal pipes your words in icing ----- */
const CK_MSG_KEY = 'cookieMsg';
const SAMPLE_COOKIE_MSG = 'happy birthday my love';
function getCookieMsg() {
  try {
    const v = localStorage.getItem(CK_MSG_KEY);
    if (v && v.trim()) return v.trim().slice(0, 60);
  } catch (e) {}
  return SAMPLE_COOKIE_MSG;
}
let CKR = null;
const CK_SLOTS = [
  { x: -62, y: -27, s: 'heart' },
  { x: -20, y: -30, s: 'star' },
  { x: 22, y: -27, s: 'round' },
  { x: 64, y: -30, s: 'heart' },
  { x: -40, y: -6, s: 'star' },
  { x: 40, y: -6, s: 'round', big: true }  // the special one Dipanshu eats: your message goes on it
];
const CK_ICINGS = { pink: '#F7B2CE', cream: '#FFF3DC', choc: '#8A5A3B' };

function ckSay(who, text, sub, opts) {
  opts = opts || {};
  const AVS = {
    dip: dipanshuAvatarSVG(), kom: komalAvatarSVG(),
    coco: cocoAvatarSVG(), kyne: kyneAvatarSVG(),
    pen: penAvatarSVG(), owl: owlAvatarSVG()
  };
  const NAMES = { dip: 'Dipanshu', kom: 'Komal', coco: 'Coco', kyne: 'Kyne', pen: 'Narrator', owl: 'Narrator' };
  $('ckpAv').innerHTML = AVS[who] || komalAvatarSVG();
  $('ckpName').textContent = NAMES[who] || 'Komal';
  $('ckpName').style.color = who === 'dip' || who === 'coco' ? '#5B4632' : (who === 'pen' || who === 'owl' ? '#B02038' : '');
  $('ckpText').textContent = text;
  $('ckpSub').textContent = sub || '';
  const btn = $('ckpBtn');
  btn.style.display = opts.btn ? '' : 'none';
  if (opts.btn) btn.textContent = opts.btn;
  $('ckpSwatches').style.display = opts.swatches ? 'flex' : 'none';
  $('ckPrompt').classList.add('show');
}
function ckHidePrompt() { $('ckPrompt').classList.remove('show'); }
function ckSubIng() { return bake.ingDone + ' of 5 in the bowl'; }
function ckSubStir() { return bake.stirs + ' of ' + bake.STIRS + ' stirs'; }
function ckSubStamp() { return bake.stamped + ' of ' + bake.STAMPS + ' cookies stamped'; }
function ckSubIced() { return bake.iced + ' of ' + bake.STAMPS + ' iced'; }

function ckHearts(x, y, n) {
  if (!CKR || !CKR.fx) return;
  const cols = ['#F29FB9', '#E75C68', '#F6C24E', '#F7A28B'];
  const made = [];
  for (let i = 0; i < n; i++) {
    const h = heart(CKR.fx, x + Math.random() * 120 - 60, y + Math.random() * 40 - 20, 9 + Math.random() * 7, cols[Math.floor(Math.random() * cols.length)], Math.random() * 32 - 16, 'float-heart');
    h.style.animationDuration = (1.6 + Math.random()).toFixed(2) + 's';
    h.style.animationDelay = (i * 0.06).toFixed(2) + 's';
    made.push(h);
  }
  setTimeout(function () { made.forEach(function (h) { if (h.parentNode) h.parentNode.removeChild(h); }); }, 3400);
}

/* ----- scene pieces ----- */
function ckBulbString(parent) {
  const wire = el('path', { d: 'M -900 46 Q -650 118 -400 62 T 100 70 T 600 62 T 1100 70 T 1600 62 T 1900 70', stroke: 'rgba(255,243,220,0.7)', 'stroke-width': 2.6, fill: 'none' }, parent);
  const wire2 = el('path', { d: 'M -900 -170 Q -600 -96 -300 -168 T 300 -172 T 900 -166 T 1500 -172 T 1900 -158', stroke: 'rgba(255,243,220,0.45)', 'stroke-width': 2.2, fill: 'none' }, parent);
  ckBulbsOn(wire, parent, 74, 1);
  ckBulbsOn(wire2, parent, 96, 0.62);
}
function ckBulbsOn(wire, parent, pitch, scale) {
  const L = wire.getTotalLength();
  const cols = ['#F2A0BE', '#F6C955', '#8FB6EF', '#8ED08B', '#B49AE6'];
  let n = Math.floor((L % pitch) / 3);
  for (let d = 34; d < L - 24; d += pitch) {
    const p = wire.getPointAtLength(d);
    const c = cols[n % cols.length];
    n++;
    const g = el('g', { transform: 'translate(' + p.x.toFixed(1) + ' ' + (p.y + 9 * scale).toFixed(1) + ') scale(' + scale + ')' }, parent);
    el('circle', { cx: 0, cy: 2, r: 8.5, fill: c, opacity: 0.3, 'class': 'ck-bulbglow' }, g);
    el('rect', { x: -2.5, y: -8, width: 5, height: 7, rx: 2, fill: '#C9A96B' }, g);
    const bulb = el('circle', { cx: 0, cy: 2, r: 4.6, fill: c, 'class': 'ck-bulb' }, g);
    bulb.style.animationDuration = (1.6 + rng() * 1.8).toFixed(2) + 's';
    bulb.style.animationDelay = (-rng() * 3).toFixed(2) + 's';
  }
}

function ckKyne(parent, x, y) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  const inner = el('g', { 'class': 'ck-pet-idle' }, g);
  el('path', { d: 'M 15 -4 Q 34 -8 31 -25 Q 29 -33 21 -29', stroke: '#E8A96F', 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round', 'class': 'cat-tail' }, inner);
  el('ellipse', { cx: 0, cy: -12, rx: 17, ry: 14, fill: '#F4F1EC' }, inner);
  el('path', { d: 'M -9 -28 L -7 -41 L -2 -31 Z', fill: '#F4F1EC' }, inner);
  el('path', { d: 'M 9 -28 L 7 -41 L 2 -31 Z', fill: '#E8A96F' }, inner);
  el('circle', { cx: 0, cy: -26, r: 13, fill: '#F4F1EC' }, inner);
  el('circle', { cx: -4.5, cy: -27, r: 2.2, fill: '#4A3728' }, inner);
  el('circle', { cx: 4.5, cy: -27, r: 2.2, fill: '#4A3728' }, inner);
  el('path', { d: 'M -2.6 -21 Q 0 -19 2.6 -21', stroke: '#4A3728', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('ellipse', { cx: 0, cy: -16.5, rx: 2.6, ry: 1.8, fill: '#F0917E' }, inner);
  el('path', { d: 'M -8 -3 L -8 2 M 8 -3 L 8 2', stroke: '#E3DCD2', 'stroke-width': 4.5, 'stroke-linecap': 'round' }, inner);
  return g;
}

function ckCocoBuild(parent, x, y) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  el('ellipse', { cx: 0, cy: 4, rx: 50, ry: 10, fill: '#B49AE6', opacity: 0.9 }, g);
  const inner = el('g', { 'class': 'ck-coco-inner' }, g);
  el('path', { d: 'M 30 -10 Q 52 -16 50 -36 Q 49 -46 40 -42', stroke: '#D9A75E', 'stroke-width': 8.5, fill: 'none', 'stroke-linecap': 'round', 'class': 'pet-tail' }, inner);
  el('ellipse', { cx: -14, cy: -14, rx: 30, ry: 24, fill: '#EDC98F' }, inner);
  el('ellipse', { cx: 6, cy: -20, rx: 20, ry: 24, fill: '#EDC98F' }, inner);
  el('ellipse', { cx: -2, cy: 0, rx: 7, ry: 4.5, fill: '#F7E7C8' }, inner);
  el('ellipse', { cx: 14, cy: 0, rx: 7, ry: 4.5, fill: '#F7E7C8' }, inner);
  el('circle', { cx: 4, cy: -52, r: 21, fill: '#EDC98F' }, inner);
  el('ellipse', { cx: 9, cy: -45, rx: 11, ry: 8.5, fill: '#F7E7C8' }, inner);
  el('ellipse', { cx: -14, cy: -60, rx: 8, ry: 13, fill: '#D9A75E', transform: 'rotate(24 -14 -60)' }, inner);
  el('circle', { cx: 9, cy: -48, r: 3, fill: '#6E4632' }, inner);
  el('circle', { cx: -3, cy: -55, r: 2.8, fill: '#4A3728' }, inner);
  el('circle', { cx: 11, cy: -55, r: 2.8, fill: '#4A3728' }, inner);
  el('circle', { cx: -2.2, cy: -56, r: 0.9, fill: '#FFFFFF' }, inner);
  el('circle', { cx: 11.8, cy: -56, r: 0.9, fill: '#FFFFFF' }, inner);
  el('path', { d: 'M -2 -40 Q 4 -36 10 -40', stroke: '#E8504B', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('path', { d: 'M -24 -34 Q 4 -27 28 -35', stroke: '#E8504B', 'stroke-width': 4.5, fill: 'none' }, inner);
  el('circle', { cx: 2, cy: -29, r: 4, fill: '#F6C955', stroke: '#C9A96B', 'stroke-width': 1.5 }, inner);
  g.classList.add('ck-coco');
  return g;
}

function ckOvenBuild(parent) {
  const g = el('g', { transform: 'translate(745 235)' }, parent);
  el('rect', { x: 0, y: 40, width: 225, height: 345, rx: 14, fill: '#FFEFD2', stroke: '#E8C98F', 'stroke-width': 3 }, g);
  el('rect', { x: 8, y: 8, width: 209, height: 60, rx: 10, fill: '#FFF9EC', stroke: '#E8C98F', 'stroke-width': 2.5 }, g);
  const clk = el('text', { x: 51, y: 43, 'text-anchor': 'middle', 'font-family': "'Baloo 2','Trebuchet MS',sans-serif", 'font-weight': 800, 'font-size': 14, fill: '#FFE08A' }, g);
  clk.textContent = '7:30';
  [118, 158, 198].forEach(function (cx, i) {
    el('circle', { cx: cx, cy: 38, r: 11, fill: '#FFF3DC', stroke: '#C9A96B', 'stroke-width': 2.5 }, g);
    el('line', { x1: cx, y1: 38, x2: cx + (i === 1 ? 7 : 0), y2: 38 + (i === 1 ? 0 : -7), stroke: '#C9A96B', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, g);
  });
  el('rect', { x: 14, y: 84, width: 197, height: 222, rx: 12, fill: '#FFF6E4', stroke: '#E8C98F', 'stroke-width': 3 }, g);
  const glassG = el('g', { 'class': 'ck-ovenglass' }, g);
  el('rect', { x: 34, y: 106, width: 157, height: 152, rx: 10, fill: 'url(#ckOvenDark)', 'class': 'ck-glass' }, glassG);
  el('line', { x1: 44, y1: 212, x2: 181, y2: 212, stroke: '#6E5A44', 'stroke-width': 4, 'class': 'ck-sil' }, glassG);
  el('circle', { cx: 88, cy: 200, r: 15, fill: '#C08A50', 'class': 'ck-sil' }, glassG);
  el('circle', { cx: 128, cy: 200, r: 15, fill: '#B9814E', 'class': 'ck-sil' }, glassG);
  el('rect', { x: 22, y: 292, width: 181, height: 15, rx: 7.5, fill: '#C9A96B', stroke: '#A97C4F', 'stroke-width': 2 }, g);
  el('rect', { x: 14, y: 318, width: 197, height: 56, rx: 10, fill: '#FFEFD2', stroke: '#E8C98F', 'stroke-width': 2.5 }, g);
  heart(g, 112, 348, 7, '#F2A0BE', 0, '');
  const spill = el('ellipse', { cx: 112, cy: 268, rx: 95, ry: 17, fill: 'rgba(255,190,110,0.16)', 'class': 'ck-spill' }, g);
  const steam = el('g', { 'class': 'ck-steam', transform: 'translate(112 100)' }, g);
  el('path', { d: 'M -28 0 Q -34 -14 -26 -24 Q -18 -34 -24 -44', stroke: 'rgba(255,248,230,0.85)', 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round' }, steam);
  el('path', { d: 'M 0 0 Q -6 -16 2 -28 Q 10 -40 4 -52', stroke: 'rgba(255,248,230,0.85)', 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round' }, steam);
  el('path', { d: 'M 26 0 Q 32 -14 24 -24 Q 16 -34 22 -44', stroke: 'rgba(255,248,230,0.85)', 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round' }, steam);
  CKR.clk = clk;
  CKR.ovenGlassG = glassG;
  CKR.spill = spill;
  CKR.steam = steam;
}

function ckPersonBuild(parent, x, y, who) {
  const isK = who === 'kom';
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  const inner = el('g', { 'class': 'ck-sway' }, g);
  if (isK) inner.style.animationDelay = '-1.7s';
  if (isK) {
    el('path', { d: 'M -30 -34 C -40 8 -36 28 -26 32 C -20 12 -24 -18 -22 -34 Z', fill: '#5B4632' }, inner);
    el('path', { d: 'M 30 -34 C 40 8 36 28 26 32 C 20 12 24 -18 22 -34 Z', fill: '#5B4632' }, inner);
  }
  el('ellipse', { cx: 0, cy: 0, rx: 30, ry: 40, fill: isK ? '#F7B2CE' : '#6FA8E6' }, inner);
  el('path', { d: rr(-22, -10, 44, 56, 10), fill: '#FFF3DC', stroke: isK ? '#EAB7C8' : '#B9D2F0', 'stroke-width': 2 }, inner);
  el('path', { d: 'M -14 -10 L -8 -22 M 14 -10 L 8 -22', stroke: isK ? '#EAB7C8' : '#B9D2F0', 'stroke-width': 2.4, fill: 'none' }, inner);
  el('path', { d: rr(-12, 14, 24, 18, 5), fill: 'rgba(0,0,0,0.05)' }, inner);
  heart(inner, 0, 23, 5, isK ? '#F2A0BE' : '#E8504B', 0, '');
  const armWrap = el('g', { transform: 'translate(' + (isK ? -24 : 24) + ' -16)' }, inner);
  const arm = el('g', { 'class': 'ck-arm' + (isK ? ' arm-k' : '') }, armWrap);
  el('path', { d: 'M 0 0 L ' + (isK ? -14 : 14) + ' 26', stroke: isK ? '#F7B2CE' : '#6FA8E6', 'stroke-width': 9, fill: 'none', 'stroke-linecap': 'round' }, arm);
  el('circle', { cx: isK ? -14 : 14, cy: 26, r: 6, fill: '#F6DFAE' }, arm);
  el('circle', { cx: 0, cy: -52, r: 26, fill: '#F6DFAE' }, inner);
  if (isK) {
    el('path', { d: 'M -26 -54 C -26 -74 -14 -80 0 -80 C 14 -80 26 -74 26 -54 C 18 -64 10 -67 0 -67 C -10 -67 -18 -64 -26 -54 Z', fill: '#5B4632' }, inner);
    el('path', { d: 'M -17 -72 L -25 -80 L -25 -64 Z', fill: '#E8504B' }, inner);
    el('path', { d: 'M -17 -72 L -9 -80 L -9 -64 Z', fill: '#E8504B' }, inner);
    el('circle', { cx: -17, cy: -72, r: 2.6, fill: '#C93A36' }, inner);
  } else {
    el('path', { d: 'M -26 -50 C -27 -72 -14 -78 0 -78 C 14 -78 27 -72 26 -50 C 21 -62 15 -64 10 -72 C 5 -64 -2 -66 -6 -73 C -11 -64 -19 -62 -26 -50 Z', fill: '#4A3728' }, inner);
  }
  const face = el('g', { 'class': 'ck-face' }, inner);
  const eo = el('g', { 'class': 'eyes-open' }, face);
  el('circle', { cx: -9, cy: -53, r: 3.1, fill: '#4A3728' }, eo);
  el('circle', { cx: 11, cy: -53, r: 3.1, fill: '#4A3728' }, eo);
  el('circle', { cx: -8, cy: -54, r: 1, fill: '#FFFFFF' }, eo);
  el('circle', { cx: 12, cy: -54, r: 1, fill: '#FFFFFF' }, eo);
  const eh = el('g', { 'class': 'eyes-happy' }, face);
  el('path', { d: 'M -12.5 -52 Q -9 -57 -5.5 -52', stroke: '#4A3728', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round' }, eh);
  el('path', { d: 'M 7.5 -52 Q 11 -57 14.5 -52', stroke: '#4A3728', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round' }, eh);
  el('ellipse', { cx: -17, cy: -45, rx: 5, ry: 3.2, fill: isK ? '#F798A0' : '#F5C0A2', opacity: 0.85 }, face);
  el('ellipse', { cx: 17, cy: -45, rx: 5, ry: 3.2, fill: isK ? '#F798A0' : '#F5C0A2', opacity: 0.85 }, face);
  el('path', { d: 'M -5 -43 Q 0 -38 5 -43', stroke: '#B98A5E', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round' }, face);
  if (isK) {
    const hat = el('g', { transform: 'translate(12 -78) rotate(12)' }, inner);
    el('rect', { x: -14, y: -8, width: 28, height: 10, rx: 5, fill: '#FFFDF4', stroke: '#E4D7B8', 'stroke-width': 1.6 }, hat);
    el('circle', { cx: -6, cy: -13, r: 8, fill: '#FFFDF4' }, hat);
    el('circle', { cx: 4, cy: -15, r: 9, fill: '#FFFDF4' }, hat);
  } else {
    el('rect', { x: -20, y: -84, width: 40, height: 13, rx: 6, fill: '#FFFDF4', stroke: '#E4D7B8', 'stroke-width': 1.6 }, inner);
    el('circle', { cx: -11, cy: -90, r: 11, fill: '#FFFDF4' }, inner);
    el('circle', { cx: 0, cy: -95, r: 13, fill: '#FFFDF4' }, inner);
    el('circle', { cx: 11, cy: -90, r: 11, fill: '#FFFDF4' }, inner);
  }
  return { g: g, inner: inner, arm: arm, face: face };
}

function ckBowlBuild(parent) {
  const g = el('g', { transform: 'translate(595 452)' }, parent);
  const rim = el('ellipse', { cx: 0, cy: -10, rx: 55, ry: 11, fill: '#DFF2E4', stroke: '#8FBF9F', 'stroke-width': 3 }, g);
  const dough = el('ellipse', { cx: 0, cy: -12, rx: 14, ry: 6, fill: '#EBD3A8', stroke: '#DFC08E', 'stroke-width': 1.6, opacity: 0, 'class': 'ck-spincenter' }, g);
  const dface = el('g', { opacity: 0 }, g);
  el('path', { d: 'M -10 -18 Q -7 -22 -4 -18', stroke: '#8A6238', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, dface);
  el('path', { d: 'M 4 -18 Q 7 -22 10 -18', stroke: '#8A6238', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, dface);
  el('path', { d: 'M -6 -12 Q 0 -8 6 -12', stroke: '#8A6238', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, dface);
  el('circle', { cx: -16, cy: -12, r: 2.6, fill: '#F5B8C4', opacity: 0.7 }, dface);
  el('circle', { cx: 16, cy: -12, r: 2.6, fill: '#F5B8C4', opacity: 0.7 }, dface);
  const body = el('path', { d: 'M -55 -8 Q -55 32 0 32 Q 55 32 55 -8 Z', fill: '#BFE3D0', stroke: '#8FBF9F', 'stroke-width': 3 }, g);
  el('path', { d: 'M -40 6 Q -38 22 -20 26', stroke: '#DFF2E4', 'stroke-width': 4, fill: 'none', 'stroke-linecap': 'round', opacity: 0.8 }, g);
  const spoonWrap = el('g', { transform: 'translate(26 -16) rotate(-28)' }, g);
  const spoon = el('g', { 'class': 'ck-spoon' }, spoonWrap);
  el('line', { x1: 0, y1: 0, x2: 42, y2: -26, stroke: '#A9805A', 'stroke-width': 6.5, 'stroke-linecap': 'round' }, spoon);
  el('ellipse', { cx: 48, cy: -30, rx: 9.5, ry: 7, fill: '#C9A96B', stroke: '#A9805A', 'stroke-width': 1.5, transform: 'rotate(-28 48 -30)' }, spoon);
  const hit = el('ellipse', { cx: 0, cy: 8, rx: 62, ry: 30, fill: '#000', 'fill-opacity': 0, 'pointer-events': 'all', 'class': 'ck-ing' }, g);
  hit.addEventListener('click', ckStir);
  CKR.dough = dough;
  CKR.dface = dface;
  CKR.spoon = spoon;
}

function ckTrayBuild(parent) {
  const g = el('g', { 'class': 'ck-tray', transform: 'translate(285 470)', opacity: 0 }, parent);
  g.style.pointerEvents = 'none';
  el('rect', { x: -95, y: -16, width: 190, height: 18, rx: 7, fill: '#C9A96B', stroke: '#A97C4F', 'stroke-width': 2.5 }, g);
  el('rect', { x: -88, y: -14, width: 176, height: 5, rx: 2.5, fill: '#DCC39A' }, g);
  const doughBlob = el('g', { opacity: 0 }, g);
  el('ellipse', { cx: 0, cy: -20, rx: 46, ry: 13, fill: '#EBD3A8', stroke: '#DFC08E', 'stroke-width': 2 }, doughBlob);
  el('circle', { cx: -14, cy: -23, r: 3, fill: '#8A6238', opacity: 0.35 }, doughBlob);
  el('circle', { cx: 10, cy: -17, r: 2.4, fill: '#8A6238', opacity: 0.35 }, doughBlob);
  const cutter = el('g', { opacity: 0 }, g);
  const cookies = [];
  CK_SLOTS.forEach(function (s, i) { cookies.push({ i: i, slot: s, g: null, inner: null, body: null, face: null, baked: false, iced: false }); });
  const hit = el('rect', { x: -92, y: -46, width: 184, height: 62, rx: 8, fill: '#000', 'fill-opacity': 0, 'pointer-events': 'all', 'class': 'ck-ing' }, g);
  hit.addEventListener('click', ckStampSlot);
  CKR.tray = { g: g, doughBlob: doughBlob, cutter: cutter, cookies: cookies, hit: hit };
}

function ckDrawCookie(parent, slot, i) {
  const g = el('g', { transform: 'translate(' + slot.x + ' ' + slot.y + ')' + (slot.big ? ' scale(1.5)' : '') }, parent);
  const inner = el('g', { 'class': 'ck-cookie' }, g);
  const body = el('g', {}, inner);
  let shapePath = null;
  if (slot.s === 'heart') shapePath = 'M 0 -7 C -8 -13 -16 -6 -12 2 C -9 8 -3 11 0 14 C 3 11 9 8 12 2 C 16 -6 8 -13 0 -7 Z';
  else if (slot.s === 'star') shapePath = starPath(12, 5.6);
  if (shapePath) el('path', { d: shapePath, fill: '#F1DDB0', stroke: '#DFC08E', 'stroke-width': 2, 'stroke-linejoin': 'round', 'class': 'ck-cbody' }, body);
  else el('circle', { cx: 0, cy: 2, r: 11.5, fill: '#F1DDB0', stroke: '#DFC08E', 'stroke-width': 2, 'class': 'ck-cbody' }, body);
  let face = null;
  if (!slot.big) { // the message cookie skips the smiley — your words take its place
    face = el('g', { 'class': 'ck-cface', opacity: 0 }, inner);
    el('path', { d: 'M -6 -1 Q -3.5 -4.5 -1 -1', stroke: '#7A5A38', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round' }, face);
    el('path', { d: 'M 1 -1 Q 3.5 -4.5 6 -1', stroke: '#7A5A38', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round' }, face);
    el('path', { d: 'M -3.5 4 Q 0 7 3.5 4', stroke: '#7A5A38', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round' }, face);
    el('circle', { cx: -8, cy: 2.5, r: 2, fill: '#F5B8C4', opacity: 0.75 }, face);
    el('circle', { cx: 8, cy: 2.5, r: 2, fill: '#F5B8C4', opacity: 0.75 }, face);
  }
  const chip = el('circle', { cx: 0, cy: 0, r: 17, fill: '#000', 'fill-opacity': 0, 'pointer-events': 'all' }, inner);
  chip.addEventListener('click', function () { ckIceCookie(i); });
  return { g: g, inner: inner, body: body, face: face };
}

function ckIceOne(c) {
  const col = CK_ICINGS[bake.icing];
  const s = c.slot;
  const ig = el('g', {}, c.inner);
  let ipath = null;
  if (s.s === 'heart') ipath = 'M 0 -5 C -6 -10 -12 -5 -9 1 C -7 6 -2 8 0 10 C 2 8 7 6 9 1 C 12 -5 6 -10 0 -5 Z';
  else if (s.s === 'star') ipath = starPath(8.6, 4);
  if (ipath) el('path', { d: ipath, fill: col, 'stroke-linejoin': 'round' }, ig);
  else el('circle', { cx: 0, cy: 2, r: 8.6, fill: col }, ig);
  const spCols = ['#E8504B', '#7FA6E6', '#F6C955', '#8ED08B', '#FFFFFF'];
  for (let k = 0; k < 5; k++) {
    const a = rng() * Math.PI * 2;
    const rr0 = 2 + rng() * 5;
    el('rect', {
      x: -2, y: -0.9, width: 4, height: 1.8, rx: 0.9, fill: spCols[k % 5],
      transform: 'translate(' + (Math.cos(a) * rr0).toFixed(1) + ' ' + (2 + Math.sin(a) * rr0 * 0.7).toFixed(1) + ') rotate(' + Math.round(rng() * 180) + ')'
    }, ig);
  }
}

function ckIngredientsBuild(parent) {
  const t = el('g', { transform: 'translate(35 545)' }, parent);
  el('rect', { x: 12, y: 15, width: 11, height: 80, rx: 4, fill: '#A9805A' }, t);
  el('rect', { x: 227, y: 15, width: 11, height: 80, rx: 4, fill: '#A9805A' }, t);
  el('rect', { x: 0, y: 0, width: 250, height: 15, rx: 7, fill: '#FFF6E4', stroke: '#E8C98F', 'stroke-width': 2.5 }, t);
  const IXS = [24, 66, 108, 150, 192];
  IXS.forEach(function (ix, i) {
    const item = el('g', { transform: 'translate(' + ix + ' -32)' }, t);
    const halo = el('circle', { cx: 0, cy: -8, r: 25, 'class': 'ck-halo' }, item);
    const inner = el('g', { 'class': 'ck-ing' }, item);
    if (i === 0) {
      el('path', { d: 'M -14 6 C -18 -22 18 -22 14 6 Z', fill: '#FFF9EC', stroke: '#E4D7B8', 'stroke-width': 2 }, inner);
      el('rect', { x: -6, y: -19, width: 12, height: 5, rx: 2.5, fill: '#E4D7B8' }, inner);
      el('circle', { cx: -4, cy: -6, r: 1.6, fill: '#C9A96B' }, inner);
      el('circle', { cx: 4, cy: -6, r: 1.6, fill: '#C9A96B' }, inner);
    } else if (i === 1) {
      el('rect', { x: -11, y: -16, width: 22, height: 22, rx: 5, fill: 'rgba(240,246,255,0.94)', stroke: '#C9D8F0', 'stroke-width': 2 }, inner);
      el('rect', { x: -8, y: -21, width: 16, height: 6, rx: 3, fill: '#A9805A' }, inner);
      el('rect', { x: -6, y: -10, width: 5, height: 5, rx: 1, fill: '#FFFFFF' }, inner);
      el('rect', { x: 1, y: -6, width: 5, height: 5, rx: 1, fill: '#FFFFFF' }, inner);
    } else if (i === 2) {
      el('ellipse', { cx: 0, cy: 5, rx: 14, ry: 4, fill: '#EAF2FF', stroke: '#C9D8F0', 'stroke-width': 1.6 }, inner);
      el('path', { d: rr(-10, -14, 20, 16, 4), fill: '#F6C955', stroke: '#E3B43F', 'stroke-width': 1.8 }, inner);
      el('line', { x1: -6, y1: -9, x2: 6, y2: -9, stroke: '#FBDF8E', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, inner);
    } else if (i === 3) {
      el('ellipse', { cx: 0, cy: 3, rx: 16, ry: 5, fill: '#D9B45C' }, inner);
      el('ellipse', { cx: -5, cy: -6, rx: 6, ry: 8, fill: '#FFF3DC', stroke: '#EADBB4', 'stroke-width': 1.6, transform: 'rotate(-12 -5 -6)' }, inner);
      el('ellipse', { cx: 6, cy: -5, rx: 6, ry: 8, fill: '#FFF3DC', stroke: '#EADBB4', 'stroke-width': 1.6, transform: 'rotate(10 6 -5)' }, inner);
    } else {
      el('path', { d: 'M -13 -3 A 13 13 0 0 0 13 -3 Z', fill: '#8A5A3B', stroke: '#6E4632', 'stroke-width': 2 }, inner);
      el('ellipse', { cx: 0, cy: -3, rx: 13, ry: 4.5, fill: '#A9714F' }, inner);
      el('circle', { cx: -6, cy: -5, r: 2.6, fill: '#4A2E1E' }, inner);
      el('circle', { cx: 1, cy: -6.5, r: 2.6, fill: '#4A2E1E' }, inner);
      el('circle', { cx: 7, cy: -4.5, r: 2.6, fill: '#4A2E1E' }, inner);
    }
    inner.addEventListener('click', function () { ckAddIngredient(i); });
    CKR.ing.push({ inner: inner, halo: halo });
    CKR.ingAbs.push({ x: 35 + ix, y: 513 });
  });
}

/* ----- assemble the whole midnight bakery ----- */
function buildCookieScene() {
  CKR = { ing: [], ingAbs: [] };
  const svg = $('cookieSvg');
  CKR.svg = svg;
  const defs = el('defs', {}, svg);
  const wall = el('linearGradient', { id: 'ckWall', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': '#6E5A97' }, wall);
  el('stop', { offset: '100%', 'stop-color': '#4E3C6E' }, wall);
  const sky = el('linearGradient', { id: 'ckSky', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': '#141D42' }, sky);
  el('stop', { offset: '100%', 'stop-color': '#2C3C77' }, sky);
  const fire = el('radialGradient', { id: 'ckOvenFire', cx: '0.5', cy: '0.45', r: '0.75' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#FFD98A' }, fire);
  el('stop', { offset: '55%', 'stop-color': '#F2A23B' }, fire);
  el('stop', { offset: '100%', 'stop-color': '#8A4A22' }, fire);
  const dark = el('linearGradient', { id: 'ckOvenDark', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': '#5A4432' }, dark);
  el('stop', { offset: '100%', 'stop-color': '#3A2C22' }, dark);
  const lampGlowG = el('radialGradient', { id: 'ckLampGlow' }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,224,150,0.75)' }, lampGlowG);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,224,150,0)' }, lampGlowG);
  const cone = el('linearGradient', { id: 'ckCone', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,222,150,0.3)' }, cone);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,222,150,0.02)' }, cone);
  const vin = el('radialGradient', { id: 'ckVin', gradientUnits: 'userSpaceOnUse', cx: 500, cy: 320, r: 660 }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(20,14,40,0)' }, vin);
  el('stop', { offset: '72%', 'stop-color': 'rgba(20,14,40,0)' }, vin);
  el('stop', { offset: '100%', 'stop-color': 'rgba(20,14,40,0.4)' }, vin);

  el('rect', { x: -900, y: -2800, width: 2800, height: 3320, fill: 'url(#ckWall)' }, svg);
  const floorG = el('g', {}, svg);
  el('rect', { x: -900, y: 520, width: 2800, height: 980, fill: '#E7D5B4' }, floorG);
  for (let ry = 520, row = 0; ry < 1500; ry += 45, row++) {
    for (let x = -900 + (row % 2) * -50; x < 1900; x += 90) {
      el('rect', { x: x, y: ry, width: 45, height: 45, fill: '#DCC49B' }, floorG);
    }
  }
  el('rect', { x: -900, y: 512, width: 2800, height: 10, fill: '#A9805A' }, svg);

  ckBulbString(svg);

  // window: night sky, sleepy moon, Kyne on the sill
  const win = el('g', { transform: 'translate(95 108)' }, svg);
  el('rect', { x: -8, y: -8, width: 196, height: 212, rx: 12, fill: '#A9805A' }, win);
  el('rect', { x: 0, y: 0, width: 180, height: 196, rx: 6, fill: 'url(#ckSky)' }, win);
  const mg = el('g', { transform: 'translate(132 46)' }, win);
  el('circle', { cx: 0, cy: 0, r: 34, fill: 'rgba(255,243,206,0.28)', 'class': 'moon-glow' }, mg);
  el('circle', { cx: 0, cy: 0, r: 20, fill: '#FFF3CE' }, mg);
  el('circle', { cx: -6, cy: -5, r: 3.4, fill: '#F3E3A8' }, mg);
  el('circle', { cx: 7, cy: 4, r: 2.4, fill: '#F3E3A8' }, mg);
  [[24, 120], [66, 40], [110, 150], [150, 84]].forEach(function (p, i) {
    const st = el('circle', { cx: p[0], cy: p[1], r: i % 2 ? 2.6 : 1.8, fill: '#FFF7E0', 'class': 'ck-star' }, win);
    st.style.animationDuration = (1.8 + i * 0.5).toFixed(2) + 's';
    st.style.animationDelay = (-i * 0.7).toFixed(2) + 's';
  });
  el('rect', { x: 86, y: 0, width: 8, height: 196, fill: '#A9805A' }, win);
  el('rect', { x: 0, y: 92, width: 180, height: 8, fill: '#A9805A' }, win);
  el('path', { d: 'M 0 0 L 0 150 Q 16 130 24 150 Q 34 122 44 146 L 44 0 Z', fill: '#F2A0BE', opacity: 0.95 }, win);
  el('path', { d: 'M 180 0 L 180 150 Q 164 130 156 150 Q 146 122 136 146 L 136 0 Z', fill: '#F2A0BE', opacity: 0.95 }, win);
  el('path', { d: 'M -8 -8 Q 90 26 188 -8 L 188 12 Q 90 44 -8 12 Z', fill: '#E88AA6' }, win);
  el('rect', { x: -10, y: 196, width: 200, height: 15, rx: 6, fill: '#B98A5A' }, win);
  ckKyne(win, 118, 196);

  // shelf with jars, cookbook and a leaning rolling pin
  const sh = el('g', { transform: 'translate(330 168)' }, svg);
  el('rect', { x: 0, y: 0, width: 200, height: 12, rx: 4, fill: '#B98A5A', stroke: '#8A6238', 'stroke-width': 2 }, sh);
  el('path', { d: 'M 12 12 L 12 26 L 30 12 Z', fill: '#8A6238' }, sh);
  el('path', { d: 'M 168 12 L 168 26 L 186 12 Z', fill: '#8A6238' }, sh);
  el('rect', { x: 18, y: -34, width: 34, height: 34, rx: 6, fill: '#FFF9EC', stroke: '#E4D7B8', 'stroke-width': 2 }, sh);
  el('rect', { x: 24, y: -40, width: 22, height: 8, rx: 3, fill: '#C9A96B' }, sh);
  el('rect', { x: 64, y: -30, width: 26, height: 30, rx: 5, fill: 'rgba(235,243,255,0.9)', stroke: '#C9D8F0', 'stroke-width': 2 }, sh);
  [['#F2A0BE', 70, -18], ['#F6C955', 78, -12], ['#8FB6EF', 72, -8], ['#8ED08B', 80, -20]].forEach(function (d) {
    el('circle', { cx: d[1], cy: d[2], r: 2.2, fill: d[0] }, sh);
  });
  el('rect', { x: 104, y: -36, width: 12, height: 36, rx: 3, fill: '#E8504B' }, sh);
  el('rect', { x: 116, y: -36, width: 12, height: 36, rx: 3, fill: '#F2A0BE' }, sh);
  heart(sh, 110, -18, 3.4, '#FFF3DC', 0, '');
  el('rect', { x: 148, y: -52, width: 9, height: 52, rx: 4.5, fill: '#D8AF7F', stroke: '#A97C4F', 'stroke-width': 2, transform: 'rotate(14 152 0)' }, sh);

  // pendant lamp with a warm cone of light over the bowl
  const lampG = el('g', {}, svg);
  el('line', { x1: 590, y1: 0, x2: 590, y2: 112, stroke: '#3A2E52', 'stroke-width': 3.5 }, lampG);
  el('path', { d: 'M 552 118 Q 590 78 628 118 Z', fill: '#E8504B', stroke: '#C93A36', 'stroke-width': 2.5 }, lampG);
  el('rect', { x: 548, y: 116, width: 84, height: 9, rx: 4.5, fill: '#C93A36' }, lampG);
  el('circle', { cx: 590, cy: 132, r: 30, fill: 'url(#ckLampGlow)', 'class': 'ck-bulbglow' }, lampG);
  el('circle', { cx: 590, cy: 132, r: 9, fill: '#FFE08A' }, lampG);
  el('path', { d: 'M 590 134 L 496 470 L 684 470 Z', fill: 'url(#ckCone)', 'pointer-events': 'none' }, lampG);

  ckOvenBuild(svg);

  // two polaroids taped to the kitchen wall
  [
    { x: 578, y: 202, rot: -5, clip: 'ckPolAClip', src: 'assets/photos/dipanshu-3.jpg', par: 'xMidYMid slice' },
    { x: 658, y: 262, rot: 4, clip: 'ckPolBClip', src: 'assets/photos/dipanshu-2.jpg', par: 'xMidYMin slice' }
  ].forEach(function (p) {
    const pg = el('g', { transform: 'translate(' + p.x + ' ' + p.y + ') rotate(' + p.rot + ')' }, svg);
    el('rect', { x: -15, y: -43, width: 30, height: 13, rx: 2, fill: 'rgba(246, 201, 85, 0.78)', transform: 'rotate(' + (-p.rot) + ')' }, pg);
    el('rect', { x: -43, y: -36, width: 86, height: 74, rx: 5, fill: '#FFFDF4', stroke: '#E4D7B8', 'stroke-width': 2 }, pg);
    const cp = el('clipPath', { id: p.clip }, pg);
    el('rect', { x: -36, y: -29, width: 72, height: 52 }, cp);
    el('image', { x: -36, y: -29, width: 72, height: 52, href: p.src, 'clip-path': 'url(#' + p.clip + ')', preserveAspectRatio: p.par }, pg);
  });

  const dip = ckPersonBuild(svg, 385, 445, 'dip');
  const kom = ckPersonBuild(svg, 505, 445, 'kom');
  CKR.dipArm = dip.arm;
  CKR.komArm = kom.arm;
  CKR.dipFace = dip.face;
  CKR.komFace = kom.face;

  // counter (drawn after the couple so it tucks them in behind it)
  const ct = el('g', {}, svg);
  el('rect', { x: 40, y: 492, width: 690, height: 128, rx: 6, fill: '#C89B6B', stroke: '#A97C4F', 'stroke-width': 3 }, ct);
  el('path', { d: rr(80, 512, 190, 92, 12), fill: '#D8AF7F', stroke: '#A97C4F', 'stroke-width': 2.5 }, ct);
  el('path', { d: rr(300, 512, 190, 92, 12), fill: '#D8AF7F', stroke: '#A97C4F', 'stroke-width': 2.5 }, ct);
  heart(ct, 175, 558, 5, '#A97C4F', 0, '');
  heart(ct, 395, 558, 5, '#A97C4F', 0, '');
  el('path', { d: rr(520, 512, 180, 40, 10), fill: '#D8AF7F', stroke: '#A97C4F', 'stroke-width': 2.5 }, ct);
  heart(ct, 610, 532, 4.5, '#A97C4F', 0, '');
  el('rect', { x: 25, y: 470, width: 710, height: 24, rx: 9, fill: '#FFF6E4', stroke: '#E8C98F', 'stroke-width': 2.5 }, ct);
  el('rect', { x: 25, y: 470, width: 710, height: 7, rx: 3.5, fill: '#FFFDF4' }, ct);
  el('ellipse', { cx: 590, cy: 473, rx: 92, ry: 7, fill: 'rgba(255,218,138,0.18)', 'pointer-events': 'none' }, ct);

  ckBowlBuild(svg);
  ckTrayBuild(svg);
  CKR.coco = ckCocoBuild(svg, 695, 645);
  ckIngredientsBuild(svg);

  CKR.fx = el('g', {}, svg);
  el('rect', { x: -900, y: -2800, width: 2800, height: 4600, fill: 'url(#ckVin)', 'pointer-events': 'none' }, svg);
  fitCookie();
}

/* ----- the little film crew: camera views for the bakery -----
   wide shows the whole kitchen; the others lean over the counter,
   peek into the oven or catch the faces — each cut gets a soft
   whoosh and a slow zoom so it feels like a real date movie. */
const CK_VIEWS = {
  prep:  { cx: 345, cy: 455, h: 380, mw: 680 },  // over the counter: shelf, bowl, tray
  bowl:  { cx: 560, cy: 425, h: 300, mw: 420 },  // tight on the mixing bowl
  tray:  { cx: 285, cy: 448, h: 310, mw: 480 },  // tight on the tray
  oven:  { cx: 745, cy: 300, h: 520, mw: 430 },  // the oven watch
  faces: { cx: 445, cy: 390, h: 370, mw: 540 },  // the two of them
  coco:  { cx: 590, cy: 520, h: 400, mw: 560 },  // Coco's treat
  kyne:  { cx: 290, cy: 320, h: 330, mw: 420 },  // Kyne on the window sill
  msg:   { cx: 385, cy: 408, h: 175, mw: 250 }   // reading the message on the cookie
};
function ckWideRect() {
  const w = Math.max(320, window.innerWidth || 900);
  const h = Math.max(400, window.innerHeight || 1300);
  const aspect = w / h;
  let wv, hv;
  if (aspect >= 1000 / 700) { hv = 700; wv = 700 * aspect; }
  else { wv = 1000; hv = 1000 / aspect; }
  const cx = -(wv - 1000) / 2;
  const m = hv > 950 ? hv * 0.15 : 0; // leave room for the speech bubble on tall screens
  const cy = 700 - hv + m;
  return { x: cx, y: cy, w: wv, h: hv };
}
function ckComputeView(name) {
  if (name === 'wide' || !CK_VIEWS[name]) return ckWideRect();
  const w = Math.max(320, window.innerWidth || 900);
  const h = Math.max(400, window.innerHeight || 1300);
  const aspect = w / h;
  if (aspect < 0.62) return ckWideRect(); // phones keep the whole cosy kitchen
  const v = CK_VIEWS[name];
  let hv = v.h, wv = hv * aspect;
  if (wv < v.mw) { hv = v.mw / aspect; wv = hv * aspect; }
  if (hv > 780) return ckWideRect();
  let x = v.cx - wv / 2, y = v.cy - hv / 2;
  if (y < -70) y = -70;
  if (y + hv > 790) y = 790 - hv;
  if (x < -60) x = -60;
  if (x + wv > 1060) x = 1060 - wv;
  return { x: x, y: y, w: wv, h: hv };
}
function ckApplyRect(r) {
  CKR.vb = r;
  CKR.svg.setAttribute('viewBox', r.x.toFixed(1) + ' ' + r.y.toFixed(1) + ' ' + r.w.toFixed(1) + ' ' + r.h.toFixed(1));
}
function fitCookie() {
  if (!CKR || !CKR.svg) return;
  ckApplyRect(ckComputeView(bake.view));
}
function ckGoView(name) {
  if (!CKR || !CKR.svg) { bake.view = name; return; }
  if (bake.view === name) { fitCookie(); return; }
  const from = CKR.vb || ckWideRect();
  const to = ckComputeView(name);
  bake.view = name;
  if (Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1 && Math.abs(from.w - to.w) < 1) { ckApplyRect(to); return; }
  AE.whoosh();
  const seq = (CKR.viewSeq = (CKR.viewSeq || 0) + 1);
  tween(950, function (k) {
    if (!CKR || CKR.viewSeq !== seq) return;
    const e = easeIO(k);
    ckApplyRect({
      x: from.x + (to.x - from.x) * e,
      y: from.y + (to.y - from.y) * e,
      w: from.w + (to.w - from.w) * e,
      h: from.h + (to.h - from.h) * e
    });
  });
}

/* ===== cookie flow: steps, feeds, finale ===== */
function ckSetStep(n) {
  bake.step = n;
  if (n === 0) {
    ckGoView('wide');
    ckSay('kom', 'Welcome to my little midnight bakery, chef! First \u2014 into the bowl!', '', {});
    later(function () { if (bake.step === 0) ckSetStep(1); }, 2700);
  } else if (n === 1) {
    CKR.ing.forEach(function (it, i) { if (!bake.ing[i]) it.halo.classList.add('on'); });
    ckGoView('prep');
    ckSay('kom', 'Tap each ingredient to pop it into the bowl!', ckSubIng(), {});
  } else if (n === 2) {
    CKR.ing.forEach(function (it) { it.halo.classList.remove('on'); });
    ckGoView('bowl');
    ckSay('kom', 'Now stir it with love \u2014 tap the bowl!', ckSubStir(), {});
  } else if (n === 3) {
    ckGoView('tray');
    ckSay('dip', 'Dough looks perfect. Stamp six little cookies on the tray!', ckSubStamp(), {});
  } else if (n === 4) {
    ckGoView('tray');
    ckSay('kom', 'Into the oven they go, birthday boy!', '', { btn: 'Bake them!' });
  } else if (n === 5) {
    ckGoView('tray');
    ckSay('kom', 'Golden! Pick an icing, then tap each cookie.', ckSubIced(), { swatches: true });
  } else if (n === 6) {
    ckGoView('tray');
    ckSay('dip', 'Taste test time. The first one is yours, chef!', '', { btn: 'Feed Komal' });
    later(function () { if (bake.step === 6) ckWriteMsg(); }, 850);
  } else if (n === 7) {
    ckGoView('coco');
    ckSay('kom', 'Now the official taste-testers \u2014 Coco has been SO patient!', '', { btn: 'A cookie for Coco' });
  } else if (n === 9) {
    bake.done = true;
    ckGoView('wide');
    ckSay('kom', 'Best date ever. Happy birthday, Dipanshu.', '(stay as long as you like \u00b7 there are still sprinkles everywhere)', { swatches: true, btn: 'Off to the award night!' });
  }
}

function ckAddIngredient(i) {
  if (bake.step !== 1 || bake.ing[i]) return;
  bake.ing[i] = true;
  const item = CKR.ing[i];
  item.halo.classList.remove('on');
  const abs = CKR.ingAbs[i];
  const dx = 595 - abs.x;
  AE.puff();
  const anim = item.inner.animate([
    { transform: 'translate(0px,0px) rotate(0deg)', opacity: 1 },
    { transform: 'translate(' + Math.round(dx * 0.5) + 'px,-128px) rotate(18deg)', opacity: 1, offset: 0.55 },
    { transform: 'translate(' + dx + 'px,-78px) rotate(34deg)', opacity: 0 }
  ], { duration: 900, easing: 'ease-in-out' });
  anim.onfinish = function () {
    item.inner.style.display = 'none';
    ckDoughBits();
    bake.ingDone++;
    CKR.dough.setAttribute('rx', (10 + bake.ingDone * 6.5).toFixed(1));
    CKR.dough.setAttribute('ry', (5 + bake.ingDone * 1.2).toFixed(1));
    CKR.dough.setAttribute('opacity', '1');
    AE.puff();
    if (bake.ingDone >= 5) later(function () { if (bake.step === 1) ckSetStep(2); }, 750);
    else ckSay('kom', 'Tap each ingredient to pop it into the bowl!', ckSubIng(), {});
  };
}

function ckDoughBits() {
  if (!CKR || !CKR.fx) return;
  for (let k = 0; k < 4; k++) {
    const ox = -18 + k * 12 + Math.random() * 6;
    const c = el('circle', { cx: (595 + ox).toFixed(1), cy: 428, r: 3.2, fill: '#EBD3A8', stroke: '#DFC08E', 'stroke-width': 1 }, CKR.fx);
    c.animate([
      { transform: 'translate(0px,0px)', opacity: 1 },
      { transform: 'translate(' + (Math.random() * 20 - 10).toFixed(0) + 'px,26px)', opacity: 0 }
    ], { duration: 480 + Math.random() * 220, easing: 'ease-in' }).onfinish = function () {
      if (c.parentNode) c.parentNode.removeChild(c);
    };
  }
}

function ckStir() {
  if (bake.step !== 2 || bake.stirs >= bake.STIRS) return;
  bake.stirs++;
  AE.puff();
  CKR.spoon.animate([
    { transform: 'rotate(0deg)' },
    { transform: 'rotate(-38deg)', offset: 0.35 },
    { transform: 'rotate(30deg)', offset: 0.75 },
    { transform: 'rotate(0deg)' }
  ], { duration: 640, easing: 'ease-in-out' });
  CKR.dough.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(150deg)' }], { duration: 640, easing: 'ease-in-out' });
  if (bake.stirs >= bake.STIRS) {
    CKR.dough.setAttribute('ry', '11');
    CKR.dface.setAttribute('opacity', '1');
    AE.chime();
    ckHearts(595, 380, 4);
    later(ckDoughToTray, 850);
  } else {
    ckSay('kom', 'Now stir it with love \u2014 tap the bowl!', ckSubStir(), {});
  }
}

function ckDoughToTray() {
  ckHidePrompt();
  const g = el('g', { transform: 'translate(595 436)' }, CKR.fx);
  el('ellipse', { cx: 0, cy: 0, rx: 36, ry: 22, fill: '#EBD3A8', stroke: '#DFC08E', 'stroke-width': 2 }, g);
  AE.boing();
  tween(900, function (k) {
    const e = easeIO(k);
    if (k > 0.52 && bake.view !== 'tray') ckGoView('tray'); // camera follows the dough across the kitchen
    g.setAttribute('transform', 'translate(' + (595 - 310 * e).toFixed(1) + ' ' + (436 - 128 * Math.sin(Math.PI * e) - 8 * e).toFixed(1) + ') rotate(' + Math.round(e * 260) + ')');
  }, function () {
    if (g.parentNode) g.parentNode.removeChild(g);
    CKR.dough.setAttribute('opacity', '0');
    CKR.dface.setAttribute('opacity', '0');
    CKR.tray.g.setAttribute('opacity', '1');
    CKR.tray.g.style.pointerEvents = '';
    CKR.tray.doughBlob.setAttribute('opacity', '1');
    AE.pop();
    ckSetStep(3);
  });
}

function ckStampSlot() {
  if (bake.step !== 3 || bake.stamped >= bake.STAMPS) return;
  const i = bake.stamped;
  const c = CKR.tray.cookies[i];
  bake.stamped++;
  AE.boing();
  const cu = CKR.tray.cutter;
  while (cu.firstChild) cu.removeChild(cu.firstChild);
  cu.setAttribute('opacity', '1');
  const s = c.slot;
  if (s.s === 'heart') el('path', { d: 'M 0 -7 C -8 -13 -16 -6 -12 2 C -9 8 -3 11 0 14 C 3 11 9 8 12 2 C 16 -6 8 -13 0 -7 Z', fill: 'none', stroke: '#A9805A', 'stroke-width': 3.5 }, cu);
  else if (s.s === 'star') el('path', { d: starPath(12, 5.6), fill: 'none', stroke: '#A9805A', 'stroke-width': 3.5, 'stroke-linejoin': 'round' }, cu);
  else el('circle', { cx: 0, cy: 2, r: 11.5, fill: 'none', stroke: '#A9805A', 'stroke-width': 3.5 }, cu);
  tween(420, function (k) {
    cu.setAttribute('transform', 'translate(' + s.x + ' ' + (s.y - 58 * (1 - easeIO(k))).toFixed(1) + ')' + (s.big ? ' scale(1.5)' : ''));
    cu.setAttribute('opacity', String(Math.max(0, 1 - Math.max(0, k - 0.72) / 0.28)));
  }, function () {
    cu.setAttribute('opacity', '0');
    const made = ckDrawCookie(CKR.tray.g, s, i);
    c.g = made.g;
    c.inner = made.inner;
    c.body = made.body;
    c.face = made.face;
    c.inner.animate([
      { transform: 'scale(0)' },
      { transform: 'scale(1.3)', offset: 0.65 },
      { transform: 'scale(1)' }
    ], { duration: 420, easing: 'ease-out' });
    const frac = 1 - bake.stamped / bake.STAMPS;
    CKR.tray.doughBlob.setAttribute('transform', 'scale(' + Math.max(0.001, frac).toFixed(3) + ')');
    AE.puff();
    if (bake.stamped >= bake.STAMPS) {
      CKR.tray.doughBlob.setAttribute('opacity', '0');
      AE.chime();
      later(function () { if (bake.step === 3) ckSetStep(4); }, 700);
    } else {
      ckSay('dip', 'Dough looks perfect. Stamp six little cookies on the tray!', ckSubStamp(), {});
    }
  });
}

function ckStartBake() {
  if (bake.step !== 4) return;
  bake.step = 4.5;
  ckHidePrompt();
  AE.whoosh();
  ckGoView('oven');
  const t = CKR.tray.g;
  tween(1150, function (k) {
    const e = easeIO(k);
    const tx = 285 + (857 - 285) * e;
    const ty = 470 + (480 - 470) * e;
    const sc = 1 - 0.55 * e;
    t.setAttribute('transform', 'translate(' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ') scale(' + sc.toFixed(3) + ')');
    t.setAttribute('opacity', String(k > 0.82 ? (1 - k) / 0.18 : 1));
  }, function () {
    t.setAttribute('opacity', '0');
    t.style.pointerEvents = 'none';
    CKR.ovenGlassG.classList.add('baking');
    CKR.spill.classList.add('on');
    CKR.steam.classList.add('on');
    CKR.coco.classList.add('sniff');
    let sec = 0;
    const iv = setInterval(function () {
      sec++;
      AE.tick(Math.min(sec - 1, 4));
      if (CKR.clk) CKR.clk.textContent = '0:0' + Math.max(0, 5 - sec);
      if (sec >= 5) {
        clearInterval(iv);
        ckOvenDone();
      }
    }, 1000);
  });
}

function ckOvenDone() {
  AE.ding(); // the oven timer
  AE.chime();
  showBanner('DING! Golden and perfect.', 3200);
  CKR.ovenGlassG.classList.remove('baking');
  CKR.spill.classList.remove('on');
  CKR.steam.classList.remove('on');
  CKR.coco.classList.remove('sniff');
  if (CKR.clk) CKR.clk.textContent = '7:30';
  const ding = el('g', { transform: 'translate(857 258) scale(0)' }, CKR.fx);
  el('path', { d: starPath(26, 11), fill: '#F6C955', opacity: 0.95 }, ding);
  el('path', { d: starPath(14, 6), fill: '#FFF3DC' }, ding);
  tween(950, function (k) {
    const sc = k < 0.6 ? easeIO(k / 0.6) : 1 + (k - 0.6) * 0.5;
    ding.setAttribute('transform', 'translate(857 258) scale(' + sc.toFixed(3) + ')');
    ding.setAttribute('opacity', String(k > 0.72 ? (1 - k) / 0.28 : 1));
  }, function () { if (ding.parentNode) ding.parentNode.removeChild(ding); });
  CKR.tray.cookies.forEach(function (c) {
    c.baked = true;
    const b = c.body ? c.body.firstChild : null;
    if (b) { b.setAttribute('fill', '#E9B269'); b.setAttribute('stroke', '#C98D45'); }
    if (c.face) c.face.setAttribute('opacity', '1');
  });
  later(function () {
    const t = CKR.tray.g;
    t.setAttribute('opacity', '1');
    tween(1150, function (k) {
      const e = easeIO(k);
      const tx = 857 + (285 - 857) * e;
      const ty = 480 + (470 - 480) * e;
      const sc = 0.45 + 0.55 * e;
      t.setAttribute('transform', 'translate(' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ') scale(' + sc.toFixed(3) + ')');
    }, function () {
      t.style.pointerEvents = '';
      ckSetStep(5);
    });
  }, 1400);
}

function ckSelectIcing(name, btn) {
  bake.icing = name;
  document.querySelectorAll('.ck-swatch').forEach(function (b) { b.classList.remove('sel'); });
  if (btn) btn.classList.add('sel');
  AE.pop();
  ckApplyMsg(); // re-pipe the message in the new icing colour
}

function ckIceCookie(i) {
  if (!(bake.step === 5 || bake.done)) return;
  const c = CKR.tray.cookies[i];
  if (!c || !c.baked || c.iced) {
    if (i === 5 && c && c.iced && bake.done) openCkMsgEditor(); // tap the big cookie again to rewrite it
    return;
  }
  c.iced = true;
  bake.iced++;
  AE.pop();
  ckIceOne(c);
  if (i === 5) ckApplyMsg();
  c.inner.animate([
    { transform: 'scale(1)' },
    { transform: 'scale(1.22)', offset: 0.6 },
    { transform: 'scale(1)' }
  ], { duration: 380 });
  ckHearts(285 + CK_SLOTS[i].x, 452, 2);
  if (bake.step !== 5) return;
  if (bake.iced >= bake.STAMPS) later(function () { if (bake.step === 5) ckSetStep(6); }, 800);
  else ckSay('kom', 'Golden! Pick an icing, then tap each cookie.', ckSubIced(), { swatches: true });
}

/* ----- writing your message in icing on the special cookie ----- */
function ckMsgLines(msg) {
  const words = String(msg).trim().split(/\s+/).filter(Boolean);
  const lines = [''];
  for (let i = 0; i < words.length; i++) {
    const last = lines.length - 1;
    const cand = lines[last] ? lines[last] + ' ' + words[i] : words[i];
    if (cand.length <= 12) { lines[last] = cand; continue; }
    if (lines.length >= 2) { lines[1] = lines[1].replace(/\u2026?$/, '') + '\u2026'; break; }
    lines.push(words[i].length > 12 ? words[i].slice(0, 11) + '\u2026' : words[i]);
  }
  return lines.filter(function (l) { return l; });
}
function ckInkColor() {
  return { pink: '#A34260', cream: '#A97C4F', choc: '#FFF6E4' }[bake.icing] || '#A97C4F';
}
function ckMsgText(parent) {
  const lines = ckMsgLines(getCookieMsg());
  if (!lines.length) return null;
  const t = el('g', { 'class': 'ck-msgtext', transform: 'rotate(-8)', opacity: 0.95 }, parent);
  const fs = 3.4, gap = fs + 1.1, cy0 = 2;
  lines.forEach(function (ln, li) {
    const tx = el('text', {
      x: 0,
      y: (cy0 + (li - (lines.length - 1) / 2) * gap + fs * 0.36).toFixed(2),
      'text-anchor': 'middle',
      'font-family': "'Patrick Hand','Segoe Print',cursive",
      'font-size': fs,
      fill: ckInkColor()
    }, t);
    tx.textContent = ln;
  });
  return t;
}
function ckApplyMsg() {
  if (!CKR || !CKR.tray) return;
  const c = CKR.tray.cookies[5];
  if (!c || !c.inner || !c.iced) return;
  const old = c.inner.querySelector('.ck-msgtext');
  if (old && old.parentNode) old.parentNode.removeChild(old);
  ckMsgText(c.inner);
}
function ckWriteMsg() {
  if (!CKR || !CKR.tray) return;
  const c = CKR.tray.cookies[5];
  if (!c || !c.inner || !c.iced) return;
  ckApplyMsg();
  const t = c.inner.querySelector('.ck-msgtext');
  if (t) t.animate([{ opacity: 0.001 }, { opacity: 0.001 }], { duration: 10, fill: 'forwards' });
  // a little pencil hovers over the cookie and writes
  const pg = el('g', { transform: 'translate(325 452) rotate(36)', opacity: 0 }, CKR.fx);
  el('rect', { x: -3, y: -17, width: 6, height: 20, rx: 2.5, fill: '#F6C955', stroke: '#C9A96B', 'stroke-width': 1.4 }, pg);
  el('path', { d: 'M -3 3 L 0 10.5 L 3 3 Z', fill: '#F6DFAE', stroke: '#C9A96B', 'stroke-width': 1 }, pg);
  el('path', { d: 'M -1.1 8.2 L 0 10.5 L 1.1 8.2 Z', fill: '#4A3728' }, pg);
  el('rect', { x: -3, y: -22, width: 6, height: 6, rx: 2, fill: '#F2A0BE' }, pg);
  AE.paper();
  pg.animate([
    { transform: 'translate(325px,452px) rotate(36deg)', opacity: 0 },
    { transform: 'translate(325px,456px) rotate(36deg)', opacity: 1, offset: 0.18 },
    { transform: 'translate(321px,458px) rotate(30deg)', opacity: 1, offset: 0.36 },
    { transform: 'translate(329px,456px) rotate(42deg)', opacity: 1, offset: 0.52 },
    { transform: 'translate(322px,458px) rotate(31deg)', opacity: 1, offset: 0.68 },
    { transform: 'translate(328px,455px) rotate(40deg)', opacity: 1, offset: 0.84 },
    { transform: 'translate(352px,414px) rotate(36deg)', opacity: 0 }
  ], { duration: 1500, easing: 'ease-in-out' }).onfinish = function () {
    if (pg.parentNode) pg.parentNode.removeChild(pg);
  };
  if (t) t.animate([{ opacity: 0.001 }, { opacity: 0.95 }], { duration: 1350, delay: 320, fill: 'forwards' });
  later(function () {
    AE.chime();
    ckHearts(325, 448, 3);
    showBanner('Komal sneakily wrote something on the big cookie\u2026', 4200);
  }, 1650);
}

/* ----- the tiny pencil: rewrite the message on the cookie ----- */
function openCkMsgEditor() {
  if (!bake.on) return;
  $('ckMsgText').value = getCookieMsg();
  $('ckMsgEditor').classList.add('show');
  syncEditorOpen();
  AE.pop();
}
function closeCkMsgEditor(save) {
  const ed = $('ckMsgEditor');
  if (!ed.classList.contains('show')) return;
  if (save) {
    const v = $('ckMsgText').value.trim().slice(0, 60);
    const val = v || SAMPLE_COOKIE_MSG;
    try { localStorage.setItem(CK_MSG_KEY, val); } catch (e) {}
    AssetStore.saveState({ [CK_MSG_KEY]: val });
    ckApplyMsg();
    AE.chime();
    showBanner('Saved! Komal just re-piped the icing', 2800);
  }
  ed.classList.remove('show');
  syncEditorOpen();
}

/* ----- little cookie sprite that travels from hand to mouth ----- */
function ckHeroCookie(withMsg) {
  const g = el('g', {}, CKR.fx);
  const inner = el('g', withMsg ? { transform: 'scale(1.5)' } : {}, g);
  el('circle', { cx: 0, cy: 0, r: 11.5, fill: '#E9B269', stroke: '#C98D45', 'stroke-width': 2 }, inner);
  el('circle', { cx: 0, cy: 0, r: 8.4, fill: CK_ICINGS[bake.icing] }, inner);
  if (withMsg) {
    ckMsgText(inner);
  } else {
    el('path', { d: 'M -5 -1 Q -2.6 -4 0 -1', stroke: '#7A5A38', 'stroke-width': 1.6, fill: 'none', 'stroke-linecap': 'round' }, inner);
    el('path', { d: 'M 1 -1 Q 3.6 -4 5.6 -1', stroke: '#7A5A38', 'stroke-width': 1.6, fill: 'none', 'stroke-linecap': 'round' }, inner);
    el('path', { d: 'M -3 3.4 Q 0 6 3 3.4', stroke: '#7A5A38', 'stroke-width': 1.6, fill: 'none', 'stroke-linecap': 'round' }, inner);
  }
  return g;
}
function ckHeroAt(g, x, y, k) {
  g.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + ((k * 36) % 44 - 22).toFixed(1) + ')');
}
function ckHeroGone(g) { if (g && g.parentNode) g.parentNode.removeChild(g); }

function ckFeedKomal() {
  if (bake.step !== 6) return;
  bake.step = 6.5;
  ckHidePrompt();
  const eaten = CKR.tray.cookies[4];
  if (eaten && eaten.g) eaten.g.setAttribute('display', 'none');
  const hero = ckHeroCookie();
  CKR.dipArm.classList.add('up');
  AE.boing();
  tween(820, function (k) {
    const e = easeIO(k);
    ckHeroAt(hero, 245 + (500 - 245) * e, 464 - 76 * Math.sin(Math.PI * e) + (404 - 464) * e, e);
  }, function () {
    ckHeroGone(hero);
    CKR.komFace.classList.add('nom');
    AE.nom();
    ckHearts(505, 390, 4);
    later(function () {
      CKR.komFace.classList.remove('nom');
      CKR.dipArm.classList.remove('up');
      later(function () {
        ckSay('dip', 'My turn!', '', {});
        later(ckFeedDipanshu, 1500);
      }, 520);
    }, 950);
  });
}

function ckFeedDipanshu() {
  if (bake.step !== 6.5) return;
  bake.step = 6.6;
  ckHidePrompt();
  const eaten = CKR.tray.cookies[5];
  if (eaten && eaten.g) eaten.g.setAttribute('display', 'none');
  const hero = ckHeroCookie(true); // the big one with your message on it
  CKR.komArm.classList.add('up');
  AE.boing();
  ckGoView('msg'); // slow close-up so the message can be read before the bite
  tween(1500, function (k) {
    const e = easeIO(k);
    ckHeroAt(hero, 325 + (390 - 325) * e, 464 - 84 * Math.sin(Math.PI * e), e);
  }, function () {
    ckHeroGone(hero);
    CKR.dipFace.classList.add('nom');
    AE.nom();
    ckHearts(390, 390, 4);
    later(function () {
      CKR.dipFace.classList.remove('nom');
      CKR.komArm.classList.remove('up');
      showBanner('The cookie read: \u201C' + getCookieMsg() + '\u201D', 4600);
      AE.chime();
      later(function () { if (bake.step === 6.6) ckSetStep(7); }, 1500);
    }, 1150);
  });
}

function ckFeedCoco() {
  if (bake.step !== 7) return;
  bake.step = 7.5;
  ckHidePrompt();
  const eaten = CKR.tray.cookies[0];
  if (eaten && eaten.g) eaten.g.setAttribute('display', 'none');
  const hero = ckHeroCookie();
  tween(950, function (k) {
    const e = easeIO(k);
    ckHeroAt(hero, 223 + (695 - 223) * e, 443 - 96 * Math.sin(Math.PI * e) + (600 - 443) * e, e);
  }, function () {
    ckHeroGone(hero);
    CKR.coco.classList.add('treat');
    AE.nom();
    AE.woof();
    ckHearts(695, 590, 5);
    later(function () {
      CKR.coco.classList.remove('treat');
      showBanner('Kyne pretends she is not interested. She is very interested.', 3600);
      AE.mwah();
      ckGoView('kyne'); // cut to the window sill so she can pretend in close-up
      later(ckFinale, 2600);
    }, 1500);
  });
}

function ckFinale() {
  bake.done = true;
  ckGoView('wide');
  confettiBurst(64, 'ckConfetti');
  AE.applause(2.4);
  ckHearts(500, 420, 10);
  const p = el('g', { 'class': 'ck-polaroid', transform: 'translate(500 322) rotate(-4) scale(0)' }, CKR.fx);
  el('rect', { x: -132, y: -120, width: 264, height: 240, rx: 8, fill: '#FFFDF4', stroke: '#E4D7B8', 'stroke-width': 2 }, p);
  el('rect', { x: -114, y: -102, width: 228, height: 174, rx: 6, fill: '#FFEFD2' }, p);
  el('path', { d: 'M -108 -88 Q -54 -64 0 -84 Q 54 -104 108 -80', stroke: '#C9A96B', 'stroke-width': 2, fill: 'none' }, p);
  ['#F2A0BE', '#F6C955', '#8FB6EF', '#8ED08B', '#B49AE6', '#F7A28B'].forEach(function (c, i) {
    el('circle', { cx: (-90 + i * 36).toFixed(1), cy: (-84 + Math.sin(i * 1.7) * 9).toFixed(1), r: 4.5, fill: c }, p);
  });
  heart(p, 0, -26, 20, '#E8504B', 0, '');
  const kt = el('text', { x: 0, y: 28, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 34, fill: '#5B4632' }, p);
  kt.textContent = 'K + D';
  const dt = el('text', { x: 0, y: 58, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 17, fill: '#B49B72' }, p);
  dt.textContent = 'cookie date \u00b7 midnight bakery';
  tween(1000, function (k) {
    const e = easeIO(k);
    p.setAttribute('transform', 'translate(500 322) rotate(' + (-4 + 7 * Math.sin(e * Math.PI)).toFixed(2) + ') scale(' + e.toFixed(3) + ')');
  }, function () {
    ckSetStep(9);
    AE.chime();
  });
}

/* ----- entering the cookie date (after the drive) ----- */
function goBakeCookies() {
  if (bake.on) {
    // already inside the bakery (e.g. its finale) - just come back to it
    ckHidePrompt();
    stopLovePage();
    stopYellowPage();
    award.on = false;
    document.body.classList.remove('award-mode');
    const al2 = $('awardLayer');
    if (al2) { al2.classList.remove('on'); al2.setAttribute('aria-hidden', 'true'); }
    document.body.classList.add('drive-mode');
    document.body.classList.add('cookie-mode');
    const cl2 = $('cookieLayer');
    if (cl2) { cl2.classList.add('on'); cl2.setAttribute('aria-hidden', 'false'); }
    if (bake.done) { ckSetStep(9); showBanner('The bakery missed you, chef!', 2600); }
    return;
  }
  bake.on = true;
  AE.setScene('cookie');
  AE.init();
  AE.resume();
  award.on = false;
  stopLovePage();
  stopYellowPage();
  document.body.classList.remove('award-mode');
  const al = $('awardLayer');
  if (al) { al.classList.remove('on'); al.setAttribute('aria-hidden', 'true'); }
  const b = $('partyBanner');
  if (b) b.classList.remove('show');
  ckHidePrompt();
  AE.whoosh();
  if (drive.on) { drive.on = false; AE.engineStop(); }
  const veil = $('driveVeil');
  veil.classList.add('on');
  setTimeout(function () {
    document.body.classList.add('drive-mode');
    document.body.classList.add('cookie-mode');
    const dl = $('driveLayer');
    if (dl) { dl.classList.remove('on'); dl.setAttribute('aria-hidden', 'true'); }
    const cl = $('cookieLayer');
    cl.classList.add('on');
    cl.setAttribute('aria-hidden', 'false');
    if (!bake.built) { bake.built = true; buildCookieScene(); }
    showBanner('Cookie baking date!', 3200);
    AE.chime();
    later(function () {
      if (bake.done) ckSetStep(9);
      else if (bake.step === -1) ckSetStep(0);
    }, 1100);
  }, 850);
  setTimeout(function () { veil.classList.remove('on'); }, 1750);
}

/* ================= the last page: the definition of love =================
   A hand-drawn search page. Komal tells him to search it, the query types
   itself, and pictures of the birthday boy pop up under the IMAGES tab. */
const lovePage = { on: false, built: false, typing: false, done: false };
let loveTimers = [];
function loveLater(fn, ms) { loveTimers.push(setTimeout(fn, ms)); }
function loveClearTimers() { loveTimers.forEach(clearTimeout); loveTimers = []; }

/* re-wrap one of the little avatar faces at a chosen width */
function loveFace(svgStr, pct) {
  const inner = svgStr.slice(svgStr.indexOf('>') + 1, svgStr.lastIndexOf('</svg>'));
  return '<svg viewBox="0 0 60 60" style="width:' + pct + '%">' + inner + '</svg>';
}
function loveHeart(pct, color) {
  return '<svg viewBox="-10 -10 20 19" style="width:' + pct + '%"><path d="M0 6 C -8.2 -1.2 -6.8 -9.4 0 -4.9 C 6.8 -9.4 8.2 -1.2 0 6 Z" fill="' + (color || '#E8504B') + '"/></svg>';
}

function buildLovePage() {
  const av = $('ggAvatar');
  if (av) av.innerHTML = dipanshuAvatarSVG();
  const p1 = $('ggPic1');
  if (p1) p1.innerHTML = '<img class="gg-photo" alt="Dipanshu" src="assets/photos/dipanshu-1.jpg">';
  const p2 = $('ggPic2');
  if (p2) p2.innerHTML = '<img class="gg-photo" alt="Dipanshu" src="assets/photos/dipanshu-2.jpg">';
  const p3 = $('ggPic3');
  if (p3) p3.innerHTML = '<img class="gg-photo" alt="Dipanshu" src="assets/photos/dipanshu-3.jpg">';
}

function resetLovePage() {
  lovePage.typing = false;
  lovePage.done = false;
  const q = $('ggQuery');
  if (q) q.textContent = '';
  [1, 2, 3].forEach(function (i) {
    const c = $('ggCard' + i);
    if (c) c.classList.remove('pop', 'load');
  });
  const tb = $('ggTabs');
  if (tb) tb.classList.remove('show');
  const cap = $('ggCaption');
  if (cap) cap.classList.remove('show');
  const se = $('ggSearch');
  if (se) se.classList.remove('pressed');
  const cr = $('ggCaret');
  if (cr) cr.classList.remove('still');
}

function lovePopCard(i) {
  const c = $('ggCard' + i);
  if (!c) return;
  c.classList.remove('load');
  c.classList.add('pop');
  AE.pop();
}

function startLoveSearch() {
  if (!lovePage.on || lovePage.typing || lovePage.done) return;
  lovePage.typing = true;
  ckHidePrompt();
  const q = 'what does love mean?';
  const qEl = $('ggQuery');
  if (qEl) qEl.textContent = '';
  for (let i = 0; i < q.length; i++) {
    (function (ch, idx) {
      loveLater(function () {
        if (!lovePage.on) return;
        if (qEl) qEl.textContent += ch;
        if (idx % 2 === 0) AE.tick();
      }, 90 + idx * 58);
    })(q[i], i);
  }
  const tEnd = 90 + q.length * 58;
  loveLater(function () { const c = $('ggCaret'); if (c) c.classList.add('still'); }, tEnd + 120);
  loveLater(function () { const s = $('ggSearch'); if (s) s.classList.add('pressed'); AE.paper(); }, tEnd + 340);
  loveLater(function () { const t = $('ggTabs'); if (t) t.classList.add('show'); AE.tick(); }, tEnd + 980);
  loveLater(function () {
    [1, 2, 3].forEach(function (i) { const c = $('ggCard' + i); if (c) c.classList.add('load'); });
  }, tEnd + 1280);
  loveLater(function () { lovePopCard(1); }, tEnd + 1980);
  loveLater(function () { lovePopCard(2); }, tEnd + 2440);
  loveLater(function () { lovePopCard(3); }, tEnd + 2900);
  loveLater(function () {
    const cap = $('ggCaption');
    if (cap) cap.classList.add('show');
    AE.chime();
    confettiBurst(26, 'ggConfetti');
  }, tEnd + 3460);
  loveLater(function () {
    lovePage.done = true;
    lovePage.typing = false;
    ckSay('kom', 'See? Even the whole internet agrees with me.', 'the answer was in the images all along', { btn: 'One last thing\u2026' });
  }, tEnd + 4360);
}

function goLovePage(auto) {
  if (lovePage.on) return;
  lovePage.on = true;
  loveClearTimers();
  const b = $('partyBanner');
  if (b) b.classList.remove('show');
  ckHidePrompt();
  AE.init(); AE.resume();
  AE.setScene('love');
  stopYellowPage();
  if (drive.on) { drive.on = false; AE.engineStop(); }
  bake.on = false;
  award.on = false;
  document.body.classList.remove('drive-mode');
  document.body.classList.remove('cookie-mode');
  document.body.classList.remove('award-mode');
  [['driveLayer'], ['cookieLayer'], ['awardLayer']].forEach(function (id) {
    const ly = $(id[0]);
    if (ly) { ly.classList.remove('on'); ly.setAttribute('aria-hidden', 'true'); }
  });
  AE.whoosh();
  const veil = $('driveVeil');
  veil.classList.add('on');
  setTimeout(function () {
    document.body.classList.add('love-mode');
    const ll = $('loveLayer');
    if (ll) { ll.classList.add('on'); ll.setAttribute('aria-hidden', 'false'); }
    if (!lovePage.built) { lovePage.built = true; buildLovePage(); }
    resetLovePage();
    ckSay('kom', 'One last mystery, birthday boy. They say the internet knows the definition of love\u2026', 'go on \u2014 search it!', { btn: 'Search \u201cwhat does love mean?\u201d' });
    if (auto) loveLater(startLoveSearch, 1600);
  }, 850);
  setTimeout(function () { veil.classList.remove('on'); }, 1750);
}

function stopLovePage() {
  lovePage.on = false;
  loveClearTimers();
  document.body.classList.remove('love-mode');
  const ll = $('loveLayer');
  if (ll) { ll.classList.remove('on'); ll.setAttribute('aria-hidden', 'true'); }
  ckHidePrompt();
}

/* ----- her photos in the IMAGES tab (same trick as the yellow poster) -----
   The three hand-drawn doodles are photo slots: the hidden pencil swaps in
   real pictures from this device, shrunk, tucked into IndexedDB, kept
   across reloads. Dipanshu just sees "the internet agrees". */
function readPhotoFile(file, cb) {
  if (!file || !/^image\//.test(file.type)) return;
  const fr = new FileReader();
  fr.onload = function () {
    const im = new Image();
    im.onload = function () {
      const MAX = 1400;
      const k = Math.min(1, MAX / Math.max(im.naturalWidth, im.naturalHeight));
      const w = Math.max(1, Math.round(im.naturalWidth * k));
      const h = Math.max(1, Math.round(im.naturalHeight * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const cx = c.getContext('2d');
      cx.fillStyle = '#FFFFFF';
      cx.fillRect(0, 0, w, h);
      cx.drawImage(im, 0, 0, w, h);
      let out;
      try { out = c.toDataURL('image/jpeg', 0.85); } catch (e) { out = String(fr.result); }
      cb(out);
    };
    im.onerror = function () {};
    im.src = String(fr.result);
  };
  fr.readAsDataURL(file);
}

/* ================ the very last page: you are my yellow ================
   Komal's yellow collage poster, rebuilt in code and turned on its side:
   the Spotify card for the playlist she made him, the gingham photo
   frame, the little yellow camera, the sleepy sun, the lily, and the
   note that says the quiet part out loud. */
const SPOTIFY_PLAYLIST_URL = ''; // Komal: paste your playlist link here and the Spotify card will open it
const yellowPage = { on: false, built: false, playing: false };
let YR = null, ylNoteTimer = null, ylTimers = [];
function ylLater(fn, ms) { ylTimers.push(setTimeout(fn, ms)); }
function ylClearTimers() { ylTimers.forEach(clearTimeout); ylTimers = []; }

function ylText(parent, x, y, str, size, fill, opts) {
  opts = opts || {};
  const t = el('text', {
    x: x, y: y,
    'font-family': opts.font || "'Baloo 2', sans-serif",
    'font-size': size,
    'font-weight': opts.weight || 700,
    'font-style': opts.style || 'normal',
    fill: fill,
    'text-anchor': opts.anchor || 'start',
    'letter-spacing': opts.ls != null ? String(opts.ls) : 'normal'
  }, parent);
  if (opts.html) t.innerHTML = str; else t.textContent = str;
  return t;
}

/* a curly fern swirl for the patterned panel */
function ylCurl(parent, x, y, s, rot, color, w) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + rot + ') scale(' + s + ')' }, parent);
  el('path', {
    d: 'M 0 0 C 26 -30 64 -26 62 4 C 60 28 34 34 26 18 C 20 6 34 -2 42 6',
    fill: 'none', stroke: color, 'stroke-width': w, 'stroke-linecap': 'round'
  }, g);
  return g;
}

/* pale outlined star, like the two stickers on the reference poster */
function ylOutlineStar(parent, x, y, R, rot, delay) {
  const outer = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + rot + ')' }, parent);
  const mid = el('g', { 'class': 'yl-in' }, outer);
  if (delay) mid.style.animationDelay = delay;
  const g = el('g', { 'class': 'yl-bob' }, mid);
  g.style.animationDelay = '-1.4s';
  el('path', {
    d: starPath(R, R * 0.45), fill: 'rgba(255,250,225,0.45)', stroke: '#FDF3C8',
    'stroke-width': R * 0.17, 'stroke-linejoin': 'round'
  }, g);
}

/* one lily petal: elongated, pointed, slightly recurved */
function ylPetal(parent, ang, L, fill, edge) {
  const w = L * 0.34;
  const d = 'M 0 0 C ' + (-w).toFixed(1) + ' ' + (-L * 0.32).toFixed(1) + ' ' + (-w * 1.1).toFixed(1) + ' ' + (-L * 0.72).toFixed(1) + ' -3 ' + (-L).toFixed(1) +
    ' L 0 ' + (-L * 1.06).toFixed(1) + ' L 3 ' + (-L).toFixed(1) +
    ' C ' + (w * 1.1).toFixed(1) + ' ' + (-L * 0.72).toFixed(1) + ' ' + w.toFixed(1) + ' ' + (-L * 0.32).toFixed(1) + ' 0 0 Z';
  el('path', {
    d: d, fill: fill, stroke: edge, 'stroke-width': 3, 'stroke-linejoin': 'round',
    transform: 'rotate(' + ang + ')'
  }, parent);
}

function buildYellowPage() {
  const sv = $('yellowSvg');
  while (sv.firstChild) sv.removeChild(sv.firstChild);
  YR = {};

  const defs = el('defs', {}, sv);
  const pd = el('pattern', { id: 'ylDots', width: 96, height: 96, patternUnits: 'userSpaceOnUse' }, defs);
  el('rect', { width: 96, height: 96, fill: '#F6D96B' }, pd);
  el('circle', { cx: 22, cy: 24, r: 8.5, fill: '#7A6A2F', opacity: 0.8 }, pd);
  el('circle', { cx: 70, cy: 72, r: 8.5, fill: '#7A6A2F', opacity: 0.8 }, pd);
  const pg = el('pattern', { id: 'ylGingham', width: 44, height: 44, patternUnits: 'userSpaceOnUse' }, defs);
  el('rect', { width: 44, height: 44, fill: '#FFFDF2' }, pg);
  el('rect', { width: 22, height: 44, fill: '#F3D24D' }, pg);
  el('rect', { width: 44, height: 22, fill: '#F3D24D', opacity: 0.55 }, pg);
  const pc = el('clipPath', { id: 'ylPanelClip' }, defs);
  el('rect', { x: 55, y: 205, width: 1490, height: 595, rx: 14 }, pc);
  const pfClip = el('clipPath', { id: 'ylFramePhotoClip' }, defs);
  el('rect', { x: 144, y: 150, width: 352, height: 250, rx: 3 }, pfClip);
  const pcmClip = el('clipPath', { id: 'ylCamPhotoClip' }, defs);
  el('rect', { x: 554, y: 422, width: 280, height: 208, rx: 6 }, pcmClip);

  /* dotted yellow backdrop */
  el('rect', { width: 1600, height: 900, fill: 'url(#ylDots)' }, sv);

  /* ---- the swirly patterned panel ---- */
  const panel = el('g', { 'clip-path': 'url(#ylPanelClip)' }, sv);
  el('rect', { x: 55, y: 205, width: 1490, height: 595, rx: 14, fill: '#F8E495' }, panel);
  [[235, 815, 12], [1470, 245, 10]].forEach(function (c) {
    [70, 115, 160].forEach(function (r, i) {
      el('circle', { cx: c[0], cy: c[1], r: r, fill: 'none', stroke: '#FDF1C0', 'stroke-width': c[2] - i * 2, opacity: 0.85 }, panel);
    });
  });
  ylCurl(panel, 585, 272, 1.1, 10, '#FDF1C0', 6);
  ylCurl(panel, 845, 256, 0.9, 42, '#FDF1C0', 6);
  ylCurl(panel, 1075, 272, 1.0, -25, '#FDF1C0', 6);
  ylCurl(panel, 1235, 300, 1.3, 70, '#F2C7A4', 7);
  ylCurl(panel, 1445, 362, 1.0, 178, '#FDF1C0', 6);
  ylCurl(panel, 122, 482, 1.2, -40, '#FDF1C0', 6);
  ylCurl(panel, 462, 732, 1.4, 120, '#F2C7A4', 7);
  ylCurl(panel, 1185, 522, 0.8, -60, '#EFA9B8', 6);
  ylCurl(panel, 432, 782, 1.0, -140, '#FDF1C0', 6);
  /* peach blossom doodle */
  const pb = el('g', { transform: 'translate(330 302)', opacity: 0.6 }, panel);
  for (let i = 0; i < 5; i++) {
    const a = (i * 72 - 90) * Math.PI / 180;
    el('circle', { cx: 26 * Math.cos(a), cy: 26 * Math.sin(a), r: 17, fill: '#F2C7A4' }, pb);
  }
  el('circle', { cx: 0, cy: 0, r: 12, fill: '#EFA98B' }, pb);
  /* soft wavy lines */
  el('path', { d: 'M 90 528 q 22 -14 44 0 q 22 14 44 0 q 22 -14 44 0', fill: 'none', stroke: '#FDF1C0', 'stroke-width': 6, 'stroke-linecap': 'round' }, panel);
  el('path', { d: 'M 1352 552 q 22 -14 44 0 q 22 14 44 0', fill: 'none', stroke: '#FDF1C0', 'stroke-width': 6, 'stroke-linecap': 'round' }, panel);
  /* tiny sparkles */
  [[620, 250], [758, 242], [902, 266], [1002, 252], [1242, 350], [1420, 332], [1472, 432], [1382, 520], [122, 560], [432, 700]].forEach(function (p) {
    el('circle', { cx: p[0], cy: p[1], r: 4, fill: '#FFFDF0', opacity: 0.75 }, panel);
  });

  /* ---- gingham photo frame (upper left) ---- */
  const frameG = el('g', { 'class': 'yl-frame-g yl-tap', transform: 'rotate(-2 320 265)' }, sv);
  const fin = el('g', { 'class': 'yl-in' }, frameG);
  fin.style.animationDelay = '0.12s';
  const flift = el('g', { 'class': 'yl-lift' }, fin);
  el('rect', { x: 98, y: 110, width: 460, height: 350, rx: 8, fill: 'rgba(122,90,32,0.15)' }, flift);
  el('rect', { x: 90, y: 100, width: 460, height: 350, rx: 8, fill: 'url(#ylGingham)' }, flift);
  el('rect', { x: 144, y: 150, width: 352, height: 250, rx: 3, fill: '#FFFDF4', stroke: '#EDDFAC', 'stroke-width': 2 }, flift);
  el('image', {
    x: 144, y: 150, width: 352, height: 250,
    href: 'assets/photos/dipanshu-3.jpg',
    'clip-path': 'url(#ylFramePhotoClip)', preserveAspectRatio: 'xMidYMid slice'
  }, flift);
  heart(flift, 468, 372, 13, '#E8504B', 10, '');

  /* ---- the yellow camera (centre) ---- */
  const camG = el('g', { 'class': 'yl-camera-g yl-tap' }, sv);
  const cin = el('g', { 'class': 'yl-in' }, camG);
  cin.style.animationDelay = '0.24s';
  const clift = el('g', { 'class': 'yl-lift' }, cin);
  el('ellipse', { cx: 815, cy: 800, rx: 330, ry: 14, fill: 'rgba(122,90,32,0.16)' }, clift);
  el('path', { d: rr(500, 315, 630, 470, 30), fill: '#F3E18F', stroke: '#DCBF5C', 'stroke-width': 3.5 }, clift);
  el('path', { d: rr(500, 315, 630, 76, 30), fill: '#F8ECA6' }, clift);
  el('line', { x1: 506, y1: 391, x2: 1124, y2: 391, stroke: '#DCBF5C', 'stroke-width': 3 }, clift);
  el('rect', { x: 508, y: 330, width: 24, height: 440, rx: 12, fill: '#E9CB66', opacity: 0.9 }, clift);
  /* viewfinder + mode squares + labels on the top band */
  el('rect', { x: 540, y: 338, width: 46, height: 34, rx: 7, fill: '#3E372E' }, clift);
  el('rect', { x: 547, y: 344, width: 32, height: 22, rx: 4, fill: '#5C5348' }, clift);
  el('circle', { cx: 570, cy: 344, r: 3, fill: '#8C8272', opacity: 0.8 }, clift);
  el('rect', { x: 598, y: 342, width: 18, height: 18, rx: 3, fill: '#FBF3D2', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  el('circle', { cx: 607, cy: 351, r: 3.5, fill: '#D95B4A' }, clift);
  el('rect', { x: 622, y: 342, width: 18, height: 18, rx: 3, fill: '#FBF3D2', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  el('path', { d: 'M 628 347 L 636 351 L 628 355 Z', fill: '#55482A' }, clift);
  ylText(clift, 650, 357, 'DSC-W130', 16, '#55482A', { font: 'Arial, sans-serif', weight: 800 });
  ylText(clift, 744, 357, '<tspan style="font-style:italic">Super</tspan><tspan style="font-weight:800"> SteadyShot</tspan>', 15, '#55482A', { font: 'Arial, sans-serif', html: true });
  el('rect', { x: 1002, y: 338, width: 100, height: 32, rx: 16, fill: '#FBF3D2', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  ylText(clift, 1022, 360, 'W', 16, '#55482A', { font: 'Arial, sans-serif', weight: 800 });
  ylText(clift, 1086, 360, 'T', 16, '#55482A', { font: 'Arial, sans-serif', weight: 800 });
  el('path', { d: 'M 1058 344 L 1052 355 L 1057 355 L 1053 365 L 1062 352 L 1057 352 Z', fill: '#55482A' }, clift);
  /* the screen with Dipanshu's photo, SONY strip underneath */
  el('rect', { x: 540, y: 408, width: 320, height: 296, rx: 16, fill: 'rgba(122,90,32,0.12)' }, clift);
  el('rect', { x: 534, y: 402, width: 320, height: 296, rx: 16, fill: '#1B1712' }, clift);
  el('rect', { x: 554, y: 422, width: 280, height: 208, rx: 6, fill: '#FFFFFF' }, clift);
  el('image', {
    x: 554, y: 422, width: 280, height: 208,
    href: 'assets/photos/dipanshu-1.jpg',
    'clip-path': 'url(#ylCamPhotoClip)', preserveAspectRatio: 'xMidYMid slice'
  }, clift);
  el('path', { d: 'M 570 452 V 436 H 588 M 800 436 H 818 V 452 M 570 598 V 614 H 588 M 800 614 H 818 V 598', fill: 'none', stroke: 'rgba(255,253,240,0.85)', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, clift);
  ylText(clift, 694, 680, 'SONY', 23, '#FFFFFF', { font: 'Arial, sans-serif', weight: 800, anchor: 'middle', ls: 7 });
  /* right column: buttons, mode dial, menu/home, DISP, four-way pad */
  el('rect', { x: 884, y: 406, width: 36, height: 30, rx: 6, fill: '#FBF3D2', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  el('line', { x1: 893, y1: 414, x2: 911, y2: 414, stroke: '#55482A', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, clift);
  el('path', { d: 'M 895 414 L 896 428 L 908 428 L 909 414', fill: 'none', stroke: '#55482A', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, clift);
  el('rect', { x: 928, y: 406, width: 36, height: 30, rx: 6, fill: '#FBF3D2', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  el('path', { d: 'M 941 413 L 952 421 L 941 429 Z', fill: '#55482A' }, clift);
  el('rect', { x: 972, y: 402, width: 30, height: 28, rx: 5, fill: '#FBF3D2', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  el('circle', { cx: 985, cy: 413, r: 5.5, fill: 'none', stroke: '#55482A', 'stroke-width': 2.2 }, clift);
  el('line', { x1: 989, y1: 417, x2: 994, y2: 422, stroke: '#55482A', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, clift);
  el('line', { x1: 982, y1: 411, x2: 988, y2: 411, stroke: '#55482A', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, clift);
  el('rect', { x: 972, y: 436, width: 30, height: 28, rx: 5, fill: '#FBF3D2', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  el('circle', { cx: 985, cy: 447, r: 5.5, fill: 'none', stroke: '#55482A', 'stroke-width': 2.2 }, clift);
  el('line', { x1: 989, y1: 451, x2: 994, y2: 456, stroke: '#55482A', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, clift);
  el('line', { x1: 982, y1: 447, x2: 988, y2: 447, stroke: '#55482A', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, clift);
  el('circle', { cx: 992, cy: 548, r: 54, fill: '#FAF3D8', stroke: '#B49B72', 'stroke-width': 3.5 }, clift);
  for (let i = 0; i < 12; i++) {
    const a = i * 30 * Math.PI / 180;
    el('line', {
      x1: 992 + 44 * Math.cos(a), y1: 548 + 44 * Math.sin(a),
      x2: 992 + 50 * Math.cos(a), y2: 548 + 50 * Math.sin(a),
      stroke: '#55482A', 'stroke-width': 2.6, 'stroke-linecap': 'round'
    }, clift);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 + 15) * Math.PI / 180;
    const gx = 992 + 31 * Math.cos(a), gy = 548 + 31 * Math.sin(a);
    if (i % 3 === 0) el('rect', { x: gx - 4, y: gy - 4, width: 8, height: 8, rx: 1.5, fill: 'none', stroke: '#55482A', 'stroke-width': 1.8 }, clift);
    else if (i % 3 === 1) el('path', { d: 'M ' + (gx - 4) + ' ' + (gy + 3.5) + ' L ' + gx + ' ' + (gy - 4) + ' L ' + (gx + 4) + ' ' + (gy + 3.5) + ' Z', fill: '#55482A' }, clift);
    else el('circle', { cx: gx, cy: gy, r: 3.6, fill: 'none', stroke: '#55482A', 'stroke-width': 1.8 }, clift);
  }
  el('circle', { cx: 992, cy: 548, r: 15, fill: '#F3E7B0', stroke: '#B49B72', 'stroke-width': 2.5 }, clift);
  el('circle', { cx: 992, cy: 548, r: 4, fill: '#B49B72' }, clift);
  ylText(clift, 924, 632, 'MENU', 14, '#55482A', { font: 'Arial, sans-serif', weight: 800, anchor: 'middle' });
  el('circle', { cx: 924, cy: 648, r: 9, fill: '#EFE3AE', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  ylText(clift, 1058, 632, 'HOME', 14, '#55482A', { font: 'Arial, sans-serif', weight: 800, anchor: 'middle' });
  el('circle', { cx: 1058, cy: 648, r: 9, fill: '#EFE3AE', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  el('rect', { x: 886, y: 668, width: 64, height: 26, rx: 13, fill: '#EFE3AE', stroke: '#8A7638', 'stroke-width': 2 }, clift);
  ylText(clift, 918, 686, 'DISP', 13, '#55482A', { font: 'Arial, sans-serif', weight: 800, anchor: 'middle' });
  el('circle', { cx: 1044, cy: 714, r: 30, fill: '#FAF3D8', stroke: '#B49B72', 'stroke-width': 3 }, clift);
  el('path', { d: 'M 1044 690 L 1049 699 L 1039 699 Z', fill: '#55482A' }, clift);
  el('path', { d: 'M 1044 738 L 1049 729 L 1039 729 Z', fill: '#55482A' }, clift);
  el('path', { d: 'M 1020 714 L 1029 709 L 1029 719 Z', fill: '#55482A' }, clift);
  el('path', { d: 'M 1068 714 L 1059 709 L 1059 719 Z', fill: '#55482A' }, clift);
  el('circle', { cx: 1044, cy: 714, r: 6, fill: '#E3D38F', stroke: '#B49B72', 'stroke-width': 2 }, clift);
  el('circle', { cx: 528, cy: 762, r: 3.5, fill: '#C9AC55' }, clift);
  el('circle', { cx: 1108, cy: 762, r: 3.5, fill: '#C9AC55' }, clift);

  /* ---- the sleepy sun, tucked against the camera ---- */
  const sunG = el('g', {}, sv);
  const s1 = el('g', { 'class': 'yl-in' }, sunG);
  s1.style.animationDelay = '0.36s';
  const s2 = el('g', { 'class': 'yl-bob' }, s1);
  s2.style.animationDelay = '-2s';
  const sg = el('g', { transform: 'translate(1165 448)' }, s2);
  for (let i = 0; i < 12; i++) {
    const a = i * 30, long = i % 2 === 0;
    const r2 = long ? 66 : 52, w = long ? 26 : 20;
    const rad = (a - 90) * Math.PI / 180;
    const tx = r2 * Math.cos(rad), ty = r2 * Math.sin(rad);
    const px = Math.cos(rad + Math.PI / 2), py = Math.sin(rad + Math.PI / 2);
    const b1x = 38 * Math.cos(rad) + px * w / 2, b1y = 38 * Math.sin(rad) + py * w / 2;
    const b2x = 38 * Math.cos(rad) - px * w / 2, b2y = 38 * Math.sin(rad) - py * w / 2;
    el('path', {
      d: 'M ' + b1x.toFixed(1) + ' ' + b1y.toFixed(1) + ' L ' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ' L ' + b2x.toFixed(1) + ' ' + b2y.toFixed(1) + ' Z',
      fill: long ? '#E8702E' : '#D95B26', stroke: '#C4551F', 'stroke-width': 2, 'stroke-linejoin': 'round'
    }, sg);
  }
  el('circle', { cx: 0, cy: 0, r: 47, fill: '#F6A93B', stroke: '#DD8A2E', 'stroke-width': 2.5 }, sg);
  el('path', { d: 'M -24 -8 Q -16 -17 -8 -8', fill: 'none', stroke: '#6B3418', 'stroke-width': 3.5, 'stroke-linecap': 'round' }, sg);
  el('path', { d: 'M 8 -8 Q 16 -17 24 -8', fill: 'none', stroke: '#6B3418', 'stroke-width': 3.5, 'stroke-linecap': 'round' }, sg);
  el('circle', { cx: -27, cy: 4, r: 7.5, fill: '#F2B48C', opacity: 0.9 }, sg);
  el('circle', { cx: 27, cy: 4, r: 7.5, fill: '#F2B48C', opacity: 0.9 }, sg);
  el('path', { d: 'M -7 14 Q 0 22 7 14', fill: 'none', stroke: '#6B3418', 'stroke-width': 3.5, 'stroke-linecap': 'round' }, sg);

  /* ---- the lily, leaning over the panel edge ---- */
  const lilIn = el('g', { 'class': 'yl-in' }, sv);
  lilIn.style.animationDelay = '0.48s';
  const lg = el('g', { transform: 'translate(255 712)' }, lilIn);
  el('ellipse', { cx: 6, cy: 100, rx: 112, ry: 16, fill: 'rgba(122,90,32,0.14)' }, lg);
  ylPetal(lg, -55, 102, '#F6E070', '#FDF8DC');
  ylPetal(lg, -18, 112, '#F6E070', '#FDF8DC');
  ylPetal(lg, 20, 112, '#F6E070', '#FDF8DC');
  ylPetal(lg, 57, 102, '#F6E070', '#FDF8DC');
  ylPetal(lg, 132, 88, '#E9C64B', '#FDF8DC');
  ylPetal(lg, 228, 86, '#E9C64B', '#FDF8DC');
  el('circle', { cx: 0, cy: -6, r: 11, fill: '#E4B93C' }, lg);
  [[-34, -78, -35], [-8, -92, -6], [22, -84, 24], [44, -62, 42]].forEach(function (st) {
    el('path', {
      d: 'M 0 -6 Q ' + (st[0] * 0.5).toFixed(1) + ' ' + (st[1] * 0.55).toFixed(1) + ' ' + st[0] + ' ' + st[1],
      fill: 'none', stroke: '#C97A2E', 'stroke-width': 3.4, 'stroke-linecap': 'round'
    }, lg);
    el('ellipse', { cx: st[0], cy: st[1], rx: 8, ry: 4.5, fill: '#8A4A22', transform: 'rotate(' + st[2] + ' ' + st[0] + ' ' + st[1] + ')' }, lg);
  });

  /* ---- the note card (bottom right) ---- */
  const noteIn = el('g', { 'class': 'yl-in' }, sv);
  noteIn.style.animationDelay = '0.6s';
  const ng = el('g', { transform: 'translate(1140 592)' }, noteIn);
  el('rect', { x: 8, y: 10, width: 372, height: 268, fill: 'rgba(122,90,32,0.15)' }, ng);
  el('rect', { x: 0, y: 0, width: 372, height: 268, fill: '#FBF2D2' }, ng);
  const serif = "Georgia, 'Times New Roman', serif";
  ylText(ng, 186, 74, 'You are my yellow', 36, '#4F7A3A', { font: serif, style: 'italic', weight: 700, anchor: 'middle' });
  ylText(ng, 186, 110, '(my yellow)', 20, '#4F7A3A', { font: serif, style: 'italic', weight: 700, anchor: 'middle' });
  el('line', { x1: 44, y1: 140, x2: 328, y2: 140, stroke: '#4F7A3A', 'stroke-width': 1.6, opacity: 0.45 }, ng);
  ylText(ng, 44, 182, 'To be someone\u2019s everything,', 19, '#5E8A48', { font: serif, style: 'italic', weight: 700 });
  ylText(ng, 44, 210, 'the reason someone smiles,', 19, '#5E8A48', { font: serif, style: 'italic', weight: 700 });
  ylText(ng, 44, 238, 'their favorite person.', 19, '#5E8A48', { font: serif, style: 'italic', weight: 700 });

  /* ---- the two pale stars from the poster ---- */
  ylOutlineStar(sv, 556, 106, 64, -18, '0.18s');
  ylOutlineStar(sv, 508, 792, 58, 14, '0.3s');

  /* ---- the Spotify card (top right) ---- */
  const spotG = el('g', { 'class': 'yl-spotify-g yl-tap' }, sv);
  const sin = el('g', { 'class': 'yl-in' }, spotG);
  const slift = el('g', { 'class': 'yl-lift' }, sin);
  el('rect', { x: 1126, y: 62, width: 372, height: 250, rx: 12, fill: 'rgba(122,90,32,0.16)' }, slift);
  el('rect', { x: 1118, y: 52, width: 372, height: 250, rx: 12, fill: '#F8DF8B' }, slift);
  el('rect', { x: 1152, y: 78, width: 60, height: 60, rx: 8, fill: '#241C12' }, slift);
  el('circle', { cx: 1182, cy: 108, r: 17, fill: '#4A3316' }, slift);
  el('path', { d: starPath(15, 6.5), fill: '#E8A23B', transform: 'translate(1182 106) rotate(-8)' }, slift);
  el('circle', { cx: 1164, cy: 92, r: 1.8, fill: '#F2D06B' }, slift);
  el('circle', { cx: 1197, cy: 124, r: 1.8, fill: '#F2D06B' }, slift);
  el('circle', { cx: 1160, cy: 122, r: 1.5, fill: '#F2D06B', opacity: 0.8 }, slift);
  ylText(slift, 1230, 104, 'Yellow', 25, '#4F451F', { weight: 800 });
  ylText(slift, 1230, 128, 'Coldplay', 15, '#6B5D2E', { weight: 700 });
  ylText(slift, 1152, 186, 'Look at the stars', 27, '#4A3F1D', { weight: 800 });
  ylText(slift, 1152, 220, 'Look how they shine', 27, '#4A3F1D', { weight: 800 });
  ylText(slift, 1152, 254, 'for you', 27, '#4A3F1D', { weight: 800 });
  const spLogo = el('g', { transform: 'translate(1166 274)' }, slift);
  el('circle', { cx: 0, cy: 0, r: 13, fill: '#1DB954' }, spLogo);
  el('path', { d: 'M -7.5 0.5 A 8.5 8.5 0 0 1 7.5 0.5', fill: 'none', stroke: '#17301A', 'stroke-width': 2.6, 'stroke-linecap': 'round' }, spLogo);
  el('path', { d: 'M -5.5 3.8 A 6 6 0 0 1 5.5 3.8', fill: 'none', stroke: '#17301A', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, spLogo);
  el('path', { d: 'M -3.5 6.8 A 3.8 3.8 0 0 1 3.5 6.8', fill: 'none', stroke: '#17301A', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, spLogo);
  ylText(slift, 1188, 285, 'Spotify', 21, '#4F451F', { weight: 800 });
  YR.spotG = spotG;

  /* ephemeral fx layers + camera flash */
  YR.notes = el('g', {}, sv);
  YR.fx = el('g', {}, sv);
  YR.flash = el('rect', { 'class': 'yl-flash', width: 1600, height: 900, fill: '#FFF6D8' }, sv);
  const chHold = el('g', { transform: 'translate(694 528)' }, sv);
  YR.camHeartG = heart(chHold, 0, 0, 30, '#E8504B', 0, 'yl-camheart');

  spotG.addEventListener('click', ylSpotifyClick);
  camG.addEventListener('click', ylCameraClick);
  frameG.addEventListener('click', ylFrameClick);
}

/* ----- little moments on the poster ----- */
function ylNoteGlyph(parent, x, y, s, color) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ') scale(' + s + ')' }, parent);
  el('ellipse', { cx: -5, cy: 0, rx: 6.5, ry: 5, fill: color, transform: 'rotate(-18 -5 0)' }, g);
  el('line', { x1: 1, y1: -2, x2: 1, y2: -26, stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
  el('path', { d: 'M 1 -26 C 9 -24 14 -18 12 -9', fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round' }, g);
}
function ylSpawnNote() {
  if (!yellowPage.on || !YR || !YR.notes) return;
  const outer = el('g', { transform: 'translate(' + (1140 + rand(16, 330)).toFixed(0) + ' 296)' }, YR.notes);
  const g = el('g', { 'class': 'yl-note' }, outer);
  g.style.setProperty('--nx', Math.round(rand(-34, 34)) + 'px');
  ylNoteGlyph(g, 0, 0, rand(0.8, 1.25), ['#4F451F', '#1DB954', '#E8504B'][Math.floor(rand(0, 3))]);
  setTimeout(function () { if (outer.parentNode) outer.parentNode.removeChild(outer); }, 2500);
}
function ylSpawnHeart() {
  if (!yellowPage.on || !YR || !YR.fx) return;
  const outer = el('g', { transform: 'translate(' + (300 + rand(-110, 130)).toFixed(0) + ' ' + (250 + rand(-60, 60)).toFixed(0) + ')' }, YR.fx);
  const g = el('g', { 'class': 'yl-fxheart' }, outer);
  g.style.setProperty('--nx', Math.round(rand(-40, 40)) + 'px');
  heart(g, 0, 0, rand(10, 18), ['#F29FB9', '#E75C68', '#F6C24E', '#F7A28B'][Math.floor(rand(0, 4))], rand(-16, 16));
  setTimeout(function () { if (outer.parentNode) outer.parentNode.removeChild(outer); }, 2000);
}
function ylSpotifyClick() {
  if (!yellowPage.on) return;
  AE.pop();
  ylSpawnNote();
}
function ylCameraClick() {
  if (!yellowPage.on || !YR) return;
  AE.shutter();
  const f = YR.flash;
  f.classList.remove('go'); void f.getBoundingClientRect(); f.classList.add('go');
  const h = YR.camHeartG;
  h.classList.remove('go'); void h.getBoundingClientRect(); h.classList.add('go');
  setTimeout(function () { if (yellowPage.on) AE.mwah(); }, 380);
}
function ylFrameClick() {
  if (!yellowPage.on) return;
  AE.pop();
  AE.sparkle();
  for (let i = 0; i < 6; i++) {
    setTimeout(ylSpawnHeart, i * 90);
  }
}
function startYlPlay() {
  yellowPage.playing = true;
  ylClearTimers();
  ckHidePrompt();
  AE.chime();
  AE.playTrack('yellow'); // the Spotify card always plays "our song", whatever the picker says
  if (YR && YR.spotG) YR.spotG.classList.add('playing');
  if (ylNoteTimer) clearInterval(ylNoteTimer);
  ylNoteTimer = setInterval(ylSpawnNote, 640);
  ylSpawnNote();
}
function ylTogglePlay() {
  if (yellowPage.playing) {
    yellowPage.playing = false;
    ylClearTimers();
    if (ylNoteTimer) { clearInterval(ylNoteTimer); ylNoteTimer = null; }
    if (YR && YR.spotG) YR.spotG.classList.remove('playing');
    AE.tick();
  } else {
    startYlPlay();
  }
}
function ylResetState() {
  yellowPage.playing = false;
  if (YR && YR.spotG) YR.spotG.classList.remove('playing');
  if (YR && YR.notes) { while (YR.notes.firstChild) YR.notes.removeChild(YR.notes.firstChild); }
  if (YR && YR.fx) { while (YR.fx.firstChild) YR.fx.removeChild(YR.fx.firstChild); }
}
function goYellowPage() {
  if (yellowPage.on) return;
  yellowPage.on = true;
  ylClearTimers();
  const b = $('partyBanner');
  if (b) b.classList.remove('show');
  ckHidePrompt();
  stopLovePage();
  AE.init(); AE.resume();
  AE.setScene('yellow');
  if (drive.on) { drive.on = false; AE.engineStop(); }
  bake.on = false;
  award.on = false;
  document.body.classList.remove('drive-mode');
  document.body.classList.remove('cookie-mode');
  document.body.classList.remove('award-mode');
  [['driveLayer'], ['cookieLayer'], ['awardLayer']].forEach(function (id) {
    const ly = $(id[0]);
    if (ly) { ly.classList.remove('on'); ly.setAttribute('aria-hidden', 'true'); }
  });
  AE.whoosh();
  const veil = $('driveVeil');
  veil.classList.add('on');
  setTimeout(function () {
    document.body.classList.add('yellow-mode');
    const ly = $('yellowLayer');
    if (ly) { ly.classList.add('on'); ly.setAttribute('aria-hidden', 'false'); }
    if (!yellowPage.built) { yellowPage.built = true; buildYellowPage(); }
    ylResetState();
    AE.chime();
    confettiBurst(20, 'ylConfetti');
  }, 850);
  setTimeout(function () { veil.classList.remove('on'); }, 1750);
}
function stopYellowPage() {
  yellowPage.on = false;
  yellowPage.playing = false;
  ylClearTimers();
  if (ylNoteTimer) { clearInterval(ylNoteTimer); ylNoteTimer = null; }
  document.body.classList.remove('yellow-mode');
  const ly = $('yellowLayer');
  if (ly) { ly.classList.remove('on'); ly.setAttribute('aria-hidden', 'true'); }
  ckHidePrompt();
}

/* ----- auto-play used by the #cookieauto test deep-link ----- */
function ckAuto() {
  let ingI = 0, icedI = 0, phase = 0;
  const iv = setInterval(function () {
    if (phase === 0) {
      if (bake.step === 1 && ingI < 5) ckAddIngredient(ingI++);
      else if (bake.step === 2) phase = 1;
    } else if (phase === 1) {
      if (bake.step === 2 && bake.stirs < bake.STIRS) ckStir();
      else if (bake.step === 3) phase = 2;
    } else if (phase === 2) {
      if (bake.step === 3 && bake.stamped < bake.STAMPS) ckStampSlot();
      else if (bake.step === 4) phase = 3;
    } else if (phase === 3) {
      if (bake.step === 4) ckStartBake();
      else if (bake.step === 5) phase = 4;
    } else if (phase === 4) {
      if (bake.step === 5 && icedI < 6) ckIceCookie(icedI++);
      else if (bake.step === 6) phase = 5;
    } else if (phase === 5) {
      if (bake.step === 6) ckFeedKomal();
      else if (bake.step === 7) phase = 6;
    } else if (phase === 6) {
      if (bake.step === 7) { ckFeedCoco(); clearInterval(iv); }
    }
  }, 480);
}

/* ================= award night: the grandest, fluffiest ceremony =================
   A grand stage, red curtains, a marquee, two little narrators in the booth,
   Coco and Kyne presenting, four very suspenseful nominations, a golden
   envelope, a trophy, and a letter from Coco that translates from woof. */
const award = { on: false, built: false, step: -1, view: 'wide', done: false, card: 0, translated: false };
let AR = null;

const SAMPLE_COCO_LETTER = [
  'dear dipanshu, i am coco and i want you to know that you are the most amazing brother ever.',
  'you take care of me, you bring me my meds whenever i\'m a little sick. you feed me, you take to the walks, they are the part of my day that i appreciate the most.',
  'moreover, i don\'t think so i could ever get a brother like you. you are the best boyfriend to komal bhabhi too.',
  'i love you and our cuddling dipanshu. woof woof'
].join('\n');
const COCO_KEY = 'cocoLetter';
function getCocoLetter() {
  try {
    const v = localStorage.getItem(COCO_KEY);
    if (v && v.trim()) return v.trim().slice(0, 900);
  } catch (e) {}
  return SAMPLE_COCO_LETTER;
}

function awWrap(text, maxChars) {
  const out = [];
  String(text).split('\n').forEach(function (para) {
    if (!para.trim()) { out.push(''); return; }
    const words = para.trim().split(/\s+/);
    let line = '';
    words.forEach(function (w) {
      if (line && (line + ' ' + w).length > maxChars) { out.push(line); line = w; }
      else line = line ? line + ' ' + w : w;
    });
    if (line) out.push(line);
  });
  return out.slice(0, 24);
}

/* ----- avatar bubbles for pets and narrators ----- */
function penAvatarSVG() {
  return '<svg viewBox="0 0 60 60">' +
    '<circle cx="30" cy="34" r="26" fill="#2E3350"/>' +
    '<ellipse cx="30" cy="41" rx="15" ry="17" fill="#FFF9EC"/>' +
    '<circle cx="22" cy="24" r="5" fill="#FFFFFF"/><circle cx="38" cy="24" r="5" fill="#FFFFFF"/>' +
    '<circle cx="22" cy="24" r="2.2" fill="#141030"/><circle cx="38" cy="24" r="2.2" fill="#141030"/>' +
    '<path d="M 26 30 L 34 30 L 30 36 Z" fill="#F2A23B"/>' +
    '<path d="M 24 42 L 24 48 L 29 45 Z M 36 42 L 36 48 L 31 45 Z" fill="#E8504B"/>' +
    '</svg>';
}
function owlAvatarSVG() {
  return '<svg viewBox="0 0 60 60">' +
    '<circle cx="30" cy="32" r="26" fill="#C9A96B"/>' +
    '<path d="M 12 16 L 8 6 L 20 12 Z" fill="#C9A96B"/><path d="M 48 16 L 52 6 L 40 12 Z" fill="#C9A96B"/>' +
    '<circle cx="21" cy="26" r="8" fill="#FFF9EC" stroke="#5B4632" stroke-width="2.5"/>' +
    '<circle cx="39" cy="26" r="8" fill="#FFF9EC" stroke="#5B4632" stroke-width="2.5"/>' +
    '<circle cx="21" cy="26" r="3" fill="#141030"/><circle cx="39" cy="26" r="3" fill="#141030"/>' +
    '<path d="M 27 33 L 33 33 L 30 38 Z" fill="#F2A23B"/>' +
    '<ellipse cx="17" cy="44" rx="5" ry="3" fill="#B08850" opacity="0.7"/><ellipse cx="43" cy="44" rx="5" ry="3" fill="#B08850" opacity="0.7"/>' +
    '</svg>';
}
function cocoAvatarSVG() {
  return '<svg viewBox="0 0 60 60">' +
    '<ellipse cx="16" cy="14" rx="8" ry="13" fill="#D9A75E" transform="rotate(-16 16 14)"/>' +
    '<ellipse cx="44" cy="14" rx="8" ry="13" fill="#D9A75E" transform="rotate(16 44 14)"/>' +
    '<circle cx="30" cy="34" r="24" fill="#EDC98F"/>' +
    '<ellipse cx="30" cy="42" rx="12" ry="9" fill="#F7E7C8"/>' +
    '<ellipse cx="30" cy="38" rx="4.5" ry="3.5" fill="#6E4632"/>' +
    '<circle cx="20" cy="29" r="3" fill="#4A3728"/><circle cx="40" cy="29" r="3" fill="#4A3728"/>' +
    '<circle cx="21" cy="28" r="1" fill="#FFFFFF"/><circle cx="41" cy="28" r="1" fill="#FFFFFF"/>' +
    '<path d="M 23 47 Q 30 52 37 47" stroke="#E8504B" stroke-width="3" fill="none" stroke-linecap="round"/>' +
    '</svg>';
}
function kyneAvatarSVG() {
  return '<svg viewBox="0 0 60 60">' +
    '<path d="M 14 20 L 10 4 L 26 12 Z" fill="#F4F1EC"/><path d="M 15 18 L 13 9 L 23 13 Z" fill="#F5B8C4"/>' +
    '<path d="M 46 20 L 50 4 L 34 12 Z" fill="#E8A96F"/><path d="M 45 18 L 47 9 L 37 13 Z" fill="#E8A96F"/>' +
    '<circle cx="30" cy="34" r="24" fill="#F4F1EC"/>' +
    '<circle cx="21" cy="30" r="3" fill="#4A3728"/><circle cx="39" cy="30" r="3" fill="#4A3728"/>' +
    '<path d="M 26 39 Q 30 42 34 39" stroke="#4A3728" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
    '<ellipse cx="30" cy="35" rx="3" ry="2.2" fill="#F0917E"/>' +
    '<g stroke="#C9C2B4" stroke-width="1.6" stroke-linecap="round"><line x1="8" y1="36" x2="16" y2="35"/><line x1="8" y1="41" x2="16" y2="40"/><line x1="52" y1="36" x2="44" y2="35"/><line x1="52" y1="41" x2="44" y2="40"/></g>' +
    '<path d="M 18 48 Q 30 53 42 48" stroke="#F6C955" stroke-width="3" fill="none"/>' +
    '</svg>';
}

/* ----- small doodles for the letter ----- */
function pawDoodle(parent, x, y, color) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(-14)', opacity: 0.75 }, parent);
  el('ellipse', { cx: 0, cy: 2, rx: 6.5, ry: 5.5, fill: color }, g);
  el('circle', { cx: -4.5, cy: -4.5, r: 2.2, fill: color }, g);
  el('circle', { cx: -0.5, cy: -6, r: 2.2, fill: color }, g);
  el('circle', { cx: 4, cy: -4.5, r: 2.2, fill: color }, g);
}
function boneDoodle(parent, x, y, color) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')', opacity: 0.85 }, parent);
  el('line', { x1: -13, y1: 0, x2: 13, y2: 0, stroke: color, 'stroke-width': 5, 'stroke-linecap': 'round' }, g);
  el('circle', { cx: -13, cy: -3.5, r: 3.4, fill: color }, g);
  el('circle', { cx: -13, cy: 3.5, r: 3.4, fill: color }, g);
  el('circle', { cx: 13, cy: -3.5, r: 3.4, fill: color }, g);
  el('circle', { cx: 13, cy: 3.5, r: 3.4, fill: color }, g);
}

/* ----- narrators: a penguin and an owl in the commentary box ----- */
function awPenguin(parent, x, y) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  const inner = el('g', { 'class': 'ck-sway' }, g);
  el('ellipse', { cx: 0, cy: -18, rx: 14, ry: 17, fill: '#2E3350' }, inner);
  el('ellipse', { cx: 0, cy: -14, rx: 8.5, ry: 11, fill: '#FFF9EC' }, inner);
  el('circle', { cx: 0, cy: -38, r: 11.5, fill: '#2E3350' }, inner);
  el('circle', { cx: -4, cy: -39.5, r: 2.6, fill: '#FFFFFF' }, inner);
  el('circle', { cx: 4, cy: -39.5, r: 2.6, fill: '#FFFFFF' }, inner);
  el('circle', { cx: -4, cy: -39.5, r: 1.2, fill: '#141030' }, inner);
  el('circle', { cx: 4, cy: -39.5, r: 1.2, fill: '#141030' }, inner);
  el('path', { d: 'M -3 -35 L 3 -35 L 0 -30.5 Z', fill: '#F2A23B' }, inner);
  el('path', { d: 'M -5 -27 L -5 -21 L -1 -24 Z M 5 -27 L 5 -21 L 1 -24 Z', fill: '#E8504B' }, inner);
  el('path', { d: 'M -13 -20 Q -19 -14 -15 -8', stroke: '#2E3350', 'stroke-width': 4.5, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('path', { d: 'M 13 -20 Q 19 -14 15 -8', stroke: '#2E3350', 'stroke-width': 4.5, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('ellipse', { cx: -5, cy: -1, rx: 4.5, ry: 2, fill: '#F2A23B' }, inner);
  el('ellipse', { cx: 5, cy: -1, rx: 4.5, ry: 2, fill: '#F2A23B' }, inner);
  return g;
}
function awOwl(parent, x, y) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  const inner = el('g', { 'class': 'ck-sway' }, g);
  inner.style.animationDelay = '-1.6s';
  el('ellipse', { cx: 0, cy: -18, rx: 15, ry: 18, fill: '#C9A96B' }, inner);
  el('ellipse', { cx: 0, cy: -13, rx: 10, ry: 12, fill: '#F3E3C0' }, inner);
  el('path', { d: 'M -12 -34 L -15 -44 L -6 -38 Z', fill: '#C9A96B' }, inner);
  el('path', { d: 'M 12 -34 L 15 -44 L 6 -38 Z', fill: '#C9A96B' }, inner);
  el('circle', { cx: 0, cy: -37, r: 11.5, fill: '#C9A96B' }, inner);
  el('circle', { cx: -4.5, cy: -38, r: 4.6, fill: '#FFF9EC', stroke: '#5B4632', 'stroke-width': 1.6 }, inner);
  el('circle', { cx: 4.5, cy: -38, r: 4.6, fill: '#FFF9EC', stroke: '#5B4632', 'stroke-width': 1.6 }, inner);
  el('circle', { cx: -4.5, cy: -38, r: 1.8, fill: '#141030' }, inner);
  el('circle', { cx: 4.5, cy: -38, r: 1.8, fill: '#141030' }, inner);
  el('path', { d: 'M -2.4 -33 L 2.4 -33 L 0 -29.5 Z', fill: '#F2A23B' }, inner);
  el('path', { d: 'M -14 -16 Q -20 -10 -15 -4', stroke: '#C9A96B', 'stroke-width': 4.5, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('path', { d: 'M 14 -16 Q 20 -10 15 -4', stroke: '#C9A96B', 'stroke-width': 4.5, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('ellipse', { cx: -5, cy: -1, rx: 4.5, ry: 2, fill: '#B08850' }, inner);
  el('ellipse', { cx: 5, cy: -1, rx: 4.5, ry: 2, fill: '#B08850' }, inner);
  return g;
}

/* ----- chibi couple in gala outfits (two arms, so the trophy can go overhead) ----- */
function awPerson(parent, x, y, who) {
  const isK = who === 'kom';
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  const inner = el('g', { 'class': 'ck-sway' }, g);
  if (isK) inner.style.animationDelay = '-1.2s';
  el('ellipse', { cx: 0, cy: 46, rx: 32, ry: 8, fill: 'rgba(0,0,0,0.25)' }, g);
  if (isK) {
    el('path', { d: 'M -30 -30 C -42 14 -38 34 -27 38 C -20 16 -24 -14 -22 -30 Z', fill: '#5B4632' }, inner);
    el('path', { d: 'M 30 -30 C 42 14 38 34 27 38 C 20 16 24 -14 22 -30 Z', fill: '#5B4632' }, inner);
  }
  el('ellipse', { cx: 0, cy: 0, rx: 30, ry: 40, fill: isK ? '#F7B2CE' : '#2E3A66' }, inner);
  if (isK) {
    el('path', { d: 'M -20 6 Q 0 20 20 6 L 16 -2 Q 0 10 -16 -2 Z', fill: '#FFF3DC', opacity: 0.9 }, inner);
    el('path', { d: starPath(6, 2.6), fill: '#F6C955', transform: 'translate(0 14)' }, inner);
  } else {
    el('path', { d: 'M -9 -4 L 0 14 L 9 -4 Z', fill: '#FFF9EC' }, inner);
    el('path', { d: 'M -7 -11 L -7 -5 L -1 -8 Z M 7 -11 L 7 -5 L 1 -8 Z', fill: '#E8504B' }, inner);
    el('circle', { cx: 0, cy: -8, r: 1.8, fill: '#C93A36' }, inner);
  }
  const armLw = el('g', { transform: 'translate(-26 -12)' }, inner);
  const armL = el('g', { 'class': 'ck-arm arm-k' }, armLw);
  el('path', { d: 'M 0 0 L -14 26', stroke: isK ? '#F7B2CE' : '#2E3A66', 'stroke-width': 9, fill: 'none', 'stroke-linecap': 'round' }, armL);
  el('circle', { cx: -14, cy: 26, r: 6, fill: '#F6DFAE' }, armL);
  const armRw = el('g', { transform: 'translate(26 -12)' }, inner);
  const armR = el('g', { 'class': 'ck-arm' }, armRw);
  el('path', { d: 'M 0 0 L 14 26', stroke: isK ? '#F7B2CE' : '#2E3A66', 'stroke-width': 9, fill: 'none', 'stroke-linecap': 'round' }, armR);
  el('circle', { cx: 14, cy: 26, r: 6, fill: '#F6DFAE' }, armR);
  el('circle', { cx: 0, cy: -52, r: 26, fill: '#F6DFAE' }, inner);
  if (isK) {
    el('path', { d: 'M -26 -54 C -26 -74 -14 -80 0 -80 C 14 -80 26 -74 26 -54 C 18 -64 10 -67 0 -67 C -10 -67 -18 -64 -26 -54 Z', fill: '#5B4632' }, inner);
    el('path', { d: 'M -17 -72 L -25 -80 L -25 -64 Z', fill: '#E8504B' }, inner);
    el('path', { d: 'M -17 -72 L -9 -80 L -9 -64 Z', fill: '#E8504B' }, inner);
    el('circle', { cx: -17, cy: -72, r: 2.6, fill: '#C93A36' }, inner);
    el('path', { d: 'M -10 -82 L -6 -88 L -2 -82 Z', fill: '#F6C955' }, inner);
    el('path', { d: 'M -2 -83 L 2 -91 L 6 -83 Z', fill: '#F6C955' }, inner);
    el('path', { d: 'M 6 -82 L 10 -88 L 14 -82 Z', fill: '#F6C955' }, inner);
  } else {
    el('path', { d: 'M -26 -50 C -27 -72 -14 -78 0 -78 C 14 -78 27 -72 26 -50 C 21 -62 15 -64 10 -72 C 5 -64 -2 -66 -6 -73 C -11 -64 -19 -62 -26 -50 Z', fill: '#4A3728' }, inner);
  }
  const face = el('g', { 'class': 'ck-face' }, inner);
  const eo = el('g', { 'class': 'eyes-open' }, face);
  el('circle', { cx: -9, cy: -53, r: 3.1, fill: '#4A3728' }, eo);
  el('circle', { cx: 11, cy: -53, r: 3.1, fill: '#4A3728' }, eo);
  el('circle', { cx: -8, cy: -54, r: 1, fill: '#FFFFFF' }, eo);
  el('circle', { cx: 12, cy: -54, r: 1, fill: '#FFFFFF' }, eo);
  const eh = el('g', { 'class': 'eyes-happy' }, face);
  el('path', { d: 'M -12.5 -52 Q -9 -57 -5.5 -52', stroke: '#4A3728', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round' }, eh);
  el('path', { d: 'M 7.5 -52 Q 11 -57 14.5 -52', stroke: '#4A3728', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round' }, eh);
  el('ellipse', { cx: -17, cy: -45, rx: 5, ry: 3.2, fill: '#F798A0', opacity: 0.85 }, face);
  el('ellipse', { cx: 17, cy: -45, rx: 5, ry: 3.2, fill: '#F798A0', opacity: 0.85 }, face);
  el('path', { d: 'M -5 -43 Q 0 -38 5 -43', stroke: '#B98A5E', 'stroke-width': 2.4, fill: 'none', 'stroke-linecap': 'round' }, face);
  return { g: g, inner: inner, armL: armL, armR: armR, face: face };
}

/* ----- the presenters: Coco (trophy courier) and Kyne (envelope courier, she is very proud) ----- */
function awCocoBuild(parent, x, y) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  el('ellipse', { cx: 0, cy: 4, rx: 50, ry: 10, fill: 'rgba(0,0,0,0.25)' }, g);
  const inner = el('g', { 'class': 'ck-coco-inner' }, g);
  el('path', { d: 'M 30 -10 Q 52 -16 50 -36 Q 49 -46 40 -42', stroke: '#D9A75E', 'stroke-width': 8.5, fill: 'none', 'stroke-linecap': 'round', 'class': 'pet-tail' }, inner);
  el('ellipse', { cx: -14, cy: -14, rx: 30, ry: 24, fill: '#EDC98F' }, inner);
  el('ellipse', { cx: 6, cy: -20, rx: 20, ry: 24, fill: '#EDC98F' }, inner);
  el('ellipse', { cx: -2, cy: 0, rx: 7, ry: 4.5, fill: '#F7E7C8' }, inner);
  el('ellipse', { cx: 14, cy: 0, rx: 7, ry: 4.5, fill: '#F7E7C8' }, inner);
  el('circle', { cx: 4, cy: -52, r: 21, fill: '#EDC98F' }, inner);
  el('ellipse', { cx: 9, cy: -45, rx: 11, ry: 8.5, fill: '#F7E7C8' }, inner);
  el('ellipse', { cx: -14, cy: -60, rx: 8, ry: 13, fill: '#D9A75E', transform: 'rotate(24 -14 -60)' }, inner);
  el('circle', { cx: 9, cy: -48, r: 3, fill: '#6E4632' }, inner);
  el('circle', { cx: -3, cy: -55, r: 2.8, fill: '#4A3728' }, inner);
  el('circle', { cx: 11, cy: -55, r: 2.8, fill: '#4A3728' }, inner);
  el('circle', { cx: -2.2, cy: -56, r: 0.9, fill: '#FFFFFF' }, inner);
  el('circle', { cx: 11.8, cy: -56, r: 0.9, fill: '#FFFFFF' }, inner);
  el('path', { d: 'M -2 -40 Q 4 -36 10 -40', stroke: '#E8504B', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('path', { d: 'M -24 -34 Q 4 -27 28 -35', stroke: '#E8504B', 'stroke-width': 4.5, fill: 'none' }, inner);
  el('path', { d: 'M -6 -30 L -6 -22 L 0 -26 Z M 10 -30 L 10 -22 L 4 -26 Z', fill: '#B02038' }, inner);
  el('circle', { cx: 2, cy: -26, r: 2, fill: '#8E1830' }, inner);
  el('ellipse', { cx: -16, cy: -26, rx: 19, ry: 7.5, fill: '#B02038', stroke: '#8E1830', 'stroke-width': 2, transform: 'rotate(-8 -16 -26)' }, inner);
  el('line', { x1: -30, y1: -28, x2: -2, y2: -23, stroke: '#C9A96B', 'stroke-width': 2.5, 'stroke-dasharray': '4 3' }, inner);
  g.classList.add('ck-coco');
  return g;
}
function awKyneBuild(parent, x, y) {
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, parent);
  const inner = el('g', { 'class': 'ck-pet-idle' }, g);
  el('path', { d: 'M 15 -4 Q 34 -8 31 -25 Q 29 -33 21 -29', stroke: '#E8A96F', 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round', 'class': 'cat-tail' }, inner);
  el('ellipse', { cx: 0, cy: -12, rx: 17, ry: 14, fill: '#F4F1EC' }, inner);
  el('path', { d: 'M -9 -28 L -7 -41 L -2 -31 Z', fill: '#F4F1EC' }, inner);
  el('path', { d: 'M 9 -28 L 7 -41 L 2 -31 Z', fill: '#E8A96F' }, inner);
  el('circle', { cx: 0, cy: -26, r: 13, fill: '#F4F1EC' }, inner);
  el('circle', { cx: -4.5, cy: -27, r: 2.2, fill: '#4A3728' }, inner);
  el('circle', { cx: 4.5, cy: -27, r: 2.2, fill: '#4A3728' }, inner);
  el('path', { d: 'M -2.6 -21 Q 0 -19 2.6 -21', stroke: '#4A3728', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round' }, inner);
  el('ellipse', { cx: 0, cy: -16.5, rx: 2.6, ry: 1.8, fill: '#F0917E' }, inner);
  el('path', { d: 'M -8 -3 L -8 2 M 8 -3 L 8 2', stroke: '#E3DCD2', 'stroke-width': 4.5, 'stroke-linecap': 'round' }, inner);
  el('path', { d: 'M -10 -14 Q 0 -8 10 -14', stroke: '#F6C955', 'stroke-width': 3, fill: 'none' }, inner);
  el('path', { d: starPath(4, 1.8), fill: '#F6C955', transform: 'translate(0 -11)' }, inner);
  return g;
}
function awEnvelopeBuild(parent) {
  const g = el('g', {}, parent);
  el('circle', { cx: 0, cy: -2, r: 26, fill: 'url(#awGlow)', 'class': 'aw-glowpulse' }, g);
  el('path', { d: rr(-19, -12, 38, 24, 4), fill: '#FFF6E4', stroke: '#E7D4AC', 'stroke-width': 2.5 }, g);
  el('path', { d: 'M -19 -12 L 0 4 L 19 -12', fill: 'none', stroke: '#E7D4AC', 'stroke-width': 2 }, g);
  AR.envSeal = el('g', {}, g);
  el('circle', { cx: 0, cy: -2, r: 5.5, fill: '#E8504B', stroke: '#C93A36', 'stroke-width': 1.5 }, AR.envSeal);
  heart(AR.envSeal, 0, -2, 2.6, '#FFF9EC', 0, '');
  AR.envCard = el('g', { opacity: 0 }, g);
  el('rect', { x: -14, y: -10, width: 28, height: 20, rx: 3, fill: '#FFFDF4', stroke: '#E7D4AC', 'stroke-width': 1.6 }, AR.envCard);
  el('path', { d: starPath(5, 2.1), fill: '#F6C955' }, AR.envCard);
  AR.envBurst = el('g', { opacity: 0 }, g);
  el('path', { d: starPath(30, 12), fill: 'rgba(255,224,140,0.5)', transform: 'translate(0 -2)' }, AR.envBurst);
  return g;
}
function awTrophyBuild(parent) {
  const g = el('g', {}, parent);
  el('rect', { x: -10, y: 8, width: 20, height: 7, rx: 3, fill: '#8E1830' }, g);
  el('rect', { x: -3, y: 2, width: 6, height: 7, rx: 2, fill: '#C9A96B' }, g);
  el('path', { d: starPath(13, 5.6), fill: '#F6C955', stroke: '#C9A96B', 'stroke-width': 2, transform: 'translate(0 -8)' }, g);
  heart(g, 0, -9, 3.4, '#FFF3DC', 0, '');
  const sp1 = el('circle', { cx: -12, cy: -16, r: 2.4, fill: '#FFF7DC', 'class': 'aw-sparkle' }, g);
  sp1.style.animationDuration = '1.7s';
  const sp2 = el('circle', { cx: 12, cy: -4, r: 2, fill: '#FFF7DC', 'class': 'aw-sparkle' }, g);
  sp2.style.animationDuration = '2.3s';
  return g;
}

function awHearts(x, y, n) {
  if (!AR || !AR.fx) return;
  const cols = ['#F29FB9', '#E75C68', '#F6C24E', '#F7A28B'];
  const made = [];
  for (let i = 0; i < n; i++) {
    const h = heart(AR.fx, x + Math.random() * 130 - 65, y + Math.random() * 40 - 20, 9 + Math.random() * 7, cols[Math.floor(Math.random() * cols.length)], Math.random() * 32 - 16, 'float-heart');
    h.style.animationDuration = (1.6 + Math.random()).toFixed(2) + 's';
    h.style.animationDelay = (i * 0.06).toFixed(2) + 's';
    made.push(h);
  }
  setTimeout(function () { made.forEach(function (h) { if (h.parentNode) h.parentNode.removeChild(h); }); }, 3400);
}
function awPop(x, y, str, size, color) {
  if (!AR || !AR.fx) return;
  const g = el('g', { transform: 'translate(' + x + ' ' + y + ')' }, AR.fx);
  const t = el('text', {
    x: 0, y: 0, 'text-anchor': 'middle',
    'font-family': "'Baloo 2','Trebuchet MS',sans-serif", 'font-weight': 800, 'font-size': size,
    fill: color, stroke: '#FFF9EC', 'stroke-width': 5, 'paint-order': 'stroke'
  }, g);
  t.textContent = str;
  g.animate([
    { transform: 'translate(' + x + 'px, ' + y + 'px) scale(0.3)', opacity: 0 },
    { transform: 'translate(' + x + 'px, ' + (y - 18) + 'px) scale(1.12)', opacity: 1, offset: 0.28 },
    { transform: 'translate(' + x + 'px, ' + (y - 34) + 'px) scale(1)', opacity: 1, offset: 0.72 },
    { transform: 'translate(' + x + 'px, ' + (y - 58) + 'px) scale(0.94)', opacity: 0 }
  ], { duration: 2000, easing: 'ease-out' }).onfinish = function () { if (g.parentNode) g.parentNode.removeChild(g); };
}
function awWalkTo(g, x0, y0, x1, y1, ms, bounce, done) {
  tween(ms, function (k) {
    const e = easeIO(k);
    const x = x0 + (x1 - x0) * e;
    const y = y0 + (y1 - y0) * e - (bounce || 5) * Math.abs(Math.sin(k * Math.PI * 6));
    g.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')');
  }, done || null);
}

/* ----- assemble the grand hall ----- */
function buildAwardScene() {
  AR = {};
  const svg = $('awardSvg');
  AR.svg = svg;
  const defs = el('defs', {}, svg);
  const wall = el('linearGradient', { id: 'awWall', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': '#241244' }, wall);
  el('stop', { offset: '100%', 'stop-color': '#170B30' }, wall);
  const beam = el('linearGradient', { id: 'awBeam', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,238,190,0.32)' }, beam);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,238,190,0.02)' }, beam);
  const glow = el('radialGradient', { id: 'awGlow' }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(255,222,140,0.85)' }, glow);
  el('stop', { offset: '100%', 'stop-color': 'rgba(255,222,140,0)' }, glow);
  const stg = el('linearGradient', { id: 'awStage', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0%', 'stop-color': '#7C2E4E' }, stg);
  el('stop', { offset: '100%', 'stop-color': '#5E1E33' }, stg);
  const vin = el('radialGradient', { id: 'awVin', gradientUnits: 'userSpaceOnUse', cx: 500, cy: 320, r: 660 }, defs);
  el('stop', { offset: '0%', 'stop-color': 'rgba(8,4,20,0)' }, vin);
  el('stop', { offset: '72%', 'stop-color': 'rgba(8,4,20,0)' }, vin);
  el('stop', { offset: '100%', 'stop-color': 'rgba(8,4,20,0.45)' }, vin);

  // hall wall with glitter
  el('rect', { x: -900, y: -2800, width: 2800, height: 4600, fill: 'url(#awWall)' }, svg);
  for (let i = 0; i < 26; i++) {
    const s = el('circle', { cx: rand(-40, 1040).toFixed(1), cy: rand(10, 540).toFixed(1), r: rand(1.2, 2.6).toFixed(1), fill: '#EED9FF', opacity: 0.5, 'class': 'aw-sparkle' }, svg);
    s.style.animationDuration = (1.6 + rng() * 2.2).toFixed(2) + 's';
    s.style.animationDelay = (-rng() * 3).toFixed(2) + 's';
  }

  // gold pillars
  [26, 916].forEach(function (px) {
    el('rect', { x: px, y: -10, width: 58, height: 575, rx: 8, fill: '#3A2166' }, svg);
    el('rect', { x: px + 7, y: -10, width: 8, height: 575, fill: 'rgba(255,224,150,0.10)' }, svg);
    el('rect', { x: px - 6, y: -14, width: 70, height: 16, rx: 6, fill: '#C9A96B' }, svg);
    el('rect', { x: px - 6, y: 552, width: 70, height: 16, rx: 6, fill: '#C9A96B' }, svg);
  });

  // stage + red carpet
  el('path', { d: 'M 130 470 L 200 412 L 800 412 L 870 470 Z', fill: 'url(#awStage)' }, svg);
  el('ellipse', { cx: 380, cy: 445, rx: 90, ry: 10, fill: 'rgba(255,224,150,0.10)' }, svg);
  el('ellipse', { cx: 640, cy: 450, rx: 70, ry: 8, fill: 'rgba(255,224,150,0.08)' }, svg);
  el('rect', { x: 130, y: 470, width: 740, height: 62, fill: '#571C30' }, svg);
  el('rect', { x: 130, y: 470, width: 740, height: 9, fill: '#C9A96B' }, svg);
  for (let i = 0; i < 9; i++) {
    const b = el('circle', { cx: (175 + i * 81.25).toFixed(1), cy: 474.5, r: 3.6, fill: '#FFE08A', 'class': 'aw-chase' }, svg);
    b.style.animationDelay = (-i * 0.17).toFixed(2) + 's';
  }
  el('path', { d: 'M 434 532 L 566 532 L 708 700 L 292 700 Z', fill: '#A92440' }, svg);
  el('path', { d: 'M 434 532 L 292 700', stroke: '#E7B45C', 'stroke-width': 3, fill: 'none', opacity: 0.8 }, svg);
  el('path', { d: 'M 566 532 L 708 700', stroke: '#E7B45C', 'stroke-width': 3, fill: 'none', opacity: 0.8 }, svg);
  heart(svg, 500, 618, 8, '#C94A62', 0, '');

  // the nominee board
  const board = el('g', { transform: 'translate(742 164)' }, svg);
  el('rect', { x: -88, y: 214, width: 12, height: 84, rx: 5, fill: '#C9A96B' }, board);
  el('rect', { x: 76, y: 214, width: 12, height: 84, rx: 5, fill: '#C9A96B' }, board);
  el('path', { d: rr(-115, 0, 230, 214, 14), fill: '#2A1850', stroke: '#C9A96B', 'stroke-width': 4 }, board);
  el('path', { d: rr(-106, 9, 212, 196, 10), fill: 'none', stroke: 'rgba(246,201,85,0.4)', 'stroke-width': 2 }, board);
  el('path', { d: starPath(12, 5), fill: '#F6C955', transform: 'translate(0 -10)' }, board);
  const bh = el('text', { x: 0, y: 32, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 20, fill: '#F6C955' }, board);
  bh.textContent = 'THE NOMINEES';
  AR.cardsG = el('g', {}, board);

  // commentary box with the two narrators
  const booth = el('g', { transform: 'translate(122 148)' }, svg);
  el('path', { d: rr(-66, 48, 132, 18, 7), fill: '#6E2440', stroke: '#C9A96B', 'stroke-width': 2.5 }, booth);
  el('rect', { x: -66, y: 46, width: 132, height: 5, rx: 2.5, fill: '#C9A96B' }, booth);
  el('line', { x1: -62, y1: 10, x2: 62, y2: 10, stroke: '#C9A96B', 'stroke-width': 3.5, 'stroke-linecap': 'round' }, booth);
  for (let bx = -52; bx <= 52; bx += 20.8) {
    el('line', { x1: bx.toFixed(1), y1: 10, x2: bx.toFixed(1), y2: 46, stroke: '#C9A96B', 'stroke-width': 2.4 }, booth);
  }
  awPenguin(booth, -33, 48);
  awOwl(booth, 31, 48);
  [[-20], [44]].forEach(function (mx) {
    el('line', { x1: mx[0], y1: 18, x2: mx[0], y2: 44, stroke: '#4A3728', 'stroke-width': 2.4 }, booth);
    el('circle', { cx: mx[0], cy: 15, r: 4.5, fill: '#4A3728' }, booth);
    el('circle', { cx: mx[0], cy: 13.5, r: 1.6, fill: '#8A7A5E' }, booth);
  });

  // the framed portrait beside the stage: star of the night
  const porClip = el('clipPath', { id: 'awPorClip' }, defs);
  el('rect', { x: -27, y: -35, width: 54, height: 74 }, porClip);
  const por = el('g', { transform: 'translate(122 305)' }, svg);
  el('path', { d: starPath(9, 3.8), fill: '#F6C955', transform: 'translate(0 -56) rotate(9)' }, por);
  el('path', { d: rr(-36, -44, 72, 94, 7), fill: '#C9A96B', stroke: '#8A6238', 'stroke-width': 2.5 }, por);
  el('path', { d: rr(-29, -37, 58, 80, 4), fill: '#571C30' }, por);
  el('image', { x: -27, y: -35, width: 54, height: 74, href: 'assets/photos/dipanshu-1.jpg', 'clip-path': 'url(#awPorClip)', preserveAspectRatio: 'xMidYMid slice' }, por);
  el('path', { d: rr(-25, 52, 50, 13, 3), fill: '#C9A96B', stroke: '#8A6238', 'stroke-width': 1.5 }, por);
  const porT = el('text', { x: 0, y: 61.5, 'text-anchor': 'middle', 'font-family': "'Baloo 2','Trebuchet MS',sans-serif", 'font-weight': 800, 'font-size': 7.2, fill: '#571C30' }, por);
  porT.textContent = 'STAR OF THE NIGHT';

  // the audience: rows of silhouettes, phones up, flashes popping
  const ACOLS = ['#2A2050', '#31265E', '#241B49', '#2E2359', '#1E1740'];
  [{ y: 598, r: 14, n: 14 }, { y: 640, r: 18, n: 12 }, { y: 692, r: 23, n: 10 }].forEach(function (row, ri) {
    for (let i = 0; i < row.n; i++) {
      const x = 30 + (i + 0.5) * (940 / row.n) + (ri % 2 ? 14 : 0);
      const c = ACOLS[Math.floor(rng() * ACOLS.length)];
      const head = el('g', { transform: 'translate(' + x.toFixed(1) + ' ' + row.y + ')' }, svg);
      const inner = el('g', { 'class': 'ck-sway' }, head);
      inner.style.animationDuration = (2.6 + rng() * 2).toFixed(2) + 's';
      inner.style.animationDelay = (-rng() * 3).toFixed(2) + 's';
      el('ellipse', { cx: 0, cy: 0, rx: (row.r * 1.08).toFixed(1), ry: row.r, fill: c }, inner);
      el('ellipse', { cx: 0, cy: (row.r * 0.9).toFixed(1), rx: (row.r * 1.7).toFixed(1), ry: (row.r * 0.9).toFixed(1), fill: c }, inner);
      el('path', { d: 'M ' + (-row.r * 0.7).toFixed(1) + ' ' + (-row.r * 0.55).toFixed(1) + ' A ' + row.r + ' ' + row.r + ' 0 0 1 ' + (row.r * 0.7).toFixed(1) + ' ' + (-row.r * 0.55).toFixed(1), stroke: 'rgba(255,224,150,0.14)', 'stroke-width': 2.5, fill: 'none' }, inner);
      if (rng() < 0.32) {
        const ph = el('g', { transform: 'translate(' + (rng() * 26 - 13).toFixed(1) + ' ' + (-row.r - 14).toFixed(1) + ') rotate(' + (rng() * 16 - 8).toFixed(1) + ')' }, inner);
        el('rect', { x: -3.5, y: -6, width: 7, height: 12, rx: 1.8, fill: '#141030', stroke: 'rgba(255,224,150,0.25)', 'stroke-width': 1 }, ph);
        const fl = el('circle', { cx: 0, cy: -7.5, r: 3.2, fill: '#FFF7DC', 'class': 'aw-flash' }, ph);
        fl.style.animationDuration = (2.4 + rng() * 3.4).toFixed(2) + 's';
        fl.style.animationDelay = (-rng() * 4).toFixed(2) + 's';
      }
    }
  });

  // Komal and Dipanshu, front row, gala outfits
  const komA = awPerson(svg, 424, 610, 'kom');
  const dipA = awPerson(svg, 494, 606, 'dip');
  AR.komG = komA.g; AR.komInner = komA.inner;
  AR.dipG = dipA.g; AR.dipInner = dipA.inner;
  AR.dipArmL = dipA.armL; AR.dipArmR = dipA.armR;

  // presenters + props
  AR.kyneG = awKyneBuild(svg, -430, 470);
  AR.cocoG = awCocoBuild(svg, -495, 452);
  AR.envG = awEnvelopeBuild(svg);
  AR.envG.setAttribute('transform', 'translate(-421 451) rotate(-14)');
  AR.trophyG = awTrophyBuild(svg);
  AR.trophyG.setAttribute('transform', 'translate(-511 412) rotate(-8)');

  // spotlight beams
  const beam1 = el('path', { d: 'M 330 -40 L 130 470 L 460 470 Z', fill: 'url(#awBeam)', 'class': 'aw-beam', opacity: 0.55 }, svg);
  const beam2 = el('path', { d: 'M 670 -40 L 540 470 L 870 470 Z', fill: 'url(#awBeam)', 'class': 'aw-beam', opacity: 0.55 }, svg);
  beam2.style.animationDelay = '-3.6s';

  // curtains (they part at the opening)
  AR.curtL = el('g', { 'class': 'aw-curtain aw-curtain-l' }, svg);
  el('path', { d: rr(165, -12, 335, 534, 8), fill: '#B02038' }, AR.curtL);
  [262, 356, 450].forEach(function (fx2) {
    el('path', { d: 'M ' + fx2 + ' -12 Q ' + (fx2 - 14) + ' 170 ' + fx2 + ' 350 Q ' + (fx2 + 12) + ' 460 ' + (fx2 - 6) + ' 522', stroke: '#8E1830', 'stroke-width': 7, fill: 'none', opacity: 0.75 }, AR.curtL);
  });
  let sc = 'M 165 522';
  for (let sx = 165; sx < 500; sx += 42) sc += ' A 21 18 0 0 0 ' + (sx + 42) + ' 522';
  sc += ' L 500 540 L 165 540 Z';
  el('path', { d: sc, fill: '#B02038' }, AR.curtL);
  el('line', { x1: 172, y1: 538, x2: 494, y2: 538, stroke: '#C9A96B', 'stroke-width': 4, 'stroke-dasharray': '7 5' }, AR.curtL);
  el('line', { x1: 497, y1: -12, x2: 497, y2: 530, stroke: '#E7B45C', 'stroke-width': 5, opacity: 0.85 }, AR.curtL);
  AR.curtR = el('g', { 'class': 'aw-curtain aw-curtain-r' }, svg);
  el('path', { d: rr(500, -12, 335, 534, 8), fill: '#B02038' }, AR.curtR);
  [592, 686, 780].forEach(function (fx2) {
    el('path', { d: 'M ' + fx2 + ' -12 Q ' + (fx2 - 14) + ' 170 ' + fx2 + ' 350 Q ' + (fx2 + 12) + ' 460 ' + (fx2 - 6) + ' 522', stroke: '#8E1830', 'stroke-width': 7, fill: 'none', opacity: 0.75 }, AR.curtR);
  });
  let sc2 = 'M 500 522';
  for (let sx2 = 500; sx2 < 835; sx2 += 42) sc2 += ' A 21 18 0 0 0 ' + (sx2 + 42) + ' 522';
  sc2 += ' L 835 540 L 500 540 Z';
  el('path', { d: sc2, fill: '#B02038' }, AR.curtR);
  el('line', { x1: 506, y1: 538, x2: 828, y2: 538, stroke: '#C9A96B', 'stroke-width': 4, 'stroke-dasharray': '7 5' }, AR.curtR);
  el('line', { x1: 503, y1: -12, x2: 503, y2: 530, stroke: '#E7B45C', 'stroke-width': 5, opacity: 0.85 }, AR.curtR);

  // valance across the top
  el('rect', { x: 108, y: -14, width: 784, height: 46, fill: '#8E1830' }, svg);
  let vp = 'M 108 32';
  for (let vx = 108; vx < 892; vx += 47) vp += ' A 23.5 20 0 0 0 ' + (vx + 47) + ' 32';
  vp += ' L 892 44 L 108 44 Z';
  el('path', { d: vp, fill: '#B02038' }, svg);
  el('line', { x1: 116, y1: 50, x2: 884, y2: 50, stroke: '#C9A96B', 'stroke-width': 4, 'stroke-dasharray': '8 6' }, svg);
  el('rect', { x: 108, y: -14, width: 784, height: 8, fill: '#C9A96B' }, svg);

  // the marquee sign, hanging over everything
  const mq = el('g', { transform: 'translate(500 118)' }, svg);
  el('line', { x1: -120, y1: -118, x2: -96, y2: -40, stroke: '#C9A96B', 'stroke-width': 3 }, mq);
  el('line', { x1: 120, y1: -118, x2: 96, y2: -40, stroke: '#C9A96B', 'stroke-width': 3 }, mq);
  el('path', { d: rr(-182, -40, 364, 76, 16), fill: '#8E1830', stroke: '#F6C955', 'stroke-width': 4 }, mq);
  const mt = el('text', { x: 0, y: 12, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 36, fill: '#F6C955' }, mq);
  mt.textContent = 'AWARD NIGHT';
  const bulbPos = [];
  for (let i = 0; i < 7; i++) bulbPos.push([-154 + i * 51.3, -40]);
  for (let i = 0; i < 7; i++) bulbPos.push([-154 + i * 51.3, 36]);
  bulbPos.forEach(function (p, i) {
    const b = el('circle', { cx: p[0].toFixed(1), cy: p[1], r: 4, fill: '#FFE08A', 'class': 'aw-chase' }, mq);
    b.style.animationDelay = (-i * 0.13).toFixed(2) + 's';
  });
  el('path', { d: starPath(11, 4.6), fill: '#F6C955', transform: 'translate(-198 -28) rotate(-12)' }, mq);
  el('path', { d: starPath(11, 4.6), fill: '#F6C955', transform: 'translate(198 -28) rotate(12)' }, mq);

  // Coco's letter card (appears at the end) — anchored high enough that the
  // speech bubble at the bottom of the screen never covers any part of it
  AR.letterG = el('g', { transform: 'translate(500 280) scale(0)', opacity: 0 }, svg);
  AR.cardShadow = el('ellipse', { cx: 0, cy: 196, rx: 150, ry: 13, fill: 'rgba(0,0,0,0.28)' }, AR.letterG);
  AR.cardPath = el('path', { d: rr(-150, -175, 300, 345, 16), fill: '#FFF9EC', stroke: '#E7D4AC', 'stroke-width': 3 }, AR.letterG);
  AR.cardBorder = el('path', { d: rr(-137, -162, 274, 319, 11), fill: 'none', stroke: 'rgba(201,169,107,0.35)', 'stroke-width': 2 }, AR.letterG);
  const lh = el('text', { x: 0, y: -120, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 27, fill: '#B02038' }, AR.letterG);
  lh.textContent = 'A letter from Coco';
  const seal = el('g', { transform: 'translate(112 -136) rotate(12)', 'class': 'aw-sparkle' }, AR.letterG);
  el('ellipse', { cx: 0, cy: 2, rx: 8.5, ry: 7, fill: '#F2A0BE' }, seal);
  el('circle', { cx: -5, cy: -7, r: 2.6, fill: '#F2A0BE' }, seal);
  el('circle', { cx: -1, cy: -9.5, r: 2.6, fill: '#F2A0BE' }, seal);
  el('circle', { cx: 3.5, cy: -8, r: 2.6, fill: '#F2A0BE' }, seal);
  AR.innerFlip = el('g', {}, AR.letterG);
  AR.woofG = el('g', { opacity: 1 }, AR.innerFlip);
  AR.realG = el('g', { opacity: 0 }, AR.innerFlip);
  ['WOOF!! Woof woof woof-woof,', 'woofy woof!! Woof woof WOOF.', 'Woof woof-woof-woof \u2014 woof.', 'Woof!! (extra tail wags) woofy.', 'Woooof. Woof woof. Woof!'].forEach(function (w, i) {
    const t = el('text', { x: 0, y: -82 + i * 26, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 16.5, fill: '#8A6238' }, AR.woofG);
    t.textContent = w;
  });
  pawDoodle(AR.woofG, -102, -4, '#E3B7C6');
  pawDoodle(AR.woofG, 104, 24, '#C9B4E4');
  boneDoodle(AR.woofG, 0, 52, '#D8AF7F');
  awApplyLetter();
  AR.transBtn = el('g', { 'class': 'aw-btn', transform: 'translate(0 198)' }, AR.letterG);
  el('path', { d: rr(-98, -21, 196, 42, 21), fill: '#E8504B', stroke: '#C93A36', 'stroke-width': 2.5 }, AR.transBtn);
  const tb = el('text', { x: 0, y: 6, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 17, fill: '#FFF9EC' }, AR.transBtn);
  tb.textContent = 'Translate from woof!';
  AR.transBtn.addEventListener('click', awTranslate);

  AR.fx = el('g', {}, svg);
  el('rect', { x: -900, y: -2800, width: 2800, height: 4600, fill: 'url(#awVin)', 'pointer-events': 'none' }, svg);
  awApplyRect(awComputeView('wide'));
}

/* ----- camera views for the award night ----- */
const AW_VIEWS = {
  booth:    { cx: 118, cy: 200, h: 330, mw: 350 },
  stage:    { cx: 505, cy: 430, h: 380, mw: 640 },
  board:    { cx: 745, cy: 275, h: 330, mw: 430 },
  envelope: { cx: 503, cy: 428, h: 300, mw: 390 },
  letter:   { cx: 500, cy: 322, h: 470, mw: 520 },
  couple:   { cx: 462, cy: 520, h: 340, mw: 440 }
};
function awWideRect() {
  const w = Math.max(320, window.innerWidth || 900);
  const h = Math.max(400, window.innerHeight || 1300);
  const aspect = w / h;
  let wv, hv;
  if (aspect >= 1000 / 700) { hv = 700; wv = 700 * aspect; }
  else { wv = 1000; hv = 1000 / aspect; }
  const cx = -(wv - 1000) / 2;
  const m = hv > 950 ? hv * 0.1 : 0;
  return { x: cx, y: 700 - hv + m, w: wv, h: hv };
}
function awComputeView(name) {
  if (name === 'letter') {
    // frame the whole card AND its translate button so that no fixed UI ever
    // covers even a pixel of it: the top edge stays below the corner buttons
    // (sound, music note, secret sticker) and the bottom above the speech bubble
    const w = Math.max(320, window.innerWidth || 900);
    const h = Math.max(400, window.innerHeight || 1300);
    const aspect = w / h;
    const top = (AR && typeof AR.letterTop === 'number' ? AR.letterTop : 105) - 26;
    const bot = (AR && typeof AR.letterBot === 'number' ? AR.letterBot : 523) + 4;
    const span = Math.max(320, bot - top);
    const strip = 62 / h;                      // safe zone below the corner buttons
    const room = Math.max(0.3, 0.64 - strip);  // vertical room left for the card
    const hv = Math.max(560, span / room, 520 / aspect);
    const wv = hv * aspect;
    const y = top - strip * hv;                // pin the card top under the buttons
    return { x: 500 - wv / 2, y: y, w: wv, h: hv };
  }
  if (name === 'wide' || !AW_VIEWS[name]) return awWideRect();
  const w = Math.max(320, window.innerWidth || 900);
  const h = Math.max(400, window.innerHeight || 1300);
  const aspect = w / h;
  if (aspect < 0.62) return awWideRect();
  const v = AW_VIEWS[name];
  let hv = v.h, wv = hv * aspect;
  if (wv < v.mw) { hv = v.mw / aspect; wv = hv * aspect; }
  if (hv > 780) return awWideRect();
  let x = v.cx - wv / 2, y = v.cy - hv / 2;
  if (y < -70) y = -70;
  if (y + hv > 790) y = 790 - hv;
  if (x < -60) x = -60;
  if (x + wv > 1060) x = 1060 - wv;
  return { x: x, y: y, w: wv, h: hv };
}
function awApplyRect(r) {
  AR.vb = r;
  AR.svg.setAttribute('viewBox', r.x.toFixed(1) + ' ' + r.y.toFixed(1) + ' ' + r.w.toFixed(1) + ' ' + r.h.toFixed(1));
}
function fitAward() {
  if (!AR || !AR.svg) return;
  awApplyRect(awComputeView(award.view));
}
function awGoView(name) {
  if (!AR || !AR.svg) { award.view = name; return; }
  document.body.classList.toggle('aw-letter-view', name === 'letter');
  if (award.view === name) { fitAward(); return; }
  const from = AR.vb || awWideRect();
  const to = awComputeView(name);
  award.view = name;
  if (Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1 && Math.abs(from.w - to.w) < 1) { awApplyRect(to); return; }
  AE.whoosh();
  const seq = (AR.viewSeq = (AR.viewSeq || 0) + 1);
  tween(950, function (k) {
    if (!AR || AR.viewSeq !== seq) return;
    const e = easeIO(k);
    awApplyRect({
      x: from.x + (to.x - from.x) * e,
      y: from.y + (to.y - from.y) * e,
      w: from.w + (to.w - from.w) * e,
      h: from.h + (to.h - from.h) * e
    });
  });
}

/* ----- nominee cards: 1. Dipanshu, 2. Dipanshu, 3. Dipanshu, 4. Dipanshu ----- */
function awNomineeCard(i) {
  const y = i === 4 ? 146 : 44 + (i - 1) * 34;
  const g = el('g', { transform: 'translate(0 ' + (y + 14) + ') scale(0.001)' }, AR.cardsG);
  const accent = FLYER_ACCENTS[(i - 1) % FLYER_ACCENTS.length];
  el('path', { d: rr(-95, 0, 190, i === 4 ? 52 : 30, 9), fill: '#FFFDF4', stroke: '#E7D4AC', 'stroke-width': 2 }, g);
  el('circle', { cx: -72, cy: i === 4 ? 16 : 15, r: 10.5, fill: accent }, g);
  const num = el('text', { x: -72, y: i === 4 ? 20.5 : 19.5, 'text-anchor': 'middle', 'font-family': "'Baloo 2','Trebuchet MS',sans-serif", 'font-weight': 800, 'font-size': 12.5, fill: '#FFFFFF' }, g);
  num.textContent = String(i);
  const nm = el('text', { x: 8, y: i === 4 ? 21 : 20, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 17, fill: '#5B4632' }, g);
  nm.textContent = 'Dipanshu';
  heart(g, 76, i === 4 ? 16 : 15, 5.5, accent, 0, '');
  if (i === 4) {
    const sub = el('text', { x: 0, y: 42, 'text-anchor': 'middle', 'font-family': "'Patrick Hand','Segoe Print',cursive", 'font-size': 11.5, fill: '#B02038' }, g);
    sub.textContent = 'because nobody ever comes close.';
  }
  return { g: g, y: y };
}
function awNextCard() {
  if (!AR || !AR.cardsG) return;
  if (award.card >= 4) { awSetStep(6); return; }
  award.card++;
  AE.tick();
  const i = award.card;
  const card = awNomineeCard(i);
  tween(620, function (k) {
    const e = easeIO(k);
    card.g.setAttribute('transform', 'translate(0 ' + (card.y + (1 - e) * 14).toFixed(1) + ') scale(' + Math.max(0.001, e).toFixed(3) + ')');
  }, function () {
    AE.pop();
    AE.gasp(); // the crowd cannot believe it is the same man again
    confettiBurst(i < 4 ? 6 : 18, 'awConfetti');
    const LINES = {
      1: ['Nominee number one\u2026 DIPANSHU!', 'the crowd gasps: it is the same man', 'Next nominee!'],
      2: ['Nominee number two\u2026 ALSO DIPANSHU!', 'the jury remains unanimous', 'Next nominee!'],
      3: ['Nominee number three\u2026 DIPANSHU AGAIN!', 'suspiciously consistent voting', 'Next nominee!'],
      4: ['And the fourth nominee\u2026 DIPANSHU \u2014 because nobody ever comes close.', '', 'The moment of truth!']
    };
    awSay('owl', LINES[i][0], LINES[i][1], { btn: LINES[i][2] });
  });
}

/* ----- the pets walk in, the envelope bursts, the trophy is raised ----- */
function awPetsWalk(done) {
  ckHidePrompt();
  awGoView('stage');
  AE.boing();
  AE.applause(2.8);
  AE.woof();
  later(function () { if (award.step === 3) AE.meow(); }, 420);
  awPop(300, 260, 'Awww!', 18, '#F2A0BE');
  awPop(700, 300, 'Clap clap!', 17, '#F6C955');
  tween(2700, function (k) {
    if (!AR) return;
    const e = easeIO(k);
    const kx = -430 + (472 + 430) * e;
    const ky = 470 + (455 - 470) * e - 6 * Math.abs(Math.sin(k * Math.PI * 7));
    AR.kyneG.setAttribute('transform', 'translate(' + kx.toFixed(1) + ' ' + ky.toFixed(1) + ')');
    AR.envG.setAttribute('transform', 'translate(' + (kx + 9).toFixed(1) + ' ' + (ky - 19).toFixed(1) + ') rotate(-14)');
    const cx = -495 + (556 + 495) * e;
    const cy = 452 - 5 * Math.abs(Math.sin(k * Math.PI * 6));
    AR.cocoG.setAttribute('transform', 'translate(' + cx.toFixed(1) + ' ' + cy.toFixed(1) + ')');
    AR.trophyG.setAttribute('transform', 'translate(' + (cx - 16).toFixed(1) + ' ' + (cy - 40).toFixed(1) + ') rotate(-8)');
  }, function () {
    if (!AR) return;
    AR.envG.setAttribute('transform', 'translate(505 452) rotate(-4)');
    AE.pop();
    AE.woof();
    awHearts(505, 420, 4);
    if (done) done();
  });
}
function awEnvelopeOpen() {
  ckHidePrompt();
  awGoView('envelope');
  AE.tick();
  AE.drumroll();
  later(function () { if (award.step === 6) AE.tick(); }, 700);
  later(function () { if (award.step === 6) AE.tick(); }, 1400);
  tween(1000, function (k) {
    if (!AR) return;
    AR.envG.setAttribute('transform', 'translate(505 452) rotate(' + (Math.sin(k * Math.PI * 6) * 10).toFixed(1) + ')');
  }, function () {
    if (award.step !== 6 || !AR) return;
    AR.envBurst.setAttribute('opacity', '1');
    AE.chime();
    AE.tada();
    AE.crowd(4.4, true); // THE moment: Dipanshu wins everything
    confettiBurst(48, 'awConfetti');
    tween(700, function (k) {
      if (!AR) return;
      const e = easeIO(k);
      AR.envBurst.setAttribute('transform', 'scale(' + (0.4 + e * 2.2).toFixed(2) + ')');
      AR.envBurst.setAttribute('opacity', String(1 - e * 0.8));
      AR.envSeal.setAttribute('transform', 'translate(0 ' + (-40 * e).toFixed(1) + ') rotate(' + (e * 40).toFixed(1) + ')');
      AR.envSeal.setAttribute('opacity', String(1 - e));
      AR.envCard.setAttribute('opacity', String(Math.min(1, e * 1.6)));
      AR.envCard.setAttribute('transform', 'translate(0 ' + (-52 * e).toFixed(1) + ') rotate(' + (-8 * e).toFixed(1) + ')');
    }, function () {
      awPop(500, 318, 'DIPANSHU!', 46, '#F6C955');
      awPop(420, 360, 'Woo!', 20, '#F2A0BE');
      awPop(580, 348, 'Yay!', 20, '#8FB6EF');
      awHearts(505, 420, 6);
      awSay('pen', 'And the award goes to\u2026 DIPANSHU! Nobody is surprised. Everybody is delighted.', 'statue: officially won', {});
      later(function () { if (award.step === 6) awSetStep(7); }, 4400);
    });
  });
}
function awTrophyTime() {
  awGoView('stage');
  ckHidePrompt();
  AE.boing();
  if (AR && AR.komInner) AR.komInner.classList.add('aw-jump');
  awSay('kom', 'Go get it, birthday boy! Whoo!', '', {});
  awWalkTo(AR.dipG, 494, 606, 448, 466, 1700, 7, null);
  later(function () {
    if (award.step !== 7 || !AR) return;
    ckHidePrompt();
    if (AR.komInner) AR.komInner.classList.remove('aw-jump');
    tween(1500, function (k) {
      if (!AR) return;
      const e = easeIO(k);
      const x = 544 + (448 - 544) * e;
      const y = 414 + (430 - 414) * e - 26 * Math.sin(Math.PI * e);
      AR.trophyG.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + (-8 + 8 * e).toFixed(1) + ')');
    }, function () {
      if (!AR) return;
      AR.dipArmL.classList.add('up');
      AR.dipArmR.classList.add('up');
      AE.chime();
      AE.tada();
      AE.crowd(3.4, true); // trophy raised, hall on its feet
      tween(600, function (k) {
        if (!AR) return;
        const e = easeIO(k);
        AR.trophyG.setAttribute('transform', 'translate(448 ' + (424 - 58 * e).toFixed(1) + ') rotate(0)');
      }, function () {
        if (award.step !== 7) return;
        awHearts(448, 372, 8);
        awPop(560, 300, 'Best man on the planet!', 21, '#F6C955');
        confettiBurst(30, 'awConfetti');
        awSay('dip', 'I dedicate this to Komal \u2014 and to Coco and Kyne for the flawless, slightly slobbery delivery.', '', {});
        later(function () { if (award.step === 7) awSetStep(8); }, 4800);
      });
    });
  }, 2400);
}

/* ----- Coco's letter: woofs first, translation below, pencil to rewrite.
   The card grows with the letter and the translate button always sits below
   it, so no line ever hides behind the button or the speech bubble. ----- */
function awApplyLetter() {
  if (!AR || !AR.realG || !AR.cardPath) return;
  while (AR.realG.firstChild) AR.realG.removeChild(AR.realG.firstChild);
  const lines = awWrap(getCocoLetter(), 36);
  const gap = lines.length > 14 ? 19 : (lines.length > 11 ? 21 : 24);
  const fsz = lines.length > 14 ? 13 : (lines.length > 11 ? 13.5 : (lines.length > 9 ? 14.5 : 15.5));
  lines.forEach(function (ln, i) {
    const t = el('text', {
      x: 0, y: -92 + i * gap, 'text-anchor': 'middle',
      'font-family': "'Patrick Hand','Segoe Print',cursive",
      'font-size': fsz, fill: '#5B4632'
    }, AR.realG);
    t.textContent = ln;
  });
  const bottom = Math.max(170, -92 + Math.max(0, lines.length - 1) * gap + 46);
  AR.cardPath.setAttribute('d', rr(-150, -175, 300, bottom + 175, 16));
  AR.cardBorder.setAttribute('d', rr(-137, -162, 274, bottom + 162, 11));
  if (AR.cardShadow) AR.cardShadow.setAttribute('cy', String(bottom + 26));
  if (AR.transBtn) AR.transBtn.setAttribute('transform', 'translate(0 ' + (bottom + 28) + ')');
  AR.letterTop = 280 - 175;         // world bounds for the letter camera
  AR.letterBot = 280 + bottom + 49; // includes the translate button
}
function awLetterTime() {
  awGoView('letter');
  AE.woof();
  awSay('coco', 'Woof! Woof-woof woofy woof!! (I wrote you a letter. It is mostly woofs. Translators are standing by.)', '', {});
  AR.flipped = false;
  tween(900, function (k) {
    if (!AR) return;
    const e = easeIO(k);
    AR.letterG.setAttribute('opacity', String(Math.min(1, e * 1.4)));
    AR.letterG.setAttribute('transform', 'translate(500 280) scale(' + Math.max(0.001, e).toFixed(3) + ') rotate(' + ((1 - e) * -6).toFixed(1) + ')');
  }, function () {
    AE.paper();
  });
  later(function () { if (award.step === 8 && !award.translated) ckHidePrompt(); }, 3200);
}
function awTranslate() {
  if (!AR || award.translated) return;
  award.translated = true;
  ckHidePrompt();
  AE.paper();
  AE.woof();
  if (AR.transBtn) AR.transBtn.style.display = 'none';
  const seq = (AR.flipSeq = (AR.flipSeq || 0) + 1);
  tween(460, function (k) {
    if (!AR || AR.flipSeq !== seq) return;
    const e = easeIO(k);
    const sx = e < 0.5 ? 1 - e * 2 : (e - 0.5) * 2;
    AR.innerFlip.setAttribute('transform', 'scale(' + Math.max(0.001, sx).toFixed(3) + ' 1)');
    if (e >= 0.5 && !AR.flipped) {
      AR.flipped = true;
      AR.woofG.setAttribute('opacity', '0');
      AR.realG.setAttribute('opacity', '1');
      AE.chime();
    }
  }, function () {
    if (!AR) return;
    AR.innerFlip.setAttribute('transform', 'scale(1 1)');
    confettiBurst(14, 'awConfetti');
    awHearts(500, 180, 5);
    showBanner('Translated! Coco\u2019s woofs mean the loveliest things', 3800);
    later(function () { if (award.step === 8) awSetStep(9); }, 2200);
  });
}

/* ----- the pencil: rewrite what Coco really wants to say ----- */
function openAwLetterEditor() {
  if (!award.on) return;
  $('awLetterText').value = getCocoLetter();
  $('awLetterEditor').classList.add('show');
  syncEditorOpen();
  AE.pop();
}
function closeAwLetterEditor(save) {
  const ed = $('awLetterEditor');
  if (!ed.classList.contains('show')) return;
  if (save) {
    const v = $('awLetterText').value.trim().slice(0, 900) || SAMPLE_COCO_LETTER;
    try { localStorage.setItem(COCO_KEY, v); } catch (e) {}
    AssetStore.saveState({ [COCO_KEY]: v });
    awApplyLetter();
    fitAward();
    AE.chime();
    showBanner('Coco approves every word. Woof!', 2800);
  }
  ed.classList.remove('show');
  syncEditorOpen();
}

/* ================= the master editor: replace every letter + the voice note ================= */
function openMasterEditor() {
  $('meLetter').value = getLetterLines().join('\n');
  $('meCookie').value = getCookieMsg();
  $('meCoco').value = getCocoLetter();
  const list = $('meReasons');
  while (list.firstChild) list.removeChild(list.firstChild);
  getReasons().forEach(function (val, i) {
    const row = document.createElement('div');
    row.className = 're-row';
    const num = document.createElement('span');
    num.className = 're-num';
    num.textContent = String(i + 1);
    const ta = document.createElement('textarea');
    ta.rows = 2;
    ta.maxLength = 140;
    ta.value = val;
    ta.setAttribute('aria-label', 'Reason ' + (i + 1));
    row.appendChild(num);
    row.appendChild(ta);
    list.appendChild(row);
  });
  const st = $('meVoiceStatus');
  if (st) st.textContent = voiceURL ? 'now playing: your own recording \u00b7 survives reloads' : 'now playing: the sample note';
  $('masterEditor').classList.add('show');
  if (drive.on) drive.editorOpen = true;
  syncEditorOpen();
  AE.pop();
}
function closeMasterEditor(save) {
  const ed = $('masterEditor');
  if (!ed.classList.contains('show')) return;
  if (drive.on && !$('reasonsEditor').classList.contains('show')) drive.editorOpen = false;
  if (save) {
    const letterLines = $('meLetter').value.split('\n').map(function (s) { return s.trim(); }).slice(0, 8);
    while (letterLines.length < 8) letterLines.push('');
    const hasLetter = letterLines.some(function (s) { return s; });
    try {
      if (hasLetter) localStorage.setItem(LETTER_KEY, JSON.stringify(letterLines));
      else localStorage.removeItem(LETTER_KEY);
    } catch (e) {}
    applyLetterLines();
    const cm = $('meCookie').value.trim().slice(0, 60) || SAMPLE_COOKIE_MSG;
    try { localStorage.setItem(CK_MSG_KEY, cm); } catch (e) {}
    if (CKR) ckApplyMsg();
    const clv = $('meCoco').value.trim().slice(0, 900) || SAMPLE_COCO_LETTER;
    try { localStorage.setItem(COCO_KEY, clv); } catch (e) {}
    awApplyLetter();
    const vals = [];
    $('meReasons').querySelectorAll('textarea').forEach(function (t) { vals.push(t.value.trim()); });
    const reasons = SAMPLE_REASONS.map(function (s, i) { return vals[i] || s; });
    try { localStorage.setItem(REASONS_KEY, JSON.stringify(reasons)); } catch (e) {}
    reasons.forEach(function (r, i) { updateFlyerText(i, r); });
    AssetStore.saveState({
      [LETTER_KEY]: hasLetter ? letterLines : null,
      [CK_MSG_KEY]: cm,
      [COCO_KEY]: clv,
      [REASONS_KEY]: reasons
    });
    AE.chime();
    showBanner('Saved! Every letter on this site is yours now', 3000);
  }
  ed.classList.remove('show');
  syncEditorOpen();
}

/* ----- award narration reuses the shared speech-bubble card ----- */
function awSay(who, text, sub, opts) {
  ckSay(who, text, sub, opts);
}

/* ----- the flow ----- */
function awSetStep(n) {
  award.step = n;
  if (n === 0) {
    ckHidePrompt();
    awGoView('wide');
    later(function () {
      if (award.step !== 0 || !AR) return;
      if (AR.curtL) AR.curtL.classList.add('open');
      if (AR.curtR) AR.curtR.classList.add('open');
      AE.whoosh();
      AE.chime();
      AE.crowd(3.4, true); // curtains part, the hall erupts
      showBanner('Award night!', 3200);
      confettiBurst(30, 'awConfetti');
      awPop(500, 210, 'Award night!', 26, '#F6C955');
    }, 900);
    later(function () { if (award.step === 0) awSetStep(1); }, 3400);
  } else if (n === 1) {
    awGoView('booth');
    AE.crowd(3.8, true);
    awSay('owl', 'Good evening, loveliest crowd in the world! Welcome to the Award Night of the century \u2014 celebrating the one and only birthday champion!', 'the crowd goes wild', {});
    later(function () { if (award.step === 1) awSetStep(2); }, 4000);
  } else if (n === 2) {
    awGoView('booth');
    awSay('pen', 'It is now time for the award ceremony. I would like to call Coco and Kyne to award the absolutely best, handsome, caring, loving man on this planet!', '', { btn: 'Bring them on!' });
  } else if (n === 3) {
    awPetsWalk(function () {
      if (award.step !== 3) return;
      awSay('owl', 'Here they come \u2014 Coco and Kyne! The fluffiest presenters in show business!', 'Coco carries the trophy \u00b7 Kyne, very carefully, carries the envelope', {});
      later(function () { if (award.step === 3) awSetStep(4); }, 3600);
    });
  } else if (n === 4) {
    awGoView('board');
    AE.drumroll();
    awSay('pen', 'Four nominees. One golden statue. And\u2026 zero suspense.', 'drumroll, please', { btn: 'Read the nominations!' });
  } else if (n === 5) {
    award.card = 0;
    awNextCard();
  } else if (n === 6) {
    awEnvelopeOpen();
  } else if (n === 7) {
    awTrophyTime();
  } else if (n === 8) {
    awLetterTime();
  } else if (n === 9) {
    award.done = true;
    ckHidePrompt();
    awGoView('wide');
    confettiBurst(56, 'awConfetti');
    awHearts(500, 300, 10);
    AE.chime();
    AE.crowd(3.4, true);
    awSay('kom', 'My champion. The absolute best \u2014 and my best boy.', '(stay as long as you like \u00b7 Coco keeps rereading his own letter)', { btn: 'One last surprise\u2026' });
  }
}

/* ----- entering / replaying the award night ----- */
function goAwardNight() {
  if (award.on) return;
  award.on = true;
  const b = $('partyBanner');
  if (b) b.classList.remove('show');
  ckHidePrompt();
  stopLovePage();
  stopYellowPage();
  AE.init(); AE.resume();
  AE.setScene('award');
  if (drive.on) { drive.on = false; AE.engineStop(); }
  bake.on = false;
  document.body.classList.remove('cookie-mode');
  const cl = $('cookieLayer');
  if (cl) { cl.classList.remove('on'); cl.setAttribute('aria-hidden', 'true'); }
  AE.whoosh();
  const veil = $('driveVeil');
  veil.classList.add('on');
  setTimeout(function () {
    document.body.classList.add('drive-mode');
    document.body.classList.add('award-mode');
    const dl = $('driveLayer');
    if (dl) { dl.classList.remove('on'); dl.setAttribute('aria-hidden', 'true'); }
    const al = $('awardLayer');
    al.classList.add('on');
    al.setAttribute('aria-hidden', 'false');
    if (!award.built) { award.built = true; buildAwardScene(); }
    if (award.done) { awSetStep(9); showBanner('Welcome back to the award night!', 2600); }
    else awSetStep(0);
  }, 850);
  setTimeout(function () { veil.classList.remove('on'); }, 1750);
}
function awReplay() {
  const sv = $('awardSvg');
  while (sv.firstChild) sv.removeChild(sv.firstChild);
  AR = null;
  award.built = false;
  award.step = -1;
  award.done = false;
  award.card = 0;
  award.translated = false;
  award.view = 'wide';
  ckHidePrompt();
  AE.whoosh();
  award.built = true;
  buildAwardScene();
  awSetStep(0);
}

/* ----- auto-play used by the #awardauto test deep-link ----- */
function awAuto() {
  const iv = setInterval(function () {
    if (!award.on) { clearInterval(iv); return; }
    if (award.step === 2 || award.step === 4) awSetStep(award.step + 1);
    else if (award.step === 5) {
      if (award.card < 4) awNextCard();
      else awSetStep(6);
    } else if (award.step === 8) {
      if (!award.translated) awTranslate();
    }
  }, 1400);
}

/* ---------------- entry cover: hamster, mini cake, colourful polka dots ----------------
   Rendered once as an SVG string and injected into both door halves, so the
   artwork splits cleanly when the cover opens. */
function startCoverSVG() {
  const DOT_COLORS = ['#F2A0BE', '#8FB6EF', '#F6C955', '#8ED08B', '#B49AE6', '#F7A28B'];
  let s = '<svg width="100%" height="100%" viewBox="0 0 800 1000" preserveAspectRatio="xMidYMid slice" role="img" aria-label="A hamster with a birthday cake on a colourful polka-dot background">';
  s += '<defs><radialGradient id="scWarm" cx="50%" cy="46%" r="62%"><stop offset="0%" stop-color="#FFFDF8"/><stop offset="60%" stop-color="#FFF6E8"/><stop offset="100%" stop-color="#FCECD3"/></radialGradient></defs>';
  s += '<rect width="800" height="1000" fill="url(#scWarm)"/>';

  // colourful polka dots on a jittered grid
  for (let gy = 42; gy <= 958; gy += 82) {
    for (let gx = 42; gx <= 758; gx += 82) {
      if (rng() < 0.34) continue;
      const x = (gx + rand(-24, 24)).toFixed(1);
      const y = (gy + rand(-24, 24)).toFixed(1);
      const r = rand(8, 16.5).toFixed(1);
      const c = DOT_COLORS[Math.floor(rand(0, DOT_COLORS.length))];
      if (rng() < 0.42) {
        s += '<circle class="pdot" cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '" style="animation-duration:' + rand(2.2, 3.4).toFixed(2) + 's;animation-delay:-' + rand(0, 3).toFixed(2) + 's"/>';
      } else {
        s += '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '"/>';
      }
    }
  }

  // pastel bunting garland draped gracefully across the top of the cover
  s += '<path d="M -20 110 Q 400 205 820 110" fill="none" stroke="#E2CA9E" stroke-width="3" stroke-linecap="round"/>';
  for (let i = 0; i < 9; i++) {
    const t = 0.08 + i * 0.105;
    const bx = (1 - t) * (1 - t) * (-20) + 2 * (1 - t) * t * 400 + t * t * 820;
    const by = (1 - t) * (1 - t) * 110 + 2 * (1 - t) * t * 205 + t * t * 110;
    const ang = -14 + i * 3.5;
    const bc = DOT_COLORS[i % DOT_COLORS.length];
    s += '<path d="M -18 0 L 18 0 L 0 36 Z" fill="' + bc + '" stroke="#FFFDF6" stroke-width="2" stroke-linejoin="round" transform="translate(' + bx.toFixed(1) + ' ' + by.toFixed(1) + ') rotate(' + ang.toFixed(1) + ')"/>';
  }

  // warm spotlight halo behind the characters
  s += '<ellipse cx="400" cy="495" rx="260" ry="185" fill="#FFFFFF" opacity="0.48"/>';

  // ground shadow
  s += '<ellipse cx="400" cy="616" rx="216" ry="22" fill="#E6D0A3" opacity="0.6"/>';

  // ---- hamster (left) ----
  s += '<g transform="translate(312 530) scale(0.9)">';
  s += '<circle cx="-56" cy="-90" r="25" fill="#F3D49A"/><circle cx="-56" cy="-90" r="13" fill="#F5B8C4"/>';
  s += '<circle cx="56" cy="-90" r="25" fill="#F3D49A"/><circle cx="56" cy="-90" r="13" fill="#F5B8C4"/>';
  s += '<ellipse cx="0" cy="0" rx="92" ry="100" fill="#F6DFAE"/>';
  s += '<ellipse cx="0" cy="36" rx="55" ry="56" fill="#FFF9EC"/>';
  s += '<g stroke="#E0C294" stroke-width="3" stroke-linecap="round">';
  s += '<line x1="-58" y1="-30" x2="-92" y2="-37"/><line x1="-60" y1="-21" x2="-94" y2="-18"/>';
  s += '<line x1="58" y1="-30" x2="92" y2="-37"/><line x1="60" y1="-21" x2="94" y2="-18"/></g>';
  s += '<circle cx="-32" cy="-46" r="9.5" fill="#4A3728"/><circle cx="-29.5" cy="-49" r="3" fill="#FFFFFF"/>';
  s += '<circle cx="32" cy="-46" r="9.5" fill="#4A3728"/><circle cx="34.5" cy="-49" r="3" fill="#FFFFFF"/>';
  s += '<ellipse cx="-58" cy="-24" rx="13" ry="8" fill="#F7B0AC" opacity="0.8"/><ellipse cx="58" cy="-24" rx="13" ry="8" fill="#F7B0AC" opacity="0.8"/>';
  s += '<ellipse cx="0" cy="-27" rx="6.5" ry="5" fill="#E08E7E"/>';
  s += '<path d="M -7 -18 Q -3.5 -13 0 -18 Q 3.5 -13 7 -18" stroke="#B98A5E" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
  s += '<ellipse cx="0" cy="42" rx="15" ry="13" fill="#E8504B"/>';
  s += '<circle cx="-5" cy="40" r="1.4" fill="#C93A36"/><circle cx="5" cy="44" r="1.4" fill="#C93A36"/><circle cx="0" cy="48" r="1.4" fill="#C93A36"/>';
  s += '<ellipse cx="-4" cy="31" rx="6" ry="3.4" fill="#6DBB54" transform="rotate(-28 -4 31)"/><ellipse cx="4" cy="31" rx="6" ry="3.4" fill="#6DBB54" transform="rotate(28 4 31)"/>';
  s += '<ellipse cx="-19" cy="36" rx="13" ry="10" fill="#F3D49A"/><ellipse cx="19" cy="36" rx="13" ry="10" fill="#F3D49A"/>';
  s += '</g>';

  // ---- mini cake (right) ----
  s += '<path d="' + rr(430, 495, 150, 112, 20) + '" fill="#F5D57C" stroke="#E9BC5A" stroke-width="2.5"/>';
  s += '<path d="' + rr(438, 475, 134, 40, 16) + '" fill="#FFFAEB"/>';
  [[455, 513], [490, 517], [525, 513], [556, 515]].forEach(function (d) {
    s += '<ellipse cx="' + d[0] + '" cy="' + d[1] + '" rx="14" ry="9" fill="#FFFAEB"/>';
  });
  [[448, 545, -20, '#F2A0BE'], [478, 575, 30, '#8FB6EF'], [510, 552, -35, '#8ED08B'], [542, 582, 15, '#B49AE6'], [465, 600, 40, '#F6C955']].forEach(function (p) {
    s += '<rect x="' + (p[0] - 6) + '" y="' + (p[1] - 2) + '" width="12" height="4.5" rx="2.2" fill="' + p[3] + '" transform="rotate(' + p[2] + ' ' + p[0] + ' ' + p[1] + ')"/>';
  });
  const CCOLS = ['#7FA6E6', '#F2A0BE', '#F6C955'];
  [468, 505, 542].forEach(function (cx, i) {
    s += '<rect x="' + (cx - 5) + '" y="427" width="10" height="48" rx="3.5" fill="' + CCOLS[i] + '"/>';
    s += '<line x1="' + (cx - 4) + '" y1="439" x2="' + (cx + 4) + '" y2="434" stroke="#FFFFFF" stroke-width="2.4" opacity="0.85"/>';
    s += '<line x1="' + (cx - 4) + '" y1="455" x2="' + (cx + 4) + '" y2="450" stroke="#FFFFFF" stroke-width="2.4" opacity="0.85"/>';
    s += '<line x1="' + cx + '" y1="427" x2="' + cx + '" y2="421" stroke="#5B4632" stroke-width="2"/>';
    s += '<g transform="translate(' + cx + ' 420)"><g class="flame" style="animation-duration:' + (0.26 + i * 0.04).toFixed(2) + 's;animation-delay:-' + (i * 0.09).toFixed(2) + 's">';
    s += '<path d="M 0 0 C -4.5 -3.5 -5.2 -9 0 -14.5 C 5.2 -9 4.5 -3.5 0 0 Z" fill="#F2A23B"/>';
    s += '<path d="M 0 -2 C -2.6 -4.2 -2.9 -7.5 0 -10.5 C 2.9 -7.5 2.6 -4.2 0 -2 Z" fill="#FBE38A"/></g></g>';
  });

  // title + scattered romantic hearts
  s += '<text x="400" y="366" font-family="\'Patrick Hand\',\'Segoe Print\',cursive" font-size="54" fill="#E8504B" text-anchor="middle" transform="rotate(-2 400 366)">Happy</text>';
  s += '<text x="400" y="424" font-family="\'Patrick Hand\',\'Segoe Print\',cursive" font-size="54" fill="#E8504B" text-anchor="middle" transform="rotate(1.5 400 424)">Birthday!</text>';
  s += '<path d="M0 6 C -8.2 -1.2 -6.8 -9.4 0 -4.9 C 6.8 -9.4 8.2 -1.2 0 6 Z" fill="#E8504B" transform="translate(400 448) scale(1.25)"/>';
  [[212, 412, 1.3, -14, '#F2A0BE'], [264, 344, 1.0, 12, '#E8504B'], [548, 356, 1.1, -10, '#F2A0BE'], [598, 424, 1.35, 16, '#E8504B'], [360, 466, 0.9, -12, '#F7A28B'], [440, 466, 0.9, 12, '#F2A0BE']].forEach(function (hp) {
    s += '<path d="M0 6 C -8.2 -1.2 -6.8 -9.4 0 -4.9 C 6.8 -9.4 8.2 -1.2 0 6 Z" fill="' + hp[4] + '" opacity="0.88" transform="translate(' + hp[0] + ' ' + hp[1] + ') rotate(' + hp[3] + ') scale(' + hp[2] + ')"/>';
  });
  s += '</svg>';
  return s;
}

function buildStartCover() {
  const svg = startCoverSVG();
  const l = $('coverL'), r = $('coverR');
  if (l) l.innerHTML = svg;
  if (r) r.innerHTML = svg;
}

/* ---------------- first page: 17 January 2027 countdown + funky calendar + hamster ---------------- */
function buildCountdownDots() {
  const host = $('cdBgDots');
  if (!host) return;
  const cols = ['#F2A0BE', '#E8504B', '#FF8BA7', '#F6C955', '#B49AE6', '#F7A28B'];
  const heartD = 'M 0 8 C -11 -2 -9 -13 0 -6.5 C 9 -13 11 -2 0 8 Z';
  let s = '<svg viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">';
  for (let i = 0; i < 46; i++) {
    const x = Math.round(rand(30, 1170));
    const y = Math.round(rand(25, 775));
    const r = rand(4, 10).toFixed(1);
    const c = cols[i % cols.length];
    if (i % 2 === 0) {
      const sc = rand(0.95, 1.9).toFixed(2);
      const rot = Math.round(rand(-18, 18));
      const dur = rand(3.2, 5.4).toFixed(2);
      const del = (-rand(0, 4)).toFixed(2);
      s += '<g transform="translate(' + x + ' ' + y + ')"><path class="cd-float-heart" d="' + heartD + '" fill="' + c + '" opacity="0.62" style="--hr:' + rot + 'deg;--hd:' + dur + 's;--hl:' + del + 's" transform="scale(' + sc + ')"/></g>';
    } else if (i % 5 === 0) {
      s += '<path d="' + starPath(Number(r) * 1.15, Number(r) * 0.55) + '" fill="' + c + '" opacity="0.55" transform="translate(' + x + ' ' + y + ') rotate(' + Math.round(rand(-20, 20)) + ')"/>';
    } else {
      s += '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '" opacity="0.4"/>';
    }
  }
  s += '</svg>';
  host.innerHTML = s;
}

function buildCountdownStickerSVG() {
  return '<svg viewBox="0 0 260 205" aria-hidden="true">' +
    // chunky die-cut white sticker silhouette
    '<path d="M 38 66 C 24 38 58 14 90 28 C 110 8 150 10 166 28 C 198 14 234 36 226 68 C 248 90 242 132 216 144 C 218 176 182 192 150 180 C 128 196 92 192 74 176 C 40 188 14 162 24 130 C 4 108 14 78 38 66 Z" fill="#FFFFFF" stroke="#E8E2F4" stroke-width="2.5"/>' +
    // comic burst rays top-right
    '<g stroke="#2F266E" stroke-width="3.2" stroke-linecap="round">' +
    '<line x1="172" y1="24" x2="180" y2="11"/><line x1="194" y1="30" x2="208" y2="20"/>' +
    '<line x1="210" y1="45" x2="226" y2="41"/><line x1="216" y1="64" x2="232" y2="66"/></g>' +
    // big yellow comic countdown number
    '<text id="cdStickerNum" x="58" y="138" text-anchor="middle" font-family="\'Baloo 2\',sans-serif" font-weight="800" font-size="94" fill="#F6C955" stroke="#221A54" stroke-width="5.5" paint-order="stroke" stroke-linejoin="round">36</text>' +
    // multi-colored funky "DAYS" / "TO GO!" lettering
    '<g font-family="\'Baloo 2\',sans-serif" font-weight="800" font-size="33" stroke="#221A54" stroke-width="4" paint-order="stroke" stroke-linejoin="round">' +
    '<text x="106" y="76" fill="#4BA3F2">D</text>' +
    '<text x="132" y="74" fill="#E8504B">a</text>' +
    '<text x="155" y="77" fill="#7ED356">y</text>' +
    '<text x="176" y="75" fill="#F6C955">s</text>' +
    '</g>' +
    '<g font-family="\'Baloo 2\',sans-serif" font-weight="800" font-size="35" stroke="#221A54" stroke-width="4" paint-order="stroke" stroke-linejoin="round">' +
    '<text x="104" y="114" fill="#F27CA4">T</text>' +
    '<text x="128" y="116" fill="#4DD0E1">O</text>' +
    '<text x="160" y="113" fill="#B49AE6">G</text>' +
    '<text x="184" y="115" fill="#F6C955">O</text>' +
    '</g>' +
    // tiny excited eyes face
    '<circle cx="212" cy="126" r="14" fill="#F6C955" stroke="#221A54" stroke-width="2.6"/>' +
    '<circle cx="207" cy="122" r="4" fill="#FFFFFF" stroke="#221A54" stroke-width="1.4"/><circle cx="207.5" cy="122" r="1.6" fill="#221A54"/>' +
    '<circle cx="217" cy="122" r="4" fill="#FFFFFF" stroke="#221A54" stroke-width="1.4"/><circle cx="217.5" cy="122" r="1.6" fill="#221A54"/>' +
    '<ellipse cx="212" cy="132" rx="4.2" ry="5" fill="#221A54"/>' +
    // curved hand-drawn arrow pointing to the Jan 17 pill
    '<path d="M 46 146 Q 66 172 108 164" fill="none" stroke="#221A54" stroke-width="2.6" stroke-linecap="round"/>' +
    '<path d="M 101 158 L 111 164 L 103 171" fill="none" stroke="#221A54" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    // blue/indigo pill badge
    '<g transform="translate(162 158) rotate(-5)">' +
    '<rect x="-50" y="-15" width="100" height="28" rx="14" fill="#3E32B8" stroke="#221A54" stroke-width="2.5"/>' +
    '<text id="cdStickerUnit" x="0" y="4" text-anchor="middle" font-family="\'Baloo 2\',sans-serif" font-weight="800" font-size="13.5" fill="#FFFFFF">Jan 17, 2027!</text>' +
    '</g></svg>';
}

function buildCalendarDoodles() {
  const host = $('cdDoodles');
  if (!host) return;
  host.innerHTML =
    '<svg viewBox="0 0 560 440" aria-hidden="true">' +
    // top-left drafting pencil sketching on calendar
    '<g transform="translate(105 32) rotate(-32)">' +
    '<rect x="-120" y="-11" width="150" height="22" rx="4" fill="#3F4254" stroke="#252736" stroke-width="2"/>' +
    '<rect x="-10" y="-12" width="44" height="24" rx="3" fill="#232533"/>' +
    '<line x1="0" y1="-10" x2="0" y2="10" stroke="#5B5E75" stroke-width="2"/>' +
    '<line x1="8" y1="-10" x2="8" y2="10" stroke="#5B5E75" stroke-width="2"/>' +
    '<line x1="16" y1="-10" x2="16" y2="10" stroke="#5B5E75" stroke-width="2"/>' +
    '<line x1="24" y1="-10" x2="24" y2="10" stroke="#5B5E75" stroke-width="2"/>' +
    '<polygon points="34,-11 64,0 34,11" fill="#D5DBE8" stroke="#252736" stroke-width="2"/>' +
    '<polygon points="56,-3 68,0 56,3" fill="#252736"/>' +
    '</g>' +
    // giant red paperclip clipped onto right edge
    '<g transform="translate(495 162) rotate(12)">' +
    '<path d="M -18 -56 L -18 46 A 18 18 0 0 0 18 46 L 18 -38 A 12 12 0 0 0 -6 -38 L -6 38 A 6 6 0 0 0 6 38 L 6 -24" fill="none" stroke="#E04347" stroke-width="9" stroke-linecap="round"/>' +
    '<path d="M -18 -56 L -18 46 A 18 18 0 0 0 18 46 L 18 -38 A 12 12 0 0 0 -6 -38 L -6 38 A 6 6 0 0 0 6 38 L 6 -24" fill="none" stroke="#FF8B8E" stroke-width="2.4" stroke-linecap="round" opacity="0.6"/>' +
    '</g>' +
    // hand-drawn gold sparkle stars
    '<g fill="none" stroke="#E8B93D" stroke-width="2.4" stroke-linejoin="round">' +
    '<path d="M 432 80 L 439 98 L 458 102 L 440 109 L 434 127 L 427 109 L 409 104 L 426 97 Z"/>' +
    '<path d="M 96 346 L 106 362 L 124 360 L 111 373 L 116 391 L 100 381 L 85 391 L 89 373 L 76 360 L 94 362 Z"/>' +
    '</g>' +
    // clear drafting triangle ruler bottom-left
    '<g transform="translate(18 286) rotate(-14)">' +
    '<polygon points="0,95 92,95 82,0" fill="rgba(220,234,255,0.45)" stroke="rgba(120,145,190,0.85)" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<polygon points="22,78 66,78 60,32" fill="none" stroke="rgba(120,145,190,0.65)" stroke-width="1.8"/>' +
    '</g>' +
    // bold purple marker !! on right
    '<g transform="translate(492 288) rotate(10)" fill="none" stroke="#4D37B8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M -12 -28 L -4 -28 L -7 2 L -14 2 Z" fill="rgba(77,55,184,0.22)"/>' +
    '<rect x="-15" y="10" width="9" height="9" rx="2" fill="rgba(77,55,184,0.22)"/>' +
    '<path d="M 8 -26 L 16 -26 L 13 4 L 6 4 Z" fill="rgba(77,55,184,0.22)"/>' +
    '<rect x="5" y="12" width="9" height="9" rx="2" fill="rgba(77,55,184,0.22)"/>' +
    '</g>' +
    // warm translucent orange tape dispenser / highlight bottom-right
    '<g transform="translate(396 376) rotate(-12)">' +
    '<rect x="-56" y="-22" width="112" height="44" rx="22" fill="rgba(245,134,58,0.82)" stroke="#D96722" stroke-width="2"/>' +
    '<circle cx="14" cy="0" r="15" fill="rgba(255,215,170,0.6)" stroke="#D96722" stroke-width="2"/>' +
    '<circle cx="-24" cy="0" r="9" fill="rgba(255,220,185,0.55)" stroke="#D96722" stroke-width="2"/>' +
    '<rect x="-20" y="-25" width="46" height="16" rx="8" fill="#F89C56" stroke="#D96722" stroke-width="1.6"/>' +
    '</g></svg>';
}

function buildCountdownCalendar() {
  const host = $('cdCalendar');
  if (!host) return;
  const firstDay = new Date(2027, 0, 1).getDay(); // 5 = Friday
  const daysInJan = 31;
  const wk = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  let html = '<div class="cd-cal-top"><span class="cd-cal-month">January 2027</span><span class="cd-cal-note">can\u2019t wait &hearts;</span></div>';
  html += '<div class="cd-cal-wk">' + wk.map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</div>';
  html += '<div class="cd-cal-grid">';
  const totalCells = Math.ceil((firstDay + daysInJan) / 7) * 7;
  for (let i = 0; i < totalCells; i++) {
    const dayNum = i - firstDay + 1;
    if (dayNum < 1 || dayNum > daysInJan) {
      html += '<div class="cd-cell empty"></div>';
    } else if (dayNum === 17) {
      html += '<div class="cd-cell target"><span class="cd-dnum">17 &hearts;</span><div class="cd-sticker">' + buildCountdownStickerSVG() + '</div></div>';
    } else {
      const cls = dayNum === 2 ? 'cd-cell scribble' : 'cd-cell';
      const note = dayNum === 18 ? '<span class="cd-cell-msg">all my love &hearts;</span>' : (dayNum === 10 ? '<span class="cd-cell-msg">&hearts; &hearts;</span>' : '');
      html += '<div class="' + cls + '"><span class="cd-dnum">' + dayNum + '</span>' + note + '</div>';
    }
  }
  html += '</div>';
  host.innerHTML = html;
  buildCalendarDoodles();
}

function buildCountdownHamster() {
  const host = $('cdHamsterArt');
  if (!host) return;
  let s = '<svg viewBox="0 0 360 320" aria-hidden="true">';
  s += '<ellipse cx="182" cy="288" rx="145" ry="18" fill="#E6D0A3" opacity="0.58"/>';
  // cute hamster (left side of duo)
  s += '<g transform="translate(115 204) scale(0.84)">';
  s += '<circle cx="-56" cy="-90" r="25" fill="#F3D49A"/><circle cx="-56" cy="-90" r="13" fill="#F5B8C4"/>';
  s += '<circle cx="56" cy="-90" r="25" fill="#F3D49A"/><circle cx="56" cy="-90" r="13" fill="#F5B8C4"/>';
  s += '<ellipse cx="0" cy="0" rx="92" ry="100" fill="#F6DFAE"/>';
  s += '<ellipse cx="0" cy="36" rx="55" ry="56" fill="#FFF9EC"/>';
  s += '<g stroke="#E0C294" stroke-width="3" stroke-linecap="round">';
  s += '<line x1="-58" y1="-30" x2="-92" y2="-37"/><line x1="-60" y1="-21" x2="-94" y2="-18"/>';
  s += '<line x1="58" y1="-30" x2="92" y2="-37"/><line x1="60" y1="-21" x2="94" y2="-18"/></g>';
  s += '<circle cx="-32" cy="-46" r="9.5" fill="#4A3728"/><circle cx="-29.5" cy="-49" r="3.2" fill="#FFFFFF"/><circle cx="-34" cy="-43.5" r="1.4" fill="#FFFFFF" opacity="0.75"/>';
  s += '<circle cx="32" cy="-46" r="9.5" fill="#4A3728"/><circle cx="34.5" cy="-49" r="3.2" fill="#FFFFFF"/><circle cx="30" cy="-43.5" r="1.4" fill="#FFFFFF" opacity="0.75"/>';
  s += '<ellipse cx="-58" cy="-24" rx="13" ry="8" fill="#F7B0AC" opacity="0.82"/><ellipse cx="58" cy="-24" rx="13" ry="8" fill="#F7B0AC" opacity="0.82"/>';
  s += '<ellipse cx="0" cy="-27" rx="6.5" ry="5" fill="#E08E7E"/>';
  s += '<path d="M -7 -18 Q -3.5 -13 0 -18 Q 3.5 -13 7 -18" stroke="#B98A5E" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
  s += '<ellipse cx="0" cy="42" rx="15" ry="13" fill="#E8504B"/>';
  s += '<circle cx="-5" cy="40" r="1.4" fill="#C93A36"/><circle cx="5" cy="44" r="1.4" fill="#C93A36"/><circle cx="0" cy="48" r="1.4" fill="#C93A36"/>';
  s += '<ellipse cx="-4" cy="31" rx="6" ry="3.4" fill="#6DBB54" transform="rotate(-28 -4 31)"/><ellipse cx="4" cy="31" rx="6" ry="3.4" fill="#6DBB54" transform="rotate(28 4 31)"/>';
  s += '<ellipse cx="-19" cy="36" rx="13" ry="10" fill="#F3D49A"/><ellipse cx="19" cy="36" rx="13" ry="10" fill="#F3D49A"/>';
  s += '</g>';

  // mini cake right beside the hamster
  s += '<g transform="translate(-210 -318)">';
  s += '<path d="' + rr(430, 495, 150, 112, 20) + '" fill="#F5D57C" stroke="#E9BC5A" stroke-width="2.5"/>';
  s += '<path d="' + rr(438, 475, 134, 40, 16) + '" fill="#FFFAEB"/>';
  [[455, 513], [490, 517], [525, 513], [556, 515]].forEach(function (d) {
    s += '<ellipse cx="' + d[0] + '" cy="' + d[1] + '" rx="14" ry="9" fill="#FFFAEB"/>';
  });
  [[448, 545, -20, '#F2A0BE'], [478, 575, 30, '#8FB6EF'], [510, 552, -35, '#8ED08B'], [542, 582, 15, '#B49AE6'], [465, 600, 40, '#F6C955']].forEach(function (p) {
    s += '<rect x="' + (p[0] - 6) + '" y="' + (p[1] - 2) + '" width="12" height="4.5" rx="2.2" fill="' + p[3] + '" transform="rotate(' + p[2] + ' ' + p[0] + ' ' + p[1] + ')"/>';
  });
  const CCOLS = ['#7FA6E6', '#F2A0BE', '#F6C955'];
  [468, 505, 542].forEach(function (cx, i) {
    s += '<rect x="' + (cx - 5) + '" y="427" width="10" height="48" rx="3.5" fill="' + CCOLS[i] + '"/>';
    s += '<line x1="' + (cx - 4) + '" y1="439" x2="' + (cx + 4) + '" y2="434" stroke="#FFFFFF" stroke-width="2.4" opacity="0.85"/>';
    s += '<line x1="' + (cx - 4) + '" y1="455" x2="' + (cx + 4) + '" y2="450" stroke="#FFFFFF" stroke-width="2.4" opacity="0.85"/>';
    s += '<line x1="' + cx + '" y1="427" x2="' + cx + '" y2="421" stroke="#5B4632" stroke-width="2"/>';
    s += '<g transform="translate(' + cx + ' 420)"><g class="flame" style="animation-duration:' + (0.26 + i * 0.04).toFixed(2) + 's;animation-delay:-' + (i * 0.09).toFixed(2) + 's">';
    s += '<path d="M 0 0 C -4.5 -3.5 -5.2 -9 0 -14.5 C 5.2 -9 4.5 -3.5 0 0 Z" fill="#F2A23B"/>';
    s += '<path d="M 0 -2 C -2.6 -4.2 -2.9 -7.5 0 -10.5 C 2.9 -7.5 2.6 -4.2 0 -2 Z" fill="#FBE38A"/></g></g>';
  });
  s += '</g>';
  // floating romantic hearts rising around the hamster and cake
  [[62, 74, 1.35, -12, '#E8504B', 3.4, 0], [182, 46, 1.15, 10, '#F2A0BE', 3.9, -1.2], [298, 72, 1.25, 14, '#FF8BA7', 3.6, -0.7], [225, 92, 0.95, -8, '#E8504B', 4.2, -1.8]].forEach(function (hp) {
    s += '<g transform="translate(' + hp[0] + ' ' + hp[1] + ')"><path class="cd-float-heart" d="M 0 8 C -11 -2 -9 -13 0 -6.5 C 9 -13 11 -2 0 8 Z" fill="' + hp[4] + '" style="--hr:' + hp[3] + 'deg;--hd:' + hp[5] + 's;--hl:' + hp[6] + 's" transform="scale(' + hp[2] + ')"/></g>';
  });
  s += '</svg>';
  host.innerHTML = s;
}

function initCountdownGate() {
  const gate = $('countdownGate');
  if (!gate) return;
  buildCountdownDots();
  buildCountdownCalendar();
  buildCountdownHamster();

  const TARGET_MS = new Date(2027, 0, 17, 0, 0, 0).getTime();
  const pad2 = function (n) { return n < 10 ? '0' + n : String(n); };

  function updateTick() {
    const diff = Math.max(0, TARGET_MS - Date.now());
    const totalSec = Math.floor(diff / 1000);
    const days = Math.floor(totalSec / 86400);
    const hrs = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;

    if ($('cdDays')) $('cdDays').textContent = pad2(days);
    if ($('cdHours')) $('cdHours').textContent = pad2(hrs);
    if ($('cdMins')) $('cdMins').textContent = pad2(mins);
    if ($('cdSecs')) $('cdSecs').textContent = pad2(secs);

    const stNum = $('cdStickerNum');
    const stUnit = $('cdStickerUnit');
    const hl = $('cdHeadline');
    if (diff <= 0) {
      if (stNum) stNum.textContent = '0';
      if (stUnit) stUnit.textContent = "It's Today!";
      if (hl) hl.textContent = 'Happy Birthday! The day is here!';
    } else {
      const displayDays = Math.max(1, Math.ceil(diff / 86400000));
      if (stNum) stNum.textContent = String(displayDays);
      if (stUnit) stUnit.textContent = 'Jan 17, 2027!';
    }
  }
  updateTick();
  const iv = setInterval(updateTick, 1000);

  function closeGate() {
    clearInterval(iv);
    if (gate.classList.contains('hide')) return;
    gate.classList.add('hide');
    setTimeout(function () { gate.style.display = 'none'; }, 680);
  }

  const skipBtn = $('skipCountdownBtn');
  if (skipBtn) {
    skipBtn.addEventListener('click', function () {
      AE.init(); AE.resume(); AE.pop();
      closeGate();
    });
  }
  window.__closeCountdownGate = closeGate;
}

/* ---------------- wiring ---------------- */
function accentSVG() {
  const s = '<svg viewBox="-24 -26 48 30">' +
    '<g stroke="#FFFFFF" stroke-width="4" stroke-linecap="round">' +
    '<line x1="-14" y1="-2" x2="-20" y2="-14"/>' +
    '<line x1="0" y1="-4" x2="0" y2="-18"/>' +
    '<line x1="14" y1="-2" x2="20" y2="-14"/></g></svg>';
  $('accentL').innerHTML = s;
  $('accentR').innerHTML = s;
}

document.addEventListener('DOMContentLoaded', function () {
  initCountdownGate();
  buildStartCover();
  fitDecor();
  buildScene();
  accentSVG();

  let rszT = null;
  window.addEventListener('resize', function () {
    clearTimeout(rszT);
    rszT = setTimeout(function () { fitDecor(); fitCookie(); fitAward(); }, 180);
  });

  function enterScene() {
    if (entered) return;
    entered = true;
    AE.init(); AE.resume(); AE.startMusic();
    const overlay = $('startOverlay');
    overlay.classList.add('hide');
    setTimeout(function () { overlay.style.display = 'none'; }, 1400);
    $('controls').classList.add('show');
    updateLightPill();
  }

  $('startLightBtn').addEventListener('click', function () {
    enterScene();
    confettiBurst(30);
    lightAllCandles();
  });

  $('startLookBtn').addEventListener('click', enterScene);

  $('lightPill').addEventListener('click', function () {
    if (!entered || recovering || partyStarted) return;
    if (letterOpen || letterOpening) {
      recovering = true;
      letterOpen = false;
      letterOpening = false;
      stageEl.classList.remove('letter-mode');
      $('letterVeil').classList.remove('on');
      cakeEl.classList.remove('melt');
      cakeEl.classList.remove('open-top', 'open-bottom');
      letterScrollEl.classList.remove('write');
      letterScrollEl.classList.remove('unroll');
      resetCandles();
      updateLightPill();
      later(function () {
        recovering = false;
        lightAllCandles();
      }, 1450);
      return;
    }
    if (blackoutEl.classList.contains('on')) {
      recovering = true;
      blackoutEl.classList.remove('on');
      resetCandles();
      updateLightPill();
      later(function () {
        recovering = false;
        lightAllCandles();
      }, 800);
    } else {
      lightAllCandles();
    }
  });

  /* sound lives on a small corner icon only */
  let soundMuted = false;
  const SOUND_ICON_ON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#FFFFFF" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
  const SOUND_ICON_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#FFFFFF" d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>';
  function syncSoundBtn() {
    const btn = $('soundBtn');
    if (!btn) return;
    btn.innerHTML = soundMuted ? SOUND_ICON_OFF : SOUND_ICON_ON;
    btn.setAttribute('aria-label', soundMuted ? 'Sound: off' : 'Sound: on');
  }
  syncSoundBtn();

  $('soundBtn').addEventListener('click', function () {
    soundMuted = !soundMuted;
    AE.setMuted(soundMuted);
    syncSoundBtn();
  });

  /* ----- the music note: every page has its own tune, she can swap it,
     dial each song's volume, and add her own mp3s ----- */
  const MUSIC_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#FFFFFF" d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>';
  const VOL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#B08850" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
  const SCENE_LABELS = { cake: 'the cake table', drive: 'the night drive', cookie: 'the midnight bakery', award: 'the award night', love: 'the search page', yellow: 'the yellow poster' };
  const musicBtn = $('musicBtn'), musicPop = $('musicPop');
  musicBtn.innerHTML = MUSIC_ICON;
  let muToken = 0;

  function muVolRow(key) {
    const vol = document.createElement('div');
    vol.className = 'mu-vol';
    const val = Math.round(AE.getVol(key) * 100);
    vol.innerHTML = '<span class="mu-volico">' + VOL_ICON + '</span>' +
      '<input type="range" min="0" max="150" step="5" value="' + val + '" aria-label="Volume for this tune">' +
      '<span class="mu-volval">' + val + '%</span>';
    const inp = vol.querySelector('input');
    const lab = vol.querySelector('.mu-volval');
    inp.addEventListener('input', function () {
      AE.setVol(key, inp.value / 100);
      lab.textContent = inp.value + '%';
    });
    vol.addEventListener('click', function (e) { e.stopPropagation(); });
    vol.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return vol;
  }

  function muItem(scn, key, name, desc, opts, cur) {
    opts = opts || {};
    const item = document.createElement('div');
    item.className = 'mu-item';
    const line = document.createElement('div');
    line.className = 'mu-rowline';
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'mu-row' + (cur === key ? ' cur' : '');
    row.innerHTML = '<span class="mu-dot"></span><span class="mu-main"><span class="mu-name">' + name + (opts.tag || '') + '</span><span class="mu-desc">' + desc + '</span></span>';
    row.addEventListener('click', function () {
      AE.setTrackForScene(scn, key);
      syncMusicPop();
      AE.tick();
    });
    line.appendChild(row);
    if (opts.removable) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'mu-x';
      x.setAttribute('aria-label', 'Remove this song');
      x.innerHTML = '&times;';
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        AE.removeCustomTrack(opts.id).then(function () { syncMusicPop(); AE.pop(); });
      });
      line.appendChild(x);
    }
    item.appendChild(line);
    if (!opts.noVol) item.appendChild(muVolRow(key));
    return item;
  }

  function renderMuList(scn, customs) {
    const choices = AE.getChoices();
    const cur = choices[scn] || AE.sceneDefaults[scn];
    const def = AE.sceneDefaults[scn];
    $('muSub').textContent = 'now playing on ' + (SCENE_LABELS[scn] || scn) + ' \u00b7 ' + AE.trackName(cur);
    const list = $('muList');
    while (list.firstChild) list.removeChild(list.firstChild);
    AE.trackList.forEach(function (tr) {
      const tag = tr[0] === def ? '<span class="mu-tag">this page&rsquo;s tune</span>' : '';
      list.appendChild(muItem(scn, tr[0], tr[1], tr[2], { tag: tag }, cur));
    });
    if (customs.length) {
      const sect = document.createElement('div');
      sect.className = 'mu-sect';
      sect.textContent = 'her own songs';
      list.appendChild(sect);
      customs.forEach(function (m) {
        list.appendChild(muItem(scn, 'custom:' + m.id, m.name, 'your own song, from this device', { removable: true, id: m.id }, cur));
      });
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'mu-add';
    add.innerHTML = '<span class="mu-plus">+</span><span class="mu-main"><span class="mu-name">Add our own song</span><span class="mu-desc">pick an mp3 from this device</span></span>';
    add.addEventListener('click', function () { $('muAddFile').click(); });
    list.appendChild(add);
    const off = document.createElement('button');
    off.type = 'button';
    off.className = 'mu-row mu-off' + (cur === 'none' ? ' cur' : '');
    off.innerHTML = '<span class="mu-dot"></span><span class="mu-main"><span class="mu-name">Quiet, please</span><span class="mu-desc">no music on this page</span></span>';
    off.addEventListener('click', function () {
      AE.setTrackForScene(scn, 'none');
      syncMusicPop();
      AE.tick();
    });
    list.appendChild(off);
  }
  function syncMusicPop() {
    const scn = AE.getScene();
    const my = ++muToken;
    renderMuList(scn, AE.customNow());
    AE.customList().then(function (arr) {
      if (my === muToken && musicPop.classList.contains('show')) renderMuList(scn, arr);
    });
  }
  function toggleMusicPop(force) {
    const show = typeof force === 'boolean' ? force : !musicPop.classList.contains('show');
    if (show) syncMusicPop();
    musicPop.classList.toggle('show', show);
    musicPop.setAttribute('aria-hidden', show ? 'false' : 'true');
    if (show) AE.pop();
  }
  musicBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    toggleMusicPop();
  });
  musicPop.addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('click', function (e) {
    if (musicPop.classList.contains('show')) toggleMusicPop(false);
  });
  $('muAddFile').addEventListener('change', function () {
    const f = this.files && this.files[0];
    this.value = '';
    if (!f) return;
    AE.addCustomTrack(f).then(function (entry) {
      AE.setTrackForScene(AE.getScene(), 'custom:' + entry.id);
      syncMusicPop();
      AE.chime();
    }).catch(function () { AE.pop(); });
  });

  $('cutPill').addEventListener('click', startParty);
  $('pcMinus').addEventListener('click', function () { setPieces(pieceCount - 1); });
  $('pcPlus').addEventListener('click', function () { setPieces(pieceCount + 1); });
  $('sliceBtn').addEventListener('click', cutCake);
  $('feedKomalBtn').addEventListener('click', feedKomal);
  $('vnPlay').addEventListener('click', function () {
    if (!komalAudio) return;
    if (komalAudio.paused) {
      const p = komalAudio.play();
      if (p && p.catch) p.catch(function () {});
    } else {
      komalAudio.pause();
    }
  });

  // Komal avatar inside the voice-note bubble
  const av = $('vnAvatar');
  if (av) av.innerHTML = komalAvatarSVG();

  // voice-note waveform bars
  const wave = $('vnWave');
  for (let i = 0; i < 14; i++) {
    const bar = document.createElement('i');
    bar.style.setProperty('--h', Math.round(8 + Math.random() * 16) + 'px');
    bar.style.setProperty('--i', String(i));
    wave.appendChild(bar);
  }

  /* ----- round 11 wiring: drive controls, reason editor ----- */
  $('ggSearch').addEventListener('click', function () {
    if (lovePage.on && !lovePage.typing && !lovePage.done) { AE.tick(); startLoveSearch(); }
  });
  bindHold($('pedalGas'), function (v) { drive.gas = v; });
  bindHold($('pedalRev'), function (v) { drive.rev = v; });
  bindHold($('pedalBrake'), function (v) { drive.brake = v; });
  bindHold($('dwLeft'), function (v) { drive.steerL = v; });
  bindHold($('dwRight'), function (v) { drive.steerR = v; });
  $('driveHorn').addEventListener('click', function () { AE.horn(); });
  $('pencilBtn').addEventListener('click', function () { openEditor(); });
  $('reSave').addEventListener('click', function () { closeEditor(true); });
  $('reCancel').addEventListener('click', function () { closeEditor(false); });
  $('reReset').addEventListener('click', function () { fillEditor(SAMPLE_REASONS.slice()); AE.pop(); });
  $('reasonsEditor').addEventListener('click', function (e) {
    if (e.target === $('reasonsEditor')) closeEditor(false);
  });
  buildGaugeUI();
  buildWheelUI();
  /* cookie date wiring */
  document.querySelectorAll('.ck-swatch').forEach(function (b) {
    b.addEventListener('click', function () { ckSelectIcing(b.getAttribute('data-ic'), b); });
  });
  $('ckpBtn').addEventListener('click', function () {
    if (lovePage.on) {
      if (lovePage.done) { ckHidePrompt(); goYellowPage(); }
      else startLoveSearch();
      return;
    }
    if (award.on) {
      if (award.step === 2) awSetStep(3);
      else if (award.step === 4) awSetStep(5);
      else if (award.step === 5) { if (award.card >= 4) awSetStep(6); else awNextCard(); }
      else if (award.step === 9) { ckHidePrompt(); goLovePage(); }
      return;
    }
    if (bake.step === 4) ckStartBake();
    else if (bake.step === 6) ckFeedKomal();
    else if (bake.step === 7) ckFeedCoco();
    else if (bake.step === 9) goAwardNight();
  });
  /* award night wiring */
  $('awPencilBtn').addEventListener('click', openAwLetterEditor);
  $('awLetterSave').addEventListener('click', function () { closeAwLetterEditor(true); });
  $('awLetterCancel').addEventListener('click', function () { closeAwLetterEditor(false); });
  $('awLetterReset').addEventListener('click', function () { $('awLetterText').value = SAMPLE_COCO_LETTER; AE.pop(); });
  $('awLetterEditor').addEventListener('click', function (e) {
    if (e.target === $('awLetterEditor')) closeAwLetterEditor(false);
  });
  /* master letters & audio editor */
  $('masterBtn').addEventListener('click', openMasterEditor);
  $('meSave').addEventListener('click', function () { closeMasterEditor(true); });
  $('meCancel').addEventListener('click', function () { closeMasterEditor(false); });
  $('meVoicePick').addEventListener('click', function () { $('meVoiceFile').click(); });
  $('meVoiceFile').addEventListener('change', function () {
    const f = $('meVoiceFile').files && $('meVoiceFile').files[0];
    if (!f) return;
    AssetStore.saveVoice(f).then(function (url) {
      if (voiceURL && voiceURL.indexOf('blob:') === 0) { try { URL.revokeObjectURL(voiceURL); } catch (e) {} }
      setVoiceNoteSource(url);
      AE.chime();
    });
    $('meVoiceFile').value = '';
  });
  $('meVoiceReset').addEventListener('click', function () {
    AssetStore.deleteVoice().then(function () {
      if (voiceURL && voiceURL.indexOf('blob:') === 0) { try { URL.revokeObjectURL(voiceURL); } catch (e) {} }
      setVoiceNoteSource(null);
      AE.pop();
    });
  });
  $('masterEditor').addEventListener('click', function (e) {
    if (e.target === $('masterEditor')) closeMasterEditor(false);
  });
  // restore saved assets (from assets/site-data.json first, then IndexedDB fallback)
  AssetStore.ready().then(function (data) {
    const st = (data && data.state) || {};
    const syncStateKey = function (k) {
      if (st[k] === undefined) return false;
      try {
        if (AssetStore.isLocal() || localStorage.getItem(k) === null) {
          localStorage.setItem(k, typeof st[k] === 'string' ? st[k] : JSON.stringify(st[k]));
          return true;
        }
      } catch (e) {}
      return false;
    };
    if (syncStateKey(LETTER_KEY)) applyLetterLines();
    if (syncStateKey(CK_MSG_KEY) && CKR) ckApplyMsg();
    if (syncStateKey(COCO_KEY)) awApplyLetter();
    if (syncStateKey(REASONS_KEY) && drive.built) {
      getReasons().forEach(function (r, i) { updateFlyerText(i, r); });
    }
    syncStateKey('bgmChoices');
    syncStateKey('bgmVolumes');
    AE.refreshFromAssets();
    AE.customList();

    const voiceAsset = AssetStore.getVoiceUrl();
    if (voiceAsset) {
      setVoiceNoteSource(voiceAsset);
    } else {
      idbGet('voice').then(function (b) { if (b) setVoiceNoteSource(URL.createObjectURL(b)); });
    }
  });
  window.addEventListener('keydown', driveKey);
  window.addEventListener('keyup', driveKeyUp);

  // tiny deep-links used for testing scenes directly
  const hsh = location.hash;
  if (['#cookie', '#cookieauto', '#cookiemsg', '#award', '#awardauto', '#love', '#loveauto', '#yellow', '#master'].includes(hsh) || hsh.indexOf('#drive') === 0) {
    const cg = $('countdownGate');
    if (cg) cg.style.display = 'none';
  }
  if (hsh === '#cookie' || hsh === '#cookieauto' || hsh === '#cookiemsg') {
    const so = $('startOverlay');
    if (so) so.style.display = 'none';
    setTimeout(function () {
      goBakeCookies();
      if (hsh === '#cookieauto') later(ckAuto, 1400);
      if (hsh === '#cookiemsg') later(openCkMsgEditor, 1600);
    }, 500);
  } else if (hsh === '#award' || hsh === '#awardauto') {
    const so = $('startOverlay');
    if (so) so.style.display = 'none';
    setTimeout(function () {
      goAwardNight();
      if (hsh === '#awardauto') later(awAuto, 1600);
    }, 500);
  } else if (hsh === '#love' || hsh === '#loveauto') {
    const so = $('startOverlay');
    if (so) so.style.display = 'none';
    setTimeout(function () { goLovePage(hsh === '#loveauto'); }, 500);
  } else if (hsh === '#yellow') {
    const so = $('startOverlay');
    if (so) so.style.display = 'none';
    setTimeout(function () { goYellowPage(); }, 500);
  } else if (hsh === '#master') {
    const so = $('startOverlay');
    if (so) so.style.display = 'none';
    setTimeout(openMasterEditor, 600);
  } else if (hsh.indexOf('#drive') === 0) {
    setTimeout(function () {
      goOnDrive();
      if (hsh.indexOf('auto') !== -1 || hsh.indexOf('flyer') !== -1 || hsh.indexOf('finale') !== -1) drive.gas = true;
      if (hsh.indexOf('flyer') !== -1) drive.camX = DR.F0 + DR.GAP - 1050;
      if (hsh.indexOf('finale') !== -1) drive.camX = CAM_MAX - 900;
      if (hsh.indexOf('rev') !== -1) { drive.rev = true; drive.camX = 3200; }
      if (hsh.indexOf('editor') !== -1) setTimeout(openEditor, 1500);
    }, 500);
  }
  window.__driveState = drive;

  updateLightPill();
});
