// Model-invariance test: the display level must never change the simulation.
// Run with `npm test` (Node 22+ and Google Chrome; set CHROME to its binary if it is not in the default place).
//
// 1. Every Chapter 5 trap scenario (a fixed decision vector and event policy) is played at all three levels: the
//    ledger values, the event outcomes and the run seeds must be identical.
// 2. While the engine plays, the level is never read (G.carry.level is a counting getter).
// 3. The forecast never reads the level, never builds the decision-vector seed (decisionVector) or touches
//    Math.random, gives the same result at every level, and leaves the decisions unchanged.
// 4. The same scenarios played through the semester plan page with the level's gating: each decision group opens
//    in its level's fixed semester whatever the incidents, rendering never changes the plan, the engine never reads the level,
//    and the plans handed to the engine and the results are identical at every level.
// 6. Kitchen finances: in every trap semester (at every level, through the plan page), the plan page's forecast
//    (financeForecast) gives the same cost lines the engine charges (ctx.kcost, less a new certificate), and in every
//    semester nothing disrupted (no lost or shelf-pack days, no price event, no flooded kitchen, no new certificate, no
//    sweep or "who eats" request: the forecast never sees events, A9) the
//    same income, costs and net as the ledger.
// 5. Reproducibility: every trap scenario gives the identical run cold (a fresh page per trap) and after two different
//    warm-ups in one page (the traps on 50 salted seeds; Stage 1 autoplay), so the same decisions always
//    give the same run, however long the page has been running.
// 7. Header ledger: every trap scenario is played through the real Run screen, at every step of every semester's run
//    (its start, each event popup, the end card), the header still shows the previous semester's ledger (note,
//    scores, chips, the kitchen-finances panel and the area counters), whether or not a popup comes up; once the end card is closed it shows this semester's.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
}[process.platform] || 'google-chrome';

