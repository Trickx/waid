// SPDX-License-Identifier: GPL-3.0-only
/* Fokus mit der Bahtinov-Maske prüfen: Fenster über der Session. Ausgewertet wird im Waid-Dienst, siehe bahtinov.py.
   Auf welcher Seite der Fokus liegt, verraten die Linien allein nicht. Waid misst es einmal ein, zusammen mit dem Spiel (Backlash) des Fokussierers. */
const MASKE=(()=>{
const fenster=$("#maskfenster"),hinweis=$("#maskhinweis");
const ZEITEN=[1,2,5,10,20,30,60];
let falsch="",tut="",erg=null,halt=false,gemalt=null,vorher=NaN;
const wahl=()=>S.maske||{},zeit=()=>wahl().zeit||10;
const schritte=n=>Math.abs(n)+(Math.abs(n)===1?" Schritt":" Schritte"),seite=n=>n>0?"Raus":"Rein";
/* Kritische Fokuszone ±2,44·λ·N² als Versatz der Linien. Ohne Brennweite und Öffnung in INDIGO gilt 1 Pixel. */
function grenze(){
  const f=10*zahl(KAM,"CCD_LENS","FOCAL_LENGTH"),d=10*zahl(KAM,"CCD_LENS","APERTURE"),p=pixel()*f/206.265;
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
const passt=()=>!!erg&&Math.abs(erg.versatz)<=grenze();
function grund(){return tut?"Einen Moment …":!offen?"Keine Verbindung zu INDIGO":!gewaehlt(KAM,"FILTER_CCD_LIST")||!eig(KAM,"CCD_IMAGE")?"Keine Kamera":nimmtAuf()?"Es läuft eine Aufnahme":busy(KAM)||solver()&&busy(solver())?"INDIGO arbeitet gerade":KAL.haengt()?"Die Kalibrierbilder sind noch nicht abgeschlossen":!lights()?"Die Bildart in INDIGO steht nicht auf Light":""}
const pause=ms=>new Promise(r=>setTimeout(r,ms)),weiter=()=>{if(halt)throw Error("Angehalten.")};
async function bild(){
  const b=eig(KAM,"AGENT_IMAGER_BATCH").items,alt={COUNT:b.COUNT,EXPOSURE:b.EXPOSURE},t=zeit();
  if(!PROBE)await kuendigeFokusAn(alt,t); // stellt die Belichtung auch dann zurück, wenn dieses Fenster zugeht
  try{
    await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:1,EXPOSURE:t});weiter();
    const vor=(eig(KAM,"CCD_IMAGE")||{}).nr;await starte(KAM,"PREVIEW_1");
    for(const t0=Date.now();busy(KAM);){if(Date.now()-t0>(t+60)*1e3)throw Error("Das Bild kommt nicht an.");await pause(100)}
    weiter();const x=eig(KAM,"CCD_IMAGE"),pfad=x&&x.state==="Ok"&&x.nr!==vor&&String(x.items.IMAGE||"").match(/\/blob\/.*$/);
    if(!pfad)throw Error("INDIGO hat kein Bild geliefert. "+(log[0]?log[0].t:""));
    if(PROBE)return ws.maske();
    const r=await fetch("/bahtinov?bild="+encodeURIComponent(pfad[0])),d=await r.json();if(!r.ok)throw Error(d.fehler||"Das Bild ließ sich nicht auswerten.");return d
  }finally{await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",alt)}}
async function fahre(n){
  const g=fokusGrund();if(g)throw Error(g+".");if(fokusFaehrt())throw Error("Der Fokussierer fährt gerade.");
  await fokusFahre(n>0?"MOVE_OUTWARD":"MOVE_INWARD",Math.abs(n));await pause(PROBE?100:500);
  for(const t0=Date.now();fokusFaehrt();){if(Date.now()-t0>12e4)throw Error("Der Fokussierer kommt nicht an.");await pause(100)}
  weiter();if((eig(KAM,"FOCUSER_STEPS")||{}).state==="Alert")throw Error("Der Fokussierer hat die Fahrt nicht ausgeführt.")}
async function mache(f){
  const g=grund();if(g)throw Error(g+".");
  halt=false;vorher=zahl(KAM,"FOCUSER_POSITION","POSITION");falsch="";tut="Belichtet und misst …";plane();
  try{await f()}finally{tut="";plane()}}
const messe=()=>mache(async()=>{erg=null;erg=await bild()});
const korrigiere=()=>mache(async()=>{
  const w=weg(),n=w+Math.sign(w)*zugabe(w),vor=Math.abs(erg.versatz);tut=`Fährt ${schritte(n)} ${seite(n)} und misst neu …`;plane();
  await fahre(n);erg=null;weiter();erg=await bild();
  if(Math.abs(erg.versatz)>Math.max(vor,grenze()))throw Error("Der Fehler ist größer geworden. Die Maske sitzt wohl andersherum als beim Einmessen. Bitte prüfen, ob „oben“ oben ist, oder neu einmessen.")});
/* Messwerte {ort, rein, v} nach v = je·(ort + spiel·rein) + c ausgleichen: Steigung, Spiel und dessen Unsicherheit, beides in Schritten. */
function gleicheAus(m){
  const g=[0,1].map(r=>{const t=m.filter(p=>p.rein===r),n=t.length;return{t,n,o:t.reduce((a,p)=>a+p.ort,0)/n,v:t.reduce((a,p)=>a+p.v,0)/n}});
  let xx=0,xy=0;for(const{t,o,v}of g)for(const p of t){xx+=(p.ort-o)**2;xy+=(p.ort-o)*(p.v-v)}
  const je=xy/xx,spiel=((g[1].v-je*g[1].o)-(g[0].v-je*g[0].o))/je;let rest=0;for(const{t,o,v}of g)for(const p of t)rest+=(p.v-v-je*(p.ort-o))**2;
  const streu=Math.sqrt(rest/(m.length-3));
  return{je,spiel,streu,fehler:Math.max(1,streu/Math.abs(je)*Math.sqrt(1/g[0].n+1/g[1].n+(g[1].o-g[0].o)**2/xx))}}
/* Einmessen: zweimal hin und her um den jetzigen Ort, je Fahrt ein Bild. Hin und zurück am selben Ort unterscheiden sich nur um das Spiel.
   An INDIGO wird dabei nichts verstellt: Was der Treiber schon ausgleicht, kommt am Ende dazu. */
const RUNDE=[[0,0],[1,0],[0,1],[-1,1]];
const lerne=()=>mache(async()=>{
  let n=Math.round(zahl(KAM,"AGENT_IMAGER_FOCUS","U_CURVE_STEP"))||50,ort=0,neu=null,w0=NaN;const sag=t=>{tut="Einmessen: "+t;plane()},max=8*n;
  const nach=async z=>{const d=z-ort;if(!d)return;await fahre(d);ort=z},b0=treiberspiel();erg=null;
  try{
    while(!neu){
      sag("fährt das Spiel heraus …");await nach(-n);const m=[];let e=null;
      for(let i=0;i<8;i++){
        const[k,rein]=RUNDE[i%4];sag(`Bild ${i+1} von 8 …`);await nach(k*n);weiter();
        const b=await bild();if(isNaN(w0))w0=b.winkel;const d=Math.abs(b.winkel-w0);if(d>8&&d<172)throw Error("Die Linien haben sich zwischen den Bildern gedreht. Bitte noch einmal.");
        erg=b;m.push({ort:ort,rein,v:b.versatz*(d>90?-1:1)});
        if(i===1&&Math.abs(m[1].v-m[0].v)<1)break; // zu kleiner Schritt
        if(i===3){e=gleicheAus(m);if(e.spiel>.8*n)break} // das Spiel verschluckt die Fahrt
        if(i===7)e=gleicheAus(m)}
      if(m.length===8&&e.spiel<=.8*n){
        if(e.streu>.4*Math.abs(e.je)*n)throw Error("Die Messwerte streuen zu stark. Bitte länger belichten oder ruhigere Luft abwarten.");
        const klar=Math.abs(e.spiel)>2*e.fehler;neu={je:e.je,winkel:w0,weg:n,spiel:Math.max(0,Math.round(b0+(klar?e.spiel:0))),fehler:Math.ceil(e.fehler),um:Date.now()}}
      else if(2*n>max)throw Error(`Auch ${schritte(n)} ändern zu wenig. Bewegt sich der Fokussierer?`);
      else n*=2}
  }catch(x){if(halt)throw x;falsch=x.message} // nach „Stopp“ fährt nichts mehr, auch nicht zurück
  sag("fährt zurück …");await nach(0);
  if(!neu){erg=null;throw Error(falsch)}
  await speichere({maske:{...wahl(),...neu}});weiter();sag("letzte Messung …");erg=await bild()});
const trageEin=()=>mache(async()=>{tut="Trägt den Backlash in INDIGO ein …";plane();await zahlSetzen(KAM,"AGENT_IMAGER_FOCUS",{BACKLASH:wahl().spiel})});
async function stopp(){halt=true;if(fokusFaehrt())await schalte(KAM,"FOCUSER_ABORT_MOTION","ABORT_MOTION");else if(busy(KAM)==="PREVIEW_1")await schalte(KAM,"AGENT_ABORT_PROCESS","ABORT")}

function male(){
  const c=$("#maskbild"),e=erg;c.parentNode.classList.toggle("leer",!e);if(e===gemalt)return;gemalt=e;
  if(!e)return setze($("#masklinien"),"");
  const roh=atob(e.bild),z=c.getContext("2d"),d=z.createImageData(c.width=c.height=e.n,e.n);
  for(let i=0;i<roh.length;i++){d.data[4*i]=d.data[4*i+1]=d.data[4*i+2]=roh.charCodeAt(i);d.data[4*i+3]=255}z.putImageData(d,0,0);
  const s=$("#masklinien"),r=e.n/2,[px,py]=e.schnitt;s.setAttribute("viewBox",`0 0 ${e.n} ${e.n}`);
  // Je Seite ein Stück außen, damit die echten Linien in der Mitte zu sehen bleiben.
  setze(s,e.linien.map(([x,y,t],i)=>{const u=Math.cos(t),v=Math.sin(t),k=(px-x)*u+(py-y)*v,p=q=>`${(x+(k+q)*u+.5).toFixed(2)} ${(y+(k+q)*v+.5).toFixed(2)}`;return`<path class="${i?"":"mitte"}" d="M${p(-r*.92)}L${p(-r*.55)}M${p(r*.55)}L${p(r*.92)}"/>`}).join(""))}
function zeige(){
  if(!fenster.open)return;
  const g=grund(),n=weg(),mehr=zugabe(n),gut=passt(),dreht=erg&&gelernt()&&!lage(erg.winkel),fern=Math.abs(n)>5*Math.abs(wahl().weg||0),kein=fokusGrund();
  $("#maskfehler").hidden=!falsch;$("#maskfehler").textContent=falsch;male();
  setze($("#maskwerte"),zeile(!erg?"–":gut?"Im Fokus":"Daneben","Ergebnis",!erg?"":gut?"gut":"mittel")+zeile(erg?komma(Math.abs(erg.versatz))+" px":"–","Fehler, gut bis "+komma(grenze())+" px")
    +zeile(!erg||isNaN(n)?"–":n===0?"Passt genau":schritte(Math.abs(n)+mehr)+" "+seite(n),!erg||!isNaN(n)?"Bis zum Fokus"+(mehr&&n?`, davon ${mehr} Backlash`:""):dreht?"Kamera oder Maske sitzt anders":"Noch nicht eingemessen"));
  const z=$("#maskzeit");const erst=!z.options.length;if(erst)z.innerHTML=ZEITEN.map(t=>`<option value="${t}">${t} s</option>`).join("");if(erst||document.activeElement!==z)z.value=String(zeit());z.disabled=!!tut;
  $("#maskzu").textContent=erg?"Maske ist ab":"Schließen";$("#maskzu").disabled=!!tut;
  $("#masklern").textContent=gelernt()?"Neu einmessen":"Einmessen";$("#masklern").disabled=!!g||!!kein;
  $("#maskkorr").disabled=!!g||!!kein||gut||!n||fern;
  const bi=zahl(KAM,"AGENT_IMAGER_FOCUS","BACKLASH"),sp=wahl().spiel;
  setze($("#maskspiel"),`Backlash <b>${sp===undefined?"–":schritte(sp)}</b>${sp===undefined?"":` ± ${wahl().fehler}`}, in INDIGO ${isNaN(bi)?"–":ganz(bi)}`);
  $("#maskeintrag").disabled=!!g||sp===undefined||isNaN(bi)||bi===sp;
  const m=$("#maskmess");m.textContent=tut?"Stopp":"Messen";m.className=tut?"stopp":"haupt";m.disabled=tut?halt:!!g;
  hinweis.textContent=tut||(g?g+".":!erg?"Maske mit „oben“ nach oben aufsetzen und einen hellen Stern in die Bildmitte holen.":fern?"Weit daneben. Erst ohne Maske den Autofokus laufen lassen.":dreht?"Die Linien liegen anders als beim Einmessen. Bitte neu einmessen.":gut?"Der Fokus stimmt. Jetzt die Maske abnehmen.":isNaN(n)?"Für Rein oder Raus einmal einmessen: Waid fährt dafür ein Stück hin und her und macht 8 Bilder.":"Korrigieren fährt die Schritte und misst neu. Am Ende die Maske abnehmen.")}
fenster.addEventListener("click",e=>{const b=e.target.closest("button");if(!b||b.disabled)return;
  const f=b.id==="maskmess"?tut?stopp:messe:{masklern:lerne,maskkorr:korrigiere,maskeintrag:trageEin}[b.id];
  if(f)f().catch(x=>{falsch=!halt?x.message:"Angehalten."+(isNaN(vorher)||vorher===zahl(KAM,"FOCUSER_POSITION","POSITION")?"":` Der Fokussierer steht jetzt woanders, vorher war er bei ${ganz(vorher)}.`);if(halt)erg=null;plane()});else if(b.id==="maskzu")fenster.close()});
fenster.addEventListener("cancel",e=>{if(tut)e.preventDefault()});
fenster.addEventListener("submit",e=>e.preventDefault());
$("#maskzeit").addEventListener("change",e=>speichere({maske:{...wahl(),zeit:Number(e.target.value)}}));
function oeffne(){falsch="";erg=null;if(!fenster.open)fenster.showModal();zeige()}
return{zeige,oeffne,laeuft:()=>!!tut}
})();
