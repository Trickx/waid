// SPDX-License-Identifier: GPL-3.0-only
/* Geräteseite: je Gerät eine Kachel am festen Platz. Verglichen wird mit dem Setup, das sich Waid auf Knopfdruck merkt.
   Der Knopf „Setup merken“ ist zurzeit auskommentiert, hier und in session.html.
   S.geraete: {kamera:"Name in INDIGO", …}, leer heißt: wird nicht benutzt. Baut auf gemeinsam.js auf. */
const GERAETE=(()=>{
const BOX=1<<18; // INDIGO_INTERFACE_AUX_POWERBOX
/* S.kacheln: {weg:[Plätze ohne Kachel], dazu:[Namen weiterer Geräte mit Kachel]}. Ein ausgeblendetes Gerät bleibt verbunden, Waid zeigt und prüft es nur nicht. */
const ART=[
  {id:"kamera",n:"Kamera",g:KAM,p:"FILTER_CCD_LIST",muss:1,bild:"M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 100 7 3.5 3.5 0 000-7z",wert(){const t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),b=zahl(KAM,"CCD_INFO","WIDTH");return!isNaN(t)?komma(t)+" °C":b>0?b+" × "+zahl(KAM,"CCD_INFO","HEIGHT"):""}},
  {id:"fokus",n:"Fokussierer",g:KAM,p:"FILTER_FOCUSER_LIST",muss:1,bild:"M12 4v3M12 17v3M4 12h3M17 12h3M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z",wert(){const x=zahl(KAM,"FOCUSER_POSITION","POSITION");return isNaN(x)?"":"Position "+Math.round(x)}},
  {id:"montierung",n:"Montierung",g:MON,p:"FILTER_MOUNT_LIST",muss:1,bild:"M5 9l12-5 2 4-12 5zM12 12v3M12 15l-5 6M12 15l5 6",name(x){const m=wert(MON,"MOUNT_INFO","MODEL");return m&&!/^(unknown|n\/a)$/i.test(m)?m:x},wert:()=>MONT.faehrt()?"Fährt":geparkt()?"Geparkt":wert(MON,"MOUNT_TRACKING","ON")===true?"Führt nach":"Steht"},
  {id:"leitkamera",n:"Guiding-Kamera",g:GUI,p:"FILTER_CCD_LIST",muss:1,bild:"M12 5a7 7 0 100 14 7 7 0 000-14zM12 2v6M12 16v6M2 12h6M16 12h6",wert(){const b=zahl(GUI,"CCD_INFO","WIDTH");return busy(GUI)?"Guiding läuft":b>0?b+" × "+zahl(GUI,"CCD_INFO","HEIGHT"):""}},
  {id:"ausgang",n:"Guiding-Ausgang",g:GUI,p:"FILTER_GUIDER_LIST",muss:1,bild:"M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3",name:x=>x.replace(/ \(guider\)$/,""),wert(x){return x===gewaehlt(GUI,"FILTER_CCD_LIST")+" (guider)"?"Über die Guiding-Kamera":x===gewaehlt(MON,"FILTER_MOUNT_LIST")+" (guider)"?"Über die Montierung":""}},
  {id:"rad",n:"Filterrad",g:KAM,p:"FILTER_WHEEL_LIST",bild:"M4 5h16l-6 7v7l-4-2v-5z",wert:()=>filterJetzt()&&"Filter "+filterJetzt()},
  {id:"box",n:"Powerbox",box:1,bild:"M9 3v5M15 3v5M6 8h12v4a6 6 0 01-12 0zM12 18v3",wert(x){const u=zahl(x,"AUX_INFO","VOLTAGE");return isNaN(u)?"":u<9?"Kein Strom am Eingang":komma(u)+" V"}},
  {id:"speicher",n:"Speicherziel",bild:"M7 3h8l4 4v14H7zM10 3v5M13 3v5"}];
const knopf=(id,n,name)=>`<button type="button" data-geraet="${id}" data-name="${sicher(n)}"${nimmtAuf()?" disabled":""}>${sicher(name)}</button>`;
const boxen=()=>Object.keys(G).filter(g=>zahl(g,"INFO","DEVICE_INTERFACE")&BOX);
/* Was INDIGO zu diesem Platz weiß: alle Geräte zur Auswahl, das benutzte und der Zustand. */
function lage(a){
  if(a.box){const l=boxen(),ist=l.find(g=>wert(g,"CONNECTION","CONNECTED")===true&&eig(g,"CONNECTION").state!=="Alert"),st=s=>l.some(g=>(eig(g,"CONNECTION")||{}).state===s);return{da:true,l,ist,busy:st("Busy"),alert:st("Alert")}}
  const x=eig(a.g,a.p);return x?{da:true,l:Object.keys(x.items).filter(n=>n!=="NONE"),ist:gewaehlt(a.g,a.p),busy:x.state==="Busy",alert:x.state==="Alert"}:{da:false,l:[]}}
/* Weitere Geräte: alles, was INDIGO kennt und das keinen festen Platz hat. Die Art steht als Bitmuster in INFO. */
const SORTE=[[1<<12,"Rotator"],[1<<5,"Kuppel"],[1<<20,"Staubdeckel"],[1<<21,"Flatfieldbox"],[1<<22,"Wetter"],[1<<19,"Himmelshelligkeit"],[1<<17,"Auslöser"],[1<<16,"Handsteuerung"],[1<<23,"Schaltausgänge"],[1<<18,"Powerbox"],[1<<6,"GPS"],[1<<8,"Adaptive Optik"],[1<<9,"Polausrichtung"],[1<<1,"Kamera"],[1<<3,"Fokussierer"],[1<<4,"Filterrad"],[1<<2,"Guiding-Ausgang"],[1,"Montierung"]];
const sorte=n=>{const b=zahl(n,"INFO","DEVICE_INTERFACE");return(SORTE.find(([x])=>b&x)||[0,"Gerät"])[1]};
const weg=()=>(S.kacheln||{}).weg||[],dazu=()=>(S.kacheln||{}).dazu||[];
function andere(){const fest=new Set(ART.filter(a=>a.id!=="speicher").map(a=>lage(a).ist));return Object.keys(G).filter(g=>eig(g,"INFO")&&eig(g,"CONNECTION")&&!/ Agent( |$)/.test(g)&&!fest.has(g)).sort()}
const platz=id=>id.startsWith("x:")?{id,n:sorte(id.slice(2)),extra:id.slice(2),bild:"M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"}:ART.find(a=>a.id===id);
/* S.gesehen merkt sich je Platz das zuletzt verbundene Gerät. Fehlt es, ohne dass es hier deaktiviert wurde (S.aus), hat es jemand anders getrennt oder das Kabel ist ab. */
let trennt="";
function merkeGesehen(){
  if(!standDa||trennt)return;const g={...S.gesehen},w={...S.aus};let neu=false;
  for(const a of ART){if(a.id==="speicher")continue;const x=lage(a);if(!x.ist||x.busy||x.alert)continue;if(g[a.id]!==x.ist){g[a.id]=x.ist;neu=true}if(w[a.id]){delete w[a.id];neu=true}}
  if(neu)speichere({gesehen:g,aus:w})}
/* Eine Kachel: s Zustand, k kurzer Zustand, name, u zweite Zeile, wahl Geräte zum Anbieten, ab Gerät zum Deaktivieren. */
function kachel(a){
  if(a.extra){const n=a.extra,c=eig(n,"CONNECTION"),an=wert(n,"CONNECTION","CONNECTED")===true,tun=`<button type="button" data-geraet="${sicher(a.id)}"${nimmtAuf()?" disabled":""}>Verbinden</button>`;
    if(!c)return{s:"nein",k:"Nicht gefunden",name:n,u:"Kabel prüfen"};
    if(c.state==="Busy")return{s:"offen",k:an?"Verbindet …":"Trennt …",name:n,u:""};
    if(c.state==="Alert")return{s:"nein",k:"Meldet einen Fehler",name:n,u:"Kabel prüfen",kn:tun};
    return an?{s:"ok",k:"Verbunden",name:n,u:"",ab:n}:{s:"weg",k:"Nicht verbunden",name:n,u:"",kn:tun}}
  if(a.id==="speicher"){const n=SPEICHER.name(),f=SPEICHER.frei(),al=SPEICHER.alarme();
    return{s:al.length?"nein":n?"ok":"weg",k:al.length?"Problem":n?"Bereit":"Nicht bekannt",name:n||"–",u:f>0?komma(f/1024,f<10240?1:0)+" GB frei":"",kn:al.length?`<button type="button" data-geraet="speicher">Ansehen</button>`:""}}
  const x=lage(a),soll=(S.geraete||{})[a.id],name=n=>a.name?a.name(n):n,andere=a.id==="kamera"?gewaehlt(GUI,a.p):a.id==="leitkamera"?gewaehlt(KAM,a.p):null,
    frei=soll&&x.l.includes(soll)?[soll]:x.l.filter(n=>n!==andere);
  if(NULLEN.aktiv()&&(a.id==="montierung"||a.id==="ausgang"&&!x.ist))return{s:"offen",k:"Startet neu",name:soll||"–",u:"",kn:a.id==="montierung"?`<button type="button" data-geraet="neustart">Fortsetzen</button>`:""};
  if(!x.da)return a.muss||soll?{s:"nein",k:"Nicht gefunden",name:soll||"–",u:a.g+" fehlt"}:{s:"weg",k:"Nicht benutzt",name:"–",u:""};
  if(x.busy)return{s:"offen",k:trennt===a.id?"Trennt …":"Verbindet …",name:x.ist?name(x.ist):soll||"–",u:""};
  if(x.ist&&!x.alert){
    if(a.id==="leitkamera"&&x.ist===andere)return{s:"nein",k:"Ist die Aufnahmekamera",name:name(x.ist),u:"",wahl:frei,ab:x.ist};
    if(soll&&soll!==x.ist)return{s:"warn",k:"Anderes Gerät",name:name(x.ist),u:x.l.includes(soll)?"":soll+" fehlt",wahl:x.l.includes(soll)?[soll]:[]};
    return{s:"ok",k:"Verbunden",name:name(x.ist),u:a.wert(x.ist)||"",ab:x.ist}}
  const aus=(S.aus||{})[a.id],war=soll||(S.gesehen||{})[a.id]||(x.alert&&frei.length===1?frei[0]:"");
  if(aus)return{s:"weg",k:"Deaktiviert",name:name(aus),u:"",aus,kn:`<button type="button" data-geraet="${a.id}" data-an="1"${nimmtAuf()?" disabled":""}>Aktivieren</button>`};
  if(war&&!x.l.includes(war))return{s:"nein",k:"Nicht gefunden",name:name(war),u:"Kabel prüfen",ab:war};
  if(war)return{s:"nein",k:"Getrennt",name:name(war),u:"",wahl:[war],ab:war};
  if(x.alert)return{s:"nein",k:"Meldet einen Fehler",name:x.ist?name(x.ist):"–",u:"Kabel prüfen",wahl:frei};
  if(soll===""||!x.l.length&&!a.muss)return{s:"weg",k:"Nicht benutzt",name:"–",u:""};
  if(!frei.length)return{s:"nein",k:"Nicht gefunden",name:"–",u:"Kabel prüfen"};
  return{s:a.muss?"nein":"warn",k:a.box?"Nicht verbunden":"Nicht gewählt",name:frei.length===1?frei[0]:frei.length+" gefunden",u:"",wahl:frei}}
const alle=()=>[...ART.filter(a=>!weg().includes(a.id)),...dazu().filter(n=>!ART.some(a=>a.id!=="speicher"&&lage(a).ist===n)).map(n=>platz("x:"+n))].map(a=>({a,...kachel(a)}));
const jetzt=()=>Object.fromEntries(ART.filter(a=>a.id!=="speicher").map(a=>[a.id,lage(a).ist||""]));
const neu=()=>{const j=jetzt(),s=S.geraete;return!s||Object.keys(j).some(k=>j[k]!==s[k])};
/* Für das Feld in der oberen Leiste: Text und Farbe. */
function kurz(){merkeGesehen();const v=alle(),l=v.filter(x=>x.s!=="weg"),ok=l.filter(x=>x.s==="ok").length,aus=v.some(x=>x.aus&&x.a.muss);return[ok===l.length&&!aus?"Alle "+ok:ok+" von "+(l.length+v.filter(x=>x.aus).length),l.some(x=>x.s==="nein")?"schlecht":ok<l.length||aus?"mittel":"gut"]}
const ZEICHEN={ok:"✓",warn:"!",nein:"✕",offen:"…",weg:"–"};
function nimm(id,name){
  if(id==="speicher")return SPEICHER.oeffne();if(id==="neustart")return NULLEN.oeffne();
  if(nimmtAuf())throw Error("Während der Aufnahme lassen sich Geräte nicht wechseln.");
  const a=platz(id);return a.box||a.extra?schreibe("Switch",a.extra||name,"CONNECTION",{CONNECTED:true}):schalte(a.g,a.p,name)}
/* Ein deaktiviertes Gerät ist in INDIGO getrennt und zählt nicht als Fehler, bis es wieder aktiviert wird. */
async function aktiviere(id){
  if(nimmtAuf())throw Error("Während der Aufnahme lassen sich Geräte nicht wechseln.");
  const a=ART.find(x=>x.id===id),n=(S.aus||{})[id],w={...S.aus};delete w[id];
  if(lage(a).l.includes(n))await nimm(id,n);await speichere({aus:w,gesehen:{...S.gesehen,[id]:n}})}
function hindert(a){
  if(nimmtAuf()||sequenz())return"Während der Aufnahme lassen sich Geräte nicht deaktivieren.";
  if(a.id==="kamera"&&wert(KAM,"CCD_COOLER","ON")===true)return"Die Kamera wird noch gekühlt. Erst im Schritt Aufnahme aufwärmen, dann deaktivieren.";
  if((a.id==="leitkamera"||a.id==="ausgang"||a.id==="montierung")&&busy(GUI))return"Das Guiding läuft noch. Erst stoppen, dann deaktivieren.";
  if(a.id==="montierung"&&MONT.faehrt())return"Die Montierung fährt noch.";
  if((a.id==="kamera"||a.id==="fokus"||a.id==="rad")&&busy(KAM))return"Die Kamera arbeitet noch.";
  return""}
function deaktiviere(id,n){
  const a=platz(id),h=hindert(a);if(h)throw Error(h);
  if(a.extra)return frage(a.n+" trennen?",n+" wird in INDIGO getrennt.","Trennen",()=>tu(async()=>{const h=hindert(a);if(h)throw Error(h);await schreibe("Switch",n,"CONNECTION",{DISCONNECTED:true})}));
  frage(a.n+" deaktivieren?",(a.name?a.name(n):n)+" wird in INDIGO getrennt und bleibt aus, bis du auf „Aktivieren“ tippst."+(id==="montierung"&&!geparkt()?"\nDie Montierung ist nicht geparkt.":id==="box"?"\nDie Ausgänge schaltet Waid dabei nicht um.":""),"Deaktivieren",()=>tu(async()=>{
    const h=hindert(a);if(h)throw Error(h);trennt=id;
    try{if(lage(a).ist)await(a.box?schreibe("Switch",n,"CONNECTION",{DISCONNECTED:true}):schalte(a.g,a.p,"NONE"));await speichere({aus:{...S.aus,[id]:n}})}finally{trennt="";plane()}}))}
function merke(){
  const j=jetzt(),da=ART.filter(a=>j[a.id]),weg=ART.filter(a=>j[a.id]==="");
  return frage("Dieses Setup merken?","Waid vergleicht künftig mit diesen Geräten:\n"+da.map(a=>a.n+": "+j[a.id]).join("\n")+(weg.length?"\n\nNicht benutzt: "+weg.map(a=>a.n).join(", "):""),"Merken",()=>speichere({geraete:j}))}
const feld=$("#geraete"),gitter=$("#geraeteliste");
/* Welche Geräte eine Kachel haben. Ausblenden geht auch im Fenster des Geräts, wieder einblenden nur hier. */
const kfenster=$("#kachelfenster");
function stelleKachel(id,an){
  const k={weg:weg().filter(x=>x!==id),dazu:dazu().filter(n=>"x:"+n!==id)};
  if(id.startsWith("x:")){if(an)k.dazu.push(id.slice(2))}else if(!an)k.weg.push(id);
  return speichere({kacheln:k.weg.length||k.dazu.length?k:null})}
function zeigeWahl(){
  if(!kfenster.open)return;const z=(id,n,u,an)=>`<label><input type="checkbox" data-kachel="${sicher(id)}"${an?" checked":""}><span>${sicher(n)}<small>${sicher(u)}</small></span></label>`,w=[...new Set([...andere(),...dazu()])];
  setze($("#kachelliste"),ART.map(a=>{const x=kachel(a);return z(a.id,a.n,x.name==="–"?x.k:x.name,!weg().includes(a.id))}).join("")+`<h3>Weitere Geräte in INDIGO</h3>`+(w.map(n=>z("x:"+n,n,eig(n,"INFO")?sorte(n):"Nicht gefunden",dazu().includes(n))).join("")||"<p>Keine.</p>"))}
$("#kachelwahl").onclick=()=>{kfenster.showModal();zeigeWahl()};$("#kachelzu").onclick=()=>kfenster.close();
$("#kachelliste").addEventListener("change",e=>{const id=e.target.dataset.kachel;if(id)tu(()=>stelleKachel(id,e.target.checked))});
document.addEventListener("click",e=>{const b=e.target.closest("[data-weg]");if(!b)return;b.closest("dialog").close();tu(()=>stelleKachel(b.dataset.weg||EINST.offen(),false))});
function zeige(){
  zeigeWahl();const da=schritt===1&&offen;feld.hidden=!da;if(!da)return;
  const l=alle(),aus=l.filter(x=>x.aus).length,n=l.filter(x=>x.s!=="weg"),ok=n.filter(x=>x.s==="ok").length;
  $("#geraetesumme").textContent=!n.length?"":ok===n.length?`Alle ${ok} bereit`:`${ok} von ${n.length} bereit`;if(aus)$("#geraetesumme").textContent+=`, ${aus} deaktiviert`;if(weg().length)$("#geraetesumme").textContent+=`, ${weg().length} ausgeblendet`;
  setze(gitter,l.map(x=>`<article data-id="${sicher(x.a.id)}"></article>`).join("")||"<p>Alle Kacheln sind ausgeblendet.</p>");gitter.classList.toggle("mehr",l.length>8);
  // $("#geraetemerken").disabled=!standDa||!neu()||!l.some(x=>x.s==="ok"&&x.a.id!=="speicher");
  l.forEach((x,i)=>{const el=gitter.children[i],w=x.wahl||[],tun=x.a.box||x.k==="Getrennt"?"Verbinden":"Wählen";el.className=x.s+(x.kn||w.length?" mitknopf":"")+(x.ab?" mitaus":"");
    setze(el,(EINST.hat(x.a.id)?`<button type="button" class="einst" data-einst="${sicher(x.a.id)}" aria-label="${x.a.n} einstellen"></button>`:"")+`<p class="art">${x.a.n}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${x.a.bild}"/></svg></p><p class="name" title="${sicher(x.name)}">${sicher(x.name)}</p><p class="wert">${sicher(x.u)}</p>`
      +`<p class="lage"><span class="z ${x.s}">${ZEICHEN[x.s]}</span> ${sicher(x.k)}${EINST.hat(x.a.id)?'<i aria-hidden="true">›</i>':""}</p>`
      +(x.kn||(w.length===1?knopf(x.a.id,w[0],x.s==="warn"&&!x.a.box&&x.name!==w[0]?w[0]+" nehmen":tun):w.length?`<select data-geraet="${x.a.id}" aria-label="${x.a.n} wählen"${nimmtAuf()?" disabled":""}><option value="">Wählen …</option>${w.map(n=>`<option>${sicher(n)}</option>`).join("")}</select>`:""))
      +(x.ab?`<button type="button" class="ab" data-ab="${sicher(x.a.id)}" data-name="${sicher(x.ab)}" title="Deaktivieren" aria-label="${x.a.n} deaktivieren"${nimmtAuf()?" disabled":""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v9M7 6.5a8 8 0 1010 0"/></svg></button>`:""))})}
feld.addEventListener("click",e=>{const o=e.target.closest("[data-einst]");if(o)return EINST.oeffne(o.dataset.einst);const y=e.target.closest("[data-ab]");if(y)return tu(async()=>deaktiviere(y.dataset.ab,y.dataset.name));
  const b=e.target.closest("button[data-geraet]");if(b)tu(()=>b.dataset.an?aktiviere(b.dataset.geraet):nimm(b.dataset.geraet,b.dataset.name)); /* else if(e.target.id==="geraetemerken")merke() */});
feld.addEventListener("change",e=>{const s=e.target;if(!s.dataset.geraet||!s.value)return;const v=s.value;s.value="";tu(()=>nimm(s.dataset.geraet,v))});
return{zeige,kurz,box:()=>lage(ART.find(a=>a.box)).ist,
  /* Ein Punkt für die Prüfliste, die Einzelheiten stehen in den Kacheln. */
  punkt(c){if(weg().includes("kamera")&&!lage(ART[0]).ist)c.nein("Die Kamera ist ausgeblendet und nicht verbunden");const v=alle().filter(x=>x.aus&&x.a.muss).map(x=>x.a.n).join(", ");if(v)c.warn("Deaktiviert: "+v,"Zum Aufnehmen wieder aktivieren.");const l=alle().filter(x=>x.s!=="weg"&&x.s!=="ok"),n=l.map(x=>x.a.n).join(", ");
    if(!l.length){if(!v)c.ok("Alle Geräte bereit")}
    else if(l.some(x=>x.s==="nein"))c.nein(l.length===1?"Ein Gerät ist nicht bereit":l.length+" Geräte sind nicht bereit",n);
    else if(l.some(x=>x.s==="offen"))c.offen("Geräte verbinden sich noch",n);
    else c.warn(l.length===1?"Ein Gerät weicht ab":l.length+" Geräte weichen ab",n)}}
})();
