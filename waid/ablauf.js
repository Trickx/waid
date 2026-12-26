// SPDX-License-Identifier: GPL-3.0-only
"use strict";
/* Nachtverlauf in der Planung: Wann ist es dunkel, wie hoch steht das Ziel, wann laufen die Lights?
   Gerechnet wird im Browser aus dem Standort der Montierung, auf wenige Minuten genau.
   Ohne Startzeit gilt der Vorschlag. Vor den Lights liegt die Rüstzeit für Fokus, Ziel und Guiding. Auslesen, Dithern und Fokussieren zählen nicht mit. */
const HOCH=30,RUEST=18e5,STUNDE=36e5,DUNKEL=[[-18,"Astronomische Nacht"],[-12,"Nautische Dämmerung"],[-6,"Bürgerliche Dämmerung"]];
const sonnenlaenge=t=>{const n=t/864e5-10957.5,g=(357.528+.9856003*n)*rad;return(280.46+.9856474*n+1.915*Math.sin(g)+.02*Math.sin(2*g))*rad};
/* Ekliptikale Länge und Breite in Rektaszension (h) und Deklination (°) */
function aequator(l,b){
  const e=23.439*rad,x=Math.cos(b)*Math.cos(l),y=Math.cos(e)*Math.cos(b)*Math.sin(l)-Math.sin(e)*Math.sin(b),z=Math.sin(e)*Math.cos(b)*Math.sin(l)+Math.cos(e)*Math.sin(b);
  return[(Math.atan2(y,x)/rad/15+24)%24,Math.asin(z)/rad]}
const sonnenhoehe=t=>hoehe(...aequator(sonnenlaenge(t),0),t);
/* Mond nach der Kurzformel des Astronomical Almanac, auf etwa 0,3° genau. hell: beleuchteter Anteil von 0 bis 1 */
function mond(t){
  const T=(t/864e5-10957.5)/36525,s=(a,b)=>Math.sin((a+b*T)*rad),c=(a,b)=>Math.cos((a+b*T)*rad);
  const l=(218.32+481267.881*T+6.29*s(135,477198.87)-1.27*s(259.3,-413335.36)+.66*s(235.7,890534.22)+.21*s(269.9,954397.74)-.19*s(357.5,35999.05)-.11*s(186.5,966404.03))*rad;
  const b=(5.13*s(93.3,483202.02)+.28*s(228.2,960400.89)-.28*s(318.3,6003.15)-.17*s(217.6,-407332.21))*rad;
  const par=.9508+.0518*c(135,477198.87)+.0095*c(259.3,-413335.36)+.0078*c(235.7,890534.22)+.0028*c(269.9,954397.74),[ra,dec]=aequator(l,b),h=hoehe(ra,dec,t);
  return{ra,dec,h:h-par*Math.cos(h*rad),hell:(1-Math.cos(b)*Math.cos(l-sonnenlaenge(t)))/2}}
const mondAbstand=(p,t)=>{const m=mond(t);return abstand(m.ra,m.dec,p.ra,p.dec)};
const SCHMAL=/^(?!.*LPS).*(\bNB|\bH-?a(lpha)?\b|O-?III|\bO3\b|S-?II|\bS2\b|dual|duo|tri-?band|l-?(extreme|enhance|ultimate|para)|colou?r ?magic|\bD[12]\b|SV220|schmal|narrow|\d ?nm)/i;
/* Mond während der Lights: Je heller, desto weiter weg sollte er sein. Faustwerte bei Vollmond: 90°, mit Schmalbandfilter 45°. */
function pruefMond(c,p,a){
  const zeit=[];for(let i=0;i<=24;i++)zeit.push(a.start+(a.ende-a.start)*i/24);
  const m=mond((a.start+a.ende)/2),da=zeit.filter(t=>mond(t).h>0),lauf=a.mond.flatMap(([x,y])=>[[x,"auf"],[y,"unter"]]).filter(([t])=>t>a.n.a&&t<a.n.b&&t>Math.min(a.n.von,a.start)&&t<Math.max(a.n.bis,a.ende)).map(([t,w])=>`um ${uhr(t)} ${w}`),wann=lauf.length?"Er geht "+lauf.join(" und ")+". ":"";
  if(!da.length)return c.ok("Kein Mond während der Aufnahmen",wann);
  const nah=Math.min(...da.map(t=>mondAbstand(p,t))),filter=p.filter||filterJetzt(),eng=SCHMAL.test(filter),soll=(eng?45:90)*m.hell,t=`Mond ${komma(m.hell*100,0)} % hell, ${komma(nah,0)}° entfernt`;
  nah<soll?c.warn(t,wann+`Besser sind mindestens ${komma(soll,0)}° ${eng?"mit":"ohne"} Schmalbandfilter.`):c.ok(t,wann)}
