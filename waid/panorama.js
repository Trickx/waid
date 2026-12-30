// SPDX-License-Identifier: GPL-3.0-only
/* 3D-Ansicht: der Weg des Ziels durch die Nacht vor dem Panorama des Aufstellorts. Das Bild kommt aus Stellarium oder einer 360°-Kamera und
   liegt nur auf dem Rechner von Waid. Ist der Himmel darin durchsichtig, zeigt Waid auch, wann Haus oder Bäume das Ziel verdecken.
   Zeichnen tut himmel3d.js, gerechnet wird wie im Nachtverlauf (ablauf.js). */
/* Spalte im Panorama als Anteil der Breite, wie Stellarium: ohne Drehung ist der linke Rand Osten. */
function panoSpalte(az,dreh){return(((az-90-dreh)/360)%1+1)%1}
/* Was in einer landscape.ini zählt. */
function liesLandschaft(text){
  const w=n=>(text.match(RegExp("^[ \\t]*"+n+"[ \\t]*=[ \\t]*(.*?)[ \\t]*$","mi"))||[])[1],z=(n,sonst)=>{const x=w(n);return x===undefined||x===""?sonst:Number(x)};
  const art=w("type");if(art&&art!=="spherical")return{fehler:`Waid kennt nur Panoramen der Art „spherical“, dieses ist „${art}“.`};
  const o={bild:w("maptex")||"",dreh:z("angle_rotatez",0),oben:z("maptex_top",90),unten:z("maptex_bottom",-90)};
  return[o.dreh,o.oben,o.unten].every(Number.isFinite)?o:{fehler:"Die landscape.ini ist nicht lesbar."}}
