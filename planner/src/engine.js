const $=i=>document.getElementById(i),esc=t=>String(t).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const D0=window.CGK,VIEW=D0.plan||null,TEAM=D0.team||null,ag=(client,agent)=>TEAM?agent:client;
// the site can keep the plan until an adviser has talked to the client: DOC picks the text for each case
const NODOC=D0.doc===0,DOC=(a,b)=>NODOC?b:a;
const C={resto:'Restaurant',cafe:'Coffee shop',hotel:'Hôtel',pat:'Pâtisserie',bouch:'Boucherie',pizza:'Pizzeria',snack:'Snack',boul:'Boulangerie'},CK=Object.keys(C);
// need: [label, zone, options, model, flag, use per activity]
const N={};(D0.cat||[]).forEach(n=>{N[n.id]=[n.n,n.z,n.opts,n.m,n.f,n.sec]});
// tables and chairs are offered by range, not by model: the sales team picks the product later. S.rg = range of the whole project
const RG={e:'Économique',m:'Milieu de gamme',l:'Luxe'},rgOf=i=>i.s?i.s.g||'':i.g||S.rg,cgOf=i=>i.s?i.s.cg||i.s.g||'':i.cg||S.rg,rgSel=(id,t,v)=>`<label for="${id}">${t}<select id="${id}">${Object.keys(RG).map(k=>`<option value="${k}" ${k===v?'selected':''}>${RG[k]}</option>`).join('')}</select></label>`;
// one range for the whole room: tables, chairs and benches changed one by one follow again
const setRg=k=>{S.rg=k;each(()=>{S.items=S.items.map(({g,cg,...i})=>i);S.ob=S.ob.map(({g,...o})=>o)})};
for(const n of Object.values(N))if(n[3]==='dtable')n[2]=n[2].map(p=>({...p,n:`Table ${p.w} × ${p.d}`}));else if(n[3]==='chair')n[2]=n[2].slice(0,1).map(p=>({...p,n:'Chaise'}));
const CATS={cook:'Cuisson',stock:'Froid et stockage',prep:'Préparation',wash:'Laverie',air:'Hottes et étagères',bar:'Bar et café',salle:'Salle et vitrines'};
const S={step:0,con:'pizza',shape:'rect',W:600,D:500,poly:[],door:{e:2,t:500},lock:[],ph:[],pen:null,cs:-1,seats:60,items:[],sel:0,hist:[],id:1,miss:[],open:'cook',view:!!VIEW,name:'Rez-de-chaussée',zn:{m:'k'},tc:0,short:null,shy:'',cur:0,fl:[],sh:[],ob:[],os:0,want:{},no:[],rg:'m'};
const mod=(n,m)=>((n%m)+m)%m;
// Z = the zone being worked on (a part of the floor with its own outline). Without it, the whole floor.
let Z=null;const R=()=>Z?Z.poly:S.poly,within=(c,f)=>{const o=Z;Z=c;try{return f()}finally{Z=o}};
const walls=(p=R())=>p.map((q,i)=>{const e=p[(i+1)%p.length],L=Math.hypot(e[0]-q[0],e[1]-q[1])||1,u=[(e[0]-q[0])/L,(e[1]-q[1])/L];return{i,p:q,L,u,n:[-u[1],u[0]],a:Math.atan2(u[1],u[0])*180/Math.PI}});
const signed=p=>p.reduce((a,q,i)=>{const e=p[(i+1)%p.length];return a+q[0]*e[1]-e[0]*q[1]},0)/2;
const area=()=>Math.abs(signed(S.poly))/1e4,zarea=()=>Math.abs(signed(R()))/1e4;
const cross=(a,b,c,d)=>{const f=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);return f(a,b,c)*f(a,b,d)<0&&f(c,d,a)*f(c,d,b)<0};
const pip=(q,p)=>{let c=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const a=p[i],b=p[j];if((a[1]>q[1])!==(b[1]>q[1])&&q[0]<(b[0]-a[0])*(q[1]-a[1])/(b[1]-a[1])+a[0])c=!c}return c};
const simple=p=>{if(p.length<3||Math.abs(signed(p))<4e4)return false;const n=p.length;for(let i=0;i<n;i++){if(Math.hypot(p[i][0]-p[(i+1)%n][0],p[i][1]-p[(i+1)%n][1])<20)return false;for(let j=i+2;j<n;j++)if(!(i===0&&j===n-1)&&cross(p[i],p[(i+1)%n],p[j],p[(j+1)%n]))return false}return true};
// bring the plan back to 0,0, turn it clockwise, keep the door on a usable wall
function norm(){let p=S.poly;if(signed(p)<0){const n=p.length;p=p.slice().reverse();S.door={e:mod(n-2-S.door.e,n),t:1e4};S.lock=[]}
 S.poly=p.map(q=>[Math.round(q[0]),Math.round(q[1])]);stash();const F=S.fl.map(f=>f.poly).flat(),x=Math.min(...F.map(q=>q[0])),y=Math.min(...F.map(q=>q[1]));
 if(x||y){const m=o=>({...o,x:o.x-x,y:o.y-y}),q=v=>[v[0]-x,v[1]-y];S.sh=S.sh.map(m);for(const f of S.fl){f.poly=f.poly.map(q);f.ob=f.ob.map(m);f.items=f.items.map(m);if(f.zn.a)f.zn={...f.zn,a:q(f.zn.a),b:q(f.zn.b)}}cam.x-=x;cam.y-=y}
 for(const f of S.fl){f.W=Math.max(...f.poly.map(q=>q[0]));f.D=Math.max(...f.poly.map(q=>q[1]))}load(S.cur);
 const w=walls();let d=w[S.door.e];if(!d||d.L<100)d=w.reduce((a,b)=>b.L>a.L?b:a);if(S.dw>d.L-4)S.dw=Math.max(70,Math.floor(d.L-6));const h=DW()/2+.5;S.door={e:d.i,t:Math.max(h,Math.min(d.L-h,S.door.t))};fixZ()}
// ---- kitchen and dining zones: a partition from wall to wall splits the floor in two
const SHARE={resto:.4,cafe:.3,hotel:.4,pat:.45,bouch:.45,pizza:.4,snack:.45,boul:.5};
const onEdge=q=>walls(S.poly).map(w=>{const x=q[0]-w.p[0],y=q[1]-w.p[1];let t=Math.max(0,Math.min(w.L,x*w.u[0]+y*w.u[1]));if(t<20)t=0;if(w.L-t<20)t=w.L;return{e:w.i,t,w,q:[w.p[0]+w.u[0]*t,w.p[1]+w.u[1]*t],d:Math.hypot(x-w.u[0]*t,y-w.u[1]*t)}}).reduce((a,b)=>b.d<a.d-.01?b:a);
// kitchen = the outline walked from a to b, dining = from b back to a. The last edge of each part is the partition
function split(a,b){const A=onEdge(a),B=onEdge(b),n=S.poly.length;if(A.e===B.e)return null;const run=(f,t)=>{const o=[f.q];for(let k=f.e;k!==t.e;){k=mod(k+1,n);o.push(S.poly[k])}o.push(t.q);return o.filter((q,i)=>!i||Math.hypot(q[0]-o[i-1][0],q[1]-o[i-1][1])>1)};
 const d=S.door;for(const q of[A,B]){const w=walls(S.poly)[d.e],x=(q.q[0]-w.p[0])*w.u[0]+(q.q[1]-w.p[1])*w.u[1],y=Math.abs((q.q[0]-w.p[0])*w.n[0]+(q.q[1]-w.p[1])*w.n[1]);if(y<2&&ent()&&Math.abs(x-d.t)<DW()/2+4.5)return null}
 const k=run(A,B),s=run(B,A);return signed(k)>0&&signed(s)>0&&simple(k)&&simple(s)?{k,s,a:A.q,b:B.q}:null}
let cuts={};
function splits(){const P0=S.poly,tot=signed(P0),d=doorAt(),dq=[d.x,d.y],O=obs().map(o=>orc(o)),key=P0.join()+'|'+dq+'|'+O.join();if(cuts.key===key)return cuts.l;const l=[];
 for(const w of walls(P0)){for(let t=0;t<=w.L;t+=Math.max(10,w.L/40)){const o=[w.p[0]+w.u[0]*t,w.p[1]+w.u[1]*t],c=[];P0.forEach((q,i)=>{const e=P0[(i+1)%P0.length],f=v=>(v[0]-o[0])*w.u[0]+(v[1]-o[1])*w.u[1],x=f(q),y=f(e);if(x>0!==y>0){const m=x/(x-y);c.push([q[0]+(e[0]-q[0])*m,q[1]+(e[1]-q[1])*m])}});if(c.length!==2)continue;
  let g=split(c[0],c[1]);if(!g)continue;if(walls(g.k).slice(0,-1).some(v=>{const x=dq[0]-v.p[0],y=dq[1]-v.p[1],q=x*v.u[0]+y*v.u[1];return q>=0&&q<=v.L&&Math.abs(x*v.n[0]+y*v.n[1])<2}))g={k:g.s,s:g.k,a:g.b,b:g.a};
  l.push({...g,sh:Math.abs(signed(g.k)/tot),c:mid(g.k),pn:Math.hypot(g.a[0]-g.b[0],g.a[1]-g.b[1])/Math.sqrt(tot)*.6+(O.some(q=>q.some((c,k)=>cross(g.a,g.b,c,q[(k+1)%4])))?3:0)})}}
 cuts={key,l};return l}
const mid=p=>p.reduce((a,q)=>[a[0]+q[0]/p.length,a[1]+q[1]/p.length],[0,0]);
// lay.sd: the kitchen goes to another side of the room, lay.r: a larger or smaller kitchen
function autoSplit(){const l=S.lay||{},r=(S.zn.r||kShare())*(l.r||1),dist=Math.sqrt(signed(S.poly))*.22,used=[];let best=null;for(let k=0;k<=(l.sd||0);k++){let b=null;for(const g of splits()){const dl=Math.hypot(g.a[0]-g.b[0],g.a[1]-g.b[1]),dp=l.ln&&S.con==='snack'?g.sh*signed(S.poly)/dl:0,sc=dp?Math.abs(dp-l.ln)/45+(g.pn>=3?3:0)-dl/Math.sqrt(signed(S.poly))*1.6+(g.sh>.6?9:0):Math.abs(g.sh-r)*4+g.pn;if((!b||sc<b.sc)&&!used.some(u=>Math.hypot(u.c[0]-g.c[0],u.c[1]-g.c[1])<dist))b={sc,...g}}if(!b||best&&b.sc>best.sc+1.6)break;used.push(b);best=k?b:best||b}
 return best}
