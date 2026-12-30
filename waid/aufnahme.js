// SPDX-License-Identifier: GPL-3.0-only
/* Überwachung im Schritt Aufnahme: letztes Bild, Guiding, Meridian, Montierung und Warnungen.
   Gerechnet wird im Browser. Baut auf gemeinsam.js auf und wird von session.js benutzt. */
"use strict";
const STATS="AGENT_GUIDER_STATS", LAGE="AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY";
/* Grenzen wie in Airgus. */
const GRENZE={rms:2.5,rmsZeit:120,weg:30,wegZeit:30,signal:.5,signalStart:300,setzen:3,meridian:1};
const A={guide:[],start:0,wach:0,verloren:0,setzen:[],flip:0,hatte:{},warnungen:[],vorher:null,lief:0,geschaltet:0,bild:"",histo:"",url:{},gezeigt:{},alt:false,folge:0,lfd:0,nr:0,kurve:"",view:null,mount:""};
const merk=(k,v)=>{try{if(v===undefined)return localStorage.getItem("waid-"+k);localStorage.setItem("waid-"+k,v)}catch(e){return null}};
const kurz=s=>s<90?Math.round(s)+" s":dauer(s);
const sichtbar=()=>document.visibilityState==="visible";

/* ---------- Ereignisse ---------- */
function aufnahmeGeaendert(g,p,vor,neu){
  if(g===KAM&&p==="CCD_PREVIEW_IMAGE"&&(PROBE||neu.state!=="Ok"))A.alt=false; // jetzt kommt ein neues
  if(g===KAM&&p==="CCD_IMAGE"&&neu.state==="Ok"&&vor.state!=="Ok"){const m=String(neu.items.IMAGE||"").match(/\/blob\/0x[0-9a-f]+\.(raw|fits)$/i);if(m){B.pfad=m[0];B.nr++;B.um=Date.now();merk("blob",m[0])}else B.w=null}
  if(g!==GUI)return;
  if(p==="AGENT_START_PROCESS"&&vor.state!=="Busy"&&neu.state==="Busy"){A.guide=[];A.start=Date.now();A.verloren=0}
  if(p!==STATS||!imGuiding())return;
  const i=neu.items,bild=Number(i.FRAME);
  if(Number(i.PHASE)!==0||!bild||bild===Number(vor.items.FRAME))return; // ohne Leitstern zählt INDIGO nicht weiter
  const s=bogen(),ra=Number(s?i.DRIFT_RA_S:i.DRIFT_RA),dec=Number(s?i.DRIFT_DEC_S:i.DRIFT_DEC);
  if(!isFinite(ra)||!isFinite(dec))return;
  const z=Date.now();A.verloren=0;if(!A.start)A.start=z;
  A.guide.push({z,ra,dec,snr:Number(i.SNR)||0,d:!!Number(i.DITHERING)});
  while(A.guide.length&&z-A.guide[0].z>6e5)A.guide.shift();
  if(z-A.start<=GRENZE.signalStart*1e3)A.basis=median(A.guide.map(x=>x.snr));
}
function meldung(t){ // jede Meldung von INDIGO
  kuehlMeldung(t);
  fokusMeldung(t);
  const j=Date.now();
  if(/Dithering failed to settle/i.test(t))A.setzen.push(j);
  if(/Meridian flip (failed|started)/i.test(t))A.flip=/failed/i.test(t)?j:0;
  if(/Guiding recovered/i.test(t))A.verloren=0;
  else if(imGuiding()&&(/stars? to reappear|No guide stars found/i.test(t)||/No stars detected/i.test(t)&&busy(KAM)!=="FOCUSING"))A.verloren=A.verloren||j;
}
document.addEventListener("visibilitychange",()=>{if(sichtbar())A.wach=Date.now();schalteVorschau();plane()});

/* ---------- Guiding ---------- */
const bogen=()=>zahl(GUI,"CCD_LENS_FOV","PIXEL_SCALE_WIDTH")>0; // ohne Brennweite gibt es nur Pixel
const median=l=>{const s=l.filter(x=>x>0).sort((a,b)=>a-b);return s.length?s[s.length>>1]:0};
const seit=sek=>{const ab=Date.now()-sek*1e3;return A.guide.filter(x=>x.z>=ab)};
function mittel(sek){ // RMS über die letzten Sekunden, ohne das Einschwingen nach dem Dithern
  const l=seit(sek).filter(x=>!x.d);if(!l.length)return null;
  const q=f=>Math.sqrt(l.reduce((s,x)=>s+f(x)**2,0)/l.length),ra=q(x=>x.ra),dec=q(x=>x.dec);
  return{ra,dec,ges:Math.hypot(ra,dec),snr:l.reduce((s,x)=>s+x.snr,0)/l.length,n:l.length,sek:(Date.now()-l[0].z)/1e3}}
function guideAlarme(){
  const a=[],j=Date.now(),l=A.guide.at(-1);
  if(imGuiding()){
    const takt=(zahl(GUI,"AGENT_GUIDER_SETTINGS","EXPOSURE")||1)+(zahl(GUI,"AGENT_GUIDER_SETTINGS","DELAY")||0);
    const still=(j-Math.max(l?l.z:A.start,geladen,A.wach))/1e3,ph=zahl(GUI,STATS,"PHASE");
    if(A.verloren&&still>5||l&&ph===0&&still>20+3*takt)a.push("Leitstern verloren, seit "+kurz((j-(l?l.z:A.verloren||A.start))/1e3)+" keine Messung. Wolken oder Tau?");
    else if(ph===0){
      const w=seit(GRENZE.wegZeit).filter(x=>!x.d),m=mittel(GRENZE.rmsZeit),n=mittel(60);
      if(bogen()&&w.length>2&&j-w[0].z>GRENZE.wegZeit*700&&w.every(x=>Math.hypot(x.ra,x.dec)>GRENZE.weg))a.push(`Der Leitstern läuft davon: ${komma(Math.hypot(l.ra,l.dec),0)}″ trotz Korrekturen. Kabel und Mechanik prüfen.`);
      else if(bogen()&&m&&m.sek>60&&m.ges>Math.max(GRENZE.rms,1.5*(pixel()||0)))a.push(`Guiding-Fehler zu groß: ${komma(m.ges,1)}″ im Mittel der letzten 2 min.`);
      if(j-A.start>GRENZE.signalStart*1e3&&A.basis&&n&&n.n>5&&n.snr<A.basis*GRENZE.signal)a.push(`Der Leitstern wird schwächer: Signal ${komma(n.snr,0)} statt ${komma(A.basis,0)}. Wolken oder Tau?`)}}
  A.setzen=A.setzen.filter(z=>j-z<36e5);
  if(A.setzen.length>=GRENZE.setzen)a.push(`Das Guiding beruhigt sich nach dem Dithern nicht, ${A.setzen.length}-mal in einer Stunde.`);
  return a}

/* ---------- Meridian und Montierung ---------- */
const halb=h=>((h+12)%24+24)%24-12; // Stundenwinkel von −12 bis 12, INDIGO zählt von 0 bis 24
function montierung(){
  const ha=halb(zahl(MON,LAGE,"HA")),dec=zahl(MON,LAGE,"DEC_JNOW"),seite=gewaehlt(MON,"MOUNT_SIDE_OF_PIER");
  return{ha,dec,seite,park:geparkt(),folgt:wert(MON,"MOUNT_TRACKING","ON")===true,pol:!(Math.abs(dec)<85)}}
/* Was am Meridian geschieht: Flip der Sequenz, ihr Ende oder die Grenze der Montierung. Das Nächste steht vorn. */
function ereignisse(m){
  const l=[],q=sequenz()&&!FLIP.laeuft()&&plansequenz(),i=FLIP.laeuft()?{flip:true,flipNach:FLIP.NACH/60}:q?inhalt(q.text):{};
  if(i.flip&&!(m.seite==="EAST"&&m.ha>0))l.push({h:i.flipNach||0,t:"Meridian-Flip",flip:true});
  if(!isNaN(i.stopHa))l.push({h:halb(i.stopHa),t:"Sequenz endet"});
  const x=eig(MON,"AGENT_LIMITS"),g=x&&x.soll.HA_TRACKING;
  if(!i.flip&&g<24&&wert(MON,"AGENT_PROCESS_FEATURES","ENABLE_HA_LIMIT")===true)l.push({h:halb(g),t:"Montierung parkt"});
  return l.filter(x=>x.h>m.ha||x.flip).sort((a,b)=>a.h-b.h)}
