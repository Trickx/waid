// SPDX-License-Identifier: GPL-3.0-only
/* Kalibrierbilder: Flats, Flatdarks, Darks und Biases. Ein Fenster über der Session zum Einstellen und Starten.
   Läuft die Serie, zeigt sie der Schritt Aufnahme wie jede andere. Baut auf gemeinsam.js auf, eigene Namen bleiben hier drin. */
const KAL=(()=>{
const ARTEN={
  FLAT:{n:"Flats",anzahl:30,t:"Flatpanel oder gleichmäßig heller Himmel. Fokus und Kamerawinkel müssen noch so stehen wie bei den Lights.",frage:"Liegt das Licht noch gleichmäßig auf der Öffnung?"},
  DARKFLAT:{n:"Flatdarks",anzahl:30,t:"Teleskop abdecken oder Licht ganz aus. Belichtung, Gain und Offset müssen zu den Flats passen.",frage:"Ist das Teleskop abgedeckt, beim Newton auch hinten am Hauptspiegel?"},
  DARK:{n:"Darks",anzahl:20,t:"Teleskop abdecken. Belichtung, Gain, Offset und Temperatur müssen zu den Lights passen.",frage:"Ist das Teleskop abgedeckt, beim Newton auch hinten am Hauptspiegel?"},
  BIAS:{n:"Biases",anzahl:50,t:"Teleskop abdecken. Es wird mit der kürzesten Zeit belichtet, die die Kamera kann.",frage:"Ist das Teleskop abgedeckt, beim Newton auch hinten am Hauptspiegel?"}};
const KURZ=.05, LANG=30;                       // Grenzen für die Flat-Belichtung in Sekunden
const fenster=$("#kalib"), feld=$("#kalform");
let art="FLAT", arbeitet=false, abbruch=false, proben=[];
/* Jeder Filter hat seine eigene Flat-Belichtung. Ohne Filterrad ist der Name leer. */
const gemessen=()=>(S.flats||{})[filterJetzt()];
const flatzeit=()=>gemessen()&&frisch(gemessen().um)?gemessen().zeit:null;
/* Unter diesem Namen steht, wie viele Bilder fertig sind. */
const fach=(a=art)=>(a==="FLAT"||a==="DARKFLAT")&&filterJetzt()?a+"/"+filterJetzt():a;
/* Flatdarks folgen der Flat-Belichtung. Eine eigene Zeit gilt nur, bis die Flats neu gemessen werden. */
const W=(a=art)=>{const w={anzahl:ARTEN[a].anzahl,ziel:40,zeit:a==="DARKFLAT"?flatzeit():P().zeit||120,...(S.kalwahl||{})[a]};
  if(a==="DARKFLAT"&&(w.zu??null)!==flatzeit())w.zeit=flatzeit();
  return w};
const sek=x=>x<.001?"unter 1 ms":komma(x,x>=10?0:x>=1?1:3)+" s", proz=x=>komma(x*100,0)+" %";
const kurz=()=>Math.max((grenze[KAM+"/CCD_EXPOSURE"]||{}).EXPOSURE||0,0);
/* Die gemessene Belichtung gilt nur für denselben Gain. */
const flat=()=>{const g=gemessen();return g&&frisch(g.um)&&gleich(g.gain??-1,wert(KAM,"CCD_GAIN","GAIN")??-1)&&g.ziel===W("FLAT").ziel?g:null};
const belichtung=(a=art)=>a==="BIAS"?kurz():a!=="FLAT"?W(a).zeit??NaN:flat()?flat().zeit:NaN;
/* Objektname für die Dateien: Flats gehören zum Ziel, Darks und Biases nicht. */
const objekt=()=>art==="FLAT"&&P().name?datei(P().name):ARTEN[art].n;
const belegt=()=>!!busy(KAM)||sequenz();
const misst=()=>!!(S.kal&&S.kal.messung)&&(arbeitet||!!busy(KAM));

/* ---------- Ablauf ---------- */
/* Bildtyp, Anzahl, Belichtung und Objektname werden danach zurückgestellt. Was vorher galt, liegt auf dem Server,
   damit der Waid-Dienst es auch dann kann, wenn das iPad während der Serie eingeschlafen ist. */
async function beginne(mehr){
  const b=eig(KAM,"AGENT_IMAGER_BATCH");if(!b)throw Error("Der Imager Agent ist nicht bereit.");
  const vor=S.kal||{COUNT:b.items.COUNT,EXPOSURE:b.items.EXPOSURE,OBJECT:wert(KAM,"CCD_LOCAL_MODE","OBJECT")};
  await speichere({kal:{COUNT:vor.COUNT,EXPOSURE:vor.EXPOSURE,OBJECT:vor.OBJECT,art,fach:fach(),um:Date.now(),...mehr},kalende:null});
  await schalte(KAM,"CCD_FRAME_TYPE",art)}
async function beende(){
  const k=S.kal;if(!k)return;
  await schalte(KAM,"CCD_FRAME_TYPE","LIGHT");
  await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:k.COUNT,EXPOSURE:k.EXPOSURE});
  if(k.OBJECT!=null&&k.OBJECT!==wert(KAM,"CCD_LOCAL_MODE","OBJECT"))await schreibe("Text",KAM,"CCD_LOCAL_MODE",{OBJECT:k.OBJECT});
  await speichere({kal:null})}
