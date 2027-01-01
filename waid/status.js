// SPDX-License-Identifier: GPL-3.0-only
/* Statusseite fürs Handy: zeigt nur an und stellt nichts um. Alle Werte kommen fertig von Waid, eine Verbindung zu INDIGO braucht sie nicht. */
"use strict";
const TAKT=5e3,ALT=2e4; // so oft fragen, ab da ist der Stand veraltet
const $=s=>document.querySelector(s),sicher=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const uhr=t=>new Date(t).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"}),komma=(x,n=1)=>Number(x).toFixed(n).replace(/^-(?=[0.]+$)/,"").replace(".",",").replace("-","−");
const vor=ms=>{const s=Math.max(0,Math.round(ms/1e3));return s<60?`vor ${s} s`:s<5400?`vor ${Math.round(s/60)} min`:`vor ${Math.round(s/3600)} h`};
const dauer=min=>min<100?Math.round(min)+" min":Math.floor(Math.round(min)/60)+":"+String(Math.round(min)%60).padStart(2,"0")+" h";
const ZEICHEN={gut:"✓",ruhe:"–",achtung:"!",stoerung:"✕"};
/* Überschrift der Seite. Ohne frische Antwort gilt nichts mehr, auch kein „Alles läuft“. */
function kopf(d,um,jetzt){
  if(!d)return jetzt-um<ALT?{farbe:"ruhe",zeichen:"…",titel:"Verbinde",zeilen:[]}:{farbe:"achtung",titel:"Waid fehlt",zeilen:["Waid antwortet nicht. Ist das Handy im Heimnetz?"]};
  if(jetzt-um>=ALT)return{farbe:"achtung",titel:"Veraltet",zeilen:[`Waid antwortet nicht. Die Werte sind von ${uhr(um)} Uhr, ${vor(jetzt-um)}.`,`Zuletzt: ${d.titel}`]};
  return{farbe:d.farbe,titel:d.titel,zeilen:d.um?[...d.zeilen,`Um ${uhr(d.um)} Uhr`]:d.zeilen}}
/* Felder: Name, Wert, Zeile darunter. Unbekanntes ist ein Strich. */
function felder(d,jetzt){
  const da=x=>x!==null&&x!==undefined,l=d.letztes;
  return[["Guiding",d.guiding?da(d.rms)?komma(d.rms,2)+"″":"Läuft":d.guiding===false?"Aus":"–",d.guiding&&da(d.rms)?"RMS, läuft":""],
    ["Meridian",da(d.meridian)?d.meridian<=0?"Jetzt":"in "+dauer(d.meridian):"–",d.pier?"Pierseite "+d.pier:""],
    ["Montierung",d.geparkt?"Geparkt":d.nachfuehrung?"Führt nach":d.nachfuehrung===false?"Steht":"–",d.geparkt&&d.nachfuehrung?"Nachführung an":""],
    ["Kamera",da(d.sensor)?komma(d.sensor)+" °C":"–",da(d.kuehlleistung)?"Kühlleistung "+d.kuehlleistung+" %":""],
    ["Letztes Bild",l?da(l.groesse)?komma(l.groesse)+l.einheit:"Keine Sterne":"–",l?[da(l.sterne)?l.sterne+" Sterne":"",vor(jetzt-l.um)].filter(Boolean).join(", "):""],
    ["Speicher",da(d.frei)?d.frei+" GB frei":"–",d.speicherziel||""]]}
