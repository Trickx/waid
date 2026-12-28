// SPDX-License-Identifier: GPL-3.0-only
/* Einzelnes Testbild auf der Seite Aufnahme. INDIGO speichert es nicht (PREVIEW_1), Gain, Offset, Filter und Bildart bleiben, wie sie sind.
   Die Belichtung wird dafür umgestellt und danach zurückgestellt, auch wenn diese Seite zugeht, siehe autofokus.py. */
const TEST=(()=>{
const ZEITEN=[1,2,5,10,30,60],feld=$("#testbild"),wahl=$("#testzeit"),knopf=$("#testknopf");
let tut=false,halt=false;
const laeuft=()=>tut||busy(KAM)==="PREVIEW_1";
/* 0 heißt wie geplant */
const zeit=()=>{const t=S.testzeit;return t===0&&P().zeit>0?P().zeit:ZEITEN.includes(t)?t:10};
function grund(){return!offen?"Keine Verbindung zu INDIGO":!gewaehlt(KAM,"FILTER_CCD_LIST")||!eig(KAM,"CCD_IMAGE")?"Keine Kamera":nimmtAuf()?"Es läuft eine Aufnahme":busy(KAM)||solver()&&busy(solver())||paMisst()||PA.schleife?"INDIGO arbeitet gerade":KAL.haengt()?"Die Kalibrierbilder sind noch nicht abgeschlossen":fokusFaehrt()?"Der Fokussierer fährt gerade":""}
/* INDIGO rechnet das Vorschaubild nur, wenn es vor der Belichtung verlangt wird. Zurück stellt es schalteVorschau() in aufnahme.js. */
async function vorschau(){
  const x=eig(KAM,"CCD_PREVIEW"),ist=x&&gewaehltVorschau(x),HIST="ENABLED_WITH_HISTOGRAM";if(!x||ist===HIST)return;
  if(A.vorher===null)A.vorher=ist;A.geschaltet=Date.now();await schalte(KAM,"CCD_PREVIEW",HIST)}
async function nimm(){
  const g=grund();if(g)throw Error(g+".");
  const b=eig(KAM,"AGENT_IMAGER_BATCH").items,alt={COUNT:b.COUNT,EXPOSURE:b.EXPOSURE},t=zeit(),um=Math.abs(alt.EXPOSURE-t)>1e-6,weiter=()=>{if(halt)throw 0};
  tut=true;halt=false;plane();
  try{
    if(um&&!PROBE)await kuendigeFokusAn(alt,t);
    try{
      weiter();await vorschau();if(um)await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",{COUNT:1,EXPOSURE:t});weiter();
      const vor=(eig(KAM,"CCD_IMAGE")||{}).nr;await starte(KAM,"PREVIEW_1");
      if(halt)await stopp(); // schon beim Starten abgebrochen
      for(const t0=Date.now();busy(KAM);){if(Date.now()-t0>(t+60)*1e3)throw Error("Das Testbild kommt nicht an.");await new Promise(r=>setTimeout(r,100))}
      weiter();const x=eig(KAM,"CCD_IMAGE");if(!x||x.state!=="Ok"||x.nr===vor)throw Error("INDIGO hat kein Testbild geliefert. "+(log[0]?log[0].t:""))
    }finally{if(um)await zahlSetzen(KAM,"AGENT_IMAGER_BATCH",alt)}
  }catch(e){if(!halt)throw e}finally{tut=false;plane()}}
async function stopp(){halt=true;plane();if(busy(KAM)==="PREVIEW_1")await schalte(KAM,"AGENT_ABORT_PROCESS","ABORT")}
function zeige(){
  feld.hidden=schritt!==6||!offen||nimmtAuf();if(feld.hidden)return;
  const an=laeuft(),g=grund(),r=Math.ceil(zahl(KAM,"AGENT_IMAGER_STATS","EXPOSURE")||0),p=P().zeit;
  const h=ZEITEN.map(t=>`<option value="${t}">${t} s</option>`).join("")+(p>0?`<option value="0">wie Plan</option>`:"");
  setze(wahl,h);if(document.activeElement!==wahl)wahl.value=S.testzeit===0&&p>0?"0":String(zeit());wahl.disabled=an;
  knopf.textContent=!an?"Testbild":r>0&&busy(KAM)?`Stopp ${r} s`:"Stopp";knopf.className=an?"stopp":"";knopf.disabled=an?halt&&tut:!!g;knopf.title=an?"":g||"Ein Bild aufnehmen und zeigen, ohne es zu speichern"}
wahl.onchange=()=>{speichere({testzeit:Number(wahl.value)});wahl.blur()};
knopf.onclick=()=>tu(laeuft()?stopp:nimm);
return{zeige,laeuft}})();
