// SPDX-License-Identifier: GPL-3.0-only
/* Grundlagen der Session: Verbindung zu INDIGO, Stand auf dem Server, Prüfpunkte. session.js liefert zeige(), geaendert() und bereit(). */
"use strict";
const $=s=>document.querySelector(s), Q=new URLSearchParams(location.search), PROBE=Q.has("probe");
const D=document.documentElement.dataset, HOST=Q.get("indigo")||(D.host||location.hostname)+":"+D.port;
const KAM="Imager Agent", GUI="Guider Agent", MON="Mount Agent", SKR="Scripting Agent", KON="Configuration Agent";
const SOLVER=["Platesolver Agent","Astrometry Agent","ASTAP Agent"], AGENTEN=[KAM,GUI,MON,SKR,KON,...SOLVER];
const GERAET=["INFO","CONNECTION"]; // dazu alles mit AUX_: davon lebt die Powerbox, sie gehört zu keinem Agenten. Der Rest der Geräte dient nur den „Weiteren Einstellungen“
const G={}, grenze={}, hoechst={}; let ws, offen=false, geladen=0;
let S={}, standDa=false;                       // S: Stand der Session, liegt auf dem Server und gilt für alle Geräte
const log=[];
let fehler="";

/* ---------- INDIGO ---------- */
function verbinde(){
  ws=PROBE?new Probe():new WebSocket("ws://"+HOST);
  ws.onopen=()=>{offen=true;geladen=Date.now();ws.send(JSON.stringify({getProperties:{version:512,client:"Waid"}}));plane()};
  ws.onclose=()=>{offen=false;for(const k in G)delete G[k];plane();setTimeout(verbinde,2000)};
  ws.onmessage=e=>{KONTAKT.indigo=Date.now();const m=liesNachricht(e.data);if(m)empfange(m)};
}
/* Einen ungültigen Messwert schreibt INDIGO als nan oder inf, das ist kein JSON. Er gilt dann als unbekannt, der Rest der Nachricht zählt. */
function liesNachricht(t){for(const x of[t,String(t).replace(/("(?:value|target|min|max|step)"\s*:\s*)[-+]?(?:nan|inf(?:inity)?)\b(?:\([^)]*\))?/gi,"$1null")])try{return JSON.parse(x)}catch(e){}return null}
function melde(t){if(t&&typeof meldung==="function")meldung(String(t));if(!t||log[0]&&log[0].t===t)return;log.unshift({z:Date.now(),t:String(t)});log.length=Math.min(log.length,12)}
function empfange(m){
  for(const k in m){const p=m[k];
    if(k==="message"){melde(typeof p==="string"?p:p&&p.message);continue}
    if(k==="deleteProperty"){if(G[p.device]){if(p.name)delete G[p.device][p.name];else delete G[p.device]}continue}
    if(!/^(def|set)\w+Vector$/.test(k))continue;const nah=AGENTEN.includes(p.device)||GERAET.includes(p.name)||p.name.startsWith("AUX_");if(!nah&&/BLOB/.test(k))continue;
    if(nah&&p.message)melde(p.message);
    const g=G[p.device]||(G[p.device]={}), alt=g[p.name];
    if(k[0]==="s"&&!alt)continue;
    if(k[0]==="d")for(const i of p.items||[])if("min" in i)(grenze[p.device+"/"+p.name]||(grenze[p.device+"/"+p.name]={}))[i.name]=Number(i.min??NaN);
    if(k[0]==="d")for(const i of p.items||[])if("max" in i)(hoechst[p.device+"/"+p.name]||(hoechst[p.device+"/"+p.name]={}))[i.name]=Number(i.max??NaN);
    const vor=alt?{state:alt.state,items:{...alt.items}}:null, neu=k[0]==="s"?alt:{items:{},soll:{},nr:0};
    if(p.state)neu.state=p.state;
    neu.nr++;
    for(const i of p.items||[])if("value" in i||k[0]==="d")neu.items[i.name]=i.value;
    for(const i of p.items||[])if("target" in i)neu.soll[i.name]=Number(i.target??NaN);
    if(k[0]==="d")Object.assign(neu,{art:k.slice(3,-6),label:p.label||"",perm:p.perm||"",regel:p.rule||""}); // so stellt sich die Eigenschaft vor
    if(k[0]==="d")neu.namen=Object.fromEntries((p.items||[]).map(i=>[i.name,String(i.label||"").trim()]));
    g[p.name]=neu;
    if(vor&&nah)geaendert(p.device,p.name,vor,neu);
  }
  plane();
}
const eig=(g,p)=>G[g]&&G[g][p], wert=(g,p,i)=>{const x=eig(g,p);return x&&x.items[i]}, zahl=(g,p,i)=>{const v=wert(g,p,i);return v===undefined||v===null||v===""?NaN:Number(v)};
const an=(g,p)=>{const x=eig(g,p);return x?Object.keys(x.items).filter(k=>x.items[k]===true):[]};
const gewaehlt=(g,p)=>an(g,p).find(k=>k!=="NONE"), solver=()=>SOLVER.find(s=>eig(s,"AGENT_START_PROCESS"));
const busy=g=>{const x=eig(g,"AGENT_START_PROCESS");return x&&x.state==="Busy"?(an(g,"AGENT_START_PROCESS")[0]||"?"):""};
const imGuiding=()=>busy(GUI)!=="PREVIEW_1"&&busy(GUI); // ein einzelnes Bild zum Fokussieren ist kein Guiding
/* INDIGO setzt PARKED schon beim Losfahren. Geparkt ist die Montierung erst, wenn die Fahrt zu Ende ist. */
const geparkt=()=>{const x=eig(MON,"MOUNT_PARK");return!!x&&x.state!=="Busy"&&x.items.PARKED===true};
const sequenz=()=>{const x=eig(SKR,"SEQUENCE_STATE");return !!x&&x.state==="Busy"};
const lights=()=>["LIGHT",undefined].includes(gewaehlt(KAM,"CCD_FRAME_TYPE"));
const nimmtAuf=()=>["EXPOSURE","STREAMING"].includes(busy(KAM))||sequenz();
/* Eine Serie Flats, Flatdarks, Darks oder Biases läuft. */
/* Es entstehen Kalibrierbilder, als einfache Serie oder in einer Sequenz. */
const kalLauf=()=>nimmtAuf()&&!lights();
const kalSerie=()=>nimmtAuf()&&!sequenz()&&!lights(), bildart=()=>KAL.ARTEN[gewaehlt(KAM,"CCD_FRAME_TYPE")]||{n:"Kalibrierbilder"};
/* Schreibt und wartet, bis INDIGO geantwortet hat. Steht der Wert schon so da, schweigt INDIGO, denn es meldet nur Änderungen. */
const stehtSchon=(y,items)=>!!y&&y.state==="Ok"&&Object.entries(items).every(([n,v])=>typeof v==="number"?Math.abs(Number(y.items[n])-v)<1e-6:y.items[n]===v);
function schreibe(art,g,p,items){
  const x=eig(g,p);if(!offen||!x)return Promise.reject(Error(g+" bietet "+p+" nicht an."));
  const nr=x.nr;ws.send(JSON.stringify({["new"+art+"Vector"]:{device:g,name:p,items:Object.entries(items).map(([name,value])=>({name,value}))}}));
  return new Promise((gut,schlecht)=>{const t0=Date.now(),t=setInterval(()=>{const y=eig(g,p);
    if(y&&y.nr>nr&&y.state!=="Alert"){clearInterval(t);gut()}
    else if(y&&y.nr>nr){clearInterval(t);schlecht(Error("INDIGO hat die Änderung abgelehnt. "+(log[0]?log[0].t:"")))}
    else if(Date.now()-t0>1000&&stehtSchon(y,items)){clearInterval(t);gut()}
    else if(Date.now()-t0>8000){clearInterval(t);schlecht(Error("INDIGO hat auf "+p+" nicht geantwortet."))}},50)});
}
const zahlSetzen=(g,p,i)=>schreibe("Number",g,p,i), schalte=(g,p,i)=>schreibe("Switch",g,p,{[i]:true}), starte=(g,was)=>schalte(g,"AGENT_START_PROCESS",was);

