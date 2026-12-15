// 듀얼 포인트 1대1 FPS 서버 — 추가 설치 없이 Node만으로 실행됩니다.
// 실행: node server.js  →  http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const WIN = 5;           // 이 점수를 먼저 따면 경기 승리
const ROUND_SEC = 100;   // 라운드 제한 시간(초)
const MAP_COUNT = 4;     // 하얀 미로·도시·정글·저택
const RAND_MAPS = [1, 2, 3]; // 랜덤일 때 고르는 맵 (하얀 미로는 빼기)
const INDEX = path.join(__dirname, 'public', 'index.html');
const conns = new Set();       // 살아 있는 연결 (웹소켓 + SSE)
const sseConns = new Map();    // SSE 연결: id → 연결
// 친구와 연결이 안 될 때 확인용 페이지: /check
const CHECK_PAGE = '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>서버 연결 확인</title></head>'
  + '<body style="font:18px/1.6 sans-serif;background:#111;color:#eee;padding:24px"><h1 style="font-size:24px">듀얼 포인트 서버 연결 확인</h1><p id="r">연결 중…</p>'
  + '<script>var r=document.getElementById("r"),t0=performance.now(),done=false;'
  + 'var ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws");'
  + 'ws.onopen=function(){ws.send(JSON.stringify({t:"host",name:"check"}));};'
  + 'ws.onmessage=function(e){var m=JSON.parse(e.data);if(m.t==="room"){done=true;r.textContent="연결 성공! 응답 "+Math.round(performance.now()-t0)+"ms · 방 만들기 정상";ws.close();}};'
  + 'var tried=false;function sse(){if(done||tried)return;tried=true;r.textContent="웹소켓이 막혀 있어 다른 방식(SSE)으로 확인 중…";t0=performance.now();'
  + 'var id="chk"+Math.random().toString(36).slice(2,12);var es=new EventSource("/sse?id="+id);'
  + 'es.onopen=function(){fetch("/send?id="+id,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify([{t:"host",name:"check"}])});};'
  + 'es.onmessage=function(e){var m=JSON.parse(e.data);if(m.t==="room"){done=true;r.textContent="연결 성공! (웹소켓 대신 SSE 방식) 응답 "+Math.round(performance.now()-t0)+"ms · 방 만들기 정상";es.close();}};'
  + 'es.onerror=function(){if(!done){r.textContent="서버에 연결할 수 없어요";es.close();}};}'
  + 'ws.onerror=function(){sse();};ws.onclose=function(){if(!done)sse();};'
  + 'setTimeout(function(){if(!done)sse();},5000);</script></body></html>';

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/' || url === '/index.html') {
    fs.readFile(INDEX, (err, buf) => {
      if (err) { res.writeHead(500); return res.end('index.html을 찾을 수 없어요'); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(buf);
    });
  } else if (url === '/health') { res.end('ok'); }
  else if (url === '/sse' && req.method === 'GET') {
    // 웹소켓이 막힌 네트워크용: 서버 → 브라우저는 SSE, 브라우저 → 서버는 POST
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
    if (!/^[a-zA-Z0-9_-]{6,40}$/.test(id) || sseConns.has(id)) { res.writeHead(400); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(': open\n\n');
    const c = new SseConn(res, id); sseConns.set(id, c); conns.add(c);
    req.on('close', () => c.close()); res.on('error', () => c.close());
    player(c);
  }
  else if (url === '/send' && req.method === 'POST') {
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
    const c = sseConns.get(id); let body = '';
    req.on('data', d => { body += d; if (body.length > 65536) req.destroy(); });
    req.on('end', () => {
      res.writeHead(c ? 204 : 410); res.end(); if (!c) return;
      let list; try { list = JSON.parse(body); } catch (e) { return; }
      if (!Array.isArray(list)) list = [list];
      for (const m of list) { try { c.onmessage(JSON.stringify(m)); } catch (e) { console.error(e); } }
    });
  }
  else if (url === '/check') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(CHECK_PAGE);
  }
  else { res.writeHead(404); res.end('not found'); }
});

/* ---------- 아주 작은 웹소켓 구현 ---------- */
class Conn {
  constructor(sock) {
    this.sock = sock; this.buf = Buffer.alloc(0); this.frag = []; this.open = true;
    this.onmessage = () => {}; this.onclose = () => {};
    sock.on('data', d => { this.buf = Buffer.concat([this.buf, d]); this.parse(); });
    sock.on('close', () => this.close());
    sock.on('error', () => this.close());
  }
  parse() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) return this.close();
      const need = off + (masked ? 4 : 0) + len;
      if (this.buf.length < need) return;
      let data = this.buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) {
        const mask = this.buf.subarray(off, off + 4); const out = Buffer.alloc(len);
        for (let i = 0; i < len; i++) out[i] = data[i] ^ mask[i & 3];
        data = out;
      }
      this.buf = this.buf.subarray(need);
      if (op === 8) { this.raw(0x88, Buffer.alloc(0)); return this.close(); }
      if (op === 9) { this.raw(0x8a, data); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 0) {
        this.frag.push(Buffer.from(data));
        if (fin) { const msg = Buffer.concat(this.frag).toString('utf8'); this.frag = []; try { this.onmessage(msg); } catch (e) { console.error(e); } }
      }
    }
  }
  raw(head, payload) {
    if (!this.open) return;
    const len = payload.length; let h;
    if (len < 126) { h = Buffer.from([head, len]); }
    else if (len < 65536) { h = Buffer.alloc(4); h[0] = head; h[1] = 126; h.writeUInt16BE(len, 2); }
    else { h = Buffer.alloc(10); h[0] = head; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); }
    try { this.sock.write(Buffer.concat([h, payload])); } catch (e) { this.close(); }
  }
  send(obj) { this.raw(0x81, Buffer.from(JSON.stringify(obj))); }
  close() { if (!this.open) return; this.open = false; try { this.sock.destroy(); } catch (e) { } this.onclose(); }
}

