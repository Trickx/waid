// SPDX-License-Identifier: GPL-3.0-only
/* Manuell fokussieren: Fenster über der Session, für die Hauptkamera mit Motor und die Guiding-Kamera von Hand, ohne oder mit Bahtinov-Maske.
   Bis zum Stopp folgt Bild auf Bild. Ausgewertet wird im Waid-Dienst, siehe handfokus.py (Sterngröße) und bahtinov.py (Maske).
   Auf welcher Seite der Fokus liegt, verraten die Linien allein nicht. Bei der Hauptkamera misst Waid es beim ersten Korrigieren. Das Spiel (Backlash) des Fokussierers misst es nur auf Knopfdruck. */
const MASKE=(()=>{
const fenster=$("#maskfenster"),hinweis=$("#maskhinweis");
const ZEITEN=[.2,.5,1,2,3,5,10,20]; // länger nicht: Der Dienst stellt die Belichtung 30 s nach der Ankündigung zurück
let falsch="",tut="",erg=null,ohne=null,halt=false,gemalt=null,vorher=NaN,reihe=[],serie=false,alt=null,fahrten=0,phase=null,best=NaN,faehrt=false,dort="",sterne=[],sternzeitpunkt=0;
const merke=v=>{reihe=[...reihe,v].slice(-60);best=isNaN(best)?v:Math.min(best,v)},leere=()=>{reihe=[];best=NaN};
/* Was gewählt ist: Kamera, Maske und je Fall die Belichtung */
const wahl=()=>S.maske||{},hf=()=>S.handfokus||{},guide=()=>hf().kamera==="guide",mit=()=>hf().mit===true;
const fach=()=>(guide()?"guide":"haupt")+(mit()?"mit":""),zeit=()=>hf()[fach()]||(guide()?1:mit()?Math.min(20,wahl().zeit||10):2);
const agent=()=>guide()?GUI:KAM,belichtung=()=>guide()?["AGENT_GUIDER_SETTINGS","EXPOSURE"]:["AGENT_IMAGER_BATCH","EXPOSURE"];
const schritte=n=>Math.abs(n)+(Math.abs(n)===1?" Schritt":" Schritte"),seite=n=>n>0?"Raus":"Rein";
/* Kritische Fokuszone ±2,44·λ·N² als Versatz der Linien. Ohne Brennweite und Öffnung in INDIGO gilt 1 Pixel. */
function grenze(){
  const g=agent(),f=10*zahl(g,"CCD_LENS","FOCAL_LENGTH"),d=10*zahl(g,"CCD_LENS","APERTURE"),p=guide()?zahl(GUI,"CCD_INFO","PIXEL_SIZE"):pixel()*f/206.265;
  return f>0&&d>0&&p>0?Math.min(3,Math.max(.3,.564*f/d/p)):1}
/* Linien haben keinen Anfang: Bei 180° springt der Winkel und mit ihm das Vorzeichen. Mehr als 8° anders heißt, Kamera oder Maske sitzen anders. */
function lage(w){const d=Math.abs(w-wahl().winkel);return d<=8?1:d>=172?-1:0}
const gelernt=()=>!!wahl().je;
/* Schritte bis zum Fokus, plus ist nach außen. NaN, wenn die Richtung nicht bekannt ist. */
const weg=()=>erg&&gelernt()&&lage(erg.winkel)?Math.round(-erg.versatz*lage(erg.winkel)/wahl().je):NaN;
/* Spiel, das der Treiber bei jeder Fahrt selbst ausgleicht. Der Wert im Imager Agent gilt sonst nur für den Autofokus. */
const treiberspiel=()=>zahl(KAM,"FOCUSER_BACKLASH","BACKLASH")||0;
/* Was dazukommt, wenn die nächste Fahrt die Richtung wechselt. */
const zugabe=n=>n&&gewaehlt(KAM,"FOCUSER_DIRECTION")!==(n>0?"MOVE_OUTWARD":"MOVE_INWARD")?Math.max(0,(wahl().spiel||0)-treiberspiel()):0;
const passt=()=>!!erg&&Math.round(10*Math.abs(erg.versatz))<=Math.round(10*grenze()); // so gerundet, wie es angezeigt wird
function grund(){
  if(!offen)return"Keine Verbindung zu INDIGO";
  if(guide())return!gewaehlt(GUI,"FILTER_CCD_LIST")||!eig(GUI,"CCD_IMAGE")?"Keine Guiding-Kamera":nimmtAuf()?"Es läuft eine Aufnahme":busy(GUI)?"Das Guiding läuft. Bitte erst beenden":"";
  return!gewaehlt(KAM,"FILTER_CCD_LIST")||!eig(KAM,"CCD_IMAGE")?"Keine Kamera":nimmtAuf()?"Es läuft eine Aufnahme":busy(KAM)||solver()&&busy(solver())||TEST.laeuft()?"INDIGO arbeitet gerade":KAL.haengt()?"Die Kalibrierbilder sind noch nicht abgeschlossen":!lights()?"Die Bildart in INDIGO steht nicht auf Light":""}
const pause=ms=>new Promise(r=>setTimeout(r,ms)),weiter=()=>{if(halt)throw Error("Angehalten.")};
/* Der Dienst stellt die Belichtung auch dann zurück, wenn dieses Fenster zugeht. Er muss vor jedem Bild davon hören. */
async function stelleEin(t){
  const g=agent(),[p,i]=belichtung();
  if(!alt){const b=eig(g,p).items;alt=guide()?{EXPOSURE:b.EXPOSURE}:{COUNT:b.COUNT,EXPOSURE:b.EXPOSURE}}
  if(!PROBE){if(guide()){const r=await fetch("/guidebelichtung",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ALT:alt.EXPOSURE,FOKUS:t})});if(!r.ok)throw Error("Waid hat die Belichtung nicht angenommen.")}else await kuendigeFokusAn(alt,t)}
  if(Math.abs(zahl(g,p,i)-t)>1e-6||!guide()&&zahl(g,p,"COUNT")!==1)await zahlSetzen(g,p,guide()?{EXPOSURE:t}:{COUNT:1,EXPOSURE:t})}
