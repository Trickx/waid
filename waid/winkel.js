// SPDX-License-Identifier: GPL-3.0-only
/* Schritt „Ziel und Kamerawinkel“: das gelöste Bild und darüber der geplante Bildausschnitt. */
"use strict";
const W={neu:null,url:"",b:0,h:0,wcs:null,um:0};
const misst=()=>!!solver()&&!!busy(solver());
function winkelGeaendert(g,p,vor,neu){
  /* INDIGO schickt erst das Vorschaubild, dann das Ergebnis des Solvers. */
  if(g===KAM&&p==="CCD_PREVIEW_IMAGE"&&neu.state==="Ok"&&(PROBE||vor.state!=="Ok")&&schritt===4&&misst()){const b=blobAdresse(p,"IMAGE");if(b)W.neu=ladeWinkelbild(b)}
  if(g===solver()&&p==="AGENT_PLATESOLVER_WCS"&&neu.state==="Ok"&&Number(neu.items.WIDTH)>0&&W.neu){
    const lade=W.neu,wcs={...neu.items};W.neu=null;
    lade.then(x=>{if(!x)return;if(W.url)URL.revokeObjectURL(W.url);Object.assign(W,x,{wcs,um:Date.now()});plane()})}}
async function ladeWinkelbild(b){
  try{const r=await fetch(PROBE?b.u:"/vorschau?bild="+encodeURIComponent(b.k.replace(/^\d+/,"")));if(!r.ok)throw 0;
    const url=URL.createObjectURL(await r.blob()),i=new Image();i.src=url;
    try{await i.decode()}catch(e){URL.revokeObjectURL(url);throw e}
    return{url,b:i.naturalWidth,h:i.naturalHeight}}catch(e){return null}}

/* Lage des geplanten Ausschnitts in Bildpunkten, Ursprung oben links.
   Nach der Beschreibung des INDIGO-Solvers zeigt die Bildachse nach unten zum Positionswinkel ANGLE (von Nord über Ost).
   PARITY −1 ist der Himmel, wie man ihn sieht, +1 ist gespiegelt. */
function ausschnitt(w,b,h,ra,dec,soll){
  const r0=Number(w.RA)*15*rad,d0=Number(w.DEC)*rad,r=ra*15*rad,d=dec*rad,t=Number(w.ANGLE)*rad,p=Number(w.PARITY)>0?-1:1,s=Number(w.WIDTH)*rad/b;
  const c=Math.sin(d0)*Math.sin(d)+Math.cos(d0)*Math.cos(d)*Math.cos(r-r0);if(!(c>0)||!(s>0))return null;
  const xi=Math.cos(d)*Math.sin(r-r0)/c,eta=(Math.cos(d0)*Math.sin(d)-Math.sin(d0)*Math.cos(d)*Math.cos(r-r0))/c; // Osten, Norden
  const ins=(e,n)=>[p*(e*Math.cos(t)-n*Math.sin(t))/s,(e*Math.sin(t)+n*Math.cos(t))/s],[zx,zy]=ins(xi,eta),m=[b/2+zx,h/2+zy];
  const a=soll*rad,dreh=([u,v])=>{const[x,y]=ins((p*u*Math.cos(a)+v*Math.sin(a))*s,(-p*u*Math.sin(a)+v*Math.cos(a))*s);return[m[0]+x,m[1]+y]};
  return{m,dreh,ecken:[[-b/2,-h/2],[b/2,-h/2],[b/2,h/2],[-b/2,h/2]].map(dreh)}}

function zeigeWinkel(){
  const f=$("#winkelfeld"),p=P();f.hidden=schritt!==4||!offen||p.ra===undefined;if(f.hidden)return;
  const jetzt=geloest(),w=W.wcs,da=w&&W.url,alt=da&&jetzt&&(jetzt.ANGLE!==w.ANGLE||jetzt.RA!==w.RA);
  const el=$("#winkelkarte"),leer=$("#winkelleer");leer.hidden=!!da;el.toggleAttribute("hidden",!da);
  leer.textContent=misst()?"Misst gerade …":"Das Bild erscheint nach dem nächsten Messen";
  if(!da){setze($("#winkeltext"),"");return}
  const {b,h}=W,ist=Number(w.ANGLE),r=p.pa==null?null:rest(p.pa,ist),passt=r!==null&&Math.abs(r)<=1,k=r===null?"":passt?"gut":Math.abs(r)<=3?"mittel":"schlecht";
  let a=ausschnitt(w,b,h,p.ra,p.dec,ist+(r||0));if(a&&Math.hypot(a.m[0]-b/2,a.m[1]-h/2)>1.5*b)a=null; // ganz woanders
  const xs=[0,b],ys=[0,h];if(a){xs.push(a.m[0]);ys.push(a.m[1]);if(r!==null)for(const[x,y]of a.ecken){xs.push(x);ys.push(y)}}
  const rand=.03*b,x0=Math.min(...xs)-rand,y0=Math.min(...ys)-rand,B=Math.max(...xs)+rand-x0,H=Math.max(...ys)+rand-y0,n=v=>v.toFixed(1),q=1/Math.min((el.clientWidth||600)/B,(el.clientHeight||400)/H); // q: Bildpunkte je Pixel der Seite
  let s=`<image href="${W.url}" width="${b}" height="${h}"/><rect class="rahmen" width="${b}" height="${h}"/><path class="mitte" d="M${b/2-9*q} ${h/2}h${18*q}M${b/2} ${h/2-9*q}v${18*q}"/>`;
  if(a){
    s+=`<circle class="ziel ${k}" cx="${n(a.m[0])}" cy="${n(a.m[1])}" r="${n(8*q)}"/>`;
    if(r!==null){
      s+=`<path class="ziel ${k}" d="M${a.ecken.map(e=>e.map(n).join(" ")).join("L")}Z"/>`;
      if(!passt){ // Pfeil von der jetzigen zur geplanten Oberkante, um die Mitte des Ausschnitts
        const R=.36*h,von=[a.m[0],a.m[1]-R],bis=a.dreh([0,-R]),dx=bis[0]-von[0],sinn=dx>0?1:0,l=Math.atan2(bis[1]-a.m[1],bis[0]-a.m[0]),v=sinn?1:-1,g=Math.min(12*q,Math.abs(r)*rad*R*.8);
        const sp=(aw,rr)=>[bis[0]-v*g*-Math.sin(l+aw)+rr*Math.cos(l),bis[1]-v*g*Math.cos(l+aw)+rr*Math.sin(l)].map(n).join(" ");
        s+=`<path class="pfeil ${k}" d="M${von.map(n).join(" ")}A${n(R)} ${n(R)} 0 0 ${sinn} ${bis.map(n).join(" ")}M${sp(0,g*.6)}L${bis.map(n).join(" ")}L${sp(0,-g*.6)}"/>`}
      s+=`<text x="${n(a.m[0])}" y="${n(a.m[1]+30*q)}" font-size="${n(17*q)}" stroke-width="${n(4*q)}" text-anchor="middle">${passt?"Passt":"noch "+komma(Math.abs(r))+"°"}</text>`}}
  el.setAttribute("viewBox",[x0,y0,B,H].map(n).join(" "));setze(el,s);
  setze($("#winkeltext"),`<span>Bild von ${uhr(W.um)}${alt?", nicht vom letzten Messen":misst()?", misst gerade neu":""}</span>`+(a&&r!==null?`<span class="${k}">▭ geplanter Ausschnitt</span>`:"")+(a?`<span>○ Ziel, + Bildmitte</span>`:"<span>Das Ziel liegt außerhalb</span>"))}
