// SPDX-License-Identifier: GPL-3.0-only
/* Ziel aus Telescopius: Fenster über der Session. Telescopius ruft /telescopius/ziel auf, Waid leitet mit dem Ziel hierher um.
   Geändert wird erst mit „Übernehmen“, die Montierung bewegt sich dabei nie. Baut auf gemeinsam.js auf. */
const ZIEL=(()=>{
const fenster=$("#zielfenster"), inhalt=$("#zielinhalt"), FELDER=["name","ra","dec","pa"];
let ziel=null, lage=null, getan=null, laeuft=false, falsch="";
const koord=(ra,dec)=>`RA ${sexa(ra,true)}, Dec ${sexa(dec)}`;
async function hol(pfad,o){
  const r=await fetch(pfad,{cache:"no-store",...o}),d=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(d.fehler||"Waid hat nicht richtig geantwortet.");return d}
const haken=(art,name,wert,an,text,klein)=>`<label class="wahl"><input type="${art}" name="${name}" value="${sicher(wert)}"${an?" checked":""}><span>${text}<small>${klein}</small></span></label>`;
function auswahl(){
  const l=lage,eins=l.stellen.filter(s=>s.objekt&&s.anzahl===1).length,ohne=[...new Set(l.stellen.filter(s=>s.dithern).map(s=>s.titel))];
  return l.stellen.map((s,i)=>haken("radio","wahl",s.id,!i,`Sequenz „${sicher(s.titel)}“${s.anzahl>1?`, Ziel ${s.nr} von ${s.anzahl}`:""}`,`Bisher ${koord(s.ra,s.dec)}${s.hoehe?", auch in der Höhenprüfung":""}`)).join("")
    +(l.solver?haken("radio","wahl","nur-solver",!l.stellen.length,"Keine Sequenz",l.stellen.length?"Nur Plan und Solver, zum Anfahren von Hand":"Plan und Solver. Es gibt keine Sequenz mit Precise goto oder Slew."):"")
    +(eins?haken("checkbox","objekt","1",true,`Objektnamen der Sequenz auf „${sicher(l.datei)}“ setzen`,"Steht dann in den Dateinamen"):"")
    +(ohne.length?haken("checkbox","dithern","1",l.dither>0,`Dithering in der Sequenz einschalten, nach jedem ${l.dither<2?"Bild":l.dither+". Bild"}`,`Fehlt bisher in „${ohne.map(sicher).join("“, „")}“`):"")}
function zeige(){
  const k=(t,n,c="",aus=false)=>`<button type="button" data-zt="${t}" class="${c}"${aus?" disabled":""}>${n}</button>`,meldung=falsch||lage&&lage.sperre||"";
  $("#zieltitel").textContent=getan?"Ziel übernommen":"Ziel aus Telescopius";
  $("#zielfehler").hidden=!meldung;$("#zielfehler").textContent=meldung;
  const offenbar=ziel&&lage&&!getan&&!lage.sperre&&(lage.stellen.length||lage.solver);
  inhalt.innerHTML=!ziel?`<p>In Telescopius beim Ziel auf die Integration klicken. Dann öffnet sich dieses Fenster mit dem Ziel.</p>
      <p>Einmalig in Telescopius unter „Add / configure integration“, „Custom URL“ diese Adresse eintragen:</p>
      <p><code>${sicher(location.origin)}/telescopius/ziel?name={name}&amp;ra={ra_hours}&amp;dec={dec_deg}&amp;pa={pa_deg}</code></p>`
    :`<div class="werte">${zeile(sicher(ziel.name),"Ziel")}${zeile(sexa(ziel.ra,true),"RA (J2000)")}${zeile(sexa(ziel.dec),"Dec (J2000)")}${ziel.pa==null?"":zeile(komma((ziel.pa%360+360)%360)+"°","Kamerawinkel")}</div>`
      +(getan?`<ul class="liste">${getan.map(t=>`<li><span class="z ok">✓</span><span>${sicher(t)}</span></li>`).join("")}</ul><p>Die Montierung wurde nicht bewegt. Ist die Sequenz in A1 gerade offen, dort neu öffnen, bevor du sie speicherst.</p>`
        :offenbar?`<h3>Übernehmen in</h3><div>${auswahl()}</div><p>Der Plan der Session bekommt das Ziel immer. Die Montierung bewegt sich nicht.</p>`
        :lage?lage.sperre?"":"<p>Es gibt weder einen Solver noch eine Sequenz mit Precise goto oder Slew.</p>":falsch?"":"<p>Lese Sequenzen aus INDIGO …</p>");
  $("#zielknoepfe").innerHTML=k("zu","Schließen")+(!ziel?"":getan?k("plan","Zur Planung","haupt"):offenbar?k("nimm",laeuft?"Wird übernommen …":"Übernehmen","haupt",laeuft):lage||falsch?k("neu","Neu laden"):"")}
async function lade(){
  const z=ziel;lage=null;falsch="";zeige();
  try{const l=PROBE?{solver:"Platesolver Agent",sperre:null,datei:datei(z.name),dither:P().dither??1,stellen:[{id:"a",titel:"Nacht",nr:1,anzahl:1,ra:5.5881,dec:-5.3897,objekt:true,hoehe:true,dithern:true}]}
      :await hol("/telescopius/lage?"+new URLSearchParams({name:z.name}));if(z===ziel)lage=l}
  catch(e){if(z===ziel)falsch=e.message}
  zeige()}
async function nimm(){
  if(laeuft)return;const d=new URLSearchParams(new FormData(fenster.querySelector("form")));for(const f of FELDER)if(ziel[f]!=null)d.set(f,ziel[f]);
  laeuft=true;falsch="";$("#zielknoepfe [data-zt=nimm]").disabled=true;
  try{
    if(PROBE){await speichere({plan:{anzahl:60,zeit:120,dither:1,weg:"serie",...P(),...ziel}});getan=["Probelauf: nur im Plan der Session"]}
    else{getan=(await hol("/telescopius/uebernehmen",{method:"POST",body:d})).getan;await hole()}
    schmutzig=false; // sonst überschriebe eine angefangene Eingabe das neue Ziel
  }catch(e){falsch=e.message;lage=null}
  finally{laeuft=false;zeige();plane()}}
const TUN={zu:()=>fenster.close(),plan:()=>{fenster.close();wechsle(0)},nimm,neu:lade};
fenster.addEventListener("click",e=>{const b=e.target.closest("[data-zt]");if(b)TUN[b.dataset.zt]()});
fenster.addEventListener("submit",e=>e.preventDefault());
return{
  /* Ohne Ziel steht im Fenster, wie Telescopius einzurichten ist. */
  oeffne(neu){ziel=neu||null;getan=null;lage=null;falsch="";if(!fenster.open)fenster.showModal();ziel?lade():zeige()},
  ausAdresse(){const z={name:Q.get("name")||"Ohne Namen",ra:Number(Q.get("ra")),dec:Number(Q.get("dec")),pa:Q.get("pa")?Number(Q.get("pa")):null};
    this.oeffne(Q.has("ra")&&Q.has("dec")&&[z.ra,z.dec,z.pa??0].every(isFinite)?z:null)}}
})();
