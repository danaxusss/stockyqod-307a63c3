// ==== toilets, small fittings and decoration ================================
// They live with the pillars (S.ob): they hold their place, but are no equipment. o.dv = the client wants a price for it.
// type: [name, width, depth, height, group, hung on the wall]
const FX={tr:['WC',120,160,250,'san'],to:['Cuvette WC',40,68,80,'san'],ur:['Urinoir',40,38,110,'san'],la:['Lavabo',60,45,85,'san'],sm:['Sèche-mains',30,20,30,'san',1],ds:['Distributeur de savon ou de gel',16,12,28,'san',1],pb:['Poubelle',40,40,75,'san'],
 bq:['Banquette',180,55,95,'deco'],bs:['Tabouret de bar',42,42,100,'deco'],pl:['Plante',50,50,120,'deco'],ar:['Arbre en pot',90,90,210,'deco'],jd:['Jardinière',120,35,90,'deco'],cl:['Claustra bois',150,8,180,'deco'],tb:['Tableau',90,5,60,'deco',1],
 cs:['Meuble caisse',100,55,110,'shop'],ct:['Comptoir',150,48,110,'shop'],mp:['Meuble à pain',150,50,200,'shop'],cg:['Chariot à plaques',60,80,180,'shop'],ht:['Table haute',180,45,105,'deco'],hu:['Personne',55,40,175,'deco']};
// arrive in the request as lines to price
const DVT=['sm','ds','pb','bq','bs','cs','ct','mp','cg','ht'];
const FXG={san:'Sanitaires et hygiène',shop:'Caisse et comptoir',deco:'Mobilier et décoration'},FXS={tr:'toilette sanitaire cabine wc',to:'toilette cuvette wc',ur:'urinoir pissotiere',la:'lavabo vasque lave main',sm:'seche main souffleur',ds:'savon gel hydroalcoolique desinfectant distributeur',pb:'poubelle corbeille dechet',bq:'banquette assise canape restaurant mobilier',bs:'tabouret bar haut chaise haute assise mobilier',pl:'plante verte',ar:'arbre palmier olivier plante',jd:'jardiniere bac fleur plante',cl:'claustra paravent separation',tb:'tableau cadre photo decor',cs:'caisse meuble caisse comptoir encaissement tiroir',ct:'comptoir service client bar commande',mp:'pain meuble pain etagere baguette presentoir rayon',cg:'chariot plaques echelle patisserie grille',ht:'table haute mange debout tabouret comptoir mobilier',hu:'personne humain homme femme client cuisinier silhouette echelle taille'};
for(const k in FX){OT[k]=FX[k].slice(0,3);OA[k]=k==='tr'?'les WC':'« '+FX[k][0].toLowerCase()+' »'}
const fxg=o=>o.t==='bq'||o.t==='bs'?o.g||S.rg:'';
const fxt=o=>!!FX[o.t],mur=o=>!!FX[o.t]?.[5],fxh=o=>FX[o.t][3];
const fxs=()=>S.ob.filter(fxt);
// a fitting may stand inside a toilet room
const inTr=(a,b)=>{const t=a.t==='tr'?a:b.t==='tr'?b:null,f=t===a?b:a;return!!t&&f.t!=='tr'&&(f.t==='wa'||fxt(f))};
// floor taken by the toilet rooms of a zone, in cm²
const wcA=c=>S.ob.reduce((a,o)=>a+(o.t==='tr'&&pip([o.x,o.y],c.poly)?o.w*o.d:0),0);
// hung on the nearest wall, inner walls and partition included
function msnap(o){const F=FC();let b=null;for(const w of[...walls(S.poly),...faces(),...(F.p&&S.zn.w?inner().filter(w=>w.h==='z').flatMap(w=>[{...w,p:[w.p[0]+w.n[0]*4,w.p[1]+w.n[1]*4]},{p:[w.p[0]+w.u[0]*w.L-w.n[0]*4,w.p[1]+w.u[1]*w.L-w.n[1]*4],u:w.u.map(v=>-v),n:w.n.map(v=>-v),L:w.L,a:w.a+180}]):[])]){if(w.L<o.w)continue;const x=o.x-w.p[0],y=o.y-w.p[1],t=cl(x*w.u[0]+y*w.u[1],o.w/2,w.L-o.w/2),n=x*w.n[0]+y*w.n[1];if(n<-40)continue;const g=Math.hypot(x*w.u[0]+y*w.u[1]-t,n-o.d/2);if(!b||g<b.g)b={g,w,t}}
 if(!b)return o;const w=b.w,t=Math.round(b.t);return{...o,q:0,a:w.a,x:w.p[0]+w.u[0]*t+w.n[0]*o.d/2,y:w.p[1]+w.u[1]*t+w.n[1]*o.d/2}}
