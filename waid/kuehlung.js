// SPDX-License-Identifier: GPL-3.0-only
/* Langsam kühlen und aufwärmen. Die Rampe läuft im Waid-Dienst, hier stehen nur Kurve und Knöpfe. */
"use strict";
const KU={s:{takt:20,stabil:120,nachlauf:300,laeuft:false},um:0,kurve:"",zeiger:null};
const rampeAktiv=()=>KU.s.laeuft===true, rampeRest=()=>Math.max(1,Math.ceil((KU.s.dauer-KU.s.t)/60))+" min";
/* Kühlt schon jemand anderes langsam, etwa ein INDIGO-Skript? Dann wandert die Zieltemperatur, ohne dass Waid sie setzt. */
const FR={soll:null,zeiten:[],bis:0};
const fremdeRampe=()=>!rampeAktiv()&&(Date.now()<FR.bis||FR.zeiten.length>1&&Date.now()-FR.zeiten[1]<45e3)&&wert(KAM,"CCD_COOLER","ON")===true;
function sollGeaendert(neu){
  const s=neu.soll.TEMPERATURE;if(s===undefined||s===FR.soll)return;
  const eigen=rampeAktiv()||KU.s.her<30;if(FR.soll!==null)FR.zeiten=eigen?[]:[...FR.zeiten,Date.now()].slice(-2);FR.soll=s;
  if(FR.zeiten.length>1&&FR.zeiten[1]-FR.zeiten[0]>45e3)FR.zeiten.shift()}
async function rufKuehlung(d){
  let n;if(PROBE)n=ws.kuehlung(d);
  else{const r=await fetch("/kuehlung",d?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)}:undefined);n=await r.json().catch(()=>({}));if(!r.ok)throw Error(n.fehler||"Waid hat die Anfrage nicht angenommen.")}
  KU.s=n;KU.um=Date.now();plane()}
setInterval(()=>{if(sichtbar()&&offen&&Date.now()-KU.um>=(rampeAktiv()?2900:15e3)){KU.um=Date.now();rufKuehlung().catch(()=>{})}},1000);
const kuehle=()=>rufKuehlung({art:"kuehlen",ziel:P().temp});
const aussen=()=>zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE");
const waerme=()=>frage("Kamera aufwärmen?","Die Kamera wird langsam wärmer, dann geht die Kühlung aus. Darks bei dieser Temperatur sollten fertig sein.","Aufwärmen",()=>{merk("kuehlung","an");return rufKuehlung({art:"waermen"})}); // die Tafel bleibt danach stehen und meldet das Ende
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
  return{...kuehlPlan("kuehlen",!fertig),phase:"ohne",text:fertig?"":"Beispiel",grund:!gewaehlt(KAM,"FILTER_CCD_LIST")?"Keine Kühlung, es ist keine Kamera gewählt.":!da?"Keine Kühlung, diese Kamera hat keine.":fertig?`Nichts zu tun, die Kühlung hält ${gradC(P().temp,1)}.`:"Keine Kühlung, im Plan steht keine Sensortemperatur."}}
/* Im Schritt Aufnahme ohne laufende Kühlung: ein blasses Beispiel für das Aufwärmen. */
function ohneWaerme(){
  const mess=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),ziel=isNaN(mess)?20:Math.round(mess),von=P().temp;
  return{...kuehlRampe("waermen",von!=null&&von<ziel?Math.round(von):ziel-20,ziel),phase:"ohne",text:"Beispiel",grund:"Nichts aufzuwärmen, die Kühlung ist aus."}}
