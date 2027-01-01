// SPDX-License-Identifier: GPL-3.0-only
/* Sterngröße, Sternzahl, Himmel und Drift je Light. Gemessen wird im Waid-Dienst, auch ohne offene Seite; hier steht nur die Anzeige. */
"use strict";
const BK={s:{rechnet:false,lauf:null,bilder:[]},um:0,holt:false,zeiger:null};
const kontrolleAn=()=>schritt===6&&!ohneHimmel()&&merk("kontrolle")==="an";
/* Waid schickt nur, was seit dem letzten bekannten Bild dazukam. „anzahl“ sagt, wie lang der ganze Verlauf ist: Was vorn herausfiel, fällt hier auch weg. */
const kontrollStand=(alt,neu)=>neu.ab===undefined?neu:{...neu,bilder:[...alt.bilder,...neu.bilder].slice(-neu.anzahl)};
async function holeKontrolle(){
  if(!kontrolleAn()||!offen||BK.holt||Date.now()-BK.um<5e3||!sichtbar())return;
  BK.um=Date.now();BK.holt=true;
  try{if(PROBE)BK.s=ws.bildkontrolle();else{const ab=BK.s.bilder.at(-1)?.t,r=await fetch("/bildkontrolle"+(ab?"?ab="+ab:""));if(!r.ok)throw 0;BK.s=kontrollStand(BK.s,await r.json())}}catch(e){}
  BK.holt=false;plane()}
setInterval(holeKontrolle,1000);
/* Gezeigt werden nur die Lights der laufenden oder zuletzt gelaufenen Sequenz oder Serie. Vergleichen lassen sich davon nur Bilder
   mit gleicher Belichtung, gleichem Filter und Gain, es zählen die wie das letzte. */
function kontrollReihe(){
  const l=BK.s.bilder.filter(b=>b.lauf===BK.s.lauf),z=l.at(-1);if(!z)return[];
  return l.filter(b=>b.zeit===z.zeit&&b.filter===z.filter&&b.gain===z.gain&&b.masstab===z.masstab)}
/* Bei Kalibrierbildern nie, auch nicht innerhalb einer Sequenz. Ohne Aufnahme nur, wenn es Werte gibt. */
const kontrolleZeigt=()=>kontrolleAn()&&lights()&&(nimmtAuf()||kontrollReihe().length>0);
const KONTROLLWERTE=[
  ["Sterngröße",b=>b.groesse==null?null:b.groesse*(b.masstab||1),(v,b)=>komma(v,b.masstab?1:2)+(b.masstab?"″":" px"),"Mittlerer Durchmesser der Sterne (HFD). Kleiner ist schärfer"],
  ["Sterne",b=>b.sterne,v=>Math.round(v).toLocaleString("de-DE"),"Zahl der erkannten Sterne. Weniger heißt oft Wolken, Tau oder Unschärfe"],
  ["Himmel",b=>b.himmel,v=>Math.round(v).toLocaleString("de-DE"),"Helligkeit des Himmels, Zählwert der Kamera. Steigt bei Mond, Dämmerung und Wolken"],
  // Nach einem neuen Ziel beginnt die Drift von vorn, ältere Bilder gehören dann nicht mehr dazu.
  ["Drift",(b,z)=>!b.versatz||b.erstes!==z.erstes?null:Math.hypot(...b.versatz)*(b.masstab||1),(v,b)=>komma(v,v<10?1:0)+(b.masstab?"″":" px"),"Abstand zum ersten Bild dieses Ziels. Dithern lässt den Wert schwanken, eine echte Drift steigt stetig"]];
function zeigeKontrolle(){
  const h=document.documentElement,an=kontrolleZeigt()&&!h.classList.contains("mit-kuehl"),f=$("#kontrollfeld");
  h.classList.toggle("mit-kontrolle",an);f.hidden=!an;if(!an)return;
  const l=kontrollReihe(),n=l.length,i=BK.zeiger==null||!n?n-1:Math.round(BK.zeiger*(n-1)),b=l[i];
  $("#kontrolltext").textContent=!n?"":(BK.zeiger==null?"":`Bild ${i+1} von `)+(n===1?"1 Bild":n+(BK.zeiger==null?" Bilder":""))+", "+uhr(b.t)+" Uhr";
  $("#kontrollleer").hidden=!!n;$("#kontrollleer").textContent=n?"":BK.s.rechnet?"Das erste Light wird vermessen":"Erscheint nach dem ersten Light";
  $("#kontrollwerte").hidden=!n;if(!n)return;
  document.querySelectorAll("#kontrollwerte>div").forEach((el,k)=>{
    const [name,wert,text,hilfe]=KONTROLLWERTE[k],v=l.map(b=>wert(b,l.at(-1))),da=v.filter(x=>x!=null);
    setze(el.firstElementChild,`<span title="${hilfe}">${name}</span><b>${v[i]==null?"–":text(v[i],b)}</b><small>${da.length>1?text(Math.min(...da),b)+" bis "+text(Math.max(...da),b):""}</small>`);
    zeichneKontrolle(el.lastElementChild,v,i,name)})}
function zeichneKontrolle(el,v,i,name){
  const b=el.clientWidth,h=el.clientHeight,da=v.filter(x=>x!=null);if(!b||!h||!sichtbar())return;
  el.setAttribute("viewBox",`0 0 ${b} ${h}`);el.setAttribute("aria-label",name+" im Verlauf der Bilder");if(!da.length)return setze(el,"");
  // Mindestens ein Fünftel des mittleren Werts, damit kleines Rauschen nicht wie ein Ausschlag aussieht.
  const m=[...da].sort((a,c)=>a-c)[da.length>>1],lo0=Math.min(...da),hi0=Math.max(...da),plus=Math.max(0,m*.2-(hi0-lo0))/2,lo=lo0-plus,hi=hi0+plus,R=5;
  const x=k=>v.length<2?b-R:R+(b-2*R)*k/(v.length-1),y=w=>R+(h-2*R)*(hi===lo?.5:(hi-w)/(hi-lo));
  let d="",neu=true;v.forEach((w,k)=>{if(w==null){neu=true;return}d+=(neu?"M":"L")+x(k).toFixed(1)+" "+y(w).toFixed(1);neu=false});
  setze(el,`<line x1="0" x2="${b}" y1="${h-.5}" y2="${h-.5}"/>`+(BK.zeiger==null?"":`<line x1="${x(i)}" x2="${x(i)}" y1="0" y2="${h}"/>`)+`<path d="${d}"/>`+(v[i]==null?"":`<circle cx="${x(i)}" cy="${y(v[i])}" r="4"/>`))}
$("#kontrollwerte").addEventListener("pointermove",e=>{const s=e.target.closest("div")?.querySelector("svg");if(!s)return;const r=s.getBoundingClientRect();BK.zeiger=Math.max(0,Math.min(1,(e.clientX-r.left-5)/(r.width-10)));plane()});
for(const n of["pointerleave","pointercancel"])$("#kontrollwerte").addEventListener(n,()=>{BK.zeiger=null;plane()});