// a first place: along a wall, away from the equipment and from its front
function fxadd(t,v={}){const[,w0,d0]=FX[t],o={id:S.id++,t,w:v.w||w0,d:v.d||d0,a:0,q:0,x:S.W/2,y:S.D/2,...(DVT.includes(t)?{dv:1}:{})},{w,d}=o,e=doorAt(),F=FC(),kp=has('k')&&has('s')?F.k?.poly:null,I=S.items.filter(i=>!air(i)&&!under(i)),IR=I.map(i=>rect(i,isT(i)?20:4,isT(i)?20:4)),IA=I.filter(i=>!isT(i)).map(i=>ahead(i,60)),trs=t==='tr'?S.ob.filter(q=>q.t==='tr'):[],wet=S.ob.filter(q=>['tr','la'].includes(q.t)),near=['sm','ds','pb'].includes(t)&&wet.length;let b=null;if(t==='hu'){const c=mid(kp||F.s?.poly||S.poly),[x,y]=stand(...c);o.x=Math.round(x);o.y=Math.round(y);S.ob=[...S.ob,o];return o}
 for(const W of[...walls(S.poly),...(t==='cl'?[]:faces())])for(let p=0;p<=W.L-w+.5;p+=15)for(const z of[p,Math.max(0,W.L-w-p)]){const c={...o,a:W.a,x:W.p[0]+W.u[0]*(z+w/2)+W.n[0]*d/2,y:W.p[1]+W.u[1]*(z+w/2)+W.n[1]*d/2};if(obad(c)||!mur(o)&&obs().some(q=>lands(q).some(l=>hit(orc(c),l)))||!mur(o)&&t!=='tr'&&S.ob.some(q=>q.t==='tr'&&hit(orc(c),orc(q))))continue;const R=[orc(c),...lands(c)];let s=(t==='tr'||t==='to'||t==='ur'?-.35:.15)*Math.hypot(c.x-e.x,c.y-e.y)+(kp&&pip([c.x,c.y],kp)?1500:0)+(z<1||z>W.L-w-1?0:t==='tr'?500:90);
  if(trs.length)s+=Math.min(...trs.map(q=>Math.hypot(q.x-c.x,q.y-c.y)))*3;
  if(near)s=Math.min(...wet.map(q=>Math.hypot(q.x-c.x,q.y-c.y)));for(const r of R){for(const q of IR)if(hit(r,q))s+=mur(o)?300:3000;if(!mur(o))for(const q of IA)if(hit(r,q))s+=900}if(mur(o)&&fxs().some(q=>q.t!=='tr'&&hit(R[0],orc(q,6))))s+=800;if(!b||s<b.s)b={s,c}}
 const n=b?b.c:o;S.ob=[...S.ob,n];return n}
// the layout only starts again when the new object takes the place of a piece of equipment
const settleO=()=>{fixZ();if(!S.tc&&S.items.some(i=>bad(i)))settle();else hfix()};
const putFx=(t,v)=>{act(()=>{const o=fxadd(t,v);sel={t:'o',id:o.id};fixZ();hfix();if(S.items.some(i=>bad(i)))S.tc?mend():settle()});return sel?.id};
const setO=(id,v)=>oset(oget(id),v);

