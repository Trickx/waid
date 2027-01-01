// SPDX-License-Identifier: GPL-3.0-only
/* Checkliste. Baut auf gemeinsam.js auf. */
/* Der Tab merkt sich den Schritt. Neu laden bleibt dort, ein neuer Tab beginnt mit der Planung. */
const alterSchritt=()=>{if(Q.get("schritt")==="polar")return 3;try{return Math.max(0,Math.min(6,Math.trunc(Number(sessionStorage.getItem("waid-schritt")))||0))}catch(e){return 0}};
let schritt=alterSchritt(), davor=0, vorFokus=null;
{const q=new URLSearchParams(Q);for(const n of["schritt","kalibrierung","telescopius","speicher","mitteilungen","sequenz","flip","parken","neu","name","ra","dec","pa"])q.delete(n);history.replaceState(null,"",location.pathname+(q.size?"?"+q:""))} // Neu laden bleibt dann beim zuletzt gezeigten Schritt
const M={bild:0,bildZeit:0,winkel:null};
const bereit=()=>{};

/* Ereignisse, die ein Ergebnis festhalten, auch wenn A1 den Vorgang gestartet hat. */
function geaendert(g,p,vor,neu){
  aufnahmeGeaendert(g,p,vor,neu);fokusGeaendert(g,p,vor,neu);winkelGeaendert(g,p,vor,neu);polarGeaendert(g,p,vor,neu);FLIP.geaendert(g,p,vor,neu);konfigGeaendert(g,p,neu);
  if(p==="AGENT_START_PROCESS"&&vor.state==="Busy"&&neu.state!=="Busy"){
    const was=Object.keys(vor.items).find(k=>vor.items[k]===true)||M["lief"+g];
    if(g===KAM&&was==="FOCUSING"){
      if(neu.state==="Ok")fokusFertig({zeit:Date.now(),pos:zahl(KAM,"FOCUSER_POSITION","POSITION"),temp:zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"),hfd:zahl(KAM,"AGENT_IMAGER_STATS","HFD"),...fokusErgebnis()});
      else fehler="Der Autofokus ist fehlgeschlagen. "+(log[0]?log[0].t:"");
      if(vorFokus){const b=vorFokus;vorFokus=null;zahlSetzen(KAM,"AGENT_IMAGER_BATCH",b).catch(zeigeFehler)}
    }
    if(g===KAM&&was==="EXPOSURE"&&lights()&&!sequenz()){if(neu.state==="Ok")speichere({fertig:Date.now()});else fehler="Die Aufnahmeserie wurde beendet. "+(log[0]?log[0].t:"")}
    if(SOLVER.includes(g)&&neu.state==="Alert"&&!PALAUF.includes(was))fehler="Der Solver ist gescheitert. "+(log[0]?log[0].t:"");
    if(g===GUI&&neu.state==="Alert"&&was!=="PREVIEW_1")fehler="Das Guiding ist gescheitert. "+(log[0]?log[0].t:"");
  }
  if(p==="AGENT_START_PROCESS"&&neu.state==="Busy"){const w=Object.keys(neu.items).find(k=>neu.items[k]===true);if(w)M["lief"+g]=w}
  if(g===SKR&&p==="SEQUENCE_STATE"&&vor.state==="Busy"&&neu.state!=="Busy"&&!FLIP.eigen()){if(neu.state==="Ok"){speichere({fertig:Date.now()});if(NSEQ.gescheitert())fehler="Die Sequenz musste nach einem Fehler vorzeitig aufhören. Einzelheiten stehen in den Meldungen."}else fehler="Die Sequenz wurde beendet. "+(wert(SKR,"SEQUENCE_FAILURE","MESSAGE")||(log[0]?log[0].t:""))}
  if(g===KAM&&p==="AGENT_IMAGER_STATS"){const f=neu.items.FRAME+"/"+neu.items.PHASE;if(f!==M.bild){M.bild=f;M.bildZeit=Date.now()}}
  if(p==="AGENT_PLATESOLVER_WCS"&&neu.state==="Ok"&&Number(neu.items.WIDTH)>0&&(vor.state!=="Ok"||vor.items.ANGLE!==neu.items.ANGLE)){
    M.davor=M.winkel;M.winkel=Number(neu.items.ANGLE)}
}
/* ---------- Konfiguration laden und ihre Werte in den Plan übernehmen ---------- */
const KF={laedt:null,temp:undefined,um:0};
const gleicherName=(a,b)=>String(a||"").replace(/_/g," ")===String(b||"").replace(/_/g," ");
const konfigSperre=()=>nimmtAuf()?"Während der Aufnahme lässt sich keine Konfiguration laden.":busy(KAM)?"Die Kamera arbeitet noch.":busy(GUI)?"Das Guiding läuft noch. Erst stoppen, dann die Konfiguration laden.":MONT.faehrt()?"Die Montierung fährt noch.":"";
const ladeKonfig=name=>frage("Konfiguration „"+name+"“ laden?","INDIGO wählt dabei Geräte und Einstellungen neu und kühlt die Kamera, wenn das dafür eingerichtet ist. Laufende Vorgänge vorher beenden.","Laden",async()=>{
  if(konfigSperre())throw Error(konfigSperre());KF.laedt={name,um:Date.now()};KF.temp=undefined;
  try{await schalte(KON,"AGENT_CONFIG_LOAD",name)}catch(x){KF.laedt=null;throw x}});
function konfigGeaendert(g,p,neu){
  if(g===KON&&p==="AGENT_CONFIG_LOAD"&&neu.state==="Busy")KF.temp=undefined; // auch wenn A1 lädt
  const l=KF.laedt;if(!l||g!==KON||p!=="AGENT_CONFIG_LAST_CONFIG"||neu.state==="Busy")return;
  if(neu.state==="Alert"){KF.laedt=null;fehler="Die Konfiguration ließ sich nicht vollständig laden. "+(log[0]?log[0].t:"");return}
  if(!gleicherName(neu.items.NAME,l.name))return;
  KF.laedt=null;setTimeout(()=>bieteWerte(l.name),PROBE?1500:5e3)} // Gain und Kühlung folgen kurz danach
/* Das Kameraskript meldet das Endziel, zum Beispiel „Kuehlung -10 in 10 Minuten“. Der Sollwert selbst wandert beim langsamen Kühlen noch. */
function kuehlMeldung(t){const m=t.match(/K(?:ü|ue)hlung (aus|[-−]?\d+(?:[.,]\d+)?)/);if(m&&/nach '/.test(t)){KF.temp=m[1]==="aus"?null:Number(m[1].replace(",",".").replace("−","-"));KF.um=Date.now()}
  if(m&&/nach '/.test(t)||/Waid: (kuehlen|waermen|Rampe)/.test(t))KU.um=Math.min(KU.um,Date.now()-(rampeAktiv()?1500:85e2))} // gleich nachsehen, was der Dienst dazu sagt
/* Eine INDIGO-Konfiguration enthält selbst keine Temperatur. Sie steht im Kameraskript: "Name": { kuehlung: -10, … }.
   Gibt Grad zurück, null für „aus“ und undefined, wenn dort nichts steht. */
function skriptTemp(name){
  if(!name)return undefined;const n=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/[_ ]/g,"[_ ]"),muster=RegExp("^\\s*[\"']"+n+"[\"']\\s*:\\s*\\{[^}]*?k(?:ü|ue)hlung\\s*:\\s*([\"']aus[\"']|-?\\d+(?:\\.\\d+)?)","m");
  for(const[k,x]of Object.entries(G[SKR]||{})){const m=/^AGENT_SCRIPTING_SCRIPT_\d+$/.test(k)&&String(x.items.SCRIPT||"").match(muster);if(m)return/aus/.test(m[1])?null:Number(m[1])}}
/* Was in INDIGO anders steht als im Plan. */
function andereWerte(frisch){
  const p=P(),o={},g=zahl(KAM,"CCD_GAIN","GAIN"),f=zahl(KAM,"CCD_OFFSET","OFFSET"),k=eig(KAM,"CCD_TEMPERATURE"),soll=k&&k.soll.TEMPERATURE;
  if(!isNaN(g)&&!(p.gain!=null&&gleich(g,p.gain)))o.gain=g;if(!isNaN(f)&&!(p.offset!=null&&gleich(f,p.offset)))o.offset=f;
  let t=wert(KAM,"CCD_COOLER","ON")!==true||KU.s.laeuft&&KU.s.eigen?null:KF.temp!=null&&(rampeAktiv()||Date.now()-KF.um<6e4)?KF.temp:rampeAktiv()||soll===undefined||!frisch&&p.temp!=null?null:Math.round(soll*10)/10;
  if(t==null&&p.temp==null)t=skriptTemp(p.konfig);
  if(t!=null&&t>=-50&&t<=40&&!(p.temp!=null&&gleich(t,p.temp)))o.temp=t;
  return o}
const werteText=o=>[["temp","Sensortemperatur"," °C"],["gain","Gain",""],["offset","Offset",""]].filter(([k])=>k in o).map(([k,n,e])=>`${n} ${zeigeZahl(o[k])}${e} (bisher ${P()[k]==null?"leer":zeigeZahl(P()[k])+e})`).join(", ");
const zeigeZahl=v=>String(v).replace(".",",").replace("-","−");
function bieteWerte(name){
  if(!offen||P().ra===undefined)return;if($("#frage").open){setTimeout(()=>bieteWerte(name),1e3);return}
  const o=andereWerte(true);if(!Object.keys(o).length)return;
  frage("Kamerawerte übernehmen?","Nach dem Laden von „"+name+"“ steht in INDIGO: "+werteText(o)+". Danach prüft Waid gegen diese Werte.","Übernehmen",()=>uebernimmWerte(o))}
async function uebernimmWerte(o){
  await speichere({plan:{...P(),...o}});if("temp" in o)await NSEQ.legeAb()}
/* ---------- Rechnen ---------- */
function lies(t,max){ // „0hr 42' 44"“ wie bei Telescopius, „00 42 44“, „00h42m44s“, „0.7123“, „0,7123“
  t=String(t).trim().replace(/−/g,"-").replace(",",".");const m=t.match(/\d+(\.\d+)?/g);
  if(!m||m.length>3||/[^\d\s.:+\-hmsdr°º'"′″’”]/i.test(t))return NaN;
  if(m.slice(1).some(x=>Number(x)>=60))return NaN;
  const v=m.reduce((s,x,i)=>s+Number(x)/60**i,0)*(t[0]==="-"?-1:1);return Math.abs(v)<=max?v:NaN}
function sexa(v,stunden){const s=Math.round(Math.abs(v)*3600)%(stunden?86400:1e9),z=n=>String(n).padStart(2,"0");return(v<0?"−":"")+Math.floor(s/3600)+(stunden?"hr ":"° ")+z(Math.floor(s/60)%60)+"' "+z(s%60)+'"'}
/* Beide Koordinaten in einem Text, wie Telescopius sie anzeigt: RA: 0hr 43' 10" · Dec: 39° 48' 55" */
function paar(t){const m=String(t).match(/\bRA\b[^\d+\-−]*(.+?)[\s·•,;|/]*\bDec\w*[^\d+\-−]*([^\n]+)/is);if(!m)return null;
  const ra=lies(m[1],24),dec=lies(m[2].replace(/[\s·•,;|)]+$/,""),90);return isNaN(ra)||ra<0||isNaN(dec)?null:{ra:ra%24,dec}}
function hoehe(ra,dec,t){const b=standort("LATITUDE")*rad,h=(sternzeit(t)-ra)*15*rad,d=dec*rad;return Math.asin(Math.sin(b)*Math.sin(d)+Math.cos(b)*Math.cos(d)*Math.cos(h))/rad}
const bisMeridian=(ra,t)=>(((ra-sternzeit(t))%24+24)%24)/1.0027379; // Stunden
function abstand(r1,d1,r2,d2){const a=Math.sin((d1-d2)*rad/2)**2+Math.cos(d1*rad)*Math.cos(d2*rad)*Math.sin((r1-r2)*15*rad/2)**2;return 2*Math.asin(Math.min(1,Math.sqrt(a)))/rad}
const rest=(soll,ist)=>(((soll-ist+90)%180)+180)%180-90;
/* Nur Sequenzen, deren Name mit „Waid“ beginnt. Alle anderen gehen Waid nichts an.
   Liest eine gespeicherte Sequenz so weit, wie es für den Vergleich nötig ist. */
function sequenzen(){return Object.entries(G[SKR]||{}).filter(([n,x])=>/^AGENT_SCRIPTING_SCRIPT_\d+$/.test(n)&&/^(#SEQUENCE\s+)?Waid\b/.test(x.items.NAME)&&/new Sequence\(/.test(x.items.SCRIPT||"")).map(([n,x])=>({id:n,titel:String(x.items.NAME).replace(/^#SEQUENCE\s+/,""),text:x.items.SCRIPT.replace(/^\s*\/\/.*$/gm,"")}))}
function plansequenz(p=P()){return p.weg&&p.weg!=="serie"?sequenzen().find(s=>s.titel===p.weg):null}
function inhalt(text){const z="\\s*([+-]?[\\d.]+)\\s*",o={ziele:[],serien:[],schleife:/\.repeat\(/.test(text),flip:/\.enable_meridian_flip\(/.test(text),flipNach:Number((text.match(/\.enable_meridian_flip\([^,)]*,\s*([+-]?[\d.]+)/)||[])[1])||0,stopHa:lies((text.match(/\.break_at_ha\(\s*"?([^")]+)/)||[])[1]||"",24),guiding:/\.(start_guiding|calibrate_guiding)/.test(text),dithern:/\.enable_dithering\(/.test(text),hoehe:[],objekt:(text.match(/\.set_object_name\(\s*"((?:[^"\\]|\\.)*)"/)||[])[1]};
  for(const m of text.matchAll(RegExp("\\.(?:wait_until_target_altitude_above|break_if_target_altitude_below)\\("+z+","+z+","+z+"\\)","g")))o.hoehe.push([+m[2],+m[3]]);
  for(const m of text.matchAll(RegExp("\\.precise_goto\\("+z+","+z+","+z+"\\)","g")))o.ziele.push([+m[2],+m[3]]);
  for(const m of text.matchAll(RegExp("\\.slew\\("+z+","+z+"\\)","g")))o.ziele.push([+m[1],+m[2]]);
  for(const m of text.matchAll(RegExp("\\.capture_batch\\((?:\\s*\"[^\"]*\"\\s*,)?"+z+","+z+"\\)","g")))o.serien.push([+m[1],+m[2]]);
  return o}

/* ---------- Prüfpunkte ---------- */
/* Startzeit: fehlt sie, bleibt die Planung offen. Der Knopf übernimmt den Vorschlag. */
function pruefStart(c,p,jetzt){
  const a=ablauf(p);if(a&&a.laeuft)return;
  const v=a&&a.vor,zeit=v&&uhr(v.start),knopf=v?[()=>nimmStart(zeit),"Übernehmen"]:[],rat=v?`Vorschlag ${zeit}. ${v.grund}`:a?"In dieser Nacht steht das Ziel nicht mehr über 30°.":"";
  if(!p.start)c.offen("Noch keine Startzeit geplant",rat,...knopf);
  else if(!a)c.ok("Startzeit "+p.start);
  else if(zeit===p.start)v.passt?c.ok("Startzeit "+p.start+", wie vorgeschlagen",v.grund):c.warn("Startzeit "+p.start+", wie vorgeschlagen",v.grund);
  else if(a.vorbei)c.warn("Die Startzeit "+p.start+" ist vorbei","Gerechnet wird ab jetzt. "+rat,...knopf);
  else if(a.start-jetzt<RUEST-6e4&&!geruestet())c.warn("Startzeit "+p.start+", nur noch "+dauer((a.start-jetzt)/1e3),"Geplant sind 30 min Rüstzeit. "+rat,...knopf);
  else a.stufe==="zuviel"?c.warn("Startzeit "+p.start+" passt nicht gut",rat,...knopf):c.ok("Startzeit "+p.start,rat,...knopf)}
async function nimmStart(zeit){
  if(schmutzig){$("#plan").start.value=zeit;plane()} // zusammen mit den übrigen Eingaben speichern
  else{await speichere({plan:{...P(),start:zeit}});await NSEQ.legeAb()}}
function pruefPlan(){
  const c=liste(),p=entwurf(),jetzt=Date.now(); // dieselben Werte wie im Nachtverlauf, auch ungespeicherte
  if(schmutzig){c.warn("Änderungen sind noch nicht gespeichert");if(p.ra===undefined){c.nein("Bitte RA und Dec prüfen");return c.l}if(!(p.anzahl>0&&p.zeit>0)){c.nein("Bitte Anzahl und Belichtung prüfen");return c.l}}
  if(p.ra===undefined){c.offen("Noch keine Session geplant","Aus Telescopius übernommene Ziele stehen hier schon drin.");return c.l}
  const sek=p.anzahl*p.zeit;
  c.ok(p.name+": RA "+sexa(p.ra,true)+", Dec "+sexa(p.dec),objektText(p));
  pruefStart(c,p,jetzt);
  if(!isNaN(sternzeit(jetzt))){
    const a=ablauf(p),ab=a?a.start:jetzt;
    const h=hoehe(p.ra,p.dec,ab),e=hoehe(p.ra,p.dec,ab+sek*1e3),t=`${umZeit(ab)} ${komma(h,0)}° hoch, nach ${dauer(sek)} ${komma(e,0)}°`;
    Math.min(h,e)<15?c.warn(t,"Das Ziel steht zu tief."):Math.min(h,e)<30?c.warn(t,"Unter 30° leidet die Bildqualität deutlich."):c.ok(t);
    const m=bisMeridian(p.ra,ab),mt="Meridiandurchgang um "+uhr(ab+m*36e5),flip=flippt(p);
    const q=flip&&plansequenz(),nach=q?inhalt(q.text).flipNach*60:FLIP.NACH;
    if(m*3600<sek)flip?nach<FLIP.NACH-.5?c.warn(mt,`Die Sequenz flippt schon ${nach>0?komma(nach,0)+" min danach":"am Meridian"}. Im Baustein Meridian Flip besser 0:10 eintragen.`):c.ok(mt,`Die Sequenz flippt nach dem Bild, das ${komma(nach,0)} min dahinter läuft.`):c.warn(mt,p.weg==="serie"?"Ohne Sequenz gibt es keinen Flip. Kürzer planen oder eine Sequenz mit Meridian Flip nehmen.":"In der Sequenz fehlt der Baustein Meridian Flip.");
    else c.ok("Kein Meridiandurchgang während der Aufnahmen");
    if(a&&Math.max(ab,a.n.von)-ab>6e4)c.warn("Zum Start ist es noch nicht dunkel",a.n.name+" ab "+uhr(a.n.von)+".");
    if(a&&ab+sek*1e3-a.n.bis>6e4)c.warn("Die Aufnahmen enden nach der Nacht",a.n.name+" bis "+uhr(a.n.bis)+".");
    if(a)pruefMond(c,p,a);
  }
  c.ok(`${p.anzahl} Lights zu ${komma(p.zeit,p.zeit%1?1:0)} s, zusammen ${dauer(sek)}`);
  p.pa===null?c.warn("Kein Kamerawinkel geplant","Für eine zweite Nacht am selben Ziel sollte er gleich sein."):c.ok("Kamerawinkel "+komma(p.pa)+"°");
  if(schmutzig)return c.l; // INDIGO bekommt die Werte erst beim Speichern
  // Das Ziel im Solver wird nicht geprüft: INDIGO vergisst es beim Neustart, und Waid und die Sequenzen setzen es vor jedem Anfahren selbst.
  if(p.weg==="serie"){
    const o=wert(KAM,"CCD_LOCAL_MODE","OBJECT");if(o!==undefined)o===datei(p.name)?c.ok("Objektname für die Dateien: "+o):c.warn("Objektname in INDIGO: "+(o||"leer"),"Er steht im Dateinamen.",()=>stelleEin(),"Einstellen");
  }else NSEQ.pruefe(c,p);
  return c.l}

function pruefGeraete(){
  const c=liste(),p=P(),s=solver();
  for(const a of [KAM,GUI,MON])if(!G[a])c.nein(a+" ist nicht geladen","In A1 auf dem Server unter Drivers einschalten.");
  if(!s)c.nein("Kein Platesolver Agent geladen");
  GERAETE.punkt(c);
  if(kalLauf()){ // Flats, Darks und Co. brauchen weder den Bildtyp Light noch Dithern, Montierung oder Solver
    c.ok("Bildtyp "+(gewaehlt(KAM,"CCD_FRAME_TYPE")||""),"Passt zur laufenden Aufnahme: "+bildart().n);
    pruefKamera(c,{...p,anzahl:zahl(KAM,"AGENT_IMAGER_BATCH","COUNT")},gewaehlt(KAM,"CCD_FRAME_TYPE"),true);return c.l}
  // Konfiguration
  const letzte=wert(KON,"AGENT_CONFIG_LAST_CONFIG","NAME"),laedt=(eig(KON,"AGENT_CONFIG_LAST_CONFIG")||{}).state==="Busy",anders=laedt?{}:andereWerte();
  if(laedt)c.offen("Konfiguration wird geladen …");
  else if(p.konfig&&letzte!==undefined)gleicherName(letzte,p.konfig)&&eig(KON,"AGENT_CONFIG_LAST_CONFIG").state==="Alert"?c.warn("Konfiguration „"+p.konfig+"“ nicht vollständig geladen","Oft war dabei ein Gerät aus oder nicht angeschlossen.",()=>ladeKonfig(p.konfig),"Neu laden"):gleicherName(letzte,p.konfig)?c.ok("Konfiguration „"+p.konfig+"“ geladen"):c.nein("Zuletzt geladen: "+(letzte?"„"+letzte.replace(/_/g," ")+"“":"keine Konfiguration"),"Gewählt ist „"+p.konfig+"“.",()=>ladeKonfig(p.konfig),"Laden");
  if(p.ra!==undefined&&Object.keys(anders).length)c.warn("Die Kamera steht anders als eingestellt",werteText(anders),()=>uebernimmWerte(anders),"So lassen");
  if(G[KAM]){
    pruefKamera(c,p,"LIGHT",true);
    const plan=p.dither>0,d=wert(KAM,"AGENT_PROCESS_FEATURES","ENABLE_DITHERING");
    if(p.weg==="serie"&&d!==undefined)d===plan?c.ok(plan?`Dithern nach ${p.dither>1?"jedem "+p.dither+". Bild":"jedem Bild"}`+versatzText():"Dithern ist aus, wie geplant"):c.nein(plan?"Dithern ist aus":"Dithern ist an, geplant ist aus","",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{ENABLE_DITHERING:plan}),plan?"Einschalten":"Ausschalten");
    if(p.weg==="serie"&&wert(KAM,"AGENT_PROCESS_FEATURES","PAUSE_AFTER_TRANSIT"))c.warn("Die Serie hält am Meridian an","Ohne Sequenz setzt niemand sie fort.",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{PAUSE_AFTER_TRANSIT:false}),"Ausschalten");
    if(wert(KAM,"AGENT_PROCESS_FEATURES","MACRO_MODE"))c.nein("Fokus-Bracketing ist an","Der Fokus würde sich zwischen den Bildern verstellen.",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{MACRO_MODE:false}),"Ausschalten");
  }
  // Montierung
  if(G[MON]){
    if(gewaehlt(MON,"FILTER_MOUNT_LIST")){
      const r=gewaehlt(MON,"MOUNT_TRACK_RATE");if(r&&r!=="SIDEREAL")c.nein("Nachführrate steht auf "+r,"",setzeAn(MON,"MOUNT_TRACK_RATE","SIDEREAL"),"Auf Sterne");
    }
    ORT.pruefe(c);
  }
  if(NSEQ.gewaehltIn(p))NSEQ.pruefeGeraete(c);
  // Solver und Verknüpfungen
  if(s){
    const ep=zahl(s,"AGENT_PLATESOLVER_HINTS","EPOCH");if(!isNaN(ep)&&ep!==2000)c.nein("Der Solver rechnet nicht in J2000","",setzeZahl(s,"AGENT_PLATESOLVER_HINTS",{EPOCH:2000}),"Auf J2000");
    an(s,"AGENT_PLATESOLVER_USE_INDEX").length?c.ok(s+" mit Sternkatalog"):c.nein("Im Solver ist kein Sternkatalog gewählt");
  }
  for(const [a,b] of [[s,KAM],[s,MON],[KAM,GUI],[KAM,MON],[GUI,MON]])if(a&&G[a]&&wert(a,"FILTER_RELATED_AGENT_LIST",b)===false)c.nein(a+" ist nicht mit "+b+" verknüpft","",()=>schreibe("Switch",a,"FILTER_RELATED_AGENT_LIST",{[b]:true}),"Verknüpfen");
  // Guiding
  if(G[GUI]){
    if(zahl(GUI,"CCD_LENS","FOCAL_LENGTH")===0)c.warn("Brennweite des Leitrohrs fehlt","Ohne sie gibt es keine Guiding-Werte in Bogensekunden. Eintragen im Guider Agent, Lens Profile, in cm.");
  }
  return c.l}

/* Parken und Nachführung zählen erst dort, wo sie gebraucht werden, nicht schon bei „Geräte“. Steht nur im geöffneten Schritt und
   zählt nicht zu seinem Zeichen oben, sonst wären tagsüber alle Schritte rot. spur: Gewicht der Nachführung, leer = nur Parken. */
function montBereit(spur){
  const c=liste();if(!offen||!gewaehlt(MON,"FILTER_MOUNT_LIST")||NULLEN.aktiv())return c.l;
  if(MONT.faehrt())c.nein("Montierung fährt …","Bitte abwarten.");
  else if(geparkt())c.nein("Montierung ist geparkt","",()=>starte(MON,"UNPARK"),"Entparken");
  else if(spur&&wert(MON,"MOUNT_TRACKING","OFF")===true)c[spur]("Nachführung ist aus","",setzeAn(MON,"MOUNT_TRACKING","ON"),"Einschalten");
  return c.l}
/* Vor dem Start der Aufnahme. Fährt die Sequenz ihr Ziel selbst an, geht die Nachführung dabei an. */
function laufBereit(){
  if(nimmtAuf()||frisch(S.fertig))return[];
  const q=plansequenz();return montBereit(q&&inhalt(q.text).ziele.length?"":"nein")}
function pruefFokus(){
  const c=liste(),a=S.af;
  gewaehlt(KAM,"FILTER_FOCUSER_LIST")?c.ok("Fokussierer: "+gewaehlt(KAM,"FILTER_FOCUSER_LIST")+", Position "+zahl(KAM,"FOCUSER_POSITION","POSITION")):c.nein("Kein Fokussierer gewählt");
  if(busy(KAM)==="FOCUSING")c.offen("Autofokus läuft");
  else if(!a||!frisch(a.zeit))c.offen("Heute noch nicht fokussiert");
  else{const t=zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"),d=t-a.temp;
    c.ok(`Fokussiert um ${uhr(a.zeit)}, Position ${a.pos}`+(a.hfd>0?`, HFD ${komma(a.hfd,2)}`:""));
    if(a.temp!=null&&Math.abs(d)>=2)c.warn(`Seitdem ${komma(Math.abs(d))} °C ${d<0?"kälter":"wärmer"}`,"Am besten neu fokussieren.")}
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
function guidet(){return imGuiding()&&zahl(GUI,"AGENT_GUIDER_STATS","PHASE")===0}
function rms(){const g=(a,b)=>Math.hypot(zahl(GUI,"AGENT_GUIDER_STATS",a),zahl(GUI,"AGENT_GUIDER_STATS",b)),s=g("RMSE_RA_S","RMSE_DEC_S");return s>0?{v:s,e:"″",px:s/pixel()}:{v:g("RMSE_RA","RMSE_DEC"),e:" px"}}
function pruefGuiding(){
  const c=liste(),q=plansequenz();
  gewaehlt(GUI,"FILTER_CCD_LIST")&&gewaehlt(GUI,"FILTER_GUIDER_LIST")?c.ok("Kamera und Ausgang gewählt"):c.nein("Kamera oder Ausgang fehlt","Siehe Schritt 2.");
  if(kalibriert()){const seite=zahl(GUI,"AGENT_GUIDER_SETTINGS","SIDE_OF_PIER"),jetzt=zahl(GUI,"AGENT_GUIDER_MOUNT_COORDINATES","SIDE_OF_PIER");
    c.ok(`Kalibrierung vorhanden, Winkel ${komma(zahl(GUI,"AGENT_GUIDER_SETTINGS","ANGLE"),0)}°`,"Gilt, solange die Guiding-Kamera nicht gedreht oder umgebaut wurde.");
    if(seite*jetzt<0)c.warn("Kalibriert auf der anderen Seite der Montierung","INDIGO rechnet das um. Läuft Dec weg, neu kalibrieren.")}
  else c.offen("Noch keine Kalibrierung gespeichert","Mit Kalibrierung starten.");
  if(!guidet())q&&inhalt(q.text).guiding?c.ok("Die Sequenz startet das Guiding selbst"):c.offen(imGuiding()?"Guiding wird vorbereitet":"Guiding läuft noch nicht");
  else{const n=zahl(GUI,"AGENT_GUIDER_STATS","FRAME"),r=rms();
    if(n<10)c.offen("Guiding läuft, warte auf genügend Bilder");
    else if(r.px>1.5)c.warn(`Guiding läuft, Fehler seit dem Start ${komma(r.v,2)}″`,"Das ist mehr als 1,5 Pixel im Bild.");
    else c.ok(`Guiding läuft, Fehler seit dem Start ${komma(r.v,2)}${r.e}`)}
  return c.l}
function alarme(){ // nur während der Aufnahmen; knapper Arbeitsspeicher, ein ausgefallenes Speicherziel und eine Montierung hinter dem Meridian immer
  const a=[...rechnerAlarme(),...SPEICHER.alarme(),...kuehlAlarme()],q=plansequenz();
  if(!nimmtAuf())return[...a,...meridianAlarm(montierung())];
  if(kalSerie()){ // ohne Himmel zählen nur Speicher und, bei Darks, die Temperatur
    if(gewaehlt(KAM,"CCD_FRAME_TYPE")==="DARK"&&P().temp!=null&&wert(KAM,"CCD_COOLER","ON")===true&&Math.abs(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")-P().temp)>2)a.push("Der Sensor hält die Temperatur nicht.");
    if(SPEICHER.frei()<500)a.push("Der Speicher ist fast voll.");
    return a}
  const nimmt=busy(KAM)==="EXPOSURE";
  if(nimmt&&!imGuiding()&&!(S.haken||{})[5]&&!FLIP.laeuft()&&!flippause())a.push("Guiding läuft nicht.");
  if(nimmt&&wert(MON,"MOUNT_TRACKING","OFF")===true)a.push("Nachführung ist aus.");
  const z=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE");
  if(flippause())M.bildZeit=Date.now();if(nimmt&&M.bildZeit&&zahl(KAM,"AGENT_IMAGER_STATS","PHASE")===3&&Date.now()-M.bildZeit>(z*1.5+90)*1e3)a.push("Seit "+dauer((Date.now()-M.bildZeit)/1e3)+" kein neues Bild.");
  if(P().temp!=null&&wert(KAM,"CCD_COOLER","ON")===true&&Math.abs(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")-P().temp)>2)a.push("Der Sensor hält die Temperatur nicht.");
  if(SPEICHER.frei()<500)a.push("Der Speicher ist fast voll.");
  a.push(...aufnahmeAlarme());
  return a}
function pruefLauf(){
  const c=liste(),p=P(),j=Date.now();
  if(!nimmtAuf()){
    if(frisch(S.fertig)){
      c.ok("Aufnahmen beendet um "+uhr(S.fertig));
      imGuiding()?c.offen("Guiding läuft noch","",()=>schalte(GUI,"AGENT_ABORT_PROCESS","ABORT"),"Beenden"):c.ok("Guiding ist beendet");
      MONT.faehrt()?c.offen("Montierung fährt …"):geparkt()?c.ok("Montierung ist geparkt"):c.offen("Montierung ist nicht geparkt","",()=>MONT.frage("PARK"),"Parken");
      if(eig(KAM,"CCD_COOLER"))wert(KAM,"CCD_COOLER","ON")?c.offen("Kühlung läuft noch",rampeAktiv()?kuehlText(KU.s):"Erst aufwärmen, wenn auch Darks fertig sind.",rampeAktiv()?undefined:waerme,"Aufwärmen"):c.ok("Kühlung ist aus");
    }else{c.offen("Aufnahme läuft noch nicht");const q=plansequenz();if(q)c.ok("Sequenz „"+q.titel+"“ geplant","",SEQ.oeffne,"Ablauf")}
    const k=KAL.fertig();if(k)c.ok("Fertig: "+k,"",KAL.oeffne,"Weitere");else if(frisch(S.fertig))c.offen("Noch keine Kalibrierbilder","",KAL.oeffne,"Aufnehmen");
    return c.l}
  const al=alarme();al.forEach(t=>c.nein(t));if(!al.length)c.ok("Alles läuft");
  const sj=sequenz()&&SEQ.jetzt();if(sj)c.ok(sj.t,sj.u,SEQ.oeffne,"Ablauf");
  if(kalSerie())return c.l;
  if(p.ra!==undefined){const h=hoehe(p.ra,p.dec,j),m=bisMeridian(p.ra,j)*3600;
    if(!isNaN(h))h<30?c.warn("Ziel nur noch "+komma(h,0)+"° hoch"):c.ok("Ziel "+komma(h,0)+"° hoch");
    if(m<1800)c.warn("Meridiandurchgang in "+dauer(m),plansequenz()&&inhalt(plansequenz().text).flip?"Die Sequenz macht den Flip selbst.":"Diese Aufnahme flippt nicht von selbst.")}
  pruefFokus().filter(x=>x.s==="warn"&&/Seitdem/.test(x.t)).forEach(x=>c.warn(x.t,x.u));
  return c.l}

/* Während einer Serie von Kalibrierbildern stehen in der Planung deren Werte. Der Plan der Lights bleibt gespeichert und ist einen Knopf weiter. */
const KALPLAN=(()=>{
  let lightsPlan=false;const art=()=>gewaehlt(KAM,"CCD_FRAME_TYPE"),z=n=>zahl(KAM,"AGENT_IMAGER_BATCH",n),el=$("#kalplan");
  const an=()=>{if(!kalSerie())lightsPlan=false;return kalSerie()&&!lightsPlan},sek=v=>komma(v,v%1?v<1?3:1:0)+" s";
  el.onclick=e=>{const b=e.target.closest("[data-kp]");if(b){lightsPlan=b.dataset.kp==="lights";plane()}};
  return{an,lights(){lightsPlan=kalSerie()},
    pruefe(){
      const c=liste(),p=P(),a=art(),n=z("COUNT"),t=z("EXPOSURE");
      c.ok(`${n} ${bildart().n} zu ${sek(t)}, zusammen ${dauer(n*t)}`);
      if(a==="DARK"&&p.zeit)gleich(t,p.zeit)?c.ok("Belichtung wie bei den Lights"):c.warn(`Belichtung ${sek(t)}, bei den Lights ${sek(p.zeit)}`,"Darks brauchen dieselbe Zeit wie die Lights.");
      pruefKamera(c,{...p,anzahl:n},a,true);
      if(p.ra!==undefined)c.ok("Danach gilt wieder der Plan für "+p.name);
      return c.l},
    zeige(){
      const da=schritt===0&&kalSerie();el.hidden=!da;if(!da)return;
      const knopf=(k,n)=>`<button type="button" data-kp="${k}" aria-pressed="${an()===(k==="kal")}">${n}</button>`,k=eig(KAM,"CCD_TEMPERATURE"),wert_=(n,v)=>`<div><small>${n}</small><b>${v===""||v==null||Number.isNaN(v)?"–":sicher(v)}</b></div>`;
      setze(el,`<div class="arten">${knopf("kal",bildart().n)}${knopf("lights","Plan der Lights")}</div>`+(!an()?"":`<div class="werte">${[["Objektname",wert(KAM,"CCD_LOCAL_MODE","OBJECT")],["Anzahl",z("COUNT")],["Belichtung",sek(z("EXPOSURE"))],["Sensor",wert(KAM,"CCD_COOLER","ON")===true&&k?gradC(k.soll.TEMPERATURE??NaN,1):"ohne Kühlung"],["Gain",zahl(KAM,"CCD_GAIN","GAIN")],["Offset",zahl(KAM,"CCD_OFFSET","OFFSET")],...(art()==="FLAT"?[["Filter",filterJetzt()||"keiner"]]:[])].map(x=>wert_(...x)).join("")}</div>`))}}})();
const SCHRITTE=[
  {n:"Planung",t:"",f:()=>KALPLAN.an()?KALPLAN.pruefe():pruefPlan()},
  {n:"Geräte",t:"",f:pruefGeraete},
  {n:"Autofokus",t:"Auf ein Sternfeld weit über dem Horizont zeigen, dann starten.",f:pruefFokus,mehr:()=>montBereit("warn")},
  {n:"Polar Alignment",t:"Achse der Montierung auf den Himmelspol ausrichten.",f:pruefPA,mehr:paHinweise},
  {n:"Ziel und Kamerawinkel",t:"Ziel anfahren, Kamera von Hand drehen, neu messen, bis der Winkel passt.",f:pruefWinkel,mehr:()=>[...montBereit(""),...ABW.punkte()]},
  {n:"Guiding",t:"Mit Kalibrierung starten, wenn die Guiding-Kamera gedreht oder umgebaut wurde. Sonst genügt der Start ohne.",f:pruefGuiding,mehr:()=>montBereit("nein")},
  {n:"Aufnahme",t:"Starten und überwachen.",f:pruefLauf,mehr:()=>nimmtAuf()||frisch(S.fertig)?[]:[...montBereit(""),...ABW.punkte(true)]}];
const Zeichen={ok:"✓",warn:"!",nein:"✕",offen:"○",weg:"–"};
function status(i){
  if(!offen)return"offen";
  if(i<6&&frisch((S.haken||{})[i]))return"weg";
  const l=(i===0&&kalSerie()?KALPLAN.pruefe():SCHRITTE[i].f()).map(x=>x.s);return["nein","offen","warn"].find(s=>l.includes(s))||"ok"}
const offene=()=>SCHRITTE.slice(0,6).map((s,i)=>[i,status(i)]).filter(x=>x[1]==="nein"||x[1]==="offen").map(x=>`${x[0]+1}. ${SCHRITTE[x[0]].n}`).concat(laufBereit().map(x=>x.t));

/* ---------- Handlungen ---------- */
const serie=()=>({COUNT:P().anzahl,EXPOSURE:P().zeit,FRAMES_TO_SKIP_BEFORE_DITHER:P().dither>0?P().dither-1:-1});
async function stelleEin(){
  const p=P(),s=solver();if(nimmtAuf()||KAL.haengt())throw Error("Während der Aufnahme wird nichts verstellt.");
  if(s)await zahlSetzen(s,"AGENT_PLATESOLVER_GOTO_SETTINGS",{RA:p.ra,DEC:p.dec});
  if(p.weg==="serie"&&G[KAM]){
    if(eig(KAM,"CCD_LOCAL_MODE"))await schreibe("Text",KAM,"CCD_LOCAL_MODE",{OBJECT:datei(p.name)});
    await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",serie());
    await schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{ENABLE_DITHERING:p.dither>0});
  }}
async function fokussiere(){
  const b=eig(KAM,"AGENT_IMAGER_BATCH").items,alt={COUNT:b.COUNT,EXPOSURE:b.EXPOSURE};
  if(!PROBE){await kuendigeFokusAn(alt);await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:1,EXPOSURE:Number(S.afzeit||3)});return starte(KAM,"FOCUSING")}
  await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:1,EXPOSURE:Number(S.afzeit||3)});vorFokus=alt;await starte(KAM,"FOCUSING")}
async function fahreAn(){const p=P(),s=solver();await zahlSetzen(s,"AGENT_PLATESOLVER_GOTO_SETTINGS",{RA:p.ra,DEC:p.dec});await starte(s,"PRECISE_GOTO")}
async function nimmAuf(){
  await speichere({fertig:null});M.bildZeit=Date.now();A.flip=0;A.setzen=[];
  if(P().weg==="serie"){await stelleEin();await starte(KAM,"EXPOSURE")}
  else await NSEQ.beginne()}
/* ---------- Anzeige ---------- */
const PHASE={"-2":"Ignoriert","-1":"Vorschau",0:"Guiding",1:"Vorbereitung",2:"Dec-Spiel wird entfernt",3:"RA-Spiel wird entfernt",4:"Kalibrierung Nord",5:"Kalibrierung Süd",6:"Kalibrierung West",7:"Kalibrierung Ost",8:"Gescheitert",9:"Beendet"};
function live(){
  const p=P(),n=x=>isNaN(x)?"–":x;
  if(schritt===4){
    if(p.ra===undefined)return"";
    // Drei feste Plätze, auch vor der ersten Messung: So ist der Zielwinkel aus der Planung von Anfang an zu sehen.
    const w=geloest(),ist=w?Number(w.ANGLE):NaN,da=w&&abstand(Number(w.RA),Number(w.DEC),p.ra,p.dec)<=.5,r=da&&p.pa!==null?rest(p.pa,ist):NaN,v=M.davor==null||p.pa===null?NaN:rest(p.pa,M.davor),d=Math.abs(r);
    let t=p.pa===null?"In der Planung steht kein Kamerawinkel, die Kamera kann bleiben, wie sie ist.":isNaN(r)?"":"180° Unterschied sind schon herausgerechnet.";
    if(Math.abs(Math.abs(v)-d)>.3)t=d<Math.abs(v)?"Richtige Richtung, seit der letzten Messung besser.":"Seit der letzten Messung schlechter. Bitte andersherum drehen.";
    return`<div class="werte">${zeile(p.pa===null?"Beliebig":komma((p.pa%180+180)%180)+"°","Zielwinkel laut Planung")}${zeile(isNaN(ist)?"–":komma((ist%180+180)%180)+"°",w&&!da?"zuletzt gelöst, anderes Ziel":"gemessen")}${zeile(isNaN(r)?"–":d<=1?"Passt":komma(d)+"°",d<=1?"Kamerawinkel":"noch drehen",isNaN(r)?"":d<=1?"gut":d<=3?"mittel":"schlecht")}</div>${t?`<p>${t}</p>`:""}`}
  return""}
function aktionen(){
  const s=solver(),k=(t,n,c="",aus=false)=>`<button data-t="${t}" class="${c}" ${aus?"disabled":""}>${n}</button>`,belegt=nimmtAuf();
  if(schritt===0)return KALPLAN.an()?"":`<button form="plan" class="${schmutzig||P().ra===undefined?"haupt":""}">${kalSerie()?"Speichern":"Speichern und in INDIGO einstellen"}</button>`;
  if(schritt===2)return(busy(KAM)==="FOCUSING"?k("abkam","Abbrechen","stopp"):k("fokus","Autofokus starten","haupt",belegt||!!busy(KAM)||!gewaehlt(KAM,"FILTER_FOCUSER_LIST"))+k("maske","Manuell","",belegt||!!busy(KAM)));
  if(schritt===3)return paAktionen(k);
  if(schritt===4){if(s&&busy(s))return k("absol","Abbrechen","stopp");const aus=belegt||!s||P().ra===undefined||!!busy(KAM);return k("ziel",geloest()?"Ziel erneut anfahren":"Ziel anfahren",geloest()?"":"haupt",aus)+k("messen","Winkel messen",geloest()?"haupt":"",aus)}
  if(schritt===5)return imGuiding()?k("abgui","Guiding beenden","stopp",belegt):k("guiden","Ohne Kalibrierung starten",kalibriert()?"haupt":"",!kalibriert())+k("kalibriere","Mit Kalibrierung starten",kalibriert()?"":"haupt")+k("guidefokus","Fokussieren","",belegt);
  return""}
const fertig=x=>["ok","warn","weg"].includes(x);
/* Runder Knopf oben rechts, immer am selben Platz: startet auf der Aufnahmeseite, während einer Aufnahme bricht er auf jeder Seite ab. */
function hauptknopf(){
  if(nimmtAuf())return halteknopf("abauf");
  const grund=schritt!==6?"Startet auf der Seite Aufnahme":P().ra===undefined?"Erst ein Ziel planen":busy(KAM)||TEST.laeuft()||KAL.haengt()||paMisst()?"Die Kamera ist beschäftigt":"";
  return`<button data-t="auf" class="haupt" aria-label="Aufnahme starten" title="${grund||"Aufnahme starten"}"${grund?" disabled":""}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/></svg></button>`}
const ZUSTAND={ok:"erledigt",warn:"mit Hinweis",nein:"Problem",offen:"offen",weg:"übersprungen"};
/* Rechts oben in der Prüfung: den Schritt überspringen oder doch prüfen. */
function zeigeWeg(st){
  const b=$("#weg"),x=st[schritt];b.hidden=!offen||schritt===6||fertig(x)&&x!=="weg";b.dataset.weg=schritt;b.textContent=x==="weg"?"Doch prüfen":"Überspringen"}
function ueberspringe(i){const h={...S.haken||{}};if(frisch(h[i]))delete h[i];else{h[i]=Date.now();if(i===schritt)wechsle(i+1)}return speichere({haken:h})}
const T={...PAT,
  fokus:fokussiere, messen:()=>starte(solver(),"SOLVE"), kalibriere:()=>starte(GUI,"CALIBRATION_AND_GUIDING"), guiden:()=>starte(GUI,"GUIDING"),
  abkam:()=>schalte(KAM,"AGENT_ABORT_PROCESS","ABORT"), absol:()=>schalte(solver(),"AGENT_ABORT_PROCESS","ABORT"), abgui:()=>schalte(GUI,"AGENT_ABORT_PROCESS","ABORT"),
  ziel:()=>frage("Ziel anfahren?",`Die Montierung fährt zu ${P().name}, löst ein Bild und zentriert.\nSind Weg und Kabel frei?`,"Montierung bewegen",fahreAn),
  auf:()=>{const o=offene(),q=plansequenz();frage("Aufnahme starten?",(o.length?"Noch offen:\n"+o.join("\n")+"\n\n":"Alle Schritte sind erledigt.\n\n")+(P().weg==="serie"?`${P().anzahl} Lights zu ${P().zeit} s von ${P().name}${filterJetzt()?`, Filter „${filterJetzt()}“`:""}.`:NSEQ.frage(P()))+(P().start&&planStart()-Date.now()>3e5?`\n\nGeplant ist der Start erst um ${P().start} Uhr.`:""),o.length?"Trotzdem starten":"Starten",nimmAuf)},
  kalib:KAL.oeffne, maske:()=>MASKE.oeffne("haupt"), guidefokus:()=>MASKE.oeffne("guide"),
  abauf:()=>FLIP.laeuft()?FLIP.stopp():sequenz()?stoppeSequenz():schalte(KAM,"AGENT_ABORT_PROCESS","ABORT")};

/* Größter Versatz beim Dithern in Pixeln der Guiding-Kamera. Er steht nur in INDIGO, nicht im Plan, damit es keine zwei Werte gibt. */
const versatz=()=>zahl(GUI,"AGENT_GUIDER_SETTINGS","DITHERING_MAX_AMOUNT");
function versatzText(){ // „, höchstens 1 px (etwa 6 px im Bild)“
  const v=versatz(),m=v*zahl(GUI,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH")/zahl(KAM,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH");
  return isNaN(v)?"":`, höchstens ${zeigeZahl(v)} px`+(m>0&&isFinite(m)?` (etwa ${komma(m,m<3?1:0)} px im Bild)`:"")}
/* Formular: nur füllen, solange niemand darin tippt. */
let schmutzig=false,gefuellt="",objekt=null; // objekt: Angaben eines eingelesenen Ziels, solange das Formular nicht gespeichert ist
/* Was zum Himmelsobjekt gehört und nicht im Formular steht. Bei anderen Koordinaten gilt es nicht mehr. */
function objektwerte(ra,dec){const q=[objekt,P()].find(o=>o&&o.ra!==undefined&&abstand(o.ra,o.dec,ra,dec)<.05)||{};return{ziel:q.ziel??null,mag:q.mag??null,groesse:q.groesse||"",notiz:q.notiz||""}}
/* „Größe 10′ × 6,9′ · 8,4 mag · Opposition 14. Apr.“ */
const groesseText=g=>String(g||"").replace(/''|"/g,"″").replace(/'/g,"′").replace(/\s*x\s*/g," × ").replace(/(\d)\.(\d)/g,"$1,$2");
const objektText=z=>[z.groesse&&"Größe "+groesseText(z.groesse),z.mag!=null&&zeigeZahl(z.mag)+" mag","Opposition "+opposition(z.ra,z.dec)].filter(Boolean).map(x=>x.replace(/ /g,"\u00a0")).join(" · ");
/* Der Tag, an dem das Ziel um Mitternacht (Ortszeit der Sonne) im Süden steht, also am längsten zu sehen ist. RA mit Präzession, sonst fehlt ein halber Tag. */
const opp_={};
function opposition(ra,dec){
  const d=new Date();d.setHours(0,0,0,0);const k=d.getTime()+"|"+ra+"|"+dec;if(opp_[k])return opp_[k];
  const r=ra+(d.getFullYear()-2000)*(3.075+1.336*Math.sin(ra*15*rad)*Math.tan(Math.max(-80,Math.min(80,dec))*rad))/3600,f=t=>((r-aequator(sonnenlaenge(t),0)[0]-12)%24+36)%24-12; // nimmt jeden Tag um etwa 4 min ab
  let t=d.getTime();for(let i=0;i<367&&!(f(t)>=0&&f(t)<1&&f(t+864e5)<0);i++)t+=864e5;
  return opp_[k]=new Date(t+432e5).toLocaleDateString("de-DE",{day:"numeric",month:"short"})}
function formular(){
  const f=$("#plan"),p=P(),wahl=(el,l,ist)=>{const h=l.map(([v,n])=>`<option value="${sicher(v)}">${sicher(n)}</option>`).join("");if(el._h!==h){const alt=el.value;setze(el,h);el.value=schmutzig?alt:ist;if(el.selectedIndex<0)el.selectedIndex=0}};
  wahl(f.weg,[["serie","Ohne Sequenz, nur Lights"],...(NSEQ.gewaehltIn(p)||!p.weg||p.weg==="serie"?[]:[[p.weg,`„${p.weg}“ gibt es nicht`]]),...NSEQ.auswahl()],NSEQ.echt(p.weg)||"serie");
  $("#planablauf").disabled=!plansequenz({...p,weg:f.weg.value});
  const fl=[...new Set([...filterListe().map(([,n])=>n),...(p.filter?[p.filter]:[])])];wahl(f.filter,filterrad()?[["","nicht prüfen"],...fl.map(n=>[n,n])]:[["","kein Rad"]],filterrad()?p.filter||"":"");f.filter.disabled=!filterrad();
  const v=versatz(),key=JSON.stringify([p,isNaN(v)?null:v,f.weg._h,f.filter._h]);
  f.versatz.disabled=isNaN(v)||f.dither.value==="0";if(schmutzig||key===gefuellt||!standDa)return;gefuellt=key;
  const t=v=>v==null?"":String(v).replace(".",",");
  f.elements.name.value=p.name||"";f.ra.value=p.ra===undefined?"":sexa(p.ra,true);f.dec.value=p.dec===undefined?"":sexa(p.dec);f.pa.value=t(p.pa);f.start.value=p.start||"";
  f.anzahl.value=p.anzahl||60;f.zeit.value=t(p.zeit||120);f.dither.value=p.dither??1;f.versatz.value=f.versatz.dataset.ist=isNaN(v)?"":t(v);f.versatz.disabled=isNaN(v)||f.dither.value==="0";f.weg.value=NSEQ.echt(p.weg)||"serie";f.fokusgrad.value=t(p.fokusgrad||NSEQ.GRAD);f.fokusgrad.disabled=!NSEQ.mitFokus(p.weg);f.filter.value=filterrad()?p.filter||"":""}
$("#plan").oninput=()=>{schmutzig=true;$("#formfehler").textContent="";plane()};
$("#planablauf").onclick=()=>SEQ.oeffne();
$("#plan").weg.addEventListener("change",e=>{$("#plan").fokusgrad.disabled=!NSEQ.mitFokus(e.target.value)});
/* Koordinaten: Einfügen nimmt auch beide zusammen an, beim Verlassen des Feldes steht der Wert wieder in der Schreibweise von Telescopius. */
for(const[n,max]of[["ra",24],["dec",90]]){
  $("#plan")[n].addEventListener("change",e=>{const v=lies(e.target.value,max);if(!isNaN(v)&&(n==="dec"||v>=0))e.target.value=sexa(n==="ra"?v%24:v,n==="ra")});
  $("#plan")[n].addEventListener("paste",e=>{const z=paar(e.clipboardData.getData("text"));if(!z)return;e.preventDefault();const f=$("#plan");f.ra.value=sexa(z.ra,true);f.dec.value=sexa(z.dec);f.oninput()})}
/* Trägt ein eingelesenes Ziel in das Formular ein. Gespeichert wird erst mit dem Knopf. Bei einem anderen Ziel gelten Winkel und Startzeit des alten nicht mehr. */
function trageEin(z){
  const f=$("#plan"),p=P(),nah=p.ra!==undefined&&abstand(p.ra,p.dec,z.ra,z.dec)<3,name=z.name||(nah?(p.name||"").replace(/ Pane \d+$/,""):"");
  KALPLAN.lights();wechsle(0);f.elements.name.value=(name+(name&&z.teil?" "+z.teil:"")).slice(0,80);f.ra.value=sexa(z.ra,true);f.dec.value=sexa(z.dec);
  if(z.pa!=null)f.pa.value=String(Math.round((z.pa%360+360)%360*100)/100).replace(".",",");else if(!nah||z.ziel)f.pa.value="";if(!nah)f.start.value="";
  // Ein Ziel aus der Zielliste bringt auch mit, wie viel noch fehlt.
  objekt={ra:z.ra,dec:z.dec,ziel:z.ziel,mag:z.mag,groesse:z.groesse,notiz:z.notiz};for(const n of["anzahl","zeit","fokusgrad"])if(z[n]>0)f[n].value=String(z[n]).replace(".",",");
  for(const n of["dither","filter","weg"])if(z[n]!=null&&!f[n].disabled&&[...f[n].options].some(o=>o.value===String(z[n])))f[n].value=z[n];
  f.fokusgrad.disabled=!NSEQ.mitFokus(f.weg.value);f.oninput();if(!name){$("#formfehler").textContent="Im Export steht kein Zielname. Bitte noch eintragen.";f.elements.name.focus()}}
$("#planimport").onclick=()=>ZIEL.oeffne();$("#planliste").onclick=()=>ZLISTE.oeffne();
/* Die Konfiguration von INDIGO steht unter „Geräte“, gespeichert wird sie mit dem Plan. Auswählen allein ändert in INDIGO nichts, das macht erst der Knopf. */
function zeigeKonfig(){
  const el=$("#konfig"),b=$("#konfigladen"),da=eig(KON,"AGENT_CONFIG_LOAD"),letzte=eig(KON,"AGENT_CONFIG_LAST_CONFIG")||{items:{}};$("#konfigwahl").hidden=b.hidden=!da;if(!da)return;const k=P().konfig||"",l=Object.keys(da.items);
  setze(el,[["","keins"],...(k&&!l.includes(k)?[k,...l]:l).map(n=>[n,n])].map(([v,n])=>`<option value="${sicher(v)}">${sicher(n)}</option>`).join(""));el.disabled=nimmtAuf();if(document.activeElement!==el)el.value=k;
  const laedt=da.state==="Busy"||letzte.state==="Busy",drin=!!k&&gleicherName(letzte.items.NAME,k),s=konfigSperre();
  b.textContent=laedt?"Lädt …":drin?"Neu laden":"Laden";b.classList.toggle("haupt",!!k&&!laedt&&!(drin&&letzte.state!=="Alert"));b.disabled=!k||laedt||!!s||!l.includes(k);
  b.title=laedt?"":!k?"Erst eine Konfiguration wählen":!l.includes(k)?"INDIGO kennt diese Konfiguration nicht":s||(drin?letzte.state==="Alert"?"Zuletzt nicht vollständig geladen":"Ist geladen":"Noch nicht geladen")}
$("#konfigladen").onclick=()=>tu(()=>ladeKonfig(P().konfig));
$("#konfig").onchange=e=>{const k=e.target.value;e.target.blur();tu(()=>speichere({plan:{...P(),konfig:k}}))};
$("#plan").onsubmit=e=>{e.preventDefault();const f=e.target,z=(n,von,bis,leer)=>{const t=f[n].value.trim().replace(",",".").replace("−","-");if(!t&&leer)return null;const v=Number(t);if(t===""||!isFinite(v)||v<von||v>bis)throw Error("Bitte prüfen: "+f[n].parentNode.firstChild.textContent);return v};
  try{
    const ra=lies(f.ra.value,24),dec=lies(f.dec.value,90);if(isNaN(ra)||ra<0)throw Error("Bitte prüfen: RA, zum Beispiel 0 42 44");if(isNaN(dec))throw Error("Bitte prüfen: Dec, zum Beispiel 41 16 08");
    const ist=(e,i)=>{const v=zahl(KAM,e,i);return isNaN(v)?null:v}; // Kamerawerte stehen unter „Geräte“ bei der Kamera
    const alt=P(),nah=(a,b)=>a!==undefined&&Math.abs(a-b)<1/3600; // gerundete Anzeige darf genaue Werte nicht verschlechtern
    const plan={name:f.elements.name.value.trim()||"Ohne Namen",ra:nah(alt.ra,ra)?alt.ra:ra%24,dec:nah(alt.dec,dec)?alt.dec:dec,pa:z("pa",-360,360,true),start:f.start.value,anzahl:Math.round(z("anzahl",1,9999)),zeit:z("zeit",.001,3600),dither:Number(f.dither.value),temp:alt.temp??null,gain:alt.gain??ist("CCD_GAIN","GAIN"),offset:alt.offset??ist("CCD_OFFSET","OFFSET"),konfig:alt.konfig||"",weg:f.weg.value,fokusgrad:z("fokusgrad",.5,20),filter:filterrad()?f.filter.value:alt.filter||"",...objektwerte(ra,dec)};
    const neu=!f.versatz.disabled&&f.versatz.value!==f.versatz.dataset.ist?z("versatz",0,15):null;
    schmutzig=false;objekt=null;tu(async()=>{await speichere({plan});if(kalSerie())return;await stelleEin();if(neu!==null)await zahlSetzen(GUI,"AGENT_GUIDER_SETTINGS",{DITHERING_MAX_AMOUNT:neu});await NSEQ.legeAb()});
  }catch(x){$("#formfehler").textContent=x.message}};

/* Wechselt den Schritt, wo der Browser es kann, mit einem weichen Übergang. Über dem Bild wäre er nur unruhig. */
function wechsle(neu,hoch=true){
  neu=Math.max(0,Math.min(6,neu));if(neu===schritt)return;
  const h=document.documentElement,bild=bildmodus(),r=neu>schritt?"vor":"zurueck",tun=()=>{if(hoch)scrollTo(0,0);zeige()};if(schritt!==3)davor=schritt;schritt=neu;
  if(!document.startViewTransition||bild||bildmodus()||matchMedia("(prefers-reduced-motion:reduce)").matches)return tun();
  h.dataset.wechsel=r;const v=document.startViewTransition(tun),aus=()=>{if(wechsle.v===v)delete h.dataset.wechsel};wechsle.v=v;v.ready.catch(()=>{});v.finished.then(aus,aus)}

/* Rechts unten über dem Bild soll nichts scrollen: rückt so weit zusammen, bis alles hineinpasst, siehe .eng1 bis .eng4. */
let passtKey="";
function passeEin(){
  const el=$("#rechts"),an=bildmodus(),key=an?[el.clientWidth,el.clientHeight,$("#punkte")._h,$("#lauf")._h,$("#aktionen")._h,$("#testbild").hidden].join("|"):"";
  if(key===passtKey)return;passtKey=key;const stufe=n=>{for(let i=1;i<5;i++)el.classList.toggle("eng"+i,i<=n)};
  stufe(0);if(an)for(let n=1;n<5&&el.scrollHeight>el.clientHeight;n++)stufe(n)}

function zeige(){
  try{sessionStorage.setItem("waid-schritt",schritt)}catch(e){}
  const da=offen&&Date.now()-geladen>1200,st=SCHRITTE.map((s,i)=>status(i));
  const s=SCHRITTE[schritt],warn=alarme(),al=[...KONTAKT.text(),...(offen?[]:["Keine Verbindung zu INDIGO ("+HOST+"). Ich versuche es weiter."]),...warn,...(fehler?[fehler]:[])];
  $("#alarm").hidden=!al.length;setze($("#alarm"),al.map(sicher).join("<br>"));
  $("#titel").textContent=(schritt+1)+". "+s.n;$("#text").textContent=s.t;$("#text").hidden=!s.t;
  $("#plan").hidden=schritt!==0||KALPLAN.an();KALPLAN.zeige();$("#planimport").hidden=$("#planliste").hidden=schritt!==0||KALPLAN.an();formular();zeigeKonfig();zeigeAblauf();
  setze($("#live"),offen?live():"");
  merkeWarnungen(warn);zeigeStatus(st);zeigeAufnahme();zeigeKuehlung();zeigeKontrolle();zeigeWinkel();zeigePolar();zeigeMenue();KAL.zeige();SPEICHER.zeige();GERAETE.zeige();EINST.zeige();ORT.zeige();NSEQ.merke();STROM.zeige();RADF.zeige();MONT.zeige();NULLEN.zeige();ABW.zeige();MASKE.zeige();TEST.zeige();SEQ.zeige();FLIP.zeige();
  const l=(da?[...s.f(),...(s.mehr?s.mehr():[])]:[]).filter(x=>!warn.includes(x.t)); // steht schon oben
  l.forEach((x,i)=>{FIX[i]=x.fix});
  setze($("#punkte"),l.length||da?l.map((x,i)=>`<li><span class="z ${x.s}">${Zeichen[x.s]}</span><span>${sicher(x.t)}${x.u?`<small>${sicher(x.u)}</small>`:""}</span>${x.fix?`<button data-f="${i}" ${nimmtAuf()&&!x.fix.liest?"disabled":""}>${x.name}</button>`:""}</li>`).join(""):"<li><span></span><span>Lese Werte aus INDIGO …</span></li>");
  zeigeAnsicht();$("#ptitel").textContent=schritt===6?kalSerie()?bildart().n:"Aufnahme":schritt===2?"Autofokus":"Prüfung";$("#hauptplatz").toggleAttribute("hidden",!da);if(da)setze($("#hauptplatz"),hauptknopf());zeigeWeg(st);
  setze($("#aktionen"),da||schritt===0?aktionen():"");$("#formfehler").hidden=schritt!==0;
  $("#logbox").hidden=schritt!==6||!log.length;$("#verlaufleer").hidden=!$("#logbox").hidden||!$("#warnbox").hidden;setze($("#log"),log.map(x=>`<li>${uhr(x.z)} ${sicher(x.t)}</li>`).join(""));
  passeEin();
}
document.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;
  if(b.dataset.weg)tu(()=>ueberspringe(Number(b.dataset.weg)));
  else if(b.dataset.s){fehler="";wechsle(Number(b.dataset.s),false);plane()}
  else if(b.dataset.f&&FIX[b.dataset.f])tu(FIX[b.dataset.f]);
  else if(b.dataset.t)tu(T[b.dataset.t])});
/* Im Burgermenü hat Polar Alignment einen eigenen Eintrag. Er öffnet den Schritt, ohne die Seite neu zu laden. „Waid“ ganz oben führt von dort zurück. */
const menueLink=[...document.querySelectorAll('#menue [data-ziel^="/?"]:not(.kopfzeile)')],istPolar=a=>a.dataset.ziel.includes("schritt=polar"),polarLink=menueLink.find(istPolar),kalibLink=menueLink.find(a=>a.dataset.ziel.includes("kalibrierung")),zielLink=menueLink.find(a=>a.dataset.ziel.includes("telescopius")),speicherLink=menueLink.find(a=>a.dataset.ziel.includes("?speicher")),mitLink=menueLink.find(a=>a.dataset.ziel.includes("?mitteilungen")),neuLink=menueLink.find(a=>a.dataset.ziel.includes("?neu")),parkLink=menueLink.find(a=>a.dataset.ziel.includes("?parken")),fokusLink=menueLink.find(a=>a.dataset.ziel.includes("?fokussieren")),kopfLink=document.querySelector("#menue .kopfzeile");
function zeigeMenue(){if(schritt===3)polarLink.setAttribute("aria-current","page");else polarLink.removeAttribute("aria-current")}
polarLink.addEventListener("click",e=>{e.preventDefault();wechsle(3)});
zielLink.addEventListener("click",e=>{e.preventDefault();ZIEL.oeffne()});
kalibLink.addEventListener("click",e=>{e.preventDefault();KAL.oeffne()});
fokusLink.addEventListener("click",e=>{e.preventDefault();MASKE.oeffne()});
speicherLink.addEventListener("click",e=>{e.preventDefault();SPEICHER.oeffne()});
mitLink.addEventListener("click",e=>{e.preventDefault();MIT.oeffne()});
kopfLink.addEventListener("click",e=>{e.preventDefault();if(schritt===3)wechsle(davor)});
parkLink.addEventListener("click",e=>{e.preventDefault();MONT.oeffne()});
menueLink.find(a=>a.dataset.ziel.includes("?nullen")).addEventListener("click",e=>{e.preventDefault();NULLEN.oeffne()});
menueLink.find(a=>a.dataset.ziel.includes("?sequenz")).addEventListener("click",e=>{e.preventDefault();SEQ.oeffne()});
menueLink.find(a=>a.dataset.ziel.includes("?flip")).addEventListener("click",e=>{e.preventDefault();FLIP.oeffne()});
menueLink.find(a=>a.dataset.ziel.includes("?ort")).addEventListener("click",e=>{e.preventDefault();ORT.oeffne()});
menueLink.find(a=>a.dataset.ziel.includes("?panorama")).addEventListener("click",e=>{e.preventDefault();PANO.einstellungen()});
menueLink.find(a=>a.dataset.ziel.includes("?zugang")).addEventListener("click",e=>{e.preventDefault();ZUGANG.oeffne()});
neuLink.addEventListener("click",e=>{e.preventDefault();neueSession()});
const neueSession=()=>frage("Neue Session beginnen?","Erledigte und übersprungene Schritte werden zurückgesetzt. Der Plan bleibt stehen, an INDIGO ändert sich nichts.","Neu beginnen",()=>{schritt=0;PA.verlauf=[];fokusNeu();return speichere({haken:null,af:null,pa:null,fertig:null,bilder:null,flats:null,nullen:null,genullt:null,abw:null})});
function los(){hole().then(()=>{verbinde();setTimeout(plane,1500)});zeige()}
starteSeite(los);
if(Q.has("telescopius"))ZIEL.ausAdresse();else if(Q.has("kalibrierung"))KAL.oeffne();else if(Q.has("fokussieren"))MASKE.oeffne();else if(Q.has("speicher"))SPEICHER.oeffne();else if(Q.has("mitteilungen"))MIT.oeffne();else if(Q.has("sequenz"))SEQ.oeffne();else if(Q.has("flip"))FLIP.oeffne();else if(Q.has("parken"))MONT.oeffne();else if(Q.has("nullen"))NULLEN.oeffne();else if(Q.has("ort"))ORT.oeffne();else if(Q.has("panorama"))PANO.einstellungen();else if(Q.has("zugang"))ZUGANG.oeffne();else if(Q.has("neu"))neueSession();