function zeigeFehler(e){fehler=e.message||String(e);plane()}

/* ---------- Antwortet Waid noch? ---------- */
/* Fällt das WLAN aus oder am Teleskop der Strom, merkt der Browser am WebSocket lange nichts und die alten Werte blieben stehen. Der Stand wird
   aber alle 5 s geholt: Bleibt die Antwort aus, ist die Verbindung weg. wach verhindert falschen Alarm, wenn das iPad gerade aufwacht. */
const STILL=15e3;
const KONTAKT={waid:Date.now(),indigo:Date.now(),takt:Date.now(),wach:0,weg:0,
  pruefe(jetzt=Date.now()){if(jetzt-this.takt>5e3)this.wach=jetzt;this.takt=jetzt;if(!this.weg&&jetzt-Math.max(this.waid,this.wach)>STILL)this.weg=this.waid},
  /* Waid hat geantwortet. Gibt zurück, ob auch INDIGO neu verbunden werden muss: Nach einer Lücke kann der alte WebSocket tot sein, ohne es zu melden. */
  da(jetzt=Date.now()){const tot=jetzt-this.waid>STILL&&jetzt-this.indigo>STILL;this.waid=jetzt;this.weg=0;return tot},
  text(jetzt=Date.now()){return this.weg?[`Keine Verbindung zu Waid seit ${uhr(this.weg)}. `+(!offen?"":jetzt-this.indigo>STILL?"Die angezeigten Werte sind veraltet. ":"INDIGO antwortet noch. ")+"Ich versuche es weiter."]:[]}};
