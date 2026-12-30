// SPDX-License-Identifier: GPL-3.0-only
/* Gesten der Session: Bild vergrößern und verschieben, zwischen den Schritten wischen, Tafeln wegwischen.
   Alles geht auch ohne Gesten: Die Schritte haben oben ihre Felder, die Tafeln stehen im Menü Ebenen. */
const ZOOM=(()=>{
  const feld=$("#hintergrund"),chip=$("#zoomwert"),MAX=8,finger=new Map();
  const ruhig=matchMedia("(prefers-reduced-motion:reduce)");
  let s=1,x=0,y=0,griff=null,wisch=null,spur=[],lauf=0;
  const grenze=()=>{const r=feld.getBoundingClientRect();return[r.width*(1-s),r.height*(1-s),r.width,r.height]};
  /* Gummiband: Über den Rand hinaus folgt das Bild immer zäher, nie weiter als ein Bild. */
  const gummi=(v,min,l)=>{const d=v>0?v:v<min?v-min:0;return d?v-d+Math.sign(d)*(1-1/(Math.abs(d)*.55/l+1))*l:v};
  /* frei: Der Finger führt gerade, dann darf das Bild über den Rand hinaus. x und y bleiben ungedämpft. */
  const zeichne=frei=>{
    const[mx,my,w,h]=grenze();if(!frei){x=Math.min(0,Math.max(mx,x));y=Math.min(0,Math.max(my,y))}
    for(const[k,v]of[["--zx",(frei?gummi(x,mx,w):x)+"px"],["--zy",(frei?gummi(y,my,h):y)+"px"],["--zs",s]])feld.style.setProperty(k,v);
    document.documentElement.classList.toggle("gezoomt",s>1);chip.hidden=s===1;chip.textContent="Zoom "+komma(s)+" ✕"};
  const halt=()=>{cancelAnimationFrame(lauf);lauf=0};
  const ganz=()=>{halt();s=1;x=y=0;griff=null;zeichne()};
  /* Nach dem Loslassen: im Bild gleitet es aus, außerhalb zieht eine Feder es an den Rand zurück. v in px je s. */
  function gleite(vx,vy){
    const[mx,my,w,h]=grenze();x=gummi(x,mx,w);y=gummi(y,my,h);if(ruhig.matches)return zeichne();
    let vor=0;const achse=(p,v,min,dt)=>{
      if(p>0||p<min){const z=p>0?0:min;v+=(-220*(p-z)-30*v)*dt;const n=p+v*dt;return(n-z)*(p-z)<=0||Math.abs(n-z)<.4&&Math.abs(v)<12?[z,0]:[n,v]}
      v*=Math.exp(-dt/.325);return Math.abs(v)<12?[p,0]:[p+v*dt,v]};
    const bild=t=>{
      let dt=vor?Math.min(.05,(t-vor)/1e3):.016;vor=t;const[ax,ay]=grenze();
      for(;dt>0;dt-=.008){const d=Math.min(dt,.008);[x,vx]=achse(x,vx,ax,d);[y,vy]=achse(y,vy,ay,d)}
      const drin=x<=0&&x>=ax&&y<=0&&y>=ay,fertig=!vx&&!vy&&drin;setzeLage();lauf=fertig?0:requestAnimationFrame(bild)};
    halt();lauf=requestAnimationFrame(bild)}
  const setzeLage=()=>{feld.style.setProperty("--zx",x+"px");feld.style.setProperty("--zy",y+"px")};
  /* Tempo der letzten Zehntelsekunde. Wer vor dem Loslassen stillhält, gibt keinen Schwung mit. */
  const tempo=t=>{const l=spur.filter(p=>t-p[0]<100),a=l[0],b=l[l.length-1],d=l.length>1?b[0]-a[0]:0;return d<8||t-b[0]>60?[0,0]:[(b[1]-a[1])/d*1e3,(b[2]-a[2])/d*1e3]};
  function zoome(neu,px,py,frei){halt();const r=feld.getBoundingClientRect(),a=px-r.left,b=py-r.top;neu=Math.min(MAX,Math.max(1,neu));if(neu<1.03)neu=1;x=a-(a-x)*neu/s;y=b-(b-y)*neu/s;s=neu;zeichne(frei)}
  const imBild=e=>!$("#foto").hidden&&!$("#aufnahme").hidden&&(bildmodus()?!e.target.closest(UEBERBILD):!!e.target.closest("#hintergrund")&&!e.target.closest("button"));
  const greife=()=>{const p=[...finger.values()];griff=p.length>1?{d:Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1])||1,m:[(p[0][0]+p[1][0])/2,(p[0][1]+p[1][1])/2]}:p.length?{m:p[0]}:null};
  document.addEventListener("pointerdown",e=>{if(e.button||!imBild(e))return;finger.set(e.pointerId,[e.clientX,e.clientY]);if(finger.size>1){tipp=tippAb=null;wisch=null}
    /* Wer das gleitende Bild anfasst, hält es fest. Hängt es noch über dem Rand, geht es von dort ohne Sprung weiter. */
    if(lauf){halt();const[mx,my,w,h]=grenze(),roh=(v,min,l)=>{const d=v>0?v:v<min?v-min:0,q=Math.min(.95,Math.abs(d)/l);return d?v-d+Math.sign(d)*(1/(1-q)-1)*l/.55:v};x=roh(x,mx,w);y=roh(y,my,h)}
    spur=[];greife()});
  document.addEventListener("pointermove",e=>{
    if(!finger.has(e.pointerId))return;finger.set(e.pointerId,[e.clientX,e.clientY]);const v=griff;greife();
    if(finger.size>1){tipp=tippAb=null;x+=griff.m[0]-v.m[0];y+=griff.m[1]-v.m[1];zoome(s*griff.d/v.d,...griff.m,true)}
    else if(s>1){x+=griff.m[0]-v.m[0];y+=griff.m[1]-v.m[1];spur.push([e.timeStamp,x,y]);if(spur.length>20)spur.shift();zeichne(true)}});
  for(const a of["pointerup","pointercancel"])addEventListener(a,e=>{if(!finger.delete(e.pointerId))return;greife();if(finger.size){spur=[];return}if(s>1||x||y)gleite(...(a==="pointerup"&&s>1?tempo(e.timeStamp):[0,0]))});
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
  /* Für die Tasten: in Stufen um die Mitte */
  const da=()=>!$("#foto").hidden&&!$("#aufnahme").hidden;
  const stufe=f=>{if(!da())return;const r=feld.getBoundingClientRect();zoome(s*f,r.left+r.width/2,r.top+r.height/2)};
  return{ganz,stufe}})();