async function stelleZurueck(){const a=alt;alt=null;if(a&&!stehtSchon(eig(agent(),belichtung()[0]),a))await zahlSetzen(agent(),belichtung()[0],a)}
/* Ein Bild aufnehmen und messen. Bewegt sich der Fokussierer dabei, zählt es nicht. */
async function bild(){
  const g=agent(),t=zeit(),m=mit(),nr=fahrten;
  for(const t0=Date.now();!guide()&&fokusFaehrt()&&Date.now()-t0<12e4;){weiter();await pause(100)}
  await stelleEin(t);weiter();
  const vor=(eig(g,"CCD_IMAGE")||{}).nr;phase={ab:Date.now(),t};zeigeBalken();await starte(g,"PREVIEW_1");if(halt&&busy(g)==="PREVIEW_1")await schalte(g,"AGENT_ABORT_PROCESS","ABORT");
  for(const t0=Date.now();busy(g);){if(Date.now()-t0>(t+60)*1e3)throw Error("Das Bild kommt nicht an.");await pause(50)}
  weiter();const x=eig(g,"CCD_IMAGE"),pfad=x&&x.state==="Ok"&&x.nr!==vor&&String(x.items.IMAGE||"").match(/\/blob\/.*$/);
  if(!pfad)throw Error(/Acquisition failed/i.test((log[0]||{}).t)?`Die ${guide()?"Guiding-Kamera":"Kamera"} antwortet INDIGO nicht. Den USB-Stecker 10 s abziehen, wieder einstecken und die Kamera unter „Geräte“ prüfen.`:"INDIGO hat kein Bild geliefert. "+(log[0]?log[0].t:""));
  if(serie&&nr!==fahrten)return null;
  phase={};zeigeBalken();
  if(PROBE){await pause(700);try{const e=m?ws.maske(guide()):ws.stern(guide());ohne=null;return e}catch(x){ohne=x.bild?x:null;throw x}}
  const r=await fetch(m?"/bahtinov?bild="+encodeURIComponent(pfad[0]):"/sterne?bild="+encodeURIComponent(pfad[0])+(erg&&erg.hfd?`&x=${erg.x}&y=${erg.y}`:"")),d=await r.json();
  if(!r.ok){ohne=d.bild?d:null;throw Object.assign(Error(d.fehler||"Das Bild ließ sich nicht auswerten."),{messung:true})}ohne=null;return d}