// ---- symbols, seen from above. The front is on the +y side
const leafs=(r,n,k=0)=>Array.from({length:n},(_,i)=>{const a=(i+k)*2*Math.PI/n,c=Math.cos(a),s=Math.sin(a),m=r*.55,q=r*.24;return`M0 0Q${c*m-s*q} ${s*m+c*q} ${c*r} ${s*r}Q${c*m+s*q} ${s*m-c*q} 0 0`}).join('');
const wcS=(x,y,k=1)=>`M${x-19*k} ${y}h${38*k}v${17*k}h${-38*k}zM${x-17*k} ${y+22*k}Q${x-20*k} ${y+66*k} ${x} ${y+66*k}Q${x+20*k} ${y+66*k} ${x+17*k} ${y+22*k}Q${x} ${y+15*k} ${x-17*k} ${y+22*k}`;
function fxSym(o){const w=o.w,d=o.d,x=-w/2,y=-d/2,box=(r=0)=>`<rect class="fx" x="${x}" y="${y}" width="${w}" height="${d}" rx="${r}"/>`,ln=p=>`<path class="fl" d="${p}"/>`;
 switch(o.t){case'tr':{const T0=8,D=trD(o),k=Math.min(1,(w-24)/42,(d-60)/70),side=w>=125;return`<rect class="fr0" x="${x}" y="${y}" width="${w}" height="${d}"/>`+ln(wcS(side?x+w-T0-26*k:0,y+T0+2,k)+(d>=150||side?`M${x+T0} ${side?y+T0+6:y+d*.5}h${side?40:28}v${side?30:40}h${side?-40:-28}z`:''))+`<path class="wb" fill-rule="evenodd" d="M${x} ${y}h${w}v${d}h${-w}zM${x+T0} ${y+T0}v${d-2*T0}h${w-2*T0}v${-(d-2*T0)}z"/><path class="wl" d="M${x} ${y}h${w}v${d}h${-w}zM${x+T0} ${y+T0}h${w-2*T0}v${d-2*T0}h${-(w-2*T0)}z"/><rect class="gap2" x="${-D/2}" y="${y+d-T0-1}" width="${D}" height="${T0+2}"/><path class="wl" d="M${-D/2} ${y+d-T0}v${T0}M${D/2} ${y+d-T0}v${T0}"/><path class="dr" d="M${-D/2} ${y+d}v${D}"/><path class="dr a" d="M${-D/2} ${y+d+D}A${D} ${D} 0 0 0 ${D/2} ${y+d}"/>`}
 case'to':return`<rect class="ht" x="${x}" y="${y}" width="${w}" height="${d}"/><path class="fx" d="${wcS(0,y,Math.min(w/40,d/68))}"/>`;
 case'ur':return`<path class="fx" d="M${x} ${y}h${w}v${d*.4}Q${x+w} ${y+d} 0 ${y+d}Q${x} ${y+d} ${x} ${y+d*.4}z"/>`+ln(`M${x+w*.22} ${y+d*.3}Q0 ${y+d*1.1} ${x+w*.78} ${y+d*.3}z`);
 case'la':return box(5)+ln(`M${x+w*.14} ${y+d*.45}a${w*.36} ${d*.34} 0 1 0 ${w*.72} 0a${w*.36} ${d*.34} 0 1 0 ${-w*.72} 0M0 ${y+2}v${d*.3}`);
 case'sm':return box(4)+ln(`M${x+w*.25} ${y+d*.6}h${w*.5}`);case'ds':return box(4)+ln(`M0 ${y+d*.4}v${d*.6}`);
 case'pb':return box(w*.22)+ln(`M${-w*.28} 0a${w*.28} ${d*.28} 0 1 0 ${w*.56} 0a${w*.28} ${d*.28} 0 1 0 ${-w*.56} 0`);
 case'bq':{const n=Math.max(1,Math.round(w/65));let p=`M${x} ${y+13}h${w}`;for(let k=1;k<n;k++)p+=`M${x+k*w/n} ${y+13}v${d-13}`;return box(4).replace('"fx"','"fx bq"')+ln(p)}
 case'bs':{const r=Math.min(w,d)/2;return`<circle class="fx" r="${r}"/>`+ln(`M${-r*.72} 0a${r*.72} ${r*.72} 0 1 0 ${r*1.44} 0a${r*.72} ${r*.72} 0 1 0 ${-r*1.44} 0M${-r*.8} ${-r*.6}A${r} ${r} 0 0 1 ${r*.8} ${-r*.6}`)}
 case'pl':case'ar':{const r=Math.min(w,d)/2;return`<circle class="gp" r="${r}"/><path class="gl" d="${leafs(r*.96,o.t==='ar'?9:7)}${leafs(r*.62,o.t==='ar'?7:5,.5)}"/>`}
 case'jd':{const n=Math.max(2,Math.round(w/d)),s=w/n,r=Math.min(s,d)*.46;return box(3)+Array.from({length:n},(_,i)=>`<g transform="translate(${x+(i+.5)*s} 0)"><circle class="gp" r="${r}"/><path class="gl" d="${leafs(r,6,i*.3)}"/></g>`).join('')}
 case'hu':return`<ellipse class="fx" rx="${w/2}" ry="${d*.34}"/><circle class="gp" r="${d*.3}"/>`+ln(`M-5 ${d*.3}L0 ${d*.5}L5 ${d*.3}`);
 case'cl':{let p='';for(let v=x+10;v<x+w-4;v+=10)p+=`M${v} ${y}v${d}`;return box()+ln(p)}
 case'cs':return box(3).replace('"fx"','"fx bq"')+ln(`M${x+w*.55} ${y+d*.2}h${w*.32}v${d*.36}h${-w*.32}zM${x+w*.6} ${y+d*.7}h${w*.22}M${x} ${y+d-7}h${w}`);
 case'ct':case'ht':return box(3).replace('"fx"','"fx bq"')+ln(`M${x} ${y+d-7}h${w}`);
 case'mp':{let p=`M${x} ${y+d-9}h${w}`;const n=Math.max(2,Math.round(w/24));for(let k=0;k<n;k++){const c=x+(k+.5)*w/n;p+=`M${c-4} ${y+8}l8 ${d-26}`}return box().replace('"fx"','"fx bq"')+ln(p)}
 case'cg':return box(2)+ln(`M${x+6} ${y+6}h${w-12}v${d-12}h${-(w-12)}zM${x+6} ${y+6}L${x+w-6} ${y+d-6}M${x+w-6} ${y+6}L${x+6} ${y+d-6}`);
 default:return box()+ln(`M${x} 0h${w}`)}}
const trD=o=>Math.min(75,o.w-24);
const fxThumb=t=>{const[,w,d]=FX[t],e=t==='tr'?trD({w}):0,m=Math.max(w,(d+e)*1.6)*.56,n=Math.max((d+e)*.56,w*.34);if(t==='hu')return`<svg class="cad" viewBox="-46 -4 92 98" aria-hidden="true"><path class="fx" d="M0 2a9 9 0 1 1 -.1 0zM-9 23h18q8 0 9 9l2 24h-6l-3 -18v52h-9v-30h-4v30h-9v-52l-3 18h-6l2 -24q1 -9 9 -9z"/></svg>`;return`<svg class="cad" viewBox="${-m} ${-n+e/2} ${2*m} ${2*n}" aria-hidden="true">${fxSym({t,w,d})}</svg>`};
const fxCard=t=>`<button type="button" data-fx="${t}">${fxThumb(t)}<b>${FX[t][0]}</b><i>${FX[t][1]} × ${FX[t][2]} cm</i></button>`;
// names and quantities, for the lists that go with the plan
function fxList(){const M=new Map();for(const o of fxs()){if(o.t==='hu')continue;const k=o.t+(o.dv?1:0)+fxg(o);M.has(k)?M.get(k).x++:M.set(k,{o,x:1})}return[...M.values()]}
const fxLeg=()=>{const L=fxList();return L.length?`<h4>Aménagement</h4><ul class="ls lf">${L.map(q=>`<li>${FX[q.o.t][0]}${q.x>1?` <strong>×&nbsp;${q.x}</strong>`:''}${q.o.dv?' <i>(à chiffrer)</i>':''}${RG[fxg(q.o)]?`<br><i>${RG[fxg(q.o)]}</i>`:''}</li>`).join('')}</ul>`:''};

