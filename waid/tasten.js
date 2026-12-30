// SPDX-License-Identifier: GPL-3.0-only
/* Tastenkürzel der Session, für Rechner mit Tastatur. Die Montierung hat absichtlich keine, damit kein Tastendruck sie versehentlich bewegt. */
(()=>{
  const fenster=$("#tastenfenster");
  /* Ohne Leertaste: Die drückt den Knopf, der gerade den Fokus hat. */
  const TASTEN=[["1 – 7","Schritt oben wählen"],["T","Testbild aufnehmen, auf der Seite Aufnahme"],["F","Nur das Bild zeigen und zurück"],["+ −","Bild vergrößern und verkleinern"],["0","Ganzes Bild"],["Esc","Fenster oder Menü schließen"],["?","Diese Übersicht"]];
  setze($("#tastenliste"),TASTEN.map(([k,t])=>`<div><dt>${k.split(" ").map(x=>x==="–"?"bis":`<kbd>${x}</kbd>`).join(" ")}</dt><dd>${t}</dd></div>`).join(""));
  const auf=()=>{if(!document.querySelector("dialog[open]"))fenster.showModal()};
  $("#tastenzu").onclick=()=>fenster.close();$("#tastenauf").onclick=auf;
  document.addEventListener("keydown",e=>{
    if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||document.querySelector("dialog[open]")||e.target.closest?.("input,select,textarea,[contenteditable]"))return;
    const k=e.key.toLowerCase(),tun=k>="1"&&k<="7"?()=>wechsle(k-1):{"+":()=>ZOOM.stufe(1.4),"=":()=>ZOOM.stufe(1.4),"-":()=>ZOOM.stufe(1/1.4),"0":ZOOM.ganz,"?":auf,
      f:()=>{if(bildmodus()){nurBild=!nurBild;zeigeAnsicht()}},t:()=>{const b=$("#testknopf");if(!$("#testbild").hidden&&!nurBild&&!b.disabled&&!TEST.laeuft())b.click()}}[k];
    if(!tun||k.length>1)return;e.preventDefault();if(!e.repeat||"+=-".includes(k))tun()});
})();