class SseConn {
  constructor(res, id) { this.res = res; this.id = id; this.open = true; this.onmessage = () => {}; this.onclose = () => {}; }
  send(obj) { if (this.open) this.res.write('data: ' + JSON.stringify(obj) + '\n\n'); }
  raw() { if (this.open) this.res.write(': ping\n\n'); }
  close() { if (!this.open) return; this.open = false; sseConns.delete(this.id); conns.delete(this); try { this.res.end(); } catch (e) { } this.onclose(); }
}

server.on('upgrade', (req, sock) => {
  if (!req.url.startsWith('/ws') || !req.headers['sec-websocket-key']) return sock.destroy();
  const acc = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  sock.setNoDelay(true);
  const c = new Conn(sock); conns.add(c); const oc = c.close.bind(c); c.close = () => { conns.delete(c); oc(); };
  player(c);
});

/* ---------- 방 · 라운드 ---------- */
const rooms = new Map();
let nextId = 1;
const CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() { let c; do { c = ''; for (let i = 0; i < 4; i++) c += CH[Math.random() * CH.length | 0]; } while (rooms.has(c)); return c; }
function other(room, p) { return room.players.find(q => q !== p); }
function both(room, m) { for (const p of room.players) p.c.send(m); }

function startMatch(room) { room.sc = {}; for (const p of room.players) room.sc[p.id] = 0; room.r = 0; nextRound(room, 1200); }
function nextRound(room, ms) {
  clearTimeout(room.timer);
  room.timer = setTimeout(() => {
    if (room.players.length < 2) return;
    room.r++; room.live = true;
    const sides = {}; room.players.forEach((p, i) => sides[p.id] = (i + room.r + 1) % 2);
    const map = room.map >= 0 && room.map < MAP_COUNT ? room.map : RAND_MAPS[Math.random() * RAND_MAPS.length | 0];
    both(room, { t: 'rs', r: room.r, sides, sc: room.sc, dur: ROUND_SEC, map, bs: room.bs });
    room.timer = setTimeout(() => endRound(room, null), (ROUND_SEC + 3) * 1000);
  }, ms);
}
function endRound(room, winner, extra = {}) {
  if (!room.live) return;
  room.live = false; clearTimeout(room.timer);
  if (winner) room.sc[winner]++;
  const mo = !!winner && room.sc[winner] >= WIN;
  both(room, { t: 're', w: winner, sc: { ...room.sc }, mo, ...extra });
  if (mo) room.timer = setTimeout(() => startMatch(room), 6500);
  else nextRound(room, 4000);
}

function cleanLook(l) { const o = {}; for (const k of ['skin', 'shirt', 'pants', 'hat', 'face']) { const n = l && Number.isInteger(l[k]) ? l[k] : 0; o[k] = Math.max(0, Math.min(15, n)); } return o; }
function player(c) {
  const me = { c, id: 'p' + (nextId++), name: '플레이어', room: null, look: cleanLook(null) };
  c.onmessage = txt => {
    let m; try { m = JSON.parse(txt); } catch (e) { return; }
    if (m.t === 'host') {
      if (me.room) return;
      me.name = String(m.name || '플레이어').slice(0, 12); me.look = cleanLook(m.look);
      const code = newCode(); const room = { code, players: [me], sc: {}, r: 0, live: false, timer: null, map: Number.isInteger(m.map) ? m.map : 0, bs: [.25, .03125].includes(m.bs) ? m.bs : 1 };
      rooms.set(code, room); me.room = room;
      c.send({ t: 'room', code, id: me.id });
      return;
    }
    if (m.t === 'join') {
      if (me.room) return;
      me.name = String(m.name || '플레이어').slice(0, 12); me.look = cleanLook(m.look);
      const room = rooms.get(String(m.code || '').toUpperCase());
      if (!room) return c.send({ t: 'err', m: '그 코드의 방이 없어요. 코드를 다시 확인해 주세요.' });
      if (room.players.length >= 2) return c.send({ t: 'err', m: '이미 두 명이 들어간 방이에요.' });
      room.players.push(me); me.room = room;
      c.send({ t: 'room', code: room.code, id: me.id });
      const o = other(room, me);
      o.c.send({ t: 'peer', id: me.id, name: me.name, look: me.look });
      c.send({ t: 'peer', id: o.id, name: o.name, look: o.look });
      startMatch(room);
      return;
    }
    const room = me.room; if (!room) return;
    const o = other(room, me);
    if (m.t === 'd') { if (o) endRound(room, o.id, { kw: m.w, hs: m.hs, victim: me.id }); return; }
    if (['s', 'f', 'h', 'k', 'n'].includes(m.t) && o) o.c.send(m);
  };
  c.onclose = () => {
    const room = me.room; if (!room) return;
    room.players = room.players.filter(p => p !== me);
    clearTimeout(room.timer); room.live = false;
    for (const p of room.players) p.c.send({ t: 'left' });
    if (!room.players.length) rooms.delete(room.code);
    else rooms.delete(room.code); // 남은 사람은 새 방을 만들어야 함
  };
}

// 대기 중에도 연결이 끊기지 않도록 25초마다 신호 보내기
setInterval(() => { for (const c of conns) c.raw(0x89, Buffer.alloc(0)); }, 25000);
server.listen(PORT, () => console.log(`듀얼 포인트 서버 실행 중: http://localhost:${PORT}`));
