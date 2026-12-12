// The full walk, one language at one level: name, intro, calibration (answered to reach the level), mission, every
// semester (plan, run, popups, notes, results), the debrief and the feedback form. It fails on a page error, on "NaN" or
// "undefined" in the header, nav or page, or if the walk does not reach the thank-you.
// From Semester 2 each plan page is driven through the DOM: Start refused until every new decision is decided (one
// default kept with Enter, one changed, the rest from the checklist with Space) and the plan review ticked.
// At every "who eats" request it drives the popup through the real DOM (clicks, and Enter / Space key events): the body
// comes before the option cards; a card selects and does not submit; the school picker is open only while "Fill to your
// cap" is selected and takes focus; another card closes it and keeps the ticks; one Confirm button, disabled until a card
// is selected and, for Fill to your cap, a school ticked; the fill-to-cap card and the forecast table follow the ticks.
// Run one walk at a time (several headless browsers starting at once can boot late):
//   npm run walk -- --lang en --level beginner [--shots <dir>]
// --shots saves the popup with each card selected, and the Semester 2 plan before and after deciding and Semester 3's
// review box, at desktop width (1280) and at 390 px.
// Like npm test, it never reaches the feedback endpoint: fetch is a recorder and Google script hosts are blocked.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
}[process.platform] || 'google-chrome';
const argv = process.argv.slice(2), arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const LANG = arg('lang', 'en'), LEVEL = arg('level', 'beginner'), SHOTS = arg('shots', null);
const RIGHT = { beginner: 0, intermediate: 2, advanced: 4 }[LEVEL];
if (!['en', 'id'].includes(LANG) || RIGHT == null) { console.error('usage: --lang en|id --level beginner|intermediate|advanced'); process.exit(2); }
// Which answer each request is confirmed with, by level, so the walks between them confirm all three.
const ANSWER = { beginner: 'cap', intermediate: 'hold', advanced: 'all' }[LEVEL];

