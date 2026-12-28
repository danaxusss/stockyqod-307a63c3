// ---- the planner as an app: install button, offline copy
const PW={ev:null,own:matchMedia('(display-mode: standalone)').matches||navigator.standalone===true,ios:/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1};
const pwOk=()=>!VIEW&&!PW.own&&!!window.CGK.app&&(!!PW.ev||PW.ios);
const pwBtn=()=>`<button type="button" class="btn" data-pw ${pwOk()?'':'hidden'}>${ic('app')}Installer l’application</button>`;
const pwShow=()=>document.querySelectorAll('[data-pw]').forEach(b=>b.hidden=!pwOk());
addEventListener('beforeinstallprompt',e=>{e.preventDefault();PW.ev=e;pwShow()});
addEventListener('appinstalled',()=>{PW.ev=null;PW.own=true;pwShow()});
document.addEventListener('click',async e=>{if(!e.target.closest('[data-pw]'))return;e.preventDefault();e.stopPropagation();if(PW.ev){const v=PW.ev;PW.ev=null;v.prompt();try{await v.userChoice}catch(x){}pwShow();return}
 $('hlp').close();const d=document.createElement('dialog');d.id='pwd';d.setAttribute('aria-labelledby','pwt');d.innerHTML=`<h2 id="pwt">Installer l’application</h2><ol><li><span>Touchez le bouton Partager de votre navigateur.</span>${ic('shr')}</li><li><span>Choisissez « Sur l’écran d’accueil ».</span>${ic('add')}</li><li><span>Touchez « Ajouter ».</span></li></ol><button type="button" class="cta">J’ai compris</button>`;document.body.append(d);d.onclose=()=>d.remove();d.onclick=x=>{if(x.target===d||x.target.closest('.cta'))d.close()};d.showModal()},true);
if(window.CGK.app&&!VIEW){const m=document.createElement('link');m.rel='manifest';m.href=window.CGK.app+'?app=manifest&l='+TR.lg;document.head.append(m);if('serviceWorker'in navigator)addEventListener('load',()=>navigator.serviceWorker.register(window.CGK.app+'?app=sw',{scope:window.CGK.app,updateViaCache:'none'}).catch(()=>{}))}
