/*
 * TencentSportsIacc.js — 腾讯体育 & 腾讯视频同源 iacc.qq.com 二进制开屏去广告脚本 (v1.6.0)
 * 1. 关闭 0x01f9e9 (129513) splashConfig 冷/热启动开屏总开关并将等待超时归零；
 * 2. 拆解 0x01626c (90732) 内嵌 0x09 0x30 tRPC 帧，清空 GetSplashRealtimePoll 实时开屏单与 GetSplashPreload 预下载排期（覆盖清空本地旧缓存）；
 * 3. 完整兼容腾讯视频 iacc.qq.com 贴片/暂停/青少年弹窗 JCE 指令，双模块同装时任意优先级顺序均零冲突；
 * 4. 原生兼容 Surge / Egern / Loon (Uint8Array) 与 Quantumult X (bodyBytes ArrayBuffer)。
 */
(() => {
  "use strict";
  const DROP = {};

  function utf8(s) {
    const e = encodeURIComponent(s), a = [];
    for (let i = 0; i < e.length; i++) {
      if (e[i] === "%") { a.push(parseInt(e.substr(i + 1, 2), 16)); i += 2; }
      else a.push(e.charCodeAt(i));
    }
    return new Uint8Array(a);
  }
  function text(b, s, e) {
    let r = "";
    for (let i = s; i < e; i++) r += "%" + (b[i] < 16 ? "0" : "") + b[i].toString(16);
    try { return decodeURIComponent(r); } catch (x) { return null; }
  }
  function ascii(b, s, e) {
    let r = "";
    for (let i = s; i < e; i++) { if (b[i] < 32 || b[i] > 126) return null; r += String.fromCharCode(b[i]); }
    return r;
  }
  function concat(parts) {
    let n = 0;
    for (const p of parts) n += p.length;
    const o = new Uint8Array(n);
    let k = 0;
    for (const p of parts) { o.set(p, k); k += p.length; }
    return o;
  }
  function find(h, n, s, e) {
    const f = n[0], m = n.length;
    outer: for (let i = s; i <= e - m; i++) {
      if (h[i] !== f) continue;
      for (let j = 1; j < m; j++) if (h[i + j] !== n[j]) continue outer;
      return i;
    }
    return -1;
  }
  function u32(b, p) { return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3]; }
  function put32(b, p, v) { b[p] = (v >>> 24) & 255; b[p + 1] = (v >>> 16) & 255; b[p + 2] = (v >>> 8) & 255; b[p + 3] = v & 255; }
  function toU8(x) {
    if (!x) return null;
    const tag = Object.prototype.toString.call(x);
    if (tag === "[object Uint8Array]") return x;
    if (tag === "[object ArrayBuffer]") return new Uint8Array(x);
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    return null;
  }
  function toBuf(u) { return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); }

  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CLO = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  function huff(len, n) {
    const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(n);
    for (let i = 0; i < n; i++) count[len[i]]++;
    count[0] = 0;
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    for (let i = 0; i < n; i++) if (len[i]) sym[offs[len[i]]++] = i;
    return { count: count, sym: sym };
  }
  function inflate(src, start) {
    let ip = start, bb = 0, bc = 0, op = 0, out = new Uint8Array(src.length * 4 + 4096);
    function room(n) {
      if (op + n <= out.length) return;
      let l = out.length * 2;
      while (l < op + n) l *= 2;
      const o = new Uint8Array(l);
      o.set(out.subarray(0, op));
      out = o;
    }
    function bits(n) {
      while (bc < n) { if (ip >= src.length) throw new Error("inflate eof"); bb |= src[ip++] << bc; bc += 8; }
      const v = bb & ((1 << n) - 1);
      bb >>>= n; bc -= n;
      return v;
    }
    function dec(h) {
      let code = 0, first = 0, index = 0;
      for (let l = 1; l < 16; l++) {
        code |= bits(1);
        const c = h.count[l];
        if (code - c < first) return h.sym[index + (code - first)];
        index += c; first += c; first <<= 1; code <<= 1;
      }
      throw new Error("inflate code");
    }
    let fl = null, fd = null;
    for (;;) {
      const last = bits(1), type = bits(2);
      if (type === 0) {
        bb = 0; bc = 0;
        const n = src[ip] | (src[ip + 1] << 8);
        ip += 4;
        if (ip + n > src.length) throw new Error("inflate stored");
        room(n); out.set(src.subarray(ip, ip + n), op); op += n; ip += n;
      } else if (type === 1 || type === 2) {
        let hl, hd;
        if (type === 1) {
          if (!fl) {
            const l = new Uint8Array(288);
            for (let i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
            fl = huff(l, 288);
            const d = new Uint8Array(30).fill(5);
            fd = huff(d, 30);
          }
          hl = fl; hd = fd;
        } else {
          const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
          const cl = new Uint8Array(19);
          for (let i = 0; i < nc; i++) cl[CLO[i]] = bits(3);
          const ch = huff(cl, 19), ls = new Uint8Array(nl + nd);
          for (let i = 0; i < nl + nd;) {
            const s = dec(ch);
            if (s < 16) ls[i++] = s;
            else {
              let r, v = 0;
              if (s === 16) { if (!i) throw new Error("inflate rep"); v = ls[i - 1]; r = 3 + bits(2); }
              else if (s === 17) r = 3 + bits(3);
              else r = 11 + bits(7);
              if (i + r > nl + nd) throw new Error("inflate rep");
              while (r--) ls[i++] = v;
            }
          }
          hl = huff(ls.subarray(0, nl), nl); hd = huff(ls.subarray(nl), nd);
        }
        for (;;) {
          let s = dec(hl);
          if (s < 256) { room(1); out[op++] = s; }
          else if (s === 256) break;
          else {
            s -= 257;
            if (s >= 29) throw new Error("inflate len");
            const len = LB[s] + bits(LE[s]), ds = dec(hd);
            if (ds >= 30) throw new Error("inflate dist");
            const dist = DB[ds] + bits(DE[ds]);
            if (dist > op) throw new Error("inflate back");
            room(len);
            for (let i = 0; i < len; i++, op++) out[op] = out[op - dist];
          }
        }
      } else throw new Error("inflate type");
      if (last) break;
    }
    return { data: out.subarray(0, op), end: ip };
  }
  function gunzip(b) {
    if (b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 8) throw new Error("not gzip");
    const f = b[3];
    let p = 10;
    if (f & 4) p += 2 + (b[p] | (b[p + 1] << 8));
    if (f & 8) { while (b[p]) p++; p++; }
    if (f & 16) { while (b[p]) p++; p++; }
    if (f & 2) p += 2;
    const r = inflate(b, p);
    if (r.end + 8 > b.length) throw new Error("gzip trailer");
    const isize = (b[r.end + 4] | (b[r.end + 5] << 8) | (b[r.end + 6] << 16) | (b[r.end + 7] << 24)) >>> 0;
    if (isize !== (r.data.length >>> 0)) throw new Error("gzip size");
    return r.data;
  }
  let CRC = null;
  function crc32(b) {
    if (!CRC) {
      CRC = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
    }
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function gzip(d) {
    const blocks = Math.max(1, Math.ceil(d.length / 65535));
    const o = new Uint8Array(10 + blocks * 5 + d.length + 8);
    o.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
    let p = 10;
    for (let i = 0; i < blocks; i++) {
      const s = i * 65535, n = Math.min(65535, d.length - s);
      o[p++] = i === blocks - 1 ? 1 : 0;
      o[p++] = n & 255; o[p++] = n >> 8; o[p++] = ~n & 255; o[p++] = (~n >> 8) & 255;
      o.set(d.subarray(s, s + n), p); p += n;
    }
    const c = crc32(d), z = d.length >>> 0;
    o[p++] = c & 255; o[p++] = (c >>> 8) & 255; o[p++] = (c >>> 16) & 255; o[p++] = c >>> 24;
    o[p++] = z & 255; o[p++] = (z >>> 8) & 255; o[p++] = (z >>> 16) & 255; o[p++] = z >>> 24;
    return o;
  }

  let VP = 0;
  function rv(b, p, e) {
    let x = 0, m = 1, c;
    do {
      if (p >= e || m > 72057594037927936) return -1;
      c = b[p++];
      x += (c & 127) * m;
      m *= 128;
    } while (c & 128);
    VP = p;
    return x;
  }
  function ev(v) {
    const a = [];
    while (v >= 128) { a.push((v % 128) | 128); v = Math.floor(v / 128); }
    a.push(v);
    return new Uint8Array(a);
  }
  function lenField(f, d) { return concat([ev(f * 8 + 2), ev(d.length), d]); }
  function parse(b, s, e) {
    const out = [];
    let p = s;
    while (p < e) {
      const ts = p, k = rv(b, p, e);
      if (k < 8) return null;
      p = VP;
      const f = Math.floor(k / 8), w = k % 8;
      if (w === 0) {
        const v = rv(b, p, e);
        if (v < 0) return null;
        out.push({ f: f, w: w, s: ts, vs: p, e: VP, v: v });
        p = VP;
      } else if (w === 1 || w === 5) {
        const n = w === 1 ? 8 : 4;
        if (p + n > e) return null;
        out.push({ f: f, w: w, s: ts, vs: p, e: p + n });
        p += n;
      } else if (w === 2) {
        const l = rv(b, p, e);
        if (l < 0) return null;
        p = VP;
        if (p + l > e) return null;
        out.push({ f: f, w: w, s: ts, vs: p, e: p + l });
        p += l;
      } else return null;
    }
    return out;
  }
  function rebuild(b, s, e, fields, edits) {
    const parts = [];
    let last = s, changed = false;
    for (const x of fields) {
      if (!edits.has(x)) continue;
      const r = edits.get(x);
      parts.push(b.subarray(last, x.s));
      if (r !== DROP) parts.push(r);
      last = x.e;
      changed = true;
    }
    if (!changed) return null;
    parts.push(b.subarray(last, e));
    return concat(parts);
  }


  function jHead(b, p) {
    const c = b[p];
    let tag = c >> 4;
    const t = c & 15;
    p++;
    if (tag === 15) tag = b[p++];
    VP = p;
    return [tag, t];
  }
  function jInt(b, p) {
    const h = jHead(b, p);
    p = VP;
    let v;
    if (h[1] === 12) v = 0;
    else if (h[1] === 0) { v = (b[p] << 24) >> 24; p += 1; }
    else if (h[1] === 1) { v = ((b[p] << 24) >> 16) | b[p + 1]; p += 2; }
    else if (h[1] === 2) { v = u32(b, p) | 0; p += 4; }
    else if (h[1] === 3) { v = u32(b, p) * 4294967296 + u32(b, p + 4); p += 8; }
    else throw new Error("jce int");
    VP = p;
    return v;
  }
  function jSkip(b, p, t, e) {
    let q;
    switch (t) {
      case 0: q = p + 1; break;
      case 1: q = p + 2; break;
      case 2: case 4: q = p + 4; break;
      case 3: case 5: q = p + 8; break;
      case 6: q = p + 1 + b[p]; break;
      case 7: q = p + 4 + u32(b, p); break;
      case 8: case 9: {
        const n = jInt(b, p) * (t === 8 ? 2 : 1);
        q = VP;
        if (n < 0) throw new Error("jce count");
        for (let i = 0; i < n; i++) { const h = jHead(b, q); q = jSkip(b, VP, h[1], e); }
        break;
      }
      case 10: {
        q = p;
        for (;;) {
          const h = jHead(b, q);
          q = VP;
          if (h[1] === 11) break;
          q = jSkip(b, q, h[1], e);
        }
        break;
      }
      case 11: case 12: q = p; break;
      case 13: {
        jHead(b, p);
        const n = jInt(b, VP);
        q = VP + n;
        break;
      }
      default: throw new Error("jce type " + t);
    }
    if (q > e) throw new Error("jce overflow");
    return q;
  }
  function jFields(b, s, e) {
    const out = [];
    let p = s;
    while (p < e) {
      const h = jHead(b, p), vs = VP;
      if (h[1] === 11) throw new Error("jce end");
      const q = jSkip(b, vs, h[1], e);
      out.push({ tag: h[0], t: h[1], s: p, vs: vs, e: q });
      p = q;
    }
    if (p !== e) throw new Error("jce tail");
    return out;
  }
  function jHeadEnc(tag, t) { return tag < 15 ? [(tag << 4) | t] : [0xf0 | t, tag]; }
  function jIntEnc(tag, v) {
    if (v === 0) return new Uint8Array(jHeadEnc(tag, 12));
    if (v >= -128 && v <= 127) return new Uint8Array(jHeadEnc(tag, 0).concat([v & 255]));
    if (v >= -32768 && v <= 32767) return new Uint8Array(jHeadEnc(tag, 1).concat([(v >> 8) & 255, v & 255]));
    return new Uint8Array(jHeadEnc(tag, 2).concat([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]));
  }
  function jSimpleList(tag, d) { return concat([new Uint8Array(jHeadEnc(tag, 13).concat([0])), jIntEnc(0, d.length), d]); }
  function jStr(b, x) {
    if (x.t === 6) return ascii(b, x.vs + 1, x.e);
    if (x.t === 7) return ascii(b, x.vs + 4, x.e);
    return null;
  }
  function jRebuild(b, s, e, fields, edits) {
    const parts = [];
    let last = s, changed = false;
    for (const x of fields) {
      if (!edits.has(x)) continue;
      parts.push(b.subarray(last, x.s));
      const r = edits.get(x);
      if (r !== DROP) parts.push(r);
      last = x.e;
      changed = true;
    }
    if (!changed) return null;
    parts.push(b.subarray(last, e));
    return concat(parts);
  }
  function fixTeenConfig(b, s, e) {
    const fs = jFields(b, s, e);
    const code = fs.find(x => x.tag === 9);
    const sc = code ? jStr(b, code) : null;
    if (!sc || !/^[0-9A-F]{32,}$/.test(sc)) return null;
    const edits = new Map();
    for (const x of fs) {
      if (x.tag === 4 && x.t !== 12) edits.set(x, jIntEnc(4, 0));
      if ((x.tag === 6 || x.tag === 10) && x.t === 10) edits.set(x, DROP);
    }
    return jRebuild(b, s, e, fs, edits);
  }
  function fixPlayTips(b, s, e) {
    const fs = jFields(b, s, e), m = fs.find(x => x.tag === 1 && x.t === 8);
    if (!m) return null;
    const n = jInt(b, m.vs);
    let q = VP;
    const keep = [];
    let dropped = 0;
    for (let i = 0; i < n; i++) {
      const st = q;
      const hk = jHead(b, q), kvs = VP, ke = jSkip(b, kvs, hk[1], e);
      const key = jStr(b, { t: hk[1], vs: kvs, e: ke });
      const hv = jHead(b, ke), ve = jSkip(b, VP, hv[1], e);
      if (key === "4_operator_info") dropped++;
      else keep.push(b.subarray(st, ve));
      q = ve;
    }
    if (q !== m.e || !dropped) return null;
    const enc = concat([new Uint8Array(jHeadEnc(1, 8)), jIntEnc(0, keep.length)].concat(keep));
    const edits = new Map();
    edits.set(m, enc);
    return jRebuild(b, s, e, fs, edits);
  }
  function fixRollAds(b, s, e) {
    const fs = jFields(b, s, e), l = fs.find(x => x.tag === 2 && x.t === 9);
    if (!l || jInt(b, l.vs) <= 0 || find(b, utf8("livemsg"), l.vs, l.e) < 0) return null;
    const edits = new Map();
    edits.set(l, concat([new Uint8Array(jHeadEnc(2, 9)), jIntEnc(0, 0)]));
    return jRebuild(b, s, e, fs, edits);
  }
  function fixPauseAd(b, s, e) {
    const fs = jFields(b, s, e), w = fs.find(x => x.tag === 1 && x.t === 10);
    if (!w || b[w.e - 1] !== 0x0b) return null;
    const ws = jFields(b, w.vs, w.e - 1), l = ws.find(x => x.tag === 1 && x.t === 13);
    if (!l) return null;
    jHead(b, l.vs);
    const n = jInt(b, VP), ds = VP;
    if (ds + n !== l.e) return null;
    const inner = jFields(b, ds, l.e), list = inner.find(x => x.tag === 0 && x.t === 9);
    if (!list || jInt(b, list.vs) <= 0 || find(b, utf8("livemsg"), list.vs, list.e) < 0) return null;
    const le = new Map();
    le.set(l, jSimpleList(1, concat([new Uint8Array(jHeadEnc(0, 9)), jIntEnc(0, 0)])));
    const nw = concat([b.subarray(w.s, w.vs), jRebuild(b, w.vs, w.e - 1, ws, le), new Uint8Array([0x0b])]);
    const edits = new Map();
    edits.set(w, nw);
    return jRebuild(b, s, e, fs, edits);
  }
  function fixSplash(b, s, e) {
    if (find(b, utf8("ad_splash"), s, e) < 0 && find(b, utf8("SpaServerData"), s, e) < 0) return null;
    const fs = jFields(b, s, e), edits = new Map();
    for (const x of fs) {
      if ((x.tag === 2 || x.tag === 3 || x.tag === 4) && x.t === 9 && jInt(b, x.vs) > 0) edits.set(x, concat([new Uint8Array(jHeadEnc(x.tag, 9)), jIntEnc(0, 0)]));
    }
    return edits.size ? jRebuild(b, s, e, fs, edits) : null;
  }


  const JCE_TEEN_CONFIG = 89738;
  const JCE_PLAY_TIPS = 126577;
  const JCE_ROLL_ADS = [129278, 130273];
  const JCE_PAUSE_AD = 129196;
  const JCE_SPLASH = 129279;
  const JCE_AD_SDK_CONFIG = 129513;

  function hasAscii(b, s, e, str) {
    return find(b, utf8(str), s, e) >= 0;
  }

  function jStrEnc(tag, d) {
    if (d.length < 256) return concat([new Uint8Array(jHeadEnc(tag, 6).concat([d.length])), d]);
    const h = new Uint8Array(jHeadEnc(tag, 7).concat([0, 0, 0, 0]));
    put32(h, h.length - 4, d.length);
    return concat([h, d]);
  }

  function jUtf8Str(b, x) {
    if (x.t === 6) return text(b, x.vs + 1, x.e);
    if (x.t === 7) return text(b, x.vs + 4, x.e);
    return null;
  }

  function fixAdSdkConfig(b, s, e) {
    const fs = jFields(b, s, e);
    const jf = fs.find(x => x.tag === 1 && (x.t === 6 || x.t === 7));
    if (!jf) return null;
    const js = jUtf8Str(b, jf);
    if (!js) return null;
    let o;
    try { o = JSON.parse(js); } catch (_) { return null; }
    if (!o || typeof o !== "object" || !o.splashConfig) return null;
    const sp = o.splashConfig;
    sp.splashAdClose = true;
    sp.coldLaunchAdTotalTimeoutIntervalMS = 0;
    sp.hotLaunchAdTotalTimeoutIntervalMS = 0;
    sp.splashRealtimePollTimeout = 0;
    sp.hotSplashRealtimePollTimeout = 0;
    sp.splashPreloadTimeout = 0;
    sp.splashCpmMaxRetrytimes = 0;
    sp.splashRealtimePollMaxRetryTimes = 0;
    sp.splashPreloadRetryTimes = 0;
    sp.enableColdLaunchContinueSelectSpa = false;
    sp.enableHotLaunchContinueSelectSpa = false;
    sp.enableHotLaunchSplashAd = false;
    sp.enableParallelSelectLocalCPM = false;
    sp.isLandscapeHotStartSplashOpen = false;
    sp.isRealTimeLocalOptimizing = false;
    sp.isRealtimeBestOrderEnable = false;
    sp.enableNoCacheOnlineSelect = false;
    sp.isSupportOnlineSelectCPD = false;
    sp.isSupportMergeLongTermSplashAd = false;
    sp.mergeLongTermSplashAdMaxSize = 0;
    sp.disableLocalOrderSelection = true;
    sp.isQuicNetworkFrame = false;
    sp.splashQuicStrategy = 0;
    if (o.richMediaConfig && typeof o.richMediaConfig === "object") o.richMediaConfig.splashRichAdTimeoutInterval = 0;
    if (o.pendantAdConfig && typeof o.pendantAdConfig === "object") {
      o.pendantAdConfig.openStatus = false;
      o.pendantAdConfig.showTimesPerDay = 0;
      o.pendantAdConfig.openPage = [];
    }
    if (o.feedAdConfig && typeof o.feedAdConfig === "object") o.feedAdConfig.enableFilterCachedFeedsAd = true;
    if (o.insideVideoAdConfig && typeof o.insideVideoAdConfig === "object") {
      o.insideVideoAdConfig.enableVideoCache = false;
      o.insideVideoAdConfig.maxVideoCacheCount = 0;
      o.insideVideoAdConfig.maxRewardAdCacheCount = 0;
    }
    if (o.wvpConfig && typeof o.wvpConfig === "object") o.wvpConfig.enableLandingPagePreload = false;
    const edits = new Map();
    edits.set(jf, jStrEnc(1, utf8(JSON.stringify(o))));
    return jRebuild(b, s, e, fs, edits);
  }

  // Clean 0x09 0x30 tRPC GetSplashPreload & GetSplashRealtimePoll frames (works on both iacc.qq.com inner tRPC and i.video.qq.com raw tRPC)
  function cleanSplashTrpc(u8) {
    if (!u8 || u8.length < 60 || u8[0] !== 0x09 || u8[1] !== 0x30) return null;
    const total = u32(u8, 4);
    const he = 16 + ((u8[8] << 8) | u8[9]);
    if (total !== u8.length || he >= total) return null;

    const isPreload =
      hasAscii(u8, 16, he, "GetSplashPreload") ||
      (u8.length > 300 && hasAscii(u8, he, Math.min(total, he + 6000), "ad_report_params") && (hasAscii(u8, he, total, "0-1440") || hasAscii(u8, he, total, "#aid:")));

    const isRealtime = !isPreload && (
      hasAscii(u8, 16, he, "GetSplashRealtimePoll") ||
      (hasAscii(u8, he, Math.min(total, he + 1200), "lv_material_group=") && (hasAscii(u8, he, total, "AdOpenAppAction") || hasAscii(u8, he, total, "pgdt.gtimg.cn") || hasAscii(u8, he, total, "adsmind.")))
    );

    if (!isPreload && !isRealtime) return null;

    const top = parse(u8, he, total);
    if (!top) return null;
    const f2 = top.find(x => x.f === 2 && x.w === 2);
    if (!f2) return null;
    const l2 = parse(u8, f2.vs, f2.e);
    if (!l2) {
      const edits = new Map();
      edits.set(f2, lenField(2, new Uint8Array(0)));
      const body = rebuild(u8, he, total, top, edits);
      if (!body) return null;
      const out = concat([u8.subarray(0, he), body]);
      put32(out, 4, out.length);
      return out;
    }

    if (isPreload) {
      // Strip sub-field 6 (all daily preload schedules & orders) so App overwrites local splash cache with empty list
      if (!l2.some(x => x.f === 6 && x.e > x.vs)) return null;
      const kept = l2.filter(x => x.f !== 6).map(x => u8.subarray(x.s, x.e));
      const edits = new Map();
      edits.set(f2, lenField(2, concat(kept)));
      const body = rebuild(u8, he, total, top, edits);
      if (!body) return null;
      const out = concat([u8.subarray(0, he), body]);
      put32(out, 4, out.length);
      return out;
    }

    // isRealtime: strip sub-fields 5, 6, 7 (realtime primary & backup ad orders), preserving trace/cookie metadata 1, 2, 4
    if (!l2.some(x => (x.f === 5 || x.f === 6 || x.f === 7) && x.e > x.vs)) return null;
    const kept = l2.filter(x => x.f !== 5 && x.f !== 6 && x.f !== 7).map(x => u8.subarray(x.s, x.e));
    const edits = new Map();
    edits.set(f2, lenField(2, concat(kept)));
    const body = rebuild(u8, he, total, top, edits);
    if (!body) return null;
    const out = concat([u8.subarray(0, he), body]);
    put32(out, 4, out.length);
    return out;
  }

  function onIacc(raw) {
    const b = raw, n = b.length;
    if (n < 100 || b[0] !== 0x13 || u32(b, 1) !== n || b[n - 1] !== 0x03) return null;
    const gz = find(b, new Uint8Array([0x1f, 0x8b, 0x08]), 60, Math.min(n, 140));
    if (gz < 4) return null;

    const cmd = (b[8] << 16) | (b[9] << 8) | b[10];
    const jceFix =
      cmd === JCE_TEEN_CONFIG ? fixTeenConfig :
      cmd === JCE_PLAY_TIPS ? fixPlayTips :
      JCE_ROLL_ADS.indexOf(cmd) >= 0 ? fixRollAds :
      cmd === JCE_PAUSE_AD ? fixPauseAd :
      cmd === JCE_AD_SDK_CONFIG ? fixAdSdkConfig :
      cmd === JCE_SPLASH ? fixSplash : null;

    const inner = gunzip(b.subarray(gz, n - 1));
    const m = inner.length;
    if (u32(b, gz - 4) !== m || m < 18) return null;

    // Branch 1: New QAdSDK (220269+) 0x09 0x30 tRPC tunnelled inside iacc.qq.com 0x13...0x03 envelope (e.g. cmd 0x01626c = 90732)
    if (inner[0] === 0x09 && inner[1] === 0x30) {
      const ni = cleanSplashTrpc(inner);
      if (!ni) return null;
      const head = b.slice(0, gz);
      put32(head, gz - 4, ni.length);
      const out = concat([head, gzip(ni), new Uint8Array([0x03])]);
      put32(out, 1, out.length);
      return out;
    }

    // Branch 2: Classic 0x26...0x28 JCE envelope (splashConfig 129513, pause ad 129196, roll ads 129278/130273, teen 89738, splash 129279)
    if (!jceFix || inner[0] !== 0x26 || u32(inner, 1) !== m || inner[m - 1] !== 0x28) return null;
    const top = jFields(inner, 16, m - 1);
    const body = top.find(x => x.tag === 1 && x.t === 13);
    if (!body) return null;
    jHead(inner, body.vs);
    const bl = jInt(inner, VP), bs = VP;
    if (bs + bl !== body.e) return null;
    const nb = jceFix(inner, bs, bs + bl);
    if (!nb) return null;
    const ni = concat([inner.subarray(0, body.s), jSimpleList(1, nb), inner.subarray(body.e, m)]);
    put32(ni, 1, ni.length);
    const head = b.slice(0, gz);
    put32(head, gz - 4, ni.length);
    const out = concat([head, gzip(ni), new Uint8Array([0x03])]);
    put32(out, 1, out.length);
    return out;
  }

  function toU8(x) {
    if (!x) return null;
    const tag = Object.prototype.toString.call(x);
    if (x instanceof Uint8Array || tag === "[object Uint8Array]") return x;
    if (x instanceof ArrayBuffer || tag === "[object ArrayBuffer]") return new Uint8Array(x);
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    return null;
  }
  function toBuf(u8) {
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  }

  try {
    if (typeof $response === "undefined" || !$response) return $done({});
    const rawResp = $response.bodyBytes !== undefined ? $response.bodyBytes : $response.body;
    const b = toU8(rawResp);
    if (!b || b.length < 100) return $done({});
    const r = onIacc(b);
    if (!r) return $done({});
    const isQX = typeof $loon === "undefined" && (typeof $task !== "undefined" || (typeof $prefs !== "undefined" && typeof $persistentStore === "undefined"));
    return $done(isQX ? { bodyBytes: toBuf(r) } : { body: r });
  } catch (e) {
    console.log("TencentSportsIacc error: " + e);
    return $done({});
  }
})();