// Runs inside the page. Returns a list of failures (empty = pass) and some counts for the report.
const IN_PAGE = async () => {
  const fail = [], LEVELS = ['beginner', 'intermediate', 'advanced'];
  const M = window.MBG;
  // A counting getter on the level: any read while the engine runs is a failure.
  let reads = 0, value = null;
  const trapLevel = () => { const c = M.G.carry; delete c.level; Object.defineProperty(c, 'level', { configurable: true, enumerable: true, get() { reads++; return value; }, set(v) { value = v; } }); };

  // 1–2. Trap scenarios at every level.
  const runs = {};
  for (const lv of LEVELS) {
    trapLevel(); value = lv; reads = 0;
    runs[lv] = {};
    for (const [k, scn] of Object.entries(M.SCENARIOS)) {
      const r = M.autoplay(scn);
      const G = M.G;
      // The case moment: the sweep and the first "who eats" request come in Semester 2, never in Semester 1.
      const who = G.eventLog.filter(e => e.type === 'whoeats');
      if (G.world.sweepY !== 2) fail.push(`scenario "${k}": the sweep is in Semester ${G.world.sweepY}`);
      if (!who.length || who[0].y !== 2 || who.some(e => e.y < 2)) fail.push(`scenario "${k}": the first request is in Semester ${who.length ? who[0].y : 'none'}`);
      runs[lv][k] = JSON.stringify({ r, ledger: G.results.map(c => c.ledger), seeds: G.results.map(c => c.seed),
        events: G.eventLog, incidents: G.results.map(c => c.incidents) });
    }
    if (reads) fail.push(`engine read the level ${reads} time(s) while playing the scenarios at "${lv}"`);
  }
  for (const k of Object.keys(M.SCENARIOS)) for (const lv of LEVELS.slice(1))
    if (runs[lv][k] !== runs.beginner[k]) fail.push(`scenario "${k}": results differ between beginner and ${lv}`);

  // 3. Forecast: the set-up pages and a semester plan.
  const spy = { dv: 0, rnd: 0 };
  const dv0 = window.decisionVector, rnd0 = Math.random;
  const forecasts = {};
  for (const lv of LEVELS) {
    trapLevel(); value = lv;
    M.startChapter(5);  // the three semesters with this level's pre-fill, then the same decisions for every level
    const G = M.G;
    if (!G.dec.menu.every(d => d.m === null)) fail.push(`the week does not start empty at "${lv}"`);  // no meal pre-selected
    reads = 0; if (window.forecast() !== null) fail.push(`forecast ran on an empty week at "${lv}"`);
    Object.assign(G.dec, JSON.parse(JSON.stringify({ fleet: 4,
      menu: [{ m: 'M2', a: 'cutFruit' }, { m: 'M1', a: 'none' }, { m: 'M3', a: 'none' }, { m: 'M5', a: 'sambal' }, { m: 'M7', a: 'none' }], delivery: { batch: 'single', lastRun: 'farthest' } })));
    const out = [];
    window.decisionVector = (...a) => { spy.dv++; return dv0(...a); };
    Math.random = () => { spy.rnd++; return rnd0(); };
    try {
      for (const day of [0, 3]) {
        G.ui.activeRun = day; const before = JSON.stringify(G.dec);
        reads = 0; out.push(window.forecast());
        if (reads) fail.push(`forecast read the level at "${lv}"`);
        if (JSON.stringify(G.dec) !== before) fail.push(`forecast changed the decisions at "${lv}"`);
      }
      // The meter's schools on each run add up to the run's portions (runSchools splits a school across runs).
      for (const f of out) { const sch = window.runSchools(f.rows, f.lastRun);
        f.rows.forEach((r, i) => { const n = (sch[i] || []).reduce((t, x) => t + x.n, 0); if (n !== r.portions) fail.push(`run ${i + 1} lists ${n} children for ${r.portions} portions at "${lv}"`); }); }
    } finally { window.decisionVector = dv0; Math.random = rnd0; }
    forecasts[lv] = JSON.stringify(out);
  }
  if (spy.dv) fail.push(`forecast built the decision-vector seed ${spy.dv} time(s)`);
  if (spy.rnd) fail.push(`forecast called Math.random ${spy.rnd} time(s)`);
  for (const lv of LEVELS.slice(1)) if (forecasts[lv] !== forecasts.beginner) fail.push(`forecast differs between beginner and ${lv}`);
  if (!JSON.parse(forecasts.beginner).every(f => f && f.rows.length)) fail.push('forecast returned no runs');

  // 4. The same scenarios played through the semester plan page, as a player would: the page renders each plan at the
  //    level (the gating reads it), then the engine runs it. The page fills in
  //    the default budget split, as it does for every player, so the plan it hands the engine must be identical at
  //    every level; the engine calls must read the level zero times; and the results must be identical at every level.
  //    Each group must open in the fixed semester LV_UNLOCK gives, whatever incidents happened (no early unlock).
  const ui = {}, opened = {}, plans = {}, fin = { planned: 0, calm: 0 };
  // The staging itself (three semesters): Beginner menu S1, delivery and safety S2; Intermediate menu and delivery S1,
  // safety S2; Advanced all S1.
  const STAGING = { beginner: { menu: 1, delivery: 2, safety: 2 }, intermediate: { menu: 1, delivery: 1, safety: 2 }, advanced: { menu: 1, delivery: 1, safety: 1 } };
  if (JSON.stringify(LV_UNLOCK) !== JSON.stringify(STAGING)) fail.push(`LV_UNLOCK is ${JSON.stringify(LV_UNLOCK)}, not the three-semester staging`);
  for (const lv of LEVELS) for (const g of ['menu', 'delivery', 'safety']) if (LV_UNLOCK[lv][g] > NP()) fail.push(`${g} never opens at "${lv}" (Semester ${LV_UNLOCK[lv][g]} of ${NP()})`);
  for (const lv of LEVELS) {
    trapLevel(); value = lv; ui[lv] = {}; opened[lv] = {}; plans[lv] = {};
    for (const [k, scn] of Object.entries(M.SCENARIOS)) {
      G.chapter = 5; resetGame(); setChapter(5); G.dec = Object.assign(clone(BASE_DEC), clone(scn.dec || {})); initWorld();
      const open = [];
      for (let y = 1; y <= NP(); y++) {
        G.phase = YEAR_PHASE0 + y; G.ctx = null;
        G.draft = Object.assign(defaultPlan(y), scn.plan ? clone(scn.plan(y)) : {});
        render();  // the plan page: reads the level
        plans[lv][k + y] = JSON.stringify(G.draft);
        if (lv !== 'beginner' && plans[lv][k + y] !== plans.beginner[k + y]) fail.push(`scenario "${k}": the Semester ${y} plan page left a different plan at "${lv}" than at beginner`);
        open.push(unlockAt('safety') <= y ? 1 : 0);
        if (y > 1 && unlockAt('safety') === y && !document.querySelector('.unlockcard')) fail.push(`scenario "${k}" at "${lv}": safety opened in Semester ${y} without its card`);
        { const fresh = ['menu', 'delivery', 'safety'].filter(g => y > 1 && unlockAt(g) === y).length, cards = document.querySelectorAll('.unlockcard').length;
          if (cards !== fresh) fail.push(`scenario "${k}" at "${lv}": Semester ${y} shows ${cards} unlock card(s) for ${fresh} group(s) opening`); }
        for (const g of ['menu', 'delivery', 'safety']) if (unlockAt(g) !== LV_UNLOCK[lv][g]) fail.push(`scenario "${k}" at "${lv}": ${g} opens in Semester ${unlockAt(g)}, not the fixed Semester ${LV_UNLOCK[lv][g]}`);
        const fc = financeForecast(G.draft, y);
        reads = 0;
        G.plans[y - 1] = clone(G.draft); G.draft = null; beginYear(y, G.plans[y - 1]);
        const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
        for (const [key, v] of Object.entries(G.ctx.kcost)) if (key !== 'slhs' && !near(fc.costs[key], v)) fail.push(`scenario "${k}" at "${lv}", Semester ${y}: forecast ${key} cost ${Math.round(fc.costs[key])} ≠ charged ${Math.round(v)}`);
        fin.planned++;
        while (G.ctx.stage !== 'results') { const ev = G.ctx.queue[0]; const opts = EVENT_TEXT[ev.type](ev).opts.map(o => o[0]); const want = (scn.choose || {})[ev.type]; resolveEvent(opts.includes(want) ? want : opts[0]); }
        if (reads) fail.push(`scenario "${k}" at "${lv}": the engine read the level ${reads} time(s) in Semester ${y}`);
        { const c = G.ctx, L = c.ledger, none = o => !Object.values(o || {}).some(v => v);
          const calm = none(c.lostDays) && none(c.shelfDays) && !c.priceAbsorb && !c.certCost && !c.request && !(c.sweep || []).length && !(c.weather || []).some(e => e.kids.length);
          if (calm) { fin.calm++;
            for (const [a, b] of [['income', fc.income], ['costTotal', fc.total], ['net', fc.net], ['potential', fc.potential]]) if (!near(L[a], b)) fail.push(`scenario "${k}" at "${lv}", Semester ${y} (no disruption): ${a} ${Math.round(L[a])} ≠ forecast ${Math.round(b)}`); } }
      }
      opened[lv][k] = open.join('');
      ui[lv][k] = JSON.stringify({ ledger: G.results.map(c => c.ledger), seeds: G.results.map(c => c.seed), events: G.eventLog, incidents: G.results.map(c => c.incidents) });
    }
  }
  for (const k of Object.keys(M.SCENARIOS)) for (const lv of LEVELS.slice(1))
    if (ui[lv][k] !== ui.beginner[k]) fail.push(`scenario "${k}" through the plan page: results differ between beginner and ${lv}`);
  return { fail, scenarios: Object.keys(M.SCENARIOS).length, forecasts: JSON.parse(forecasts.beginner).length, opened: opened.beginner, fin };
};