// keep the partition valid after the room changed
function fixZ(){fixZ0();hfix()}
function fixZ0(){const z=S.zn;S.tight='';if(z.m!=='ks')return;let g=(z.mv||S.tc)&&z.a?split(z.a,z.b):null;if(!g){g=autoSplit();z.mv=0}if(!g){z.m='k';delete z.a;delete z.b;S.tight='Cette pièce est trop petite pour deux zones.';return}z.a=g.a;z.b=g.b;z.w??=1;z.t??=.85;if(!z.mv&&z.w){const O=obs().flatMap(o=>[orc(o),...lands(o)]),ok=t=>{const o=z.t;z.t=t;const p=FC().p;z.t=o;return p&&!O.some(q=>hit(q,rc(p.x,p.y,p.a,95,180)))};if(O.length&&!ok(z.t))z.t=[.85,.15,.5,.7,.3].find(ok)??z.t}}
// ---- stairs, lifts and pillars. Stairs and lifts cross the building: every floor shares them (S.sh). A pillar belongs to one floor (S.ob)
const OT={st:['Escalier',300,110],li:['Ascenseur',160,160],pi:['Poteau',40,40],wa:['Cloison',200,10],wi:['Fenêtre',120,15],do:['Porte',90,15],ea:['Arrivée d’eau',16,16],ev:['Évacuation',16,16],ga:['Arrivée de gaz',16,16],pp:['Passe-plat',120,15],rv:['Retour vaisselle',100,15]},OA={st:'l’escalier',li:'l’ascenseur',pi:'un poteau',wa:'une cloison'};
const loc=(o,x,y)=>{const t=o.a*Math.PI/180;return[o.x+x*Math.cos(t)-y*Math.sin(t),o.y+x*Math.sin(t)+y*Math.cos(t)]};
const orc=(o,g=0)=>rc(o.x,o.y,o.a,o.w+g,o.d+g),lands=o=>{const f=(x,y,w,d)=>{const c=loc(o,x,y);return rc(c[0],c[1],o.a,w,d)};if(o.t==='li')return[f(0,o.d/2+45,o.w,90)];if(o.t==='tr')return[f(0,o.d/2+35,trD(o),70)];if(o.t!=='st')return[];const r=role(o);return[...(r!=='t'?[f(-o.w/2-40,0,80,o.d)]:[]),...(r!=='u'?[f(o.w/2+40,0,80,o.d)]:[])]};
// water, drain and gas points: they block nothing, equipment may stand on them
const utl=o=>o.t==='ea'||o.t==='ev'||o.t==='ga',UT=['ea','ev','ga'],UL={ea:'eau',ev:'évacuation',ga:'gaz'};
const usnap=q=>{let b=null;for(const w of walls(S.poly)){const x=q[0]-w.p[0],y=q[1]-w.p[1],t=x*w.u[0]+y*w.u[1],n=Math.abs(x*w.n[0]+y*w.n[1]);if(t>8&&t<w.L-8&&n<30&&(!b||n<b.n)){const m=Math.max(8,Math.min(w.L-8,Math.round(t/5)*5));b={n,x:w.p[0]+w.u[0]*m,y:w.p[1]+w.u[1]*m,a:w.a}}}return b?{x:b.x,y:b.y,a:b.a}:{x:Math.round(q[0]/5)*5,y:Math.round(q[1]/5)*5,a:0}};
const onW=o=>walls(S.poly).some(w=>{const x=o.x-w.p[0],y=o.y-w.p[1],t=x*w.u[0]+y*w.u[1];return t>-3&&t<w.L+3&&Math.abs(x*w.n[0]+y*w.n[1])<3});
// what each piece has to be connected to. Gas is read in the product's name
const WET={plonge:['ea','ev'],'lave-vaisselle':['ea','ev'],'lave-verres':['ea','ev'],'lave-mains':['ea','ev'],'machine-a-glacons':['ea','ev'],'machine-a-cafe':['ea','ev'],'cuiseur-a-pates':['ea','ev'],'marmite-sauteuse':['ea']};
const plug=i=>{const k=i.k==='x'?'':i.s?i.s.nk||'':i.k;return[...(WET[k]||[]),...(i.k!=='x'&&/\bgaz\b/i.test(B(i).n)&&zone(i)==='cook'?['ga']:[])]};
const upts=t=>S.ob.filter(o=>o.t===t&&!obad(o)),near=(i,t)=>upts(t).reduce((b,o)=>{const d=Math.hypot(o.x-i.x,o.y-i.y);return!b||d<b.d?{o,d}:b},null);
// hatches: openings above a counter. pp = plates go out to the dining room, rv = dirty dishes come back. They also go in the
// partition and in inner walls (o.h = 'z' or the id of that wall); their +y side is the kitchen side
const hat=o=>o.t==='pp'||o.t==='rv',opn=o=>o.t==='wi'||o.t==='do'||hat(o);
const inner=()=>{const L=[],F=FC(),n=u=>[-u[1],u[0]];if(F.p&&S.zn.w&&S.zn.a)L.push({p:S.zn.a,u:F.p.u,n:n(F.p.u),L:F.p.L,a:F.p.a,h:'z',d:8});for(const o of S.ob)if(o.t==='wa'){const t=o.a*Math.PI/180,u=[Math.cos(t),Math.sin(t)];L.push({p:loc(o,-o.w/2,0),u,n:n(u),L:o.w,a:o.a,h:o.id,d:o.d})}return L};
const onL=(o,w)=>{const x=o.x-w.p[0],y=o.y-w.p[1],t=x*w.u[0]+y*w.u[1];return Math.abs(mod(w.a-o.a+90,180)-90)<1&&Math.abs(x*w.n[0]+y*w.n[1])<3&&t>=o.w/2-1&&t<=w.L-o.w/2+1};
const inH=o=>hat(o)&&!walls(S.poly).some(w=>onL(o,w))?inner().find(w=>onL(o,w))||null:null;
const hats=()=>{const F=FC();return F.hats||(F.hats=S.ob.filter(o=>hat(o)&&!obad(o)).map(o=>{const h=inH(o),c=loc(o,0,h?0:30);return rc(c[0],c[1],o.a,o.w,h?h.d+110:60)}))};
// on an inner wall, the side that faces the kitchen, else the side of the point given
const hside=(w,x,y,q)=>{const F=FC(),s=v=>[x+w.n[0]*v,y+w.n[1]*v];if(w.h==='z'&&F.k)return pip(s(30),F.k.poly)?w.a:w.a+180;return!q||(q[0]-x)*w.n[0]+(q[1]-y)*w.n[1]>=0?w.a:w.a+180};
// hatches follow the partition or the inner wall that carries them
function hfix(){if(!S.ob.some(o=>hat(o)&&o.h!==undefined))return;const W=inner(),L=S.ob.map(o=>{if(!hat(o)||o.h===undefined||!obad(o))return o;const w=W.find(w=>w.h===o.h);if(!w||w.L<54)return null;const v=Math.min(o.w,w.L-4),t0=(o.x-w.p[0])*w.u[0]+(o.y-w.p[1])*w.u[1];for(let d=0;d<w.L;d+=5)for(const s of d?[1,-1]:[1]){const t=t0+d*s;if(t<v/2+1||t>w.L-v/2-1)continue;const x=w.p[0]+w.u[0]*t,y=w.p[1]+w.u[1]*t,n={...o,w:v,x,y,a:hside(w,x,y,loc(o,0,40))};if(!obad(n))return n}return null}).filter(Boolean);S.ob=L}
const ends=(o,k=0)=>[loc(o,-o.w/2+k,0),loc(o,o.w/2-k,0)];
const inFl=o=>{if(opn(o)||utl(o))return false;if(o.t==='wa'){const[a,b]=ends(o,Math.min(8,o.w/3)),p=S.poly;return pip(a,p)&&pip(b,p)&&!p.some((q,i)=>cross(a,b,q,p[(i+1)%p.length]))}const z=Z;Z=null;try{return inside(orc(o,-3))}finally{Z=z}},obs=()=>[...shs(),...S.ob].filter(o=>!mur(o)&&o.t!=='hu'&&inFl(o));
const obad=o=>{if(o.t==='hu')return pip([o.x,o.y],S.poly)?'':'sort de la pièce';if(mur(o))return pip([o.x,o.y],S.poly)?ent()&&hit(orc(o),DOOR(-1))?'bloque la porte':'':'sort de la pièce';if(utl(o))return pip([o.x,o.y],S.poly)||onW(o)?'':'sort de la pièce';if(opn(o)){const w=walls(S.poly).find(w=>Math.abs((o.x-w.p[0])*w.n[0]+(o.y-w.p[1])*w.n[1])<3&&(o.x-w.p[0])*w.u[0]+(o.y-w.p[1])*w.u[1]>=o.w/2-1&&(o.x-w.p[0])*w.u[0]+(o.y-w.p[1])*w.u[1]<=w.L-o.w/2+1);const n=!w&&hat(o)?inner().find(w=>onL(o,w)):null;if(!w&&!n)return'n’est plus sur un mur';const d=doorAt(),p=n?.h==='z'&&FC().p;if(p&&Math.hypot(p.x-o.x,p.y-o.y)<47.5+o.w/2)return'bloque le passage de la cloison';return w&&ent()&&Math.hypot(d.x-o.x,d.y-o.y)<DW()/2+o.w/2&&d.w.i===w.i||S.ob.some(k=>k.id!==o.id&&opn(k)&&Math.abs(mod(k.a-o.a+90,180)-90)<1&&Math.hypot(k.x-o.x,k.y-o.y)<(k.w+o.w)/2)?'chevauche une autre ouverture':''}if(!inFl(o))return S.fl.length>1&&(o.t==='st'||o.t==='li')?'ne tient pas dans ce niveau':'sort de la pièce';const q=orc(o),l=lands(o),F=FC();if(ent()&&(hit(q,DOOR())||l.some(l=>hit(l,rc(doorAt().x,doorAt().y,doorAt().w.a,DW()-15,60)))))return'bloque la porte';if(fxt(o)&&S.ob.some(k=>{if(k.t!=='do')return false;const c=loc(k,0,35);return hit(q,rc(c[0],c[1],k.a,k.w,70))}))return'bloque une porte';if(F.p&&S.zn.w&&hit(q,rc(F.p.x,F.p.y,F.p.a,95,180)))return'bloque le passage de la cloison';if(obs().some(k=>k.id!==o.id&&!(['wa','pi'].includes(k.t)&&['wa','pi'].includes(o.t))&&!inTr(k,o)&&hit(q,orc(k))))return'chevauche un autre élément';if(l.some(l=>!within(null,()=>inside(l.map(c=>[c[0]+(o.x-c[0])*.05,c[1]+(o.y-c[1])*.05])))||o.t==='st'&&obs().some(k=>k.id!==o.id&&k.t!=='wa'&&hit(l,orc(k)))))return'n’a pas d’accès libre devant';return''};
const oset=(o,v)=>{const k=o.t==='st'||o.t==='li'?'sh':'ob',n={...o,...v};S[k]=S[k].map(q=>q.id===o.id?n:q);return n},oget=id=>[...S.sh,...S.ob].find(o=>o.id===id);
function osnap(o){if(mur(o))return msnap(o);const od=o.q%2,ex=(od?o.w:o.d)/2,al=(od?o.d:o.w)/2;let b=null;for(const w of fxt(o)?[...walls(S.poly),...faces()]:walls(S.poly)){const x=o.x-w.p[0],y=o.y-w.p[1],t=x*w.u[0]+y*w.u[1],n=x*w.n[0]+y*w.n[1],g=Math.abs(n-ex);if(t>-5&&t<w.L+5&&n>(w.i<100?-80:0)&&(g<25||n<ex)&&w.L>=2*al&&(!b||g<b.g))b={g,w,t}}if(!b)return{...o,x:Math.round(o.x/5)*5,y:Math.round(o.y/5)*5};const w=b.w;let t=Math.max(al,Math.min(w.L-al,b.t));if(t-al<16)t=al;if(w.L-t-al<16)t=w.L-al;return{...o,a:w.a+90*o.q,x:w.p[0]+w.u[0]*t+w.n[0]*ex,y:w.p[1]+w.u[1]*t+w.n[1]*ex}}
// a first place that blocks nothing: against a wall near the entrance, or in the open for a pillar
function oadd(t){if(FX[t])return fxadd(t);const[,w,d]=OT[t],o={id:S.id++,t,w,d,a:0,q:0,x:S.W/2,y:S.D/2},e=doorAt(),F=FC(),kp=has('k')&&has('s')?F.k?.poly:null;let b=null;const G0=[],go=(c,far=0)=>{if(obad(c))return;const s=far+Math.hypot(c.x-e.x,c.y-e.y)+(kp&&pip([c.x,c.y],kp)?1e3:0);G0.push({s,c})};
 if(t==='pi'){for(let y=60;y<S.D;y+=20)for(let x=60;x<S.W;x+=20){const c={...o,x,y};if(!obad(c)){const s=Math.hypot(x-S.W/2,y-S.D/2)+S.ob.reduce((a,q)=>a+Math.max(0,300-Math.hypot(q.x-x,q.y-y))*9,0);if(!b||s<b.s)b={s,c}}}}
 else for(const q of t==='st'?[0,2,1,3]:[0])for(const v of[...walls(S.poly),...S.fl.filter((f,n)=>n!==S.cur&&f.poly.join()!==S.poly.join()).flatMap(f=>walls(f.poly).map(w=>({...w,far:900})))]){const L=q%2?d:w,D=q%2?w:d;for(let p=0;p<=v.L-L+.5;p+=20)for(const z of[p,Math.max(0,v.L-L-p)])go({...o,q,a:v.a+90*q,x:v.p[0]+v.u[0]*(z+L/2)+v.n[0]*D/2,y:v.p[1]+v.u[1]*(z+L/2)+v.n[1]*D/2},v.far)}
 // stairs and lifts must fit on every floor they serve
 // and rather where nothing stands yet
 if(G0.length&&S.fl.length)each(()=>{const I=S.items.filter(i=>!air(i)&&!under(i)).map(i=>rect(i,isT(i)?25:4,isT(i)?25:4));for(const g of G0){const R=[orc(g.c),...lands(g.c)];for(const q of I)if(R.some(r=>hit(r,q)))g.s+=400}});
 if(G0.length){let G=G0;if(S.fl.length>1)each(()=>{G=G.filter(g=>!obad(g.c))});b=(G.length?G:G0).reduce((a,g)=>g.s<a.s?g:a)}
 const n=b?b.c:o,k=t==='pi'?'ob':'sh';S[k]=[...S[k],n];S.os=n.id;return n}
let zc={};
function FC(){const z=S.zn,key=S.poly.join()+'|'+S.door.e+','+S.door.t+'|'+z.m+z.w+z.t+(z.a||'')+(z.b||'')+'|'+S.cur+'/'+nfl()+'/'+(S.lv??'')+'/'+(S.dw||'');if(zc.key===key&&zc.ob===S.ob&&zc.sh===S.sh)return zc;const o={key,ob:S.ob,sh:S.sh,room:{poly:S.poly,de:S.door.e,pw:-1},bq:new Map(),doors:[DOOR()],why:['bloque la porte'],full:[]};
 if(z.m==='ks'){const g=split(z.a,z.b),d=doorAt();if(g){const mk=(p,id)=>({id,poly:p,pw:p.length-1,open:!z.w,de:walls(p).findIndex((v,i)=>{const x=d.x-v.p[0],y=d.y-v.p[1],q=x*v.u[0]+y*v.u[1];return i<p.length-1&&q>=0&&q<=v.L&&Math.abs(x*v.n[0]+y*v.n[1])<2})});o.k=mk(g.k,'k');o.s=mk(g.s,'s');const L=Math.hypot(z.b[0]-z.a[0],z.b[1]-z.a[1]),u=[(z.b[0]-z.a[0])/L,(z.b[1]-z.a[1])/L],t=L<116?L/2:Math.max(58,Math.min(L-58,z.t*L)),x=z.a[0]+u[0]*t,y=z.a[1]+u[1]*t;o.p={L,u,t,x,y,a:Math.atan2(u[1],u[0])*180/Math.PI};if(z.w){o.doors.push(rc(x,y,o.p.a,95,180));o.why.push('bloque le passage')}}}
 for(const q of S.ob)if(q.t==='do'&&!obad(q)){const c=loc(q,0,45);o.doors.push(rc(c[0],c[1],q.a,q.w,90));o.why.push('bloque une porte')}
 for(const q of obs()){if(q.t==='pl'&&q.au)continue;const f=orc(q);if(q.t==='bq')o.bq.set(f,q.a);o.full.push(f);o.doors.push(f);o.why.push('touche '+OA[q.t]);for(const l of lands(q)){o.doors.push(l);o.why.push('bloque l’accès à '+OA[q.t])}}
 return zc=o}
const has=q=>S.zn.m.includes(q),zoneOf=i=>{const F=FC();return F.k?(pip([i.x,i.y],F.k.poly)?'k':'s'):S.zn.m};
const ctxOf=i=>{const F=FC();return F.k&&S.zn.w?F[zoneOf(i)]:F.room};
const home=i=>(['bar','salle'].includes(zone(i))||i.k==='lave-verres')&&has('s')?'s':has('k')?'k':'s',ctxFor=h=>{const F=FC();return F[h]||F.room};
function setShape(k){const{W,D}=S;S.lay=null;S.shape=k;S.zn.mv=0;S.lock=[];S.ph=[];S.pen=null;S.cs=-1;if(k==='free'){S.poly=[[0,70],[400,0],[690,120],[640,410],[390,390],[350,600],[40,560]];S.door={e:5,t:240}}else{const a=k==='L'?Math.round(W*.38):0,b=Math.round(D*.42);S.poly=a?[[0,0],[W,0],[W,D-b],[W-a,D-b],[W-a,D],[0,D]]:[[0,0],[W,0],[W,D],[0,D]];S.door={e:a?4:2,t:1e4};S.door.t=(a?W-a:W)-87}norm()}

// ---- what an item is. A sent plan carries its own copy of each product, so later catalogue changes never alter it
const zone=i=>i.k==='x'?'x':i.s?i.s.z:N[i.k][1],mod3=i=>i.k==='x'?'x':i.s?i.s.m:N[i.k][3],flag=i=>i.k==='x'?'':i.s?i.s.f:N[i.k][4];
const kind=i=>{const n=i.k==='x'?'x':i.s?i.s.nk||'':i.k;return LOOK[n]||mod3(i)};
const B=i=>i.k==='x'?i:i.s||N[i.k][2][i.o],CH=40,seatsOf=p=>p.w>=180?6:p.w>=110?4:p.w>=55?2:0;
// a table with chairs takes the room of its chairs too
const PC=new Map(),P=i=>{const b=B(i);if(!i.c)return b;let q=PC.get(b);if(!q||q.d!==b.d+2*CH)PC.set(b,q={...b,d:b.d+2*CH});return q},isT=i=>mod3(i)==='dtable',chairK=()=>Object.keys(N).find(k=>N[k][3]==='chair'),dimT=i=>`${B(i).w} × ${B(i).d} × ${B(i).h} cm`,// a small table for two can be round (item field rd). Coffee shops start with those
 sqT=i=>isT(i)&&Math.abs(B(i).w-B(i).d)<=10&&seatsOf(B(i))<=2,isR=i=>!!(i.s?i.s.rd:i.rd)&&sqT(i),rdNew=i=>(S.con==='cafe'&&sqT(i)&&(i.rd=1),i),tnm=i=>isR(i)&&i.k!=='x'?`Table ronde Ø ${B(i).w}`:B(i).n,nameOf=i=>tnm(i)+(i.c?`, ${nch(i)} chaise${nch(i)>1?'s':''}`:'');
