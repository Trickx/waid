// SPDX-License-Identifier: GPL-3.0-only
/* 3D-Ansicht: der Weg des Ziels durch die Nacht vor dem Panorama des Aufstellorts. Das Bild kommt aus Stellarium oder einer 360°-Kamera und
   liegt nur auf dem Rechner von Waid. Ist der Himmel darin durchsichtig, zeigt Waid auch, wann Haus oder Bäume das Ziel verdecken.
   Zeichnen tut himmel3d.js, gerechnet wird wie im Nachtverlauf (ablauf.js). */
/* Spalte im Panorama als Anteil der Breite, wie Stellarium: ohne Drehung ist der linke Rand Osten. */
function panoSpalte(az,dreh){return(((az-90-dreh)/360)%1+1)%1}
/* Gemeinsame Zeiträume zweier Listen [[von, bis], …] */
function schnitt(a,b){return a.flatMap(([x,y])=>b.map(([u,v])=>[Math.max(x,u),Math.min(y,v)]).filter(([u,v])=>v>u))}
/* Der längste Zeitraum aus der Liste ab dem Zeitpunkt ab, null, wenn keine 5 min bleiben */
function besteZeit(gut,ab){return gut.map(([a,b])=>[Math.max(a,ab),b]).filter(([a,b])=>b-a>=3e5).reduce((x,y)=>!x||y[1]-y[0]>x[1]-x[0]?y:x,null)}
/* Startzeit auf volle Minuten und Anzahl der Lights für einen Zeitraum, frühestens ab jetzt. null, wenn kein Light mehr hineinpasst */
function planAus([von,bis],zeit,jetzt){
  const start=Math.ceil(Math.max(von,jetzt)/6e4)*6e4,anzahl=Math.min(9999,Math.floor((bis-start)/zeit/1e3));return anzahl>=1?{start,anzahl}:null}
/* Was in einer landscape.ini zählt. */
function liesLandschaft(text){
  const w=n=>(text.match(RegExp("^[ \\t]*"+n+"[ \\t]*=[ \\t]*(.*?)[ \\t]*$","mi"))||[])[1],z=(n,sonst)=>{const x=w(n);return x===undefined||x===""?sonst:Number(x)};
  const art=w("type");if(art&&art!=="spherical")return{fehler:`Waid kennt nur Panoramen der Art „spherical“, dieses ist „${art}“.`};
  const o={bild:w("maptex")||"",dreh:z("angle_rotatez",0),oben:z("maptex_top",90),unten:z("maptex_bottom",-90)};
  return[o.dreh,o.oben,o.unten].every(Number.isFinite)?o:{fehler:"Die landscape.ini ist nicht lesbar."}}
/* Alle Landschaften in einem gewählten Ordner. pfade: jede Datei darin, inis: {Pfad der landscape.ini: Text}. fehler sagt, warum Waid eine nicht nehmen kann. */
function findeLandschaften(pfade,inis){
  const gleich=x=>x.normalize("NFC").toLowerCase(); // macOS trennt Umlaute in Dateinamen auf
  return Object.entries(inis).map(([ini,text])=>{
    const ordner=ini.slice(0,ini.lastIndexOf("/")+1),o=liesLandschaft(text),bild=o.bild&&pfade.find(x=>gleich(x)===gleich(ordner+o.bild)),ort=ordner.split("/").at(-2)||"";
    return{name:(text.match(/^[ \t]*name[ \t]*=[ \t]*(.*?)[ \t]*$/mi)||[])[1]||ort||"Ohne Namen",ordner:ort,bild:bild||"",o,fehler:o.fehler||(!o.bild?"In der landscape.ini steht kein Bild (maptex).":bild?"":`Das Bild „${o.bild}“ aus der landscape.ini fehlt im Ordner.`)}})}
/* Wo Stellarium eigene Landschaften ablegt. null auf Telefon und Tablet */
function stellariumOrt(agent,finger){
  if(/Android|iPhone|iPad/.test(agent)||/Mac/.test(agent)&&finger>1)return null;
  if(/Mac/.test(agent))return["macOS","~/Library/Application Support/Stellarium/landscapes"];
  if(/Windows/.test(agent))return["Windows","%APPDATA%\\Stellarium\\landscapes"];
  return["Linux","~/.stellarium/landscapes"]}