/* Ist die Serie vorbei, stellt der Waid-Dienst alles zurück und notiert das Ergebnis, auch ohne offene Seite (kalibrierung.py).
   Hier wird nur öfter nachgefragt, bis er fertig ist, und gemeldet, was fehlt. Im Probelauf gibt es keinen Dienst. */
let holt=false, ende=null, probeRuhe=0;
const unvollstaendig=e=>`Die Serie ${(ARTEN[e.art]||{n:"Kalibrierbilder"}).n} ist nicht vollständig${e.da?`, sie endete bei Bild ${e.da} von ${e.anzahl}`:""}.`;
async function sieNach(){
  if(!standDa)return;const e=S.kalende;
  if(ende===null)ende=e?e.um:0;else if(e&&e.um!==ende){ende=e.um;zeigeFehler(Error(unvollstaendig(e)+(log[0]?" "+log[0].t:"")))}
  if(PROBE)return raeumeProbe();
  if(!S.kal||arbeitet||belegt()||holt||speichert)return;
  holt=true;try{await hole()}finally{holt=false}}
async function raeumeProbe(){
  const k=S.kal;if(!k||k.messung||arbeitet||belegt()){probeRuhe=Date.now();return}
  if(holt||Date.now()-probeRuhe<2e3)return;holt=true;
  try{const da=zahl(KAM,"AGENT_IMAGER_STATS","FRAME")||0,ok=eig(KAM,"AGENT_START_PROCESS").state==="Ok"&&da>=k.anzahl;
    await speichere(ok?{bilder:{...S.bilder,[k.fach||k.art]:{anzahl:k.anzahl,zeit:k.zeit,um:Date.now(),temp:zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")}}}:{kalende:{um:Date.now(),art:k.art,da,anzahl:k.anzahl}});
    await beende()}catch(e){zeigeFehler(e)}finally{holt=false}}

async function einzelbild(t){
  await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:1,EXPOSURE:t});
  const vor=(eig(KAM,"CCD_IMAGE")||{}).nr;
  await starte(KAM,"PREVIEW_1");
  for(const t0=Date.now();busy(KAM);){if(Date.now()-t0>(t+60)*1e3)throw Error("Das Testbild kommt nicht an.");await new Promise(r=>setTimeout(r,100))}
  if(abbruch)throw Error("Messung abgebrochen.");
  const b=eig(KAM,"CCD_IMAGE"),pfad=b&&b.state==="Ok"&&b.nr!==vor&&String(b.items.IMAGE||"").match(/\/blob\/.*$/);
  if(!pfad)throw Error("INDIGO hat kein Testbild geliefert. "+(log[0]?log[0].t:""));
  if(PROBE)return ws.helligkeit(t);
  const r=await fetch("/kalibrierung/helligkeit?bild="+encodeURIComponent(pfad[0])),d=await r.json();
  if(!r.ok)throw Error(d.fehler||"Das Testbild ließ sich nicht auswerten.");
  return d}
async function messe(){
  if(belegt())throw Error("Die Kamera ist gerade beschäftigt.");
  const ziel=W().ziel/100;const fi=filterJetzt();let t=gemessen()?gemessen().zeit:1;
  arbeitet=true;abbruch=false;proben=[];
  try{
    await beginne({messung:true});const um=S.kal.um;
    for(let i=0;i<10;i++){
      if(i){await hole();if(!S.kal||S.kal.um!==um)throw Error("Die Messung war zu lange unterbrochen, INDIGO ist schon zurückgestellt. Bitte neu messen.")} // etwa weil das iPad schlief
      const h=await einzelbild(t);proben.push({t,hell:h.hell,dunkel:h.dunkel});plane();
      if(Math.abs(h.hell/ziel-1)<=.1){if(filterJetzt()!==fi)throw Error("Der Filter wurde während der Messung gewechselt. Bitte neu messen.");await speichere({flats:{...S.flats,[fi]:{zeit:t,ziel:W().ziel,hell:h.hell,dunkel:h.dunkel,gain:wert(KAM,"CCD_GAIN","GAIN"),um:Date.now()}}});return}
      // Ein ausgebranntes Bild verrät nicht, wie viel zu hell es ist.
      const neu=h.hell>.9?t/5:t*Math.min(8,Math.max(1/8,ziel/Math.max(h.hell,.001)));
      if(neu<KURZ&&t<=KURZ)throw Error("Das Licht ist zu hell. Bitte dimmen oder ein weißes Tuch auflegen, dann neu messen.");
      if(neu>LANG&&t>=LANG)throw Error("Das Licht ist zu schwach. Bitte heller stellen, dann neu messen.");
      t=Number(Math.min(LANG,Math.max(KURZ,neu)).toPrecision(3))}
    throw Error("Die Helligkeit schwankt zu stark. Bitte das Licht prüfen und neu messen.");
  }finally{try{await beende()}finally{arbeitet=false;plane()}}}
async function nimmAuf(){
  if(belegt())throw Error("Die Kamera ist gerade beschäftigt.");
  const zeit=belichtung(),anzahl=W().anzahl;if(isNaN(zeit))throw Error(art==="FLAT"?"Erst die Helligkeit messen.":"Bitte die Belichtung eintragen.");
  arbeitet=true;
  try{
    await beginne({anzahl,zeit,objekt:objekt()});
    if(eig(KAM,"CCD_LOCAL_MODE"))await schreibe("Text",KAM,"CCD_LOCAL_MODE",{OBJECT:objekt()});
    await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:anzahl,EXPOSURE:zeit});
    M.bildZeit=Date.now();await starte(KAM,"EXPOSURE");
    fenster.close();wechsle(6); // ab hier zeigt die Aufnahmeseite den Verlauf
  }catch(e){await beende().catch(()=>{});throw e}finally{arbeitet=false}}

