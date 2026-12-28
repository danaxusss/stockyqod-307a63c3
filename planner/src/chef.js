// ==== professional kitchens: planned like an architect does, block by block =====================
// rooms first (a closed dishwashing room is kept for the dishes), then the cooking block, the serving
// pass, washing, cold storage, preparation, and what goes above. Blocks stay in one piece; aisles are real.
const PROC=['resto','hotel','pizza','snack'],PRO0=24,CKM=['fourneau','plancha-plaque-grillade','bain-marie','cuiseur-a-pates','marmite-sauteuse','friteuse'],CKT=['grill','salamandre'],OVN=['four-professionnel','four-a-pizza','four-rotatif'];
const karea=()=>has('k')?within(ctxFor('k'),()=>zarea()):0,proOn=()=>PROC.includes(S.con)&&karea()>=PRO0;
// what a kitchen of this size works with, on top of what the activity always needs. [need, option, how many]
// the size of the kitchen says how much fits; the meals served, when known, say how much is needed
// the 900 mm series: deeper and stronger, for kitchens that have the room. [need, width] -> option
const o9=(k,w)=>N[k]?N[k][2].findIndex(p=>p.d===90&&p.w===w):-1,big9=()=>{const a=karea(),m=S.meals||0;return!S.lay?.g7&&PROC.includes(S.con)&&S.con!=='pizza'&&a>=48&&(!m||m>=90)&&o9('fourneau',80)>=0&&o9('plancha-plaque-grillade',80)>=0};
const mealsT=()=>{const m=S.meals,a=Math.max(0,...each(()=>karea()));return m&&a&&PROC.includes(S.con)&&a<m*.25?`Cette cuisine est petite pour ${m} repas par service. ${ag('Votre conseiller vérifiera avec vous.','À voir avec le client.')}`:''};
function program(){const a=karea(),L=needs(),c=S.con,ml=S.meals||0,la=a>=68?3:a>=52?2:a>=36?1:0,lv=ml?Math.min(ml>180?3:ml>90?2:ml>45?1:0,la+1):la,big=lv>0,xl=lv>1,m=new Map(),set=(k,o,n=1)=>{if(N[k]&&!S.no.includes(k))m.set(k,Array.from({length:Math.max(n,S.want[k]||1)},(_,i)=>[Math.min(Array.isArray(o)?o[i]??o.at(-1):o,N[k][2].length-1),i>0||!L.includes(k)]))};
 for(const k of L)m.set(k,Array.from({length:S.want[k]||1},()=>[within(ctxFor(home({k})),()=>opt(k)),false]));
 const hot=c!=='pizza'||L.includes('fourneau');
 if(hot)set('fourneau',big?1:2,big?2:1);set('plancha-plaque-grillade',c==='snack'||big?2:1);if(c!=='pizza')set('friteuse',1,c==='snack'&&big?2:1);
 if(big&&c!=='pizza'){set('grill',1);set('bain-marie',0)}if(xl&&c!=='pizza')set('salamandre',1);
 if(L.includes('four-professionnel'))set('four-professionnel',xl?2:1);
 set('armoire-froide-positive',big?1:2,xl?2:1);set('armoire-froide-negative',1);set('table-refrigeree',xl?[1,0]:1,xl?2:1);if(c!=='pizza')set('saladette',1);
 set('passe-chaud',xl?2:big?1:0);set('table-de-travail-inox',xl?[1,1,0]:big?[1,0]:[1,0],xl?3:2);set('etagere-murale',1,big?2:1);
 set('plonge',big?[2,0]:1,xl?2:1);set('lave-vaisselle',1);set('lave-mains',0);set('rayonnage-de-stockage',1,xl?2:1);
 if(lv>2){set('chambre-froide',0);set('cellule-de-refroidissement',1);set('batteur-melangeur',1);set('table-de-travail-inox',[1,1,2,2],4);set('etagere-murale',1,3)}
 if(ml>=250&&a>=52){if(hot)set('fourneau',2,3);if(c!=='pizza')set('friteuse',1,2);if(L.includes('four-professionnel'))set('four-professionnel',2,3);set('lave-vaisselle',1,2)}
 if(L.includes('machine-a-glacons'))set('machine-a-glacons',1);
 if(big9()){const s9=(k,w,n=1)=>{const o=o9(k,w);if(o>=0)set(k,o,n)};s9('fourneau',ml>=250?120:80,2);s9('plancha-plaque-grillade',80);s9('friteuse',c==='snack'||lv>2?80:40,ml>=250?2:1);s9('bain-marie',40);if(!S.want.grill)m.delete('grill');if(c==='hotel'&&lv>2)set('marmite-sauteuse',0)}
 // a production kitchen without a dining room is mostly work tables
 if(S.zn.m==='k'&&!S.fl.some(f=>f.zn.m.includes('s'))&&a>=36&&ml<250){const n=Math.min(6,(m.get('table-de-travail-inox')||[]).length+Math.floor((a-28)/8));set('table-de-travail-inox',[1,1,2,1,2,1],n);set('etagere-murale',1,Math.min(3,2+(a>=60)))}
 // hoods: one over the island or the line, a small one over the ovens
 if(!S.no.includes('hotte-murale')){m.delete('hotte-centrale');set('hotte-murale',[2,0],2)}
 return[...m].flatMap(([k,l])=>l.map(([o,ex])=>({...mk(k,o),...(ex?{ex:1}:{})})))}