// ---- the same in 3D
const rbox=(w,h,d,r)=>{const s=new T.Shape(),a=w/2-r,b=h/2-r;s.moveTo(-a,-b);s.lineTo(a,-b);s.lineTo(a,b);s.lineTo(-a,b);s.lineTo(-a,-b);const g=new T.ExtrudeGeometry(s,{depth:d-2*r,bevelEnabled:true,bevelThickness:r,bevelSize:r,bevelSegments:4});g.translate(0,0,-(d-2*r)/2);return g};
// foliage: a few hundred leaves around thin stems, drawn once, one unit wide and high
function leafG(v){G.lf=G.lf||{};if(G.lf[v])return G.lf[v];const p=[],c=[],n=[],R=k=>{const s=Math.sin(k*37.7+v*91.3)*9973.1;return s-Math.floor(s)},C=['#3f6a2e','#557f3b','#6d9549','#34592a','#7d9a4d'].map(h=>new T.Color(h).convertSRGBToLinear()),tri=(a,b,e,k,nn)=>{for(const q of[a,b,e]){p.push(q.x,q.y,q.z);n.push(nn.x,nn.y,nn.z);c.push(k.r,k.g,k.b)}};
 for(let i=0;i<520;i++){const a=i*2.39996,y=.08+.92*Math.pow(R(i),.8),w=Math.sin(Math.PI*Math.min(1,.14+y*.8))*(.55+.5*R(i+700)),P0=new T.Vector3(Math.cos(a)*w*.86,y*.93,Math.sin(a)*w*.86),D=new T.Vector3(Math.cos(a)*(.6+R(i+40)),.7*(R(i+90)-.35),Math.sin(a)*(.6+R(i+40))).normalize(),l=.2+.14*R(i+300),S1=new T.Vector3(-Math.sin(a),.5*(R(i+77)-.5),Math.cos(a)).normalize().multiplyScalar(l*.27),T1=P0.clone().addScaledVector(D,l).add(new T.Vector3(0,-.03,0)),m=P0.clone().addScaledVector(D,l*.45),k=C[i%5].clone().multiplyScalar(.55+.6*y*Math.min(1,w+.3)),N=new T.Vector3(Math.cos(a)*w,.7+y*.5,Math.sin(a)*w).normalize();T1.y=Math.min(T1.y,1);tri(P0,m.clone().add(S1),T1,k,N);tri(P0,T1,m.clone().sub(S1),k,N)}
 for(let i=0;i<6;i++){const a=i*1.05,k=new T.Color('#4a3524').convertSRGBToLinear(),A=new T.Vector3(0,0,0),B1=new T.Vector3(Math.cos(a)*.35,.75,Math.sin(a)*.35),s=new T.Vector3(-Math.sin(a)*.03,0,Math.cos(a)*.03),N=new T.Vector3(0,1,0);tri(A.clone().add(s),A.clone().sub(s),B1,k,N)}
 const g=new T.BufferGeometry(),F3=T.Float32BufferAttribute;g.setAttribute('position',new F3(p,3));g.setAttribute('normal',new F3(n,3));g.setAttribute('color',new F3(c,3));g.dispose=()=>{};return G.lf[v]=g}
