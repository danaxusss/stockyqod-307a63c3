// ==== several 3D pictures per plan ==========================================
// One view of the whole floor, always there, and views from inside at eye level. All floors together: VMAX pictures.
// An entry is {k} (suggested, worked out from the layout), {k,x,y,a,p,z} (placed by hand) or {k:'all',a,p,z} (from outside).
const VMAX=5,EYE=160,VN={cook:'Cuisson',wash:'Plonge',sal:'Salle',bar:'Comptoir',prep:'Préparation',stock:'Froid et stockage',in:'Vue intérieure',all:'Vue extérieure'};
const kindOf=i=>{if(isT(i)||mod3(i)==='chair')return'sal';const z=zone(i);return z==='salle'?'bar':z==='air'||z==='x'||(i.s?.nk||i.k)==='lave-mains'?'':z};
// what can be seen on this floor, most useful first
const kinds=()=>{const M=new Set(S.items.map(kindOf)),L=S.con==='cafe'?['bar','sal','cook','wash','prep','stock']:['cook','wash','sal','bar','prep','stock'];return L.filter(k=>M.has(k))};
// the inside and outside views of every floor, within the limit
function vlist(){const K=each(()=>kinds()),n=S.fl.length,ed=S.fl.some(f=>f.vin),out=S.fl.map(f=>f.vin?f.vin.filter(Boolean):[]);
 if(!ed){let c=Math.max(0,4-n);const g=gnd(),O=[g,...K.map((_,f)=>f).filter(f=>f!==g)];for(let r=0;c>0&&r<6;r++)for(const f of O)if(c>0)if(K[f][r]){out[f].push({k:K[f][r]});c--}}
 let c=VMAX-n;return out.map((L,f)=>{const q=L.filter(e=>e.a!==undefined||K[f].includes(e.k)).slice(0,Math.max(0,c));c-=q.length;return q})}
const vcount=L=>L.length+L.reduce((s,q)=>s+q.length,0);
// change the list of one floor. From the first change on, the list is the client's own.
const vedit=(n,f)=>{const L=vlist();f(L[n],L);S.fl.forEach((q,i)=>q.vin=L[i]);S.vin=S.fl[S.cur].vin};

const segX=(a,b,p,q)=>{const d=(u,v,w)=>(v[0]-u[0])*(w[1]-u[1])-(v[1]-u[1])*(w[0]-u[0]);return d(a,b,p)*d(a,b,q)<0&&d(p,q,a)*d(p,q,b)<0};
const dSeg=(q,a,b)=>{const x=b[0]-a[0],y=b[1]-a[1],t=cl(((q[0]-a[0])*x+(q[1]-a[1])*y)/(x*x+y*y||1),0,1);return Math.hypot(q[0]-a[0]-x*t,q[1]-a[1]-y*t)};
// the open leaves of the outside doors, where the 3D draws them
const leaves=()=>walls(S.poly).flatMap((w,i)=>{const D=i===S.door.e&&ent()?[[S.door.t,DW()]]:[];for(const o of S.ob)if(o.t==='do'&&!obad(o)){const x=o.x-w.p[0],y=o.y-w.p[1],t=x*w.u[0]+y*w.u[1];if(Math.abs(x*w.n[0]+y*w.n[1])<3&&t>0&&t<w.L)D.push([t,o.w])}
 return D.flatMap(([t,b])=>b>=130?[[t+b/4,b/2],[t+b/4,b/2]]:[[t,b]]).map(([t,b])=>{const e=t+b/2-2,l=b-4,q=[w.p[0]+w.u[0]*e,w.p[1]+w.u[1]*e],c=-l*Math.cos(1.15),d=l*Math.sin(1.15);return[q,[q[0]+w.u[0]*c+w.n[0]*d,q[1]+w.u[1]*c+w.n[1]*d]]})});
