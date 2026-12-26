// SPDX-License-Identifier: GPL-3.0-only
/* Schritt Autofokus: der ausgewertete Stern mit Helligkeitsprofil, die Fokuskurve und ein kleines Bild je Position.
   INDIGO schickt zu jeder Messung erst das Vorschaubild, dann die Lage der Sterne, dann die Messwerte.
   Baut auf gemeinsam.js und aufnahme.js auf und wird von session.js benutzt. */
"use strict";
const F={proben:[],key:"",lade:null,ziel:NaN,wahl:null,sterne:null,url:"",kurve:""};
const fokussiert=()=>busy(KAM)==="FOCUSING";
/* Welcher Messwert zählt, hängt von der Methode ab, die im Imager Agent gewählt ist. */
const mass=()=>({RMS_CONTRAST:{k:"RMS_CONTRAST",n:"Kontrast",st:3,hoch:true},BAHTINOV:{k:"BAHTINOV_ERROR",n:"Bahtinov-Fehler",st:2}}[gewaehlt(KAM,"AGENT_IMAGER_FOCUS_ESTIMATOR")]||{k:"HFD",n:"HFD",st:2});
function fokusNeu(){F.proben=[];F.key="";F.lade=null;F.ziel=NaN;F.wahl=null;F.sterne=null}

/* ---------- Mitschnitt des Servers ---------- */
/* Der Waid-Dienst schreibt jeden Lauf mit. War diese Seite zwischendurch zu, kommen die fehlenden Punkte von dort. */
let fokusUm=0,fokusZeit=NaN;
async function holeFokus(){
  if(PROBE||!offen||schritt!==2||!sichtbar()||!fokussiert()||Date.now()-fokusUm<3000)return;fokusUm=Date.now();
  try{const r=await fetch("/autofokus"),d=await r.json();if(r.ok&&d.laeuft&&fokussiert())mischeFokus(d.proben,true)}catch(e){}}
setInterval(holeFokus,1000);
function mischeFokus(punkte,laeuft){
  const neu=punkte.map(([pos,w])=>{const p=F.proben.find(q=>q.pos===pos),wert=w==null?NaN:w;return p&&(isNaN(p.wert)?isNaN(wert):Math.abs(p.wert-wert)<.001)?p:{pos,wert}});
  if(!laeuft&&punkte.every(([pos,w])=>F.proben.some(q=>q.pos===pos&&Math.abs(q.wert-w)<.001)))return; // alles schon da, samt Bildern
  F.proben=laeuft?neu.concat(F.proben.filter(q=>!neu.some(p=>p.pos===q.pos))):neu;plane()}
/* Ein neues Ergebnis vom Server ersetzt einen hier nur halb gesehenen Lauf. */
function uebernimmFokus(){
  const a=S.af||{};if(fokussiert()||a.zeit===fokusZeit)return;const erst=Number.isNaN(fokusZeit);fokusZeit=a.zeit;
  if(!erst&&F.proben.length&&frisch(a.zeit)&&Array.isArray(a.kurve)){mischeFokus(a.kurve,false);F.ziel=a.ziel??NaN}}
/* Festgehalten wird das Ergebnis vom Server. Nur wenn er ausfällt, speichert diese Seite selbst. */
function fokusFertig(af){
  if(PROBE)return speichere({af});const alt=(S.af||{}).zeit;
  setTimeout(hole,1200);setTimeout(()=>{if((S.af||{}).zeit===alt)speichere({af})},4000)}
async function kuendigeFokusAn(alt,zeit=Number(S.afzeit||3)){
  const r=await fetch("/autofokus",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...alt,FOKUS:zeit})});
  if(!r.ok)throw Error((await r.json().catch(()=>({}))).fehler||"Waid hat den Autofokus nicht angenommen.")}