const PANO=(()=>{
const fenster=$("#panofenster"),einst=$("#panoeinst"),feld=$("#panofeld"),regler=$("#panozeit"),marken=[$("#panovon"),$("#panobis")],datei=$("#panodatei"),ordner=$("#panoordner"),BREIT=4096,KLEIN=1440,ZU=.35;
let s=null,ansicht=null,bild=null,alpha=null,v=null,laeuft=false,falsch="",neu=null,liste=[],p=null,nacht=null,t=0,wahl=null;
/* Was die Farben am Regler bedeuten. Sie stehen als --pf-… in rahmen.css und genauso in himmel3d.js. */
const FARBEN={gut:"alles passt",frei:`unter ${HOCH}°`,verdeckt:"verdeckt",mond:"Mond zu nah",tag:"nicht dunkel"};
const GRADE=[0,30,45,60,75,90,105,120];
/* Je Gerät gemerkt. hof: Abstand zum Mond in Grad aus GRADE, null: was Waid für Mondlicht und Filter empfiehlt */
const W=(()=>{const w={hof:null,mitte:false};try{const g=JSON.parse(localStorage.getItem("waid-pano"))||{};if(GRADE.includes(g.hof))w.hof=g.hof;w.mitte=g.mitte===true}catch(e){}return w})(),merke=()=>{try{localStorage.setItem("waid-pano",JSON.stringify(W))}catch(e){}};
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
  if(laeuft)return;laeuft=true;falsch="";neu=null;liste=[];
  try{zeige();await f();try{await hole()}catch(e){falsch=e.message} // ohne Bild bleibt der Weg des Ziels
    if(!fenster.open)return;if(!ansicht){const m=await import("/himmel3d.js");try{ansicht=new m.Himmel(feld)}catch(e){throw Error("Dieser Browser kann die 3D-Ansicht nicht zeigen.")}}ansicht.panorama(bild,s);baue()}
  catch(e){falsch=e.message}finally{laeuft=false;zeige()}}
/* Ein ganzer Ordner. Der Browser reicht nur die Dateien darin weiter, gelesen werden die landscape.ini und das Bild dazu. */
async function nimmOrdner(dateien){
  const l=[...dateien],pfad=d=>d.webkitRelativePath||d.name,inis={};
  for(const d of l.filter(d=>/(^|\/)landscape\.ini$/i.test(pfad(d))).slice(0,50))inis[pfad(d)]=await d.text();
  const alle=findeLandschaften(l.map(pfad),inis).map(x=>({...x,datei:l.find(d=>pfad(d)===x.bild)})),name=pfad(l[0]).split("/")[0];
  if(!alle.length)throw Error(`In „${name}“ liegt keine landscape.ini. Bitte den Ordner einer Landschaft aus Stellarium wählen.`);
  if(alle.length>1){liste=alle.sort((a,b)=>!!a.fehler-!!b.fehler||a.name.localeCompare(b.name));return}
  if(alle[0].fehler)throw Error(alle[0].fehler);await uebernimm(alle[0].datei,alle[0].o,alle[0].name)}
/* Einzelne Dateien: ein 360°-Bild, auf Wunsch mit landscape.ini */
async function nimm(dateien){
  const l=[...dateien],ini=l.find(d=>/\.ini$/i.test(d.name)),bilder=l.filter(d=>!/\.ini$/i.test(d.name)),o=ini?liesLandschaft(await ini.text()):{};
  if(o.fehler)throw Error(o.fehler);const d=bilder.find(b=>b.name===o.bild)||(bilder.length===1?bilder[0]:null);
  if(!d)throw Error(bilder.length?"Bitte nur ein Bild auswählen.":"Bitte auch das Bild auswählen"+(o.bild?": "+o.bild:"."));
  await uebernimm(d,o,"",!!ini)}
/* Verkleinert im Browser, damit weder die Leitung noch der Rechner am Teleskop ein riesiges Bild tragen muss, und legt die Kopie bei Waid ab. */
async function uebernimm(d,o,name,ini=true){
  const url=URL.createObjectURL(d);let b;try{b=await ladeBild(url)}finally{URL.revokeObjectURL(url)}
  if(!ini&&Math.abs(b.naturalWidth/b.naturalHeight-2)>.02)throw Error("Das Bild muss rundum reichen und doppelt so breit wie hoch sein. Sonst den Ordner aus Stellarium wählen.");
  const c=document.createElement("canvas");c.width=Math.min(BREIT,b.naturalWidth);c.height=Math.round(b.naturalHeight*c.width/b.naturalWidth);const x=c.getContext("2d");x.imageSmoothingQuality="high";x.drawImage(b,0,0,c.width,c.height);
  const klein=await new Promise(r=>c.toBlob(r,"image/webp",.86));if(!klein)throw Error("Das Bild ließ sich nicht verkleinern."); // ohne WebP nimmt der Browser PNG
  const q=new URLSearchParams({dreh:o.dreh??(s&&s.dreh)??0,oben:o.oben??90,unten:o.unten??-90});
  await ruf("/panorama/bild?"+q,{method:"POST",headers:{"Content-Type":klein.type},body:klein});neu={name:name||d.name,b:b.naturalWidth,h:b.naturalHeight}}
const sende=d=>ruf("/panorama",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)});
/* Weg des Ziels von einer Stunde vor bis eine Stunde nach der Dunkelheit, alle 5 min. Grün ist er, solange alle Bedingungen gelten, dick im gewählten Zeitraum. Der beginnt mit den geplanten Lights. */
function baue(){
  const a=p&&ablauf(p);nacht=null;if(!a||!ansicht)return;
  const n=a.n,von=n.von-STUNDE,bis=n.bis+STUNDE,l=[],stunden=[],dunkel=x=>x>=n.von&&x<=n.bis;
  const d=new Date(von);d.setMinutes(60,0,0);for(let x=d.getTime();x<bis;x+=STUNDE){const o=ort_(p.ra,p.dec,x);if(o.alt>0)stunden.push({...o,text:uhr(x)})}
  /* Bedingungen über den ganzen Tag von Mittag bis Mittag. Der Mondabstand kommt in mische() dazu, er lässt sich im Fenster ändern. */
  const dunkelheit=[[n.von,n.bis]],hoch=zeitraeume(x=>hoehe(p.ra,p.dec,x)-HOCH,n.a,n.b),sicht=alpha?zeitraeume(x=>{const o=ort_(p.ra,p.dec,x);return Math.min(o.alt,(ZU-zu(o.alt,o.az))*10)},n.a,n.b).filter(([x,y])=>y-x>=6e5):null;
  const ohneMond=schnitt(schnitt(dunkelheit,hoch),sicht||dunkelheit).filter(([x,y])=>y-x>=6e4);
  for(let x=von;x<=bis;x+=3e5){const o=ort_(p.ra,p.dec,x);l.push({...o,sonst:verdeckt(o)?"verdeckt":dunkel(x)?"frei":"tag",z:x})}
  nacht={von,bis,l,stunden,zeilen:[[n.name,dunkelheit],[`Über ${HOCH}°`,hoch],["Freie Sicht",sicht]],ohneMond,...ausPlan(a)};for(const r of[regler,...marken]){r.min=0;r.max=Math.round((bis-von)/6e4)}
  if(!(t>=von&&t<=bis)){t=Date.now()>=von&&Date.now()<=bis?Date.now():Math.max(von,Math.min(bis,a.start));}
  regler.value=Math.round((t-von)/6e4);mische();waehle(...(wahl&&wahl[0]>=von&&wahl[1]<=bis?wahl:a.start<bis-3e5&&a.ende>von+3e5?[a.start,a.ende]:[n.von,n.bis]));ansicht.beiZug=()=>{mitte(false);zeige()};ansicht.haelt=true;ganz=!W.mitte;if(ganz)ansicht.ganz();else ansicht.fov=75;stelle()}