/* ---------- Prüfung und Anzeige ---------- */
function pruefe(){
  const c=liste(),p=P(),w=W();
  if(!G[KAM]){c.nein("Imager Agent ist nicht geladen","In A1 auf dem Server unter Drivers einschalten.");return c.l}
  if(art==="FLAT"){const f=flat();
    if(!f)c.offen("Belichtung noch nicht gemessen"+(filterJetzt()?" für „"+filterJetzt()+"“":""),gemessen()?"Gain oder Helligkeit wurden seitdem geändert, oder die Messung ist zu alt.":"");
    else if(f.zeit<.2)c.warn("Belichtung nur "+sek(f.zeit),"Manche Flatpanels geben dann Streifen. Besser dunkler stellen und neu messen.");
    else c.ok(`Belichtung ${sek(f.zeit)}, hellster Farbkanal bei ${proz(f.hell)}`,f.zeit<1?"Bei LED-Licht besser so weit dimmen, dass über 1 s nötig ist.":"");
    if(f&&f.dunkel<.1)c.warn("Dunkelster Farbkanal nur bei "+proz(f.dunkel),"Diese Farbe rauscht in den Flats stärker. Weißeres Licht nehmen oder mehr Flats aufnehmen.")}
  if(art==="DARKFLAT"){const f=flatzeit(),g=wert(KAM,"CCD_GAIN","GAIN");
    if(w.zeit==null)c.offen("Belichtung der Flats ist nicht bekannt","Erst die Flats machen oder die Belichtung selbst eintragen.");
    else if(f==null)c.warn("Belichtung "+sek(w.zeit),"Heute wurden keine Flats gemessen. Bitte selbst vergleichen.");
    else gleich(w.zeit,f)?c.ok("Belichtung wie bei den Flats: "+sek(f)):c.warn(`Belichtung ${sek(w.zeit)}, bei den Flats waren es ${sek(f)}`,"Flatdarks brauchen dieselbe Zeit wie die Flats.");
    if(f!=null&&g!==undefined&&gemessen().gain!==undefined&&!gleich(g,gemessen().gain))c.nein(`Gain steht auf ${g}, bei den Flats waren es ${gemessen().gain}`,"",setzeZahl(KAM,"CCD_GAIN",{GAIN:gemessen().gain}),"Setzen")}
  if(art==="DARK"&&p.zeit)gleich(w.zeit,p.zeit)?c.ok("Belichtung wie bei den Lights: "+sek(w.zeit)):c.warn(`Belichtung ${sek(w.zeit)}, im Plan stehen ${sek(p.zeit)}`,"Darks brauchen dieselbe Zeit wie die Lights.");
  if(art==="DARK"&&!p.zeit)c.warn("Keine Session geplant","Die Belichtung lässt sich deshalb nicht vergleichen.");
  pruefKamera(c,{...p,anzahl:w.anzahl},art);
  if(p.gain==null)c.ok(`Gain ${wert(KAM,"CCD_GAIN","GAIN")??"–"}, Offset ${wert(KAM,"CCD_OFFSET","OFFSET")??"–"}`,"Muss derselbe sein wie bei den Lights.");
  if(!belegt())c.ok("Objektname für die Dateien: "+objekt());
  if(wert(KAM,"AGENT_PROCESS_FEATURES","PAUSE_AFTER_TRANSIT"))c.nein("Die Serie würde am Meridian anhalten","",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{PAUSE_AFTER_TRANSIT:false}),"Ausschalten");
  if(wert(KAM,"AGENT_PROCESS_FEATURES","MACRO_MODE"))c.nein("Fokus-Bracketing ist an","Der Fokus würde sich zwischen den Bildern verstellen.",()=>schreibe("Switch",KAM,"AGENT_PROCESS_FEATURES",{MACRO_MODE:false}),"Ausschalten");
  return c.l}