/* Zeiträume zwischen a und b, in denen f(t) mindestens 0 ist. */
function zeitraeume(f,a,b){
  const l=[],d=3e5;let v=f(a),von=v>=0?a:null;
  for(let t=a+d;t<=b;t+=d){const w=f(t);if((v>=0)!==(w>=0)){const x=t-d+d*v/(v-w);if(w>=0)von=x;else{l.push([von,x]);von=null}}v=w}
  if(von!==null)l.push([von,b]);return l}
/* Die laufende oder die nächste Nacht, von Mittag bis Mittag. Im Sommer wird es nicht ganz dunkel, dann zählt die tiefste Dämmerung. */
function nachtUm(jetzt){
  const mittag=v=>{const d=new Date(jetzt);d.setHours(12,0,0,0);d.setDate(d.getDate()+v);return d.getTime()};
  for(const v of jetzt<mittag(0)?[-1,0]:[0]){const a=mittag(v),b=mittag(v+1);
    for(const[g,name]of DUNKEL){const n=zeitraeume(t=>g-sonnenhoehe(t),a,b)[0];if(n){if(n[1]>jetzt)return{a,b,von:n[0],bis:n[1],name};break}}}
  return null}
/* Früheste gute Startzeit: dunkel, Ziel über 30°, Rüstzeit möglich. Ohne Flip möglichst nicht über den Meridian. */
function schlageVor(p,n,gut,flip,jetzt){
  const auf=t=>Math.ceil(t/3e5)*3e5,lang=p.anzahl*p.zeit*1e3,bald=jetzt+(geruestet()?0:RUEST),l=gut.map(([a,b])=>[auf(Math.max(a,bald)),b]).filter(([a,b])=>b>a);
  if(!l.length)return null;
  const g=l.find(([a,b])=>a+lang<=b)||l.reduce((x,y)=>y[1]-y[0]>x[1]-x[0]?y:x),mer=g[0]+bisMeridian(p.ra,g[0])*STUNDE,nach=auf(mer+3e5);
  if(g[0]+lang>g[1])return{start:g[0],passt:false,grund:`Bis ${uhr(g[1])} reicht die Zeit nur für ${Math.floor((g[1]-g[0])/p.zeit/1e3)} Lights.`};
  if(!flip&&mer<g[0]+lang&&nach+lang<=g[1])return{start:nach,passt:true,grund:`Nach dem Meridian um ${uhr(mer)}, weil diese Aufnahme nicht flippt. Das Ziel erst danach anfahren.`};
  return{start:g[0],passt:true,grund:g[0]-bald<3e5?"Frühestens nach 30 min Rüstzeit.":"Dann ist es dunkel und das Ziel steht über 30°."}}
const geruestet=()=>[1,2,3,4,5].every(i=>fertig(status(i)));
const flippt=p=>{const q=plansequenz(p);return!!q&&inhalt(q.text).flip};
let ablaufAlt={},ablaufZeiger=null,ablaufWeg;
/* Plan p für die Nacht: {n Nacht, start, ende, fenster, stufe, ...}, null ohne Ziel, Standort oder Nacht. */
function ablauf(p=P()){
  const jetzt=Date.now(),laeuft=nimmtAuf(),serie=laeuft&&!sequenz(),bilder=serie?zahl(KAM,"AGENT_IMAGER_STATS","FRAMES")-zahl(KAM,"AGENT_IMAGER_STATS","FRAME")+1:NaN;
  if(p.ra===undefined||!(p.anzahl>0)||!(p.zeit>0)||isNaN(hoehe(p.ra,p.dec,jetzt)))return null;
  const key=JSON.stringify([p.ra,p.dec,p.start,p.anzahl,p.zeit,p.weg,geruestet(),laeuft,serie&&bilder,Math.floor(jetzt/3e4),zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE"),zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LONGITUDE")]);
  if(ablaufAlt.key===key)return ablaufAlt.wert;
  const n=nachtUm(jetzt);let o=null;
  if(n){
    const gut=zeitraeume(t=>hoehe(p.ra,p.dec,t)-HOCH,n.von,n.bis),vor=schlageVor(p,n,gut,flippt(p),jetzt);
    let gewollt=null;if(p.start){const[h,m]=p.start.split(":").map(Number),d=new Date(n.a);d.setHours(h,m,0,0);if(d<n.a)d.setDate(d.getDate()+1);gewollt=d.getTime()}
    const start=serie?jetzt:gewollt!==null?(laeuft&&gewollt<jetzt?gewollt:Math.max(gewollt,jetzt)):laeuft?jetzt:vor?vor.start:Math.max(jetzt,n.von);
    const ende=start+(bilder>0?bilder:p.anzahl)*p.zeit*1e3,f=gut.find(g=>g[1]>start)||gut.at(-1)||null;
    const fehlt=f?Math.max(0,ende-Math.max(start,f[1]))+Math.max(0,Math.min(ende,f[0])-start):ende-start;
    o={n,mond:zeitraeume(t=>mond(t).h,n.a,n.b),vor,laeuft,start,ende,fenster:f,fehlt,gewollt,vorbei:gewollt!==null&&!laeuft&&gewollt<jetzt-6e4,stufe:fehlt>6e4?"zuviel":f&&ende>f[0]+.9*(f[1]-f[0])?"gelb":""}}
  ablaufAlt={key,wert:o};return o}
