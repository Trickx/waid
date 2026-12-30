// SPDX-License-Identifier: GPL-3.0-only
/* Geräte-Einstellungen: Fenster über der Session, geöffnet mit einem Klick auf eine Gerätekachel.
   Welche Felder es gibt, steht in den Dateien unter profile: eine je Geräteart und eine je Hersteller. Was INDIGO nicht anbietet, fehlt im Fenster.
   Was der Treiber darüber hinaus anbietet, steht unter „Weitere Einstellungen“, gebaut aus dem, was INDIGO dazu liefert. Baut auf gemeinsam.js auf. */
const EINST=(()=>{
const fenster=$("#einstfenster"),form=$("#einstform");
let PR={dateien:[],weitere:{erlaubt:[],nie:[]},fehler:[]},holt=false;
async function hole(){if(holt||PR.da)return;holt=true;try{const r=await fetch("/profile");if(!r.ok)throw 0;PR={...await r.json(),da:true};plane()}catch(e){PR.fehler=["Die Geräteprofile ließen sich nicht laden."]}finally{holt=false}}
/* Feld: n Name, p Eigenschaft, i Wert darin (Zahl) oder Auswahl über wahl(namen) → [[Wert, Text], …].
   an/aus: Zahl oder Schalter mit zwei Stellungen. mal: INDIGO-Wert mal dies ergibt die Anzeige. plan: steht auch im Plan.
   wenn: Feld gibt es nur unter dieser Bedingung. zu am Feld: gerade gesperrt. immer am Gerät: auch während Guiding und Aufnahme änderbar.
   Ohne i und wahl steht der Wert nur im Plan, leer ist erlaubt. Dritter Eintrag einer Gruppe: Erklärung zur aktuellen Auswahl. */
/* Guiding: Jedes Verfahren hat in INDIGO eigene Werte. Gezeigt werden nur die, die beim gewählten Verfahren wirken. */
const VERFAHREN={PI_CONTROLLER:["PI (Standard)","AGGRESSIVITY_"],HYSTERESIS:["Hysterese","HYSTERESIS_AGGRESSIVENESS_"],LINEAR_TREND:["Linearer Trend","LINEAR_TREND_AGGRESSIVENESS_"],
  RESIST_SWITCH:["Resist Switch","RESIST_SWITCH_AGGRESSIVENESS_"],PPEC:["Predictive PEC","PPEC_REACTIVE_GAIN_"],MKGP:["Multi Kernel GP","MKGP_REACTIVE_GAIN_"]};
const verfahren=a=>gewaehlt(GUI,"AGENT_GUIDER_CORRECTION_MODE_"+a)||"PI_CONTROLLER",gLaeuft=()=>!!busy(GUI);
const gw=(n,i,v,a,mehr)=>({n,p:"AGENT_GUIDER_SETTINGS",i,wenn:v&&(()=>verfahren(a)===v),...mehr});
const achse=a=>[{n:"Verfahren "+a,p:"AGENT_GUIDER_CORRECTION_MODE_"+a.toUpperCase(),wahl:()=>Object.entries(VERFAHREN).map(([k,[n]])=>[k,n]),zu:gLaeuft},
  ...Object.entries(VERFAHREN).map(([v,[,i]])=>gw("Stärke "+a,i+a.toUpperCase(),v,a.toUpperCase(),{e:"%"})),
  gw("Integral "+a,"I_GAIN_"+a.toUpperCase(),"PI_CONTROLLER",a.toUpperCase()),gw("Trägheit "+a,"HYSTERESIS_HYSTERESIS_"+a.toUpperCase(),"HYSTERESIS",a.toUpperCase(),{e:"%"})];
const HILFE={HYSTERESIS:"Bezieht die vorige Korrektur mit ein und läuft dadurch ruhiger.",LINEAR_TREND:"Folgt dem Trend der letzten Bilder, gut bei gleichmäßiger Drift.",RESIST_SWITCH:"Wechselt die Richtung nur zögernd, gut bei Spiel im Getriebe.",
  PPEC:"Lernt den Schneckenfehler und braucht dafür etwa zwei Umläufe.",MKGP:"Wie Predictive PEC, für zwei Getriebestufen."};
function achsentext(w,a){
  const v=w("Verfahren "+a);if(v!==verfahren(a.toUpperCase()))return(HILFE[v]?HILFE[v]+" ":"")+"Erst übernehmen, dann stehen hier seine Werte.";
  if(Number(w("Stärke "+a))>100&&v!=="RESIST_SWITCH")return"Über 100 % korrigiert INDIGO mehr als die gemessene Abweichung. Das führt leicht zum Pendeln.";
  return a==="Dec"?HILFE[v]||"":"Pendelt die Kurve: Stärke senken. Kommt sie nur langsam zurück: erhöhen."+(gLaeuft()?" Das Verfahren lässt sich erst nach dem Guiding wechseln.":"")}
function ruhe(w){
  const d=w("Richtung Dec");if(d==="NONE")return"Die Deklination wird gar nicht korrigiert.";
  if(d&&d!=="BOTH")return`INDIGO korrigiert die Deklination nur nach ${d==="NORTH"?"Norden":"Süden"}. Das hilft bei großem Spiel, wenn die Drift immer in die andere Richtung geht.`;
  const m=Number(w("Mindestfehler")),s=zahl(GUI,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH")*3600,pi=["RA","DEC"].some(a=>verfahren(a)==="PI_CONTROLLER");
  return(m>0?`Abweichungen unter ${komma(m,2)} px${s>0?` (${komma(m*s,1)}″)`:""} bleiben unkorrigiert.`:"Mindestfehler 0: Auch kleinste Abweichungen werden korrigiert, also auch Luftunruhe.")+(pi?Number(w("Bilder für Integral"))>1?" Das Integral gleicht langsame, gleichmäßige Drift aus.":" Das Integral wirkt erst ab 2 Bildern.":"")}
const GERAET={
  kamera:{n:"Kamera",g:KAM,p:"FILTER_CCD_LIST",
    werte(){const t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),px=zahl(KAM,"CCD_INFO","PIXEL_SIZE"),m=pixel(),l=zahl(KAM,"CCD_COOLER_POWER","POWER"),an=wert(KAM,"CCD_COOLER","ON");
      return[!isNaN(t)&&[komma(t)+" °C","Sensor jetzt"],an!==undefined&&[an?isNaN(l)?"An":komma(l,0)+" %":"Aus","Kühlung"],px>0&&[komma(px,2)+" µm","Pixelgröße"],m>0&&[komma(m,2)+"″","je Pixel"]].filter(Boolean)},
    pruefe:n=>n.CCD_X_CCD_FAN&&n.CCD_X_CCD_FAN.FAN_SPEED===0&&wert(KAM,"CCD_COOLER","ON")===true?"Der Lüfter muss laufen, solange gekühlt wird.":""},
  fokus:{n:"Fokussierer",g:KAM,p:"FILTER_FOCUSER_LIST",
    werte(){const x=zahl(KAM,"FOCUSER_POSITION","POSITION"),t=zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE");
      return[!isNaN(x)&&[String(Math.round(x)),"Position"],t>-50&&[komma(t)+" °C","Temperatur"]].filter(Boolean)},
    pruefe(n){const x=zahl(KAM,"FOCUSER_POSITION","POSITION"),l=n.FOCUSER_LIMITS||{};
      return l.MAX_POSITION<=x?`Die Endlage außen muss über der jetzigen Position ${Math.round(x)} liegen.`:l.MIN_POSITION>x?`Die Endlage innen darf nicht über der jetzigen Position ${Math.round(x)} liegen.`:""}},
  leitkamera:{n:"Guiding-Kamera",g:GUI,p:"FILTER_CCD_LIST",zu:()=>busy(GUI)?"Guiding läuft. Ändern geht danach.":"",
    werte(){const b=zahl(GUI,"CCD_INFO","WIDTH"),px=zahl(GUI,"CCD_INFO","PIXEL_SIZE"),m=zahl(GUI,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH")*3600;
      return[b>0&&[b+" × "+zahl(GUI,"CCD_INFO","HEIGHT"),"Auflösung"],px>0&&[komma(px,2)+" µm","Pixelgröße"],m>0&&[komma(m,2)+"″","je Pixel"]].filter(Boolean)}},
  ausgang:{n:"Guiding-Korrektur",g:GUI,p:"FILTER_GUIDER_LIST",immer:1,titel:()=>"Guiding-Korrektur",
    werte(){const an=imGuiding()&&zahl(GUI,"AGENT_GUIDER_STATS","PHASE")===0,r=i=>{const v=zahl(GUI,"AGENT_GUIDER_STATS",i);return an&&v>0?komma(v,2)+"″":"–"},m=zahl(GUI,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH")*3600;
      return[[r("RMSE_RA_S"),"RMS RA"],[r("RMSE_DEC_S"),"RMS Dec"],m>0&&[komma(m,2)+"″","je Pixel"]].filter(Boolean)},
    gruppen:[
      ["Rektaszension (RA)",[...achse("RA"),
        gw("Vorhersage","PPEC_PREDICTION_GAIN_RA","PPEC","RA",{e:"%"}),gw("Periode, 0 = auto","PPEC_PERIOD_RA","PPEC","RA",{e:"s"}),
        gw("Vorhersage","MKGP_PREDICTION_GAIN_RA","MKGP","RA",{e:"%"}),gw("Periode, 0 = auto","MKGP_PERIOD_RA","MKGP","RA",{e:"s"})],w=>achsentext(w,"RA")],
      ["Deklination (Dec)",[...achse("Dec"),gw("Umkehrschwelle","RESIST_SWITCH_FAST_THRESHOLD_DEC","RESIST_SWITCH","DEC",{e:"px"})],w=>achsentext(w,"Dec")],
      ["Grenzen und Dithern",[{n:"Richtung Dec",p:"AGENT_GUIDER_DEC_MODE",wahl:()=>[["BOTH","Nord und Süd"],["NORTH","Nur Nord"],["SOUTH","Nur Süd"],["NONE","Aus"]],zu:gLaeuft},
        gw("Mindestfehler","MIN_ERROR",0,0,{e:"px"}),gw("Längster Impuls","MAX_PULSE",0,0,{e:"s"}),
        {...gw("Bilder für Integral","STACK",0,0,{ganz:1}),wenn:()=>["RA","DEC"].some(a=>verfahren(a)==="PI_CONTROLLER")},
        gw("Dithern höchstens","DITHERING_MAX_AMOUNT",0,0,{e:"px"}),gw("Beruhigen höchstens","DITHERING_SETTLE_TIME_LIMIT",0,0,{e:"s"})],ruhe]],
    pruefe(n){const x=n.AGENT_GUIDER_SETTINGS||{},v=i=>x[i]===undefined?zahl(GUI,"AGENT_GUIDER_SETTINGS",i):x[i];return v("MIN_PULSE")>=v("MAX_PULSE")?`Der längste Impuls muss über ${komma(v("MIN_PULSE"),2)} s liegen, dem kürzesten in INDIGO.`:""}},
  montierung:{n:"Montierung",g:MON,p:"FILTER_MOUNT_LIST",titel(){const m=wert(MON,"MOUNT_INFO","MODEL");return m&&!/^(unknown|n\/a)$/i.test(m)?m:""},
    zu:()=>MONT.text()||(busy(GUI)?"Guiding läuft. Ändern geht danach.":""),
    werte(){const f=wert(MON,"MOUNT_INFO","FIRMWARE_VERSION");
      return[[MONT.faehrt()?"Fährt":geparkt()?"Geparkt":wert(MON,"MOUNT_TRACKING","ON")===true?"Führt nach":"Steht","Zustand"],f&&!/^(unknown|n\/a)$/i.test(f)&&[f,"Firmware"]].filter(Boolean)}}};
/* Was ein Profil mit Namen anspricht, weil es mehr ist als eine Liste. */
const SPERREN={kuehlrampe:()=>rampeAktiv()},LISTEN={bildmodi:modi},ERKLAEREN={bildart,endlagen,spiel,kurve,
  leitbelichtung:w=>{const s=Number(w("Belichtung"));return s>0&&s<1?"Unter 1 s folgt das Guiding leicht der Luftunruhe.":s>4?"Über 4 s kommen Korrekturen oft zu spät.":"Üblich sind 1 bis 4 s. Findet INDIGO zu wenig Sterne, länger belichten oder den Gain erhöhen."},
  leitrohr:w=>Number(w("Brennweite"))>0?"Daraus rechnet INDIGO die Abweichung in Bogensekunden um.":"Ohne Brennweite gibt es keine Guiding-Werte in Bogensekunden.",
  nachfuehrung:w=>w("Geschwindigkeit")==="SIDEREAL"?"Richtig für alle Aufnahmen von Nebeln, Galaxien und Sternhaufen.":"Nur für Mond oder Sonne. Sterne werden damit zu Strichen."};
const ausProfil=f=>({n:f.name,p:f.eigenschaft,i:f.wert,e:f.einheit,mal:f.faktor,ganz:f.ganzzahl,stufen:f.stufen,von:f.von,bis:f.bis,plan:f.plan,leer:f.leer,zu:SPERREN[f.sperre],
  wahl:f.auswahl&&(LISTEN[f.auswahl]||(()=>Object.entries(f.auswahl)))});
/* Die Gruppen für ein Gerät: erst was für alle gilt, dann was der Hersteller dazugibt. */
const treiber=g=>wert(g,"INFO","DEVICE_DRIVER")||"";
function ausDateien(id,dev){
  const l=[];for(const d of PR.dateien.filter(d=>d.geraet===id&&(!d.treiber||d.treiber.includes(treiber(dev)))))for(const g of d.gruppen){
    let z=l.find(x=>x[0]===g.gruppe);if(!z)l.push(z=[g.gruppe,[],undefined]);if(g.erklaerung)z[2]=ERKLAEREN[g.erklaerung];
    for(const f of g.felder){const nach=z[1].findIndex(x=>x.n===f.nach);z[1].splice(nach<0?z[1].length:nach+1,0,ausProfil(f))}}
  return l}
/* Weitere Einstellungen: alles Änderbare, das der Treiber selbst meldet und das in keinem Profil steht. profile/weitere.json sagt, was erlaubt ist und was nie erscheint:
   nichts, was etwas bewegt, zurücksetzt oder trennt. Ein Schalter, bei dem nichts an ist, ist ein Auslöser und bleibt weg. */
const kern=p=>p.replace(/^(CCD|FOCUSER|MOUNT|GUIDER|WHEEL)_(?=X_)/,""); // „CCD_X_CCD_FAN“ heißt am Gerät „X_CCD_FAN“
const passt=(l,p)=>l.some(x=>new RegExp(x).test(p));
function weitere(dev,schon){
  const l=[];for(const[p,x]of Object.entries(G[dev]||{})){
    if(schon.has(p)||!/r/.test(x.perm||"")||!/w/.test(x.perm)||!passt(PR.weitere.erlaubt,p)||passt(PR.weitere.nie,p))continue;
    const i=Object.keys(x.items),t=x.label||p,einer=i.length===1,m=k=>(x.namen||{})[k]||k,f=(k,mehr)=>({k:p+"."+k,n:einer?t:m(k),g:dev,p,i:k,auto:1,...mehr});
    if(x.art==="Number")l.push([einer?"":t,i.map(k=>f(k,{}))]);
    else if(x.art==="Text")l.push([einer?"":t,i.map(k=>f(k,{text:1}))]);
    else if(x.art==="Switch"&&x.regel==="AnyOfMany")l.push([einer?"":t,i.map(k=>f(k,{schalter:1}))]);
    else if(x.art==="Switch"&&i.length>1&&i.some(k=>x.items[k]===true))l.push(["",[{k:p,n:t,g:dev,p,auto:1,wahl:n=>i.map(k=>[k,n[k]||k])}]])}
  const lose=l.filter(x=>!x[0]).flatMap(x=>x[1]);return[...(lose.length?[["",lose]]:[]),...l.filter(x=>x[0]&&x[1].length)]}
/* Ein Gerät ohne festen Platz: nur, was INDIGO dazu sagt. Verbunden wird es für sich, nicht über einen Agenten. */
const extra=id=>id.startsWith("x:")?{n:id.slice(2),g:id.slice(2),extra:1,werte(){const g=id.slice(2);return[[wert(g,"CONNECTION","CONNECTED")===true?"Verbunden":"Getrennt","Zustand"],[treiber(g).replace(/^indigo_/,"")||"–","Treiber"]]}}:null;
function endlagen(w){
  const x=Math.round(zahl(KAM,"FOCUSER_POSITION","POSITION")),i=zahl(KAM,"FOCUSER_LIMITS","MIN_POSITION"),a=Number(w("Endlage außen"));if(isNaN(x)||!(a>x))return"";
  return`Der Fokussierer hält vor diesen Grenzen an. Von jetzt sind es ${a-x} Schritte bis außen und ${x-i} bis innen.`+(w("Endlage innen")===undefined?` Innen gibt das Gerät fest mit ${i} vor.`:"")}
function spiel(w){const b=Number(w("Backlash")),f=Number(w("Überfahren"));
  return!(b>0)?"0 heißt: kein Ausgleich.":f>1?`Beim Autofokus fährt INDIGO ${Math.round(b*f)} Schritte (${b} × ${komma(f).replace(",0","")}) über das Ziel und dann zurück. So liegt das Getriebe immer auf derselben Seite an.`:"Der Fokussierer gleicht das Spiel selbst aus. Faktor 1 heißt: kein Überfahren."}
function kurve(w){const s=Number(w("Schrittweite")),n=Number(w("Messpunkte")),b=Number(w("Bilder je Punkt"));if(!(s>0&&n>1&&b>0))return"";
  return`Der Autofokus misst ${n} Positionen über ${s*(n-1)} Schritte und macht dafür etwa ${n*b} Bilder.`+(gewaehlt(KAM,"AGENT_IMAGER_FOCUS_ESTIMATOR")&&gewaehlt(KAM,"AGENT_IMAGER_FOCUS_ESTIMATOR")!=="U_CURVE"?" Achtung: In INDIGO ist gerade ein anderes Verfahren als die U-Kurve gewählt.":"")}
/* Diese Kacheln haben ein eigenes Fenster. */
const EIGEN={rad:{da:()=>!!gewaehlt(KAM,"FILTER_WHEEL_LIST"),auf:()=>RADF.oeffne()},box:{da:()=>!!GERAETE.box(),auf:()=>STROM.oeffne()},speicher:{da:()=>true,auf:()=>SPEICHER.oeffne()}};
/* Nur die 16-Bit-Modi taugen für Aufnahmen. „RAW 16 3112x2084“ → „RAW 16 Bit, Binning 2“ */
function modi(namen){
  const l=Object.keys(namen).map(k=>[k,(namen[k]||"").match(/^RAW 16 (\d+)x(\d+)$/)]).filter(x=>x[1]),b=Math.max(...l.map(x=>+x[1][1]));
  return l.map(([k,m])=>{const f=Math.round(b/m[1]);return[k,`RAW 16 Bit, ${f>1?"Binning "+f:"voll"}`]})}
/* Was wirklich in der Datei steht. RAW: ein Wert je Pixel, der Treiber schreibt das Muster als BAYERPAT in den Kopf. RGB: von der Kamera debayert. */
function bildart(w){
  const x=eig(KAM,"CCD_MODE"),m=x&&((x.namen||{})[w("Bildmodus")]||"").match(/^(RAW|RGB) (\d+) (\d+)x(\d+)$/),f=w("Dateiformat");if(!m)return"";
  if(m[1]==="RGB")return"Die Kamera debayert selbst und liefert nur 8 Bit je Farbe. Für Aufnahmen ungeeignet, besser RAW 16 Bit wählen.";
  return`Die Bilder werden roh gespeichert, nicht debayert: ${m[2]} Bit, ${m[3]} × ${m[4]} Pixel. `+(f==="FITS"||f==="XISF"?`${f} ist nur die Dateihülle. Debayert wird erst bei der Bearbeitung.`:"Besser ist FITS oder XISF, damit erkennt die Bearbeitung das Bayer-Muster.")}
const fest=f=>{const[a,b]=[grenze,hoechst].map(x=>(x[f.g+"/"+f.p]||{})[f.i]);return a!==undefined&&a===b}; // nur ein Wert möglich
let art="",bau="",falsch="",gut="",laeuft=false;
const geraet=()=>GERAET[art]||extra(art),geraetname=()=>geraet().extra?geraet().g:gewaehlt(geraet().g,geraet().p)||"",da=()=>geraet().extra?wert(geraet().g,"CONNECTION","CONNECTED")===true:!!geraetname();
/* Wo die Eigenschaft steht: beim Agenten, dort mit Vorsatz, oder am Gerät selbst. */
const ortVon=(p,a=geraet().g,d=geraetname())=>[[a,p],...["CCD_","FOCUSER_","MOUNT_"].map(v=>[a,v+p]),[d,p]].find(([g,p])=>eig(g,p));
const loese=f=>{if(f.g)return f;const o=ortVon(f.p);return o&&{...f,g:o[0],p:o[1]}};
/* Eigene Namen und ausgeblendete Felder, je Treiber: S.felder[Treiber][Schlüssel]={n,aus} */
const eigenTreiber=()=>treiber(geraetname())||art,schluessel=f=>f.k||f.n+"."+kern(f.p)+(f.i?"."+f.i:""),eigen=f=>((S.felder||{})[eigenTreiber()]||{})[schluessel(f)]||{};
const titel=f=>eigen(f).n||f.n,name=f=>f.k||f.n;
/* [Überschrift, Felder, Erklärung, weitere?] – mit alle auch die ausgeblendeten */
function gruppen(alle){
  const d=geraetname(),fest_=geraet().gruppen||ausDateien(art,d),schon=new Set(fest_.flatMap(x=>x[1]).map(f=>kern(f.p)));
  const gibts=f=>(!f.wenn||f.wenn())&&eig(f.g,f.p)&&(!f.i||f.text||f.schalter||!isNaN(zahl(f.g,f.p,f.i))&&!fest(f))&&(alle||!eigen(f).aus);
  return[...fest_.map(([t,l,erk])=>[t,l.map(loese).filter(f=>f&&gibts(f)),erk]),...(PR.da&&d?weitere(d,schon):[]).map(([t,l])=>[t,l.filter(gibts),undefined,1])].filter(x=>x[1].length)}
const felder=()=>gruppen().flatMap(x=>x[1]);
const nurPlan=f=>!f.i&&!f.wahl,tippen=f=>nurPlan(f)||f.i&&!f.stufen&&!f.schalter;
const ganz=f=>f.ganz||f.i&&f.plan,rund=v=>Math.round(v*1000)/1000,grenzen=f=>nurPlan(f)?[f.von,f.bis]:[grenze,hoechst].map(x=>rund(((x[f.g+"/"+f.p]||{})[f.i])*(f.mal||1))).map((v,i)=>i&&f.bis?Math.min(v,f.bis):!i&&f.von?Math.max(v,f.von):v);
const ist=f=>nurPlan(f)?P()[f.plan]==null?"":String(P()[f.plan]):f.schalter?wert(f.g,f.p,f.i)===true?"ON":"OFF":f.text?String(wert(f.g,f.p,f.i)??""):f.i?String(rund(zahl(f.g,f.p,f.i)*(f.mal||1))):gewaehlt(f.g,f.p)||"";
function auswahl(f){
  if(f.schalter)return[["ON","An"],["OFF","Aus"]];
  if(f.stufen){const m=grenzen(f)[1];return Array.from({length:(m>0?m:1)+1},(_,i)=>[String(i),i?m>1?"Stufe "+i:"An":"Aus"])}
  const x=eig(f.g,f.p),l=f.wahl(x.namen||{}).filter(([k])=>k in x.items),j=ist(f);
  return j&&!l.some(([k])=>k===j)?[[j,(x.namen||{})[j]||j],...l]:l} // was in INDIGO steht, bleibt immer sichtbar
/* Warum gerade nichts geändert werden darf. */
function sperre(){
  if(!offen)return"Keine Verbindung zu INDIGO.";if(!da())return"Das Gerät ist nicht verbunden.";
  if(geraet().immer)return"";
  if(nimmtAuf()||busy(KAM)||KAL.haengt())return"Die Kamera arbeitet gerade. Ändern geht danach.";if(fokusFaehrt())return"Der Fokussierer fährt gerade.";
  const z=geraet().zu&&geraet().zu();if(z)return z;
  if(paMisst()||misst()||PA.schleife)return"Es läuft eine Messung. Ändern geht danach.";return""}
const feld=n=>form.elements[n],anders=()=>anpassen?[]:felder().filter(f=>feld(name(f))&&feld(name(f)).value!==feld(name(f)).dataset.ist);
/* Anpassen: jedes Feld mit Häkchen und eigenem Namen. Gilt für alle Geräte mit demselben Treiber. */
let anpassen=false,mehr=false;
const anpassform=()=>gruppen(true).map(([t,l,,w])=>`<h3>${sicher(t||"Weitere Einstellungen")}</h3><div class="anpass">${l.map(f=>`<div><input type="checkbox" data-k="${sicher(schluessel(f))}"${eigen(f).aus?"":" checked"} aria-label="${sicher(f.n)} anzeigen"><input type="text" maxlength="40" placeholder="${sicher(f.n)}" value="${sicher(eigen(f).n||"")}" aria-label="Eigener Name für ${sicher(f.n)}"></div>`).join("")}</div>`).join("");
async function merkeFelder(){
  const e={};for(const z of form.querySelectorAll(".anpass>div")){const[h,n]=z.children,x={...(n.value.trim()&&{n:n.value.trim()}),...(!h.checked&&{aus:1})};if(Object.keys(x).length)e[h.dataset.k]=x}
  const alle={...S.felder},jetzt_=new Set([...form.querySelectorAll("[data-k]")].map(x=>x.dataset.k)),k=eigenTreiber();
  for(const[n,x]of Object.entries(alle[k]||{}))if(!jetzt_.has(n))e[n]=x; // was gerade nicht da ist, bleibt gemerkt
  if(Object.keys(e).length)alle[k]=e;else delete alle[k];
  await speichere({felder:alle});anpassen=false;bau="";gut="Übernommen.";zeige()}
const feldHtml=f=>{const[a,b]=tippen(f)&&!f.text?grenzen(f):[];
  return`<label>${sicher(titel(f))}${f.e?` (${f.e})`:""}${f.text?`<input name="${sicher(name(f))}" type="text">`:tippen(f)?`<input name="${sicher(name(f))}" type="number" inputmode="${nurPlan(f)||a<0?"text":"numeric"}" step="any"${f.leer?` placeholder="${f.leer}"`:""}${isNaN(a)?"":` min="${a}"`}${isNaN(b)?"":` max="${b}"`}>`:`<select name="${sicher(name(f))}">${auswahl(f).map(([k,n])=>`<option value="${sicher(k)}">${sicher(n)}</option>`).join("")}</select>`}</label>`};
const block=([t,l,erk],nr)=>`${t?`<h3>${sicher(t)}</h3>`:""}<div class="felder">${l.map(feldHtml).join("")}</div>${erk?`<p data-erk="${nr}"></p>`:""}`;
function zeige(){
  hole();if(!fenster.open)return;
  const G0=geraet(),g=gruppen(),l=g.flatMap(x=>x[1]),sp=sperre();$("#einsttitel").textContent=G0.titel&&G0.titel()||geraetname()||G0.n;
  setze($("#einstwerte"),G0.werte().map(([w,t])=>zeile(sicher(w),sicher(t))).join(""));
  art==="kamera"&&!anpassen?kuehlZeile($("#einstkuehl"),["kuehlen","waermen"]):$("#einstkuehl").hidden=true;
  const p=$("#einstfehler"),h=$("#einsthinweis"),ja=$("#einstja"),um=$("#einstanpassen");um.textContent=anpassen?"Verwerfen":"Anpassen";um.disabled=laeuft||!anpassen&&!da();ja.textContent=anpassen?"Fertig":"Übernehmen";
  p.hidden=!falsch;p.textContent=falsch;
  if(anpassen){if(bau!=="anpassen"){bau="anpassen";form.innerHTML=anpassform()}ja.disabled=false;h.className="";h.textContent="Häkchen weg: Das Feld wird ausgeblendet. Namen leer lassen, dann gilt der ursprüngliche.";return}
  /* Neu gebaut wird nur, wenn andere Felder da sind. Sonst verlöre man die Eingabe. */
  const neu=JSON.stringify([offen,...l.map(f=>[name(f),titel(f),f.text?0:tippen(f)?grenzen(f):auswahl(f).map(x=>x[0])])]);
  if(neu!==bau){bau=neu;const w=g.filter(x=>x[3]),n=w.reduce((n,x)=>n+x[1].length,0);
    form.innerHTML=g.map((x,nr)=>x[3]?"":block(x,nr)).join("")+(n?`<details${mehr||n===l.length?" open":""}><summary>Weitere Einstellungen (${n})</summary>${w.map(block).join("")}<p>Namen und Grenzen kommen vom Treiber. Waid kennt ihre Wirkung nicht.</p></details>`:l.length?"":"<p>Für dieses Gerät gibt es hier nichts einzustellen.</p>")}
  for(const f of l){const e=feld(name(f)),j=ist(f);if(e.dataset.ist!==j){if(e.dataset.ist===undefined||e.value===e.dataset.ist)e.value=j;e.dataset.ist=j}
    e.disabled=!!sp||laeuft||!!f.zu&&f.zu();e.classList.toggle("anders",e.value!==j)}
  for(const e of form.querySelectorAll("[data-erk]"))setze(e,sicher(g[e.dataset.erk][2](n=>feld(n)&&feld(n).value)));
  const n=anders().length;
  h.textContent=laeuft?"Wird übernommen …":sp||(n?n===1?"1 Änderung, noch nicht übernommen.":n+" Änderungen, noch nicht übernommen.":gut||PR.fehler[0]||(g.some(x=>x[3])&&!mehr&&g.some(x=>!x[3])?"Weiter unten stehen Einstellungen, die der Treiber zusätzlich anbietet.":"Eine INDIGO-Konfiguration kann diese Werte beim Laden wieder ändern."));h.className=(sp||!n&&!gut&&PR.fehler[0])&&!laeuft?"warn":"";
  ja.disabled=!!sp||laeuft||!n}
async function uebernimm(){
  if(anpassen)return merkeFelder();
  if(laeuft||sperre())return;falsch=gut="";
  const l=anders(),neu={},wo={},plan={};
  for(const f of l){const v=feld(name(f)).value;if(!nurPlan(f))wo[f.p]=f;
    if(f.text||f.schalter)(neu[f.p]||(neu[f.p]={}))[f.i]=f.text?v:v==="ON";
    else if(nurPlan(f)&&v.trim()===""&&!feld(name(f)).validity.badInput)plan[f.plan]=null;
    else if(tippen(f)||f.i){const z=Number(v),[a,b]=f.stufen?[]:grenzen(f);
      if(v.trim()===""||isNaN(z)||z<a||z>b||ganz(f)&&z%1){falsch=`${titel(f)}: Bitte eine ${ganz(f)?"ganze ":""}Zahl${isNaN(a)?"":` von ${String(a).replace(".",",")} bis ${b}`} eingeben.`;return zeige()}
      if(nurPlan(f))plan[f.plan]=z;
      else{(neu[f.p]||(neu[f.p]={}))[f.i]=z/(f.mal||1);if(f.plan)plan[f.plan]=z}}
    else neu[f.p]=v}
  if(falsch=(geraet().pruefe||(()=>""))(neu))return zeige();
  laeuft=true;zeige();
  try{ // zuerst die Modi, sie können Gain und Offset verstellen
    for(const p of Object.keys(neu).sort((a,b)=>(typeof neu[a]==="string"?0:1)-(typeof neu[b]==="string"?0:1)))await(typeof neu[p]==="string"?schalte(wo[p].g,p,neu[p]):schreibe(wo[p].text?"Text":wo[p].schalter?"Switch":"Number",wo[p].g,p,neu[p]));
    if(Object.keys(plan).length)await uebernimmWerte(plan);
    gut=plan.temp!=null?"Übernommen. Gekühlt wird erst mit „Kühlen“.":"Übernommen."}
  catch(e){falsch=e.message}
  laeuft=false;zeige();plane()}
form.addEventListener("submit",e=>{e.preventDefault();uebernimm()});
form.addEventListener("input",()=>{falsch=gut="";zeige()});
$("#einstzu").onclick=()=>fenster.close();$("#einstja").onclick=uebernimm;$("#einstanpassen").onclick=()=>{anpassen=!anpassen;bau=falsch=gut="";zeige()};
form.addEventListener("toggle",e=>{if(e.target.localName==="details")mehr=e.target.open},true);
return{zeige,offen:()=>art,hat:id=>EIGEN[id]?EIGEN[id].da():id.startsWith("x:")||!!GERAET[id]&&!!gewaehlt(GERAET[id].g,GERAET[id].p),
  oeffne(id){if(EIGEN[id])return EIGEN[id].auf();art=id;anpassen=mehr=false;bau=falsch=gut="";form.innerHTML="";if(!fenster.open)fenster.showModal();zeige()}}
})();
