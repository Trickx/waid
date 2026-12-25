// SPDX-License-Identifier: GPL-3.0-only
"use strict";
const $=s=>document.querySelector(s), Q=new URLSearchParams(location.search), PROBE=Q.has("probe");
const D=document.documentElement.dataset, HOST=Q.get("indigo")||(D.host||location.hostname)+":"+D.port;
const KAM="Imager Agent", GUI="Guider Agent", MON="Mount Agent", SKR="Scripting Agent", KON="Configuration Agent";
const SOLVER=["Platesolver Agent","Astrometry Agent","ASTAP Agent"], AGENTEN=[KAM,GUI,MON,SKR,KON,...SOLVER];
const G={}; let ws, offen=false, geladen=0;
let S={}, standDa=false, schritt=0;            // S: Stand der Session, liegt auf dem Server und gilt für alle Geräte
const log=[], M={bild:0,bildZeit:0,winkel:null};
let fehler="", vorFokus=null;

/* ---------- INDIGO ---------- */
function verbinde(){
  ws=PROBE?new Probe():new WebSocket("ws://"+HOST);
  ws.onopen=()=>{offen=true;geladen=Date.now();ws.send(JSON.stringify({getProperties:{version:512,client:"Waid"}}));plane()};
  ws.onclose=()=>{offen=false;for(const k in G)delete G[k];plane();setTimeout(verbinde,2000)};
  ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch(x){return}empfange(m)};
}
function melde(t){if(!t||log[0]&&log[0].t===t)return;log.unshift({z:Date.now(),t:String(t)});log.length=Math.min(log.length,12)}
function empfange(m){
  for(const k in m){const p=m[k];
    if(k==="message"){melde(typeof p==="string"?p:p&&p.message);continue}
    if(k==="deleteProperty"){if(G[p.device]){if(p.name)delete G[p.device][p.name];else delete G[p.device]}continue}
    if(!/^(def|set)\w+Vector$/.test(k)||!AGENTEN.includes(p.device))continue;
    if(p.message)melde(p.message);
    const g=G[p.device]||(G[p.device]={}), alt=g[p.name];
    if(k[0]==="s"&&!alt)continue;
    const vor=alt?{state:alt.state,items:{...alt.items}}:null, neu=k[0]==="s"?alt:{items:{},nr:0};
    if(p.state)neu.state=p.state;
    neu.nr++;
    for(const i of p.items||[])if("value" in i||k[0]==="d")neu.items[i.name]=i.value;
    g[p.name]=neu;
    if(vor)geaendert(p.device,p.name,vor,neu);
  }
  plane();
}
const eig=(g,p)=>G[g]&&G[g][p], wert=(g,p,i)=>{const x=eig(g,p);return x&&x.items[i]}, zahl=(g,p,i)=>{const v=wert(g,p,i);return v===undefined||v===null||v===""?NaN:Number(v)};
const an=(g,p)=>{const x=eig(g,p);return x?Object.keys(x.items).filter(k=>x.items[k]===true):[]};
const gewaehlt=(g,p)=>an(g,p).find(k=>k!=="NONE"), solver=()=>SOLVER.find(s=>eig(s,"AGENT_START_PROCESS"));
const busy=g=>{const x=eig(g,"AGENT_START_PROCESS");return x&&x.state==="Busy"?(an(g,"AGENT_START_PROCESS")[0]||"?"):""};
const sequenz=()=>{const x=eig(SKR,"SEQUENCE_STATE");return !!x&&x.state==="Busy"};
const nimmtAuf=()=>["EXPOSURE","STREAMING"].includes(busy(KAM))||sequenz();
/* Schreibt und wartet, bis INDIGO geantwortet hat. */
function schreibe(art,g,p,items){
  const x=eig(g,p);if(!offen||!x)return Promise.reject(Error(g+" bietet "+p+" nicht an."));
  const nr=x.nr;ws.send(JSON.stringify({["new"+art+"Vector"]:{device:g,name:p,items:Object.entries(items).map(([name,value])=>({name,value}))}}));
  return new Promise((gut,schlecht)=>{const t0=Date.now(),t=setInterval(()=>{const y=eig(g,p);
    if(y&&y.nr>nr&&y.state!=="Alert"){clearInterval(t);gut()}
    else if(y&&y.nr>nr){clearInterval(t);schlecht(Error("INDIGO hat die Änderung abgelehnt. "+(log[0]?log[0].t:"")))}
    else if(Date.now()-t0>8000){clearInterval(t);schlecht(Error("INDIGO hat auf "+p+" nicht geantwortet."))}},50)});
}
const zahlSetzen=(g,p,i)=>schreibe("Number",g,p,i), schalte=(g,p,i)=>schreibe("Switch",g,p,{[i]:true}), starte=(g,was)=>schalte(g,"AGENT_START_PROCESS",was);