const planStart=()=>{const a=ablauf();return a?a.start:Date.now()};
const umZeit=t=>Math.abs(t-Date.now())<12e4?"Jetzt":"Um "+uhr(t);
/* Was im Formular steht, auch wenn es noch nicht gespeichert ist. */
function entwurf(){
  if(!schmutzig)return P();
  const f=$("#plan"),z=n=>Number(f[n].value.trim().replace(",",".")),ra=lies(f.ra.value,24),dec=lies(f.dec.value,90);
  return isNaN(ra)||isNaN(dec)?{}:{...P(),name:f.elements.name.value.trim()||"Ohne Namen",ra,dec,pa:f.pa.value.trim()&&isFinite(z("pa"))?z("pa"):null,weg:f.weg.value,filter:f.filter.value.startsWith(RAD)?P().filter:f.filter.value,anzahl:z("anzahl"),zeit:z("zeit"),start:f.start.value}}
function zeigeAblauf(){
  const el=$("#ablauf"),p=entwurf();el.hidden=schritt!==0||!offen;if(el.hidden)return;
  const o=ablauf(p),leer=o?"":p.ra===undefined?"Erscheint, sobald ein Ziel eingetragen ist":isNaN(hoehe(p.ra,p.dec,Date.now()))?"Dafür fehlt der Standort der Montierung in INDIGO":"Bitte Anzahl und Belichtung prüfen";
  $("#ablaufleer").textContent=leer;for(const i of["#ablaufbalken","#ablaufzeit","#ablauftext"])$(i).hidden=!o;
  if(!o){$("#ablaufwerte").textContent="";return}
  const{n,start,ende,fenster:f}=o,ruest=o.laeuft?start:start-RUEST,von=Math.min(n.von,ruest),bis=Math.min(n.b,Math.max(n.bis,ende)),pos=t=>Math.min(100,Math.max(0,(t-von)/(bis-von)*100)),name=sicher(p.name||"Ziel"),platz=(a,b)=>(b-a)/(bis-von)*el.clientWidth;
  const stueck=(a,b,art,text,titel)=>b-a<6e4?"":`<div class="${art}" style="left:${pos(a).toFixed(2)}%;width:${(pos(b)-pos(a)).toFixed(2)}%" title="${titel}">${text}</div>`,strich=(t,art,titel)=>t>von&&t<bis?`<i class="${art}" style="left:${pos(t).toFixed(2)}%" title="${titel}"></i>`:"";
  const mer=start+bisMeridian(p.ra,start)*STUNDE,vorher=mer-23.9345*STUNDE,merZeit=mer<bis?mer:vorher>von?vorher:null,zeit=uhr(start)+" bis "+uhr(ende);
  // Teile des Blocks außerhalb des guten Zeitraums sind rot, der Name steht im längsten Teil
  const g=f?[Math.min(ende,Math.max(start,f[0])),Math.max(start,Math.min(ende,f[1]))]:[start,start],teile=g[1]>g[0]?[[start,g[0],"zuviel"],[g[0],g[1],o.stufe==="gelb"?"gelb":"ziel"],[g[1],ende,"zuviel"]]:[[start,ende,"zuviel"]],lang=teile.reduce((a,b)=>b[1]-b[0]>a[1]-a[0]?b:a);
  setze($("#ablaufbalken"),stueck(von,ruest,"warten",platz(von,ruest)>75?"Wartezeit":"","Vor der Rüstzeit: "+dauer((ruest-von)/1e3))+stueck(ruest,start,"ruest","","Rüstzeit "+uhr(ruest)+" bis "+uhr(start))
    +teile.map(t=>stueck(t[0],Math.min(t[1],bis),t[2],t===lang&&platz(t[0],t[1])>45?name:"",name+", "+zeit+(t[2]==="zuviel"?". Hier unter 30° oder nicht dunkel":""))).join("")
    +stueck(ende,bis,"frei",platz(ende,bis)>85?"frei "+dauer((bis-ende)/1e3):"","Rest der Nacht")
    +hoehenkurve(p,von,bis)+(merZeit?strich(merZeit,"meridian","Meridian")+`<span class="${pos(merZeit)>70?"links ":""}${hoehe(p.ra,p.dec,merZeit)<40?"hoch":""}" style="left:${pos(merZeit).toFixed(2)}%">Meridian ${uhr(merZeit)}, ${komma(hoehe(p.ra,p.dec,merZeit),0)}° hoch</span>`:"")+(ablaufZeiger!==null?strich(von+ablaufZeiger*(bis-von),"zeiger",""):"")+strich(Date.now(),"jetzt","Jetzt"));
  const d=new Date(von);d.setMinutes(60,0,0);let s=`<span class="erst">${uhr(von)}</span>`;
  const weite=Math.ceil((bis-von)/STUNDE/(el.clientWidth/62));
  for(let t=d.getTime(),i=0;t<bis;t+=STUNDE,i++)if(i%weite===0&&platz(von,t)>62&&platz(t,bis)>66)s+=`<span style="left:${pos(t).toFixed(2)}%">${uhr(t)}</span>`;
  setze($("#ablaufzeit"),s+`<span class="letzt">${uhr(bis)}</span>`);
  const z=ablaufZeiger===null?null:von+ablaufZeiger*(bis-von);
  $("#ablaufwerte").textContent=z!==null?`${uhr(z)}: ${komma(hoehe(p.ra,p.dec,z),0)}° hoch, ${mond(z).h>0?`Mond ${komma(mondAbstand(p,z),0)}° entfernt`:"Mond nicht am Himmel"}`:"Lights "+zeit+(n.bis-ende>6e4?", danach "+dauer((n.bis-ende)/1e3)+" Nacht übrig":"");
  const hinweis=o.stufe==="zuviel"?(f?dauer(o.fehlt/1e3)+" davon unter 30° oder nicht dunkel.":"Das Ziel steht in dieser Nacht nicht über 30°."):o.stufe==="gelb"?"Endet knapp, Dithern und Fokussieren kosten zusätzlich Zeit.":"";
  setze($("#ablauftext"),(hinweis?`<b class="${o.stufe}">${hinweis}</b> `:"")+(o.laeuft?"":`<i class="ruest"></i>Rüstzeit ab ${uhr(ruest)} · `)+`${n.name} ${uhr(n.von)} bis ${uhr(n.bis)}`+(o.mond.some(([a,b])=>a<bis&&b>von)?` · <i class="mond"></i>Mond ${komma(mond((n.von+n.bis)/2).hell*100,0)} %`:""))}