// In-page helpers.
const HELP = `(()=>{const sl=ms=>new Promise(r=>setTimeout(r,ms));window.__w={bad:[],pages:0};
  const chk=at=>{__w.pages++;const t=['app','hdr','nav'].map(id=>(document.getElementById(id)||{}).innerText||'').join(' ');const m=t.match(/.{0,40}(NaN|undefined).{0,40}/);if(m)__w.bad.push(at+': "'+m[0].replace(/\\s+/g,' ')+'"');};
  __w.start=(lang,right)=>{A.setLang(lang);G.carry={};G.chTimes={};startChapter(0);chk('name');G.ui.nameDraft='Walker';A.setName();chk('intro');A.go();chk('calibration');
    for(let i=0;i<CALIB.length;i++){A.calibAnswer(i<right?CALIB[i].ok:(CALIB[i].ok===0?1:0));chk('calibration '+(i+1));}
    const lv=G.carry.level;A.go();chk('mission');A.startMbg();return lv;};
  // Advance the flow until a "who eats" popup is on screen ('who') or the feedback page ('feedback').
  __w.advance=async()=>{for(let g=0;g<600;g++){const p=PHASES[G.phase][0],y=G.phase-YEAR_PHASE0;chk(p+(p==='year'?' S'+y:''));
      if(p==='feedback')return'feedback';
      if(p==='setup3'){A.launch();continue;}
      if(p==='year'){if(G.draft&&!(G.ctx&&G.ctx.y===y)){if(y>1)return'plan';A.commitPlan();continue;}const a=G.anim;
        if(a&&!a.finished){if(a.pending.length){A.simAck(a.pending[0].id);continue;}const q=G.ctx.queue[0];
          if(a.blocked&&q){if(q.type==='whoeats')return'who';A.simChoose(EVENT_TEXT[q.type](q).opts[0][0]);continue;}
          if(a.done){A.simDone();continue;}A.simSkip();await sl(5);continue;}
        A.go();continue;}
      A.go();}
    return'stuck';};
  // The plan page as it stands: new controls and their state, the checklist, the review box, Start.
  __w.plan=()=>{const y=G.phase-YEAR_PHASE0,b=document.querySelector('.row.nav button.right'),box=document.querySelector('.ndbox');
    return{y,ctls:newCtls(y).map(c=>({k:c.k,decided:ctlDecided(y,c.k),keep:!!document.querySelector('[data-fk="nd-'+c.k+'"]'),
        deftag:!!(document.querySelector('[data-fk="nd-'+c.k+'"]')||{closest:()=>null}).closest('.keeprow')?.previousElementSibling?.querySelector('.deftag')})),
      count:box?(box.querySelector('p b')||{}).textContent||'':'',items:[...document.querySelectorAll('.ndi')].length,badges:document.querySelectorAll('.ndbadge').length,
      review:!!document.querySelector('.review input[type=checkbox]'),reviewed:planUi(y).reviewed,changeLinks:document.querySelectorAll('.review .linkbtn').length,
      start:{disabled:!b||b.disabled},focus:document.activeElement&&document.activeElement.dataset?document.activeElement.dataset.fk||null:null,started:!!(G.ctx&&G.ctx.y===y)};};
  // A control's first option that is not selected.
  __w.otherOpt=k=>{const r=document.querySelector('[data-fk="nd-'+k+'"]').closest('.keeprow').previousElementSibling;const b=r.querySelector('.seg button:not(.on)');if(!b)return false;b.click();return true;};
  __w.pageH=()=>Math.ceil(document.documentElement.scrollHeight);
  __w.cardBox=sel=>{window.scrollTo(0,0);const e=document.querySelector(sel),r=e.getBoundingClientRect();return{x:Math.max(0,r.left-8),y:Math.max(0,r.top+window.scrollY-8),width:Math.ceil(r.width+16),height:Math.ceil(r.height+16)};};
  // The popup as it stands: the order of its parts, the cards, the picker, Confirm.
  __w.who=()=>{const o=document.getElementById('ovl'),card=o&&!o.hidden&&o.querySelector('.ovlcard'),q=G.ctx&&G.ctx.queue[0];if(!card||!q||q.type!=='whoeats')return null;const all=[...card.querySelectorAll('.ovlbody,.whoopts,.whopick,.whoconf')];
    const cards=[...card.querySelectorAll('.whoopt')].map(b=>({id:b.dataset.fk.slice(4),pressed:b.getAttribute('aria-pressed'),sel:b.classList.contains('sel'),text:b.innerText}));
    const ev=G.ctx.queue[0],conf=card.querySelector('.whoconf'),pick=card.querySelector('.whopick'),tbl=card.querySelector('.whotbl');
    return{order:all.map(e=>e.className.split(' ').find(c=>/^(ovlbody|whoopts|whopick|whoconf)$/.test(c))),cards,picker:!!pick,pickerText:pick?pick.innerText:'',
      focusInPicker:!!(pick&&pick.contains(document.activeElement)),focus:document.activeElement&&document.activeElement.dataset?document.activeElement.dataset.fk||null:null,
      confirm:{disabled:conf.disabled,label:conf.textContent},ticked:whoTicked(ev),capRow:tbl?([...tbl.rows].find(r=>r.cells[0].innerText.trim()===T('Fill to your cap'))||{innerText:''}).innerText:null,
      y:G.ctx.y,from:ev.from,stillOpen:G.anim.blocked&&G.ctx.queue[0]===ev,lastAnswer:(G.eventLog.filter(e=>e.type==='whoeats').pop()||{}).choice};};
  __w.click=sel=>{const e=document.querySelector(sel);if(!e)return false;e.click();return true;};
  __w.focus=sel=>{const e=document.querySelector(sel);if(!e)return false;e.focus();return document.activeElement===e;};
  __w.box=()=>{const o=document.getElementById('ovl'),c=o.querySelector('.ovlcard');o.scrollTop=0;const r=c.getBoundingClientRect();return{h:Math.ceil(c.scrollHeight+r.top+40)};};
  __w.finish=async()=>{A.fbRate(4);A.fbLikert(0,3);A.fbLikert(1,4);A.fbLikert(2,5);A.fbSubmit();chk('thanks');await sl(60);
    if(!FB.sent)__w.bad.push('feedback: not submitted');if((window.__sent||[]).length!==1)__w.bad.push('feedback: sent '+(window.__sent||[]).length+' times');
    const rec=window.__sent[0]&&JSON.parse(window.__sent[0].opts.body);if(rec&&rec.ledger.length!==P('PERIODS'))__w.bad.push('feedback: ledger has '+rec.ledger.length+' semesters');
    if(rec&&JSON.stringify(rec.plan_review_ticked)!==JSON.stringify(Array.from({length:P('PERIODS')-1},(_,i)=>({semester:i+2,ticked:true}))))__w.bad.push('feedback: plan_review_ticked '+JSON.stringify(rec.plan_review_ticked));
    const nd=rec?rec.new_decisions:[],want={beginner:5,intermediate:3,advanced:0}[G.carry.level];if(nd.length!==want||(want>1&&!(nd.some(d=>d.outcome==='kept')&&nd.some(d=>d.outcome==='changed'))))__w.bad.push('feedback: new_decisions '+JSON.stringify(nd));
    return{rec:rec&&{level:rec.level,who_eats:rec.who_eats,ledger:rec.ledger.length,ratna_suspended:rec.ratna_suspended,new_decisions:nd.length}};};
  return true;})()`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = 9500 + Math.floor(Math.random() * 400);
