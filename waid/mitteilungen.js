// SPDX-License-Identifier: GPL-3.0-only
/* Mitteilungen: Fenster über der Session für Pushover. Verschickt wird auf dem Rechner (waid/mitteilungen.py), auch wenn keine Seite offen ist.
   Die gespeicherten Schlüssel kommen nie zurück in den Browser. Baut auf gemeinsam.js auf. */
const MIT=(()=>{
const fenster=$("#mitfenster"),form=$("#mitform"),TYPEN={aus:"Aus",still:"Still",normal:"Normal",wichtig:"Wichtig",dringend:"Dringend"};
let s=null,laeuft=false,geaendert=false;
async function ruf(d){
  if(PROBE){while(!ws)await new Promise(r=>setTimeout(r,50));return s=ws.mitteilungen(d)}
  const r=await fetch("/mitteilungen",d?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)}:{cache:"no-store"}),x=await r.json().catch(()=>({}));
  if(x.ereignisse)s=x;if(!r.ok)throw Error(x.fehler||"Waid hat die Anfrage nicht angenommen.")}
const sag=t=>{fest($("#mithinweis")).text=t},klage=t=>{$("#mitfehler").hidden=!t;fest($("#mitfehler")).text=t;if(t)$("#mitfehler").scrollIntoView({block:"nearest"})};
function knoepfe(){for(const b of fenster.querySelectorAll("[data-mt]"))b.disabled=b.dataset.mt==="zu"?false:laeuft||!s||b.dataset.mt==="test"&&(geaendert||!s.nutzer||!s.token)}
function zuletzt(){const l=s.letzte;return!l?s.nutzer&&s.token?"":"Beides steht in deinem Konto auf pushover.net, das App-Token nach „Create an Application“.":l.gut?`Zuletzt verschickt um ${uhr(l.zeit)}: ${l.text}`:`Um ${uhr(l.zeit)} nicht verschickt. ${l.text}`}
const haStand=()=>s.ha.verbunden?"Verbunden. Die Geräte erscheinen dort von selbst.":s.ha.an?s.ha.fehler||"Verbindet sich …":"Home Assistant legt die Geräte von selbst an und merkt auch, wenn der Rechner ausfällt.";
function zeige(){
  const feld=(n,t,da)=>`<label>${t}<input name="${n}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40" placeholder="${da?"gespeichert":"30 Zeichen"}"></label>`;
  form.innerHTML=`<label class="wahl"><input type="checkbox" name="an"${s.an?" checked":""}><span>Mitteilungen über Pushover senden<small>Auch wenn keine Seite von Waid offen ist. Der Rechner braucht Internet.</small></span></label>
    <div class="felder">${feld("nutzer","Benutzerschlüssel (User Key)",s.nutzer)}${feld("token","App-Token (API Token)",s.token)}</div>
    <h3>Ereignisse</h3><p>Still meldet sich ohne Ton. Wichtig kommt auch durch die Ruhezeit von Pushover. Dringend wiederholt sich jede Minute, bis du bestätigst, höchstens eine Stunde.</p>
    <div>${s.ereignisse.map(e=>`<label class="art"><span>${sicher(e.name)}<small>${sicher(e.hilfe)}</small></span><select name="art-${e.id}">${Object.entries(TYPEN).map(([w,n])=>`<option value="${w}"${w===e.typ?" selected":""}>${n}</option>`).join("")}</select></label>`).join("")}</div>
    <h3>Home Assistant</h3><label class="wahl"><input type="checkbox" name="haan"${s.ha.an?" checked":""}><span>Zustand über MQTT melden<small>${sicher(haStand())}</small></span></label>
    <div class="felder"><label>Adresse des MQTT-Brokers<input name="hahost" value="${sicher(s.ha.host)}" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200" placeholder="IP-Adresse oder Name"></label><label>Port<input name="haport" value="${s.ha.port}" inputmode="numeric" maxlength="5"></label><label>MQTT-Benutzer<input name="hanutzer" value="${sicher(s.ha.nutzer)}" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200"></label><label>MQTT-Passwort<input name="hapasswort" type="password" autocomplete="new-password" maxlength="200" placeholder="${s.ha.passwort?"gespeichert":""}"></label></div>`;
  geaendert=false;sag(zuletzt());knoepfe()}
async function tu(d,text,fertig){
  if(laeuft)return;laeuft=true;klage("");sag(text);knoepfe();
  try{await ruf(d);if(!d.test)zeige();sag(fertig)}catch(e){klage(e.message);sag("")}
  finally{laeuft=false;knoepfe()}}
function sichern(){const f=new FormData(form),arten={};for(const e of s.ereignisse)arten[e.id]=f.get("art-"+e.id);
  return tu({an:f.has("an"),nutzer:f.get("nutzer").trim(),token:f.get("token").trim(),arten,ha:{an:f.has("haan"),host:f.get("hahost").trim(),port:Number(f.get("haport"))||0,nutzer:f.get("hanutzer").trim(),passwort:f.get("hapasswort")}},"Wird gespeichert …",`Gespeichert. Pushover ist ${f.has("an")?"an":"aus"}, Home Assistant ist ${f.has("haan")?"an":"aus"}.`)}
const TUN={zu:()=>fenster.close(),sichern,test:()=>tu({test:true},"Wird verschickt …","Testnachricht verschickt. Sie sollte gleich ankommen.")};
fenster.addEventListener("click",e=>{const b=e.target.closest("[data-mt]");if(b)TUN[b.dataset.mt]()});
form.addEventListener("input",()=>{if(!geaendert){geaendert=true;sag("Noch nicht gespeichert.");knoepfe()}});
form.addEventListener("submit",e=>{e.preventDefault();sichern()});
return{oeffne(){s=null;klage("");form.innerHTML="";sag("Lese Einstellungen …");knoepfe();if(!fenster.open)fenster.showModal();
  Promise.resolve().then(()=>ruf()).then(zeige).catch(()=>{klage("Waid antwortet nicht.");sag("")})}}
})();