function stelle(){
  if(!nacht||!ansicht)return;const m=mond(t);ansicht.zeit({ziel:ort_(p.ra,p.dec,t),mond:{alt:m.h,az:azimut(m.ra,m.dec,t),hell:m.hell},sonne:sonnenhoehe(t)});if(W.mitte)zumZiel()}
/* Was von Startzeit und Anzahl im Plan abhängt */
function ausPlan(a){
  let weg=0;for(let x=a.start;x<a.ende;x+=6e4)if(verdeckt(ort_(p.ra,p.dec,x)))weg+=60;
  const lage=mondLage(p,a);return{a,lage,soll:Math.round(lage.soll),weg:Math.min(weg,(a.ende-a.start)/1e3)}}
/* Nimmt den gewählten Mondabstand dazu: wann er eingehalten ist oder der Mond unter dem Horizont steht, was dann allen Bedingungen gemeinsam ist, und zeichnet Weg und Kreis neu. */
function mische(){
  const r=hof(),n=nacht.a.n;nacht.mond=r?zeitraeume(x=>Math.max(mondAbstand(p,x)-r,-mond(x).h),n.a,n.b).filter(([x,y])=>y-x>=3e5):null;
  nacht.zusammen=schnitt(nacht.ohneMond,nacht.mond||nacht.ohneMond).filter(([x,y])=>y-x>=6e4);
  const in_=(l,z)=>l.some(([u,v])=>z>=u-15e4&&z<=v+15e4);for(const o of nacht.l)o.art=o.sonst!=="frei"?o.sonst:in_(nacht.zusammen,o.z)?"gut":in_(nacht.ohneMond,o.z)?"mond":"frei";
  ansicht.zeigeWeg(nacht.l,nacht.stunden,p.name||"Ziel");ansicht.kreis(r)}
