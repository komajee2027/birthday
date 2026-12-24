'use strict';
/* Static file server + local asset persistence API for the birthday card site (port 3000). */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const ASSETS_DIR = path.join(ROOT, 'assets');
const PHOTOS_DIR = path.join(ASSETS_DIR, 'photos');
const AUDIO_DIR = path.join(ASSETS_DIR, 'audio');
const MANIFEST_PATH = path.join(ASSETS_DIR, 'site-data.json');

const PHOTO_KEYS = new Set([
  'photoFrame', 'photoCam', 'photoAward',
  'photoCkA', 'photoCkB', 'photoMirror',
  'ggPhoto1', 'ggPhoto2', 'ggPhoto3'
]);
const STATE_KEYS = new Set([
  'letterLines', 'reasons5', 'reasons10', 'cookieMsg', 'cocoLetter', 'bgmChoices', 'bgmVolumes'
]);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm'
};

function ensureDirs() {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  if (!fs.existsSync(MANIFEST_PATH)) {
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify({
      photos: {},
      voice: null,
      bgmCustomList: [],
      state: {}
    }, null, 2) + '\n');
  }
}
ensureDirs();

let manifestQueue = Promise.resolve();
function withManifest(fn) {
  const run = manifestQueue.then(() => {
    ensureDirs();
    let data = { photos: {}, voice: null, bgmCustomList: [], state: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
      if (raw && typeof raw === 'object') {
        data = {
          photos: raw.photos && typeof raw.photos === 'object' ? raw.photos : {},
          voice: typeof raw.voice === 'string' ? raw.voice : null,
          bgmCustomList: Array.isArray(raw.bgmCustomList) ? raw.bgmCustomList : [],
          state: raw.state && typeof raw.state === 'object' ? raw.state : {}
        };
      }
    } catch (e) {}
    return Promise.resolve(fn(data)).then((result) => {
      const tmp = MANIFEST_PATH + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
      fs.renameSync(tmp, MANIFEST_PATH);
      return result;
    });
  });
  manifestQueue = run.catch(() => {});
  return run;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) {
        done = true;
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!done) { done = true; resolve(Buffer.concat(chunks)); }
    });
    req.on('error', (err) => {
      if (!done) { done = true; reject(err); }
    });
  });
}

function removeByPrefix(dir, prefix) {
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(prefix)) {
      fs.unlinkSync(path.join(dir, name));
    }
  }
}

function pickAudioExt(filename, contentType) {
  const m = String(filename || '').toLowerCase().match(/\.(mp3|m4a|aac|ogg|oga|wav|flac|webm)$/);
  if (m) return '.' + m[1];
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('mp4') || ct.includes('m4a')) return '.m4a';
  if (ct.includes('aac')) return '.aac';
  if (ct.includes('ogg')) return '.ogg';
  if (ct.includes('wav')) return '.wav';
  if (ct.includes('flac')) return '.flac';
  if (ct.includes('webm')) return '.webm';
  return '.mp3';
}

function parseImageDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return null;
  const rawExt = m[1].toLowerCase();
  const ext = rawExt === 'jpeg' ? '.jpg' : '.' + rawExt;
  return { ext, buf: Buffer.from(m[2], 'base64') };
}