// the floor as someone walking in it knows it: walls, furniture to walk around, tall things that hide the rest
function walkMap(){const w=S.poly.map((p,i)=>[p,S.poly[(i+1)%S.poly.length]]),n=[];for(const o of inner()){const e=t=>[o.p[0]+o.u[0]*t,o.p[1]+o.u[1]*t];if(o.h==='z'){const t=FC().p.t;n.push([e(0),e(t-45)],[e(t+45),e(o.L)])}else n.push([e(0),e(o.L)])}
 const box=(R,id)=>R.map((p,i)=>[p,R[(i+1)%4],id]),O0=obs().filter(o=>o.t!=='wa'),O=O0.map(o=>orc(o)),I=S.items.filter(i=>!air(i)&&!under(i)),R=I.map(i=>rect(i)),dr=leaves(),tall=[...w,...n,...dr.map(s=>[...s,'do']),...O0.filter(o=>!(fxt(o)&&fxh(o)<=140)&&!(o.t==='st'&&role(o)==='t')).flatMap(o=>box(orc(o))),...I.flatMap((i,k)=>P(i).h>140?box(R[k],i.id):[])];
 const free=(x,y,m=1)=>pip([x,y],S.poly)&&![...O,...R].some(r=>pip([x,y],r)||r.some((p,i)=>dSeg([x,y],p,r[(i+1)%4])<16*m))&&!w.some(s=>dSeg([x,y],...s)<28*m)&&!n.some(s=>dSeg([x,y],...s)<22*m)&&!dr.some(s=>dSeg([x,y],...s)<30*m);
 const LB=I.flatMap((i,k)=>kindOf(i)&&P(i).h<=140?box(R[k],i.id):[]),kd=new Map(I.map(i=>[i.id,kindOf(i)]));
 return{free,over:(a,b,k)=>LB.some(s=>kd.get(s[2])!==k&&segX(a,b,s[0],s[1])),see:(a,b,id)=>!tall.some(s=>s[2]!==id&&segX(a,b,s[0],s[1])),bb:[Math.min(...S.poly.map(q=>q[0])),Math.min(...S.poly.map(q=>q[1])),Math.max(...S.poly.map(q=>q[0])),Math.max(...S.poly.map(q=>q[1]))]}}
const spots=(W,m)=>{const[x0,y0,x1,y1]=W.bb,st=Math.max(20,Math.sqrt((x1-x0)*(y1-y0)/900)),L=[];for(let x=x0+st/2;x<x1;x+=st)for(let y=y0+st/2;y<y1;y+=st)if(W.free(x,y,m))L.push([x,y]);return L};
// nearest place where someone can stand
const stand=(x,y)=>{const W=walkMap();for(const m of[1,.5,.1]){if(W.free(x,y,m))return[x,y];const L=spots(W,m);if(L.length)return L.sort((a,b)=>Math.hypot(a[0]-x,a[1]-y)-Math.hypot(b[0]-x,b[1]-y))[0]}return[x,y]};
const HF=39*Math.PI/180,dA=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
// where to stand, and where to look, to show one part of the floor best
let vaC=new Map(),vaK='';function vauto(k){const key=JSON.stringify([S.cur,S.fl.length,S.dw,S.poly,S.zn,S.ob,S.sh,S.items.map(i=>[i.k,i.o,i.x|0,i.y|0,i.a|0])]);if(key!==vaK){vaK=key;vaC=new Map()}if(vaC.has(k))return vaC.get(k);
 const W=walkMap();let L=[];for(const m of[1,.5,.1])if((L=spots(W,m)).length)break;
 const A=S.items.filter(i=>!air(i)&&mod3(i)!=='chair').map(i=>{const p=P(i),t=i.a*Math.PI/180;return{id:i.id,x:i.x,y:i.y,w:p.w,h:Math.min(170,p.h),f:isT(i)?null:[-Math.sin(t),Math.cos(t)],on:k==='in'||kindOf(i)===k}});let best=null;
 for(const q of L){const T0=[];for(const t of A){const x=t.x-q[0],y=t.y-q[1],d=Math.hypot(x,y);if(d<45||!W.see(q,[t.x,t.y],t.id))continue;T0.push({a:Math.atan2(y,x),d,h:t.h,s:t.w*(t.on?1:.12)*(t.f?.35+.65*Math.max(0,-(x*t.f[0]+y*t.f[1])/d):1)*(d<170?d/170:d>420?420/d:1)*(t.on&&k!=='in'&&W.over(q,[t.x,t.y],k)?.5:1)})}
  if(!T0.length)continue;const main=T0.reduce((a,b)=>b.s>a.s?b:a);let a=main.a,G=T0;for(let n=0;n<3;n++){G=T0.filter(t=>Math.abs(dA(t.a,a))<HF);if(!G.length)break;let X=0,Y=0;for(const t of G){X+=Math.cos(t.a)*t.s;Y+=Math.sin(t.a)*t.s}a=Math.atan2(Y,X)}
  let s=0,h=0,d=0;for(const t of T0){const o=Math.abs(dA(t.a,a))/HF;if(o<1){s+=t.s*(o>.75?.6:1);h+=t.h*t.s;d+=t.d*t.s}}if(!s)continue;if(!best||s>best.s)best={s,x:q[0],y:q[1],a,p:-(k==='sal'?cl(Math.atan2(EYE-h/s*.72,d/s)*.45,.02,.2):cl(Math.atan2(EYE-h/s*.72,d/s)*(k==='bar'?.65:.85),k==='bar'?.05:.1,.42))}}
 const o=best?{x:Math.round(best.x),y:Math.round(best.y),a:best.a,p:best.p,z:1}:(()=>{const[x,y]=stand((W.bb[0]+W.bb[2])/2,(W.bb[1]+W.bb[3])/2);return{x,y,a:-Math.PI/2,p:-.2,z:1}})();vaC.set(k,o);return o}