/* Der Zeitraum zwischen den beiden Marken, mindestens 5 min */
function waehle(a,b){const{von,bis}=nacht;a=Math.max(von,Math.min(bis-3e5,a));wahl=[a,Math.min(bis,Math.max(a+3e5,b))];ansicht.auswahl(...wahl)}
const beste=()=>besteZeit(nacht.zusammen,Date.now()),gewaehlt_=l=>!!l&&l.every((x,i)=>Math.abs(x-wahl[i])<6e4);
/* Marken, Balken dazwischen und Stunden unter dem Regler. Die Mitte eines Griffs läuft um seine Breite --d weniger weit als der Regler breit ist. */
function leiste(){
  const{von,bis}=nacht,f=z=>(z-von)/(bis-von),x=z=>`calc(var(--d)/2 + (100% - var(--d))*${f(z).toFixed(4)})`,feld=$("#panoskala"),weite=Math.ceil(48/((feld.clientWidth||600)*36e5/(bis-von)));
  marken.forEach((r,i)=>{r.value=Math.round((wahl[i]-von)/6e4);r.setAttribute("aria-valuetext",uhr(wahl[i])+" Uhr")});marken[0].style.zIndex=f(wahl[0])>.5?3:2;
  // Ein Farbband für beide Lagen: dünn über die ganze Nacht, dick zwischen den Marken
  const pr=z=>(Math.max(0,Math.min(1,f(z)))*100).toFixed(2)+"%",band=[];for(const o of nacht.l){const l=band.at(-1);if(l&&l[0]===o.art)l[2]=o.z+15e4;else band.push([o.art,o.z-15e4,o.z+15e4])}
  $("#panoleiste").style.setProperty("--farben",`linear-gradient(90deg,${band.map(([a,u,v],i)=>`var(--pf-${a}) ${pr(u)} ${i===band.length-1?"100%":pr(v)}`).join(",")})`);
  $("#panobereich").style.clipPath=`inset(0 ${((1-f(wahl[1]))*100).toFixed(2)}% 0 ${(f(wahl[0])*100).toFixed(2)}% round 4px)`;
  const d=new Date(von);d.setMinutes(60,0,0);let h="";for(let z=d.getTime(),i=0;z<=bis;z+=STUNDE,i++)h+=`<i style="left:${x(z)}">${i%weite?"":uhr(z)}</i>`;setze(feld,h)}
