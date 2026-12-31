// SPDX-License-Identifier: GPL-3.0-only
/* Himmel über dem Aufstellort: Man steht in der Mitte einer Kugel mit dem Panorama, darüber der Weg des Ziels durch die Nacht.
   Achsen wie in mount3d.js: x = Ost, y = oben, z = Süd. Gezeichnet wird nur, wenn sich etwas ändert. Rechnen tut panorama.js. */
import * as THREE from "./three-0.160.0.js";
const R=100,DEG=Math.PI/180;
const ort=(alt,az,r=R)=>new THREE.Vector3(Math.cos(alt*DEG)*Math.sin(az*DEG),Math.sin(alt*DEG),-Math.cos(alt*DEG)*Math.cos(az*DEG)).multiplyScalar(r);
const FARBE={frei:0x4cc2ff,tag:0x8b93a6,verdeckt:0xf5873a,gut:0x5bd18b,mond:0xefd45c};
function schild(text,farbe="#e8ecf4",hoch=3.6){
  const c=document.createElement("canvas"),x=c.getContext("2d"),schrift="600 44px system-ui, sans-serif";x.font=schrift;
  c.width=Math.ceil(x.measureText(text).width)+24;c.height=64;x.font=schrift;x.textBaseline="middle";x.textAlign="center";x.lineWidth=9;x.lineJoin="round";x.strokeStyle="#060a14d0";x.strokeText(text,c.width/2,34);x.fillStyle=farbe;x.fillText(text,c.width/2,34);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:t,depthTest:false,transparent:true}));s.scale.set(hoch*c.width/64,hoch,1);s.renderOrder=20;return s}
function scheibe(malen,gross){
  const c=document.createElement("canvas");c.width=c.height=128;malen(c.getContext("2d"));const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:t,depthTest:false,transparent:true}));s.scale.set(gross,gross,1);s.renderOrder=15;return s}