// an entry, ready for the camera. A place that furniture has taken since is left for the nearest free one.
const vres=e=>{if(e.k==='all')return e;if(e.a===undefined)return{...vauto(e.k),k:e.k};const[x,y]=stand(e.x,e.y);return{...e,x,y}};
const rv3=e=>Object.fromEntries(Object.entries(e).map(([k,v])=>[k,typeof v==='number'?Math.round(v*1e3)/1e3:v]));

// the camera inside: full walls, a ceiling, and light from above
function aimIn(w,h,v){const{r,c,l}=R3,as=w/h,X=S.poly.map(q=>q[0]/100),Y=S.poly.map(q=>q[1]/100),mx=(Math.max(...X)+Math.min(...X))/2,mz=(Math.max(...Y)+Math.min(...Y))/2,q=Math.hypot(Math.max(...X)-mx,Math.max(...Y)-mz)+1;
 c.aspect=as;c.fov=Math.min(82,2*Math.atan(Math.tan(HF)*v.z/as)*180/Math.PI);c.near=.05;c.position.set(v.x/100,EYE/100,v.y/100);const cp=Math.cos(v.p);c.lookAt(c.position.x+Math.cos(v.a)*cp,EYE/100+Math.sin(v.p),c.position.z+Math.sin(v.a)*cp);c.updateProjectionMatrix();c.updateMatrixWorld();
 Object.assign(l.shadow.camera,{left:-q,right:q,top:q,bottom:-q,far:q*4+20});l.shadow.camera.updateProjectionMatrix();l.position.set(mx+q*.35,q*2+6,mz+q*.22);l.target.position.set(mx,0,mz);
 for(const o of[...R3.walls,...R3.inn]){o.full.visible=true;o.low.visible=false}R3.ceil.visible=true;const li=l.intensity,bg=R3.s.background;l.intensity=1.25;R3.s.background=M.sky||(M.sky=new T.Color(.78,.88,.98));try{if(!(QH&&photo(w,h,1,QH)))r.render(R3.s,c)}finally{l.intensity=li;R3.s.background=bg;R3.ceil.visible=false;c.fov=32;c.near=.1;c.updateProjectionMatrix()}}
// one picture of the list
const picV=(w,h,e,o={})=>e?.k&&e.k!=='all'?pic3(w,h,{in:vres(e)}):pic3(w,h,{...o,v:e||vueOf()});
const vname=(e,L=[])=>{if(!e)return'Vue d’ensemble';const same=L.filter(q=>q.k===e.k),t=VN[e.k]||VN.in;return same.length>1?`${t} ${same.indexOf(e)+1}`:t};