function zumZiel(){const o=ort_(p.ra,p.dec,t);ansicht.schaue(o.az,o.alt)}
/* Der Blick zeigt die ganze Nacht, folgt dem Ziel oder ist von Hand gedreht, nie zwei davon zugleich. */
let ganz=false;
function mitte(an){W.mitte=ansicht.haelt=an;ganz=false;merke()}
/* Die Auswahl liegt unsichtbar über der Zeile „Mondabstand“, ein Klick darauf klappt sie auf. */
function mondWahl(){
  const{hell,eng}=nacht.lage,o=(w,text)=>`<option value="${w??""}"${w===W.hof?" selected":""}>${text}</option>`;
  return`<select id="panohof" aria-label="Mondabstand" title="Mondabstand wählen. Im Bild der Kreis um den Mond. Steht der Mond unter dem Horizont, zählt er nicht">${o(null,`Empfohlen: ${nacht.soll}° (Mond ${komma(hell*100,0)} %, ${eng?"Schmalband":"Breitband"})`)}${GRADE.map(g=>o(g,g?g+"°":"Aus")).join("")}</select>`}
/* Eine Zeile je Bedingung mit Uhrzeiten und Balken, nur was in die Nacht reicht. Der Balken hat dieselbe Zeitachse wie der Regler. */
function zeiten(){
  const{von,bis,a:{n}}=nacht,x=z=>Math.max(0,Math.min(100,(z-von)/(bis-von)*100)).toFixed(1),spanne=([a,b])=>a===n.a&&b===n.b?"immer":a===n.a?"bis "+uhr(b):b===n.b?"ab "+uhr(a):uhr(a)+" – "+uhr(b);
  return[...nacht.zeilen,hof()?[`Mondabstand ${hof()}°`,nacht.mond,"mond"]:["Mondabstand",[],"mond","egal"],["Beste Zeit",nacht.zusammen,"summe"],["Geplante Lights",[[nacht.a.start,nacht.a.ende]],"lights"],["Auswahl",[wahl],"auswahl"]].map(([name,alle,art,leer="nie"])=>{const l=alle&&alle.filter(([a,b])=>b>von&&a<bis);return`<li${art?` class="${art}"`:""}${art==="auswahl"?' title="Im Bild die dicke Linie, am Regler zwischen den beiden Marken"':""}><span>${name}</span>${art==="mond"?mondWahl():""}<b>${!l?s&&s.da?"unbekannt":"kein Panorama":l.length?l.map(spanne).join("<br>"):leer}</b><i>${(l||[]).map(([a,b])=>`<u style="left:${x(a)}%;width:${(x(b)-x(a)).toFixed(1)}%"></u>`).join("")}<s style="left:${x(t)}%"></s></i>${art==="auswahl"?`<small>${dauer((wahl[1]-wahl[0])/1e3)}, höchstens ${(x=>x+(x===1?" Light":" Lights"))(Math.floor((wahl[1]-wahl[0])/p.zeit/1e3))} zu ${komma(p.zeit,p.zeit%1?1:0)} s</small>`:""}</li>`}).join("")}