// 5. Fingerprint of one trap's run, and the warm-ups. Run inside the page.
//    Each trap is fingerprinted on its own seed and on 20 salted seeds, so the rarer paths (floods, redirects) are hit.
const FP = `(k=>{const M=window.MBG,dv0=window.decisionVector,out=[];M.G.carry.level='advanced';
  try{for(let i=-1;i<20;i++){window.decisionVector=i<0?dv0:s=>dv0(s)+'#fp'+i;const r=M.autoplay(M.SCENARIOS[k]),G=M.G;
    out.push(JSON.stringify({r,ledger:G.results.map(c=>c.ledger),seeds:G.results.map(c=>c.seed),events:G.eventLog,incidents:G.results.map(c=>c.incidents),
      weather:G.results.map(c=>c.weather),chains:G.world.chains}));}}finally{window.decisionVector=dv0;}
  return out;})`;
const WARM = {
  'after the traps on 50 salted seeds': `(()=>{const M=window.MBG,dv0=window.decisionVector;try{for(const k of Object.keys(M.SCENARIOS))for(let i=0;i<50;i++){window.decisionVector=s=>dv0(s)+'#warm'+i;M.autoplay(M.SCENARIOS[k]);}}finally{window.decisionVector=dv0;}})()`,
  'after Stage 1 autoplay': `(()=>{const M=window.MBG;M.autoplayChapter(3);M.autoplayChapter(3);})()`,
};
// 7. Run inside the page.
const HDR = `(async()=>{const M=window.MBG,fail=[];let steps=0,popups=0,notes=0;const sl=ms=>new Promise(r=>setTimeout(r,ms));G.carry.level='advanced';
  const sig=()=>{const h=document.getElementById('hdr');return JSON.stringify({note:(h.querySelector('.lednote')||{}).textContent,
    cu:[...h.querySelectorAll('.ledger [data-cu]')].map(e=>e.dataset.cu),chips:[...h.querySelectorAll('.dchip')].map(e=>e.textContent),fin:(h.querySelector('.finpanel')||{}).textContent,counters:(h.querySelector('.counters')||{}).textContent});};
  for(const[k,scn]of Object.entries(M.SCENARIOS)){
    G.chapter=5;resetGame();setChapter(5);G.dec=Object.assign(clone(BASE_DEC),clone(scn.dec||{}));initWorld();
    const pick=ev=>{const o=EVENT_TEXT[ev.type](ev).opts.map(x=>x[0]),w=(scn.choose||{})[ev.type];
      if(ev.type==='whoeats'&&w==='cap'){ev.schools.forEach((_,i)=>A.whoPick(i));  // nothing is pre-ticked: tick in list order while it fits, the engine's fallback
        if(!whoTicked(ev).length)return'hold';}  // no school fits under the cap: Fill to your cap is disabled; Hold takes none, as the fallback does
      return o.includes(w)?w:o[0];};
    for(let y=1;y<=NP();y++){
      G.phase=YEAR_PHASE0+y;G.ctx=null;G.draft=Object.assign(defaultPlan(y),scn.plan?clone(scn.plan(y)):{});render();
      const before=sig(),chk=at=>{steps++;const now=sig();if(now!==before)fail.push(k+', Semester '+y+', '+at+': the header changed before the run finished ('+now+')');};
      newCtls(y).filter(c=>!ctlDecided(y,c.k)).forEach(c=>A.keepDefault(c.k));if(y>1)A.planReviewed(true);  // Start needs every new control decided and the review ticked
      A.commitPlan();await sl(5);chk('start of the run');const a=G.anim;let n=0;
      while(n++<200){const q=G.ctx.queue;
        if(a.pending&&a.pending.length){if(a.pending.length>3)fail.push(k+', Semester '+y+': '+a.pending.length+' notes on screen');notes++;A.simAck(a.pending[0].id);await sl(5);chk('after a note');continue;}  // sticky notes pause the run until acknowledged
        if(a.blocked&&q.length){popups++;A.simChoose(pick(q[0]));await sl(5);chk('after a popup');continue;}
        if(a.done)break;A.simSkip();await sl(5);chk(a.done?'end card':'mid-run');}
      if(!a.done||G.ctx.queue.length)fail.push(k+', Semester '+y+': the run did not reach its end card');
      {const shown=(a.notes||[]).filter(n=>n.show).length+a.preDays.length;if(shown>3)fail.push(k+', Semester '+y+': '+shown+' notifications');}
      A.simDone();const after=JSON.parse(sig()),L=G.results[y-1].ledger;
      if(after.note!==T('Ledger after {p}',{p:periodLabel(y)}))fail.push(k+', Semester '+y+': after the run the header note is "'+after.note+'"');
      if(!after.cu.includes(String(L.delivered)))fail.push(k+', Semester '+y+': after the run the header does not show the ledger of this semester');}}
  return{fail,steps,popups};})()`;
