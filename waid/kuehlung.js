// SPDX-License-Identifier: GPL-3.0-only
/* Langsam kühlen und aufwärmen. Die Rampe läuft in INDIGO (rampe.js), der Dienst sieht ihr zu, hier stehen Kurve und Knöpfe. */
"use strict";
const KU={s:{takt:20,stabil:120,nachlauf:300,laeuft:false},um:0,kurve:"",zeiger:null};
const rampeAktiv=()=>KU.s.laeuft===true, rampeRest=()=>Math.max(1,Math.ceil((KU.s.dauer-KU.s.t)/60))+" min";
/* Erst fragen, dann zeigen: Der Dienst hört INDIGO dauernd zu und kennt die ganze Kurve, auch von vor dem Öffnen der Seite. */
async function rufKuehlung(d){
  let n;if(PROBE)n=ws.kuehlung(d);
  else{const r=await fetch("/kuehlung");n=await r.json().catch(()=>({}));if(!r.ok)throw Error(n.fehler||"Waid antwortet nicht.")}
  KU.s=n;KU.um=Date.now();plane()}
setInterval(()=>{if(sichtbar()&&offen&&Date.now()-KU.um>=(rampeAktiv()?2900:1e4)){KU.um=Date.now();rufKuehlung().catch(()=>{})}},1000);
/* Warum gerade nicht gekühlt oder aufgewärmt werden kann. */
function kuehlSperre(art){
  const k=eig(KAM,"CCD_COOLER");
  return!offen?"Keine Verbindung zu INDIGO":!gewaehlt(KAM,"FILTER_CCD_LIST")?"Keine Kamera verbunden":!k?"Diese Kamera hat keine Kühlung":!eig(SKR,"AGENT_SCRIPTING_RUN_SCRIPT")?"Der Scripting Agent fehlt":
    sequenz()||nimmtAuf()?"Während einer Aufnahme nicht möglich":art==="kuehlen"&&P().temp==null?"Erst bei der Kamera eine Solltemperatur einstellen":art==="waermen"&&!k.items.ON?"Die Kühlung ist aus":""}
/* Die Rampe läuft in INDIGO. Waid gibt nur den Anstoß und wartet, bis der Dienst sie sieht. */
async function rampe(art,ziel){
  const g=art==="halt"?sequenz()&&"Die Sequenz regelt die Temperatur":kuehlSperre(art);if(g)throw Error(g+".");
  if(PROBE)return rufKuehlung({art,ziel});
  await schreibe("Text",SKR,"AGENT_SCRIPTING_RUN_SCRIPT",{SCRIPT:art==="halt"?RAMPE.halt():RAMPE.skript(art,ziel)});
  for(let i=0;i<16;i++){await new Promise(r=>setTimeout(r,500));await rufKuehlung();if(art==="halt"?!rampeAktiv():rampeAktiv()&&KU.s.eigen&&KU.s.art===art)return}
  throw Error(art==="halt"?"INDIGO hat das Anhalten nicht bestätigt.":"INDIGO hat die Rampe nicht begonnen. "+(log[0]?log[0].t:""))}
const kuehle=()=>rampe("kuehlen",P().temp);
function warmZiel(){const a=aussen(),t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE");return Math.max(isNaN(a)||a<=-40||a>=45?20:Math.round(a),Math.round(t))}
const aussen=()=>zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE");
const waerme=()=>frage("Kamera aufwärmen?","Die Kamera wird langsam wärmer, dann geht die Kühlung aus. Darks bei dieser Temperatur sollten fertig sein.","Aufwärmen",()=>{merk("kuehlung","an");return rampe("waermen",warmZiel())}); // die Tafel bleibt danach stehen und meldet das Ende
const kuehlAlarme=()=>!rampeAktiv()&&KU.s.phase==="fehler"&&KU.s.her<600?[KU.s.text]:[];

/* So wird die Rampe verlaufen, wenn man sie jetzt startet. Rechnet wie kuehlung.py. */
function kuehlPlan(art,beispiel=false){
  const mess=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),ist=beispiel&&isNaN(mess)?20:mess,a=aussen();
  const ziel=beispiel?Math.round(ist)-20:art==="kuehlen"?P().temp:Math.max(Math.round(ist),isNaN(a)?20:Math.round(a));if(isNaN(ist)||ziel==null)return null;
  return kuehlRampe(art,Math.round(ist),ziel)}