/* ---------- Ereignisse ---------- */
function fokusGeaendert(g,p,vor,neu){
  if(g!==KAM)return;
  if(p==="AGENT_START_PROCESS"&&vor.state!=="Busy"&&fokussiert())fokusNeu();
  if(p==="CCD_PREVIEW_IMAGE"&&neu.state==="Ok"&&(PROBE||vor.state!=="Ok")&&fokussiert()&&schritt===2&&sichtbar())ladeFokusbild();
  if(p==="AGENT_IMAGER_STATS"&&fokussiert())messung(neu.items);
}
function fokusMeldung(t){const m=t.match(/best focus at position (-?[\d.]+)/i);if(m)F.ziel=Number(m[1])}
/* Über Waid geladen, denn von INDIGO direkt dürfte der Browser das Bild zeigen, aber nicht auswerten. */
function ladeFokusbild(){
  const b=blobAdresse("CCD_PREVIEW_IMAGE","IMAGE");if(!b)return;
  A.bild=b.k; // zeigeBild muss es nicht noch einmal laden
  F.lade=(async()=>{
    try{
      const r=await fetch(PROBE?b.u:"/vorschau?bild="+encodeURIComponent(b.k.replace(/^\d+/,"")));if(!r.ok)throw 0;
      const url=URL.createObjectURL(await r.blob()),bild=new Image();bild.src=url;
      try{await bild.decode()}catch(e){URL.revokeObjectURL(url);throw e}
      if(A.bild===b.k){const el=$("#foto"),alt=F.url;F.url=url;el.onload=()=>{el.hidden=false;if(alt)URL.revokeObjectURL(alt)};el.onerror=null;el.src=url;A.bildUm=Date.now();A.stretchNeu=false}
      return{bild,k:b.k}
    }catch(e){if(A.bild===b.k)A.bild="";return null}})()}
function messung(i){
  const m=mass(),wert=Number(i[m.k]),key=[i.FRAME,i[m.k],i.FOCUS_POSITION].join("/");
  if(key===F.key)return;F.key=key; // INDIGO meldet denselben Stand mehrfach
  if(!Number(i.FRAME))return;
  const gueltig=isFinite(wert)&&(m.k==="BAHTINOV_ERROR"?wert>=0:wert>0),steht=zahl(KAM,"FOCUSER_POSITION","POSITION");
  const pos=gueltig&&i.FOCUS_POSITION!==undefined?Number(i.FOCUS_POSITION):steht; // ohne Messwert ist FOCUS_POSITION veraltet
  if(!isFinite(pos))return;
  const p={pos,wert:gueltig?wert:NaN},w=n=>zahl(KAM,"AGENT_IMAGER_SELECTION",n),lade=F.lade;F.lade=null;
  const sterne=[];for(let n=1;n<=(w("COUNT")||1);n++){const s=n>1?"_"+n:"",x=w("X"+s),y=w("Y"+s);if(x>0&&y>0)sterne.push([x,y])}
  const r=w("RADIUS")||12,l=F.proben,gleich=l.findIndex(q=>q.pos===pos);
  if(lade)lade.then(b=>{if(!b)return;F.sterne={k:b.k,l:sterne,r,b:b.bild.naturalWidth,h:b.bild.naturalHeight};if(sterne.length)schneide(p,b.bild,sterne[0],r);plane()});
  /* Mehrere Bilder an derselben Stelle: INDIGO nimmt das bessere. */
  if(gleich<0)l.push(p);else if(gleich!==l.length-1||!(besser(l[gleich],p)))l[gleich]=p,l.push(l.splice(gleich,1)[0]);
  if(l.length>60)l.shift()}
const besser=(a,b)=>!isNaN(a.wert)&&(isNaN(b.wert)||(mass().hoch?a.wert>b.wert:a.wert<b.wert));
/* Der Ausschnitt ist während eines Laufs immer gleich groß, damit sich die Bilder vergleichen lassen. */
function schneide(p,bild,[x,y],r){
  const h=Math.round(1.7*r),n=2*h+1,c=document.createElement("canvas"),z=c.getContext("2d",{willReadFrequently:true});c.width=c.height=n;
  z.fillStyle="#000";z.fillRect(0,0,n,n);z.drawImage(bild,h-Math.round(x),h-Math.round(y));
  const d=z.getImageData(0,h-1,n,3).data,l=[]; // Mittel aus drei Zeilen durch die Mitte
  for(let i=0;i<n;i++){let s=0;for(let k=0;k<3;k++){const o=4*(k*n+i);s+=(d[o]+d[o+1]+d[o+2])/3}l.push(s/3)}
  p.profil=l;p.bild=c.toDataURL()}