const rgL=i=>{const c=mod3(i)==='chair';if(!isT(i)&&!c||!RG[rgOf(i)])return[];return c||!i.c||rgOf(i)===cgOf(i)?[RG[rgOf(i)]]:['Table : '+RG[rgOf(i)],'Chaises : '+RG[cgOf(i)]]};
const air=i=>flag(i)==='a',posable=i=>flag(i)==='p',support=i=>flag(i)==='s';
const opt=k=>{const n=['grill','marmite-sauteuse'].includes(k)?Math.min(2,N[k][2].length):N[k][2].length,a=zarea(),c=Math.max(S.meals||0,S.seats),l=a<14?0:a>=45||a>=25&&c>=120?2:a>=20||c>=50?1:0;const m=S.con==='cafe'&&a<150&&['arriere-bar-comptoir-bar','vitrine-refrigeree','vitrine-a-patisserie'].includes(k)?Math.min(l,1):l;return n<3?Math.min(m>1?1:0,n-1):m};
// called millions of times while a big room is planned: no loops, and the last angle is kept
let rcA=NaN,rcC=1,rcS=0;const rc=(x,y,a,w,d)=>{if(a!==rcA){const t=a*Math.PI/180;rcC=Math.cos(t);rcS=Math.sin(t);rcA=a}const A=w/2*rcC,B=d/2*rcS,C=w/2*rcS,D=d/2*rcC;return[[x-A+B,y-C-D],[x+A+B,y+C-D],[x+A-B,y+C+D],[x-A-B,y-C+D]]};
// two pieces too far apart to touch, m centimetres of room included
const apart=(i,j,m=1)=>{const p=P(i),q=P(j),x=i.x-j.x,y=i.y-j.y,r=(p.w+p.d+q.w+q.d)/2+m;return x*x+y*y>r*r};
const rect=(i,gw=0,gd=0)=>{const p=P(i);return rc(i.x,i.y,i.a,p.w+gw,p.d+gd)};
const ahead=(i,g=70)=>{const p=P(i),t=i.a*Math.PI/180,k=p.d/2+g/2;return rc(i.x-Math.sin(t)*k,i.y+Math.cos(t)*k,i.a,p.w,g)};
const hit=(A,B)=>{const a0=A[0],a2=A[2],b0=B[0],b2=B[2],dx=(a0[0]+a2[0]-b0[0]-b2[0])/2,dy=(a0[1]+a2[1]-b0[1]-b2[1])/2,p=a0[0]-a2[0],q=a0[1]-a2[1],u=b0[0]-b2[0],v=b0[1]-b2[1],r2=(Math.sqrt(p*p+q*q)+Math.sqrt(u*u+v*v))/2;if(dx*dx+dy*dy>=r2*r2)return false;
 for(let r=0;r<2;r++){const R=r?B:A;for(let k=0;k<2;k++){const L=Math.hypot(R[k+1][0]-R[k][0],R[k+1][1]-R[k][1])||1,x=(R[k+1][0]-R[k][0])/L,y=(R[k+1][1]-R[k][1])/L;let a1=1e9,a3=-1e9,b1=1e9,b3=-1e9;for(let n=0;n<4;n++){const a=A[n][0]*x+A[n][1]*y,b=B[n][0]*x+B[n][1]*y;if(a<a1)a1=a;if(a>a3)a3=a;if(b<b1)b1=b;if(b>b3)b3=b}if(a3<=b1+.8||b3<=a1+.8)return false}}return true};
const inside=R=>{const p=Z?Z.poly:S.poly;for(let k=0;k<4;k++)if(!pip(R[k],p))return false;for(let i=0,n=p.length;i<n;i++){const q=p[i],z=p[(i+1)%n];if(pip(q,R))return false;for(let k=0;k<4;k++)if(cross(q,z,R[k],R[(k+1)%4]))return false}return true};
const doorAt=()=>{const w=walls(S.poly)[S.door.e];return{w,x:w.p[0]+w.u[0]*S.door.t,y:w.p[1]+w.u[1]*S.door.t}};
const DOOR=(m=0)=>{if(!ent())return rc(-1e6,-1e6,0,1,1);const d=doorAt();return m?rc(d.x,d.y,d.w.a,DW()-4,20):rc(d.x+d.w.n[0]*45,d.y+d.w.n[1]*45,d.w.a,DW(),90)};

const under=(i,all=S.items)=>{if(!posable(i))return null;const p=P(i);return all.find(j=>{if(j===i||!support(j))return false;const q=P(j),t=j.a*Math.PI/180,dx=i.x-j.x,dy=i.y-j.y,x=dx*Math.cos(t)+dy*Math.sin(t),y=-dx*Math.sin(t)+dy*Math.cos(t);return Math.abs(x)+p.w/2<=q.w/2+6&&Math.abs(y)<=q.d/2&&Math.abs(y)+p.d/2<=q.d/2+20})||null};
const nm=i=>i.s?.nn?i.s.nn.split(' /')[0]:i.k!=='x'&&N[i.k]?N[i.k][0].split(' /')[0]:B(i).n;
// higher than the counter of a hatch, on its own or on the furniture that carries it
const tallH=(i,u)=>B(i).h+(u?B(u).h:0)>110||i.k!=='x'&&/^four-/.test(i.s?.nk||i.k);
function bad(i,all=S.items){if(!Z)return within(ctxOf(i),()=>bad(i,all));if(!inside(rect(i,-2,-2)))return S.zn.w&&FC().k?'touche un mur ou la cloison':'dépasse du mur';const R=rect(i),A=air(i);if(!A){if(i.c&&!S.view){const b=bside(i);if(b)i.b=b;else delete i.b}const d=FC().doors.findIndex(q=>hit(R,q)&&!(i.c&&onBench(i,q)));if(d>=0)return FC().why[d]}else if(FC().full.some(q=>hit(R,q)))return'touche un mur, un escalier ou un poteau';const u=under(i,all);if((A?mod3(i)==='wshelf':tallH(i,u))&&hats().some(q=>hit(R,q)))return'cache un passe-plat';for(const j of all)if(j!==i&&!apart(i,j)&&air(j)===A&&j!==u&&hit(R,rect(j))&&under(j,all)!==i)return'chevauche '+nm(j).toLowerCase();return''}
const onWall=(i,w,t0)=>{const p=P(i),t=t0+p.w/2;i.q=0;i.a=w.a;i.wl=w.i;i.x=w.p[0]+w.u[0]*t+w.n[0]*p.d/2;i.y=w.p[1]+w.u[1]*t+w.n[1]*p.d/2};
// a gas inlet decides the cooking wall
const gasW=l=>{const G=upts('ga').filter(o=>!Z||pip([o.x,o.y],Z.poly)||Z.poly.some((q,k)=>{const e=Z.poly[(k+1)%Z.poly.length],L=Math.hypot(e[0]-q[0],e[1]-q[1])||1,t=((o.x-q[0])*(e[0]-q[0])+(o.y-q[1])*(e[1]-q[1]))/L;return t>=0&&t<=L&&Math.abs((o.x-q[0])*(e[1]-q[1])-(o.y-q[1])*(e[0]-q[0]))/L<4}));if(!G.length)return null;const d=(w,o)=>{const x=o.x-w.p[0],y=o.y-w.p[1],t=Math.max(0,Math.min(w.L,x*w.u[0]+y*w.u[1]));return Math.hypot(x-w.u[0]*t,y-w.u[1]*t)};return l.filter(w=>w.L>=150).map(w=>[Math.min(...G.map(o=>d(w,o))),w]).sort((a,b)=>a[0]-b[0])[0]?.[1]||null};
// sinks and washers stand as close as possible to the water and the drain
// and next to the hatch where the dirty dishes come back. The hot pass goes behind the serving hatch
function wet(i,all){const hk=i.k==='passe-chaud'?'pp':zone(i)==='wash'&&i.k!=='lave-mains'?'rv':'',H=hk?S.ob.filter(o=>o.t===hk&&!obad(o)).map(o=>{const c=loc(o,0,40);return{x:c[0],y:c[1]}}):[];const P0=(H.length?H:hk==='pp'?[]:[...upts('ev'),...upts('ea')]).filter(o=>!Z||Z.id!=='k'&&Z.id!=='s'||pip([o.x+(mid(Z.poly)[0]-o.x)*.02,o.y+(mid(Z.poly)[1]-o.y)*.02],Z.poly));if(!P0.length)return 0;const p=P(i);let b=null;for(const w of walls()){if(w.i===Z.pw&&Z.open)continue;for(let t=0;t<=w.L-p.w+.5;t+=5){onWall(i,w,t);const c=P0.reduce((a,o)=>a+Math.hypot(o.x-i.x,o.y-i.y),0)/P0.length;if(b&&c>=b.c||bad(i,all)||!free(i,all))continue;b={c,w,t}}}if(!b)return 0;onWall(i,b.w,b.t);return 1}
const cookWall=()=>{const c=Z||FC().room,W=walls(),ok=W.filter(w=>w.i!==c.de&&w.i!==c.pw);const l=ok.length?ok:W,g=gasW(l);if(g)return g;const r=S.lay?.c;return r?[...l].sort((a,b)=>b.L-a.L||a.i-b.i)[r%l.length]:l.reduce((a,b)=>b.L>a.L+1?b:a)};

const free=(i,all)=>{const f=ahead(i),R=rect(i);return!FC().full.some(q=>hit(f,q))&&!all.some(j=>!air(j)&&(hit(f,rect(j))||hit(ahead(j),R))&&!under(j,all))};
function onto(i,all){for(const j of all.filter(support)){const p=P(i),q=P(j),t=j.a*Math.PI/180;if(p.w>q.w+4||p.d>q.d+18)continue;for(let x=-q.w/2+p.w/2;x<=q.w/2-p.w/2+.5||x===-q.w/2+p.w/2;x+=5){const y=Math.max(0,(p.d-q.d)/2);i.a=j.a;i.q=j.q;i.wl=-1;i.x=j.x+x*Math.cos(t)-y*Math.sin(t);i.y=j.y+x*Math.sin(t)+y*Math.cos(t);if(under(i,all)&&!bad(i,all))return 1}}return 0}
// placement rules: best walls for the zone first, back against the wall, slide until free
function place(i,all){if(!Z)return within(ctxFor(home(i)),()=>place(i,all));if(posable(i)&&zone(i)!=='cook'&&onto(i,all))return 1;if(air(i))return airPos(i,all);
 const z={x:'prep',bar:'prep',salle:'mid'}[zone(i)]||zone(i),W=walls(),n=W.length,c=cookWall(),lo=S.lay||{},fw=lo.fl?-1:1,A=W[mod(c.i-fw,n)],B=W[mod(c.i+fw,n)],rest=W.filter(w=>w!==A&&w!==B&&w.i!==c.i).sort((a,b)=>(a.i===Z.de)-(b.i===Z.de)||b.L-a.L),Cw=W[c.i];
 const pw=Z.pw>=0?W[Z.pw]:null,cnt=Z.id==='s'||lo.cn&&S.zn.m==='s',opw=pw&&Z.open&&S.lay;
 if(lo.isl&&z==='prep'&&support(i)&&zone(i)==='prep'&&island(i,all))return 1;
 if((zone(i)==='wash'||i.k==='passe-chaud')&&wet(i,all))return 1;
 if(lo.pk&&pack(i,all))return 1;
 for(const w of cnt?[pw,...(lo.c?[...W.filter(w=>w!==pw).sort((a,b)=>(a.i===Z.de)-(b.i===Z.de)||b.L-a.L)].map((w,k,l)=>l[(k+lo.c)%l.length]):W.filter(w=>w!==pw).sort((a,b)=>(a.i===Z.de)-(b.i===Z.de)||b.L-a.L)),0]:{stock:[A,B,...rest,Cw],prep:opw&&support(i)?[pw,A,B,...rest,Cw,0]:support(i)||i.k==='x'?[A,0,B,...rest,Cw]:[A,B,...rest,Cw,0],mid:[0,A,B,...rest,Cw],cook:[Cw,B,A,...rest],wash:[B,A,...rest,Cw]}[z]){const p=P(i);if(w&&w===pw&&Z.open&&!cnt&&!support(i))continue;
  if(!w){let best=null;const g=R().reduce((a,q)=>[a[0]+q[0]/n,a[1]+q[1]/n],[0,0]);i.a=c.a;i.q=0;for(let y=30;y<S.D-30;y+=15)for(let x=30;x<S.W-30;x+=15){const d=Math.hypot(x-g[0],y-g[1]);if(best&&d>=best[0])continue;i.x=x;i.y=y;if(!inside(rect(i,110,140)))continue;const R=rect(i,z==='mid'?90:160,z==='mid'?100:170);if(!FC().doors.some(q=>hit(rect(i,40,40),q))&&!all.some(j=>!air(j)&&hit(R,rect(j))))best=[d,x,y]}if(best){i.x=best[1];i.y=best[2];i.wl=-1;return 1}continue}
  for(let t=z==='cook'&&w.L>420?90:0;t<=w.L-p.w+.5;t+=5){onWall(i,w,t);if(!bad(i,all)&&free(i,all)&&!(opw&&shut(i,all)))return 1}}
 return 0}
// tight rooms: every wall is tried and the place that wastes the least length wins
const rnd=n=>{const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x)};
function pack(i,all){const sd=S.lay.pk,near=all.filter(j=>!air(j)).map(j=>rect(j)),full=FC().doors,p=P(i);let b=null;for(const w of walls()){if(w.i===Z.pw&&Z.open&&!support(i))continue;for(let t=0;t<=w.L-p.w+.5;t+=5){onWall(i,w,t);const wr=w.i*.13+(sd%3===1?t/w.L:sd%3===2?1-t/w.L:0)*.4+rnd(sd*7+w.i)*1.2;if(b&&wr>=b.c)continue;if(bad(i,all)||!free(i,all)||Z.open&&w.i===Z.pw&&shut(i,all))continue;const at=d=>{const R=rc(i.x+w.u[0]*d,i.y+w.u[1]*d,i.a,p.w,p.d);return near.some(q=>hit(R,q))||full.some(q=>hit(R,q))||!inside(rc(i.x+w.u[0]*d,i.y+w.u[1]*d,i.a,p.w-2,p.d-2))};const c=wr+(at(-8)?0:1.5)+(at(8)?0:1.5);if(!b||c<b.c)b={c,w,t}}}
 if(!b)return 0;onWall(i,b.w,b.t);return 1}
