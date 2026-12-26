// SPDX-License-Identifier: GPL-3.0-only
/* Flats, Flatdarks, Darks und Biases. Baut auf gemeinsam.js auf. */
const ARTEN={
  FLAT:{n:"Flats",anzahl:30,t:"Flatpanel oder gleichmäßig heller Himmel. Fokus und Kamerawinkel müssen noch so stehen wie bei den Lights.",frage:"Liegt das Licht noch gleichmäßig auf der Öffnung?"},
  DARKFLAT:{n:"Flatdarks",anzahl:30,t:"Teleskop abdecken oder Licht ganz aus. Belichtung, Gain und Offset müssen zu den Flats passen.",frage:"Ist das Teleskop abgedeckt, beim Newton auch hinten am Hauptspiegel?"},
  DARK:{n:"Darks",anzahl:20,t:"Teleskop abdecken. Belichtung, Gain, Offset und Temperatur müssen zu den Lights passen.",frage:"Ist das Teleskop abgedeckt, beim Newton auch hinten am Hauptspiegel?"},
  BIAS:{n:"Biases",anzahl:50,t:"Teleskop abdecken. Es wird mit der kürzesten Zeit belichtet, die die Kamera kann.",frage:"Ist das Teleskop abgedeckt, beim Newton auch hinten am Hauptspiegel?"}};
const KURZ=.05, LANG=30;                       // Grenzen für die Flat-Belichtung in Sekunden
let art=ARTEN[location.hash.slice(1).toUpperCase()]?location.hash.slice(1).toUpperCase():"FLAT";
let schmutzig=false, arbeitet=false, abbruch=false, proben=[];
const bereit=()=>{};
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

function geaendert(){}

/* ---------- Ablauf ---------- */
/* Bildtyp, Anzahl, Belichtung und Objektname werden danach zurückgestellt. Was vorher galt, liegt auf dem Server,
   damit es auch klappt, wenn das iPad während der Serie eingeschlafen ist. */
async function beginne(mehr){
  const b=eig(KAM,"AGENT_IMAGER_BATCH");if(!b)throw Error("Der Imager Agent ist nicht bereit.");
  const vor=S.kal||{COUNT:b.items.COUNT,EXPOSURE:b.items.EXPOSURE,OBJECT:wert(KAM,"CCD_LOCAL_MODE","OBJECT")};
  await speichere({kal:{COUNT:vor.COUNT,EXPOSURE:vor.EXPOSURE,OBJECT:vor.OBJECT,art,fach:fach(),um:Date.now(),...mehr}});
  await schalte(KAM,"CCD_FRAME_TYPE",art)}
async function beende(){
  const k=S.kal;if(!k)return;
  await schalte(KAM,"CCD_FRAME_TYPE","LIGHT");
  await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:k.COUNT,EXPOSURE:k.EXPOSURE});
  if(k.OBJECT!=null&&k.OBJECT!==wert(KAM,"CCD_LOCAL_MODE","OBJECT"))await schreibe("Text",KAM,"CCD_LOCAL_MODE",{OBJECT:k.OBJECT});
  await speichere({kal:null})}
