/*
 * 친구 대전용 통신. 서버를 따로 두지 않고 공개 MQTT 중계 서버로 메시지를 주고받습니다.
 * - 중계 서버 두 곳에 동시에 연결해 한쪽이 끊겨도 이어집니다(중복 메시지는 버립니다).
 * - 방 번호에서 만든 키로 암호화해, 중계 서버에는 내용이 보이지 않습니다.
 */
(function () {
  'use strict';
  const BROKERS = window.BR_BROKERS || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const enc = new TextEncoder(), dec = new TextDecoder();

  // ---------- 아주 작은 MQTT 3.1.1 클라이언트 (QoS 0) ----------
  function packet(type, body) {
    const len = [];
    let n = body.length;
    do { let d = n % 128; n = (n / 128) | 0; if (n) d |= 128; len.push(d); } while (n);
    const out = new Uint8Array(1 + len.length + body.length);
    out[0] = type; out.set(len, 1); out.set(body, 1 + len.length);
    return out;
  }
  const str = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };

  class Mqtt {
    constructor(url, topic, onData, onChange) {
      Object.assign(this, { url, topic, onData, onChange, up: false, closed: false, wait: 1000 });
      this.open();
    }
    open() {
      if (this.closed) return;
      clearTimeout(this.retry);
      this.buf = new Uint8Array(0);
      let ws;
      try { ws = new WebSocket(this.url, 'mqtt'); } catch (e) { this.again(); return; }
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      this.seen = Date.now();
      const guard = setTimeout(() => { if (!this.up && this.ws === ws) ws.close(); }, 9000);
      ws.onopen = () => {
        const id = 'br' + Math.random().toString(36).slice(2, 14);
        ws.send(packet(0x10, Uint8Array.from([...str('MQTT'), 4, 2, 0, 30, ...str(id)])));
      };
      ws.onmessage = e => { if (this.ws === ws) { this.seen = Date.now(); this.feed(new Uint8Array(e.data)); } };
      ws.onclose = () => {
        clearTimeout(guard);
        if (this.ws !== ws) return;
        this.set(false); this.again();
      };
      clearInterval(this.ping);
      this.ping = setInterval(() => {
        if (!this.up) return;
        if (Date.now() - this.seen > 35000) this.kick();
        else ws.send(packet(0xC0, new Uint8Array(0)));
      }, 12000);
    }
    again() {
      if (this.closed) return;
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.open(), this.wait);
      this.wait = Math.min(this.wait * 1.7, 15000);
    }
    kick() { // 화면이 다시 켜졌을 때처럼 즉시 새로 연결
      const old = this.ws; this.ws = null; this.set(false);
      try { old && old.close(); } catch (e) { /* 이미 닫힘 */ }
      this.wait = 1000; this.open();
    }
    set(up) { if (this.up !== up) { this.up = up; this.onChange(); } }
    feed(chunk) {
      const b = new Uint8Array(this.buf.length + chunk.length);
      b.set(this.buf); b.set(chunk, this.buf.length);
      let p = 0;
      for (;;) {
        let i = p + 1, mul = 1, len = 0, d;
        do { if (i >= b.length) { this.buf = b.slice(p); return; } d = b[i++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
        if (i + len > b.length) { this.buf = b.slice(p); return; }
        const type = b[p] >> 4, body = b.subarray(i, i + len);
        if (type === 2) { if (body[1] === 0) this.ws.send(packet(0x82, Uint8Array.from([0, 1, ...str(this.topic), 0]))); else this.ws.close(); }
        else if (type === 9) { this.wait = 1000; this.set(true); }
        else if (type === 3) this.onData(body.slice(2 + (body[0] << 8 | body[1])));
        p = i + len;
      }
    }
    send(data) {
      if (this.up && this.ws.readyState === 1) this.ws.send(packet(0x30, Uint8Array.from([...str(this.topic), ...data])));
    }
    close() {
      this.closed = true; clearTimeout(this.retry); clearInterval(this.ping);
      try { this.ws && this.ws.close(); } catch (e) { /* 이미 닫힘 */ }
    }
  }

  // ---------- 방 ----------
  class Room {
    constructor(code, id, onMessage, onStatus) {
      Object.assign(this, { code, id, onMessage, onStatus, links: [], last: {}, seq: 0, dead: false });
      this.ready = this.init();
    }
    async init() {
      const salt = enc.encode('battle-reverse/v1');
      const base = await crypto.subtle.importKey('raw', enc.encode(this.code), 'PBKDF2', false, ['deriveBits']);
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, base, 384));
      this.key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
      const topic = 'battle-reverse/' + Array.from(bits.slice(32), v => v.toString(16).padStart(2, '0')).join('');
      if (this.dead) return;
      this.links = BROKERS.map(u => new Mqtt(u, topic, d => this.receive(d), () => this.onStatus(this.online)));
    }
    get online() { return this.links.some(l => l.up); }
    async send(obj) {
      await this.ready;
      if (this.dead) return;
      this.seq = Math.max(Date.now(), this.seq + 1);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify({ ...obj, id: this.id, q: this.seq }))));
      const out = new Uint8Array(12 + body.length);
      out.set(iv); out.set(body, 12);
      for (const l of this.links) l.send(out);
    }
    async receive(data) {
      let m;
      try { m = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, this.key, data.slice(12)))); } catch (e) { return; }
      if (this.dead || !m || m.id === this.id || typeof m.id !== 'string') return;
      if (m.q <= (this.last[m.id] || 0)) return; // 다른 중계 서버로 이미 받은 메시지
      this.last[m.id] = m.q;
      this.onMessage(m);
    }
    wake() { for (const l of this.links) if (!l.up || Date.now() - l.seen > 15000) l.kick(); }
    close() { this.dead = true; for (const l of this.links) l.close(); }
  }
  window.BRNet = { Room };
})();
