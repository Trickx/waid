// SPDX-License-Identifier: GPL-3.0-only
/* Probelauf von Session und Kalibrierbildern: spielt INDIGO im Browser nach. Nichts davon erreicht den Server. */
"use strict";
class Probe{
  constructor(){
    this.tempo=Number(Q.get("tempo"))||1;this.lauf={};
    const PL="Platesolver Agent",lst=()=>sternzeit(Date.now(),10);
    this.e={};const d=(g,n,art,i,s="Ok")=>{(this.e[g]=this.e[g]||{})[n]={art,s,i}};
    d(MON,"MOUNT_GEOGRAPHIC_COORDINATES","Number",{LATITUDE:50,LONGITUDE:10});d(MON,"MOUNT_LST_TIME","Number",{TIME:0});
    d(MON,"FILTER_MOUNT_LIST","Switch",{NONE:false,Montierung:true});d(MON,"MOUNT_INFO","Text",{MODEL:"EQ6-R Pro"});d(MON,"MOUNT_PARK","Switch",{PARKED:true,UNPARKED:false});
    d(MON,"MOUNT_TRACKING","Switch",{ON:false,OFF:true});d(MON,"MOUNT_TRACK_RATE","Switch",{SIDEREAL:true,LUNAR:false});d(MON,"AGENT_START_PROCESS","Switch",{PARK:false,UNPARK:false});
    d(KAM,"FILTER_CCD_LIST","Switch",{NONE:false,Hauptkamera:true});d(KAM,"FILTER_FOCUSER_LIST","Switch",{NONE:false,EAF:true});d(KAM,"FILTER_RELATED_AGENT_LIST","Switch",{[GUI]:true,[MON]:true,[PL]:true});
    d(KAM,"CCD_FRAME_TYPE","Switch",{LIGHT:false,BIAS:false,DARK:false,FLAT:true,DARKFLAT:false});d(KAM,"CCD_UPLOAD_MODE","Switch",{CLIENT:true,LOCAL:false,BOTH:false});d(KAM,"CCD_IMAGE_FORMAT","Switch",{FITS:true,JPEG:false});
    d(KAM,"CCD_FRAME","Number",{LEFT:0,TOP:0,WIDTH:6224,HEIGHT:4168,BITS_PER_PIXEL:16});d(KAM,"CCD_INFO","Number",{WIDTH:6224,HEIGHT:4168});d(KAM,"CCD_GAIN","Number",{GAIN:0});d(KAM,"CCD_OFFSET","Number",{OFFSET:20});
    d(KAM,"CCD_IMAGE","BLOB",{IMAGE:""});
    d(KAM,"CCD_COOLER","Switch",{ON:false,OFF:true});d(KAM,"CCD_COOLER_POWER","Number",{POWER:0});d(KAM,"CCD_TEMPERATURE","Number",{TEMPERATURE:8});d(KAM,"CCD_LENS","Number",{FOCAL_LENGTH:75});d(KAM,"CCD_LENS_FOV","Number",{PIXEL_SCALE_WIDTH:.000287});
    d(KAM,"CCD_LOCAL_MODE","Text",{DIR:"/bilder/",OBJECT:""});d(KAM,"AGENT_IMAGER_DISK_USAGE","Number",{TOTAL:60000,USED:1000,FREE:59000});d(KAM,"AGENT_IMAGER_BATCH","Number",{COUNT:1,EXPOSURE:1,DELAY:0,FRAMES_TO_SKIP_BEFORE_DITHER:0});
    d(KAM,"AGENT_PROCESS_FEATURES","Switch",{ENABLE_DITHERING:false,PAUSE_AFTER_TRANSIT:false,MACRO_MODE:false});d(KAM,"AGENT_IMAGER_STATS","Number",{PHASE:0,FRAME:0,FRAMES:0,EXPOSURE:0,HFD:0});
    d(KAM,"FOCUSER_POSITION","Number",{POSITION:1435});d(KAM,"FOCUSER_TEMPERATURE","Number",{TEMPERATURE:6});d(KAM,"AGENT_START_PROCESS","Switch",{PREVIEW_1:false,EXPOSURE:false,FOCUSING:false});d(KAM,"AGENT_ABORT_PROCESS","Switch",{ABORT:false});
    d(GUI,"FILTER_CCD_LIST","Switch",{NONE:false,Leitkamera:true});d(GUI,"FILTER_GUIDER_LIST","Switch",{NONE:false,"Montierung (guider)":true});d(GUI,"FILTER_RELATED_AGENT_LIST","Switch",{[KAM]:true,[MON]:true});d(GUI,"CCD_LENS","Number",{FOCAL_LENGTH:12});
    d(GUI,"AGENT_GUIDER_SETTINGS","Number",{SPEED_RA:0,ANGLE:0,SIDE_OF_PIER:0});d(GUI,"AGENT_GUIDER_MOUNT_COORDINATES","Number",{SIDE_OF_PIER:1});d(GUI,"AGENT_GUIDER_STATS","Number",{PHASE:9,FRAME:0,SNR:0,RMSE_RA_S:0,RMSE_DEC_S:0,RMSE_RA:0,RMSE_DEC:0});
    d(GUI,"AGENT_START_PROCESS","Switch",{CALIBRATION_AND_GUIDING:false,GUIDING:false});d(GUI,"AGENT_ABORT_PROCESS","Switch",{ABORT:false});
    d(PL,"AGENT_START_PROCESS","Switch",{SOLVE:false,PRECISE_GOTO:false});d(PL,"AGENT_ABORT_PROCESS","Switch",{ABORT:false});d(PL,"AGENT_PLATESOLVER_HINTS","Number",{EPOCH:2000});d(PL,"AGENT_PLATESOLVER_USE_INDEX","Switch",{INDEX:true});d(PL,"AGENT_PLATESOLVER_GOTO_SETTINGS","Number",{RA:0,DEC:0});
    d(PL,"AGENT_PLATESOLVER_WCS","Number",{RA:0,DEC:0,ANGLE:0,WIDTH:0},"Alert");d(PL,"FILTER_RELATED_AGENT_LIST","Switch",{[KAM]:true,[MON]:true});
    d(KON,"AGENT_CONFIG_LOAD","Switch",{Aufnahmen:false});d(KON,"AGENT_CONFIG_LAST_CONFIG","Text",{NAME:"Aufnahmen"});d(SKR,"SEQUENCE_STATE","Number",{EXPOSURE:0,EXPOSURE_TOTAL:0});
    S={plan:{name:"Probeziel",ra:(lst()+22)%24,dec:35,pa:35,anzahl:4,zeit:20,dither:1,temp:-10,gain:100,offset:20,konfig:"Aufnahmen",weg:"serie"}};
    if(Q.has("pa"))S.pa={zeit:Date.now(),fehler:Number(Q.get("pa"))};
    this.dreh=62;this.pl=PL;setTimeout(()=>this.onopen(),50);
    setInterval(()=>{this.neu(MON,"MOUNT_LST_TIME",{TIME:lst()});const c=this.e[KAM].CCD_COOLER.i;if(c.ON)this.neu(KAM,"CCD_TEMPERATURE",{TEMPERATURE:Math.max(this.soll??-10,this.e[KAM].CCD_TEMPERATURE.i.TEMPERATURE-3*this.tempo)})},1000)}
  raus(k,g,n){const p=this.e[g][n];this.onmessage({data:JSON.stringify({[k+p.art+"Vector"]:{device:g,name:n,state:p.s,items:Object.entries(p.i).map(([name,value])=>({name,value}))}})})}
  neu(g,n,i,s){const p=this.e[g][n];Object.assign(p.i,i);if(s)p.s=s;this.raus("set",g,n)}
  helligkeit(t){const licht=Number(Q.get("licht"))||.05,h=Math.min(1,.004+licht*t);return{hell:h,dunkel:.004+(h-.004)*.55,voll:65535}}
  warte(ms){return new Promise(r=>setTimeout(r,ms/this.tempo))}
  send(t){const m=JSON.parse(t),k=Object.keys(m)[0],p=m[k];
    if(k==="getProperties"){for(const g in this.e)for(const n in this.e[g])this.raus("def",g,n);return}
    const w=Object.fromEntries(p.items.map(i=>[i.name,i.value])),x=this.e[p.device][p.name];
    if(p.name==="AGENT_START_PROCESS")return this.prozess(p.device,Object.keys(w)[0]);
    if(p.name==="AGENT_ABORT_PROCESS"){this.lauf[p.device]=0;this.neu(p.device,"AGENT_START_PROCESS",Object.fromEntries(Object.keys(this.e[p.device].AGENT_START_PROCESS.i).map(i=>[i,false])),p.device===GUI?"Ok":"Alert");if(p.device===GUI)this.neu(GUI,"AGENT_GUIDER_STATS",{PHASE:9});return this.raus("set",p.device,p.name)}
    if(p.name==="CCD_TEMPERATURE"){this.soll=w.TEMPERATURE;return this.raus("set",p.device,p.name)}
    if(p.name==="AGENT_CONFIG_LOAD"){this.neu(KON,"AGENT_CONFIG_LAST_CONFIG",{NAME:Object.keys(w)[0]});return this.raus("set",p.device,p.name)}
    if(x.art==="Switch"&&!["AGENT_PROCESS_FEATURES","FILTER_RELATED_AGENT_LIST"].includes(p.name))for(const i in x.i)x.i[i]=false;
    this.neu(p.device,p.name,w)}
  async prozess(g,was){
    const nr=this.lauf[g]=Math.random(),weg=()=>this.lauf[g]!==nr,ende=()=>this.neu(g,"AGENT_START_PROCESS",{[was]:false},"Ok");
    this.neu(g,"AGENT_START_PROCESS",{[was]:true},"Busy");
    if(g===MON){await this.warte(1000);const pk=was==="PARK";this.neu(MON,"MOUNT_PARK",{PARKED:pk,UNPARKED:!pk});if(pk)this.neu(MON,"MOUNT_TRACKING",{ON:false,OFF:true});return ende()}
    if(was==="FOCUSING"){this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:2});for(let i=0;i<10;i++){await this.warte(700);if(weg())return;this.neu(KAM,"FOCUSER_POSITION",{POSITION:1350+20*i});this.neu(KAM,"AGENT_IMAGER_STATS",{HFD:2.1+Math.abs(i-5)*.6})}this.neu(KAM,"FOCUSER_POSITION",{POSITION:1452});this.neu(KAM,"AGENT_IMAGER_STATS",{HFD:2.08,PHASE:0});return ende()}
    if(was==="PREVIEW_1"){await this.warte(1500);if(weg())return;this.neu(KAM,"CCD_IMAGE",{IMAGE:"/blob/0x1.raw"});return ende()}
    if(g===this.pl){this.neu(g,"AGENT_PLATESOLVER_WCS",{},"Busy");await this.warte(3000);if(weg())return;const z=this.e[g].AGENT_PLATESOLVER_GOTO_SETTINGS.i;if(was==="SOLVE")this.dreh=35+(this.dreh-35)*.3;
      this.neu(MON,"MOUNT_PARK",{PARKED:false,UNPARKED:true});this.neu(MON,"MOUNT_TRACKING",{ON:true,OFF:false});this.neu(g,"AGENT_PLATESOLVER_WCS",{RA:z.RA,DEC:z.DEC+.01,ANGLE:this.dreh,WIDTH:1.8},"Ok");return ende()}
    if(g===GUI){let f=0;if(was!=="GUIDING"){for(const ph of[1,2,4,5,6,7]){this.neu(GUI,"AGENT_GUIDER_STATS",{PHASE:ph,FRAME:f+=3});await this.warte(900);if(weg())return}this.neu(GUI,"AGENT_GUIDER_SETTINGS",{SPEED_RA:7.4,ANGLE:87,SIDE_OF_PIER:1});this.neu(GUI,"AGENT_START_PROCESS",{CALIBRATION_AND_GUIDING:false,GUIDING:true})}
      for(f=1;!weg();f++){this.neu(GUI,"AGENT_GUIDER_STATS",{PHASE:0,FRAME:f,SNR:24,RMSE_RA_S:.52+Math.random()*.1,RMSE_DEC_S:.41+Math.random()*.1});await this.warte(500)}return}
    const b=this.e[KAM].AGENT_IMAGER_BATCH.i;
    for(let f=1;f<=b.COUNT;f++){this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:3,FRAME:f,FRAMES:b.COUNT,EXPOSURE:b.EXPOSURE});for(let r=b.EXPOSURE;r>0;r--){this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:3,FRAME:f,FRAMES:b.COUNT,EXPOSURE:r});await this.warte(1000);if(weg())return}this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:4,EXPOSURE:0});await this.warte(1500);if(weg())return}
    this.neu(KAM,"AGENT_IMAGER_STATS",{PHASE:0});ende()}
}