const nohood=L=>{const H=L.filter(q=>air(q)&&q.k.startsWith('hotte')).map(q=>rect(q,6,6));return L.filter(j=>zone(j)==='cook'&&!air(j)&&!under(j,L)&&!H.some(r=>pip([j.x,j.y],r)))};
// short lists: what the activity always needs, in sizes that leave room to work
function programS(){const a=karea(),c=S.con,z=S.lay?.sz||0,out=[];for(const k of needs()){const base=within(ctxFor(home({k})),()=>opt(k)),n=S.want[k]||1;for(let i=0;i<n;i++)out.push(mk(k,Math.max(0,Math.min(base,2)-z)))}
 const add=(k,o,n=1)=>{if(!N[k]||S.no.includes(k))return;const h=out.filter(i=>i.k===k);h.forEach(i=>i.o=Math.min(N[k][2].length-1,Math.max(i.o,o)));for(let i=h.length;i<n;i++)out.push({...mk(k,Math.min(o,N[k][2].length-1)),ex:1})};
 if(!z&&(c==='boul'||c==='pat')){if(a>=26){add('table-de-travail-inox',1,2);add('laminoir',c==='boul'?1:0);add('plonge',1)}if(a>=36){add('table-de-travail-inox',2,2);add('rayonnage-de-stockage',1,2);add('tour-a-patisserie',2);add('etagere-murale',1,2);add('four-professionnel',2)}if(a>=50){add('chambre-froide',1);add('four-rotatif',1,c==='boul'?2:1);add('batteur-melangeur',2,2)}}
 if(!z&&c==='bouch'&&a>=24){add('table-de-travail-inox',1,2);add('chambre-froide',1);add('plonge',1);add('rayonnage-de-stockage',1)}
 if(!z&&c==='snack'&&a>=13){add('friteuse',1);add('plancha-plaque-grillade',1);add('table-de-travail-inox',1,a>=17?2:1);if(S.lay?.ln&&a>=22){add('fourneau',1);add('plancha-plaque-grillade',2);add('friteuse',1,2)}}
 if(!z&&c==='cafe'&&a>=16){add('table-refrigeree',0);add('rayonnage-de-stockage',1)}
 return out}
let AIS=[],NOB=0;
const clus=(L,g)=>{const R=L.map(i=>rect(i,g,g)),s=L.map((_,i)=>i),f=i=>s[i]===i?i:f(s[i]);for(let i=0;i<L.length;i++)for(let j=0;j<i;j++)if(hit(R[i],R[j]))s[f(i)]=f(j);return new Set(L.map((_,i)=>f(i))).size};
// what a cook would object to: heat without a hood, a line cut in pieces, cold beside hot
function logic(){const F=FC(),L=S.items.filter(i=>!under(i)&&(!F.k||zoneOf(i)==='k')),fl=L.filter(i=>!air(i)),ck=fl.filter(i=>zone(i)==='cook'),ws=fl.filter(i=>['plonge','lave-vaisselle'].includes(i.k)),co=fl.filter(i=>['fridge','glass','chest'].includes(mod3(i))&&zone(i)==='stock');let s=0;
 if(!S.no.includes('hotte-murale'))s+=nohood(L).length*1.4;if(ck.length)s+=(clus(ck,14)-1)*1.5;if(ws.length>1)s+=(clus(ws,14)-1)*1.2;if(co.length>1)s+=(clus(co,14)-1)*.5;
 s+=ck.filter(i=>{const r=rect(i,16,16);return co.some(j=>hit(r,rect(j)))}).length*1.2+ck.filter(i=>i.k==='friteuse'&&ws.some(j=>hit(rect(i,16,16),rect(j)))).length*.8;
 const W=[...within(ctxFor('k'),()=>walls()),...faces()];s+=fl.filter(i=>['batteur-melangeur','petrin','laminoir','scie-a-os','armoire-froide-positive','armoire-froide-negative'].includes(i.k)&&!W.some(w=>span(i,w))).length*1.6;
 if(['boul','pat','bouch'].includes(S.con)&&karea()>=26&&!fl.some(i=>support(i)&&zone(i)==='prep'&&!W.some(w=>span(i,w))))s+=1.3;
 s+=S.items.filter(i=>zone(i)==='cook'&&(j=>j&&['under','ptour'].includes(kind(j)))(under(i))).length*1.4;return s}
