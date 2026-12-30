// SPDX-License-Identifier: GPL-3.0-only
/* Zielliste in der Planung: Ziele für künftige Nächte und angefangene Ziele mit ihrem Fortschritt. Sie liegt auf dem Server, siehe zielliste.py.
   „Planen“ und „Fortsetzen“ füllen nur das Formular. Baut auf gemeinsam.js, ablauf.js und session.js auf. */
const ZLISTE=(()=>{
const fenster=$("#listenfenster"),feld=$("#listenziele"),rest=z=>Math.max(0,z.anzahl-z.fertig),angefangen=z=>z.fertig>0&&rest(z)>0;
let ziele=[],da=false,auf=null,falsch="",hinweis="",ohneNetz=false,arbeitet=false,um=0;
let folge="heute";try{folge=localStorage.getItem("waid-zielfolge")||folge}catch(e){}
const DEMO=[["NGC 2403",7.615,65.6,35,60,180,34,8.9,"22' x 12'"],["M 106",12.316,47.3,150,80,180,0,9.1,"18' x 7.2'"],["M 51",13.498,47.2,163,80,120,80,8.4,"10' x 6.9'","Begleiter NGC 5195 mit ins Bild nehmen.\nSpäter noch Ha dazu."],["NGC 2903",9.536,21.5,20,60,180,12,9.1,"11' x 5.3'"],["NGC 2467",7.883,-26.4,0,40,300,0,7.1,"58'"]]
  .map(([name,ra,dec,pa,anzahl,zeit,fertig,mag,groesse,notiz=""],i)=>({id:"demo"+i,name,kat:"",ra,dec,pa,anzahl,zeit,dither:1,filter:"",weg:"serie",fertig,mag,groesse,notiz,neu:i}));
const bildbreite=()=>{const v=zahl(KAM,"CCD_LENS_FOV","FOV_WIDTH")*1.5;return v>0&&isFinite(v)?Math.max(.3,Math.min(6,v)).toFixed(2):""};
async function frageServer(auftrag){
  if(PROBE){
    if(!da)ziele=DEMO;const z=auftrag&&ziele.find(x=>x.id===auftrag.id);
    if(auftrag){if(auftrag.was==="weg")ziele=ziele.filter(x=>x!==z);else if(auftrag.was==="aendern")Object.assign(z,auftrag.ziel);
      else{const neu=auftrag.ziele.filter(n=>!ziele.some(x=>abstand(x.ra,x.dec,n.ra,n.dec)<.05));ziele=[...ziele,...neu.map((n,i)=>({kat:"",pa:null,anzahl:60,zeit:120,dither:1,filter:"",weg:"serie",fertig:0,...n,id:"neu"+Date.now()+i,neu:Date.now()}))];da=true;return[neu.length,0]}}
    da=true;return[0,0]}
  let r;try{r=await fetch(auftrag?"/ziele":"/ziele?feld="+bildbreite(),auftrag?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(auftrag)}:{cache:"no-store"})}catch(e){throw Error("Waid antwortet nicht.")}
  const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.fehler||"Die Zielliste ließ sich nicht "+(auftrag?"speichern.":"laden."));
  ziele=d.ziele;ohneNetz=d.ohnenetz;da=true;return[d.neu||0,d.ergaenzt||0]}

/* ---------- Diese Nacht ---------- */
let nacht_={};
function heute(z){ // {lang, hoch, von, bis, html}, null ohne Standort
  const jetzt=Date.now();if(isNaN(hoehe(z.ra,z.dec,jetzt)))return null;
  const k=Math.floor(jetzt/3e5)+"|"+standort("LATITUDE")+"|"+standort("LONGITUDE")+"|"+filterJetzt();if(nacht_.k!==k)nacht_={k,n:nachtUm(jetzt),z:{}};
  const n=nacht_.n;if(!n)return null;const s=z.ra+"|"+z.dec+"|"+z.filter;if(nacht_.z[s])return nacht_.z[s];
  const gut=zeitraeume(t=>hoehe(z.ra,z.dec,t)-HOCH,n.von,n.bis);let hoch=-90;for(let t=n.von;t<=n.bis;t+=6e5)hoch=Math.max(hoch,hoehe(z.ra,z.dec,t));
  const h={hoch,lang:gut.reduce((x,[a,b])=>x+Math.max(0,b-Math.max(a,jetzt)),0)};return nacht_.z[s]=Object.assign(h,nachtbild(z,n,gut,h,jetzt))}
