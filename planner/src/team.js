// ==== inside Stocky: the page around this one saves the plan and gives it back ====
// TEAM = {plan, state, view, ask(), change()}. state: a plan saved here, as ser() wrote it.
// view: a plan sent by a website, which only holds what the client asked for.
const noId=o=>{const{id,...q}=o;return JSON.stringify(q)};
function fromView(v){let id=0;const at=i=>{const k=N[i.nk]&&N[i.nk][2].some(p=>p.id===i.id)?i.nk:Object.keys(N).find(q=>N[q][2].some(p=>p.id===i.id));return k&&[k,N[k][2].findIndex(p=>p.id===i.id)]};
 const fl=v.floors.map((f,n)=>{const X=f.room.poly.map(q=>q[0]),Y=f.room.poly.map(q=>q[1]);return{name:f.name||'Rez-de-chaussée',shape:'free',lock:[],ph:[],cs:-1,miss:[],tc:1,short:null,tight:'',zn:f.zn,...(f.mz?{mz:1}:{}),lv:f.lv??n,dw:f.room.dw,poly:f.room.poly,door:f.room.door,W:Math.max(...X),D:Math.max(...Y),vue:f.vue,vin:f.vin,
  ob:[...(f.ob||[]).map(o=>({...o,id:++id})),...f.items.filter(i=>i.fx).map(i=>({t:i.fx,id:++id,x:i.x,y:i.y,a:i.a,w:i.w,d:i.d,dv:1,...(i.g?{g:i.g}:{})}))],
  items:f.items.filter(i=>!i.fx).map(i=>{const p={id:++id,x:i.x,y:i.y,a:i.a},q=i.id&&at(i);
   // a product that Stocky no longer offers stays on the plan at its size, as a line to price
   if(!q)return{k:'x',...p,n:i.n,w:i.w,d:i.d,h:i.h};
   return{k:q[0],o:q[1],...p,c:i.c||0,...(i.b?{b:i.b}:{}),...(i.rd?{rd:1}:{}),...(i.g?{g:i.g}:{}),...(i.cg?{cg:i.cg}:{})}})}});
 // stairs and lifts were written on each level they cross: one again, so that they move together
 const sh=[];if(fl.length>1)for(const o of fl.flatMap(f=>f.ob.filter(q=>q.t==='st'||q.t==='li'))){const k=noId(o);if(sh.some(q=>noId(q)===k))continue;if(fl.filter(f=>f.ob.some(q=>noId(q)===k)).length>1||o.hi!==undefined)sh.push(o)}
 for(const f of fl)f.ob=f.ob.filter(o=>!sh.some(q=>noId(q)===noId(o)));
 return JSON.stringify({fl,sh,cur:0,con:v.con,seats:v.seats,rg:v.floors.flatMap(f=>f.items).find(i=>i.g)?.g||'m',...(Number.isInteger(v.sty)?{sty:v.sty}:{}),meals:v.meals||0,inf:v.inf||{},want:{},no:[],id:id+1})}
if(TEAM&&!VIEW){document.body.classList.add('team');
 const open=t=>{deser(t);load(gnd());stash();V.ez&&ezClose();Un.length=0;all();requestAnimationFrame(fit)};
 try{if(TEAM.state)open(TEAM.state);else if(TEAM.view)open(fromView(TEAM.view))}catch(e){console.error(e);TEAM.failed?.()}
 $('ask').innerHTML='Enregistrer';
 $('ask').onclick=()=>{if(V.tool!=='sel')tool('sel');sel=null;props();TEAM.ask()};
 // what Stocky reads when it saves
 // a question still open shows a sample of equipment, which is not the plan
 const ready=()=>!V.ez||EZ.step==='res'&&!EZ.busy;
 window.planner={state:ser,plan:payload,ready,problems:()=>({misplaced:wrong(),empty:!ready()||!cata()}),
  // the same need with another product, wherever the plan has it; false when it does not fit
  swap(from,to){if(!ready())return false;const k=Object.keys(N).find(q=>N[q][2].some(p=>p.id===from)),a=k?N[k][2].findIndex(p=>p.id===from):-1,b=k?N[k][2].findIndex(p=>p.id===to):-1;if(a<0||b<0)return false;
   const c=S.cur,t=ezTry(()=>{const ok=each(()=>{const ids=S.items.filter(i=>i.k===k&&i.o===a).map(i=>i.id);return!ids.length||ezSwap(ids,b)&&!S.items.some(i=>bad(i))}).every(Boolean);load(c);return ok});if(!t)return false;sel=null;EZ.row='';ezDo(t);return true}}}