const naechstes=m=>ereignisse(m)[0];
const inSek=(m,h)=>(h-m.ha)*3600/1.0027379;
function meridianAlarm(m){
  const a=[];
  if(A.flip&&nimmtAuf())a.push("Der Meridian-Flip ist um "+uhr(A.flip)+" fehlgeschlagen.");
  if(m.folgt&&!m.pol&&m.seite==="WEST"&&m.ha>0&&m.ha<8){
    const n=naechstes(m),frei=n&&n.flip?Math.max(0,n.h)+.25+Math.max(zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE")||0,Number(P().zeit)||0)/3600:GRENZE.meridian;
    if(m.ha>frei)a.push("Seit "+dauer(-inSek(m,0))+" hinter dem Meridian, aber kein Flip. Kollisionsgefahr!")}
  return a}
/* Kurz, weil es in der Teleskopgrafik steht. Zustand und Pierseite zeigen dort die Icons. */
function meridianWerte(m){
  if(m.park||!m.folgt){ // ohne Nachführung zählt, wann das geplante Ziel durch den Meridian geht
    const p=P(),h=p.ra===undefined?NaN:bisMeridian(p.ra,Date.now()),vor=h<12,x=(vor?h:23.9345-h)*3600;
    return isNaN(h)?"":zeile(vor?"Meridian in "+dauer(x):"Nach dem Meridian",(vor?"um ":"war um ")+uhr(Date.now()+(vor?x:-x)*1e3))}
  if(isNaN(m.ha)||m.pol)return"";
  const s=inSek(m,0),l=ereignisse(m),f=l.find(x=>x.flip),n=l.find(x=>!x.flip),t=f?inSek(m,f.h):s,zeit=x=>uhr(Date.now()+x*1e3),fertig=m.seite==="EAST"&&m.ha>0;
  return(f?zeile(t>0?"Flip in "+dauer(t):"Flip fällig",t>0?"um "+zeit(t):"macht die Sequenz",t<900?"mittel":"")
    :fertig?zeile("Kein Flip mehr","Meridian war um "+zeit(s)):zeile(s>0?"Meridian in "+dauer(s):"Meridian seit "+dauer(-s),"um "+zeit(s)+", ohne Flip",s<1800?"mittel":""))
    +(n?zeile(n.t.replace("Montierung parkt","Parkt"),"um "+zeit(inSek(m,n.h)),inSek(m,n.h)<900?"mittel":""):"")}
function geraeteAlarme(){
  const a=[];
  for(const [g,p,n] of [[KAM,"FILTER_CCD_LIST","Die Kamera"],[MON,"FILTER_MOUNT_LIST","Die Montierung"],[GUI,"FILTER_CCD_LIST","Die Guiding-Kamera"],[KAM,"FILTER_FOCUSER_LIST","Der Fokussierer"]]){
    if(gewaehlt(g,p))A.hatte[g+p]=true;else if(A.hatte[g+p]&&Date.now()-geladen>3000)a.push(n+" ist nicht mehr verbunden.")}
  return a}
const aufnahmeAlarme=()=>[...geraeteAlarme(),...guideAlarme(),...meridianAlarm(montierung())];
/* Merkt sich, wann eine Warnung kam und ging, damit man sie am Morgen noch sieht. */
function merkeWarnungen(al){
  const key=t=>t.replace(/[\d,.:]+/g,"#"),neu=al.map(key);
  for(const w of A.warnungen)if(!w.bis&&!neu.includes(w.k))w.bis=Date.now();
  al.forEach((t,i)=>{if(!A.warnungen.some(w=>!w.bis&&w.k===neu[i]))A.warnungen.unshift({k:neu[i],t,z:Date.now()})});
  A.warnungen.length=Math.min(A.warnungen.length,30);
  document.title=(al.length?"⚠ ":"")+"Waid";
}

/* ---------- Letztes Bild ---------- */
/* INDIGO rechnet Vorschau und Histogramm selbst, aber nur auf Wunsch. Waid schaltet sie während einer Aufnahme ein, solange Waid
   sichtbar ist, gleich in welchem Schritt, und stellt danach den alten Wert zurück. So ist das letzte Bild beim Zurückwechseln schon da. */
function schalteVorschau(){
  const x=eig(KAM,"CCD_PREVIEW"),j=Date.now();const laeuft=nimmtAuf()||TEST.laeuft()||(schritt===2?fokussiert():schritt===4&&misst());if(laeuft)A.lief=j;
  if(!x||!offen||j-A.geschaltet<3000&&sichtbar())return;
  const ist=gewaehltVorschau(x),will=sichtbar()&&laeuft,
    nach=sichtbar()&&j-A.lief<3e4,HIST="ENABLED_WITH_HISTOGRAM";
  let ziel=null;
  if(will&&ist!==HIST){if(A.vorher===null)A.vorher=ist;ziel=HIST;A.alt=true;A.folge++} // INDIGO nennt dabei erst einmal wieder das alte Bild
  else if(!will&&!nach&&A.vorher!==null){ // beim Ausschalten löscht INDIGO das Bild, das letzte soll erst ankommen
    if(ist===HIST)ziel=A.vorher;A.vorher=null}
  if(ziel){A.geschaltet=j;schalte(KAM,"CCD_PREVIEW",ziel).catch(()=>{})}
}
const gewaehltVorschau=x=>Object.keys(x.items).find(k=>x.items[k]===true)||"DISABLED";
function blobAdresse(p,i){
  const x=eig(KAM,p);if(!x||x.state!=="Ok")return null;
  const v=String(x.items[i]||""),m=v.match(/\/blob\/0x[0-9a-f]+\.jpe?g$/i);
  return PROBE&&v.startsWith("data:image/")?{k:v,u:v}:m?{k:A.folge*1e6+x.nr+m[0],u:"http://"+HOST+m[0]+"?"+Date.now()}:null}
/* Das alte Bild bleibt stehen, bis das neue ganz da ist, auch unsichtbar in einem anderen Schritt. Geladen wird über Waid und behalten,
   denn INDIGO wirft es weg, sobald das nächste kommt oder die Vorschau ausgeht. */
async function ladeVorschau(k,b,el){
  const um=Date.now(),nr=++A.lfd;A[k]=b.k;if(k==="bild")A.laedt=nr;let url="";
  try{
    const r=await fetch(PROBE?b.u:"/vorschau?bild="+encodeURIComponent(b.k.replace(/^\d+/,"")));if(!r.ok)throw 0;
    url=URL.createObjectURL(await r.blob());const x=new Image();await new Promise((ja,nein)=>{x.onload=ja;x.onerror=nein;x.src=url});
    if(nr<A.gezeigt[k])throw 0; // ein neueres war schneller
    A.gezeigt[k]=nr;const alt=A.url[k];A.url[k]=url;url="";el.onload=el.onerror=null;el.src=A.url[k];el.hidden=false;if(alt)URL.revokeObjectURL(alt);
    if(k==="bild"){A.bildUm=um;A.stretchNeu=false}
  }catch(e){if(url)URL.revokeObjectURL(url)}
  if(A.laedt===nr)A.laedt=false;plane()}
function zeigeBild(){
  const fb=zahl(KAM,"CCD_INFO","WIDTH"),fh=zahl(KAM,"CCD_INFO","HEIGHT");if(fb>0&&fh>0)$("#hintergrund").style.setProperty("--format",fb+"/"+fh);
  for(const [id,p,k] of [["#foto","CCD_PREVIEW_IMAGE","bild"],["#histo","CCD_PREVIEW_HISTOGRAM","histo"]]){
    const b=k==="histo"&&schritt===2?null:blobAdresse(p,"IMAGE"),el=$(id);
    if(b&&b.k!==A[k]&&sichtbar()&&!(A.alt&&A.bildUm)){
      if(k==="histo"&&!stretchAn()){A.histo=b.k;el.hidden=true;continue} // ohne Stretch rechnet INDIGO keins und schickt ein schwarzes Bild
      ladeVorschau(k,b,el)}}
  let text=A.bildUm?"Letztes Bild, "+uhr(A.bildUm)+" Uhr":!eig(KAM,"CCD_PREVIEW")?"Die Kamera bietet keine Vorschau an":(schritt===2?fokussiert():nimmtAuf()||TEST.laeuft())?"Erscheint nach dem nächsten Bild":schritt===2?"Erscheint mit dem Autofokus":"Erscheint, sobald aufgenommen wird";
  const neu=A.stretchNeu&&A.bildUm?`Stretch ${stretchAn()?"an":"aus"} ab dem nächsten Bild`:"";if(neu)text=neu;
  $("#histotext").textContent=neu||(A.bildUm?"Bild von "+uhr(A.bildUm):"");$("#histoleer").textContent=!$("#histo").hidden?"":A.bildUm&&!stretchAn()?"Histogramm gibt es nur mit Stretch":text;
}

/* INDIGO streckt das Vorschaubild beim Rechnen. Steht der Schwarzpunkt auf 0, lässt es das Bild, wie es ist. */
const schwarz=()=>zahl(KAM,"CCD_JPEG_SETTINGS","CLIPPING_POINT");
const stretchAn=()=>!(schwarz()===0||zahl(KAM,"CCD_JPEG_SETTINGS","TARGET_BACKGROUND")===0);
function schalteStretch(){
  const an=stretchAn(),alt=Number(merk("stretch"));if(an)merk("stretch",schwarz());
  const w={CLIPPING_POINT:an?0:alt<0?alt:-2.8};if(!an&&zahl(KAM,"CCD_JPEG_SETTINGS","TARGET_BACKGROUND")===0)w.TARGET_BACKGROUND=.25;
  return tu(async()=>{await zahlSetzen(KAM,"CCD_JPEG_SETTINGS",w);A.stretchNeu=!A.stretchNeu})}

/* ---------- Kurve ---------- */
const VX=30;
function zeichneKurve(){
  const el=$("#kurve"),b=el.clientWidth,h=el.clientHeight||150,sek=Number($("#fenster").value),l=seit(sek),e=l.at(-1);if(!b||!sichtbar())return;
  const key=b+"/"+h+"/"+sek+"/"+(e?e.z:0);if(key===A.kurve)return;A.kurve=key;
  const ende=e?e.z:Date.now(),max=Math.max(1,...l.filter(x=>!x.d).map(x=>Math.max(Math.abs(x.ra),Math.abs(x.dec))));
  const o=[1,2,4,8,16,32,64,128].find(x=>x>=max)||256,x=z=>VX+(b-VX-4)*(1-(ende-z)/(sek*1e3)),y=v=>h/2-14-Math.max(-1,Math.min(1,v/o))*(h/2-20),E=bogen()?"″":"";
  let s=[o,0,-o].map(v=>`<line class="g" x1="${VX}" x2="${b}" y1="${y(v)}" y2="${y(v)}"/><text x="${VX-5}" y="${y(v)+4}" text-anchor="end">${v>0?"+":v<0?"−":""}${Math.abs(v)}${E}</text>`).join("")+`<text x="${VX}" y="${h-3}">vor ${sek<300?sek+" s":"5 min"}</text><text x="${b-4}" y="${h-3}" text-anchor="end">jetzt</text>`;
  const pf={ra:"",dec:""};let stift=false,von=null;
  l.forEach((p,i)=>{const luecke=i&&p.z-l[i-1].z>15e3;
    if(p.d){if(von===null)von=p.z;stift=false}
    if(von!==null&&(!p.d||i===l.length-1)){s+=`<rect class="d" x="${x(von)}" y="6" width="${Math.max(2,x(p.z)-x(von))}" height="${h-40}"/>`;von=null}
    if(!p.d){for(const k in pf)pf[k]+=(stift&&!luecke?"L":"M")+x(p.z).toFixed(1)+" "+y(p[k]).toFixed(1);stift=true}});
  s+=`<path class="ra" d="${pf.ra}"/><path class="dec" d="${pf.dec}"/><line id="faden" class="g" y1="6" y2="${h-34}" hidden/>`;
  el.setAttribute("viewBox",`0 0 ${b} ${h}`);setze(el,s);legende()}
const strich=k=>`<svg viewBox="0 0 22 10" aria-hidden="true"><line class="${k}" x1="0" x2="22" y1="5" y2="5"/></svg>`;
function legende(p){const e=bogen()?"″":" px",v=x=>(x>0?"+":"")+komma(x,2)+e;
  setze($("#kurvetext"),`${strich("ra")}RA ${p?v(p.ra):""} &nbsp; ${strich("dec")}Dec ${p?v(p.dec):""}${p?" &nbsp; um "+new Date(p.z).toLocaleTimeString("de-DE")+(p.d?", Dithern":""):seit(Number($("#fenster").value)).some(x=>x.d)?" &nbsp; grau: Dithern":""}`)}
$("#kurve").onpointermove=e=>{const el=$("#kurve"),r=el.getBoundingClientRect(),sek=Number($("#fenster").value),l=seit(sek+5);if(!l.length)return;
  const x=e.clientX-r.left,z=l.at(-1).z-(1-(x-VX)/(r.width-VX-4))*sek*1e3,p=l.reduce((a,b)=>Math.abs(b.z-z)<Math.abs(a.z-z)?b:a),f=$("#faden");
  if(f){f.setAttribute("x1",x);f.setAttribute("x2",x);f.removeAttribute("hidden")}legende(p)};
$("#kurve").onpointerleave=()=>{const f=$("#faden");if(f)f.setAttribute("hidden","");legende()};
function guideWerte(){
  const m=mittel(Number($("#fenster").value)),e=bogen()?"″":" px",ph=zahl(GUI,STATS,"PHASE");
  if(!m)return zeile(!imGuiding()?"Aus":ph===0?"Wartet":PHASE[ph]||"–","Guiding");
  const r=bogen()&&pixel()>0?m.ges/pixel():0;
  return zeile(komma(m.ges,2)+e,"<span class=lang>Fehler gesamt</span><span class=knapp>Gesamt</span>",r>1.5?"schlecht":r>1?"mittel":r?"gut":"")+zeile(komma(m.ra,2)+e,`<span class=knapp>${strich("ra")}</span>RA`)+zeile(komma(m.dec,2)+e,`<span class=knapp>${strich("dec")}</span>Dec`)+zeile(komma(m.snr,0),"Signal<span class=lang> des Leitsterns</span>",A.basis&&m.snr<A.basis*GRENZE.signal?"schlecht":"")}

/* ---------- 3D-Ansicht, wird erst geladen, wenn man sie sieht ---------- */
function zeigeMontierung(m){
  const breite=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE"),ohne=isNaN(m.ha)||isNaN(m.dec)||Math.abs(m.dec)>89.5;
  $("#mounttext").textContent=breite<0?"Die 3D-Ansicht gibt es nur für die Nordhalbkugel":m.park?"Parkposition":ohne?"Zeigt zum Pol":`Stundenwinkel ${komma(m.ha,1)} h, Dec ${komma(m.dec,0)}°`;
  if(breite<0)return;
  if(A.view===null){A.view=false;import("/mount3d.js").then(x=>{A.view=new x.MountView($("#mount"));A.mount="";plane()}).catch(()=>{$("#mount").hidden=true;$("#mounttext").textContent="Dieser Browser kann die 3D-Ansicht nicht zeigen"})}
  if(!A.view)return;
  const s={ha:ohne?null:Math.round(m.ha*50)/50,dec:ohne?null:Math.round(m.dec*5)/5,pier:m.seite==="EAST"?"East":"West",lat:isNaN(breite)?50:breite},k=JSON.stringify(s);
  if(k!==A.mount){A.mount=k;A.view.update(s)}}

/* ---------- Werte des letzten Bildes, neben dem Histogramm ---------- */
/* Die Adresse nennt INDIGO nur, wenn ein Bild fertig wird. Abrufen lässt es sich bis zum nächsten. */
const B={nr:1,geholt:0,laeuft:false,w:null,pfad:merk("blob")};
async function holeBildwerte(){
  if(PROBE){if(A.bildUm&&B.geholt!==A.bildUm){B.geholt=A.bildUm;B.w={breite:6224,hoehe:4168,bit:16,kanaele:["R","G","B"].map((n,i)=>({n,min:680+9*i,max:[4437,6696,65535][i],mittel:771+i,median:770+i,satt:Q.get("stoerung")==="satt"&&i===2?1.3:i===2?.002:0}))}}return}
  if(!B.pfad||!eig(KAM,"CCD_IMAGE")||B.laeuft||B.geholt===B.nr||!sichtbar())return;
  if(eig(KAM,"CCD_PREVIEW")&&A.bildUm&&B.um&&A.bildUm<B.um-1e4)return; // die Werte sollen zum gezeigten Bild gehören, und das ist noch das alte
  B.laeuft=true;B.geholt=B.nr;
  try{const r=await fetch("/bildwerte?bild="+encodeURIComponent(B.pfad)),d=await r.json();if(!r.ok)throw 0;B.w=d}catch(e){B.w=null}
  B.laeuft=false;plane()}
/* Ein paar ausgebrannte Sterne sind normal, erst ab 1 von 1000 Pixeln einer Farbe gilt das Bild als gesättigt. */
const gesaettigt=()=>!!B.w&&B.w.kanaele.some(k=>k.satt>.1);
function zeigeBildwerte(){
  const w=B.w,k=w?w.kanaele:["R","G","B"].map(n=>({n})),z=v=>v===undefined?"–":v.toLocaleString("de-DE"),voll=w?2**w.bit-1:0;
  setze($("#bildwerte"),`<tr><td>${w?w.bit+" Bit":""}</td>${k.map(x=>`<th class="k${x.n}">${x.n||"Alle"}</th>`).join("")}</tr>`+[["Min","min"],["Max","max"],["Mittel","mittel"],["Median","median"]].map(([t,f])=>`<tr><td>${t}</td>${k.map(x=>`<td class="k${x.n}"${f==="max"&&x[f]>=voll&&w?' title="Ausgebrannt"':""}>${z(x[f])}</td>`).join("")}</tr>`).join(""))}

/* ---------- Montierung bewegen, solange die Taste gehalten wird ---------- */
/* Der Browser meldet sich alle 300 ms bei Waid. Bleibt das aus, hält Waid die Montierung an, siehe fahren.py. */
const STUFEN=["GUIDE","CENTERING","FIND","MAX"],STUFENNAME=["Guiding","Zentrieren","Suchen","Schnell"];
/* INDIGO meldet die Geschwindigkeit nicht. Die Werte stehen fest in indigo_mount_synscan.c: Vielfaches der Sterngeschwindigkeit (15″/s), bei Guiding 1× in Dec und 2× in RA. */
const SYNSCAN=["1–2× · 15–30″/s","32× · 8′/s","100× · 25′/s","825× · 3,4°/s"];
const stufenText=i=>STUFENNAME[i]+(/^Mount SynScan/.test(gewaehlt(MON,"FILTER_MOUNT_LIST")||"")?" "+SYNSCAN[i]:"");
let fahrt=null,bremst=null;
/* Nach dem Loslassen bremst die Montierung ab. INDIGO meldet die Achse so lange als beschäftigt, bis sie steht. Die erste halbe Sekunde überbrückt den Weg bis zur Meldung. */
const achseLaeuft=()=>["MOUNT_MOTION_RA","MOUNT_MOTION_DEC"].some(p=>{const e=eig(MON,p);return!!e&&(e.state==="Busy"||Object.values(e.items).includes(true))});
function zeigeBremsen(){
  if(bremst&&(fahrt||Date.now()-bremst.seit>500&&!achseLaeuft())){bremst.b.classList.remove("bremst");bremst=null}
  if(bremst){bremst.b.classList.add("bremst");clearTimeout(bremst.uhr);bremst.uhr=setTimeout(plane,520)}}
/* Beim Ziehen gilt die gewählte Stufe, bis INDIGO sie bestätigt haben kann. Sonst springen Regler und Text bei jeder Anzeige zurück. */
let tempoWahl={bis:0};
const fahrGrund=()=>PA.schleife||paMisst()?"Gesperrt: PA läuft":MONT.text()?MONT.text():!eig(MON,"MOUNT_MOTION_RA")||!gewaehlt(MON,"FILTER_MOUNT_LIST")?"Keine Montierung":geparkt()?"Geparkt":nimmtAuf()?"Gesperrt: Aufnahme läuft":busy(GUI)?"Gesperrt: Guiding läuft":solver()&&busy(solver())||busy(KAM)?"Gesperrt: INDIGO arbeitet":"";
function zeigeFahren(){
  const g=fahrGrund(),r=$("#tempo"),ist=STUFEN.indexOf(gewaehlt(MON,"MOUNT_SLEW_RATE")),zieht=ist>=0&&Date.now()<tempoWahl.bis,i=zieht?tempoWahl.i:ist;
  if(g&&fahrt)fahrEnde();
  zeigeBremsen();
  document.querySelectorAll("#fahren [data-richtung]").forEach(b=>{b.disabled=!!g});r.disabled=i<0||!!fahrt;
  if(!zieht)r.value=Math.max(0,i);
  $("#fahrtext").textContent=!zieht&&g||(bremst?"Bremst ab …":i<0?"":fahrt&&!i?"Kaum sichtbar langsam":stufenText(i))}
async function fahrMelden(f,an){
  if(PROBE){ws.fahre(f.richtung,an);return}
  const r=await fetch("/montierung/fahren",{method:"POST",keepalive:!an,headers:{"Content-Type":"application/json"},body:JSON.stringify({nr:f.nr,richtung:f.richtung,an})}),d=await r.json();
  if(!r.ok)throw Error(d.fehler||"Waid hat die Fahrt abgelehnt.");
  if(an&&!d.faehrt&&fahrt===f)fahrEnde()}
function fahrStart(b){
  if(fahrt||b.disabled)return;fehler="";
  const f=fahrt={nr:Date.now(),richtung:b.dataset.richtung,b},sende=()=>fahrMelden(f,true).catch(e=>{if(fahrt===f){fahrEnde();zeigeFehler(e)}});
  b.classList.add("faehrt");f.takt=setInterval(sende,300);sende();plane()}
function fahrEnde(){
  const f=fahrt;if(!f)return;fahrt=null;clearInterval(f.takt);f.b.classList.remove("faehrt");
  if(bremst)bremst.b.classList.remove("bremst");bremst={b:f.b,seit:Date.now()};
  fahrMelden(f,false).catch(()=>{});plane()}
$("#fahren").addEventListener("pointerdown",e=>{const b=e.target.closest("[data-richtung]");if(!b||e.button)return;try{b.setPointerCapture(e.pointerId)}catch(x){}fahrStart(b)});
for(const t of["pointerup","pointercancel","lostpointercapture"])$("#fahren").addEventListener(t,fahrEnde);
$("#fahren").addEventListener("keydown",e=>{const b=e.target.closest("[data-richtung]");if(b&&(e.key===" "||e.key==="Enter")){e.preventDefault();if(!e.repeat)fahrStart(b)}});
$("#fahren").addEventListener("keyup",fahrEnde);
/* Beim Wechsel der Taste gibt die vorherige den Fokus ab, erst nach dem Drücken der neuen. Nur die gedrückte selbst zählt als losgelassen. */
$("#fahren").addEventListener("focusout",e=>{if(fahrt&&e.target===fahrt.b)fahrEnde()});$("#fahren").addEventListener("contextmenu",e=>e.preventDefault());
addEventListener("blur",fahrEnde);addEventListener("pagehide",fahrEnde);document.addEventListener("visibilitychange",fahrEnde);
$("#tempo").oninput=e=>{tempoWahl={i:Number(e.target.value),bis:Date.now()+10000};zeigeFahren()};
$("#tempo").onchange=e=>{
  const w=tempoWahl={i:Number(e.target.value),bis:Date.now()+3000};setTimeout(plane,3050);
  tu(async()=>{try{await schalte(MON,"MOUNT_SLEW_RATE",STUFEN[w.i])}catch(x){w.bis=0;throw x}})};

/* ---------- Fokussierer: jeder Druck fährt eine feste Schrittzahl, danach steht er von selbst ---------- */
const FOKUSSCHRITTE=[1,5,10,25,50,100,250,500];
let fokusLaeuft=false;
const fokusStufe=()=>{const v=merk("fokusstufe");return v!==null&&FOKUSSCHRITTE[v]?Number(v):2};
const fokusFaehrt=()=>["FOCUSER_STEPS","FOCUSER_POSITION"].some(p=>(eig(KAM,p)||{}).state==="Busy");
const fokusGrund=()=>!gewaehlt(KAM,"FILTER_FOCUSER_LIST")||!eig(KAM,"FOCUSER_STEPS")||!eig(KAM,"FOCUSER_DIRECTION")?"Kein Fokussierer":nimmtAuf()?"Gesperrt: Aufnahme läuft":busy(KAM)==="FOCUSING"?"Gesperrt: Autofokus läuft":solver()&&busy(solver())?"Gesperrt: INDIGO arbeitet":wert(KAM,"FOCUSER_MODE","AUTOMATIC")===true?"Gesperrt: Automatik an":"";
function zeigeFokus(){
  const g=fokusGrund(),f=fokusFaehrt(),r=$("#fokusstufe"),n=FOKUSSCHRITTE[fokusStufe()],pos=zahl(KAM,"FOCUSER_POSITION","POSITION");
  document.querySelectorAll("#fokuspad [data-fokus]").forEach(b=>{b.disabled=!!g||f||fokusLaeuft});
  $("#fokusstopp").disabled=!f||busy(KAM)==="FOCUSING"||nimmtAuf();r.value=fokusStufe();
  $("#fokuspos").textContent="Fokus "+(isNaN(pos)?"–":pos.toLocaleString("de-DE"));$("#fokustext").textContent=g||(f?"Fährt":n+(n===1?" Schritt":" Schritte"))}
async function fokusFahre(richtung,schritte=FOKUSSCHRITTE[fokusStufe()]){
  if(fokusLaeuft||fokusGrund()||fokusFaehrt())return;
  fokusLaeuft=true;plane();
  try{
    if(gewaehlt(KAM,"FOCUSER_DIRECTION")!==richtung)await schalte(KAM,"FOCUSER_DIRECTION",richtung);
    if(gewaehlt(KAM,"FOCUSER_DIRECTION")!==richtung)throw Error("INDIGO hat die Richtung des Fokussierers nicht übernommen.");
    if(fokusGrund())return;
    await zahlSetzen(KAM,"FOCUSER_STEPS",{STEPS:schritte})}
  finally{fokusLaeuft=false;plane()}}
$("#fokuspad").onclick=e=>{const b=e.target.closest("button");if(!b||b.disabled)return;tu(()=>b.id==="fokusstopp"?schalte(KAM,"FOCUSER_ABORT_MOTION","ABORT_MOTION"):fokusFahre(b.dataset.fokus))};
$("#fokusstufe").oninput=e=>{merk("fokusstufe",e.target.value);zeigeFokus()};

/* ---------- Tafel Anlage: bei den Geräten immer, bei der Aufnahme auf Wunsch ---------- */
const anlageAn=()=>offen&&(schritt===1||schritt===6&&merk("anlage")==="an");
const L={vor:null,last:NaN,um:0,grad:NaN,ram:NaN,knapp:false,wlan:undefined,ap:undefined};
/* Gesamtlast, Temperatur und RAM des Rechners, auf dem Waid läuft. Ohne offene Tafel nur alle 30 s, für die Warnung. */
async function holeRechner(){
  const alt=Date.now()-L.um;if(alt<(anlageAn()&&sichtbar()?2900:3e4))return;
  L.um=Date.now();let n;
  if(PROBE)n={frei:0,gesamt:0,grad:51,ram:Q.get("stoerung")==="ram"?620:9700,ram_gesamt:11801,...{ohne:{},weg:{wlan:null,ap:null},schwach:{wlan:-79,ap:1}}[Q.get("wlan")]||{wlan:-58+Math.round(3*Math.random()),ap:2}};
  else try{const r=await fetch("/rechner");if(!r.ok)throw 0;n=await r.json()}catch(e){n={}}
  const v=L.vor;L.vor=n.gesamt>=0?n:null;L.grad=n.grad??NaN;L.ram=n.ram??NaN;L.wlan=n.wlan;L.ap=n.ap;
  const grenze=Math.min(1024,n.ram_gesamt/10);L.knapp=L.ram<grenze*(L.knapp?1.2:1); // etwas Abstand, damit die Warnung nicht flackert
  if(PROBE)L.last=10+20*Math.random();
  else if(!v||!L.vor||alt>2e4||n.gesamt<v.gesamt){L.last=NaN;if(L.vor&&anlageAn())L.um=Date.now()-2e3}
  else if(n.gesamt>v.gesamt)L.last=100*(1-(n.frei-v.frei)/(n.gesamt-v.gesamt))}
setInterval(holeRechner,1000);
const rechnerAlarme=()=>L.knapp?[`Der Arbeitsspeicher des INDIGO-Rechners wird knapp: nur noch ${komma(L.ram/1024)} GB frei.`]:[];
function anlageWerte(){
  const z=(n,p,i,t,schlecht)=>{const x=eig(KAM,p),v=zahl(KAM,p,i);if(!x||isNaN(v))return"";const s=x.state==="Alert"||schlecht&&schlecht(v)?"nein":x.state==="Busy"?"offen":"ok";return`<li><span class="z ${s}">${Zeichen[s]}</span>${n}<b>${t(v)}</b></li>`};
  const cpu=isNaN(L.last)?"offen":L.last>90?"warn":"ok",heiss=isNaN(L.grad)?"offen":L.grad>90?"nein":L.grad>80?"warn":"ok";
  const stufe=(n,muster)=>{const p=Object.keys(G[KAM]||{}).find(k=>muster.test(k)&&Object.values(G[KAM][k].items).some(v=>typeof v==="number"));if(!p)return""; // heißt je Kamera anders
    const i=Object.keys(G[KAM][p].items).find(k=>typeof G[KAM][p].items[k]==="number"),max=(hoechst[KAM+"/"+p]||{})[i];return z(n,p,i,v=>v===0?"aus":max>1&&max<=20?`${v} von ${max}`:komma(v,0))};
  return z("Kameratemperatur","CCD_TEMPERATURE","TEMPERATURE",v=>komma(v)+" °C")+z("Kühlleistung","CCD_COOLER_POWER","POWER",v=>wert(KAM,"CCD_COOLER","ON")===true?komma(v,0)+" %":"aus")+stufe("Fensterheizung",/HEATER|DEW/)+stufe("Lüfter",/(^|_)FAN(_|$)/)
    +z("Fokus-Position","FOCUSER_POSITION","POSITION",v=>v.toLocaleString("de-DE"))+z("Fokus-Temperatur","FOCUSER_TEMPERATURE","TEMPERATURE",v=>komma(v)+" °C")
    +`<li><span class="z ${cpu}">${Zeichen[cpu]}</span>CPU-Last<b>${isNaN(L.last)?"–":komma(L.last,0)+" %"}</b></li>`+(isNaN(L.grad)?"":`<li><span class="z ${heiss}">${Zeichen[heiss]}</span>CPU-Temperatur<b>${komma(L.grad,0)} °C</b></li>`)+wlanWerte()+z("Freier Speicher"+SPEICHER.kurz(),"AGENT_IMAGER_DISK_USAGE","FREE",()=>komma(SPEICHER.frei()/1024)+" GB",()=>SPEICHER.frei()<500)}

/* WLAN: die eigene Verbindung des Rechners ins Heimnetz und die Geräte an seinem Zugangspunkt. Ohne WLAN fehlen beide Zeilen. */
function wlanWerte(){
  if(L.wlan===undefined)return"";
  const d=L.wlan,z=(s,n,t)=>`<li><span class="z ${s}">${Zeichen[s]}</span>${n}<b>${t}</b></li>`;
  return z(d===null?"offen":d<-75?"warn":"ok","Heim-WLAN",d===null?"getrennt":(d>=-60?"sehr gut":d>=-67?"gut":d>=-75?"mäßig":"schwach")+` (${komma(d,0)} dBm)`)
    +z(L.ap===null?"offen":"ok","Astro-AP",L.ap===null?"aus":L.ap===1?"1 Gerät":L.ap+" Geräte")}

const anlageProblem=()=>L.knapp||anlageWerte().includes('class="z nein"');

/* ---------- Statusbereich, in jedem Schritt sichtbar ---------- */
/* Das wievielte Bild von wie vielen, bei einer Serie wie in einer Sequenz. Oben und unten steht dasselbe. */
function bildStand(){
  if(!nimmtAuf())return null;const x=sequenz()&&SEQ.bilder();if(x)return x;
  const nr=zahl(KAM,"AGENT_IMAGER_STATS","FRAME")||0,von=zahl(KAM,"AGENT_IMAGER_STATS","FRAMES")||0;return von>(sequenz()?1:0)?{nr,von}:null}
const bildText=x=>x.nr===null?"Endet":`${x.nr} von ${x.von}`;
function fortschritt(st){ // Wert, Text, Anteil, Farbe
  const n=i=>zahl(KAM,"AGENT_IMAGER_STATS",i),x=bildStand(),anteil=x&&(x.nr===null?1:x.nr?(x.nr-1+(belichtungsstand()||0))/x.von:0);
  if(sequenz()){const e=zahl(SKR,"SEQUENCE_STATE","EXPOSURE")||0,t=zahl(SKR,"SEQUENCE_STATE","EXPOSURE_TOTAL")||0;
    return[x?bildText(x):t?Math.round(100*e/t)+" %":"Läuft",t&&!(x&&x.nr===null)?"fertig "+uhr(Date.now()+(t-e)*1e3):"Sequenz",x?anteil:t?e/t:0]}
  if(nimmtAuf()){const b=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE")||0,rest=x?Math.max(0,x.von-x.nr)*b+(n("EXPOSURE")||0):0;
    return[x?bildText(x):"Läuft",x?"fertig "+uhr(Date.now()+rest*1e3):"",anteil||0]}
  if(frisch(S.fertig))return["Fertig","Aufnahmen seit "+uhr(S.fertig),1,"gut"];
  const k=st.slice(0,6).filter(x=>!fertig(x)).length;return[k?"Wartet":"Bereit",k?`noch ${k} Schritt${k>1?"e":""}`:"alles geprüft",0,k?"":"gut"]}
/* Was gerade aufgenommen wird: das geplante Ziel, bei Kalibrierbildern deren Name. */
const gradMin=(v,a,b)=>{const s=Math.round(Math.abs(v)*60);return(v<0?"−":"")+Math.floor(s/60)+a+" "+String(s%60).padStart(2,"0")+b};
function objektFeld(){
  const p=P(),da=p.ra!=null&&p.dec!=null;
  if(kalSerie())return[0,"Planung",wert(KAM,"CCD_LOCAL_MODE","OBJECT")||"Kalibrierbilder","ohne Ziel"];
  return[0,"Planung",p.name||"Kein Ziel",da?gradMin(p.ra,"hr","'")+" · "+gradMin(p.dec,"°","'"):p.name?"ohne Koordinaten":"nicht geplant"]}
/* Kamerawinkel im Status: was noch zu drehen ist, sobald das Ziel gelöst wurde. */
function winkelFeld(){
  const p=P(),w=geloest(),soll=p.pa==null?"kein Winkel geplant":"Soll "+komma((p.pa%180+180)%180)+"°";
  if(misst()&&!paMisst())return[4,"Winkel","Misst",soll,"mittel"];
  if(!w||p.ra===undefined||abstand(Number(w.RA),Number(w.DEC),p.ra,p.dec)>.5)return[4,"Winkel","Ungeprüft",soll];
  if(p.pa==null)return[4,"Winkel",komma((Number(w.ANGLE)%180+180)%180)+"°",soll];
  const r=Math.abs(rest(p.pa,Number(w.ANGLE)));return[4,"Winkel",r<=1?"Passt":komma(r)+"°",r<=1?soll:"noch drehen",r<=1?"gut":r<=3?"mittel":"schlecht"]}
/* Ein Feld je Schritt, in der Reihenfolge der Schritte. */
function statusFelder(st){
  const f=[],p=fortschritt(st),ph=zahl(KAM,"AGENT_IMAGER_STATS","PHASE"),was=busy(KAM),t=zahl(KAM,"CCD_TEMPERATURE","TEMPERATURE"),m=montierung();
  f.push(objektFeld());
  f.push([6,kalSerie()?bildart().n:"Aufnahme",p[0],p[1],p[3]]);
  const rest=zahl(KAM,"AGENT_IMAGER_STATS","EXPOSURE"),kuehl=isNaN(t)?"":komma(t,rampeAktiv()?0:1)+" °C"+(rampeAktiv()?" · "+rampeRest():wert(KAM,"CCD_COOLER","ON")===true?", gekühlt":"");
  /* Sind alle Geräte da und die Prüfung meldet trotzdem ein Problem, liegt es an einer Einstellung. */
  const ge=GERAETE.kurz(),einst=ge[1]==="gut"&&st[1]==="nein"&&!nimmtAuf(),bild=was&&was!=="FOCUSING"?ph===3?Math.ceil(rest||0)+" s":BILDPHASE[ph]||"":"";
  f.push([1,"Geräte",ge[0],einst?"Werte prüfen":bild?(isNaN(t)?"Bild ":komma(t,0)+" °C · ")+bild:kuehl,einst?"":ge[1]]);
  const g=mittel(60),gp=zahl(GUI,STATS,"PHASE"),r=g&&bogen()&&pixel()>0?g.ges/pixel():0;
  f.push(!imGuiding()?[5,"Guiding","Aus",kalibriert()?"kalibriert":"unkalibriert",nimmtAuf()&&lights()&&!(S.haken||{})[5]?"schlecht":""]
    :A.verloren?[5,"Guiding","Stern weg","wartet","schlecht"]
    :gp!==0||!g?[5,"Guiding",gp===0?"Startet":"Läuft an",PHASE[gp]||"","mittel"]
    :[5,"Guiding",komma(g.ges,2)+(bogen()?"″":" px"),"Signal "+komma(g.snr,0),r>1.5?"schlecht":r>1?"mittel":r?"gut":""]);
  const flip=ereignisse(m).find(x=>x.flip),s=inSek(m,flip?flip.h:0),mer=isNaN(m.ha)||m.pol?"":flip?s>0?"Flip in "+dauer(s):"Flip fällig":m.seite==="EAST"&&m.ha>0?"Pier Ost":"Mer. "+(s>0?"in ":"seit ")+dauer(Math.abs(s));
  const pa=frisch((S.pa||{}).zeit)?S.pa:null;f.push(winkelFeld(),NULLEN.aktiv()?[3,"Montierung","Startet neu","wird genullt","mittel"]:[3,"Montierung",!gewaehlt(MON,"FILTER_MOUNT_LIST")?"Fehlt":MONT.faehrt()?"Fährt":m.park?"Geparkt":m.folgt?"Folgt":"Steht",nimmtAuf()||st[3]==="weg"?m.folgt?mer:m.park?"":"Nachführung aus":pa?"Polar "+komma(pa.fehler)+"′":"Polar ungeprüft",!gewaehlt(MON,"FILTER_MOUNT_LIST")||nimmtAuf()&&lights()&&!m.folgt?"schlecht":""]);
  const pos=zahl(KAM,"FOCUSER_POSITION","POSITION"),tf=zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"),af=frisch((S.af||{}).zeit)?S.af:null,dt=af&&af.temp!=null?tf-af.temp:NaN;
  f.push(was==="FOCUSING"?[2,"Fokus","Läuft",isNaN(pos)?"":"Position "+pos,"mittel"]:isNaN(pos)?[2,"Fokus","Fehlt","kein Fokussierer","schlecht"]:[2,"Fokus",af?"um "+uhr(af.zeit):"Ungeprüft",af?isNaN(dt)?"Position "+pos:`seitdem ${dt>0?"+":""}${komma(dt)} °C`:"Position "+pos,af?Math.abs(dt)>2?"mittel":"gut":""]);
  if(KAL.misst())f.find(x=>x[0]===6).splice(2,3,"Misst","Zur Messung","mittel");
  f.sort((a,b)=>a[0]-b[0]);
  return{f,anteil:p[2]}}
/* Reicht der Platz nicht, wird die Schrift kleiner, damit keine Zahl abgeschnitten wird. */
let gepasst="";
const zuBreit=x=>{const r=document.createRange();r.selectNodeContents(x);return r.getBoundingClientRect().width>x.getBoundingClientRect().width-.1}; // scrollWidth rundet
function passeFelder(){
  const el=$("#felder"),key=el.clientWidth+document.documentElement.className+el._h;if(key===gepasst||!el.clientWidth)return;gepasst=key;
  let l=[...el.querySelectorAll("b,small")];l.forEach(x=>{x.style.fontSize=""});
  for(let i=0;i<12;i++){ // erst alle messen, dann alle ändern
    l=l.filter(zuBreit);if(!l.length)break;
    l.map(x=>[x,parseFloat(getComputedStyle(x).fontSize)*Math.min(.97,x.clientWidth/x.scrollWidth),x===el.querySelector("b")?12:8.5]).forEach(([x,g,min])=>x.style.setProperty("font-size",Math.max(min,g)+"px"))}}
addEventListener("resize",()=>plane());
function zeigeStatus(st){
  const da=offen&&Date.now()-geladen>1200,x=da?statusFelder(st):{f:[objektFeld(),...["Geräte","Fokus","Montierung","Winkel","Guiding","Aufnahme"].map((n,i)=>[i+1,n,"–",""])],anteil:0},b=$("#serie");$("#fortschritt").style.visibility=nimmtAuf()?"":"hidden";b.value=x.anteil;
  b.setAttribute("aria-label","Fortschritt der ganzen Aufnahme");
  /* Das Zeichen neben dem Namen ist die Prüfung des Schritts, die Farbe der Zahl der Zustand gerade jetzt. */
  setze($("#felder"),x.f.map(([s,n,w,t,k])=>{const z=!da||s===6&&nimmtAuf()&&st[6]!=="nein"?"":st[s];
    return`<button ${s===6&&da&&KAL.misst()?'data-t="kalib"':`data-s="${s}"`}${s===schritt?' aria-current="step"':""} title="${sicher(`${s+1}. ${SCHRITTE[s].n}${z?", "+ZUSTAND[z]:""}. ${n}: ${w}${t?", "+t:""}`)}"><small>${n}${z?` <span class="z ${z}">${Zeichen[z]}</span>`:""}</small><b class="${k||""}">${sicher(w)}</b><small>${sicher(t||"")}</small></button>`}).join(""));passeFelder()}

/* ---------- Bildseiten: das letzte Bild füllt den Bildschirm, alles andere liegt darüber ---------- */
const mitBild=()=>schritt===6||schritt===2; // Autofokus und Aufnahme zeigen das Bild
const bildmodus=mitBild;
/* Bei Kalibrierbildern sind Guiding, Montierung, Slew und Fokussierer ohne Nutzen. Sie sind dann aus, die Auswahl im Menü bleibt für danach. */
const OHNEHIMMEL=["guide","mount","fahren","fokus","kontrolle"], ohneHimmel=()=>schritt===6&&kalSerie();
const klein=()=>(merk("klein")||"").split(",").filter(Boolean);
function zeigeAnsicht(){
  const an=bildmodus(),h=document.documentElement,kal=ohneHimmel(),zu=kal?[...klein(),"guide","mount"]:klein();
  if(h.classList.contains("vollbild")!==an){h.classList.toggle("vollbild",an);scrollTo(0,0)}
  h.classList.toggle("mit-af",schritt===2);for(const f of ["guide","mount","histo","stern","afkurve","reihe"])h.classList.toggle("klein-"+f,an&&zu.includes(f));
  h.classList.toggle("mit-anlage",an&&anlageAn());h.classList.toggle("mit-geraete",schritt===1&&offen);h.classList.toggle("mit-verlauf",schritt===6&&merk("verlauf")==="an");h.classList.toggle("mit-fokus",an&&!kal&&merk("fokus")==="an");h.classList.toggle("mit-fahren",an&&!kal&&merk("fahren")==="an");if(!an&&schritt!==3||!offen)fahrEnde();if(!an)nurBild=false;h.classList.toggle("nurbild",nurBild);
  zeigeEbenen()}
/* Menü neben dem Burgermenü: was über dem Bild liegt, und die Nachtsicht. Es bleibt offen, damit man mehreres umschalten kann.
   Ein roter Punkt am Knopf meldet ein Problem in einer ausgeblendeten Ebene. */
let ebenenAuf=false;
function zeigeEbenen(){
  const zu=klein(),af=schritt===2,tafel=(k,n)=>[k,n,!zu.includes(k)],wahl=(k,n)=>[k,n,merk(k)==="an"],m=montierung();
  const l=!bildmodus()?[]:[...(af?[tafel("stern","Stern"),tafel("afkurve","Fokuskurve"),tafel("reihe","Bilder je Position")]:[tafel("guide","Guiding"),tafel("histo","Histogramm"),[...wahl("kuehlung","Kühlung"),!eig(KAM,"CCD_COOLER")?"Kamera hat keine":"anstelle des Histogramms"],[...wahl("kontrolle","Bildkontrolle"),"anstelle des Histogramms"]]),tafel("mount","Montierung"),wahl("fahren","Slew"),wahl("fokus","Fokussierer"),
    ...(af?[]:[wahl("anlage","Anlage"),wahl("verlauf","Verlauf")]),["stretch","Bild strecken",stretchAn(),"ab dem nächsten Bild"]];
  const kal=ohneHimmel(),sperr=k=>kal&&OHNEHIMMEL.includes(k);l.forEach(x=>{if(sperr(x[0])||x[0]==="kontrolle"&&!lights()){x[2]=x[0]==="kontrolle"&&!kal&&x[2];x[3]="bei Kalibrierbildern aus"}else if(x[0]==="kontrolle"&&x[2]&&!kontrolleZeigt())x[3]="erscheint mit der Aufnahme"});
  const lage=!offen?{}:{kuehlung:rampeAktiv()&&["gut",KU.s.art==="waermen"?"wärmt auf":"kühlt ab"],histo:gesaettigt()&&["schlecht","gesättigt"],guide:imGuiding()&&(A.verloren?["schlecht","ohne Leitstern"]:guidet()&&["gut","aktiv"]),mount:m.folgt&&!m.park&&gewaehlt(MON,"FILTER_MOUNT_LIST")&&["gut","führt nach"],anlage:anlageProblem()&&["schlecht","meldet ein Problem"]};
  const zeile=(k,n,an,[farbe,text])=>`${bildchen(k)}<span>${n}${text?`<small class="${farbe}">${text}</small>`:""}</span><i aria-hidden="true">${an?"✓":""}</i>`;
  setze($("#tafeln"),l.map(([k,n,an,t])=>`<button type="button" data-tafel="${k}" aria-pressed="${an}"${sperr(k)||k==="stretch"&&!eig(KAM,"CCD_JPEG_SETTINGS")?" disabled":""}>${zeile(k,n,an,!sperr(k)&&lage[k]||["",t||""])}</button>`).join(""));
  const nacht=document.documentElement.classList.contains("nacht"),b=$("#ebenenknopf");setze($("#nacht"),zeile("mond","Nachtsicht",nacht,["",""]));$("#nacht").setAttribute("aria-pressed",nacht);
  $("#ebenenliste").hidden=!ebenenAuf;b.setAttribute("aria-expanded",ebenenAuf);b.classList.toggle("problem",l.some(([k,,an])=>!an&&!sperr(k)&&lage[k]&&lage[k][0]==="schlecht"))}
$("#ebenenknopf").onclick=()=>{ebenenAuf=!ebenenAuf;zeigeEbenen()};
document.addEventListener("pointerdown",e=>{if(ebenenAuf&&!e.target.closest("#ebenen")){ebenenAuf=false;zeigeEbenen()}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&ebenenAuf){ebenenAuf=false;zeigeEbenen();$("#ebenenknopf").focus()}});
$("#tafeln").onclick=e=>{const b=e.target.closest("[data-tafel]");if(!b)return;const f=b.dataset.tafel,w=klein();if(f==="stretch")return schalteStretch();if(["anlage","fahren","fokus","verlauf","kuehlung","kontrolle"].includes(f)){fahrEnde();if(merk(f)!=="an"&&(f==="kuehlung"||f==="kontrolle"))merk(f==="kuehlung"?"kontrolle":"kuehlung","aus");merk(f,merk(f)==="an"?"aus":"an");return plane()}
  merk("klein",(w.includes(f)?w.filter(x=>x!==f):[...w,f]).join(","));plane()};
