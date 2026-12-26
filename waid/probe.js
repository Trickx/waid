// SPDX-License-Identifier: GPL-3.0-only
/* Probelauf von Session und Kalibrierbildern: spielt INDIGO im Browser nach. Nichts davon erreicht den Server. */
"use strict";
class Probe{
  constructor(){
    this.tempo=Number(Q.get("tempo"))||1;this.lauf={};
    const PL="Platesolver Agent",lst=()=>sternzeit(Date.now(),10);
    this.e={};const d=(g,n,art,i,s="Ok")=>{(this.e[g]=this.e[g]||{})[n]={art,s,i}};
    d(MON,"MOUNT_GEOGRAPHIC_COORDINATES","Number",{LATITUDE:50,LONGITUDE:10});d(MON,"MOUNT_LST_TIME","Number",{TIME:0});
    d(MON,"FILTER_MOUNT_LIST","Switch",{NONE:false,"Mount SynScan":true});d(MON,"MOUNT_INFO","Text",{MODEL:"EQ6-R Pro"});d(MON,"MOUNT_PARK","Switch",{PARKED:true,UNPARKED:false});
    d(MON,"MOUNT_TRACKING","Switch",{ON:false,OFF:true});d(MON,"MOUNT_TRACK_RATE","Switch",{SIDEREAL:true,LUNAR:false});d(MON,"AGENT_START_PROCESS","Switch",{PARK:false,UNPARK:false,HOME:false});d(MON,"MOUNT_HOME","Switch",{HOME:false});d(MON,"MOUNT_HOME_POSITION","Number",{HA:6,DEC:90});d(MON,"MOUNT_PARK_POSITION","Number",{HA:6,DEC:90});d(MON,"MOUNT_ABORT_MOTION","Switch",{ABORT_MOTION:false});d(MON,"AGENT_ABORT_PROCESS","Switch",{ABORT:false});
    d(KAM,"FILTER_CCD_LIST","Switch",{NONE:false,Hauptkamera:true});d(KAM,"FILTER_FOCUSER_LIST","Switch",{NONE:false,EAF:true});d(KAM,"FILTER_RELATED_AGENT_LIST","Switch",{[GUI]:true,[MON]:true,[PL]:true});
    d(KAM,"CCD_FRAME_TYPE","Switch",{LIGHT:false,BIAS:false,DARK:false,FLAT:true,DARKFLAT:false});d(KAM,"CCD_UPLOAD_MODE","Switch",{CLIENT:true,LOCAL:false,BOTH:false});d(KAM,"CCD_IMAGE_FORMAT","Switch",{FITS:true,JPEG:false});
    d(KAM,"CCD_FRAME","Number",{LEFT:0,TOP:0,WIDTH:6224,HEIGHT:4168,BITS_PER_PIXEL:16});d(KAM,"CCD_INFO","Number",{WIDTH:6224,HEIGHT:4168});d(KAM,"CCD_GAIN","Number",{GAIN:0});d(KAM,"CCD_OFFSET","Number",{OFFSET:20});
    d(KAM,"CCD_IMAGE","BLOB",{IMAGE:""});
    d(KAM,"CCD_COOLER","Switch",{ON:false,OFF:true});d(KAM,"CCD_COOLER_POWER","Number",{POWER:0});d(KAM,"CCD_TEMPERATURE","Number",{TEMPERATURE:8});d(KAM,"CCD_LENS","Number",{FOCAL_LENGTH:75});d(KAM,"CCD_LENS_FOV","Number",{PIXEL_SCALE_WIDTH:.000287});
    d(KAM,"CCD_LOCAL_MODE","Text",{DIR:"/bilder/",OBJECT:""});d(KAM,"AGENT_IMAGER_DISK_USAGE","Number",{TOTAL:60000,USED:1000,FREE:59000});d(KAM,"AGENT_IMAGER_BATCH","Number",{COUNT:1,EXPOSURE:1,DELAY:0,FRAMES_TO_SKIP_BEFORE_DITHER:0});
    d(KAM,"AGENT_PROCESS_FEATURES","Switch",{ENABLE_DITHERING:false,PAUSE_AFTER_TRANSIT:false,MACRO_MODE:false});d(KAM,"AGENT_IMAGER_STATS","Number",{PHASE:0,FRAME:0,FRAMES:0,EXPOSURE:0,HFD:0,FOCUS_POSITION:0});d(KAM,"AGENT_IMAGER_SELECTION","Number",{RADIUS:12,COUNT:3,X:520,Y:210,X_2:240,Y_2:400,X_3:700,Y_3:430});d(KAM,"AGENT_IMAGER_FOCUS_ESTIMATOR","Switch",{U_CURVE:true,HFD_PEAK:false,RMS_CONTRAST:false});
    d(KAM,"FOCUSER_POSITION","Number",{POSITION:1435});d(KAM,"FOCUSER_STEPS","Number",{STEPS:50});d(KAM,"FOCUSER_DIRECTION","Switch",{MOVE_INWARD:false,MOVE_OUTWARD:true});d(KAM,"AGENT_IMAGER_FOCUS","Number",{U_CURVE_STEP:20,BACKLASH:0,BACKLASH_OVERSHOOT_FACTOR:1});d(KAM,"FOCUSER_ABORT_MOTION","Switch",{ABORT_MOTION:false});d(KAM,"FOCUSER_TEMPERATURE","Number",{TEMPERATURE:6});d(KAM,"AGENT_START_PROCESS","Switch",{PREVIEW_1:false,EXPOSURE:false,FOCUSING:false});d(KAM,"AGENT_ABORT_PROCESS","Switch",{ABORT:false});
    d(GUI,"FILTER_CCD_LIST","Switch",{NONE:false,Leitkamera:true});d(GUI,"FILTER_GUIDER_LIST","Switch",{NONE:false,"Montierung (guider)":true});d(GUI,"FILTER_RELATED_AGENT_LIST","Switch",{[KAM]:true,[MON]:true});d(GUI,"CCD_LENS","Number",{FOCAL_LENGTH:12});
    d(GUI,"AGENT_GUIDER_SETTINGS","Number",{SPEED_RA:0,ANGLE:0,SIDE_OF_PIER:0});d(GUI,"AGENT_GUIDER_MOUNT_COORDINATES","Number",{SIDE_OF_PIER:1});d(GUI,"AGENT_GUIDER_STATS","Number",{PHASE:9,FRAME:0,SNR:0,RMSE_RA_S:0,RMSE_DEC_S:0,RMSE_RA:0,RMSE_DEC:0,DRIFT_RA_S:0,DRIFT_DEC_S:0,DITHERING:0});d(GUI,"CCD_LENS_FOV","Number",{PIXEL_SCALE_WIDTH:.00179});
    const F=(Q.get("filter")??"UV-IR-Cut,D1,D2").split(",").filter(Boolean);this.filter=F;d(KAM,"FILTER_WHEEL_LIST","Switch",F.length?{NONE:Q.get("rad")==="aus",Filterrad:Q.get("rad")!=="aus"}:{NONE:true});d(KAM,"AGENT_WHEEL_FILTER","Switch",Object.fromEntries(F.map((n,i)=>[i+1,!i])));
    d(KAM,"CCD_X_CCD_HEATER","Number",{POWER:2});d(KAM,"CCD_X_CCD_FAN","Number",{FAN_SPEED:1});d(KAM,"CCD_JPEG_SETTINGS","Number",{QUALITY:90,TARGET_BACKGROUND:.25,CLIPPING_POINT:-2.8,REFERENCE_CHANNEL:0});d(KAM,"CCD_PREVIEW","Switch",{DISABLED:true,ENABLED:false,ENABLED_WITH_HISTOGRAM:false});d(MON,"MOUNT_MOTION_DEC","Switch",{NORTH:false,SOUTH:false});d(MON,"MOUNT_MOTION_RA","Switch",{WEST:false,EAST:false});d(MON,"MOUNT_SLEW_RATE","Switch",{GUIDE:true,CENTERING:false,FIND:false,MAX:false});d(MON,"MOUNT_SIDE_OF_PIER","Switch",{EAST:false,WEST:true});d(MON,"AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY","Number",{HA:18,DEC_JNOW:90});
    d(GUI,"AGENT_START_PROCESS","Switch",{CALIBRATION_AND_GUIDING:false,GUIDING:false});d(GUI,"AGENT_ABORT_PROCESS","Switch",{ABORT:false});
    d(PL,"AGENT_START_PROCESS","Switch",{SOLVE:false,PRECISE_GOTO:false,CALCULATE_PA_ERROR:false,RECALCULATE_PA_ERROR:false});
    this.az=.62;this.alt=-.41;d(PL,"AGENT_PLATESOLVER_PA_STATE","Number",{STATE:0,AZ_POLAR_ERROR:0,ALT_POLAR_ERROR:0,POLAR_ERROR:0,AZ_CORRECTION_CW:0,ALT_CORRECTION_UP:0,ACCURACY_WARNING:0});d(PL,"AGENT_PLATESOLVER_EXPOSURE","Number",{EXPOSURE:2});d(PL,"AGENT_PLATESOLVER_PA_SETTINGS","Number",{HA_MOVE:20});
    d(MON,"MOUNT_HORIZONTAL_COORDINATES","Number",{ALT:42,AZ:190});d(MON,"MOUNT_EQUATORIAL_COORDINATES","Number",{RA:3,DEC:5});d(PL,"AGENT_ABORT_PROCESS","Switch",{ABORT:false});d(PL,"AGENT_PLATESOLVER_HINTS","Number",{EPOCH:2000});d(PL,"AGENT_PLATESOLVER_USE_INDEX","Switch",{INDEX:true});d(PL,"AGENT_PLATESOLVER_GOTO_SETTINGS","Number",{RA:0,DEC:0});
    d(PL,"AGENT_PLATESOLVER_WCS","Number",{RA:0,DEC:0,ANGLE:0,WIDTH:0},"Alert");d(PL,"FILTER_RELATED_AGENT_LIST","Switch",{[KAM]:true,[MON]:true});
    d(SKR,"AGENT_SCRIPTING_SCRIPT_9","Text",{NAME:"Kamera je Konfiguration",SCRIPT:'// kuehlung: Zieltemperatur\nvar kamera_werte = {\n\t"Ohne Kühlung": { kuehlung: "aus", heizung: 0 },\n\t"Aufnahmen":   { kuehlung: -10,   dauer: 10, heizung: 2 }\n};'});d(KON,"AGENT_CONFIG_LOAD","Switch",{Aufnahmen:false,Ohne_Kühlung:false});d(KON,"AGENT_CONFIG_LAST_CONFIG","Text",{NAME:"Aufnahmen"});d(SKR,"SEQUENCE_STATE","Number",{EXPOSURE:0,EXPOSURE_TOTAL:0});
    S={plan:{name:"Probeziel",ra:(lst()+22)%24,dec:35,pa:35,anzahl:4,zeit:20,dither:1,temp:-10,gain:100,offset:20,konfig:"Aufnahmen",weg:"serie"}};
    if(Q.has("pa"))S.pa={zeit:Date.now(),fehler:Number(Q.get("pa"))};
    this.dreh=62;this.pl=PL;setTimeout(()=>this.onopen(),50);
    setInterval(()=>{this.neu(MON,"MOUNT_LST_TIME",{TIME:lst()});if(this.ziel)this.neu(MON,"AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY",{HA:((lst()-this.ziel.RA)%24+24)%24,DEC_JNOW:this.ziel.DEC});const c=this.e[KAM].CCD_COOLER.i;if(c.ON&&!(this.r&&this.r.laeuft))this.neu(KAM,"CCD_TEMPERATURE",{TEMPERATURE:Math.max(this.soll??-10,this.e[KAM].CCD_TEMPERATURE.i.TEMPERATURE-3*this.tempo)})},1000)}
  raus(k,g,n){const p=this.e[g][n];this.onmessage({data:JSON.stringify({[k+p.art+"Vector"]:{device:g,name:n,state:p.s,items:Object.entries(p.i).map(([name,value])=>({name,value,...(k==="def"&&n==="AGENT_WHEEL_FILTER"?{label:this.filter[name-1]}:{}),...(n==="CCD_TEMPERATURE"&&this.soll!==undefined?{target:this.soll}:{})}))}})})}
  async konfig(name){ // lädt wie INDIGO, danach kühlt ein Skript langsam
    this.neu(KON,"AGENT_CONFIG_LOAD",{},"Busy");this.neu(KON,"AGENT_CONFIG_LAST_CONFIG",{NAME:""},"Busy");await this.warte(1500);
    this.neu(KON,"AGENT_CONFIG_LOAD",{},"Ok");this.neu(KON,"AGENT_CONFIG_LAST_CONFIG",{NAME:name},"Ok");
    const kalt=name==="Aufnahmen";this.neu(KAM,"CCD_GAIN",{GAIN:kalt?100:200});this.soll=20;this.neu(KAM,"CCD_COOLER",{ON:kalt,OFF:!kalt});
    this.onmessage({data:JSON.stringify({message:`Kamera nach '${name}': Kuehlung ${kalt?"-10 in 10 Minuten":"aus"}, Fensterheizung 0`})});
    for(let t=8;kalt&&t>=-10;t-=2){this.soll=t;this.raus("set",KAM,"CCD_TEMPERATURE");await this.warte(1000)}}
  neu(g,n,i,s){const p=this.e[g][n];Object.assign(p.i,i);if(s)p.s=s;this.raus("set",g,n)}
  helligkeit(t){const licht=Number(Q.get("licht"))||.05,h=Math.min(1,.004+licht*t);return{hell:h,dunkel:.004+(h-.004)*(Number(Q.get("farbe"))||.55),voll:65535}}
  bild(roh){ // erfundener Sternhimmel mit passendem Histogramm
    const c=document.createElement("canvas"),x=c.getContext("2d"),R=Math.random;c.width=900;c.height=600;x.fillStyle="#26262b";x.fillRect(0,0,900,600);
    const g=x.createRadialGradient(450,300,10,450,300,260);g.addColorStop(0,"#9a8f86");g.addColorStop(1,"#26262b00");x.fillStyle=g;x.fillRect(0,0,900,600);
    x.fillStyle="#fff";for(let i=0;i<350;i++){x.beginPath();x.arc(R()*900,R()*600,.6+2.4*R()**6,0,7);x.fill()}
    if(roh){x.globalCompositeOperation="multiply";x.fillStyle="#333";x.fillRect(0,0,900,600);x.globalCompositeOperation="source-over"}const b=c.toDataURL("image/jpeg",.8);c.width=256;c.height=128;x.fillStyle="#000";x.fillRect(0,0,256,128);if(roh)return[b,c.toDataURL("image/jpeg",.8)];
    ["#f00","#0f0","#00f"].forEach((f,k)=>{x.fillStyle=f;x.globalCompositeOperation="lighter";for(let i=0;i<256;i++){const h=118*Math.exp(-(((i-60-4*k)/14)**2));x.fillRect(i,128-h,1,h)}});return[b,c.toDataURL("image/jpeg",.8)]}
  sternfeld(hfd){ // unscharfe Sterne werden zu blassen Ringen, wie bei einem Teleskop mit Fangspiegel
    const c=document.createElement("canvas"),x=c.getContext("2d");c.width=900;c.height=600;x.fillStyle="#26262b";x.fillRect(0,0,900,600);x.globalCompositeOperation="lighter";
    const i=this.e[KAM].AGENT_IMAGER_SELECTION.i,r=hfd*1.15,loch=Math.max(0,Math.min(.45,(hfd-4)/12));let z=7;const R=()=>(z=z*16807%2147483647)/2147483647;
    const st=(X,Y,s)=>{const g=x.createRadialGradient(X,Y,0,X,Y,r),h=Math.min(1,s*9/hfd/hfd*2);g.addColorStop(0,`rgba(255,250,240,${h*(1-loch*1.6)})`);g.addColorStop(.25+loch,`rgba(255,250,240,${h*.8})`);g.addColorStop(1,"rgba(255,250,240,0)");x.fillStyle=g;x.fillRect(X-r,Y-r,2*r,2*r)};
    for(let n=0;n<150;n++)st(R()*900,R()*600,.08+.4*R()**3);for(const s of["","_2","_3"])st(i["X"+s],i["Y"+s],2);return c.toDataURL("image/jpeg",.9)}
  fahre(r,an){const x=r==="N"||r==="S"?["MOUNT_MOTION_DEC",r==="N"?"NORTH":"SOUTH"]:["MOUNT_MOTION_RA",r==="W"?"WEST":"EAST"],l=this.e[MON].AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY.i;this.neu(MON,x[0],Object.fromEntries(Object.keys(this.e[MON][x[0]].i).map(i=>[i,an&&i===x[1]])));
    if(an)this.neu(MON,"AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY",{HA:(l.HA+(r==="W"?.1:r==="O"?-.1:0)+24)%24,DEC_JNOW:Math.max(-20,Math.min(89,l.DEC_JNOW+(r==="N"?1.5:r==="S"?-1.5:0)))})}
  async fokus(n){const v=this.e[KAM].FOCUSER_DIRECTION.i.MOVE_INWARD?-1:1;this.fokusRest=n;this.neu(KAM,"FOCUSER_STEPS",{STEPS:n},"Busy");
    while(this.fokusRest>0){await this.warte(400);const s=Math.min(20,this.fokusRest);if(!s)break;this.fokusRest-=s;const l=this.luft||0,max=Math.max(0,Number(Q.get("spiel")??14)-(this.e[KAM].FOCUSER_BACKLASH?this.e[KAM].FOCUSER_BACKLASH.i.BACKLASH:0));this.luft=v>0?Math.max(0,l-s):Math.min(max,l+s);this.neu(KAM,"FOCUSER_POSITION",{POSITION:this.e[KAM].FOCUSER_POSITION.i.POSITION+v*s},"Busy")}
    this.neu(KAM,"FOCUSER_POSITION",{},"Ok");this.neu(KAM,"FOCUSER_STEPS",{},"Ok")}
  polar(f){this.az*=1-f;this.alt*=1-f*.9} // als hätte jemand an den Schrauben gedreht
  async polarMessung(g,neu,weg){const PS="AGENT_PLATESOLVER_PA_STATE";
    for(const st of neu?[2,3,4]:[5]){this.neu(g,PS,{STATE:st},"Busy");await this.warte(2000);if(weg())return false}
    if(!neu&&Q.get("stoerung")==="polar"&&!this.einmal){this.einmal=true;this.neu(g,PS,{STATE:6},"Alert");return"Alert"} // ein Bild ohne Lösung
    this.neu(g,PS,{STATE:6,AZ_POLAR_ERROR:this.az,ALT_POLAR_ERROR:this.alt,POLAR_ERROR:Math.hypot(this.az,this.alt),AZ_CORRECTION_CW:+(this.az>0),ALT_CORRECTION_UP:+(this.alt>0)},"Ok");return"Ok"}
  warte(ms){return new Promise(r=>setTimeout(r,ms/this.tempo))}
  kuehlung(d){ // spielt kuehlung.py nach, zehnmal so schnell
    const fest={takt:20,stabil:120,nachlauf:300},K=this.e[KAM],T=()=>K.CCD_TEMPERATURE.i.TEMPERATURE;let r=this.r;
    if(d&&d.art==="halt"&&r)Object.assign(r,{laeuft:false,phase:"angehalten",text:"Angehalten. Die Kamera hält "+gradC(Math.round(T()))+".",vorschau:[],ende:Date.now()});
    else if(d){const p=kuehlPlan(d.art);r=this.r={...p,...fest,laeuft:true,phase:d.art,plan:p.vorschau,verlauf:[]};this.neu(KAM,"CCD_COOLER",{ON:true,OFF:false});
      const uhr=setInterval(()=>{if(!r.laeuft||this.r!==r)return clearInterval(uhr);r.t+=2.5*this.tempo;const l=r.plan.filter(p=>p[0]<=r.t).at(-1),letzt=r.plan.at(-1)[0],warm=r.art==="waermen",aus=warm&&r.t>=letzt;
        r.soll=this.soll=l[1];if(aus&&K.CCD_COOLER.i.ON)this.neu(KAM,"CCD_COOLER",{ON:false,OFF:true});
        this.neu(KAM,"CCD_TEMPERATURE",{TEMPERATURE:T()+(r.soll-T())*Math.min(1,.12*this.tempo)+(Math.random()-.5)*.1});this.neu(KAM,"CCD_COOLER_POWER",{POWER:aus?0:Math.max(0,Math.min(100,(9-T())*3.2+(T()-r.soll)*6))});
        r.phase=aus?"nachlauf":warm?"waermen":r.soll===r.ziel?"stabil":"kuehlen";r.vorschau=aus?[]:[[r.t,r.soll],...r.plan.filter(p=>p[0]>r.t)];
        r.verlauf.push([r.t,aus?null:r.soll,T(),K.CCD_COOLER_POWER.i.POWER]);if(r.t>=r.dauer)Object.assign(r,{laeuft:false,phase:"fertig",text:warm?"Die Kamera kann vom Strom.":"Der Sensor steht stabil bei "+gradC(r.ziel)+".",vorschau:[],ende:Date.now()})},250)}
    return r?{...r,her:r.laeuft?0:(Date.now()-r.ende)/1e3}:{...fest,laeuft:false}}
  maske(){ // Linien wie durch die Maske, Fokus bei 1452
    if(Q.get("stoerung")==="maske")throw Error("Kein Muster der Bahtinov-Maske gefunden. Sitzt die Maske, und steht ein heller Stern im Bild? Bei schwachen Linien länger belichten.");
    const n=257,h=128,v=(zahl(KAM,"FOCUSER_POSITION","POSITION")+(this.luft||0)-1452)*.045+(Math.random()-.5)*.1,w=103+(Math.random()-.5)*.3,l=[0,12.5,-12.5].map((d,i)=>{const t=(w+d)*rad;return i?[h,h,t]:[h-v/2*Math.sin(t),h+v/2*Math.cos(t),t]});let bild="";
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){const r=Math.hypot(x-h,y-h),s=l.reduce((a,[px,py,t])=>a+Math.exp(-(((y-py)*Math.cos(t)-(x-px)*Math.sin(t))**2)/3),0);bild+=String.fromCharCode(Math.min(255,20+Math.random()*14+300*Math.exp(-r*r/30)+130*s*Math.exp(-r/55)))}
    return{versatz:v,winkel:w,seite:12.5,n,linien:l,schnitt:[h,h],bild:btoa(bild)}}
  bildkontrolle(){ // &kontrolle=leer: noch kein Light
    if(Q.get("kontrolle")==="leer")return{rechnet:false,bilder:[]};
    const n=48,jetzt=Date.now();return{rechnet:false,bilder:this.bk=this.bk||Array.from({length:n},(_,i)=>{const r=Math.sin(i*2.3)*.5+Math.sin(i*5.1)*.5,w=i>29&&i<35;
      return{t:jetzt-(n-i)*125e3,groesse:i===32?null:5.6+i*.012+r*.25+(w?1.6:0),sterne:Math.round((2750+r*140)*(w?.12:1)),himmel:Math.round(295+i*i*.03+r*3+(w?70:0)),zeit:120,filter:"SLOT_1",gain:100,masstab:.52}})}}
  mitteilungen(d){const p=this.mi=this.mi||{an:false,nutzer:false,token:false,letzte:null,wartet:0,ereignisse:[["stern","Leitstern verloren","Das Guiding misst nicht mehr, oft Wolken oder Tau","dringend"],["guiding","Guiding schlecht oder aus","Während der Aufnahme, Fehler über 2″ im Mittel von 2 min","wichtig"],["stockt","Aufnahme steht oder bricht ab","Nicht, wenn du selbst abbrichst","dringend"],["speicher","Speicherziel ausgefallen oder voll","SD-Karte oder USB-Stick fehlt, oder unter 2 GB frei","dringend"],["meridian","Meridian in 15 Minuten","Nur während der Aufnahme","still"],["fertig","Aufnahmen fertig","Serie oder Sequenz ist durch","normal"]].map(([id,name,hilfe,typ])=>({id,name,hilfe,typ}))};
    if(d&&d.test)p.letzte={zeit:Date.now(),text:"Testnachricht",gut:true};
    else if(d){const n=p.nutzer||!!d.nutzer,t=p.token||!!d.token;if(d.an&&!(n&&t))throw Error("Zum Einschalten fehlen noch Benutzerschlüssel und App-Token.");Object.assign(p,{an:d.an,nutzer:n,token:t});for(const e of p.ereignisse)e.typ=d.arten[e.id]||e.typ}
    return structuredClone(p)}
  speicher(was){ // &stoerung=karte: die SD-Karte fällt nach 20 s aus
    const G=1e9,p=this.sp=this.sp||{da:true,wahl:"sd",aktiv:"sd",protokolle:true,verloren:null,fehler:null,seit:Date.now(),ziele:{sd:{da:true,name:"EOS_DIGITAL",groesse:63.8*G,frei:60.4*G},usb:Q.get("stick")==="aus"?{da:false}:{da:true,name:"SanDisk Ultra",groesse:128*G,frei:119*G,problem:Q.get("stick")==="ntfs"?"Format ntfs geht nicht. Bitte mit exFAT formatieren.":null},intern:{da:true,groesse:118*G,frei:66*G}}};
    if(Q.get("stoerung")==="karte"&&p.aktiv==="sd"&&Date.now()-p.seit>2e4){p.aktiv="intern";p.ziele.sd={da:false};p.verloren={medium:"sd",zeit:Date.now()}}
    if(was==="auswerfen"&&Q.get("stoerung")==="offen")throw Error("SD-Karte ist noch in Gebrauch: Ein anderer Rechner hat den Bilderordner über das Netzwerk geöffnet. Dort das Fenster schließen oder die Freigabe auswerfen, dann noch einmal versuchen.");
    if(was==="auswerfen"){p.ziele[p.aktiv].ausgeworfen=true;p.aktiv="intern"}
    else if(p.ziele[was]){p.wahl=p.aktiv=was;p.ziele[was].ausgeworfen=false;p.verloren=null}
    else if(was&&was.startsWith("protokolle"))p.protokolle=was==="protokolle-an";
    return structuredClone(p)}
  send(t){const m=JSON.parse(t),k=Object.keys(m)[0],p=m[k];
    if(k==="getProperties"){for(const g in this.e)for(const n in this.e[g])this.raus("def",g,n);return}
    const w=Object.fromEntries(p.items.map(i=>[i.name,i.value])),x=this.e[p.device][p.name];
    if(p.name==="AGENT_START_PROCESS")return this.prozess(p.device,Object.keys(w)[0]);
    if(p.name==="AGENT_ABORT_PROCESS"){this.lauf[p.device]=0;if(p.device===MON)for(const n of["MOUNT_PARK","MOUNT_HOME"])if(this.e[MON][n].s==="Busy")this.neu(MON,n,{},"Alert");if(p.device===this.pl)this.neu(p.device,"AGENT_PLATESOLVER_PA_STATE",{STATE:0},"Alert");this.neu(p.device,"AGENT_START_PROCESS",Object.fromEntries(Object.keys(this.e[p.device].AGENT_START_PROCESS.i).map(i=>[i,false])),p.device===GUI?"Ok":"Alert");if(p.device===GUI)this.neu(GUI,"AGENT_GUIDER_STATS",{PHASE:9});return this.raus("set",p.device,p.name)}
    if(p.name==="FOCUSER_ABORT_MOTION"){this.fokusRest=0;return this.raus("set",p.device,p.name)}
    if(p.name==="FOCUSER_STEPS")return this.fokus(w.STEPS);
    if(p.name==="CCD_TEMPERATURE"){this.soll=w.TEMPERATURE;return this.raus("set",p.device,p.name)}
    if(p.name==="AGENT_CONFIG_LOAD")return this.konfig(Object.keys(w)[0]);
    if(p.name==="CCD_PREVIEW"){for(const n of["CCD_PREVIEW_IMAGE","CCD_PREVIEW_HISTOGRAM"]){if(w.DISABLED){delete this.e[KAM][n];this.onmessage({data:JSON.stringify({deleteProperty:{device:KAM,name:n}})})}else if(!this.e[KAM][n]){this.e[KAM][n]={art:"BLOB",s:"Ok",i:{IMAGE:""}};this.raus("def",KAM,n)}}}
    if(x.art==="Switch"&&!["AGENT_PROCESS_FEATURES","FILTER_RELATED_AGENT_LIST"].includes(p.name))for(const i in x.i)x.i[i]=false;
    this.neu(p.device,p.name,w)}
  async prozess(g,was){
    const nr=this.lauf[g]=Math.random(),weg=()=>this.lauf[g]!==nr,ende=()=>this.neu(g,"AGENT_START_PROCESS",{[was]:false},"Ok");
    this.neu(g,"AGENT_START_PROCESS",{[was]:true},"Busy");
    if(g===MON){const pk=was==="PARK",hm=was==="HOME";if(pk||hm)this.neu(MON,pk?"MOUNT_PARK":"MOUNT_HOME",{},"Busy");await this.warte(pk||hm?4000:1000);if(weg())return;if(hm)this.neu(MON,"MOUNT_HOME",{HOME:false},"Ok");else this.neu(MON,"MOUNT_PARK",{PARKED:pk,UNPARKED:!pk},"Ok");if(pk||hm){this.ziel=null;const z=this.e[MON][pk?"MOUNT_PARK_POSITION":"MOUNT_HOME_POSITION"].i;this.neu(MON,"AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY",{HA:(z.HA+24)%24,DEC_JNOW:z.DEC});this.neu(MON,"MOUNT_SIDE_OF_PIER",{EAST:z.HA>0,WEST:z.HA<=0});this.neu(MON,"MOUNT_TRACKING",{ON:false,OFF:true})}return ende()}
    if(was==="FOCUSING"){const kaputt=Q.get("stoerung")==="fokus";this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:2,FRAME:0});
      const miss=async(pos,f)=>{await this.warte(500);if(weg())return;this.neu(KAM,"FOCUSER_POSITION",{POSITION:pos});await this.warte(700);if(weg())return;const h=Math.hypot(2.05,(pos-1452)/13)*(1+.03*Math.sin(f*5));if(this.e[KAM].CCD_PREVIEW_IMAGE)this.neu(KAM,"CCD_PREVIEW_IMAGE",{IMAGE:this.sternfeld(h)});this.neu(KAM,"AGENT_IMAGER_SELECTION",{X:520+Math.sin(f),Y:210+Math.cos(f)});this.neu(KAM,"AGENT_IMAGER_STATS",{HFD:h,FRAME:f,FOCUS_POSITION:pos})};
      let f=0;for(let i=0;i<10;i++){await miss(1350+20*i,++f);if(weg())return}
      if(kaputt){this.onmessage({data:JSON.stringify({message:"U-Curve failed to find best focus position in the acceptable range"})});return this.neu(g,"AGENT_START_PROCESS",{[was]:false},"Alert")}
      this.onmessage({data:JSON.stringify({message:"U-Curve found best focus at position 1452.310"})});await miss(1452,++f);if(weg())return;this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:0});return ende()}
    if(was==="PREVIEW_1"){await this.warte(1500);if(weg())return;this.neu(KAM,"CCD_IMAGE",{IMAGE:"/blob/0x1.raw"});return ende()}
    if(g===this.pl&&was.endsWith("PA_ERROR")){const s=await this.polarMessung(g,was[0]==="C",weg);if(s)this.neu(g,"AGENT_START_PROCESS",{[was]:false},s);return}
    if(g===this.pl){this.neu(g,"AGENT_PLATESOLVER_WCS",{},"Busy");await this.warte(3000);if(weg())return;const z=this.e[g].AGENT_PLATESOLVER_GOTO_SETTINGS.i;if(was==="SOLVE")this.dreh=35+(this.dreh-35)*.3;if(this.e[KAM].CCD_PREVIEW_IMAGE)this.neu(KAM,"CCD_PREVIEW_IMAGE",{IMAGE:this.bild()[0]});
      this.neu(MON,"MOUNT_PARK",{PARKED:false,UNPARKED:true});this.neu(MON,"MOUNT_TRACKING",{ON:true,OFF:false});this.ziel=z;const w=((sternzeit(Date.now(),10)-z.RA)%24+24)%24>12||Q.get("stoerung")==="flip";this.neu(MON,"MOUNT_SIDE_OF_PIER",{EAST:!w,WEST:w});this.neu(g,"AGENT_PLATESOLVER_WCS",{RA:z.RA,DEC:z.DEC+.01,ANGLE:this.dreh,WIDTH:1.8,HEIGHT:1.2,PARITY:-1},"Ok");return ende()}
    if(g===GUI){let f=0;if(was!=="GUIDING"){for(const ph of[1,2,4,5,6,7]){this.neu(GUI,"AGENT_GUIDER_STATS",{PHASE:ph,FRAME:f+=3});await this.warte(900);if(weg())return}this.neu(GUI,"AGENT_GUIDER_SETTINGS",{SPEED_RA:7.4,ANGLE:87,SIDE_OF_PIER:1});this.neu(GUI,"AGENT_START_PROCESS",{CALIBRATION_AND_GUIDING:false,GUIDING:true})}
      const st=Q.get("stoerung"),z=()=>Math.random()+Math.random()-1; // &stoerung=stern, fehler, signal, flip, ram oder satt
      for(f=1;!weg();f++){await this.warte(1000);if(weg())return;const spaet=f>20;
        if(spaet&&st==="stern"){if(f===21)this.onmessage({data:JSON.stringify({message:"Pausing and waiting for stars to reappear"})});continue}
        const d=f%60>54,g=spaet&&st==="fehler"?6:1;this.neu(GUI,"AGENT_GUIDER_STATS",{PHASE:0,FRAME:f,SNR:(spaet&&st==="signal"?8:24)+z(),DITHERING:d?1:0,DRIFT_RA_S:z()*1.1*g+(d?5:0),DRIFT_DEC_S:z()*.9*g,RMSE_RA_S:.52+Math.random()*.1,RMSE_DEC_S:.41+Math.random()*.1})}return}
    const b=this.e[KAM].AGENT_IMAGER_BATCH.i;
    for(let f=1;f<=b.COUNT;f++){this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:3,FRAME:f,FRAMES:b.COUNT,EXPOSURE:b.EXPOSURE});for(let r=b.EXPOSURE;r>0;r--){this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:3,FRAME:f,FRAMES:b.COUNT,EXPOSURE:r});await this.warte(1000);if(weg())return}this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:4,EXPOSURE:0});if(this.e[KAM].CCD_PREVIEW_IMAGE){const[b,h]=this.bild(this.e[KAM].CCD_JPEG_SETTINGS.i.CLIPPING_POINT===0);this.neu(KAM,"CCD_PREVIEW_IMAGE",{IMAGE:b});this.neu(KAM,"CCD_PREVIEW_HISTOGRAM",{IMAGE:h})}if(f<b.COUNT)await this.warte(1500);if(weg())return}
    this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:0});ende()}
}