function kuehlRampe(art,soll,ziel){
  const s=KU.s,v=[[0,soll]];let t=0;
  while(soll!==ziel){const w=ziel-soll;soll=Math.abs(w)<=1?ziel:soll+Math.sign(w);v.push([t+=s.takt,soll])}
  if(art==="waermen")v.push([t+=s.takt,soll]);else v.push([t+=s.stabil,soll]);
  return{art,phase:"vorschau",ziel,verlauf:[],vorschau:v,t:0,dauer:t+(art==="waermen"?s.nachlauf:0)}}
/* Nichts zu kühlen: Die Kurve bleibt blass stehen, darunter steht der Grund. */
function ohneKuehlung(){
  const da=!!eig(KAM,"CCD_COOLER"),fertig=da&&P().temp!=null;
  return{...kuehlPlan("kuehlen",!fertig),phase:"ohne",text:fertig?"":"Beispiel",grund:!gewaehlt(KAM,"FILTER_CCD_LIST")?"Keine Kühlung, es ist keine Kamera gewählt.":!da?"Keine Kühlung, diese Kamera hat keine.":fertig?`Nichts zu tun, die Kühlung hält ${gradC(P().temp,1)}.`:"Keine Kühlung, bei der Kamera ist keine Solltemperatur eingestellt."}}
/* Im Schritt Aufnahme ohne laufende Kühlung: ein blasses Beispiel für das Aufwärmen. */
function ohneWaerme(){
  const mess=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),ziel=isNaN(mess)?20:Math.round(mess),von=P().temp;
  return{...kuehlRampe("waermen",von!=null&&von<ziel?Math.round(von):ziel-20,ziel),phase:"ohne",text:"Beispiel",grund:"Nichts aufzuwärmen, die Kühlung ist aus."}}
/* Während der Aufnahme: was der Dienst in den letzten 2 h gemessen hat. Rechts ist jetzt. */
function kuehlMessung(){
  const alt=(Date.now()-KU.um)/1e3,l=(KU.s.messung||[]).map(p=>[p[0]+alt,p[1],p[2],p[3]]),an=wert(KAM,"CCD_COOLER","ON")===true,t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),soll=an&&l.length?l.at(-1)[1]:null;
  if(!isNaN(t))l.push([0,soll,t,kuehlLeistung()]);
  const T=Math.max(60,l.length?l[0][0]:0),w=l.map(p=>p[2]),a=Math.min(...w),b=Math.max(...w);
  return{art:"messung",phase:"messung",vorschau:[],t:T,dauer:T,verlauf:l.map(p=>[T-p[0],p[1],p[2],p[3]]),
    text:!an?"Die Kühlung ist aus":l.length<3?"Misst mit":`${T<5400?"Seit "+Math.max(1,Math.round(T/60))+" min":"Seit "+dauer(T)} zwischen ${komma(a)} und ${komma(b)} °C`}}
