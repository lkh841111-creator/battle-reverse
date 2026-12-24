'use strict';
{
const $ = id => document.getElementById(id);
const { RED, GOLD, HOLE, MAX_HP, LEVELS } = BR;
const TURN_TIME = 20;          // 한 수 제한시간(초)
const GAME_TIME = 15 * 60;     // 한 판 제한시간(초)
const UNDOS = 3;               // AI 대전에서 한 판에 무를 수 있는 횟수
const NAMES = ['', '단풍', '꿀곰'];
const LEVEL_KO = ['아주 쉬움', '쉬움', '보통', '어려움', '아주 어려움'];
const EMOTES = ['ㅋㅋㅋ', '헉!', '빨리~', 'GG'];
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- 저장 ----------
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('br.' + k)); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { v == null ? localStorage.removeItem('br.' + k) : localStorage.setItem('br.' + k, JSON.stringify(v)); } catch (e) { /* 저장소를 못 쓰는 환경 */ } },
};
const conf = Object.assign({ sound: true, level: 2, side: 1, nick: '' }, store.get('conf', {}));
const saveConf = () => store.set('conf', conf);
const record = store.get('record', {});
let myId = store.get('id', '');
if (!myId) { myId = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('id', myId); }

// ---------- 소리 ----------
let ac = null;
function tone(f, at, len, type, vol, to) {
  const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + len);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len);
}
const SOUNDS = {
  tap: () => tone(620, 0, .06, 'square', .04),
  place: () => { tone(300, 0, .09, 'triangle', .35, 140); tone(900, 0, .04, 'square', .05); },
  flip: n => { for (let i = 0; i < Math.min(n, 12); i++) tone(520 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26][i] / 12), .08 + i * .055, .11, 'triangle', .16); },
  hit: n => { tone(210, 0, .22, 'sawtooth', .1 + Math.min(n, 8) * .015, 55); },
  tick: () => tone(1000, 0, .05, 'square', .04),
  win: () => [0, 4, 7, 12, 7, 12, 16].forEach((n, i) => tone(523 * 2 ** (n / 12), i * .11, .24, 'square', .07)),
  lose: () => [7, 5, 3, 0].forEach((n, i) => tone(262 * 2 ** (n / 12), i * .2, .32, 'triangle', .22)),
};
function sfx(name, arg) { if (conf.sound && ac && ac.state === 'running') SOUNDS[name](arg); }
addEventListener('pointerup', () => {
  if (!conf.sound) return;
  try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state !== 'running') ac.resume(); } catch (e) { /* 소리 없이 진행 */ }
}, true);
function drawSound() {
  const x = conf.sound ? '<path d="M16 8.500q3 3.5 0 7M18.5 6q5 6 0 12"/>' : '<path d="M17 9.500l5 5M22 9.500l-5 5"/>';
  for (const id of ['hSound', 'gSound']) $(id).innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 9.500v5h4l5 4v-13l-5 4z"/>' + x + '</svg>';
}
$('hSound').onclick = $('gSound').onclick = () => { conf.sound = !conf.sound; saveConf(); drawSound(); };

// ---------- 스크롤·확대 차단 ----------
document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
for (const n of ['gesturestart', 'gesturechange', 'dblclick', 'contextmenu']) document.addEventListener(n, e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }, { passive: false });
// 키보드가 화면을 밀어 올린 뒤 제자리로
addEventListener('focusout', () => setTimeout(() => scrollTo(0, 0), 50));