// shops: display cases face the customer, the staff walks behind them, the bar is against the wall
function front(L,out){const lo=S.lay||{},V0=L.filter(i=>mod3(i)==='vit'),V=V0,BF=L.filter(i=>(zone(i)==='bar'||i.k==='lave-verres')&&!posable(i));if(!V.length)return L;const Lc=corner(V0,out);if(Lc)return L.filter(i=>!Lc.includes(i));const F=FC(),en=F.p?[F.p.x,F.p.y]:[doorAt().x,doorAt().y],dr=[doorAt().x,doorAt().y],q=lo.pe||lo.fr||lo.c||0,BO=['meuble-machine-a-cafe','arriere-bar-comptoir-bar','lave-verres','machine-a-glacons'];BF.sort((a,b)=>BO.indexOf(a.k)-BO.indexOf(b.k));
 const sum=l=>l.reduce((a,i)=>a+P(i).w,0),D=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),solid=[...F.full,...out.filter(i=>!air(i)).map(i=>rect(i))];let b=null;const CS=!noFx('cs')&&['boul','pat','bouch','cafe'].includes(S.con)&&(S.seats?zarea()>=(S.con==='cafe'?28:20):zarea()>=12)?{fx:'cs',w:90,d:60}:null,wO=j=>j.fx?j.w:P(j).w,dO=j=>j.fx?j.d:P(j).d,sumO=l=>l.reduce((a,j)=>a+wO(j),0);
 for(const X of cases(V0)){for(const cs of CS?[CS,0]:[0]){const V1=[...V0,...X];
 for(const B1 of BF.length?[BF,BF.slice(0,2),BF.slice(0,1),[]]:[[]]){for(const[gp,mk1]of S.con==='boul'?[[95,1],[80,1],[95,0],[80,0]]:[[95,0],[80,0]]){const wv=sumO(V1)+(cs?cs.w:0),mp=mk1&&!noFx('mp')&&(!S.seats||shopA()>=12)?Math.max(0,Math.min(4,Math.floor((wv-sum(B1)+20)/150))):0,W1=[...B1,...Array.from({length:mp},()=>({fx:'mp',w:150,d:50}))],wb=sumO(W1),db=W1.length?Math.max(...W1.map(dO)):0,dv=Math.max(...V1.map(dO)),wm=Math.max(wb,wv);
  for(const w of walls()){if(w.i===Z.pw&&Z.open||w.L<wm)continue;const at=(t,y)=>[w.p[0]+w.u[0]*t+w.n[0]*y,w.p[1]+w.u[1]*t+w.n[1]*y];
   for(let t=0;t<=w.L-wm+.5;t+=10)for(const al of[...new Set([0,wm-wv,(wm-wv)/2])])for(const sd of[1,-1])for(const ce of cs?[1,-1]:[1]){const V=cs?ce>0?[...V1,cs]:[cs,...V1]:V1;const a0=sd>0?t:t-78,c=at(a0+(wm+78)/2,db+gp/2),ai=rc(c[0],c[1],w.a,wm+76,gp-2);if(!inside(ai)||solid.some(r=>hit(r,ai)))continue;
    const op=at(sd>0?t+wm+40:t-40,db+gp/2),cv=at(t+al+wv/2,db+gp+dv),k=D(op,en)*.45+D(cv,dr)*.18+(cs?D(at(ce>0?t+al+wv-45:t+al+45,db+gp+30),dr)*.12:0)+(w.i===Z.pw?-50:0)+rnd(q*7.7+w.i*3.3)*(q>1?170:0)+(t<1||w.L-t-wm<12?0:25);if(b&&k>=b.k)continue;
    const put=[];let x=t,ok=true;for(const i of W1){if(i.fx){const m=at(x+i.w/2,i.d/2),r=rc(m[0],m[1],w.a,i.w-2,i.d-2);if(!inside(r)||F.doors.some(z=>hit(z,r))||out.some(j=>!air(j)&&hit(rect(j),r))){ok=false;break}put.push({fx:i.fx,w:i.w,d:i.d,x:m[0],y:m[1],a:w.a});x+=i.w;continue}onWall(i,w,x);if(bad(i,[...out,...put.filter(j=>!j.fx)])){ok=false;break}put.push(i);x+=P(i).w}if(!ok)continue;x=t+al;for(const i of V){if(i.fx){const m=at(x+i.w/2,db+gp+i.d/2),r=rc(m[0],m[1],w.a,i.w-2,i.d-2),f=at(x+i.w/2,db+gp+i.d+38),g=rc(f[0],f[1],w.a,i.w-2,74);if(!inside(r)||!inside(g)||[...F.doors,...out.filter(j=>!air(j)).map(j=>rect(j))].some(z=>hit(z,r))||F.full.some(z=>hit(z,g))){ok=false;break}put.push({fx:i.fx,w:i.w,d:i.d,x:m[0],y:m[1],a:w.a});x+=i.w;continue}const m=at(x+P(i).w/2,db+gp+P(i).d/2);i.x=m[0];i.y=m[1];i.a=w.a;i.q=0;i.wl=-1;if(bad(i,[...out,...put.filter(j=>!j.fx)])||!inside(ahead(i,75))||F.full.some(r=>hit(r,ahead(i,75)))){ok=false;break}put.push(i);x+=P(i).w}if(!ok)continue;
    b={k,s:put.filter(j=>!j.fx).map(i=>[i,i.x,i.y,i.a,i.wl]),fx:put.filter(j=>j.fx),ai}}}if(b)break}if(b)break}if(b)break}if(b)break}
 if(!b)return L;for(const j of b.fx)putOb(j.fx,{w:j.w,d:j.d,x:j.x,y:j.y,a:j.a});for(const[i,x,y,a,wl]of b.s){i.x=x;i.y=y;i.a=a;i.wl=wl;i.q=0;out.push(i)}AIS.push(b.ai);const on=b.s.map(q=>q[0]),sp=on.filter(support);
 // coffee machine and small appliances on the bar
 for(const i of L.filter(i=>zone(i)==='bar'&&posable(i)).sort((a,c)=>P(c).w-P(a).w))for(const j of sp)if(!on.includes(i)&&onto(i,[j,...out.filter(z=>under(z,out)===j)])&&!bad(i,out)){out.push(i);on.push(i)}
 return L.filter(i=>!on.includes(i))}
// separate rooms inside the outline: spaces that only meet through a door or a hatch
function rooms(){const c=10,p=R(),X=p.map(q=>q[0]),Y=p.map(q=>q[1]),x0=Math.min(...X),y0=Math.min(...Y),nx=Math.ceil((Math.max(...X)-x0)/c)+1,ny=Math.ceil((Math.max(...Y)-y0)/c)+1,n=nx*ny,d=new Float32Array(n),O=obs().map(o=>orc(o,2)),at=(x,y)=>Math.round((y-y0)/c)*nx+Math.round((x-x0)/c);
 for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){const q=[x0+x*c+.1,y0+y*c+.1];d[y*nx+x]=pip(q,p)&&!O.some(r=>pip(q,r))?1e4:0}
 const f=(k,m,w)=>{if(m>=0&&m<n&&d[m]+w<d[k])d[k]=d[m]+w};
 for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){const k=y*nx+x;if(!d[k])continue;if(!x||!y||x===nx-1||y===ny-1){d[k]=Math.min(d[k],c);}if(x)f(k,k-1,10);if(y){f(k,k-nx,10);if(x)f(k,k-nx-1,14);if(x<nx-1)f(k,k-nx+1,14)}}
 for(let y=ny-1;y>=0;y--)for(let x=nx-1;x>=0;x--){const k=y*nx+x;if(!d[k])continue;if(x<nx-1)f(k,k+1,10);if(y<ny-1){f(k,k+nx,10);if(x<nx-1)f(k,k+nx+1,14);if(x)f(k,k+nx-1,14)}}
 const l=new Int16Array(n),L=[];let q=[];for(let k=0;k<n;k++)if(d[k]>62&&!l[k]){const id=L.length+1;L.push({id,n:0});const s=[k];l[k]=id;while(s.length){const v=s.pop();q.push(v);for(const m of[v-1,v+1,v-nx,v+nx])if(m>=0&&m<n&&d[m]>62&&!l[m]){l[m]=id;s.push(m)}}}
 for(let h=0;h<q.length;h++){const v=q[h];L[l[v]-1].n++;for(const m of[v-1,v+1,v-nx,v+nx])if(m>=0&&m<n&&d[m]&&!l[m]){l[m]=l[v];q.push(m)}}
 L.forEach(r=>{r.a=r.n*c*c/1e4;r.x=r.y=0});q.forEach(v=>{const r=L[l[v]-1];r.x+=(x0+v%nx*c)/r.n;r.y+=(y0+Math.floor(v/nx)*c)/r.n});
 return{L,at:(x,y)=>{const k=at(x,y);return k>=0&&k<n?l[k]:0},gap:(x,y)=>{const k=at(x,y);return k>=0&&k<n?d[k]:0}}}
