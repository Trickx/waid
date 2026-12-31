// SPDX-License-Identifier: GPL-3.0-only
/* Sequenz als Ablauf: Fenster über der Session. Liest das Script aus dem Scripting Agent und den Zustand der Schritte. Verstellt nichts, nur auf Wunsch setzt es eine Sequenz auf ihre Vorlage zurück.
   Das Script wird nur zerlegt, nie ausgeführt. Was kein Sequenz-Befehl ist, erscheint als eigener Code. Baut auf gemeinsam.js und session.js auf. */
const SEQ=(()=>{
const fenster=$("#seqfenster"),liste=$("#seqliste"),wahl=$("#seqwahl");
const n=(v,s=2)=>typeof v==="number"?String(Math.round(v*10**s)/10**s).replace(".",",").replace("-","−"):String(v===undefined?"?":v.roh||v);
const zeit=v=>typeof v==="number"?v>1e6?uhr(v*1e3)+" Uhr":`${Math.floor(v)}:${String(Math.round(v%1*60)).padStart(2,"0")} Uhr`:n(v)+" UTC";
const ort=(ra,dec)=>typeof ra==="number"&&typeof dec==="number"?`RA ${sexa(ra,true)}, Dec ${sexa(dec)}`:"";
const lang=s=>typeof s!=="number"?n(s):s>=60&&s%60===0?dauer(s):n(s)+" s",winkel=h=>typeof h!=="number"?n(h):h===0?"am Meridian":`${dauer(Math.abs(h)*3600)} ${h<0?"vor":"nach"} dem Meridian`;
/* Befehl: [Gruppe, Text, zweite Zeile]. Ohne Gruppe bleibt der Schritt in der laufenden Gruppe. */
const V="Vorbereiten",W="Warten",Z="Ziel anfahren",F="Fokus und Guiding",A="Aufnahme",BEFEHL={
  wait:a=>[0,lang(a[0])+" warten"],wait_until:a=>[W,"Warten bis "+zeit(a[0])],
  wait_until_solar_altitude_below:a=>[W,`Warten, bis die Sonne unter ${n(a[0])}° steht`],
  wait_until_target_altitude_above:a=>[W,`Warten, bis das Ziel über ${n(a[0])}° steht`,ort(a[1],a[2])],wait_for_gps:()=>[W,"Auf GPS warten"],
  break_at:a=>[0,"Weiter nur bis "+zeit(a[0])],break_at_ha:a=>[0,"Weiter nur bis "+(a[0]===0?"zum Meridian":winkel(a[0]))],
  break_if_solar_altitude_above:a=>[0,`Weiter nur, solange die Sonne unter ${n(a[0])}° steht`],
  break_if_target_altitude_below:a=>[0,`Weiter nur, solange das Ziel über ${n(a[0])}° steht`,ort(a[1],a[2])],
  recover_on_failure:()=>[0,"Bei Fehler: weiter ab dem Auffangpunkt"],continue_on_failure:()=>[0,"Bei Fehler: trotzdem weiter"],abort_on_failure:()=>[0,"Bei Fehler: Sequenz abbrechen"],
  recovery_point:()=>[0,"Auffangpunkt","Hier geht es nach einem Fehler weiter."],resume_point:()=>[0,"Fortsetzpunkt","Hierher springt die Sequenz, wenn „Weiter nur“ nicht mehr gilt."],
  evaluate:()=>[0,"Eigener Code"],send_message:a=>[0,"Meldung: "+n(a[0])],load_config:a=>[V,a[0]?`Konfiguration „${n(a[0])}“ laden`:"Konfiguration laden, kein Name eingetragen"],
  select_frame_type:a=>[V,"Bildtyp "+n(a[0])],set_object_name:a=>[V,`Objektname „${n(a[0])}“`],set_file_template:a=>[V,"Dateinamen festlegen",n(a[0])],set_directory:a=>[V,"Speicherordner",n(a[0])],set_subdirectory:a=>[V,"Unterordner",n(a[0])],
  select_image_format:a=>[V,"Dateiformat "+n(a[0])],select_camera_mode:a=>[V,"Bildmodus "+n(a[0])],set_gain:a=>[V,"Gain "+n(a[0])],set_offset:a=>[V,"Offset "+n(a[0])],set_frame:()=>[V,"Bildausschnitt setzen"],reset_frame:()=>[V,"Volles Bildfeld"],
  enable_cooler:a=>[V,`Kühlen auf ${n(a[0])} °C`],disable_cooler:()=>[0,"Kühler ausschalten"],select_filter:a=>[0,"Filter "+n(a[0])],
  enable_dithering:a=>[F,"Dithern einschalten",`Nach ${a[2]>0?"jedem "+(a[2]+1)+". Bild":"jedem Bild"}, höchstens ${n(a[0])} px`],disable_dithering:()=>[F,"Dithern ausschalten"],
  enable_meridian_flip:a=>[0,"Meridian-Flip einschalten",`${typeof a[1]==="number"?winkel(a[1])[0].toUpperCase()+winkel(a[1]).slice(1):"Am Meridian"}, ${a[0]===true||a[0]>0?"danach mit Plate Solve zentrieren":"ohne Plate Solve"}`],disable_meridian_flip:()=>[0,"Meridian-Flip ausschalten"],
  unpark:()=>[Z,"Montierung entparken"],park:()=>[0,"Montierung parken"],home:()=>[0,"Montierung in die Grundstellung"],slew:a=>[Z,"Ziel anfahren",typeof a[0]==="string"?"Punkt wird beim Ausführen berechnet":ort(a[0],a[1])],precise_goto:a=>[Z,"Ziel genau anfahren",`${ort(a[1],a[2])}, Belichtung ${lang(a[0])}`],
  sync_center:a=>[Z,"Mit Plate Solve zentrieren","Belichtung "+lang(a[0])],enable_tracking:()=>[0,"Nachführung an"],disable_tracking:()=>[0,"Nachführung aus"],enable_ha_limit:()=>[0,"Grenze am Meridian an"],disable_ha_limit:()=>[0,"Grenze am Meridian aus"],enable_time_limit:()=>[0,"Zeitgrenze an"],disable_time_limit:()=>[0,"Zeitgrenze aus"],
  focus:a=>[F,"Autofokus","Belichtung "+lang(a[0])],focus_ignore_failure:a=>[F,"Autofokus",`Belichtung ${lang(a[0])}, bei Fehler trotzdem weiter`],clear_focuser_selection:()=>[F,"Fokusstern neu wählen lassen"],set_focuser_position:a=>[F,"Fokussierer auf "+n(a[0])],
  calibrate_guiding:()=>[F,"Guiding kalibrieren"],start_guiding:()=>[F,"Guiding starten"],start_guiding_exposure:()=>[F,"Guiding starten"],stop_guiding:()=>[F,"Guiding stoppen"],clear_guider_selection:()=>[F,"Leitstern neu wählen lassen"],
  capture_batch:a=>{const[x,b]=typeof a[0]==="string"?[a[1],a[2]]:a;return[A,b===NSEQ.FLIPBILD?"Meridian-Flip":`${n(x)} × ${n(b)} s aufnehmen`]},capture_stream:a=>{const[x,b]=typeof a[0]==="string"?[a[1],a[2]]:a;return[A,`${n(x)} × ${n(b)} s als Film aufnehmen`]}};
const OHNE=["enable_reset_loop_content_state","disable_reset_loop_content_state","start","estimate","check_defaults","prepend_defaults"]; // zählen in INDIGO nicht als Schritt

/* ---------- Zerlegen ---------- */
/* Ende der Klammer, die bei i aufgeht. Zeichenketten und Kommentare zählen nicht mit. */
function ueber(t,i){ // überspringt Zeichenkette oder Kommentar ab i
  if(t[i]==='"'||t[i]==="'"){const q=t[i];for(i++;i<t.length&&t[i]!==q;i++)if(t[i]==="\\")i++;return i+1}
  if(t.startsWith("//",i)){const e=t.indexOf("\n",i);return e<0?t.length:e}
  if(t.startsWith("/*",i)){const e=t.indexOf("*/",i+2);return e<0?t.length:e+2}return i}
function schluss(t,i){for(let d=0;i<t.length;){const j=ueber(t,i);if(j>i){i=j;continue}if("([{".includes(t[i]))d++;else if(")]}".includes(t[i])&&--d===0)return i;i++}return t.length}
/* Wo die Teile stehen, die ein Komma trennt: [[von, bis]], ohne Leerraum. */
function stellen(t){const l=[];let a=0;for(let i=0;i<t.length;){const j=ueber(t,i);if(j>i){i=j;continue}if("([{".includes(t[i])){i=schluss(t,i)+1;continue}if(t[i]===","){l.push([a,i]);a=i+1}i++}l.push([a,t.length]);return l.map(([a,b])=>{const x=t.slice(a,b),v=a+x.length-x.trimStart().length;return[v,v+x.trim().length]}).filter(([a,b])=>b>a)}
function lit(x){
  if(/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(x))return Number(x);if(x==="true"||x==="false")return x==="true";
  const m=x.match(/^(["'])((?:[^\\]|\\.)*)\1$/s);return m&&ueber(x,0)===x.length?m[2].replace(/\\(.)/gs,(_,c)=>({n:"\n",t:"\t"})[c]||c):{roh:x}}
/* → {name, l:[{art,a,nr,note,von,bis,wo,mal?,l?}], zahl: Schritte in INDIGO, unklar: Zählung nicht sicher} */
function zerlege(text){
  const o={name:"",l:[],zahl:0,unklar:false};let v="";
  const lies=(t,zaehlt,ab)=>{ // ab: wo t im ganzen Text beginnt
    const l=[];let i=0,note="";
    while(i<t.length){
      if(/[\s;]/.test(t[i])){i++;continue}
      const k=ueber(t,i);if(k>i&&t[i]==="/"){note=t.slice(i,k).replace(/^\/[/*]+|\*\/$/g,"").trim();i=k;continue}
      const r=t.slice(i);let m=r.match(/^(?:(?:var|let|const)\s+)?([\w$]+)\s*=\s*new\s+Sequence\s*\(/);
      if(m){const e=schluss(t,i+m[0].length-1);v=m[1];const x=lit(t.slice(i+m[0].length,e).trim());o.name=typeof x==="string"?x:"";i=e+1;note="";continue}
      m=r.match(/^([\w$]+)\s*\.\s*(\w+)\s*\(/);
      if(m&&v&&m[1]===v){
        const auf=i+m[0].length-1,e=schluss(t,auf),wo=stellen(t.slice(auf+1,e)).map(([x,y])=>[x+auf+1,y+auf+1]),a=wo.map(([x,y])=>t.slice(x,y)),von=ab+i;i=e+1;
        if(OHNE.includes(m[2])){note="";continue}
        const s={art:m[2],a:a.map(lit),nr:zaehlt?o.zahl++:null,note,von,bis:ab+e+1,wo:wo.map(([x,y])=>[x+ab,y+ab])};note="";
        if(m[2]==="repeat"){s.mal=s.a[0];const f=(a[1]||"").match(/^function\s*\w*\s*\(\s*\)\s*\{/);if(typeof s.mal!=="number")o.unklar=true;
          if(f)s.l=lies(a[1].slice(f[0].length,schluss(a[1],f[0].length-1)),zaehlt&&!(s.mal<=0),ab+wo[1][0]+f[0].length);else{s.l=[];o.unklar=true}}
        l.push(s);continue}
      /* Alles andere bis zum Strichpunkt oder zur schließenden Klammer ist eigener Code. */
      let j=i;for(;j<t.length&&t[j]!==";";){const w=ueber(t,j);if(w>j){j=w;continue}if("([{".includes(t[j])){const block=t[j]==="{";j=schluss(t,j)+1;if(block&&!/^\s*(else|catch|finally|while|[;,.)(])/.test(t.slice(j)))break}else j++}
      const roh=t.slice(i,j).trim();if(!roh){i=j+1;continue}
      if(v&&new RegExp("(^|[^\\w$])"+v.replace(/\$/g,"\\$")+"\\s*\\.").test(roh))o.unklar=true;
      l.push({art:"",a:[],nr:null,note});note="";i=j}
    return l};
  o.l=lies(String(text),true,0);return o}
const speicher=new Map(),plan=t=>{if(!speicher.has(t)){if(speicher.size>20)speicher.clear();speicher.set(t,zerlege(t))}return speicher.get(t)};

/* ---------- Beschreiben ---------- */
const text=s=>s.art==="repeat"?[0,typeof s.mal==="number"?s.mal+"-mal wiederholen":"Wiederholen"]:s.art==="evaluate"&&(NSEQ.block(s.a[0])||s.note)?[0,NSEQ.block(s.a[0])||s.note]:!s.art?[0,"Eigener Code","Zählt in INDIGO nicht als Schritt."]:Object.hasOwn(BEFEHL,s.art)?BEFEHL[s.art](s.a):[0,s.art.replace(/_/g," "),s.a.map(x=>n(x)).join(", ")];
const alle=l=>l.flatMap(s=>[s,...(s.l?alle(s.l):[])]);
const lights=(l,m=1)=>l.reduce((o,s)=>{if(s.l){const x=lights(s.l,m*(typeof s.mal==="number"?Math.max(0,s.mal):1));return[o[0]+x[0],o[1]+x[1]]}
  if(s.art!=="capture_batch")return o;const[k,b]=typeof s.a[0]==="string"?[s.a[1],s.a[2]]:s.a;return k>0&&b>0&&b!==NSEQ.FLIPBILD?[o[0]+m*k,o[1]+m*k*b]:o},[0,0]);
/* Passt der Schritt zum Plan? Nur für die Sequenz, die im Plan steht. */
function mangel(s,q){
  const z={slew:[0,1],precise_goto:[1,2],wait_until_target_altitude_above:[1,2],break_if_target_altitude_below:[1,2]}[s.art],p=PL();
  if(z){const[ra,dec]=z.map(i=>s.a[i]);if(Math.abs(dec)===90)return"Noch kein Ziel eingetragen";
    if(p.weg===q.titel&&p.ra!==undefined&&typeof ra==="number"&&typeof dec==="number"&&abstand(ra,dec,p.ra,p.dec)>=.02)return"Nicht das Ziel aus dem Plan"}
  if(s.art==="set_object_name"&&p.weg===q.titel&&p.name&&s.a[0]!==datei(p.name))return"Im Plan steht „"+datei(p.name)+"“";
  if(s.art==="load_config"&&!s.a[0])return"Konfiguration fehlt";return""}
/* Gruppen auf der obersten Ebene. Was nach der letzten Aufnahme kommt und parkt oder den Kühler ausschaltet, ist das Session-Ende. */
function gruppen(l){
  const nimmt=s=>/^capture_/.test(s.art)||!!s.l&&s.l.some(nimmt),letzte=l.findLastIndex(nimmt),ende=letzte>=0&&alle(l.slice(letzte+1)).some(s=>/^(park|disable_cooler)$/.test(s.art)),g=[];
  l.forEach((s,i)=>{const name=ende&&i>letzte?"Session-Ende":s.l&&nimmt(s)?A:text(s)[0]||(g.length?g[g.length-1].n:V);if(!g.length||g[g.length-1].n!==name)g.push({n:name,l:[]});g[g.length-1].l.push(s)});return g}

/* ---------- Zustand aus INDIGO ---------- */
/* Der Plan mit den Eingaben, die noch nicht gespeichert sind. */
const PL=()=>{const e=entwurf();return e.ra===undefined?{...P(),weg:$("#plan").weg.value||P().weg}:e};
const alles=()=>[...sequenzen().map(q=>({...q,roh:NSEQ.laufend(q)||wert(SKR,q.id,"SCRIPT")||""})),...(FLIP.text()?[{id:"flip",titel:"Flip-Test",roh:FLIP.text()}]:[])]; // der Test ist in INDIGO nicht gespeichert
/* Die Sequenz, zu der INDIGO gerade Schritte meldet. Name und Zahl der Schritte müssen passen, sonst zeigte die Anzeige Falsches. */
function gemeldet(){
  const x=eig(SKR,"SEQUENCE_STATE"),name=wert(SKR,"SEQUENCE_NAME","NAME"),st=eig(SKR,"SEQUENCE_STEP_STATE");if(!x||!name)return null;
  const zahlen=st?Object.keys(st.items).length:0,q=zahlen?alles().find(q=>{const p=plan(q.roh);return p.name===name&&p.zahl===zahlen}):null;
  return{name,q,z:x.state,schritt:zahl(SKR,"SEQUENCE_STATE","STEP"),st:st?st.items:{},zahl:zahlen}}
function schleife(nr){for(let i=0;i<9;i++){const x=eig(SKR,"LOOP_"+i);if(x&&Number(x.items.STEP)===nr)return Number(x.items.COUNT)+1}return 0}
const ART={Ok:["ok","✓"],Busy:["laeuft","▶"],Alert:["nein","✕"]};
function stand(s,m){ // Klasse und Zeichen
  if(!m||s.nr===null)return["",""];if(s.l&&m.z==="Busy"&&schleife(s.nr))return ART.Busy;
  const z=m.st[s.nr];if(ART[z])return ART[z];return z==="Idle"&&(s.nr<m.schritt||m.z==="Ok")&&m.schritt>=0?["weg","–"]:["",""]}
/* Für den Schritt „Aufnahme“: was die laufende Sequenz gerade tut. */
function jetzt(){
  const m=gemeldet();if(!m||!(m.schritt>=0))return null;const p=m.q&&plan(m.q.roh),s=p&&alle(p.l).find(x=>x.nr===m.schritt);
  if(!s)return{t:`Sequenz, Schritt ${m.schritt+1}`+(m.zahl?" von "+m.zahl:""),u:""};
  const innen=alle(p.l).filter(x=>x.l&&typeof x.mal==="number"&&(x===s||alle(x.l).includes(s))).pop(),d=innen&&schleife(innen.nr);
  return{t:`Schritt ${m.schritt+1} von ${p.zahl}: ${text(s)[1]}`,u:d&&!lights([innen])[0]?`Durchgang ${d} von ${innen.mal}`:""}} // die Lights zählt schon die Zeile „Bild“

/* Welches Light gerade dran ist und wie viele es werden. nr ist 0 vor dem ersten und null nach dem letzten: Hört die Schleife früher auf, wären „alle“ gelogen. */
function bilder(){
  const m=gemeldet(),p=m&&m.z==="Busy"&&m.schritt>=0&&m.q&&plan(m.q.roh),von=p?lights(p.l)[0]:0;if(!von)return null;
  const nr=m.schritt,letztes=Math.max(...alle(p.l).filter(s=>s.l?lights(s.l)[0]:lights([s])[0]).flatMap(s=>s.l?[s.nr,...alle(s.l).map(x=>x.nr)]:[s.nr]));if(nr>letztes)return{nr:null,von};
  let vor=0,in_=false,hier=0;
  const zaehle=l=>{for(const s of l){if(s.nr!==null&&s.nr>nr)return;
    if(s.l){const ein=lights(s.l)[0];if(s.nr===nr||alle(s.l).some(x=>x.nr===nr)){if(ein)in_=true;vor+=Math.max(0,schleife(s.nr)-1)*ein;return zaehle(s.l)}vor+=lights([s])[0]}
    else if(s.nr===nr){hier=lights([s])[0]?Math.max(1,zahl(KAM,"AGENT_IMAGER_STATS","FRAME")||0):0;return}else vor+=lights([s])[0]}};
  zaehle(p.l);return{nr:Math.min(von,vor+(hier||(in_||vor?1:0))),von}}

/* ---------- Anzeigen ---------- */
let id="",gezeigt=-1,meldung="";
function schrittHtml(s,q,m){
  const[,t,u]=text(s),[k,z]=stand(s,m),x=mangel(s,q),d=s.l&&m&&m.z==="Busy"?schleife(s.nr):0,klein=[u,s.art==="evaluate"?"":s.note,d?`Durchgang ${d} von ${n(s.mal)}`:""].filter(Boolean);
  return`<li class="${k}${s.l?" schleife":""}"${s.nr!==null&&m&&s.nr===m.schritt?" data-jetzt":""}><span class="nr">${s.nr===null?"":s.nr+1}</span><span>${sicher(t)}${klein.map(y=>`<small>${sicher(y)}</small>`).join("")}${x?`<small class="warn">${sicher(x)}</small>`:""}</span><span class="z ${k}">${z}</span>${s.l?`<ol>${s.l.map(y=>schrittHtml(y,q,m)).join("")}</ol>`:""}</li>`}
function zeige(){
  if(!fenster.open)return;
  const l=alles(),g=gemeldet(),q=l.find(x=>x.id===id)||l[0],h=$("#seqhinweis");
  const ohne=NSEQ.ohneReset(q);$("#seqreset").disabled=!!ohne;$("#seqreset").title=ohne;
  setze(wahl,l.map(x=>`<option value="${x.id}">${sicher(x.titel)}</option>`).join(""));wahl.disabled=l.length<2;if(q)wahl.value=q.id;
  if(!q){setze($("#seqwerte"),"");setze(liste,`<p>${offen?"In INDIGO ist keine Sequenz gespeichert, deren Name mit „Waid“ beginnt.":"Keine Verbindung zu INDIGO."}</p>`);h.textContent="";h.className="";return}
  const p=plan(q.roh),m=g&&g.q&&g.q.id===q.id&&!p.unklar?g:null,[k,sek]=lights(p.l),fehlt=alle(p.l).filter(s=>mangel(s,q)).length;
  setze($("#seqwerte"),zeile(p.zahl,"Schritte")+zeile(k?k.toLocaleString("de-DE"):"–","Lights")+zeile(sek?dauer(sek):"–","Belichtung"));
  setze(liste,gruppen(p.l).map(x=>`<h3>${x.n}</h3><ol>${x.l.map(s=>schrittHtml(s,q,m)).join("")}</ol>`).join("")||"<p>Die Sequenz enthält keine Schritte.</p>");
  const j=m&&jetzt(),lauf=sequenz();h.className=lauf&&!m||!m&&fehlt||m&&m.z==="Alert"?"warn":"";
  h.textContent=m&&m.z==="Busy"?j?[j.t,j.u].filter(Boolean).join(", "):"Läuft":lauf?p.unklar&&g&&g.name===p.name?"Diese Sequenz läuft. Wegen eigenem Code lassen sich die Schritte nicht sicher zuordnen.":`Gerade läuft eine andere Sequenz oder eine ältere Fassung: ${g&&g.name?g.name.replace(/^#SEQUENCE\s+/,""):"ohne Namen"}.`
    :m&&m.z==="Alert"?`Zuletzt abgebrochen bei ${j?j.t:"einem Schritt"}. ${wert(SKR,"SEQUENCE_FAILURE","MESSAGE")||""}`:fehlt?fehlt===1?"Ein Schritt passt noch nicht.":fehlt+" Schritte passen noch nicht.":m&&m.schritt>=0?"Zuletzt vollständig durchgelaufen.":"Läuft gerade nicht.";if(meldung&&!lauf)h.textContent=meldung;
  const nr=m?m.schritt:-1;if(nr!==gezeigt){gezeigt=nr;const e=liste.querySelector("[data-jetzt]");if(e&&m.z!=="Ok")e.scrollIntoView({block:"center"})}}
wahl.onchange=()=>{id=wahl.value;meldung="";gezeigt=-1;fenster.querySelector("section").scrollTop=0;zeige()};
$("#seqzu").onclick=()=>fenster.close();
$("#seqreset").onclick=()=>{const q=alles().find(x=>x.id===wahl.value);if(q)NSEQ.setzeZurueck(q,t=>{meldung=t;zeige()})};
function oeffne(was){const g=gemeldet(),q=typeof was==="string"?{id:was}:sequenz()&&g&&g.q||plansequenz(PL());id=q?q.id:"";gezeigt=-1;meldung="";if(!fenster.open)fenster.showModal();fenster.querySelector("section").scrollTop=0;zeige()}
oeffne.liest=true; // auch während der Aufnahme erlaubt, öffnet nur die Anzeige
return{zeige,oeffne,jetzt,bilder,lights,kennt:a=>Object.hasOwn(BEFEHL,a)||a==="repeat",zerlege:plan,schritt:()=>{const m=gemeldet();return m?m.schritt:-1}}
})();
