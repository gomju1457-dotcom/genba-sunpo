"use strict";
// 記録の形と計算。画面にも保存先にも触らない（qa/model.test.mjs から Node で試験する）。
(function (root) {
  const schema = {
    room:{title:"室内", prefix:"R", fields:{width:"内法幅", depth:"内法奥行", clearance:"床から梁下まで"}},
    column:{title:"柱", prefix:"C", fields:{width:"幅", depth:"奥行", height:"高さ"}},
    beam:{title:"梁", prefix:"B", fields:{width:"幅", length:"長さ", height:"梁せい"}}
  };
  const LIMIT = {objects:61, lines:100, photos:20, name:40, src:8000000};
  const UNNAMED = "名称未設定の現場";
  const number = new Intl.NumberFormat("ja-JP",{maximumFractionDigits:3});
  const print = (value) => value===undefined ? "未測" : `${number.format(value)} mm`;
  const escape = (text) => String(text).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const validValue = (value) => Number.isFinite(value) && value>=0.001 && value<=1000000 && Math.abs(value*1000-Math.round(value*1000))<0.000001;
  const validPoint = (point) => Array.isArray(point)&&point.length===2&&point.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const validId = (id) => typeof id==="string" && /^[a-z0-9]{8,40}$/.test(id);
  // 改行などの見えない文字は空白にする。長さは見た目の文字で数える。
  const cleanName = (text) => Array.from(String(text??"").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu," ").trim()).slice(0,LIMIT.name).join("").trim();
  const title = (object) => `${schema[object.kind].title} ${object.id}`;
  const fieldTitle = (object,key) => schema[object.kind].fields[key];

  function uid() {
    return Array.from(crypto.getRandomValues(new Uint8Array(10)),b=>b.toString(16).padStart(2,"0")).join("");
  }
  function today(now=new Date()) {
    return [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  }
  function validDate(text) {
    if(typeof text!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(text))return false;
    const date=new Date(`${text}T00:00:00Z`);
    return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===text;
  }
  // 測定日が分からない記録（旧版から）は空のままにする。今日の日付で埋めない。
  const printDate = (date) => date||"未記入";
  function newSite(name="",date=today()) {
    return {version:2, id:uid(), name:cleanName(name)||UNNAMED, date, updated:Date.now(),
      objects:[{kind:"room",id:"R1",dims:{}},{kind:"column",id:"C1",dims:{}},{kind:"beam",id:"B1",dims:{}}], photos:[]};
  }

  // ---- 読み込んだ物の検査（保存した記録・バックアップ）
  function checkObjects(list) {
    if(!Array.isArray(list)||list.length<1||list.length>LIMIT.objects)throw new Error("対応する形式のバックアップを選んでください。");
    const seen=new Set(), checked=[];
    for(const item of list){
      if(!item||typeof item.kind!=="string"||!Object.hasOwn(schema,item.kind)||typeof item.id!=="string"||
        !new RegExp("^"+schema[item.kind].prefix+"[1-9][0-9]{0,2}$").test(item.id)||
        seen.has(item.id)||!item.dims||typeof item.dims!=="object"||Array.isArray(item.dims)){
        throw new Error("部材の識別番号または寸法が不正です。");
      }
      seen.add(item.id);
      const dims={};
      for(const [key,value] of Object.entries(item.dims)){
        if(!Object.hasOwn(schema[item.kind].fields,key)||!validValue(value))throw new Error("寸法が範囲外です。");
        dims[key]=value;
      }
      const object={kind:item.kind,id:item.id,dims};
      if(item.point!==undefined){
        if(item.kind==="room"||!validPoint(item.point))throw new Error("配置座標が不正です。");
        object.point=[...item.point];
      }
      if(item.dir!==undefined){
        if(item.kind!=="beam"||!["h","v"].includes(item.dir))throw new Error("梁の向きが不正です。");
        if(item.dir==="v")object.dir="v";
      }
      checked.push(object);
    }
    if(checked.filter(o=>o.kind==="room").length!==1||!seen.has("R1"))throw new Error("室内 R1 が1件必要です。");
    return checked;
  }
  function checkLines(list,objects) {
    if(!Array.isArray(list)||list.length>LIMIT.lines)throw new Error("写真の寸法線が不正です。");
    return list.map(line=>{
      if(!line||!validPoint(line.a)||!validPoint(line.b)||distance(line.a,line.b)<.005)throw new Error("寸法線の端点が不正です。");
      const item={a:[...line.a],b:[...line.b]};
      if(line.link){
        const object=objects.find(o=>o.id===line.link.id);
        if(!object||typeof line.link.field!=="string"||!Object.hasOwn(schema[object.kind].fields,line.link.field))throw new Error("寸法線の参照先がありません。");
        item.link={id:object.id,field:line.link.field};
      }
      return item;
    });
  }
  function checkSize(photo) {
    if(!photo||![photo.width,photo.height].every(n=>Number.isInteger(n)&&n>=1&&n<=1600))throw new Error("写真の大きさが不正です。");
  }
  function checkSrc(src) {
    if(typeof src!=="string"||src.length>LIMIT.src||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src))throw new Error("バックアップ内の写真が不正です。");
    return src;
  }
  // 端末に保存した 1 現場の記録（写真の中身は別に置く）
  function checkSite(raw) {
    if(raw?.version!==2||!validId(raw.id)||!(raw.date===""||validDate(raw.date)))throw new Error("対応する形式のバックアップを選んでください。");
    if(!Array.isArray(raw.photos)||raw.photos.length>LIMIT.photos)throw new Error("写真の一覧が不正です。");
    const objects=checkObjects(raw.objects), seen=new Set();
    const photos=raw.photos.map(photo=>{
      checkSize(photo);
      if(!validId(photo.id)||seen.has(photo.id))throw new Error("写真の識別番号が不正です。");
      seen.add(photo.id);
      return {id:photo.id,name:cleanName(photo.name),width:photo.width,height:photo.height,lines:checkLines(photo.lines,objects)};
    });
    const checked={version:2,id:raw.id,name:cleanName(raw.name)||UNNAMED,date:raw.date,
      updated:Number.isFinite(raw.updated)?raw.updated:Date.now(),objects,photos};
    // seq＝これまでに使った一番大きい番号（削除した部材の番号を別の部材に使わないため）
    if(raw.seq!==undefined){
      if(!raw.seq||typeof raw.seq!=="object")throw new Error("部材の番号の記録が不正です。");
      checked.seq={};
      for(const kind of ["column","beam"]){
        const n=raw.seq[kind];
        if(n===undefined)continue;
        if(!Number.isInteger(n)||n<0||n>999)throw new Error("部材の番号の記録が不正です。");
        checked.seq[kind]=n;
      }
    }
    return checked;
  }
  // バックアップ（旧版の version 1 も読む）→ {site, images}。写真の番号は付け直し、今ある写真とぶつけない。
  function readBackup(raw) {
    let site;
    const sources=[];
    if(raw?.version===1){
      site=newSite("","");
      site.objects=checkObjects(raw.objects);
      if(!Array.isArray(raw.lines)||(raw.lines.length&&!raw.photo))throw new Error("写真の寸法線が不正です。");
      if(raw.photo!==null&&raw.photo!==undefined){
        checkSize(raw.photo);
        sources.push(checkSrc(raw.photo.src));
        site.photos=[{id:uid(),name:"",width:raw.photo.width,height:raw.photo.height,lines:checkLines(raw.lines,site.objects)}];
      }
    } else {
      site=checkSite(raw);
      raw.photos.forEach(photo=>sources.push(checkSrc(photo.src)));
    }
    const images=new Map();
    site.photos.forEach((photo,i)=>{photo.id=uid();images.set(photo.id,sources[i]);});
    return {site,images};
  }
  function toBackup(site,images) {
    return {...site,photos:site.photos.map(photo=>{
      const src=images.get(photo.id);
      if(!src)throw new Error(`${photoTitle(site,photo)}を読み出せないため、バックアップを作れません。`);
      return {...photo,src};
    })};
  }

  // ---- 部材
  function nextId(site,kind) {
    const prefix=schema[kind].prefix;
    const used=new Set(site.objects.filter(o=>o.kind===kind).map(o=>Number(o.id.slice(1))));
    let n=Math.max(0,site.seq?.[kind]??0,...used)+1;
    if(n>999){n=1;while(used.has(n))n++;}
    return prefix+n;
  }
  // 部材を外す。写真の線は残し、その部材への割り当てだけを解く。
  function removeObject(site,id) {
    if(id==="R1")throw new Error("室内 R1 は削除できません。");
    const target=site.objects.find(o=>o.id===id);
    if(!target)return;
    site.seq={...site.seq,[target.kind]:Math.max(site.seq?.[target.kind]??0,Number(id.slice(1)))};
    site.objects=site.objects.filter(o=>o.id!==id);
    for(const photo of site.photos)for(const line of photo.lines)if(line.link?.id===id)delete line.link;
  }
  function photoTitle(site,photo) {
    const n=site.photos.indexOf(photo)+1;
    return photo.name?`写真${n} ${photo.name}`:`写真${n}`;
  }

  // メートルで打った疑いがある値。止めずに尋ねるだけで、値は変えない（境目は目安。要確認）。
  function doubtful(object,key) {
    const value=object.dims[key];
    return value!==undefined&&value<(object.kind==="room"?100:30);
  }

  // ---- 平面図
  function planGeometry(site) {
    const {width,depth}=site.objects.find(o=>o.id==="R1").dims;
    if(!width||!depth)return {x:61,y:57,w:246,h:182};
    const scale=Math.min(246/width,182/depth);
    const w=width*scale,h=depth*scale;
    return {x:61+(246-w)/2,y:57+(182-h)/2,w,h};
  }
  // 部材が平面で占める横・縦の実寸。梁は向きで長さと幅が入れ替わる。
  function footprint(object) {
    if(object.kind==="column")return [object.dims.width,object.dims.depth];
    const along=object.dims.length, across=object.dims.width;
    return object.dir==="v"?[across,along]:[along,across];
  }
  function planSvg(site,{selected="",caption=false}={}) {
    const {x,y,w,h}=planGeometry(site);
    const {width,depth}=site.objects.find(o=>o.id==="R1").dims;
    const placed=site.objects.filter(o=>o.point).map(o=>{
      const [a,b]=o.point, cx=x+a*w, cy=y+b*h;
      const [realWidth,realDepth]=footprint(o);
      const [defaultW,defaultH]=o.dir==="v"?[16,22]:[22,16];
      const sw=width&&realWidth?realWidth/width*w:defaultW, sh=depth&&realDepth?realDepth/depth*h:defaultH;
      const fits=sw<=w&&sh<=h&&cx-sw/2>=x-.01&&cx+sw/2<=x+w+.01&&cy-sh/2>=y-.01&&cy+sh/2<=y+h+.01;
      const dashed=o.kind==="beam"||!realWidth||!realDepth||!width||!depth;
      const color=o.id===selected?"#127752":"#405d50";
      const mark=fits
        ? `<rect x="${cx-sw/2}" y="${cy-sh/2}" width="${sw}" height="${sh}" fill="#ccded3" stroke="${color}" stroke-width="1.6" ${dashed?'stroke-dasharray="4 3"':""}/>`
        : `<circle cx="${cx}" cy="${cy}" r="4" fill="#a34d27"/>`;
      return `${mark}<text x="${cx}" y="${Math.max(52,cy-7)}" fill="#173828" text-anchor="middle">${o.id}${fits?"":" ※"}</text>`;
    }).join("");
    const height=caption?312:290;
    return `<svg class="plan" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 ${height}" role="img" aria-label="室内と部材の記録用平面図">
      <rect width="360" height="${height}" fill="#eff4ef"/>
      <g font-family="sans-serif" font-size="15" fill="#162c22">
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#f9fcf9" stroke="#215c3f" stroke-width="2"/>
        <path d="M${x} ${y-6}V${y-17} M${x+w} ${y-6}V${y-17} M${x} ${y-15}H${x+w} M${x-6} ${y}H${x-23} M${x-6} ${y+h}H${x-23} M${x-21} ${y}V${y+h}" fill="none" stroke="#527765"/>
        <text x="${x+w/2}" y="${y-27}" text-anchor="middle">${print(width)}</text>
        <text x="${x-35}" y="${y+h/2}" text-anchor="middle" transform="rotate(-90 ${x-35} ${y+h/2})">${print(depth)}</text>
        ${placed}
        <text x="180" y="269" text-anchor="middle" font-size="14">${width&&depth?"室内比率を反映 · 部材位置は参考":"内法幅・奥行を入力すると縦横比を反映"}</text>
        ${caption?`<text x="180" y="295" text-anchor="middle" font-size="11">${escape(site.name)} · 測定日 ${printDate(site.date)}</text>`:""}
      </g>
    </svg>`;
  }

  // ---- 書き出し
  // 表計算ソフトが式として実行しないよう、= + - @ で始まる文字には ' を付ける（数値はそのまま）。
  const cell = (value) => {
    const text=typeof value==="string"&&/^[=+\-@\t]/.test(value)?"'"+value:String(value);
    return '"'+text.replaceAll('"','""')+'"';
  };
  function csv(site) {
    const rows=[["現場","測定日","ID","種別","測定項目","実測値(mm)","入力元"]];
    for(const o of site.objects)for(const [key,value] of Object.entries(o.dims)){
      rows.push([site.name,site.date,o.id,schema[o.kind].title,fieldTitle(o,key),value,"手入力"]);
    }
    return rows.map(row=>row.map(cell).join(",")).join("\r\n")+"\r\n";
  }
  function fileName(site,label,ext) {
    const safe=(text)=>text.replace(/[\\/:*?"<>|\s.]+/g,"_").replace(/^_+|_+$/g,"")||"現場";
    return `${safe(site.name)}_${site.date||"日付なし"}_${safe(label)}.${ext}`;
  }

  const Model={schema,LIMIT,UNNAMED,print,printDate,escape,validValue,validPoint,validDate,distance,cleanName,title,fieldTitle,uid,today,newSite,
    checkSite,readBackup,toBackup,nextId,removeObject,doubtful,photoTitle,planGeometry,footprint,planSvg,csv,fileName};
  if(typeof module!=="undefined"&&module.exports)module.exports=Model;
  else root.Model=Model;
})(globalThis);