// 8. Player-facing text: the whole flow in both languages (entry, every plan (Start refused until each new decision is
//    kept or changed and, from Semester 2, the plan review is ticked; EN plays as a Beginner), run, popup, note and results page,
//    the debrief; each "who eats" popup through its cards, picker and Confirm), with no "NaN" or "undefined" in the header, nav or page; and at the end of each semester the run's
//    "Spent so far" equals the Kitchen finances costs.
const TXT = `(async()=>{const bad=[];let pages=0;const sl=ms=>new Promise(r=>setTimeout(r,ms));
  for(const l of['en','id']){A.setLang(l);Object.assign(FB,{rating:0,likert:[0,0,0],comment:'',sent:false,status:''});  // a fresh form, as after Restart
    const chk=at=>{pages++;const t=['app','hdr','nav'].map(id=>(document.getElementById(id)||{}).innerText||'').join(' ');const m=t.match(/.{0,40}(NaN|undefined).{0,40}/);if(m)bad.push(l+', '+at+': "'+m[0].replace(/\\s+/g,' ')+'"');};
    G.carry={};G.chTimes={};startChapter(0);chk('name');
    const nm=l==='en'?'<img src=x onerror=__xss=1>Ana&"B"':'Tester';  // the name is escaped wherever it is shown (33 characters, under the 40 limit)
    if(!document.querySelector('.row.nav button.right').disabled)bad.push(l+', name page: Continue is open before a name is entered');
    G.ui.nameDraft='   ';A.setName();if(PHASES[G.phase][0]!=='name')bad.push(l+', name page: a blank name was accepted');
    G.ui.nameDraft=nm;A.setName();chk('intro');A.go();chk('calibration');
    for(let i=0;i<CALIB.length;i++){A.calibAnswer(l==='en'?(CALIB[i].ok===0?1:0):0);chk('calibration '+(i+1));}  // EN plays as a Beginner (five new decisions in S2)
    {const lc=document.querySelector('.levelcard');if(!lc||lc.querySelector('img,script')||window.__xss||!lc.textContent.includes(nm))bad.push(l+', level page: the name is not shown as plain text');}
    A.go();chk('mission');A.startMbg();
    for(let g=0;g<400;g++){const p=PHASES[G.phase][0],y=G.phase-YEAR_PHASE0;chk(p+(p==='year'?' S'+y:''));
      if(p==='feedback'){A.fbSubmit();if(FB.sent)bad.push(l+', feedback: submitted with no answers');A.fbRate(3);A.fbLikert(0,2);A.fbLikert(1,4);A.fbSubmit();if(FB.sent)bad.push(l+', feedback: submitted with a statement unanswered');
        A.fbLikert(2,5);window.__sent.length=0;A.fbSubmit();if(!FB.sent)bad.push(l+', feedback: not submitted with every answer');chk('thanks');
        await sl(60);await flushOutbox();A.fbSubmit();await flushOutbox();  // a second Submit or flush sends nothing more
        const S=window.__sent,o=S[0]&&S[0].opts;
        if(S.length!==1)bad.push(l+', feedback: sent '+S.length+' times');
        else{if(S[0].url!==FEEDBACK_ENDPOINT||o.method!=='POST'||o.mode!=='no-cors'||!/text\\/plain/.test((o.headers||{})['Content-Type']))bad.push(l+', feedback: wrong request '+JSON.stringify({url:S[0].url,method:o.method,mode:o.mode,h:o.headers}));
          const fbCheck=(rec,want)=>{const bad=[],ty=(k,t)=>{const v=rec[k];if(t==='array'?!Array.isArray(v):t==='int'?!Number.isInteger(v):typeof v!==t)bad.push(k+':'+(Array.isArray(v)?'array':typeof v));};
  [['token','string'],['client_id','string'],['submitted_at','string'],['app_version','string'],['lang','string'],['name','string'],['level','string'],['calib_score','int'],['calib_answers','array'],
   ['rating','int'],['likert_1','int'],['likert_2','int'],['likert_3','int'],['comment','string'],['reflect_sent_to','string'],['reflect_whose_name','string'],['who_eats','array'],['suggested_week','string'],
   ['ledger','array'],['new_decisions','array'],['plan_review_ticked','array'],['meals_missed','number'],['children_ill','number'],['ratna_suspended','boolean'],['minutes_played','number']].forEach(([k,t])=>ty(k,t));
  if(rec.token!==FEEDBACK_TOKEN)bad.push('token value');if(isNaN(Date.parse(rec.submitted_at)))bad.push('submitted_at not ISO');
  if(rec.ledger&&rec.ledger.length!==P('PERIODS'))bad.push('ledger has '+rec.ledger.length+' semesters');
  if(rec.plan_review_ticked&&(rec.plan_review_ticked.length!==P('PERIODS')-1||rec.plan_review_ticked.some(x=>typeof x.semester!=='number'||x.ticked!==true)))bad.push('plan_review_ticked '+JSON.stringify(rec.plan_review_ticked));
  if(rec.new_decisions&&rec.new_decisions.some(x=>typeof x.semester!=='number'||typeof x.control!=='string'||!['kept','changed'].includes(x.outcome)))bad.push('new_decisions entries');
  if(rec.level==='beginner'&&rec.new_decisions&&(rec.new_decisions.length!==5||!rec.new_decisions.some(x=>x.outcome==='kept')||!rec.new_decisions.some(x=>x.outcome==='changed')))bad.push('new_decisions for a Beginner '+JSON.stringify(rec.new_decisions));
  if(rec.ledger&&rec.ledger.some(x=>['semester','reach','nutrition','delivered','food_safety','children_ill','meals_missed'].some(k=>typeof x[k]!=='number')))bad.push('ledger entry types');
  if(rec.who_eats&&(!rec.who_eats.length||rec.who_eats.some(x=>typeof x.semester!=='number'||typeof x.from!=='string'||typeof x.answer!=='string'||!Array.isArray(x.schools))))bad.push('who_eats entries');
  for(const k in want)if(JSON.stringify(rec[k])!==JSON.stringify(want[k]))bad.push(k+' = '+JSON.stringify(rec[k])+', expected '+JSON.stringify(want[k]));
  return bad;};
          fbCheck(JSON.parse(o.body),{name:nm,rating:3,likert_1:2,likert_2:4,likert_3:5,lang:l}).forEach(b=>bad.push(l+', payload: '+b));}
        if(outbox().length)bad.push(l+', feedback: '+outbox().length+' record(s) left in the outbox');
        break;}
      if(p==='setup3'){A.launch();continue;}
      if(p==='year'){if(G.draft&&!(G.ctx&&G.ctx.y===y)){
          // Start is refused until every new control is decided (kept or changed) and, from Semester 2, the review is ticked.
          const started=()=>!!(G.ctx&&G.ctx.y===y),startOff=()=>{const b=document.querySelector('.row.nav button.right');return!b||b.disabled;},cs=newCtls(y);
          if(cs.length&&!document.querySelector('.ndbox'))bad.push(l+', S'+y+': '+cs.length+' new decisions but no checklist');
          if(y>1&&!document.querySelector('.review input[type=checkbox]'))bad.push(l+', S'+y+': no review box');
          if(G.carry.level==='beginner'&&y===2&&cs.length!==5)bad.push(l+', S2: a Beginner has '+cs.length+' new decisions, not 5');
          cs.forEach((c,i)=>{A.commitPlan();if(started()||!startOff())bad.push(l+', S'+y+': Start open with '+(cs.length-i)+' new decision(s) undecided');
            if(i%2){const opt=[...document.querySelectorAll('[data-fk="nd-'+c.k+'"]')][0].closest('.keeprow').previousElementSibling.querySelector('.seg button:not(.on)');if(opt)opt.click();else A.keepDefault(c.k);}  // change every other one
            else A.keepDefault(c.k);
            if(!ctlDecided(y,c.k))bad.push(l+', S'+y+': '+c.k+' not decided after keeping or changing it');});
          if(y>1){A.commitPlan();if(started()||!startOff())bad.push(l+', S'+y+': Start open before the review is ticked');A.planReviewed(true);}
          if(startOff())bad.push(l+', S'+y+': Start still disabled with everything decided');
          A.commitPlan();if(!started())bad.push(l+', S'+y+': Start refused with everything decided');continue;}
        const a=G.anim;
        if(a&&!a.finished){if(a.pending.length){A.simAck(a.pending[0].id);continue;}const q=G.ctx.queue[0];
          if(a.blocked&&q){if(q.type==='whoeats'){  // select each card in turn (none submits), tick schools, then Confirm
              const ov=document.getElementById('ovl'),has=s=>!!ov.querySelector(s),conf=()=>ov.querySelector('.whoconf');
              if(has('.whopick')||!conf()||!conf().disabled)bad.push(l+', S'+y+': who eats opens with the picker or Confirm open');
              A.whoSelect('all');if(has('.whopick')||conf().disabled||G.ctx.queue[0]!==q)bad.push(l+', S'+y+': Take everyone did not just select');
              A.whoSelect('cap');if(!has('.whopick'))bad.push(l+', S'+y+': Fill to your cap did not open the picker');
              q.schools.forEach((_,i)=>A.whoPick(i));const t=whoTicked(q).length;if(conf().disabled===!!t)bad.push(l+', S'+y+': Confirm disabled '+conf().disabled+' with '+t+' ticked');
              A.whoSelect('hold');if(has('.whopick')||whoTicked(q).length!==t)bad.push(l+', S'+y+': Hold did not close the picker and keep the ticks');
              A.whoSelect(t?'cap':'hold');A.whoConfirm();if(G.ctx.queue[0]===q)bad.push(l+', S'+y+': Confirm did not submit');}
            else A.simChoose(EVENT_TEXT[q.type](q).opts[0][0]);continue;}
          if(a.done){const L=G.ctx.ledger;if(L&&Math.round(a.spent)!==Math.round(L.costTotal))bad.push(l+', S'+y+': Spent so far '+Math.round(a.spent)+' vs Kitchen finances costs '+Math.round(L.costTotal));A.simDone();continue;}
          A.simSkip();await sl(5);continue;}
        A.go();continue;}
      A.go();}
    if(PHASES[G.phase][0]!=='feedback')bad.push(l+': the walk did not reach the feedback page');}
  return{bad,pages};})()`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = 9500 + Math.floor(Math.random() * 400);