function kuehlSicht(){ // was gerade zu zeigen ist: laufende oder eben beendete Rampe, sonst die Vorschau
  const s=KU.s,art=schritt===1?"kuehlen":schritt===6?"waermen":"",an=wert(KAM,"CCD_COOLER","ON")===true;
  if(offen&&art==="kuehlen"&&G[KAM]&&!eig(KAM,"CCD_COOLER"))return ohneKuehlung();
  if(!offen||!art||!eig(KAM,"CCD_COOLER")||schritt===6&&nimmtAuf()&&merk("kuehlung")!=="an")return null;
  if(rampeAktiv())return s;
  if(schritt===6&&nimmtAuf())return kuehlMessung();
  if(schritt===6&&merk("kuehlung")!=="an")return null;
  if(s.art===art&&s.verlauf&&s.verlauf.length&&(s.phase==="fertig"?s.her<3600&&an===(art==="kuehlen"):s.her<600))return s;
  if(art==="waermen")return an?kuehlPlan(art):ohneWaerme();
  return P().temp==null||an&&Math.abs(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")-P().temp)<=1?ohneKuehlung():kuehlPlan(art)}
const gradC=(x,n=0)=>komma(x,Number.isInteger(x)?0:n)+" °C";
function kuehlText(s){
  return{vorschau:s.art==="kuehlen"?`Von ${gradC(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),1)} auf ${gradC(s.ziel,1)} in etwa ${Math.ceil(s.dauer/60)} min`:`Bis ${gradC(s.ziel)}, mit Nachlauf etwa ${Math.ceil(s.dauer/60)} min`,
    kuehlen:s.ziel==null?"INDIGO kühlt langsam":`Kühlt auf ${gradC(s.ziel,1)}, noch ${rampeRest()}`,wartet:"Wartet, bis die Kamera nachkommt",stabil:"Am Ziel, prüft, ob die Temperatur hält",
    waermen:s.ziel==null?"INDIGO wärmt langsam auf":`Wärmt auf ${gradC(s.ziel)}, noch ${rampeRest()}`,nachlauf:`Kühlung ist aus. Kamera noch ${rampeRest()} am Strom lassen`}[s.phase]||s.text||""}
function zeigeKuehlung(){
  const f=$("#kuehlfeld"),s=kuehlSicht(),h=document.documentElement;
  f.hidden=!s;h.classList.toggle("mit-kuehl",!!s);if(!s)return;
  const laeuft=rampeAktiv(),ohne=s.phase==="ohne",nach=s.phase==="nachlauf",t=kuehlText(s);$("#kuehltext").textContent=t;$("#kuehlkurve").setAttribute("aria-label",ohne?s.grund:"Soll- und Ist-Temperatur über der Zeit. "+t);f.classList.toggle("ohne",ohne);$("#kuehlknopf").hidden=ohne||nach||s.phase==="messung";
  const k=$("#kuehlknopf"),art=laeuft?"halt":schritt===1?"kuehlen":"waermen";k.dataset.art=art;k.className=laeuft?"stopp":"haupt";
  k.textContent={halt:"Anhalten",kuehlen:"Kühlen",waermen:"Aufwärmen"}[art];k.disabled=laeuft?!!sequenz():!!kuehlSperre(art);
  zeichneKuehlung(s)}
/* Was die Kamera gerade meldet, auch ohne Rampe von Waid. */
const kuehlLeistung=()=>{const l=zahl(KAM,"CCD_COOLER_POWER","POWER");return wert(KAM,"CCD_COOLER","ON")===true&&!isNaN(l)?l:null};
const leistungsText=l=>l==null?"":`<span>Kühlleistung ${komma(l,0)} %</span>`;
$("#kuehlknopf").onclick=e=>{const a=e.currentTarget.dataset.art;a==="waermen"?waerme():tu(a==="halt"?()=>rampe("halt"):kuehle)};
/* Eine Zeile mit Stand und festen Knöpfen, für die Kalibrierbilder und das Kamera-Fenster. Während der Rampe wird der passende Knopf zu „Anhalten“. */
function kuehlZeile(el,arten){
  const da=!!eig(KAM,"CCD_COOLER");el.hidden=!da;if(!da)return;
  const t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),l=kuehlLeistung(),lauf=rampeAktiv()&&KU.s.phase!=="nachlauf",ziel=P().temp,s=KU.s;
  const u=rampeAktiv()?kuehlText(s):s.phase==="fehler"&&s.her<600?s.text:l==null&&wert(KAM,"CCD_COOLER","ON")!==true?ziel==null?"Aus, keine Solltemperatur eingestellt":`Aus, Soll ${gradC(ziel)}`:`An${ziel==null?"":`, Soll ${gradC(ziel)}`}`;
  const am=ziel!=null&&wert(KAM,"CCD_COOLER","ON")===true&&Math.abs(t-ziel)<=1;
  setze(el,`<span>${arten.length>1?"Kühlung":`Sensor ${isNaN(t)?"–":komma(t)+" °C"}${l==null?"":`, Kühlleistung ${komma(l,0)} %`}`}<small>${sicher(u)}</small></span>`+arten.map(a=>{const h=lauf&&(s.art===a||arten.length===1);
    return`<button type="button" data-kuehl="${h?"halt":a}" class="${h?"stopp":""}" ${(h?sequenz():lauf||kuehlSperre(a)||a==="kuehlen"&&am)?"disabled":""}>${h?"Anhalten":a==="kuehlen"?"Kühlen":"Aufwärmen"}</button>`}).join(""))}
for(const f of[$("#kalkuehl"),$("#einstkuehl")])f.onclick=e=>{const b=e.target.closest("[data-kuehl]");if(!b)return;const a=b.dataset.kuehl;a==="waermen"?waerme():tu(()=>a==="halt"?rampe("halt"):kuehle())};

const KL=44,KO=8,KB=20; // Ränder der Kurve
function zeichneKuehlung(s){
  const el=$("#kuehlkurve"),b=el.clientWidth,h=el.clientHeight;if(!b||!h||!sichtbar())return;
  const alle=[...s.verlauf.flatMap(p=>[p[1],p[2]]),...s.vorschau.map(p=>p[1])].filter(v=>v!=null),ende=Math.max(60,s.dauer,s.t);if(!alle.length)return;
  const mitLeistung=s.phase!=="ohne"&&s.verlauf.some(p=>p[3]!=null),KR=mitLeistung?46:10;
  const lo=Math.min(...alle)-1,hi=Math.max(...alle)+1,x=t=>KL+(b-KL-KR)*t/ende,y=v=>KO+(h-KO-KB)*(hi-v)/(hi-lo);
  const teil=(spanne,platz)=>[1,2,5,10,20,30,60].find(n=>spanne/n<=platz)||120,dy=teil(hi-lo,Math.max(2,(h-KO-KB)/26)),dx=teil(ende/60,Math.max(2,(b-KL)/(s.phase==="messung"?90:62)));
  let o="";for(let v=Math.ceil(lo/dy)*dy;v<=hi;v+=dy)o+=`<line class="g" x1="${KL}" x2="${b-KR}" y1="${y(v)}" y2="${y(v)}"/><text x="${KL-6}" y="${y(v)+4}" text-anchor="end">${komma(v,0)}°</text>`;
  const mess=s.phase==="messung",yl=v=>KO+(h-KO-KB)*(1-Math.min(100,v)/100);
  // Rechts die Kühlleistung mit eigener Achse von 0 bis 100 %
  if(mitLeistung){for(const v of h-KO-KB>110?[0,25,50,75,100]:[0,50,100])o+=`<text class="leistung" x="${b-KR+6}" y="${yl(v)+4}">${v} %</text>`;
    let neu=true;o+=`<path class="leistung" d="${s.verlauf.map(p=>{if(p[3]==null){neu=true;return""}const t=(neu?"M":"L")+x(p[0]).toFixed(1)+" "+yl(p[3]).toFixed(1);neu=false;return t}).join("")}"/>`}
  if(mess)for(let m=0;m*60<=ende;m+=dx){const px=x(ende-m*60);if(!m||px>KL+20)o+=`<text x="${px}" y="${h-4}" text-anchor="${m?"middle":"end"}">${m?`vor ${m} min`:"jetzt"}</text>`}
  else for(let m=0;m*60<=ende;m+=dx)o+=`<text x="${x(m*60)}" y="${h-4}" text-anchor="${m?x(m*60)>b-30?"end":"middle":"start"}">${m} min</text>`;
  const treppe=l=>{let d="",v=null;for(const p of l){if(p[1]==null){v=null;continue}d+=v===null?`M${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`:`H${x(p[0]).toFixed(1)}V${y(p[1]).toFixed(1)}`;v=p[1]}return d};
  const aus=s.art==="waermen"?(s.verlauf.find(p=>p[1]==null)||[s.vorschau.length?s.vorschau.at(-1)[0]:null])[0]:null;
  if(aus!=null&&s.phase!=="fehler"&&s.phase!=="angehalten"){const r=x(aus)>b*.6;o+=`<line class="aus" x1="${x(aus)}" x2="${x(aus)}" y1="${KO}" y2="${h-KB}"/><text x="${x(aus)+(r?-6:6)}" y="${h-KB-8}" text-anchor="${r?"end":"start"}">Kühlung aus</text>`}
  if(s.vorschau.length)o+=`<path class="soll plan" d="${treppe(s.vorschau)}"/>`;
  o+=`<path class="soll" d="${treppe(s.verlauf)}"/><path class="ist" d="${s.verlauf.map((p,i)=>(i?"L":"M")+x(p[0]).toFixed(1)+" "+y(p[2]).toFixed(1)).join("")}"/>`;
  const l=s.verlauf.at(-1);if(l)o+=`<circle class="ist" cx="${x(l[0])}" cy="${y(l[2])}" r="4"/>`;
  KU.bei=px=>Math.max(0,Math.min(ende,(px-KL)/(b-KL-KR)*ende));
  const z=s.phase==="ohne"?null:KU.zeiger;if(z!=null&&z<=ende)o+=`<line class="g" x1="${x(z)}" x2="${x(z)}" y1="${KO}" y2="${h-KB}"/>`;
  el.setAttribute("viewBox",`0 0 ${b} ${h}`);setze(el,o);
  if(s.phase==="ohne")return setze($("#kuehllegende"),`<span>${sicher(s.grund)}</span>`+leistungsText(kuehlLeistung()));
  const strich=k=>`<svg viewBox="0 0 22 10" aria-hidden="true"><line class="${k}" x1="0" x2="22" y1="5" y2="5"/></svg>`,bis=(l,t)=>l.filter(p=>p[0]<=t).at(-1);
  let p=l,wann="";if(z!=null){const g=!s.verlauf.length||z>s.t;p=g?[z,(bis(s.vorschau,z)||[])[1]??null,null,null]:bis(s.verlauf,z)||s.verlauf[0];if(aus!=null&&z>=aus)p=[z,null,p[2],p[3]];const v=mess?ende-z:z;wann=`<span>${mess?"vor":"bei"} ${Math.floor(v/60)}:${String(Math.floor(v%60)).padStart(2,"0")} min</span>`}
  if(!p)p=[0,null,zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),null];
  if(z==null&&!s.laeuft)p=[p[0],p[1],p[2],kuehlLeistung()];
  setze($("#kuehllegende"),wann+`<span>${strich("soll")}Soll${p[1]==null?"":" "+gradC(p[1],1)}</span><span>${strich("ist")}Ist${p[2]==null?"":" "+komma(p[2])+" °C"}</span>`+(s.vorschau.length?`<span>${strich("soll plan")}geplant</span>`:"")+(mitLeistung?`<span>${strich("leistung")}Kühlleistung${p[3]==null?"":" "+komma(p[3],0)+" %"}</span>`:leistungsText(p[3])))}
$("#kuehlkurve").addEventListener("pointermove",e=>{if(KU.bei){KU.zeiger=KU.bei(e.clientX-e.currentTarget.getBoundingClientRect().left);plane()}});
for(const n of["pointerleave","pointercancel"])$("#kuehlkurve").addEventListener(n,()=>{KU.zeiger=null;plane()});