async function fahre(n){
  const g=fokusGrund();if(g)throw Error(g+".");if(fokusFaehrt())throw Error("Der Fokussierer fährt gerade.");
  await fokusFahre(n>0?"MOVE_OUTWARD":"MOVE_INWARD",Math.abs(n));await pause(PROBE?100:500);
  for(const t0=Date.now();fokusFaehrt();){if(Date.now()-t0>12e4)throw Error("Der Fokussierer kommt nicht an.");await pause(100)}
  weiter();if((eig(KAM,"FOCUSER_STEPS")||{}).state==="Alert")throw Error("Der Fokussierer hat die Fahrt nicht ausgeführt.")}
async function mache(f){
  if(serie){await stopp();while(tut)await pause(50)}
  const g=grund();if(g)throw Error(g+".");
  halt=false;phase=null;vorher=zahl(KAM,"FOCUSER_POSITION","POSITION");falsch="";tut="Belichtet und misst …";plane();
  const uhr=setInterval(zeigeBalken,100);try{await f()}finally{clearInterval(uhr);phase=null;zeigeBalken();try{await stelleZurueck()}finally{tut="";plane()}}}
/* Bild auf Bild bis zum Stopp. Findet sich in einem Bild nichts, geht es weiter: Man dreht ja gerade. */
const laufe=()=>mache(async()=>{
  serie=true;leere();erg=ohne=null;
  try{while(!halt){
    try{const e=await bild();if(!e)continue;erg=e;falsch="";merke(mit()?Math.abs(e.versatz):e.hfd)}
    catch(x){if(halt)return;if(!x.messung)throw x;erg=null;falsch=x.message}
    plane()}}finally{serie=false}});
/* Messwerte {ort, rein, v} nach v = je·(ort + spiel·rein) + c ausgleichen: Steigung, Spiel und dessen Unsicherheit, beides in Schritten. */
function gleicheAus(m){
  const g=[0,1].map(r=>{const t=m.filter(p=>p.rein===r),n=t.length;return{t,n,o:t.reduce((a,p)=>a+p.ort,0)/n,v:t.reduce((a,p)=>a+p.v,0)/n}});
  let xx=0,xy=0;for(const{t,o,v}of g)for(const p of t){xx+=(p.ort-o)**2;xy+=(p.ort-o)*(p.v-v)}
  const je=xy/xx,spiel=((g[1].v-je*g[1].o)-(g[0].v-je*g[0].o))/je;let rest=0;for(const{t,o,v}of g)for(const p of t)rest+=(p.v-v-je*(p.ort-o))**2;
  const streu=Math.sqrt(rest/(m.length-3));
  return{je,spiel,streu,fehler:Math.max(1,streu/Math.abs(je)*Math.sqrt(1/g[0].n+1/g[1].n+(g[1].o-g[0].o)**2/xx))}}
/* Richtung und Backlash messen: fahren um den jetzigen Ort, Bilder machen, zurückfahren, merken. An INDIGO wird dabei nichts verstellt.
   Reicht die Schrittweite nicht, liefert ein Durchgang null und läuft mit der doppelten noch einmal. */
const messfahrt=(name,durchgang)=>async()=>{
  let n=Math.round(zahl(KAM,"AGENT_IMAGER_FOCUS","U_CURVE_STEP"))||50,ort=0,neu=null,w0=NaN;const sag=t=>{tut=name+": "+t;plane()},max=8*n;
  const nach=async z=>{const d=z-ort;if(!d)return;await fahre(d);ort=z};
  const foto=async(z,text)=>{
    sag(text);await nach(z);weiter();const b=await bild();if(isNaN(w0))w0=b.winkel;const d=Math.abs(b.winkel-w0);if(d>8&&d<172)throw Error("Die Linien haben sich zwischen den Bildern gedreht. Bitte noch einmal.");
    erg=b;return b.versatz*(d>90?-1:1)};
  erg=null;
  try{
    while(!neu){
      neu=await durchgang(n,nach,foto,sag);if(neu)neu={...neu,winkel:w0,weg:n,um:Date.now()};
      else if(2*n>max)throw Error(`Auch mit ${schritte(n)} ist keine klare Änderung zu messen. Bewegt sich der Fokussierer? Sonst länger belichten.`);
      else n*=2}
  }catch(x){if(halt)throw x;falsch=x.message} // nach „Stopp“ fährt nichts mehr, auch nicht zurück
  sag("fährt zurück …");await nach(0);
  if(!neu){erg=null;throw Error(falsch)}
  await speichere({maske:{...wahl(),...neu}});weiter();sag("letzte Messung …");erg=await bild()};