function fx3(o,q){const w=o.w/100,d=o.d/100,h=fxh(o)/100,x=-w/2,z=-d/2,W='#f7f7f5',wh=mt(W,.25,.05),st=mt('#c3c8cc',.32,.75),dk=mt('#30353a',.6,.1),LK=ambi(),wood=mt(LK.k,.5,0),wt=mt(LK.t,.5,0),top=mt(LK.kt,.28,0),mtl=mt(...LK.met),led=M.led||(M.led=new T.MeshBasicMaterial({color:new T.Color(3,1.75,.75)})),add=(g,m,px,py,pz,sx=1,sy=1,sz=1,ry=0,rx=0,rz=0)=>{const e=new T.Mesh(g,m);e.position.set(px,py,pz);e.scale.set(sx,sy,sz);e.rotation.set(rx,ry,rz);e.castShadow=e.receiveShadow=true;q.add(e);return e},cyl=(r1,r2,H,m,px,py,pz,n=20)=>add(new T.CylinderGeometry(r1,r2,H,n),m,px,py+H/2,pz),R=n=>{const v=Math.sin((o.id||1)*91.7+n*47.3)*9973;return v-Math.floor(v)},gr=['#4f7d3a','#5f8f45','#3f6b33'].map(c=>mt(c,.85,0));
 const cer=M.cer||(M.cer=new T.MeshStandardMaterial({color:'#efefec',roughness:.07,metalness:0,envMapIntensity:1.3,side:2})),lat=(P,px,py,pz,sx=1,sz=1,m=cer)=>add(new T.LatheGeometry(P.map(p=>new T.Vector2(...p)),36),m,px,py,pz,sx,1,sz),
 // a toilet: tank with its button, hollow bowl, seat and lid
 bowl=(px,pz,k=1)=>{const y=.4*k,cz=pz+.44*k;add(rbox(.38*k,.36*k,.15*k,.03),cer,px,.6*k,pz+.08*k);add(rbox(.4*k,.03,.17*k,.012),cer,px,.795*k,pz+.08*k);add(new T.CylinderGeometry(.022,.022,.012,20),st,px,.815*k,pz+.08*k);
  lat([[.1*k,0],[.105*k,.02],[.09*k,.1*k],[.1*k,.2*k],[.165*k,.33*k],[.182*k,y],[.14*k,y],[.12*k,.3*k],[.05*k,.22*k],[0,.21*k]],px,0,cz,1,1.32);bx(q,cer,.2*k,.36*k,.2*k,px-.1*k,0,pz+.12*k);add(new T.TorusGeometry(.155*k,.022,10,36),cer,px,y+.012,cz,1,1.32,.6,0,Math.PI/2);add(new T.CylinderGeometry(.185*k,.185*k,.018,32),cer,px,y+.24*k,pz+.185*k,1,1,1.25,0,Math.PI/2-.12)},
 // a basin on a small cabinet, with its mirror and lamp
 basin=(px,pz,W1,D1)=>{bx(q,mt('#4a3020',.5,0),W1*.94,.42,D1*.9,px-W1*.47,.38,pz);bx(q,mt('#c8a05a',.3,.8),W1*.5,.012,.014,px-W1*.25,.68,pz+D1*.91);add(rbox(W1,.05,D1,.015),mt('#ece9e2',.2,0),px,.825,pz+D1/2);lat([[.05,0],[.14,.03],[.185,.09],[.19,.1],[.175,.1],[.13,.045],[0,.025]],px,.85,pz+D1*.54,Math.min(1,W1*2.1),Math.min(1,D1*2.1));const tp=mt('#c8a05a',.25,.85);cyl(.011,.011,.2,tp,px,.85,pz+.05,12);bx(q,tp,.018,.018,.13,px-.009,1.04,pz+.045);{const W2=Math.min(.6,W1),y=1.15;bx(q,tp,W2,.72,.015,px-W2/2,y,pz+.002);bx(q,M.mir||(M.mir=new T.MeshStandardMaterial({color:'#dfe6ea',roughness:.02,metalness:1,envMapIntensity:1.5})),W2-.03,.69,.004,px-W2/2+.015,y+.015,pz+.0165);bx(q,M.dow2||(M.dow2=new T.MeshBasicMaterial({color:new T.Color(3,2.2,1.2)})),W2*.7,.025,.03,px-W2*.35,y+.78,pz+.03).castShadow=false}};
 const plant=(px,py,pz,r,H,n)=>{const e=add(leafG(o.id%3),M.leaf||(M.leaf=new T.MeshStandardMaterial({vertexColors:true,side:2,roughness:.7,envMapIntensity:.5})),px,py,pz,r*.62,H,r*.62,R(px*10|0)*6)};
 switch(o.t){
 case'hu':plOne(o,q);break;
 case'tr':{const wm=mt('#f1f0ec',.92,0),cap=mt('#2b2f35',.7,0),D=trD(o)/100,t=.08,wall=(L,px,pz,a)=>{const g=new T.Group();hcut(g,wm,cap,0,L,t,[]);g.position.set(px,0,pz);g.rotation.y=a;q.add(g)};wall(w,x,z+t/2,0);wall(d-2*t,x+t/2,z+d-t,Math.PI/2);wall(d-2*t,x+w-t/2,z+d-t,Math.PI/2);const s=(w-D)/2;wall(s,x,z+d-t/2,0);wall(s,x+s+D,z+d-t/2,0);
  const g=new T.Group(),f=new T.Group();q.add(g,f);f.visible=false;R3.inn.push({low:g,full:f});bx(f,wm,D,.4,t,-D/2,2.1,z+d-t);bx(g,wood,D-.03,1.2,.04,-D/2+.015,.01,z+d-t/2);bx(f,wood,D-.03,2.07,.04,-D/2+.015,.01,z+d-t/2);
  bx(q,mt('#cdbd9d',.35,0),w-2*t,.006,d-2*t,x+t,.004,z+t);const side=o.w>=125,k=Math.min(1,(o.w-24)/42,(o.d-60)/70);bowl(side?x+w-t-.26*k:0,z+t+.02,k);if(o.d>=150||side){const bw=side?.42:.36,bd=.3;if(side)basin(x+t+bw/2+.04,z+t+.01,bw,bd);else{const g0=q;q=new T.Group();basin(0,0,bw,bd);q.position.set(x+t+.01,0,z+d*.62);q.rotation.y=Math.PI/2;g0.add(q);q=g0}}R3.lamps.push([o.x/100,o.y/100,0]);break}
 case'to':bowl(0,z,w/.4);break;
 case'ur':add(rbox(w*.86,.66,.1,.03),cer,0,.88,z+.05);lat([[.02,0],[.09,.03],[.16,.14],[.18,.3],[.165,.31],[.14,.16],[0,.07]],0,.52,z+d*.45,w*2.6,d*2.2);cyl(.012,.012,.1,st,0,1.2,z+.07,10);break;
 case'la':basin(0,z,w,d);break;
 case'sm':bx(q,st,w,.3,d*.8,x,1.1,z);bx(q,dk,w*.5,.02,d*.35,-w*.25,1.085,z+d*.3);break;
 case'ds':bx(q,wh,w,.26,d*.85,x,1.1,z);bx(q,st,w*.6,.05,d*.5,-w*.3,1.06,z+d*.45);break;
 case'pb':cyl(w*.46,w*.38,.62,st,0,0,0,24);cyl(w*.48,w*.48,.05,dk,0,.62,0,24);add(new T.SphereGeometry(w*.44,20,8,0,Math.PI*2,0,Math.PI/2),st,0,.67,0,1,.3,1);break;
 case'bq':{const g=fxg(o),wood=g==='l'?mtl:g==='e'?mt('#8b9298',.7,0):mt(shf(LK.t,.8),.6,0),sk=mt(shf(LK.b,.88),.55,0),s2=mt(LK.b,.5,0),n=Math.max(1,Math.round(w/(fxg(o)!=='e'?.2:.65))),W1=w/n;bx(q,dk,w-.06,.1,d-.12,x+.03,0,z+.02);bx(q,wood,w,.2,d-.05,x,.1,z);bx(q,wood,w,.62,.05,x,.3,z);for(let k=0;k<n;k++){const X=x+k*W1;add(rbox(W1-.008,.15,d-.12,.03),sk,X+W1/2,.375,z+.06+(d-.12)/2);add(rbox(W1-.008,.46,.1,.035),s2,X+W1/2,.69,z+.105,1,1,1,0,-.09)}bx(q,wood,w,.03,.09,x,.92,z);break}
 case'bs':{const g=fxg(o),r=Math.min(w,d)/2,f=g==='l'?mtl:dk,c=mt(LK.s,.55,0),leg=(a,b,R1)=>{const A=new T.Vector3(...a),V1=new T.Vector3(...b).sub(A),e=new T.Mesh(new T.CylinderGeometry(R1,R1,V1.length(),8),f);e.position.copy(A).addScaledVector(V1,.5);e.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),V1.normalize());e.castShadow=true;q.add(e)};for(const a of[-1,1])for(const b of[-1,1])leg([a*r*.92,0,b*r*.92],[a*r*.6,.74,b*r*.6],.012);{const e=new T.Mesh(new T.TorusGeometry(r*.98,.009,6,24),f);e.rotation.x=Math.PI/2;e.position.y=.28;q.add(e)}add(rbox(w*.88,g==='l'?.08:.035,d*.88,.016),c,0,.755,0);
  {const H1=g==='l'?.24:.2,R=r*.86,q=new T.CylinderGeometry(R+.02,R+.02,H1,28,1,true,Math.PI-1.1,2.2),q2=new T.CylinderGeometry(R-.02,R-.02,H1,28,1,true,Math.PI-1.1,2.2),m2=c.clone();m2.side=2;add(q,m2,0,.79+H1/2,0,1,1,1,0);add(q2,m2,0,.79+H1/2,0,1,1,1,0);const t=new T.TorusGeometry(R,.022,8,28,2.2);t.rotateX(-Math.PI/2);t.rotateY(Math.PI/2-1.1);add(t,c,0,.79+H1,0,1,1,1,0)}break}
 case'pl':{const r=Math.min(w,d)/2;cyl(r*.72,r*.52,.38,mt('#e7e2d8',.8,0),0,0,0,24);cyl(r*.66,r*.66,.01,mt('#4b3a2b',1,0),0,.375,0,20);plant(0,.36,0,r*1.7,h-.4,16);break}
 case'ar':{const r=Math.min(w,d)/2;cyl(r*.62,r*.48,.5,mt('#8d8f8c',.9,0),0,0,0,24);cyl(r*.56,r*.56,.01,mt('#4b3a2b',1,0),0,.495,0,20);cyl(.025,.04,1,mt('#7a5a3c',.9,0),0,.5,0,8);plant(0,.95,0,r*1.75,h-.95,0);break}
 case'jd':{bx(q,wood,w,.45,d,x,0,z);bx(q,mt('#4b3a2b',1,0),w-.05,.01,d-.05,x+.025,.445,z+.025);const n=Math.max(2,Math.round(w/d*1.4));for(let i=0;i<n;i++)plant(x+(i+.5)*w/n,.42,0,Math.min(w/n,d)*.95,h-.4,9);break}
 case'cl':{bx(q,wood,w,.06,d,x,0,z);bx(q,wood,w,.06,d,x,h-.06,z);for(let v=0;v<w-.03;v+=.1)bx(q,wood,.04,h-.12,d*.6,x+v,.06,-d*.3);bx(q,wood,.04,h,d,x+w-.04,0,z);break}
 case'cs':{bx(q,wood,w,h-.1,d-.06,x,.06,z+.03);bx(q,dk,w-.08,.06,d-.12,x+.04,0,z+.05);bx(q,top,w+.02,.04,d+.02,x-.01,h-.04,z-.01);bx(q,led,w-.06,.012,.012,x+.03,h-.056,z+d-.028).castShadow=false;bx(q,dk,.3,.03,.24,x+w*.55,h,z+d*.3);const s=bx(q,dk,.34,.25,.025,x+w*.53,h+.05,z+d*.42);bx(q,mt('#9fc3d6',.2,.1),.3,.2,.005,x+w*.53+.02,h+.075,z+d*.42-.006);break}
 case'ct':{bx(q,wood,w,h-.1,d-.08,x,.06,z+.02);bx(q,dk,w,.06,d-.14,x,0,z+.05);const n=Math.max(1,Math.round(w/.5));for(let k=1;k<n;k++)bx(q,dk,.008,h-.12,.004,x+k*w/n,.07,z+d-.06);bx(q,top,w,.04,d,x,h-.04,z);bx(q,led,w-.04,.012,.012,x+.02,h-.056,z+d-.05).castShadow=false;break}
 case'mp':{const br=mt('#b06a26',.8,0);bx(q,wood,w,h,.03,x,0,z);bx(q,wood,.03,h,d,x,0,z);bx(q,wood,.03,h,d,x+w-.03,0,z);bx(q,wood,w,.45,d,x,0,z);for(const y of[.8,1.15,1.5,h-.03])bx(q,wood,w,.03,y>h-.1?d:d*.8,x,y,z);for(const y of[.45,.83,1.18,1.53]){const n=Math.max(3,Math.round(w/.13));for(let k=0;k<n;k++){const L=y>1.4?.2:.3;add(new T.SphereGeometry(1,10,6),br,x+.08+k*(w-.16)/(n-1),y+.065,z+d*.5,.05,.05,L/2,(R(k)-.5)*.3)}}break}
 case'cg':{for(const a of[0,1])for(const b of[0,1])bx(q,st,.025,h-.1,.025,x+a*(w-.025),.1,z+b*(d-.025));for(const a of[0,1])for(const b of[0,1])cyl(.045,.045,.05,dk,x+.04+a*(w-.08),.02,z+.04+b*(d-.08),10);for(let y=.22;y<h-.1;y+=.17)bx(q,st,w-.04,.015,d-.02,x+.02,y,z+.01);break}
 case'ht':{bx(q,wt,w,.045,d,x,h-.045,z);const n=Math.max(2,Math.round(w/.9)+1);for(let k=0;k<n;k++)bx(q,dk,.05,h-.045,.05,x+.05+k*(w-.15)/(n-1),0,z+d/2-.025);bx(q,dk,w-.1,.03,.03,x+.05,.25,z+d/2-.015);break}
 case'tb':{bx(q,dk,w,.6,.03,x,1.25,z);bx(q,mt('#e9dcc3',.9,0),w-.06,.54,.032,x+.03,1.28,z);add(new T.CylinderGeometry(.13,.13,.034,24),mt('#c0683c',.9,0),x+w*.35,1.6,z+.017,1,1,1,0,Math.PI/2);bx(q,mt('#51705f',.9,0),w*.5,.16,.034,x+w*.4,1.32,z)}}}