function raeume(g){g.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){if(o.material.map)o.material.map.dispose();o.material.dispose()}});g.clear()}
export class Himmel{
  constructor(el){
    this.el=el;this.az=180;this.alt=25;this.fov=75;
    this.renderer=new THREE.WebGLRenderer({antialias:true});this.renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
    const c=this.canvas=this.renderer.domElement;c.tabIndex=0;c.setAttribute("role","img");c.setAttribute("aria-label","Panorama des Aufstellorts mit dem Weg des Ziels. Pfeiltasten drehen, Plus und Minus zoomen");el.prepend(c);
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color(0x060a14);this.camera=new THREE.PerspectiveCamera(75,1,1,400);
    this.weg=new THREE.Group();this.wahl=new THREE.Group();this.punkte=new THREE.Group();this.scene.add(this.weg,this.wahl,this.punkte);
    this._gitter();this._bedienen(c);
    this.ziel=scheibe(x=>{x.strokeStyle="#fff";x.lineWidth=9;x.beginPath();x.arc(64,64,40,0,7);x.stroke();x.beginPath();for(const[a,b,d,e]of[[64,4,64,34],[64,94,64,124],[4,64,34,64],[94,64,124,64]]){x.moveTo(a,b);x.lineTo(d,e)}x.stroke()},7);this.ziel.renderOrder=21;
    this.mond=scheibe(x=>{x.fillStyle="#f3edd2";x.beginPath();x.arc(64,64,46,0,7);x.fill()},5);this.mondname=schild("Mond","#f3edd2",3);this.mondname.center.set(.5,1.9);
    /* Kreis mit festem Abstand um den Mond, gebaut um die y-Achse. Er liegt hinter dem Panorama wie der Mond am Himmel. */
    this.hof=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({depthTest:false,transparent:true}));this.hof.renderOrder=0;this.hofgrad=0;
    this.scene.add(this.ziel,this.mond,this.mondname,this.hof);
    this.waechter=new ResizeObserver(()=>this.passe());this.waechter.observe(el);this.passe()}
  _gitter(){
    const kreis=(alt,farbe)=>{const p=[];for(let a=0;a<360;a+=3)p.push(ort(alt,a,R*.99));const l=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p),new THREE.LineBasicMaterial({color:farbe,transparent:true,opacity:.55,depthTest:false}));l.renderOrder=5;this.scene.add(l)};
    kreis(0,0xb8c0d0);kreis(30,0x6f7a90);kreis(60,0x6f7a90);
    for(const alt of[30,60])for(const a of[45,135,225,315]){const s=schild(alt+"°","#9aa4b8",2.6);s.position.copy(ort(alt+1.5,a));this.scene.add(s)}
    ["N","NO","O","SO","S","SW","W","NW"].forEach((n,i)=>{const s=schild(n,i%2?"#c3cad8":"#ffffff",i%2?3.6:5.5);s.position.copy(ort(-3,i*45));this.scene.add(s)})}
  /* bild: geladenes Bild oder Canvas, null entfernt es */
  panorama(bild,{dreh=0,oben=90,unten=-90}={}){
    if(this.wand){this.scene.remove(this.wand);this.wand.geometry.dispose();this.wand.material.map.dispose();this.wand.material.dispose();this.wand=null}
    if(bild){
      const U=128,V=64,pos=[],uv=[],ix=[];
      for(let j=0;j<=V;j++)for(let i=0;i<=U;i++){const p=ort(oben-(oben-unten)*j/V,360*i/U+90+dreh,R);pos.push(p.x,p.y,p.z);uv.push(i/U,1-j/V);if(i<U&&j<V){const a=j*(U+1)+i,b=a+U+1;ix.push(a,b,a+1,b,b+1,a+1)}}
      const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));g.setIndex(ix);
      const t=new THREE.Texture(bild);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=Math.min(8,this.renderer.capabilities.getMaxAnisotropy());t.needsUpdate=true;
      this.wand=new THREE.Mesh(g,new THREE.MeshBasicMaterial({map:t,transparent:true,side:THREE.DoubleSide,depthWrite:false}));this.wand.renderOrder=1;this.scene.add(this.wand)}
    this.licht()}
  /* haelt: Der Blick zeigt die ganze Nacht oder folgt dem Ziel. Wer selbst dreht, löst das, beiZug meldet es. Zoomen löst es nicht. */
  /* punkte: [{alt,az,art,z}] in gleichen Zeitabständen, z die Uhrzeit, stunden: [{alt,az,text}] */
  zeigeWeg(punkte,stunden,name){
    raeume(this.weg);raeume(this.wahl);raeume(this.punkte);this.lage=punkte;this._linie(this.weg,punkte,.35,10);
    for(const s of stunden){const k=new THREE.Mesh(new THREE.SphereGeometry(.9,12,8),new THREE.MeshBasicMaterial({color:0xffffff,depthTest:false,transparent:true}));k.position.copy(ort(s.alt,s.az));k.renderOrder=12;const t=schild(s.text,"#e8ecf4",3);t.position.copy(ort(s.alt+3.4,s.az));this.punkte.add(k,t)}
    if(this.name){this.scene.remove(this.name);this.name.material.map.dispose();this.name.material.dispose()}
    this.name=schild(name,"#ffffff",4);this.name.center.set(.5,1.95);this.scene.add(this.name)}
  /* Der gewählte Zeitraum als dicke Linie */
  auswahl(von,bis){raeume(this.wahl);this._linie(this.wahl,(this.lage||[]).filter(p=>p.z>=von-15e4&&p.z<=bis+15e4),.9,11);this.male()}
  /* Linie durch die Punkte, soweit sie über dem Horizont stehen, gefärbt nach art */
  _linie(gruppe,punkte,dick,rang){
    const teile=[];let l=null;for(const p of punkte){if(p.alt<-1){l=null;continue}if(!l)teile.push(l=[]);l.push(p)}
    for(const l of teile){if(l.length<2)continue;
      const n=l.length*2,kurve=new THREE.CatmullRomCurve3(l.map(p=>ort(p.alt,p.az))),g=new THREE.TubeGeometry(kurve,n,dick,6),f=new Float32Array(g.attributes.position.count*3),c=new THREE.Color();
      for(let i=0;i<=n;i++){c.set(FARBE[l[Math.min(l.length-1,Math.round(kurve.getUtoTmapping(i/n)*(l.length-1)))].art]);for(let k=0;k<7;k++)f.set([c.r,c.g,c.b],(i*7+k)*3)}
      g.setAttribute("color",new THREE.BufferAttribute(f,3));const m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({vertexColors:true,depthTest:false,transparent:true}));m.renderOrder=rang;gruppe.add(m)}}
  /* Augenblick: Lage von Ziel und Mond, Sonnenhöhe für die Helligkeit. Die Namen hängen auf dem Bildschirm darunter, egal wohin man schaut. */
  zeit({ziel,mond,sonne}){
    const m=ort(mond.alt,mond.az,1),nah=this.hofgrad>0&&m.angleTo(ort(ziel.alt,ziel.az,1))/DEG<this.hofgrad;
    this.hof.visible=mond.alt>0&&this.hofgrad>0;this.hof.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),m);this.hof.material.color.set(nah?FARBE.verdeckt:0xd9cf9a);
    this.ziel.visible=this.name.visible=ziel.alt>-2;this.ziel.position.copy(ort(ziel.alt,ziel.az));this.name.position.copy(this.ziel.position);
    this.mond.visible=this.mondname.visible=mond.alt>0;this.mond.position.copy(ort(mond.alt,mond.az));this.mondname.position.copy(this.mond.position);this.mond.material.opacity=.35+.65*mond.hell;
    this.sonne=sonne;this.licht()}
  /* Halbmesser des Kreises um den Mond in Grad, 0 ohne Kreis. Danach zeit() aufrufen. */
  kreis(grad){
    this.hofgrad=grad;this.hof.geometry.dispose();
    if(!grad){this.hof.geometry=new THREE.BufferGeometry();return}
    const p=[];for(let a=0;a<360;a+=5)p.push(ort(90-grad,a));this.hof.geometry=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p,true),180,.3,6,true)}
  licht(){
    const s=this.sonne??-18,k=Math.max(0,Math.min(1,(s+18)/22)),a=new THREE.Color(k<.5?0x060a14:0x26365f),b=new THREE.Color(k<.5?0x26365f:0x6d9fd0);
    this.scene.background=a.lerp(b,k<.5?k*2:k*2-1);if(this.wand)this.wand.material.color.setScalar(.28+.72*k);this.male()}
  /* Die ganze Nacht im Bild: Blick auf die Mitte des Wegs */
  ganz(){
    const m=new THREE.Vector3();for(const p of this.lage||[])if(p.alt>0)m.add(ort(p.alt,p.az,1));if(!m.lengthSq())return;
    this.schaue(Math.atan2(m.x,-m.z)/DEG,Math.max(20,Math.min(55,Math.atan2(m.y,Math.hypot(m.x,m.z))/DEG)),165)}
  schaue(az,alt,fov){this.az=((az%360)+360)%360;this.alt=Math.max(-60,Math.min(89,alt));if(fov)this.fov=Math.max(20,Math.min(200,fov));this.male()}
  _bedienen(c){
    const f=new Map();let weit=0,zug=0;c.style.touchAction="none";c.style.cursor="grab";
    const abstand=()=>{const[a,b]=[...f.values()];return Math.hypot(a.x-b.x,a.y-b.y)};
    c.addEventListener("pointerdown",e=>{c.setPointerCapture(e.pointerId);f.set(e.pointerId,{x:e.clientX,y:e.clientY});zug=0;if(f.size===2)weit=abstand();c.style.cursor="grabbing"});
    c.addEventListener("pointermove",e=>{const p=f.get(e.pointerId);if(!p)return;const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;
      if(f.size===1){if(this.haelt){zug+=Math.hypot(dx,dy);if(zug<6)return;this.beiZug?.()}const g=this.fov/c.clientHeight;this.schaue(this.az-dx*g/Math.max(.35,Math.cos(this.alt*DEG)),this.alt+dy*g)}
      else if(f.size===2){const w=abstand();if(w>0&&weit>0)this.schaue(this.az,this.alt,this.fov*weit/w);weit=w}});
    for(const n of["pointerup","pointercancel"])c.addEventListener(n,e=>{f.delete(e.pointerId);if(f.size<2)weit=0;if(!f.size)c.style.cursor="grab"});
    c.addEventListener("wheel",e=>{e.preventDefault();this.schaue(this.az,this.alt,this.fov*Math.exp(Math.max(-60,Math.min(60,e.deltaY*(e.deltaMode?20:1)))*.0025))},{passive:false});
    c.addEventListener("keydown",e=>{const t={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,5],ArrowDown:[0,-5],"+":[0,0,.9],"-":[0,0,1.1]}[e.key];if(!t)return;e.preventDefault();e.stopPropagation();if(this.haelt&&!t[2])this.beiZug?.();this.schaue(this.az+t[0],this.alt+t[1],this.fov*(t[2]||1))})}
  passe(){const b=this.el.clientWidth,h=this.el.clientHeight;if(!b||!h)return;this.renderer.setSize(b,h,false);this.camera.aspect=b/h;this.zeichne();this.nach()}
  /* Höchstens einmal je Bild des Bildschirms. */
  male(){if(!this.bald)this.bald=requestAnimationFrame(()=>{this.bald=0;this.zeichne();this.nach()})}
  /* Firefox erneuert manchmal nur einen Teil des Bildes, der Rest bleibt vom vorigen Blick stehen. Deshalb nach jeder Änderung zweimal nachzeichnen. */
  nach(){clearTimeout(this.spaeter);this.spaeter=setTimeout(()=>{this.zeichne();this.spaeter=setTimeout(()=>this.zeichne(),350)},60)}
  zeichne(){
    /* Im Hochformat gilt der Winkel für die Breite, sonst wäre kaum etwas zu sehen. */
    /* Über 60° rückt das Auge aus der Mitte nach hinten, ab 120° bis an den Rand der Kugel. Das ist die stereografische Abbildung von Stellarium und zeigt mehr als den halben Himmel. */
    const k=Math.max(0,Math.min(1,(this.fov-60)/60)),f=this.fov*DEG/2,halb=Math.sin(f)/(k+Math.cos(f)),gross=Math.max(.45,Math.min(3,this.fov/55));
    this.camera.fov=Math.min(150,2*Math.atan(halb/Math.min(1,this.camera.aspect))/DEG);this.camera.updateProjectionMatrix();
    this.camera.position.copy(ort(this.alt,this.az,-k*R*.99));this.camera.lookAt(ort(this.alt,this.az));
    this.scene.traverse(o=>{if(o.isSprite){o.userData.g??=o.scale.clone();o.scale.copy(o.userData.g).multiplyScalar(gross)}});this.renderer.render(this.scene,this.camera)}
}
