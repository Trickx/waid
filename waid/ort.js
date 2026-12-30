// SPDX-License-Identifier: GPL-3.0-only
/* Ort und Zeit: Prüfpunkt und Fenster. Verglichen wird die Uhr des Astro-Rechners mit der dieses Geräts, der Standort steht im Mount Agent.
   Orte liegen in S.orte: {Name:{b,l,h}}, Grad nach Norden und Osten, Höhe in Metern. Die Ortung des Browsers geht nur mit HTTPS, daher das Einfügen. Baut auf gemeinsam.js auf. */
/* Breite und Länge aus dem, was Karten-Apps kopieren: „50.123, 10.456“, „50,123° N 10,456° O“, „50°07'24"N 10°27'21"E“ oder ein Link. */
function liesOrt(text){
  let t=String(text).trim();try{t=decodeURIComponent(t)}catch(e){}
  const fertig=(b,l)=>Math.abs(b)<=90&&Math.abs(l)<=180&&(b||l)?{b:+b.toFixed(6),l:+l.toFixed(6)}:null;
  if(/^\w+:\/\//.test(t)){const m=t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)||t.match(/[@=:](-?\d+\.\d+),\s*(-?\d+\.\d+)/);return m&&fertig(+m[1],+m[2])}
  t=t.replace(/[′’‘´]/g,"'").replace(/[″“”]|''/g,'"').replace(/[−–]/g,"-").toUpperCase();
  const z="(-?\\d+(?:[.,]\\d+)?)",r="[NSOEW]",kern=`${z}\\s*°?\\s*(?:(\\d+(?:[.,]\\d+)?)\\s*'\\s*(?:(\\d+(?:[.,]\\d+)?)\\s*"\\s*)?)?`,vorn=/^[NSOEW]\s*-?\d/.test(t);
  const l=[...t.matchAll(RegExp(vorn?`(${r})\\s*${kern}`:`${kern}(${r})?`,"g"))].map(m=>{
    const[a,min,s,hr]=vorn?[m[2],m[3],m[4],m[1]]:m.slice(1),n=x=>x?Number(x.replace(",",".")):0;
    return n(min)<60&&n(s)<60?{g:(Math.abs(n(a))+n(min)/60+n(s)/3600)*(a[0]==="-"||/[SW]/.test(hr||"")?-1:1),r:hr}:null});
  if(l.length!==2||l.includes(null))return null;
  if(/[OEW]/.test(l[0].r||"")&&/[NS]/.test(l[1].r||""))l.reverse();
  return/[OEW]/.test(l[0].r||"")||/[NS]/.test(l[1].r||"")?null:fertig(l[0].g,l[1].g)}
const ORT=(()=>{
const fenster=$("#ortfenster"),form=$("#ortform"),Z={ab:null,sync:null,stellbar:false,um:0,holt:false},rund=l=>((l+540)%360)-180;
let laeuft=false,falsch="",gut="";
const PU=PROBE&&new URLSearchParams(location.search).get("uhr");let probeAb=(Number(PU)||0)*1e3;
/* ab: um wie viele Sekunden der Astro-Rechner vorgeht. Dauert die Antwort lange, taugt sie nicht zum Vergleichen. */
async function holeUhr(){
  if(Z.holt)return;Z.holt=true;Z.um=Date.now();
  try{const t0=performance.now(),d=PROBE?{jetzt:Date.now()+probeAb,abgeglichen:!probeAb,stellbar:!!probeAb}:await(async()=>{const r=await fetch("/zeit",{cache:"no-store"});if(!r.ok)throw 0;return r.json()})(),weg=performance.now()-t0;
    Z.sync=d.abgeglichen;Z.stellbar=d.stellbar;if(weg<2000)Z.ab=(d.jetzt-(Date.now()-weg/2))/1e3}catch(e){Z.ab=null}finally{Z.holt=false;plane()}}
const jetzt_=()=>{const b=standort("LATITUDE"),l=rund(standort("LONGITUDE"));return isNaN(b)||isNaN(l)||!b&&!l?null:{b,l}};
const nah=(a,b)=>Math.abs(a.b-b.b)<.02&&Math.abs(rund(a.l-b.l))*Math.cos(a.b*rad)<.02; // rund 2 km
const orte=()=>Object.entries(S.orte||{}).sort(([a],[b])=>a.localeCompare(b,"de"));
const name=()=>{const j=jetzt_(),t=j&&orte().filter(([,o])=>nah(o,j)).sort(([,a],[,b])=>Math.hypot(a.b-j.b,a.l-j.l)-Math.hypot(b.b-j.b,b.l-j.l))[0];return t?t[0]:""};
const text=o=>`${komma(Math.abs(o.b),4)}° ${o.b<0?"S":"N"}, ${komma(Math.abs(o.l),4)}° ${o.l<0?"W":"O"}`;
const wieviel=s=>{s=Math.abs(s);return s<90?komma(s,0)+" s":s<5400?komma(s/60,0)+" min":s<172800?komma(s/3600,1)+" h":komma(s/86400,0)+" Tage"};
const schief=()=>Z.ab!==null&&Math.abs(Z.ab)>10,sperre=()=>nimmtAuf()||sequenz()?"Während einer Aufnahme lässt sich das nicht ändern.":busy(GUI)?"Das Guiding läuft gerade.":busy(MON)||MONT.faehrt()?"Die Montierung fährt gerade.":"";
function pruefe(c){
  if(!eig(MON,"GEOGRAPHIC_COORDINATES")&&!eig(MON,"MOUNT_GEOGRAPHIC_COORDINATES"))return;
  const lst=zahl(MON,"MOUNT_LST_TIME","TIME"),ab=Math.abs(((lst-sternzeit(Date.now())+36)%24)-12)*60;
  if(!jetzt_())c.nein("Kein Standort eingetragen","Ohne ihn stimmen Höhe, Dunkelheit und Meridian nicht.",oeffne,"Eintragen");
  else if(ab>=3||schief()&&Math.abs(Z.ab)>=180)c.nein("Die Uhrzeit stimmt nicht",schief()?`Der Astro-Rechner geht ${wieviel(Z.ab)} ${Z.ab>0?"vor":"nach"}.`:"Die Sternzeit weicht um "+komma(ab,0)+" min von diesem Gerät ab.",oeffne,"Öffnen");
  else if(schief())c.warn("Die Uhren gehen verschieden",`Der Astro-Rechner geht gegenüber diesem Gerät ${wieviel(Z.ab)} ${Z.ab>0?"vor":"nach"}.`,oeffne,"Öffnen");
  else c.ok("Ort und Zeit: "+(name()||"Ort ohne Namen"),text(jetzt_()),oeffne,"Öffnen")}
async function mach(f,fertig){if(laeuft)return;laeuft=true;falsch=gut="";zeige();try{await f();gut=fertig}catch(e){falsch=e.message}finally{laeuft=false;zeige();plane()}}
/* Der Mount Agent gibt den Standort an die Montierung weiter, aber nur, wenn seine Quelle „Host“ ist. */
async function setze_(o){
  const s=sperre();if(s)throw Error(s);
  if(eig(MON,"AGENT_SITE_DATA_SOURCE")&&gewaehlt(MON,"AGENT_SITE_DATA_SOURCE")!=="HOST")await schalte(MON,"AGENT_SITE_DATA_SOURCE","HOST");
  await zahlSetzen(MON,"GEOGRAPHIC_COORDINATES",{LATITUDE:o.b,LONGITUDE:o.l,ELEVATION:o.h??(zahl(MON,"GEOGRAPHIC_COORDINATES","ELEVATION")||0)});
  for(let i=0;i<50;i++){const j=jetzt_();if(j&&Math.abs(j.b-o.b)<.001&&Math.abs(rund(j.l-o.l))<.001)return;await new Promise(r=>setTimeout(r,100))}
  throw Error("Die Montierung hat den Standort nicht übernommen.")}
async function stelle(){
  const s=sperre()||rampeAktiv()&&"Die Kühlung wird gerade geregelt.";if(s)throw Error(s);
  if(PROBE)probeAb=0;else{const r=await fetch("/zeit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jetzt:Date.now()})}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.fehler||"Waid hat die Anfrage nicht angenommen.")}
  await holeUhr();if(schief())throw Error("Die Uhr geht danach immer noch falsch.")}
function zeige(){
  if(Date.now()-Z.um>(fenster.open?1e4:3e5))holeUhr();if(!fenster.open)return;
  const j=jetzt_(),n=name(),s=sperre(),aus=laeuft||s?" disabled":"",hier=new Date(),dort=new Date(Date.now()+(Z.ab||0)*1e3),u=d=>d.toLocaleTimeString("de-DE"),quelle=gewaehlt(MON,"AGENT_SITE_DATA_SOURCE");
  $("#ortfehler").hidden=!falsch;fest($("#ortfehler")).text=falsch;
  setze($("#ortuhr"),zeile(u(hier),"Dieses Gerät")+zeile(Z.ab===null?"–":u(dort),"Astro-Rechner")+zeile(Z.ab===null?"–":schief()?wieviel(Z.ab)+(Z.ab>0?" vor":" nach"):"Gleich","Vergleich",schief()?"mittel":""));
  setze($("#ortstellen"),`<p>${Z.ab===null?"Die Uhr des Astro-Rechners ließ sich nicht lesen.":Z.sync?schief()?"Der Astro-Rechner ist mit dem Internet abgeglichen. Vermutlich geht dieses Gerät falsch.":"Der Astro-Rechner ist mit dem Internet abgeglichen.":schief()?Z.stellbar?"Der Astro-Rechner hat gerade keinen Abgleich über das Internet.":"Stellen kann Waid die Uhr hier nicht.":"Kein Abgleich über das Internet, die Uhren gehen trotzdem gleich."}</p>${schief()&&Z.stellbar&&!Z.sync?`<button type="button" data-ortt="uhr"${aus}>Uhr stellen</button>`:""}`);
  setze($("#ortjetzt"),j?`<b>${sicher(n||"Ort ohne Namen")}</b><span>${text(j)}${zahl(MON,"GEOGRAPHIC_COORDINATES","ELEVATION")?", "+komma(zahl(MON,"GEOGRAPHIC_COORDINATES","ELEVATION"),0)+" m":""}</span>${quelle&&quelle!=="HOST"?`<span>Kommt gerade von ${quelle==="GPS"?"einem GPS-Empfänger":quelle==="MOUNT"?"der Montierung":"der Kuppel"}. Wählst du hier einen Ort, gilt der.</span>`:""}`:"<b>Kein Standort eingetragen</b>");
  setze($("#ortliste"),orte().map(([k,o])=>`<div><span>${sicher(k)}<small>${text(o)}</small></span>${k===n?"<b>Gewählt</b>":`<button type="button" data-ortt="nimm" data-ort="${sicher(k)}"${aus}>Wählen</button>`}<button type="button" data-ortt="weg" data-ort="${sicher(k)}">Löschen</button></div>`).join("")||"<p>Noch keine Orte gespeichert.</p>");
  $("#ortja").disabled=laeuft||!!s;$("#orthier").hidden=!j||!!n;
  fest($("#orthinweis")).text=laeuft?"Einen Moment …":gut||s||"In der Karten-App den Ort lange antippen und die Koordinaten kopieren."}
function sichern(){
  const n=form.elements.name.value.trim(),o=liesOrt(form.elements.wo.value),h=form.elements.hoehe.value.trim();falsch=gut="";
  if(!n)falsch="Bitte einen Namen für den Ort eintragen.";else if(!o)falsch="Die Koordinaten sind nicht lesbar. Beispiel: 50.1234, 10.5678";
  else if(form.elements.hoehe.validity.badInput||h&&!(Number(h)>=-400&&Number(h)<=8000))falsch="Bitte die Höhe in Metern eintragen oder leer lassen.";
  if(falsch)return zeige();if(h)o.h=Number(h);
  mach(async()=>{await setze_(o);await speichere({orte:{...S.orte,[n]:o}});form.reset()},"„"+n+"“ ist gespeichert und gewählt.")}
const TUN={uhr:()=>frage("Uhr stellen?","Der Astro-Rechner bekommt die Uhrzeit dieses Geräts. Prüfe vorher, ob sie hier stimmt.","Uhr stellen",()=>mach(stelle,"Die Uhr ist gestellt.")),
  nimm:n=>mach(()=>setze_(S.orte[n]),"„"+n+"“ ist gewählt."),
  weg:n=>frage("Ort löschen?","„"+n+"“ verschwindet aus der Liste. Der eingestellte Standort bleibt.","Löschen",()=>{const o={...S.orte};delete o[n];return speichere({orte:Object.keys(o).length?o:null})})};
fenster.addEventListener("click",e=>{const b=e.target.closest("[data-ortt]");if(b)TUN[b.dataset.ortt](b.dataset.ort)});
$("#orthier").onclick=()=>{const j=jetzt_();form.elements.wo.value=j.b.toFixed(5)+", "+j.l.toFixed(5);form.elements.name.focus()};
$("#ortja").onclick=sichern;form.onsubmit=e=>{e.preventDefault();sichern()};$("#ortzu").onclick=()=>fenster.close();
document.addEventListener("click",e=>{if(e.target.closest("[data-ortauf]"))oeffne()});
setInterval(()=>{if(fenster.open)zeige()},1000);
function oeffne(){falsch=gut="";form.reset();Z.um=0;if(!fenster.open)fenster.showModal();zeige()}
return{oeffne,pruefe,zeige,name}
})();