/* Ereignisse, die ein Ergebnis festhalten, auch wenn A1 den Vorgang gestartet hat. */
function geaendert(g,p,vor,neu){
  if(p==="AGENT_START_PROCESS"&&vor.state==="Busy"&&neu.state!=="Busy"){
    const was=Object.keys(vor.items).find(k=>vor.items[k]===true)||M["lief"+g];
    if(g===KAM&&was==="FOCUSING"){
      if(neu.state==="Ok")speichere({af:{zeit:Date.now(),pos:zahl(KAM,"FOCUSER_POSITION","POSITION"),temp:zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"),hfd:zahl(KAM,"AGENT_IMAGER_STATS","HFD")}});
      else fehler="Der Autofokus ist fehlgeschlagen. "+(log[0]?log[0].t:"");
      if(vorFokus){const b=vorFokus;vorFokus=null;zahlSetzen(KAM,"AGENT_IMAGER_BATCH",b).catch(zeigeFehler)}
    }
    if(g===KAM&&was==="EXPOSURE"){if(neu.state==="Ok")speichere({fertig:Date.now()});else fehler="Die Aufnahmeserie wurde beendet. "+(log[0]?log[0].t:"")}
    if(SOLVER.includes(g)&&neu.state==="Alert")fehler="Der Solver ist gescheitert. "+(log[0]?log[0].t:"");
    if(g===GUI&&neu.state==="Alert")fehler="Das Guiding ist gescheitert. "+(log[0]?log[0].t:"");
  }
  if(p==="AGENT_START_PROCESS"&&neu.state==="Busy"){const w=Object.keys(neu.items).find(k=>neu.items[k]===true);if(w)M["lief"+g]=w}
  if(g===SKR&&p==="SEQUENCE_STATE"&&vor.state==="Busy"&&neu.state!=="Busy"){if(neu.state==="Ok")speichere({fertig:Date.now()});else fehler="Die Sequenz wurde beendet. "+(wert(SKR,"SEQUENCE_FAILURE","MESSAGE")||(log[0]?log[0].t:""))}
  if(g===KAM&&p==="AGENT_IMAGER_STATS"){const f=neu.items.FRAME+"/"+neu.items.PHASE;if(f!==M.bild){M.bild=f;M.bildZeit=Date.now()}}
  if(p==="AGENT_PLATESOLVER_WCS"&&neu.state==="Ok"&&Number(neu.items.WIDTH)>0&&(vor.state!=="Ok"||vor.items.ANGLE!==neu.items.ANGLE)){
    M.davor=M.winkel;M.winkel=Number(neu.items.ANGLE)}
}
function zeigeFehler(e){fehler=e.message||String(e);plane()}

/* ---------- Stand der Session ---------- */
let speichert=0;
async function speichere(teil){
  for(const k in teil)if(teil[k]===null)delete S[k];else S[k]=teil[k];
  plane();if(PROBE)return;
  speichert++;try{const r=await fetch("/session/stand",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(teil)});if(!r.ok)throw 0}
  catch(e){zeigeFehler(Error("Der Stand ließ sich auf dem Server nicht speichern."))}
  finally{speichert--}
}
async function hole(){if(PROBE){standDa=true;return}try{const r=await fetch("/session/stand");if(r.ok){const neu=await r.json();if(speichert)return;S=neu;if(!standDa){standDa=true;schritt=erster()}plane()}}catch(e){}}
const frisch=t=>t&&Date.now()-t<12*36e5, uhr=t=>new Date(t).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
const P=()=>S.plan||{};

/* ---------- Rechnen ---------- */
const rad=Math.PI/180, komma=(x,n=1)=>Number(x).toFixed(n).replace(".",",").replace("-","−");
function lies(t,max){ // „00 42 44“, „00h42m44s“, „0.7123“, „0,7123“
  t=String(t).trim().replace(/−/g,"-").replace(",",".");const m=t.match(/\d+(\.\d+)?/g);
  if(!m||m.length>3||/[^\d\s.:+\-hmsd°'"′″]/i.test(t))return NaN;
  if(m.slice(1).some(x=>Number(x)>=60))return NaN;
  const v=m.reduce((s,x,i)=>s+Number(x)/60**i,0)*(t[0]==="-"?-1:1);return Math.abs(v)<=max?v:NaN}
function sexa(v,stunden){const s=Math.round(Math.abs(v)*3600),z=n=>String(n).padStart(2,"0");return(v<0?"−":stunden?"":"+")+z(Math.floor(s/3600))+" "+z(Math.floor(s/60)%60)+" "+z(s%60)}
function sternzeit(t,l=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LONGITUDE")){return(((18.697374558+24.06570982441908*(t/864e5-10957.5)+l/15)%24)+24)%24}
function hoehe(ra,dec,t){const b=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE")*rad,h=(sternzeit(t)-ra)*15*rad,d=dec*rad;return Math.asin(Math.sin(b)*Math.sin(d)+Math.cos(b)*Math.cos(d)*Math.cos(h))/rad}
const bisMeridian=(ra,t)=>(((ra-sternzeit(t))%24+24)%24)/1.0027379; // Stunden
function abstand(r1,d1,r2,d2){const a=Math.sin((d1-d2)*rad/2)**2+Math.cos(d1*rad)*Math.cos(d2*rad)*Math.sin((r1-r2)*15*rad/2)**2;return 2*Math.asin(Math.min(1,Math.sqrt(a)))/rad}
const rest=(soll,ist)=>(((soll-ist+90)%180)+180)%180-90;
const dauer=s=>{s=Math.max(0,Math.round(s/60));return s<60?s+" min":Math.floor(s/60)+":"+String(s%60).padStart(2,"0")+" h"};
const pixel=()=>zahl(KAM,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH")*3600;

/* Liest eine gespeicherte Sequenz so weit, wie es für den Vergleich nötig ist. */
function sequenzen(){return Object.entries(G[SKR]||{}).filter(([n,x])=>/^AGENT_SCRIPTING_SCRIPT_\d+$/.test(n)&&/new Sequence\(/.test(x.items.SCRIPT||"")).map(([n,x])=>({id:n,titel:String(x.items.NAME).replace(/^#SEQUENCE\s+/,""),text:x.items.SCRIPT.replace(/^\s*\/\/.*$/gm,"")}))}
function plansequenz(){return P().weg&&P().weg!=="serie"?sequenzen().find(s=>s.titel===P().weg):null}
function inhalt(text){const z="\\s*([+-]?[\\d.]+)\\s*",o={ziele:[],serien:[],schleife:/\.repeat\(/.test(text),flip:/\.enable_meridian_flip\(/.test(text),guiding:/\.(start_guiding|calibrate_guiding)/.test(text)};
  for(const m of text.matchAll(RegExp("\\.precise_goto\\("+z+","+z+","+z+"\\)","g")))o.ziele.push([+m[2],+m[3]]);
  for(const m of text.matchAll(RegExp("\\.slew\\("+z+","+z+"\\)","g")))o.ziele.push([+m[1],+m[2]]);
  for(const m of text.matchAll(RegExp("\\.capture_batch\\((?:\\s*\"[^\"]*\"\\s*,)?"+z+","+z+"\\)","g")))o.serien.push([+m[1],+m[2]]);
  return o}

/* ---------- Prüfpunkte ---------- */
const FIX={}; // Knöpfe an den Prüfpunkten
function liste(){const l=[];const f=(s)=>(t,u,fix,name)=>{l.push({s,t,u,fix,name})};return{l,ok:f("ok"),warn:f("warn"),nein:f("nein"),offen:f("offen")}}
const setzeZahl=(g,p,i)=>()=>zahlSetzen(g,p,i), setzeAn=(g,p,i)=>()=>schalte(g,p,i);
const gleich=(a,b)=>Math.abs(a-b)<1e-6;

function pruefPlan(){
  const c=liste(),p=P(),jetzt=Date.now();
  if(p.ra===undefined){c.offen("Noch keine Session geplant","Aus Telescopius übernommene Ziele stehen hier schon drin.");return c.l}
  const sek=p.anzahl*p.zeit;
  c.ok(p.name+": RA "+sexa(p.ra,true)+", Dec "+sexa(p.dec));
  if(!isNaN(sternzeit(jetzt))){
    const h=hoehe(p.ra,p.dec,jetzt),e=hoehe(p.ra,p.dec,jetzt+sek*1e3),t=`Jetzt ${komma(h,0)}° hoch, nach ${dauer(sek)} ${komma(e,0)}°`;
    Math.min(h,e)<15?c.nein(t,"Das Ziel steht zu tief."):Math.min(h,e)<30?c.warn(t,"Unter 30° leidet die Bildqualität deutlich."):c.ok(t);
    const m=bisMeridian(p.ra,jetzt),q=plansequenz(),flip=q&&inhalt(q.text).flip;
    if(m*3600<sek)flip?c.ok("Meridiandurchgang in "+dauer(m*3600),"Die Sequenz macht den Flip selbst."):c.warn("Meridiandurchgang in "+dauer(m*3600),p.weg==="serie"?"Die einfache Serie flippt nicht. Kürzer planen oder eine Sequenz mit Meridian Flip nehmen.":"In der Sequenz fehlt der Baustein Meridian Flip.");
    else c.ok("Kein Meridiandurchgang während der Aufnahmen");
  }
  c.ok(`${p.anzahl} Lights zu ${komma(p.zeit,p.zeit%1?1:0)} s, zusammen ${dauer(sek)}`);
  p.pa===null?c.warn("Kein Kamerawinkel geplant","Für eine zweite Nacht am selben Ziel sollte er gleich sein."):c.ok("Kamerawinkel "+komma(p.pa)+"°");
  const s=solver();
  if(s){abstand(zahl(s,"AGENT_PLATESOLVER_GOTO_SETTINGS","RA"),zahl(s,"AGENT_PLATESOLVER_GOTO_SETTINGS","DEC"),p.ra,p.dec)<.01?c.ok("Ziel im Solver eingestellt"):c.nein("Im Solver steht ein anderes Ziel","",()=>stelleEin(),"Einstellen")}
  if(p.weg==="serie"){
    const o=wert(KAM,"CCD_LOCAL_MODE","OBJECT");if(o!==undefined)o===datei(p.name)?c.ok("Objektname für die Dateien: "+o):c.warn("Objektname in INDIGO: "+(o||"leer"),"Er steht im Dateinamen.",()=>stelleEin(),"Einstellen");
  }else{
    const q=plansequenz();if(!q)c.nein("Sequenz „"+p.weg+"“ gibt es nicht mehr");
    else{const i=inhalt(q.text),link=`Mit „Ziel aus Telescopius“ oder in A1 ändern.`;
      if(!i.ziele.length)c.warn("Die Sequenz fährt kein Ziel an","Das Teleskop muss vorher auf dem Ziel stehen.");
      else i.ziele.some(z=>abstand(z[0],z[1],p.ra,p.dec)<.02)?c.ok("Sequenz enthält das geplante Ziel"):c.nein("Die Sequenz fährt ein anderes Ziel an: RA "+sexa(i.ziele[0][0],true)+", Dec "+sexa(i.ziele[0][1]),link);
      if(!i.serien.length)c.nein("Die Sequenz nimmt keine Bilder auf","In A1 den Baustein für die Aufnahmeserie ergänzen.");
      else if(i.schleife)c.warn("Die Sequenz enthält Schleifen","Anzahl der Lights bitte in A1 prüfen.");
      else i.serien.reduce((s,x)=>s+x[0],0)===p.anzahl&&i.serien.every(x=>gleich(x[1],p.zeit))?c.ok("Lights in der Sequenz stimmen"):c.nein("In der Sequenz stehen andere Lights: "+i.serien.map(x=>x[0]+" × "+x[1]+" s").join(", "),"In A1 oder hier im Plan anpassen.")}
  }
  return c.l}

function pruefGeraete(){
  const c=liste(),p=P(),s=solver();
  for(const a of [KAM,GUI,MON])if(!G[a])c.nein(a+" ist nicht geladen","In A1 auf dem Server unter Drivers einschalten.");
  if(!s)c.nein("Kein Platesolver Agent geladen");
  // Konfiguration
  const norm=t=>String(t||"").replace(/_/g," "),letzte=wert(KON,"AGENT_CONFIG_LAST_CONFIG","NAME");
  if(p.konfig&&letzte!==undefined)norm(letzte)===norm(p.konfig)?c.ok("Konfiguration „"+p.konfig+"“ geladen"):c.nein("Zuletzt geladen: "+(letzte?"„"+norm(letzte)+"“":"keine Konfiguration"),"Geplant ist „"+p.konfig+"“.",()=>frage("Konfiguration laden?","INDIGO wählt dabei Geräte und Einstellungen neu. Laufende Vorgänge vorher beenden.","Laden",()=>schalte(KON,"AGENT_CONFIG_LOAD",p.konfig)),"Laden");
  // Kamera
  const kam=gewaehlt(KAM,"FILTER_CCD_LIST");
  if(G[KAM]){
    if(!kam)c.nein("Keine Aufnahmekamera gewählt","Imager Agent, Kamera wählen.");
    else{
      eig(KAM,"FILTER_CCD_LIST").state==="Alert"?c.nein(kam+" meldet einen Fehler"):c.ok("Kamera: "+kam);
      const typ=gewaehlt(KAM,"CCD_FRAME_TYPE");if(typ)typ==="LIGHT"?c.ok("Bildtyp Light"):c.nein("Bildtyp steht auf "+typ,"",setzeAn(KAM,"CCD_FRAME_TYPE","LIGHT"),"Auf Light");
      const up=gewaehlt(KAM,"CCD_UPLOAD_MODE");if(up)up==="CLIENT"?c.nein("Bilder werden nicht auf dem Server gespeichert","Upload steht auf „Client“.",setzeAn(KAM,"CCD_UPLOAD_MODE","BOTH"),"Speichern an"):c.ok("Bilder werden auf dem Server gespeichert");
      const fo=gewaehlt(KAM,"CCD_IMAGE_FORMAT");if(fo)/^(FITS|XISF|RAW|TIFF)$/.test(fo)?c.ok("Dateiformat "+fo):c.nein("Dateiformat "+fo+" ist für Lights ungeeignet","",setzeAn(KAM,"CCD_IMAGE_FORMAT","FITS"),"Auf FITS");
      const bit=zahl(KAM,"CCD_FRAME","BITS_PER_PIXEL");if(!isNaN(bit))bit>=16?c.ok("Aufnahme mit "+bit+" Bit"):c.nein("Aufnahme nur mit "+bit+" Bit","Im Imager Agent einen RAW-16-Modus wählen.");
      const vb=zahl(KAM,"CCD_FRAME","WIDTH"),b=zahl(KAM,"CCD_INFO","WIDTH"),vh=zahl(KAM,"CCD_FRAME","HEIGHT"),h=zahl(KAM,"CCD_INFO","HEIGHT");
      if(b>0)vb>=b*.98&&vh>=h*.98?c.ok("Volles Bildfeld"):c.nein(`Nur ein Ausschnitt aktiv: ${vb} × ${vh}`,"Der Sensor hat "+b+" × "+h+" Pixel.",setzeZahl(KAM,"CCD_FRAME",{LEFT:0,TOP:0,WIDTH:b,HEIGHT:h}),"Voll");
      for(const [f,pr,n] of [["gain","CCD_GAIN","Gain"],["offset","CCD_OFFSET","Offset"]]){const v=zahl(KAM,pr,f.toUpperCase());if(p[f]!=null&&!isNaN(v))gleich(v,p[f])?c.ok(n+" "+v):c.nein(`${n} steht auf ${v}, geplant ${p[f]}`,"",setzeZahl(KAM,pr,{[f.toUpperCase()]:p[f]}),"Setzen")}
      const k=eig(KAM,"CCD_COOLER"),t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE");
      if(k){
        if(p.temp==null)c.warn(k.items.ON?`Kühlung läuft, Sensor ${komma(t)} °C`:"Keine Kühlung geplant",k.items.ON?"Im Plan steht keine Solltemperatur.":"Darks passen dann nur bei gleicher Temperatur.");
        else if(!k.items.ON)c.nein("Kühlung ist aus","Geplant sind "+komma(p.temp,0)+" °C.",kuehle,"Kühlen");
        else Math.abs(t-p.temp)<=1?c.ok(`Sensor ${komma(t)} °C, Kühlleistung ${komma(zahl(KAM,"CCD_COOLER_POWER","POWER"),0)} %`):c.offen(`Sensor ${komma(t)} °C, Ziel ${komma(p.temp,0)} °C`,"Warten, bis die Temperatur steht.",kuehle,"Neu setzen");
        const l=zahl(KAM,"CCD_X_CCD_FAN","FAN_SPEED");if(k.items.ON&&l===0)c.nein("Der Kameralüfter ist aus, obwohl gekühlt wird","",setzeZahl(KAM,"CCD_X_CCD_FAN",{FAN_SPEED:1}),"Einschalten");
      }
      const frei=zahl(KAM,"AGENT_IMAGER_DISK_USAGE","FREE"),brauch=b*h*2*(p.anzahl||0)/1048576;
      if(zahl(KAM,"AGENT_IMAGER_DISK_USAGE","TOTAL")>0)frei>brauch*1.1+500?c.ok(`Speicher frei: ${komma(frei/1024,0)} GB, nötig etwa ${komma(brauch/1024)} GB`):c.nein(`Speicher frei: ${komma(frei/1024)} GB, nötig etwa ${komma(brauch/1024)} GB`,"Alte Bilder auslagern.");
      else c.nein("Kein Speicherort für Bilder","Im Imager Agent den Ordner prüfen.");
      const br=zahl(KAM,"CCD_LENS","FOCAL_LENGTH");if(!isNaN(br))br>0?c.ok("Brennweite "+komma(br*10,0)+" mm, "+komma(pixel(),2)+"″ je Pixel"):c.warn("Keine Brennweite eingetragen","Im Lens Profile der Kamera ergänzen.");
    }
    gewaehlt(KAM,"FILTER_FOCUSER_LIST")?c.ok("Fokussierer: "+gewaehlt(KAM,"FILTER_FOCUSER_LIST")):c.nein("Kein Fokussierer gewählt","Imager Agent, Fokussierer wählen.");
    const plan=p.dither>0,d=wert(KAM,"AGENT_PROCESS_FEATURES","ENABLE_DITHERING");
    if(p.weg==="serie"&&d!==undefined)d===plan?c.ok(plan?"Dithern ist an":"Dithern ist aus, wie geplant"):c.nein(plan?"Dithern ist aus":"Dithern ist an, geplant ist aus","",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{ENABLE_DITHERING:plan}),plan?"Einschalten":"Ausschalten");
    if(p.weg==="serie"&&wert(KAM,"AGENT_PROCESS_FEATURES","PAUSE_AFTER_TRANSIT"))c.warn("Die Serie hält am Meridian an","Ohne Sequenz setzt niemand sie fort.",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{PAUSE_AFTER_TRANSIT:false}),"Ausschalten");
    if(wert(KAM,"AGENT_PROCESS_FEATURES","MACRO_MODE"))c.nein("Fokus-Bracketing ist an","Der Fokus würde sich zwischen den Bildern verstellen.",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{MACRO_MODE:false}),"Ausschalten");
  }
  // Montierung
  if(G[MON]){
    if(!gewaehlt(MON,"FILTER_MOUNT_LIST"))c.nein("Keine Montierung gewählt","Mount Agent, Montierung wählen. Bei Problemen die Baudrate prüfen.");
    else{
      c.ok("Montierung: "+(wert(MON,"MOUNT_INFO","MODEL")||gewaehlt(MON,"FILTER_MOUNT_LIST")));
      wert(MON,"MOUNT_PARK","PARKED")===true?c.nein("Montierung ist geparkt","",()=>starte(MON,"UNPARK"),"Entparken"):wert(MON,"MOUNT_TRACKING","ON")===true?c.ok("Nachführung läuft"):c.nein("Nachführung ist aus","",setzeAn(MON,"MOUNT_TRACKING","ON"),"Einschalten");
      const r=gewaehlt(MON,"MOUNT_TRACK_RATE");if(r&&r!=="SIDEREAL")c.nein("Nachführrate steht auf "+r,"",setzeAn(MON,"MOUNT_TRACK_RATE","SIDEREAL"),"Auf Sterne");
      const br=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE"),la=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LONGITUDE"),lst=zahl(MON,"MOUNT_LST_TIME","TIME");
      if(!br&&!la)c.nein("Kein Standort eingetragen","Mount Agent, Standort über die Adresse setzen.");
      else if(!isNaN(lst)){const ab=Math.abs(((lst-sternzeit(Date.now())+36)%24)-12)*60;ab<3?c.ok("Standort und Uhrzeit passen zusammen"):c.nein("Uhrzeit oder Standort stimmt nicht","Die Sternzeit weicht um "+komma(ab,0)+" min von diesem Gerät ab.")}
    }
  }
  // Solver und Verknüpfungen
  if(s){
    const ep=zahl(s,"AGENT_PLATESOLVER_HINTS","EPOCH");if(!isNaN(ep)&&ep!==2000)c.nein("Der Solver rechnet nicht in J2000","",setzeZahl(s,"AGENT_PLATESOLVER_HINTS",{EPOCH:2000}),"Auf J2000");
    an(s,"AGENT_PLATESOLVER_USE_INDEX").length?c.ok(s+" mit Sternkatalog"):c.nein("Im Solver ist kein Sternkatalog gewählt");
    if(wert(s,"AGENT_PLATESOLVER_SOLVE_IMAGES","ENABLED")===true)c.warn("Der Solver löst jedes Bild","Das kostet Rechenzeit während der Aufnahmen.",setzeAn(s,"AGENT_PLATESOLVER_SOLVE_IMAGES","DISABLED"),"Ausschalten");
  }
  for(const [a,b] of [[s,KAM],[s,MON],[KAM,GUI],[KAM,MON],[GUI,MON]])if(a&&G[a]&&wert(a,"FILTER_RELATED_AGENT_LIST",b)===false)c.nein(a+" ist nicht mit "+b+" verknüpft","",()=>schreibe("Switch",a,"FILTER_RELATED_AGENT_LIST",{[b]:true}),"Verknüpfen");
  // Guiding
  if(G[GUI]){
    const gk=gewaehlt(GUI,"FILTER_CCD_LIST");!gk?c.nein("Keine Guiding-Kamera gewählt"):gk===kam?c.nein("Guiding- und Aufnahmekamera sind dieselbe"):c.ok("Guiding-Kamera: "+gk);
    const ga=gewaehlt(GUI,"FILTER_GUIDER_LIST");ga?c.ok("Guiding-Ausgang: "+ga):c.nein("Kein Guiding-Ausgang gewählt","Guider Agent, den Ausgang der Montierung wählen.");
    if(zahl(GUI,"CCD_LENS","FOCAL_LENGTH")===0)c.warn("Brennweite des Leitrohrs fehlt","Ohne sie gibt es keine Guiding-Werte in Bogensekunden. Eintragen im Guider Agent, Lens Profile, in cm.");
  }
  return c.l}

function pruefFokus(){
  const c=liste(),a=S.af;
  gewaehlt(KAM,"FILTER_FOCUSER_LIST")?c.ok("Fokussierer: "+gewaehlt(KAM,"FILTER_FOCUSER_LIST")+", Position "+zahl(KAM,"FOCUSER_POSITION","POSITION")):c.nein("Kein Fokussierer gewählt");
  wert(MON,"MOUNT_TRACKING","ON")===true?c.ok("Nachführung läuft"):c.warn("Nachführung ist aus","",setzeAn(MON,"MOUNT_TRACKING","ON"),"Einschalten");
  if(busy(KAM)==="FOCUSING")c.offen("Autofokus läuft");
  else if(!a||!frisch(a.zeit))c.offen("Heute noch nicht fokussiert");
  else{const t=zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"),d=t-a.temp;
    c.ok(`Fokussiert um ${uhr(a.zeit)}, Position ${a.pos}`+(a.hfd>0?`, HFD ${komma(a.hfd,2)}`:""));
    if(a.temp!=null&&Math.abs(d)>=2)c.warn(`Seitdem ${komma(Math.abs(d))} °C ${d<0?"kälter":"wärmer"}`,"Am besten neu fokussieren.")}
  return c.l}
function pruefPA(){
  const c=liste(),p=S.pa;
  if(!p||!frisch(p.zeit))c.offen("Heute noch nicht ausgerichtet");
  else{const t=`Restfehler ${komma(p.fehler)}′ um ${uhr(p.zeit)}`;p.fehler<=5?c.ok(t):p.fehler<=10?c.warn(t,"Reicht für kurze Belichtungen. Besser sind unter 5′."):c.nein(t,"Bitte weiter ausrichten.")}
  return c.l}
function geloest(){const s=solver(),w=s&&eig(s,"AGENT_PLATESOLVER_WCS");return w&&w.state==="Ok"&&Number(w.items.WIDTH)>0?w.items:null}
function pruefWinkel(){
  const c=liste(),p=P(),w=geloest();
  if(p.ra===undefined){c.nein("Erst die Session planen");return c.l}
  if(busy(solver())){c.offen("Solver arbeitet");return c.l}
  const ab=w?abstand(Number(w.RA),Number(w.DEC),p.ra,p.dec):NaN;
  if(!w||ab>.5){c.offen("Das Ziel ist noch nicht angefahren",w?"Das letzte gelöste Bild zeigt eine andere Stelle.":"");return c.l}
  ab*60<=2?c.ok(`Ziel mittig, Abweichung ${komma(ab*60)}′`):c.warn(`Ziel ${komma(ab*60)}′ neben der Mitte`,"Nach dem Drehen noch einmal anfahren.");
  const ist=Number(w.ANGLE);
  if(p.pa===null)c.ok("Kein Winkel geplant, Kamera steht bei "+komma(ist%180)+"°");
  else{const r=rest(p.pa,ist);Math.abs(r)<=1?c.ok("Kamerawinkel passt"):Math.abs(r)<=3?c.warn(`Kamerawinkel noch ${komma(Math.abs(r))}° daneben`):c.nein(`Kamerawinkel noch ${komma(Math.abs(r))}° daneben`)}
  return c.l}
function kalibriert(){const v=zahl(GUI,"AGENT_GUIDER_SETTINGS","SPEED_RA");return !isNaN(v)&&v!==0}
function guidet(){return busy(GUI)&&zahl(GUI,"AGENT_GUIDER_STATS","PHASE")===0}
function rms(){const g=(a,b)=>Math.hypot(zahl(GUI,"AGENT_GUIDER_STATS",a),zahl(GUI,"AGENT_GUIDER_STATS",b)),s=g("RMSE_RA_S","RMSE_DEC_S");return s>0?{v:s,e:"″",px:s/pixel()}:{v:g("RMSE_RA","RMSE_DEC"),e:" px"}}
function pruefGuiding(){
  const c=liste(),q=plansequenz();
  gewaehlt(GUI,"FILTER_CCD_LIST")&&gewaehlt(GUI,"FILTER_GUIDER_LIST")?c.ok("Kamera und Ausgang gewählt"):c.nein("Kamera oder Ausgang fehlt","Siehe Schritt 2.");
  if(wert(MON,"MOUNT_TRACKING","ON")!==true)c.nein("Nachführung ist aus","",setzeAn(MON,"MOUNT_TRACKING","ON"),"Einschalten");
  if(kalibriert()){const seite=zahl(GUI,"AGENT_GUIDER_SETTINGS","SIDE_OF_PIER"),jetzt=zahl(GUI,"AGENT_GUIDER_MOUNT_COORDINATES","SIDE_OF_PIER");
    c.ok(`Kalibrierung vorhanden, Winkel ${komma(zahl(GUI,"AGENT_GUIDER_SETTINGS","ANGLE"),0)}°`,"Gilt, solange die Guiding-Kamera nicht gedreht oder umgebaut wurde.");
    if(seite*jetzt<0)c.warn("Kalibriert auf der anderen Seite der Montierung","INDIGO rechnet das um. Läuft Dec weg, neu kalibrieren.")}
  else c.offen("Noch keine Kalibrierung gespeichert","Mit Kalibrierung starten.");
  if(!guidet())q&&inhalt(q.text).guiding?c.ok("Die Sequenz startet das Guiding selbst"):c.offen(busy(GUI)?"Guiding wird vorbereitet":"Guiding läuft noch nicht");
  else{const n=zahl(GUI,"AGENT_GUIDER_STATS","FRAME"),r=rms();
    if(n<10)c.offen("Guiding läuft, warte auf genügend Bilder");
    else if(r.px>1.5)c.warn(`Guiding läuft, Fehler ${komma(r.v,2)}″`,"Das ist mehr als 1,5 Pixel im Bild.");
    else c.ok(`Guiding läuft, Fehler ${komma(r.v,2)}${r.e}`)}
  return c.l}
function alarme(){ // nur während der Aufnahmen
  const a=[],q=plansequenz();
  if(!nimmtAuf())return a;
  const nimmt=busy(KAM)==="EXPOSURE";
  if(nimmt&&!busy(GUI)&&!(S.haken||{})[5])a.push("Guiding läuft nicht.");
  if(nimmt&&wert(MON,"MOUNT_TRACKING","OFF")===true)a.push("Nachführung ist aus.");
  const z=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE");
  if(nimmt&&M.bildZeit&&zahl(KAM,"AGENT_IMAGER_STATS","PHASE")===3&&Date.now()-M.bildZeit>(z*1.5+90)*1e3)a.push("Seit "+dauer((Date.now()-M.bildZeit)/1e3)+" kein neues Bild.");
  if(P().temp!=null&&wert(KAM,"CCD_COOLER","ON")===true&&Math.abs(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")-P().temp)>2)a.push("Der Sensor hält die Temperatur nicht.");
  if(zahl(KAM,"AGENT_IMAGER_DISK_USAGE","FREE")<500)a.push("Der Speicher ist fast voll.");
  return a}
function pruefLauf(){
  const c=liste(),p=P(),j=Date.now();
  if(!nimmtAuf()){
    if(frisch(S.fertig)){
      c.ok("Aufnahmen beendet um "+uhr(S.fertig));
      busy(GUI)?c.offen("Guiding läuft noch","",()=>schalte(GUI,"AGENT_ABORT_PROCESS","ABORT"),"Beenden"):c.ok("Guiding ist beendet");
      wert(MON,"MOUNT_PARK","PARKED")===true?c.ok("Montierung ist geparkt"):c.offen("Montierung ist nicht geparkt","",()=>frage("Montierung parken?","Die Montierung fährt in die Parkposition. Sind Weg und Kabel frei?","Parken",()=>starte(MON,"PARK")),"Parken");
      if(eig(KAM,"CCD_COOLER"))wert(KAM,"CCD_COOLER","ON")?c.offen("Kühlung läuft noch","Erst ausschalten, wenn auch Darks fertig sind.",setzeAn(KAM,"CCD_COOLER","OFF"),"Ausschalten"):c.ok("Kühlung ist aus");
    }else c.offen("Aufnahme läuft noch nicht");
    return c.l}
  const al=alarme();al.forEach(t=>c.nein(t));if(!al.length)c.ok("Alles läuft");
  if(p.ra!==undefined){const h=hoehe(p.ra,p.dec,j),m=bisMeridian(p.ra,j)*3600;
    if(!isNaN(h))h<30?c.warn("Ziel nur noch "+komma(h,0)+"° hoch"):c.ok("Ziel "+komma(h,0)+"° hoch");
    if(m<1800)c.warn("Meridiandurchgang in "+dauer(m),plansequenz()&&inhalt(plansequenz().text).flip?"Die Sequenz macht den Flip selbst.":"Diese Aufnahme flippt nicht von selbst.")}
  pruefFokus().filter(x=>x.s==="warn"&&/Seitdem/.test(x.t)).forEach(x=>c.warn(x.t,x.u));
  return c.l}

const SCHRITTE=[
  {n:"Planung",t:"Ziel, Lights und Winkel festlegen.",f:pruefPlan},
  {n:"Geräte",t:"Alles verbunden und richtig eingestellt? Was abweicht, lässt sich hier direkt beheben.",f:pruefGeraete},
  {n:"Autofokus",t:"Auf ein Sternfeld weit über dem Horizont zeigen, dann starten.",f:pruefFokus},
  {n:"Polar Alignment",t:"Achse der Montierung auf den Himmelspol ausrichten.",f:pruefPA},
  {n:"Ziel und Kamerawinkel",t:"Ziel anfahren, Kamera von Hand drehen, neu messen, bis der Winkel passt.",f:pruefWinkel},
  {n:"Guiding",t:"Mit Kalibrierung starten, wenn die Guiding-Kamera gedreht oder umgebaut wurde. Sonst genügt der Start ohne.",f:pruefGuiding},
  {n:"Aufnahme",t:"Starten und überwachen.",f:pruefLauf}];
const Zeichen={ok:"✓",warn:"!",nein:"✕",offen:"○",weg:"–"};
function status(i){
  if(!offen)return"offen";
  if(i<6&&frisch((S.haken||{})[i]))return"weg";
  const l=SCHRITTE[i].f().map(x=>x.s);return["nein","offen","warn"].find(s=>l.includes(s))||"ok"}
function erster(){for(let i=0;i<6;i++)if(!["ok","warn","weg"].includes(status(i)))return i;return 6}
const offene=()=>SCHRITTE.slice(0,6).map((s,i)=>[i,status(i)]).filter(x=>x[1]==="nein"||x[1]==="offen").map(x=>`${x[0]+1}. ${SCHRITTE[x[0]].n}`);

/* ---------- Handlungen ---------- */
const datei=n=>String(n).replace(/[\\/:*?"<>|%']/g," ").trim().replace(/\s+/g,"_")||"Ziel";
async function kuehle(){await zahlSetzen(KAM,"CCD_TEMPERATURE",{TEMPERATURE:P().temp}).catch(()=>{});if(!wert(KAM,"CCD_COOLER","ON"))await schalte(KAM,"CCD_COOLER","ON")}
const serie=()=>({COUNT:P().anzahl,EXPOSURE:P().zeit,FRAMES_TO_SKIP_BEFORE_DITHER:P().dither>0?P().dither-1:-1});
async function stelleEin(){
  const p=P(),s=solver();if(nimmtAuf())throw Error("Während der Aufnahme wird nichts verstellt.");
  if(s)await zahlSetzen(s,"AGENT_PLATESOLVER_GOTO_SETTINGS",{RA:p.ra,DEC:p.dec});
  if(p.weg==="serie"&&G[KAM]){
    if(eig(KAM,"CCD_LOCAL_MODE"))await schreibe("Text",KAM,"CCD_LOCAL_MODE",{OBJECT:datei(p.name)});
    await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",serie());
    await schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{ENABLE_DITHERING:p.dither>0});
  }}
async function fokussiere(){
  const b=eig(KAM,"AGENT_IMAGER_BATCH").items,alt={COUNT:b.COUNT,EXPOSURE:b.EXPOSURE};
  await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:1,EXPOSURE:Number(S.afzeit||3)});vorFokus=alt;await starte(KAM,"FOCUSING")}
async function fahreAn(){const p=P(),s=solver();await zahlSetzen(s,"AGENT_PLATESOLVER_GOTO_SETTINGS",{RA:p.ra,DEC:p.dec});await starte(s,"PRECISE_GOTO")}
async function nimmAuf(){
  const q=plansequenz();await speichere({fertig:null});M.bildZeit=Date.now();
  if(P().weg==="serie"){await stelleEin();await starte(KAM,"EXPOSURE")}
  else if(q)await schalte(SKR,"AGENT_SCRIPTING_EXECUTE_SCRIPT",q.id);
  else throw Error("Die geplante Sequenz gibt es nicht mehr.")}
let nachFrage=null;
function frage(titel,text,ja,tun){const d=$("#frage");d.querySelector("h2").textContent=titel;d.querySelector("p").textContent=text;$("#ja").textContent=ja;nachFrage=tun;d.showModal()}
function tu(f){fehler="";try{Promise.resolve(f()).catch(zeigeFehler)}catch(e){zeigeFehler(e)}plane()}

/* ---------- Anzeige ---------- */
let geplant=false;function plane(){if(!geplant){geplant=true;setTimeout(()=>{geplant=false;zeige()},40)}}
function setze(el,h){if(el._h!==h){el._h=h;el.innerHTML=h}}
const sicher=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const zeile=(w,t,k="")=>`<div><b class="${k}">${w}</b>${t}</div>`;
const PHASE={"-2":"Ignoriert","-1":"Vorschau",0:"Guiding",1:"Vorbereitung",2:"Dec-Spiel wird entfernt",3:"RA-Spiel wird entfernt",4:"Kalibrierung Nord",5:"Kalibrierung Süd",6:"Kalibrierung West",7:"Kalibrierung Ost",8:"Gescheitert",9:"Beendet"};
const BILDPHASE=["Bereit","Filterwechsel","Autofokus","Belichtung","Dithern","Warten","Rotation","Schwenk","Kalibrierung"];
function live(){
  const p=P(),n=x=>isNaN(x)?"–":x;
  if(schritt===2){const l=busy(KAM)==="FOCUSING",d=zahl(KAM,"AGENT_IMAGER_STATS","BEST_FOCUS_DEVIATION"),h=zahl(KAM,"AGENT_IMAGER_STATS","HFD");return`<div class="werte">${zeile(n(zahl(KAM,"FOCUSER_POSITION","POSITION")),"Position")}${zeile(h>0?komma(h,2):"–","HFD in Pixel")}${zeile(isNaN(zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"))?"–":komma(zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"))+" °C","Temperatur am Fokussierer")}${l?zeile("läuft","Autofokus","mittel"):""}</div>`}
  if(schritt===4){const w=geloest();if(!w||p.ra===undefined)return"";const ist=Number(w.ANGLE);
    if(p.pa===null||abstand(Number(w.RA),Number(w.DEC),p.ra,p.dec)>.5)return`<div class="werte">${zeile(komma(ist%180)+"°","zuletzt gelöst")}</div>`;
    const r=rest(p.pa,ist),v=M.davor==null?null:rest(p.pa,M.davor);let t="180° Unterschied sind schon herausgerechnet.";
    if(v!==null&&Math.abs(Math.abs(v)-Math.abs(r))>.3)t=Math.abs(r)<Math.abs(v)?"Richtige Richtung, seit der letzten Messung besser.":"Seit der letzten Messung schlechter. Bitte andersherum drehen.";
    return`<div class="werte">${zeile(Math.abs(r)<=1?"Passt":komma(Math.abs(r))+"°",Math.abs(r)<=1?"Kamerawinkel":"noch drehen",Math.abs(r)<=1?"gut":Math.abs(r)<=3?"mittel":"schlecht")}${zeile(komma((p.pa%180+180)%180)+"°","Soll")}${zeile(komma(ist%180)+"°","gemessen")}</div><p>${t}</p>`}
  if(schritt===5&&busy(GUI)){const r=rms(),ph=zahl(GUI,"AGENT_GUIDER_STATS","PHASE");return`<div class="werte">${zeile(PHASE[ph]||"–","Phase")}${ph===0?zeile(komma(r.v,2)+r.e,"Fehler gesamt",r.px>1.5?"schlecht":r.px>1?"mittel":"gut"):""}${zeile(n(zahl(GUI,"AGENT_GUIDER_STATS","FRAME")),"Bilder")}${zeile(komma(zahl(GUI,"AGENT_GUIDER_STATS","SNR")||0,0),"Signal zu Rauschen")}</div>`}
  if(schritt===6&&nimmtAuf()){
    const st=i=>zahl(KAM,"AGENT_IMAGER_STATS",i),r=rms(),seq=sequenz();let kopf;
    if(seq){const e=zahl(SKR,"SEQUENCE_STATE","EXPOSURE"),t=zahl(SKR,"SEQUENCE_STATE","EXPOSURE_TOTAL");kopf=`<progress max="${t||1}" value="${e||0}"></progress><div class="werte">${zeile(dauer(e),"belichtet von "+dauer(t))}${zeile(uhr(Date.now()+(t-e)*1e3),"frühestens fertig")}`}
    else{const f=st("FRAME"),a=st("FRAMES"),b=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE"),re=Math.max(0,a-f)*b+(st("EXPOSURE")||0);kopf=`<progress max="${a||1}" value="${Math.max(0,f-1)}"></progress><div class="werte">${zeile(f+" / "+a,"Bild")}${zeile(uhr(Date.now()+re*1e3),"frühestens fertig")}`}
    return kopf+zeile(BILDPHASE[st("PHASE")]||"–",st("PHASE")===3?"noch "+Math.ceil(st("EXPOSURE"))+" s":"Phase")+(busy(GUI)?zeile(komma(r.v,2)+r.e,"Guiding-Fehler",r.px>1.5?"schlecht":r.px>1?"mittel":"gut"):"")+(eig(KAM,"CCD_TEMPERATURE")?zeile(komma(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"))+" °C","Sensor"):"")+zeile(komma(zahl(KAM,"AGENT_IMAGER_DISK_USAGE","FREE")/1024,0)+" GB","Speicher frei")+"</div>"}
  return""}
function aktionen(){
  const s=solver(),k=(t,n,c="",aus=false)=>`<button data-t="${t}" class="${c}" ${aus?"disabled":""}>${n}</button>`,belegt=nimmtAuf();
  if(schritt===2)return busy(KAM)==="FOCUSING"?k("abkam","Autofokus abbrechen","stopp"):`<label class="feld">Belichtung in Sekunden<select id="afzeit">${[1,2,3,4,5,8,10].map(x=>`<option${x==(S.afzeit||3)?" selected":""}>${x}</option>`).join("")}</select></label>`+k("fokus","Autofokus starten","haupt",belegt||!!busy(KAM)||!gewaehlt(KAM,"FILTER_FOCUSER_LIST"));
  if(schritt===3)return`<a class="knopf haupt" href="/pa?session${PROBE?"&probe":""}">Polar Alignment öffnen</a>`;
  if(schritt===4){if(s&&busy(s))return k("absol","Abbrechen","stopp");const aus=belegt||!s||P().ra===undefined||!!busy(KAM);return k("ziel",geloest()?"Ziel erneut anfahren":"Ziel anfahren",geloest()?"":"haupt",aus)+k("messen","Winkel messen",geloest()?"haupt":"",aus)}
  if(schritt===5)return busy(GUI)?k("abgui","Guiding beenden","stopp",belegt):k("guiden","Ohne Kalibrierung starten",kalibriert()?"haupt":"",!kalibriert())+k("kalib","Mit Kalibrierung starten",kalibriert()?"":"haupt");
  if(schritt===6)return belegt?k("abauf","Aufnahme abbrechen","stopp"):k("auf","Aufnahme starten","haupt",P().ra===undefined||!!busy(KAM));
  return""}
const T={
  fokus:fokussiere, messen:()=>starte(solver(),"SOLVE"), kalib:()=>starte(GUI,"CALIBRATION_AND_GUIDING"), guiden:()=>starte(GUI,"GUIDING"),
  abkam:()=>schalte(KAM,"AGENT_ABORT_PROCESS","ABORT"), absol:()=>schalte(solver(),"AGENT_ABORT_PROCESS","ABORT"), abgui:()=>schalte(GUI,"AGENT_ABORT_PROCESS","ABORT"),
  ziel:()=>frage("Ziel anfahren?",`Die Montierung fährt zu ${P().name}, löst ein Bild und zentriert.\nSind Weg und Kabel frei?`,"Montierung bewegen",fahreAn),
  auf:()=>{const o=offene(),q=plansequenz();frage("Aufnahme starten?",(o.length?"Noch offen:\n"+o.join("\n")+"\n\n":"Alle Schritte sind erledigt.\n\n")+(P().weg==="serie"?`${P().anzahl} Lights zu ${P().zeit} s von ${P().name}.`:`Sequenz „${P().weg}“. Sie kann die Montierung bewegen.`),o.length?"Trotzdem starten":"Starten",nimmAuf)},
  abauf:()=>frage("Aufnahme abbrechen?","Das laufende Bild geht verloren. Das Guiding läuft weiter.","Abbrechen",()=>sequenz()?schalte(SKR,"AGENT_ABORT_PROCESS","ABORT"):schalte(KAM,"AGENT_ABORT_PROCESS","ABORT")),
  vor:()=>{schritt=Math.min(6,schritt+1);scrollTo(0,0)}, zurueck:()=>{schritt=Math.max(0,schritt-1);scrollTo(0,0)},
  weg:()=>{const h={...S.haken||{}};if(frisch(h[schritt]))delete h[schritt];else{h[schritt]=Date.now();T.vor()}return speichere({haken:h})}};

/* Formular: nur füllen, solange niemand darin tippt. */
let schmutzig=false,gefuellt="";
function formular(){
  const f=$("#plan"),p=P(),wahl=(el,l,ist)=>{const h=l.map(([v,n])=>`<option value="${sicher(v)}">${sicher(n)}</option>`).join("");if(el._h!==h){const alt=el.value;setze(el,h);el.value=schmutzig?alt:ist;if(el.selectedIndex<0)el.selectedIndex=0}};
  wahl(f.konfig,[["","nicht prüfen"],...Object.keys((eig(KON,"AGENT_CONFIG_LOAD")||{items:{}}).items).map(n=>[n,n])],p.konfig||"");
  wahl(f.weg,[["serie","einfache Serie"],...sequenzen().map(s=>[s.titel,"Sequenz „"+s.titel+"“"])],p.weg||"serie");
  const g=zahl(KAM,"CCD_GAIN","GAIN"),o=zahl(KAM,"CCD_OFFSET","OFFSET"),key=JSON.stringify([p,isNaN(g),f.konfig._h,f.weg._h]);
  if(schmutzig||key===gefuellt||!standDa)return;gefuellt=key;
  const t=v=>v==null?"":String(v).replace(".",",");
  f.elements.name.value=p.name||"";f.ra.value=p.ra===undefined?"":sexa(p.ra,true);f.dec.value=p.dec===undefined?"":sexa(p.dec);f.pa.value=t(p.pa);
  f.anzahl.value=p.anzahl||60;f.zeit.value=t(p.zeit||120);f.dither.value=p.dither??1;f.temp.value=t(p.temp);f.gain.value=t(p.gain??(isNaN(g)?null:g));f.offset.value=t(p.offset??(isNaN(o)?null:o));f.konfig.value=p.konfig||"";f.weg.value=p.weg||"serie"}
$("#plan").oninput=()=>{schmutzig=true;$("#formfehler").textContent=""};
$("#plan").onsubmit=e=>{e.preventDefault();const f=e.target,z=(n,von,bis,leer)=>{const t=f[n].value.trim().replace(",",".").replace("−","-");if(!t&&leer)return null;const v=Number(t);if(t===""||!isFinite(v)||v<von||v>bis)throw Error("Bitte prüfen: "+f[n].parentNode.firstChild.textContent);return v};
  try{
    const ra=lies(f.ra.value,24),dec=lies(f.dec.value,90);if(isNaN(ra)||ra<0)throw Error("Bitte prüfen: RA, zum Beispiel 00 42 44");if(isNaN(dec))throw Error("Bitte prüfen: Dec, zum Beispiel +41 16 08");
    const alt=P(),nah=(a,b)=>a!==undefined&&Math.abs(a-b)<1/3600; // gerundete Anzeige darf genaue Werte nicht verschlechtern
    const plan={name:f.elements.name.value.trim()||"Ohne Namen",ra:nah(alt.ra,ra)?alt.ra:ra%24,dec:nah(alt.dec,dec)?alt.dec:dec,pa:z("pa",-360,360,true),anzahl:Math.round(z("anzahl",1,9999)),zeit:z("zeit",.001,3600),dither:Number(f.dither.value),temp:z("temp",-50,40,true),gain:z("gain",0,1e5,true),offset:z("offset",0,1e5,true),konfig:f.konfig.value,weg:f.weg.value};
    schmutzig=false;tu(async()=>{await speichere({plan});await stelleEin()});
  }catch(x){$("#formfehler").textContent=x.message}};

function zeige(){
  const da=offen&&Date.now()-geladen>1200,st=SCHRITTE.map((s,i)=>status(i));
  setze($("nav"),SCHRITTE.map((s,i)=>`<button data-s="${i}" ${i===schritt?'aria-current="step"':""} aria-label="${i+1}. ${s.n}"><span class="z ${st[i]}">${Zeichen[st[i]]}</span><span>${i+1}. ${s.n}<small>${{ok:"erledigt",warn:"mit Hinweis",nein:"Problem",offen:"offen",weg:"übersprungen"}[i===6&&nimmtAuf()&&st[6]!=="nein"?"":st[i]]||"läuft"}</small></span></button>`).join(""));
  const s=SCHRITTE[schritt],al=[...(offen?[]:["Keine Verbindung zu INDIGO ("+HOST+"). Ich versuche es weiter."]),...(schritt===6?[]:alarme()),...(fehler?[fehler]:[])];
  $("#alarm").hidden=!al.length;setze($("#alarm"),al.map(sicher).join("<br>"));
  $("#titel").textContent=(schritt+1)+". "+s.n;$("#text").textContent=s.t;
  $("#plan").hidden=schritt!==0;formular();
  setze($("#live"),offen?live():"");
  const l=da?s.f():[];
  l.forEach((x,i)=>{FIX[i]=x.fix});
  setze($("#punkte"),l.length?l.map((x,i)=>`<li><span class="z ${x.s}">${Zeichen[x.s]}</span><span>${sicher(x.t)}${x.u?`<small>${sicher(x.u)}</small>`:""}</span>${x.fix?`<button data-f="${i}" ${nimmtAuf()?"disabled":""}>${x.name}</button>`:""}</li>`).join(""):"<li><span></span><span>Lese Werte aus INDIGO …</span></li>");
  if(!document.activeElement||document.activeElement.id!=="afzeit")setze($("#aktionen"),da?aktionen():"");
  $("#logbox").hidden=schritt!==6||!log.length;setze($("#log"),log.map(x=>`<li>${uhr(x.z)} ${sicher(x.t)}</li>`).join(""));
  const gut=["ok","warn","weg"].includes(st[schritt]);
  setze($("#leiste"),(schritt?'<button data-t="zurueck">Zurück</button>':"")+(schritt<6?`${schritt&&(!gut||st[schritt]==="weg")?`<button data-t="weg">${st[schritt]==="weg"?"Doch prüfen":"Überspringen"}</button>`:""}<button data-t="vor" class="${gut?"haupt":""}">Weiter</button>`:""));
}
document.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;
  if(b.dataset.s){schritt=Number(b.dataset.s);fehler="";plane()}
  else if(b.dataset.f&&FIX[b.dataset.f])tu(FIX[b.dataset.f]);
  else if(b.dataset.t)tu(T[b.dataset.t])});
document.addEventListener("change",e=>{if(e.target.id==="afzeit"){speichere({afzeit:Number(e.target.value)});e.target.blur()}});
$("#nein").onclick=()=>$("#frage").close();
$("#ja").onclick=()=>{$("#frage").close();const f=nachFrage;nachFrage=null;if(f)tu(f)};
$("#neu").onclick=()=>frage("Neue Session beginnen?","Erledigte und übersprungene Schritte werden zurückgesetzt. Der Plan bleibt stehen, an INDIGO ändert sich nichts.","Neu beginnen",()=>{schritt=0;return speichere({haken:null,af:null,pa:null,fertig:null})});
const E=(()=>{try{return JSON.parse(localStorage.getItem("pa"))||{}}catch(e){return{}}})(),nacht=()=>document.body.classList.toggle("nacht",!!E.nacht);
nacht();$("#nacht").onclick=()=>{E.nacht=!E.nacht;try{localStorage.setItem("pa",JSON.stringify(E))}catch(e){}nacht()};
$("#probe").hidden=!PROBE;
setInterval(plane,1000);setInterval(()=>{if(!schmutzig)hole()},5000);
function los(){hole().then(()=>{verbinde();setTimeout(()=>{if(schritt===0)schritt=erster();plane()},1500)});zeige()}
if(PROBE){const s=document.createElement("script");s.src="/probe.js";s.onload=los;document.head.append(s)}else los();
