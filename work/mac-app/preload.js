"use strict";
const {contextBridge,ipcRenderer}=require("electron");
contextBridge.exposeInMainWorld("lunacy",{
  postMessage: value=>ipcRenderer.send("control",value),
  addEventListener:(name,fn)=>{
    if(name==="message") ipcRenderer.on("model",(_,data)=>fn({data}));
  }
});