/* Derselbe Nachtverlauf wie in der Planung, nur kleiner und ohne Lights. Die Beschriftung steht darunter statt im Bild. */
function nachtbild(z,n,gut,h,jetzt){
  const tag=zeitraeume(t=>-.833-sonnenhoehe(t),n.a,n.b)[0]||[n.von,n.bis],von=Math.max(n.a,Math.min(tag[0]-24e5,n.von)),bis=Math.min(n.b,Math.max(tag[1]+24e5,n.bis)),roh=t=>(t-von)/(bis-von)*100;
  const lage=mondLage(z,{start:gut.length?gut[0][0]:n.von,ende:gut.length?gut.at(-1)[1]:n.bis}),mer=von+bisMeridian(z.ra,von)*STUNDE,strich=(t,art)=>t>von&&t<bis?`<i class="${art}" style="left:${roh(t).toFixed(2)}%"></i>`:"",mitte=new Date(n.b);mitte.setHours(0,0,0,0);
  return{von,bis,html:`<span class="nachtbild verlaufsbild">${himmel(n,roh)}${hoehenkurve(z,von,bis,lage,mer<bis?mer:null,null,gut)}${strich(mer,"meridian")}${strich(jetzt,"jetzt")}</span><small class="zeit"><span>${uhr(von)}</span><span style="left:${roh(mitte.getTime()).toFixed(2)}%">${uhr(mitte.getTime())}</span><span>${uhr(bis)}</span></small>
    <p><small class="${h.hoch<HOCH?"warn":""}">${mer<bis?`Meridian ${uhr(mer)}, ${komma(hoehe(z.ra,z.dec,mer),0)}° hoch`:`Nachts höchstens ${komma(h.hoch,0)}° hoch`}</small><small class="${lage.stoert?"warn":""}">${lage.nah===null?"Kein Mond":`Mond ${komma(lage.hell*100,0)} %, ${komma(lage.nah,0)}° entfernt`}</small></p>`}}

/* ---------- Anzeige ---------- */
const geplant=z=>{const p=P();return p.ra!==undefined&&(p.ziel===z.id?abstand(p.ra,p.dec,z.ra,z.dec)<.5:!p.ziel&&(p.filter||"")===z.filter&&abstand(p.ra,p.dec,z.ra,z.dec)<.05)};
const FOLGE={heute:(a,b)=>((heute(b)||{}).lang||0)-((heute(a)||{}).lang||0),angefangen:(a,b)=>angefangen(b)-angefangen(a)||(b.um||0)-(a.um||0),name:()=>0,neu:(a,b)=>b.neu-a.neu};
const nachName=(a,b)=>a.name.localeCompare(b.name,"de",{numeric:true});
function karte(z){
  const h=heute(z),r=rest(z),bild=z.bild||z.karte,anteil=Math.min(100,z.fertig/z.anzahl*100).toFixed(0);
  return`<li data-id="${sicher(z.id)}"${geplant(z)?' class="an"':""}><div class="bild rot">${bild?`<img src="/ziele/bild?id=${z.id}&amp;art=${z.bild?"bild":"karte"}&amp;v=${bild}" alt="" loading="lazy"><small>${z.bild?"Eigenes Bild":"Himmelskarte"}</small>`:`<span>${PROBE?"Probelauf":ohneNetz?"Karte folgt":"Karte wird geholt"}</span>`}</div>
    <div class="wer"><b>${sicher(z.name)}</b>${geplant(z)?"<em>in der Planung</em>":""}<small>${z.kat?sicher(z.kat)+" · ":""}${zeigeZahl(z.zeit)} s${z.filter?" · "+sicher(z.filter):""}</small><small>${sicher(objektText(z))}</small><div class="stand" role="img" aria-label="${anteil} Prozent fertig"><i style="width:${anteil}%"></i></div><small>${z.fertig} von ${z.anzahl} Lights${r?z.fertig?", noch "+dauer(r*z.zeit):", "+dauer(r*z.zeit):", fertig"}</small></div>
    <div class="nachts">${h?h.html:"<small>Ohne Standort keine Höhe</small>"}</div>
    <div class="ort">${ortZeile("RA",sexa(z.ra,true),"Rektaszension")}${ortZeile("Dec",sexa(z.dec),"Deklination")}${ortZeile("PA",z.pa==null?"":komma((z.pa%360+360)%360,z.pa%1?1:0)+"°","Kamerawinkel")}${z.notiz?"":'<button type="button" data-zl="notiz" class="neu">+ Notiz</button>'}</div>
    <div class="tun">${r?`<button type="button" data-zl="plan">${z.fertig?"Fortsetzen":"Planen"}</button>`:`<button type="button" data-zl="mehr">Mehr Lights</button>`}<button type="button" data-zl="auf" aria-expanded="${auf===z.id}">Bearbeiten</button></div>${auf===z.id?bearbeite(z):z.notiz?`<button type="button" data-zl="notiz" class="notiz" aria-label="Notizen bearbeiten: ${sicher(z.notiz)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h9"/></svg><span>${sicher(z.notiz)}</span></button>`:""}</li>`}