const prof = mkdtempSync(join(tmpdir(), 'mbg-walk-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let ws, id = 0, code = 1;
const pending = new Map(), errors = [], fail = [];
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 240000 });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
const key = async k => { const c = { Enter: [13, '\r'], ' ': [32, ' '] }[k];
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : 'Enter', windowsVirtualKeyCode: c[0], text: type === 'keyDown' ? c[1] : undefined }); await sleep(30); };
const view = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
const shot = async name => { if (!SHOTS) return;
  for (const [tag, w, mobile] of [['desktop', 1280, false], ['390', 390, true]]) {
    await view(w, 900, mobile); await ev('whoRedraw()'); await sleep(80);
    const { h } = await ev('__w.box()'); await view(w, Math.max(900, h), mobile); await ev('(document.activeElement&&document.activeElement.blur(),document.getElementById("ovl").scrollTop=0,window.scrollTo(0,0))'); await sleep(80);
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, `${LANG}-${LEVEL}-${name}-${tag}.png`), Buffer.from(r.result.data, 'base64')); }
  await view(1280, 900, false); await ev('whoRedraw()'); };
const expect = (ok, msg) => { if (!ok) fail.push(msg); };
// A whole page (or one element) at desktop width and at 390 px.
const pageShot = async (name, sel) => { if (!SHOTS) return;
  for (const [tag, w, mobile] of [['desktop', 1280, false], ['390', 390, true]]) {
    await view(w, 900, mobile); await ev('render()'); await sleep(120);
    const h = await ev('__w.pageH()'); await view(w, h, mobile); await sleep(120);
    const clip = sel ? await ev(`__w.cardBox(${JSON.stringify(sel)})`) : null;
    const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    if (!r.result || !r.result.data) throw new Error('screenshot failed: ' + JSON.stringify(r.error || r));
    writeFileSync(join(SHOTS, `${LANG}-${LEVEL}-${name}-${tag}.png`), Buffer.from(r.result.data, 'base64')); }
  await view(1280, 900, false); await ev('render()'); };
