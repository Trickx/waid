// SPDX-License-Identifier: GPL-3.0-only
/* Parken und Entparken: Fenster über der Session. Jede Fahrt endet geparkt, also gegen Slew gesperrt.
   Gefahren wird von INDIGO, Waid gibt nur das Ziel vor. Baut auf gemeinsam.js auf. */
const MONT=(()=>{
const fenster=$("#montfenster"),hinweis=$("#monthinweis");
/* Stundenwinkel 6 h ist die Grundstellung mit dem Gegengewicht unten. Von dort dreht für „waagerecht“ nur die Deklinationsachse um 90°. */
const HOME={west:["Waagerecht nach Westen",6,0],ost:["Waagerecht nach Osten",-6,0],indigo:["Parkposition von INDIGO"]};
const TUN={HIER:["Hier parken","Sperrt sofort, ohne zu fahren"],PARK:["Parkpos & Park","Fährt zur Parkposition und sperrt"],HOMEPARK:["Home & Park","Fährt zum Himmelspol, Gegengewicht unten, und sperrt"],NULL:["Nullposition","Fährt zum Himmelspol, Gegengewicht unten, und bleibt entparkt"],UNPARK:["Entparken","Hebt die Sperre auf, ohne zu fahren"]};
let falsch="",gut="",startet="",holt=false;
const art=()=>HOME[S.home]?S.home:"west",homeText=()=>HOME[art()][0];
const pos=(p)=>({HA:zahl(MON,p,"HA"),DEC:zahl(MON,p,"DEC")}),ist=p=>(eig(MON,p)||{}).state;
/* Welche Fahrt läuft: "PARK", "HOME", "SLEW" oder "". */
const faehrt=()=>{const b=busy(MON);return b==="PARK"||b==="HOME"||b==="SLEW"?b:b?"":ist("MOUNT_PARK")==="Busy"?"PARK":ist("MOUNT_HOME")==="Busy"?"HOME":""};
const text=()=>startet==="NULL"&&faehrt()?"Fährt zur Nullposition …":({PARK:"Parkt …",HOME:"Fährt nach Home …",SLEW:"Fährt zur Position …"})[faehrt()]||"";
/* Warum eine Aktion gerade nicht geht, sonst leer. */
function grund(was){
  if(startet||faehrt())return text()||"Einen Moment …";
  if(was==="UNPARK")return geparkt()?"":"Die Montierung ist nicht geparkt.";
  const g=fahrGrund();if(g)return g==="Geparkt"?"Die Montierung ist geparkt. Zum Fahren erst entparken.":g;
  if(was==="HIER"&&(!eig(MON,"MOUNT_PARK_SET")||!/SynScan/i.test(gewaehlt(MON,"FILTER_MOUNT_LIST")||"")))return"Nur mit SynScan-Montierungen geprüft.";
  return eig(MON,"MOUNT_PARK")?"":"Kann diese Montierung nicht."}
/* Die eigentliche Parkposition von INDIGO. Während einer Fahrt liegt sie auf dem Server. */
const parkIndigo=()=>S.parkpos||pos("MOUNT_PARK_POSITION");
function ziel(){const[,HA,DEC]=HOME[art()],z=HA===undefined?parkIndigo():{HA,DEC};if(isNaN(z.HA)||isNaN(z.DEC))throw Error("INDIGO meldet keine Parkposition.");return{HA:z.HA,DEC:z.DEC}}
/* Parken leiht sich die Parkposition nur für diese Fahrt, danach kommt die von INDIGO zurück. Sequenzen parken deshalb weiter dort. */
async function parkZurueck(){const p=S.parkpos;await zahlSetzen(MON,"MOUNT_PARK_POSITION",{HA:p.HA,DEC:p.DEC});await speichere({parkpos:null})}
const warte=ms=>new Promise(r=>setTimeout(r,ms));
/* INDIGO parkt nach Stundenwinkel und Deklination und nimmt dabei immer die Seite mit dem Gegengewicht unten.
   Steht es gerade oben, etwa nach dem Meridian ohne Flip, würde Parken an derselben Stelle umschwenken. Dann lieber gar nicht. */
async function nimmStelle(){
  // Fertig ist INDIGO, wenn MOUNT_PARK_SET nicht mehr beschäftigt ist. Die Position selbst meldet es nur, wenn sie sich geändert hat.
  await schalte(MON,"MOUNT_PARK_SET","CURRENT");for(let i=0;i<100&&ist("MOUNT_PARK_SET")==="Busy";i++)await warte(50);
  const{HA}=pos("MOUNT_PARK_POSITION"),seite=gewaehlt(MON,"MOUNT_SIDE_OF_PIER");
  if(ist("MOUNT_PARK_SET")!=="Ok"||isNaN(HA)||!seite)throw Error("INDIGO meldet die Stellung der Montierung nicht.");
  if(!(seite==="EAST"?HA>=.01:HA<=-.01))throw Error("Hier parken geht gerade nicht: Das Gegengewicht steht nicht unten, INDIGO würde die Montierung umschwenken. Bitte „Parkpos & Park“ oder „Home & Park“ benutzen.")}
const grundstellung=()=>({HA:6,DEC:zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE")<0?-90:90});
async function parke(z){
  const p=parkIndigo();if(isNaN(p.HA)||isNaN(p.DEC))throw Error("INDIGO meldet keine Parkposition.");
  if(gleich(z.HA,p.HA)&&gleich(z.DEC,p.DEC)){if(S.parkpos)await parkZurueck()}
  else{await speichere({parkpos:{HA:p.HA,DEC:p.DEC,zeit:Date.now()}});await zahlSetzen(MON,"MOUNT_PARK_POSITION",z)}
  await starte(MON,"PARK")}
async function parkeHier(){
  const p=parkIndigo();if(isNaN(p.HA)||isNaN(p.DEC))throw Error("INDIGO meldet keine Parkposition.");
  await speichere({parkpos:{HA:p.HA,DEC:p.DEC,zeit:Date.now()}});
  try{
    await nimmStelle();
    if(wert(MON,"MOUNT_TRACKING","ON")===true){await schalte(MON,"MOUNT_TRACKING","OFF");await warte(2500);await nimmStelle()} // erst steht sie still, dann gilt die Stelle
    await starte(MON,"PARK")
  }catch(e){await parkZurueck().catch(()=>{});throw e}
  await bis(()=>faehrt()||geparkt(),5e3,"INDIGO parkt die Montierung nicht.");
  await bis(()=>!faehrt()&&!busy(MON),15e3,"Das Parken dauert zu lange. Bitte die Montierung im Blick behalten.")}
/* Zur Grundstellung, ohne am Ende gesperrt zu sein. INDIGO kennt dafür nur das Parken, deshalb parken und gleich wieder entparken. */
const bis=async(f,ms,text)=>{for(const t=Date.now();!f();await warte(100))if(Date.now()-t>ms)throw Error(text)};
async function nullposition(){
  await parke(grundstellung());
  await bis(()=>faehrt()||geparkt(),5e3,"Die Montierung fährt nicht los.");
  await bis(()=>!faehrt()&&!busy(MON),3e5,"Die Fahrt dauert zu lange.");
  if(!geparkt())throw Error("Die Fahrt wurde abgebrochen oder ist fehlgeschlagen.");
  if(S.parkpos)await parkZurueck().catch(()=>{}); // misslingt es, holt zeige() es nach
  await starte(MON,"UNPARK");await bis(()=>!geparkt()&&!busy(MON),2e4,"Die Montierung steht in der Nullposition, lässt sich aber nicht entparken.");
  if(wert(MON,"MOUNT_TRACKING","ON")===true)await schalte(MON,"MOUNT_TRACKING","OFF");
  gut="Die Montierung steht in der Nullposition und ist entparkt."}
async function tue(was){
  const g=grund(was);if(g)throw Error(g);
  startet=was;gut=falsch=fehler="";plane();
  try{
    if(was==="HIER")await parkeHier();
    else if(was==="PARK")await parke(ziel());
    else if(was==="HOMEPARK")await parke(grundstellung());
    else if(was==="NULL")await nullposition();
    else{await starte(MON,"UNPARK");await bis(()=>!geparkt()&&!busy(MON),2e4,"Die Montierung lässt sich nicht entparken.");gut="Die Montierung ist entparkt."}
  }finally{startet="";plane()}}
/* Nach einer abgebrochenen Parkfahrt bleibt MOUNT_PARK auf Alert. INDIGO will dann vor der nächsten Fahrt entparken, hält das wegen
   des Alerts für misslungen und fährt erst beim zweiten Mal. Einmal entparken räumt das auf, bewegt wird dabei nichts. */
async function freigeben(){
  await bis(()=>ist("MOUNT_PARK")!=="Busy",5e3,"Die Montierung hält nicht an.");
  if(ist("MOUNT_PARK")!=="Alert"||wert(MON,"MOUNT_PARK","PARKED")!==false)return;
  await schalte(MON,"MOUNT_PARK","UNPARKED");await bis(()=>ist("MOUNT_PARK")==="Ok",5e3,"Die Montierung lässt sich nach dem Stoppen nicht freigeben.");
  await warte(300)} // der Agent hört davon etwas später
const anhalten=()=>Promise.any([schalte(MON,"MOUNT_ABORT_MOTION","ABORT_MOTION"),schalte(MON,"AGENT_ABORT_PROCESS","ABORT")]).catch(()=>{throw Error("INDIGO hat den Stopp nicht bestätigt. Bitte die Montierung im Blick behalten.")});
/* Der Stopp zählt, das Aufräumen danach darf misslingen: Vor der nächsten Fahrt wird es nachgeholt. */
let stopps=0;
const stopp=async()=>{stopps++;await anhalten();await freigeben().catch(()=>{})};
const frei="Sind Weg und Kabel frei?";
/* Mit Rückfrage, für Knöpfe außerhalb dieses Fensters. */
function frageNach(was){if(was==="STOPP")return tu(stopp);if(was==="HIER")return tu(()=>tue(was));frage(was==="HOMEPARK"?"Zur Home-Position fahren und parken?":"Zur Parkposition fahren und parken?",`${was==="HOMEPARK"?"Teleskop zum Himmelspol, Gegengewicht unten":"Parkposition: "+homeText()}. Die Nachführung geht aus. ${frei}`,"Losfahren",()=>tue(was))}
function knoepfe(){document.querySelectorAll("[data-mont]").forEach(b=>{const w=b.dataset.mont;b.disabled=w==="STOPP"?!faehrt():!!grund(w);b.classList.toggle("stopp",w==="STOPP")})}
let vorher="";
/* Ein Zeichen in der Teleskopgrafik. Beim Guiding läuft die Nachführung immer mit, deshalb geht es vor. */
const LAGE={parkt:["Geparkt","P"],slew:["Slew",'<svg viewBox="0 0 24 24"><path d="M5 5l7 7-7 7M12 5l7 7-7 7"/></svg>'],guidet:["Guiding aktiv",'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6.5"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/></svg>'],
  folgt:["Nachführung aktiv",'<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.6-5.9M20 3v5h-5"/></svg>'],steht:["Nicht geparkt, Nachführung und Guiding aus",'<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>']};
/* „Hier parken“ meldet INDIGO wie eine Fahrt zur Parkposition, bewegt wird dabei nichts. */
const unterwegs=()=>startet==="HIER"?"":faehrt();
/* Jede Fahrt: Position, Parken, Slew-Tasten samt Abbremsen und die Schwenks beim Polar Alignment. */
const slewt=()=>startet!=="HIER"&&(!!faehrt()||!!fahrt||achseLaeuft()||ist("MOUNT_EQUATORIAL_COORDINATES")==="Busy");
function zeigeLage(){
  const el=$("#montstatus"),l=geparkt()?"parkt":slewt()?"slew":guidet()?"guidet":wert(MON,"MOUNT_TRACKING","ON")===true?"folgt":"steht",[t,b]=LAGE[l],n=l==="slew"&&text()?text().replace(" …",""):t;
  el.hidden=!offen||!eig(MON,"MOUNT_TRACKING")||!gewaehlt(MON,"FILTER_MOUNT_LIST");el.className=l;setze(el,b);el.title=n;el.setAttribute("aria-label",n);
  /* Pierseite: auf welcher Seite der Säule das Teleskop steht */
  const w=$("#montpier"),s=gewaehlt(MON,"MOUNT_SIDE_OF_PIER"),west=s==="WEST",pt=west?"Pier West, schaut nach Osten":"Pier Ost, schaut nach Westen";
  w.hidden=el.hidden||!s;setze(w,`<small>Pier</small>${west?"W":"O"}`);w.title=pt;w.setAttribute("aria-label",pt)}
function zeige(){
  const f=faehrt();
  if(vorher&&!f){const ok=vorher==="PARK"?geparkt():ist(vorher==="SLEW"?"AGENT_START_PROCESS":"MOUNT_HOME")==="Ok";if(ok)gut=vorher==="PARK"?"Die Montierung ist geparkt.":"Die Montierung steht in der Position.";else{gut="";falsch="Die Fahrt wurde abgebrochen oder ist fehlgeschlagen."}}
  if(f){gut=falsch=""}vorher=f;
  if(S.parkpos&&!f&&!startet&&!holt&&offen&&eig(MON,"MOUNT_PARK_POSITION")&&Date.now()-S.parkpos.zeit>15e3){holt=true;parkZurueck().catch(()=>{}).finally(()=>setTimeout(()=>{holt=false},5e3))}
  const p=geparkt(),k=$("#parkknopf"),t=p?"Entparken":"Hier parken, ohne zu fahren";
  zeigeLage();k.disabled=!!grund(p?"UNPARK":"HIER");k.setAttribute("aria-label",t);k.title=t;
  knoepfe();if(!fenster.open)return;
  $("#montfehler").hidden=!falsch;fest($("#montfehler")).text=falsch;
  setze($("#monttun"),Object.entries(TUN).map(([w,[n,t]])=>`<button type="button" data-mt-tun="${w}"${grund(w)?" disabled":""}><b>${sicher(n)}</b><small>${sicher(t)}</small></button>`).join(""));
  const a=$("#montart");if(!a.options.length)a.innerHTML=Object.entries(HOME).map(([k,[n]])=>`<option value="${k}">${n}</option>`).join("");
  if(document.activeElement!==a)a.value=art();a.disabled=!!f||!!startet;
  fest(hinweis).text=f?text():startet?"Einen Moment …":gut||(geparkt()?grund("PARK"):grund("PARK")||"Vor dem Losfahren: "+frei+" Die Nachführung geht dabei aus.")}
fenster.addEventListener("click",e=>{const b=e.target.closest("button");if(!b||b.disabled)return;
  if(b.dataset.mtTun)tue(b.dataset.mtTun).catch(x=>{falsch=x.message;fenster.open?plane():zeigeFehler(x)});
  else if(b.dataset.mont==="STOPP")stopp().catch(x=>{falsch=x.message;plane()});else if(b.id==="montzu")fenster.close()});
fenster.addEventListener("submit",e=>e.preventDefault());
$("#montart").addEventListener("change",e=>{gut="";speichere({home:e.target.value})});
$("#fahren").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;if(b.id==="montauf")oeffne();else if(b.id==="parkknopf")tu(()=>tue(geparkt()?"UNPARK":"HIER"));else if(b.dataset.mont==="STOPP")tu(stopp)});
function oeffne(){falsch=gut="";if(!fenster.open)fenster.showModal();zeige()}
return{tue,stopp,stopps:()=>stopps,freigeben,arbeitet:()=>!!startet||!!faehrt(),parkZurueck:async()=>{if(S.parkpos)await parkZurueck()},zeige,oeffne,faehrt:unterwegs,text,geparkt,frage:frageNach,ergebnis:()=>falsch||gut}
})();