/* Während der Messung die Testbilder, sonst was von dieser Art schon fertig ist. */
function live(){
  let h="";
  if(proben.length&&art==="FLAT"||misst())h+=`<div class="werte">${proben.slice(-4).map(x=>zeile(proz(x.hell),"bei "+sek(x.t),Math.abs(x.hell*100/W("FLAT").ziel-1)<=.1?"gut":x.hell>.9?"schlecht":"mittel")).join("")}${misst()?zeile("…","Testbild läuft"):""}</div>`;
  const e=(S.bilder||{})[fach()],x=S.kalende;
  if(x&&x.art===art&&frisch(x.um)&&!belegt())h+=`<p style="color:var(--mi)">${uhr(x.um)}: ${unvollstaendig(x)}</p>`;
  if(e&&frisch(e.um)&&!belegt())h+=`<p>${e.anzahl} ${ARTEN[art].n} fertig um ${uhr(e.um)}, je ${sek(e.zeit)}${e.temp==null||isNaN(e.temp)?"":`, ${komma(e.temp)} °C`}</p>`;
  return h}
function aktionen(da){
  const k=(t,n,c="",aus=false)=>`<button type="button" data-kt="${t}" class="${c}" ${aus?"disabled":""}>${n}</button>`,zu=k("zu","Schließen");
  if(misst())return zu+k("ab","Messung abbrechen","stopp");
  const aus=!da||arbeitet||belegt()||!!S.kal||!gewaehlt(KAM,"FILTER_CCD_LIST"),n=k("auf",`${W().anzahl} ${ARTEN[art].n} aufnehmen`,art!=="FLAT"||flat()?"haupt":"",aus||isNaN(belichtung()));
  return zu+(art==="FLAT"?k("messen",flat()?"Neu messen":"Helligkeit messen",flat()?"":"haupt",aus):"")+n}