/* Richtung: drei Bilder, alle in derselben Fahrtrichtung. Sind die zwei Abstände ungleich, steckt noch Spiel oder zu viel Unruhe darin. */
const lerne=messfahrt("Richtung",async(n,nach,foto,sag)=>{
  sag("fährt zum Anfang …");await nach(-2*n);const v=[];
  for(const k of[-1,0,1])v.push(await foto(k*n,`Bild ${k+2} von 3 …`));
  const a=v[1]-v[0],b=v[2]-v[1];return Math.min(Math.abs(a),Math.abs(b))<1||a*b<0||Math.min(a/b,b/a)<.6?null:{je:(a+b)/(2*n)}});
/* Backlash: zweimal hin und her, je Fahrt ein Bild. Hin und zurück am selben Ort unterscheiden sich nur um das Spiel.
   Was der Treiber schon ausgleicht, kommt am Ende dazu. */
const RUNDE=[[0,0],[1,0],[0,1],[-1,1]];
const messeSpiel=messfahrt("Backlash",async(n,nach,foto,sag)=>{
  const b0=treiberspiel(),m=[];sag("fährt das Spiel heraus …");await nach(-n);
  for(let i=0;i<8;i++){
    const[k,rein]=RUNDE[i%4],v=await foto(k*n,`Bild ${i+1} von 8 …`);m.push({ort:k*n,rein,v});
    if(i===1&&Math.abs(m[1].v-m[0].v)<1)return null; // zu kleiner Schritt
    if(i===3&&gleicheAus(m).spiel>.8*n)return null} // das Spiel verschluckt die Fahrt
  const e=gleicheAus(m);if(e.spiel>.8*n)return null;
  if(e.streu>.4*Math.abs(e.je)*n)throw Error("Die Messwerte streuen zu stark. Bitte länger belichten oder ruhigere Luft abwarten.");
  return{je:e.je,spiel:Math.max(0,Math.round(b0+(Math.abs(e.spiel)>2*e.fehler?e.spiel:0))),fehler:Math.ceil(e.fehler)}});
/* Ohne bekannte Richtung misst Korrigieren sie zuerst. */
const unbekannt=()=>!gelernt()||!!erg&&!lage(erg.winkel);
const fern=n=>Math.abs(n)>5*Math.abs(wahl().weg||0);
const korrigiere=()=>mache(async()=>{
  if(unbekannt())await lerne();
  const w=weg(),n=w+Math.sign(w)*zugabe(w),vor=Math.abs(erg.versatz);if(!w||passt()||fern(w))return;
  tut=`Fährt ${schritte(n)} ${seite(n)} und misst neu …`;plane();
  await fahre(n);erg=null;weiter();erg=await bild();merke(Math.abs(erg.versatz));
  if(Math.abs(erg.versatz)>Math.max(vor,grenze())){await speichere({maske:{...wahl(),je:0}});throw Error("Der Fehler ist größer geworden, die Maske sitzt wohl andersherum als zuvor. Beim nächsten Korrigieren misst Waid die Richtung neu.")}});
/* Zu einem hellen Stern fahren. INDIGO bricht dabei laufende Aufnahmen ab, deshalb hält die Bildfolge vorher an. */
const sternGrund=()=>{const g=fahrGrund();return!offen?"Keine Verbindung zu INDIGO":serie||g==="Geparkt"?"":g};
async function fahreStern(s){
  if(serie){await stopp();while(tut)await pause(50)}
  if(tut)return;const g=sternGrund();if(g)throw Error(g+".");
  halt=false;faehrt=true;falsch=dort="";erg=ohne=null;leere();tut=`Fährt zu ${s.n} …`;plane();
  try{await fahreNach(()=>s);if(halt)throw Error("Angehalten.");dort=s.n}catch(x){falsch=halt?"Die Fahrt wurde angehalten.":x.message}finally{faehrt=false;tut="";plane()}}
function frageStern(){
  const s=sterne.find(x=>x.n===$("#maskstern").value);if(!s)return;
  frage(s.n+" anfahren?",`${MONT.geparkt()?"Die Montierung wird entparkt und fährt":"Die Montierung fährt"} nach ${himmelsrichtung(s)}, ${komma(s.h,0)}° hoch.${sonnenhoehe(Date.now())>-1?" Die Sonne steht am Himmel: Bitte den Deckel drauf lassen.":""}\nSind Weg und Kabel frei? Anhalten geht mit „Stopp“.`,"Montierung bewegen",()=>fahreStern(s))}
