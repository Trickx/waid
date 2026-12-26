// SPDX-License-Identifier: GPL-3.0-only
/* Home, Parken und Entparken: Fenster über der Session. Gefahren wird von INDIGO, Waid gibt nur das Ziel vor. Baut auf gemeinsam.js auf. */
const MONT=(()=>{
const fenster=$("#montfenster"),hinweis=$("#monthinweis");
/* Stundenwinkel 6 h ist die Grundstellung mit dem Gegengewicht unten. Von dort dreht für „waagerecht“ nur die Deklinationsachse um 90°. */
const HOME={west:["Waagerecht nach Westen",6,0],ost:["Waagerecht nach Osten",-6,0],pol:["Himmelspol",6,90],indigo:["Wie in INDIGO eingestellt"]};
const TUN={HOME:["Home",()=>homeText()+", bleibt dort stehen"],PARK:["Parken","Fährt zur Parkposition von INDIGO und parkt"],HOMEPARK:["Home & Parken",()=>homeText()+", parkt dort"],UNPARK:["Entparken","Gibt die Montierung frei, sie bewegt sich nicht"]};
let falsch="",gut="",startet="",holt=false;
const art=()=>HOME[S.home]?S.home:"west",homeText=()=>HOME[art()][0];
const pos=(p)=>({HA:zahl(MON,p,"HA"),DEC:zahl(MON,p,"DEC")}),ist=p=>(eig(MON,p)||{}).state;
/* Welche Fahrt läuft: "PARK", "HOME" oder "". */
const faehrt=()=>{const b=busy(MON);return b==="PARK"||b==="HOME"?b:b?"":ist("MOUNT_PARK")==="Busy"?"PARK":ist("MOUNT_HOME")==="Busy"?"HOME":""};
const text=()=>({PARK:"Parkt …",HOME:"Fährt nach Home …"})[faehrt()]||"";
const geparkt=()=>wert(MON,"MOUNT_PARK","PARKED")===true;
/* Warum eine Aktion gerade nicht geht, sonst leer. */
function grund(was){
  if(startet||faehrt())return text()||"Einen Moment …";
  if(was==="UNPARK")return geparkt()?"":"Die Montierung ist nicht geparkt.";
  const g=fahrGrund();if(g)return g==="Geparkt"?"Die Montierung ist geparkt. Zum Fahren erst entparken.":g;
  return eig(MON,was==="HOME"?"MOUNT_HOME":"MOUNT_PARK")?"":"Kann diese Montierung nicht."}
async function setzeHome(){const[,HA,DEC]=HOME[art()];if(HA!==undefined)await zahlSetzen(MON,"MOUNT_HOME_POSITION",{HA,DEC})}
/* „Home & Parken“ leiht sich die Parkposition nur für diese Fahrt. Die eigentliche liegt solange auf dem Server und kommt danach zurück. */
async function parkZurueck(){const p=S.parkpos;await zahlSetzen(MON,"MOUNT_PARK_POSITION",{HA:p.HA,DEC:p.DEC});await speichere({parkpos:null})}
async function tue(was){
  const g=grund(was);if(g)throw Error(g);
  startet=was;gut=falsch="";plane();
  try{
    if(was==="HOME"){await setzeHome();await starte(MON,"HOME")}
    else if(was==="PARK"){if(S.parkpos)await parkZurueck();await starte(MON,"PARK")}
    else if(was==="HOMEPARK"){
      await setzeHome();const h=pos("MOUNT_HOME_POSITION"),p=S.parkpos||pos("MOUNT_PARK_POSITION");
      if([h.HA,h.DEC,p.HA,p.DEC].some(isNaN))throw Error("INDIGO meldet keine Home- oder Parkposition.");
      await speichere({parkpos:{HA:p.HA,DEC:p.DEC,zeit:Date.now()}});await zahlSetzen(MON,"MOUNT_PARK_POSITION",h);await starte(MON,"PARK")}
    else{await starte(MON,"UNPARK");gut="Die Montierung ist entparkt."}
  }finally{startet="";plane()}}
const stopp=()=>Promise.any([schalte(MON,"MOUNT_ABORT_MOTION","ABORT_MOTION"),schalte(MON,"AGENT_ABORT_PROCESS","ABORT")]).catch(()=>{throw Error("INDIGO hat den Stopp nicht bestätigt. Bitte die Montierung im Blick behalten.")});
const frei="Sind Weg und Kabel frei?";
/* Mit Rückfrage, für Knöpfe außerhalb dieses Fensters. */
function frageNach(was){if(was==="STOPP")return tu(stopp);frage(was==="PARK"?"Montierung parken?":"Zur Home-Position und parken?",`${(typeof TUN[was][1]==="string"?TUN[was][1]:TUN[was][1]())}. Die Nachführung geht aus. ${frei}`,"Losfahren",()=>tue(was))}
function knoepfe(){document.querySelectorAll("[data-mont]").forEach(b=>{const w=b.dataset.mont;b.disabled=w==="STOPP"?!faehrt():!!grund(w);b.classList.toggle("stopp",w==="STOPP")})}
let vorher="";
function zeige(){
  const f=faehrt();
  if(vorher&&!f){const ok=vorher==="PARK"?geparkt():ist("MOUNT_HOME")==="Ok";if(ok)gut=vorher==="PARK"?"Die Montierung ist geparkt.":"Die Montierung steht in der Home-Position.";else{gut="";falsch="Die Fahrt wurde abgebrochen oder ist fehlgeschlagen."}}
  if(f){gut=falsch=""}vorher=f;
  if(S.parkpos&&!f&&!startet&&!holt&&offen&&eig(MON,"MOUNT_PARK_POSITION")&&Date.now()-S.parkpos.zeit>15e3){holt=true;parkZurueck().catch(()=>{}).finally(()=>setTimeout(()=>{holt=false},5e3))}
  knoepfe();if(!fenster.open)return;
  $("#montfehler").hidden=!falsch;$("#montfehler").textContent=falsch;
  setze($("#monttun"),Object.entries(TUN).map(([w,[n,t]])=>`<button type="button" data-mt-tun="${w}"${grund(w)?" disabled":""}><b>${sicher(n)}</b><small>${sicher(typeof t==="string"?t:t())}</small></button>`).join(""));
  const a=$("#montart");if(!a.options.length)a.innerHTML=Object.entries(HOME).map(([k,[n]])=>`<option value="${k}">${n}</option>`).join("");
  if(document.activeElement!==a)a.value=art();a.disabled=!!f||!!startet;
  hinweis.textContent=f?text():startet?"Einen Moment …":gut||(geparkt()?grund("HOME"):grund("HOME")||"Vor dem Losfahren: "+frei+" Die Nachführung geht dabei aus.")}
fenster.addEventListener("click",e=>{const b=e.target.closest("button");if(!b||b.disabled)return;
  if(b.dataset.mtTun)tue(b.dataset.mtTun).catch(x=>{falsch=x.message;plane()});
  else if(b.dataset.mont==="STOPP")stopp().catch(x=>{falsch=x.message;plane()});else if(b.id==="montzu")fenster.close()});
fenster.addEventListener("submit",e=>e.preventDefault());
$("#montart").addEventListener("change",e=>{gut="";speichere({home:e.target.value})});
$("#fahren").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;if(b.id==="montauf")oeffne();else if(b.dataset.mont==="STOPP")tu(stopp)});
function oeffne(){falsch=gut="";if(!fenster.open)fenster.showModal();zeige()}
return{zeige,oeffne,faehrt,text,geparkt,frage:frageNach,ergebnis:()=>falsch||gut}
})();