const T={
  zu:()=>fenster.close(),
  messen:()=>messe(),
  auf:()=>{const o=pruefe().filter(x=>x.s==="nein"||x.s==="offen").map(x=>x.t),w=W(),z=belichtung();
    frage(`${w.anzahl} ${ARTEN[art].n} aufnehmen?`,(art==="FLAT"&&filterJetzt()?`Filter „${filterJetzt()}“.\n`:"")+(o.length?"Noch offen:\n"+o.join("\n")+"\n\n":"")+`Je ${sek(z)}, zusammen mindestens ${dauer(w.anzahl*z)}.\n`+ARTEN[art].frage,o.length?"Trotzdem starten":"Starten",nimmAuf)},
  ab:()=>{abbruch=true;return belegt()?schalte(KAM,"AGENT_ABORT_PROCESS","ABORT"):undefined}};

function formular(){
  const f=feld,w=W();
  f.querySelectorAll("[data-nur]").forEach(e=>{e.hidden=!e.dataset.nur.split(" ").includes(art)});
  const l=filterListe().map(([,n])=>n),jetzt=filterJetzt(),s=f.elements.filter;s.disabled=arbeitet||belegt();
  setze(s,[...(l.includes(jetzt)?l:[jetzt,...l]).map(n=>[n,n||(l.length?"keiner":ohneRad())]),...radWahl()].map(([v,n])=>`<option value="${sicher(v)}">${sicher(n)}</option>`).join(""));if(document.activeElement!==s)s.value=jetzt;
  for(const n of["anzahl","zeit","ziel"]){const e=f.elements[n];e.disabled=arbeitet||belegt();if(document.activeElement!==e)e.value=String(w[n]??"").replace(".",",")}}
feld.onsubmit=e=>{e.preventDefault();document.activeElement.blur()};
feld.onchange=e=>{if(e.target.name==="filter"){const v=e.target.value;e.target.blur();proben=[];if(v.startsWith(RAD))tu(()=>nimmRad(v.slice(RAD.length)));else if(v&&v!==filterJetzt())art==="FLAT"?frageFilter(v):tu(()=>stelleFilter(v));return plane()}
  const n=e.target.name,v=Number(e.target.value.trim().replace(",",".")),gut=n==="anzahl"?Number.isInteger(v)&&v>=1&&v<=999:v>0&&v<=3600;
  e.target.blur();
  if(gut){fehler="";speichere({kalwahl:{...S.kalwahl,[art]:{...(S.kalwahl||{})[art],[n]:v,...(art==="DARKFLAT"&&n==="zeit"?{zu:flatzeit()}:{})}}})}else zeigeFehler(Error("Bitte prüfen: "+(n==="anzahl"?"Anzahl von 1 bis 999":"Belichtung von 0 bis 3600 Sekunden")))};