const trageEin=()=>mache(async()=>{tut="Trägt den Backlash in INDIGO ein …";plane();await zahlSetzen(KAM,"AGENT_IMAGER_FOCUS",{BACKLASH:wahl().spiel})});
async function stopp(){halt=true;plane();if(faehrt)return MONT.stopp();if(!guide()&&!serie&&fokusFaehrt())await schalte(KAM,"FOCUSER_ABORT_MOTION","ABORT_MOTION");else if(busy(agent())==="PREVIEW_1")await schalte(agent(),"AGENT_ABORT_PROCESS","ABORT")}
/* Kamera und Maske wechseln: läuft gerade etwas, wird es vorher angehalten. */
async function waehle(neu){if(tut){await stopp();while(tut)await pause(50)}erg=ohne=null;leere();falsch="";await speichere({handfokus:{...hf(),...neu}});plane()}

/* Balken unten im Bild: füllt sich während der Belichtung und pulsiert, solange geladen und ausgewertet wird. Das vorige Bild bleibt stehen. */
const zeigeBalken=()=>balken($("#maskbalken"),phase?phase.t?Math.min(1,(Date.now()-phase.ab)/1e3/phase.t):1:null);
function male(){
  const c=$("#maskbild"),e=erg||ohne; // ohne Messwert wenigstens das ganze Bild
  if(!e&&tut&&gemalt)return;c.parentNode.classList.toggle("leer",!e);if(e===gemalt)return;gemalt=e;
  if(!e)return setze($("#masklinien"),"");
  const roh=atob(e.bild),z=c.getContext("2d"),d=z.createImageData(c.width=c.height=e.n,e.n);
  for(let i=0;i<roh.length;i++){d.data[4*i]=d.data[4*i+1]=d.data[4*i+2]=roh.charCodeAt(i);d.data[4*i+3]=255}z.putImageData(d,0,0);
  const s=$("#masklinien"),r=e.n/2,[px,py]=e.schnitt||[];s.setAttribute("viewBox",`0 0 ${e.n} ${e.n}`);
  if(!e.linien)return setze(s,"");
  // Je Seite ein Stück außen, damit die echten Linien in der Mitte zu sehen bleiben.
  setze(s,e.linien.map(([x,y,t],i)=>{const u=Math.cos(t),v=Math.sin(t),k=(px-x)*u+(py-y)*v,p=q=>`${(x+(k+q)*u+.5).toFixed(2)} ${(y+(k+q)*v+.5).toFixed(2)}`;return`<path class="${i?"":"mitte"}" d="M${p(-r*.92)}L${p(-r*.55)}M${p(r*.55)}L${p(r*.92)}"/>`}).join(""))}
/* Verlauf der letzten Messwerte, grün der beste */
function kurve(){
  const el=$("#maskkurve"),b=el.clientWidth,h=el.clientHeight;if(!b||!h)return;
  if(reihe.length<2)return setze(el,"");
  const o=Math.max(...reihe),u=mit()?0:Math.min(...reihe),y=v=>6+(h-14)*(1-(v-u)/(o-u||1)),x=i=>5+(b-10)*i/Math.max(12,reihe.length-1),m=best,l=reihe.length-1;
  el.setAttribute("viewBox",`0 0 ${b} ${h}`);setze(el,(m>=u?`<line x1="0" x2="${b}" y1="${y(m).toFixed(1)}" y2="${y(m).toFixed(1)}"/>`:"")+`<path d="M${reihe.map((v,i)=>x(i).toFixed(1)+" "+y(v).toFixed(1)).join("L")}"/><circle cx="${x(l).toFixed(1)}" cy="${y(reihe[l]).toFixed(1)}" r="4"/>`)}
/* Vergleicht mit dem Mittel der drei Bilder davor. Kleine Unterschiede macht schon die Luft. */
function richtung(){
  const v=reihe.slice(-4,-1),j=reihe.at(-1);if(!erg||!v.length)return["–",""];
  const m=v.reduce((a,b)=>a+b,0)/v.length,d=j-m,ab=mit()?Math.max(.3,.1*m):.05*m;return d<-ab?["Besser","gut"]:d>ab?["Schlechter","schlecht"]:["Gleich",""]}
