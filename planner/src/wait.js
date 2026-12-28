// ==== waiting screen: shown whenever the page is about to work long enough to look frozen ====================
// Everything that moves is an opacity or a transform, which browsers keep playing while the page itself is busy.
const wtW=['Nous traçons les murs…','Nous posons le carrelage…','Nous raccordons l’eau et le gaz…','Nous installons les fourneaux…','Nous branchons les hottes…','Derniers réglages avant l’ouverture…'];
let wtE=null,wtT=0,wtK=0;const wtMs={};
const pause=ms=>new Promise(r=>setTimeout(r,ms)),wtBig=()=>{let n=0,a=0;each(()=>{n+=S.items.length;a+=area()});return n>=34||a>=110};
function wtShow(t){wtHide();wtE=document.createElement('div');wtE.id='wt';wtE.setAttribute('role','status');wtE.innerHTML=`<div class="wtb"><div class="wtr" aria-hidden="true">${Array.from({length:9},(_,n)=>`<i style="--n:${n}"></i>`).join('')}</div><b>${t}</b><p class="wtw" aria-hidden="true">${wtW.map((w,n)=>`<span style="--n:${n}">${w}</span>`).join('')}</p><div class="wtp" aria-hidden="true"><i></i></div><p class="wtn">Un grand projet demande quelques instants de plus. Gardez cette page ouverte, tout sera bientôt prêt.</p></div>`;
 // above the dialog that is open, if there is one
 (document.querySelector('dialog[open]')||document.body).append(wtE);wtT=performance.now()}
function wtHide(){wtE?.remove();wtE=null}
// the page is ready when it answers quickly again; returns when the last long task ended
async function wtCalm(){const t0=performance.now();let end=t0,ok=0;while(performance.now()-t0<7e3){const t=performance.now();await pause(90);const n=performance.now();if(n-t>240){end=n;ok=0}else ok++;if(ok>2&&n-t0>450)break}return end}
// a token, so that an answer that comes late never closes the screen of the next one
function waitOn(t,ms=0){const k=++wtK;if(ms)setTimeout(()=>{if(k===wtK&&!wtE)wtShow(t)},ms);else wtShow(t);return async()=>{await wtCalm();if(k!==wtK)return;if(wtE)await pause(Math.max(0,1100-(performance.now()-wtT)));if(k===wtK){wtK++;wtHide()}}}
// heavy work done in one go: announced first when the project is big, or when this device was slow the last time
function heavy(k,t,f){const go=()=>{const t0=performance.now(),r=f();wtCalm().then(e=>wtMs[k]=e-t0);return r};if(wtE)return go();if(!(wtMs[k]>900||wtBig()&&!(wtMs[k]<350)))return go();const off=waitOn(t);return new Promise(r=>requestAnimationFrame(()=>setTimeout(r,90))).then(()=>{try{return go()}finally{off()}})}