const ortZeile=(n,w,titel)=>`<span title="${titel}">${n} <i>${w?sicher(w):"beliebig"}</i></span>${w?`<button type="button" data-kopie="${sicher(w)}" aria-label="${titel} kopieren" title="Kopieren"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 8V5a1.5 1.5 0 0 1 1.5-1.5h5L20 8v7a1.5 1.5 0 0 1-1.5 1.5H16M4 9.5A1.5 1.5 0 0 1 5.5 8H11l4.5 4.5V19a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 19z"/></svg></button>`:"<b></b>"}`;
const bearbeite=z=>{const f=(n,t,v,m="numeric")=>`<label>${t}<input name="${n}" inputmode="${m}" value="${sicher(v==null?"":String(v).replace(".",","))}"${n==="pa"?' placeholder="beliebig"':""}></label>`;
  return`<form autocomplete="off" novalidate>${f("name","Name",z.name,"text")}${f("fertig","Fertige Lights",z.fertig)}${f("anzahl","Lights gesamt",z.anzahl)}${f("zeit","Belichtung in s",z.zeit,"decimal")}${f("pa","Kamerawinkel in °",z.pa,"decimal")}${f("groesse","Größe",groesseText(z.groesse),"text")}${f("mag","Helligkeit in mag",z.mag,"decimal")}<label class="notizen">Notizen<textarea name="notiz" rows="${Math.max(2,Math.min(6,(z.notiz||"").split("\n").length))}" maxlength="1000">${sicher(z.notiz||"")}</textarea></label><div><button type="button" data-zl="weg" class="stopp">Löschen</button><button type="button" data-zl="ab">Abbrechen</button><button class="haupt">Speichern</button></div></form>`};
function zeige(){
  if(!fenster.open)return;unter=null;notizWeg();
  const l=[...ziele].sort((a,b)=>FOLGE[folge](a,b)||nachName(a,b)),n=ziele.filter(angefangen).length;
  $("#listenzahl").textContent=!da?"":ziele.length===1?"1 Ziel":ziele.length+" Ziele"+(n?", "+n+" angefangen":"");$("#listenfolge").value=folge;
  $("#listenfehler").hidden=!falsch;fest($("#listenfehler")).text=falsch;
  feld.innerHTML=l.map(karte).join("")||`<li class="leer">${da?"Noch keine Ziele. Mit „Import“ eine Liste aus Telescopius holen oder das geplante Ziel hinzufügen. Ein geplantes Ziel kommt mit seinem ersten Light von selbst hierher.":falsch?"":"Lese die Zielliste …"}</li>`;
  $("#listenhinweis").textContent=hinweis||(ohneNetz&&ziele.some(z=>!z.karte&&!z.bild)?"Ohne Internet fehlen neue Himmelskarten. Waid holt sie später nach.":"Himmelskarten: DSS2 (STScI/NASA), bereitgestellt vom CDS mit hips2fits")}