function zeige(){
  if(!fenster.open)return;
  const g=grund(),mm=mit(),gu=guide(),n=mm&&!gu?weg():NaN,mehr=zugabe(n),gut=mm&&passt(),dreht=mm&&!gu&&erg&&gelernt()&&!lage(erg.winkel),weit=fern(n),kein=fokusGrund(),eigen=mm&&!gu;
  for(const b of document.querySelectorAll("#maskwahl button"))b.setAttribute("aria-pressed",b.dataset.kamera?b.dataset.kamera===(gu?"guide":"haupt"):b.dataset.mit==="1"===mm);
  $("#maskfehler").hidden=!falsch;hinweis.hidden=!!falsch;fest($("#maskfehler")).text=falsch;male();kurve();
  const jetzt=reihe.at(-1),drei=reihe.slice(-3),mittel=drei.length===3?drei.reduce((a,b)=>a+b,0)/3:NaN,px=v=>isNaN(v)?"–":komma(v,mm?1:2)+" px",[wohin,farbe]=richtung();
  setze($("#maskwerte"),mm?zeile(erg?px(Math.abs(erg.versatz)):"–",erg?`${gut?"Im Fokus":"Daneben"}, gut bis ${px(grenze())}`:"Fehler der Maske",!erg?"":gut?"gut":"mittel")
      +zeile(wohin,"Vergleich zu vorher",farbe)+zeile(px(mittel),"Mittel aus 3 Bildern")+(eigen?zeile(!erg||isNaN(n)?"–":n===0?"Passt genau":schritte(Math.abs(n)+mehr)+" "+seite(n),!erg||!isNaN(n)?"Bis zum Fokus"+(mehr&&n?`, ${mehr} Backlash`:""):dreht?"Maske sitzt anders":"Richtung unbekannt"):"")
    :zeile(erg?px(erg.hfd):"–",erg?`Sterngröße (HFD) aus ${erg.sterne===1?"einem Stern":erg.sterne+" Sternen"}`:"Sterngröße (HFD)",!erg||isNaN(best)?"":jetzt<=best*1.07?"gut":jetzt<=best*1.3?"mittel":"schlecht")+zeile(wohin,"Vergleich zu vorher",farbe)+zeile(px(mittel),"Mittel aus 3 Bildern"));
  fest($("#maskbestwert")).text=px(best);$("#maskneu").disabled=isNaN(best);
  const z=$("#maskzeit"),zl=[...new Set([...ZEITEN,zeit()])].sort((a,b)=>a-b);setze(z,zl.map(t=>`<option value="${t}">${komma(t,t%1?1:0)} s</option>`).join(""));if(document.activeElement!==z)z.value=String(zeit());z.disabled=!!tut&&!serie;
  $("#maskeaf").hidden=gu;$("#maskhand").hidden=!gu;
  if(Date.now()-sternzeitpunkt>6e4||!sterne.length){sterne=fokussterne();sternzeitpunkt=Date.now()}
  const sw=$("#maskstern"),ge=sw.value;if(document.activeElement!==sw)setze(sw,sterne.map(s=>`<option value="${s.n}">${s.n}, ${komma(s.h,0)}° hoch</option>`).join("")||"<option value=''>Keiner steht günstig</option>");
  if(sterne.some(s=>s.n===ge)&&sw.value!==ge)sw.value=ge;sw.disabled=!sterne.length;const sg=sternGrund();$("#maskhin").disabled=!sterne.length||!!sg||!!tut&&!serie;$("#maskhin").title=sg;
  const st=$("#maskstufe");setze(st,FOKUSSCHRITTE.map((v,i)=>`<option value="${i}">${v}</option>`).join(""));if(document.activeElement!==st)st.value=String(fokusStufe());
  for(const b of document.querySelectorAll("#maskeaf [data-fahre]")){b.disabled=!!kein||fokusFaehrt()||fokusLaeuft||!!tut&&!serie;b.title=kein}
  $("#maskhalt").disabled=!fokusFaehrt();const pos=zahl(KAM,"FOCUSER_POSITION","POSITION");$("#maskpos").textContent=isNaN(pos)?"":"Position "+pos.toLocaleString("de-DE");
  for(const id of["#maskzeile","#maskbacklash","#maskkorr"])$(id).classList.toggle("stumm",!eigen);
  const frei=!g||serie;
  $("#maskzu").disabled=!!tut&&!serie;$("#maskbacklash").disabled=!frei||!!kein||!eigen;
  $("#maskkorr").disabled=!frei||!!kein||gut||!erg||n===0||weit||!eigen;
  const bi=zahl(KAM,"AGENT_IMAGER_FOCUS","BACKLASH"),sp=wahl().spiel;
  setze($("#maskspiel"),`Backlash <b>${sp===undefined?"–":schritte(sp)}</b>${sp===undefined?"":` ± ${wahl().fehler}`}, in INDIGO ${isNaN(bi)?"–":ganz(bi)}`);
  $("#maskeintrag").disabled=!!g||sp===undefined||isNaN(bi)||bi===sp||!eigen;
  const m=$("#maskmess");m.textContent=tut?"Stopp":"Start";m.className=tut?"stopp":"haupt";m.disabled=tut?halt&&!faehrt:!!g;const nah=dort?`${dort} ist angefahren. Fehlt der Stern im Bild, dieses Fenster schließen und ihn mit „Slew“ in die Mitte holen.`:"";
  fest(hinweis).text=tut&&!serie?tut:!tut&&g?g+".":!erg&&nah&&!serie?nah:mm?(!erg?"Maske"+(gu?"":" mit „oben“ nach oben")+" aufsetzen und einen hellen Stern in die Bildmitte holen.":erg.satt?"Die Linien sind ausgebrannt, der Wert ist ungenau. Bitte kürzer belichten.":gut?"Der Fokus stimmt. Jetzt die Maske abnehmen.":gu?"Langsam drehen und auf das nächste Bild warten. Wird es schlechter, andersherum drehen.":weit?"Weit daneben. Erst ohne Maske näher heran.":isNaN(n)?"Korrigieren misst zuerst die Richtung: Waid fährt dafür ein Stück und macht 3 Bilder.":"Korrigieren fährt die Schritte und misst neu. Am Ende die Maske abnehmen.")
    :erg&&erg.satt?"Die Sterne sind ausgebrannt, der Wert ist ungenau. Bitte kürzer belichten.":!erg?"Auf ein Sternfeld zeigen und starten. Je kleiner die Sterne, desto besser der Fokus.":wohin==="Schlechter"?`Der Stern wird größer. ${gu?"Andersherum drehen":"In die andere Richtung fahren"}.`:`${gu?"In kleinen Schritten drehen":"In kleinen Schritten fahren"}, bis der Wert wieder steigt. Dann zurück zum besten Wert.`}