const PANO=(()=>{
const fenster=$("#panofenster"),feld=$("#panofeld"),regler=$("#panozeit"),datei=$("#panodatei"),BREIT=4096,KLEIN=1440,ZU=.35;
let s=null,ansicht=null,bild=null,alpha=null,v=null,laeuft=false,falsch="",p=null,nacht=null,t=0;
/* Je Gerät gemerkt. hof: Abstand zum Mond in Grad, null: was Waid für Mondlicht und Filter empfiehlt */
const W=(()=>{const w={hof:null,mitte:false};try{const g=JSON.parse(localStorage.getItem("waid-pano"))||{};if(Number.isInteger(g.hof)&&g.hof>=0&&g.hof<=120)w.hof=g.hof;w.mitte=g.mitte===true}catch(e){}return w})(),merke=()=>{try{localStorage.setItem("waid-pano",JSON.stringify(W))}catch(e){}};
const hof=()=>W.hof??(nacht?nacht.soll:0);
const ort_=(ra,dec,t)=>({alt:hoehe(ra,dec,t),az:azimut(ra,dec,t)});
async function ruf(pfad="/panorama",o={}){
  const r=await fetch(pfad,{cache:"no-store",...o}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.fehler||"Waid hat die Anfrage nicht angenommen.");return d}
const ladeBild=quelle=>new Promise((gut,schlecht)=>{const b=new Image();b.onload=()=>gut(b);b.onerror=()=>schlecht(Error("Das Bild lässt sich nicht lesen."));b.src=quelle});
/* Probelauf: erfundene Landschaft statt des eigenen Zuhauses */
function probeBild(){
  const c=document.createElement("canvas");c.width=2048;c.height=1024;const x=c.getContext("2d"),y=a=>512-a*1024/180;x.fillStyle="#2f4a2c";x.beginPath();x.moveTo(0,1024);
  for(let i=0;i<=2048;i+=8)x.lineTo(i,y(6+3*Math.sin(i/2048*6.283*3)+1.5*Math.sin(i/2048*6.283*11)));x.lineTo(2048,1024);x.fill();
  x.fillStyle="#8a7560";x.fillRect(300,y(20),260,y(-8)-y(20));x.fillStyle="#6b3a2e";x.beginPath();x.moveTo(280,y(20));x.lineTo(430,y(33));x.lineTo(580,y(20));x.fill();
  x.fillStyle="#24401f";for(const[a,h]of[[900,30],[985,22],[1500,38],[1780,18]]){x.beginPath();x.ellipse(a,y(h*.6),h*3.2,h*2.3,0,0,7);x.fill();x.fillRect(a-6,y(h*.4),12,y(-4)-y(h*.4))}return c}
/* Deckkraft in kleiner Auflösung, null ohne durchsichtigen Himmel */
function liesAlpha(b){
  const c=document.createElement("canvas");c.width=KLEIN;c.height=KLEIN/2;const x=c.getContext("2d",{willReadFrequently:true});x.drawImage(b,0,0,c.width,c.height);
  const d=x.getImageData(0,0,c.width,c.height).data,a=new Uint8Array(d.length/4);let frei=0;for(let i=0;i<a.length;i++){a[i]=d[4*i+3];if(a[i]<90)frei++}
  return frei>a.length*.02?a:null}
/* Wie viel vom Himmel rund um diese Stelle (1°) zu ist, von 0 bis 1 */
function zu(alt,az){
  if(!alpha||!s)return 0;let n=0;const co=Math.max(.05,Math.cos(alt*rad));
  for(const dy of[-1,0,1])for(const dx of[-1,0,1]){const h=alt+dy,x=Math.floor(panoSpalte(az+dx/co,s.dreh)*KLEIN)%KLEIN,y=Math.floor((s.oben-h)/(s.oben-s.unten)*KLEIN/2);
    n+=y<0?0:y>=KLEIN/2?1:alpha[y*KLEIN+x]/255}
  return n/9}
const verdeckt=l=>l.alt<=0||zu(l.alt,l.az)>ZU;
async function hole(){
  s=PROBE?{da:true,v:1,dreh:0,oben:90,unten:-90}:await ruf();
  if(!s.da){bild=alpha=v=null;return}
  if(v!==s.v){bild=PROBE?probeBild():await ladeBild("/panorama/bild?v="+s.v);alpha=liesAlpha(bild);v=s.v}}
async function mach(f){
  if(laeuft)return;laeuft=true;falsch="";zeige();
  try{await f();await hole();if(!ansicht){const m=await import("/himmel3d.js");try{ansicht=new m.Himmel(feld)}catch(e){throw Error("Dieser Browser kann die 3D-Ansicht nicht zeigen.")}}ansicht.panorama(bild,s);baue()}
  catch(e){falsch=e.message}finally{laeuft=false;zeige()}}
/* Verkleinert im Browser, damit weder die Leitung noch der Rechner am Teleskop ein riesiges Bild tragen muss. */
async function nimm(dateien){
  const l=[...dateien],ini=l.find(d=>/\.ini$/i.test(d.name)),bilder=l.filter(d=>!/\.ini$/i.test(d.name)),o=ini?liesLandschaft(await ini.text()):{};
  if(o.fehler)throw Error(o.fehler);const d=bilder.find(b=>b.name===o.bild)||(bilder.length===1?bilder[0]:null);
  if(!d)throw Error(bilder.length?"Bitte nur ein Bild auswählen.":"Bitte auch das Bild auswählen"+(o.bild?": "+o.bild:"."));
  const url=URL.createObjectURL(d);let b;try{b=await ladeBild(url)}finally{URL.revokeObjectURL(url)}
  if(!ini&&Math.abs(b.naturalWidth/b.naturalHeight-2)>.02)throw Error("Das Bild muss rundum reichen und doppelt so breit wie hoch sein. Sonst die landscape.ini mit auswählen.");
  const c=document.createElement("canvas");c.width=Math.min(BREIT,b.naturalWidth);c.height=Math.round(b.naturalHeight*c.width/b.naturalWidth);const x=c.getContext("2d");x.imageSmoothingQuality="high";x.drawImage(b,0,0,c.width,c.height);
  const klein=await new Promise(r=>c.toBlob(r,"image/webp",.86));if(!klein)throw Error("Das Bild ließ sich nicht verkleinern."); // ohne WebP nimmt der Browser PNG
  const q=new URLSearchParams({dreh:o.dreh??(s&&s.dreh)??0,oben:o.oben??90,unten:o.unten??-90});
  await ruf("/panorama/bild?"+q,{method:"POST",headers:{"Content-Type":klein.type},body:klein})}
const sende=d=>ruf("/panorama",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)});
/* Weg des Ziels von einer Stunde vor bis eine Stunde nach der Dunkelheit, alle 5 min */
function baue(){
  const a=p&&ablauf(p);nacht=null;if(!a||!ansicht)return;
  const n=a.n,von=n.von-STUNDE,bis=n.bis+STUNDE,l=[],stunden=[],dunkel=x=>x>=n.von&&x<=n.bis;
  for(let x=von;x<=bis;x+=3e5){const o=ort_(p.ra,p.dec,x);l.push({...o,art:verdeckt(o)?"verdeckt":dunkel(x)?"frei":"tag",lights:x>=a.start-15e4&&x<=a.ende+15e4})}
  const d=new Date(von);d.setMinutes(60,0,0);for(let x=d.getTime();x<bis;x+=STUNDE){const o=ort_(p.ra,p.dec,x);if(o.alt>0)stunden.push({...o,text:uhr(x)})}
  const frei=zeitraeume(x=>{const o=ort_(p.ra,p.dec,x);return Math.min(o.alt,alpha?(ZU-zu(o.alt,o.az))*10:90)},n.von,n.bis).filter(([x,y])=>y-x>=6e5);
  let weg=0;for(let x=a.start;x<a.ende;x+=6e4)if(verdeckt(ort_(p.ra,p.dec,x)))weg+=60;
  nacht={von,bis,a,frei,soll:Math.round(mondLage(p,a).soll),weg:Math.min(weg,(a.ende-a.start)/1e3)};regler.min=0;regler.max=Math.round((bis-von)/6e4);
  if(!(t>=von&&t<=bis)){t=Date.now()>=von&&Date.now()<=bis?Date.now():Math.max(von,Math.min(bis,a.start));}
  regler.value=Math.round((t-von)/6e4);ansicht.zeigeWeg(l,stunden,p.name||"Ziel");ansicht.kreis(hof());ansicht.beiZug=()=>{mitte(false);zeige()};ansicht.folgt=W.mitte;if(W.mitte)ansicht.fov=75;else ansicht.ganz();stelle()}