const BILDCHEN={kontrolle:'<path d="M9 3l1.8 5.2L16 10l-5.2 1.8L9 17l-1.8-5.2L2 10l5.2-1.8zM12 21l4-4 2.500 2L22 15"/>',kuehlung:'<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9 3.5l3 3 3-3M9 20.5l3-3 3 3M3 11l4-1.5L6.2 5.3M21 13l-4 1.5.8 4.2M3 13l4 1.5-.8 4.2M21 11l-4-1.5.8-4.2"/>',verlauf:'<path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5"/>',mond:'<path d="M20 14.5A8.5 8.5 0 119.5 4 7 7 0 0020 14.5z"/>',bild:'<path d="M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5"/><circle cx="15.5" cy="9" r="1.5"/>',liste:'<path d="M3 4h7v16H3zM14 4h7v7h-7zM14 15h7v5h-7z"/>',ein:'<path d="M4 4v16M20 12H9M13 8l-4 4 4 4"/>',aus:'<path d="M4 4v16M9 12h11M16 8l4 4-4 4"/>',fahren:'<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',anlage:'<path d="M14 14.5V5a2.5 2.5 0 00-5 0v9.5a4.5 4.5 0 105 0zM11.5 9v8M17.5 6H21M17.5 10H21"/>',guide:'<circle cx="12" cy="12" r="9.5"/><path d="M16.5 7.5l-3.5 9-1.8-4-4-1.8z"/>',mount:'<path d="M5 9l11-6 3 5-11 6zM11 13l-5 9M12 13l5 9M12 13v5"/>',histo:'<path d="M2 21h20M5 21v-6M9 21V4M13 21V9M17 21v-7"/>',
  stern:'<path d="M3 20h4c3 0 3-15 5-15s2 15 5 15h4"/><path d="M4 5h3M5.5 3.5v3M18 6h3M19.5 4.5v3"/>',afkurve:'<path d="M3 3v18h18M6 6c2 11 4 11 6 11s5 0 8-11"/>',reihe:'<path d="M2 7h5v10H2zM9.5 7h5v10h-5zM17 7h5v10h-5z"/>',
  stretch:'<circle cx="12" cy="12" r="9"/><path d="M12 3v18M12 7h7M12 12h9M12 17h7"/>',
  fokus:'<path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/><circle cx="12" cy="12" r="3.5"/>'};