const STATUS={d:null,um:Date.now(),holt:false,version:""};
function setze(el,h){if(el._h!==h){el._h=h;el.innerHTML=h}}
function zeige(){
  const jetzt=Date.now(),d=STATUS.d,k=kopf(d,STATUS.um,jetzt),a=$("#ampel"),frisch=!!d&&jetzt-STATUS.um<ALT;
  document.body.classList.toggle("alt",!frisch);a.className=k.farbe;setze(a,`<i aria-hidden="true">${k.zeichen||ZEICHEN[k.farbe]}</i><h1>${sicher(k.titel)}</h1><div>${k.zeilen.map(z=>`<p>${sicher(z)}</p>`).join("")}</div>`);
  $("#alter").textContent=d?"Stand "+vor(jetzt-STATUS.um):"Waid Status";if(!d)return;
  const[n,von]=(d.bild||"").split(" von ").map(Number),kachel=([n,w,z])=>`<section><h2>${n}</h2><b>${sicher(w)}</b><small>${sicher(z)}</small></section>`;
  setze($("#kacheln"),`<section class="breit"><h2>Aufnahme</h2><b>${sicher(d.objekt||(d.aufnahme?"Ohne Namen":"–"))}</b>${von>0?`<progress max="${von}" value="${Math.max(0,n-1)}"></progress>`:""}<small>${sicher([d.bild?"Bild "+d.bild:d.aufnahme?"Läuft":d.aufnahme===false?"Läuft nicht":"",d.fertig?"fertig frühestens "+uhr(d.fertig):""].filter(Boolean).join(", "))}</small></section>`+felder(d,jetzt).map(kachel).join(""))}
async function hole(){
  if(STATUS.holt||document.visibilityState!=="visible")return;STATUS.holt=true;
  try{
    if(PROBE)STATUS.d=probe();
    else{const r=await fetch("/status/daten",{cache:"no-store",signal:AbortSignal.timeout(8e3)});if(r.status===401)return void(location.href="/anmelden?zu=/status");if(!r.ok)throw 0;
      const v=r.headers.get("X-Waid");if(STATUS.version&&v!==STATUS.version)return void location.reload();STATUS.version=v;STATUS.d=await r.json()}
    STATUS.um=Date.now()}catch(e){}finally{STATUS.holt=false}
  zeige()}
/* Probelauf: ?probe, mit &lage=achtung, stoerung, fertig, bereit, fehlt oder alt */
const Q=new URLSearchParams(location.search),PROBE=Q.has("probe");
function probe(){
  const lage=Q.get("lage"),t=Date.now(),d={farbe:"gut",titel:"Alles läuft",zeilen:[],um:null,aufnahme:true,sequenz:true,objekt:"M 31",bild:"23 von 60",fertig:t+74*12e4,guiding:true,rms:.62,meridian:96,pier:"West",nachfuehrung:true,geparkt:false,sensor:-10,kuehlleistung:46,letztes:{um:t-7e4,groesse:2.9,einheit:"″",sterne:1240},speicherziel:"SD-Karte",frei:212};
  const ruhig={aufnahme:false,sequenz:false,bild:null,fertig:null,guiding:false,rms:null,meridian:null,nachfuehrung:false,geparkt:true};
  return{...d,...{achtung:{farbe:"achtung",titel:"Achtung",zeilen:["Guiding-Fehler 2,4″ im Mittel der letzten 2 min."],rms:2.41},
    stoerung:{farbe:"stoerung",titel:"Störung",zeilen:["Seit 48 s keine Messung. Wolken oder Tau?","Das Ziel geht in 12 min durch den Meridian."],rms:null,meridian:12},
    fertig:{...ruhig,titel:"Fertig",zeilen:["Die Sequenz (M 31) ist durch."],um:t-18e5},bereit:{...ruhig,farbe:"ruhe",titel:"Bereit",zeilen:["Es läuft keine Aufnahme."],objekt:null,letztes:null},
    fehlt:{...Object.fromEntries(Object.keys(d).map(k=>[k,null])),farbe:"achtung",titel:"INDIGO fehlt",zeilen:["Waid hat keine Verbindung zu INDIGO."],speicherziel:"SD-Karte",frei:212}}[lage]}}
$("#nacht").onclick=()=>{let e={};try{e=JSON.parse(localStorage.getItem("pa"))||{}}catch(x){}e.nacht=!e.nacht;try{localStorage.setItem("pa",JSON.stringify(e))}catch(x){}nachtsicht(e.nacht)};
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"){zeige();hole()}});
zeige();hole().then(()=>{if(PROBE&&Q.get("lage")==="alt"){STATUS.um-=24e4;STATUS.holt=true;zeige()}});setInterval(zeige,1e3);setInterval(hole,TAKT);