// work tables gathered in the middle of the kitchen, back to back or side by side, with room to walk around
function island(i,all){const G0=all.filter(j=>j.isl),oth=all.filter(j=>!air(j)&&!j.isl&&!under(j,all)),c=cookWall(),p=P(i),F=FC(),W=walls(),ok=(m)=>{if(!inside(rect(i,2*m,2*m))||F.doors.some(q=>hit(rect(i,30,30),q)))return false;const R=rect(i,2*m,2*m);return!oth.some(j=>hit(R,rect(j)))&&!G0.some(j=>hit(rect(i),rect(j)))};
 i.q=0;i.wl=-1;for(const j of G0){const q=P(j),t=j.a*Math.PI/180,L=(x,y,a)=>{i.x=j.x+x*Math.cos(t)-y*Math.sin(t);i.y=j.y+x*Math.sin(t)+y*Math.cos(t);i.a=j.a+a;return ok(95)};if(G0.length<5&&(L(0,-(q.d+p.d)/2,180)||L((p.w-q.w)/2,-(q.d+p.d)/2,180)||L((q.w+p.w)/2,(p.d-q.d)/2*-1,0)||L(-(q.w+p.w)/2,(p.d-q.d)/2*-1,0))){i.isl=1;return 1}}
 if(G0.length)return 0;let b=null;const g=mid(R()),X=R().map(q=>q[0]),Y=R().map(q=>q[1]);for(const a of[0,90]){i.a=c.a+a;for(let y=Math.min(...Y)+60;y<Math.max(...Y)-40;y+=15)for(let x=Math.min(...X)+60;x<Math.max(...X)-40;x+=15){const d=Math.hypot(x-g[0],y-g[1])+a;if(b&&d>=b[0])continue;i.x=x;i.y=y;if(ok(105))b=[d,x,y,i.a]}}
 if(!b){delete i.isl;return 0}[,i.x,i.y,i.a]=b;i.isl=1;return 1}
// an open kitchen keeps a way through its counter
function shut(i,all){const F=FC(),p=F.p;if(!p)return false;const S1=[...all,i].filter(j=>!air(j)).map(j=>rect(j).map(q=>{const x=q[0]-S.zn.a[0],y=q[1]-S.zn.a[1];return[x*p.u[0]+y*p.u[1],Math.abs(x*p.u[1]-y*p.u[0])]})).filter(q=>Math.min(...q.map(c=>c[1]))<95).map(q=>[Math.min(...q.map(c=>c[0])),Math.max(...q.map(c=>c[0]))]).sort((a,b)=>a[0]-b[0]);let e=0,g=0;for(const[a,b]of S1){g=Math.max(g,a-e);e=Math.max(e,b)}return Math.max(g,p.L-e)<130}
// hoods go over the cooking line, wall shelves over the work tables
const wlOf=j=>{const p=P(j);return walls().findIndex(w=>{const x=j.x-w.p[0],y=j.y-w.p[1],t=x*w.u[0]+y*w.u[1];return Math.abs(mod(j.a-w.a+180,360)-180)<1&&Math.abs(x*w.n[0]+y*w.n[1]-p.d/2)<3&&t>0&&t<w.L})};
function airPos(h,all){const hood=mod3(h)!=='wshelf';if(mod3(h)==='hoodc'){i0(h);return!bad(h,all)}
 const ck=all.filter(j=>(hood?zone(j)==='cook':['prep','wash'].includes(zone(j)))&&!air(j)&&!(j.q%2)&&wlOf(j)>=0);
 for(const wi of[...new Set(ck.map(wlOf))]){const w=walls()[wi];if(!w)continue;const T=ck.filter(j=>wlOf(j)===wi).map(j=>{const t=(j.x-w.p[0])*w.u[0]+(j.y-w.p[1])*w.u[1];return[t-P(j).w/2,t+P(j).w/2]}),x0=Math.min(...T.map(q=>q[0])),x1=Math.max(...T.map(q=>q[1])),o=h.s||h.k==='x'?null:N[h.k][2];
  let c=[h.o];if(hood&&o){const f=o.map((q,n)=>[q.w,n]).filter(q=>q[0]<=w.L).sort((a,b)=>a[0]-b[0]),n=f.findIndex(q=>q[0]>=x1-x0-20);if(f.length)c=f.slice(0,n<0?f.length:n+1).reverse().map(q=>q[1])}
  for(const n of c){h.o=n;const m=Math.max(0,w.L-P(h).w),t0=Math.max(0,Math.min(m,Math.round((x0+x1-P(h).w)/2)));for(let k=0;k<=8;k++)for(const t of k?[t0-k*20,t0+k*20]:[t0]){if(t<0||t>m)continue;onWall(h,w,t);if(!bad(h,all))return 1}}}
 return 0}
const i0=i=>{const p=R(),n=p.length;i.a=cookWall().a;i.q=0;i.wl=-1;i.x=p.reduce((a,q)=>a+q[0]/n,0);i.y=p.reduce((a,q)=>a+q[1]/n,0)};
function auto(list){const out=[];if(S.ob.some(o=>o.au))S.ob=S.ob.filter(o=>!o.au);S.miss=[];AIS=[];if(has('k')&&(S.lay?.pe||S.lay?.pro&&proOn())){const r=chef(list);out.push(...r.out);S.miss=r.miss;list=r.other}if(S.lay&&has('s'))list=within(ctxFor('s'),()=>front(list,out));if(S.lay)counter(out);let T=list.filter(i=>isT(i)&&i.c);const pr={cook:0,wash:1,stock:2,prep:3,x:3,bar:4,salle:5,air:7},pk=S.lay?.pk,rk=i=>posable(i)&&zone(i)!=='cook'?6:pk&&!air(i)?1-P(i).w*(.5+rnd(pk*31+i.k.length*7+i.k.charCodeAt(0)))/1e3:pr[zone(i)];
 list.filter(i=>!T.includes(i)).sort((a,b)=>rk(a)-rk(b)).forEach(i=>{const o0=i.o;let ok=place(i,out);if(i.k!=='x')for(let o=o0;!ok&&o>0;){i.o=--o;ok=place(i,out)}if(ok)out.push(i);else{i.o=o0;S.miss.push(B(i).n)}});if(S.lay&&!T.length)caisse(out);else if(S.lay)salle(T,out);else tables(T,out);S.items=out;S.sel=0;syncB();plants();
 // a second shelf shut in a corner is left out
 if(S.lay?.pro)for(const k of['rayonnage-de-stockage','etagere-murale'])for(const i of S.items.filter(i=>i.k===k).length>1?reach().filter(i=>i.k===k):[])if(S.items.filter(j=>j.k===k).length>1)S.items=S.items.filter(j=>j!==i)}