/* Läuft jede Sekunde: Ist die Serie vorbei, wird das Ergebnis notiert und zurückgestellt. */
let raeumt=false;
async function raeumeAuf(){
  const k=S.kal,x=eig(KAM,"AGENT_START_PROCESS");
  if(raeumt||arbeitet||!k||!offen||!x||Date.now()-geladen<3000||belegt()||Date.now()-k.um<(k.messung?6e5:5e3))return;
  raeumt=true;
  try{
    if(!k.messung){
      if(x.state==="Ok"&&zahl(KAM,"AGENT_IMAGER_STATS","FRAME")>=k.anzahl)await speichere({bilder:{...S.bilder,[k.fach||k.art]:{anzahl:k.anzahl,zeit:k.zeit,um:Date.now(),temp:zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE")}}});
      else fehler=`Die Serie ${ARTEN[k.art].n} ist nicht vollständig. `+(log[0]?log[0].t:"");
    }
    await beende();
  }catch(e){zeigeFehler(e)}finally{raeumt=false}}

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
    await beginne({messung:true});
    for(let i=0;i<10;i++){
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
    await beginne({anzahl,zeit});
    if(eig(KAM,"CCD_LOCAL_MODE"))await schreibe("Text",KAM,"CCD_LOCAL_MODE",{OBJECT:objekt()});
    await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:anzahl,EXPOSURE:zeit});
    await starte(KAM,"EXPOSURE");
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
function live(){
  let h="";const st=i=>zahl(KAM,"AGENT_IMAGER_STATS",i);
  if(arbeitet&&art==="FLAT"||proben.length&&art==="FLAT")h+=`<div class="werte">${proben.slice(-6).map(x=>zeile(proz(x.hell),"bei "+sek(x.t),Math.abs(x.hell*100/W().ziel-1)<=.1?"gut":x.hell>.9?"schlecht":"mittel")).join("")}${S.kal&&S.kal.messung?zeile("…","Testbild läuft"):""}</div>`;
  if(busy(KAM)==="EXPOSURE"){
    const f=st("FRAME"),a=st("FRAMES"),b=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE"),typ=ARTEN[gewaehlt(KAM,"CCD_FRAME_TYPE")];
    if(gewaehlt(KAM,"CCD_FRAME_TYPE")==="DARK"&&b>0){ // nur Darks dauern lange genug für einen eigenen Balken je Bild
      const ph=st("PHASE"),rest=ph===3?Math.min(b,Math.max(0,st("EXPOSURE")||0)):0;
      h+=`<label class="balken"><span>Dieses Dark</span><span>${rest>0?"noch "+Math.ceil(rest)+" s":"wird gespeichert"}</span><progress max="${b}" value="${b-rest}"></progress></label><label class="balken"><span>Alle Darks</span><progress max="${a||1}" value="${Math.max(0,f-1)}"></progress></label>`}
    else h+=`<progress max="${a||1}" value="${Math.max(0,f-1)}"></progress>`;
    h+=`<div class="werte">${zeile(f+" / "+a,typ?typ.n:"Aufnahme")}${zeile(b>=5?uhr(Date.now()+(Math.max(0,a-f)*b+(st("EXPOSURE")||0))*1e3):sek(b),b>=5?"frühestens fertig":"Belichtung")}${eig(KAM,"CCD_TEMPERATURE")?zeile(komma(zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"))+" °C","Sensor"):""}</div>`}
  const e=(S.bilder||{})[fach()];
  if(e&&frisch(e.um)&&!belegt())h+=`<div class="werte">${zeile(e.anzahl+" "+ARTEN[art].n,`fertig um ${uhr(e.um)}, je ${sek(e.zeit)}`+(e.temp==null||isNaN(e.temp)?"":`, ${komma(e.temp)} °C`),"gut")}</div>`;
  return h}
function aktionen(){
  const k=(t,n,c="",aus=false)=>`<button data-t="${t}" class="${c}" ${aus?"disabled":""}>${n}</button>`;
  if(arbeitet||belegt())return sequenz()?"":S.kal&&S.kal.messung?k("ab","Messung abbrechen","stopp"):halteknopf("ab");
  const n=k("auf",`${W().anzahl} ${ARTEN[art].n} aufnehmen`,art!=="FLAT"||flat()?"haupt":"",isNaN(belichtung())||!gewaehlt(KAM,"FILTER_CCD_LIST"));
  return art==="FLAT"?k("messen",flat()?"Neu messen":"Helligkeit messen",flat()?"":"haupt",!gewaehlt(KAM,"FILTER_CCD_LIST"))+n:n}
const T={
  messen:()=>messe(),
  auf:()=>{const o=pruefe().filter(x=>x.s==="nein"||x.s==="offen").map(x=>x.t),w=W(),z=belichtung();
    frage(`${w.anzahl} ${ARTEN[art].n} aufnehmen?`,(art==="FLAT"&&filterJetzt()?`Filter „${filterJetzt()}“.\n`:"")+(o.length?"Noch offen:\n"+o.join("\n")+"\n\n":"")+`Je ${sek(z)}, zusammen mindestens ${dauer(w.anzahl*z)}.\n`+ARTEN[art].frage,o.length?"Trotzdem starten":"Starten",nimmAuf)},
  ab:()=>{abbruch=true;return belegt()?schalte(KAM,"AGENT_ABORT_PROCESS","ABORT"):undefined}};

function formular(){
  const f=$("#wahl"),w=W();
  f.querySelectorAll("[data-nur]").forEach(e=>{e.hidden=!e.dataset.nur.split(" ").includes(art)});
  const l=filterListe().map(([,n])=>n),jetzt=filterJetzt(),s=f.elements.filter;s.disabled=arbeitet||belegt();
  setze(s,[...(l.includes(jetzt)?l:[jetzt,...l]).map(n=>[n,n||(l.length?"keiner":ohneRad())]),...radWahl()].map(([v,n])=>`<option value="${sicher(v)}">${sicher(n)}</option>`).join(""));if(document.activeElement!==s)s.value=jetzt;
  for(const n of["anzahl","zeit","ziel"]){const e=f.elements[n];e.disabled=arbeitet||belegt();if(document.activeElement!==e)e.value=String(w[n]??"").replace(".",",")}}
$("#wahl").onsubmit=e=>{e.preventDefault();document.activeElement.blur()};
$("#wahl").onchange=e=>{if(e.target.name==="filter"){const v=e.target.value;e.target.blur();proben=[];if(v.startsWith(RAD))tu(()=>nimmRad(v.slice(RAD.length)));else if(v&&v!==filterJetzt())art==="FLAT"?frageFilter(v):tu(()=>stelleFilter(v));return plane()}
  const n=e.target.name,v=Number(e.target.value.trim().replace(",",".")),gut=n==="anzahl"?Number.isInteger(v)&&v>=1&&v<=999:v>0&&v<=3600;
  e.target.blur();
  if(gut){fehler="";speichere({kalwahl:{...S.kalwahl,[art]:{...(S.kalwahl||{})[art],[n]:v,...(art==="DARKFLAT"&&n==="zeit"?{zu:flatzeit()}:{})}}})}else zeigeFehler(Error("Bitte prüfen: "+(n==="anzahl"?"Anzahl von 1 bis 999":"Belichtung von 0 bis 3600 Sekunden")))};
function zeige(){
  const da=offen&&standDa&&Date.now()-geladen>1200,l=da?pruefe():[];
  setze($("nav"),Object.entries(ARTEN).map(([a,x])=>{const e=(S.bilder||{})[fach(a)],g=e&&frisch(e.um);return`<button data-a="${a}" ${a===art?'aria-current="step"':""}><span class="z ${g?"ok":""}">${g?"✓":"○"}</span><span>${x.n}<small>${g?e.anzahl+" fertig":"offen"}</small></span></button>`}).join(""));
  const al=[...(offen?[]:["Keine Verbindung zu INDIGO ("+HOST+"). Ich versuche es weiter."]),...(sequenz()?["Gerade läuft eine Sequenz."]:[]),...(fehler?[fehler]:[])];
  $("#alarm").hidden=!al.length;setze($("#alarm"),al.map(sicher).join("<br>"));
  $("#titel").textContent=ARTEN[art].n;$("#text").textContent=ARTEN[art].t;formular();
  setze($("#live"),da?live():"");setze($("#aktionen"),da?aktionen():"");
  l.forEach((x,i)=>{FIX[i]=x.fix});
  const zeichen={ok:"✓",warn:"!",nein:"✕",offen:"○"};
  setze($("#punkte"),l.length?l.map((x,i)=>`<li><span class="z ${x.s}">${zeichen[x.s]}</span><span>${sicher(x.t)}${x.u?`<small>${sicher(x.u)}</small>`:""}</span>${x.fix?`<button data-f="${i}" ${arbeitet||belegt()?"disabled":""}>${x.name}</button>`:""}</li>`).join(""):"<li><span></span><span>Lese Werte aus INDIGO …</span></li>");
}
document.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;
  if(b.dataset.a){if(arbeitet)return;art=b.dataset.a;history.replaceState(null,"",location.pathname+location.search+"#"+art.toLowerCase());fehler="";proben=[];plane()}
  else if(b.dataset.f&&FIX[b.dataset.f])tu(FIX[b.dataset.f]);
  else if(b.dataset.t)tu(T[b.dataset.t])});
setInterval(raeumeAuf,1000);
starteSeite(()=>{hole().then(verbinde);zeige()});