function verbindeNeu(){if(!offen)return;ws.onopen=ws.onmessage=ws.onclose=null;try{ws.close()}catch(e){}offen=false;for(const k in G)delete G[k];plane();verbinde()}
/* ---------- Stand der Session ---------- */
let speichert=0;
async function speichere(teil){
  for(const k in teil)if(teil[k]===null)delete S[k];else S[k]=teil[k];
  plane();if(PROBE)return;
  speichert++;try{const r=await fetch("/session/stand",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(teil)});if(!r.ok)throw 0}
  catch(e){zeigeFehler(Error("Der Stand ließ sich auf dem Server nicht speichern."))}
  finally{speichert--}
}
/* Nach einer Installation läuft in offenen Seiten noch die alte Version. Gefragt wird, sobald nichts mehr fährt und kein Fenster offen ist. */
let version="",versionFrage=0;
function pruefeVersion(v){
  if(!v)return;if(!version)version=v;
  if(v===version||schmutzig||Date.now()<versionFrage||document.querySelector("dialog[open]")||MONT.arbeitet()||fahrt||paFaehrt||paMisst()||PA.schleife||NULLEN.aktiv())return;
  versionFrage=Date.now()+6e5;
  frage("Neue Version von Waid","Waid wurde aktualisiert. Diese Seite arbeitet noch mit der alten Version.","Neu laden",()=>location.reload())}
/* nurKontakt: Solange im Plan etwas eingetippt und nicht gespeichert ist, wird nur nachgesehen, ob Waid antwortet. */
async function hole(nurKontakt=false){if(PROBE){standDa=true;return}const ab=new AbortController(),t=setTimeout(()=>ab.abort(),1e4);
  try{const r=await fetch("/session/stand",{signal:ab.signal});if(KONTAKT.da())verbindeNeu();if(nurKontakt)return;if(r.status===401){location.href="/anmelden";return}pruefeVersion(r.headers.get("X-Waid"));if(r.ok){const neu=await r.json();if(speichert)return;S=neu;if(!standDa){standDa=true;bereit()}plane()}}catch(e){}finally{clearTimeout(t)}}
const frisch=t=>t&&Date.now()-t<12*36e5, uhr=t=>new Date(t).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
const P=()=>S.plan||{};

