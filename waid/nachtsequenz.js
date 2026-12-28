// SPDX-License-Identifier: GPL-3.0-only
/* Nachtsequenz: Waid schreibt aus dem Plan eine Sequenz für INDIGO und startet sie. Sie läuft dort weiter, auch wenn keine Seite offen ist.
   Polar Alignment, erster Fokus und Guiding-Kalibrierung sind vorher in Waid erledigt. Beim Speichern des Plans legt Waid sie auch in INDIGO ab,
   damit sie in A1 zu sehen ist. Gestartet wird immer die Fassung aus dem Plan, nie die abgelegte.
   Jedes Light ist ein eigener Durchgang, damit davor Autofokus und Flip möglich sind. Der Flip von INDIGO greift nur in einer Serie,
   deshalb löst ihn ein ungespeichertes Bild von FLIPBILD Sekunden aus, sobald ein Light mindestens NACH Sekunden hinter dem Meridian endet. Genau am Meridian genügt ein
   kleiner Zeigefehler, und die Montierung bleibt auf ihrer Seite. */
const NSEQ=(()=>{
const TITEL="Nachtsequenz",NAME="#SEQUENCE "+TITEL,FLIPBILD=.11,NACH=600,LOESEN=5,TIEF=20,GRAD=2,MEHR=1000,js=JSON.stringify;
const grad=p=>p.fokusgrad>0?p.fokusgrad:GRAD;

/* ---------- Werte aus dem Plan ---------- */
/* Die geplante Startzeit, wenn sie in den nächsten 12 Stunden liegt. Sonst geht es los, sobald es dunkel ist. */
function start(p){if(!p.start)return 0;const[h,m]=p.start.split(":").map(Number),d=new Date();d.setHours(h,m,0,0);let t=d.getTime();if(t<Date.now()-432e5)t+=864e5;return t>Date.now()+6e4&&t<Date.now()+432e5?Math.round(t/1e3):0}
function werte(p){
  const n=nachtUm(Date.now()),b=(eig(KAM,"AGENT_IMAGER_BATCH")||{items:{}}).items,z=(x,sonst)=>isNaN(x)||x===null?sonst:Number(x),af=frisch((S.af||{}).zeit)?S.af:null;
  return{name:datei(p.name||""),muster:String(wert(KAM,"CCD_LOCAL_MODE","PREFIX")??(S.nacht||{}).muster??""),ra:z(p.ra,0),dec:z(p.dec,0),anzahl:Math.max(1,Math.round(z(p.anzahl,1))),zeit:z(p.zeit,1),dither:z(p.dither,0),versatz:z(versatz(),2),ruhe:z(zahl(GUI,"AGENT_GUIDER_SETTINGS","DITHERING_SETTLE_TIME_LIMIT"),60),
    temp:p.temp==null||!eig(KAM,"CCD_COOLER")?null:Number(p.temp),af:Number(S.afzeit||3),grad:grad(p),ref:af&&af.temp!=null?Number(af.temp):null,sonne:n&&n.name==="Bürgerliche Dämmerung"?-6:-12,start:start(p),
    alt:{COUNT:z(b.COUNT,1),EXPOSURE:z(b.EXPOSURE,1),PAUSE:z(b.PAUSE_AFTER_TRANSIT,0),nach:wert(KAM,"AGENT_PROCESS_FEATURES","DITHER_AFTER_LAST_FRAME")===true}}}

/* ---------- Code, der in INDIGO läuft (ES5) ---------- */
/* weiter() überspringt die Befehle bis zum nächsten eigenen Code. Werte, die fehlen, lassen den Schritt aus, statt die Nacht zu beenden. */
const HELFER=f=>`this.waid = { ref: ${f.ref===null?"null":f.ref}, offen: false, flip: false, versuch: 0, lief: false, seite: "", n: 0,`
  +` w: function(a, p, i) { var d = indigo_devices[indigo_sequencer.devices[a]]; return d && d[p] ? d[p].items[i] : undefined; },`
  +` weiter: function() { var s = indigo_sequencer; while (s.sequence[s.index + 1] && s.sequence[s.index + 1].execute.indexOf("evaluate(") !== 0) s.index++; },`
  +` bis: function() { var t = this.w(MOUNT_AGENT, "AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY", "TIME_TO_TRANSIT"); return typeof t === "number" ? t * 3600 : 1e9; },`
  +` grad: function() { var t = this.w(IMAGER_AGENT, "FOCUSER_TEMPERATURE", "TEMPERATURE"); return typeof t === "number" && t > -50 ? t : null; },`
  +` pier: function() { return this.w(MOUNT_AGENT, "MOUNT_SIDE_OF_PIER", "WEST") === true ? "W" : this.w(MOUNT_AGENT, "MOUNT_SIDE_OF_PIER", "EAST") === true ? "E" : ""; },`
  +` serie: function(skip, pause) { indigo_change_number_property(indigo_sequencer.devices[IMAGER_AGENT], "AGENT_IMAGER_BATCH", { FRAMES_TO_SKIP_BEFORE_DITHER: skip, PAUSE_AFTER_TRANSIT: pause }); } };`
  +` this.waid.seite = this.waid.pier(); if (this.waid.ref === null) this.waid.ref = this.waid.grad(); indigo_change_switch_property(this.devices[IMAGER_AGENT], "AGENT_PROCESS_FEATURES", { DITHER_AFTER_LAST_FRAME: true });`;
/* capture_batch() stellt immer auf Speichern. Das Bild, das nur den Flip auslöst, bleibt ungespeichert, deshalb wird dieser Befehl hier umgestellt. */
/* Ist das Teleskop NACH Sekunden hinter dem Meridian, kommt der Flip. Das laufende Light ist dann fertig. Steht das Teleskop danach noch immer auf der alten Seite, hört die Sequenz auf und parkt. */
const VORFLIP=f=>`var w = this.waid, h = w.w(MOUNT_AGENT, "AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY", "HA"); if (w.pier() === "W" && h > ${((NACH+f.zeit+1200)/3600).toFixed(3)} && h < 12) throw new Error("no meridian flip after transit"); if (w.bis() <= ${-NACH}) { w.flip = true; w.serie(-1, 0); for (var q = indigo_sequencer, i = q.index + 1; q.sequence[i]; i++) if (q.sequence[i].execute.indexOf('set_upload_mode(') === 0) { q.sequence[i].execute = 'set_upload_mode("CLIENT")'; break; } } else w.weiter();`;
/* Nach dem Flip sofort, sonst ab dem Temperaturunterschied. Misslingt er, 15 Minuten später noch einmal. Kurz vor dem Flip lohnt er nicht. */
const VORFOKUS=f=>`var w = this.waid, t = w.grad(), s = w.pier(), j = Date.now(); if (w.flip && s === "W") throw new Error("mount did not change the side of pier"); w.flip = false; if (s && w.seite && s !== w.seite) { w.offen = true; w.versuch = 0; } if (s) w.seite = s; if (w.ref === null) w.ref = t; if ((w.offen || t !== null && w.ref !== null && Math.abs(t - w.ref) >= ${f.grad}) && j - w.versuch >= 900000 && w.bis() > ${Math.ceil(f.zeit)}) { w.versuch = j; w.lief = true; } else w.weiter();`;
const VORLIGHT=f=>`var w = this.waid, d = indigo_devices[this.devices[IMAGER_AGENT]]; if (w.lief) { w.lief = false; w.offen = !d || d.AGENT_START_PROCESS.state === "Alert"; if (!w.offen) w.ref = w.grad(); } w.n++; w.serie(${f.dither>0?`w.n % ${f.dither} === 0 ? 0 : -1`:-1}, 2);`;
const zurueck=a=>`indigo_change_switch_property("${KAM}", "AGENT_PROCESS_FEATURES", { PAUSE_AFTER_TRANSIT: false, DITHER_AFTER_LAST_FRAME: ${!!a.nach} }); indigo_change_number_property("${KAM}", "AGENT_IMAGER_BATCH", { COUNT: ${a.COUNT}, EXPOSURE: ${a.EXPOSURE}, PAUSE_AFTER_TRANSIT: ${a.PAUSE} });`;
const WARM="waid_rampe = null; var k = indigo_devices[this.devices[IMAGER_AGENT]]; if (k && k.CCD_COOLER && k.CCD_COOLER.items.ON && k.CCD_TEMPERATURE) indigo_change_number_property(this.devices[IMAGER_AGENT], 'CCD_TEMPERATURE', { TEMPERATURE: Math.min(15, k.CCD_TEMPERATURE.items.TEMPERATURE + 3) });";

/* Kühlen läuft mit eigenen Zeitgebern nebenher, während die Sequenz auf die Dunkelheit wartet. Vor dem ersten Light wartet sie höchstens KALT Minuten auf den Sensor,
   danach geht es auch wärmer los. Das Aufwärmen löst eine noch laufende Rampe ab. */
const KALT=15,IST_KALT=f=>`var w = this.waid, t = w.w(IMAGER_AGENT, "CCD_TEMPERATURE", "TEMPERATURE"); if (typeof t !== "number" || t - ${f.temp} <= 1) w.weiter();`;
/* Der grafische Editor von A1 nimmt nur Zeilen in seinen festen Formen an. capture_batch braucht dort das Namensmuster (es bleibt, wie es ist),
   enable_meridian_flip true oder false. true heißt: Plate Solve mit der Belichtung von precise_goto. */
const bild=(f,zeit)=>`sequence.capture_batch(${f.muster?js(f.muster)+", ":""}1, ${zeit});`;
const skript=f=>{const ra=f.ra.toFixed(6),dec=f.dec.toFixed(5);return`var sequence = new Sequence("${NAME}");
sequence.recover_on_failure();
sequence.disable_ha_limit();
${f.temp!=null?`// Langsam auf ${f.temp} Grad kühlen, läuft nebenher
sequence.evaluate(${js(RAMPE.skript("kuehlen",f.temp))});\n`:""}sequence.select_frame_type("Light");
sequence.set_object_name(${js(f.name)});
${f.start?`sequence.wait_until(${f.start});\n`:""}sequence.wait_until_solar_altitude_below(${f.sonne});
sequence.wait_until_target_altitude_above(${TIEF}, ${ra}, ${dec});
sequence.unpark();
sequence.precise_goto(${LOESEN}, ${ra}, ${dec});
sequence.clear_guider_selection();
sequence.start_guiding();
// Guiding zur Ruhe kommen lassen
sequence.wait(20);
${f.dither>0?`sequence.enable_dithering(${f.versatz}, ${f.ruhe}, ${f.dither-1});`:"sequence.disable_dithering();"}
sequence.enable_meridian_flip(true, ${(NACH/3600).toFixed(3)});
// Werte für Autofokus und Flip merken
sequence.evaluate(${js(HELFER(f))});
${f.temp!=null?`sequence.repeat(${2*KALT}, function() {
	// Ist der Sensor kalt?
	sequence.evaluate(${js(IST_KALT(f))});
	sequence.wait(30);
});
// Weiter mit den Lights
sequence.evaluate("this.waid.n = 0;");
`:""}sequence.repeat(${f.anzahl}, function() {
	sequence.break_if_solar_altitude_above(${f.sonne});
	sequence.break_if_target_altitude_below(${TIEF}, ${ra}, ${dec});
	// Flip nötig?
	sequence.evaluate(${js(VORFLIP(f))});
	// Löst den Flip aus, wird nicht gespeichert
	${bild(f,FLIPBILD)}
	// Autofokus nötig?
	sequence.evaluate(${js(VORFOKUS(f))});
	sequence.clear_focuser_selection();
	sequence.focus_ignore_failure(${f.af});
	// Dithern festlegen
	sequence.evaluate(${js(VORLIGHT(f))});
	${bild(f,f.zeit)}
});
sequence.recovery_point();
sequence.resume_point();
sequence.continue_on_failure();
sequence.disable_meridian_flip();
// Flip entschärfen, Einstellungen der Kamera zurückholen
sequence.evaluate(${js(FLIP.ENTSCHAERFEN+" "+zurueck(f.alt))});
sequence.stop_guiding();
sequence.park();
sequence.disable_tracking();
// Langsam aufwärmen, jede Minute 3 Grad mehr, höchstens bis 15 Grad
sequence.repeat(10, function() {
	// Sensor 3 Grad wärmer
	sequence.evaluate(${js(WARM)});
	sequence.wait(60);
});
sequence.disable_cooler();
sequence.start();`};
/* ---------- Für den Rest von Waid ---------- */
const eigen=()=>!!S.nacht&&wert(SKR,"SEQUENCE_NAME","NAME")===NAME,laeuft=()=>sequenz()&&eigen();
/* Während sie läuft, gelten die Werte vom Start, sonst die aus dem Plan. */
const text=(p=P())=>skript(laeuft()?S.nacht:werte(p)),eintrag=p=>({id:"nacht",titel:TITEL,text:text(p).replace(/^\s*\/\/.*$/gm,"")});
const gewaehltIn=p=>p.weg===TITEL;
/* Musste sie nach einem Fehler vorzeitig aufräumen? INDIGO meldet den Auffangpunkt nur dann als erledigt. */
function gescheitert(){if(!eigen())return false;const s=SEQ.zerlege(skript(S.nacht)).l.find(x=>x.art==="recovery_point");return!!s&&wert(SKR,"SEQUENCE_STEP_STATE",String(s.nr))==="Ok"}
/* ---------- In INDIGO ablegen ---------- */
/* Ohne die Temperatur vom letzten Autofokus: Dort zählt die beim Start. */
const abgelegt=()=>sequenzen().find(q=>q.titel===TITEL);
const fassung=p=>skript({...werte(p),ref:null}).replace("\n","\n// Aus dem Plan von Waid. Werte dort ändern, beim nächsten Speichern wird diese Fassung ersetzt\n");
/* Uhrzeit und vorige Kameraeinstellungen ändern sich von selbst und zählen beim Vergleich nicht mit. */
const kern=t=>t.split("\n").filter(z=>z.trim()&&!/^\s*\/\/|\.wait_until\(|indigo_flipper/.test(z)).join("\n");
const aktuell=p=>{const q=abgelegt();return!!q&&kern(wert(SKR,q.id,"SCRIPT")||"")===kern(fassung(p))};
async function legeAb(p=P()){
  if(!gewaehltIn(p)||laeuft()||p.ra===undefined)return;const q=abgelegt(),f={...werte(p),ref:null},t=fassung(p);
  try{if(!q)await schreibe("Text",SKR,"AGENT_SCRIPTING_ADD_SCRIPT",{NAME,SCRIPT:t});else if(wert(SKR,q.id,"SCRIPT")!==t)await schreibe("Text",SKR,q.id,{SCRIPT:t})}
  catch(x){throw Error("Der Plan ist gespeichert, aber die Nachtsequenz ließ sich nicht in INDIGO ablegen. "+x.message)}
  await speichere({nacht:{zeit_:Date.now(),...f}})} // damit Waid sie erkennt, wenn A1 sie startet
/* Was einen Start sicher scheitern ließe: erst der Plan, dann die Geräte. In der Planung zählt nur der Plan. */
const planGrund=p=>p.ra===undefined?"Kein Ziel geplant":!(p.anzahl>0&&p.zeit>0)?"Anzahl oder Belichtung fehlt":p.anzahl>MEHR?`Die Nachtsequenz nimmt höchstens ${MEHR} Lights auf`:"";
const fremderOrt=()=>["LATITUDE","LONGITUDE"].map(i=>[zahl(MON,"GEOGRAPHIC_COORDINATES",i),zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES",i)]).some(([a,b])=>Math.abs(((a-b+540)%360)-180)>.5)?"Im Mount Agent steht ein anderer Standort als in der Montierung":"";
function grund(p=P()){
  const g=planGrund(p);if(g)return g;
  if(!eig(SKR,"AGENT_SCRIPTING_RUN_SCRIPT"))return"Der Scripting Agent fehlt";if(!solver())return"Der Platesolver Agent fehlt";
  if(!gewaehlt(KAM,"FILTER_FOCUSER_LIST"))return"Kein Fokussierer gewählt";
  if(!zahl(GUI,"AGENT_GUIDER_SETTINGS","SPEED_RA"))return"Das Guiding ist noch nicht kalibriert";
  for(const[a,b]of[[KAM,GUI],[KAM,MON],[GUI,MON],[solver(),KAM],[solver(),MON]])if(wert(a,"FILTER_RELATED_AGENT_LIST",b)===false)return a+" ist nicht mit "+b+" verknüpft";
  return fremderOrt()}
function pruefe(c,p){
  const g=planGrund(p);if(g)c.nein(g);
  c.ok("Nachtsequenz aus dem Plan",`Autofokus ab ${komma(grad(p),grad(p)%1?1:0)} °C Unterschied und nach dem Flip. ${p.temp==null?"Ohne Kühlung.":"Kühlt am Anfang langsam auf "+gradC(p.temp)+"."} Am Ende parken und aufwärmen.`,SEQ.oeffne,"Ablauf");
  if(!laeuft()&&!aktuell(p))c.ok(abgelegt()?"A1 zeigt noch eine ältere Nachtsequenz":"Die Nachtsequenz fehlt noch in A1","Für den Start egal: Waid nimmt immer den aktuellen Plan.",()=>legeAb(),abgelegt()?"Aktualisieren":"Ablegen")}
/* Unter „Geräte“: was nur die Nachtsequenz braucht. */
function pruefeGeraete(c){
  if(!eig(SKR,"AGENT_SCRIPTING_RUN_SCRIPT"))c.nein("Der Scripting Agent fehlt","Die Nachtsequenz läuft darin. In A1 auf dem Server unter Drivers einschalten.");
  const o=fremderOrt();if(o)c.nein(o,"Die Montierung neu verbinden, dann übernimmt sie den Standort des Mount Agents.")}
async function beginne(){
  const g=grund();if(g)throw Error(g+".");
  await legeAb().catch(()=>{}); // nur zur Ansicht, hält den Start nicht auf
  await FLIP.bibliothek();const f={zeit_:Date.now(),...werte(P())};await speichere({nacht:f});
  await FLIP.fuehreAus(skript(f));await FLIP.bis(laeuft,2e4,"INDIGO hat die Sequenz nicht gestartet. "+(log[0]?log[0].t:""))}
const frage=p=>`${TITEL}: ${p.anzahl} Lights zu ${komma(p.zeit,p.zeit%1?1:0)} s von ${p.name}.\nSie ${p.temp==null?"":"kühlt langsam auf "+gradC(p.temp)+", "}wartet auf ${start(p)?p.start+" Uhr und ":""}die Dunkelheit, fährt das Ziel an, flippt selbst, parkt am Ende und wärmt den Sensor auf.\nIst das Guiding kalibriert, und sind Weg und Kabel für beide Seiten frei?`;
return{legeAb,TITEL,FLIPBILD,GRAD,skript,werte,text,eintrag,gewaehltIn,laeuft,eigen,gescheitert,pruefe,pruefeGeraete,grund,beginne,frage,zurueck}
})();
/* Der Flip läuft: Die Serie ruht, das Guiding ist aus. Beides ist dann gewollt. */
const flippause=()=>{const x=eig(KAM,"AGENT_PAUSE_PROCESS");return!!x&&x.state==="Busy"&&x.items.PAUSE_AFTER_TRANSIT===true};
/* Stoppt jede Sequenz. Ein Flip, der noch auf den Meridian wartet, bliebe sonst scharf, und die Montierung führe später von selbst los. */
async function stoppeSequenz(){
  const f=NSEQ.eigen()?S.nacht:null;
  const r=await Promise.allSettled([FLIP.fuehreAus(FLIP.ENTSCHAERFEN),schalte(SKR,"AGENT_ABORT_PROCESS","ABORT")]);
  await FLIP.bis(()=>!sequenz()&&!busy(KAM),15e3,"").catch(()=>{});
  const nach=f?await Promise.allSettled([FLIP.fuehreAus(NSEQ.zurueck(f.alt))]):wert(KAM,"AGENT_PROCESS_FEATURES","PAUSE_AFTER_TRANSIT")===true?await Promise.allSettled([schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{PAUSE_AFTER_TRANSIT:false})]):[];
  if(r[0].status==="rejected"||sequenz())throw Error("INDIGO hat den Stopp nicht vollständig bestätigt. Bitte die Montierung im Blick behalten.");
  if(nach.some(x=>x.status==="rejected"))throw Error("Gestoppt, aber die Serie hält womöglich noch am Meridian an. Bitte unter „Geräte“ nachsehen.")}