// ---------- 창과 알림 ----------
let closeFn = null;
function dialog(html, onClose) { $('dlg').innerHTML = html; $('dim').hidden = false; closeFn = onClose || null; }
function closeDialog() { $('dim').hidden = true; $('dlg').innerHTML = ''; closeFn = null; }
$('dim').onclick = e => { if (e.target === $('dim') && closeFn) closeFn(); };
let toastT;
function toast(s) { $('toast').textContent = s; $('toast').className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').className = ''; }, 2400); }

function rules(back) {
  dialog(`<h2>게임 방법</h2><ol>
    <li>단풍부터 번갈아 돌을 놓습니다.</li>
    <li>내 돌 사이에 낀 상대 돌은 모두 내 돌이 되고, 그만큼 상대 HP가 깎입니다.</li>
    <li>판마다 무작위 5칸이 막혀 있습니다. 놓을 수도, 넘어갈 수도 없습니다.</li>
    <li>상대 HP를 0으로 만들면 승리합니다. 둘 다 둘 곳이 없으면 HP가 많은 쪽이 이깁니다.</li>
    <li>${TURN_TIME}초 안에 두지 않으면 자동으로 놓입니다.</li>
    <li>AI 대전에서는 한 판에 ${UNDOS}번까지 수를 무를 수 있습니다.</li></ol>
    <p>한 번에 뒤집은 개수와 데미지</p>
    <div class="dt">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<span>${n}개${n === 8 ? '~' : ''}<b>${BR.damage(n)}</b></span>`).join('')}</div>
    <button class="btn main" id="ok">확인</button>`, back);
  $('ok').onclick = back;
}

// ---------- 전체 승률 ----------
async function statsView() {
  const close = '<button class="btn main" id="ok">닫기</button>';
  dialog(`<h2>전체 승률</h2><p id="stWait">불러오는 중입니다</p>${close}`, closeDialog);
  $('ok').onclick = closeDialog;
  const t = await BRStats.load(LEVELS.map(l => l.stat || l.id));
  if (!$('stWait')) return; // 그 사이 창을 닫음
  if (t.error) {
    $('stWait').textContent = t.error === 'off' ? '전체 승률은 정식 주소에서 볼 수 있습니다' : '불러오지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요';
    return;
  }
  const rows = LEVELS.map(l => { const v = t.levels[l.stat || l.id] || { w: 0, l: 0, d: 0, p: 0 }; return { ...v, name: l.name, n: v.w + v.l + v.d }; });
  const n = rows.reduce((a, r) => a + r.n, 0), w = rows.reduce((a, r) => a + r.w, 0), num = v => v.toLocaleString('ko-KR');
  const rate = (a, b) => (b ? Math.round(a / b * 100) + '%' : '-');
  dialog(`<h2>전체 승률</h2>
    <div class="tiles"><span>참여 기기<b>${num(t.players)}</b></span><span>끝낸 판<b>${num(n)}</b></span><span>플레이어 승률<b>${rate(w, n)}</b></span></div>
    <div class="rates">${rows.map(r => `<div class="${r.n && r.n < 10 ? 'few' : ''}"><span>${r.name}</span><b>${rate(r.w, r.n)}</b>
      <i><u style="width:${r.n ? r.w / r.n * 100 : 0}%"></u></i>
      <small>${r.n ? `${num(r.w)}승 ${num(r.l)}패${r.d ? ` ${num(r.d)}무` : ''} · 기기 ${num(r.p)}대${r.n < 10 ? ' · 판이 적어 참고용' : ''}` : '아직 기록이 없습니다'}</small></div>`).join('')}</div>
    <p class="note">${t.old ? '연결이 안 되어 지난번에 받은 숫자입니다. ' : ''}끝까지 둔 AI 대전만 셉니다.</p>${close}`, closeDialog);
  $('ok').onclick = closeDialog;
}

// ---------- 홈 ----------
function drawHome() {
  $('levels').innerHTML = LEVELS.map((l, i) => {
    const r = record[l.id];
    return `<button role="radio" aria-checked="${i === conf.level}" class="${i > 2 ? 'hot' : ''}" data-i="${i}">${l.name}<small>${r ? r[0] + '승 ' + r[1] + '패' : LEVEL_KO[i]}</small></button>`;
  }).join('');
  for (const b of $('sides').children) { b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', +b.dataset.v === conf.side); }
  const room = store.get('room'), g = store.get('game');
  $('resume').hidden = !room && !g;
  $('resume').textContent = room ? `친구 대전 이어하기 (방 ${room.code})` : g ? `이어하기 (${LEVELS[g.level].name})` : '';
}
$('levels').onclick = e => { const b = e.target.closest('button'); if (b) { conf.level = +b.dataset.i; saveConf(); sfx('tap'); drawHome(); } };
$('sides').onclick = e => { const b = e.target.closest('button'); if (b) { conf.side = +b.dataset.v; saveConf(); sfx('tap'); drawHome(); } };
$('start').onclick = () => { leaveRoom(); startAI(); };
$('help').onclick = () => rules(closeDialog);
$('online').onclick = () => lobby();
$('stats').onclick = () => statsView();
$('resume').onclick = () => { const room = store.get('room'); if (room) enterRoom(room); else resumeAI(store.get('game')); };
function show(name) { $('home').hidden = name !== 'home'; $('play').hidden = name !== 'play'; }
function goHome() { G = null; closeDialog(); drawHome(); show('home'); }

// ---------- 판 그리기 ----------
const cellEls = [];
for (let s = 0; s < 64; s++) {
  const b = document.createElement('button');
  b.onclick = () => tapCell(s);
  $('board').append(b); cellEls.push(b);
}
const tile = (c, cls) => `<svg viewBox="0 0 48 48" class="${cls || ''}"><use href="#tile-${c}"/></svg>`;
function drawCell(s, cls) {
  const c = G.cells[s], el = cellEls[s];
  el.className = 'cell' + (((s >> 3) + s) & 1 ? ' alt' : '') + (c === HOLE ? ' hole' : '') + (s === G.last ? ' last' : '');
  el.innerHTML = c === RED || c === GOLD ? tile(c, cls) : '';
  el.setAttribute('aria-label', `${(s >> 3) + 1}행 ${(s & 7) + 1}열 ${c === HOLE ? '막힌 칸' : NAMES[c] || '빈칸'}`);
}
function drawHints(on) {
  const ok = on ? new Set(BR.legalMoves(G.cells, G.side).map(m => m.s)) : new Set();
  cellEls.forEach((el, s) => el.classList.toggle('ok', ok.has(s)));
}
function drawHp() {
  for (const p of [1, 2]) {
    $('hp' + p).textContent = G.hp[p];
    const t = `scaleX(${G.hp[p] / MAX_HP})`;
    $('bar' + p).style.transform = t; $('lag' + p).style.transform = t;
  }
}
const SEG = ['M3 0h12l-3 4H6z', 'M18 2v12l-2 1-2-2V6z', 'M18 28V16l-2-1-2 2v7z', 'M3 30h12l-3-4H6z', 'M0 28V16l2-1 2 2v7z', 'M0 2v12l2 1 2-2V6z', 'M3 15l2-2h8l2 2-2 2H5z'];
const DIG = ['012345', '12', '01643', '01623', '5612', '05623', '054326', '012', '0123456', '012356'];
let clockShown = -1;
function drawClock(n) {
  if (n === clockShown) return;
  clockShown = n;
  $('clock').innerHTML = [n / 10 | 0, n % 10].map(d => `<svg viewBox="0 0 18 30">${SEG.map((p, i) => `<path d="${p}" class="${DIG[d].includes(i) ? 'on' : ''}"/>`).join('')}</svg>`).join('');
  $('clock').classList.toggle('low', n <= 5 && !!G && !G.over);
}
function setFace(p, f) { $('card' + p).querySelector('.f').setAttribute('href', '#face-' + f); }
function drawAll() {
  for (let s = 0; s < 64; s++) drawCell(s);
  drawHp();
  $('mode').textContent = G.net ? `친구 대전 · 방 ${R.code}` : LEVELS[G.level].name;
  for (const p of [1, 2]) {
    $('nm' + p).textContent = p === G.my ? (G.net ? conf.nick : '나') : (G.net ? R.peer.nick : 'AI ' + NAMES[p]);
    setFace(p, 'idle'); $('card' + p).classList.remove('turn');
  }
  $('emo').hidden = !G.net;
  drawUndo();
}
// 무르기: AI 대전에서 판당 UNDOS회. 내 마지막 수와 그 뒤 AI의 수를 함께 되돌립니다.
function drawUndo() {
  const b = $('undo');
  b.hidden = G.net || G.over;
  b.textContent = `무르기 ${G.undos}`;
  b.disabled = !G.undos || !G.back.length || G.busy || G.side !== G.my;
}
$('undo').onclick = () => {
  if (!G || G.net || G.over || G.busy || !G.undos || !G.back.length || G.side !== G.my) return;
  Object.assign(G, G.back.pop());
  G.undos--;
  sfx('tap'); drawAll(); nextTurn();
};

// ---------- 진행 ----------
/* G: { net, level, my, cells, hp, side, n(둔 수), last, over, left(수 남은 시간), total(판 남은 시간), busy } */
let G = null;

function startAI() {
  const my = conf.side || (Math.random() < .5 ? RED : GOLD);
  begin({ net: false, level: conf.level, my, cells: BR.newBoard(), hp: [0, MAX_HP, MAX_HP], side: RED, n: 0, last: -1, total: GAME_TIME });
}
function resumeAI(g) { if (g) begin(g); }
function begin(g) {
  G = Object.assign({ back: [], undos: UNDOS }, g, { over: false, busy: false, left: TURN_TIME });
  closeDialog(); show('play'); drawAll(); drawClock(TURN_TIME); nextTurn();
}
function saveGame() {
  if (G.net) return;
  store.set('game', G.over ? null : { net: false, level: G.level, my: G.my, cells: G.cells, hp: G.hp, side: G.side, n: G.n, last: G.last, total: G.total, back: G.back, undos: G.undos });
}

async function nextTurn() {
  const g = G;
  if (g.hp[1] <= 0 || g.hp[2] <= 0) return finish('hp');
  if (!BR.legalMoves(g.cells, g.side).length) {
    if (!BR.legalMoves(g.cells, 3 - g.side).length) return finish('full');
    g.busy = true;
    $('msg').textContent = (g.side === g.my ? '둘 곳이 없어 ' : '상대가 둘 곳이 없어 ') + '차례를 넘깁니다';
    g.side = 3 - g.side;
    await wait(1100);
    if (G !== g) return;
    g.busy = false;
  }
  g.left = TURN_TIME; drawClock(TURN_TIME);
  saveGame();
  const mine = g.side === g.my;
  for (const p of [1, 2]) $('card' + p).classList.toggle('turn', p === g.side);
  if (g.net && pump()) return;
  drawHints(mine); drawUndo();
  $('msg').textContent = mine ? '내 차례입니다' : g.net ? '상대 차례입니다' : 'AI가 생각하고 있습니다';
  if (!mine && !g.net) {
    const t = performance.now();
    const m = await think({ cells: g.cells, side: g.side, hp: g.hp }, g.level);
    await wait(Math.max(0, 750 - (performance.now() - t)));
    while (G === g && paused()) await wait(150);
    if (G === g && !g.over && g.side !== g.my) play(m.s);
  }
}

function tapCell(s) {
  if (!G || G.over || G.busy || G.side !== G.my) return;
  if (!cellEls[s].classList.contains('ok')) return;
  commit(s);
}
// 내 수를 확정합니다. 온라인이면 상대에게도 보냅니다.
function commit(s) {
  if (G.net) { R.game.moves.push(s); saveRoom(); R.link.send(packet()); }
  else {
    G.back.push({ cells: G.cells.slice(), hp: G.hp.slice(), n: G.n, last: G.last });
    if (G.back.length > G.undos) G.back.shift();
  }
  play(s);
}

async function play(s) {
  const g = G, side = g.side, foe = 3 - side;
  const flips = BR.flipsAt(g.cells, BR.buildRays(g.cells), s, side);
  if (!flips.length) return;
  g.busy = true; drawHints(false); drawUndo();
  const dmg = BR.damage(flips.length), prev = g.last;
  g.cells[s] = side; flips.forEach(t => { g.cells[t] = side; });
  g.hp[foe] = Math.max(0, g.hp[foe] - dmg);
  g.side = foe; g.n++; g.last = s;
  saveGame();
  if (prev >= 0) cellEls[prev].classList.remove('last');
  drawCell(s, 'pop'); sfx('place');
  const dist = t => Math.max(Math.abs((t & 7) - (s & 7)), Math.abs((t >> 3) - (s >> 3)));
  flips.sort((a, b) => dist(a) - dist(b));
  sfx('flip', flips.length);
  await Promise.all(flips.map(async t => {
    await wait(dist(t) * 70);
    if (G !== g) return;
    const svg = cellEls[t].firstChild;
    if (svg) svg.classList.add('flip');
    await wait(150);
    if (G !== g || !svg) return;
    svg.firstChild.setAttribute('href', '#tile-' + side);
  }));
  if (G !== g) return;
  await wait(120);
  if (G !== g) return;
  // 타격
  const card = $('card' + foe), pop = document.createElement('div');
  pop.className = 'dmg' + (flips.length >= 6 ? ' big' : ''); pop.textContent = dmg;
  card.append(pop); setTimeout(() => pop.remove(), 1150);
  card.classList.remove('hit'); void card.offsetWidth; card.classList.add('hit');
  setFace(foe, 'hurt'); setFace(side, flips.length >= 4 ? 'happy' : 'idle');
  drawHp(); sfx('hit', flips.length);
  if (flips.length >= 4) {
    const sh = $('shout'); sh.textContent = flips.length >= 6 ? 'GREAT!!' : 'GOOD!';
    sh.className = 'shout'; void sh.offsetWidth; sh.className = 'shout on';
  }
  await wait(flips.length >= 4 ? 900 : 560);
  if (G !== g) return;
  setFace(1, 'idle'); setFace(2, 'idle'); card.classList.remove('hit');
  g.busy = false;
  if (!g.over) nextTurn();
}

function finish(why) {
  const g = G, foe = 3 - g.my;
  if (g.over) return;
  g.over = true; drawHints(false); drawUndo(); saveGame();
  for (const p of [1, 2]) $('card' + p).classList.remove('turn');
  $('clock').classList.remove('low');
  const d = g.hp[g.my] - g.hp[foe], res = d > 0 ? 0 : d < 0 ? 1 : 2;
  if (!g.net) { const id = LEVELS[g.level].id, r = record[id] = record[id] || [0, 0, 0]; r[res]++; store.set('record', record); BRStats.add(LEVELS[g.level].stat || id, res); }
  setFace(g.my, ['happy', 'hurt', 'idle'][res]); setFace(foe, ['hurt', 'happy', 'idle'][res]);
  $('msg').textContent = '게임 종료';
  const note = why === 'hp' ? 'HP가 0이 되었습니다' : why === 'time' ? '제한시간 15분이 끝났습니다' : '더 둘 곳이 없습니다';
  setTimeout(() => { if (G === g) { sfx(res === 1 ? 'lose' : 'win'); result(res, note); } }, 700);
}
function result(res, note) {
  const g = G;
  dialog(`<div class="res ${res === 1 ? 'lose' : ''}">${['WIN!!', 'LOSE', 'DRAW'][res]}</div><p>${note}</p>
    <div class="vs">${[1, 2].map(p => `<div><svg viewBox="0 0 120 120"><use href="#chr-${p}"/><use href="#face-${res === 2 ? 'idle' : (p === g.my) === (res === 0) ? 'happy' : 'hurt'}"/></svg>${esc($('nm' + p).textContent)}<b>HP ${g.hp[p]}</b></div>`).join('')}</div>
    <p id="againMsg" hidden></p><button class="btn main" id="again">한 판 더</button><div class="row"><button class="btn wood" id="see">판 보기</button><button class="btn wood" id="toHome">홈으로</button></div>`);
  $('see').onclick = () => { closeDialog(); $('msg').innerHTML = '<button class="btn sky" id="back">결과로 돌아가기</button>'; $('back').onclick = () => { $('msg').textContent = '게임 종료'; result(res, note); }; };
  $('toHome').onclick = () => { if (g.net) quitRoom(); else goHome(); };
  $('again').onclick = () => {
    if (!g.net) return startAI();
    R.again = R.game.no + 1; R.link.send(packet()); drawAgain(); rematch();
  };
  if (g.net) drawAgain();
}

// ---------- 시계 ----------
const paused = () => !G.net && (document.hidden || !$('dim').hidden);
let lastTick = performance.now();
setInterval(() => {
  const now = performance.now(), dt = (now - lastTick) / 1000;
  lastTick = now;
  if (R) roomTick();
  if (!G || G.over || paused()) return;
  // AI 대전은 화면을 끈 동안의 시간을 세지 않습니다.
  const d = G.net ? dt : Math.min(dt, 1);
  G.total -= d;
  if (G.total <= 0 && !G.busy) {
    if (!G.net) return finish('time');
    if (R.host && !R.game.end) { R.game.end = true; saveRoom(); R.link.send(packet()); return finish('time'); }
  }
  if (G.busy) return;
  const before = Math.ceil(G.left);
  G.left = Math.max(0, G.left - d);
  const n = Math.ceil(G.left);
  drawClock(n);
  if (n < before && n <= 5 && n > 0 && G.side === G.my) sfx('tick');
  if (G.left === 0 && G.side === G.my) {
    const m = BR.legalMoves(G.cells, G.side);
    toast('시간이 지나 자동으로 놓았습니다');
    commit(m[Math.random() * m.length | 0].s);
  }
}, 200);

// ---------- AI ----------
let worker = null, jobId = 0;
const jobs = {};
try {
  worker = new Worker('worker.js');
  worker.onmessage = e => { const j = jobs[e.data.id]; delete jobs[e.data.id]; if (j) j.ok(e.data.move); };
  worker.onerror = () => { worker = null; for (const k in jobs) { const j = jobs[k]; delete jobs[k]; j.ok(BR.chooseMove(j.state, j.level)); } };
} catch (e) { worker = null; }
function think(state, level) {
  if (!worker) return wait(30).then(() => BR.chooseMove(state, level));
  return new Promise(ok => { const id = ++jobId; jobs[id] = { ok, state, level }; worker.postMessage({ id, state, level }); });
}

// ---------- 메뉴 ----------
$('menuBtn').onclick = () => {
  if (!G) return;
  const net = G.net;
  dialog(`<h2>메뉴</h2>${net ? '<p>온라인 대전 중에는 시간이 멈추지 않습니다.</p>' : ''}<button class="btn main" id="m1">계속하기</button><button class="btn green" id="m2">게임 방법</button>${net ? '' : '<button class="btn sky" id="m3">새로 시작</button>'}<button class="btn wood" id="m4">${net ? '방 나가기' : '홈으로'}</button>`, closeDialog);
  $('m1').onclick = closeDialog;
  $('m2').onclick = () => rules(closeDialog);
  if (!net) $('m3').onclick = startAI;
  $('m4').onclick = () => (net ? quitRoom() : goHome());
};

// ---------- 친구 대전 ----------
/*
 * 양쪽이 같은 기록 { no, cells, hostSide, moves, end }을 들고 있고, 바뀔 때와 3초마다 전체를 보냅니다.
 * 더 긴 기록을 받으면 따라잡으므로 메시지가 빠지거나 잠시 끊겨도 이어집니다.
 */
let R = null;
const packet = () => ({ nick: conf.nick, host: R.host, to: R.peer ? R.peer.id : '', g: R.game, again: R.again, emo: R.emo });
const saveRoom = () => store.set('room', { code: R.code, host: R.host, peer: R.peer && { id: R.peer.id, nick: R.peer.nick }, game: R.game });

function lobby(code) {
  if (window.top !== window) return toast('미리보기에서는 AI 대전만 됩니다. 친구 대전은 정식 주소에서 해주세요');
  if (!window.crypto || !crypto.subtle || !window.WebSocket) return toast('이 환경에서는 온라인 대전을 쓸 수 없습니다');
  dialog(`<h2>친구 대전</h2><label>내 이름<input id="nick" maxlength="8" autocomplete="off" placeholder="이름"></label>
    <button class="btn main" id="mk">방 만들기</button><label>친구에게 받은 방 번호<input id="code" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="숫자 6자리"></label>
    <button class="btn green" id="jn">참가하기</button><button class="btn wood" id="cl">닫기</button>`, closeDialog);
  $('nick').value = conf.nick; if (code) $('code').value = code;
  const nick = () => { conf.nick = $('nick').value.trim().slice(0, 8) || '친구' + (10 + Math.random() * 90 | 0); saveConf(); };
  $('mk').onclick = () => { nick(); leaveRoom(); enterRoom({ code: String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000), host: true }); };
  $('jn').onclick = () => {
    const c = $('code').value.replace(/\D/g, '');
    if (c.length !== 6) return toast('방 번호 6자리를 입력해 주세요');
    nick(); leaveRoom(); enterRoom({ code: c, host: false });
  };
  $('cl').onclick = closeDialog;
}

function enterRoom(o) {
  if (R) R.link.close();
  R = { code: o.code, host: o.host, peer: o.peer ? { ...o.peer, seen: 0 } : null, game: o.game || null, again: 0, emo: null, emoSeen: 0, beat: 0, since: Date.now(), away: null };
  const me = R;
  R.link = new BRNet.Room(R.code, myId, m => { if (R === me) onPeer(m); }, up => { if (R === me && up) me.link.send(packet()); });
  if (R.game && R.peer) startNet(); else waiting();
}
function waiting() {
  const url = location.origin + location.pathname + '#room-' + R.code;
  dialog(R.host
    ? `<h2>친구를 기다리는 중</h2><p>친구에게 방 번호를 알려 주세요</p><div class="code">${R.code}</div><button class="btn main" id="sh">초대 링크 보내기</button><button class="btn wood" id="cx">취소</button>`
    : `<h2>방에 들어가는 중</h2><div class="code">${R.code}</div><p id="wm">방 주인을 찾고 있습니다</p><button class="btn wood" id="cx">취소</button>`);
  $('cx').onclick = quitRoom;
  if (R.host) $('sh').onclick = async () => {
    const text = `배틀 리버스 한 판! 방 번호 ${R.code}`;
    try { if (navigator.share) return await navigator.share({ title: '배틀 리버스', text, url }); } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast('초대 링크를 복사했습니다'); } catch (e) { toast('방 번호를 직접 알려 주세요'); }
  };
}
function newNetGame(no) {
  // 첫 판은 무작위, 이후에는 판마다 선공을 바꿉니다.
  R.game = { no, cells: BR.newBoard(), hostSide: R.game ? 3 - R.game.hostSide : 1 + (Math.random() * 2 | 0), moves: [], end: false };
  saveRoom(); R.link.send(packet()); startNet();
}
const netSide = () => (R.host ? R.game.hostSide : 3 - R.game.hostSide);

// 기록을 처음부터 다시 둬 보며 규칙에 맞는지 확인합니다.
function replay(game) {
  const g = { cells: game.cells.slice(), hp: [0, MAX_HP, MAX_HP], side: RED, n: 0, last: -1, by: [] };
  const rays = BR.buildRays(g.cells);
  for (const s of game.moves) {
    if (g.hp[1] <= 0 || g.hp[2] <= 0) return null;
    if (!BR.legalMoves(g.cells, g.side, rays).length) g.side = 3 - g.side;
    const f = Number.isInteger(s) && s >= 0 && s < 64 ? BR.flipsAt(g.cells, rays, s, g.side) : [];
    if (!f.length) return null;
    g.by.push(g.side); g.cells[s] = g.side; f.forEach(t => { g.cells[t] = g.side; });
    g.hp[3 - g.side] = Math.max(0, g.hp[3 - g.side] - BR.damage(f.length));
    g.side = 3 - g.side; g.n++; g.last = s;
  }
  return g;
}
function validGame(g) {
  return g && Number.isInteger(g.no) && Array.isArray(g.cells) && g.cells.length === 64 && g.cells.every(c => c >= 0 && c <= 3 && Number.isInteger(c))
    && g.cells.filter(c => c === HOLE).length === 5 && (g.hostSide === 1 || g.hostSide === 2) && Array.isArray(g.moves) && g.moves.length <= 60;
}
function startNet() {
  const g = replay(R.game);
  if (!g) { toast('대국 기록이 맞지 않아 방을 닫습니다'); return quitRoom(); }
  begin({ net: true, my: netSide(), cells: g.cells, hp: g.hp, side: g.side, n: g.n, last: g.last, total: GAME_TIME });
  if (R.game.end) finish('time');
}
// 받은 기록 중 아직 화면에 두지 않은 수가 있으면 둡니다.
function pump() {
  if (!G || !G.net || G.over || G.busy) return false;
  if (G.n < R.game.moves.length) { play(R.game.moves[G.n]); return true; }
  if (R.game.end) { finish('time'); return true; }
  return false;
}
function onPeer(m) {
  if (m.host === R.host) { if (!R.peer) toast('같은 방 번호를 쓰는 방이 있습니다. 방을 다시 만들어 주세요'); return; }
  if (R.peer && R.peer.id !== m.id) { if (R.host && !m.bye) R.link.send({ host: true, full: m.id }); return; }
  if (m.full) { if (m.full === myId) { toast('이미 두 명이 있는 방입니다'); quitRoom(); } return; }
  if (!R.host && m.to && m.to !== myId) return; // 방 주인이 다른 사람과 두는 중
  if (m.bye) {
    if (!R.peer) return;
    // 마지막 수를 아직 보여 주는 중이면 끝난 뒤에 처리합니다.
    if (G && !G.over && (G.busy || G.n < R.game.moves.length)) { const me = R; setTimeout(() => { if (R === me) onPeer(m); }, 400); return; }
    toast(R.peer.nick + ' 님이 나갔습니다');
    leaveRoom();
    if (G && G.over) drawAgain(); else goHome(); // 끝난 판이면 결과는 계속 볼 수 있게 둡니다.
    return;
  }
  const first = !R.peer;
  R.peer = { id: m.id, nick: String(m.nick || '친구').slice(0, 8), seen: Date.now() };
  R.peerAgain = m.again || 0;
  if (first) { sfx('win'); saveRoom(); }
  if (R.host) { if (!R.game) return newNetGame(1); }
  if (validGame(m.g)) {
    const mine = R.game;
    if (!mine || m.g.no > mine.no) {
      if (!R.host && replay(m.g)) { R.game = m.g; R.again = 0; saveRoom(); startNet(); }
    } else if (m.g.no === mine.no) {
      const k = mine.moves.length;
      if (m.g.moves.length > k && mine.moves.every((s, i) => s === m.g.moves[i])) {
        const g = replay({ cells: mine.cells, moves: m.g.moves });
        if (g && g.by.slice(k).every(p => p !== netSide())) { mine.moves = m.g.moves.slice(); saveRoom(); }
      } else if (m.g.moves.length < k) R.link.send(packet()); // 상대가 뒤처졌으면 바로 알려 줌
      if (m.g.end && !R.host) { mine.end = true; saveRoom(); }
      pump();
    }
  }
  if (m.emo && m.emo.t > R.emoSeen && EMOTES[m.emo.k]) { if (Date.now() - m.emo.t < 15000) bubble(3 - (G ? G.my : 1), EMOTES[m.emo.k]); R.emoSeen = m.emo.t; }
  rematch(); drawAgain();
}
function rematch() {
  if (R.host && R.game && G && G.over && R.again === R.game.no + 1 && R.peerAgain === R.again) { R.again = 0; newNetGame(R.game.no + 1); }
}
function drawAgain() {
  const el = $('againMsg');
  if (!el) return;
  if (!R) { el.hidden = false; el.textContent = '상대가 나갔습니다'; $('again').hidden = true; return; }
  if (!R.game) return;
  const want = R.game.no + 1, me = R.again === want, foe = R.peerAgain === want;
  el.hidden = !me && !foe;
  el.textContent = me ? '상대의 수락을 기다리고 있습니다' : `${R.peer.nick} 님이 한 판 더 하자고 합니다`;
  $('again').hidden = me;
}
function roomTick() {
  const now = Date.now();
  if (now - R.beat > 3000) { R.beat = now; if (R.link.online) R.link.send(packet()); }
  const wm = $('wm');
  if (wm && now - R.since > 15000) wm.textContent = R.link.online ? '방 주인이 보이지 않습니다. 방 번호를 확인해 주세요' : '인터넷 연결을 확인해 주세요';
  if (!G || !G.net || G.over || G.busy) return;
  const off = !R.link.online ? '연결이 끊겨 다시 잇는 중입니다' : R.peer && now - Math.max(R.peer.seen, R.since) > 10000 ? `${R.peer.nick} 님의 연결을 기다립니다` : '';
  if (off) $('msg').textContent = off;
  else if (R.away) $('msg').textContent = G.side === G.my ? '내 차례입니다' : '상대 차례입니다';
  R.away = off;
}
function leaveRoom() {
  if (!R) { store.set('room', null); return; }
  const link = R.link;
  R = null; store.set('room', null);
  setTimeout(() => link.close(), 1500);
}
function quitRoom() {
  if (R) { const l = R.link, h = R.host; if (R.peer) { l.send({ host: h, bye: true }); setTimeout(() => l.send({ host: h, bye: true }), 500); } }
  leaveRoom(); goHome();
}
const bubT = {};
function bubble(p, s) { const b = $('bub' + p); b.textContent = s; b.classList.add('on'); clearTimeout(bubT[p]); bubT[p] = setTimeout(() => b.classList.remove('on'), 2200); sfx('tap'); }
$('emo').innerHTML = EMOTES.map((e, i) => `<button data-k="${i}">${e}</button>`).join('');
$('emo').onclick = e => { const b = e.target.closest('button'); if (b && R && G) { R.emo = { k: +b.dataset.k, t: Date.now() }; R.link.send(packet()); bubble(G.my, EMOTES[R.emo.k]); } };

document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastTick = performance.now(); if (R) { R.since = Date.now(); R.link.wake(); R.link.send(packet()); } } });
addEventListener('online', () => { if (R) R.link.wake(); });

// ---------- 시작 ----------
drawSound(); goHome(); BRStats.importOld(record);
const inv = /^#room-(\d{6})$/.exec(location.hash);
if (inv) { try { history.replaceState(null, '', location.pathname); } catch (e) { /* 무시 */ } lobby(inv[1]); }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