function kuehlSicht(){ // was gerade zu zeigen ist: laufende oder eben beendete Rampe, sonst die Vorschau
  const s=KU.s,art=schritt===1?"kuehlen":schritt===6?"waermen":"",an=wert(KAM,"CCD_COOLER","ON")===true;
  if(offen&&art==="kuehlen"&&G[KAM]&&!eig(KAM,"CCD_COOLER"))return ohneKuehlung();
  if(!offen||!art||!eig(KAM,"CCD_COOLER")||schritt===6&&nimmtAuf())return null;
  if(rampeAktiv())return s;
  if(schritt===6&&merk("kuehlung")!=="an")return null;
  if(s.art===art&&s.verlauf&&s.verlauf.length&&(s.phase==="fertig"?s.her<3600&&an===(art==="kuehlen"):s.her<600))return s;
  if(art==="waermen")return an?kuehlPlan(art):ohneWaerme();
  return P().temp==null||an&&Math.abs(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")-P().temp)<=1?ohneKuehlung():kuehlPlan(art)}
const FREMD="INDIGO kühlt schon langsam, nichts zu tun";
const gradC=(x,n=0)=>komma(x,Number.isInteger(x)?0:n)+" °C";
function kuehlText(s){
  return{vorschau:s.art==="kuehlen"?`Von ${gradC(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),1)} auf ${gradC(s.ziel,1)} in etwa ${Math.ceil(s.dauer/60)} min`:`Bis ${gradC(s.ziel)}, mit Nachlauf etwa ${Math.ceil(s.dauer/60)} min`,
    kuehlen:`Kühlt auf ${gradC(s.ziel,1)}, noch ${rampeRest()}`,wartet:"Wartet, bis die Kamera nachkommt",stabil:"Am Ziel, prüft, ob die Temperatur hält",
    waermen:`Wärmt auf ${gradC(s.ziel)}, noch ${rampeRest()}`,nachlauf:`Kühlung ist aus. Kamera noch ${rampeRest()} am Strom lassen`}[s.phase]||s.text||""}
function zeigeKuehlung(){
  const f=$("#kuehlfeld"),s=kuehlSicht(),h=document.documentElement;
  f.hidden=!s;h.classList.toggle("mit-kuehl",!!s);if(!s)return;
  const laeuft=rampeAktiv(),fremd=fremdeRampe(),ohne=s.phase==="ohne"&&!fremd,t=fremd?FREMD:kuehlText(s);$("#kuehltext").textContent=t;$("#kuehlkurve").setAttribute("aria-label",ohne?s.grund:"Soll- und Ist-Temperatur über der Zeit. "+t);f.classList.toggle("ohne",ohne);$("#kuehlknopf").hidden=ohne;
  const k=$("#kuehlknopf"),art=laeuft?"halt":schritt===1?"kuehlen":"waermen";k.dataset.art=art;k.className=laeuft?"stopp":"haupt";
  k.textContent={halt:s.phase==="nachlauf"?"Beenden":"Anhalten",kuehlen:"Kühlen",waermen:"Aufwärmen"}[art];f.classList.toggle("fremd",fremd);k.disabled=!laeuft&&(fremd||nimmtAuf()||art==="waermen"&&wert(KAM,"CCD_COOLER","ON")!==true||art==="kuehlen"&&P().temp==null);
  if(!fremd)zeichneKuehlung(s)}
$("#kuehlknopf").onclick=e=>{const a=e.currentTarget.dataset.art;a==="waermen"?waerme():tu(a==="halt"?()=>rufKuehlung({art:"halt"}).then(()=>{KU.um=Date.now()-2e3}):kuehle)};

const KL=44,KR=10,KO=8,KB=20; // Ränder der Kurve
function zeichneKuehlung(s){
  const el=$("#kuehlkurve"),b=el.clientWidth,h=el.clientHeight;if(!b||!h||!sichtbar())return;
  const alle=[...s.verlauf.flatMap(p=>[p[1],p[2]]),...s.vorschau.map(p=>p[1])].filter(v=>v!=null),ende=Math.max(60,s.dauer,s.t);if(!alle.length)return;
  const lo=Math.min(...alle)-1,hi=Math.max(...alle)+1,x=t=>KL+(b-KL-KR)*t/ende,y=v=>KO+(h-KO-KB)*(hi-v)/(hi-lo);
  const teil=(spanne,platz)=>[1,2,5,10,20,30,60].find(n=>spanne/n<=platz)||120,dy=teil(hi-lo,Math.max(2,(h-KO-KB)/26)),dx=teil(ende/60,Math.max(2,(b-KL)/62));
  let o="";for(let v=Math.ceil(lo/dy)*dy;v<=hi;v+=dy)o+=`<line class="g" x1="${KL}" x2="${b-KR}" y1="${y(v)}" y2="${y(v)}"/><text x="${KL-6}" y="${y(v)+4}" text-anchor="end">${komma(v,0)}°</text>`;
  for(let m=0;m*60<=ende;m+=dx)o+=`<text x="${x(m*60)}" y="${h-4}" text-anchor="${m?x(m*60)>b-30?"end":"middle":"start"}">${m} min</text>`;
  const treppe=l=>{let d="",v=null;for(const p of l){if(p[1]==null){v=null;continue}d+=v===null?`M${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`:`H${x(p[0]).toFixed(1)}V${y(p[1]).toFixed(1)}`;v=p[1]}return d};
  const aus=s.art==="waermen"?(s.verlauf.find(p=>p[1]==null)||[s.vorschau.length?s.vorschau.at(-1)[0]:null])[0]:null;
  if(aus!=null&&s.phase!=="fehler"&&s.phase!=="angehalten"){const r=x(aus)>b*.6;o+=`<line class="aus" x1="${x(aus)}" x2="${x(aus)}" y1="${KO}" y2="${h-KB}"/><text x="${x(aus)+(r?-6:6)}" y="${h-KB-8}" text-anchor="${r?"end":"start"}">Kühlung aus</text>`}
  if(s.vorschau.length)o+=`<path class="soll plan" d="${treppe(s.vorschau)}"/>`;
  o+=`<path class="soll" d="${treppe(s.verlauf)}"/><path class="ist" d="${s.verlauf.map((p,i)=>(i?"L":"M")+x(p[0]).toFixed(1)+" "+y(p[2]).toFixed(1)).join("")}"/>`;
  const l=s.verlauf.at(-1);if(l)o+=`<circle class="ist" cx="${x(l[0])}" cy="${y(l[2])}" r="4"/>`;
  KU.bei=px=>Math.max(0,Math.min(ende,(px-KL)/(b-KL-KR)*ende));
  const z=s.phase==="ohne"?null:KU.zeiger;if(z!=null&&z<=ende)o+=`<line class="g" x1="${x(z)}" x2="${x(z)}" y1="${KO}" y2="${h-KB}"/>`;
  el.setAttribute("viewBox",`0 0 ${b} ${h}`);setze(el,o);
  if(s.phase==="ohne")return setze($("#kuehllegende"),`<span>${sicher(s.grund)}</span>`);
  const strich=k=>`<svg viewBox="0 0 22 10" aria-hidden="true"><line class="${k}" x1="0" x2="22" y1="5" y2="5"/></svg>`,bis=(l,t)=>l.filter(p=>p[0]<=t).at(-1);
  let p=l,wann="";if(z!=null){const g=!s.verlauf.length||z>s.t;p=g?[z,(bis(s.vorschau,z)||[])[1]??null,null,null]:bis(s.verlauf,z)||s.verlauf[0];if(aus!=null&&z>=aus)p=[z,null,p[2],p[3]];wann=`<span>bei ${Math.floor(z/60)}:${String(Math.floor(z%60)).padStart(2,"0")} min</span>`}
  if(!p)p=[0,null,zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),null];
  setze($("#kuehllegende"),wann+`<span>${strich("soll")}Soll${p[1]==null?"":" "+gradC(p[1],1)}</span><span>${strich("ist")}Ist${p[2]==null?"":" "+komma(p[2])+" °C"}</span>`+(s.vorschau.length?`<span>${strich("soll plan")}geplant</span>`:"")+(p[3]==null?"":`<span>Kühlleistung ${komma(p[3],0)} %</span>`))}
$("#kuehlkurve").addEventListener("pointermove",e=>{if(KU.bei){KU.zeiger=KU.bei(e.clientX-e.currentTarget.getBoundingClientRect().left);plane()}});
for(const n of["pointerleave","pointercancel"])$("#kuehlkurve").addEventListener(n,()=>{KU.zeiger=null;plane()});