function zeige(){
  if(einst.open)zeigeEinst();
  if(!fenster.open)return;const o=nacht&&ort_(p.ra,p.dec,t);
  $("#panofehler").hidden=!falsch||einst.open;fest($("#panofehler")).text=falsch;$("#panotitel").textContent=(p&&p.name?p.name+" ":"Ziel ")+"am Aufstellort";
  $("#panoleer").hidden=!!nacht&&!laeuft;$("#panoleer").textContent=laeuft?"Einen Moment …":"Dafür fehlen ein Ziel in der Planung oder der Standort im Mount Agent.";
  for(const x of["#panobest","#panoplan","#panosteuer","#panoblick","#panozeiten"])$(x).hidden=!nacht;regler.setAttribute("aria-valuetext",nacht?uhr(t)+" Uhr":"");
  $("#panowerte").hidden=!nacht;
  if(!nacht)return setze($("#panotext"),"");
  setze($("#panowerte"),[["Uhrzeit",uhr(t)],["Höhe",komma(o.alt,0)+"°",o.alt<HOCH],["Richtung",`${WINDE[Math.round(o.az/22.5)%16]}, ${Math.round(o.az)%360}°`],["Mond",mond(t).h>0?komma(mondAbstand(p,t),0)+"° entfernt":"nicht am Himmel"],["Sicht",o.alt<=0?"unter dem Horizont":!alpha?s&&s.da?"unbekannt":"kein Panorama":verdeckt(o)?"verdeckt":"frei",o.alt<=0||verdeckt(o)]].map(([n,w,schlecht])=>`<div><dt>${n}</dt><dd${schlecht?' class="zuviel"':""}>${w}</dd></div>`).join(""));
  const x=planAus(wahl,p.zeit,Date.now()),steht=!!x&&!schmutzig&&P().start===hhmm(x.start)&&P().anzahl===x.anzahl;$("#panoplan").disabled=nimmtAuf()||!x||steht;$("#panoplan").textContent=steht?"In Planung übernommen":"In Planung übernehmen";leiste();const b=beste();$("#panobest").disabled=!b;$("#panobest").setAttribute("aria-pressed",gewaehlt_(b));$("#panoganz").setAttribute("aria-pressed",ganz&&gewaehlt_([nacht.a.n.von,nacht.a.n.bis]));
  const fokus=document.activeElement?.id==="panohof";setze($("#panozeiten"),zeiten());if(fokus)$("#panohof").focus();$("#panoziel").setAttribute("aria-pressed",W.mitte);
  setze($("#panotext"),nacht.weg>=300?`<b class="zuviel">Während der Lights ${dauer(nacht.weg)} verdeckt</b>`:"")}
/* Fenster „Panorama“: das Bild und seine Drehung. Es geht auch ohne die 3D-Ansicht auf, aus dem Menü. */
function zeigeEinst(){
  const da=!!(s&&s.da);$("#panoefehler").hidden=!falsch;fest($("#panoefehler")).text=falsch;
  $("#panostand").textContent=laeuft?"Einen Moment …":!da?"Noch kein Panorama.":(neu?`„${neu.name}“ geprüft und übernommen, ${neu.b} × ${neu.h} Pixel, Drehung ${komma(s.dreh,1)}°. `:"Panorama vorhanden. ")+(alpha?"Der Himmel ist durchsichtig, Waid erkennt also, wann Haus oder Bäume das Ziel verdecken.":"Der Himmel ist nicht durchsichtig, darum kennt Waid keine Hindernisse.");
  $("#panoliste").hidden=!liste.length;setze($("#panolistenfeld"),liste.map((x,i)=>`<button type="button" data-land="${i}"${x.fehler||laeuft?" disabled":""}><b>${sicher(x.name)}</b><small>${sicher(x.fehler||"Ordner "+x.ordner)}</small></button>`).join(""));
  $("#panohilfe").hidden=!!liste.length;
  $("#panowahl").disabled=$("#panobild").disabled=laeuft||PROBE;$("#panoweg").disabled=laeuft||PROBE;$("#panodreh").disabled=laeuft||PROBE;$("#panoweg").hidden=$("#panodrehfeld").hidden=!da;
  if(da&&document.activeElement!==$("#panodreh"))$("#panodreh").value=String(s.dreh).replace(".",",")}
regler.oninput=()=>{t=nacht.von+regler.value*6e4;stelle();zeige()};
/* Eine Marke rastet auf volle 5 min ein. An der anderen Marke ist Schluss. Die Uhrzeit bleibt, wo sie ist. */
marken.forEach((r,i)=>r.oninput=()=>{
  const x=Math.round((nacht.von+r.value*6e4)/3e5)*3e5;waehle(...(i?[wahl[0],Math.max(x,wahl[0]+3e5)]:[Math.min(x,wahl[1]-3e5),wahl[1]]));zeige()});