async function tuDas(f){
  if(arbeitet)return;arbeitet=true;falsch="";hinweis="";
  try{await f()}catch(e){falsch=e.message}finally{arbeitet=false;um=Date.now();zeige()}}
/* Solange das Fenster offen ist: Fortschritt alle 30 s, fehlende Karten schneller. Eine angefangene Eingabe bleibt stehen. */
setInterval(()=>{if(!fenster.open||auf||arbeitet||PROBE)return;const wartet=!ohneNetz&&ziele.some(z=>!z.karte&&!z.bild);if(Date.now()-um<(wartet?2500:3e4))return;
  um=Date.now();frageServer().then(()=>{falsch="";if(!auf)zeige()}).catch(e=>{falsch=e.message;if(!auf)zeige()})},1e3);

/* ---------- Bedienen ---------- */
const vonHier=e=>ziele.find(z=>z.id===e.target.closest("li").dataset.id);
function plane_(z){fenster.close();trageEin({name:z.name,ra:z.ra,dec:z.dec,pa:z.pa,ziel:z.id,anzahl:rest(z),zeit:z.zeit,dither:z.dither,filter:z.filter,weg:z.weg,fokusgrad:z.fokusgrad,mag:z.mag,groesse:z.groesse,notiz:z.notiz})}
const TUN={plan:plane_,auf:z=>{auf=auf===z.id?null:z.id;zeige();if(auf){const li=feld.querySelector(`[data-id="${auf}"]`);li.scrollIntoView({block:"nearest"})}},
  mehr(z){auf=z.id;zeige();feld.querySelector("[name=anzahl]").select()},notiz(z){auf=z.id;zeige();feld.querySelector("[name=notiz]").focus()},ab(){auf=null;falsch="";zeige()},
  weg:z=>frage("Ziel löschen?",`„${z.name}“ und der Stand von ${z.fertig} fertigen Lights verschwinden aus der Zielliste. Die Aufnahmen selbst bleiben.`,"Löschen",()=>tuDas(async()=>{await frageServer({was:"weg",id:z.id});auf=null}))};
/* Über http gibt der Browser die Zwischenablage nicht frei, dann hilft ein unsichtbares Textfeld. */
async function kopiere(b){
  const t=b.dataset.kopie.replace("−","-");let ok=false;try{await navigator.clipboard.writeText(t);ok=true}catch(e){const x=document.createElement("textarea");x.value=t;x.readOnly=true;x.style.cssText="position:fixed;top:0;left:0;opacity:0;font-size:16px";fenster.append(x);x.select();x.setSelectionRange(0,t.length);try{ok=document.execCommand("copy")}catch(y){}x.remove();b.focus({preventScroll:true})}
  $("#listenhinweis").textContent=ok?`Kopiert: ${t}`:"Das Kopieren hat der Browser nicht erlaubt."}
feld.addEventListener("click",e=>{const k=e.target.closest("[data-kopie]");if(k)return kopiere(k);const b=e.target.closest("[data-zl]");if(b)TUN[b.dataset.zl](vonHier(e))});
/* Fährt der Zeiger über den Nachtverlauf, stehen darunter die Werte zu dieser Zeit. */
let unter=null,unterWeg;
function ruhe(){clearTimeout(unterWeg);if(!unter)return;unter.bild.querySelectorAll(".zeiger,s").forEach(x=>x.remove());unter.text.innerHTML=unter.alt;unter=null}
function fahre(e){
  const bild=e.target.closest(".nachtbild");if(!bild)return ruhe();
  if(!unter||unter.bild!==bild){ruhe();const text=bild.parentNode.querySelector("p");unter={bild,text,alt:text.innerHTML,z:vonHier(e)};bild.insertAdjacentHTML("beforeend",'<i class="zeiger"></i><s></s>')}
  clearTimeout(unterWeg);if(e.pointerType!=="mouse")unterWeg=setTimeout(ruhe,3e3);
  const{z,text}=unter,h=heute(z),r=bild.getBoundingClientRect(),x=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),t=h.von+x*(h.bis-h.von),hoch=hoehe(z.ra,z.dec,t),l=zeigerTeile(z,t),s=bild.querySelector("s");
  bild.querySelector(".zeiger").style.left=s.style.left=x*100+"%";s.style.setProperty("--h",hoch);s.hidden=hoch<=0;
  text.innerHTML=`<small>${l[0]} · ${l[1]}</small><small>${l[2]} · ${l[3]}</small>`}