// ==== floors ================================================================
// S.lv: 0 = ground floor, 1 = first floor, -1 = basement. Stairs and lifts serve every floor unless they carry lo and hi.
const lvOf=(f,n)=>f?.lv??n,lname=l=>l===0?'Rez-de-chaussée':l>0?'Étage '+l:l===-1?'Sous-sol':'Sous-sol '+-l;
const nfl=()=>Math.max(S.fl.length,S.cur+1),shs=()=>S.sh.filter(o=>S.cur>=(o.lo??0)&&S.cur<=(o.hi??99));
// u = the flight starts here, t = it arrives here, m = both
const role=o=>{const a=o.lo??0,b=Math.min(o.hi??99,nfl()-1);return a>=b||S.cur<=a?'u':S.cur>=b?'t':'m'};
const riser=()=>[...shs(),...S.ob].find(o=>o.t==='st'||o.t==='li');
// the street door: on the ground floor, or where nothing else leads
const ent=()=>(S.lv??S.cur)===0||!riser();
const DW=()=>S.dw||95;
// where people come from on this floor
const arrive=()=>{if(ent()){const d=doorAt();return[d.x+d.w.n[0]*50,d.y+d.w.n[1]*50]}const l=lands(riser());return mid(l.at(-1))};
const setLv=()=>S.fl.forEach((f,i)=>{f.lv=lvOf(f,i)});
function delFloor(){stash();setLv();const d=S.cur,l=S.fl[d].lv;S.fl.splice(d,1);for(const f of S.fl){const n=l>=0?f.lv>l?f.lv-1:f.lv:f.lv<l?f.lv+1:f.lv;if(n!==f.lv){if(f.name===lname(f.lv))f.name=lname(n);f.lv=n}}
 S.sh=S.sh.map(o=>({...o,...(o.lo!==undefined?{lo:o.lo>d?o.lo-1:o.lo}:{}),...(o.hi!==undefined?{hi:o.hi>=d?o.hi-1:o.hi}:{})})).filter(o=>Math.min(o.hi??99,S.fl.length-1)>(o.lo??0));load(Math.max(0,d-1));each(()=>fixZ());settle()}
