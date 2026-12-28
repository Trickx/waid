// SPDX-License-Identifier: GPL-3.0-only
/* Flip-Test: ein Meridian-Flip bei Tag, mit derselben Funktion von INDIGO wie in einer Nachtsequenz, nur ohne Guiding und Plate Solve.
   Waid sucht einen Punkt kurz vor dem Meridian und startet dafür eine eigene kleine Sequenz. Die Bilder speichert INDIGO nicht. */
const FLIP=(()=>{
const NAME="#SEQUENCE Flip-Test",VOR=3,NACH=10,BILDER=88,ZEIT=10,LAGEN="AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY";
/* VOR: Minuten vom Start bis zum Meridian. NACH: So viele Minuten dahinter kommt der Flip. Genau am Meridian genügt ein kleiner Zeigefehler, und die
   Montierung bleibt auf ihrer Seite. BILDER müssen bis dahin reichen und noch für danach: höchstens 80, wenn die Uhr eine Minute abweicht. */
const fenster=$("#flipfenster"),liste=$("#flipliste");
let tut="",falsch="",halt=false;
const T=()=>S.flip||null,js=JSON.stringify;
/* Die zuletzt gestartete Sequenz ist der Flip-Test, ob sie noch läuft oder nicht. */
const eigen=()=>!!T()&&wert(SKR,"SEQUENCE_NAME","NAME")===NAME;
const laeuft=()=>sequenz()&&eigen();

/* ---------- Punkt am Himmel ---------- */
/* INDIGO will J2000, der Meridian gilt für die Koordinaten von heute. In 27 Jahren macht das bis zu 2 Minuten aus. */
function nachJ2000(ra,dec,t){const j=(t/864e5-10957.5)/365.25,a=ra*15*rad,d=dec*rad;return{ra:((ra-j*(3.075+1.336*Math.sin(a)*Math.tan(d))/3600)%24+24)%24,dec:dec-j*20.04*Math.cos(a)/3600}}
function punkt(){
  const t=Date.now(),br=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE"),s=br<0?-1:1,ra=(sternzeit(t)+VOR/60*1.0027379)%24,sonne=aequator(sonnenlaenge(t),0),tag=sonnenhoehe(t)>-6;
  for(const ab of[-15,15,-30]){const dec=br+s*ab;if(Math.abs(dec)<75&&!(tag&&abstand(ra,dec,...sonne)<45))return{...nachJ2000(ra,dec,t),h:90-Math.abs(ab)}}
  throw Error("Gerade gibt es keinen Punkt am Meridian, der weit genug von der Sonne weg ist.")}

/* ---------- Sequenz ---------- */
/* Stellt zurück, was der Test verändert. Läuft am Ende der Sequenz und nach „Stopp“, dort ohne sie. */
const zurueck=a=>`indigo_change_switch_property("${KAM}", "AGENT_PROCESS_FEATURES", { PAUSE_AFTER_TRANSIT: false, ENABLE_DITHERING: ${!!a.dithern} }); indigo_change_number_property("${KAM}", "AGENT_IMAGER_BATCH", { COUNT: ${a.COUNT}, EXPOSURE: ${a.EXPOSURE}, PAUSE_AFTER_TRANSIT: ${a.PAUSE} }); indigo_change_text_property("${KAM}", "CCD_LOCAL_MODE", { OBJECT: ${js(a.objekt)} });`
  +(a.art?` indigo_change_switch_property("${KAM}", "CCD_FRAME_TYPE", { ${js(a.art)}: true });`:"")+(a.weg?` indigo_change_switch_property("${KAM}", "CCD_UPLOAD_MODE", { ${js(a.weg)}: true });`:"");
/* Ein wartender Flip bleibt in INDIGO sonst scharf und führe am Meridian auch ohne Sequenz los. */
const ENTSCHAERFEN='delete indigo_event_handlers.indigo_flipper; if (typeof indigo_meridian_flip !== "undefined") indigo_meridian_flip.enabled = false;';
const skript=f=>`var sequence = new Sequence("${NAME}");
sequence.recover_on_failure();
sequence.disable_dithering();
sequence.select_frame_type("Light");
sequence.set_object_name("Flip-Test");
sequence.unpark();
sequence.enable_tracking();
sequence.slew(${f.ra.toFixed(6)}, ${f.dec.toFixed(5)});
// Damit INDIGO die Zeit bis zum Meridian neu gerechnet hat
sequence.wait(3);
sequence.enable_meridian_flip(false, ${(NACH/60+ZEIT/3600).toFixed(4)});
sequence.capture_batch(${BILDER}, ${ZEIT});
sequence.recovery_point();
sequence.continue_on_failure();
sequence.disable_meridian_flip();
// Flip entschärfen, falls er noch wartet
sequence.evaluate(${js(ENTSCHAERFEN)});
sequence.disable_tracking();
// Vorige Einstellungen der Kamera zurückholen
sequence.evaluate(${js(zurueck(f.alt))});
sequence.start();`;
/* capture_batch() stellt immer auf Speichern. Für den Test bleiben die Bilder ungespeichert. */
const ohneSpeichern=s=>s.replace("sequence.start();",`sequence.sequence.forEach(function(s) { if (s.execute === 'set_upload_mode("BOTH")') s.execute = 'set_upload_mode("CLIENT")'; });\nsequence.start();`);
const fuehreAus=t=>schreibe("Text",SKR,"AGENT_SCRIPTING_RUN_SCRIPT",{SCRIPT:t});
const pause=ms=>new Promise(r=>setTimeout(r,ms)),bis=async(f,ms,text)=>{for(const t=Date.now();!f();await pause(100))if(Date.now()-t>ms)throw Error(text)};
/* Nach einem Neustart kennt INDIGO „Sequence“ noch nicht. A1 lädt die Bibliothek beim Starten selbst, Waid muss es auch tun. */
async function bibliothek(){
  if(eig(SKR,"SEQUENCE_STATE"))return;
  await fuehreAus("(0, eval)(indigo_sequencer_source);");await bis(()=>eig(SKR,"SEQUENCE_STATE"),8e3,"INDIGO konnte die Bibliothek für Sequenzen nicht laden. "+(log[0]?log[0].t:""))}

/* ---------- Start und Stopp ---------- */
function grund(){
  if(!offen)return"Keine Verbindung zu INDIGO";if(tut||laeuft())return"Der Test läuft schon";
  const g=fahrGrund();if(g&&g!=="Geparkt")return g;
  if(!eig(SKR,"AGENT_SCRIPTING_RUN_SCRIPT"))return"Der Scripting Agent fehlt";
  if(!gewaehlt(KAM,"FILTER_CCD_LIST")||!eig(KAM,"AGENT_IMAGER_BATCH"))return"Keine Kamera gewählt";
  if(TEST.laeuft()||KAL.haengt())return"Die Kamera ist beschäftigt";
  if(wert(KAM,"FILTER_RELATED_AGENT_LIST",MON)===false)return KAM+" ist nicht mit "+MON+" verknüpft";
  const br=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE"),lst=zahl(MON,"MOUNT_LST_TIME","TIME");
  if(isNaN(br)||!br&&!zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LONGITUDE"))return"Kein Standort eingetragen";
  if(!isNaN(lst)&&Math.abs(((lst-sternzeit(Date.now())+36)%24)-12)*60>1)return"Uhrzeit oder Standort stimmt nicht";
  return""}
async function beginne(){
  const g=grund();if(g)throw Error(g+".");const b=eig(KAM,"AGENT_IMAGER_BATCH").items;
  tut="Startet …";halt=false;falsch="";plane();
  try{
    await MONT.freigeben();await bibliothek();if(halt)return;
    const f={zeit:Date.now(),...punkt(),alt:{COUNT:Number(b.COUNT),EXPOSURE:Number(b.EXPOSURE),PAUSE:Number(b.PAUSE_AFTER_TRANSIT)||0,dithern:wert(KAM,"AGENT_PROCESS_FEATURES","ENABLE_DITHERING")===true,
      objekt:String(wert(KAM,"CCD_LOCAL_MODE","OBJECT")||""),art:gewaehlt(KAM,"CCD_FRAME_TYPE")||"",weg:gewaehlt(KAM,"CCD_UPLOAD_MODE")||""}};
    await speichere({flip:f});if(halt)return;await fuehreAus(ohneSpeichern(skript(f)));
    await bis(laeuft,8e3,"INDIGO hat die Sequenz nicht gestartet. "+(log[0]?log[0].t:""));if(halt)await halteAn()
  }catch(x){falsch=x.message}finally{tut="";plane()}}
/* Erst alles anhalten und den Flip entschärfen, dann die Einstellungen zurückholen. Scheitert ein Teil, laufen die anderen trotzdem. */
async function halteAn(){
  const f=T(),r=await Promise.allSettled([MONT.stopp(),fuehreAus(ENTSCHAERFEN),schalte(SKR,"AGENT_ABORT_PROCESS","ABORT")]);
  await bis(()=>!sequenz()&&!busy(KAM),15e3,"").catch(()=>{});
  if(MONT.faehrt())await MONT.stopp();
  const nach=await Promise.allSettled([schalte(MON,"MOUNT_TRACKING","OFF"),f&&f.alt?fuehreAus(zurueck(f.alt)):0]);
  if(f&&!f.ende)await speichere({flip:{...T(),ende:Date.now(),gestoppt:true}});
  if(r[0].status==="rejected"||r[1].status==="rejected"||sequenz()||nach[0].status==="rejected")throw Error("INDIGO hat den Stopp nicht vollständig bestätigt. Bitte die Montierung im Blick behalten, notfalls den Strom ausschalten.")}
async function stopp(){halt=true;const vor=tut;tut="Hält an …";falsch="";plane();try{if(vor!=="Startet …"||sequenz())await halteAn()}catch(x){falsch=x.message;throw x}finally{tut="";plane()}}

/* ---------- Mitschreiben, was geschieht ---------- */
const ort=()=>({ra:zahl(MON,"MOUNT_EQUATORIAL_COORDINATES","RA"),dec:zahl(MON,"MOUNT_EQUATORIAL_COORDINATES","DEC"),seite:gewaehlt(MON,"MOUNT_SIDE_OF_PIER")||""});
const bild=()=>zahl(KAM,"AGENT_IMAGER_STATS","FRAME")||0;
function geaendert(g,p,vor,neu){
  if(!eigen()||T().ende)return;const f=T(),merk=x=>speichere({flip:{...T(),...x}});
  if(g===KAM&&p==="AGENT_PAUSE_PROCESS"&&neu.state==="Busy"&&neu.items.PAUSE_AFTER_TRANSIT===true&&!f.pause)merk({pause:Date.now(),von:ort(),bild:bild(),rest:zahl(MON,LAGEN,"TIME_TO_TRANSIT")*3600});
  else if(g===SKR&&p==="SEQUENCE_STATE"&&neu.state==="Busy"&&!f.dort&&neu.items.STEP>=7&&neu.items.STEP<=9)merk({dort:Date.now()});
  else if(g===SKR&&p==="FLIPPER_STATE"&&f.pause){
    if(neu.state==="Alert"&&!f.schief)merk({schief:String(log[0]?log[0].t:"")});
    else if(neu.items.WAITING_FOR_SLEW===true&&!f.los)merk({los:Date.now()});
    else if(neu.state==="Ok"&&f.los&&!f.da)merk({da:Date.now(),nach:ort()})}
  else if(g===SKR&&p==="SEQUENCE_STATE"&&vor.state==="Busy"&&neu.state!=="Busy")merk({ende:Date.now(),bilder:bild()})}

/* ---------- Anzeigen ---------- */
const SEITE={WEST:"West",EAST:"Ost"},min=ms=>{const s=Math.max(0,Math.round(ms/1e3));return s<60?s+" s":Math.floor(s/60)+":"+String(s%60).padStart(2,"0")+" min"};
/* [Klasse, Text, zweite Zeile]. Klassen wie in der Prüfung: ok, nein, offen, dazu laeuft */
function punkte(){
  const f=T(),l=laeuft(),j=l?SEQ.schritt():-1,bis_=f&&!f.pause?zahl(MON,LAGEN,"TIME_TO_TRANSIT")*36e5+NACH*6e4:NaN,aus=!!f&&!l&&!tut,o=(gut,jetzt)=>gut?"ok":l&&jetzt?"laeuft":aus?"nein":"offen";
  const n=f&&(f.bild||f.ende||l&&j===9?Math.max(0,f.bild?f.bild-1:bild()):0),nach=f&&f.da?Math.max(0,f.ende?f.bilder-f.bild+1:bild()-f.bild):0,weg=f&&f.nach?abstand(f.von.ra,f.von.dec,f.nach.ra,f.nach.dec)*60:NaN,wechsel=!!f&&!!f.nach&&!!f.von.seite&&f.von.seite!==f.nach.seite;
  if(!f)return[["offen","Punkt kurz vor dem Meridian anfahren"],["offen","Serie mit "+ZEIT+"-s-Bildern"],["offen","Serie pausiert hinter dem Meridian"],["offen","Montierung schwenkt um"],["offen","Pier-Seite hat gewechselt"],["offen","Position ist wieder dieselbe"],["offen","Serie läuft weiter"]];
  const dort=!!f.dort||j>=7&&j<=9||!!f.pause,zuFrueh=aus&&dort&&!f.pause&&!f.gestoppt&&n>=BILDER,grad=f.da?5+15*(f.da-f.los)/6e4:5; // Beim Schwenken läuft der Himmel weiter, 15′ je Minute
  const zeilen=[[o(dort,1),"Punkt kurz vor dem Meridian anfahren",`${komma(f.h,0)}° hoch, RA ${sexa(f.ra,true)}, Dec ${sexa(f.dec)}`],
    [o(!!f.pause||zuFrueh,dort),"Serie mit "+ZEIT+"-s-Bildern",f.pause?`${n} ${n===1?"Bild":"Bilder"} vor dem Flip`:l&&dort&&bis_>0?"Flip in "+min(bis_):zuFrueh?n+" Bilder":""],
    [o(!!f.pause,0),"Serie pausiert hinter dem Meridian",f.pause?`um ${uhr(f.pause)}, ${min(Math.abs(f.rest)*1e3)} ${f.rest>0?"vorher":"dahinter"}`:zuFrueh?"Alle Bilder waren schon vorher fertig":""],
    [f.schief?"nein":o(!!f.da,!!f.pause),"Montierung schwenkt um",f.schief||(f.da?"Dauer "+min(f.da-f.los):f.los&&l?"seit "+min(Date.now()-f.los):"")],
    [f.nach?wechsel?"ok":"nein":o(0,0),"Pier-Seite hat gewechselt",f.nach?`${SEITE[f.von.seite]||"?"} → ${SEITE[f.nach.seite]||"?"}`:""],
    [f.nach?weg<=grad?"ok":"nein":o(0,0),"Position ist wieder dieselbe",isNaN(weg)?"":`${komma(weg)}′ Abweichung, nachts zentriert der Plate Solve`],
    [o(nach>=2,!!f.da),"Serie läuft weiter",f.da?`${nach} ${nach===1?"Bild":"Bilder"} nach dem Flip`:""]];
  const erst=zeilen.findIndex(x=>x[0]==="nein");return zeilen.map((x,i)=>x[0]==="nein"&&!x[2]&&i>erst?["weg",...x.slice(1)]:x)} // kam nicht mehr dran
function zeige(){
  if(!fenster.open)return;
  const f=T(),l=laeuft()||!!tut,p=punkte(),g=grund(),h=$("#fliphinweis"),schlecht=p.some(x=>x[0]==="nein"),k=$("#flipknopf");
  setze(liste,p.map(([k,t,u])=>`<li><span class="z ${k}">${k==="laeuft"?"▶":Zeichen[k]}</span><span>${sicher(t)}${`<small>${sicher(u||"")}</small>`}</span></li>`).join(""));
  k.textContent=l?"Stopp":f?"Noch einmal testen":"Test starten";k.className=l?"stopp":"haupt";k.disabled=l?tut==="Hält an …":!!g;$("#flipablauf").disabled=!f;$("#flipzu").textContent=l?"Zur Aufnahme":"Schließen";
  h.className=falsch||!l&&(g||f&&f.ende&&schlecht)?"warn":"";
  h.textContent=falsch||tut||(l?"Der Test läuft, auch wenn das Fenster zu ist. Bitte bei der Montierung bleiben.":f&&f.ende?f.gestoppt?"Angehalten. Nachführung und Flip sind aus.":schlecht?`Der Test ist nicht vollständig gelungen. ${eigen()&&wert(SKR,"SEQUENCE_FAILURE","MESSAGE")||""} Nachführung und Flip sind aus.`:"Der Flip hat geklappt. Nachführung und Flip sind aus, die Montierung ist nicht geparkt.":g?g+".":"Dauert etwa 17 Minuten. Deckel drauf lassen und bei der Montierung bleiben.")}
$("#flipknopf").onclick=()=>{
  if(laeuft()||tut)return stopp().catch(()=>{});
  frage("Flip-Test starten?",`${MONT.geparkt()?"Die Montierung wird entparkt, fährt":"Die Montierung fährt"} hoch an den Himmel und schwenkt nach etwa 13 Minuten auf die andere Seite.\nIst der Deckel drauf, sind Weg und Kabel für beide Seiten frei, und bleibst du dabei? Anhalten geht jederzeit mit „Stopp“.`,"Test starten",beginne)};
$("#flipablauf").onclick=()=>{fenster.close();SEQ.oeffne("flip")};
$("#flipzu").onclick=()=>{if(laeuft()||tut)wechsle(6);fenster.close()};
setInterval(()=>{if(fenster.open&&laeuft())zeige()},1e3);
function oeffne(){falsch="";if(!fenster.open)fenster.showModal();zeige()}
return{NACH,zeige,oeffne,laeuft,eigen,stopp,geaendert,bibliothek,fuehreAus,bis,skript,ohneSpeichern,zurueck,ENTSCHAERFEN,text:()=>T()&&T().alt?skript(T()):""}
})();