for(const n of["pointermove","pointerdown"])feld.addEventListener(n,fahre);feld.addEventListener("pointerleave",e=>{if(e.pointerType==="mouse")ruhe()});
/* Notizen stehen einzeilig in der Liste. Der Zeiger darauf zeigt sie ganz, Antippen öffnet sie zum Bearbeiten. */
const notiz=document.createElement("aside");notiz.id="notizfeld";notiz.hidden=true;fenster.append(notiz);
function notizWeg(){notiz.hidden=true}
feld.addEventListener("pointerover",e=>{
  const b=e.target.closest(".notiz"),z=b&&e.pointerType==="mouse"&&vonHier(e),s=b&&b.querySelector("span");if(!z||!z.notiz.includes("\n")&&s.scrollWidth<=s.clientWidth)return notizWeg();
  notiz.textContent=z.notiz;notiz.hidden=false;const r=b.getBoundingClientRect(),h=notiz.offsetHeight,unten=r.bottom+6;
  notiz.style.left=r.left+"px";notiz.style.maxWidth=r.width+"px";notiz.style.top=Math.max(8,unten+notiz.offsetHeight<innerHeight-8?unten:r.top-h-6)+"px"});
feld.addEventListener("pointerleave",notizWeg);fenster.addEventListener("scroll",notizWeg,true);
feld.addEventListener("submit",e=>{e.preventDefault();const z=vonHier(e),f=e.target.elements,neu={name:f.name.value.trim()||z.name,groesse:f.groesse.value.trim(),notiz:f.notiz.value.trim()};
  for(const[n,t,von,bis]of[["fertig","Fertige Lights",0,99999],["anzahl","Lights gesamt",1,9999],["zeit","Belichtung",.001,3600],["pa","Kamerawinkel",-360,360],["mag","Helligkeit",-39,39]]){
    const w=f[n].value.trim().replace(",",".").replace("−","-"),v=Number(w);if((n==="pa"||n==="mag")&&!w){neu[n]=null;continue}
    if(!w||!isFinite(v)||v<von||v>bis){falsch="Bitte prüfen: "+t;$("#listenfehler").hidden=false;fest($("#listenfehler")).text=falsch;f[n].focus();return}
    neu[n]=n==="fertig"||n==="anzahl"?Math.round(v):v}
  tuDas(async()=>{await frageServer({was:"aendern",id:z.id,ziel:neu});auf=null})});
const nimm=async l=>{const[n,m]=await frageServer({was:"neu",ziele:l}),z=x=>x===1?"1 Ziel":x+" Ziele";hinweis=(n?z(n)+" hinzugefügt. ":"")+(m?z(m)+" um fehlende Angaben ergänzt.":n?n<l.length?"Die übrigen standen schon in der Liste.":"":"Schon in der Liste, nichts geändert.")};
$("#listenplan").onclick=()=>tuDas(async()=>{const p=entwurf();if(p.ra===undefined||!(p.anzahl>0)||!(p.zeit>0))throw Error("In der Planung steht noch kein vollständiges Ziel.");
  await nimm([Object.fromEntries(["name","ra","dec","pa","anzahl","zeit","dither","filter","weg","fokusgrad","mag","groesse","notiz"].map(k=>[k,p[k]??null]))])});
$("#listenimport").onclick=()=>{fenster.close();ZIEL.oeffne()};
$("#listenzu").onclick=()=>fenster.close();
$("#listenfolge").onchange=e=>{folge=e.target.value;try{localStorage.setItem("waid-zielfolge",folge)}catch(x){}auf=null;zeige()};
function oeffne(){auf=null;falsch="";hinweis="";if(!fenster.open)fenster.showModal();zeige()}
return{oeffne(){oeffne();tuDas(()=>frageServer())},
  /* Alle Ziele eines Exports auf einmal. */
  sammle(l){oeffne();tuDas(()=>nimm(l))}}
})();
