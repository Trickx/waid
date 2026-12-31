// SPDX-License-Identifier: GPL-3.0-only
/* Flip-Test: ein oder mehrere Meridian-Flips bei Tag, mit derselben Funktion von INDIGO wie in einer Nachtsequenz, nur ohne Guiding und Plate Solve.
   Waid sucht einen Punkt kurz vor dem Meridian und startet dafür eine eigene kleine Sequenz. Die Bilder speichert INDIGO nicht.
   Was dabei geschieht, schreibt INDIGO selbst mit. So laufen auch zehn Durchgänge ohne offenen Browser.
   Solange der Test läuft, steht das Protokoll von INDIGO auf Debug, damit die Befehle an die Montierung darin stehen. Danach steht es auf Info. */
const FLIP=(()=>{
const NAME="#SEQUENCE Flip-Test",VOR=3,NACH=10,BILDER=88,ZEIT=10,LAGEN="AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY",BUCH="WAID_FLIPTEST",HOECHSTENS=10,JE=17,FRIST=25; // JE: Minuten je Durchgang, FRIST: danach fängt keiner mehr an
/* VOR: Minuten vom Start bis zum Meridian. NACH: So viele Minuten dahinter kommt der Flip. Genau am Meridian genügt ein kleiner Zeigefehler, und die
   Montierung bleibt auf ihrer Seite. BILDER müssen bis dahin reichen und noch für danach: höchstens 80, wenn die Uhr eine Minute abweicht. */
const fenster=$("#flipfenster"),liste=$("#flipliste"),alleLaeufe=$("#fliplaeufe"),feld=$("#flipmal");
let tut="",falsch="",halt=false;
const T=()=>S.flip&&S.flip.mal?S.flip:null,js=JSON.stringify;
/* Die zuletzt gestartete Sequenz ist der Flip-Test, ob sie noch läuft oder nicht. */
const eigen=()=>!!T()&&wert(SKR,"SEQUENCE_NAME","NAME")===NAME;
const laeuft=()=>sequenz()&&eigen();

/* ---------- Punkt am Himmel ---------- */
/* INDIGO will J2000, der Meridian gilt für die Koordinaten von heute. In 27 Jahren macht das bis zu 2 Minuten aus. */
function nachJ2000(ra,dec,t){const j=(t/864e5-10957.5)/365.25,a=ra*15*rad,d=dec*rad;return{ra:((ra-j*(3.075+1.336*Math.sin(a)*Math.tan(d))/3600)%24+24)%24,dec:dec-j*20.04*Math.cos(a)/3600}}
/* Der Punkt wandert mit dem Meridian. Er muss in der ganzen Zeit weit genug von der Sonne weg sein, nicht nur beim Start. */
function punkt(mal){
  const t=Date.now(),br=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE"),s=br<0?-1:1,ra=t=>(sternzeit(t)+VOR/60*1.0027379)%24,zeiten=Array.from({length:Math.ceil(mal*FRIST/10)+1},(_,i)=>t+i*6e5);
  const heiss=dec=>zeiten.some(t=>sonnenhoehe(t)>-6&&abstand(ra(t),dec,...aequator(sonnenlaenge(t),0))<45);
  for(const ab of[-15,15,-30]){const dec=br+s*ab;if(Math.abs(dec)<75&&!heiss(dec))return{...nachJ2000(ra(t),dec,t),h:90-Math.abs(ab)}}
  throw Error(mal>1?"Für so viele Durchgänge gibt es keinen Punkt am Meridian, der weit genug von der Sonne weg bleibt. Weniger Durchgänge wählen.":"Gerade gibt es keinen Punkt am Meridian, der weit genug von der Sonne weg ist.")}

/* ---------- Sequenz ---------- */
/* Stellt zurück, was der Test verändert. Läuft am Ende der Sequenz und nach „Stopp“, dort ohne sie. */
const zurueck=a=>`indigo_change_switch_property("${KAM}", "AGENT_PROCESS_FEATURES", { PAUSE_AFTER_TRANSIT: false, ENABLE_DITHERING: ${!!a.dithern} }); indigo_change_number_property("${KAM}", "AGENT_IMAGER_BATCH", { COUNT: ${a.COUNT}, EXPOSURE: ${a.EXPOSURE}, PAUSE_AFTER_TRANSIT: ${a.PAUSE} }); indigo_change_text_property("${KAM}", "CCD_LOCAL_MODE", { OBJECT: ${js(a.objekt)} });`
  +(a.art?` indigo_change_switch_property("${KAM}", "CCD_FRAME_TYPE", { ${js(a.art)}: true });`:"")+(a.weg?` indigo_change_switch_property("${KAM}", "CCD_UPLOAD_MODE", { ${js(a.weg)}: true });`:"");
/* Ein wartender Flip bleibt in INDIGO sonst scharf und führe am Meridian auch ohne Sequenz los. */
const ENTSCHAERFEN='delete indigo_event_handlers.indigo_flipper; if (typeof indigo_meridian_flip !== "undefined") indigo_meridian_flip.enabled = false;';
/* Läuft in INDIGO (ES5). Rechnet für jeden Durchgang den Punkt neu aus und hält fest, was geschieht: ein Eintrag je Durchgang als JSON in einer eigenen
   Eigenschaft. Ein geworfener Fehler lässt den Schritt scheitern, dann springt die Sequenz ans Ende. */
function schreiber(f){
  var D="Scripting Agent",M="Mount Agent",K="Imager Agent",N=f.buch,w;
  if(typeof waid_flip!=="undefined"){delete indigo_event_handlers.waid_flip;indigo_delete_property(D,N)}
  w={devices:[D,M,K],l:[],an:true,aus:"",start:Date.now(),ra:0,dec:f.dec,
    p:function(d,n){var x=indigo_devices[d];return x&&x[n]?x[n].items:{}},
    ort:function(){var e=this.p(M,"MOUNT_EQUATORIAL_COORDINATES");return{ra:e.RA,dec:e.DEC,seite:this.seite()}},
    seite:function(){var s=this.p(M,"MOUNT_SIDE_OF_PIER");return s.WEST?"WEST":s.EAST?"EAST":""},
    bild:function(){return this.p(K,"AGENT_IMAGER_STATS").FRAME||0},
    felder:function(){var o={ID:f.id,AUS:String(this.aus)},i;for(i=0;i<f.mal;i++)o["L"+(i+1)]=this.l[i]?JSON.stringify(this.l[i]):"";return o},
    zeige:function(){indigo_update_text_property(D,N,this.felder(),"Ok")},
    on_enumerate_properties:function(p){
      if(p.device!=null&&p.device!=D||p.name!=null&&p.name!=N)return;
      var o=this.felder(),d={},k;for(k in o)d[k]={label:k};indigo_define_text_property(D,N,"Waid","Flip-Test",o,d,"Ok","RO")},
    on_update:function(p){
      var x=this.l[this.l.length-1],t=Date.now();if(!this.an||!x||x.ende)return;
      if(p.device==K&&p.name=="AGENT_PAUSE_PROCESS"&&p.state=="Busy"&&p.items.PAUSE_AFTER_TRANSIT&&!x.pause){
        x.pause=t;x.von=this.ort();x.bild=this.bild();x.rest=Math.round(this.p(M,f.lagen).TIME_TO_TRANSIT*3600);this.zeige()}
      else if(p.device==M&&p.name=="AGENT_START_PROCESS"&&x.pause&&!x.da&&!x.schief){
        if(p.state=="Busy"&&!x.los)x.los=t;else if(p.state=="Ok"&&x.los){x.da=t;x.nach=this.ort()}else if(p.state=="Alert")x.schief="INDIGO meldet einen Fehler beim Schwenken";else return;
        this.zeige()}},
    neu:function(){
      var t=Date.now();if(t-this.start>f.frist)throw"Die Durchgänge dauern zu lange, der Punkt könnte der Sonne zu nahe kommen";
      this.ra=(f.ra+(t-this.start)/36e5*1.0027379)%24;this.l.push({t:t,ra:Math.round(this.ra*1e6)/1e6});this.zeige()},
    dort:function(){this.l[this.l.length-1].dort=Date.now();this.zeige()},
    fertig:function(){
      var x=this.l[this.l.length-1],r=Math.PI/180,c,weg;x.ende=Date.now();x.bilder=this.bild();
      if(!x.pause)x.fehler="Alle Bilder waren vor dem Flip fertig";
      else if(!x.da)x.fehler=x.schief||"Der Schwenk kam nicht zum Ende";
      else{
        x.nach.seite=this.seite();
        c=Math.sin(x.von.dec*r)*Math.sin(x.nach.dec*r)+Math.cos(x.von.dec*r)*Math.cos(x.nach.dec*r)*Math.cos((x.von.ra-x.nach.ra)*15*r);x.weg=Math.round(Math.acos(Math.min(1,Math.max(-1,c)))/r*600)/10;
        if(x.von.seite&&x.von.seite==x.nach.seite)x.fehler="Die Pier-Seite hat nicht gewechselt";
        else if(!(x.weg<=5+15*(x.da-x.los)/6e4))x.fehler="Die Position stimmt nicht mehr";
        else if(x.bilder-x.bild+1<2)x.fehler="Die Serie lief nicht weiter"}
      this.zeige();if(x.fehler)throw x.fehler},
    schluss:function(stopp){
      var x=this.l[this.l.length-1];if(!this.an)return;
      if(x&&!x.ende){x.ende=Date.now();x.bilder=this.bild();if(stopp)x.gestoppt=true;else x.fehler=x.schief||"INDIGO meldet einen Fehler"}
      this.an=false;this.aus=Date.now();this.zeige();this.stufe("INFO")},
    stufe:function(s){indigo_change_switch_property("Server","LOG_LEVEL",{ERROR:false,INFO:s=="INFO",DEBUG:s=="DEBUG",TRACE_BUS:false,TRACE:false})}};
  waid_flip=w;indigo_event_handlers.waid_flip=w;w.on_enumerate_properties({});w.stufe("DEBUG")}
const mitschreiben=f=>`(${schreiber})(${js({id:String(f.zeit),mal:f.mal,ra:Number(f.ra.toFixed(6)),dec:Number(f.dec.toFixed(5)),frist:f.mal*FRIST*6e4,buch:BUCH,lagen:LAGEN})});`;
const ABSCHLUSS='if (typeof waid_flip !== "undefined") waid_flip.schluss(';
/* Schritte, wie INDIGO sie zählt: 8 ist die Wiederholung, 13 die Serie. Der Punkt steht als Name in slew(), INDIGO setzt die Zahlen erst beim Ausführen ein. */
const SERIE=13;
const skript=f=>`var sequence = new Sequence("${NAME}");
// Mitschreiben vorbereiten, Log level auf Debug
sequence.evaluate(${js(mitschreiben(f))});
sequence.recover_on_failure();
sequence.disable_dithering();
sequence.select_frame_type("Light");
sequence.set_object_name("Flip-Test");
sequence.unpark();
sequence.enable_tracking();
sequence.enable_meridian_flip(false, ${(NACH/60+ZEIT/3600).toFixed(4)});
sequence.repeat(${f.mal}, function() {
	// Punkt kurz vor dem Meridian berechnen
	sequence.evaluate("waid_flip.neu();");
	sequence.slew("waid_flip.ra", "waid_flip.dec");
	// Damit INDIGO die Zeit bis zum Meridian neu gerechnet hat
	sequence.wait(3);
	// Ankunft festhalten
	sequence.evaluate("waid_flip.dort();");
	sequence.capture_batch(${BILDER}, ${ZEIT});
	// Flip auswerten
	sequence.evaluate("waid_flip.fertig();");
});
sequence.recovery_point();
sequence.continue_on_failure();
sequence.disable_meridian_flip();
// Flip entschärfen, falls er noch wartet, Log level auf Info
sequence.evaluate(${js(ENTSCHAERFEN+" "+ABSCHLUSS+"false);")});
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
/* Manche Montierungen, etwa von iOptron, halten hinter dem Meridian selbst an oder schwenken von sich aus um. Beides verdirbt den Flip von INDIGO. */
function grenze(){
  const an=[MON,gewaehlt(MON,"FILTER_MOUNT_LIST")],w=(p,i)=>an.flatMap(g=>[wert(g,p,i),wert(g,"MOUNT_"+p,i)]).find(x=>x!==undefined),noetig=NACH/4,g=Number(w("X_MOUNT_MERIDIAN_LIMIT","LIMIT"));
  if(w("X_MOUNT_MERIDIAN_HANDLING","FLIP")===true)return"Die Montierung schwenkt am Meridian selbst um und kommt INDIGO in die Quere. Bitte in INDIGO bei „Meridian handling“ „Stop at meridian“ wählen.";
  return g<=noetig?`Die Montierung hält schon ${komma(g,0)}° hinter dem Meridian an, der Flip kommt erst bei ${komma(noetig)}°. Bitte in INDIGO „Meridian limit“ auf mindestens 5° stellen, wenn das Teleskop so weit frei bleibt.`:""}
const wieOft=()=>Math.trunc(Number(feld.value))||0;
const lang=mal=>{const m=mal*JE;return m<60?`etwa ${m} Minuten`:`etwa ${Math.floor(m/60)} h ${String(m%60).padStart(2,"0")} min`};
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
  const g=grund(),mal=wieOft();if(g)throw Error(g+".");if(!(mal>=1&&mal<=HOECHSTENS))throw Error(`Bitte 1 bis ${HOECHSTENS} Durchgänge eintragen.`);const b=eig(KAM,"AGENT_IMAGER_BATCH").items;
  tut="Startet …";halt=false;falsch="";plane();
  try{
    await MONT.freigeben();await bibliothek();if(halt)return;
    const f={zeit:Date.now(),mal,lauf:[],...punkt(mal),alt:{COUNT:Number(b.COUNT),EXPOSURE:Number(b.EXPOSURE),PAUSE:Number(b.PAUSE_AFTER_TRANSIT)||0,dithern:wert(KAM,"AGENT_PROCESS_FEATURES","ENABLE_DITHERING")===true,
      objekt:String(wert(KAM,"CCD_LOCAL_MODE","OBJECT")||""),art:gewaehlt(KAM,"CCD_FRAME_TYPE")||"",weg:gewaehlt(KAM,"CCD_UPLOAD_MODE")||""}};
    await speichere({flip:f});if(halt)return;await fuehreAus(ohneSpeichern(skript(f)));
    await bis(laeuft,8e3,"INDIGO hat die Sequenz nicht gestartet. "+(log[0]?log[0].t:""));if(halt)await halteAn()
  }catch(x){falsch=x.message}finally{tut="";plane()}}
/* Erst alles anhalten und den Flip entschärfen, dann die Einstellungen zurückholen. Scheitert ein Teil, laufen die anderen trotzdem. */
async function halteAn(){
  const f=T(),r=await Promise.allSettled([MONT.stopp(),fuehreAus(ENTSCHAERFEN+" "+ABSCHLUSS+"true);"),schalte(SKR,"AGENT_ABORT_PROCESS","ABORT")]);
  await bis(()=>!sequenz()&&!busy(KAM),15e3,"").catch(()=>{});
  if(MONT.faehrt())await MONT.stopp();
  const nach=await Promise.allSettled([schalte(MON,"MOUNT_TRACKING","OFF"),f&&f.alt?fuehreAus(zurueck(f.alt)):0]);
  if(f&&!f.ende)await speichere({flip:{...T(),lauf:laeufe(),ende:Date.now(),gestoppt:true}});
  if(r[0].status==="rejected"||r[1].status==="rejected"||sequenz()||nach[0].status==="rejected")throw Error("INDIGO hat den Stopp nicht vollständig bestätigt. Bitte die Montierung im Blick behalten, notfalls den Strom ausschalten.")}
async function stopp(){halt=true;const vor=tut;tut="Hält an …";falsch="";plane();try{if(vor!=="Startet …"||sequenz())await halteAn()}catch(x){falsch=x.message;throw x}finally{tut="";plane()}}

/* ---------- Was INDIGO mitgeschrieben hat ---------- */
/* INDIGO vergisst es beim Neustart, darum merkt sich Waid das Ergebnis. */
const lies=x=>{try{return JSON.parse(x)}catch(e){return null}};
function laeufe(){
  const f=T(),e=eig(SKR,BUCH);if(!f||!e||e.items.ID!==String(f.zeit))return f&&f.lauf||[];
  return Array.from({length:f.mal},(_,i)=>lies(e.items["L"+(i+1)]||"")).filter(Boolean)}
const bild=()=>zahl(KAM,"AGENT_IMAGER_STATS","FRAME")||0;
function sichere(){const f=T();if(!f||f.ende||tut||!eigen()||laeuft())return;const l=laeufe();if(l.length)speichere({flip:{...f,lauf:l,ende:Number(wert(SKR,BUCH,"AUS"))||Date.now()}})}
function geaendert(g,p,vor,neu){if(g===SKR&&p==="SEQUENCE_STATE"&&vor.state==="Busy"&&neu.state!=="Busy"){sichere();
  if(eigen()&&wert("Server","LOG_LEVEL","DEBUG")===true)schreibe("Switch","Server","LOG_LEVEL",{ERROR:false,INFO:true,DEBUG:false,TRACE_BUS:false,TRACE:false}).catch(()=>{})}} // von außen abgebrochen, etwa in A1: Der Schluss der Sequenz lief dann nicht

/* ---------- Anzeigen ---------- */
const SEITE={WEST:"West",EAST:"Ost"},min=ms=>{const s=Math.max(0,Math.round(ms/1e3));return s<60?s+" s":Math.floor(s/60)+":"+String(s%60).padStart(2,"0")+" min"};
const gut=x=>!!x.ende&&!x.fehler&&!x.gestoppt;
/* [Klasse, Text, zweite Zeile]. Klassen wie in der Prüfung: ok, nein, offen, dazu laeuft */
function punkte(){
  const f=T(),l=laeuft(),x=laeufe().at(-1),dran=l&&!!x&&!x.ende,aus=!!x&&!dran&&!tut,o=(ok,jetzt)=>ok?"ok":dran&&jetzt?"laeuft":aus?"nein":"offen";
  if(!f||!x)return[["offen","Punkt kurz vor dem Meridian anfahren"],["offen","Serie mit "+ZEIT+"-s-Bildern"],["offen","Serie pausiert hinter dem Meridian"],["offen","Montierung schwenkt um"],["offen","Pier-Seite hat gewechselt"],["offen","Position ist wieder dieselbe"],["offen","Serie läuft weiter"]];
  const bis_=x.pause?NaN:zahl(MON,LAGEN,"TIME_TO_TRANSIT")*36e5+NACH*6e4,n=x.pause?Math.max(0,x.bild-1):x.ende?x.bilder:x.dort&&SEQ.schritt()===SERIE?bild():0,nach=x.da?Math.max(0,(x.ende?x.bilder:bild())-x.bild+1):0;
  const weg=x.nach?x.weg??abstand(x.von.ra,x.von.dec,x.nach.ra,x.nach.dec)*60:NaN,wechsel=!!x.nach&&!!x.von.seite&&x.von.seite!==x.nach.seite,zuFrueh=aus&&!!x.dort&&!x.pause&&n>=BILDER,grad=x.da?5+15*(x.da-x.los)/6e4:5; // Beim Schwenken läuft der Himmel weiter, 15′ je Minute
  const zeilen=[[o(!!x.dort,1),"Punkt kurz vor dem Meridian anfahren",`${komma(f.h,0)}° hoch, RA ${sexa(x.ra,true)}, Dec ${sexa(f.dec)}`],
    [o(!!x.pause||zuFrueh,!!x.dort),"Serie mit "+ZEIT+"-s-Bildern",x.pause?`${n} ${n===1?"Bild":"Bilder"} vor dem Flip`:dran&&x.dort&&bis_>0?"Flip in "+min(bis_):zuFrueh?n+" Bilder":""],
    [o(!!x.pause,0),"Serie pausiert hinter dem Meridian",x.pause?`um ${uhr(x.pause)}, ${min(Math.abs(x.rest)*1e3)} ${x.rest>0?"vorher":"dahinter"}`:zuFrueh?"Alle Bilder waren schon vorher fertig":""],
    [x.schief?"nein":o(!!x.da,!!x.pause),"Montierung schwenkt um",x.schief||(x.da?"Dauer "+min(x.da-x.los):x.los&&dran?"seit "+min(Date.now()-x.los):"")],
    [x.nach?wechsel?"ok":x.ende?"nein":"offen":o(0,0),"Pier-Seite hat gewechselt",x.nach?`${SEITE[x.von.seite]||"?"} → ${SEITE[x.nach.seite]||"?"}`:""],
    [x.nach?weg<=grad?"ok":"nein":o(0,0),"Position ist wieder dieselbe",isNaN(weg)?"":`${komma(weg)}′ Abweichung, nachts zentriert der Plate Solve`],
    [o(nach>=2,!!x.da),"Serie läuft weiter",x.da?`${nach} ${nach===1?"Bild":"Bilder"} nach dem Flip`:""]];
  const erst=zeilen.findIndex(x=>x[0]==="nein");return zeilen.map((x,i)=>x[0]==="nein"&&!x[2]&&i>erst?["weg",...x.slice(1)]:x)} // kam nicht mehr dran
/* Bei mehreren Durchgängen eine Zeile je Flip. */
function uebersicht(){
  const f=T(),l=laeufe(),an=laeuft()||!!tut;if(!f||f.mal<2)return[];
  return Array.from({length:f.mal},(_,i)=>{const x=l[i];if(!x)return[an?"offen":"weg",`Flip ${i+1}`,""];
    const klein=x.da?`${SEITE[x.von.seite]||"?"} → ${SEITE[x.nach.seite]||"?"}, Schwenk ${min(x.da-x.los)}${x.weg===undefined?"":`, ${komma(x.weg)}′ Abweichung`}`:"";
    return[gut(x)?"ok":x.ende?x.gestoppt?"weg":"nein":an?"laeuft":"nein",`Flip ${i+1} um ${uhr(x.los||x.t)}`,[x.fehler||(x.gestoppt?"Angehalten":""),klein].filter(Boolean).join(". ")]})}
const zeilen=l=>l.map(([k,t,u])=>`<li><span class="z ${k}">${k==="laeuft"?"▶":Zeichen[k]}</span><span>${sicher(t)}${`<small>${sicher(u||"")}</small>`}</span></li>`).join("");
function zeige(){
  if(!fenster.open)return;sichere();
  const f=T(),an=laeuft()||!!tut,l=laeufe(),g=grund(),m=grenze(),h=$("#fliphinweis"),k=$("#flipknopf"),ok=l.filter(gut).length,alleGut=!!f&&ok===f.mal,mehr=!!f&&f.mal>1,u=uebersicht(),letzter=l.at(-1);
  setze(alleLaeufe,zeilen(u));alleLaeufe.hidden=!u.length;$("#flipjetzt").hidden=!u.length;$("#flipjetzt").textContent=an?`Durchgang ${Math.max(1,l.length)} von ${f?f.mal:1}`:"Letzter Durchgang";
  setze(liste,zeilen(punkte()));feld.disabled=an;if(an&&f)feld.value=f.mal;
  k.textContent=an?"Stopp":f?"Noch einmal testen":"Test starten";k.className=an?"stopp":"haupt";k.disabled=an?tut==="Hält an …":!!g;$("#flipablauf").disabled=!f;$("#flipzu").textContent=an?"Zur Aufnahme":"Schließen";
  h.className=falsch||!an&&(g||m||f&&f.ende&&!alleGut)?"warn":"";
  h.textContent=falsch||tut||(an?"Der Test läuft, auch wenn das Fenster zu ist. Bitte bei der Montierung bleiben.":g&&!(f&&f.ende)?g+".":m?m
    :f&&f.ende?(f.gestoppt?"Angehalten. "+(mehr?`${ok} von ${f.mal} Flips ${ok===1?"hat":"haben"} geklappt. `:""):alleGut?mehr?`Alle ${f.mal} Flips haben geklappt. `:"Der Flip hat geklappt. ":(mehr?`${ok} von ${f.mal} Flips ${ok===1?"hat":"haben"} geklappt. `:"Der Test ist nicht vollständig gelungen. ")+(letzter&&letzter.fehler?letzter.fehler+". ":""))+"Nachführung und Flip sind aus, die Montierung ist nicht geparkt."
    :`Dauert ${lang(Math.min(HOECHSTENS,Math.max(1,wieOft())))}. Deckel drauf lassen und bei der Montierung bleiben.`)}
$("#flipknopf").onclick=()=>{
  if(laeuft()||tut)return stopp().catch(()=>{});
  const mal=wieOft(),m=grenze();if(!(mal>=1&&mal<=HOECHSTENS)){falsch=`Bitte 1 bis ${HOECHSTENS} Durchgänge eintragen.`;zeige();return feld.focus()}
  frage("Flip-Test starten?",`${m?m+"\n":""}${MONT.geparkt()?"Die Montierung wird entparkt, fährt":"Die Montierung fährt"} hoch an den Himmel und schwenkt nach etwa 13 Minuten auf die andere Seite.${mal>1?` Dann fährt sie zurück und fängt von vorn an, bis ${mal} Flips fertig sind. Zusammen dauert das ${lang(mal)}. Beim ersten Fehler hört sie auf.`:""}\nIst der Deckel drauf, sind Weg und Kabel für beide Seiten frei, und bleibst du dabei? Anhalten geht jederzeit mit „Stopp“.`,"Test starten",beginne)};
feld.oninput=()=>{falsch="";zeige()};
$("#flipablauf").onclick=()=>{fenster.close();SEQ.oeffne("flip")};
$("#flipzu").onclick=()=>{if(laeuft()||tut)wechsle(6);fenster.close()};
setInterval(()=>{if(fenster.open&&laeuft())zeige()},1e3);
function oeffne(){falsch="";if(T()&&!laeuft())feld.value=T().mal;if(!fenster.open)fenster.showModal();zeige()}
return{NACH,BUCH,JE,laeufe,schreiber,zeige,oeffne,laeuft,eigen,stopp,geaendert,bibliothek,fuehreAus,bis,skript,ohneSpeichern,zurueck,ENTSCHAERFEN,text:()=>T()&&T().alt?skript(T()):""}
})();
