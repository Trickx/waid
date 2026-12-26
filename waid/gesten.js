// SPDX-License-Identifier: GPL-3.0-only
/* Gesten der Session: Bild vergrößern und verschieben, zwischen den Schritten wischen, Tafeln wegwischen.
   Alles geht auch ohne Gesten: Die Schritte haben oben ihre Felder, die Tafeln stehen im Menü Ebenen. */
(()=>{
  const feld=$("#hintergrund"),chip=$("#zoomwert"),MAX=8,finger=new Map();
  let s=1,x=0,y=0,griff=null,wisch=null;
  const zeichne=()=>{
    const r=feld.getBoundingClientRect();x=Math.min(0,Math.max(r.width*(1-s),x));y=Math.min(0,Math.max(r.height*(1-s),y));
    for(const[k,v]of[["--zx",x+"px"],["--zy",y+"px"],["--zs",s]])feld.style.setProperty(k,v);
    document.documentElement.classList.toggle("gezoomt",s>1);chip.hidden=s===1;chip.textContent="Zoom "+komma(s)+" ✕"};
  const ganz=()=>{s=1;x=y=0;griff=null;zeichne()};
  function zoome(neu,px,py){const r=feld.getBoundingClientRect(),a=px-r.left,b=py-r.top;neu=Math.min(MAX,Math.max(1,neu));if(neu<1.03)neu=1;x=a-(a-x)*neu/s;y=b-(b-y)*neu/s;s=neu;zeichne()}
  const imBild=e=>!$("#foto").hidden&&!$("#aufnahme").hidden&&(bildmodus()?!e.target.closest(UEBERBILD):!!e.target.closest("#hintergrund")&&!e.target.closest("button"));
  const greife=()=>{const p=[...finger.values()];griff=p.length>1?{d:Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1])||1,m:[(p[0][0]+p[1][0])/2,(p[0][1]+p[1][1])/2]}:p.length?{m:p[0]}:null};
  document.addEventListener("pointerdown",e=>{if(e.button||!imBild(e))return;finger.set(e.pointerId,[e.clientX,e.clientY]);if(finger.size>1){tipp=tippAb=null;wisch=null}greife()});
  document.addEventListener("pointermove",e=>{
    if(!finger.has(e.pointerId))return;finger.set(e.pointerId,[e.clientX,e.clientY]);const v=griff;greife();
    if(finger.size>1){tipp=tippAb=null;x+=griff.m[0]-v.m[0];y+=griff.m[1]-v.m[1];zoome(s*griff.d/v.d,...griff.m)}
    else if(s>1){x+=griff.m[0]-v.m[0];y+=griff.m[1]-v.m[1];zeichne()}});
  for(const a of["pointerup","pointercancel"])addEventListener(a,e=>{if(finger.delete(e.pointerId))greife()});
  // Sonst würde Safari mit zwei Fingern die ganze Seite vergrößern oder rollen.
  document.addEventListener("touchmove",e=>{if(e.cancelable&&(finger.size>1||finger.size&&s>1))e.preventDefault()},{passive:false});
  document.addEventListener("gesturestart",e=>{if(imBild(e))e.preventDefault()});
  // Trackpad: zwei Finger auseinanderziehen kommt als Rad mit Strg. Das einfache Rad rollt in der normalen Ansicht die Seite.
  document.addEventListener("wheel",e=>{if(!imBild(e)||!e.ctrlKey&&!bildmodus())return;e.preventDefault();const d=e.deltaY*(e.deltaMode?16:1);zoome(s*Math.exp(-Math.max(-60,Math.min(60,d))*(e.ctrlKey?.012:.004)),e.clientX,e.clientY)},{passive:false});
  $("#foto").draggable=false;chip.onclick=ganz;
  let gross=null;new ResizeObserver(()=>{const r=feld.getBoundingClientRect(),neu=r.width+"x"+r.height;if(gross!==null&&gross!==neu&&r.width)ganz();if(r.width)gross=neu}).observe(feld);

  /* Wischen, nur mit dem Finger. Am linken Rand geht Safari zurück, dort bleibt Waid still. */
  const TAFEL={guide:"guide",histofeld:"histo",montierung:"mount",sternfeld:"stern",afkurve:"afkurve"};
  document.addEventListener("pointerdown",e=>{
    wisch=null;if(e.pointerType!=="touch"||!e.isPrimary||e.clientX<30||e.clientX>innerWidth-30||s>1||document.querySelector("dialog[open]"))return;
    if(e.target.closest("input,select,textarea,.halten,#menue,#ebenen,#fahren,#fokuspad,#reihe,#kuehlfeld,#kontrollwerte,#winkelfeld")||e.target.closest("#mount")&&$("#mount .schloss.offen"))return;
    const t=bildmodus()?e.target.closest(Object.keys(TAFEL).map(k=>"#"+k).join()):null;
    if(t||(bildmodus()?imBild(e)||!e.target.closest(UEBERBILD):e.target.closest("main>section")))wisch={id:e.pointerId,x:e.clientX,y:e.clientY,t:e.timeStamp,tafel:t}});
  document.addEventListener("pointercancel",()=>{wisch=null});
  document.addEventListener("pointerup",e=>{
    const w=wisch;wisch=null;if(!w||w.id!==e.pointerId)return;const a=e.clientX-w.x,b=e.clientY-w.y;
    if(Math.abs(a)<70||Math.abs(a)<2*Math.abs(b)||e.timeStamp-w.t>700)return;
    addEventListener("click",k=>{k.preventDefault();k.stopPropagation()},{capture:true,once:true,signal:AbortSignal.timeout(60)}); // das Loslassen soll nichts drücken
    if(w.tafel){const k=klein(),f=TAFEL[w.tafel.id];if(!k.includes(f)){merk("klein",[...k,f].join(","));plane()}}
    else wechsle(schritt+(a<0?1:-1))});
})();