// ==== dining room ===========================================================
// Benches (S.ob, type bq) stand against a wall. A table pushed against one has seats on the bench on that side, chairs on the other.
const bside=i=>{if(!i.c||!isT(i))return 0;const L=FC().bq;if(!L.size)return 0;const b=B(i);for(const[q,a]of L)if(Math.abs(mod(i.a-a+90,180)-90)<4)for(const s of[-1,1]){const t=i.a*Math.PI/180,k=s*(b.d/2+14);for(const e of[0,12,-12])if(pip([i.x-Math.sin(t)*k+Math.cos(t)*e,i.y+Math.cos(t)*k+Math.sin(t)*e],q))return s}return 0};
// the table itself may lap over the seat, never over the back
const onBench=(i,q)=>{const F=FC();return F.bq.has(q)&&!!bside(i)&&!hit(rc(i.x,i.y,i.a,B(i).w,B(i).d-14),q)};
const syncB=()=>{for(const i of S.items)if(i.c){const b=bside(i);if(b)i.b=b;else delete i.b}};
const nch=i=>{const A=Math.ceil((i.c||0)/2);return!i.c?0:i.b>0?i.c-A:i.b<0?A:i.c};
const BQD=55;
// rows of tables and a bench along a wall, leaving room to walk between them
function tables(T,out){S.short=null;if(!T.length)return;
 const c=ctxFor(has('s')?'s':'k'),want=T.reduce((a,i)=>a+i.c,0),fix=out.filter(j=>!air(j)&&!under(j,out)),F=FC(),blk=[...F.doors.filter(q=>!F.bq.has(q)),...[...F.bq.keys()],...AIS,...hats(),...fix.map(j=>rect(j,30,30)),...fix.map(j=>ahead(j,90)),...S.ob.filter(o=>SHOP.includes(o.t)&&!obad(o)).map(o=>ahead2(o,o.t==='ht'?115:85))];
 const tb=S.lay?.tb,room=Math.max(0,Math.abs(signed(c.poly))-wcA(c)-fix.filter(j=>pip([j.x,j.y],c.poly)).reduce((a,j)=>a+P(j).w*(P(j).d+90),0))/1e4/want;
 const LV=tb==='d'?[[50,45]]:tb==='w'?[[200,190],[130,120],[110,100]]:S.lay?[[190,180],[155,145],[130,120],[90,80],[50,45]].slice(room>2?0:room>1.3?2:3):[[130,120],[90,80],[50,45]];
 // the two sizes of table the room is made of
 const K2=T.find(i=>i.c===2),o4=N[T[0].k]?.[2].findIndex(p=>seatsOf(p)===4),K4=T.find(i=>i.c===4)||(K2?.rd&&o4>=0?{k:K2.k,o:o4,c:4}:undefined),same=T.every(i=>i.k===T[0].k&&(i.c===2&&i.o===K2.o||i.c===4&&i.o===K4.o)),mkT=q=>({...mk(q.k,q.o),c:q.c,...(q.rd?{rd:1}:{})}),mix=n=>{if(!same||!K2||!K4)return null;const o=[];for(;n>=3;n-=4)o.push(mkT(K4));if(n>0)o.push(mkT(K2));return o},some=(n,sh)=>{const o=[],f=Math.round(n*sh/4);for(let k=0;k<f;k++)o.push(mkT(K4));for(let l=n-4*f;l>0;l-=2)o.push(mkT(K2));return o};
 const d=ent()?doorAt():null,hall=d&&room>1.25?rc(d.x+d.w.n[0]*85,d.y+d.w.n[1]*85,d.w.a,DW()+50,170):null;
 // small tables slip in anywhere: keep them off the way in
 if(d&&K2?.rd)blk.push(rc(d.x+d.w.n[0]*70,d.y+d.w.n[1]*70,d.w.a,DW()+10,140));
 let best=null;
 // rows inside the area left free by B0. per = most tables in a row
 const grid=(Q0,a,gu,gv,B0,off,per=99)=>{const t=a*Math.PI/180,u=[Math.cos(t),Math.sin(t)],v=[-u[1],u[0]],pr=(q,e)=>q[0]*e[0]+q[1]*e[1],U=R().map(q=>pr(q,u)),V=R().map(q=>pr(q,v)),u1=Math.max(...U),v1=Math.max(...V),Q=[...Q0].sort((x,y)=>y.c-x.c),done=[];let y=Math.min(...V)+15+off,rn=0;
  // one trial per kind of table; the places already taken in this row and the last ones are the only ones that can touch
  const poly=R(),x0=Math.min(...U)+15,dr=[],kinds=()=>{const K=[];for(const q of Q)if(!K.some(k=>k.c===q.c))K.push(q);return K};let K=kinds();
  while(y<v1&&Q.length){let row=0,n=0;for(let x=x0;x<u1&&Q.length&&n<per;){let hitOne=0;for(const i of K){const p=P(i),X=x+p.w/2,Y=y+p.d/2,zx=u[0]*X+v[0]*Y,zy=u[1]*X+v[1]*Y;if(!pip([zx,zy],poly))continue;const r=rc(zx,zy,a,p.w,p.d);if(B0.some(b=>hit(r,b))||done.some((j,k)=>Math.abs(j.x-zx)+Math.abs(j.y-zy)<500&&hit(r,dr[k]))||!inside(rc(zx,zy,a,p.w+20,p.d+20)))continue;done.push({...i,a,q:0,wl:-1,rn,x:zx,y:zy});dr.push(r);Q.splice(Q.indexOf(i),1);K=kinds();x+=p.w+gu;row=Math.max(row,p.d);n++;hitOne=1;break}if(!hitOne)x+=10}y+=row?row+gv:10;if(row)rn++}
  return done};
 const cnt=L=>L.reduce((q,i)=>q+i.c,0),rowsOf=L=>{const M=[];for(const i of L)M[i.rn]=(M[i.rn]||0)+1;return M},uneven=L=>{const M=rowsOf(L);return M.length<2?0:Math.max(...M)-Math.min(...M)};
 // spread the rows over the whole room, then centre them. lo and hi: strips already taken by benches
 const spread=(L,B0,gu,gv,Bn)=>{if(!L.length)return L;const a=L[0].a,t=a*Math.PI/180,u=[Math.cos(t),Math.sin(t)],v=[-u[1],u[0]];
  const ax=e=>{const f=q=>q[0]*e[0]+q[1]*e[1],A=R().map(f),r=L.flatMap(i=>rect(i)).map(f),C=L.map(i=>f([i.x,i.y])),g=e===v?gv:gu;let lo=Math.min(...A)+22,hi=Math.max(...A)-22;for(const b of Bn){const m=b.r.map(f),x0=Math.min(...m),x1=Math.max(...m);if(Math.abs(b.n[0]*e[0]+b.n[1]*e[1])<.7)continue;if(b.n[0]*e[0]+b.n[1]*e[1]>0)lo=Math.max(lo,x1+g*.8);else hi=Math.min(hi,x0-g*.8)}
   const r0=Math.min(...r),r1=Math.max(...r),c0=Math.min(...C),c1=Math.max(...C),pad=(r1-r0)-(c1-c0),sp=c1-c0;return{f,r0,r1,c0,c1,sp,lo,hi,mx:sp<1?1:Math.max(1,Math.min(e===v?1.6:1.7,(hi-lo-pad)/sp)),mid:(c0+c1)/2,ctr:(lo+hi)/2+((c0+c1)-(r0+r1))/2}},U=ax(u),V=ax(v);
  let b=null;const fs=[1,.8,.6,.4,.2,0];for(const fu of fs)for(const fv of fs){const k=fu+fv;if(b&&k<=b.k)continue;const su=1+(U.mx-1)*fu,sv=1+(V.mx-1)*fv;for(const[eu,ev]of[[1,1],[.5,1],[1,.5],[.5,.5],[0,1],[1,0],[0,.5],[.5,0],[0,0]]){const k2=k+(eu+ev)*.3;if(b&&k2<=b.k)continue;const mu=U.mid+(U.ctr-U.mid)*eu,mv=V.mid+(V.ctr-V.mid)*ev,m=L.map(i=>{const x=mu+(U.f([i.x,i.y])-U.mid)*su,y=mv+(V.f([i.x,i.y])-V.mid)*sv;return{...i,x:u[0]*x+v[0]*y,y:u[1]*x+v[1]*y}});if(m.every((i,n)=>inside(rect(i,20,20))&&!B0.some(q=>hit(rect(i),q))&&!m.some((j,z)=>z<n&&hit(rect(i),rect(j)))))b={k:k2,m}}}return b?b.m:L};
 // free stretches of wall, deep enough for a bench, a table, a chair and the way behind
 const runs=()=>{const D0=BQD+(K2?B(K2).d:70)+CH+4,o=[],all=[...blk,...(hall?[hall]:[])];for(const w of walls()){if(w.i===Z.pw&&Z.open||w.L<200)continue;let s=-1;const at=(t,g,h)=>rc(w.p[0]+w.u[0]*t+w.n[0]*h/2,w.p[1]+w.u[1]*t+w.n[1]*h/2,w.a,g,h);for(let t=6;t<=w.L+10;t+=10){const q=at(t,10,D0),ok=t+5<=w.L&&inside(at(t,8,D0-2).map(z=>[z[0]+w.n[0]*2,z[1]+w.n[1]*2]))&&!all.some(z=>hit(q,z));if(ok&&s<0)s=t-5;if(!ok&&s>=0){if(t-15-s>=190)o.push({w,s:s<12?0:s,e:t-5>w.L-12?w.L:t-15,p:w.i===Z.pw?1:0});s=-1}}}
  return o.sort((a,b)=>(b.e-b.s-b.p*150-(b.w.i===Z.de?120:0))-(a.e-a.s-a.p*150-(a.w.i===Z.de?120:0)))};
 const bench=(r,left,g)=>{const p=B(K2),w=r.w,pit=p.w+g,L=r.e-r.s,m=Math.min(Math.floor((L-16+g*.5)/pit),Math.floor(left/2));if(m<2)return null;const fill=L-m*pit<pit*1.05,W=fill?L:m*pit,s=fill||r.s<1?r.s:r.e>w.L-1?r.e-W:r.s+(L-W)/2,n=Math.ceil(W/260),I=[],O=[];
  for(let k=0;k<n;k++){const t=s+(k+.5)*W/n;O.push({id:0,t:'bq',w:Math.floor(W/n),d:BQD,a:w.a,q:0,x:w.p[0]+w.u[0]*t+w.n[0]*BQD/2,y:w.p[1]+w.u[1]*t+w.n[1]*BQD/2,au:1,dv:1})}
  for(let k=0;k<m;k++){const t=s+(k+.5)*W/m,y=BQD-5+p.d/2;I.push({...mkT(K2),a:w.a,q:0,wl:-1,b:-1,x:w.p[0]+w.u[0]*t+w.n[0]*y,y:w.p[1]+w.u[1]*t+w.n[1]*y})}
  const h=BQD-5+p.d+CH,t=s+W/2,z=x=>rc(w.p[0]+w.u[0]*t+w.n[0]*x/2,w.p[1]+w.u[1]*t+w.n[1]*x/2,w.a,W,x);return{I,O,r:z(h),n:w.n,w,far:x=>z(h+x)}};
 within(c,()=>{const Lw=walls().reduce((a,b)=>b.L>a.L?b:a);
  const go=(Bn,sh)=>{go.p=0;const got=Bn.reduce((a,b)=>a+cnt(b.I),0),left=want-got,O=(sh===undefined?[mix(left),got?null:T]:[some(left,sh)]).filter(Boolean);if(got&&left>0&&!O.length)return;if(got&&sh===undefined)O.push([...(mix(left)||[])].flatMap(i=>i.c===4?[mkT(K2),mkT(K2)]:[i]));
   if(left<=0){const v={n:got,Bn,L:[],g:LV[0],k:0};if(!best||v.n>best.n)best=v;return}
   // the tightest spacing first: when it cannot seat everybody, wider ones will not either
   const full=LV.length-1;let lack=0;for(const lv of[full,...LV.keys()]){if(lack)break;const[gu,gv]=LV[lv],probe=lv===full&&!lack&&!go.p,as=Bn.length?[Bn[0].w.a,Bn[0].w.a+90]:S.lay?.rot?[Lw.a+90,Lw.a]:[Lw.a,Lw.a+90];for(const h of probe?[null]:hall&&lv<full?[hall]:hall?[hall,null]:[null])for(const Q of O)for(const a of as){const B0=[...blk,...(h?[h]:[]),...Bn.map(b=>b.far(Math.min(gv,110)))];let b1=null;for(const off of[0,25,50]){const L=grid(Q,a,gu,gv,B0,off);if(!b1||cnt(L)>cnt(b1))b1=L;if(cnt(L)>=left)break}
     let n=got+cnt(b1);if(probe&&n>=want){lack=-1;break}if(best&&n<=best.n)continue;
     // rows of about the same length
     if(n>=want&&uneven(b1)>1){const M=Math.max(...rowsOf(b1));for(let per=M-1;per>0;per--){const L=grid(Q,a,gu,gv,B0,0,per);if(cnt(L)<cnt(b1))break;if(uneven(L)<uneven(b1))b1=L}}
     best={n,Bn,L:b1,B0,g:[gu,gv]};if(n>=want)return}if(probe){go.p=1;lack=lack<0?0:1}}};
  const g=tb==='d'?14:tb==='w'?55:room>2?45:room>1.3?32:20,rs=same&&K2&&K4&&want>=8?runs():[];
  const no=()=>{go([])};
  // coffee shop: round tables with two chairs each first. Benches and tables for four only come in to seat everybody
  // when nothing seats everybody, the most round tables that still seat nearly as many people as the fullest room
  if(K2?.rd&&same&&K4){const C=[];for(const sh of[.2,.4,.6,1].map((q,n)=>n?q:want>=24?.15:0))for(const Bn of[[],...rs.slice(0,2).map(r=>bench(r,Math.max(4,Math.round(want*.45/2)*2),g)).filter(Boolean).map(b=>[b])]){if(C.at(-1)?.n>=want)break;best=null;go(Bn,sh);if(best)C.push(best)}
   const mx=Math.max(...C.map(q=>q.n));best=C.find(q=>q.n>=(mx>=want?want:mx*.87))||best;const rd=q=>[...q.L,...q.Bn.flatMap(b=>b.I)].reduce((a,i)=>a+(i.rd?1:-1),0);
   // they stay the majority, unless that costs more than a fifth of the seats
   if(rd(best)<0){const r=C.filter(q=>rd(q)>=0&&q.n>=best.n*.8).sort((a,b)=>b.n-a.n)[0];if(r)best=r}}
  else if(rs.length&&S.lay?.bn!==0){const cap=Math.max(4,Math.round(want*(want>60?.3:.45)/2)*2),k=S.lay?.bn||0;for(const r of rs.length>1&&k?[rs[1],rs[0]]:rs.slice(0,2)){const b1=bench(r,cap,g);if(!b1)continue;const Bn=[b1];if(want>70){const r2=rs.filter(q=>q.w.i!==r.w.i).map(q=>bench(q,Math.round(cap*.8/2)*2,g)).find(b=>b&&!hit(b.far(80),b1.r));if(r2)Bn.push(r2)}go(Bn);if(best?.n>=want)break}}
  const bb=best;if(!bb||bb.n<want&&!(K2?.rd&&K4)){best=null;no();if(bb&&(!best||bb.n>=best.n))best=bb}
  if(best.L.length)best.L=spread(best.L,best.B0,...best.g,best.Bn)});
 for(const b of best.Bn){S.ob=[...S.ob,...b.O.map(o=>({...o,id:S.id++}))];out.push(...b.I)}
 out.push(...best.L.map(({rn,...i})=>i));if(best.n<want)S.short={got:best.n,want}}
// a few plants in the empty corners of the dining room, the farthest from the entrance first. They never hold a place: anything put there takes it
const PLW=45,wilt=()=>{if(!S.ob.some(o=>o.au&&o.t==='pl'))return;const R=S.items.filter(i=>!air(i)).map(i=>rect(i));S.ob=S.ob.filter(o=>!(o.au&&o.t==='pl'&&R.some(r=>hit(r,orc(o)))))};
function plants(){if(!has('s')||S.no.includes('pl'))return;const c=ctxFor('s'),F=FC(),I=S.items.filter(i=>!air(i)),from=arrive(),
 no=[...F.doors,...AIS,...hats(),...obs().flatMap(o=>[orc(o,20),...lands(o)]),...I.map(i=>isT(i)?rect(i,12,12):rect(i,30,30)),...I.filter(i=>!isT(i)&&mod3(i)!=='chair').map(i=>ahead(i,80))],P0=c.poly,n=P0.length,L=[];
 within(c,()=>{for(let k=0;k<n;k++){const p=P0[k],q=P0[mod(k-1,n)],r=P0[(k+1)%n],l1=Math.hypot(q[0]-p[0],q[1]-p[1]),l2=Math.hypot(r[0]-p[0],r[1]-p[1]);if(l1<90||l2<90)continue;const a=[(q[0]-p[0])/l1,(q[1]-p[1])/l1],b=[(r[0]-p[0])/l2,(r[1]-p[1])/l2],h=Math.acos(cl(a[0]*b[0]+a[1]*b[1],-1,1))/2;if(h<.55||h>1.1)continue;const m=Math.hypot(a[0]+b[0],a[1]+b[1]),t=(PLW/2+7)/Math.sin(h),x=p[0]+(a[0]+b[0])/m*t,y=p[1]+(a[1]+b[1])/m*t,ang=Math.atan2(b[1],b[0])*180/Math.PI,R0=rc(x,y,ang,PLW,PLW),e=Math.hypot(x-from[0],y-from[1]);if(!inside(R0)||e<170||no.some(z=>hit(z,R0)))continue;L.push({e,x,y,a:ang})}});
 const A=Math.abs(signed(P0))/1e4,mx=A<25?1:A<60?2:3;S.ob=[...S.ob,...L.sort((x,y)=>y.e-x.e).slice(0,mx).map(({e,...o})=>({id:S.id++,t:'pl',w:PLW,d:PLW,q:0,...o,au:1}))]}
// ---- floors. The current floor lives in S, the others in S.fl
const FK=['name','shape','W','D','poly','door','lock','ph','cs','items','miss','zn','tc','short','tight','ob','lay','cov','vue','vin','lv','dw','mz'];
const stash=()=>{S.fl[S.cur]=Object.fromEntries(FK.map(k=>[k,S[k]]))},load=n=>{S.cur=n;Object.assign(S,{lay:null,lv:undefined,dw:undefined,mz:undefined},S.fl[n]);S.sel=0};
const each=f=>{const c=S.cur,sel=S.sel;stash();const o=S.fl.map((_,n)=>{load(n);const v=f(n);stash();return v});load(c);S.sel=sel;return o};
const seated=()=>S.items.reduce((a,i)=>a+(i.c||0)+(mod3(i)==='chair'?1:0),0)+S.ob.filter(o=>o.t==='bs').length;
// small kitchens: one piece does the work of two. [level, need left out, needs that can take over]
const SUB=[[.5,'rayonnage-de-stockage',['etagere-murale']],[1,'table-refrigeree',['meuble-a-pizza','tour-a-patisserie']],[1,'four-professionnel',['four-rotatif']],[1,'petrin',['batteur-melangeur']],[1,'armoire-froide-negative',['armoire-a-patisserie']],[1,'table-de-travail-inox',['table-refrigeree','meuble-a-pizza','tour-a-patisserie']],[2,'chambre-froide',['armoire-froide-positive']],[2,'armoire-froide-positive',['table-refrigeree','meuble-a-pizza','tour-a-patisserie']],[2,'four-professionnel',['four-a-pizza']],[2,'vitrine-refrigeree',['vitrine-a-patisserie']]];
function double(L){const l=S.lay?.cp;S.cov=[];if(!l||has('k')&&within(ctxFor('k'),()=>zarea())>19)return L;for(const[v,k,A]of SUB){if(v>l||S.want[k]||!L.includes(k))continue;const a=A.find(q=>q!==k&&L.includes(q));if(a&&!(k==='armoire-froide-positive'&&S.cov.some(c=>c[1]===k))){L=L.filter(q=>q!==k);S.cov.push([k,a])}}return L}
const covT=()=>S.cov?.length?`Pour gagner de la place : ${S.cov.map(([k,a])=>`${N[a][0].split(' /')[0].toLowerCase()} à la place de ${N[k][0].split(' /')[0].toLowerCase()}`).join(', ')}.`:'';
function needs(){const n=CK.indexOf(S.con);stash();const kf=S.fl.findIndex(f=>f.zn.m.includes('k')),sf=S.fl.findIndex(f=>f.zn.m.includes('s')),E=(k)=>N[k][5][n]==='E',bar=sf>=0?sf:kf;
 if(S.zn.m==='r')return[];const cr=coldOut();
 return double(Object.keys(N).filter(k=>(E(k)||S.want[k])&&!(cr&&k==='chambre-froide')&&!S.no.includes(k)&&!['dtable','chair'].includes(N[k][3])&&(N[k][1]==='bar'?S.cur===bar:N[k][1]==='salle'?S.cur===sf:S.cur===kf)))}
const mk=(k,o)=>({id:S.id++,k,o,a:0,q:0,x:0,y:0});
// seats of the project, shared between the dining areas not yet arranged by hand
function plenty(){const k=Object.keys(N).find(k=>N[k][3]==='dtable');if(!k||!has('s'))return[];const ck=chairK();let left=S.seats,tot=0,me=0;const c=S.cur;each(n=>{if(!has('s'))return;const c0=ctxFor('s'),a=Math.max(1e4,Math.abs(signed(c0.poly))-wcA(c0));if(S.tc&&n!==c)left-=seated();else{tot+=a;if(n===c)me=a}});let w=Math.max(0,Math.round(left*me/tot));if(!w)return[];
 const o=N[k][2].map((p,n)=>[n,ck?seatsOf(p):0]).filter(q=>q[1]),A=o.filter(q=>q[1]<=4).at(-1),Z2=o[0];if(!A)return[];const cafe=S.con==='cafe',out=[],big=A[1]>Z2[1]?Math.floor(cafe?w/24:w*.7/A[1]):0;for(let i=0;i<big;i++)out.push({...mk(k,A[0]),c:A[1]});w-=big*A[1];for(;w>0;w-=Z2[1])out.push(rdNew({...mk(k,Z2[0]),c:Z2[1]}));return out}
