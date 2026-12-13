// 덱 원정 (시험판): 롤체식 상점 + 킹스레이드식 실시간 전투.
// - 상점: 덱에서 5장이 뜨고, 사고, 리롤하고, 같은 카드 3장이면 별이 오른다.
// - 전투: 자리는 직업이 정한다(전사 → 궁수 → 마법사 → 사제). 각자 공격 속도대로 치고, 마나가 차면 스킬을 쓴다.
// - 화면: 원정 중에는 화면 전체를 덮는 한 화면 배치. 스크롤 없이 무대·전장·대기석·상점이 한 번에 보인다.
// 덕운의 기존 전투(자동 전투 출격, 침략 방어)는 건드리지 않는다. 이 파일은 사냥터에 버튼 하나를 더할 뿐이다.
// index.html 의 HERO_TEMPLATES, STAGES, STAR_COLORS, State, Game, Battle, UI 를 그대로 쓴다.
(function () {
  "use strict";

  /* ---------- 규칙 데이터 (여기 숫자만 고치면 균형이 바뀐다) ---------- */
  const WAVES = 3;                       // 한 원정의 전투 수
  const BOARD_CAP = [4, 5, 6];           // 전투마다 전장에 세울 수 있는 인원
  const BENCH_CAP = 6;
  const START_GOLD = 8, WAVE_GOLD = 6, REROLL_COST = 1;
  const COPIES = { 1: 3, 2: 3, 3: 3, 4: 2, 5: 1 };            // 덱에 들어가는 종류당 장 수
  const ODDS = [[60, 30, 10, 0, 0], [35, 35, 22, 7, 1], [20, 28, 30, 17, 5]]; // 전투별 코스트 등장 비중
  const STAR_K = 1.8;                    // 별 하나당 체력·공격력 배율
  const DECK_LEVEL_K = 1.31;             // 임시 성장: 개척을 끝낸 지역 하나당 덱 전체 배율 (뽑기 레벨이 들어오면 대체)
  const ENEMY_HP_K = [2.2, 3.7, 5.6], ENEMY_ATK_K = [0.95, 1.2, 1.55], ENEMY_EXTRA = [1, 2, 2];
  const TIME_LIMIT = 45;                 // 초. 넘기면 패배
  const ROLE = {
    "전사":   { order: 0, as: 0.70, mana: 60, crit: 0.10, dtype: "phys",  armorK: 2.2, mrK: 1.4 },
    "궁수":   { order: 1, as: 0.85, mana: 70, crit: 0.25, dtype: "phys",  armorK: 1.6, mrK: 1.2 },
    "마법사": { order: 2, as: 0.65, mana: 50, crit: 0.10, dtype: "magic", armorK: 1.2, mrK: 2.0 },
    "사제":   { order: 3, as: 0.60, mana: 60, crit: 0.05, dtype: "magic", armorK: 1.4, mrK: 2.2 },
  };
  const SKILLS = {
    strike:  { name: "강타",      desc: "맨 앞 적에게 공격력 260% 물리 피해, 1초 기절" },
    shield:  { name: "철벽",      desc: "최대 체력의 35%만큼 보호막" },
    cleave:  { name: "회전 베기", desc: "앞의 적 둘에게 공격력 180% 물리 피해" },
    rapid:   { name: "속사",      desc: "4초 동안 공격 속도 2배" },
    volley:  { name: "화살비",    desc: "모든 적에게 공격력 110% 물리 피해" },
    execute: { name: "처형",      desc: "체력이 가장 적은 적에게 공격력 320% 물리 피해" },
    bolt:    { name: "마력탄",    desc: "맨 앞 적에게 공격력 300% 마법 피해" },
    nova:    { name: "서리 폭풍", desc: "모든 적에게 공격력 130% 마법 피해" },
    heal:    { name: "치유",      desc: "가장 위험한 아군을 공격력 300%만큼 회복" },
  };
  const HERO_SKILL = {
    "노련한 창잡이": "strike", "마을 민병대": "shield", "풋내기 궁수": "rapid",
    "강철 방패병": "shield", "숲의 추적자": "execute", "견습 마법사": "bolt",
    "뛰어난 검사": "cleave", "백발백중 명사수": "volley", "고위 사제": "heal",
    "'붉은 송곳니' 카르만": "cleave", "'서리바람' 엘레나": "nova", "'철벽의' 보르그": "shield",
    "'태양의 검성' 아서": "strike", "'별빛 대현자' 리아": "nova", "'심연의 사냥꾼' 카인": "volley",
  };

  /* ---------- 전투 엔진 (화면과 무관. 시험 돌리기에도 쓴다) ---------- */
  const rnd = (a, b) => a + Math.random() * (b - a);
  const deckPower = () => Math.pow(DECK_LEVEL_K, Math.floor((State.highestClearedIdx + 1) / 5));
  function heroStats(tpl, star) {
    const r = ROLE[tpl.role], k = Math.pow(STAR_K, star - 1) * deckPower();
    return { maxHp: Math.round(tpl.hp * k), ad: Math.round(tpl.atk * k), as: r.as, armor: Math.round(tpl.def * r.armorK), mr: Math.round(tpl.def * r.mrK), crit: r.crit, manaMax: r.mana, dtype: r.dtype, skill: HERO_SKILL[tpl.name] || null };
  }
  function fighter(base) { return Object.assign({ hp: base.maxHp, mana: 0, cd: rnd(0.15, 1 / base.as), stun: 0, shield: 0, haste: 0 }, base); }
  function waveEnemies(stageIdx, wave) {
    const list = Battle.buildEnemies(stageIdx, false).map(e => {
      let hp = e.maxHp, atk = e.atk, def = e.def, boss = e.isBoss, name = e.name;
      if (boss && wave < WAVES - 1) { hp /= 1.65; atk /= 1.25; def /= 1.2; boss = false; name = name.replace("👑 우두머리 ", ""); }
      return { name, hp, atk, def, boss };
    });
    const normals = list.filter(e => !e.boss);
    for (let i = 0; i < ENEMY_EXTRA[wave] && list.length < 5; i++) list.push(Object.assign({}, normals[i % normals.length]));
    return list.map((e, i) => fighter({ id: "e_" + i, side: "enemy", name: e.name, isBoss: e.boss, maxHp: Math.round(e.hp * ENEMY_HP_K[wave]), ad: Math.round(e.atk * ENEMY_ATK_K[wave]), as: e.boss ? 0.7 : 0.6, armor: Math.round(e.def * 2), mr: Math.round(e.def * 2), crit: 0.05, manaMax: e.boss ? 80 : 0, dtype: "phys", skill: e.boss ? "strike" : null }));
  }
  function lineup(boardUnits) { // 직업이 자리를 정한다. 같은 직업이면 방어력이 높은 쪽이 앞
    return boardUnits.map(u => { const s = heroStats(u.tpl, u.star); return fighter(Object.assign({ id: "a_" + u.uid, side: "ally", name: u.tpl.name, role: u.tpl.role, star: u.star }, s)); })
      .sort((a, b) => (ROLE[a.role].order - ROLE[b.role].order) || (b.armor - a.armor));
  }
  function createBattle(allies, enemies, on) { return { allies, enemies, t: 0, over: null, on: on || (() => {}) }; }
  const alive = list => list.filter(u => u.hp > 0);
  function hurt(b, src, tgt, raw, dtype, crit, isSkill) {
    const red = 100 / (100 + (dtype === "phys" ? tgt.armor : tgt.mr));
    let dmg = Math.max(1, Math.round(raw * red));
    if (tgt.shield > 0) { const ab = Math.min(tgt.shield, dmg); tgt.shield -= ab; dmg -= ab; }
    tgt.hp = Math.max(0, tgt.hp - dmg);
    if (tgt.manaMax && tgt.hp > 0) tgt.mana = Math.min(tgt.manaMax, tgt.mana + 5);
    b.on({ type: src.side === "ally" ? "atk" : "eatk", from: src.id, to: tgt.id, role: src.role, dtype, dmg, crit: !!crit, skill: !!isSkill, hp: tgt.hp, kill: tgt.hp <= 0, srcName: src.name, tgtName: tgt.name });
  }
  function cast(b, u, foes, friends) {
    const sk = u.skill, F = alive(foes); if (!F.length) return;
    b.on({ type: "cast", from: u.id, name: u.name, skill: SKILLS[sk].name });
    if (sk === "strike") { hurt(b, u, F[0], u.ad * 2.6, "phys", true, true); F[0].stun = Math.max(F[0].stun, 1); }
    else if (sk === "shield") { u.shield += Math.round(u.maxHp * 0.35); b.on({ type: "buff", to: u.id, text: "SHIELD" }); }
    else if (sk === "cleave") F.slice(0, 2).forEach(f => hurt(b, u, f, u.ad * 1.8, "phys", false, true));
    else if (sk === "rapid") { u.haste = 4; b.on({ type: "buff", to: u.id, text: "x2" }); }
    else if (sk === "volley") F.forEach(f => hurt(b, u, f, u.ad * 1.1, "phys", false, true));
    else if (sk === "execute") hurt(b, u, F.slice().sort((x, y) => x.hp - y.hp)[0], u.ad * 3.2, "phys", true, true);
    else if (sk === "bolt") hurt(b, u, F[0], u.ad * 3.0, "magic", true, true);
    else if (sk === "nova") F.forEach(f => hurt(b, u, f, u.ad * 1.3, "magic", false, true));
    else if (sk === "heal") { const t = alive(friends).sort((x, y) => x.hp / x.maxHp - y.hp / y.maxHp)[0]; const amt = Math.min(t.maxHp - t.hp, Math.round(u.ad * 3.0)); t.hp += amt; b.on({ type: "heal", from: u.id, to: t.id, amt, hp: t.hp, srcName: u.name, tgtName: t.name }); }
  }
  function act(b, u, foes, friends, dt) {
    if (u.hp <= 0) return;
    if (u.stun > 0) { u.stun -= dt; return; }
    u.cd -= dt * (u.haste > 0 ? 2 : 1); if (u.haste > 0) u.haste -= dt;
    if (u.cd > 0) return;
    const F = alive(foes); if (!F.length) return;
    u.cd += 1 / u.as;
    if (u.skill && u.mana >= u.manaMax) { u.mana = 0; cast(b, u, foes, friends); return; }
    const crit = Math.random() < u.crit;
    hurt(b, u, F[0], u.ad * rnd(0.9, 1.1) * (crit ? 1.5 : 1), u.dtype, crit, false);
    if (u.manaMax) u.mana = Math.min(u.manaMax, u.mana + 10);
  }
  function step(b, dt) {
    if (b.over) return;
    b.t += dt;
    b.allies.forEach(u => act(b, u, b.enemies, b.allies, dt));
    b.enemies.forEach(u => act(b, u, b.allies, b.enemies, dt));
    if (!alive(b.enemies).length) b.over = "win"; else if (!alive(b.allies).length || b.t >= TIME_LIMIT) b.over = "lose";
  }

  /* ---------- 원정 상태 ---------- */
  let run = null, uidSeq = 1, raf = 0, lastT = 0, acc = 0, uiAcc = 0;
  const cap = () => BOARD_CAP[run.wave];
  function buildDeck() {
    const deck = [];
    for (const [star, list] of Object.entries(HERO_TEMPLATES)) list.forEach(tpl => { for (let i = 0; i < COPIES[star]; i++) deck.push({ cost: +star, tpl }); });
    return deck;
  }
  function drawShop() {
    run.shop.forEach(c => { if (c) run.deck.push(c); });
    run.shop = [];
    const w = ODDS[run.wave];
    for (let i = 0; i < 5; i++) {
      const avail = [1, 2, 3, 4, 5].filter(c => w[c - 1] > 0 && run.deck.some(d => d.cost === c));
      if (!avail.length) { run.shop.push(null); continue; }
      let r = Math.random() * avail.reduce((a, c) => a + w[c - 1], 0), cost = avail[0];
      for (const c of avail) { if ((r -= w[c - 1]) < 0) { cost = c; break; } }
      const pool = run.deck.map((d, j) => d.cost === cost ? j : -1).filter(j => j >= 0);
      run.shop.push(run.deck.splice(pool[Math.floor(Math.random() * pool.length)], 1)[0]);
    }
  }
  const owned = () => run.board.concat(run.bench);
  function mergeAll() {
    for (;;) {
      const groups = {}; owned().forEach(u => { if (u.star < 3) (groups[u.tpl.name + "|" + u.star] = groups[u.tpl.name + "|" + u.star] || []).push(u); });
      const g = Object.values(groups).find(x => x.length >= 3); if (!g) return;
      const three = g.slice(0, 3), keep = three.find(u => run.board.includes(u)) || three[0];
      three.filter(u => u !== keep).forEach(u => { run.board = run.board.filter(x => x !== u); run.bench = run.bench.filter(x => x !== u); });
      keep.star++; say(`✨ ${keep.tpl.name} 3장이 합쳐져 ${"★".repeat(keep.star)} 이 되었다!`);
    }
  }
  function canHold(card) { // 자리가 없어도, 사면 바로 합쳐지는 카드는 살 수 있다
    if (run.board.length < cap() || run.bench.length < BENCH_CAP) return true;
    return owned().filter(u => u.tpl.name === card.tpl.name && u.star === 1).length >= 2;
  }
  function say(msg) { run.log.unshift(msg); if (run.log.length > 40) run.log.pop(); }

  /* ---------- 행동 ---------- */
  function start(stageIdx) {
    if (Battle.active || run) return;
    run = { idx: stageIdx, wave: 0, gold: START_GOLD, deck: buildDeck(), shop: [], board: [], bench: [], phase: "prep", battle: null, log: [], speed: 1, result: null, sel: null };
    drawShop();
    say(`🃏 덱 원정 시작. 덱 ${run.deck.length + 5}장, 자금 ${run.gold}G. 전투는 ${WAVES}번.`);
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
    document.getElementById("battle-view").classList.add("hidden");
    document.getElementById("deck-view").classList.remove("hidden");
    document.body.classList.add("dk-open"); document.documentElement.classList.add("dk-open"); previewSig = null;
    document.getElementById("btn-next-day").disabled = true;
    window.BattleFX?.stop();
    render();
  }
  function buy(i) {
    const c = run.shop[i]; if (run.phase !== "prep" || !c || run.gold < c.cost || !canHold(c)) return;
    run.gold -= c.cost; run.shop[i] = null;
    const u = { uid: uidSeq++, tpl: c.tpl, cost: c.cost, star: 1 };
    if (run.board.length < cap()) run.board.push(u); else run.bench.push(u);
    mergeAll(); render();
  }
  function reroll() { if (run.phase !== "prep" || run.gold < REROLL_COST) return; run.gold -= REROLL_COST; drawShop(); render(); }
  function toggle(uid) {
    if (run.phase !== "prep") return;
    const onBoard = run.board.find(u => u.uid === uid), onBench = run.bench.find(u => u.uid === uid);
    if (onBoard && run.bench.length < BENCH_CAP) { run.board = run.board.filter(u => u !== onBoard); run.bench.push(onBoard); }
    else if (onBench && run.board.length < cap()) { run.bench = run.bench.filter(u => u !== onBench); run.board.push(onBench); }
    render();
  }
  function sell(uid) {
    if (run.phase !== "prep") return;
    const u = owned().find(x => x.uid === uid); if (!u) return;
    const n = Math.pow(3, u.star - 1);
    run.board = run.board.filter(x => x !== u); run.bench = run.bench.filter(x => x !== u);
    run.gold += u.cost * n; for (let i = 0; i < n; i++) run.deck.push({ cost: u.cost, tpl: u.tpl });
    render();
  }
  function select(uid) { if (run.phase !== "prep") return; run.sel = run.sel === uid ? null : uid; render(); }
  function moveSel() { if (run.sel != null) toggle(run.sel); }
  function sellSel() { if (run.sel != null) sell(run.sel); }
  function fight() {
    if (run.phase !== "prep" || !run.board.length) return;
    run.shop.forEach(c => { if (c) run.deck.push(c); }); run.shop = [];
    const allies = lineup(run.board), enemies = waveEnemies(run.idx, run.wave);
    run.battle = createBattle(allies, enemies, onEvent); run.phase = "fight"; run.sel = null; previewSig = null;
    say(`⚔️ ${run.wave + 1}번째 전투 시작. 아군 ${allies.length}명, 적 ${enemies.length}마리.`);
    window.BattleFX?.begin({ canvasId: "dk-stage", keepOrder: true, mode: "HUNT", allies: allies.map(u => ({ id: u.id.slice(2), role: u.role, star: u.star, hp: u.hp, maxHp: u.maxHp })), enemies: enemies.map(e => ({ id: e.id, name: e.name, isBoss: e.isBoss, hp: e.hp, maxHp: e.maxHp })) });
    render(); lastT = performance.now(); acc = 0; uiAcc = 0; if (!raf) raf = requestAnimationFrame(loop);
  }
  function onEvent(ev) {
    if (ev.type === "cast") { say(`💥 ${ev.name}의 ${ev.skill}!`); return; }
    if (ev.type === "atk" || ev.type === "eatk") {
      if (ev.skill || ev.kill) say(`${ev.type === "atk" ? "⚔️" : "🩸"} ${ev.srcName} → ${ev.tgtName} ${ev.dmg} 피해${ev.kill ? " (쓰러뜨림)" : ""}`);
      // 무대 연출: 물리 스킬과 치명타는 큰 타격, 마법은 마력탄, 궁수는 화살
      const role = ev.type === "atk" ? (ev.dtype === "magic" ? "마법사" : ev.role) : undefined;
      window.BattleFX?.play({ type: ev.type, role, from: ev.from, to: ev.to, dmg: ev.dmg, crit: ev.crit, hp: ev.hp, kill: ev.kill });
    } else if (ev.type === "heal") { say(`💚 ${ev.srcName} → ${ev.tgtName} 체력 +${ev.amt}`); window.BattleFX?.play({ type: "heal", to: ev.to, amt: ev.amt, hp: ev.hp }); }
    else if (ev.type === "buff") window.BattleFX?.play(ev);
  }
  function loop(now) {
    raf = 0; if (!run || run.phase !== "fight") return;
    const dt = Math.min(0.1, (now - lastT) / 1000) * run.speed; lastT = now; acc += dt; uiAcc += dt;
    while (acc >= 0.05 && !run.battle.over) { step(run.battle, 0.05); acc -= 0.05; }
    if (run.battle.over) { finishWave(); return; }
    if (uiAcc >= 0.12) { uiAcc = 0; renderFightBars(); }
    raf = requestAnimationFrame(loop);
  }
  function finishWave() {
    const won = run.battle.over === "win";
    window.BattleFX?.end(won);
    if (!won) { run.phase = "over"; run.result = "fail"; say(run.battle.t >= TIME_LIMIT ? "⌛ 시간 안에 끝내지 못했다. 원정 실패." : "💀 전열이 무너졌다. 원정 실패."); Game.addLog(`🃏 덱 원정 '${Game.stageIdxToLabel(run.idx)}' 실패.`, "danger"); render(); return; }
    if (run.wave < WAVES - 1) { run.phase = "between"; say(`✅ ${run.wave + 1}번째 전투 승리! 자금 +${WAVE_GOLD}G.`); render(); return; }
    // 원정 성공: 보상은 덕운의 사냥터 규칙을 그대로 따른다
    let gold = 45 + run.idx * 26, fame = 5 + Math.floor(run.idx / 2); const first = run.idx > State.highestClearedIdx;
    if (first) { State.highestClearedIdx = run.idx; gold += Math.round(gold * 0.8); fame += 10 + Math.floor(run.idx / 2) * 3; }
    State.gold += gold; State.fame += fame; run.phase = "over"; run.result = "clear"; run.reward = { gold, fame, first };
    say(`🚩 원정 성공! 골드 +${gold}G, 명성 +${fame}${first ? " (최초 개척 보너스 포함)" : ""}`);
    Game.addLog(`🃏 덱 원정 '${Game.stageIdxToLabel(run.idx)}' ${first ? "최초 개척" : "토벌"} 성공! (+${gold}G, 명성 +${fame})`, "gold");
    render();
  }
  function nextWave() { if (run.phase !== "between") return; run.wave++; run.gold += WAVE_GOLD; run.phase = "prep"; run.battle = null; window.BattleFX?.stop(); drawShop(); render(); }
  function toggleSpeed() { run.speed = run.speed === 1 ? 2 : 1; render(); }
  function exit() {
    if (!run || run.phase === "fight") return;
    if (run.phase !== "over" && !confirm("원정을 포기할까요? 이번 원정에서 모은 것은 사라집니다.")) return;
    run = null; window.BattleFX?.stop(); document.body.classList.remove("dk-open"); document.documentElement.classList.remove("dk-open");
    document.getElementById("deck-view").classList.add("hidden");
    document.getElementById("btn-next-day").disabled = false;
    UI.switchTab("tab-hunt");
  }

  /* ---------- 화면: 스크롤 없는 한 화면 (가로가 넓으면 2단, 좁으면 세로로 쌓는다) ---------- */
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const CSS = `
html.dk-open,body.dk-open{overflow:hidden}
#deck-view:not(.hidden){position:fixed;inset:0;z-index:60;height:100vh;height:100dvh;box-sizing:border-box;margin:0;
  padding:6px max(8px,calc((100vw - 1180px)/2)) calc(6px + env(safe-area-inset-bottom));
  background:#0b1020;color:#e2e8f0;font-size:11px;line-height:1.25;overflow:hidden;overscroll-behavior:contain;touch-action:manipulation;
  display:grid;gap:6px;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto auto auto auto minmax(0,1fr);
  grid-template-areas:"head" "stage" "units" "info" "shop" "log"}
#deck-view *{box-sizing:border-box}
#dk-main{display:contents}
#dk-head{grid-area:head;display:flex;align-items:center;gap:6px;min-width:0;white-space:nowrap}
#dk-head .dk-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;font-weight:700;color:#fde68a;font-size:13px}
#dk-head .dk-gold{color:#fde047;font-weight:700;font-size:13px}
#dk-time{color:#94a3b8;min-width:2.6em;text-align:right}
.dk-hbtn{padding:6px 10px;border-radius:8px;font-size:11px;font-weight:700}
#dk-stagebox{grid-area:stage;align-self:start;position:relative;width:100%;aspect-ratio:320/132;min-height:92px;max-height:25vh;max-height:25dvh;background:#0f1222;border:1px solid #1e293b;border-radius:8px;overflow:hidden}
#dk-stage{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated;image-rendering:crisp-edges}
#dk-units{grid-area:units;min-width:0;min-height:0;display:flex;flex-direction:column;gap:3px}
.dk-lab{font-weight:700;font-size:10px;display:flex;justify-content:space-between;gap:6px;white-space:nowrap;overflow:hidden}
.dk-lab>span:last-child{font-weight:400;color:#64748b;overflow:hidden;text-overflow:ellipsis}
.dk-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:34px;gap:4px}
.dk-chip{display:block;width:100%;height:100%;min-width:0;border-width:1px;border-style:solid;border-radius:6px;padding:3px 5px;text-align:left;overflow:hidden}
.dk-plain{background:#111827;border-color:#334155;color:#e2e8f0}
.dk-chip.sel{outline:2px solid #fbbf24;outline-offset:-1px}
.dk-chip.empty{border-style:dashed;border-color:#334155;color:#475569;background:transparent;display:flex;align-items:center;justify-content:center;font-size:10px}
.dk-chip.dead{opacity:.35}
.dk-n{font-weight:700;display:flex;justify-content:space-between;gap:4px;white-space:nowrap;overflow:hidden}
.dk-n>span:first-child{overflow:hidden;text-overflow:ellipsis;min-width:0}
.dk-s{font-size:10px;opacity:.78;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dk-bar{height:5px;background:#020617;border-radius:3px;overflow:hidden;margin-top:3px}
.dk-bar>i{display:block;height:100%}
.dk-bar.mp{height:3px;margin-top:2px}
#dk-info{grid-area:info;min-width:0;min-height:62px;display:flex;flex-direction:column;gap:3px;justify-content:center;overflow:hidden}
.dk-line{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dk-two{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:#94a3b8}
.dk-sel{display:flex;gap:6px;align-items:center;min-width:0}
.dk-sel>div{flex:1;min-width:0}
.dk-sbtn{padding:8px 9px;border-radius:8px;font-size:11px;font-weight:700;white-space:nowrap}
#dk-shop{grid-area:shop;min-width:0;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px}
.dk-card{min-width:0;height:66px;border-width:1px;border-style:solid;border-radius:6px;padding:3px 5px;text-align:left;overflow:hidden;display:flex;flex-direction:column;gap:1px}
.dk-card:disabled{opacity:.45}
.dk-card.empty{border-style:dashed;border-color:#334155;color:#475569;align-items:center;justify-content:center}
.dk-nm{font-weight:700;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:keep-all}
.dk-wide,.dk-xwide{display:none}
.dk-acts{grid-column:1/-1;display:flex;gap:6px;align-items:center;min-width:0}
.dk-grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#94a3b8}
.dk-btn{border-radius:8px;padding:9px 14px;font-weight:700;font-size:12px;white-space:nowrap}
#dk-logbox{grid-area:log;min-height:0;overflow-y:auto;background:rgba(2,6,23,.7);border:1px solid #1e293b;border-radius:8px;padding:4px 8px;color:#cbd5e1}
@media (orientation:portrait) and (max-height:620px){#dk-logbox{display:none}}
@media (orientation:portrait) and (min-height:720px){.dk-grid{grid-auto-rows:40px}.dk-card{height:74px}#dk-stagebox{max-height:28vh;max-height:28dvh}}
@media (orientation:landscape) and (min-width:560px){
  #deck-view:not(.hidden){grid-template-columns:minmax(0,1.12fr) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto;grid-template-areas:"head head" "main units" "shop shop"}
  #dk-main{grid-area:main;display:flex;flex-direction:column;gap:6px;min-width:0;min-height:0}
  #dk-stagebox{flex:0 1 auto;min-height:92px;max-height:none;align-self:auto}
  #dk-info{flex:none}
  #dk-logbox{flex:1 1 0}
  #dk-shop{grid-template-columns:repeat(5,minmax(0,1fr)) auto}
  .dk-acts:not(.dk-full){grid-column:auto;flex-direction:column;align-items:stretch;justify-content:center;gap:4px}
  .dk-acts:not(.dk-full) .dk-grow{display:none}
  .dk-acts:not(.dk-full) .dk-btn{padding:7px 12px}
  .dk-wide{display:block}
}
@media (orientation:landscape) and (max-height:480px){#dk-logbox{display:none}}
@media (orientation:landscape) and (min-width:900px) and (min-height:600px){
  #deck-view:not(.hidden){font-size:13px;gap:8px}
  .dk-lab,.dk-s{font-size:11px}
  .dk-grid{grid-auto-rows:48px;gap:6px}
  .dk-chip{padding:6px 8px}
  .dk-card{height:104px;padding:6px 8px}
  .dk-xwide{display:block;white-space:normal}
  .dk-acts:not(.dk-full) .dk-btn{padding:12px 18px}
}`;
  { const st = document.createElement("style"); st.id = "dk-css"; st.textContent = CSS; document.head.appendChild(st); document.body.appendChild($("deck-view")); }

  /* ---------- 도트 무대가 안 뜰 때: 빈 상자로 두지 않고 이유를 적어 준다 ---------- */
  const fxErrors = [];
  window.addEventListener("error", e => {
    const t = e.target;
    if (t && t.tagName === "SCRIPT") { if (/battlefx|pixelfx/.test(t.src || "")) fxErrors.push("파일을 읽지 못함: " + (t.src || "").split("/").pop().split("?")[0]); }
    else if (e.message && /battlefx|pixelfx/.test(e.filename || "")) fxErrors.push(e.message + " @" + (e.filename || "").split("/").pop().split("?")[0] + ":" + e.lineno);
  }, true);
  function stageNote() {
    let why = "";
    if (location.protocol === "file:") why = "파일을 직접 열면 도트 무대가 나오지 않습니다. github.io 주소로 열어 주세요.";
    else if (fxErrors.length) why = fxErrors.slice(-2).join(" / ");
    else if (!window.BattleFX && document.readyState === "complete") why = "무대 모듈이 실행되지 않았습니다.";
    ["dk-stage", "bt-stage"].forEach(id => {
      const cv = document.getElementById(id), box = cv && cv.parentElement; if (!box) return;
      let n = box.querySelector(".fx-note");
      if (!why) { if (n) n.remove(); return; }
      if (!n) { n = document.createElement("div"); n.className = "fx-note"; n.style.cssText = "position:absolute;left:6px;right:6px;top:6px;z-index:2;font-size:11px;line-height:1.35;color:#fecaca;background:rgba(2,6,23,.9);border:1px solid #7f1d1d;border-radius:6px;padding:5px 7px;word-break:break-all;text-align:left"; if (getComputedStyle(box).position === "static") box.style.position = "relative"; box.appendChild(n); }
      n.textContent = "⚠ 도트 무대를 불러오지 못했습니다. " + why + " [" + location.host + " · " + navigator.userAgent.replace("Mozilla/5.0 ", "").slice(0, 120) + "]";
    });
  }
  window.addEventListener("load", () => setTimeout(() => { stageNote(); if (run && run.phase === "prep") previewStage(); }, 2500));

  const bars = f => `<div class="dk-bar dk-hpbar"><i style="width:${pct(f.hp / f.maxHp)}%;background:${f.side === "ally" ? "#10b981" : "#dc2626"}"></i></div>${f.manaMax ? `<div class="dk-bar mp dk-mpbar"><i style="width:${pct(f.mana / f.manaMax)}%;background:#0ea5e9"></i></div>` : ""}`;
  const pct = x => Math.max(0, Math.min(100, Math.round(x * 100)));
  const emptyChip = text => `<div class="dk-chip empty">${text}</div>`;
  const lineupOrder = list => list.slice().sort((a, b) => (ROLE[a.tpl.role].order - ROLE[b.tpl.role].order) || (b.tpl.def - a.tpl.def));
  function unitChip(u) {
    const sk = SKILLS[HERO_SKILL[u.tpl.name]];
    return `<button onclick="DeckRun.select(${u.uid})" class="dk-chip ${STAR_COLORS[u.cost]} ${run.sel === u.uid ? "sel" : ""}">
      <div class="dk-n"><span>${"★".repeat(u.star)} ${esc(u.tpl.name)}</span></div>
      <div class="dk-s">${u.tpl.role}${sk ? " · " + sk.name : ""}</div></button>`;
  }
  function fighterChip(f) {
    return `<div class="dk-chip dk-plain ${f.hp <= 0 ? "dead" : ""}" data-fid="${f.id}">
      <div class="dk-n"><span style="color:${f.side === "ally" ? "#fef3c7" : (f.isBoss ? "#fca5a5" : "#e2e8f0")}">${f.star ? "★".repeat(f.star) + " " : ""}${esc(f.name)}</span><span class="dk-hp" style="color:${f.side === "ally" ? "#6ee7b7" : "#fca5a5"}">${f.hp <= 0 ? "✕" : f.hp}</span></div>${bars(f)}</div>`;
  }
  const pad = (cells, n, text) => cells.concat(Array(Math.max(0, n - cells.length)).fill(emptyChip(text || ""))).join("");
  const logLines = n => run.log.slice(0, n).map(l => `<div class="dk-line">${esc(l)}</div>`).join("");
  function renderFightBars() {
    const b = run.battle; if (!b) return;
    b.allies.concat(b.enemies).forEach(f => {
      const el = document.querySelector(`[data-fid="${f.id}"]`); if (!el) return;
      el.classList.toggle("dead", f.hp <= 0);
      el.querySelector(".dk-hp").textContent = f.hp <= 0 ? "✕" : f.hp + (f.shield > 0 ? `+${f.shield}` : "");
      el.querySelector(".dk-hpbar>i").style.width = pct(f.hp / f.maxHp) + "%";
      const mp = el.querySelector(".dk-mpbar>i"); if (mp) mp.style.width = pct(f.mana / f.manaMax) + "%";
    });
    const t = $("dk-time"); if (t) t.textContent = `${Math.max(0, Math.ceil(TIME_LIMIT - b.t))}초`;
    $("dk-info").innerHTML = logLines(4); $("dk-logbox").innerHTML = logLines(40);
  }
  let previewSig = null;
  function previewStage() { // 준비 중에도 무대에 지금 전열과 다음 적을 세워 둔다
    const sig = run.wave + ":" + lineupOrder(run.board).map(u => u.uid + "." + u.star).join(",");
    if (sig === previewSig || !window.BattleFX) return; previewSig = sig;
    const allies = lineup(run.board), enemies = waveEnemies(run.idx, run.wave);
    window.BattleFX.begin({ canvasId: "dk-stage", keepOrder: true, mode: "HUNT", allies: allies.map(u => ({ id: u.id.slice(2), role: u.role, star: u.star, hp: u.hp, maxHp: u.maxHp })), enemies: enemies.map(e => ({ id: e.id, name: e.name, isBoss: e.isBoss, hp: e.hp, maxHp: e.maxHp })) });
  }
  function render() {
    if (!run) return;
    const ph = run.phase, fighting = ph === "fight", P = deckPower();
    if (!owned().some(u => u.uid === run.sel)) run.sel = null;
    $("dk-head").innerHTML = `<div class="dk-title">🃏 ${esc(Game.stageIdxToLabel(run.idx))} · 전투 ${run.wave + 1}/${WAVES}</div>
      <span class="dk-gold">💰 ${run.gold}G</span>${fighting ? `<span id="dk-time">${TIME_LIMIT}초</span>` : ""}
      <button onclick="DeckRun.toggleSpeed()" class="btn-iron dk-hbtn">⏩ ${run.speed}x</button>
      ${fighting ? "" : `<button onclick="DeckRun.exit()" class="btn-crimson dk-hbtn">${ph === "over" ? "귀환" : "포기"}</button>`}`;

    if (ph === "prep") {
      const c = cap(), board = lineupOrder(run.board), cells = [];
      for (let i = 0; i < 6; i++) cells.push(board[i] ? unitChip(board[i]) : i < c ? emptyChip("빈 자리") : emptyChip(`🔒 전투 ${BOARD_CAP.findIndex(x => x > i) + 1}부터`));
      $("dk-units").innerHTML = `<div class="dk-lab"><span style="color:#7dd3fc">🛡️ 전장 ${run.board.length}/${c} (앞줄부터)</span><span>전사 → 궁수 → 마법사 → 사제</span></div><div class="dk-grid">${cells.join("")}</div>
        <div class="dk-lab"><span style="color:#cbd5e1">🪑 대기석 ${run.bench.length}/${BENCH_CAP}</span><span>같은 영웅 3장 = ★ (체력·공격 ×${STAR_K})</span></div><div class="dk-grid">${pad(run.bench.map(unitChip), BENCH_CAP)}</div>`;

      const next = waveEnemies(run.idx, run.wave), groups = {}; next.forEach(e => { groups[e.name] = (groups[e.name] || 0) + 1; });
      const rng = (k) => { const v = next.map(e => e[k]), a = Math.min(...v), z = Math.max(...v); return a === z ? a : `${a}~${z}`; };
      let info = `<div class="dk-line"><b style="color:#fca5a5">👹 다음 적 ${next.length}마리</b> <span style="color:#94a3b8">체력 ${rng("maxHp")} · 공격 ${rng("ad")} ·</span> ${Object.entries(groups).map(([n, k]) => esc(n) + (k > 1 ? "×" + k : "")).join(", ")}</div>`;
      const u = owned().find(x => x.uid === run.sel);
      if (u) {
        const s = heroStats(u.tpl, u.star), sk = SKILLS[s.skill], onBoard = run.board.includes(u), canMove = onBoard ? run.bench.length < BENCH_CAP : run.board.length < c;
        info += `<div class="dk-sel"><div><div class="dk-line"><b style="color:#fde68a">${"★".repeat(u.star)} ${esc(u.tpl.name)}</b> ${u.tpl.role} · ${u.cost}코 · 체력 ${s.maxHp} · 공격 ${s.ad}</div>
          <div class="dk-two">${sk ? `<b style="color:#7dd3fc">${sk.name}</b> ${sk.desc}` : ""}</div></div>
          <button onclick="DeckRun.moveSel()" ${canMove ? "" : "disabled"} class="btn-iron dk-sbtn">${onBoard ? "↓ 대기석" : (canMove ? "↑ 전장" : "전장 가득")}</button>
          <button onclick="DeckRun.sellSel()" class="btn-crimson dk-sbtn">판매 +${u.cost * Math.pow(3, u.star - 1)}G</button></div>`;
      } else info += `<div class="dk-two">영웅을 누르면 스킬 설명과 이동·판매 버튼이 나온다. 전투마다 자금 +${WAVE_GOLD}G, 전장 인원 ${BOARD_CAP.join(" → ")}명.${P > 1 ? ` 개척 보정으로 덱 전체 ×${P.toFixed(2)}.` : ""}</div>`;
      $("dk-info").innerHTML = info;

      $("dk-shop").style.display = "";
      $("dk-shop").innerHTML = run.shop.map((cd, i) => {
        if (!cd) return `<div class="dk-card empty">구매함</div>`;
        const s = heroStats(cd.tpl, 1), sk = SKILLS[s.skill], have = owned().filter(x => x.tpl.name === cd.tpl.name && x.star === 1).length, ok = run.gold >= cd.cost && canHold(cd);
        return `<button onclick="DeckRun.buy(${i})" ${ok ? "" : "disabled"} class="dk-card ${STAR_COLORS[cd.cost]}">
          <div class="dk-n"><span>${cd.cost}G · ${cd.tpl.role}</span>${have ? `<span style="color:#fcd34d">${have}/3</span>` : ""}</div>
          <div class="dk-nm">${esc(cd.tpl.name)}</div>
          <div class="dk-s">${sk ? sk.name : ""}</div>
          <div class="dk-s dk-wide">체력 ${s.maxHp} · 공격 ${s.ad}</div>
          <div class="dk-s dk-xwide">${sk ? sk.desc : ""}</div></button>`;
      }).join("") + `<div class="dk-acts"><span class="dk-grow">🛒 덱에 남은 카드 ${run.deck.length}장</span>
        <button onclick="DeckRun.reroll()" ${run.gold < REROLL_COST ? "disabled" : ""} class="btn-iron dk-btn">🔄 리롤 ${REROLL_COST}G</button>
        <button onclick="DeckRun.fight()" ${run.board.length ? "" : "disabled"} class="btn-gold dk-btn">⚔️ 전투 시작</button></div>`;
      previewStage();
    } else {
      const b = run.battle;
      $("dk-units").innerHTML = `<div class="dk-lab"><span style="color:#7dd3fc">🛡️ 아군 (앞줄부터)</span><span>초록 체력 · 파랑 마나</span></div><div class="dk-grid">${pad(b.allies.map(fighterChip), 6)}</div>
        <div class="dk-lab"><span style="color:#fca5a5">👹 적</span><span></span></div><div class="dk-grid">${pad(b.enemies.map(fighterChip), 6)}</div>`;
      $("dk-info").innerHTML = logLines(4);
      const shop = $("dk-shop"); shop.style.display = fighting ? "none" : "";
      if (ph === "between") shop.innerHTML = `<div class="dk-acts dk-full"><span class="dk-grow" style="color:#86efac">✅ ${run.wave + 1}번째 전투 승리</span><button onclick="DeckRun.nextWave()" class="btn-gold dk-btn">다음 전투 준비 (+${WAVE_GOLD}G · 전장 ${BOARD_CAP[run.wave + 1]}명)</button></div>`;
      else if (ph === "over") shop.innerHTML = `<div class="dk-acts dk-full"><span class="dk-grow" style="color:${run.result === "clear" ? "#fde68a" : "#fca5a5"};font-weight:700;font-size:12px">${run.result === "clear" ? `🚩 원정 성공! 골드 +${run.reward.gold}G · 명성 +${run.reward.fame}${run.reward.first ? " (최초 개척)" : ""}` : "💀 원정 실패 (덱 원정에서는 영웅을 잃지 않는다)"}</span><button onclick="DeckRun.exit()" class="btn-gold dk-btn">성으로 귀환</button></div>`;
      else shop.innerHTML = "";
    }
    $("dk-logbox").innerHTML = logLines(40);
    stageNote();
    UI.renderHeaderAndSidebar();
  }

  /* ---------- 균형 시험용: 화면 없이 원정을 n번 돌려 성공률을 본다 ---------- */
  function simulate(stageIdx, n) {
    let clear = 0; const waveWins = [0, 0, 0];
    for (let k = 0; k < n; k++) {
      const r = { wave: 0, gold: START_GOLD, deck: buildDeck(), shop: [], board: [], bench: [], log: [] }; const saved = run; run = r; let ok = true;
      for (let w = 0; w < WAVES && ok; w++) {
        r.wave = w; if (w) r.gold += WAVE_GOLD; drawShop();
        for (let pass = 0; pass < 6; pass++) { // 살 수 있는 것은 비싼 것부터 사고, 돈이 남으면 리롤
          r.shop.map((c, i) => ({ c, i })).filter(x => x.c).sort((a, b) => b.c.cost - a.c.cost).forEach(({ c, i }) => { if (r.gold >= c.cost && canHold(c)) { r.gold -= c.cost; r.shop[i] = null; const u = { uid: uidSeq++, tpl: c.tpl, cost: c.cost, star: 1 }; (r.board.length < cap() ? r.board : r.bench).push(u); mergeAll(); } });
          const all = owned().sort((a, b) => (b.star * 10 + b.cost) - (a.star * 10 + a.cost)); r.board = all.slice(0, cap()); r.bench = all.slice(cap());
          if (r.gold >= REROLL_COST + 1) { r.gold -= REROLL_COST; drawShop(); } else break;
        }
        r.shop.forEach(c => { if (c) r.deck.push(c); }); r.shop = [];
        const b = createBattle(lineup(r.board), waveEnemies(stageIdx, w)); while (!b.over) step(b, 0.05);
        if (b.over === "win") waveWins[w]++; else ok = false;
      }
      if (ok) clear++; run = saved;
    }
    return { clear: clear / n, waveWins: waveWins.map(x => x / n) };
  }

  /* ---------- 사냥터에 버튼 달기 ---------- */
  const origHunt = UI.renderHuntTab.bind(UI);
  UI.renderHuntTab = function () {
    origHunt();
    document.querySelectorAll('#substage-list button[onclick^="Battle.startHunt("]').forEach(btn => {
      const idx = +btn.getAttribute("onclick").match(/\d+/)[0], b = document.createElement("button");
      b.className = "btn-iron px-4 py-2 rounded-lg text-xs"; b.textContent = "🃏 덱 원정 (시험)"; b.disabled = btn.disabled; b.onclick = () => DeckRun.start(idx);
      const wrap = document.createElement("div"); wrap.className = "flex flex-wrap gap-2"; btn.parentNode.insertBefore(wrap, btn); wrap.appendChild(btn); wrap.appendChild(b);
    });
  };
  const origSwitch = UI.switchTab.bind(UI);
  UI.switchTab = function (tabId) { if (run) return; origSwitch(tabId); };

  window.DeckRun = { start, buy, reroll, toggle, sell, select, moveSel, sellSel, fight, nextWave, toggleSpeed, exit, simulate, _rules: { WAVES, BOARD_CAP, ODDS, COPIES, SKILLS, ROLE } };
})();
