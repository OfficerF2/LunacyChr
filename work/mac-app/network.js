"use strict";
const net=require("node:net"),fs=require("node:fs"),path=require("node:path");
const {spawn}=require("node:child_process");
const {local,parse}=require("./policy");
function profile(link){
  const u=new URL(link.trim()), get=k=>u.searchParams.get(k)||"";
  if(u.protocol!=="vless:"||!u.hostname||!u.port||!Number(u.port)||u.password||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(u.username))throw Error();
  const network=({tcp:"raw",raw:"raw",ws:"ws",grpc:"grpc",xhttp:"xhttp"})[get("type")||"tcp"];
  const security=get("security"),flow=get("flow"),host=get("host"),sni=get("sni");
  if(typeof network!=="string"||!["tls","reality"].includes(security)||!["","none"].includes(get("encryption"))||
     !["","none"].includes(get("headerType"))||get("extra")||get("allowInsecure")==="1"||get("insecure")==="1"||
     (flow&&(network!=="raw"||!/^xtls-rprx-vision(-udp443)?$/.test(flow))))throw Error();
  const stream={network,security};
  if(network==="ws"||network==="xhttp")stream[network+"Settings"]={host,path:get("path")||"/",...(network==="xhttp"?{mode:get("mode")||"auto"}:{})};
  if(network==="grpc")stream.grpcSettings={serviceName:get("serviceName"),authority:get("authority"),multiMode:get("mode")==="multi"};
  const address=u.hostname.replace(/^\[|\]$/g,"");
  if(security==="reality"){
    if(!sni||!/^[\w-]{43}=?$/.test(get("pbk"))||! /^(?:[a-f0-9]{2}){0,8}$/i.test(get("sid")))throw Error();
    stream.realitySettings={serverName:sni,password:get("pbk").replace(/=$/,""),shortId:get("sid"),fingerprint:get("fp")||"chrome",spiderX:get("spx")||"/"};
    if(get("pqv"))stream.realitySettings.mldsa65Verify=get("pqv");
  }else{
    stream.tlsSettings={serverName:sni||host||address};
    if(get("fp"))stream.tlsSettings.fingerprint=get("fp");
    if(get("alpn"))stream.tlsSettings.alpn=get("alpn").split(",");
  }
  return {name:decodeURIComponent(u.hash.slice(1)).slice(0,120)||u.hostname,transport:`${network==="raw"?"TCP":network.toUpperCase()} · ${security.toUpperCase()}`,
    outbound:{protocol:"vless",settings:{address,port:Number(u.port),id:u.username,encryption:"none",flow},streamSettings:stream}};
}
function jsonLinks(obj){
  const result=[];
  // Extract only individual VLESS endpoints. Never launch provider-supplied routes or inbound listeners.
  for(const entry of [].concat(obj)){
    for(const o of entry?.outbounds||[]){
      if(o.protocol!=="vless")continue;
      const s=o.streamSettings||{},v=o.settings?.vnext?.[0]||o.settings,user=v?.users?.[0]||v;
      if(!user?.id||!v.address||!v.port)continue;
      const sec=s.realitySettings||s.tlsSettings||{},transport=s.wsSettings||s.xhttpSettings||s.grpcSettings||{};
      const q=new URLSearchParams({security:s.security||"",type:s.network||"tcp",sni:sec.serverName||"",sid:sec.shortId||"",fp:sec.fingerprint||"",pbk:sec.password||sec.publicKey||"",flow:user.flow||"",path:transport.path||"/",host:transport.host||transport.headers?.Host||"",serviceName:transport.serviceName||"",encryption:user.encryption||"none"});
      if(!/^[a-z0-9._:-]+$/i.test(v.address)||!/^[a-f0-9-]+$/i.test(user.id)||!Number.isInteger(v.port))continue;
      const address=v.address.includes(":")?"["+v.address+"]":v.address;
      result.push(`vless://${user.id}@${address}:${v.port}?${q}#${encodeURIComponent(entry.remarks||o.tag||address)}`);
    }
  }
  return result;
}
function decode(body){
  let s=body.trim();
  if(/^[a-z0-9/+=_\s-]+$/i.test(s))s=Buffer.from(s,"base64").toString("utf8").trim();
  const links=/^[\[{]/.test(s)?jsonLinks(JSON.parse(s)):s.split(/\r?\n/).filter(v=>v.trim().startsWith("vless://"));
  const valid=[];
  for(const link of links.slice(0,300))try{profile(link);valid.push(link)}catch{}
  if(!valid.length)throw Error();
  return {links:valid,skipped:links.length-valid.length};
}
async function subscription(link){
  const u=parse(link);
  if(!u||u.protocol!=="https:"||local(u))throw Error();
  const r=await fetch(u,{redirect:"error",signal:AbortSignal.timeout(14000),headers:{"user-agent":"LunacyChr/2.2.1 (macOS; Xray)"}});
  if(!r.ok)throw Error();
  let length=0,chunks=[];
  for await (const chunk of r.body){length+=chunk.length;if(length>2097152)throw Error();chunks.push(chunk)}
  const data=decode(Buffer.concat(chunks).toString("utf8")),info=r.headers.get("subscription-userinfo")||"";
  const stat=k=>Number((info.match(new RegExp(k+"=(\\d+)"))||[])[1])||0;
  let title=r.headers.get("profile-title")||u.hostname;
  if(title.startsWith("base64:"))title=Buffer.from(title.slice(7),"base64").toString("utf8");
  return {...data,url:link,title:title.slice(0,110),hours:Math.min(168,Math.max(1,Number(r.headers.get("profile-update-interval"))||24)),
    selected:0,updated:Date.now()/1000,used:info?stat("upload")+stat("download"):null,total:stat("total")||null,expires:stat("expire")||null};
}
const sleep=t=>new Promise(r=>setTimeout(r,t));
async function start(link,lost){
  const {outbound}=profile(link);
  const port=await new Promise((ok,no)=>{
    const srv=net.createServer();srv.once('error',no);srv.listen(0,"127.0.0.1",()=>{const p=srv.address().port;srv.close(()=>ok(p))});
  });
  const exe=path.join(process.resourcesPath,"core","xray");
  if(!fs.existsSync(exe))throw Error();
  const proc=spawn(exe,["run","-config","stdin:"],{cwd:path.dirname(exe),stdio:["pipe","ignore","ignore"]});
  let alive=true,started=false;
  const fail=()=>{if(!alive)return;alive=false;if(started)lost()};
  proc.once("error",fail);proc.once("exit",fail);proc.stdin.on("error",()=>{});
  proc.stdin.end(JSON.stringify({log:{loglevel:"none"},inbounds:[{listen:"127.0.0.1",port,protocol:"http",settings:{}}],outbounds:[outbound]}));
  function stop(){alive=false;if(proc.exitCode===null)proc.kill()}
  for(let i=0;i<60&&alive;i++){
    await sleep(100);
    const ok=await new Promise(resolve=>{
      const s=net.connect(port,"127.0.0.1");s.once("connect",()=>{s.destroy();resolve(true)});s.once("error",()=>resolve(false));
    });
    if(ok&&alive){started=true;return {port,stop,alive:()=>alive}}
  }
  stop();throw Error();
}
module.exports={subscription,decode,start,profile};