const gen=()=>{S.tc=0;if(S.zn.m==='r'){stow();return}const cr=has('k')&&coldOut();auto([...(S.lay?.pro&&has('k')&&proOn()?program():S.lay?.pe&&has('k')?programS():needs().flatMap(k=>k.k?[k]:Array.from({length:S.want[k]||1},()=>mk(k,S.lay?.sm?0:within(ctxFor(home({k})),()=>opt(k)))))).filter(i=>!cr||i.k!=='chambre-froide'),...plenty()]);energ()};
// the current floor starts again; floors arranged by hand stay as they are unless everything changes
const fresh=all=>{gen();const c=S.cur;stash();if(S.fl.length>1)S.fl.forEach((f,n)=>{if(n!==c&&(all||!f.tc)){load(n);if(all)fixZ();gen();stash()}});if(S.cur!==c)load(c)};
function chairs(i){const b=B(i),n=i.c,A=Math.ceil(n/2),o=[];for(const[k,s]of[[A,1],[n-A,-1]])if(s!==i.b)for(let q=0;q<k;q++)o.push([-b.w/2+(q+.5)*b.w/k,s*(b.d/2+CH/2-3),s]);return o}

// the same equipment on one line, for drawings that carry the names
function legendN(){const F=FC();return(F.k?[['Cuisine','k'],[salN(),'s']]:[[ztn(),'']]).map(([t,z])=>{const M=new Map();for(const i of S.items)if(!z||zoneOf(i)===z){const k=numK(i);M.has(k)?M.get(k).x++:M.set(k,{i,x:1})}return M.size?`<h4>${t}</h4><ol class="ls">${[...M.values()].map(q=>`<li>${esc(nameOf(q.i))}${q.x>1?` <strong>×&nbsp;${q.x}</strong>`:''}${q.i.k==='x'?' <i>(hors catalogue)</i>':''}<br><i>${dimT(q.i)}</i>${rgL(q.i).map(t=>`<br><i>${t}</i>`).join('')}</li>`).join('')}</ol>`:''}).join('')+fxLeg()||'<p class="mute">Aucun équipement.</p>'}
// one number per product, the same on every floor, in the order of the equipment lists
const numK=i=>nameOf(i)+dimT(i)+rgL(i).join();
function nums(){const Z=[...Object.keys(CATS),'x'],M=new Map(),L=S.fl.length?S.fl.flatMap((f,k)=>k===S.cur?S.items:f.items||[]):S.items;for(const z of Z)for(const i of L)if(zone(i)===z&&!M.has(numK(i)))M.set(numK(i),M.size+1);return M}
function legend(){const F=FC(),g=F.k?[['Cuisine',i=>zoneOf(i)==='k'],[salN(),i=>zoneOf(i)==='s']]:[[ztn(),()=>1]],NM=nums();
 return g.map(([t,f])=>{const M=new Map();for(const i of S.items)if(f(i)){const k=numK(i);M.has(k)?M.get(k).x++:M.set(k,{i,x:1,n:NM.get(k)})}const rows=[...M.values()].sort((a,b)=>a.n-b.n);return rows.length?`<h4>${t}</h4><ol class="ls">${rows.map(q=>`<li><b>${q.n}</b> ${esc(nameOf(q.i))}${q.x>1?` <strong>×&nbsp;${q.x}</strong>`:''}${q.i.k==='x'?' <i>(hors catalogue)</i>':''}<br><i>${dimT(q.i)}</i>${rgL(q.i).map(t=>`<br><i>${t}</i>`).join('')}</li>`).join('')}</ol>`:''}).join('')+fxLeg()||'<p class="mute">Aucun équipement.</p>'}
