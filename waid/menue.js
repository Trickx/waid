// SPDX-License-Identifier: GPL-3.0-only
/* Burgermenü oben links, auf allen Seiten gleich, mit Neustart und Herunterfahren. Füllt <div id="menue">; was schon darin steht, kommt ans Ende des Menüs. */
"use strict";
(()=>{
  const m=document.getElementById("menue");if(!m)return;
  const st=document.createElement("style");
  st.textContent=`#menue{position:relative;z-index:20;text-shadow:none}#menue>button{width:100%;height:100%;min-width:48px;min-height:48px;margin:0;padding:0;display:grid;place-items:center;font:inherit;color:inherit;cursor:pointer;border:1px solid var(--ln,#444);border-radius:12px;background:var(--fl,#1a2027)}
#menue svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
#menue>div{position:absolute;left:0;top:calc(100% + 6px);width:300px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 84px);overflow-y:auto;overscroll-behavior:contain;padding:8px;display:grid;gap:4px;border:1px solid var(--ln,#444);border-radius:14px;background:var(--fl,#1a2027);box-shadow:0 8px 30px #000c}#menue>div[hidden]{display:none}
#menue>div>*{display:flex;align-items:center;gap:12px;width:100%;min-height:48px;padding:6px 12px;margin:0;border:1px solid transparent;border-radius:10px;background:none;color:inherit;font:inherit;text-align:left;text-decoration:none;cursor:pointer}#menue>div>:hover,#menue [aria-current]{border-color:var(--ln,#444);background:#8883}
#menue>div>[data-e],#menue>div.einst>*{display:none}#menue>div.einst>[data-e]{display:flex}#menue em{margin-left:auto;font-style:normal;font-size:24px;line-height:1}
#menue .kopfzeile{font-weight:700;font-size:20px}#menue .kopfzeile img{width:28px;height:28px;margin:0}#menue hr{min-height:0;height:1px;padding:0;margin:4px 0;border:0;background:var(--ln,#444)}
#system{width:min(480px,calc(100vw - 24px));padding:20px;border:1px solid var(--ln,#444);border-radius:16px;background:var(--fl,#1a2027);color:var(--tx,inherit);font-size:17px;line-height:1.45}#system::backdrop{background:#000a}
#system[open]{display:flex;flex-direction:column;min-height:min(440px,calc(100dvh - 24px))}#system>div{margin-top:auto!important;padding-top:16px}#systemwahl{display:none;gap:10px}#system.wahl #systemwahl{display:grid}#system.wahl p{display:none}#system #systemwahl button{display:flex;align-items:center;gap:14px;width:100%;min-height:88px;padding:10px 14px;text-align:left;line-height:1.3}#systemwahl svg{width:28px;height:28px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}#systemwahl :is(b,small){display:block}#systemwahl small{color:var(--le,inherit);font-size:15px;margin-top:3px}#system h2{margin:0 0 10px;font-size:21px}#system p{margin:0 0 10px;color:inherit}#system ul{margin:0 0 10px;padding-left:22px}#system li{margin:4px 0}
#system div{display:flex;gap:10px;justify-content:flex-end;margin-top:16px}#system button{width:auto;min-height:48px;margin:0;padding:0 18px;border:1px solid var(--ln,#444);border-radius:12px;background:none;color:inherit;font:inherit;cursor:pointer}#system #systemja{font-weight:650;border-color:currentColor}#system button[hidden],#systemmont[hidden]{display:none}#systemmont{display:flex;flex-wrap:wrap;gap:10px;margin:0;padding:0;border:0;background:none}#systemmont .stopp{border-color:var(--sl,#e57);color:var(--sl,#e57)}#system button:disabled{opacity:.4;cursor:default}`;
  document.head.append(st);
  const probe=new URLSearchParams(location.search).has("probe"),svg=d=>`<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const SEITEN=[["/?neu","Neue Session",'<path d="M3 7h4l2-3h6l2 3h4v13H3zM12 9.5v7M8.5 13h7"/>'],["/?schritt=polar","Polar Alignment",'<path d="M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z"/>'],
    ["/?fokussieren","Manuell fokussieren",'<path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/><circle cx="12" cy="12" r="3.5"/>'],["/?kalibrierung","Kalibrierbilder",'<path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5"/>'],["/?telescopius","Ziel aus Telescopius",'<circle cx="12" cy="12" r="7"/><path d="M12 1v7M12 16v7M1 12h7M16 12h7"/>'],["/status","Status fürs Handy",'<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M9.5 12.5l2 2 3.5-4"/>'],["/nachtbericht","Nachtberichte",'<path d="M19 14.5A7.5 7.5 0 119.5 5a6 6 0 009.5 9.5zM15 4h6M15 8h4"/>'],["/?sequenz","Sequenz",'<path d="M9 5h12M9 12h12M9 19h12"/><circle cx="4.5" cy="5" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="4.5" cy="19" r="1.5"/>'],["/?flip","Flip-Test",'<path d="M12 3v18M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5"/>'],["/?parken","Montierung parken",'<path d="M5 9l12-5 2 4-12 5zM12 12v3M12 15l-5 6M12 15l5 6"/>'],["/?nullen","Montierung nullen",'<path d="M12 21a9 9 0 119-9M12 7v5l3 2M15 18h7M18.5 14.5v7"/>']];
  /* Zweite Ebene „Einstellungen“: was dauerhaft gespeichert bleibt */
  const EINST=[["/?panorama","Panorama",'<path d="M3 6c6 2.5 12 2.5 18 0v12c-6-2.5-12-2.5-18 0zM6 15l4-4 3 3 2-2 3 3"/>'],["/?speicher","Speicherziel",'<path d="M7 3h8l4 4v14H5V5zM9 3v5M12 3v5M15 4v4"/>'],["/?mitteilungen","Mitteilungen",'<path d="M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4"/>'],["/?ort","Ort und Zeit",'<path d="M12 21s-6.5-6-6.5-11.2a6.5 6.5 0 0113 0C18.5 15 12 21 12 21z"/><path d="M12 6.8v3.4l2.2 1.3"/>'],["/?zugang","Passwortschutz",'<path d="M5 11h14v9H5zM8 11V8a4 4 0 018 0v3M12 14.5v2.5"/>']];
  /* Knöpfe statt Links, damit der Browser unten keine Adresse einblendet */
  const eintrag=([u,n,d],mehr="")=>`<button type="button"${mehr} data-ziel="${u}${probe?(u.includes("?")?"&":"?")+"probe":""}"${location.pathname.startsWith(u)?' aria-current="page"':""}>${svg(d)}${n}</button>`;
  const extra=[...m.children],b=document.createElement("button"),l=document.createElement("div");
  b.type="button";b.innerHTML=svg('<path d="M4 6h16M4 12h16M4 18h16"/>');b.setAttribute("aria-label","Menü");b.setAttribute("aria-expanded","false");b.title="Menü";
  l.hidden=true;l.innerHTML=`<button type="button" class="kopfzeile" data-ziel="/${probe?"?probe":""}"><img class="logo" src="/logo.svg" alt="">Waid</button>`+SEITEN.map(x=>eintrag(x)).join("")+`<button type="button" id="einstauf" aria-haspopup="true">${svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>')}Einstellungen<em>›</em></button><button type="button" id="einstzu" class="kopfzeile" data-e aria-label="Zurück zum Menü">${svg('<path d="M15 5l-7 7 7 7"/>')}Einstellungen</button>`+EINST.map(x=>eintrag(x," data-e")).join("")+(extra.length?"<hr>":"");
  const WAS={waid:["Waid neu starten",'<path d="M20 12a8 8 0 11-2.6-5.9M20 3v4.5h-4.5"/>',"INDIGO und eine laufende Aufnahme arbeiten weiter. Die Seite ist einige Sekunden weg und lädt dann neu.","Neu starten"],
    neustart:["System neu starten",'<path d="M4 5h16v11H4zM9 20h6M12 16v4"/><path d="M15 10.5a3 3 0 11-1-2.2M15 7.5v1.8h-1.8"/>',"Der ganze Rechner startet neu, auch INDIGO. Das dauert einige Minuten.","Neu starten"],
    aus:["System herunterfahren",'<path d="M12 3v9M6.5 6.5a8 8 0 1011 0"/>',"Der ganze Rechner geht aus, auch INDIGO. Einschalten geht danach nur am Gerät selbst.","Herunterfahren"]};
  const NAME="Neustart und Ausschalten",strich=document.createElement("hr"),d=document.createElement("dialog"),q=s=>d.querySelector(s);d.id="system";
  d.innerHTML='<h2></h2><nav id="systemwahl"></nav><p></p><ul></ul><section id="systemmont" hidden><button type="button" data-mont="HIER">Hier parken</button><button type="button" data-mont="PARK">Parkpos &amp; Park</button><button type="button" data-mont="HOMEPARK">Home &amp; Park</button><button type="button" data-mont="STOPP">Stopp</button></section><p id="systemtext" role="status"></p><div><button type="button" id="systemnein">Zurück</button><button type="button" id="systemja"></button></div>';
  const auswahl=document.createElement("button");auswahl.type="button";auswahl.id="systemauf";auswahl.innerHTML=svg(WAS.aus[1])+NAME;auswahl.onclick=()=>waehle();l.append(...extra,strich,auswahl);
  q("#systemwahl").innerHTML=Object.entries(WAS).map(([w,[n,bild,t]])=>`<button type="button" data-system="${w}">${svg(bild)}<span><b>${n}</b><small>${t}</small></span></button>`).join("");
  q("#systemwahl").onclick=e=>{const k=e.target.closest("[data-system]");if(k)frageSystem(k.dataset.system)};m.append(b,l,d);
  const hole=async(pfad,o={})=>{const r=await fetch(pfad,{cache:"no-store",signal:AbortSignal.timeout(o.method?20000:5000),...o}),x=await r.json();if(!r.ok)throw Error(x.fehler||"Das hat nicht geklappt.");return x};
  const warte=ms=>new Promise(r=>setTimeout(r,ms)),sag=t=>{q("#systemtext").textContent=t};
  let laeuft=false,frageNr=0,zurueck=false;
  d.addEventListener("cancel",e=>{if(laeuft)e.preventDefault()});q("#systemnein").onclick=()=>zurueck?waehle():d.close();
  /* Erst die Auswahl, dann die Rückfrage mit den Hinweisen. „Zurück“ führt zur Auswahl. */
  function waehle(){frageNr++;zurueck=false;clearInterval(takt);d.classList.add("wahl");q("h2").textContent=NAME;q("p").textContent="";q("ul").innerHTML="";sag("");q("#systemmont").hidden=q("#systemja").hidden=true;q("#systemnein").hidden=false;q("#systemnein").textContent="Schließen";if(!d.open)d.showModal()}
  /* Parken gleich hier, solange die Montierung nicht geparkt ist. Danach wird neu geprüft. */
  let takt=0;d.addEventListener("close",()=>clearInterval(takt));
  q("#systemmont").onclick=e=>{const k=e.target.closest("[data-mont]");if(k)MONT.frage(k.dataset.mont)};
  function montierung(w){
    let fuhr=false;clearInterval(takt);q("#systemmont").hidden=false;
    const schau=()=>{MONT.zeige();
      if(MONT.faehrt()){fuhr=true;q("#systemja").disabled=true;sag(MONT.text())}
      else if(fuhr||MONT.geparkt()){clearInterval(takt);frageSystem(w,MONT.ergebnis())}};
    takt=setInterval(schau,300);schau()}
  async function frageSystem(w,danach=""){
    d.classList.remove("wahl");zurueck=true;const nr=++frageNr,[n,,t,ja]=WAS[w],k=q("#systemja");q("h2").textContent=n+"?";q("p").textContent=t;q("ul").innerHTML="";q("#systemmont").hidden=true;clearInterval(takt);sag("Ich prüfe, was gerade läuft …");
    k.textContent=ja;k.disabled=true;k.hidden=false;q("#systemnein").hidden=false;q("#systemnein").textContent="Zurück";if(!d.open)d.showModal();
    try{
      const s=probe?{dienst:true,neustart:true,aus:true,hinweise:{waid:[],system:["Die Kamera wird noch gekühlt (−10 °C). Besser vorher langsam aufwärmen.",...wert(MON,"MOUNT_PARK","PARKED")?[]:["Die Montierung ist nicht geparkt."]]}}:await hole("/system");
      if(nr!==frageNr)return;
      const h=s.hinweise[w==="waid"?"waid":"system"];for(const x of h){const li=document.createElement("li");li.textContent=x;q("ul").append(li)}
      if(w!=="waid"&&typeof wert==="function"&&wert(MON,"MOUNT_PARK","PARKED")===false)queueMicrotask(()=>{if(nr===frageNr&&d.open)montierung(w)});
      if(!s.dienst)return sag("Waid läuft hier nicht als Dienst, deshalb geht das nicht.");
      if(w!=="waid"&&!s[w])return sag("Waid hat das Recht dazu nicht. Bitte Waid mit install.sh neu installieren.");
      sag(danach);k.textContent=h.length?"Trotzdem "+ja[0].toLowerCase()+ja.slice(1):ja;k.disabled=false;k.onclick=()=>machSystem(w,s.start);
    }catch(e){if(nr===frageNr)sag("Waid antwortet nicht.")}}
  async function machSystem(w,start){
    zurueck=false;const k=q("#systemja"),z=q("#systemnein"),zu=t=>{laeuft=false;z.textContent="Schließen";z.hidden=false;sag(t)};
    laeuft=true;clearInterval(takt);q("#systemmont").hidden=true;k.hidden=z.hidden=true;q("ul").innerHTML="";
    if(probe)return zu("Probelauf: Es wurde nichts neu gestartet oder ausgeschaltet.");
    sag("Wird ausgeführt …");
    try{await hole("/system",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({was:w})})}
    catch(e){if(!(e instanceof TypeError)&&e.name!=="TimeoutError")return zu(e.message)} // bricht die Verbindung ab, läuft es vermutlich schon
    sag(w==="aus"?"Das System fährt herunter …":w==="waid"?"Waid startet neu …":"Das System startet neu …");
    for(let weg=0,t0=Date.now();;){
      await warte(1500);let s=null;try{s=await hole("/system?kurz")}catch(e){}
      if(s&&s.start!==start){location.reload();return}
      weg=s?0:weg+1;
      if(w==="aus"&&weg>=3)return zu("Waid ist nicht mehr erreichbar. Den Strom erst trennen, wenn der Rechner wirklich aus ist. Das kann noch eine Minute dauern.");
      if(Date.now()-t0>(w==="waid"?6e4:6e5))return zu(s?"Es ist nichts passiert. Bitte noch einmal versuchen.":"Waid ist noch nicht wieder da. Bitte am Rechner nachsehen.")}}
  const ebene=x=>l.classList.toggle("einst",x),wechsle=x=>e=>{e.stopPropagation();ebene(x);l.scrollTop=0;l.querySelector(x?"#einstzu":"#einstauf").focus()};
  l.querySelector("#einstauf").onclick=wechsle(true);l.querySelector("#einstzu").onclick=wechsle(false);
  const auf=x=>{ebene(false);l.hidden=!x;b.setAttribute("aria-expanded",String(x))};
  b.onclick=()=>auf(l.hidden);l.addEventListener("click",e=>{const k=e.target.closest("[data-ziel]");auf(false);if(k&&!e.defaultPrevented)location.href=k.dataset.ziel});
  document.addEventListener("touchstart",()=>{},{passive:true}); // erst damit zeigt Safari gedrückte Knöpfe
  document.addEventListener("pointerdown",e=>{if(!m.contains(e.target))auf(false)});
  document.addEventListener("keydown",e=>{if(e.key!=="Escape"||l.hidden)return;if(l.classList.contains("einst"))return wechsle(false)(e);auf(false);b.focus()});
})();
