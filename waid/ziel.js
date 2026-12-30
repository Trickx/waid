// SPDX-License-Identifier: GPL-3.0-only
/* Ziel aus Telescopius: Fenster über der Session. Telescopius ruft /telescopius/ziel auf, Waid leitet mit dem Ziel hierher um.
   Geändert wird erst mit „Übernehmen“, die Montierung bewegt sich dabei nie. Baut auf gemeinsam.js auf. */
const ZIEL=(()=>{
const fenster=$("#zielfenster"), inhalt=$("#zielinhalt"), FELDER=["name","ra","dec","pa"];
let ziel=null, extra=null, lage=null, getan=null, laeuft=false, falsch="", liste_=null, text_="";
const koord=(ra,dec)=>`RA ${sexa(ra,true)}, Dec ${sexa(dec)}`;
/* ---------- Export von Telescopius ---------- */
/* Zwei Arten: die Liste („Catalogue Entry, Familiar Name, … Right Ascension (j2000) …“) und der Bildausschnitt oder das Mosaik („Pane, RA, DEC, Position Angle (East) …“).
   Bogensekunden stehen dort als " mitten im Feld, in der Liste sogar als "", ohne dass das Feld in Anführungszeichen steht. */
function tabelle(t,trenner){
  const zeilen=[];let z=[],i=0;const ende=()=>{if(z.some(x=>x))zeilen.push(z);z=[]};
  while(i<t.length){
    while(t[i]===" ")i++;let f="";
    if(t[i]==='"'){for(i++;i<t.length;i++){if(t[i]!=='"')f+=t[i];else if(t[i+1]==='"'){f+='"';i++}else{i++;break}}while(i<t.length&&t[i]!==trenner&&t[i]!=="\n")i++}
    else{while(i<t.length&&t[i]!==trenner&&t[i]!=="\n")f+=t[i++];f=f.replace(/""/g,'"')}
    z.push(f.trim());if(t[i]==="\n"||i>=t.length)ende();i++}
  ende();return zeilen}
const angaben=(hell,gross,notiz)=>{const m=parseFloat(String(hell||"").replace("−","-").replace(",","."));return{mag:isFinite(m)&&Math.abs(m)<40?m:null,groesse:String(gross||"").replace(/º/g,"°").slice(0,80),notiz:String(notiz||"").slice(0,1000)}};
function leseExport(text){
  const t=String(text).replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim(),kopf=t.split("\n").findIndex(z=>/right ascension|(^|[,;\t])\s*"?ra\b/i.test(z)&&/[,;\t]/.test(z)&&/dec/i.test(z)&&!/\d\s*(h|hr|°|º)\s*\d/i.test(z));
  if(kopf<0){const z=paar(t);if(z)return{ziele:[{name:"",...z,pa:null}],weg:0};throw Error("Das ist kein Export von Telescopius. Es fehlt die Kopfzeile mit RA und Dec.")}
  const rest=t.split("\n").slice(kopf).join("\n"),erste=rest.split("\n")[0],trenner=[",",";","\t"].sort((a,b)=>erste.split(b).length-erste.split(a).length)[0],[k,...l]=tabelle(rest,trenner),
    s=(...m)=>{for(const x of m){const i=k.findIndex(n=>x.test(n)&&!/jnow/i.test(n));if(i>=0)return i}return-1},
    ra=s(/^right ascension/i,/^ra\b/i),dec=s(/^dec/i),pa=s(/position angle/i,/^rotation/i),teil=s(/^pane/i),namen=[/^label$/i,/^familiar name/i,/^(object |target )?name$/i,/^(catalogue entry|object|target)$/i].map(x=>s(x)).filter(i=>i>=0),kat=s(/^catalogue entry/i),hell=s(/^magnitude/i),gross=s(/^size/i),notiz=s(/^notes?$/i);
  if(ra<0||dec<0)throw Error("Im Export fehlen die Spalten für RA und Dec.");
  let weg=0;const ziele=[];
  for(const z of l){const g=/deg/i.test(k[ra]),r=lies(z[ra]||"",g?360:24)/(g?15:1),d=lies(z[dec]||"",90),w=parseFloat(String(z[pa]||"").replace("−","-").replace(",","."));
    if(isNaN(r)||r<0||isNaN(d)){weg++;continue}
    const name=namen.map(i=>z[i]).find(x=>x)||"",p=teil>=0?z[teil]:"";
    ziele.push({name:name.slice(0,80),teil:/^center$/i.test(p)?"":p,mitte:/^center$/i.test(p),kat:kat>=0&&z[kat]!==name?z[kat]:"",ra:r%24,dec:d,pa:isFinite(w)?w:null,...angaben(z[hell],z[gross],z[notiz])})}
  if(!ziele.length)throw Error("Im Export steht kein Ziel mit lesbaren Koordinaten.");
  return{ziele,weg}}
function zeigeListe(){
  const el=$("#zielliste");if(!el)return;
  el.innerHTML=!liste_?"":liste_.ziele.map((z,i)=>haken("radio","import",i,!i,sicher(z.name||(z.mitte?"Mitte des Mosaiks":z.teil||"Ziel ohne Namen")),`${z.kat?sicher(z.kat)+", ":""}${sicher(koord(z.ra,z.dec))}${z.pa==null?"":", Winkel "+komma((z.pa%360+360)%360)+"°"}`)).join("")
    +(liste_.weg?`<p>${liste_.weg===1?"Eine Zeile":liste_.weg+" Zeilen"} ohne lesbare Koordinaten ausgelassen.</p>`:"");
  const b=$("#zielknoepfe [data-zt=ein]"),a=$("#zielknoepfe [data-zt=alle]");if(b)b.disabled=!liste_;if(a){a.disabled=!liste_;a.textContent=liste_&&liste_.ziele.length>1?`Alle ${liste_.ziele.length} in die Zielliste`:"In die Zielliste"}$("#zielfehler").hidden=!falsch;fest($("#zielfehler")).text=falsch}
function lese(t){text_=t;liste_=null;falsch="";if(t.trim())try{liste_=leseExport(t)}catch(e){falsch=e.message}zeigeListe()}
function trage(){
  const w=fenster.querySelector("[name=import]:checked"),z=liste_&&w&&liste_.ziele[Number(w.value)];if(!z)return;
  fenster.close();trageEin(z)}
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
  $("#zielfehler").hidden=!meldung;fest($("#zielfehler")).text=meldung;
  const offenbar=ziel&&lage&&!getan&&!lage.sperre&&(lage.stellen.length||lage.solver);
  inhalt.innerHTML=!ziel?`<p>Eine Liste, einen Bildausschnitt oder ein Mosaik in Telescopius als CSV exportieren und hier öffnen oder einfügen.</p>
      <div class="einlesen"><button type="button" data-zt="datei">Datei wählen</button><input type="file" id="zieldatei" accept=".csv,.txt,text/csv,text/plain" hidden><textarea id="zieltext" rows="2" spellcheck="false" autocapitalize="off" aria-label="Export oder Koordinaten einfügen" placeholder="Oder CSV oder RA und Dec hier einfügen">${sicher(text_)}</textarea></div><div id="zielliste"></div>
      <details><summary>Ohne Export, direkt aus Telescopius</summary><p>In Telescopius beim Ziel auf die Integration klicken. Dann öffnet sich dieses Fenster mit dem Ziel.</p>
      <p>Einmalig in Telescopius unter „Add / configure integration“, „Custom URL“ diese Adresse eintragen:</p>
      <p><code>${sicher(location.origin)}/telescopius/ziel?name={name}&amp;ra={ra_hours}&amp;dec={dec_deg}&amp;pa={pa_deg}</code></p></details>`
    :`<div class="werte">${zeile(sicher(ziel.name),"Ziel")}${zeile(sexa(ziel.ra,true),"RA (J2000)")}${zeile(sexa(ziel.dec),"Dec (J2000)")}${ziel.pa==null?"":zeile(komma((ziel.pa%360+360)%360)+"°","Kamerawinkel")}</div>`
      +(getan?`<ul class="liste">${getan.map(t=>`<li><span class="z ok">✓</span><span>${sicher(t)}</span></li>`).join("")}</ul><p>Die Montierung wurde nicht bewegt. Ist die Sequenz in A1 gerade offen, dort neu öffnen, bevor du sie speicherst.</p>`
        :offenbar?`<h3>Übernehmen in</h3><div>${auswahl()}</div><p>Der Plan der Session bekommt das Ziel immer. Die Montierung bewegt sich nicht.</p>`
        :lage?lage.sperre?"":"<p>Es gibt weder einen Solver noch eine Sequenz mit Precise goto oder Slew.</p>":falsch?"":"<p>Lese Sequenzen aus INDIGO …</p>");
  $("#zielknoepfe").innerHTML=k("zu","Schließen")+(!ziel?k("alle","In die Zielliste","",!liste_)+k("ein","In die Planung","haupt",!liste_):getan?k("plan","Zur Planung","haupt"):offenbar?k("nimm",laeuft?"Wird übernommen …":"Übernehmen","haupt",laeuft):lage||falsch?k("neu","Neu laden"):"");if(!ziel)zeigeListe()}
async function lade(){
  const z=ziel;lage=null;falsch="";zeige();
  try{const l=PROBE?{solver:"Platesolver Agent",sperre:null,datei:datei(z.name),dither:P().dither??1,stellen:[{id:"a",titel:"Waid Nacht",nr:1,anzahl:1,ra:5.5881,dec:-5.3897,objekt:true,hoehe:true,dithern:true}]}
      :await hol("/telescopius/lage?"+new URLSearchParams({name:z.name}));if(z===ziel)lage=l}
  catch(e){if(z===ziel)falsch=e.message}
  zeige()}
async function nimm(){
  if(laeuft)return;const d=new URLSearchParams(new FormData(fenster.querySelector("form")));for(const f of FELDER)if(ziel[f]!=null)d.set(f,ziel[f]);
  laeuft=true;falsch="";$("#zielknoepfe [data-zt=nimm]").disabled=true;
  try{
    if(PROBE){await speichere({plan:{anzahl:60,zeit:120,dither:1,weg:"serie",...P(),...ziel}});getan=["Probelauf: nur im Plan der Session"]}
    else{getan=(await hol("/telescopius/uebernehmen",{method:"POST",body:d})).getan;await hole()}
    if(extra)await speichere({plan:{...P(),...extra}});
    schmutzig=false; // sonst überschriebe eine angefangene Eingabe das neue Ziel
  }catch(e){falsch=e.message;lage=null}
  finally{laeuft=false;zeige();plane()}}
const TUN={zu:()=>fenster.close(),plan:()=>{fenster.close();wechsle(0)},nimm,neu:lade,ein:trage,alle(){if(!liste_)return;const l=liste_.ziele.map(z=>({name:(z.name+(z.name&&z.teil?" "+z.teil:"")||z.teil||(z.mitte?"Mitte des Mosaiks":z.kat)||"Ohne Namen").slice(0,80),kat:z.kat,ra:z.ra,dec:z.dec,pa:z.pa,mag:z.mag,groesse:z.groesse,notiz:z.notiz}));fenster.close();ZLISTE.sammle(l)},datei:()=>$("#zieldatei").click()};
fenster.addEventListener("input",e=>{if(e.target.id==="zieltext")lese(e.target.value)});
fenster.addEventListener("change",async e=>{const f=e.target.id==="zieldatei"&&e.target.files[0];if(!f)return;e.target.value="";
  try{if(f.size>2e6)throw Error("Die Datei ist zu groß für einen Export von Telescopius.");$("#zieltext").value=await f.text();lese($("#zieltext").value)}catch(x){falsch=x.message;zeigeListe()}});
fenster.addEventListener("click",e=>{const b=e.target.closest("[data-zt]");if(b)TUN[b.dataset.zt]()});
fenster.addEventListener("submit",e=>e.preventDefault());
return{leseExport,
  /* Ohne Ziel liest das Fenster einen Export ein und zeigt, wie Telescopius einzurichten ist. */
  oeffne(neu){ziel=neu||null;extra=null;getan=null;lage=null;falsch="";liste_=null;text_="";if(!fenster.open)fenster.showModal();ziel?lade():zeige()},
  ausAdresse(){const z={name:Q.get("name")||"Ohne Namen",ra:Number(Q.get("ra")),dec:Number(Q.get("dec")),pa:Q.get("pa")?Number(Q.get("pa")):null};
    this.oeffne(Q.has("ra")&&Q.has("dec")&&[z.ra,z.dec,z.pa??0].every(isFinite)?z:null)}}
})();
