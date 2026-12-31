"use strict";
const fs=require("fs"),path=require("path"),assert=require("node:assert/strict"),z=require("zlib");
const tools=__dirname,work=path.dirname(tools),src=path.join(work,"mac-app");
const u16=(buf,i)=>buf.readUInt16LE(i),u32=(buf,i)=>buf.readUInt32LE(i);
function readZip(file){
  const b=fs.readFileSync(file),end=b.lastIndexOf(Buffer.from([0x50,0x4b,5,6]));
  assert(end>=0);
  const items=new Map();
  let i=u32(b,end+16);
  for(let n=0;n<u16(b,end+10);n++){
    assert.equal(u32(b,i),0x02014b50);
    const size=u32(b,i+24),len=u16(b,i+28),offset=u32(b,i+42),method=u16(b,i+10);
    const name=b.toString("utf8",i+46,i+46+len);
    assert(!name.includes("..")&&!name.startsWith("/")&&!items.has(name));
    const dataStart=offset+30+u16(b,offset+26)+u16(b,offset+28);
    assert.equal(b.toString("utf8",offset+30,offset+30+u16(b,offset+26)),name);
    const data=b.subarray(dataStart,dataStart+u32(b,i+20));
    const entry={mode:u16(b,i+40),size,method,crc:u32(b,i+16),data};
    items.set(name,entry);
    i+=46+len+u16(b,i+30)+u16(b,i+32);
  }
  return items;
}
function raw(e){
  assert(e&&[0,8].includes(e.method));
  const b=e.method===8?z.inflateRawSync(e.data):e.data;
  assert.equal(e.size,b.length);assert.equal(z.crc32(b),e.crc);return b;
}
function encode(data,mode=0o100644){
  const b=Buffer.from(data);
  return {method:8,data:z.deflateRawSync(b),crc:z.crc32(b),mode,size:b.length};
}
function write(file,items){
  const dir=[];let pos=0;
  const fd=fs.openSync(file,"w");
  for(const [name,e] of items){
    const text=Buffer.from(name);
    const l=Buffer.alloc(30),c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(2048,6);l.writeUInt16LE(e.method,8);
    l.writeUInt16LE(0x5c21,12);l.writeUInt32LE(e.crc,14);l.writeUInt32LE(e.data.length,18);
    l.writeUInt32LE(e.size,22);l.writeUInt16LE(text.length,26);
    c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(0x0314,4);l.copy(c,6,4);
    c.writeUInt16LE(e.mode,40);c.writeUInt32LE(pos,42);
    dir.push(c,text);
    for(const block of [l,text,e.data]){fs.writeFileSync(fd,block);pos+=block.length}
  }
  const bytes=Buffer.concat(dir),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(items.size,8);end.writeUInt16LE(items.size,10);
  end.writeUInt32LE(bytes.length,12);end.writeUInt32LE(pos,16);
  fs.writeFileSync(fd,bytes);fs.writeFileSync(fd,end);fs.closeSync(fd);
}
function icon(){
  const ico=fs.readFileSync(path.join(work,"src","LunacyChr.ico"));
  const images=[];
  function part(tag,b){const h=Buffer.alloc(8);h.write(tag);h.writeUInt32BE(b.length+8,4);return Buffer.concat([h,b])}
  for(let i=6;i<6+16*u16(ico,4);i+=16){
    const p=u32(ico,i+12),b=ico.subarray(p,p+u32(ico,i+8));
    const tag={16:"icp4",32:"icp5",64:"icp6",128:"ic07",0:"ic08"}[ico[i]];
    if(tag)images.push(part(tag,b));
  }
  return part("icns",Buffer.concat(images));
}
function checkMach(bytes,name,arm){
  assert.equal(u32(bytes,0),0xfeedfacf,name);assert.equal(u32(bytes,4),arm?0x100000c:0x1000007,name);
  let code=false;
  for(let k=0,i=32;k<u32(bytes,16);k++){
    if(u32(bytes,i)===0x1d){code=true;assert.equal(bytes.readUInt32BE(u32(bytes,i+8)),0xfade0cc0)}
    i+=u32(bytes,i+4);
  }
  if(arm)assert.ok(code,name+" missing embedded signature");
}
function pack(arch){
  const arm=arch==="arm64",id=arm?"Apple-Silicon":"Intel";
  const contents=readZip(path.join(tools,"electron-v45.8.2-darwin-"+arch+".zip"));
  const xr=readZip(path.join(tools,arm?"Xray-macos-arm64-v8a.zip":"Xray-macos-64.zip"));
  const root="LunacyChr.app/Contents/",res=root+"Resources/",out=new Map();
  const version=JSON.parse(fs.readFileSync(path.join(src,"package.json"),"utf8")).version;
  for(let [name,e] of contents){
    if(name==="version"||name.endsWith("/default_app.asar")||name.endsWith("/electron.icns"))continue;
    name=name.replace(/^Electron\.app/,"LunacyChr.app").replaceAll("Electron Helper","LunacyChr Helper").replace(/\/MacOS\/Electron$/,"/MacOS/LunacyChr");
    if(name==="LICENSE"||name==="LICENSES.chromium.html")name=res+"Electron-"+name;
    if(name===root+"Info.plist"||name.includes("LunacyChr Helper")&&name.endsWith("/Info.plist")){
      let p=raw(e).toString().replace(/<key>ElectronAsarIntegrity<\/key>[\s\S]*?<\/dict>\s*<\/dict>/,"")
        .replaceAll("com.github.Electron","app.lunacychr.browser")
        .replaceAll("<string>Electron","<string>LunacyChr")
        .replaceAll("electron.icns","lunacy.icns").replaceAll("45.8.2",version)
        .replace("public.app-category.developer-tools","public.app-category.productivity")
        .replace("This app needs access to the camera","Разрешить камеру для видеосвязи на сайте.")
        .replace("This app needs access to the microphone","Разрешить микрофон для звонков на сайте.");
      if(name===root+"Info.plist")p=p.replace("<key>NSHighResolutionCapable</key>","<key>NSLocationUsageDescription</key><string>Доступ к местоположению по запросу сайта.</string>\n<key>NSHighResolutionCapable</key>");
      e=encode(p);
    }
    out.set(name,e);
  }
  out.set(res+"lunacy.icns",encode(icon()));
  out.set(res+"core/",encode("",0o40755));
  out.set(res+"core/xray",{...xr.get("xray"),mode:0o100755});
  out.set(res+"core/LICENSE",xr.get("LICENSE"));
  out.set(res+"app/",encode("",0o40755));
  out.set(res+"app/ui/",encode("",0o40755));
  const files=["main.js","network.js","policy.js","preload.js","package.json",...fs.readdirSync(path.join(src,"ui")).map(f=>"ui/"+f)];
  for(const file of files){
    assert(/^[a-z0-9/.-]+\.(js|css|html|json|jpg|svg)$/.test(file));
    const bytes=fs.readFileSync(path.join(src,file));
    if(!file.endsWith(".jpg"))assert(!/C:\\Users\\|connect\.sigmavpn\.online\/access\?token=\w+|@gmail\.com|vless:\/\/[0-9a-f]{8}-/i.test(bytes.toString()));
    out.set(res+"app/"+file,encode(bytes));
  }
  out.set("README.txt",encode(fs.readFileSync(path.join(tools,"mac-guide.txt"))));
  const file=path.join(work,"..","outputs","LunacyChr-macOS-"+version+"-"+id+".zip");
  write(file,out);
  const check=readZip(file);
  assert.equal(out.size,check.size);
  let sym=0,mach=0;
  for(const [name,e] of check){
    const b=raw(e);assert.equal(e.crc,out.get(name).crc);
    if((e.mode&0o170000)===0o120000){
      sym++;
      let target=path.posix.join(path.posix.dirname(name),b.toString());
      for(let j=0;j<5;j++){
        const key=Array.from(check.keys()).find(n=>(check.get(n).mode&0o170000)===0o120000&&target.startsWith(n+"/"));
        if(!key)break;
        target=path.posix.join(path.posix.dirname(key),raw(check.get(key)).toString(),target.slice(key.length+1));
      }
      assert(check.has(target)||check.has(target+"/"),target);
    }
    if(name.includes("/MacOS/")&&!name.endsWith("/")||name===res+"core/xray"||name.endsWith("/A/Electron Framework")){
      assert(e.mode&0o111,name);checkMach(b,name,arm);mach++;
    }
  }
  assert(mach>=7&&sym>=10);
  console.log(arch,check.size,fs.statSync(file).size,"verified entries, bytes, symlinks, Mach-O",sym,mach);
}
pack(process.argv[2]);
