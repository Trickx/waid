// SPDX-License-Identifier: GPL-3.0-only
/* Sequenzen für die Nacht. Das Original liegt in INDIGO und lässt sich in A1 bearbeiten, gestartet wird genau diese Fassung. Waid nimmt nur Sequenzen, deren Name
   mit „Waid“ beginnt, legt neue aus zwei Vorlagen an und setzt beim Speichern des Plans dessen Werte ein. Reihenfolge und alle anderen Schritte bleiben, wie sie sind.
   Eigene Bausteine sind kurz und tragen den Vermerk „WAID, nicht löschen“, ihr Code steht im ersten davon (HELFER). Ob alles Nötige da ist, sagt pruefung().
   In „Waid Nacht“ ist jedes Light ein eigener Durchgang, damit davor Autofokus und Flip möglich sind. Der Flip von INDIGO greift nur in einer Serie,
   deshalb löst ihn ein ungespeichertes Bild von FLIPBILD Sekunden aus, sobald ein Light mindestens NACH Sekunden hinter dem Meridian endet. Genau am Meridian genügt ein
   kleiner Zeigefehler, und die Montierung bleibt auf ihrer Seite. */
const NSEQ=(()=>{
const FLIPBILD=.11,NACH=600,LOESEN=5,TIEF=20,GRAD=2,MEHR=1000,KALT=15,MUSTER="%F_%o_%1Es_%B_gain%G_%4I_%D-%H_%1tC",js=JSON.stringify;
const ART={Nacht:"mit Autofokus und Meridian-Flip",Einfach:"ohne Flip, nur Standard-Schritte"},neu_=w=>(/^neu:(\w+)$/.exec(w||"")||[])[1];
const grad=p=>p.fokusgrad>0?p.fokusgrad:GRAD;

/* ---------- Werte aus dem Plan ---------- */
/* Die nächste geplante Startzeit in Sekunden, 0 ohne Startzeit. Beim Start gilt eine Zeit, die höchstens 12 Stunden her ist, als vorbei. */
function start(p,jetzt){if(!p.start)return 0;const[h,m]=p.start.split(":").map(Number),d=new Date();d.setHours(h,m,0,0);if(d.getTime()<Date.now()-(jetzt?432e5:0))d.setDate(d.getDate()+1);return Math.round(d.getTime()/1e3)}
function werte(p){
  const n=nachtUm(Date.now()),z=(x,sonst)=>x===null||x===""||isNaN(x)?sonst:Number(x),t=p.temp??skriptTemp(p.konfig);
  return{name:datei(p.name||""),muster:String(wert(KAM,"CCD_LOCAL_MODE","PREFIX")||MUSTER),ra:z(p.ra,0),dec:z(p.dec,0),anzahl:Math.max(1,Math.round(z(p.anzahl,1))),zeit:z(p.zeit,1),dither:z(p.dither,0),versatz:z(versatz(),2),ruhe:z(zahl(GUI,"AGENT_GUIDER_SETTINGS","DITHERING_SETTLE_TIME_LIMIT"),60),
    temp:t==null?null:Number(t),af:Number(S.afzeit||3),grad:grad(p),sonne:n&&n.name==="Bürgerliche Dämmerung"?-6:-12,start:start(p)}}

/* ---------- Code, der in INDIGO läuft (ES5) ---------- */
/* weiter(n) überspringt die nächsten n Schritte. Werte, die fehlen, lassen einen Schritt aus, statt die Nacht zu beenden. waid_start setzt Waid beim Start:
   die Temperatur vom letzten Autofokus. Fehlt sie, etwa beim Start aus A1, zählt die beim ersten Light. */
function inIndigo(NACH,FLIPBILD,rampe){
  var s=indigo_sequencer,x=typeof waid_start==="object"&&waid_start&&Date.now()-waid_start.zeit<300000?waid_start:{};
  waid_start=null;
  function geraet(a){return s.devices[a]}
  function w(a,p,i){var d=indigo_devices[geraet(a)];return d&&d[p]?d[p].items[i]:undefined}
  function zahl(v,sonst){return typeof v==="number"?v:sonst}
  function weiter(n){for(;n>0&&s.sequence[s.index+1];n--){var j=s.sequence[s.index+1].step;while(s.sequence[s.index+1]&&s.sequence[s.index+1].step===j)s.index++}}
  function bis(){var t=w(MOUNT_AGENT,"AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY","TIME_TO_TRANSIT");return typeof t==="number"?t*3600:1e9}
  function pier(){return w(MOUNT_AGENT,"MOUNT_SIDE_OF_PIER","WEST")===true?"W":w(MOUNT_AGENT,"MOUNT_SIDE_OF_PIER","EAST")===true?"E":""}
  function aussen(){var t=w(IMAGER_AGENT,"FOCUSER_TEMPERATURE","TEMPERATURE");return typeof t==="number"&&t>-50?t:null}
  function serie(skip,pause){indigo_change_number_property(geraet(IMAGER_AGENT),"AGENT_IMAGER_BATCH",{FRAMES_TO_SKIP_BEFORE_DITHER:skip,PAUSE_AFTER_TRANSIT:pause})}
  function dauer(){for(var i=s.index+1;s.sequence[i];i++){var m=/^set_batch\(([\d.]+), ?([\d.]+)\)$/.exec(s.sequence[i].execute);if(m&&Number(m[2])!==FLIPBILD)return m[1]*m[2]}return 300}
  var alt={COUNT:zahl(w(IMAGER_AGENT,"AGENT_IMAGER_BATCH","COUNT"),1),EXPOSURE:zahl(w(IMAGER_AGENT,"AGENT_IMAGER_BATCH","EXPOSURE"),1),PAUSE_AFTER_TRANSIT:zahl(w(IMAGER_AGENT,"AGENT_IMAGER_BATCH","PAUSE_AFTER_TRANSIT"),0)},nach=w(IMAGER_AGENT,"AGENT_PROCESS_FEATURES","DITHER_AFTER_LAST_FRAME")===true;
  var ref=typeof x.ref==="number"?x.ref:null,offen=false,flippt=false,versuch=0,lief=false,seite="",n=0;
  waid={
    kuehlen:function(z){if(typeof z==="number")rampe(geraet(IMAGER_AGENT),"kuehlen",z,20)},
    kalt:function(z){var t=w(IMAGER_AGENT,"CCD_TEMPERATURE","TEMPERATURE");if(typeof z!=="number"||typeof t!=="number"||t-z<=1)weiter(1)},
    flip:function(){
      var h=w(MOUNT_AGENT,"AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY","HA");
      if(pier()==="W"&&h>(NACH+dauer()+1200)/3600&&h<12)throw new Error("no meridian flip after transit");
      if(bis()>-NACH)return weiter(1);
      flippt=true;serie(-1,0);
      for(var i=s.index+1;s.sequence[i];i++)if(s.sequence[i].execute.indexOf("set_upload_mode(")===0){s.sequence[i].execute="set_upload_mode(\"CLIENT\")";break}
    },
    fokus:function(grad){
      var t=aussen(),p=pier(),j=Date.now();
      if(flippt&&p==="W")throw new Error("mount did not change the side of pier");
      flippt=false;
      if(p&&seite&&p!==seite){offen=true;versuch=0}
      if(p)seite=p;
      if(ref===null)ref=t;
      if((offen||t!==null&&ref!==null&&Math.abs(t-ref)>=grad)&&j-versuch>=900000&&bis()>dauer()){versuch=j;lief=true}else weiter(2);
    },
    light:function(d){
      var a=indigo_devices[geraet(IMAGER_AGENT)];
      if(lief){lief=false;offen=!a||a.AGENT_START_PROCESS.state==="Alert";if(!offen)ref=aussen()}
      if(n++===0)indigo_change_switch_property(geraet(IMAGER_AGENT),"AGENT_PROCESS_FEATURES",{DITHER_AFTER_LAST_FRAME:true});
      serie(d>0&&n%d===0?0:-1,2);
    },
    ende:function(){
      delete indigo_event_handlers.indigo_flipper;
      if(typeof indigo_meridian_flip!=="undefined")indigo_meridian_flip.enabled=false;
      indigo_change_switch_property(geraet(IMAGER_AGENT),"AGENT_PROCESS_FEATURES",{PAUSE_AFTER_TRANSIT:false,DITHER_AFTER_LAST_FRAME:nach});
      indigo_change_number_property(geraet(IMAGER_AGENT),"AGENT_IMAGER_BATCH",alt);
    },
    warm:function(z){
      waid_rampe=null;
      var t=w(IMAGER_AGENT,"CCD_TEMPERATURE","TEMPERATURE");
      if(w(IMAGER_AGENT,"CCD_COOLER","ON")===true&&typeof t==="number")indigo_change_number_property(geraet(IMAGER_AGENT),"CCD_TEMPERATURE",{TEMPERATURE:Math.min(15,t+z)});
    }
  };
  seite=pier();
}
/* capture_batch() stellt immer auf Speichern. Das Bild, das nur den Flip auslöst, bleibt ungespeichert, deshalb stellt waid.flip() diesen Befehl um.
   Fokussiert wird nach dem Flip sofort, sonst ab dem Temperaturunterschied. Misslingt es, 15 Minuten später noch einmal. Kurz vor dem Flip lohnt es nicht. */
const VERMERK="/* WAID, nicht löschen */ ",HELFER=`${VERMERK}(${String(inIndigo).replace(/\n\s*/g," ")})(${NACH}, ${FLIPBILD}, ${RAMPE.code});`;
const istHelfer=c=>typeof c==="string"&&/\bwaid\s*=\s*\{/.test(c);
/* Name und Wert der Bausteine, wie sie im Viewer stehen. */
const gradText=v=>v===undefined?"":` auf ${komma(v,v%1?1:0)} °C`,BLOCK={kuehlen:v=>"Langsam kühlen"+gradText(v),kalt:()=>"Ist der Sensor kalt?",flip:()=>"Flip nötig?",fokus:v=>"Autofokus nötig?"+(v===undefined?"":` Ab ${komma(v,v%1?1:0)} °C Unterschied`),light:()=>"Dithern festlegen",ende:()=>"Flip entschärfen, Kamera zurückstellen",warm:v=>`Sensor ${v===undefined?"":komma(v,0)+" °C "}wärmer`};
function ruf(c){const m=typeof c==="string"&&!istHelfer(c)&&c.match(/\bwaid\.(\w+)\(\s*([+-]?[\d.]+)?\s*\)/);return m&&BLOCK[m[1]]?{n:m[1],v:m[2]===undefined?undefined:Number(m[2])}:null}
const block=c=>{if(istHelfer(c))return"Waid vorbereiten";const r=ruf(c);return r?BLOCK[r.n](r.v):""};

/* ---------- Vorlagen ---------- */
/* Der grafische Editor von A1 nimmt nur Zeilen in seinen festen Formen an. capture_batch braucht dort das Namensmuster (es bleibt, wie es ist),
   enable_meridian_flip true oder false. true heißt: Plate Solve mit der Belichtung von precise_goto. */
const zeile_=(n,v)=>`sequence.evaluate(${js(`${VERMERK}waid.${n}(${v??""})`)});`,bild=(f,n,zeit)=>`sequence.capture_batch(${js(f.muster)}, ${n}, ${zeit});`,dithern=f=>f.dither>0?`sequence.enable_dithering(${f.versatz}, ${f.ruhe}, ${f.dither-1})`:"sequence.disable_dithering()";
const waerme=t=>{const l=[];for(let g=Math.floor((t??-10)/5)*5+5;g<=10;g+=5)l.push(`sequence.enable_cooler(${g});\nsequence.wait(120);\n`);return l.join("")};
function vorlage(art,f,titel="Waid "+art){
  const ra=f.ra.toFixed(6),dec=f.dec.toFixed(5),nacht=art==="Nacht";return`var sequence = new Sequence(${js("#SEQUENCE "+titel)});
sequence.recover_on_failure();
sequence.evaluate(${js(HELFER)});
${zeile_("kuehlen",f.temp)}
${nacht?"sequence.disable_ha_limit();":"sequence.disable_meridian_flip();"}
sequence.select_frame_type("Light");
sequence.set_object_name(${js(f.name)});
${f.start?`sequence.wait_until(${f.start});\n`:""}sequence.wait_until_solar_altitude_below(${f.sonne});
sequence.wait_until_target_altitude_above(${TIEF}, ${ra}, ${dec});
sequence.unpark();
sequence.precise_goto(${LOESEN}, ${ra}, ${dec});
sequence.clear_guider_selection();
sequence.start_guiding();
sequence.wait(20);
${dithern(f)};
${nacht?`sequence.enable_meridian_flip(true, ${(NACH/3600).toFixed(3)});\n`:""}sequence.repeat(${2*KALT}, function() {
	${zeile_("kalt",f.temp)}
	sequence.wait(30);
});
${nacht?`sequence.repeat(${f.anzahl}, function() {
	sequence.break_if_solar_altitude_above(${f.sonne});
	sequence.break_if_target_altitude_below(${TIEF}, ${ra}, ${dec});
	${zeile_("flip")}
	${bild(f,1,FLIPBILD)}
	${zeile_("fokus",f.grad)}
	sequence.clear_focuser_selection();
	sequence.focus_ignore_failure(${f.af});
	${zeile_("light",f.dither)}
	${bild(f,1,f.zeit)}
});`:bild(f,f.anzahl,f.zeit)}
sequence.recovery_point();
sequence.resume_point();
sequence.continue_on_failure();
${nacht?`sequence.disable_meridian_flip();\n${zeile_("ende")}\n`:""}sequence.stop_guiding();
sequence.park();
sequence.disable_tracking();
${nacht?`sequence.repeat(10, function() {
	${zeile_("warm",3)}
	sequence.wait(60);
});
`:waerme(f.temp)}sequence.disable_cooler();
sequence.start();`}

/* ---------- Planwerte einsetzen ---------- */
const flach=l=>l.flatMap(s=>[s,...(s.l?flach(s.l):[])]),batch=s=>s.art==="capture_batch"?typeof s.a[0]==="string"?{n:1,anzahl:s.a[1],zeit:s.a[2]}:{n:0,anzahl:s.a[0],zeit:s.a[1]}:null;
const istLight=s=>{const b=batch(s);return!!b&&b.zeit!==FLIPBILD};
const ZIEL_={slew:0,precise_goto:1,wait_until_target_altitude_above:1,break_if_target_altitude_below:1};
/* Was zu ändern wäre, damit die Sequenz zum Plan passt: [{von,bis,neu,was}]. Gleiche Werte bleiben unberührt, auch wenn A1 sie anders schreibt. */
function abweichung(text,f){
  const z=SEQ.zerlege(text),l=flach(z.l),o=[],um=(s,i,neu,was)=>{const ist=s.a[i];if(typeof ist==="number"&&typeof neu==="number"?Math.abs(ist-neu)>2e-5:ist!==neu)o.push({von:s.wo[i][0],bis:s.wo[i][1],neu:js(neu),was})};
  const erster=l.findIndex(istLight),vor=erster<0?l:l.slice(0,erster),orte=new Set(l.filter(s=>s.art==="slew"||s.art==="precise_goto").map(s=>s.a.slice(ZIEL_[s.art]).join()));
  if(orte.size<2)for(const s of l)if(s.art in ZIEL_){const i=ZIEL_[s.art];um(s,i,Number(f.ra.toFixed(6)),"Ziel");um(s,i+1,Number(f.dec.toFixed(5)),"Ziel")}
  const namen=l.filter(s=>s.art==="set_object_name");if(namen.length===1)um(namen[0],0,f.name,"Objektname");
  /* Die Lights stehen in einer Serie, höchstens in einer Schleife. Alles andere hat jemand von Hand gebaut, dann bleibt die Anzahl. */
  const licht=l.filter(istLight),um_=licht.length===1?l.filter(s=>s.l&&flach(s.l).includes(licht[0])):[];
  if(licht.length===1){const s=licht[0],b=batch(s);um(s,b.n+1,f.zeit,"Belichtung");
    if(!um_.length)um(s,b.n,f.anzahl,"Anzahl");else if(um_.length===1&&b.anzahl>0&&f.anzahl%b.anzahl===0)um(um_[0],0,f.anzahl/b.anzahl,"Anzahl")}
  const d=vor.find(s=>/^(en|dis)able_dithering$/.test(s.art));if(d&&!(f.dither>0?d.art==="enable_dithering"&&d.a[0]===f.versatz&&d.a[1]===f.ruhe&&d.a[2]===f.dither-1:d.art==="disable_dithering"))o.push({von:d.von,bis:d.bis,neu:dithern(f),was:"Dithern"});
  for(const s of l){const r=s.art==="evaluate"&&ruf(s.a[0]),v=r&&{kuehlen:f.temp,kalt:f.temp,fokus:f.grad,light:f.dither}[r.n];
    if(r&&v!=null&&v!==r.v)o.push({von:s.wo[0][0],bis:s.wo[0][1],neu:js(s.a[0].replace(/(\bwaid\.\w+\()[^)]*\)/,(_,a)=>a+v+")")),was:r.n==="fokus"?"Fokus neu ab":r.n==="light"?"Dithern":"Solltemperatur"})}
  const u=vor.find(s=>s.art==="wait_until");
  if(u){if(f.start?!(u.a[0]>1e6&&uhr(u.a[0]*1e3)===uhr(f.start*1e3)):u.a[0]>1e6)o.push(f.start?{von:u.wo[0][0],bis:u.wo[0][1],neu:String(f.start),was:"Startzeit"}:{von:u.von,bis:ab(text,u.bis),neu:"",was:"Startzeit"})}
  else if(f.start){const s=z.l.find(s=>/^(wait_until_|unpark$|slew$|precise_goto$)/.test(s.art));if(s)o.push({von:s.von,bis:s.von,neu:`sequence.wait_until(${f.start});\n`,was:"Startzeit"})}
  return o}
const ab=(t,i)=>i+t.slice(i).match(/^\s*;?[^\S\n]*\n?/)[0].length;
const ersetze=(text,o)=>[...o].sort((a,b)=>b.von-a.von).reduce((t,x)=>t.slice(0,x.von)+x.neu+t.slice(x.bis),text);
/* Der Hilfscode gehört Waid: Nach einem Update steht hier wieder der aktuelle. */
function hilfscode(text,code=HELFER){const s=flach(SEQ.zerlege(text).l).find(s=>s.art==="evaluate"&&(istHelfer(s.a[0])||s.a[0]===KURZ));return s&&s.a[0]!==code?ersetze(text,[{von:s.wo[0][0],bis:s.wo[0][1],neu:js(code)}]):text}
/* Zum Merken ohne den langen Hilfscode. */
const KURZ="@waid",kurz=t=>hilfscode(t,KURZ);
/* Eine geplante Uhrzeit steht als Datum in der Sequenz. Vor dem Start gilt sie für diese Nacht. */
function heute(text,p){const u=flach(SEQ.zerlege(text).l).find(s=>s.art==="wait_until"),t=start(p,true);return u&&t&&u.a[0]>1e6&&uhr(u.a[0]*1e3)===p.start&&u.a[0]!==t?ersetze(text,[{von:u.wo[0][0],bis:u.wo[0][1],neu:String(t)}]):text}

/* ---------- Prüfung ---------- */
/* nein: so nicht starten. warn: geht, aber anders als gedacht. info: kennt Waid nicht. Jeweils [Text, Erklärung]. */
function pruefung(text,titel=""){
  const z=SEQ.zerlege(text),l=flach(z.l),o={nein:[],warn:[],info:[]},fehlt=(n,u="")=>o.nein.push([`In der Sequenz fehlt „${n}“`,u]),falsch=(n,u)=>o.nein.push([`„${n}“ steht an der falschen Stelle`,u]);
  const wo=n=>l.findIndex(s=>s.art===n),rufe=l.map(s=>s.art==="evaluate"?istHelfer(s.a[0])?{n:"helfer"}:ruf(s.a[0]):null),bei=n=>rufe.findIndex(r=>r&&r.n===n),name=n=>n==="helfer"?"Waid vorbereiten":BLOCK[n]();
  const lichter=l.flatMap((s,i)=>istLight(s)?[i]:[]),erst=lichter[0]??Infinity,letzt=lichter.at(-1)??-1;
  if(!lichter.length)o.nein.push(["Die Sequenz nimmt keine Lights auf","In A1 den Schritt für die Aufnahme ergänzen."]);
  if(!/\.\s*start\s*\(/.test(text))o.nein.push(["Der Sequenz fehlt der Start am Ende",""]);
  /* Kühlen und Hilfscode */
  const h=bei("helfer");if(h<0)fehlt(name("helfer"),"Darin steht der Code für die anderen Bausteine von Waid.");else if(rufe.some((r,i)=>r&&i<h))falsch(name("helfer"),"Er muss vor allen anderen Bausteinen von Waid stehen.");
  for(const n of["kuehlen","kalt"]){const i=bei(n);if(i<0)fehlt(name(n));else if(i>erst)falsch(name(n),"Gekühlt wird vor den Lights.");else if(rufe[i].v===undefined&&!o.temp)o.temp=true}
  const mutter=i=>l.find(s=>s.l&&s.l.includes(l[i])),danach=(i,n)=>{const m=mutter(i),k=(m?m.l:z.l).filter(s=>s.nr!==null||s.art);return k[k.indexOf(l[i])+n]||{}};
  if(bei("kalt")>=0&&danach(bei("kalt"),1).art!=="wait")falsch(name("kalt"),"Direkt danach muss „30 s warten“ kommen.");
  /* Flip, Autofokus und Dithern gehören zusammen in die Schleife mit den Lights */
  const gruppe=["flip","fokus","light"],bildchen=l.findIndex(s=>batch(s)&&batch(s).zeit===FLIPBILD),nacht=/^Waid Nacht/.test(titel)||wo("enable_meridian_flip")>=0||bildchen>=0||[...gruppe,"ende"].some(n=>bei(n)>=0);
  if(nacht){
    const da=gruppe.map(bei);gruppe.forEach((n,i)=>{if(da[i]<0)fehlt(name(n))});
    if(bildchen<0)fehlt("Meridian-Flip","Die kurze Aufnahme zu 0,11 s löst ihn aus.");
    if(da.every(i=>i>=0)&&bildchen>=0&&lichter.length){
      const m=mutter(erst);
      if(!m||lichter.length>1||[...da,bildchen].some(i=>mutter(i)!==m))o.nein.push(["Flip, Autofokus und Lights stehen nicht zusammen in einer Schleife","Sie gehören in dieselbe Wiederholung, mit einer einzigen Aufnahme."]);
      else{if(danach(da[0],1)!==l[bildchen])falsch(name("flip"),"Direkt danach muss die Aufnahme „Meridian-Flip“ kommen.");
        if(danach(da[1],1).art!=="clear_focuser_selection"||!/^focus(_ignore_failure)?$/.test(danach(da[1],2).art))falsch(name("fokus"),"Direkt danach müssen „Fokusstern neu wählen lassen“ und „Autofokus“ kommen.");
        if(!(da[0]<da[1]&&da[1]<da[2]&&da[2]<erst))o.nein.push(["Die Reihenfolge in der Schleife stimmt nicht","Richtig ist: Flip, Autofokus, Dithern, Aufnahme."])}}
    const f=wo("enable_meridian_flip");if(f<0)fehlt("Meridian-Flip einschalten");else{if(f>erst)falsch("Meridian-Flip einschalten","Es gehört vor die Lights.");if(l[f].a[1]<.16)o.warn.push(["Der Flip kommt früher als 10 min nach dem Meridian","Waid löst ihn trotzdem erst nach 10 min aus."])}
    if(bei("ende")<0)fehlt(name("ende"));else if(bei("ende")<letzt)falsch(name("ende"),"Er gehört hinter die Lights.")}
  /* Fehlerfall */
  const r=wo("recovery_point");if(r<0)fehlt("Auffangpunkt","Ohne ihn bleibt das Teleskop nach einem Fehler stehen, ungeparkt und kalt.");else if(r<letzt)falsch("Auffangpunkt","Er gehört hinter die Lights und vor das Parken.");
  if(wo("recover_on_failure")<0||wo("recover_on_failure")>erst)fehlt("Bei Fehler: weiter ab dem Auffangpunkt","Der Schritt gehört an den Anfang.");
  /* Was fehlen darf */
  const nach=l.slice(letzt+1),park=nach.findIndex(s=>s.art==="park"),kalt=l.find((s,i)=>i<erst&&ruf(s.a[0])&&ruf(s.a[0]).n==="kuehlen"),soll=kalt&&ruf(kalt.a[0]).v;
  if(lichter.length){
    if(park<0)o.warn.push(["Am Ende parkt die Montierung nicht",""]);else if(r>=0&&letzt+1+park<r)o.warn.push(["Geparkt wird vor dem Auffangpunkt","Nach einem Fehler bliebe die Montierung stehen."]);
    const stufen=nach.filter(s=>s.art==="enable_cooler"),warm=stufen.length||rufe.some((x,i)=>x&&x.n==="warm"&&i>letzt);
    if(!warm)o.warn.push([nach.some(s=>s.art==="disable_cooler")?"Der Kühler geht ohne langsames Aufwärmen aus":"Am Ende wird die Kamera nicht aufgewärmt",""]);
    else if(stufen.length&&soll!==undefined&&stufen[0].a[0]<soll)o.warn.push(["Das Aufwärmen beginnt kälter als die Solltemperatur",`Die erste Stufe steht auf ${gradC(stufen[0].a[0])}.`])}
  if(l.some((s,i)=>i<erst&&s.art==="enable_cooler"))o.warn.push(["Ein Schritt kühlt sofort mit voller Leistung","„Langsam kühlen“ reicht aus."]);
  if(l.some((s,i)=>s.art==="load_config"&&i>bei("kuehlen")))o.warn.push(["Nach dem Kühlen wird eine Konfiguration geladen","Das bricht das Kühlen ab und trennt die Geräte."]);
  if(!l.some(s=>s.art==="slew"||s.art==="precise_goto"))o.warn.push(["Die Sequenz fährt kein Ziel an","Das Teleskop muss vorher auf dem Ziel stehen."]);
  if(new Set(l.filter(s=>s.art==="slew"||s.art==="precise_goto").map(s=>s.a.slice(ZIEL_[s.art]).join())).size>1)o.warn.push(["Die Sequenz fährt mehrere Ziele an","Waid setzt dann kein Ziel aus dem Plan ein."]);
  const fremd=l.filter((s,i)=>!s.l&&(s.art==="evaluate"?!rufe[i]:!SEQ.kennt(s.art)));
  if(fremd.length||z.unklar)o.info.push([fremd.length>1?fremd.length+" Schritte kennt Waid nicht":"Einen Schritt kennt Waid nicht","Sie laufen mit, Waid prüft sie nicht."]);
  return o}

/* ---------- Ablage in INDIGO ---------- */
const gibt=w=>w&&w!=="serie"?sequenzen().find(s=>s.titel===w):undefined;
const roh=q=>wert(SKR,q.id,"SCRIPT")||"";
const gemerkt=q=>q&&(S.sequenzen||{})[q.titel];
async function schreibeSeq(q,text){if(text===roh(q))return;await schreibe("Text",SKR,q.id,{SCRIPT:text});await FLIP.bis(()=>roh(q)===text,8e3,`INDIGO hat die Sequenz „${q.titel}“ nicht übernommen.`)}
/* Merkt sich die letzte Fassung, die ganz in Ordnung war. Vier Sequenzen reichen. */
let merkt="";
function merke(){
  const q=standDa&&offen&&gibt(P().weg);if(!q)return;const t=roh(q);if(t===merkt)return;merkt=t;
  const e=pruefung(t,q.titel);if(e.nein.length||e.temp)return;const k=kurz(t);if(gemerkt(q)===k)return;
  speichere({sequenzen:Object.fromEntries([...Object.entries(S.sequenzen||{}).filter(([n])=>n!==q.titel).slice(-3),[q.titel,k]])})}
/* Legt eine Sequenz aus der Vorlage an, nie über eine vorhandene. Gibt ihren Namen zurück. */
async function legeAn(art,p=P()){
  const titel="Waid "+art;if(gibt(titel))return titel;
  if(!eig(SKR,"AGENT_SCRIPTING_ADD_SCRIPT"))throw Error("Der Scripting Agent fehlt. In A1 auf dem Server unter Drivers einschalten.");
  await schreibe("Text",SKR,"AGENT_SCRIPTING_ADD_SCRIPT",{NAME:"#SEQUENCE "+titel,SCRIPT:vorlage(art,werte(p),titel)});
  await FLIP.bis(()=>gibt(titel),8e3,"INDIGO hat die neue Sequenz nicht angelegt.");return titel}
/* Nach dem Speichern des Plans: seine Werte einsetzen, mehr nicht. Eine laufende Sequenz bleibt unberührt, geändert wird nur die Ablage. */
async function legeAb(p=P()){
  if(neu_(p.weg)){const weg=await legeAn(neu_(p.weg),p);await speichere({plan:{...P(),weg}});p={...p,weg}}
  const q=gibt(p.weg);if(!q||p.ra===undefined)return;
  try{const t=hilfscode(roh(q));await schreibeSeq(q,ersetze(t,abweichung(t,werte(p))))}
  catch(x){throw Error("Der Plan ist gespeichert, aber seine Werte stehen noch nicht in der Sequenz. "+x.message)}}
const stelleHer=q=>frage("Letzte gültige Fassung wiederherstellen?",`Die jetzige Fassung von „${q.titel}“ in INDIGO wird ersetzt. Ist die Sequenz in A1 offen, dort danach neu öffnen.`,"Wiederherstellen",()=>tu(async()=>{const t=hilfscode(gemerkt(q));await schreibeSeq(q,ersetze(t,abweichung(t,werte(P()))))}));
/* Nur die beiden Vorlagen lassen sich zurücksetzen, eigene Sequenzen kennt Waid nicht. Leer heißt: es geht. */
const vorlageVon=q=>Object.keys(ART).find(a=>q&&q.titel==="Waid "+a);
const ohneReset=q=>!vorlageVon(q)?"Eine Vorlage gibt es nur für „Waid Nacht“ und „Waid Einfach“.":planGrund(P())?"Dafür zuerst den Plan speichern.":sequenz()?"Gerade läuft eine Sequenz.":"";
const setzeZurueck=(q,danach)=>frage("Auf Vorlage zurücksetzen?",`„${q.titel}“ wird in INDIGO durch die Vorlage mit den Werten aus dem Plan ersetzt. Eigene Änderungen daran gehen verloren. Ist sie in A1 offen, dort danach neu öffnen.`,"Zurücksetzen",async()=>{
  try{const g=ohneReset(q);if(g)throw Error(g);const f=werte(P()),alt=wert(KAM,"CCD_LOCAL_MODE","PREFIX")?null:flach(SEQ.zerlege(roh(q)).l).find(s=>s.art==="capture_batch"&&typeof s.a[0]==="string");if(alt)f.muster=alt.a[0]; // ohne Kamera bleibt das Namensmuster
    await schreibeSeq(q,vorlage(vorlageVon(q),f,q.titel));danach("Auf die Vorlage zurückgesetzt.")}catch(x){danach(x.message)}});

/* ---------- Für den Rest von Waid ---------- */
const lief=()=>S.nacht&&S.nacht.text?S.nacht:null,eigen=()=>/^#SEQUENCE Waid\b/.test(wert(SKR,"SEQUENCE_NAME","NAME")||""),laeuft=()=>sequenz()&&eigen();
/* Die Fassung vom Start, solange sie läuft. In A1 kann inzwischen eine andere stehen. */
const laufend=q=>{const n=lief();return n&&laeuft()&&n.titel===q.titel&&wert(SKR,"SEQUENCE_NAME","NAME")==="#SEQUENCE "+q.titel?hilfscode(n.text):""};
const gewaehltIn=p=>!!gibt(p.weg)||!!neu_(p.weg);
const mitFokus=w=>neu_(w)==="Nacht"||!!gibt(w)&&/\bwaid\.fokus\(/.test(roh(gibt(w)));
const auswahl=()=>[...sequenzen().map(s=>[s.titel,"Sequenz „"+s.titel+"“"]),...Object.keys(ART).filter(a=>!gibt("Waid "+a)).map(a=>["neu:"+a,`„Waid ${a}“ anlegen, ${ART[a]}`])];
const echt=w=>neu_(w)&&gibt("Waid "+neu_(w))?"Waid "+neu_(w):w; // inzwischen angelegt
/* Musste sie nach einem Fehler vorzeitig aufräumen? INDIGO meldet den Auffangpunkt nur dann als erledigt. */
function gescheitert(){if(!eigen())return false;const n=lief(),name=wert(SKR,"SEQUENCE_NAME","NAME").replace(/^#SEQUENCE /,""),q=gibt(name),t=n&&n.titel===name?n.text:q&&roh(q),s=t&&flach(SEQ.zerlege(t).l).find(x=>x.art==="recovery_point");return!!s&&wert(SKR,"SEQUENCE_STEP_STATE",String(s.nr))==="Ok"}
/* Was einen Start sicher scheitern ließe: erst der Plan und die Sequenz, dann die Geräte. */
const ohneKuehler=()=>!!gewaehlt(KAM,"FILTER_CCD_LIST")&&!eig(KAM,"CCD_COOLER");
const planGrund=p=>p.ra===undefined?"Kein Ziel geplant":!(p.anzahl>0&&p.zeit>0)?"Anzahl oder Belichtung fehlt":p.anzahl>MEHR?`Eine Sequenz nimmt höchstens ${MEHR} Lights auf`:"";
const fremderOrt=()=>["LATITUDE","LONGITUDE"].map(i=>[zahl(MON,"GEOGRAPHIC_COORDINATES",i),zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES",i)]).some(([a,b])=>Math.abs(((a-b+540)%360)-180)>.5)?"Im Mount Agent steht ein anderer Standort als in der Montierung":"";
function grund(p=P()){
  const g=planGrund(p);if(g)return g;const q=gibt(p.weg);if(!q)return`Die Sequenz „${p.weg}“ gibt es in INDIGO nicht`;
  const t=roh(q),e=pruefung(t,q.titel);if(e.nein.length)return e.nein[0][0];if(e.temp&&!ohneKuehler())return"In der Sequenz fehlt die Solltemperatur der Kamera";
  if(!eig(SKR,"AGENT_SCRIPTING_RUN_SCRIPT"))return"Der Scripting Agent fehlt";const hat=n=>RegExp("\\.\\s*"+n+"\\(").test(t),guidet=hat("start_guiding\\w*");
  if(hat("precise_goto")&&!solver())return"Der Platesolver Agent fehlt";
  if(hat("focus\\w*")&&!gewaehlt(KAM,"FILTER_FOCUSER_LIST"))return"Kein Fokussierer gewählt";
  if(guidet&&!hat("calibrate_guiding")&&!zahl(GUI,"AGENT_GUIDER_SETTINGS","SPEED_RA"))return"Das Guiding ist noch nicht kalibriert";
  for(const[a,b]of[...(guidet?[[KAM,GUI],[GUI,MON]]:[]),[KAM,MON],...(solver()?[[solver(),KAM],[solver(),MON]]:[])])if(wert(a,"FILTER_RELATED_AGENT_LIST",b)===false)return a+" ist nicht mit "+b+" verknüpft";
  return fremderOrt()}
function pruefe(c,p){
  const g=planGrund(p);if(g)c.nein(g);
  if(neu_(p.weg))return c.offen(`„Waid ${neu_(p.weg)}“ wird beim Speichern angelegt`,"Danach lässt sich die Sequenz in A1 bearbeiten.");
  const q=gibt(p.weg);if(!q)return c.nein("Sequenz „"+p.weg+"“ gibt es nicht","Waid nimmt nur Sequenzen, deren Name mit „Waid“ beginnt. Oben eine andere wählen oder eine neue anlegen.");
  const t=roh(q),e=pruefung(t,q.titel),knopf=gemerkt(q)&&gemerkt(q)!==kurz(t)?[()=>stelleHer(q),"Wiederherstellen"]:[];
  e.nein.forEach(([a,b],i)=>c.nein(a,b,...(i?[]:knopf)));
  if(e.temp&&!ohneKuehler())c.nein("In der Sequenz fehlt die Solltemperatur","Bei der Kamera unter „Geräte“ einstellen, dann den Plan speichern.",()=>wechsle(1),"Zur Kamera");
  const anders=[...new Set(abweichung(t,werte(p)).map(x=>x.was))];
  if(anders.length)c.warn("Die Sequenz weicht vom Plan ab: "+anders.join(", "),"Gestartet wird, was in der Sequenz steht.",()=>legeAb(),"Plan einsetzen");
  else{const[k]=SEQ.lights(SEQ.zerlege(t).l);if(k&&k!==p.anzahl)c.warn(`In der Sequenz stehen ${k} Lights, geplant sind ${p.anzahl}`,"Die Anzahl bitte in A1 anpassen.")}
  for(const[a,b]of e.warn)c.warn(a,b);
  if(!e.nein.length)c.ok(`Sequenz „${q.titel}“ ist startklar`,e.info.map(([a,b])=>a+". "+b).join(" "),SEQ.oeffne,"Ablauf")}
/* Unter „Geräte“: was nur eine Sequenz braucht. */
function pruefeGeraete(c){
  if(!eig(SKR,"AGENT_SCRIPTING_RUN_SCRIPT"))c.nein("Der Scripting Agent fehlt","Die Sequenz läuft darin. In A1 auf dem Server unter Drivers einschalten.");
  const o=fremderOrt();if(o)c.nein(o,"Die Montierung neu verbinden, dann übernimmt sie den Standort des Mount Agents.")}
async function beginne(){
  const g=grund();if(g)throw Error(g+".");const q=gibt(P().weg),af=frisch((S.af||{}).zeit)?S.af:null;
  await schreibeSeq(q,heute(hilfscode(roh(q)),P()));
  await FLIP.bibliothek();await speichere({nacht:{zeit_:Date.now(),titel:q.titel,text:kurz(roh(q))}});
  await FLIP.fuehreAus(`waid_start = { zeit: Date.now(), ref: ${af&&af.temp!=null?Number(af.temp):null} };`);
  await schalte(SKR,"AGENT_SCRIPTING_EXECUTE_SCRIPT",q.id);await FLIP.bis(laeuft,2e4,"INDIGO hat die Sequenz nicht gestartet. "+(log[0]?log[0].t:""))}
function frageText(p){
  const q=gibt(p.weg);if(!q)return`Die Sequenz „${p.weg}“ gibt es nicht.`;const t=roh(q),[k,sek]=SEQ.lights(SEQ.zerlege(t).l),e=pruefung(t,q.titel),x=[...(abweichung(t,werte(p)).length?["Sie weicht vom Plan ab"]:[]),...e.warn.map(w=>w[0])];
  return`Sequenz „${q.titel}“: ${k} Lights, zusammen ${dauer(sek)}, von ${p.name}.${x.length?"\n"+x.join(". ")+".":""}\nSie bewegt die Montierung selbst. Ist das Guiding kalibriert, und sind Weg und Kabel frei?`}
/* Nach „Stopp“: Was die Sequenz an der Kamera verstellt hat, kommt zurück. */
const ZURUECK='if (typeof waid === "object" && waid && waid.ende) waid.ende();';
return{FLIPBILD,GRAD,vorlage,abweichung,ersetze,hilfscode,kurz,heute,pruefung,block,werte,legeAb,legeAn,merke,echt,ohneReset,setzeZurueck,laufend,gewaehltIn,mitFokus,auswahl,laeuft,eigen,gescheitert,pruefe,pruefeGeraete,grund,beginne,frage:frageText,ZURUECK}
})();
/* Der Flip läuft: Die Serie ruht, das Guiding ist aus. Beides ist dann gewollt. */
const flippause=()=>{const x=eig(KAM,"AGENT_PAUSE_PROCESS");return!!x&&x.state==="Busy"&&x.items.PAUSE_AFTER_TRANSIT===true};
/* Stoppt jede Sequenz. Ein Flip, der noch auf den Meridian wartet, bliebe sonst scharf, und die Montierung führe später von selbst los. */
async function stoppeSequenz(){
  const eigen=NSEQ.eigen();
  const r=await Promise.allSettled([FLIP.fuehreAus(FLIP.ENTSCHAERFEN),schalte(SKR,"AGENT_ABORT_PROCESS","ABORT")]);
  await FLIP.bis(()=>!sequenz()&&!busy(KAM),15e3,"").catch(()=>{});
  const nach=eigen?await Promise.allSettled([FLIP.fuehreAus(NSEQ.ZURUECK)]):wert(KAM,"AGENT_PROCESS_FEATURES","PAUSE_AFTER_TRANSIT")===true?await Promise.allSettled([schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{PAUSE_AFTER_TRANSIT:false})]):[];
  if(r[0].status==="rejected"||sequenz())throw Error("INDIGO hat den Stopp nicht vollständig bestätigt. Bitte die Montierung im Blick behalten.");
  if(nach.some(x=>x.status==="rejected"))throw Error("Gestoppt, aber die Serie hält womöglich noch am Meridian an. Bitte unter „Geräte“ nachsehen.")}