function stelle(){
  if(!nacht||!ansicht)return;const m=mond(t);ansicht.zeit({ziel:ort_(p.ra,p.dec,t),mond:{alt:m.h,az:azimut(m.ra,m.dec,t),hell:m.hell},sonne:sonnenhoehe(t)});if(W.mitte)zumZiel()}
function zumZiel(){const o=ort_(p.ra,p.dec,t);ansicht.schaue(o.az,o.alt)}
function mitte(an){W.mitte=ansicht.folgt=an;merke()}
/* Wann das Ziel im Dunkeln innerhalb des Kreises steht, solange beide am Himmel sind */
function imHof(){const r=hof();return r?zeitraeume(x=>Math.min(r-mondAbstand(p,x),mond(x).h,hoehe(p.ra,p.dec,x)),nacht.a.n.von,nacht.a.n.bis).filter(([a,b])=>b-a>=3e5):[]}
const spannen=l=>l.map(([a,b])=>uhr(a)+" bis "+uhr(b)).join(" und ");
function zeige(){
  if(!fenster.open)return;const da=!!(s&&s.da),o=nacht&&ort_(p.ra,p.dec,t);
  $("#panofehler").hidden=!falsch;fest($("#panofehler")).text=falsch;$("#panotitel").textContent=(p&&p.name?p.name+" ":"Ziel ")+"am Aufstellort";
  $("#panoleer").hidden=!!nacht&&!laeuft;$("#panoleer").textContent=laeuft?"Einen Moment …":"Dafür fehlen ein Ziel in der Planung oder der Standort im Mount Agent.";
  $("#panosteuer").hidden=!nacht;regler.setAttribute("aria-valuetext",nacht?uhr(t)+" Uhr":"");
  $("#panowerte").textContent=nacht?zeigerTeile(p,t).join(" · ")+(o.alt<=0?" · unter dem Horizont":verdeckt(o)?" · verdeckt":""):"";
  const l=nacht&&hof()?imHof():[],mondtext=!nacht||!hof()?"":l.length?` · <b class="zuviel">Näher als ${hof()}° am Mond ${spannen(l)}</b>`:` · Nachts nie näher als ${hof()}° am Mond`;
  setze($("#panotext"),!nacht?"":(!da?"Noch kein Panorama. Aus Stellarium das Bild und die landscape.ini zusammen auswählen":!alpha?"Der Himmel im Bild ist nicht durchsichtig, darum kennt Waid keine Hindernisse"
    :(nacht.frei.length?"Dunkel und frei "+spannen(nacht.frei):"In dieser Nacht nie frei sichtbar")+(nacht.weg>=300?`. <b class="zuviel">Während der Lights ${dauer(nacht.weg)} verdeckt</b>`:""))+mondtext);
  if(nacht){$("#panohof").value=hof();$("#panohof").setAttribute("aria-valuetext",hof()?hof()+" Grad":"kein Kreis");$("#panoziel").setAttribute("aria-pressed",W.mitte);
    setze($("#panohoftext"),(hof()?`Mondabstand <b>${hof()}°</b>`:"Mondabstand <b>aus</b>")+(nacht.soll&&hof()!==nacht.soll?`<small>empfohlen ${nacht.soll}°</small>`:""));}
  $("#panowahl").disabled=laeuft||PROBE;$("#panowahl").textContent=da?"Anderes Panorama":"Panorama wählen";$("#panoweg").hidden=$("#panodrehfeld").hidden=!da||PROBE;
  if(da&&document.activeElement!==$("#panodreh"))$("#panodreh").value=String(s.dreh).replace(".",",")}
