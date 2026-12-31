// SPDX-License-Identifier: GPL-3.0-only
/* Montierung nullen: Himmelspol anfahren, aus- und einschalten, neu verbinden. SynScan-Montierungen zählen ihre Schritte ab der
   Stellung beim Einschalten, daraus folgen Pier-Seite und Meridian-Flip. INDIGO setzt den Zähler nur beim Verbinden neu, deshalb
   trennt Waid vorher. S.nullen: {schritt: 2 aus- oder 3 einschalten, mont, wahl: [[Agent, Liste, Gerät]], direkt: [Gerät], zeit}. Baut auf montierung.js auf. */
const NULLEN=(()=>{
const PRUEFE="Zeigt das Teleskop zum Pol, mit dem Gegengewicht unten? Sonst festhalten, Klemmen lösen und nach Augenmaß ausrichten.";
const fenster=$("#nullfenster");
const SCHRITT=[["Zum Himmelspol fahren","Teleskop zum Pol, Gegengewicht unten. Die letzte PA-Messung korrigiert die Stellung."],
  ["Ausschalten und prüfen",PRUEFE],
  ["Einschalten","Montierung am Schalter wieder einschalten."],
  ["Verbinden","Waid verbindet neu, löscht alte Sync-Punkte und prüft die Position."]];
let tut="",falsch="",gut="",ab=false;
const warte=ms=>new Promise(r=>setTimeout(r,ms));
async function bis(f,ms,text){const t0=Date.now();while(!f()){if(Date.now()-t0>ms)throw Error(text);await warte(100)}}
const stand=()=>S.nullen&&frisch(S.nullen.zeit)?S.nullen:null;
const nr=()=>tut==="fahren"||tut==="trennen"?1:tut==="verbinden"?4:stand()?stand().schritt:1;
/* Getrennt für den Neustart: Kachel und obere Leiste zeigen dann keinen Fehler. */
const aktiv=()=>tut==="trennen"||tut==="verbinden"||!!stand()&&!gewaehlt(MON,"FILTER_MOUNT_LIST");
function grund(){
  if(!offen)return"Keine Verbindung zu INDIGO.";
  if(nimmtAuf())return"Während der Aufnahme geht das nicht.";
  if(busy(GUI))return"Bitte erst das Guiding anhalten.";
  if(paMisst()||PA.schleife||solver()&&busy(solver()))return"Bitte erst die Messung beenden.";
  if(stand())return"";
  const m=gewaehlt(MON,"FILTER_MOUNT_LIST");
  if(!m)return"Im Mount Agent ist keine Montierung gewählt.";
  return/SynScan/i.test(m)?"":"Nur für SynScan-Montierungen."}
/* Fehler des Schrittzählers in Grad je Achse: gelöstes Bild minus Zählerstand. Gerechnet wird mit den Winkeln der Achsen wie im
   SynScan-Treiber: Pier Ost ist RA-Achse = Stundenwinkel, Dec-Achse = 180° − Dec, Pier West Stundenwinkel + 12 h und Dec.
   Auf welcher Seite das Rohr wirklich steht, sagt das Bild nicht. Es gilt die mit der kleineren Abweichung der RA-Achse. */
const halbkreis=x=>((x+180)%360+360)%360-180;
function vergleiche(w){
  const R="MOUNT_RAW_COORDINATES",ra=zahl(MON,R,"RA"),dec=zahl(MON,R,"DEC"),seite=gewaehlt(MON,"MOUNT_SIDE_OF_PIER"),wr=Number(w.RA),wd=Number(w.DEC);
  if([ra,dec,wr,wd].some(isNaN)||!seite||!(Number(w.WIDTH)>0)||Number(w.EPOCH)!==2000||Math.abs(wd)>85||!(zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE")>0))return null;
  const achse=(d,ost)=>ost?180-d:d,ost=seite==="EAST",l=[ost,!ost].map(o=>({ra:halbkreis((ra-wr)*15+(o===ost?0:o?-180:180)),dec:halbkreis(achse(wd,o)-achse(dec,ost))}));
  const a=l.sort((x,y)=>Math.abs(x.ra)-Math.abs(y.ra))[0];
  return Math.abs(a.ra)<=45&&Math.abs(a.dec)<=100?a:null}
const abw=()=>(S.pa&&frisch(S.pa.zeit)&&S.pa.abw)||null,daneben=()=>Math.max(Math.abs(abw().ra),Math.abs(abw().dec));
/* Wo der Zähler stehen muss, damit das Teleskop wirklich zum Pol zeigt. */
function polstelle(a){const ra=90-a.ra,d=90-a.dec;return d<=90?{HA:(ra-180)/15,DEC:d}:{HA:ra/15,DEC:180-d}}
/* Das letzte Stück fährt INDIGO als „Home“, nicht als „Park“: Beim Parken schreibt der Treiber den Zählerstand in eine Datei und
   stellt ihn nach dem Einschalten wieder her. Dort muss die Polstellung vom Parken davor stehen bleiben. */
async function korrigiere(){
  const H="MOUNT_HOME_POSITION",alt={HA:zahl(MON,H,"HA"),DEC:zahl(MON,H,"DEC")};
  if(isNaN(alt.HA)||isNaN(alt.DEC)||!eig(MON,"MOUNT_HOME"))throw Error("INDIGO bietet die Fahrt zum Pol nicht an.");
  await zahlSetzen(MON,H,polstelle(abw()));
  try{
    if(ab)return;
    await starte(MON,"HOME");await bis(()=>!busy(MON)&&eig(MON,"MOUNT_HOME").state!=="Busy",3e5,"Die Fahrt dauert zu lange.");
    if(!ab&&eig(MON,"MOUNT_HOME").state!=="Ok")throw Error("Die Fahrt zum Pol wurde abgebrochen oder ist fehlgeschlagen.")
  }finally{await zahlSetzen(MON,H,alt).catch(()=>{})}}
const ohneAbw=()=>S.pa?{pa:{...S.pa,abw:undefined}}:{};
/* Alle Geräte der Montierung hängen an einem Anschluss. INDIGO schließt ihn erst, wenn jedes davon getrennt ist. */
const teil=(g,m)=>g===m||g.startsWith(m+" (");
const verbunden=m=>Object.keys(G).filter(g=>teil(g,m)&&(wert(g,"CONNECTION","CONNECTED")===true||(eig(g,"CONNECTION")||{}).state==="Busy"));
const benutzt=m=>Object.keys(G).flatMap(a=>Object.keys(G[a]).filter(p=>/^FILTER_(?!RELATED).*_LIST$/.test(p)).map(p=>[a,p,gewaehlt(a,p)])).filter(x=>x[2]&&teil(x[2],m)).sort((a,b)=>(a[2]===m)-(b[2]===m));
async function trenne(m){
  for(const[a,p]of benutzt(m)){await schalte(a,p,"NONE");await bis(()=>!gewaehlt(a,p)&&eig(a,p).state!=="Busy",15e3,a+" gibt die Montierung nicht frei.")}
  await warte(300);
  for(const g of verbunden(m))if(eig(g,"CONNECTION").state!=="Busy")await schalte(g,"CONNECTION","DISCONNECTED");
  await bis(()=>!verbunden(m).length,15e3,"INDIGO trennt die Montierung nicht.")}
/* Nach dem Einschalten braucht die Montierung einen Moment, deshalb drei Versuche. */
async function waehle([a,p,g]){
  for(let i=0;;i++){
    try{await schalte(a,p,g);await bis(()=>eig(a,p).state!=="Busy",45e3,"");if(gewaehlt(a,p)===g&&eig(a,p).state==="Ok")return}catch(e){}
    if(i===2)throw Error(`„${g}“ lässt sich nicht verbinden. Ist die Montierung an und das Kabel fest?`);
    await warte(3e3)}}
async function verbinde(n){
  for(const x of[...n.wahl].reverse())await waehle(x);
  for(const g of n.direkt||[])if(eig(g,"CONNECTION")&&wert(g,"CONNECTION","CONNECTED")!==true)await schalte(g,"CONNECTION","CONNECTED");
  // Startet der Treiber dabei neu, steht INDIGO auf der langsamsten Stufe und die Slew-Tasten wirken wie tot. Misslingt das hier, stört es sonst nichts.
  if(n.tempo){await bis(()=>!!gewaehlt(MON,"MOUNT_SLEW_RATE"),5e3,"").then(()=>gewaehlt(MON,"MOUNT_SLEW_RATE")!==n.tempo&&schalte(MON,"MOUNT_SLEW_RATE",n.tempo)).catch(()=>{})}}
const loeschePunkte=async()=>{if(eig(MON,"MOUNT_ALIGNMENT_RESET"))await schalte(MON,"MOUNT_ALIGNMENT_RESET","RESET")};
async function hin(){
  ab=false;tut="fahren";plane();
  if(MONT.geparkt()){await MONT.tue("UNPARK");await bis(()=>!MONT.geparkt()&&!busy(MON),2e4,"Die Montierung lässt sich nicht entparken.")}
  if(ab)return;
  await MONT.tue("HOMEPARK");
  await bis(()=>MONT.faehrt()||MONT.geparkt(),5e3,"Die Montierung fährt nicht los.");
  await bis(()=>!MONT.faehrt()&&!busy(MON),3e5,"Die Fahrt dauert zu lange.");
  if(ab)return;
  await bis(MONT.geparkt,3e3,"Die Fahrt wurde abgebrochen oder ist fehlgeschlagen.");
  await MONT.parkZurueck();
  const genau=!!abw();
  if(genau&&daneben()>.05){
    await MONT.tue("UNPARK");await bis(()=>!MONT.geparkt()&&!busy(MON),2e4,"Die Montierung lässt sich nicht entparken.");if(ab)return;
    await korrigiere();if(ab)return}
  tut="trennen";plane();
  if(ab)return;
  const m=gewaehlt(MON,"FILTER_MOUNT_LIST"),wahl=benutzt(m),n={schritt:2,genau,tempo:gewaehlt(MON,"MOUNT_SLEW_RATE")||"",mont:m,wahl,direkt:verbunden(m).filter(g=>!wahl.some(x=>x[2]===g)),zeit:Date.now()};
  await speichere({nullen:n});
  try{await trenne(m)}catch(e){await verbinde(n).then(()=>speichere({nullen:null})).catch(()=>{});throw e}}
async function weiter(){
  const n=stand();tut="verbinden";plane();
  await trenne(n.mont);await verbinde(n);await loeschePunkte();
  if(MONT.geparkt()){await starte(MON,"UNPARK");await bis(()=>!MONT.geparkt()&&!busy(MON),2e4,"Die Montierung lässt sich nicht entparken.")}
  try{await bis(()=>Math.abs(montierung().dec)>=89.5,8e3,"")}
  catch(e){const d=montierung().dec;await speichere({nullen:null});throw Error(`Die Montierung meldet ${isNaN(d)?"keine Position":"Dec "+komma(d)+"° statt Himmelspol"}. War sie wirklich aus? Bitte noch einmal von vorn.`)}
  await speichere({nullen:null,genullt:Date.now(),...ohneAbw()});
  gut="Fertig. Der Schrittzähler steht auf dem Himmelspol. Das nächste gelöste Bild zeigt, ob er stimmt."}
/* Abbruch: einfach wieder verbinden. War die Montierung schon aus, passen die alten Sync-Punkte nicht mehr. */
async function zurueck(){const n=stand(),aus=n.schritt===3;tut="verbinden";plane();await speichere({nullen:null});await trenne(n.mont);await verbinde(n);if(aus){await loeschePunkte();await speichere(ohneAbw())}gut="Abgebrochen. Die Montierung ist wieder verbunden."}
async function mach(f){if(tut)return;falsch=gut="";try{const g=grund();if(g)throw Error(g);await f()}catch(e){falsch=e.message}finally{tut="";plane()}}
const NAME=["Losfahren","Ist ausgeschaltet","Ist wieder an","Ist wieder an"];
function zeige(){
  if(!fenster.open)return;
  const s=nr(),fertig=!!gut&&!tut&&!stand()&&genullt()&&!gut.startsWith("Ab"),g=tut?"":grund();
  $("#nullfehler").hidden=!falsch;fest($("#nullfehler")).text=falsch;
  setze($("#nullliste"),SCHRITT.map(([n,t],i)=>`<li class="${fertig||i+1<s?"fertig":i+1===s?"jetzt":""}"${i+1===s&&!fertig?' aria-current="step"':""}><span>${fertig||i+1<s?"✓":i+1}</span><div><b>${n}</b><small>${i===1&&stand()&&stand().genau?"Die Stellung stimmt laut Platesolving. Bitte nichts verstellen, nur ausschalten.":t}</small></div></li>`).join(""));
  fest($("#nullhinweis")).text={fahren:MONT.text()||"Einen Moment …",trennen:"Trennt die Montierung …",verbinden:"Verbindet, das dauert bis zu einer Minute …"}[tut]||gut||g||[(abw()?`Der Zähler liegt ${komma(daneben())}° daneben, Waid gleicht das aus. `:"Keine PA-Lösung da: Den Pol danach nach Augenmaß prüfen. ")+"Sind Weg und Kabel frei? Es geht sofort los.","Kamera, Fokus und Kühlung laufen weiter.","Nach dem Einschalten ein paar Sekunden warten.",""][s-1];
  const ja=$("#nullja"),nein=$("#nullab"),stopp=tut==="fahren";
  ja.textContent=falsch&&s===3?"Erneut verbinden":fertig?"Fertig":NAME[s-1];ja.disabled=!!tut||!fertig&&!!g;
  nein.textContent=stopp||s===1?"Stopp":"Abbrechen";nein.classList.toggle("stopp",stopp||s===1);nein.disabled=!(stopp||!tut&&stand())}
function oeffne(){if(!tut)falsch=gut="";if(!fenster.open)fenster.showModal();zeige()}
$("#nullzu").onclick=()=>fenster.close();
$("#nullja").onclick=()=>{if($("#nullja").textContent==="Fertig")return fenster.close();const s=nr();mach(s===1?hin:s===2?()=>speichere({nullen:{...stand(),schritt:3}}):weiter)};
$("#nullab").onclick=()=>{if(tut==="fahren"){ab=true;MONT.stopp().catch(e=>{falsch=e.message;plane()})}else mach(zurueck)};
const genullt=()=>frisch(S.genullt);
/* Punkt für die Seite Polar Alignment, sobald die Ausrichtung steht oder übersprungen ist. */
function punkt(){
  const c=liste();
  if(aktiv()||stand())c.offen("Montierung startet neu","",oeffne,"Fortsetzen");
  else if((frisch((S.pa||{}).zeit)||frisch((S.haken||{})[3]))&&/SynScan/i.test(gewaehlt(MON,"FILTER_MOUNT_LIST")||"")){
    if(abw()&&daneben()<=1)c.ok("Schrittzähler stimmt","Abweichung "+komma(daneben())+"° laut Platesolving.");
    else if(abw())c.warn(`Schrittzähler liegt ${komma(daneben())}° daneben`,"Der Meridian-Flip käme zur falschen Zeit. Montierung nullen.",oeffne,"Nullen");
    else if(ABW.zaehler())c.l.push(...ABW.punkte());
    else if(genullt())c.ok("Montierung genullt um "+uhr(S.genullt));
    else c.warn("Montierung noch nicht genullt","Nur nötig, wenn sie nicht am Himmelspol eingeschaltet wurde.",oeffne,"Nullen")}
  else c.l.push(...ABW.punkte());
  return c.l}
return{zeige,oeffne,aktiv,punkt,vergleiche,polstelle}
})();
