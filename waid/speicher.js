// SPDX-License-Identifier: GPL-3.0-only
/* Speicherziel: Fenster über der Session. SD-Karte, USB-Stick oder intern, dazu Auswerfen und die Protokolle.
   Die Arbeit macht waid/speicher_helfer.py auf dem Rechner. Baut auf gemeinsam.js auf. */
const SPEICHER=(()=>{
const fenster=$("#speicherfenster"),NAMEN={sd:"SD-Karte",usb:"USB-Stick",intern:"Intern"},MIT={sd:"die SD-Karte",usb:"den USB-Stick",intern:"das interne Laufwerk"};
let s={da:false},um=0,wahl=null,laeuft="",falsch="",gut="";
const gb=b=>b>=995e9?komma(b/1e12)+" TB":komma(b/1e9,b<1e10?1:0)+" GB",jetzt=()=>s.ziele&&s.ziele[s.aktiv];
async function ruf(was){
  if(PROBE)s=ws.speicher(was);
  else{const r=await fetch("/speicher",was?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({was})}:{cache:"no-store"}),d=await r.json().catch(()=>({}));
    if(d.da!==undefined)s=d;if(!r.ok)throw Error(d.fehler||"Waid hat die Anfrage nicht angenommen.")}
  um=Date.now()}
/* Warum gerade nicht gewechselt oder ausgeworfen werden darf, und was zu tun ist. Der Server prüft es noch einmal. */
function sperre(){
  if(sequenz())return"Eine Sequenz läuft noch. Erst die Sequenz beenden.";
  if(busy(KAM))return"Die Kamera arbeitet noch. Erst die Aufnahme beenden.";
  if(busy(GUI))return"Das Guiding läuft noch und schreibt sein Protokoll. Erst das Guiding beenden.";
  return""}
function bilder(frei){const w=zahl(KAM,"CCD_FRAME","WIDTH"),h=zahl(KAM,"CCD_FRAME","HEIGHT"),n=Math.floor(frei/(w*h*2));return n>0?", reicht für etwa "+(n>=200?Math.round(n/100)*100:n).toLocaleString("de-DE")+" Bilder":""}
function text(a){
  const z=s.ziele[a];if(!z.da)return"Nicht gesteckt";
  if(z.problem)return z.problem;
  const platz=z.frei==null?gb(z.groesse)+" groß":`${gb(z.frei)} von ${gb(z.groesse)} frei${bilder(z.frei)}`;
  return(z.ausgeworfen?"Ausgeworfen, kann entnommen werden. ":"")+(z.name?z.name+", ":"")+platz}
function zeige(){
  if(!fenster.open)return;
  const f=$("#speicherfehler"),z=$("#speicherziele"),sp=sperre(),aktiv=s.aktiv,meldung=falsch||s.verloren&&verlust()||s.fehler||"";
  f.hidden=!meldung;f.textContent=meldung;
  if(!s.da){z.innerHTML="<p>Waid findet hier keinen Bilderordner von INDIGO. Waid muss dafür als Dienst auf dem INDIGO-Rechner laufen.</p>";$("#speicherhinweis").textContent="";
    $("#speicherknoepfe").innerHTML='<button type="button" data-sp="zu">Schließen</button>';return}
  if(wahl===null||!s.ziele[wahl].da||s.ziele[wahl].problem)wahl=s.ziele[aktiv]?aktiv:"intern";
  const neu=Object.keys(NAMEN).map(a=>{const x=s.ziele[a],aus=!x.da||!!x.problem;
    return`<label class="wahl${aus?" aus":""}"><input type="radio" name="ziel" value="${a}"${a===wahl?" checked":""}${aus||laeuft?" disabled":""}><span>${NAMEN[a]}${a===aktiv?' <b class="z ok">wird benutzt</b>':""}<small>${sicher(text(a))}</small></span></label>`}).join("")
    +`<label class="wahl"><input type="checkbox" name="protokolle"${s.protokolle?" checked":""}${laeuft?" disabled":""}><span>Protokolle mitspeichern<small>Guiding, INDIGO, Waid und Systemmeldungen, getrennt im Ordner „logs“</small></span></label>`;
  if(z.dataset.stand!==neu){z.dataset.stand=neu;z.innerHTML=neu}
  // Der Grund steht direkt über den Knöpfen, damit ein grauer Knopf nie ohne Erklärung bleibt.
  const h=$("#speicherhinweis"),weg=aktiv in NAMEN&&aktiv!=="intern";
  h.textContent=laeuft||(sp?(weg?"Auswerfen gesperrt: ":"Wechseln gesperrt: ")+sp:gut||(weg?"Vor dem Abziehen immer auswerfen.":"Es ist nichts eingehängt, INDIGO speichert intern."));h.className=sp&&!laeuft?"warn":"";
  const k=(t,n,aus,c="")=>`<button type="button" data-sp="${t}" class="${c}"${aus?" disabled":""}>${n}</button>`,
    kn=k("zu","Schließen")+k("aus",weg?NAMEN[aktiv]+" auswerfen":"Auswerfen",!weg||sp||laeuft)+k("nimm","Hier speichern",wahl===aktiv||sp||laeuft,"haupt"),p=$("#speicherknoepfe");
  if(p.dataset.stand!==kn){p.dataset.stand=kn;p.innerHTML=kn}}
const verlust=()=>`${NAMEN[s.verloren.medium]} um ${uhr(s.verloren.zeit)} ausgefallen oder abgezogen. INDIGO speichert jetzt intern.`;
async function tu(was,text,fertig=""){
  if(laeuft)return;laeuft=text;falsch=gut="";zeige();
  try{await ruf(was);gut=fertig}catch(e){falsch=e.message}
  finally{laeuft="";wahl=null;zeige();plane()}}
const TUN={zu:()=>fenster.close(),
  aus:()=>{const n=NAMEN[s.aktiv];return tu("auswerfen",n+" wird ausgeworfen. Noch nicht abziehen …",n+" kann jetzt entnommen werden. INDIGO speichert solange intern.")},
  nimm:()=>tu(wahl,"Wird umgestellt …","INDIGO speichert jetzt auf "+MIT[wahl]+".")};
fenster.addEventListener("click",e=>{const b=e.target.closest("[data-sp]");if(b)TUN[b.dataset.sp]()});
fenster.addEventListener("change",e=>{const i=e.target;if(i.name==="ziel"){wahl=i.value;falsch=gut="";zeige()}
  else if(i.name==="protokolle")tu(i.checked?"protokolle-an":"protokolle-aus","Wird umgestellt …",i.checked?"Protokolle werden mitgespeichert.":"Protokolle werden nicht mehr mitgespeichert.")});
fenster.addEventListener("submit",e=>e.preventDefault());
setInterval(()=>{if(!sichtbar()||laeuft||Date.now()-um<(fenster.open?2900:15e3))return;um=Date.now();ruf().then(()=>{zeige();plane()}).catch(()=>{})},1000);
return{zeige,
  oeffne(){wahl=null;falsch=gut="";if(!fenster.open)fenster.showModal();zeige();ruf("anwenden").catch(()=>ruf()).catch(()=>{}).then(zeige)},
  /* Freier Platz in MB: vom Speicherziel, sonst was INDIGO meldet. INDIGO misst nach einem Wechsel erst beim nächsten Bild neu. */
  frei(){const z=jetzt();return z&&z.frei!=null?z.frei/1048576:zahl(KAM,"AGENT_IMAGER_DISK_USAGE","FREE")},
  name:()=>s.da&&NAMEN[s.aktiv]||"",
  kurz:()=>s.da&&{sd:" (SD)",usb:" (USB)",intern:" (Intern)"}[s.aktiv]||"",
  alarme(){const z=jetzt();return!s.da?[]:[...(s.verloren?[verlust()]:[]),...(z&&z.problem?[NAMEN[s.aktiv]+": "+z.problem]:[]),...(s.fehler&&!s.verloren?[s.fehler]:[])]}}
})();