/* ---------- Anzeige ---------- */
/* Nach einem Neuladen oder auf einem anderen Gerät bleiben die Messwerte des letzten Laufs, aber ohne Bilder. */
function lauf(){
  uebernimmFokus();
  const a=S.af||{};if(F.proben.length||fokussiert()||!frisch(a.zeit)||!Array.isArray(a.kurve))return{l:F.proben,ziel:F.ziel};
  return{l:a.kurve.map(([pos,wert])=>({pos,wert})),ziel:a.ziel??NaN}}
const fokusErgebnis=()=>({kurve:F.proben.filter(p=>!isNaN(p.wert)).map(p=>[p.pos,Number(p.wert.toFixed(3))]),ziel:isNaN(F.ziel)?null:F.ziel});
const bester=l=>l.filter(p=>!isNaN(p.wert)).reduce((a,b)=>a&&!besser(b,a)?a:b,null);
const ganz=v=>Math.round(v).toLocaleString("de-DE");
function zeigeAutofokus(){
  const {l,ziel}=lauf(),m=mass(),b=bester(l),letzte=l.at(-1),sel=l.find(p=>p.pos===F.wahl),p=sel||letzte,t=zahl(KAM,"FOCUSER_TEMPERATURE","TEMPERATURE"),jetzt=zahl(KAM,"FOCUSER_POSITION","POSITION");
  const w=v=>v&&!isNaN(v.wert)?komma(v.wert,m.st):"–",einheit=m.hoch?"":" px";
  const a=$("#afzeit"),zeit=String(S.afzeit||3);if(document.activeElement!==a)a.value=zeit;a.disabled=fokussiert();
  $("#sterntitel").textContent=sel?"Stern bei "+ganz(sel.pos):"Stern";
  setze($("#afwerte"),zeile(w(p)+(w(p)==="–"?"":einheit),m.n,p&&b&&p.pos===b.pos?"gut":"")+zeile(b?w(b)+einheit:"–","Bester Wert")+zeile(isNaN(jetzt)?"–":ganz(jetzt),"Position")+zeile(isNaN(t)?"–":komma(t)+" °C","Temperatur"));
  const da=p&&p.bild;$("#stern").hidden=!da;if(da&&$("#stern").src!==p.bild)$("#stern").src=p.bild;
  $("#sternleer").textContent=da?"":fokussiert()?p?"Kein Sternbild":"Warte auf Bild":"Noch kein Stern";
  let pf="";if(da){const n=p.profil.length,tief=Math.min(...p.profil);pf=`<path d="${p.profil.map((v,i)=>(i?"L":"M")+(100*(i+.5)/n).toFixed(1)+" "+(96-62*(v-tief)/Math.max(40,255-tief)).toFixed(1)).join("")}"/>`}
  setze($("#profil"),pf);
  zeichneFokuskurve(l,ziel,b,p,m);
  const s=[...l].filter(q=>q.bild).sort((x,y)=>x.pos-y.pos);
  setze($("#reihe"),s.length?s.map(q=>`<button data-pos="${q.pos}" class="${q===b?"beste":""}" aria-pressed="${q===sel}" aria-label="Stern bei Position ${ganz(q.pos)}, ${m.n} ${w(q)}"><span class="rot"><img src="${q.bild}" alt=""></span><b>${w(q)}</b><small>${ganz(q.pos)}</small></button>`).join(""):`<p>${l.length?"Zu diesem Lauf gibt es keine Bilder":"Hier erscheint zu jeder Position ein Bild"}</p>`);
  const reihe=$("#reihe"),beste=reihe.querySelector(".beste"),sicht=beste&&[beste.dataset.pos,s.length,reihe.clientWidth].join(); // das beste Bild in die Mitte holen, danach darf man frei wischen
  if(beste&&reihe.clientWidth&&F.sicht!==sicht){F.sicht=sicht;reihe.scrollLeft=beste.offsetLeft-(reihe.offsetParent===beste.offsetParent?reihe.offsetLeft:0)-(reihe.clientWidth-beste.offsetWidth)/2}
  const f=F.sterne,o=$("#marken");o.toggleAttribute("hidden",!f||f.k!==A.bild);if(f){o.setAttribute("viewBox",`0 0 ${f.b} ${f.h}`);setze(o,f.l.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="${1.5*f.r}"/>`).join(""))}
}
function zeichneFokuskurve(alle,ziel,b,p,m){
  const el=$("#fokuskurve"),B=el.clientWidth,H=el.clientHeight,l=alle.filter(q=>!isNaN(q.wert)).sort((x,y)=>x.pos-y.pos);if(!B||!H)return;
  const key=JSON.stringify([B,H,ziel,m.k,p&&p.pos,l.map(q=>[q.pos,q.wert])]);if(key===F.kurve)return;F.kurve=key;
  el.setAttribute("viewBox",`0 0 ${B} ${H}`);
  if(!l.length)return setze(el,`<text x="${B/2}" y="${H/2}" text-anchor="middle">Die Kurve entsteht während des Autofokus</text>`);
  const xs=l.map(q=>q.pos).concat(isNaN(ziel)?[]:[ziel]);let x0=Math.min(...xs),x1=Math.max(...xs);if(x0===x1){x0-=10;x1+=10}
  const gross=Math.max(...l.map(q=>q.wert))*1.08||1,roh=gross/5,z=10**Math.floor(Math.log10(roh)),stufe=[1,2,5,10].map(f=>f*z).find(s=>s>=roh),st=Math.max(0,-Math.floor(Math.log10(stufe)+1e-9));
  const L=40,R=B-16,U=H-22,x=v=>L+12+(R-L-24)*(v-x0)/(x1-x0),y=v=>U-(U-8)*v/gross;let s="";
  for(let v=0;v<=gross;v+=stufe)s+=`<line class="g" x1="${L}" x2="${R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end">${komma(v,st)}</text>`;
  const mitte=!isNaN(ziel)?ziel:b.pos,xm=x(mitte),rand=xm<L+110||xm>R-110;
  if(!isNaN(ziel))s+=`<line class="ziel" x1="${xm}" x2="${xm}" y1="6" y2="${U}"/>`;
  s+=`<path d="${l.map((q,i)=>(i?"L":"M")+x(q.pos).toFixed(1)+" "+y(q.wert).toFixed(1)).join("")}"/>`+l.map(q=>`<circle class="${q===b?"beste":""}" cx="${x(q.pos)}" cy="${y(q.wert)}" r="${q===b?6:4}"/>`+(p&&q.pos===p.pos?`<circle class="aktiv" cx="${x(q.pos)}" cy="${y(q.wert)}" r="9"/>`:"")).join("");
  if(!rand||xm>=L+110)s+=`<text x="${x(x0)}" y="${H-5}" text-anchor="middle">${ganz(x0)}</text>`;if(!rand||xm<=R-110)s+=`<text x="${x(x1)}" y="${H-5}" text-anchor="middle">${ganz(x1)}</text>`;
  s+=`<text class="mitte" x="${Math.min(R-50,Math.max(L+50,xm))}" y="${H-5}" text-anchor="middle">${isNaN(ziel)?"Bester":"Fokus"} ${ganz(mitte)}</text>`;
  setze(el,s)}
$("#reihe").onclick=e=>{const b=e.target.closest("[data-pos]");if(!b)return;const v=Number(b.dataset.pos);F.wahl=F.wahl===v?null:v;plane()};
$("#afzeit").onchange=e=>{speichere({afzeit:Number(e.target.value)});e.target.blur()};