const bildchen=k=>`<svg class="bild" viewBox="0 0 24 24" aria-hidden="true">${BILDCHEN[k]}</svg>`;

/* Doppelklick oder Doppeltipp auf das Bild blendet alles andere aus und wieder ein. Warnungen bleiben sichtbar.
   Gezählt werden pointerup, weil Tablets auf reinen Flächen oft weder click noch dblclick melden. */
let nurBild=false,tipp=null,tippAb=null;
const UEBERBILD="button,a,input,select,label,dialog,#kopf,#status,#alarm,#rechts,#verlauf,#kuehlfeld,#guide,#histofeld,#montierung,#punkte,#anlage,#fahren,#fokuspad,#sternfeld,#afkurve,#reihe button"; // liegt auf den Bildseiten über dem Bild
const aufBild=e=>bildmodus()&&e.isPrimary&&e.button===0&&!e.target.closest(UEBERBILD);
document.addEventListener("pointerdown",e=>{tippAb=aufBild(e)?[e.clientX,e.clientY]:null;if(!tippAb)tipp=null});
document.addEventListener("pointercancel",()=>{tipp=tippAb=null});
document.addEventListener("pointerup",e=>{
  const nah=p=>p&&Math.hypot(e.clientX-p[0],e.clientY-p[1])<30;
  if(!aufBild(e)||!nah(tippAb)){tipp=null;return}
  if(tipp&&e.timeStamp-tipp.t<450&&nah(tipp.p)){tipp=null;nurBild=!nurBild;zeigeAnsicht()}else tipp={t:e.timeStamp,p:[e.clientX,e.clientY]}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&nurBild){nurBild=false;zeigeAnsicht()}});

