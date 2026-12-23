// 외부 연결 없는 감사 4·5·6 회귀 재현. UX_BASELINE=1은 고정 감사 기준으로 같은 시험을 수행한다.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require('typescript');
// 시작 브랜치와 main의 공통 조상. 최신 origin/main에 추가된 문구를 과거 작업공간의 삭제로 오인하지 않게 고정한다.
const baselineRef = cp.execFileSync('git', ['rev-parse', '--verify', 'd6c648194118fe0855bceb6b16a51fe208d021a5^{commit}'], { encoding: 'utf8' }).trim();
// 12/4 실험 직전 승인된 화면. UX_BASELINE의 10월 재현 기준은 별도로 유지한다.
const beforeGateValue = '185630195';
const beforeOneStock = '578a74ae098e';
// 12/10 main에 병합된 첫 실행 알림 행의 JSX·CSS·사전만 이 버전과 대조한다.
const stockNotificationRow = '5b57c740c';
const baseline = process.env.UX_BASELINE === '1';
const read = f => baseline ? cp.execFileSync('git', ['show', `${baselineRef}:${f}`], { encoding: 'utf8' }) : fs.readFileSync(f, 'utf8');
const compile = s => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText;
function load(f, context = {}) {
  const exports = {};
  // flowEmptyStates의 ../gammaModel도 가져오는 모듈 기준으로 해석한다.
  const resolve = p => p.startsWith('./') || p.startsWith('../') ? load(path.join(path.dirname(f), p + '.ts'), context) : require(p);
  vm.runInNewContext(compile(read(f)), { exports, require: resolve, setTimeout, clearTimeout, AbortController, Response, fetch: () => { throw Error('외부 연결 금지'); }, ...context });
  return exports;
}
const ast = f => ts.createSourceFile(f, read(f), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find(root, predicate) {
  let result;
  function visit(n) { if (predicate(n)) result = n; else ts.forEachChild(n, visit); }
  visit(root); assert.ok(result, '시험 대상 코드'); return result;
}
function run(code, ctx) { return vm.runInNewContext(compile(code), { ...ctx }); }
const paywall = 'src/components/app/ProPaywall.tsx';
const upsell = 'src/components/app/watchlist/ProUpsellSheet.tsx';
const first = 'src/components/app/FirstRunValueStep.tsx';
const ranks = 'src/app/[locale]/app-view/rankings/page.tsx';
const flow = 'src/lib/app/flowEmptyStates.ts';
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
// 현재 구매 함수는 체험 구매 래퍼를 거친다. 실제 구매 대신 호출해 SDK 결과를 그대로 돌려준다.
const purchaseContext = {
  retry: { ask: () => false }, firstAction() {}, onAskAction: undefined, mode: 'limit', bfSelected: false, offerSelected: false, selectedOffer: { plan: 'monthly' },
  opened: { current: { detail: {} } }, noticeArm: undefined, hardGate: false, trialScreen: false, trialDays: null, variant: undefined,
  onProConfirmed: undefined, keepOpenWhilePro: false, alive: { current: true }, closedByUser: { current: false },
  purchaseWithTrialStart: async ({ purchase, stillOpen }) => stillOpen() ? { res: await purchase(), claimed: false } : null,
  markSessionError() {},
};
for (const [file, name, working] of [[paywall, 'handleSubscribe', 'ctaBusy'], [upsell, 'onStart', 'busy']]) {
  // 일반 CTA와 재시도가 같은 구매 콜백을 사용한다. 여기서는 기존 일반 CTA의 인수로 검증한다.
  const callbackName = !baseline && file === paywall ? 'subscribe' : name;
  const args = callbackName === 'subscribe' ? [purchaseContext.selectedOffer, false] : [];
  test(`4: ${name} 승인 후 권한 지연에 기존 처리 문구 유지`, async () => {
    const root = ast(file);
    const decl = find(root, n => ts.isVariableDeclaration(n) && n.name.getText(root) === callbackName);
    const callback = decl.initializer.arguments[0].getText(root);
    let note = null;
    const fn = run(`(${callback})`, {
      ...purchaseContext, busy: false, purchasePending: false, monthly: {}, funnelSrc: 'other', sheetName: 'limit',
      funnel: async () => ({ trackFunnel() {} }), trackWatchlist() {},
      setBusy() {}, setNote: v => { note = v; }, purchase: async () => ({ ok: true, isPro: false }),
      t: { ctaBusy: '처리 중…' }, c: { busy: '처리 중…' },
    });
    await fn(...args); assert.equal(note, null); // 새 안내 줄을 열지 않는다.
    const label=find(root,n=>ts.isJsxExpression(n)&&n.expression&&n.expression.getText(root).startsWith('busy')&&n.expression.getText(root).includes(`? ${file===paywall?'t.ctaBusy':'c.busy'} :`));
    assert.equal(run(`(${label.expression.getText(root)})`,{busy:false,purchasePending:true,t:{ctaBusy:'처리 중…'},head:{cta:'구매'},c:{busy:'처리 중…',cta:'구매'}}),'처리 중…');
  });
  test(`4: ${name} 정상 성공·취소·오류 유지`, async () => {
    const root = ast(file);
    const decl = find(root, n => ts.isVariableDeclaration(n) && n.name.getText(root) === callbackName);
    for (const [result, expected] of [[{ok:true,isPro:true},null], [{ok:false,isPro:false,cancelled:true},null], [{ok:false,isPro:false},'기존 실패 문구']]) {
      let note, prepaidRequests = 0;
      const fn = run(`(${decl.initializer.arguments[0].getText(root)})`, {
        ...purchaseContext, busy:false, purchasePending:false, monthly:{}, funnelSrc:'other',sheetName:'limit',
        showPrepaid:()=>{prepaidRequests++;},
        funnel:async()=>({trackFunnel(){}}),trackWatchlist(){},setBusy(){},setNote:v=>{note=v;},purchase:async()=>result,
        t:{failed:'기존 실패 문구'},c:{purchaseFailed:'기존 실패 문구'},
      });
      await fn(...args); assert.equal(note,expected);
      assert.equal(prepaidRequests, Number(!baseline && file === paywall && !!result.cancelled));
    }
  });
  test(`4: ${name} 권한 대기 시 구매 버튼 비활성`, () => {
    const root=ast(file);
    const button=find(root,n=>ts.isJsxOpeningElement(n) && n.tagName.getText(root)==='button' && n.getText(root).includes(`onClick={${name}}`));
    const attr=button.attributes.properties.find(n=>n.name?.text==='disabled');
    assert.equal(run(`(${attr.initializer.expression.getText(root)})`,{busy:false,purchasePending:true,monthly:{},previewPrice:null}),true);
  });
}
test('5: 지도는 8초 뒤 대기 상태, 늦게 도착한 레벨은 같은 카드에 반영', () => {
  const root=ast(first);const fn=find(root,n=>ts.isFunctionDeclaration(n)&&n.name?.text==='PickCard');
  let late=false;let timer;
  const element=(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)});
  const ctx={React:{createElement:element,Fragment:'fragment'},useState:()=>[late,v=>{late=v;}],useEffect:f=>f(),
    window:{setTimeout:(fn,ms)=>{assert.equal(ms,8000);timer=fn;return 1;},clearTimeout(){}},
    firstRunCopy:()=>({value:{remove:()=>'',loading:'불러오는 중'}}),wlCopy:()=>({levelsWait:'레벨 갱신 대기'}),
    st:new Proxy({},{get:(_,p)=>p}),AppTickerLogo:'logo',WlIcon:'icon',PositionMap:'지도',levelOutOfRangeText:()=>'',fmtPrice:String,fmtSignedPct:String,emph:x=>x};
  const render=run(`${fn.getText(root)}; PickCard`,ctx);
  const card={t:'TSLA',price:null,changePct:null,levels:null,aiText:null};
  const props={card,loc:'ko',name:'',priceReady:false,levelsReady:false,earn:null,onRemove(){}};
  const nodes=x=>[x,...(x?.children||[]).flatMap(nodes)];
  assert.ok(nodes(render(props)).some(n=>n?.props?.['aria-busy']==='true'));
  timer(); const after=render(props);
  assert.ok(nodes(after).some(n=>n?.type==='지도'), '8초에 기존 지도 대기 상태를 그려야 함');
  const levels={S:100,cw:110,pf:90};
  assert.equal(nodes(render({...props,levelsReady:true,card:{...card,levels}})).find(n=>n?.type==='지도').props.levels,levels);
});
test('6: Flow는 헤더 이후 멈춘 본문도 기한에 종료', async () => {
  const {fetchWithTtfbLimit}=load(flow);
  const stalled=new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('{'));}}));
  let aborted=false;
  const task=(async()=>{const r=await fetchWithTtfbLimit('/모의',25,{},async(_,init)=>{init.signal.addEventListener('abort',()=>{aborted=true;});return stalled;});return r.json();})();
  const result=await Promise.race([task.then(()=> '성공',e=>e.name),new Promise(r=>setTimeout(()=>r('무한 대기'),70))]);
  assert.equal(result,'AbortError'); assert.equal(aborted,true);
});
test('6: 랭킹 실제 effect의 무응답은 실패 상태로 종료', async () => {
  const root=ast(ranks);const effect=find(root,n=>ts.isCallExpression(n)&&n.expression.getText(root)==='useEffect'&&n.arguments[0]?.getText(root).includes('/api/ranking?run=all'));
  let err=false;
  const helper=baseline?null:load('src/lib/app/requestDeadline.ts').fetchResponseWithDeadline;
  const cleanup=run(`(${effect.arguments[0].getText(root)})()`,{AbortController,fetch:()=>new Promise(()=>{}),
    fetchResponseWithDeadline:(url,ms,init)=>helper(url,25,init,()=>new Promise(()=>{})),
    setErr:v=>{err=v;},setRes(){},setMeta(){}});
  await new Promise(r=>setTimeout(r,70));cleanup();assert.equal(err,true);
});
if(!baseline) {
  test('4: 두 화면·빠른 연속 탭은 SDK 구매 1회, 권한 확인 후 성공',async()=>{
    const {createProPurchaseState}=load('src/lib/app/proPurchaseState.ts');const state=createProPurchaseState();
    let calls=0,checks=0,done;const wait=new Promise(r=>{done=r;});
    const buy=async()=>{calls++;await wait;return {ok:true,isPro:false};};
    const check=async()=>{checks++;return true;};
    const a=state.run(buy,check),b=state.run(buy,check);await flush();assert.equal(calls,1);assert.equal(state.getSnapshot(),true);
    done();assert.equal((await a).isPro,true);assert.equal((await b).busy,true);assert.equal(checks,1);assert.equal(state.getSnapshot(),false);
  });
  test('4: 권한 지연·재조회 오류·화면 재진입에도 재구매 금지, 확인 후 해제',async()=>{
    const {createProPurchaseState}=load('src/lib/app/proPurchaseState.ts');
    for(const check of [async()=>false,async()=>{throw Error('모의 실패');}]){
      const state=createProPurchaseState();let calls=0;const buy=async()=>{calls++;return {ok:true,isPro:false};};
      await state.run(buy,check);assert.equal(state.getSnapshot(),true);await state.run(buy,check);assert.equal(calls,1);
      state.confirm();assert.equal(state.getSnapshot(),false);
    }
  });
  test('4: 기존 즉시 성공·취소·오류는 재조회 없이 동일 결과, 재시도 가능',async()=>{
    const {createProPurchaseState}=load('src/lib/app/proPurchaseState.ts');
    for(const result of [{ok:true,isPro:true},{ok:false,isPro:false,cancelled:true},{ok:false,isPro:false,error:'모의 실패'}]){
      const state=createProPurchaseState();let checks=0;const actual=await state.run(async()=>result,async()=>{checks++;return false;});
      assert.equal(actual,result);assert.equal(checks,0);assert.equal(state.getSnapshot(),false);
    }
  });
  test('4: 멈춘 SDK 재조회는 15초 예산 종료 후에도 중복 구매 잠금 유지',async()=>{
    let budget;
    const {createProPurchaseState}=load('src/lib/app/proPurchaseState.ts',{setTimeout:(fn,ms)=>{budget=ms;return setTimeout(fn,5);}});
    const state=createProPurchaseState();await state.run(async()=>({ok:true,isPro:false}),()=>new Promise(()=>{}));
    assert.equal(budget,15000);assert.equal(state.getSnapshot(),true);
  });
  test('6: 헤더 무응답·HTTP 오류·잘못된 JSON·정상 본문·부모 취소',async()=>{
    const {fetchResponseWithDeadline:request}=load('src/lib/app/requestDeadline.ts');
    await assert.rejects(request('/모의',5,{},()=>new Promise(()=>{})),{name:'AbortError'});
    const bad=await request('/모의',100,{},async()=>new Response('실패',{status:503}));assert.equal(bad.status,503);
    const malformed=await request('/모의',100,{},async()=>new Response('{'));await assert.rejects(malformed.json());
    const ok=await request('/모의',100,{},async()=>new Response('{"ok":true}'));assert.deepEqual(await ok.json(),{ok:true});
    const ctl=new AbortController();const task=request('/모의',100,{signal:ctl.signal},async(_,init)=>new Promise((_,reject)=>{init.signal.addEventListener('abort',()=>reject(new Error('모의 취소')));}));ctl.abort();await assert.rejects(task,/모의 취소/);
  });
  test('화면 JSX 태그·속성 이름·문구 사전·CSS 원본 유지',()=>{
    for(const file of [paywall,upsell,first,ranks]){
      const ref = file === first ? stockNotificationRow : beforeOneStock;
      const before=cp.execFileSync('git',['show',`${ref}:${file}`],{encoding:'utf8'});
      const signatures=source=>{const root=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);const out=[];function visit(n){
        // 새 표본 한 장만 별도 렌더 시험에서 검사한다. 기존의 모든 JSX는 이름·속성까지 비교한다.
        if (file === paywall && ts.isJsxElement(n) && n.openingElement.attributes.properties.some(p => p.name?.getText(root) === 'data-one-stock-gate')) return;
        if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n)) {
          const attrs = n.attributes.properties.filter(p => {
            if (file !== paywall) return true;
            // 화면에 표시되지 않는 CTA 관찰 ref·코드 계측 콜백과 ask 전용 닫기 속성.
            const name = p.name?.getText(root);
            if (name === 'ref' && p.initializer?.getText(root) === '{ctaRef}') return false;
            if (name === 'ref' && p.initializer?.getText(root) === '{overlayRef}') return false;   // 12/9 c29 맨 위 모달 확인용(화면 무변화)
            if (n.tagName.getText(root) === 'RedeemCodeLink' && name === 'onOpen') return false;
            if (n.tagName.getText(root) === 'RedeemCodeLink' && name === 'onPurchased' &&
                p.initializer?.getText(root).startsWith('{onAskAction &&')) return false;
            return !(n.tagName.getText(root) === 'button' && ['disabled','data-ask-dismiss'].includes(name) &&
              (p.initializer?.getText(root).startsWith('{dismissAsk ?') ||
               (name === 'disabled' && p.initializer?.getText(root) === '{dismissAsk || exitOffer ? busy || purchasePending : undefined}')));
          });
          out.push([n.tagName.getText(root),attrs.map(p=>p.name?.getText(root))]);
        }ts.forEachChild(n,visit);}visit(root);return out;};
      const expected = signatures(before);
      if (file === paywall) {
        expected.push(['PlayRetrySheet', ['locale', 'reason', 'blocked', 'waiting', 'annual', 'choose', 'manage', 'retry', 'close']]);
        // 승인된 취소 카드와 그 카드를 닫는 입력만 기존 구조에 추가한다.
        // iOS 코드 실패 체험 시트 머리에만 추가된 안내 한 줄.
        const eyebrow = expected.findIndex(([tag]) => tag === 'span');
        // 12/14 기존 머리·카드 속성 그대로 본문과 안내 사이에 영수증 한 줄만 추가한다.
        assert.deepEqual(expected[eyebrow - 1], ['div', ['className']]);
        const card = expected.findIndex(([, attrs]) => attrs.includes('data-gate-value'));
        assert.deepEqual(expected.slice(card + 1, card + 4).map(([tag]) => tag), ['p', 'strong', 'p']);
        expected.splice(card + 3, 0, ['p', ['className', 'data-gate-receipt']]);
        expected.splice(eyebrow, 0, ['p', ['className']]);
        const dialog = expected.find(([, attrs]) => attrs.includes('data-pro-paywall'))[1];
        dialog.splice(dialog.indexOf('role'), 0, 'onClickCapture');
        const terms = expected.findIndex(([tag, attrs]) => tag === 'p' && attrs.includes('data-trial-days'));
        assert.equal(expected[terms + 1][0], 'button');
        expected.splice(terms + 1, 0, ['p', ['className', 'data-play-notice']]);
        // 12/17 결제 버튼 바로 위 신뢰 한 줄(예고 다음·버튼 앞).
        expected.splice(terms + 2, 0, ['p', ['className', 'lang', 'data-trust-line']], ['TrialReminderLine', ['eligible', 'locale', 'src', 'counted']]);
        // 12/17 S1(1회차 체험 제안) 전용 «먼저 1개 무료로 보기» — 결제 버튼 바로 뒤.
        expected.splice(terms + 5, 0, ['button', ['type', 'className', 'data-s1-free', 'disabled', 'onClick']]);
        const note = expected.findIndex(([tag, attrs]) => tag === 'p' && attrs.includes('role'));
        assert.ok(note >= 0);
        expected.splice(note, 0, ['IndiaPrepaidCard', ['locale', 'dismiss', 'shown', 'paywallOpen', 'busy', 'onStart', 'onError']]);
      }
      assert.deepEqual(signatures(read(file)), expected);
      const strings = source => {
        const out = [];
        const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
        function visit(n) {
          if (ts.isStringLiteral(n)) {
            // 퍼널 출처 비교는 계측 조건이다. JSX·문구 사전에 같은 문자열이 있으면 그대로 검사한다.
            const parent = n.parent;
            const funnelComparison = file === paywall && ts.isBinaryExpression(parent) &&
              parent.right === n && parent.left.getText(root) === 'funnelSrc' &&
              [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(parent.operatorToken.kind);
            if (!funnelComparison) out.push(n.text);
          }
          ts.forEachChild(n, visit);
        }
        visit(root);
        return out;
      };
      const currentStrings = new Set(strings(read(file)));
      for(const s of strings(before)) assert.ok(currentStrings.has(s),`기존 문구 보존: ${file}`);
      if (file === paywall || file === ranks) {
        const name = file === paywall ? 'COPY' : 'T';
        const dictionary = source => {
          const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
          return find(root, n => ts.isVariableDeclaration(n) && n.name.getText(root) === name).initializer.getText(root);
        };
        assert.equal(dictionary(read(file)), dictionary(before), `3언어 사전 보존: ${file}`);
      }
    }
  });
}
if(!baseline) {
  test('선불 상품 불일치는 한 번 계측하고 노출하지 않는다 · 대상 밖은 계측 없음', async () => {
    const root = ast('src/components/app/IndiaPrepaidCard.tsx');
    const effect = find(root, n => ts.isCallExpression(n) && n.expression.getText(root) === 'useEffect');
    for (const result of ['prepaid_hidden_mismatch', null]) {
      const events = [], shown = [];
      const doc = new EventTarget();
      doc.visibilityState = 'visible';
      const mount = run('(' + effect.arguments[0].getText(root) + ')', {
        document: doc, isPrepaidSkipReason: r => ['not_in', 'error'].includes(r), loadIndiaPrepaid: async () => result, setOffer: offer => shown.push(offer),
        trackFunnel: stage => events.push(stage),
      });
      mount()();
      const unmount = mount();
      await flush();
      doc.dispatchEvent(new Event('visibilitychange'));
      unmount();
      assert.deepEqual(events, result ? [result] : []);
      assert.deepEqual(shown, []);
    }
  });
  test('선불 카드 닫기는 결과 뒤 · 떠난 카드의 늦은 결과도 한 번 집계', async () => {
    const root = ast('src/components/app/IndiaPrepaidCard.tsx');
    const handler = find(root, n => ts.isFunctionDeclaration(n) && n.name?.text === 'buy');
    for (const stage of ['prepaid_hidden_mismatch', 'prepaid_success', 'prepaid_pending_ent', 'prepaid_pending', 'prepaid_cancel', 'prepaid_error']) {
      for (const leave of [false, true]) {
        let finish, dismissed = 0, errors = 0;
        const events = [];
        const panel = { current: {} };
        const buy = run(handler.getText(root) + '; buy', {
          busy: false, panel, latestTap: { current: 0 }, inflight: { current: false }, buyIndiaPrepaid: () => new Promise(done => { finish = done; }),
          trackFunnel: event => events.push(event), onStart() {},
          dismiss: () => { dismissed++; }, onError: () => { errors++; },
        });
        const pending = buy({});
        assert.equal(dismissed, 0);
        assert.deepEqual(events, ['prepaid_tap']);
        if (leave) panel.current = null;
        finish(stage);
        await pending;
        assert.deepEqual(events, ['prepaid_tap', stage]);
        assert.equal(dismissed, Number(!leave && stage !== 'prepaid_error'));
        assert.equal(errors, Number(!leave && stage === 'prepaid_error'));
      }
    }
  });
  test('Android 뒤로가기는 선불 카드를 먼저 닫고 다음 뒤로가기를 기존 화면에 넘긴다', () => {
    const provider = ast('src/components/native/NativeAppProvider.tsx');
    const listener = find(provider, n => ts.isCallExpression(n) && n.arguments[0]?.text === 'backButton');
    const card = ast('src/components/app/IndiaPrepaidCard.tsx');
    const effect = find(card, n => ts.isCallExpression(n) && n.expression.getText(card) === 'useLayoutEffect' &&
      n.arguments[0].getText(card).includes('app:prepaid-back'));
    for (const hardGate of [false, true]) {
      const document = new EventTarget();
      const panel = { current: { getClientRects: () => [{}], closest: () => null } };
      document.querySelector = () => hardGate ? { contains: el => el === panel.current } : null;
      let closed = 0, pops = 0;
      const detach = run('(' + effect.arguments[0].getText(card) + ')', {
        document, panel, offer: {}, latestTap: { current: 0 }, inflight: { current: false }, dismiss: () => { closed++; },
      })();
      const back = run('(' + listener.arguments[1].getText(provider) + ')', {
        document, Event, handleGateBack: () => !!document.querySelector('[data-hard-gate]'), onbBackAt: 0, onbBackAction: () => 'normal', onboardingOpenNow: () => false,
        window: { history: { back: () => { pops++; } } },
      });
      back({ canGoBack: true });
      assert.deepEqual([closed, pops], [1, 0]);
      detach();
      back({ canGoBack: true });
      assert.deepEqual([closed, pops], [1, Number(!hardGate)]);
    }
  });
  test('신뢰 문구 이동 뒤 버튼 아래 해지·자동 갱신 고지 바이트 보존', () => {
    const before = cp.execFileSync('git', ['show', 'ac5e017ff:' + paywall], { encoding: 'utf8' });
    const fine = source => source.match(/<p className=\{s\.fine\} data-bf-pw-fine=[^\n]+<\/p>/)?.[0];
    assert.ok(fine(before)?.includes('t.trialFine('));
    assert.equal(fine(read(paywall)), fine(before));
  });
  test('화면 CSS·첫 가치·내 종목 3언어 사전은 origin/main과 동일', () => {
    for (const file of [
      'src/components/app/ProPaywall.module.css',
      'src/components/app/FirstRunValueStep.module.css',
      'src/components/app/watchlist/watchlist.module.css',
      'src/components/app/watchlist/copy.ts',
      'src/lib/app/firstRunCopy.ts',
    ]) {
      const ref = ['src/components/app/FirstRunValueStep.module.css', 'src/lib/app/firstRunCopy.ts'].includes(file)
        ? stockNotificationRow : beforeGateValue;
      const before = cp.execFileSync('git', ['show', `${ref}:${file}`], { encoding: 'utf8' });
      const current = fs.readFileSync(file, 'utf8');
      if (file === 'src/components/app/ProPaywall.module.css') {
        assert.ok(current.startsWith(before), '기존 페이월 CSS 바이트 보존');
        const added = require('postcss').parse(current.slice(before.length));
        assert.deepEqual(added.nodes.map(n => [n.type, n.selector]), [
          ['rule', '.gateValue'], ['rule', '.gateInsight'], ['rule', '.gateBridge'], ['rule', '.codeMiss'], ['rule', '.playNotice'], ['rule', '.trustLine'], ['comment', undefined], ['rule', '.trustLine:lang(en):has(> span)'], ['rule', '.s1Free.s1Free'], ['rule', '.s1Free:disabled'],
          ['atrule', undefined],
        ]);
        const shortSheet = added.last;
        assert.equal(shortSheet.name, 'media');
        assert.equal(shortSheet.params, '(max-height: 700px)');
        assert.deepEqual(shortSheet.nodes.filter(n => n.type !== 'comment').map(n => n.toString()),
          ['.sheet.receiptTrial { max-height: 100%; }']);
      } else assert.equal(current, before, `원본 보존: ${file}`);
    }
  });
  // 구매·복원이 함께 쓰는 권한 반영 함수를 실제 코드에서 꺼내 같은 대역 위에서 돌린다.
  const confirmStorePro=ctx=>{
    const root=ast('src/hooks/useProStatus.ts');
    const decl=find(root,n=>ts.isVariableDeclaration(n)&&n.name.getText(root)==='confirmStorePro');
    return run(`(${decl.initializer.arguments[0].getText(root)})`,ctx);
  };
  test('4: 공용 훅 복원 성공은 잠금 해제, 빈 복원·실패는 승인된 구매 잠금 유지',async()=>{
    const root=ast('src/hooks/useProStatus.ts');
    const decl=find(root,n=>ts.isVariableDeclaration(n)&&n.name.getText(root)==='restore');
    for(const result of [{ok:true,isPro:true},{ok:true,isPro:false},{ok:false,isPro:false}]){
      let confirms=0,pro=false,marks=0,notified=0;
      const ctx={
        restorePro:async()=>result,proPurchaseState:{confirm:()=>{confirms++;}},setIsPro:v=>{pro=v;},funnel:async()=>({trackFunnelOutcome(){}}),
        storeProSignal:{mark(){marks++;return true;}},notifyProPurchased:v=>{assert.equal(v,true);notified++;},
      };
      const restore=run(`(${decl.initializer.arguments[0].getText(root)})`,{...ctx,confirmStorePro:confirmStorePro(ctx)});
      assert.equal(await restore('other'),result);assert.equal(confirms,result.isPro?1:0);assert.equal(pro,result.isPro);
      assert.equal(marks,result.isPro?1:0,'복원 성공 PRO 는 모든 게이트에 공유(11/16 밤)');
      assert.equal(notified,result.isPro?1:0,'기능 화면에도 바로 반영(12/23)');
    }
  });
  test('4: 구매 훅은 기존 상품·출처 전달 유지, SDK 리스너 PRO도 잠금 해제',async()=>{
    const root=ast('src/hooks/useProStatus.ts');
    const decl=find(root,n=>ts.isVariableDeclaration(n)&&n.name.getText(root)==='purchase');
    let plan,src,checked=0,pro=false,confirmed=0,announced=0,notified=0;
    const ctx={
      locale:'ko', shellPlatform:()=>'android', isHardGateSource: load('src/lib/app/hardGateAdPass.ts').isHardGateSource,
      purchasePro:async p=>{plan=p;return {ok:true,isPro:false};},require:id=>{assert.equal(id,'@/lib/app/redeem');return {refreshProAfterRedeem:async path=>{assert.equal(path,'sheet');checked++;return true;}};},
      proPurchaseState:{run:async(buy,check)=>{await buy();return {ok:true,isPro:await check()};},confirm(){confirmed++;}},
      setIsPro:v=>{pro=v;},funnel:async()=>({trackFunnelOutcome:(kind,result,s)=>{src=s;}}),
      announceProActivated:()=>{announced++;},storeProSignal:{mark(){purchaseMarks++;return true;}},
      notifyProPurchased:v=>{assert.equal(v,true);notified++;},
    };
    const purchase=run(`(${decl.initializer.arguments[0].getText(root)})`,{...ctx,confirmStorePro:confirmStorePro(ctx)});
    let purchaseMarks=0;
    await purchase('monthly','wl_paywall');await flush();assert.equal(plan,'monthly');assert.equal(src,'wl_paywall');assert.equal(checked,1);assert.equal(pro,true);
    assert.equal(announced,1,'결제 성공은 평점 순간 표식을 남긴다(11/11)');
    assert.equal(purchaseMarks,1,'결제 성공 PRO 는 모든 게이트에 공유(11/16 밤)');
    assert.equal(notified,1,'기능 화면에도 바로 반영(12/23)');
    const apply=find(root,n=>ts.isVariableDeclaration(n)&&n.name.getText(root)==='apply');
    let shared=0,cleared=0,fresh=true,latest=null;
    const sig={mark(){shared++;if(fresh)latest=true;return fresh;},revoke(){cleared++;if(fresh)latest=false;return fresh;},latest:()=>latest};
    const listener=run(`(${apply.initializer.getText(root)})`,{cancelled:false,isProFromCustomerInfo:i=>i.pro,
      proPurchaseState:{confirm(){confirmed++;}},setIsPro:v=>{pro=v;},storeProSignal:sig});
    listener({pro:true});assert.equal(confirmed,2);assert.equal(pro,true);assert.equal(shared,1,'SDK 리스너 PRO 는 모든 게이트에 즉시 공유(11/16 밤)');
    listener({pro:false});assert.equal(shared,1,'무료 알림은 공유 PRO 를 만들지 않는다');assert.equal(cleared,1,'무료 알림(만료·회수)은 공유 PRO 회수로 넘긴다');assert.equal(pro,false);
    fresh=false;listener({pro:true},0);assert.equal(pro,true,'훅 자신의 isPro 동작은 예전 그대로(신호 거부와 무관)');assert.equal(shared,2);
  });
}
if(!baseline) {
  test('6: 랭킹 정상 빈 결과와 요청·본문·형식 실패를 구분, 해제 뒤 반영 금지',async()=>{
    const root=ast(ranks);const effect=find(root,n=>ts.isCallExpression(n)&&n.expression.getText(root)==='useEffect'&&n.arguments[0]?.getText(root).includes('/api/ranking?run=all'));
    for(const mode of ['정상','빈 결과','요청 실패','본문 실패','형식 실패','해제']){
      let err=false,res=null,resolve;
      const response=mode==='정상'?{results:{one:{items:[]}},universe:10}:mode==='빈 결과'?{results:{}}:{};
      const cleanup=run(`(${effect.arguments[0].getText(root)})()`,{AbortController,
        fetchResponseWithDeadline:async()=>{
          if(mode==='해제')return new Promise(r=>{resolve=r;});
          if(mode==='요청 실패')throw Error('모의 요청 실패');
          return {ok:true,json:async()=>{if(mode==='본문 실패')throw Error('모의 본문 실패');return response;}};
        },setErr:v=>{err=v;},setRes:v=>{res=v;},setMeta(){}});
      if(mode==='해제'){cleanup();resolve({ok:true,json:async()=>({results:{late:{}}})});}
      await flush();cleanup();
      assert.equal(err,['요청 실패','본문 실패','형식 실패'].includes(mode));
      assert.equal(!!res,['정상','빈 결과'].includes(mode));
    }
  });
  test('4: SDK가 동기로 예외를 던져도 잠금을 풀고 다음 시도 허용',async()=>{
    const {createProPurchaseState}=load('src/lib/app/proPurchaseState.ts');const state=createProPurchaseState();
    assert.equal((await state.run(()=>{throw Error('모의 예외');},async()=>false)).ok,false);
    assert.equal(state.getSnapshot(),false);
    assert.equal((await state.run(async()=>({ok:true,isPro:true}),async()=>false)).isPro,true);
  });
}