const sizes=()=>{const F=FC(),m=c=>((Math.abs(signed(c.poly))-wcA(c))/1e4).toFixed(0);return F.k?`cuisine ${m(F.k)} m², ${salN().toLowerCase()} ${m(F.s)} m²`:`${ztn().toLowerCase()} ${m(F.room)} m²`};
const fname=n=>lname(n);
const cata=()=>each(()=>S.items.some(i=>i.k!=='x')).some(Boolean),wrong=()=>each(()=>S.items.some(bad1)?S.name:'').filter(Boolean);
const bad1=i=>!!bad(i);
const cl=(v,a,b)=>Math.max(a,Math.min(b,v));
const plain=t=>t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[’`]/g,"'").replace(/œ/g,'oe');
const NW={un:1,une:1,deux:2,trois:3,quatre:4,cinq:5,six:6,sept:7,huit:8,neuf:9,dix:10,onze:11,douze:12,treize:13,quatorze:14,quinze:15,seize:16,vingt:20,vingts:20,trente:30,quarante:40,cinquante:50,soixante:60,cent:100,cents:100};
// "quatre-vingt-dix", "cent vingt" -> digits. A lone "un" stays a word
const digits=t=>t.replace(new RegExp(`\\b(?:${Object.keys(NW).join('|')})(?:(?:[ -]| et )(?:${Object.keys(NW).join('|')}))*\\b`,'g'),m=>{if(/^une?$/.test(m))return m;let n=0;for(const w of m.split(/[ -]|\bet\b/).filter(Boolean)){const v=NW[w];if(v===100)n=(n||1)*100;else if(v===20&&n%100===4)n+=76;else n+=v}return n});
const one=t=>t.replace(/\b([a-z]{3,})[sx]\b/g,'$1');
const SYN={'four-professionnel':['four mixte','four a convection','four'],plonge:['evier','bac plonge'],'lave-vaisselle':['lave vaisselle'],'lave-verres':['lave verre'],'lave-mains':['lave main'],fourneau:['piano de cuisson','piano','gaziniere','cuisiniere'],'machine-a-cafe':['machine espresso','machine expresso','espresso','expresso'],'armoire-froide-positive':['armoire froide','frigo','refrigerateur'],'armoire-froide-negative':['armoire negative','congelateur'],'hotte-murale':['hotte'],'vitrine-refrigeree':['vitrine'],'batteur-melangeur':['batteur','melangeur'],'plancha-plaque-grillade':['plancha','plaque grillade'],'marmite-sauteuse':['marmite','sauteuse'],'arriere-bar-comptoir-bar':['arriere bar','comptoir'],'cellule-de-refroidissement':['cellule'],'table-de-travail-inox':['table de travail'],'machine-a-glacons':['machine a glacon'],'element-buffet-self':['buffet','self'],'presse-panini':['panini'],'presse-agrumes':['presse agrume']};
function parse(txt){let t=digits(plain(TR.toFr(txt))).replace(/\s+/g,' ');const o={want:{},no:[]},f=v=>parseFloat(v.replace(',','.')),U='(?:m ?2\\b|m²|metres? carres?|metre carre)',NB='(\\d+(?:[.,]\\d+)?)';
 // equipment named first, and taken out so that "machine à café" is not read as a coffee shop
 let e=one(t.replace(/-/g,' '));const W=Object.keys(N).filter(k=>!['dtable','chair'].includes(N[k][3])).flatMap(k=>[one(plain(N[k][0]).replace(/-/g,' ')),...(SYN[k]||[])].map(w=>[k,w])).sort((a,b)=>b[1].length-a[1].length);
 for(const[k,w]of W)e=e.replace(new RegExp(`(?:\\b(sans?|pas d'|pas de|sauf) ?(?:une? |de |la |le |l')*)?(?:\\b([2-6]) )?\\b${w}\\b`,'g'),(m,no,n)=>{if(no)o.no.push(k);else o.want[k]=Math.max(o.want[k]||0,+n||1);return' # '});
 for(const k of o.no)delete o.want[k];
 const c=[['pizza',/pizz/],['boul',/boulang|\bpain\b/],['pat',/patiss|glacier|salon de the|chocolat/],['bouch',/bouch/],['hotel',/hotel|riad|maison d'hote/],['cafe',/\bcaf|coffee|\bbar\b/],['snack',/snack|fast ?food|burger|taco|sandwich|food truck|friterie/],['resto',/rest[ao]|brasserie|sushi|traiteur|cantine|grill|bistro|gastro|fruit de mer/]].find(q=>q[1].test(e));if(c)o.con=c[0];
 let m,a=t;const take=x=>{const q=a.match(x);if(q)a=a.replace(q[0],' ');return q};
 for(const[k,w]of[['kit','cuisine'],['sal','salle']])if(m=take(new RegExp(`\\b${w}(?: (?:de|d'environ|fait|environ|est|au|en|a l'etage|a l'|sous-?sol|bas|haut|etage|rez[ -]de[ -]chaussee|rdc|1er|premier))*:? ?${NB} ?${U}`))||take(new RegExp(`${NB} ?${U} (?:de|pour la|pour|en) ${w}\\b`)))o[k]=f(m[1]);
 if(m=a.match(new RegExp(`${NB} ?${U}`)))o.area=f(m[1]);
 const r=a.match(new RegExp(`${NB} ?(?:m|metres?)?(?: de long(?:ueur)?)? ?(?:x|\\*|sur|par|et|,) ?${NB} ?(?:m|metres?)\\b(?! ?(?:2|²|carre))`))||a.match(new RegExp(`${NB} ?m? ?(?:x|\\*) ?${NB}`));
 if(r){const w=f(r[1]),d=f(r[2]);if(w>=2&&w<=40&&d>=2&&d<=40)o.dim=[w,d]}
 if(m=t.match(/(\d+) tables? de (\d+)\b/))o.seats=m[1]*m[2];else if(m=t.replace(/\d+ ?(?:couverts?|repas) (?:par|\/|servis)/g,' ').match(/(\d+) ?(?:places?|couverts?|personnes?|clients?|chaises?|assises?|seats)\b/))o.seats=+m[1];
 if(m=t.match(/(\d+) ?(?:repas\b|couverts? (?:par|\/|servis))/))o.meals=+m[1];
 o.L=/\ben l\b|forme (?:de |d'un )?l\b/.test(t);
 const nv=t.match(/\br ?\+ ?(\d)/),ni=t.match(/(\d) ?niveaux?/),et=t.match(/(\d) ?etages?/);o.up=/salle (?:de restaurant )?(?:est )?(?:a l'|au (?:1er|premier) |au |en )(?:etage|haut|mezzanine)|cuisine (?:au|en) (?:sous-?sol|bas|rez|rdc)/.test(t);
 o.nf=nv?+nv[1]+1:ni?+ni[1]:et?+et[1]+(/rez|rdc/.test(t)?1:0):/\betage|mezzanine|sous-?sol/.test(t)||o.up?2:0;o.nf=Math.min(5,o.nf);
 // a mezzanine and a storage basement are levels of their own, with their own use
 const ks=/cuisine (?:au|en) sous-?sol/.test(t),lm=t.match(new RegExp(`mezzanine (?:de |d'environ |fait )?${NB} ?${U}`)),lb=t.match(new RegExp(`sous-?sol (?:de |d'environ |fait )?${NB} ?${U}`));o.ks=ks;if(!o.up||ks){if(/mezzanine/.test(t)&&!ks)o.lm=lm?f(lm[1]):-1;if(/sous-?sol|\bcave\b/.test(t)&&!ks)o.lb=lb?f(lb[1]):-1;if((o.lm||o.lb)&&!nv&&!ni&&!et&&!/\betage/.test(t))o.nf=1;if(ni&&(o.lm||o.lb))o.nf=Math.max(1,o.nf-(o.lm?1:0)-(o.lb?1:0))}
 if(/\b(?:au total|en tout)\b/.test(t)&&o.nf>1&&o.area)o.area/=o.nf;
 o.only=/sans salle|cuisine (?:seule|uniquement)|a emporter|livraison|dark kitchen/.test(t);
 o.two=!o.only&&(o.kit&&o.sal||/\bsalle\b/.test(t)&&/cuisine|\bet\b|avec/.test(t)||o.seats>0&&!/cuisine/.test(t));
 if(!o.up){if(o.kit&&o.sal)o.area=o.kit+o.sal;else if(o.area&&o.kit&&o.kit<o.area)o.sal=o.area-o.kit;else if(o.area&&o.sal&&o.sal<o.area)o.kit=o.area-o.sal;else if(!o.area&&!o.two)o.area=o.kit||o.sal;if(o.kit&&o.sal&&!o.only)o.two=true;
  // kitchen and dining areas given for the whole building: shared out between the floors
  if(o.two&&o.kit&&o.sal&&o.nf>1){const a=(o.kit+o.sal)/o.nf;if(o.kit<a*.85)o.area=a;else{o.up=true;o.sal/=o.nf-1}}}
 o.st=/escalier/.test(t);o.li=/ascenseur|monte-?charge/.test(t);const po=t.match(/(\d+) ?(?:poteau|pilier|colonne)/);o.pi=po?Math.min(8,+po[1]):/poteau|pilier|colonne/.test(t)?1:0;const wc=t.match(/(?:(\d+) ?)?\b(?:wc|toilettes?|sanitaires?)\b/);o.wc=wc?Math.min(4,+wc[1]||1):0;return o}
const faces=()=>obs().filter(o=>o.t==='wa').flatMap((o,n)=>[0,180].map(k=>{const f={...o,a:o.a+k},p=loc(f,-o.w/2,o.d/2),t=f.a*Math.PI/180,u=[Math.cos(t),Math.sin(t)];return{i:100+n*2+(k?1:0),p,L:o.w,u,n:[-u[1],u[0]],a:f.a}}));
// neighbours on the same wall: edges meet exactly
const span=(j,w)=>{const p=P(j),x=j.x-w.p[0],y=j.y-w.p[1],o=Math.round(mod(j.a-w.a,180)/90)%2,al=(o?p.d:p.w)/2,ex=(o?p.w:p.d)/2,t=x*w.u[0]+y*w.u[1],n=x*w.n[0]+y*w.n[1];return Math.abs(mod(j.a-w.a+45,90)-45)<1&&Math.abs(n-ex)<4?[t-al,t+al]:null};
const magnet=(i,w,t,al)=>{let b=14,v=t;for(const j of S.items){if(j===i||air(j)!==air(i)||under(j))continue;const s=span(j,w);if(!s)continue;for(const k of[s[1],s[0]-2*al,...(air(i)?[s[0],s[1]-2*al]:[])]){const d=Math.abs(k-t);if(d<b&&k>=-.5&&k<=w.L-2*al+.5){b=d;v=k}}}return v};
// dropped on a neighbour: slide to the closest free place on that wall
function slide(i){if(!/^chevauche/.test(bad(i))||under(i))return;const w=[...walls(S.poly),...faces(),...(FC().k?[...within(FC().k,()=>walls()),...within(FC().s,()=>walls())]:[])].find(w=>span(i,w));if(!w)return;const s=span(i,w),al=(s[1]-s[0])/2,x=i.x,y=i.y;for(let d=5;d<=160;d+=5)for(const k of[-d,d]){const t=s[0]+k;if(t<-.5||t+2*al>w.L+.5)continue;carry(i,()=>{i.x=x+w.u[0]*k;i.y=y+w.u[1]*k});if(!bad(i)){const m=magnet(i,w,t,al);const X=i.x,Y=i.y;i.x=x+w.u[0]*(m-s[0]);i.y=y+w.u[1]*(m-s[0]);if(bad(i)){i.x=X;i.y=Y}return}carry(i,()=>{i.x=x;i.y=y})}}
function snapW(i){if(!Z)return within(ctxOf(i),()=>snapW(i));const p=P(i),odd=i.q%2,ex=(odd?p.w:p.d)/2,al=(odd?p.d:p.w)/2;let b=null;for(const w of[...walls(),...faces()]){const x=i.x-w.p[0],y=i.y-w.p[1],t=x*w.u[0]+y*w.u[1],n=x*w.n[0]+y*w.n[1],g=Math.abs(n-ex);if(t>-5&&t<w.L+5&&n>(w.i<100?-60:0)&&(g<24||n<ex)&&(!b||g<b.g))b={g,w,t}}
 if(!b){i.x=Math.round(i.x/5)*5;i.y=Math.round(i.y/5)*5;i.wl=-1;return}const w=b.w;let t=Math.round((b.t-al)/5)*5;if(Math.abs(t)<16)t=0;if(Math.abs(w.L-t-2*al)<16)t=w.L-2*al;t=magnet(i,w,t,al);t+=al;i.a=w.a+90*i.q;i.wl=w.i;i.x=w.p[0]+w.u[0]*t+w.n[0]*ex;i.y=w.p[1]+w.u[1]*t+w.n[1]*ex}

function snap(i){if(posable(i)){const j=S.items.find(j=>{if(j===i||!support(j))return false;const q=P(j),t=j.a*Math.PI/180,dx=i.x-j.x,dy=i.y-j.y;return Math.abs(dx*Math.cos(t)+dy*Math.sin(t))<q.w/2&&Math.abs(-dx*Math.sin(t)+dy*Math.cos(t))<q.d/2});
  if(j){const p=P(i),q=P(j),t=j.a*Math.PI/180;if(p.w<=q.w+4&&p.d<=q.d+18){const m=Math.max(0,(q.w-p.w)/2),x=cl((i.x-j.x)*Math.cos(t)+(i.y-j.y)*Math.sin(t),-m,m),y=Math.max(0,(p.d-q.d)/2);i.a=j.a;i.q=j.q;i.wl=-1;i.x=j.x+x*Math.cos(t)-y*Math.sin(t);i.y=j.y+x*Math.sin(t)+y*Math.cos(t);return}}}
 snapW(i)}
// what stands on a piece of furniture moves with it
const carry=(i,f)=>{const t=-i.a*Math.PI/180,on=support(i)?S.items.filter(j=>under(j)===i).map(j=>{const x=j.x-i.x,y=j.y-i.y;return[j,x*Math.cos(t)-y*Math.sin(t),x*Math.sin(t)+y*Math.cos(t),j.a-i.a]}):[];f();const u=i.a*Math.PI/180;on.forEach(([j,x,y,a])=>{j.x=i.x+x*Math.cos(u)-y*Math.sin(u);j.y=i.y+x*Math.sin(u)+y*Math.cos(u);j.a=i.a+a})};
const resize=(i,f)=>{const d0=P(i).d;f();const k=(P(i).d-d0)/2,t=i.a*Math.PI/180;i.x-=Math.sin(t)*k;i.y+=Math.cos(t)*k;if(i.wl>=0||posable(i))snap(i)};
function addFloor(m,dn,z){stash();setLv();const L=S.fl,s=JSON.parse(JSON.stringify(dn?L[0]:L.at(-1))),lv=dn?L[0].lv-1:L.at(-1).lv+1;let q=lname(lv);while(L.some(f=>f.name===q))q+=' bis';if(dn)S.sh=S.sh.map(o=>({...o,...(o.lo!==undefined?{lo:o.lo+1}:{}),...(o.hi!==undefined?{hi:o.hi+1}:{})}));L[dn?'unshift':'push']({...s,name:q,lv,dw:undefined,mz:undefined,zn:{m:m||(S.fl.some(f=>f.zn.m.includes('s'))&&!S.fl.some(f=>f.zn.m.includes('k'))?'k':'s')},items:[],ph:[],miss:[],ob:dn?[]:s.ob.filter(o=>o.t==='wi').map(o=>({...o,id:S.id++})),short:null,tc:0,vue:undefined,vin:s.vin?[]:undefined});load(dn?0:S.fl.length-1);z?.();if(!S.os2&&!S.sh.some(o=>o.t==='st'||S.fl.length>2)){oadd('st');S.os=0}}
function applyText(txt){const o=parse(txt),got=[],m2=v=>Math.round(v)+' m²',sz=v=>{let a=cl(v,4,1500);if(o.L||S.shape==='L'&&!multi)a/=.84;S.W=cl(Math.round(Math.sqrt(a*1.25)*10)*10,200,4000);S.D=cl(Math.round(a*1e4/S.W/10)*10,200,4000)};
 if(o.con){V.ck=1;S.con=o.con;got.push(C[S.con])}S.want=o.want;S.no=o.no;if(o.seats!==undefined){S.seats=cl(o.seats,0,999);got.push(S.seats+' places')}if(o.meals){S.meals=cl(o.meals,0,2000);got.push(S.meals+' repas par service')}
 const multi=o.nf>1||o.two||o.only||o.con||o.area||o.dim,size=o.dim||o.area||(o.up&&o.kit);if(multi){stash();const w=S.W,d=S.D,z=S.shape;S.fl.length=S.cur?S.fl.length:1;if(S.cur){load(0);S.fl.length=1;S.W=w;S.D=d;S.shape=z}S.name=fname(0);S.sh=[];S.ob=[];S.os=0;S.lay=null}
 if(o.dim){S.W=Math.round(o.dim[0]*100);S.D=Math.round(o.dim[1]*100);got.push(`${o.dim.join(' × ').replaceAll('.',',')} m`)}else if(size)sz(o.up&&o.kit||o.area);
 if(multi)S.lv=S.dw=S.mz=undefined,S.zn=o.only?{m:'k'}:o.up?{m:'k'}:!o.two&&!(o.nf>1)?{m:/^(?!.*cuisine).*\bsalle\b/.test(plain(txt))?'s':'k'}:{m:'ks',...(o.kit&&o.sal?{r:cl(o.kit/o.area,.12,.88)}:{})};
 if(o.L||size||multi)setShape(o.L||S.shape==='L'&&!size?'L':S.shape==='free'&&!size&&!o.L?'free':'rect');
 if(size&&!o.dim)got.push(o.up?'':o.two&&o.kit&&o.sal?`cuisine ${m2(o.kit)} et salle ${m2(o.sal)}${o.nf>1?` (${m2(o.area)} par niveau)`:''}`:m2(o.area)+(o.nf>1?' par niveau':''));
 S.os2=1;for(let i=1;i<o.nf;i++){addFloor('s');if(o.up&&(o.sal||o.area)&&S.shape!=='free'){sz(o.sal||o.area);setShape(S.shape)}fixZ()}if(o.nf>1&&o.up&&o.ks){stash();Object.assign(S.fl[0],{name:lname(-1),lv:-1});Object.assign(S.fl[1],{name:lname(0),lv:0});load(0);got.push('cuisine au sous-sol, salle au rez-de-chaussée')}else if(o.nf>1){stash();load(0);got.push(o.up?`cuisine en bas${o.kit?` (${m2(o.kit)})`:''}, salle à l’étage${o.sal?` (${m2(o.sal)})`:''}`:o.nf+' niveaux')}else if(o.two&&!(o.kit&&o.sal))got.push('cuisine et salle');else if(o.only)got.push('cuisine seule');if(o.L)got.push('forme en L');if(o.lm||o.lb){stash();const a=area();if(o.lm){lvPut('m','s',o.lm>0?o.lm:Math.round(a*.5));got.push('mezzanine')}if(o.lb){load(0);lvPut('b','r',o.lb>0?o.lb:a);got.push('réserve au sous-sol')}load(Math.max(0,S.fl.findIndex(f=>f.lv===0)))}S.os2=0;if(S.fl.length>1&&!S.sh.some(q=>q.t==='st')){oadd('st');S.os=0;stash()}
 if(o.st&&!S.sh.some(q=>q.t==='st'))oadd('st');if(o.st)got.push('escalier');if(o.li){if(!S.sh.some(q=>q.t==='li'))oadd('li');got.push('ascenseur')}if(o.pi){S.ob=[];for(let k=0;k<o.pi;k++)oadd('pi');got.push(o.pi+(o.pi>1?' poteaux':' poteau'))}if(o.wc){S.ob=S.ob.filter(q=>q.t!=='tr');for(let k=0;k<o.wc;k++)oadd('tr');got.push(o.wc>1?o.wc+' WC':'WC')}S.os=0;
 const w=Object.keys(o.want);if(w.length)got.push('avec '+w.map(k=>(o.want[k]>1?o.want[k]+' × ':'')+N[k][0].toLowerCase()).join(', '));if(o.no.length)got.push('sans '+o.no.map(k=>N[k][0].toLowerCase()).join(', '));
 const g=got.filter(Boolean);each(()=>fixZ());fresh(1);return g.length?'Compris : '+g.join(', ')+'.':''}

// ---- several finished layouts for the same room
// walking test: a person of 45 cm enters by the door. Returns the equipment nobody can reach
function reach(){const c=20,nx=Math.ceil(S.W/c)+1,ny=Math.ceil(S.D/c)+1,B0=new Uint8Array(nx*ny),mark=(R,v=1)=>{const X=R.map(q=>q[0]),Y=R.map(q=>q[1]);for(let y=Math.max(0,Math.floor(Math.min(...Y)/c));y<=Math.min(ny-1,Math.ceil(Math.max(...Y)/c));y++)for(let x=Math.max(0,Math.floor(Math.min(...X)/c));x<=Math.min(nx-1,Math.ceil(Math.max(...X)/c));x++)if(pip([x*c+.1,y*c+.1],R))B0[y*nx+x]=v};
 for(let y=0;y<ny;y++)for(let x=0;x<nx;x++)if(!pip([x*c+.1,y*c+.1],S.poly))B0[y*nx+x]=1;
 const F=FC();if(F.p&&S.zn.w){const p=F.p,seg=(a,b)=>{if(b-a>2){const m=(a+b)/2;mark(rc(S.zn.a[0]+p.u[0]*m,S.zn.a[1]+p.u[1]*m,p.a,b-a,44))}};seg(-10,p.t-47.5+12);seg(p.t+47.5-12,p.L+10)}
 obs().forEach(o=>mark(orc(o,o.t==='wa'?30:36)));const L=S.items.filter(i=>!air(i)&&!under(i));L.forEach(i=>mark(rect(i,isT(i)?10:36,isT(i)?10:36)));
 const d=arrive(),sx=Math.round(d[0]/c),sy=Math.round(d[1]/c),Q=[];for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){const k=(sy+y)*nx+sx+x;if(sx+x>=0&&sy+y>=0&&sx+x<nx&&sy+y<ny&&!B0[k]){B0[k]=2;Q.push(k)}}
 while(Q.length){const k=Q.pop(),x=k%nx;for(const m of[x?k-1:-1,x<nx-1?k+1:-1,k-nx,k+nx])if(m>=0&&m<B0.length&&!B0[m]){B0[m]=2;Q.push(m)}}
 const on=(x,y)=>{const X=Math.round(x/c),Y=Math.round(y/c);for(const[a,b]of[[0,0],[1,0],[-1,0],[0,1],[0,-1]])if(B0[(Y+b)*nx+X+a]===2)return true;return false};
 NOB=0;return L.filter(i=>{const p=P(i),t=i.a*Math.PI/180,g=(x,y)=>on(i.x+x*Math.cos(t)-y*Math.sin(t),i.y+x*Math.sin(t)+y*Math.cos(t)),k=p.d/2+42,h=p.w/2+30;if(mod3(i)==='vit'&&!(g(0,-k)||g(p.w*.3,-k)||g(-p.w*.3,-k)))NOB++;return!(g(0,k)||g(p.w*.3,k)||g(-p.w*.3,k)||i.k==='lave-vaisselle'&&(g(h,k)||g(-h,k))||isT(i)&&(g(h,0)||g(-h,0)||g(0,-k)||g(h,k)||g(-h,k)||g(h,-k)||g(-h,-k)))})}
// what a kitchen can least do without
const CORE={plonge:3,'lave-mains':2,'table-de-travail-inox':2,'armoire-froide-positive':2,'four-a-pizza':3,fourneau:2,'vitrine-boucherie':3,'machine-a-cafe':3};
const ctr=L=>L.length?[L.reduce((a,i)=>a+i.x,0)/L.length,L.reduce((a,i)=>a+i.y,0)/L.length]:null,far=(a,b)=>a&&b?Math.hypot(a[0]-b[0],a[1]-b[1]):0;
// what a finished layout is worth: everything placed and reachable, then cold > preparation > cooking > washing, then seats
function measure(){let miss=[],lack=0,lg=0,un=0,bd=0,flow=0,kit=0,pos=[],seats=0,n=0,isl=0,free=0,tight='';each(()=>{miss.push(...S.miss);const got=new Set(S.items.map(i=>i.k==='hotte-centrale'?'hotte-murale':i.k));if(!S.tc)for(const k of needs())if(!got.has(k))lack+=CORE[k]||1;bd+=S.items.filter(i=>bad(i)).length;un+=reach().length;lg+=NOB*2.5+(has('k')?logic():0);seats+=seated();n+=S.items.filter(i=>!isT(i)&&mod3(i)!=='chair').length;tight=tight||S.tight||'';
  const F=FC(),K=has('k')?ctxFor('k').poly:null;if(!K){pos.push({s:1,...posOf(null)});return}const a=Math.abs(signed(K)),q=Math.sqrt(a),z=c=>ctr(S.items.filter(i=>!air(i)&&zone(i)===c&&(!F.k||zoneOf(i)==='k'))),st=z('stock'),pr=z('prep'),ck=z('cook'),wa=z('wash');kit+=a/1e4;if(!ck&&!pr)return;isl+=S.items.filter(i=>(support(i)&&zone(i)==='prep'||i.isl&&!air(i))&&within(ctxFor('k'),()=>wlOf(i))<0&&!faces().some(w=>span(i,w))).length;
  flow+=(far(st,pr)+far(pr,ck)+far(ck,wa)*.6)/q;const co=S.items.filter(i=>!air(i)&&!under(i)&&zone(i)==='cook'),cold=S.items.filter(i=>['fridge','glass','chest'].includes(mod3(i)));if(co.some(i=>cold.some(j=>hit(rect(i,30,30),rect(j)))))flow+=.1;
  free=S.items.filter(i=>!air(i)&&!under(i)&&(!F.k||zoneOf(i)==='k')).reduce((s,i)=>s+P(i).w*P(i).d,0)/a;pos.push({k:mid(K),ck,st,pr,wa,q,...posOf(K,ck,wa)})});
 return{miss,lack,lg,un,bd,cov:each(()=>S.cov?.length||0).reduce((a,c)=>a+c,0),flow,kit,pos,seats,n,isl,free,tight,op:S.zn.m==='ks'&&!S.zn.w,want:S.seats,sc:bd*1e3+lack*50+un*60+each(()=>S.cov?.length||0).reduce((a,c)=>a+c,0)*5+(S.seats&&!seats?14:0)+(S.seats>5&&seats<S.seats*.5?12:0)+flow*3+(S.seats?Math.max(0,S.seats-seats)/S.seats*9:0)+lg+Math.max(0,free-.45)*20+(S.con==='snack'&&S.zn.m==='ks'&&S.zn.w?5:0)-(S.lay?.ln&&!S.zn.w&&seats>=S.seats*.8?3.5:0)-(S.lay?.el&&S.ob.some(o=>o.au&&o.t==='ct')?3:0)+(S.lay?.more?3:0)+(S.lay?.g7?2:0)+(S.meals&&kit&&PROC.includes(S.con)?Math.max(0,1-kit/(S.meals*.28))*12:0)}}
// where things are for somebody who comes in: au fond, à gauche, à droite, près de l'entrée
function posOf(K,ck,wa){const d=doorAt(),n=d.w.n,r=[-n[1],n[0]],say=(q,c,e)=>{const x=q[0]-c[0],y=q[1]-c[1],f=x*n[0]+y*n[1],g=x*r[0]+y*r[1],[ef,eg]=e;return Math.abs(f/ef)>=Math.abs(g/eg)*.95?f>0?'au fond':'côté entrée':g>0?'à droite':'à gauche'},box=p=>{const f=p.map(q=>q[0]*n[0]+q[1]*n[1]),g=p.map(q=>q[0]*r[0]+q[1]*r[1]),mf=(Math.max(...f)+Math.min(...f))/2,mg=(Math.max(...g)+Math.min(...g))/2;return[[mf*n[0]+mg*r[0],mf*n[1]+mg*r[1]],[(Math.max(...f)-Math.min(...f))/2,(Math.max(...g)-Math.min(...g))/2]]};
 const A=box(S.poly),o={};if(K&&FC().k){const b=box(K);o.kp=say(b[0],A[0],A[1])}if(K&&ck){const b=box(K);o.cp=say(ck,b[0],b[1])}else if(K&&wa){const b=box(K);o.wp=say(wa,b[0],b[1])}const T=S.items.filter(isT);o.t=T.length?T[0].a%180:0;const V2=S.items.filter(i=>['bar','salle'].includes(zone(i))&&!isT(i)&&!under(i));o.v=ctr(V2);o.tc=ctr(T);const bq=S.ob.filter(q=>q.t==='bq');o.bq=bq.length?mid(bq.map(q=>[q.x,q.y])):0;return o}
const LAYS={k:[{},{isl:1},{c:1},{c:1,isl:1},{c:2},{fl:1},{c:1,fl:1},{c:2,isl:1},{c:3},{fl:1,isl:1}],
 ks:[{},{isl:1},{op:1},{sd:1},{c:1},{r:.78,tb:'d',more:1},{sd:1,isl:1},{sd:2},{fl:1},{r:1.22,isl:1},{op:1,sd:1},{c:1,fl:1}],
 s:[{},{bn:1},{bn:0},{cn:1},{bn:0,rot:1},{cn:1,c:1},{cn:1,rot:1},{cn:1,tb:'d',more:1},{tb:'w',cn:1,c:2},{rot:1}]};
// small kitchens and other trades: short lines, tried in several orders (chef.js, petit)
const LAYE={k:Array.from({length:18},(_,i)=>({pe:i+1,...(i%3===2?{isl:1}:{})})),ks:[{},{op:1},{sd:1},{isl:1},{r:1.22},{sd:1,isl:1}].flatMap((l,n)=>[1,2,3].map(k=>({...l,pe:n*2+k}))).concat({r:.78,tb:'d',more:1,pe:2}),s:[{fr:2},{fr:3,cn:1},{fr:4,rot:1},{fr:5,cn:1,tb:'d',more:1}]};
// professional kitchens: planned block by block (chef.js)
const LAYP={k:[{isl:1},{isl:1,ip:1},{isl:1,ip:2},{isl:1,fl:1},{isl:1,ws:1},{c:0},{c:1},{c:2},{c:0,fl:1},{c:1,ws:1}],ks:[{isl:1},{c:0},{c:1},{isl:1,ip:1},{sd:1,isl:1},{sd:1,c:0},{op:1,c:0},{op:1,isl:1},{r:.78,tb:'d',more:1,c:0},{r:1.22,isl:1},{sd:2,isl:1},{isl:1,g7:1}]};
const gapV=(a,b)=>{let m=0;a.m.pos.forEach((p,n)=>{const q=b.m.pos[n];if(!q)return;if(p.k&&q.k){const s=Math.min(p.q,q.q);m=Math.max(m,far(p.k,q.k)/s/.28,far(p.ck,q.ck)/s/.3,((far(p.ck,q.ck)+far(p.st,q.st)+far(p.pr,q.pr)+far(p.wa,q.wa))/4)/s/.8)}else m=Math.max(m,far(p.v,q.v)/250,p.t!==q.t&&a.m.seats>7?1:0,!p.bq!==!q.bq?1:p.bq?Math.hypot(p.bq[0]-q.bq[0],p.bq[1]-q.bq[1])/200:0)});return Math.max(m+(!!a.m.op!==!!b.m.op?.45:0)+(!!a.m.isl!==!!b.m.isl?.45:0),Math.abs(a.m.seats-b.m.seats)/Math.max(8,a.m.seats)/.18)};
// tries the possible layouts one by one (a generator, so that the page stays alive), then keeps the best ones that really differ
function*layouts(o={}){const b0=ser(),seats=S.seats,m=S.fl.find(f=>f.zn.m==='ks')?'ks':S.fl.some(f=>f.zn.m==='k')?S.fl.some(f=>f.zn.m==='s')?'ks':'k':'s',out=[],run=(l,n)=>{deser(b0);S.seats=l.more&&seats?Math.round(seats*1.35/2)*2:seats;each(()=>{S.lay={...l,id:n};S.tc=0;if(S.zn.m==='ks'){S.zn={m:'ks',r:S.zn.r,w:l.op&&!S.ob.some(o=>o.h==='z'&&!o.au)?0:1,...(S.zn.mv&&!l.sd&&!l.r?{a:S.zn.a,b:S.zn.b,mv:1,t:S.zn.t}:{})};fixZ()}});fresh(1);each(()=>{if(S.zn.m!=='s')return;const r=reach().filter(isT);if(r.length&&r.length*3<=S.items.filter(isT).length)S.items=S.items.filter(i=>!r.includes(i))});if(l.more)S.seats=each(()=>seated()).reduce((a,c)=>a+c,0);const v={id:n,l,m:measure(),s:ser()};// toilets open on the dining room, not on the kitchen
if(m==='ks')each(()=>{const k=FC().k;if(k)v.m.sc+=6*S.ob.filter(q=>q.t==='tr'&&pip([q.x,q.y],k.poly)).length;
 // guests do not cross the kitchen to go up to their table
 if(k&&S.fl.some(f=>f.zn.m==='s'))v.m.sc+=14*shs().filter(q=>q.t==='st'&&pip([q.x,q.y],k.poly)).length});if(!l.more||v.m.seats>=seats*1.1||v.m.seats>Math.max(0,...out.map(q=>q.m.seats))*1.1){out.push(v);if(o.ck?.(v))hit1=v}};let hit1=null;
 let n=(o.id||0);const kf=S.fl.findIndex(f=>f.zn.m.includes('k')),c0=S.cur;let pro=false;if(kf>=0&&m!=='s'){stash();load(kf);pro=proOn();load(c0)}const sn=S.con==='snack'&&m==='ks',L=pro?LAYP[m].map((l,k)=>({...l,pro:1,...(sn&&k%4!==1?{op:1}:{})})).concat(sn?[[250,1],[280,2],[280,3],[300,2],[330,4],[330,1]].map(([q,pe])=>({op:1,ln:q,pe})):[]):m==='s'?[...LAYS.s,...LAYE.s]:[...(sn?[[250,1],[250,2],[280,3],[230,4],[300,6]].map(([q,pe])=>({op:1,ln:q,pe})):[]),...(m==='ks'&&(S.con==='boul'||S.con==='pat')?[1,2,3,4,5].map(k=>({el:k,pe:k,...(k%2?{}:{isl:1})})):[]),...LAYE[m].map((l,k)=>sn&&k%4!==1?{...l,op:1}:l)];for(const l of L){run(l,++n);yield n;if(hit1){deser(b0);return[hit1]}if(o.max1&&n-(o.id||0)>=o.max1){deser(b0);return[]}}
 const okL=()=>out.filter(v=>!v.m.miss.length&&!v.m.un&&!v.m.bd);
 // tight: smaller models, then one piece that does the work of two
 if(!pro&&m!=='s'&&!okL().length)for(let k=0;k<44&&okL().length<(k<27?3:1);k++){run({pe:k+1,...(k<15?{sz:1}:{sz:2,cp:k<27?.5:k<36?1:2}),...(m==='ks'?{r:[1,1.3,1.6,1.15][k%4],...(k%3===2?{op:1}:{})}:{})},++n);yield n}
 if(!pro&&m!=='s'&&okL().length<2)for(const l of LAYS[m]){run(l,++n);yield n}
 // when equipment is left out everywhere, start from the smallest models
if(!okL().length&&!(pro&&out.some(v=>v.m.lack<3&&v.m.un<2&&!v.m.bd)))for(let k=0;k<(m==='s'?4:72);k++){const G=okL(),g=G.length;if(g>2||g&&k>(G.some(v=>!v.l.cp)?9:27))break;const cp=k<8?0:k<20?1:2;run({sm:1,pk:k+1,...(cp?{cp}:{}),...(m==='ks'?{r:[1,1.3,1.6,1.9][k%4]}:{}),...(k%3===2?{op:1}:{})},++n);yield n}
 deser(b0);const tp=v=>v.l.op?'o':v.l.more?'m':v.l.isl?'i':v.l.sd?'z':'c',G1=out.filter(v=>!v.m.bd).sort((a,b)=>a.m.sc-b.m.sc),pick=[];while(pick.length<(o.max||3)){const c=G1.filter(v=>!pick.includes(v)&&(!pick.length||v.m.lack<=pick[0].m.lack&&v.m.un<=pick[0].m.un+(pick[0].m.un?0:0)&&v.m.sc<pick[0].m.sc+(pick[0].l.ln?15:9)&&pick.every(p=>gapV(p,v)>=1)&&v.m.seats>=pick[0].m.seats*.6)).map(v=>[v.m.sc+pick.filter(p=>tp(p)===tp(v)).length*3,v]).sort((a,b)=>a[0]-b[0])[0];if(!c)break;pick.push(c[1])}
 names(pick);return pick}
// automatic layout asked by hand: in a small room, the best of the possible layouts rather than the first one
const genBest=()=>{S.lay=null;if(S.fl.length<2&&has('k')&&proOn()){const z={...S.zn},b=ser(),v=variants({max:1})[0];deser(b);if(v&&!(z.mv&&z.m==='ks'&&(v.l.sd||v.l.r||v.l.op))){deser(v.s);return}}gen();if(S.miss.length&&S.fl.length<2&&area()<40){const b=ser(),z={...S.zn},v=variants({max:1})[0];deser(b);if(v&&v.m.lack<measure().lack&&!(z.mv&&z.m==='ks'))deser(v.s)}};
const variants=o=>{const g=layouts(o);let r;do r=g.next();while(!r.done);return r.value};
// a short true name for each, from what sets it apart
const CPW={'au fond':'Cuisson au fond','à gauche':'Cuisson côté gauche','à droite':'Cuisson côté droit','côté entrée':'Cuisson côté entrée'};
function names(L){const used=new Set(),mx=f=>Math.max(...L.map(f)),two=f=>L.map(f).sort((a,b)=>b-a)[1]||0;for(const v of L){const m=v.m,p=m.pos.find(q=>q.k)||m.pos[0]||{},T=[];if(m.op)T.push('Cuisine ouverte');if(m.isl&&L.every(q=>q===v||q.m.isl<m.isl))T.push('Îlot central');if(L.length>1&&m.seats===mx(q=>q.m.seats)&&m.seats>=two(q=>q.m.seats)*1.12&&m.seats>4)T.push('Plus de places');if(L.length>1&&p.kp&&m.kit===mx(q=>q.m.kit)&&m.kit>=two(q=>q.m.kit)*1.12)T.push('Grande cuisine');
  if(p.kp&&L.some(q=>q.m.pos.find(c=>c.k)?.kp!==p.kp))T.push('Cuisine '+p.kp);if(p.cp)T.push(CPW[p.cp]);if(p.wp)T.push('Laverie '+p.wp);if(p.kp)T.push('Cuisine '+p.kp);if(!p.k){const t2=m.seats;if(L.length>1&&t2===Math.min(...L.map(q=>q.m.seats))&&t2<mx(q=>q.m.seats))T.push('Tables espacées');if(p.v&&!v.l.cn&&!L.every(q=>!q.l.cn))T.push('Comptoir au centre');if(p.bq&&L.some(q=>q!==v&&!q.m.pos.some(c=>c.bq)))T.push('Avec banquette');const dn=doorAt().w.n;if(p.t!==undefined&&m.seats)T.push(Math.abs(Math.cos((p.t-90)*Math.PI/180)*dn[0]+Math.sin((p.t-90)*Math.PI/180)*dn[1])>.7?'Tables en travers':'Tables en long');T.push('Tables en rangées')}T.push('Autre disposition','Variante');
  v.name=T.find(t=>!used.has(t))||'Variante';used.add(v.name);
  const D=[];if(p.kp)D.push('cuisine '+p.kp);if(p.cp)D.push(CPW[p.cp].toLowerCase());if(m.isl&&v.name!=='Îlot central')D.push('plan de travail au centre');if(m.op&&v.name!=='Cuisine ouverte')D.push('ouverte sur la salle');const t=D.filter(q=>q.toLowerCase()!==v.name.toLowerCase()).join(', ');v.txt=t?t[0].toUpperCase()+t.slice(1)+'.':''}}
