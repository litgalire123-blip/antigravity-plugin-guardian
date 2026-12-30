'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');

function getDevToolsPortCandidates(platform = process.platform, env = process.env, homeDir = os.homedir()) {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    return [path.join(appData, 'Antigravity', 'DevToolsActivePort')];
  }
  if (platform === 'darwin') {
    return [path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')];
  }
  const list = [];
  if (env.XDG_CONFIG_HOME) list.push(path.join(env.XDG_CONFIG_HOME, 'Antigravity', 'DevToolsActivePort'));
  list.push(path.join(homeDir, '.config', 'Antigravity', 'DevToolsActivePort'));
  return list;
}

function discoverActivePort(opts = {}) {
  const env = opts.env || process.env;
  const envPort = parseInt(env.AG_CDP_PORT || '', 10);
  if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) return envPort;
  const candidates = Array.isArray(opts.candidates)
    ? opts.candidates
    : getDevToolsPortCandidates(opts.platform, env, opts.homeDir);
  for (const fp of candidates) {
    try {
      const first = fs.readFileSync(fp, 'utf8').split(/\r?\n/)[0].trim();
      const port = parseInt(first, 10);
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
    } catch {}
  }
  return null;
}

function isEligibleTarget(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const url = String(target.url || '').trim();
  const title = String(target.title || '').trim();
  if (!url) return false;
  const low = url.toLowerCase();
  if (/^(?:devtools:\/\/|(?:data|about|chrome(?:-extension)?|edge|blob|plugin|agy-(?:mcp-app|browser-stream|favicon)):)/.test(low)) return false;
  if (/^(?:untitled|launchpad)$/i.test(title) || /\/launchpad(?:\.html)?(?:[?#]|$)/i.test(low)) return false;
  if (low.startsWith('vscode-file://') || low.startsWith('app://')) return true;
  if (low.startsWith('file://')) return /workbench|antigravity/i.test(low) || /\bantigravity\b/i.test(title);
  const m = /^(https?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/[^?#]*)?(?:[?#]|$)/i.exec(url);
  if (!m || /^\/(?:viewer|sandbox|stream|api)(?:\/|$)/i.test(m[3] || '/')) return false;
  return /\bantigravity\b/i.test(title) || (m[1].toLowerCase() === 'https' && !title);
}

function listEligiblePages(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 2500 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve([]); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try { const arr = JSON.parse(body); resolve(Array.isArray(arr) ? arr.filter(isEligibleTarget) : []); }
        catch { resolve([]); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve([]); });
    req.on('error', () => resolve([]));
  });
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  const mask = crypto.randomBytes(4);
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
    mask.copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    mask.copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    mask.copy(header, 10);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
  return Buffer.concat([header, masked]);
}
class MiniCdpClient {
  constructor(socket, initialBuf) {
    this.socket = socket;
    this.buf = initialBuf && initialBuf.length ? initialBuf : Buffer.alloc(0);
    this.frag = null;
    this.nextId = 1;
    this.pending = new Map();
    this.events = new Map();
    this.closed = false;
    socket.on('data', (chunk) => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
      this._drain();
    });
    const finish = () => {
      if (this.closed) return;
      this.closed = true;
      this.buf = Buffer.alloc(0);
      for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error('CDP closed')); }
      this.pending.clear();
      const list = this.events.get('close');
      if (list) for (const fn of list) { try { fn(); } catch {} }
    };
    socket.on('close', finish);
    socket.on('error', finish);
    if (this.buf.length) this._drain();
  }
  _drain() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (this.buf.length < off + len) return;
      const payload = this.buf.subarray(off, off + len);
      this.buf = (off + len === this.buf.length) ? Buffer.alloc(0) : this.buf.subarray(off + len);
      if (op === 0x8) { this.close(); return; }
      if (op === 0x9) { try { this.socket.write(encodeWsFrame(0xA, payload)); } catch {} continue; }
      if (op === 0x1 || op === 0x0) {
        if (op === 0x1) this.frag = [payload];
        else if (this.frag) this.frag.push(payload);
        if (fin && this.frag) {
          const text = (this.frag.length === 1 ? this.frag[0] : Buffer.concat(this.frag)).toString('utf8');
          this.frag = null;
          this._onText(text);
        }
      }
    }
  }
  _onText(text) {
    // Fast pre-filter: skip JSON.parse on irrelevant noisy console/executionContext events
    if (!text.includes('"id"') && !text.includes('"Runtime.bindingCalled"')) return;
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.id && this.pending.has(msg.id)) {
      const { resolve, reject, timer } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
      else resolve(msg.result);
    } else if (msg.method) {
      const list = this.events.get(msg.method);
      if (list) for (const fn of list) { try { fn(msg.params); } catch {} }
    }
  }
  on(event, fn) {
    if (!this.events.has(event)) this.events.set(event, []);
    this.events.get(event).push(fn);
  }
  send(method, params = {}, timeoutMs = 8000) {
    if (this.closed) return Promise.reject(new Error('CDP closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify({ id, method, params }), 'utf8'))); }
      catch (err) { clearTimeout(timer); this.pending.delete(id); reject(err); }
    });
  }
  close() { this.closed = true; try { this.socket.destroy(); } catch {} }
}

function connectCdp(wsUrl, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.connect({ host: u.hostname, port: Number(u.port) || 80 });
    let head = Buffer.alloc(0);
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('WS connect timeout')); }, timeoutMs);
    const fail = (err) => { clearTimeout(timer); socket.destroy(); reject(err); };
    socket.once('error', fail);
    socket.once('connect', () => {
      socket.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    const onHandshake = (chunk) => {
      head = head.length ? Buffer.concat([head, chunk]) : chunk;
      const idx = head.indexOf('\r\n\r\n');
      if (idx === -1) return;
      socket.removeListener('data', onHandshake);
      socket.removeListener('error', fail);
      clearTimeout(timer);
      const status = head.subarray(0, idx).toString('latin1').split('\r\n')[0] || '';
      if (!status.includes(' 101 ')) return fail(new Error(`WS handshake failed: ${status}`));
      resolve(new MiniCdpClient(socket, head.subarray(idx + 4)));
    };
    socket.on('data', onHandshake);
  });
}

module.exports = { getDevToolsPortCandidates, discoverActivePort, isEligibleTarget, listEligiblePages, encodeWsFrame, connectCdp };
