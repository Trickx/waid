// SPDX-License-Identifier: GPL-3.0-only
/* Checkliste. Baut auf gemeinsam.js auf. */
/* Der Tab merkt sich den Schritt. Neu laden bleibt dort, ein neuer Tab beginnt mit der Planung. */
const alterSchritt=()=>{if(Q.get("schritt")==="polar")return 3;try{return Math.max(0,Math.min(6,Math.trunc(Number(sessionStorage.getItem("waid-schritt")))||0))}catch(e){return 0}};
let schritt=alterSchritt(), davor=0, vorFokus=null;
{const q=new URLSearchParams(Q);for(const n of["schritt","kalibrierung","telescopius","speicher","mitteilungen","name","ra","dec","pa"])q.delete(n);history.replaceState(null,"",location.pathname+(q.size?"?"+q:""))} // Neu laden bleibt dann beim zuletzt gezeigten Schritt
const M={bild:0,bildZeit:0,winkel:null};
const bereit=()=>{};

/* Ereignisse, die ein Ergebnis festhalten, auch wenn A1 den Vorgang gestartet hat. */
function geaendert(g,p,vor,neu){
  aufnahmeGeaendert(g,p,vor,neu);fokusGeaendert(g,p,vor,neu);winkelGeaendert(g,p,vor,neu);polarGeaendert(g,p,vor,neu);konfigGeaendert(g,p,neu);if(g===KAM&&p==="CCD_TEMPERATURE")sollGeaendert(neu);
  if(p==="AGENT_START_PROCESS"&&vor.state==="Busy"&&neu.state!=="Busy"){
    const was=Object.keys(vor.items).find(k=>vor.items[k]===true)||M["lief"+g];
    if(g===KAM&&was==="FOCUSING"){
      if(neu.state==="Ok")fokusFertig({zeit:Date.now(),pos:zahl(KAM,"FOCUSER_POSITION","POSITION"),temp:zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"),hfd:zahl(KAM,"AGENT_IMAGER_STATS","HFD"),...fokusErgebnis()});
      else fehler="Der Autofokus ist fehlgeschlagen. "+(log[0]?log[0].t:"");
      if(vorFokus){const b=vorFokus;vorFokus=null;zahlSetzen(KAM,"AGENT_IMAGER_BATCH",b).catch(zeigeFehler)}
    }
    if(g===KAM&&was==="EXPOSURE"&&lights()){if(neu.state==="Ok")speichere({fertig:Date.now()});else fehler="Die Aufnahmeserie wurde beendet. "+(log[0]?log[0].t:"")}
    if(SOLVER.includes(g)&&neu.state==="Alert"&&!PALAUF.includes(was))fehler="Der Solver ist gescheitert. "+(log[0]?log[0].t:"");
    if(g===GUI&&neu.state==="Alert")fehler="Das Guiding ist gescheitert. "+(log[0]?log[0].t:"");
  }
  if(p==="AGENT_START_PROCESS"&&neu.state==="Busy"){const w=Object.keys(neu.items).find(k=>neu.items[k]===true);if(w)M["lief"+g]=w}
  if(g===SKR&&p==="SEQUENCE_STATE"&&vor.state==="Busy"&&neu.state!=="Busy"){if(neu.state==="Ok")speichere({fertig:Date.now()});else fehler="Die Sequenz wurde beendet. "+(wert(SKR,"SEQUENCE_FAILURE","MESSAGE")||(log[0]?log[0].t:""))}
  if(g===KAM&&p==="AGENT_IMAGER_STATS"){const f=neu.items.FRAME+"/"+neu.items.PHASE;if(f!==M.bild){M.bild=f;M.bildZeit=Date.now()}}
  if(p==="AGENT_PLATESOLVER_WCS"&&neu.state==="Ok"&&Number(neu.items.WIDTH)>0&&(vor.state!=="Ok"||vor.items.ANGLE!==neu.items.ANGLE)){
    M.davor=M.winkel;M.winkel=Number(neu.items.ANGLE)}
}
/* ---------- Konfiguration laden und ihre Werte in den Plan übernehmen ---------- */
const KF={laedt:null,temp:undefined,um:0};
const gleicherName=(a,b)=>String(a||"").replace(/_/g," ")===String(b||"").replace(/_/g," ");
const ladeKonfig=name=>frage("Konfiguration „"+name+"“ laden?","INDIGO wählt dabei Geräte und Einstellungen neu und kühlt die Kamera, wenn das dafür eingerichtet ist. Laufende Vorgänge vorher beenden.","Laden",async()=>{
  KF.laedt={name,um:Date.now()};KF.temp=undefined;
  try{await schalte(KON,"AGENT_CONFIG_LOAD",name)}catch(x){KF.laedt=null;throw x}});
function konfigGeaendert(g,p,neu){
  if(g===KON&&p==="AGENT_CONFIG_LOAD"&&neu.state==="Busy")KF.temp=undefined; // auch wenn A1 lädt
  const l=KF.laedt;if(!l||g!==KON||p!=="AGENT_CONFIG_LAST_CONFIG"||neu.state==="Busy")return;
  if(neu.state==="Alert"){KF.laedt=null;fehler="Die Konfiguration ließ sich nicht vollständig laden. "+(log[0]?log[0].t:"");return}
  if(!gleicherName(neu.items.NAME,l.name))return;
  KF.laedt=null;setTimeout(()=>bieteWerte(l.name),PROBE?1500:5e3)} // Gain und Kühlung folgen kurz danach
/* Das Kameraskript meldet das Endziel, zum Beispiel „Kuehlung -10 in 10 Minuten“. Der Sollwert selbst wandert beim langsamen Kühlen noch. */
function kuehlMeldung(t){const m=t.match(/K(?:ü|ue)hlung (aus|[-−]?\d+(?:[.,]\d+)?)/);if(m&&/nach '/.test(t)){KF.temp=m[1]==="aus"?null:Number(m[1].replace(",",".").replace("−","-"));KF.um=Date.now();if(/ in \d+ Min/.test(t))FR.bis=Date.now()+4e4}}
/* Eine INDIGO-Konfiguration enthält selbst keine Temperatur. Sie steht im Kameraskript: "Name": { kuehlung: -10, … }.
   Gibt Grad zurück, null für „aus“ und undefined, wenn dort nichts steht. */
function skriptTemp(name){
  if(!name)return undefined;const n=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/[_ ]/g,"[_ ]"),muster=RegExp("^\\s*[\"']"+n+"[\"']\\s*:\\s*\\{[^}]*?k(?:ü|ue)hlung\\s*:\\s*([\"']aus[\"']|-?\\d+(?:\\.\\d+)?)","m");
  for(const[k,x]of Object.entries(G[SKR]||{})){const m=/^AGENT_SCRIPTING_SCRIPT_\d+$/.test(k)&&String(x.items.SCRIPT||"").match(muster);if(m)return/aus/.test(m[1])?null:Number(m[1])}}
/* Was in INDIGO anders steht als im Plan. */
function andereWerte(frisch){
  const p=P(),o={},g=zahl(KAM,"CCD_GAIN","GAIN"),f=zahl(KAM,"CCD_OFFSET","OFFSET"),k=eig(KAM,"CCD_TEMPERATURE"),soll=k&&k.soll.TEMPERATURE;
  if(!isNaN(g)&&!(p.gain!=null&&gleich(g,p.gain)))o.gain=g;if(!isNaN(f)&&!(p.offset!=null&&gleich(f,p.offset)))o.offset=f;
  let t=wert(KAM,"CCD_COOLER","ON")!==true||rampeAktiv()?null:KF.temp!=null&&(fremdeRampe()||Date.now()-KF.um<6e4)?KF.temp:fremdeRampe()||soll===undefined||!frisch&&p.temp!=null?null:Math.round(soll*10)/10;
  if(t==null&&p.temp==null)t=skriptTemp(p.konfig);
  if(t!=null&&t>=-50&&t<=40&&!(p.temp!=null&&gleich(t,p.temp)))o.temp=t;
  return o}
const werteText=o=>[["temp","Sensortemperatur"," °C"],["gain","Gain",""],["offset","Offset",""]].filter(([k])=>k in o).map(([k,n,e])=>`${n} ${zeigeZahl(o[k])}${e} (im Plan ${P()[k]==null?"leer":zeigeZahl(P()[k])+e})`).join(", ");
const zeigeZahl=v=>String(v).replace(".",",").replace("-","−");
function bieteWerte(name){
  if(!offen||P().ra===undefined)return;if($("#frage").open){setTimeout(()=>bieteWerte(name),1e3);return}
  const o=andereWerte(true);if(!Object.keys(o).length)return;
  frage("Werte in den Plan übernehmen?","Nach dem Laden von „"+name+"“ steht in INDIGO: "+werteText(o)+". Ziel, Anzahl und Belichtung bleiben, wie sie sind.","Übernehmen",()=>uebernimmWerte(o))}
async function uebernimmWerte(o){
  const f=$("#plan");if(schmutzig)for(const k in o)f[k].value=String(o[k]).replace(".",","); // angefangene Eingaben bleiben erhalten
  await speichere({plan:{...P(),...o}})}
/* ---------- Rechnen ---------- */
function lies(t,max){ // „00 42 44“, „00h42m44s“, „0.7123“, „0,7123“
  t=String(t).trim().replace(/−/g,"-").replace(",",".");const m=t.match(/\d+(\.\d+)?/g);
  if(!m||m.length>3||/[^\d\s.:+\-hmsd°'"′″]/i.test(t))return NaN;
  if(m.slice(1).some(x=>Number(x)>=60))return NaN;
  const v=m.reduce((s,x,i)=>s+Number(x)/60**i,0)*(t[0]==="-"?-1:1);return Math.abs(v)<=max?v:NaN}
function sexa(v,stunden){const s=Math.round(Math.abs(v)*3600),z=n=>String(n).padStart(2,"0");return(v<0?"−":stunden?"":"+")+z(Math.floor(s/3600))+" "+z(Math.floor(s/60)%60)+" "+z(s%60)}
function hoehe(ra,dec,t){const b=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE")*rad,h=(sternzeit(t)-ra)*15*rad,d=dec*rad;return Math.asin(Math.sin(b)*Math.sin(d)+Math.cos(b)*Math.cos(d)*Math.cos(h))/rad}
const bisMeridian=(ra,t)=>(((ra-sternzeit(t))%24+24)%24)/1.0027379; // Stunden
function abstand(r1,d1,r2,d2){const a=Math.sin((d1-d2)*rad/2)**2+Math.cos(d1*rad)*Math.cos(d2*rad)*Math.sin((r1-r2)*15*rad/2)**2;return 2*Math.asin(Math.min(1,Math.sqrt(a)))/rad}
const rest=(soll,ist)=>(((soll-ist+90)%180)+180)%180-90;
/* Liest eine gespeicherte Sequenz so weit, wie es für den Vergleich nötig ist. */
function sequenzen(){return Object.entries(G[SKR]||{}).filter(([n,x])=>/^AGENT_SCRIPTING_SCRIPT_\d+$/.test(n)&&/new Sequence\(/.test(x.items.SCRIPT||"")).map(([n,x])=>({id:n,titel:String(x.items.NAME).replace(/^#SEQUENCE\s+/,""),text:x.items.SCRIPT.replace(/^\s*\/\/.*$/gm,"")}))}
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
  else await speichere({plan:{...P(),start:zeit}})}
function pruefPlan(){
  const c=liste(),p=entwurf(),jetzt=Date.now(); // dieselben Werte wie im Nachtverlauf, auch ungespeicherte
  if(schmutzig){c.warn("Änderungen sind noch nicht gespeichert");if(p.ra===undefined){c.nein("Bitte RA und Dec prüfen");return c.l}if(!(p.anzahl>0&&p.zeit>0)){c.nein("Bitte Anzahl und Belichtung prüfen");return c.l}}
  if(p.ra===undefined){c.offen("Noch keine Session geplant","Aus Telescopius übernommene Ziele stehen hier schon drin.");return c.l}
  const sek=p.anzahl*p.zeit;
  c.ok(p.name+": RA "+sexa(p.ra,true)+", Dec "+sexa(p.dec));
  pruefStart(c,p,jetzt);
  if(!isNaN(sternzeit(jetzt))){
    const a=ablauf(p),ab=a?a.start:jetzt;
    const h=hoehe(p.ra,p.dec,ab),e=hoehe(p.ra,p.dec,ab+sek*1e3),t=`${umZeit(ab)} ${komma(h,0)}° hoch, nach ${dauer(sek)} ${komma(e,0)}°`;
    Math.min(h,e)<15?c.warn(t,"Das Ziel steht zu tief."):Math.min(h,e)<30?c.warn(t,"Unter 30° leidet die Bildqualität deutlich."):c.ok(t);
    const m=bisMeridian(p.ra,ab),mt="Meridiandurchgang um "+uhr(ab+m*36e5),flip=flippt(p);
    if(m*3600<sek)flip?c.ok(mt,"Die Sequenz macht den Flip selbst."):c.warn(mt,p.weg==="serie"?"Die einfache Serie flippt nicht. Kürzer planen oder eine Sequenz mit Meridian Flip nehmen.":"In der Sequenz fehlt der Baustein Meridian Flip.");
    else c.ok("Kein Meridiandurchgang während der Aufnahmen");
    if(a&&Math.max(ab,a.n.von)-ab>6e4)c.warn("Zum Start ist es noch nicht dunkel",a.n.name+" ab "+uhr(a.n.von)+".");
    if(a&&ab+sek*1e3-a.n.bis>6e4)c.warn("Die Aufnahmen enden nach der Nacht",a.n.name+" bis "+uhr(a.n.bis)+".");
    if(a)pruefMond(c,p,a);
  }
  c.ok(`${p.anzahl} Lights zu ${komma(p.zeit,p.zeit%1?1:0)} s, zusammen ${dauer(sek)}`);
  p.pa===null?c.warn("Kein Kamerawinkel geplant","Für eine zweite Nacht am selben Ziel sollte er gleich sein."):c.ok("Kamerawinkel "+komma(p.pa)+"°");
  if(schmutzig)return c.l; // INDIGO bekommt die Werte erst beim Speichern
  const s=solver();
  if(s){abstand(zahl(s,"AGENT_PLATESOLVER_GOTO_SETTINGS","RA"),zahl(s,"AGENT_PLATESOLVER_GOTO_SETTINGS","DEC"),p.ra,p.dec)<.01?c.ok("Ziel im Solver eingestellt"):c.nein("Im Solver steht ein anderes Ziel","",()=>stelleEin(),"Einstellen")}
  if(p.weg==="serie"){
    const o=wert(KAM,"CCD_LOCAL_MODE","OBJECT");if(o!==undefined)o===datei(p.name)?c.ok("Objektname für die Dateien: "+o):c.warn("Objektname in INDIGO: "+(o||"leer"),"Er steht im Dateinamen.",()=>stelleEin(),"Einstellen");
  }else{
    const q=plansequenz();if(!q)c.nein("Sequenz „"+p.weg+"“ gibt es nicht mehr");
    else{const i=inhalt(q.text),link=`Mit „Ziel aus Telescopius“ oder in A1 ändern.`;
      if(!i.ziele.length)c.warn("Die Sequenz fährt kein Ziel an","Das Teleskop muss vorher auf dem Ziel stehen.");
      else i.ziele.some(z=>abstand(z[0],z[1],p.ra,p.dec)<.02)?c.ok("Sequenz enthält das geplante Ziel"):c.nein("Die Sequenz fährt ein anderes Ziel an: RA "+sexa(i.ziele[0][0],true)+", Dec "+sexa(i.ziele[0][1]),link);
      const fremd=i.hoehe.find(z=>abstand(z[0],z[1],p.ra,p.dec)>=.02);
      if(fremd)c.nein("Die Sequenz prüft die Höhe eines anderen Ziels: RA "+sexa(fremd[0],true)+", Dec "+sexa(fremd[1]),"Sie wartet sonst womöglich die ganze Nacht. "+link);
      else if(i.hoehe.length)c.ok("Höhenprüfung gilt dem geplanten Ziel");
      if(p.dither>0&&i.guiding&&!i.dithern)c.warn("Die Sequenz schaltet Dithering nicht ein",link);
      if(i.objekt!==undefined&&i.objekt!==datei(p.name))c.warn("Objektname in der Sequenz: "+(i.objekt||"leer"),"Er steht im Dateinamen. "+link);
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
  const letzte=wert(KON,"AGENT_CONFIG_LAST_CONFIG","NAME"),laedt=(eig(KON,"AGENT_CONFIG_LAST_CONFIG")||{}).state==="Busy",anders=laedt?{}:andereWerte();
  if(laedt)c.offen("Konfiguration wird geladen …");
  else if(p.konfig&&letzte!==undefined)gleicherName(letzte,p.konfig)?c.ok("Konfiguration „"+p.konfig+"“ geladen"):c.nein("Zuletzt geladen: "+(letzte?"„"+letzte.replace(/_/g," ")+"“":"keine Konfiguration"),"Geplant ist „"+p.konfig+"“.",()=>ladeKonfig(p.konfig),"Laden");
  if(p.ra!==undefined&&Object.keys(anders).length)c.warn("In INDIGO steht etwas anderes als im Plan",werteText(anders),()=>uebernimmWerte(anders),"In den Plan");
  const kam=gewaehlt(KAM,"FILTER_CCD_LIST");
  if(G[KAM]){
    pruefKamera(c,p);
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
    else if(r.px>1.5)c.warn(`Guiding läuft, Fehler seit dem Start ${komma(r.v,2)}″`,"Das ist mehr als 1,5 Pixel im Bild.");
    else c.ok(`Guiding läuft, Fehler seit dem Start ${komma(r.v,2)}${r.e}`)}
  return c.l}
function alarme(){ // nur während der Aufnahmen, knapper Arbeitsspeicher und ein ausgefallenes Speicherziel immer
  const a=[...rechnerAlarme(),...SPEICHER.alarme(),...kuehlAlarme()],q=plansequenz();
  if(!nimmtAuf())return a;
  if(kalSerie()){ // ohne Himmel zählen nur Speicher und, bei Darks, die Temperatur
    if(gewaehlt(KAM,"CCD_FRAME_TYPE")==="DARK"&&P().temp!=null&&wert(KAM,"CCD_COOLER","ON")===true&&Math.abs(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")-P().temp)>2)a.push("Der Sensor hält die Temperatur nicht.");
    if(SPEICHER.frei()<500)a.push("Der Speicher ist fast voll.");
    return a}
  const nimmt=busy(KAM)==="EXPOSURE";
  if(nimmt&&!busy(GUI)&&!(S.haken||{})[5])a.push("Guiding läuft nicht.");
  if(nimmt&&wert(MON,"MOUNT_TRACKING","OFF")===true)a.push("Nachführung ist aus.");
  const z=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE");
  if(nimmt&&M.bildZeit&&zahl(KAM,"AGENT_IMAGER_STATS","PHASE")===3&&Date.now()-M.bildZeit>(z*1.5+90)*1e3)a.push("Seit "+dauer((Date.now()-M.bildZeit)/1e3)+" kein neues Bild.");
  if(P().temp!=null&&wert(KAM,"CCD_COOLER","ON")===true&&Math.abs(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")-P().temp)>2)a.push("Der Sensor hält die Temperatur nicht.");
  if(SPEICHER.frei()<500)a.push("Der Speicher ist fast voll.");
  a.push(...aufnahmeAlarme());
  return a}
function pruefLauf(){
  const c=liste(),p=P(),j=Date.now();
  if(!nimmtAuf()){
    if(frisch(S.fertig)){
      c.ok("Aufnahmen beendet um "+uhr(S.fertig));
      busy(GUI)?c.offen("Guiding läuft noch","",()=>schalte(GUI,"AGENT_ABORT_PROCESS","ABORT"),"Beenden"):c.ok("Guiding ist beendet");
      wert(MON,"MOUNT_PARK","PARKED")===true?c.ok("Montierung ist geparkt"):c.offen("Montierung ist nicht geparkt","",()=>MONT.frage("PARK"),"Parken");
      if(eig(KAM,"CCD_COOLER"))wert(KAM,"CCD_COOLER","ON")?c.offen("Kühlung läuft noch",rampeAktiv()?kuehlText(KU.s):"Erst aufwärmen, wenn auch Darks fertig sind.",rampeAktiv()?undefined:waerme,"Aufwärmen"):c.ok("Kühlung ist aus");
    }else c.offen("Aufnahme läuft noch nicht");
    const k=KAL.fertig();if(k)c.ok("Fertig: "+k,"",KAL.oeffne,"Weitere");else if(frisch(S.fertig))c.offen("Noch keine Kalibrierbilder","",KAL.oeffne,"Aufnehmen");
    return c.l}
  const al=alarme();al.forEach(t=>c.nein(t));if(!al.length)c.ok("Alles läuft");
  if(kalSerie())return c.l;
  if(p.ra!==undefined){const h=hoehe(p.ra,p.dec,j),m=bisMeridian(p.ra,j)*3600;
    if(!isNaN(h))h<30?c.warn("Ziel nur noch "+komma(h,0)+"° hoch"):c.ok("Ziel "+komma(h,0)+"° hoch");
    if(m<1800)c.warn("Meridiandurchgang in "+dauer(m),plansequenz()&&inhalt(plansequenz().text).flip?"Die Sequenz macht den Flip selbst.":"Diese Aufnahme flippt nicht von selbst.")}
  pruefFokus().filter(x=>x.s==="warn"&&/Seitdem/.test(x.t)).forEach(x=>c.warn(x.t,x.u));
  return c.l}

const SCHRITTE=[
  {n:"Planung",t:"",f:pruefPlan},
  {n:"Geräte",t:"Alles verbunden und richtig eingestellt? Was abweicht, lässt sich hier direkt beheben.",f:pruefGeraete},
  {n:"Autofokus",t:"Auf ein Sternfeld weit über dem Horizont zeigen, dann starten.",f:pruefFokus},
  {n:"Polar Alignment",t:"Achse der Montierung auf den Himmelspol ausrichten.",f:pruefPA,mehr:paHinweise},
  {n:"Ziel und Kamerawinkel",t:"Ziel anfahren, Kamera von Hand drehen, neu messen, bis der Winkel passt.",f:pruefWinkel},
  {n:"Guiding",t:"Mit Kalibrierung starten, wenn die Guiding-Kamera gedreht oder umgebaut wurde. Sonst genügt der Start ohne.",f:pruefGuiding},
  {n:"Aufnahme",t:"Starten und überwachen.",f:pruefLauf}];
const Zeichen={ok:"✓",warn:"!",nein:"✕",offen:"○",weg:"–"};
function status(i){
  if(!offen)return"offen";
  if(i<6&&frisch((S.haken||{})[i]))return"weg";
  const l=SCHRITTE[i].f().map(x=>x.s);return["nein","offen","warn"].find(s=>l.includes(s))||"ok"}
const offene=()=>SCHRITTE.slice(0,6).map((s,i)=>[i,status(i)]).filter(x=>x[1]==="nein"||x[1]==="offen").map(x=>`${x[0]+1}. ${SCHRITTE[x[0]].n}`);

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
  const q=plansequenz();await speichere({fertig:null});M.bildZeit=Date.now();A.flip=0;A.setzen=[];
  if(P().weg==="serie"){await stelleEin();await starte(KAM,"EXPOSURE")}
  else if(q)await schalte(SKR,"AGENT_SCRIPTING_EXECUTE_SCRIPT",q.id);
  else throw Error("Die geplante Sequenz gibt es nicht mehr.")}
/* ---------- Anzeige ---------- */
const PHASE={"-2":"Ignoriert","-1":"Vorschau",0:"Guiding",1:"Vorbereitung",2:"Dec-Spiel wird entfernt",3:"RA-Spiel wird entfernt",4:"Kalibrierung Nord",5:"Kalibrierung Süd",6:"Kalibrierung West",7:"Kalibrierung Ost",8:"Gescheitert",9:"Beendet"};
function live(){
  const p=P(),n=x=>isNaN(x)?"–":x;
  if(schritt===4){const w=geloest();if(!w||p.ra===undefined)return"";const ist=Number(w.ANGLE);
    if(p.pa===null||abstand(Number(w.RA),Number(w.DEC),p.ra,p.dec)>.5)return`<div class="werte">${zeile(komma(ist%180)+"°","zuletzt gelöst")}</div>`;
    const r=rest(p.pa,ist),v=M.davor==null?null:rest(p.pa,M.davor);let t="180° Unterschied sind schon herausgerechnet.";
    if(v!==null&&Math.abs(Math.abs(v)-Math.abs(r))>.3)t=Math.abs(r)<Math.abs(v)?"Richtige Richtung, seit der letzten Messung besser.":"Seit der letzten Messung schlechter. Bitte andersherum drehen.";
    return`<div class="werte">${zeile(Math.abs(r)<=1?"Passt":komma(Math.abs(r))+"°",Math.abs(r)<=1?"Kamerawinkel":"noch drehen",Math.abs(r)<=1?"gut":Math.abs(r)<=3?"mittel":"schlecht")}${zeile(komma((p.pa%180+180)%180)+"°","Soll")}${zeile(komma(ist%180)+"°","gemessen")}</div><p>${t}</p>`}
  return""}
function aktionen(){
  const s=solver(),k=(t,n,c="",aus=false)=>`<button data-t="${t}" class="${c}" ${aus?"disabled":""}>${n}</button>`,belegt=nimmtAuf();
  if(schritt===0)return`<button form="plan" class="${schmutzig||P().ra===undefined?"haupt":""}">Speichern und in INDIGO einstellen</button>`;
  if(schritt===2)return(busy(KAM)==="FOCUSING"?k("abkam","Abbrechen","stopp"):k("fokus","Autofokus starten","haupt",belegt||!!busy(KAM)||!gewaehlt(KAM,"FILTER_FOCUSER_LIST"))+k("maske","Mit Maske prüfen","",belegt||!!busy(KAM)));
  if(schritt===3)return paAktionen(k);
  if(schritt===4){if(s&&busy(s))return k("absol","Abbrechen","stopp");const aus=belegt||!s||P().ra===undefined||!!busy(KAM);return k("ziel",geloest()?"Ziel erneut anfahren":"Ziel anfahren",geloest()?"":"haupt",aus)+k("messen","Winkel messen",geloest()?"haupt":"",aus)}
  if(schritt===5)return busy(GUI)?k("abgui","Guiding beenden","stopp",belegt):k("guiden","Ohne Kalibrierung starten",kalibriert()?"haupt":"",!kalibriert())+k("kalibriere","Mit Kalibrierung starten",kalibriert()?"":"haupt");
  return""}
/* Oben rechts, auf allen Seiten: während der Aufnahme Abbrechen, am Ende Starten, sonst der nächste offene Schritt. */
const KURZ=["Planung","Geräte","Autofokus","Polar Alignment","Ziel","Guiding","Aufnahme"],fertig=x=>["ok","warn","weg"].includes(x);
function hauptknopf(st){
  if(nimmtAuf())return halteknopf("abauf");
  if(KAL.misst())return`<button data-t="kalib" class="blass">Zur Messung ›</button>`;
  if(schritt===6)return`<button data-t="auf" class="haupt"${P().ra===undefined||busy(KAM)||KAL.haengt()||paMisst()?" disabled":""}>Aufnahme starten</button>`;
  let n=schritt+1;while(n<6&&fertig(st[n]))n++;
  return`<button data-s="${n}" class="${fertig(st[schritt])?"haupt":"blass"}">Weiter: ${KURZ[n]} ›</button>`}
const ZUSTAND={ok:"erledigt",warn:"mit Hinweis",nein:"Problem",offen:"offen",weg:"übersprungen"};
/* Rechts oben in der Prüfung: den Schritt überspringen oder doch prüfen. */
function zeigeWeg(st){
  const b=$("#weg"),x=st[schritt];b.hidden=!offen||schritt===6||fertig(x)&&x!=="weg";b.dataset.weg=schritt;b.textContent=x==="weg"?"Doch prüfen":"Überspringen"}
function ueberspringe(i){const h={...S.haken||{}};if(frisch(h[i]))delete h[i];else{h[i]=Date.now();if(i===schritt)wechsle(i+1)}return speichere({haken:h})}
const T={...PAT,
  fokus:fokussiere, messen:()=>starte(solver(),"SOLVE"), kalibriere:()=>starte(GUI,"CALIBRATION_AND_GUIDING"), guiden:()=>starte(GUI,"GUIDING"),
  abkam:()=>schalte(KAM,"AGENT_ABORT_PROCESS","ABORT"), absol:()=>schalte(solver(),"AGENT_ABORT_PROCESS","ABORT"), abgui:()=>schalte(GUI,"AGENT_ABORT_PROCESS","ABORT"),
  ziel:()=>frage("Ziel anfahren?",`Die Montierung fährt zu ${P().name}, löst ein Bild und zentriert.\nSind Weg und Kabel frei?`,"Montierung bewegen",fahreAn),
  auf:()=>{const o=offene(),q=plansequenz();frage("Aufnahme starten?",(o.length?"Noch offen:\n"+o.join("\n")+"\n\n":"Alle Schritte sind erledigt.\n\n")+(P().weg==="serie"?`${P().anzahl} Lights zu ${P().zeit} s von ${P().name}${filterJetzt()?`, Filter „${filterJetzt()}“`:""}.`:`Sequenz „${P().weg}“. Sie kann die Montierung bewegen.`)+(P().start&&planStart()-Date.now()>3e5?`\n\nGeplant ist der Start erst um ${P().start} Uhr.`:""),o.length?"Trotzdem starten":"Starten",nimmAuf)},
  kalib:KAL.oeffne, maske:MASKE.oeffne,
  abauf:()=>sequenz()?schalte(SKR,"AGENT_ABORT_PROCESS","ABORT"):schalte(KAM,"AGENT_ABORT_PROCESS","ABORT")};

/* Formular: nur füllen, solange niemand darin tippt. */
let schmutzig=false,gefuellt="";
function formular(){
  const f=$("#plan"),p=P(),wahl=(el,l,ist)=>{const h=l.map(([v,n])=>`<option value="${sicher(v)}">${sicher(n)}</option>`).join("");if(el._h!==h){const alt=el.value;setze(el,h);el.value=schmutzig?alt:ist;if(el.selectedIndex<0)el.selectedIndex=0}};
  wahl(f.konfig,[["","nicht prüfen"],...Object.keys((eig(KON,"AGENT_CONFIG_LOAD")||{items:{}}).items).map(n=>[n,n])],p.konfig||"");
  wahl(f.weg,[["serie","einfache Serie"],...sequenzen().map(s=>[s.titel,"Sequenz „"+s.titel+"“"])],p.weg||"serie");
  const fl=[...new Set([...filterListe().map(([,n])=>n),...(p.filter?[p.filter]:[])])];wahl(f.filter,[["",filterListe().length?"nicht prüfen":ohneRad()],...fl.map(n=>[n,n]),...radWahl()],p.filter||"");
  const g=zahl(KAM,"CCD_GAIN","GAIN"),o=zahl(KAM,"CCD_OFFSET","OFFSET"),key=JSON.stringify([p,isNaN(g),f.konfig._h,f.weg._h,f.filter._h]);
  if(schmutzig||key===gefuellt||!standDa)return;gefuellt=key;
  const t=v=>v==null?"":String(v).replace(".",",");
  f.elements.name.value=p.name||"";f.ra.value=p.ra===undefined?"":sexa(p.ra,true);f.dec.value=p.dec===undefined?"":sexa(p.dec);f.pa.value=t(p.pa);f.start.value=p.start||"";
  f.anzahl.value=p.anzahl||60;f.zeit.value=t(p.zeit||120);f.dither.value=p.dither??1;f.temp.value=t(p.temp);f.gain.value=t(p.gain??(isNaN(g)?null:g));f.offset.value=t(p.offset??(isNaN(o)?null:o));f.konfig.value=p.konfig||"";f.weg.value=p.weg||"serie";f.filter.value=p.filter||""}
$("#plan").oninput=e=>{if(e&&e.target.name==="filter"&&e.target.value.startsWith(RAD))return;schmutzig=true;$("#formfehler").textContent="";plane()};
$("#plan").filter.addEventListener("change",e=>{const v=e.target.value;if(v.startsWith(RAD)){e.target.value=P().filter||"";tu(()=>nimmRad(v.slice(RAD.length)))}});
$("#plan").konfig.addEventListener("change",e=>{const t=skriptTemp(e.target.value);if(t!==undefined)$("#plan").temp.value=t===null?"":String(t).replace(".",",")});
$("#plan").onsubmit=e=>{e.preventDefault();const f=e.target,z=(n,von,bis,leer)=>{const t=f[n].value.trim().replace(",",".").replace("−","-");if(!t&&leer)return null;const v=Number(t);if(t===""||!isFinite(v)||v<von||v>bis)throw Error("Bitte prüfen: "+f[n].parentNode.firstChild.textContent);return v};
  try{
    const ra=lies(f.ra.value,24),dec=lies(f.dec.value,90);if(isNaN(ra)||ra<0)throw Error("Bitte prüfen: RA, zum Beispiel 00 42 44");if(isNaN(dec))throw Error("Bitte prüfen: Dec, zum Beispiel +41 16 08");
    const alt=P(),nah=(a,b)=>a!==undefined&&Math.abs(a-b)<1/3600; // gerundete Anzeige darf genaue Werte nicht verschlechtern
    const plan={name:f.elements.name.value.trim()||"Ohne Namen",ra:nah(alt.ra,ra)?alt.ra:ra%24,dec:nah(alt.dec,dec)?alt.dec:dec,pa:z("pa",-360,360,true),start:f.start.value,anzahl:Math.round(z("anzahl",1,9999)),zeit:z("zeit",.001,3600),dither:Number(f.dither.value),temp:z("temp",-50,40,true),gain:z("gain",0,1e5,true),offset:z("offset",0,1e5,true),konfig:f.konfig.value,weg:f.weg.value,filter:f.filter.value};
    schmutzig=false;tu(async()=>{await speichere({plan});await stelleEin();const l=wert(KON,"AGENT_CONFIG_LAST_CONFIG","NAME");if(plan.konfig&&l!==undefined&&!gleicherName(l,plan.konfig))ladeKonfig(plan.konfig)});
  }catch(x){$("#formfehler").textContent=x.message}};

/* Wechselt den Schritt, wo der Browser es kann, mit einem weichen Übergang. Über dem Bild wäre er nur unruhig. */
function wechsle(neu,hoch=true){
  neu=Math.max(0,Math.min(6,neu));if(neu===schritt)return;
  const h=document.documentElement,bild=bildmodus(),r=neu>schritt?"vor":"zurueck",tun=()=>{if(hoch)scrollTo(0,0);zeige()};if(schritt!==3)davor=schritt;schritt=neu;
  if(!document.startViewTransition||bild||bildmodus()||matchMedia("(prefers-reduced-motion:reduce)").matches)return tun();
  h.dataset.wechsel=r;const v=document.startViewTransition(tun),aus=()=>{if(wechsle.v===v)delete h.dataset.wechsel};wechsle.v=v;v.ready.catch(()=>{});v.finished.then(aus,aus)}

function zeige(){
  try{sessionStorage.setItem("waid-schritt",schritt)}catch(e){}
  const da=offen&&Date.now()-geladen>1200,st=SCHRITTE.map((s,i)=>status(i));
  const s=SCHRITTE[schritt],warn=alarme(),al=[...(offen?[]:["Keine Verbindung zu INDIGO ("+HOST+"). Ich versuche es weiter."]),...warn,...(fehler?[fehler]:[])];
  $("#alarm").hidden=!al.length;setze($("#alarm"),al.map(sicher).join("<br>"));
  $("#titel").textContent=(schritt+1)+". "+s.n;$("#text").textContent=s.t;$("#text").hidden=!s.t;
  $("#plan").hidden=schritt!==0;formular();zeigeAblauf();
  setze($("#live"),offen?live():"");
  merkeWarnungen(warn);zeigeStatus(st);zeigeAufnahme();zeigeKuehlung();zeigeKontrolle();zeigeWinkel();zeigePolar();zeigeMenue();KAL.zeige();SPEICHER.zeige();MONT.zeige();MASKE.zeige();
  const l=(da?[...s.f(),...(s.mehr?s.mehr():[])]:[]).filter(x=>!warn.includes(x.t)); // steht schon oben
  l.forEach((x,i)=>{FIX[i]=x.fix});
  setze($("#punkte"),l.length||da?l.map((x,i)=>`<li><span class="z ${x.s}">${Zeichen[x.s]}</span><span>${sicher(x.t)}${x.u?`<small>${sicher(x.u)}</small>`:""}</span>${x.fix?`<button data-f="${i}" ${nimmtAuf()?"disabled":""}>${x.name}</button>`:""}</li>`).join(""):"<li><span></span><span>Lese Werte aus INDIGO …</span></li>");
  zeigeAnsicht();$("#ptitel").textContent=schritt===6?kalSerie()?bildart().n:"Aufnahme":schritt===2?"Autofokus":"Prüfung";$("#hauptplatz").toggleAttribute("hidden",!da);if(da)setze($("#hauptplatz"),hauptknopf(st));zeigeWeg(st);
  setze($("#aktionen"),da||schritt===0?aktionen():"");$("#formfehler").hidden=schritt!==0;
  $("#logbox").hidden=schritt!==6||!log.length;$("#verlaufleer").hidden=!$("#logbox").hidden||!$("#warnbox").hidden;setze($("#log"),log.map(x=>`<li>${uhr(x.z)} ${sicher(x.t)}</li>`).join(""));
}
document.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;
  if(b.dataset.weg)tu(()=>ueberspringe(Number(b.dataset.weg)));
  else if(b.dataset.s){fehler="";wechsle(Number(b.dataset.s),false);plane()}
  else if(b.dataset.f&&FIX[b.dataset.f])tu(FIX[b.dataset.f]);
  else if(b.dataset.t)tu(T[b.dataset.t])});
/* Im Burgermenü hat Polar Alignment einen eigenen Eintrag. Er öffnet den Schritt, ohne die Seite neu zu laden. „Session“ führt von dort zurück. */
const menueLink=[...document.querySelectorAll('#menue a[href^="/session"]:not(.kopfzeile)')],istPolar=a=>a.href.includes("schritt=polar"),polarLink=menueLink.find(istPolar),kalibLink=menueLink.find(a=>a.href.includes("kalibrierung")),zielLink=menueLink.find(a=>a.href.includes("telescopius")),speicherLink=menueLink.find(a=>a.href.includes("?speicher")),mitLink=menueLink.find(a=>a.href.includes("?mitteilungen")),sessionLink=menueLink.find(a=>!istPolar(a));
function zeigeMenue(){[[sessionLink,schritt!==3],[polarLink,schritt===3]].forEach(([a,x])=>x?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"))}
polarLink.addEventListener("click",e=>{e.preventDefault();wechsle(3)});
zielLink.addEventListener("click",e=>{e.preventDefault();ZIEL.oeffne()});
kalibLink.addEventListener("click",e=>{e.preventDefault();KAL.oeffne()});
speicherLink.addEventListener("click",e=>{e.preventDefault();SPEICHER.oeffne()});
mitLink.addEventListener("click",e=>{e.preventDefault();MIT.oeffne()});
sessionLink.addEventListener("click",e=>{if(schritt===3){e.preventDefault();wechsle(davor)}});
$("#neu").onclick=()=>frage("Neue Session beginnen?","Erledigte und übersprungene Schritte werden zurückgesetzt. Der Plan bleibt stehen, an INDIGO ändert sich nichts.","Neu beginnen",()=>{schritt=0;PA.verlauf=[];fokusNeu();return speichere({haken:null,af:null,pa:null,fertig:null,bilder:null,flats:null})});
function los(){hole().then(()=>{verbinde();setTimeout(plane,1500)});zeige()}
starteSeite(los);
if(Q.has("telescopius"))ZIEL.ausAdresse();else if(Q.has("kalibrierung"))KAL.oeffne();else if(Q.has("speicher"))SPEICHER.oeffne();else if(Q.has("mitteilungen"))MIT.oeffne();