function chef(list){const lo=S.lay||{},out=[],F=FC(),miss=[],need=new Set(needs()),K=ctxFor('k');
 const mine=list.filter(i=>home(i)==='k'||!has('s')&&!isT(i)),other=list.filter(i=>!mine.includes(i));
 within(K,()=>{const G=rooms(),dp=doorAt(),en=F.k?(F.p?[F.p.x,F.p.y]:mid(K.poly)):[dp.x,dp.y],all=G.L.filter(r=>r.a>=2.5).sort((a,b)=>b.a-a.a),main=all[0],tot=zarea();
  let wr=all.slice(1).filter(r=>r.a>=4&&r.a<=tot*.4).sort((a,b)=>Math.abs(a.a-9)-Math.abs(b.a-9))[0],wid=0;const mid0=main?.id||1;
  // hatches drawn by the client: plates leave by one, dirty dishes come back by the other
  const HP=S.ob.filter(o=>hat(o)&&!obad(o)).flatMap(o=>{const C2=[40,-40].map(v=>loc(o,0,v)).filter(q=>pip(q,K.poly)&&G.at(q[0],q[1])),ww=!!(C2.length>1);return C2.length?[{t:o.t,C:C2,ww}]:[]}),serve=HP.filter(h=>h.t==='pp'&&!h.ww).map(h=>h.C[0]),rvh=HP.find(h=>h.t==='rv'),rvp=rvh&&(rvh.C.find(q=>G.at(q[0],q[1])!==mid0)||rvh.C[0]);
  if(rvp){const r=G.at(rvp[0],rvp[1]);wr=r!==mid0&&G.L.find(q=>q.id===r&&q.a>=3)||null}wid=wr?.id||0;
  const WL=[...walls(),...hatch(faces())].filter(w=>w.L>=35),take=f=>mine.filter(i=>!i.done&&f(i)),byK=k=>take(i=>i.k===k),D=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),pt=i=>[i.x,i.y],Dm=(i,L)=>L.length?Math.min(...L.map(j=>D(pt(i),pt(j)))):0;
  const put=i=>{i.done=1;out.push(i)},fr=i=>{const p=P(i),t=i.a*Math.PI/180;return[i.x-Math.sin(t)*(p.d/2+22),i.y+Math.cos(t)*(p.d/2+22)]};
  // standing room in front: 90 cm for work, never less than 75
  const okf=(i,g,ign)=>{const f=ahead(i,g),r=rect(i);if(!inside(ahead(i,60).map(q=>[q[0]+(i.x-q[0])*.04,q[1]+(i.y-q[1])*.04]))||F.full.some(q=>hit(f,q)))return false;return!out.some(j=>!apart(i,j,Math.max(g,95)+1)&&!air(j)&&!ign?.includes(j)&&!under(j,out)&&(hit(f,rect(j))||!i.nf&&hit(ahead(j,j.isl?95:75),r)))};
  const sits=(i,w,t,room,g,ign)=>{onWall(i,w,t);const c=fr(i);if(w.g&&tallH(i)&&w.g.some(g=>g[0]<t+P(i).w-1&&g[1]>t+1))return false;return(!room||G.at(c[0],c[1])===room)&&!(w.i===K.pw&&K.open&&(!support(i)||shut(i,out)))&&!bad(i,out)&&okf(i,g,ign)};
  // one block against a wall, tried everywhere, both ways round; the cheapest place wins
  function block(L,o){if(!L.length)return true;const W=L.reduce((a,i)=>a+P(i).w,0),OR=out.filter(j=>!air(j)).map(j=>rect(j));let b=null;
   for(const g of o.g||[90,75]){for(const w of WL){if(w.L<W)continue;const T=new Set;for(let t=0;t<=w.L-W+.1;t+=10)T.add(t);T.add(Math.floor(w.L-W));for(const j of out){const s=span(j,w);if(s&&!air(j)){T.add(s[1]+.5);T.add(s[0]-W-.5)}}
     for(const t0 of T){if(t0<0||t0>w.L-W+.1)continue;for(const rv of L.length>1?[0,1]:[0]){const Q=rv?[...L].reverse():L;let t=t0,ok=true;for(const i of Q){if(!sits(i,w,t,o.room,g,o.ign)){ok=false;break}t+=P(i).w}if(!ok)continue;
      const e=x=>{const q=[w.p[0]+w.u[0]*x+w.n[0]*30,w.p[1]+w.u[1]*x+w.n[1]*30];return!inside(rc(q[0],q[1],w.a,3,20))||F.full.some(r=>pip(q,r))||OR.some(r=>pip(q,r))},s=(x,d)=>{for(let k=4;k<=64;k+=10)if(e(x+d*k))return k;return 99},a=s(t0,-1),z=s(t0+W,1),v=k=>k<6?-45:k<64?35:0;
      const c=o.cost(Q,w)+v(a)+v(z);if(!b||c<b.c-.01)b={c,w,t0,Q}}}}
    if(b)break}
   if(!b)return false;let t=b.t0;for(const i of b.Q){onWall(i,b.w,t);t+=P(i).w;put(i)}return true}
  // a block that does not fit is shortened, then cut in two
  function lay(L,o){if(!L.length)return;if(block(L,o))return;const s=L.filter(i=>i.o>0&&i.k!=='x').sort((a,b)=>P(b).w-P(a).w)[0];if(L.length>1){if(L.some(i=>i.ex)){const x=L.filter(i=>i.ex).at(-1);lay(L.filter(i=>i!==x),o);lay([x],{...o,cost:(q,w)=>o.cost(q,w)+Dm(q[0],L.filter(i=>i!==x&&i.done))*.5});return}const h=Math.ceil(L.length/2);lay(L.slice(0,h),o);lay(L.slice(h),{...o,cost:(q,w)=>o.cost(q,w)+Dm(q[0],L.slice(0,h).filter(i=>i.done))*.6});return}
   if(s){const o0=s.o;while(s.o>0){s.o--;if(block([s],o))return}s.o=o0}if(o.room&&!o.keep)lay(L,{...o,room:0,keep:1})}
  const cen=L=>[L.reduce((a,i)=>a+i.x,0)/L.length,L.reduce((a,i)=>a+i.y,0)/L.length],ck=()=>out.filter(i=>zone(i)==='cook'&&!air(i)),cold=()=>out.filter(i=>['fridge','glass','chest','cold'].includes(mod3(i)));
  // ---- small kitchens, and trades that work on tables rather than on a cooking block: short lines against the walls
  function petit(){const q=lo.pe,J=(g,w)=>rnd(q*13.7+g*5.3+w.i*3.1)*(q>1?160:0),near2=(Q,L,g)=>Q.some(i=>L.some(j=>hit(rect(i,g*2,g*2),rect(j)))),hotL=()=>out.filter(i=>zone(i)==='cook'&&!air(i)),wsL=()=>out.filter(i=>zone(i)==='wash'&&i.k!=='lave-mains'),g=[90,75],xy=Q=>{const m=cen(Q);return{x:m[0],y:m[1]}},dx=(Q,L,no)=>L.length?Dm(xy(Q),L):no||0;
   const HO=['four-rotatif','four-a-pizza','four-professionnel',...CKM],hot=take(i=>HO.includes(i.k)).sort((a,b)=>HO.indexOf(a.k)-HO.indexOf(b.k)),top=take(i=>CKT.includes(i.k)),lgk=WL.filter(w=>w.i<100).sort((a,b)=>b.L-a.L),gw=gasW(lgk);
   const cld=take(i=>['fridge','glass','chest','cold'].includes(mod3(i))&&zone(i)==='stock'),room=cld.filter(i=>mod3(i)==='cold'),cab=cld.filter(i=>!room.includes(i)),ws=byK('plonge').concat(byK('lave-vaisselle'),S.con==='cafe'?[]:byK('lave-verres'));
   const shop=S.con==='boul'||S.con==='pat',mix=take(i=>['batteur-melangeur','petrin','laminoir','scie-a-os'].includes(i.k)),PO=['meuble-a-pizza','saladette','tour-a-patisserie','table-refrigeree','table-de-travail-inox','passe-chaud'],prep=take(i=>PO.includes(i.k)).sort((a,b)=>PO.indexOf(a.k)-PO.indexOf(b.k));
   // a large bakery works around its tables: they stand in the middle, the rest along the walls
   const midT=[];if(lo.isl)for(const k of['table-de-travail-inox','tour-a-patisserie','table-refrigeree','meuble-a-pizza']){const i=prep.find(i=>i.k===k);if(i&&midT.length<(tot>=30?2:1))midT.push(prep.splice(prep.indexOf(i),1)[0])}
   const part=w=>F.k&&S.zn.w&&w.i===K.pw,A={
    room:()=>lay(room,{room:mid0,g,cost:(Q,w)=>J(1,w)+dx(Q,hotL())*-.2-Math.min(300,D(cen(Q),en))*.2}),
    hot:()=>lay(hot,{room:mid0,g,cost:(Q,w)=>J(2,w)+(lo.ln&&K.pw>=0&&Math.abs(mod(w.a-walls()[K.pw].a,360)-180)>8?500:0)+(gw&&w.i!==gw.i?400:0)+(part(w)?60:0)-Math.min(350,D(cen(Q),en))*.35+(near2(Q,cold(),12)?150:0)+(near2(Q,wsL(),12)?70:0)}),
    wash:()=>{const wt=[...upts('ev'),...upts('ea')].map(pt);lay(ws,{room:mid0,g,cost:(Q,w)=>J(3,w)+(wt.length?Math.min(...wt.map(z=>D(z,cen(Q))))*2:0)+(rvp?D(cen(Q),rvp)*2:0)+D(cen(Q),en)*.1+(near2(Q,hotL(),12)?80:0)})},
    cold:()=>lay(cab,{room:mid0,g,cost:(Q,w)=>J(4,w)+(near2(Q,hotL(),15)?170:0)+D(cen(Q),en)*.12+dx(Q,out.filter(i=>PO.includes(i.k)))*.3}),
    prep:()=>{const L=prep.filter(i=>!i.done);if(!L.length)return;const c=(Q,w)=>J(5,w)+(lo.ln&&part(w)?-420:0)+dx(Q,hotL())*.45+dx(Q,cold())*.25-(part(w)&&!shop?50:0);if(L.length>2){lay(L.slice(0,2),{room:mid0,g,cost:c});lay(L.slice(2),{room:mid0,g,cost:c})}else lay(L,{room:mid0,g,cost:c})},
    bar:()=>{const L=take(i=>zone(i)==='bar'&&!posable(i)||i.k==='lave-verres'&&S.con==='cafe').sort((a,b)=>P(b).w-P(a).w);lay(L,{room:mid0,g,cost:(Q,w)=>J(7,w)+D(cen(Q),en)*.3-(part(w)?60:0)});for(const i of take(i=>zone(i)==='bar'&&posable(i)))for(const j of L)if(!i.done&&support(j)&&onto(i,[j,...out.filter(z=>under(z,out)===j)])&&!bad(i,out))put(i)},
    mix:()=>{const c=(Q,w)=>J(6,w)*.5+dx(Q,out.filter(i=>PO.includes(i.k)),dx(Q,hotL()))*.6+(near2(Q,hotL(),10)?40:0);lay(mix,{room:mid0,g,cost:c})}};
   for(const s of[['room','hot','wash','cold','prep','mix'],['room','hot','prep','wash','cold','mix'],['room','cold','hot','wash','prep','mix'],['room','wash','hot','cold','mix','prep'],['room','hot','cold','prep','mix','wash'],['room','hot','mix','prep','cold','wash']][q%6]){if(s==='wash'&&S.con==='cafe')A.bar();A[s]()}A.bar();
   for(const i of midT){if(island(i,out)&&!out.some(j=>!air(j)&&!j.isl&&hit(ahead(j,80),rect(i))))put(i);else{delete i.isl;lay([i],{room:mid0,g,cost:Q=>dx(Q,hotL())})}}
   for(const i of top){i.q=0;for(const j of out.filter(j=>support(j)&&!['table-refrigeree','tour-a-patisserie'].includes(j.k)))if(!i.done&&onto(i,[j,...out.filter(z=>under(z,out)===j)])&&!bad(i,out))put(i)}
   lay(byK('lave-mains'),{room:mid0,g:[75,60],cost:(Q,w)=>D(cen(Q),en)+(near2(Q,hotL(),8)?60:0)});
   lay(byK('rayonnage-de-stockage'),{room:mid0,g:[75,60],cost:Q=>dx(Q,cold())*.4+(near2(Q,hotL(),10)?90:0)});
   // the work table against the partition becomes the pass: plates go straight to the dining room
   if(F.k&&S.zn.w&&!shop&&S.con!=='bouch'&&!serve.length&&!S.ob.some(o=>o.au))for(const i of out)if(['passe-chaud','table-de-travail-inox','table-refrigeree'].includes(i.k)&&i.wl===K.pw&&!S.ob.some(o=>o.au)){const z=inner().find(w=>w.h==='z'),w=Math.min(120,P(i).w-10);if(!z||w<60)continue;const t=(i.x-z.p[0])*z.u[0]+(i.y-z.p[1])*z.u[1],x=z.p[0]+z.u[0]*t,y=z.p[1]+z.u[1]*t,o={id:S.id++,t:'pp',w,d:TH,a:hside(z,x,y),q:0,x,y,h:'z',au:1};if(!obad(o))S.ob=[...S.ob,o]}}
  function grand(){
  const wash=take(i=>i.k==='plonge').slice(0,1).concat(byK('lave-vaisselle')),tabs=byK('table-de-travail-inox').sort((a,b)=>B(a).w-B(b).w),exit=tabs.length>1&&wash.length?tabs.shift():null;
  const dirty=rvp||S.ob.filter(q=>q.t==='do'&&!obad(q)).map(q=>loc(q,0,40)).find(q=>wid&&G.at(q[0],q[1])===wid)||en;
  const doWash=room=>{const wt=[...upts('ev'),...upts('ea')].map(pt),c=Q=>{const m=cen(Q);return(wt.length?Math.min(...wt.map(q=>D(q,m)))*2:0)+(rvp?Math.min(...Q.map(i=>D(pt(i),rvp)))*2+D(m,rvp)*.6:D(m,dirty)*(room?.25:.45)*(lo.ws?-1:1))-(room?0:Math.min(300,ck().length?Dm({x:m[0],y:m[1]},ck()):300)*.5)};
   lay(wash,{room:room||mid0,cost:c});const lv=out.find(i=>i.k==='lave-vaisselle')||out.find(i=>i.k==='plonge');if(exit&&lv)lay([exit],{room:room||mid0,ign:room?[lv]:[],g:room?[75,60]:[90,75],cost:Q=>D(pt(Q[0]),pt(lv))})};
  if(wr)doWash(wid);else if(rvp)doWash(0);
  const ps=byK('passe-chaud'),kc=()=>ck().length?cen(ck()):mid(R());
  const pass=()=>{lay(ps,{room:mid0,cost:(Q,w)=>(serve.length?Math.min(...serve.map(q=>D(cen(Q),q)))*3:D(cen(Q),en)-(F.k&&S.zn.w&&w.i===K.pw?140:0))+D(cen(Q),kc())*.35});
  // the partition between kitchen and dining room opens behind the hot pass
  if(F.k&&S.zn.w&&!serve.length)for(const i of ps)if(i.done&&i.wl===K.pw&&!S.ob.some(o=>o.au)){const w=Math.min(150,P(i).w-10),z=inner().find(w=>w.h==='z');if(!z||w<60)continue;const t=(i.x-z.p[0])*z.u[0]+(i.y-z.p[1])*z.u[1],x=z.p[0]+z.u[0]*t,y=z.p[1]+z.u[1]*t,o={id:S.id++,t:'pp',w,d:TH,a:hside(z,x,y),q:0,x,y,h:'z',au:1};if(!obad(o))S.ob=[...S.ob,o]}};
  if(serve.length)pass();
  // ---- cooking: an island back to back under one hood when there is room to walk around it, else one line on a wall
  const M=take(i=>CKM.includes(i.k)),top=take(i=>CKT.includes(i.k)),carry1=top.length&&tabs.length&&!M.some(i=>P(i).d>75)?tabs.pop():null;if(carry1){carry1.o=0;carry1.nf=1}
  const row=[...M,...(carry1?[carry1]:[])].sort((a,b)=>(CKM.indexOf(a.k)+1||3.5)-(CKM.indexOf(b.k)+1||3.5)),wd=L=>L.reduce((a,i)=>a+P(i).w,0);let isl=false;
  if(lo.isl&&row.length>=3){let best=null;for(let m=1;m<1<<(row.length-1);m++){const A=row.filter((_,i)=>m>>i&1),C=row.filter((_,i)=>!(m>>i&1)),s=Math.abs(wd(A)-wd(C))+(new Set(A.map(i=>i.k)).size<A.length?12:0)+(new Set(C.map(i=>i.k)).size<C.length?12:0)+(A.some(i=>i.k==='friteuse')&&C.some(i=>i.k==='friteuse')?0:0);if(!best||s<best.s)best={s,A,C}}
   const{A,C}=best,Lg=Math.max(wd(A),wd(C)),da=Math.max(...A.map(i=>P(i).d)),dc=Math.max(...C.map(i=>P(i).d)),Dp=da+dc,an=[...new Set(WL.filter(w=>w.L>=180).sort((a,b)=>b.L-a.L).map(w=>Math.round(mod(w.a,180))))].slice(0,4).flatMap(a=>[a,mod(a+90,180)]).filter((a,i,l)=>l.findIndex(q=>Math.abs(mod(q-a+90,180)-90)<4)===i);
   const cK=mid(R()),big=Math.abs(signed(R()))>=4e5,X=R().map(q=>q[0]),Y=R().map(q=>q[1]),C0=[],solid=[...F.full,...out.filter(i=>!air(i)).map(i=>rect(i))];
   for(const a of an){const t=a*Math.PI/180,u=[Math.cos(t),Math.sin(t)],v=[-u[1],u[0]];for(let y=Math.min(...Y)+100;y<Math.max(...Y)-90;y+=15)for(let x=Math.min(...X)+100;x<Math.max(...X)-90;x+=15){if(G.at(x,y)!==mid0)continue;const r=rc(x,y,a,Lg+190,Dp+190);if(!inside(rc(x,y,a,Lg+186,Dp+186))||solid.some(q=>hit(r,q))||F.doors.some(q=>hit(rc(x,y,a,Lg+70,Dp+70),q)))continue;
     // around it: either a plain aisle, or an aisle and a line of furniture. Anything between is lost floor
     let c=0;for(const[e,h,l]of[[u,Lg/2,Dp],[[-u[0],-u[1]],Lg/2,Dp],[v,Dp/2,Lg],[[-v[0],-v[1]],Dp/2,Lg]])for(const k of[-.35,0,.35]){const s=e===u||e[0]===-u[0]&&e[1]===-u[1]?v:u;let q=h+90;for(;q<h+400;q+=10){const z=[x+e[0]*q+s[0]*l*k,y+e[1]*q+s[1]*l*k];if(!pip(z,R())||F.full.some(g=>pip(z,g)))break}q-=h;c+=q<135?14:q<160?34:q<=235?0:(q-235)*(big?.03:.22)}if(big)c+=D([x,y],cK)*.3;
     c+=Math.max(0,230-D([x,y],en))*.5+(a===an[0]?0:8);C0.push({c,x,y,a})}}
   C0.sort((p,q)=>p.c-q.c);const pickd=[];for(const q of C0){if(pickd.every(p=>D([p.x,p.y],[q.x,q.y])>80||Math.abs(p.a-q.a)>5))pickd.push(q);if(pickd.length>(lo.ip||0))break}const p=pickd[lo.ip||0];
   if(p){isl=true;const t=p.a*Math.PI/180;const set=(i,x,y,a)=>{i.x=p.x+x*Math.cos(t)-y*Math.sin(t);i.y=p.y+x*Math.sin(t)+y*Math.cos(t);i.a=mod(p.a+a,360);i.q=0;i.wl=-1;i.isl=1;put(i)};const of=(da-dc)/2;
    let x=-wd(A)/2;for(const i of A){set(i,x+P(i).w/2,of*-1+P(i).d/2+.5-0,0);x+=P(i).w}x=-wd(C)/2;for(const i of C){set(i,x+P(i).w/2,of*-1-P(i).d/2-.5,180);x+=P(i).w}
    const H=mine.find(i=>i.k==='hotte-murale'&&!i.done);if(H&&N['hotte-centrale']){H.k='hotte-centrale';const op=N['hotte-centrale'][2].map((q,n)=>[q,n]).sort((a,b)=>a[0].w-b[0].w),ft=op.find(([q])=>q.w>=Lg+20&&q.d>=Dp+10)||op.find(([q])=>q.w>=Lg-5&&q.d>=Dp-12)||op.at(-1);H.o=ft[1];H.x=p.x;H.y=p.y;H.a=p.a;H.q=0;H.wl=-1;H.isl=1;H.done=1;if(!bad(H,out))out.push(H);else H.lost=1}}}
  if(!isl){row.forEach(i=>delete i.nf);const lg=WL.filter(w=>w.i<100&&w.i!==K.pw).sort((a,b)=>b.L-a.L),gw=gasW(lg);lay(row,{room:mid0,cost:(Q,w)=>{const m=cen(Q);return(gw&&w!==gw&&w.i!==gw.i?400:0)+(lo.c!==undefined&&lg[lo.c%Math.max(1,lg.length)]!==w?160:0)-Math.min(400,D(m,en))*.25-(out.length?Math.min(250,Dm({x:m[0],y:m[1]},out))*.3:0)}})}
  // not on a cold table when a work table or the pass can take it
  const cq=j=>['passe-chaud','table-de-travail-inox'].includes(j.k)?0:1,tops=()=>{for(const i of top)if(!i.done){i.q=0;for(const j of[...out.filter(j=>j===carry1),...out.filter(j=>support(j)&&j!==carry1&&j!==exit).sort((a,b)=>cq(a)-cq(b))])if(!i.done&&onto(i,[j,...out.filter(q=>under(q,out)===j)])&&!bad(i,out))put(i)}};if(carry1)tops();
  // ---- the serving pass: on the way to the dining room, within reach of the cooking
  if(!serve.length)pass();
  tops();if(!wr&&!rvp)doWash(0);
  // ovens: together, close to the cooking and the pass, each under its hood
  const ov=take(i=>OVN.includes(i.k));lay(ov,{room:mid0,cost:Q=>D(cen(Q),kc())*.6+D(cen(Q),en)*.12+(cold().length?Math.max(0,120-Dm({x:cen(Q)[0],y:cen(Q)[1]},cold()))*.8:0)});
  // cold cabinets: side by side, away from the heat and the serving door
  lay(take(i=>['fridge','glass','chest','cold'].includes(mod3(i))&&zone(i)!=='salle'),{room:mid0,cost:(Q,w)=>{const m=cen(Q),q={x:m[0],y:m[1]};return Math.max(0,220-Dm(q,ck()))*1.1+Math.max(0,Math.sqrt(tot)*70-D(m,en))*.6+D(m,kc())*.12*(lo.fl?-.3:1)}});
  // mixers and other machines that stand on the floor
  for(const i of take(i=>zone(i)==='prep'&&!air(i)&&!posable(i)&&!support(i)&&!['saladette','meuble-a-pizza'].includes(i.k)))lay([i],{room:mid0,cost:Q=>{const l=[...ck(),...cold()];return(l.length?Dm(Q[0],l):0)+Math.max(0,200-D(pt(Q[0]),en))}});
  // the cold line and the work table face the cooking
  const ln=take(i=>['table-refrigeree','saladette','meuble-a-pizza','tour-a-patisserie'].includes(i.k)),fc=(Q,s=1)=>{const m=cen(Q),q={x:m[0],y:m[1]};return Dm(q,ck())*.7*s+(cold().length?Dm(q,cold())*.35:0)};
  const l1=ln.slice(0,2),l2=ln.slice(2);if(tabs.length)l1.push(tabs.shift());lay(l1,{room:mid0,cost:Q=>fc(Q)});lay(l2,{room:mid0,cost:Q=>fc(Q)});
  const s2=byK('plonge');lay([...s2,...tabs.splice(0)],{room:mid0,cost:Q=>fc(Q,.6)});
  lay(byK('lave-mains'),{room:mid0,g:[75,60],cost:Q=>D(cen(Q),en)});
  const sh=byK('rayonnage-de-stockage');sh.forEach((i,n)=>lay([i],{room:n===sh.length-1&&wr&&n?wid:mid0,g:[75,60],cost:Q=>cold().length?Dm(Q[0],cold())*.5+Math.max(0,200-D(pt(Q[0]),kc())):0}));
  }
  lo.pe?petit():grand();
  // everything else, next to what it works with
  for(const i of take(i=>!air(i)&&!posable(i)))lay([i],{room:mid0,g:[75,60],cost:Q=>{const z=out.filter(j=>zone(j)===zone(i)&&!air(j));return(z.length?Dm(i,z):0)+D(pt(i),en)*.1}});
  for(const i of take(i=>!air(i)&&!(i.ex&&CKT.includes(i.k)))){if(place(i,out))put(i);else{const o0=i.o;while(i.o>0&&!i.done){i.o--;if(place(i,out))put(i)}if(!i.done)i.o=o0}}
  for(const i of take(i=>air(i))){if(airOv(i,out)||place(i,out))put(i)}
  if(lo.pe&&N['hotte-murale']&&!S.no.includes('hotte-murale'))for(let n=0;n<2&&nohood(out).length;n++){const h=mk('hotte-murale',1);if(airOv(h,out))put(h);else break}
  for(const i of mine)if((!i.done||i.lost)&&!i.ex&&need.has(i.k==='hotte-centrale'?'hotte-murale':i.k)&&!out.some(j=>j.k===i.k||i.k==='hotte-murale'&&j.k==='hotte-centrale'))miss.push(B(i).n)});
 for(const i of out){delete i.done;delete i.ex;delete i.nf;delete i.lost}
 return{out,miss,other}}
