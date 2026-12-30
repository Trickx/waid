// SPDX-License-Identifier: GPL-3.0-only
/* Zugang: Passwortschutz für Waid ein- und ausschalten. Geprüft wird auf dem Rechner (waid/zugang.py). Baut auf gemeinsam.js auf. */
const ZUGANG=(()=>{
const fenster=$("#zugfenster"),form=$("#zugform");let an=null,laeuft=false,probe=false;
async function ruf(d){
  if(PROBE){if(d)probe=d.neu!==null;an=probe;return}
  const r=await fetch("/zugang",d?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)}:{cache:"no-store"}),x=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(x.fehler||"Waid hat die Anfrage nicht angenommen.");an=x.an}
const sag=t=>{fest($("#zughinweis")).text=t},klage=t=>{$("#zugfehler").hidden=!t;fest($("#zugfehler")).text=t};
function knoepfe(){$("#zugja").textContent=an?"Ändern":"Einschalten";$("#zugaus").hidden=!an;for(const b of[$("#zugja"),$("#zugaus")])b.disabled=laeuft||an===null}
function zeige(){
  const feld=(n,t,a)=>`<label>${t}<input name="${n}" type="password" autocomplete="${a}" maxlength="200"></label>`;
  form.innerHTML=`<p>${an?"Waid fragt jedes Gerät einmal nach dem Passwort.":"Zurzeit kann jeder im selben Netz Waid öffnen und bedienen."}</p><div class="felder">${an?feld("alt","Jetziges Passwort","current-password"):""}${feld("neu","Neues Passwort, ab 8 Zeichen","new-password")}${feld("noch","Neues Passwort wiederholen","new-password")}</div>
    <p>Geschützt ist nur Waid. INDIGO selbst, also A1 und das Control Panel, bleibt im selben Netz ohne Passwort erreichbar.</p><p>Das Passwort geht unverschlüsselt durchs Netz. Nimm keines, das du woanders benutzt.</p>`;knoepfe()}
async function sende(d,text){
  if(laeuft)return;laeuft=true;klage("");sag("Einen Moment …");knoepfe();
  try{await ruf(d);zeige();sag(text)}catch(e){klage(e.message);sag("")}finally{laeuft=false;knoepfe()}}
const w=n=>form.elements[n]?form.elements[n].value:undefined;
function sichern(){if(an===null)return;if(w("neu").length<8)return klage("Das neue Passwort braucht mindestens 8 Zeichen.");if(w("neu")!==w("noch"))return klage("Die beiden neuen Passwörter sind verschieden.");
  sende({alt:w("alt"),neu:w("neu")},an?"Geändert. Andere Geräte müssen sich neu anmelden.":"Eingeschaltet. Andere Geräte müssen sich jetzt anmelden.")}
$("#zugzu").onclick=()=>fenster.close();$("#zugja").onclick=sichern;form.onsubmit=e=>{e.preventDefault();sichern()};
$("#zugaus").onclick=()=>w("alt")?sende({alt:w("alt"),neu:null},"Ausgeschaltet. Waid ist wieder ohne Passwort erreichbar."):klage("Zum Ausschalten bitte das jetzige Passwort eintragen.");
fenster.addEventListener("close",()=>{form.innerHTML=""});
return{oeffne(){an=null;klage("");form.innerHTML="";sag("Lese Einstellungen …");knoepfe();if(!fenster.open)fenster.showModal();ruf().then(()=>{zeige();sag("")}).catch(()=>{klage("Waid antwortet nicht.");sag("")})}}
})();
