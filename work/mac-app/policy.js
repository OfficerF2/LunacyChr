"use strict";
const path=require("node:path");
const engines={google:"https://www.google.com/search?q=",bing:"https://www.bing.com/search?q=",duckduckgo:"https://duckduckgo.com/?q=",yandex:"https://yandex.ru/search/?text="};
function parse(raw){
  if(typeof raw!=="string"||raw.length>16384)return null;
  try{
    const u=new URL(raw);
    if(u.username||u.password||!["https:","http:"].includes(u.protocol)||!u.hostname)return null;
    return u;
  }catch{return null}
}
function local(u){return /^(localhost\.?|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(u.hostname)}
function allowed(raw){
  const u=parse(raw);
  return !!u&&(u.protocol==="https:"||local(u));
}
function persist(raw){
  const u=parse(raw);
  if(!u||!allowed(raw)||/^(accounts\.google\.com|connect\.sigmavpn\.online)\.?$/i.test(u.hostname)||raw.length>8192)return false;
  try{return !/(?:^|[?&#/])(?:code|.*?token|samlresponse|sessionid|password|api_key)=|vless:/i.test(decodeURIComponent(u.search+u.hash))}catch{return false}
}
function resolve(raw,engine){
  const s=typeof raw==="string"?raw.trim():"";
  if(!s||s.length>8192||/vless:|connect\.sigmavpn\.online\/access/i.test(s))return;
  const u=parse(s);
  if(u)return u.href;
  if(!/\s/.test(s)){
    const host=parse("https://"+s);
    if(host&&local(host)){host.protocol="http:";return host.href}
    if(host&&host.hostname.includes("."))return host.href;
  }
  if(/^[a-z][\w+.-]*:/i.test(s))return;
  return (engines[engine]||engines.google)+encodeURIComponent(s);
}
function downloadOK(name,mime){
  if(!name||name.length>220||/[\p{Cf}\p{Cc}:/\\]/u.test(name)||name!==name.trim()||name.startsWith("."))return false;
  if(/\.(app|command|scpt|sh|pkg|dmg|exe|bat|js|webloc|desktop|workflow|jar|py)\./i.test(name.normalize("NFKC")))return false;
  if(/javascript|x-executable|html|x-apple-diskimage|x-sh|x-mach-binary/i.test(mime))return false;
  return /^\.(jpe?g|png|gif|webp|avif|bmp|ico|heic|tiff?|txt|pdf|md|json|csv|log|docx|xlsx|pptx|odt|ods|odp|epub|mp3|wav|flac|ogg|m4a|mp4|webm|mov|mkv|zip|7z|rar)$/i.test(path.extname(name));
}
module.exports={parse,local,allowed,persist,resolve,downloadOK,engines};