// a new floor above, or a basement. The kitchen stays where it is
function growFloor(dn,mz){act(()=>{if(mz)lvPut('m','s',Math.round(area()*.5));else addFloor(dn?'r':undefined,dn);fixZ();gen();stash();mendAll();sel=null})}
// on every floor, what now stands in the way finds another place
function mendAll(){const c=S.cur;stash();S.fl.forEach((_,n)=>{load(n);if(S.items.some(i=>bad(i))){fixZ();if(S.tc)mend();else gen();stash()}});load(c)}
function mend(){let out=0;for(const i of S.items.filter(i=>!under(i)&&bad(i))){const on=S.items.filter(j=>under(j)===i),rest=S.items.filter(j=>j!==i&&!on.includes(j)),c={...i},dx=on.map(j=>({...j}));if(!ezPut(c,rest)||!isT(c)&&!air(c)&&c.o!==i.o){if(isT(i)){S.items=[...rest];out++}continue}const all=[...rest,c];if(ezRide(dx,all))S.items=all}if(out)note(out>1?`${out} tables retirées pour faire de la place.`:'1 table retirée pour faire de la place.')}
// the flight: steps up, or on the floor above the opening where it comes out
function st3(o,q){const w=o.w/100,d=o.d/100,n=Math.max(3,Math.round(w/.28)),r=role(o),m=mt('#c9ad86',.7,0),k0=mt('#efece5',.9,0),rl=mt('#30353a',.5,.4),rail=(x0,y0,x1,y1,z)=>{const L=Math.hypot(x1-x0,y1-y0),e=new T.Mesh(new T.CylinderGeometry(.018,.018,L,10),rl);e.position.set((x0+x1)/2,(y0+y1)/2,z);e.rotation.z=Math.atan2(y1-y0,x1-x0)-Math.PI/2;e.castShadow=true;q.add(e)},post=(x,y,z,H)=>bx(q,rl,.025,H,.025,x-.012,y,z-.012);
 if(r!=='t'){for(let k=0;k<n;k++){const t=2.5*(k+1)/n,x=-w/2+k*w/n;bx(q,k0,w/n,Math.max(.02,t-.04),d-.04,x,0,-d/2+.02);bx(q,m,w/n+.02,.04,d,x-.02,t-.04,-d/2)}for(const z of[-d/2+.04,d/2-.04]){rail(-w/2,.95,w/2,3.3,z);for(let k=0;k<n;k+=3)post(-w/2+(k+.5)*w/n,2.5*(k+1)/n,z,.86)}return}
 const dk=mt('#8d867b',.95,0);for(let k=0;k<n;k++){const t=2.5*(k+1)/n-2.5,x=-w/2+k*w/n;bx(q,m,w/n+.02,.04,d,x-.02,t-.04,-d/2);bx(q,k0,.02,2.5/n,d,x,t-2.5/n,-d/2)}
 bx(q,dk,w,.02,d,-w/2,-2.52,-d/2);bx(q,dk,w,2.5,.02,-w/2,-2.5,-d/2-.01);bx(q,dk,w,2.5,.02,-w/2,-2.5,d/2-.01);bx(q,dk,.02,2.5,d,-w/2-.01,-2.5,-d/2);
 for(const z of[-d/2+.03,d/2-.03]){for(const y of[.5,1])rail(-w/2+.03,y,w/2,y,z);for(let k=0;k<=4;k++)post(-w/2+.03+(w-.05)*k/4,0,z,1)}for(const y of[.5,1]){const e=new T.Mesh(new T.CylinderGeometry(.018,.018,d-.06,10),rl);e.position.set(-w/2+.03,y,0);e.rotation.x=Math.PI/2;q.add(e)}}