/* Rechts unten: vor der Aufnahme der Plan, während der Aufnahme der Fortschritt. */
function laufWerte(){
  const p=P(),n=i=>zahl(KAM,"AGENT_IMAGER_STATS",i),f=filterJetzt(),o=[],sek=v=>komma(v,v<10&&v%1?1:0)+" s",a=kalSerie()&&gewaehlt(KAM,"CCD_FRAME_TYPE");
  if(nimmtAuf()||sequenz()){
    const x=bildStand(),b=zahl(KAM,"AGENT_IMAGER_BATCH","EXPOSURE")||0,r=n("EXPOSURE")||0;
    o.push(zeile(x?bildText(x):fortschritt([])[0],x?"Bild":"Sequenz"));
    if(nimmtAuf()&&busy(KAM)==="EXPOSURE"&&b!==NSEQ.FLIPBILD)o.push(zeile((b<1?KAL.sek(b):sek(b))+(b>=2&&n("PHASE")===3&&r>0?", noch "+Math.ceil(r)+" s":""),"Belichtung"));
    /* Bei Kalibrierbildern müssen Gain und Modus zu den Lights passen. */
    const g=zahl(KAM,"CCD_GAIN","GAIN"),m=gewaehlt(KAM,"CCD_X_CCD_CONVERSION_GAIN");if(a&&!isNaN(g))o.push(zeile(komma(g,0)+(m?", "+sicher(m):""),"Gain"))}
  else if(p.weg&&p.weg!=="serie")o.push(zeile(sicher(p.weg),"Geplante Sequenz"));
  else if(p.anzahl&&p.zeit)o.push(zeile(`${p.anzahl} × ${sek(p.zeit)}`,"Geplant"),...(KAL.fertig()?[]:[zeile(dauer(p.anzahl*p.zeit),"Reine Belichtung")]));
  if(!nimmtAuf()&&!sequenz()&&p.start&&planStart()>Date.now()+6e4)o.push(zeile(p.start+" Uhr","Geplanter Start"));
  if(f&&a!=="DARK"&&a!=="BIAS")o.push(zeile(sicher(f),"Filter"));return o.join("")}

