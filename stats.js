/*
 * 모든 플레이어의 AI 대전 결과 집계.
 * 가입이 필요 없는 공개 카운터 서비스(Abacus)에 "난이도-결과" 숫자만 1씩 더합니다.
 * 이름, 방 번호, 기기 정보는 보내지 않습니다. 6개월 동안 아무도 접속하지 않으면 숫자가 지워집니다.
 */
(function () {
  'use strict';
  const LIVE = location.hostname.endsWith('.github.io') && window.top === window;
  const BASE = 'https://abacus.jasoncameron.dev', SPACE = window.BR_STATS_SPACE || (LIVE ? 'battle-reverse-k7m2qx' : '');
  const RESULTS = ['win', 'loss', 'draw'];
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem('br.' + k)); return v == null ? d : v; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem('br.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const call = async path => {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 8000);
    try { return await fetch(`${BASE}/${path}`, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: c.signal }); } finally { clearTimeout(t); }
  };

  // 보낼 결과는 기기에 쌓아 두고, 전송이 확인된 것만 지웁니다. 오프라인에서 둔 판도 나중에 집계됩니다.
  let sending = false, timer = 0;
  async function flush() {
    if (!SPACE || sending) return;
    sending = true; clearTimeout(timer);
    try {
      for (let q = read('queue', []); q.length; q = read('queue', [])) {
        const r = await call(`hit/${SPACE}/${q[0]}`);
        if (!r.ok) throw new Error(r.status);
        const left = read('queue', []); left.shift();
        if (!write('queue', left)) break;
        await new Promise(ok => setTimeout(ok, 500)); // 서비스 제한: 10초에 30회
      }
    } catch (e) { timer = setTimeout(flush, 30000); }
    sending = false;
  }
  // 이 기기가 해당 난이도를 처음 끝냈으면 참여 기기 수도 올립니다.
  function push(id, res, times) {
    const q = read('queue', []), seen = read('counted', {});
    if (!seen.all) { seen.all = 1; q.push('players'); }
    if (!seen[id]) { seen[id] = 1; q.push(id + '-players'); }
    for (let i = 0; i < times; i++) q.push(`${id}-${RESULTS[res]}`);
    write('counted', seen); write('queue', q);
  }
  function add(id, res) { if (!SPACE) return; push(id, res, 1); flush(); }
  // 집계 기능이 생기기 전에 이 기기에 남아 있던 전적을 한 번만 올립니다.
  function importOld(record) {
    if (!SPACE || read('imported', false)) return flush();
    if (!write('imported', true)) return;
    for (const id in record) record[id].forEach((n, res) => { if (n > 0) push(id, res, Math.min(n, 200)); });
    flush();
  }

  async function load(ids) {
    const saved = read('totals', null);
    if (!SPACE) return { error: 'off' };
    if (saved && Date.now() - saved.at < 20000) return saved;
    const get = async key => {
      const r = await call(`get/${SPACE}/${key}`);
      if (r.status === 404) return 0; // 아직 한 번도 기록되지 않은 항목
      if (!r.ok) throw new Error(r.status);
      return Number((await r.json()).value) || 0;
    };
    try {
      const out = { at: Date.now(), players: 0, levels: {} };
      await Promise.all([get('players').then(v => { out.players = v; }), ...ids.map(async id => {
        const [w, l, d, p] = await Promise.all([...RESULTS, 'players'].map(r => get(`${id}-${r}`)));
        out.levels[id] = { w, l, d, p };
      })]);
      write('totals', out);
      return out;
    } catch (e) { return saved ? { ...saved, old: true } : { error: 'net' }; }
  }
  addEventListener('online', flush);
  window.BRStats = { add, importOld, load, flush };
})();
