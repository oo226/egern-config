/**
 * oo226 · 双 WG 自动回环 / Surge iOS 6.1+
 * Profile layout inspired by iLuxb/Remote-Loopback (local-loopback.md).
 * Manual panel taps only. No network requests, logging, clipboard or shared store.
 * The two local private keys remain in the selected profile, including after Stop.
 */

// MIT License
//
// Copyright (c) 2026 isSuperman
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
(function () {
'use strict';

const START = 'OO226-WG-Start-v2', STOP = 'OO226-WG-Stop-v2';
const A = 'WireGuard oo226-auto-a', B = 'WireGuard oo226-auto-b';
const marker = '# oo226 WG auto v1';
const proxy = [
  marker + ' proxies',
  'WG-Auto-A = wireguard, section-name=oo226-auto-a',
  'WG-Auto-B = wireguard, section-name=oo226-auto-b'
].join('\n');
const rules = [
  marker + ' rules',
  'AND,((SRC-IP,10.7.0.2/32),(IP-CIDR,10.7.0.1/32,no-resolve)),DIRECT',
  'IP-CIDR,10.7.0.1/32,WG-Auto-A,no-resolve'
].join('\n');
const blocked = 'E17 配置已变化或有同名内容，已停止。请检查当前配置。';
const retry = 'E99 操作未确认。请保留配置并重试同一按钮。';
class Notice extends Error {}
function check(ok, msg = blocked) { if (!ok) throw new Notice(msg); }
const clean = s => s.replace(/\r\n/g, '\n').replace(/\n+$/, '');
const newline = s => s.includes('\r\n') ? '\r\n' : '\n';
const encode = a => btoa(String.fromCharCode.apply(null, a));

function generate() {
  const why = '无法使用安全随机数或 WebView。未写入密钥。';
  check(typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function' &&
        typeof btoa === 'function' && typeof atob === 'function', why);
  const k = crypto.getRandomValues(new Uint8Array(32));
  check(k.some(x => x !== 0), why);
  k[0] &= 248;
  k[31] = (k[31] & 127) | 64;
  return { secret: encode(k), pub: encode(wgPublicKey(k)) };
}

function tunnel(name, secret, peer, live) {
  const a = name === A;
  const lines = [marker + (a ? ' client' : ' server'), 'private-key = ' + secret,
    'self-ip = ' + (a ? '10.7.0.2' : '10.7.0.1')];
  if (!a && live) lines.push('listen-port = 51920', 'allow-peer-access = true',
                              'peer-passthrough-ports = 49152-65535');
  lines.push('mtu = 1280');
  const endpoint = a ? ', endpoint = 127.0.0.1:51920' : live ? '' : ', endpoint = 127.0.0.1:9';
  lines.push('peer = (public-key = ' + peer + ', allowed-ips = ' +
             (a ? '10.7.0.1/32' : '10.7.0.2/32') + endpoint + ')');
  return lines.join('\n');
}

// Never overwrite an unrecognized section, even if its name matches.
function inspect(name, text) {
  if (text == null) return null;
  const body = clean(text);
  const keys = body.match(/[A-Za-z0-9+/]{43}=/g);
  check(keys && keys.length === 2);
  const [secret, peer] = keys;
  const live = name === B && body.includes('\nlisten-port = ');
  check(body === tunnel(name, secret, peer, live));
  const bytes = Uint8Array.from(atob(secret), c => c.charCodeAt(0));
  check(bytes.length === 32 && encode(bytes) === secret);
  return { secret, peer, live, pub: encode(wgPublicKey(bytes)) };
}

function verifyPair(a, b) {
  check(a && b && a.pub !== b.pub && a.peer === b.pub && b.peer === a.pub,
        '两端密钥不匹配。未覆盖，请从干净副本启用。');
}

function api(path, body, msg = '无法读取配置，请检查 Surge 版本及本地配置。') {
  return new Promise((resolve, reject) => {
    $httpAPI(body ? 'POST' : 'GET', path, body || null, r => {
      r = decodeResult(r);
      if (r && !r.error && !no(r.success) && r.data && !r.sections && !r.profile && !('content' in Object(r))) {
        const payload = decodeResult(r.data);
        if (payload && typeof payload === 'object') r = payload;
      }
      if (!r || r.error || no(r.success) || typeof r !== 'object') reject(new Notice(msg));
      else resolve(r);
    });
  });
}
// The list may be less detailed than the individual section. Neither a
// missing filename nor a read-only General establishes that a target is locked.
const targets = ['Proxy', 'Rule', A, B];
const sectionName = n => n === A ? 'WG-A' : n === B ? 'WG-B' : n;
const changed = 'E09 当前配置或文件已变，已中止。请确认当前配置后重试。';
const label = n => '[' + sectionName(n) + ']';
const str = x => typeof x === 'string' ? x.trim() : '';
const revision = r => str(r.revision) || (Number.isSafeInteger(r.revision) ? String(r.revision) : '');
const yes = x => /^(true|1)$/i.test(String(x));
const no = x => /^(false|0)$/i.test(String(x));
function access(row, name) {
  check(!no(row.editable) && !yes(row.readOnly) && !yes(row.readonly),
    'E02 ' + label(name) + ' 只读。请让该段保存在本地，不随托管配置同步。');
  check(!/^https?:\/\//i.test(str(row.file)), 'E03 ' + label(name) + ' 来自远程文件，请使用本地段。');
}
function fileCheck(ctx, name, value) {
  const file = str(value);
  if (!file) return;
  check(!ctx.file || ctx.file === file,
    'E04 ' + label(name) + ' 文件不一致。请将代理和规则放在同一本地配置。');
  ctx.file = file;
}
// A section index is useful for conflicts and identity, not for deciding
// whether a section exists. GET each named section including both WG peers.
const currentPath = '/v1/profiles/current?sensitive=0';
const heading = value => str(value).replace(/^\[(.+)\]$/, '$1').trim();
const same = (a,b) => a.toLowerCase() === b.toLowerCase();
const proxyShell = '# 本地双 WG 的代理段，停用后可留空。';
function decodeResult(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch (_) { return null; }
}
async function snapshot(ctx) {
  if (ctx.snapshot) return ctx.snapshot;
  const p = await api(currentPath, null, 'E06 无法核实当前配置，已中止。');
  const original = p.originalProfile || p.profile;
  check(typeof original === 'string' && /^\s*\[[^\]\r\n]+\]/m.test(original),
        'E06 无法核实配置分段，未覆盖。');
  check(!/^\s*#!MANAGED-CONFIG\b/im.test(original), 'E02 当前为托管配置，需使用本地可编辑配置。');
  // Use only headings for existence checks. Never feed masked text to POST.
  const names = new Set(), all = new Set(), stable = [];
  for (const part of original.split(/^[ \t]*(?=\[[^\]\r\n]+\])/m)) {
    const match = part.match(/^\[([^\]\r\n]+)\]/);
    const name = match && targets.find(n => same(n, match[1].trim()));
    if (!name) { stable.push(part); continue; }
    check(!names.has(name), 'E05 ' + label(name) + ' 重复，已中止。');
    check(!/^[ \t]*#!include\b/im.test(part), 'E03 ' + label(name) + ' 关联外部文件，请使用本地段。');
    names.add(name);
    all.add(name);
  }
  if (typeof p.profile === 'string') {
    for (const line of p.profile.split(/\r?\n/)) {
      const match = line.trim().match(/^\[([^\]]+)\]/);
      const name = match && targets.find(n => same(n, match[1].trim()));
      if (name) all.add(name);
    }
  }
  const handle = str(p.path) || str(p.name) || str(p.profileName);
  ctx.snapshot = {names, all, handle, stable:stable.map(clean).join('\n'), view:p.profile || original};
  return ctx.snapshot;
}
async function index(previous) {
  const data = await api('/v1/profiles/sections', null, 'E01 无法读取配置索引，请检查 Surge 版本。');
  const raw = data.sections || data;
  const list = Array.isArray(raw) ? raw : Object.keys(raw).map(key => {
    const r = raw[key];
    return r && typeof r === 'object' ? {name:key, ...r} : {name:key};
  });
  const rows = list.map(r => typeof r === 'string' ? {name:r} : r)
    .filter(Boolean).map(r => ({...r, name:heading(r.name || r.section || r.sectionName || r.title)}));
  const ctx = {sections:new Map(), id:str(data.path), path:str(data.path), file:''};
  for (const name of targets) {
    const hits = rows.filter(r => same(r.name, name));
    check(hits.length < 2, 'E05 ' + label(name) + ' 重复，未覆盖。');
    if (!hits.length) continue;
    const r = hits[0];
    if (name === A || name === B) {
      check(r.name.slice(10) === name.slice(10), 'E05 ' + label(name) + ' 存在近似名称，未覆盖。');
    }
    access(r, name);
    fileCheck(ctx, name, r.file);
    ctx.sections.set(name, r);
  }
  if (!ctx.id) {
    // Keep the same anchor across reloads even when the list is incomplete.
    const file = str((ctx.sections.get('Rule') || {}).file) || str((ctx.sections.get('Proxy') || {}).file);
    if (file && (!previous || previous.id.startsWith('file:'))) ctx.id = 'file:' + file;
    else {
      const s = await snapshot(ctx);
      check(s.handle || /^\s*\[[^\]]+\]/m.test(s.stable), 'E06 缺少可核实的配置标识。');
      ctx.id = s.handle ? 'profile:' + s.handle : 'sections:' + s.stable;
    }
  }
  if (previous) {
    check(ctx.id === previous.id, changed);
    check(!ctx.file || !previous.file || previous.file === ctx.file, changed);
    if (!ctx.file) ctx.file = previous.file;
  }
  return ctx;
}
async function read(ctx, name) {
  const row = ctx.sections.get(name) || {};
  const tag = label(name);
  const r = await api('/v1/profiles/section?name=' + encodeURIComponent(name), null,
    'E07 无法读取 ' + tag + '，请检查关联配置。');
  const returned = heading(r.name || r.sectionName);
  check(!returned || same(returned, name), 'E11 ' + tag + ' 返回分段不匹配，已中止。');
  access(r, name);
  fileCheck(ctx, name, r.file);
  if (no(r.exists)) {
    check(name !== 'Rule', 'E16 未找到 [Rule]，请切换到带分流规则的本地配置。');
    const s = await snapshot(ctx);
    check(!s.all.has(name) && (!row.name || no(row.exists)) &&
          (r.content == null || (typeof r.content === 'string' && !r.content.trim())),
          'E15 ' + tag + ' 的存在状态不一致，未覆盖。');
    return null;
  }
  check(!no(row.exists) && typeof r.content === 'string', 'E07 ' + tag + ' 内容不可读。');
  check(revision(r), 'E10 ' + tag + ' 缺少版本号，已阻止覆盖。');
  check(!/^[ \t]*#!include\b/im.test(r.content), 'E03 ' + tag + ' 含外部引用，请使用本地段。');
  check(!/^[ \t]*\[.+\]\s*$/m.test(r.content), 'E11 ' + tag + ' 含其他分段，已中止。');
  check(!/<masked>|\bmasked,\s*1234\b/i.test(r.content), 'E12 ' + tag + ' 内容已脱敏，已阻止覆盖。');
  if (!yes(row.editable) && !yes(r.editable)) {
    // Some clients only return content + revision. Require a local inline
    // section in that case. Explicit read-only flags always win above.
    const s = await snapshot(ctx);
    check(row.editable == null && r.editable == null && s.names.has(name) && !!(ctx.file || ctx.path),
          'E08 无法确认 ' + tag + ' 是否可写，已中止。');
  }
  ctx.sections.set(name, {...row, name, file:r.file || row.file});
  return {content:r.content, revision:r.revision};
}

// Keep the original bytes of every user line. Only remove our own intact block.
function managed(name, s, block) {
  const nl = newline(s);
  const own = block.replace(/\n/g, nl);
  let rest = s, found = false;
  const i = s.indexOf(own);
  if (i >= 0) {
    const end = i + own.length;
    check((!i || s[i - 1] === '\n') && (end === s.length || s.startsWith(nl, end)));
    if (name === 'Rule') {
      check(i === 0 && s.startsWith(nl, end));
      rest = s.slice(end + nl.length);
    } else {
      check(i >= nl.length && s.slice(i - nl.length, i) === nl);
      rest = s.slice(0, i - nl.length) + s.slice(end);
    }
    found = true;
  }
  check(!/oo226 WG auto|WG-Auto-[AB]\b|oo226-auto-[ab]\b/i.test(rest));
  const on = found ? s : name === 'Rule' ? own + nl + s : s + nl + own;
  return { on, off: rest, found };
}

function activeLines(s) {
  return s.split(/\r?\n/).map(l => l.trim())
    .filter(l => l && !/^(?:#(?!\!REQUIREMENT)|;|\/\/)/i.test(l)).join('\n');
}
async function compatible(ruleText, initial) {
  const mods = await api('/v1/modules');
  const names = (mods.enabled || []).concat((mods.modules || []).filter(m => m.enabled)
    .map(m => m.header && m.header.name || m.name));
  const why = '请先停用旧回环、手动双 WG 或 BOBO 版。不要同时启用。';
  const conflicts = names.some(name => {
    const n = String(name).normalize('NFKC');
    if (/^WG-Loopback-Auto(?:\.sgmodule)?$/i.test(n)) return false;
    return /本机回环 · 双 WireGuard|IP Rewrite 回环|(?:remote|wireguard|wg)[- ]*loopback/i.test(n);
  });
  check(!conflicts, why);
  // Only use the sanitized view for conflict checks. Never write this view back.
  const { view } = await snapshot(initial);
  const raw = activeLines(view);
  check(!/^\s*WG-Auto-[AB]\s*=\s*(?!\s*wireguard\b)\S/im.test(raw));
  check(!/\binclude-all-proxies\s*=\s*(?:1|true)\b/i.test(raw),
        '策略组包含全部代理，为避免混入回环节点，未启用。');
  check(!/^\s*ipv6-vif\s*=\s*(?:auto|always)\b/im.test(raw),
        '当前已开启 IPv6 VIF。为保留原设置，未启用。请在测试副本中关闭后再试。');
  check(!/\b10\.7\.0\.1\b/.test(activeLines(ruleText)), why);
  for (const part of raw.split(/^\[/m)) {
    const title = part.split(']')[0].trim().toLowerCase();
    if (title === A.toLowerCase() || title === B.toLowerCase()) continue;
    if (title.startsWith('wireguard ')) {
      check(!/\b(?:self-ip\s*=\s*10\.7\.0\.[12]|listen-port\s*=\s*51920)\b/i.test(part), why);
    }
    if (title === 'ip rewrite') check(!/\b10\.7\.0\.1\b/.test(part), why);
    if (title === 'rule') check(!part.split('\n').some(l =>
      /\b10\.7\.0\.1\b/.test(l) && !rules.split('\n').includes(l.trim()) &&
      !/,\s*WG-Auto-A\s*,/i.test(l)), why);
  }
}

async function run(start) {
  const ver = String($environment['surge-version'] || '').match(/^(\d+)\.(\d+)/);
  check($environment.system === 'iOS' && ver && (+ver[1] > 6 || (+ver[1] === 6 && +ver[2] >= 1)),
        '需要 Surge iOS 6.1 或更高版本。');
  const initial = await index();

  const before = new Map();
  for (const name of targets) {
    const item = await read(initial, name);
    before.set(name, item ? item.content : null);
  }
  const a = inspect(A, before.get(A)), b = inspect(B, before.get(B));
  // A profile may have subscription groups but no local proxies. Create a
  // section only on Start after matching an explicit exists=false against both
  // profile views. Leave an inert comment on Stop if we supplied the section.
  const baseProxy = before.get('Proxy') || proxyShell;
  const proxies = managed('Proxy', baseProxy, proxy);
  const routing = managed('Rule', before.get('Rule'), rules);
  if (a && b) verifyPair(a, b);
  if (start) await compatible(routing.off, initial);

  // Each POST validates and reloads the profile. Re-check the file and section
  // immediately before each write and compare the actual saved text afterwards.
  const saved = new Map(before);
  async function write(name, value) {
    if (saved.get(name) === value) return;
    const rows = await index(initial);
    const old = await read(rows, name);
    check((old ? old.content : null) === saved.get(name));
    const req = { name: old ? rows.sections.get(name).name : name, content: value };
    if (old) req.revision = old.revision;
    await api('/v1/profiles/section', req, 'E13 ' + label(name) + ' 未写入。请确认可编辑、配置校验通过后重试。');
    const after = await index(initial);
    const now = await read(after, name);
    check(now && clean(now.content) === clean(value), 'E14 ' + label(name) + ' 写入后未核实，请重试。');
    saved.set(name, now.content);
  }
  if (!start) {
    // Stop the listener before detaching the route. Keep the two keys for reuse.
    if (b && b.live) await write(B, tunnel(B, b.secret, b.peer, false));
    await write('Rule', routing.off);
    if (proxies.found) await write('Proxy', proxies.off);
    return '已停用监听和自动规则、策略。已生成的密钥保留在配置中。可关闭模块。';
  }
  if (!a || !b) {
    // A lone client can remain after a reload or an interrupted first install.
    check(!b && !proxies.found && !routing.found);
    const x = generate(), y = generate();
    const left = tunnel(A, x.secret, y.pub, false);
    const right = tunnel(B, y.secret, x.pub, false);
    verifyPair(inspect(A, left), inspect(B, right));
    await write(A, left);
    await write(B, right);
  }
  const client = inspect(A, saved.get(A)), server = inspect(B, saved.get(B));
  verifyPair(client, server);
  if (server.live && proxies.found && routing.found) {
    return '配置已就绪，密钥未变。请实测 WG-Auto-A、续签和 JIT。';
  }
  // Verify all four sections after intervening profile reloads. Do not
  // activate a tunnel if the peer, rule or policy has changed meanwhile.
  async function confirm() {
    const rows = await index(initial);
    for (const name of saved.keys()) {
      const item = await read(rows, name);
      check(item && item.content === saved.get(name));
    }
  }
  const beforePassive = saved.get(B);
  // Arm the listener last. On failure undo only our own confirmed insertions.
  try {
    await write('Proxy', proxies.on);
    await write('Rule', routing.on);
    await confirm();
    if (!server.live) await write(B, tunnel(B, server.secret, server.peer, true));
  } catch (e) {
    if (!server.live) {
      try {
        // A reload can interrupt the response to a successful commit. If
        // B might be listening, keep the matching policies until rechecked.
        const rows = await index(initial);
        const state = await read(rows, B);
        check(state && state.content === beforePassive);
        await write('Rule', before.get('Rule'));
        if (saved.get('Proxy') != null) await write('Proxy', baseProxy);
      } catch (_) { /* a live user edit or reload wins */ }
    }
    throw e instanceof Notice ? e : new Notice(retry);
  }
  return '配置已写入。重连 Surge，在 Wi-Fi 下测速 WG-Auto-A，再试续签和 JIT。';
}

function finish(content, failed) {
  $done({ title: '双 WG v3 · ' + (start ? '启用 / 检查' : '停用') + (failed ? ' · 需检查' : ''),
          content: content, style: 'info' });
}
const tapped = typeof $trigger !== 'undefined' && $trigger === 'button' &&
               typeof $input !== 'undefined' && $input && $input.purpose === 'panel';
const start = tapped && $input.panelName === START;
if (!tapped || (!start && $input.panelName !== STOP)) {
  $done({});
  return;
}
run(start).then(msg => finish(msg, false),
  e => finish(e instanceof Notice ? e.message : retry, true));

// Public domain TweetNaCl.js 1.0.3, dchest/tweetnacl-js
// https://github.com/dchest/tweetnacl-js/blob/e6141a20553498697e9e7d92fbc4517994caff52/nacl.js
// Only the public-key derivation dependencies are included. No runtime downloads.
function wgPublicKey(secret) {
var gf = function(init) {
  var i, r = new Float64Array(16);
  if (init) for (i = 0; i < init.length; i++) r[i] = init[i];
  return r;
};
var _9 = new Uint8Array(32); _9[0] = 9;
var _121665 = gf([0xdb41, 1]);

function set25519(r, a) {
  var i;
  for (i = 0; i < 16; i++) r[i] = a[i]|0;
}

function car25519(o) {
  var c;
  var i;
  for (i = 0; i < 16; i++) {
      o[i] += 65536;
      c = Math.floor(o[i] / 65536);
      o[(i+1)*(i<15?1:0)] += c - 1 + 37 * (c-1) * (i===15?1:0);
      o[i] -= (c * 65536);
  }
}

function sel25519(p, q, b) {
  var t, c = ~(b-1);
  for (var i = 0; i < 16; i++) {
    t = c & (p[i] ^ q[i]);
    p[i] ^= t;
    q[i] ^= t;
  }
}

function pack25519(o, n) {
  var i, j, b;
  var m = gf(), t = gf();
  for (i = 0; i < 16; i++) t[i] = n[i];
  car25519(t);
  car25519(t);
  car25519(t);
  for (j = 0; j < 2; j++) {
    m[0] = t[0] - 0xffed;
    for (i = 1; i < 15; i++) {
      m[i] = t[i] - 0xffff - ((m[i-1]>>16) & 1);
      m[i-1] &= 0xffff;
    }
    m[15] = t[15] - 0x7fff - ((m[14]>>16) & 1);
    b = (m[15]>>16) & 1;
    m[14] &= 0xffff;
    sel25519(t, m, 1-b);
  }
  for (i = 0; i < 16; i++) {
    o[2*i] = t[i] & 0xff;
    o[2*i+1] = t[i]>>8;
  }
}

function unpack25519(o, n) {
  var i;
  for (i = 0; i < 16; i++) o[i] = n[2*i] + (n[2*i+1] << 8);
  o[15] &= 0x7fff;
}

function A(o, a, b) {
  var i;
  for (i = 0; i < 16; i++) o[i] = (a[i] + b[i])|0;
}

function Z(o, a, b) {
  var i;
  for (i = 0; i < 16; i++) o[i] = (a[i] - b[i])|0;
}

function M(o, a, b) {
  var i, j, t = new Float64Array(31);
  for (i = 0; i < 31; i++) t[i] = 0;
  for (i = 0; i < 16; i++) {
    for (j = 0; j < 16; j++) {
      t[i+j] += a[i] * b[j];
    }
  }
  for (i = 0; i < 15; i++) {
    t[i] += 38 * t[i+16];
  }
  for (i = 0; i < 16; i++) o[i] = t[i];
  car25519(o);
  car25519(o);
}

function S(o, a) {
  M(o, a, a);
}

function inv25519(o, i) {
  var c = gf();
  var a;
  for (a = 0; a < 16; a++) c[a] = i[a];
  for (a = 253; a >= 0; a--) {
    S(c, c);
    if(a !== 2 && a !== 4) M(c, c, i);
  }
  for (a = 0; a < 16; a++) o[a] = c[a];
}

function crypto_scalarmult(q, n, p) {
  var z = new Uint8Array(32);
  var x = new Float64Array(80), r, i;
  var a = gf(), b = gf(), c = gf(),
      d = gf(), e = gf(), f = gf();
  for (i = 0; i < 31; i++) z[i] = n[i];
  z[31]=(n[31]&127)|64;
  z[0]&=248;
  unpack25519(x,p);
  for (i = 0; i < 16; i++) {
    b[i]=x[i];
    d[i]=a[i]=c[i]=0;
  }
  a[0]=d[0]=1;
  for (i=254; i>=0; --i) {
    r=(z[i>>>3]>>>(i&7))&1;
    sel25519(a,b,r);
    sel25519(c,d,r);
    A(e,a,c);
    Z(a,a,c);
    A(c,b,d);
    Z(b,b,d);
    S(d,e);
    S(f,a);
    M(a,c,a);
    M(c,b,e);
    A(e,a,c);
    Z(a,a,c);
    S(b,a);
    Z(c,d,f);
    M(a,c,_121665);
    A(a,a,d);
    M(c,c,a);
    M(a,d,f);
    M(d,b,x);
    S(b,e);
    sel25519(a,b,r);
    sel25519(c,d,r);
  }
  for (i = 0; i < 16; i++) {
    x[i+16]=a[i];
    x[i+32]=c[i];
    x[i+48]=b[i];
    x[i+64]=d[i];
  }
  var x32 = x.subarray(32);
  var x16 = x.subarray(16);
  inv25519(x32,x32);
  M(x16,x16,x32);
  pack25519(q,x16);
  return 0;
}

function crypto_scalarmult_base(q, n) {
  return crypto_scalarmult(q, n, _9);
}

  const pub = new Uint8Array(32);
  crypto_scalarmult_base(pub, secret);
  return pub;
}
})();