function zeigeAufnahme(){
  $("#laufbalken").hidden=schritt!==6;const stand=offen&&schritt===6?belichtungsstand():null;balken($("#laufbalken"),stand);
  $("#ladebild").hidden=schritt!==6||!offen||!(stand===1||A.laedt&&(langeBelichtung()||!nimmtAuf()));
  zeigeAnsicht();
  schalteVorschau();
  const guiding=schritt===5&&!!imGuiding(),auf=schritt===6&&offen,af=schritt===2&&offen;
  $("#aufnahme").hidden=!auf&&!guiding&&!af;$("#warnbox").hidden=schritt!==6||!A.warnungen.length;if(anlageAn())setze($("#anlagewerte"),anlageWerte());setze($("#lauf"),auf?laufWerte():"");
  if(!auf&&!af&&offen&&(nimmtAuf()||schritt!==4&&Date.now()-A.lief<3e4)){zeigeBild();holeBildwerte()}
  if($("#aufnahme").hidden)return;
  $("#bild").hidden=!auf&&!af;$("#montierung").hidden=!auf&&!(af&&bildmodus());$("#meridian").hidden=$("#histofeld").hidden=!auf;$("#guide").hidden=af;
  for(const f of["#sternfeld","#afkurve","#reihe"])$(f).hidden=!af;if(!af)$("#marken").setAttribute("hidden","");
  if(af){if(bildmodus()){zeigeFahren();zeigeFokus();zeigeMontierung(montierung())}zeigeBild();return zeigeAutofokus()}
  setze($("#gwerte"),guideWerte());zeichneKurve();
  if(!auf)return;
  const m=montierung();
  holeBildwerte();zeigeBildwerte();if(bildmodus()){zeigeFahren();zeigeFokus()}
  zeigeBild();setze($("#meridian"),meridianWerte(m));zeigeMontierung(m);
  setze($("#warnungen"),A.warnungen.map(w=>`<li>${uhr(w.z)}${w.bis?" bis "+uhr(w.bis):", dauert an"}: ${sicher(w.t)}</li>`).join(""));
}
$("#fenster").value=["30","60","300"].includes(merk("fenster"))?merk("fenster"):"60";$("#fenster").onchange=e=>{merk("fenster",e.target.value);plane()};