/* ---------- Kleinigkeiten ---------- */
const rad=Math.PI/180, komma=(x,n=1)=>Number(x).toFixed(n).replace(/^-(?=[0.]+$)/,"").replace(".",",").replace("-","−");
const dauer=s=>{s=Math.max(0,Math.round(s/60));return s<60?s+" min":Math.floor(s/60)+":"+String(s%60).padStart(2,"0")+" h"};
/* LATITUDE oder LONGITUDE in Grad. Ohne verbundene Montierung gilt der Standort, der im Mount Agent gespeichert ist. 0° N, 0° O heißt dort: nicht gesetzt. */
function standort(i){const a=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES",i),g=n=>zahl(MON,"GEOGRAPHIC_COORDINATES",n);return!isNaN(a)?a:g("LATITUDE")||g("LONGITUDE")?g(i):NaN}
function sternzeit(t,l=standort("LONGITUDE")){return(((18.697374558+24.06570982441908*(t/864e5-10957.5)+l/15)%24)+24)%24}
const datei=n=>String(n).replace(/[\\/:*?"<>|%']/g," ").trim().replace(/\s+/g,"_")||"Ziel";
const pixel=()=>zahl(KAM,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH")*3600;

/* ---------- Filter ---------- */
/* Das gewählte Filterrad oder null. Ohne Filterrad gibt es in der Planung keine Filter und keine Prüfung dazu, der gespeicherte Filter kommt mit ihm wieder. */
const filterrad=()=>gewaehlt(KAM,"FILTER_WHEEL_LIST")||null;
/* Namen aus dem Filterrad im Imager Agent, als [Platz, Name]. INDIGO trägt den gewählten als FILTER in jedes Bild ein. */
function filterListe(){const x=gewaehlt(KAM,"FILTER_WHEEL_LIST")&&eig(KAM,"AGENT_WHEEL_FILTER"),l=x?Object.keys(x.items).map(i=>[i,(x.namen||{})[i]||""]).filter(([,n])=>n):[],eigen=l.filter(([,n])=>!/^Filter #?\d+$/.test(n));return eigen.length?eigen:l}
const filterJetzt=()=>{const x=gewaehlt(KAM,"FILTER_WHEEL_LIST")&&eig(KAM,"AGENT_WHEEL_FILTER"),i=x&&an(KAM,"AGENT_WHEEL_FILTER")[0];return i?(x.namen||{})[i]||"":""};
function stelleFilter(name){const f=filterListe().find(([,n])=>n===name);if(!f)throw Error("Das Filterrad in INDIGO kennt keinen Filter „"+name+"“.");return schalte(KAM,"AGENT_WHEEL_FILTER",f[0])}
/* Verbundene Filterräder, solange im Imager Agent keines gewählt ist. */
const freieRaeder=()=>gewaehlt(KAM,"FILTER_WHEEL_LIST")?[]:Object.keys((eig(KAM,"FILTER_WHEEL_LIST")||{items:{}}).items).filter(n=>n!=="NONE");
const RAD="rad:",radWahl=()=>freieRaeder().map(n=>[RAD+n,"„"+n+"“ auswählen"]),ohneRad=()=>freieRaeder().length?"kein Filterrad gewählt":"kein Filterrad verbunden";
function nimmRad(name){if(nimmtAuf())throw Error("Während der Aufnahme lässt sich das Filterrad nicht wählen.");return schalte(KAM,"FILTER_WHEEL_LIST",name)}
const frageFilter=name=>frage("Filter „"+name+"“ eingesetzt?","INDIGO trägt den Namen in jedes Bild ein, kann aber nicht prüfen, welcher Filter wirklich vor der Kamera sitzt. Nach dem Wechsel neu fokussieren.","Ist eingesetzt",()=>stelleFilter(name));

/* ---------- Prüfpunkte ---------- */
const FIX={}; // Knöpfe an den Prüfpunkten
function liste(){const l=[];const f=(s)=>(t,u,fix,name)=>{l.push({s,t,u,fix,name})};return{l,ok:f("ok"),warn:f("warn"),nein:f("nein"),offen:f("offen")}}
const setzeZahl=(g,p,i)=>()=>zahlSetzen(g,p,i), setzeAn=(g,p,i)=>()=>schalte(g,p,i);
const gleich=(a,b)=>Math.abs(a-b)<1e-6;

/* Kamera prüfen. art ist LIGHT, FLAT, DARKFLAT, DARK oder BIAS, p enthält den Plan und die Anzahl der Bilder. */
function pruefKamera(c,p,art="LIGHT",kachel=false){
  const kam=gewaehlt(KAM,"FILTER_CCD_LIST"),licht=art==="LIGHT",flat=art==="FLAT"||art==="DARKFLAT";
  if(!kam)kachel||c.nein("Keine Aufnahmekamera gewählt","Imager Agent, Kamera wählen.");
  else{
    if(!kachel)eig(KAM,"FILTER_CCD_LIST").state==="Alert"?c.nein(kam+" meldet einen Fehler"):c.ok("Kamera: "+kam);
    const typ=gewaehlt(KAM,"CCD_FRAME_TYPE");if(typ&&licht)typ==="LIGHT"?c.ok("Bildtyp Light"):c.nein("Bildtyp steht auf "+typ,"",setzeAn(KAM,"CCD_FRAME_TYPE","LIGHT"),"Auf Light");
    const up=gewaehlt(KAM,"CCD_UPLOAD_MODE");if(up)up==="CLIENT"?c.nein("Bilder werden nicht auf dem Server gespeichert","Upload steht auf „Client“.",setzeAn(KAM,"CCD_UPLOAD_MODE","BOTH"),"Speichern an"):c.ok("Bilder werden auf dem Server gespeichert");
    const fo=gewaehlt(KAM,"CCD_IMAGE_FORMAT");if(fo)/^(FITS|XISF|RAW|TIFF)$/.test(fo)?c.ok("Dateiformat "+fo):c.nein("Dateiformat "+fo+" ist ungeeignet","",setzeAn(KAM,"CCD_IMAGE_FORMAT","FITS"),"Auf FITS");
    const bit=zahl(KAM,"CCD_FRAME","BITS_PER_PIXEL");if(!isNaN(bit))bit>=16?c.ok("Aufnahme mit "+bit+" Bit"):c.nein("Aufnahme nur mit "+bit+" Bit","Im Imager Agent einen RAW-16-Modus wählen.");
    const vb=zahl(KAM,"CCD_FRAME","WIDTH"),b=zahl(KAM,"CCD_INFO","WIDTH"),vh=zahl(KAM,"CCD_FRAME","HEIGHT"),h=zahl(KAM,"CCD_INFO","HEIGHT");
    if(b>0)vb>=b*.98&&vh>=h*.98?c.ok("Volles Bildfeld"):c.nein(`Nur ein Ausschnitt aktiv: ${vb} × ${vh}`,"Der Sensor hat "+b+" × "+h+" Pixel.",setzeZahl(KAM,"CCD_FRAME",{LEFT:0,TOP:0,WIDTH:b,HEIGHT:h}),"Voll");
    for(const [f,pr,n] of [["gain","CCD_GAIN","Gain"],["offset","CCD_OFFSET","Offset"]]){const v=zahl(KAM,pr,f.toUpperCase());if(p[f]!=null&&!isNaN(v))gleich(v,p[f])?c.ok(n+" "+v):c.nein(`${n} steht auf ${v}, eingestellt war ${p[f]}`,"",setzeZahl(KAM,pr,{[f.toUpperCase()]:p[f]}),"Setzen")}
    if((licht||art==="FLAT")&&!(S.aus||{}).rad){const f=filterJetzt(),l=filterListe(),r=freieRaeder();
      if(r.length)c[p.filter&&licht?"nein":"warn"]("Kein Filterrad gewählt",(p.filter?"Geplant ist „"+p.filter+"“. ":"")+"So steht kein Filter im FITS-Kopf.",r.length===1?()=>nimmRad(r[0]):undefined,"Auswählen");
      else if(p.filter&&!l.length)c.nein("Kein Filterrad verbunden","Geplant ist „"+p.filter+"“. In INDIGO den Treiber „Manual filter wheel“ einschalten und das Gerät verbinden.");
      else if(p.filter&&!l.some(([,n])=>n===p.filter))c.nein("INDIGO kennt den Filter „"+p.filter+"“ nicht","Den Namen im Filterrad oder im Plan anpassen.");
      else if(p.filter&&f!==p.filter)c[licht?"nein":"warn"](f?"Filter in INDIGO: "+f:"In INDIGO ist kein Filter gewählt","Geplant ist „"+p.filter+"“.",()=>frageFilter(p.filter),"Wechseln");
      else if(f)c.ok("Filter: "+f,"Steht so im FITS-Kopf. Ob er wirklich eingesetzt ist, bitte selbst prüfen.")}
    const k=eig(KAM,"CCD_COOLER"),t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE");
    if(k){
      if(!licht){
        if(p.temp==null)k.items.ON?c.ok(`Kühlung läuft, Sensor ${komma(t)} °C`):c.warn("Kühlung ist aus","Darks und Biases müssen zur Temperatur der Lights passen.");
        else if(!k.items.ON)c[flat?"warn":"nein"]("Kühlung ist aus","Soll sind "+komma(p.temp,0)+" °C.");
        else Math.abs(t-p.temp)<=.5?c.ok(`Sensor ${komma(t)} °C, wie eingestellt`):c[flat?"warn":"offen"](`Sensor ${komma(t)} °C, Soll ${komma(p.temp,0)} °C`,flat?"Bei kurzen Belichtungen nicht entscheidend.":"Warten, bis die Temperatur steht.");
      }
      else if(p.temp==null)k.items.ON?c.warn(`Kühlung läuft, Sensor ${komma(t)} °C`,"Bei der Kamera ist keine Solltemperatur eingestellt."):c.ok("Ohne Kühlung","Darks passen dann nur bei gleicher Temperatur.");
      else if(rampeAktiv())c.offen(`Sensor ${komma(t)} °C`,kuehlText(KU.s));
      else if(!k.items.ON)c.nein("Kühlung ist aus","Soll sind "+komma(p.temp,0)+" °C.",kuehle,"Kühlen");
      else Math.abs(t-p.temp)<=1?c.ok(`Sensor ${komma(t)} °C, Kühlleistung ${komma(zahl(KAM,"CCD_COOLER_POWER","POWER"),0)} %`):c.offen(`Sensor ${komma(t)} °C, Ziel ${komma(p.temp,0)} °C`,"Kühlt langsam, etwa 3 °C pro Minute.",kuehle,"Kühlen");
      const l=zahl(KAM,"CCD_X_CCD_FAN","FAN_SPEED");if(k.items.ON&&l===0)c.nein("Der Kameralüfter ist aus, obwohl gekühlt wird","",setzeZahl(KAM,"CCD_X_CCD_FAN",{FAN_SPEED:1}),"Einschalten");
    }
    const frei=SPEICHER.frei(),ort=SPEICHER.name(),wo=ort?`${ort}, frei`:"Speicher frei",wechsel=ort?SPEICHER.oeffne:undefined,brauch=b*h*2*(p.anzahl||0)/1048576;
    if(zahl(KAM,"AGENT_IMAGER_DISK_USAGE","TOTAL")>0)frei>brauch*1.1+500?c.ok(`${wo}: ${komma(frei/1024,0)} GB, nötig etwa ${komma(brauch/1024)} GB`,"",wechsel,"Wechseln"):c.nein(`${wo}: ${komma(frei/1024)} GB, nötig etwa ${komma(brauch/1024)} GB`,"Alte Bilder auslagern oder das Speicherziel wechseln.",wechsel,"Wechseln");
    else c.nein("Kein Speicherort für Bilder","Im Imager Agent den Ordner prüfen.");
    const br=zahl(KAM,"CCD_LENS","FOCAL_LENGTH");if(licht&&!isNaN(br))br>0?c.ok("Brennweite "+komma(br*10,0)+" mm, "+komma(pixel(),2)+"″ je Pixel"):c.warn("Keine Brennweite eingetragen","Im Lens Profile der Kamera ergänzen.");
  }
}
let nachFrage=null;
function frage(titel,text,ja,tun){const d=$("#frage");d.querySelector("h2").textContent=titel;d.querySelector("p").textContent=text;$("#ja").textContent=ja;nachFrage=tun;d.showModal()}
function tu(f){fehler="";try{Promise.resolve(f()).catch(zeigeFehler)}catch(e){zeigeFehler(e)}plane()}

/* ---------- Anzeige ---------- */
let geplant=false;function plane(){if(!geplant){geplant=true;setTimeout(()=>{geplant=false;zeige()},40)}}
/* Fortschrittsbalken: füllt sich bis 1 und pulsiert dann, solange geladen oder gerechnet wird. „null“ blendet ihn aus, sein Platz bleibt. */
function balken(el,teil){
  const i=el.firstChild,w=100*(teil??0);el.classList.toggle("aus",teil==null);el.classList.toggle("rechnet",teil>=1);
  i.style.transition=w<parseFloat(i.style.width||0)?"none":"";i.style.width=w.toFixed(1)+"%"}
/* Wie weit die Belichtung der Hauptkamera ist, 1 heißt: fertig belichtet, das Bild wird geladen. Unter 2 s bleibt der Balken leer, er würde nur flackern. */
let belichtet=null; // in diesem Bild lief die Uhr schon, eine 0 heißt dann „fertig“ und nicht „noch nicht begonnen“
const langeBelichtung=()=>zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE")>=2;
function belichtungsstand(){
  const was=busy(KAM),n=i=>zahl(KAM,"AGENT_IMAGER_STATS",i)||0,b=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE")||0,r=n("EXPOSURE"),einzeln=was==="PREVIEW_1";
  if(!["PREVIEW_1","EXPOSURE","STREAMING"].includes(was))return belichtet=null;
  if(!einzeln&&b<2)return belichtet=null;
  if(!einzeln&&n("PHASE")!==3)return belichtet=null; // Dithern, Warten auf den Meridian und Ähnliches
  if(r>0)belichtet=n("FRAME");
  return r>0?Math.max(0,Math.min(.999,1-r/Math.max(b,r))):belichtet===n("FRAME")?1:0}
/* Text nur bei Änderung neu schreiben, sonst verschwindet beim Zeichnen, was jemand gerade markiert hat. */
const fest=el=>({set text(t){t=String(t);if(el.textContent!==t)el.textContent=t}});
function setze(el,h){if(el._h!==h){el._h=h;el.innerHTML=h}}
const sicher=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const zeile=(w,t,k="")=>`<div><b class="${k}">${w}</b>${t}</div>`;
const BILDPHASE=["Bereit","Filterwechsel","Autofokus","Belichtung","Dithern","Warten","Rotation","Schwenk","Kalibrierung"];
$("#nein").onclick=()=>$("#frage").close();
$("#ja").onclick=()=>{$("#frage").close();const f=nachFrage;nachFrage=null;if(f)tu(f)};
const E=(()=>{try{return JSON.parse(localStorage.getItem("pa"))||{}}catch(e){return{}}})(),nacht=()=>nachtsicht(E.nacht);
nacht();$("#nacht").onclick=()=>{E.nacht=!E.nacht;try{localStorage.setItem("pa",JSON.stringify(E))}catch(e){}nacht()};
$("#probe").hidden=!PROBE;
setInterval(()=>{if(!PROBE)KONTAKT.pruefe();plane()},1000);setInterval(()=>hole(schmutzig),5000);
function starteSeite(los){if(PROBE){const s=document.createElement("script");s.src="/probe.js";s.onload=los;document.head.append(s)}else los()}

/* ---------- Abbrechen erst nach 5 s Halten, damit kein Versehen eine Aufnahme beendet ---------- */
const HALTEN=5000;
const halteknopf=t=>`<button data-halten="${t}" class="stopp halten" title="5 Sekunden gedrückt halten" aria-label="Aufnahme abbrechen, 5 Sekunden gedrückt halten"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h10v10H7z"/></svg><b aria-hidden="true"></b></button><small class="haltetext" role="status"></small>`;
let halt=null;
function halteEnde(kurz){
  if(!halt)return;const{b,takt}=halt,h=b.nextElementSibling;halt=null;clearInterval(takt);b.classList.remove("laeuft");
  if(kurz&&h){h.textContent="Zum Abbrechen 5 s gedrückt halten";b._z=setTimeout(()=>{h.textContent=""},3000)}}
function halteStart(b){
  halteEnde();clearTimeout(b._z);const start=performance.now(),s=b.querySelector("b"),h=b.nextElementSibling;
  b.classList.add("laeuft");s.textContent=HALTEN/1000;if(h)h.textContent="Weiter halten …";
  halt={b,takt:setInterval(()=>{
    if(!b.isConnected||b.disabled||document.hidden)return halteEnde();
    const rest=HALTEN-(performance.now()-start);
    if(rest>0){s.textContent=Math.ceil(rest/1000);return}
    halteEnde();if(h)h.textContent="";tu(T[b.dataset.halten])},100)}}
const halteZiel=e=>e.target.closest&&e.target.closest("[data-halten]");
document.addEventListener("pointerdown",e=>{const b=halteZiel(e);if(!b||!e.isPrimary||e.button)return;try{b.setPointerCapture(e.pointerId)}catch(x){}halteStart(b)});
for(const n of["pointerup","pointercancel"])document.addEventListener(n,()=>halteEnde(true));
document.addEventListener("pointermove",e=>{if(!halt)return;const r=halt.b.getBoundingClientRect(),d=40;if(e.clientX<r.left-d||e.clientX>r.right+d||e.clientY<r.top-d||e.clientY>r.bottom+d)halteEnde(true)});
document.addEventListener("contextmenu",e=>{if(halteZiel(e))e.preventDefault()});
document.addEventListener("keydown",e=>{const b=halteZiel(e);if(b&&(e.key===" "||e.key==="Enter")){e.preventDefault();if(!e.repeat)halteStart(b)}});
document.addEventListener("keyup",e=>{if(e.key===" "||e.key==="Enter")halteEnde(true)});
addEventListener("blur",()=>halteEnde());