/* Höhe des Ziels von 0° bis 90° über dem Streifen, mit Linien bei 30° und 60°. Dahinter der Mond, je voller, desto heller. */
function hoehenkurve(p,von,bis){
  const linie=f=>{let s="";for(let i=0;i<=72;i++)s+=(i?"L":"M")+(i/.72).toFixed(2)+" "+(90-Math.max(-5,f(von+(bis-von)*i/72))).toFixed(1);return s},m=linie(t=>mond(t).h);
  return`<svg viewBox="0 0 100 90" preserveAspectRatio="none" role="img" aria-label="Höhe von Ziel und Mond über dem Horizont während der Nacht"><path class="mondflaeche" style="fill-opacity:${(.06+.3*mond((von+bis)/2).hell).toFixed(2)}" d="${m}L100 95L0 95Z"/><path class="mond" d="${m}"/><path class="gitter" d="M0 30H100"/><path class="gitter grenze" d="M0 60H100"/><path class="hoehe" d="${linie(t=>hoehe(p.ra,p.dec,t))}"/></svg><em style="--h:60">60°</em><em style="--h:30">30°</em>`}
for(const n of["pointermove","pointerdown"])$("#ablaufbalken").addEventListener(n,e=>{clearTimeout(ablaufWeg);const r=e.currentTarget.getBoundingClientRect();ablaufZeiger=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));plane()});
$("#ablaufbalken").addEventListener("pointerleave",e=>{clearTimeout(ablaufWeg);ablaufWeg=setTimeout(()=>{ablaufZeiger=null;plane()},e.pointerType==="mouse"?0:3e3)});