async function handleApi(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;
  const method = req.method || 'GET';

  if (pathname === '/api/ping' && method === 'GET') {
    return sendJson(res, 200, { ok: true, localServer: true });
  }

  if (pathname === '/api/asset/photo' && method === 'POST') {
    const raw = await readBody(req, 15 * 1024 * 1024);
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch (e) {
      return sendJson(res, 400, { error: 'Invalid JSON' });
    }
    const key = String(body && body.key || '');
    if (!PHOTO_KEYS.has(key)) return sendJson(res, 400, { error: 'Unknown photo key' });
    const parsed = parseImageDataUrl(body.dataUrl);
    if (!parsed) return sendJson(res, 400, { error: 'Invalid image data URL' });

    const rel = await withManifest((data) => {
      removeByPrefix(PHOTOS_DIR, key + '.');
      const fileName = key + parsed.ext;
      fs.writeFileSync(path.join(PHOTOS_DIR, fileName), parsed.buf);
      const url = 'assets/photos/' + fileName + '?v=' + Date.now();
      data.photos[key] = url;
      return url;
    });
    return sendJson(res, 200, { ok: true, key, url: rel });
  }

  if (pathname === '/api/asset/photo' && method === 'DELETE') {
    const key = parsedUrl.searchParams.get('key') || '';
    if (!PHOTO_KEYS.has(key)) return sendJson(res, 400, { error: 'Unknown photo key' });
    await withManifest((data) => {
      removeByPrefix(PHOTOS_DIR, key + '.');
      delete data.photos[key];
    });
    return sendJson(res, 200, { ok: true, key });
  }

  if (pathname === '/api/asset/voice' && method === 'POST') {
    const buf = await readBody(req, 50 * 1024 * 1024);
    if (!buf.length) return sendJson(res, 400, { error: 'Empty audio' });
    const ext = pickAudioExt(parsedUrl.searchParams.get('filename'), req.headers['content-type']);
    const rel = await withManifest((data) => {
      removeByPrefix(AUDIO_DIR, 'voice.');
      const fileName = 'voice' + ext;
      fs.writeFileSync(path.join(AUDIO_DIR, fileName), buf);
      const url = 'assets/audio/' + fileName + '?v=' + Date.now();
      data.voice = url;
      return url;
    });
    return sendJson(res, 200, { ok: true, url: rel });
  }

  if (pathname === '/api/asset/voice' && method === 'DELETE') {
    await withManifest((data) => {
      removeByPrefix(AUDIO_DIR, 'voice.');
      data.voice = null;
    });
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/asset/bgm' && method === 'POST') {
    const buf = await readBody(req, 50 * 1024 * 1024);
    if (!buf.length) return sendJson(res, 400, { error: 'Empty audio' });
    const id = parsedUrl.searchParams.get('id') || '';
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) return sendJson(res, 400, { error: 'Invalid track id' });
    const name = String(parsedUrl.searchParams.get('name') || 'Our song').slice(0, 60);
    const ext = pickAudioExt(parsedUrl.searchParams.get('filename'), req.headers['content-type']);
    const entry = await withManifest((data) => {
      removeByPrefix(AUDIO_DIR, 'bgm-' + id + '.');
      const fileName = 'bgm-' + id + ext;
      fs.writeFileSync(path.join(AUDIO_DIR, fileName), buf);
      const item = { id, name, url: 'assets/audio/' + fileName };
      data.bgmCustomList = data.bgmCustomList.filter((x) => x && x.id !== id);
      data.bgmCustomList.push(item);
      return item;
    });
    return sendJson(res, 200, { ok: true, entry });
  }

  if (pathname === '/api/asset/bgm' && method === 'DELETE') {
    const id = parsedUrl.searchParams.get('id') || '';
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) return sendJson(res, 400, { error: 'Invalid track id' });
    await withManifest((data) => {
      removeByPrefix(AUDIO_DIR, 'bgm-' + id + '.');
      data.bgmCustomList = data.bgmCustomList.filter((x) => x && x.id !== id);
      if (data.state && data.state.bgmChoices && typeof data.state.bgmChoices === 'object') {
        for (const scn of Object.keys(data.state.bgmChoices)) {
          if (data.state.bgmChoices[scn] === 'custom:' + id) {
            delete data.state.bgmChoices[scn];
          }
        }
      }
    });
    return sendJson(res, 200, { ok: true, id });
  }

  if (pathname === '/api/state' && method === 'POST') {
    const raw = await readBody(req, 1024 * 1024);
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch (e) {
      return sendJson(res, 400, { error: 'Invalid JSON' });
    }
    const entries = body && body.patch && typeof body.patch === 'object'
      ? Object.entries(body.patch)
      : (body && body.key ? [[body.key, body.value]] : []);
    for (const [k] of entries) {
      if (!STATE_KEYS.has(k)) return sendJson(res, 400, { error: 'Unknown state key: ' + k });
    }
    await withManifest((data) => {
      for (const [k, v] of entries) {
        if (v === null || v === undefined) delete data.state[k];
        else data.state[k] = v;
      }
    });
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'Not found' });
}

http.createServer((req, res) => {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', 'http://localhost');
  } catch (e) {
    res.writeHead(400); return res.end('Bad request');
  }

  if (parsedUrl.pathname.startsWith('/api/')) {
    handleApi(req, res, parsedUrl).catch((err) => {
      sendJson(res, err && err.status ? err.status : 500, { error: err && err.message ? err.message : 'Server error' });
    });
    return;
  }

  let urlPath;
  try {
    urlPath = decodeURIComponent(parsedUrl.pathname);
  } catch (e) {
    res.writeHead(400); return res.end('Bad request');
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const relPath = urlPath.replace(/^\/+/, '');
  if (relPath.split('/').some((seg) => seg.startsWith('.'))) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  const file = path.resolve(ROOT, relPath);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(buf);
  });
}).listen(PORT, '0.0.0.0', () => console.log('birthday card site listening on port ' + PORT));