// a wall hood that fits the pieces left on the wall, whatever the island took
function airOv(h,all){if(h.k==='etagere-murale'){const W=[...walls(),...hatch(faces())],o=N[h.k][2],use=j=>['table-de-travail-inox','plonge','saladette','table-refrigeree'].indexOf(j.k);for(const j of all.filter(j=>use(j)>=0&&!air(j)).sort((a,b)=>use(a)-use(b)||P(b).w-P(a).w)){const w=W.find(w=>span(j,w));if(!w)continue;const s=span(j,w);for(const n of[...o.keys()].reverse()){if(o[n].w>s[1]-s[0]+4)continue;h.o=n;const t=Math.max(0,Math.min(w.L-P(h).w,(s[0]+s[1]-P(h).w)/2));if(w.g?.some(g=>g[0]<t+P(h).w-1&&g[1]>t+1))continue;onWall(h,w,t);if(!bad(h,all))return 1}}return 0}
 if(h.k!=='hotte-murale')return 0;const T=all.filter(j=>zone(j)==='cook'&&!air(j)&&!posable(j)||OVN.includes(j.k)).filter(j=>!all.some(q=>air(q)&&q.k.startsWith('hotte')&&hit(rect(q),rect(j)))),W=[...walls(),...faces()];
 for(const j of T){const w=W.find(w=>span(j,w));if(!w)continue;const s=T.map(k=>span(k,w)).filter(Boolean),a=Math.min(...s.map(q=>q[0])),b=Math.max(...s.map(q=>q[1])),o=N[h.k][2];for(const n of[...o.keys()].filter(n=>o[n].w>=b-a-6).concat([...o.keys()].reverse())){h.o=n;const t=(a+b-P(h).w)/2;for(const d of[0,-10,10,-20,20,-35,35,-50,50]){const v=Math.max(0,Math.min(w.L-P(h).w,t+d));if(v<0)continue;onWall(h,w,v);if(!bad(h,all))return 1}}}
 return 0}
// two pieces of one partition with a hatch between them (75 cm at most) count as one wall
function hatch(L){const o=[];for(const w of L){const p=o.find(q=>Math.abs(mod(q.a-w.a+180,360)-180)<1&&(()=>{const x=w.p[0]-q.p[0],y=w.p[1]-q.p[1],n=Math.abs(x*q.n[0]+y*q.n[1]),t=x*q.u[0]+y*q.u[1];return n<3&&(t>=q.L-1&&t-q.L<=75||t<0&&-t-w.L<=75&&-t-w.L>=-1)})());if(!p){o.push({...w,g:[]});continue}const t=(w.p[0]-p.p[0])*p.u[0]+(w.p[1]-p.p[1])*p.u[1];if(t<0){p.g=[...p.g.map(g=>[g[0]-t,g[1]-t]),[w.L,-t]];p.L-=t;p.p=[p.p[0]+p.u[0]*t,p.p[1]+p.u[1]*t]}else{p.g.push([p.L,t]);p.L=t+w.L}}return o}