regler.oninput=()=>{t=nacht.von+regler.value*6e4;stelle();zeige()};
$("#panoganz").onclick=()=>{if(nacht){mitte(false);ansicht.ganz();zeige()}};
$("#panoziel").onclick=()=>{if(!nacht)return;mitte(!W.mitte);if(W.mitte){ansicht.fov=Math.min(ansicht.fov,75);zumZiel()}zeige()};
$("#panohof").oninput=e=>{W.hof=Number(e.target.value);merke();ansicht.kreis(W.hof);stelle();zeige()};
$("#panowahl").onclick=()=>datei.click();datei.onchange=()=>{const l=[...datei.files];datei.value="";if(l.length)mach(()=>nimm(l))};
$("#panodreh").onchange=e=>{const w=Number(e.target.value.trim().replace(",",".").replace("−","-"));if(!e.target.value.trim()||!(Math.abs(w)<=360)){falsch="Bitte die Drehung in Grad eintragen, von −360 bis 360.";return zeige()}mach(()=>sende({dreh:w}))};
$("#panoweg").onclick=()=>frage("Panorama löschen?","Das Bild verschwindet vom Rechner von Waid. Der Nachtverlauf bleibt.","Löschen",()=>mach(()=>sende({was:"weg"})));
$("#panozu").onclick=()=>fenster.close();$("#panoauf").onclick=()=>oeffne();
function oeffne(){p=entwurf();t=0;if(!fenster.open)fenster.showModal();mach(async()=>{})}
return{oeffne,verdeckt}
})();