/* Trägt den Zeitraum ins Formular ein und speichert es, wie der Knopf in der Planung. Die Ansicht bleibt offen und zeigt den neuen Plan, Fehler stehen dann hier. */
const hhmm=z=>{const d=new Date(z);return[d.getHours(),d.getMinutes()].map(v=>String(v).padStart(2,"0")).join(":")};
$("#panoplan").onclick=()=>{
  const x=nacht&&!nimmtAuf()&&planAus(wahl,p.zeit,Date.now());if(!x)return zeige();const f=$("#plan");
  f.start.value=hhmm(x.start);f.anzahl.value=x.anzahl;f.oninput();f.requestSubmit();falsch=schmutzig?$("#formfehler").textContent||"Bitte die Eingaben in der Planung prüfen.":"";
  const neu=entwurf(),a=ablauf(neu);if(a){p=neu;Object.assign(nacht,ausPlan(a));mische();waehle(...wahl);stelle()}zeige();
  setTimeout(()=>{if(fenster.open&&fehler&&!falsch){falsch=fehler;zeige()}},3e3)};
$("#panobest").onclick=()=>{const b=nacht&&beste();if(b){waehle(...b);zeige()}};
new ResizeObserver(()=>{if(nacht&&fenster.open)leiste()}).observe($("#panoskala"));
$("#panoganz").onclick=()=>{if(nacht){mitte(false);waehle(nacht.a.n.von,nacht.a.n.bis);ansicht.ganz();ganz=ansicht.haelt=true;zeige()}};
$("#panoziel").onclick=()=>{if(!nacht)return;mitte(!W.mitte);if(W.mitte){ansicht.fov=Math.min(ansicht.fov,75);zumZiel()}zeige()};
$("#panozeiten").onchange=e=>{W.hof=e.target.value===""?null:Number(e.target.value);merke();if(nacht&&ansicht){mische();waehle(...wahl);stelle()}zeige()};
setze($("#panolegende"),Object.entries(FARBEN).map(([f,n])=>`<span><i style="background:var(--pf-${f})"></i>${n}</span>`).join(""));
const PLATZ=stellariumOrt(navigator.userAgent,navigator.maxTouchPoints);
setze($("#panoort"),PLATZ?`Unter ${PLATZ[0]} liegen eigene Landschaften meist hier:<code>${sicher(PLATZ[1])}</code>`:"Am einfachsten geht das an dem Rechner, auf dem Stellarium läuft. Danach gilt es auch hier.");
$("#panowahl").hidden=!("webkitdirectory"in ordner);$("#panowahl").onclick=()=>ordner.click();ordner.onchange=()=>{const l=[...ordner.files];ordner.value="";if(l.length)mach(()=>nimmOrdner(l))};
$("#panoliste").onclick=e=>{const k=e.target.closest("[data-land]");if(!k)return;const x=liste[k.dataset.land];mach(()=>uebernimm(x.datei,x.o,x.name))};
$("#panobild").onclick=()=>datei.click();datei.onchange=()=>{const l=[...datei.files];datei.value="";if(l.length)mach(()=>nimm(l))};
$("#panodreh").onchange=e=>{const w=Number(e.target.value.trim().replace(",",".").replace("−","-"));if(!e.target.value.trim()||!(Math.abs(w)<=360)){falsch="Bitte die Drehung in Grad eintragen, von −360 bis 360.";return zeige()}mach(()=>sende({dreh:w}))};
$("#panoweg").onclick=()=>frage("Panorama löschen?","Das Bild verschwindet vom Rechner von Waid. Der Nachtverlauf bleibt.","Löschen",()=>mach(()=>sende({was:"weg"})));
$("#panozu").onclick=()=>fenster.close();$("#panoezu").onclick=()=>einst.close();$("#panoeauf").onclick=()=>einstellungen();einst.addEventListener("close",()=>{falsch="";neu=null;liste=[];zeige()});$("#panoauf").onclick=()=>oeffne();
function oeffne(){p=entwurf();t=0;wahl=nacht=null;if(!fenster.open)fenster.showModal();mach(async()=>{})}
function einstellungen(){if(!einst.open)einst.showModal();if(fenster.open)zeige();else mach(async()=>{})}
return{oeffne,verdeckt,einstellungen}
})();