// A plan page from Semester 2: Start refused until each new control is decided (one default kept, one changed, the rest
// kept from the checklist) and the review is ticked; then Start.
const planPage = async () => {
  let p = await ev('__w.plan()'); const at = s => `Semester ${p.y} plan: ${s}`, n = p.ctls.length;
  expect(p.review && p.changeLinks >= 3, at(`review box ${p.review}, ${p.changeLinks} Change links`));
  expect(p.start.disabled && !p.reviewed, at('Start is open before anything is checked'));
  if (LEVEL === 'beginner' && p.y === 2) expect(n === 5 && p.badges === 2, at(`a Beginner has ${n} new controls and ${p.badges} badges, not 5 and 2`));
  if (n) {
    expect(p.ctls.every(c => c.keep && c.deftag && !c.decided), at('a new control lacks Keep default or its (default) tag, or starts decided'));
    expect(p.items === n && p.count.includes(`0`) && p.count.includes(String(n)), at(`checklist "${p.count}" with ${p.items} items`));
    if (p.y === 2) await pageShot(`s2-before`);
    // Keep the first default with Enter on its button.
    await ev(`__w.focus('[data-fk="nd-${p.ctls[0].k}"]')`); await key('Enter'); p = await ev('__w.plan()');
    expect(p.ctls[0].decided && p.focus === `nd-${p.ctls[0].k}`, at(`Enter on Keep default did not decide ${p.ctls[0].k} (focus ${p.focus})`));
    // Change the second by choosing another option.
    if (n > 1) { expect(await ev(`__w.otherOpt('${p.ctls[1].k}')`), at(`no other option for ${p.ctls[1].k}`)); p = await ev('__w.plan()');
      expect(p.ctls[1].decided, at(`changing ${p.ctls[1].k} did not decide it`)); }
    // The rest: jump from the checklist (focus lands on the control's Keep default), then keep it with Space.
    for (const c of p.ctls.slice(2)) {
      await ev(`[...document.querySelectorAll('.ndi')].find(b=>!b.classList.contains('on')).click()`); p = await ev('__w.plan()');
      expect(p.focus === `nd-${c.k}`, at(`the checklist item did not focus ${c.k} (focus ${p.focus})`));
      expect(p.start.disabled, at('Start open with decisions left'));
      await key(' '); p = await ev('__w.plan()'); expect(p.ctls.find(x => x.k === c.k).decided, at(`Space on Keep default did not decide ${c.k}`)); }
    p = await ev('__w.plan()');
    expect(p.ctls.every(c => c.decided) && (p.count.match(/[0-9]+/g) || []).join() === `${n},${n}`, at(`checklist reads "${p.count}" with all decided`));
  }
  expect(p.start.disabled, at('Start open before the review is ticked'));
  if (p.y === 3) await pageShot('s3-review', '.review');
  // Each Change link opens its group and moves focus into it.
  for (const [i, g] of ['menu', 'delivery', 'safety'].entries()) {
    const ok = await ev(`(()=>{document.querySelectorAll('.review .linkbtn')[${i}].click();const el=document.getElementById('pg-${g}');return !!el&&el.contains(document.activeElement)&&(!el.closest('details')||el.closest('details').open);})()`);
    expect(ok, at(`the ${g} Change link did not open its group and focus it`)); }
  await ev(`__w.focus('[data-fk="plan-review"]')`); await key(' '); p = await ev('__w.plan()');
  expect(p.reviewed && !p.start.disabled, at(`after ticking the review: reviewed ${p.reviewed}, Start disabled ${p.start.disabled}`));
  if (p.y === 2 && n) await pageShot('s2-after');
  await ev('__w.click(".row.nav button.right")'); p = await ev('__w.plan()');
  expect(p.started, at('Start did not start the semester'));
  console.log(`  Semester ${p.y} plan: ${n ? `${n} new decision(s) (one kept by Enter, one changed, ${Math.max(0, n - 2)} from the checklist), ` : ''}review ticked, Start checked`);
};

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  let page;
  for (let k = 0; k < 75 && !page; k++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch {} if (!page) await sleep(200); }
  if (!page) throw new Error(`could not start Chrome at ${CHROME} (set CHROME to its binary)`);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', e => { const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*script.google.com*', '*script.googleusercontent.com*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__sent=[];window.fetch=function(u,o){window.__sent.push({url:String(u),opts:o||{}});return Promise.resolve({ok:true,type:"opaque"});};try{localStorage.clear()}catch(e){}' });
  await view(1280, 900, false);
  await send('Page.navigate', { url: pathToFileURL(join(ROOT, 'index.html')).href });
  for (let k = 0; k < 50; k++) { if (await ev('!!(window.MBG&&window.A)&&document.readyState==="complete"')) break; await sleep(200); }
  await ev(HELP);
  const lv = await ev(`__w.start(${JSON.stringify(LANG)},${RIGHT})`);
  expect(lv === LEVEL, `calibration gave "${lv}", not "${LEVEL}"`);
  const T = s => ev(`T(${JSON.stringify(s)})`), lab = { all: await T('Take everyone'), cap: await T('Fill to your cap'), hold: await T('Hold') };
  const confirmLabel = async id => ev(`T('Confirm: {option}',{option:${JSON.stringify(lab[id])}})`);
  let requests = 0, state;
  while (['who', 'plan'].includes(state = await ev('__w.advance()'))) {
    if (state === 'plan') { await planPage(); continue; }
    requests++; const at = s => `request ${requests}: ${s}`;
    let w = await ev('__w.who()');
    expect(w.order.join(',') === 'ovlbody,whoopts,whoconf', at(`parts in the order ${w.order}, not body, cards, Confirm (no picker)`));
    expect(w.cards.map(c => c.id).join() === 'all,cap,hold' && w.cards.every(c => c.pressed === 'false'), at('the three cards, none selected, are not there at the start'));
    expect(w.confirm.disabled && w.confirm.label === await T('Confirm'), at(`Confirm "${w.confirm.label}" is open before a card is selected`));
    // Take everyone, by click: selected, not submitted, no picker, Confirm open.
    await ev('__w.click(\'.whoopt[data-fk="who-all"]\')'); w = await ev('__w.who()');
    expect(w.stillOpen, at('clicking a card submitted the request'));
    expect(w.cards.find(c => c.id === 'all').pressed === 'true' && w.cards.filter(c => c.sel).length === 1, at('Take everyone is not the one selected card'));
    expect(!w.picker && !w.confirm.disabled && w.confirm.label === await confirmLabel('all'), at(`after Take everyone: picker ${w.picker}, Confirm "${w.confirm.label}" disabled ${w.confirm.disabled}`));
    await shot(`r${requests}-all`);
    // Fill to your cap, by Enter on the focused card: the picker opens under the cards and takes focus; Confirm waits for a tick.
    expect(await ev('__w.focus(\'.whoopt[data-fk="who-cap"]\')'), at('the Fill to your cap card cannot take focus'));
    await key('Enter'); w = await ev('__w.who()');
    expect(w.stillOpen && w.cards.find(c => c.id === 'cap').pressed === 'true', at('Enter did not select Fill to your cap'));
    expect(w.order.join(',') === 'ovlbody,whoopts,whopick,whoconf', at(`with Fill to your cap the parts are ${w.order}`));
    const fits = await ev('(()=>{const e=G.ctx.queue[0],pk=playerKitchen();return e.schools.some(x=>x.n<=Math.max(0,pk.cap-pk.load));})()');
    if (fits) expect(w.focusInPicker, at('focus did not move to the picker'));
    expect(w.confirm.disabled === !w.ticked.length, at(`Confirm disabled ${w.confirm.disabled} with ${w.ticked.length} school(s) ticked`));
    expect(w.cards.find(c => c.id === 'cap').text.includes(fits ? await T('Choose schools below, then confirm.') : (await T('No school fits in the {n} places left under your cap.')).split('{n}')[0]), at('the Fill to your cap card does not say what to do next'));
    if (fits) {
      // Tick a village by Space on its checkbox, then one more school by click: the total, the card and the table row follow.
      const before = w;
      expect(await ev('__w.focus(\'.whopick .wvh input:not([disabled])\')'), at('no village checkbox can take focus'));
      await key(' '); w = await ev('__w.who()');
      expect(w.ticked.length > 0, at('Space on a village ticked nothing'));
      expect(w.focusInPicker, at('focus left the picker after ticking'));
      expect(w.pickerText !== before.pickerText && w.cards.find(c => c.id === 'cap').text !== before.cards.find(c => c.id === 'cap').text, at('the total and the card did not follow the ticks'));
      if (w.capRow != null) expect(w.capRow !== before.capRow && !/Tick schools|Centang sekolah/.test(w.capRow), at(`the table row did not follow the ticks ("${w.capRow}")`));
      expect(!w.confirm.disabled && w.confirm.label === await confirmLabel('cap'), at(`Confirm "${w.confirm.label}" disabled ${w.confirm.disabled} with schools ticked`));
      await ev('__w.click(\'.whopick .chip:not(.on):not(.dis) input\')');
    }
    const ticked = (await ev('__w.who()')).ticked;
    await shot(`r${requests}-cap`);
    // Hold, by Space: the picker closes, the ticks stay.
    expect(await ev('__w.focus(\'.whoopt[data-fk="who-hold"]\')'), at('the Hold card cannot take focus'));
    await key(' '); w = await ev('__w.who()');
    expect(w.stillOpen && w.cards.find(c => c.id === 'hold').pressed === 'true' && !w.picker, at('Space on Hold did not select it and close the picker'));
    expect(JSON.stringify(w.ticked) === JSON.stringify(ticked), at('selecting Hold lost the ticks'));
    expect(!w.confirm.disabled && w.confirm.label === await confirmLabel('hold'), at(`Confirm "${w.confirm.label}" after Hold`));
    expect(w.focus === 'who-hold', at(`focus is on ${w.focus}, not the Hold card`));
    await shot(`r${requests}-hold`);
    // Back to Fill to your cap: the picker reopens with the same ticks.
    await ev('__w.click(\'.whoopt[data-fk="who-cap"]\')'); w = await ev('__w.who()');
    expect(w.picker && JSON.stringify(w.ticked) === JSON.stringify(ticked), at('reopening the picker lost the ticks'));
    // Confirm the level's answer (Fill to your cap falls back to Hold when no school fits) with the button.
    const want = ANSWER === 'cap' && !ticked.length ? 'hold' : ANSWER;
    await ev(`__w.click('.whoopt[data-fk="who-${want}"]')`); await ev('__w.click(".whoconf")'); w = await ev('__w.who()');
    const log = await ev('(G.eventLog.filter(e=>e.type==="whoeats").pop()||{})');
    expect(!(w && w.stillOpen), at('Confirm did not submit'));
    expect(log.choice === want, at(`the event log records "${log.choice}", not "${want}"`));
    console.log(`  request ${requests} (Semester ${log.y ?? '?'}): cards, picker, focus and Confirm checked; confirmed "${want}"${ticked.length ? ` with ${ticked.length} school(s) ticked` : ''}`);
  }
  expect(state === 'feedback', `the walk stopped at "${state}", not the feedback page`);
  expect(requests >= 1, 'no "who eats" request came up');
  const end = state === 'feedback' ? await ev('__w.finish()') : null;
  const { bad, pages } = await ev('({bad:__w.bad,pages:__w.pages})');
  fail.push(...bad, ...errors.map(e => 'page error: ' + e));
  if (fail.length) console.error(`FAIL (${LANG}, ${LEVEL})\n- ` + fail.join('\n- '));
  else { console.log(`PASS (${LANG}, ${LEVEL}): ${pages} page views, ${requests} "who eats" request(s) driven through the DOM, feedback sent once with ${end.rec.ledger} semesters${SHOTS ? `; screenshots in ${SHOTS}` : ''}.`); code = 0; }
} catch (e) { console.error('FAIL: ' + e.message); }
finally { try { ws && ws.close(); } catch {} chrome.kill(); await sleep(300); try { rmSync(prof, { recursive: true, force: true }); } catch {} process.exit(code); }
