// SPDX-License-Identifier: GPL-3.0-only
/* Powerbox: Ausgänge, Heizbänder und USB schalten. Geschaltet wird sofort, Ausschalten von Strom und USB fragt vorher nach.
   S.boxnamen: {"AUX_POWER_OUTLET/OUTLET_1":"Kamera", …}, liegt auf dem Server. Baut auf gemeinsam.js auf. */
const STROM=(()=>{
const fenster=$("#boxfenster"),liste=$("#boxliste"),OUT="AUX_POWER_OUTLET",HEIZ="AUX_HEATER_OUTLET",USB="AUX_USB_PORT",TAU="AUX_DEW_CONTROL";
const NAMEN={[OUT]:["POWER_OUTLET_NAME_","Ausgang"],[HEIZ]:["HEATER_OUTLET_NAME_","Heizband"],[USB]:["USB_PORT_NAME_","USB"]};
const FEST={[OUT+"/OUTLET_7"]:"Regelbar 3–12 V",[OUT+"/OUTLET_8"]:"Regelbar 12–24 V",[OUT+"/OUTLET_9"]:"Relais"};
let tauft=false,laeuft=false,falsch="",bau="";
const box=()=>GERAETE.box(),plaetze=p=>Object.keys((eig(box(),p)||{items:{}}).items);
const werk=(p,i)=>FEST[p+"/"+i]||NAMEN[p][1]+" "+i.replace(/\D/g,"");
/* Eigener Name aus Waid, sonst einer aus INDIGO, sonst die Nummer. */
function name(p,i){const n=wert(box(),"AUX_OUTLET_NAMES",NAMEN[p][0]+i.replace(/\D/g,""));return(S.boxnamen||{})[p+"/"+i]||(n&&!/^(Outlet|Heater|Port) #\d+$/.test(n)?n:werk(p,i))}
const volt=()=>zahl(box(),"AUX_INFO","VOLTAGE"),leer=()=>volt()<9; // ohne Netzteil misst die Box nur einen Rest
function werte(){
  const b=box(),a=zahl(b,"AUX_INFO","CURRENT"),t=zahl(b,"AUX_WEATHER","TEMPERATURE"),f=zahl(b,"AUX_WEATHER","HUMIDITY"),d=zahl(b,"AUX_WEATHER","DEWPOINT"),luft=f>0;
  return[!isNaN(volt())&&[komma(volt())+" V","Eingang",leer()?"schlecht":""],!isNaN(a)&&[komma(a)+" A","Strom"],luft&&[komma(t)+" °C","Luft"],luft&&[komma(f,0)+" %","Feuchte"],luft&&[komma(d)+" °C","Taupunkt"]].filter(Boolean)}
const weg=()=>!offen?"Keine Verbindung zu INDIGO.":!box()?"Die Powerbox ist nicht verbunden.":"";
/* Strom und USB bleiben während der Arbeit, wie sie sind. Die Heizbänder gehen immer. */
const sperre=()=>weg()||(nimmtAuf()||busy(KAM)||busy(GUI)||KAL.haengt()||paMisst()||misst()||PA.schleife||fokusFaehrt()||MONT.text()?"Die Geräte arbeiten gerade. Strom und USB lassen sich danach schalten, die Heizbänder jederzeit.":"");
function schalter(p,i,zu){
  const an=wert(box(),p,i)===true,last=p===OUT&&wert(box(),"AUX_POWER_OUTLET_STATE",i)==="Alert",v=zahl(box(),"AUX_VARIABLE_POWER_OUTLET",i),a=zahl(box(),"AUX_POWER_OUTLET_CURRENT",i);
  return`<button type="button" role="switch" aria-checked="${an}" data-p="${p}" data-i="${i}"${zu?" disabled":""} class="${last?"last":""}"><span>${sicher(name(p,i))}</span><b>${last?"Überlast":an?"An":"Aus"}${!last&&v>0?`, ${komma(v,0)} V`:""}${!last&&an&&a>=0?`, ${komma(a)} A`:""}</b></button>`}
function heizung(i,zu){const v=Math.round(zahl(box(),HEIZ,i)),l=[0,10,20,30,40,50,60,70,80,90,100];if(!l.includes(v)&&!isNaN(v))l.push(v);l.sort((a,b)=>a-b);
  return`<label>${sicher(name(HEIZ,i))}<select data-heiz="${i}"${zu?" disabled":""}>${l.map(x=>`<option value="${x}"${x===v?" selected":""}>${x?x+" %":"Aus"}</option>`).join("")}</select></label>`}
const taufe=(p,i)=>`<label>${werk(p,i)}<input data-taufe="${p}/${i}" maxlength="24" value="${sicher((S.boxnamen||{})[p+"/"+i]||"")}" placeholder="${sicher(name(p,i))}"></label>`;
function zeige(){
  if(!fenster.open)return;
  const w=weg(),sp=sperre(),auto=wert(box(),TAU,"AUTOMATIC")===true;$("#boxtitel").textContent=box()||"Powerbox";
  setze($("#boxwerte"),w?"":werte().map(([a,t,k])=>zeile(a,t,k)).join(""));
  const teil=(t,p,f)=>{const l=plaetze(p);return l.length?`<h3>${t}</h3><div class="felder">${l.map(f).join("")}</div>`:""};
  /* Beim Benennen steht das Feld still, sonst verlöre man die Eingabe. */
  if(!tauft||bau!=="taufe"){bau=tauft?"taufe":"";setze(liste,w?"":teil("Strom",OUT,i=>tauft?taufe(OUT,i):schalter(OUT,i,!!sp||laeuft))
    +teil("Heizbänder",HEIZ,i=>tauft?taufe(HEIZ,i):heizung(i,laeuft||auto))+(!tauft&&eig(box(),TAU)?`<label class="haken"><input type="checkbox" id="boxtau"${auto?" checked":""}${laeuft?" disabled":""}> Heizbänder selbst nach dem Taupunkt regeln</label>`:"")
    +teil("USB",USB,i=>tauft?taufe(USB,i):schalter(USB,i,!!sp||laeuft)))}
  const f=$("#boxfehler"),h=$("#boxhinweis");f.hidden=!falsch;f.textContent=falsch;
  h.textContent=tauft?"Leere Felder behalten ihren bisherigen Namen.":laeuft?"Wird geschaltet …":sp||(leer()?`Am Eingang liegen nur ${komma(volt())} V an. Ohne Netzteil liefern die Ausgänge keinen Strom.`:"Geschaltet wird sofort.");h.className=!tauft&&!laeuft&&(sp||leer())?"warn":"";
  const n=$("#boxname");n.textContent=tauft?"Namen speichern":"Benennen";n.className=tauft?"haupt":"";n.disabled=!!w||!standDa;$("#boxzu").textContent=tauft?"Abbrechen":"Schließen"}
async function tuBox(f){if(laeuft)return;laeuft=true;falsch="";zeige();try{await f()}catch(e){falsch=e.message}laeuft=false;zeige();plane()}
function schalteUm(p,i){
  const b=box(),an=wert(b,p,i)===true,los=()=>tuBox(()=>{const s=sperre();if(s)throw Error(s);if(box()!==b)throw Error("Die Powerbox ist nicht mehr verbunden.");return schreibe("Switch",b,p,{[i]:!an})});
  if(!an)return los();
  frage(`„${name(p,i)}“ ausschalten?`,(p===USB?"Das Gerät an diesem Anschluss verliert die Verbindung.":"Das Gerät an diesem Ausgang verliert sofort den Strom.")+(p===OUT&&wert(KAM,"CCD_COOLER","ON")===true?" Die Kamera wird gerade gekühlt. Hängt sie hier, erst aufwärmen.":"")+" Der Rechner selbst darf nicht daran hängen.","Ausschalten",los)}
liste.addEventListener("click",e=>{const b=e.target.closest("button[data-p]");if(b)schalteUm(b.dataset.p,b.dataset.i)});
liste.addEventListener("change",e=>{const x=e.target,b=box();
  if(x.dataset.heiz){const v=Number(x.value);tuBox(()=>zahlSetzen(b,HEIZ,{[x.dataset.heiz]:v}))}
  else if(x.id==="boxtau"){const an=x.checked;tuBox(()=>schalte(b,TAU,an?"AUTOMATIC":"MANUAL"))}});
$("#boxname").onclick=()=>{
  if(tauft){const n={...S.boxnamen};for(const e of liste.querySelectorAll("[data-taufe]")){const v=e.value.trim();if(v)n[e.dataset.taufe]=v;else delete n[e.dataset.taufe]}speichere({boxnamen:n})}
  tauft=!tauft;zeige()};
$("#boxzu").onclick=()=>{if(tauft){tauft=false;zeige()}else fenster.close()};
fenster.addEventListener("submit",e=>e.preventDefault());fenster.addEventListener("close",()=>{tauft=false});
return{zeige,leer,oeffne(){tauft=false;falsch=bau="";if(!fenster.open)fenster.showModal();zeige()}}
})();