const zeichen={ok:"✓",warn:"!",nein:"✕",offen:"○"}, fix={};
function zeige(){
  if(!fenster.open)return;
  const da=offen&&standDa&&Date.now()-geladen>1200,l=da?pruefe():[],gut=l.filter(x=>x.s==="ok"),rest=l.filter(x=>x.s!=="ok");
  setze($("#kalarten"),Object.entries(ARTEN).map(([a,x])=>{const e=(S.bilder||{})[fach(a)],g=e&&frisch(e.um);return`<button type="button" data-ka="${a}" aria-pressed="${a===art}" ${misst()?"disabled":""}><b>${x.n}</b><small class="${g?"gut":""}">${g?"✓ "+e.anzahl+" fertig":"offen"}</small></button>`}).join(""));
  const al=[...(offen?[]:["Keine Verbindung zu INDIGO ("+HOST+"). Ich versuche es weiter."]),...(da&&nimmtAuf()?["Es läuft gerade eine "+(sequenz()?"Sequenz":"Aufnahme")+"."]:da&&busy(KAM)&&!misst()?["Die Kamera ist gerade beschäftigt."]:[]),...(fehler?[fehler]:[])];
  $("#kalfehler").hidden=!al.length;setze($("#kalfehler"),al.map(sicher).join("<br>"));
  $("#kaltext").textContent=ARTEN[art].t;formular();setze($("#kallive"),da?live():"");kuehlZeile($("#kalkuehl"),["kuehlen"]);setze($("#kalknoepfe"),aktionen(da));balken($("#kalbalken"),misst()?belichtungsstand():null);
  const punkt=x=>`<li><span class="z ${x.s}">${zeichen[x.s]}</span><span>${sicher(x.t)}${x.u?`<small>${sicher(x.u)}</small>`:""}</span>${x.fix?`<button type="button" data-kf="${l.indexOf(x)}" ${arbeitet||belegt()?"disabled":""}>${x.name}</button>`:""}</li>`;
  l.forEach((x,i)=>{fix[i]=x.fix}); // auch bestandene Prüfungen haben Knöpfe
  setze($("#kalpunkte"),da?rest.map(punkt).join(""):"<li><span></span><span>Lese Werte aus INDIGO …</span></li>");
  $("#kalgut").hidden=!gut.length;$("#kalgut summary").textContent=gut.length===1?"1 Prüfung ist in Ordnung":gut.length+" Prüfungen sind in Ordnung";setze($("#kalgutliste"),gut.map(punkt).join(""))}
fenster.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;
  if(b.dataset.ka){if(misst())return;art=b.dataset.ka;fehler="";proben=[];plane()}
  else if(b.dataset.kf&&fix[b.dataset.kf])tu(fix[b.dataset.kf]);
  else if(b.dataset.kt)tu(T[b.dataset.kt])});
fenster.addEventListener("close",()=>plane());
setInterval(sieNach,1000);
return{ARTEN,sek,zeige,misst,
  /* Noch nicht zurückgestellt: So lange dürfen keine Lights starten und keine neuen Werte an die Kamera gehen. */
  haengt:()=>arbeitet||!!S.kal&&(!S.kal.messung||!!busy(KAM)),
  /* Läuft schon eine Serie, gibt es nichts einzustellen, dann führt der Weg gleich zum Verlauf. */
  oeffne(){if(kalSerie())return wechsle(6);if(!fenster.open){fehler="";fenster.showModal()}zeige();plane()},
  /* Was heute schon fertig ist, zum Beispiel „30 Flats, 20 Darks“. */
  fertig(){const n={};for(const[f,e]of Object.entries(S.bilder||{}))if(frisch(e.um)){const a=f.split("/")[0];n[a]=(n[a]||0)+e.anzahl}return Object.keys(ARTEN).filter(a=>n[a]).map(a=>n[a]+" "+ARTEN[a].n).join(", ")}}
})();