fenster.addEventListener("click",e=>{const b=e.target.closest("button");if(!b||b.disabled)return;
  const d=b.dataset;if(d.kamera||d.mit)return void waehle(d.kamera?{kamera:d.kamera}:{mit:d.mit==="1"}).catch(x=>{falsch=x.message;plane()});
  if(d.fahre){fahrten++;return void fokusFahre(d.fahre).catch(x=>{falsch=x.message;plane()})}
  if(b.id==="maskhin")return frageStern();
  if(b.id==="maskneu"){best=NaN;return plane()}
  if(b.id==="maskhalt")return void schalte(KAM,"FOCUSER_ABORT_MOTION","ABORT_MOTION").catch(x=>{falsch=x.message;plane()});
  if(b.id==="maskzu"){if(serie)stopp().catch(()=>{});return fenster.close()}
  const f=b.id==="maskmess"?tut?stopp:laufe:{maskbacklash:()=>mache(messeSpiel),maskkorr:korrigiere,maskeintrag:trageEin}[b.id];
  if(f)f().catch(x=>{falsch=!halt?x.message:guide()?"":"Angehalten."+(isNaN(vorher)||vorher===zahl(KAM,"FOCUSER_POSITION","POSITION")?"":` Der Fokussierer steht jetzt woanders, vorher war er bei ${ganz(vorher)}.`);if(halt)erg=null;plane()})});
fenster.addEventListener("cancel",e=>{if(tut)e.preventDefault()});
fenster.addEventListener("submit",e=>e.preventDefault());
$("#maskzeit").addEventListener("change",e=>{speichere({handfokus:{...hf(),[fach()]:Number(e.target.value)}});e.target.blur()});
$("#maskstufe").addEventListener("change",e=>{merk("fokusstufe",e.target.value);e.target.blur();plane()});
function oeffne(kamera){falsch=dort="";sternzeitpunkt=0;erg=ohne=null;leere();if(!fenster.open)fenster.showModal();if(typeof kamera==="string"&&kamera!==(guide()?"guide":"haupt"))waehle({kamera}).catch(zeigeFehler);zeige()}
return{zeige,oeffne,laeuft:()=>!!tut}
})();