const prof = mkdtempSync(join(tmpdir(), 'mbg-test-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let ws, id = 0, code = 1;
const pending = new Map(), errors = [];
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
try {
  let page;
  for (let k = 0; k < 75 && !page; k++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch {} if (!page) await sleep(200); }
  if (!page) throw new Error(`could not start Chrome at ${CHROME} (set CHROME to its binary)`);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  await send('Runtime.enable'); await send('Page.enable');
  // Never reach the real feedback endpoint: fetch is replaced by a recorder (window.__sent), and Google script hosts are blocked.
  await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*script.google.com*', '*script.googleusercontent.com*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__sent=[];window.fetch=function(u,o){window.__sent.push({url:String(u),opts:o||{}});return Promise.resolve({ok:true,type:"opaque"});};' });
  const load = async () => {
    await send('Page.navigate', { url: pathToFileURL(join(ROOT, 'index.html')).href });
    for (let k = 0; k < 50; k++) { const r = await send('Runtime.evaluate', { expression: '!!(window.MBG&&window.forecast)&&document.readyState==="complete"', returnByValue: true }); if (r.result.result.value) break; await sleep(200); }
  };
  const evalPage = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 240000 });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
  await load();
  const r = await send('Runtime.evaluate', { expression: `(${IN_PAGE})()`, awaitPromise: true, returnByValue: true, timeout: 240000 });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  const { fail, scenarios, forecasts, opened, fin } = r.result.result.value;
  // 5. Reproducibility across warm-ups.
  const keys = await evalPage('Object.keys(window.MBG.SCENARIOS)'), cold = {};
  for (const k of keys) { await load(); cold[k] = await evalPage(`${FP}(${JSON.stringify(k)})`); }
  for (const [label, warm] of Object.entries(WARM)) {
    await load(); await evalPage(warm);
    for (const k of keys) { const got = await evalPage(`${FP}(${JSON.stringify(k)})`), bad = got.map((g, i) => g !== cold[k][i] ? (i ? 'salt ' + (i - 1) : 'its own seed') : null).filter(Boolean);
      if (bad.length) fail.push(`scenario "${k}" gives a different run ${label} than cold (${bad.length} of ${got.length} seeds: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''})`); }
  }
  // 7. Header ledger on the Run screen.
  await load(); const hdr = await evalPage(HDR); fail.push(...hdr.fail);
  await load(); const txt = await evalPage(TXT); fail.push(...txt.bad);
  fail.push(...errors.map(e => 'page error: ' + e));
  if (fail.length) { console.error('FAIL\n- ' + fail.join('\n- ')); }
  else { console.log(`PASS: ${scenarios} scenarios identical at all three levels with no level reads; ${forecasts} forecasts per level identical, no level reads, no seed, no Math.random, decisions unchanged; played through the plan page at all three levels with the level gating on: identical results, no engine level reads, unlocks fixed by level whatever the incidents (beginner safety open by semester: ${Object.entries(opened).map(([k, v]) => k + ' ' + v).join(', ')}); every trap gives the identical run cold and after ${Object.keys(WARM).length} warm-ups; the finance forecast matches the engine's cost lines in all ${fin.planned} trap semesters, and its income, costs and net in the ${fin.calm} with no disruption; on the Run screen the header kept the previous semester's ledger at all ${hdr.steps} steps before each run finished (${hdr.popups} event popups); no NaN or undefined on ${txt.pages} page views in EN and BI, and the run's Spent so far matched the Kitchen finances costs every semester.`); code = 0; }
} catch (e) { console.error('FAIL: ' + e.message); }
finally { try { ws && ws.close(); } catch {} chrome.kill(); await sleep(300); try { rmSync(prof, { recursive: true, force: true }); } catch {} process.exit(code); }