// openings of the floor, where the flights come out
const wells=()=>obs().filter(o=>o.t==='st'&&role(o)==='t').map(o=>orc(o,-3));
const stSym=(o,ks)=>{const w=o.w,D=o.d,n=Math.max(3,Math.round(w/28)),r=role(o),c=r==='u'?Math.round(n*.62):n;let a='',b='';for(let q=1;q<n;q++)(q<=c?a+=`M${-w/2+q*w/n} ${-D/2}v${D}`:b+=`M${-w/2+q*w/n} ${-D/2}v${D}`);const X=-w/2+(c+.35)*w/n,cut=r==='u'?`<path class="wl" d="M${X-D*.12} ${D/2}L${X-3} ${D*.08}l-7 ${-D*.04}l16 ${-D*.12}l-7 ${-D*.03}L${X+D*.12} ${-D/2}"/>`:'',e=r==='u'?X-D*.12-6:w/2-10,s=-w/2+10,ah=r==='t'?`M${e} 0H${s+4}m9 -6l-9 6l9 6`:`M${s} 0H${e}m-9 -6l9 6l-9 6`,t=r==='t'?'Descend':r==='m'?'Monte et descend':'Monte',f=Math.min(11*ks,D*.24),lb=e-s>f*(r==='m'?9:5)&&D/ks>34?`<text class="zt" transform="translate(${(s+e)/2} ${-D*.16}) rotate(${mod(o.a+90,360)>=180.5?180:0})" y="${mod(o.a+90,360)>=180.5?f*1.1:0}" text-anchor="middle" font-size="${f}">${t}</text>`:'';return`<path class="ol" d="${a}"/>${b?`<path class="ol" stroke-dasharray="4 4" d="${b}"/>`:''}${cut}<circle class="ol" cx="${r==='t'?e:s}" r="3"/><path class="wl" d="${ah}"/>${lb}`};
