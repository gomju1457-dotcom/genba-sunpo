"use strict";
(() => {
  const {schema,LIMIT,print,printDate,escape,validValue,validPoint,distance,title,fieldTitle,photoTitle}=Model;
  const main=document.querySelector("#view");
  const status=document.querySelector("#status");
  const error=document.querySelector("#error");
  const heading=document.querySelector("#site-name");
  const FAILED="端末に保存できません。「出力」からバックアップ (JSON) を保存してください。";
  // site＝開いている現場、images＝その現場の写真の中身、sites＝一覧に出す要約、memory＝端末に保存できないときの置き場
  let site=Model.newSite(), images=new Map(), usable=false, unsaved=false, revision=0, saving=Promise.resolve();
  const sites=new Map(), memory=new Map();
  let view="plan", selected="R1", photoIndex=0, selectedLine=0;
  let show={h:true,v:true,d:true}, marking=null, busy=false, stopped=false;
  // guides＝見せている線の候補（まだ寸法線ではない）、snapping＝角・辺に吸い付けるか、found＝写真ごとの直線さがしの結果
  // guidesFor＝候補を出した写真、grabbed＝両端の丸を出している線（線を選ぶか引くまでは出さない）、dragging＝指で動かしている最中の操作
  let guides=null, guidesFor="", guideNote="", snapping=true, grabbed=null, dragging=null, stageWidth=340;
  const dropGuides=()=>{guides=null;guideNote="";};
  const found=new Map();
  // 写真の線の操作を 1 つずつ戻すための控え（端末には残さない）
  let undo=[];
  const snapshot=(target)=>({id:target.id,lines:JSON.stringify(target.lines)});
  const remember=(shot=snapshot(photo()))=>{undo.push(shot);if(undo.length>50)undo.shift();};
  const get=(id) => site.objects.find(object=>object.id===id);
  const photo=() => site.photos[photoIndex];
  const report=(message="") => {error.textContent=message;error.hidden=!message;};

  function summarize(target) {
    sites.set(target.id,{id:target.id,name:target.name,date:target.date,updated:target.updated,objects:target.objects.length,photos:target.photos.length});
  }
  function showHeading() {heading.textContent=`${site.name} · 測定日 ${printDate(site.date)}`;}
  // 保存の結果を画面に出す。成功したかどうかを返す。
  function track(work) {
    const current=++revision, owner=site;
    site.updated=Date.now();
    summarize(site);
    showHeading();
    if(!usable){memory.set(site.id,{site,images});status.textContent=FAILED;return Promise.resolve(false);}
    status.textContent="端末内に保存中…";
    const task=work().then(()=>true,()=>false).then(ok=>{
      if(current===revision){
        unsaved=!ok;
        if(ok)pruneDrafts(owner);
        status.textContent=ok?"端末内に保存済み":FAILED;
      }
      return ok;
    });
    saving=Promise.all([saving,task]);
    return task;
  }
  function persist() {return track(()=>Store.save(site));}
  // 現場を切り替える・復元する・更新する前に呼ぶ。保存できていない変更があれば 1 回やり直し、だめなら止める。
  async function settle() {
    await saving;
    if(!usable||!unsaved)return;
    if(await persist())return;
    // 保存できないままでも行き止まりにしない。消える物を見せて、人が選ぶ。
    if(!confirm("この現場に、端末へ保存できていない変更があります。このまま進むと、その変更は消えます。\n先に「出力」でバックアップ (JSON) を保存しましたか？（OK で進みます）"))throw new Error("止めました。「出力」からバックアップ (JSON) を保存してから、もう一度操作してください。");
    unsaved=false;
  }

  function setSite(next,nextImages) {
    site=next;images=nextImages;
    selected="R1";photoIndex=0;selectedLine=0;marking=null;grabbed=null;dropGuides();found.clear();undo=[];
    summarize(site);
    showHeading();
    showDrafts();
    if(usable)Store.setLast(site.id).catch(()=>{});
  }
  async function openSite(id) {
    await saving;
    if(!usable){
      const kept=memory.get(id);
      if(!kept)throw new Error("この現場の記録を読み出せません。");
      setSite(kept.site,kept.images);
      return;
    }
    const next=Model.checkSite(await Store.site(id));
    setSite(next,await Store.images(id));
    unsaved=false;
    status.textContent="端末内に保存済み";
  }

  function planView() {
    const object=get(selected);
    const fields=Object.entries(schema[object.kind].fields).map(([key,label])=>`<label class="field">${label} (mm)
      <input type="number" inputmode="decimal" min="0.001" max="1000000" step="0.001" class="${Model.doubtful(object,key)?"doubt":""}" name="${key}" value="${object.dims[key]??""}" placeholder="未測"></label>`).join("");
    return `<div class="layout">
      <section class="panel"><h2>平面図</h2>${Model.planSvg(site,{selected})}
        <div class="select-list" aria-label="室内と部材">${site.objects.map(o=>`<button type="button" data-object="${o.id}" aria-pressed="${o.id===selected}">${title(o)}</button>`).join("")}</div>
        <div class="actions"><button type="button" data-add="column">柱を追加</button><button type="button" data-add="beam">梁を追加</button></div>
        <p class="hint">梁は点線。※は部材の外形が室内枠から出る配置です。</p>
      </section>
      <section class="panel"><h2>${title(object)}の寸法</h2>
        <p class="hint">${object.kind==="room"?"壁の内側を測って入力してください。":"見えている部材の外側を測って入力してください。"} GLM 80 の実測値を手入力します。</p>
        <form id="dims" class="panel-fields" data-id="${object.id}" novalidate><div class="fields">${fields}</div><p class="hint ${unitDoubt(object)?"doubt":""}" id="unit-hint">${unitHint(object)}</p><button class="primary" type="submit">寸法を保存</button></form>
        ${object.kind==="beam"?`<div class="actions" role="group" aria-label="梁の向き">${[["h","横向き"],["v","縦向き"]].map(([key,label])=>`<button type="button" data-dir="${key}" aria-pressed="${(object.dir||"h")===key}">梁を${label}</button>`).join("")}</div>`:""}
        ${object.kind==="room"?"":`<button type="button" id="place" aria-pressed="${marking==="plan"}">${marking==="plan"?"配置を中止":"平面図で位置を指定"}</button>
        <p class="hint">図の中で部材の中心をタップします。位置は参考です。</p>`}
        <button type="button" id="linked">写真でこの対象を選択</button>
        ${object.kind==="room"?"":`<button type="button" class="danger" id="delete-object">${title(object)} を削除</button>`}
      </section>
    </div>`;
  }

  function siteView() {
    const list=[...sites.values()].sort((a,b)=>b.updated-a.updated);
    return `<div class="layout">
      <section class="panel"><h2>現場の一覧</h2>
        <div class="site-list">${list.map(o=>`<button type="button" data-site="${o.id}" aria-pressed="${o.id===site.id}" ${o.broken||busy?"disabled":""}><strong>${escape(o.name)}</strong><span>${o.broken?"この記録は読み取れません（消していません）":`測定日 ${printDate(o.date)} · 部材 ${o.objects} · 写真 ${o.photos}`}</span></button>`).join("")}</div>
        <form id="new-site" class="panel-fields"><label class="field">新しい現場の名前
          <input name="name" maxlength="${LIMIT.name}" placeholder="例 本社ビル 3階" autocomplete="off"></label>
          <button class="primary" type="submit" ${busy?"disabled":""}>現場を追加</button></form>
      </section>
      <section class="panel"><h2>開いている現場</h2>
        <form id="site-form" class="panel-fields" data-id="${site.id}" novalidate>
          <label class="field">現場名<input name="name" maxlength="${LIMIT.name}" value="${escape(site.name)}" autocomplete="off"></label>
          <label class="field">測定日<input type="date" name="date" value="${site.date}"></label>
        </form>
        <p class="hint">記録はこの端末の中だけにあります。削除や機種変更の前に「出力」でバックアップ (JSON) を保存してください。</p>
        <button type="button" class="danger" id="delete-site" ${busy?"disabled":""}>この現場を削除</button>
      </section>
    </div>`;
  }

  function axis(line) {
    const {width,height}=photo();
    const dx=Math.abs(line.a[0]-line.b[0])*width,dy=Math.abs(line.a[1]-line.b[1])*height;
    if (dx>dy*2.5) return "h";
    if (dy>dx*2.5) return "v";
    return "d";
  }
  const axisChecks=()=>`<div class="row">${[["h","横"],["v","縦"],["d","斜め"]].map(([key,label])=>`<label class="check"><input type="checkbox" data-axis="${key}" ${show[key]?"checked":""}>${label}</label>`).join("")}</div>`;
  function attachAxis() {
    main.querySelectorAll("[data-axis]").forEach(input=>input.onchange=()=>{commitPhotoName();show[input.dataset.axis]=input.checked;render();find(`[data-axis="${input.dataset.axis}"]`)?.focus();});
  }
  function photoView() {
    const current=photo(), src=current&&images.get(current.id), all=current?.lines||[];
    const line=all[selectedLine];
    if(guides&&guidesFor!==current?.id)dropGuides();
    const full=site.photos.length>=LIMIT.photos;
    const fields=site.objects.flatMap(o=>Object.entries(schema[o.kind].fields).map(([key,label])=>{
      const value=`${o.id}:${key}`;
      const isSelected=line?.link ? line.link.id===o.id&&line.link.field===key : false;
      return `<option value="${value}" data-id="${o.id}" ${isSelected?"selected":""}>${title(o)} · ${label}　${print(o.dims[key])}</option>`;
    })).join("");
    return `<div class="layout">
      <section class="panel"><h2>写真 ${site.photos.length} 枚</h2>
        <div class="actions">
          <label class="file">撮影する<input id="camera" aria-label="撮影する" type="file" accept="image/*" capture="environment" ${busy||full?"disabled":""}></label>
          <label class="file">写真を選ぶ<input id="photo-file" aria-label="写真を選ぶ" type="file" accept="image/*" multiple ${busy||full?"disabled":""}></label>
        </div>
        ${full?`<p class="hint">写真は 1 現場 ${LIMIT.photos} 枚までです。</p>`:""}
        ${site.photos.length>1?`<div class="select-list" aria-label="写真の一覧">${site.photos.map((o,i)=>`<button type="button" data-photo="${i}" aria-pressed="${i===photoIndex}" ${busy?"disabled":""}>${escape(photoTitle(site,o))}</button>`).join("")}</div>`:""}
        ${src?`<div class="photo-stage ${marking?"is-marking":""}"><img width="${current.width}" height="${current.height}" src="${src}" alt="現場写真" draggable="false"><svg id="overlay" role="img" aria-label="写真に重ねた寸法線"></svg>${line&&line===grabbed&&!marking&&!busy?'<div class="handle" data-end="a" role="button" aria-label="始点を動かす"></div><div class="handle" data-end="b" role="button" aria-label="終点を動かす"></div>':""}<canvas class="loupe" width="264" height="264" hidden></canvas></div>`:`<div class="placeholder">${current?"この写真は読み出せません":"現場写真を撮るか選んでください"}</div>`}
        ${src?`${axisChecks()}
        <div class="actions"><button id="mark" class="${marking?"":"primary"}" type="button" ${busy?"disabled":""}>${marking?"作図を中止":"2点で寸法線を引く"}</button><button id="suggest" type="button" aria-pressed="${Boolean(guides)}" ${busy?"disabled":""}>${guides?"線の候補を隠す":"線の候補を見る"}</button></div>
        <div class="row"><label class="check"><input type="checkbox" id="snap" ${snapping?"checked":""}>角・辺に吸い付ける</label><button type="button" id="undo" ${busy||!undo.some(o=>o.id===current.id)?"disabled":""}>線を 1 つ戻す</button></div>`:""}
        <p class="hint" id="photo-hint" role="status">${marking?(marking.first?"終点を押さえたまま動かし、離した所に決まります。":"始点を押さえたまま動かし、離した所に決まります。拡大して見えます。"):guides?(guideNote||"水色の線を押すと寸法線になります。"):line&&line===grabbed?"丸い端を押さえて動かすと直せます（割り当ては残ります）。":line?"線か名札を押すと選べて、両端を動かせます。":"「2点で寸法線を引く」で始点と終点を決めます。"}</p>
        <p class="hint">線は写真の上の目印です。長さは、測った実測値を割り当てると出ます。</p>
        ${current?`<label class="field">写真の名前<input id="photo-name" data-id="${current.id}" maxlength="${LIMIT.name}" value="${escape(current.name)}" placeholder="例 入口側" autocomplete="off"></label>
        <button type="button" class="danger" id="delete-photo" ${busy?"disabled":""}>この写真を削除</button>`:""}
      </section>
      <section class="panel"><h2>寸法線と実測値</h2>
        ${line?`<label class="field">寸法線<select id="line-select" ${busy?"disabled":""}>${all.map((l,i)=>`<option value="${i}" ${i===selectedLine?"selected":""}>寸法線 ${i+1} · ${l.link?"割当済み":"未割当"}</option>`).join("")}</select></label>
        <label class="field">測定対象<select id="line-target" ${busy?"disabled":""}><option value="">選択してください</option>${fields}</select></label>
        <button class="primary" type="button" id="link-line" ${busy?"disabled":""}>寸法線に割り当てる</button>
        <div class="actions"><button type="button" id="edit-line" ${busy?"disabled":""}>2点で引き直す</button><button type="button" id="delete-line" ${busy?"disabled":""}>この線を外す</button></div>
        <p class="hint">引き直すと割り当てが解除されます。入力した実測値は平面図に残ります。</p>`:`<p class="hint">寸法線を引くと、ここで測定対象を割り当てられます。</p>`}
      </section>
    </div>`;
  }

  // 寸法線の置き方：両端に止めの印、名札は線の中ほど（ほかの名札と重ならない所）。W×H の上での位置を返す。
  function layoutLines(target,W,H,k,measure,always=-1) {
    const boxes=[];
    return target.lines.map((line,i)=>({line,i})).filter(({line,i})=>i===always||show[axis(line)]).map(({line,i})=>{
      const x1=line.a[0]*W,y1=line.a[1]*H,x2=line.b[0]*W,y2=line.b[1]*H,L=Math.hypot(x2-x1,y2-y1)||1;
      const nx=-(y2-y1)/L,ny=(x2-x1)/L;
      const value=line.link?get(line.link.id)?.dims[line.link.field]:undefined;
      const text=`${i+1} · ${print(value)}`, w=measure(text)+14*k, h=24*k;
      let box=null;
      place: for(const side of [-1,1])for(const t of [.5,.35,.65,.22,.78]){
        const off=side*(Math.abs(nx)*w/2+Math.abs(ny)*h/2+5*k);
        const cx=Math.min(W-w/2-2*k,Math.max(w/2+2*k,x1+(x2-x1)*t+nx*off)),cy=Math.min(H-h/2-2*k,Math.max(h/2+2*k,y1+(y2-y1)*t+ny*off));
        const next={x:cx-w/2,y:cy-h/2,w,h};
        const clash=boxes.some(o=>next.x<o.x+o.w&&o.x<next.x+next.w&&next.y<o.y+o.h&&o.y<next.y+next.h);
        if(!box)box=next;
        if(!clash){box=next;break place;}
      }
      boxes.push(box);
      return {i,x1,y1,x2,y2,nx,ny,value,text,box};
    });
  }
  const ruler=document.createElement("canvas").getContext("2d");
  const measureText=(text,size)=>{if(!ruler)return text.length*size*.8;ruler.font=`600 ${size}px sans-serif`;return ruler.measureText(text).width;};
  function stageSize() {
    const stage=find(".photo-stage");
    if(stage?.clientWidth)stageWidth=stage.clientWidth;
    return {stage,W:stage?.clientWidth||360,H:stage?.clientHeight||Math.round(360*photo().height/photo().width)};
  }
  // 重ねる線だけを描き直す（指で動かしている間は、画面全体を作り直さない）
  function drawOverlay(active) {
    const svg=find("#overlay"), target=photo();
    if(!svg||!target)return;
    const {W,H}=stageSize();
    svg.setAttribute("viewBox",`0 0 ${W} ${H}`);
    const bar=(x,y,o,c,w)=>`<line x1="${x-o.nx*7}" y1="${y-o.ny*7}" x2="${x+o.nx*7}" y2="${y+o.ny*7}" stroke="${c}" stroke-width="${w}"/>`;
    // 端を動かしている間は、記録は変えず、仮の位置で描くだけ
    const moving=active?.end?selectedLine:-1;
    const shown=moving<0?target:{...target,lines:target.lines.map((o,i)=>i===moving?{...o,[active.end]:active.point}:o)};
    const lines=layoutLines(shown,W,H,1,text=>measureText(text,14),moving).map(o=>{
      const color=selectedLine===o.i?"#ffdd79":"#a8f2ce";
      const path=(c,w,dash)=>`<line x1="${o.x1}" y1="${o.y1}" x2="${o.x2}" y2="${o.y2}" stroke="${c}" stroke-width="${w}" ${dash?'stroke-dasharray="6 4"':""}/>`;
      return `<g data-line="${o.i}">${path("#132a20",5)}${bar(o.x1,o.y1,o,"#132a20",5)}${bar(o.x2,o.y2,o,"#132a20",5)}${path(color,2,o.value===undefined)}${bar(o.x1,o.y1,o,color,2)}${bar(o.x2,o.y2,o,color,2)}<rect x="${o.box.x}" y="${o.box.y}" width="${o.box.w}" height="${o.box.h}" rx="6" fill="#132a20" fill-opacity=".86"/><text x="${o.box.x+o.box.w/2}" y="${o.box.y+o.box.h/2+5}" text-anchor="middle" fill="white" font-size="14" font-weight="600" font-family="sans-serif">${o.text}</text></g>`;
    }).join("");
    const hints=(guides||[]).map((g,n)=>`<g data-guide="${n}"><line x1="${g.a[0]*W}" y1="${g.a[1]*H}" x2="${g.b[0]*W}" y2="${g.b[1]*H}" stroke="#06303b" stroke-width="4" stroke-opacity=".6"/><line x1="${g.a[0]*W}" y1="${g.a[1]*H}" x2="${g.b[0]*W}" y2="${g.b[1]*H}" stroke="#4fe0ff" stroke-width="2"/></g>`).join("");
    const dot=(q,kind)=>`<circle cx="${q[0]*W}" cy="${q[1]*H}" r="${kind==="corner"?9:7}" fill="none" stroke="#132a20" stroke-width="5"/><circle cx="${q[0]*W}" cy="${q[1]*H}" r="${kind==="corner"?9:7}" fill="none" stroke="${kind?"#4fe0ff":"#ffdd79"}" stroke-width="2.5"/>`;
    let draft="";
    if(marking?.first){
      draft+=dot(marking.first);
      if(active?.point)draft+=`<line x1="${marking.first[0]*W}" y1="${marking.first[1]*H}" x2="${active.point[0]*W}" y2="${active.point[1]*H}" stroke="#ffdd79" stroke-width="2" stroke-dasharray="3 3"/>`;
    }
    if(active?.point)draft+=dot(active.point,active.kind);
    svg.innerHTML=lines+hints+draft;
    const line=shown.lines[selectedLine];
    main.querySelectorAll(".handle").forEach(handle=>{
      const q=line?.[handle.dataset.end];
      handle.hidden=!q||moving<0&&!show[axis(line)];
      if(q){handle.style.left=`${q[0]*W}px`;handle.style.top=`${q[1]*H}px`;}
    });
  }
  // 指の下は見えないので、少し離れた所に拡大して見せる
  function showLoupe(active) {
    const loupe=find(".loupe"), img=find(".photo-stage img");
    if(!loupe||!img)return;
    if(!active){loupe.hidden=true;return;}
    const {W,H}=stageSize(), size=132, zoom=3, c=loupe.getContext("2d");
    const x=active.point[0]*W,y=active.point[1]*H, kx=img.naturalWidth/W, half=size/zoom/2;
    loupe.hidden=false;
    loupe.style.left=`${Math.min(W-size-4,Math.max(4,x-size/2))}px`;
    loupe.style.top=`${y-size-46>4?y-size-46:Math.min(H-size-4,y+46)}px`;
    c.fillStyle="#24352d";c.fillRect(0,0,264,264);
    c.imageSmoothingEnabled=true;
    c.drawImage(img,(x-half)*kx,(y-half)*kx,half*2*kx,half*2*kx,0,0,264,264);
    c.lineWidth=3;c.strokeStyle=active.kind?"#4fe0ff":"#ffdd79";
    c.beginPath();c.moveTo(132,96);c.lineTo(132,126);c.moveTo(132,138);c.lineTo(132,168);c.moveTo(96,132);c.lineTo(126,132);c.moveTo(138,132);c.lineTo(168,132);c.stroke();
    if(active.kind){c.font="600 22px sans-serif";c.textAlign="center";c.fillStyle="#132a20cc";c.fillRect(96,226,72,30);c.fillStyle="#4fe0ff";c.fillText(active.kind==="corner"?"角":"辺",132,249);}
  }
  function undoLines() {
    const target=photo(), n=undo.map(o=>o.id).lastIndexOf(target?.id);
    if(busy||n<0)return;
    const [shot]=undo.splice(n,1);
    commitPhotoName();
    target.lines=JSON.parse(shot.lines);
    // 戻す間に部材が消されていたら、割り当てだけ外す
    for(const line of target.lines)if(line.link&&!get(line.link.id))delete line.link;
    selectedLine=Math.max(0,Math.min(selectedLine,target.lines.length-1));
    marking=null;report();persist();render();
  }
  const holdsTouch=(event)=>view==="photo"&&!stopped&&event.target.closest?.(marking?".photo-stage":".handle");
  for(const type of ["touchstart","touchmove"])main.addEventListener(type,event=>{
    if(event.touches.length===1&&holdsTouch(event)&&event.cancelable)event.preventDefault();
  },{passive:false});
  async function analyzed(target) {
    const id=target.id;
    if(!found.has(id)){
      const entry={data:null};
      entry.task=PhotoTools.analyze({...target,src:images.get(id)}).then(data=>entry.data=data,e=>{if(found.get(id)===entry)found.delete(id);throw e;});
      found.set(id,entry);
    }
    return found.get(id).task;
  }
  // 指の位置（画面）→ 写真の 0〜1。吸い付きは画面で角 14px・辺 10px 以内（広いと隣の線に付く）。
  function locate(event,offset=[0,0]) {
    const {stage,W,H}=stageSize(), box=stage.getBoundingClientRect();
    const clamp=(v)=>Math.min(1,Math.max(0,v));
    const raw=[clamp((event.clientX+offset[0]-box.left)/box.width),clamp((event.clientY+offset[1]-box.top)/box.height)];
    const data=snapping?found.get(photo().id)?.data:null;
    return data?Lines.snap(data,raw,14/Math.max(W,H)):{point:raw,kind:null};
  }
  // 押さえて動かす間は見せるだけで、記録は変えない。離したら done。取り消し・2 本目の指・描き直しではなかったことにする。
  main.addEventListener("pointerdown",event=>{
    if(!dragging||event.pointerId===dragging.id)return;
    event.stopPropagation();
    dragging.cancel();
  },true);
  function drag(element,{done,grip,end}) {
    let offset=[0,0], from=[0,0], moved=false, mine=null;
    const stop=()=>{if(dragging===mine)dragging=null;mine=null;showLoupe(null);};
    const at=(event)=>({...locate(event,offset),end});
    element.onpointerdown=event=>{
      if(busy||dragging||event.button>0)return;
      event.preventDefault();
      mine=dragging={id:event.pointerId,cancel:()=>{stop();drawOverlay();}};
      try{element.setPointerCapture(event.pointerId);}catch{}
      from=[event.clientX,event.clientY];moved=false;
      offset=grip?grip(event):[0,0];
      if(grip)return;
      const active=at(event);drawOverlay(active);showLoupe(active);
    };
    element.onpointermove=event=>{
      if(event.pointerId!==mine?.id)return;
      if(!moved&&grip&&Math.hypot(event.clientX-from[0],event.clientY-from[1])<4)return;
      moved=true;
      const active=at(event);drawOverlay(active);showLoupe(active);
    };
    element.onpointerup=event=>{
      if(event.pointerId!==mine?.id)return;
      const {point}=at(event);
      stop();
      if(grip&&!moved){drawOverlay();return;}
      done(point);
    };
    element.onpointercancel=event=>{if(event.pointerId===mine?.id)mine.cancel();};
  }
  function attachStage() {
    const svg=find("#overlay");
    if(!svg)return;
    drawOverlay();
    const target=photo();
    // 吸い付きに使う直線を、裏で先に探しておく（間に合わなければ吸い付きなしで使える）
    analyzed(target).catch(()=>{});
    if(marking)drag(svg,{done:placePoint});
    else svg.onclick=event=>pickOnPhoto(event);
    main.querySelectorAll(".handle").forEach(handle=>{
      const end=handle.dataset.end, line=target.lines[selectedLine];
      if(!line)return;
      drag(handle,{
        end,
        grip:event=>{const r=handle.getBoundingClientRect();return [r.left+r.width/2-event.clientX,r.top+r.height/2-event.clientY];},
        done:point=>{
          if(!target.lines.includes(line))return;
          if(distance(point,line[end==="a"?"b":"a"])<.005)report("線が短すぎるので、元に戻しました。");
          else {remember(snapshot(target));line[end]=point;show[axis(line)]=true;report();persist();}
          commitPhotoName();render();
        }
      });
    });
  }
  // 線を押したら選ぶ。候補を押したら寸法線にする。
  function pickOnPhoto(event) {
    if(busy)return;
    const {stage,W,H}=stageSize(), box=stage.getBoundingClientRect();
    const x=(event.clientX-box.left)*W/box.width,y=(event.clientY-box.top)*H/box.height;
    const away=(o)=>{
      const x1=o.a[0]*W,y1=o.a[1]*H,dx=o.b[0]*W-x1,dy=o.b[1]*H-y1,t=Math.min(1,Math.max(0,((x-x1)*dx+(y-y1)*dy)/(dx*dx+dy*dy||1)));
      return Math.hypot(x-x1-dx*t,y-y1-dy*t);
    };
    const nearest=(list)=>list.map((o,i)=>({i,d:away(o)})).filter(o=>o.d<=18).sort((a,b)=>a.d-b.d)[0];
    const {lines}=photo();
    const tag=layoutLines(photo(),W,H,1,text=>measureText(text,14)).find(({box:q})=>x>=q.x-4&&x<=q.x+q.w+4&&y>=q.y-4&&y<=q.y+q.h+4);
    const line=tag?{i:tag.i,d:0}:nearest(lines.map(o=>show[axis(o)]?o:{a:[9,9],b:[9,9]})), guide=guides&&!tag?nearest(guides):null;
    if(guide&&(!line||guide.d<line.d)){
      if(lines.length>=LIMIT.lines){report(`寸法線は${LIMIT.lines}本まで登録できます。`);return;}
      remember();
      const [picked]=guides.splice(guide.i,1);
      selectedLine=lines.push({a:[...picked.a],b:[...picked.b]})-1;
      if(!guides.length)dropGuides();
      grabbed=lines[selectedLine];
      show[axis(picked)]=true;
      commitPhotoName();report();persist();render();
    } else if(line&&(line.i!==selectedLine||lines[line.i]!==grabbed)){
      commitPhotoName();selectedLine=line.i;grabbed=lines[line.i];report();render();
    }
  }

  function recordsView() {
    return `<div class="layout">
      <section class="panel"><h2>実測記録</h2>
        ${site.objects.map(o=>`<h3>${title(o)}</h3><dl>${Object.entries(schema[o.kind].fields).map(([k,label])=>`<dt>${label}</dt><dd class="${Model.doubtful(o,k)?"doubt":""}">${print(o.dims[k])}${Model.doubtful(o,k)?" ⚠":""}</dd>`).join("")}</dl>`).join("")}
        ${site.objects.some(unitDoubt)?'<p class="hint doubt">⚠ は小さすぎる値です。m で打っていないか確かめてください（2.650 m は 2650 mm）。</p>':""}
      </section>
      <section class="panel"><h2>ファイルに保存</h2>
        <button type="button" class="primary" id="json">この現場をバックアップ (JSON)</button>
        <button type="button" id="csv">実測値を書き出す (CSV)</button>
        <button type="button" id="svg">平面図を書き出す (SVG)</button>
        ${site.photos.length>1?`<label class="field">書き出す写真<select id="png-photo">${site.photos.map((o,i)=>`<option value="${i}" ${i===photoIndex?"selected":""}>${escape(photoTitle(site,o))}</option>`).join("")}</select></label>`:""}
        ${photo()?`<p class="hint">写真に出す線の向き</p>${axisChecks()}`:""}
        <button type="button" id="png" ${!photo()||busy?"disabled":""}>寸法入り写真を書き出す (PNG)</button>
        <label class="file">JSON バックアップから復元<input type="file" id="restore" aria-label="JSON バックアップから復元" accept=".json,application/json" ${busy?"disabled":""}></label>
        <p class="hint">JSON には写真と寸法線も含まれます。復元すると、今の記録は残したまま新しい現場として加わります。</p>
      </section>
    </div>`;
  }

  // 寸法欄を読む。空欄は未測。数として読めない文字や範囲外は invalid に入れ、保存済みの値は変えない。
  function readDims(form) {
    const object=get(form.dataset.id), dims={...object.dims}, invalid=[];
    for(const input of form.querySelectorAll("input")){
      const key=input.name;
      const bad=input.validity?.badInput || (input.value!==""&&!validValue(Number(input.value)));
      input.setAttribute("aria-invalid",String(Boolean(bad)));
      if(bad)invalid.push(`${title(object)}の${fieldTitle(object,key)}`);
      else if(input.value==="")delete dims[key];
      else dims[key]=Number(input.value);
    }
    return {object,dims,invalid};
  }
  const sameDims=(a,b)=>Object.keys({...a,...b}).every(key=>a[key]===b[key]);
  const rejected=(invalid)=>invalid.length?`${invalid.join("、")}は保存していません。0.001 ～ 1,000,000 mm を入力してください。`:"";
  // m で打った疑いがある値は、消えない形で欄と欄の下に出す（値は変えない）
  const unitDoubt=(object)=>Object.keys(object.dims).some(key=>Model.doubtful(object,key));
  const unitHint=(object)=>unitDoubt(object)?"⚠ m で打っていませんか（2.650 m は 2650 mm）":"例 2.650 m は 2650 mm";
  function showUnitHint() {
    const form=find("#dims"), hint=find("#unit-hint"), object=form&&get(form.dataset.id);
    if(!hint||!object)return;
    hint.textContent=unitHint(object);
    hint.classList.toggle("doubt",unitDoubt(object));
  }
  function markDoubts(form) {
    const object=get(form.dataset.id);
    for(const input of form.querySelectorAll("input"))input.classList.toggle("doubt",Model.doubtful(object,input.name));
  }
  // ---- 書きかけ（打っている途中でアプリが終わったときのため。実測値には勝手に入れない）
  function pruneDrafts(owner) {
    Drafts.drop(o=>{
      if(o.site!==owner.id)return false;
      const object=owner.objects.find(x=>x.id===o.object);
      return !object||!Object.hasOwn(schema[object.kind].fields,o.field)||object.dims[o.field]===Number(o.text);
    });
  }
  function noteDraft(input) {
    const object=get(input.form.dataset.id);
    if(input.value===""||Number(input.value)===object.dims[input.name])Drafts.drop(o=>o.site===site.id&&o.object===object.id&&o.field===input.name);
    else Drafts.set(site.id,object.id,input.name,input.value);
  }
  // 現場を開いたときに、前回の書きかけがあれば見せる。欄に戻すか捨てるかは人が選ぶ。
  function showDrafts() {
    const box=document.querySelector("#draft");
    pruneDrafts(site);
    const list=Drafts.list(site.id);
    box.hidden=!list.length;
    if(!list.length){box.textContent="";return;}
    box.innerHTML="<span>前回、打っている途中で終わった値があります。実測値には入れていません。</span>"+list.map((o,i)=>{
      const object=get(o.object);
      return `<div class="draft-item"><span>${escape(title(object))}の${escape(fieldTitle(object,o.field))}：書きかけ「${escape(o.text)}」（今の値 ${print(object.dims[o.field])}）</span>
        <span><button type="button" data-draft-use="${i}">欄に戻す</button> <button type="button" data-draft-drop="${i}">捨てる</button></span></div>`;
    }).join("");
    box.querySelectorAll("[data-draft-use]").forEach(button=>button.onclick=()=>{
      if(busy||stopped)return;
      const o=list[Number(button.dataset.draftUse)];
      const message=commitForms();
      view="plan";selected=o.object;marking=null;
      report(message);render();
      const input=find(`#dims [name="${o.field}"]`);
      input.value=o.text;
      input.focus();
      button.closest(".draft-item").remove();
      if(!box.querySelector(".draft-item"))box.hidden=true;
    });
    box.querySelectorAll("[data-draft-drop]").forEach(button=>button.onclick=()=>{
      const o=list[Number(button.dataset.draftDrop)];
      Drafts.drop(x=>x.site===o.site&&x.object===o.object&&x.field===o.field);
      button.closest(".draft-item").remove();
      if(!box.querySelector(".draft-item"))box.hidden=true;
    });
  }
  // 保存ボタンを押さずに別の画面・部材へ移っても入力を失わないよう、描き直す前に呼ぶ。
  function commitDims() {
    const form=find("#dims");
    if(!form)return "";
    const {object,dims,invalid}=readDims(form);
    // 数として読めない物は「保存していません」と知らせるので、書きかけにも残さない
    for(const input of form.querySelectorAll('[aria-invalid="true"]'))Drafts.drop(o=>o.site===site.id&&o.object===object.id&&o.field===input.name);
    if(!sameDims(object.dims,dims)){object.dims=dims;persist();}
    return rejected(invalid);
  }
  function commitSite() {
    const form=find("#site-form");
    if(!form||form.dataset.id!==site.id)return "";
    const name=Model.cleanName(form.elements.name.value)||Model.UNNAMED, date=form.elements.date.value;
    const bad=date!==""&&!Model.validDate(date);
    if(name!==site.name||!bad&&date!==site.date){
      site.name=name;
      if(!bad)site.date=date;
      persist();
    }
    return bad?"測定日は保存していません。正しい日付を入れてください。":"";
  }
  function commitPhotoName() {
    const input=find("#photo-name");
    const target=input&&site.photos.find(o=>o.id===input.dataset.id);
    if(!target)return;
    const name=Model.cleanName(input.value);
    if(name!==target.name){target.name=name;persist();}
  }
  // 描き直す前に必ず呼ぶ。保存できなかった欄があれば、その知らせを返す。
  function commitForms() {
    commitPhotoName();
    return [commitDims(),commitSite()].filter(Boolean).join(" ");
  }
  function navigate(next) {
    if (busy||stopped||main.getAttribute("aria-busy")==="true") return;
    const message=commitForms();
    marking=null;grabbed=null;
    view=next;
    report(message);
    render();
  }
  function render() {
    document.querySelectorAll("[data-view]").forEach(button=>{
      if(button.dataset.view===view)button.setAttribute("aria-current","page");
      else button.removeAttribute("aria-current");
    });
    if(stopped)return;
    dragging=null;
    main.inert=busy;
    if(view==="site")main.innerHTML=siteView();
    if(view==="plan")main.innerHTML=planView();
    if(view==="photo")main.innerHTML=photoView();
    if(view==="record")main.innerHTML=recordsView();
    attach();
  }
  const find=(selector)=>main.querySelector(selector);
  function click(selector,handler) {const button=find(selector); if(button)button.onclick=handler;}
  function change(selector,handler) {const input=find(selector); if(input)input.onchange=handler;}

  function refreshPlan() {
    const current=find(".plan");
    if(!current)return;
    current.outerHTML=Model.planSvg(site,{selected});
    attachPlan();
  }
  function attachPlan() {
    click(".plan",event=>{
      if(marking!=="plan")return;
      const svg=event.currentTarget, matrix=svg.getScreenCTM();
      if(!matrix)return;
      const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
      const {x,y,w,h}=Model.planGeometry(site), point=[(p.x-x)/w,(p.y-y)/h];
      if(!validPoint(point)){report("室内の枠の内側を選択してください。");return;}
      const message=commitDims();
      get(selected).point=point;marking=null;report(message);persist();render();
    });
  }
  function attach() {
    if (view==="site") {attachSite();return;}
    if (view==="plan") {
      main.querySelectorAll("[data-object]").forEach(btn=>btn.onclick=()=>{const message=commitDims();selected=btn.dataset.object;marking=null;report(message);render();});
      main.querySelectorAll("[data-add]").forEach(btn=>btn.onclick=()=>{
        const message=commitDims();
        if(site.objects.length>=LIMIT.objects){report(`部材は${LIMIT.objects-1}件まで登録できます。`);return;}
        const kind=btn.dataset.add, id=Model.nextId(site,kind);
        site.objects.push({kind,id,dims:{}}); selected=id; marking=null; persist(); report(message); render();
      });
      main.querySelectorAll("[data-dir]").forEach(btn=>btn.onclick=()=>{
        const message=commitDims(), object=get(selected);
        if(btn.dataset.dir==="v")object.dir="v"; else delete object.dir;
        report(message);persist();render();
      });
      click("#delete-object",()=>{
        commitDims();
        if(!confirm(`${title(get(selected))} を削除します。寸法と配置が消え、元に戻せません。写真の線は残り、割り当てだけ外れます。`)){render();return;}
        const gone=selected;
        Drafts.drop(o=>o.site===site.id&&o.object===gone);
        Model.removeObject(site,selected);
        selected="R1";marking=null;report();persist();render();
      });
      find("#dims").onsubmit=event=>{
        event.preventDefault();
        const {object,dims,invalid}=readDims(event.target);
        if(invalid.length){report(rejected(invalid));return;}
        object.dims=dims;report();persist();render();
      };
      find("#dims").oninput=event=>noteDraft(event.target);
      // 欄から離れたら取り込む。押しかけのボタンを作り直さないよう、平面図だけを差し替える。
      find("#dims").onchange=event=>{
        report(commitDims());
        refreshPlan();
        // 欄の色はその場で変える。文は、押している途中のボタンがずれないよう、少し後で変える。
        markDoubts(event.currentTarget);
        setTimeout(showUnitHint,400);
      };
      click("#place",()=>{const message=commitDims();marking=marking==="plan"?null:"plan";report(message);render();});
      attachPlan();
      click("#linked",()=>{
        // この部材を割り当てた線がある写真を、開いている写真から順に探す
        const order=[photoIndex,...site.photos.keys()];
        const found=order.find(n=>site.photos[n]?.lines.some(line=>line.link?.id===selected));
        const i=found===undefined?-1:site.photos[found].lines.findIndex(line=>line.link?.id===selected);
        const free=i<0?photo()?.lines.findIndex(line=>!line.link)??-1:-1;
        if(i>=0){photoIndex=found;selectedLine=i;}
        else if(free>=0)selectedLine=free;
        navigate("photo");
        const target=find("#line-target");
        if(free>=0&&target){
          const option=Array.from(target.options).find(o=>o.dataset.id===selected);
          if(option)target.value=option.value;
        }
      });
      return;
    }
    if (view==="photo") {
      change("#camera",takePhoto);
      change("#photo-file",takePhoto);
      change("#photo-name",()=>{
        commitPhotoName();
        const label=find(`[data-photo="${photoIndex}"]`);
        if(label)label.textContent=photoTitle(site,photo());
      });
      main.querySelectorAll("[data-photo]").forEach(btn=>btn.onclick=()=>{
        commitPhotoName();
        photoIndex=Number(btn.dataset.photo);selectedLine=0;marking=null;grabbed=null;dropGuides();report();render();
      });
      click("#delete-photo",()=>{
        commitPhotoName();
        const target=photo();
        if(!confirm(`${photoTitle(site,target)} を削除します。写真と、その上の寸法線が消え、元に戻せません。実測値は残ります。`))return;
        site.photos.splice(photoIndex,1);
        images.delete(target.id);found.delete(target.id);grabbed=null;dropGuides();
        photoIndex=Math.max(0,Math.min(photoIndex,site.photos.length-1));
        selectedLine=0;marking=null;report();
        track(()=>Store.removePhoto(site,target.id));
        render();
      });
      click("#suggest",()=>{
        if(guides){commitPhotoName();dropGuides();report();render();}
        else {marking=null;runAsync(showGuides);}
      });
      change("#snap",event=>{snapping=event.target.checked;});
      click("#undo",undoLines);
      attachStage();
      click("#mark",()=>{commitPhotoName();marking=marking?null:{first:null};dropGuides();report();render();});
      click("#edit-line",()=>{commitPhotoName();marking={first:null,replace:selectedLine};dropGuides();report();render();});
      click("#delete-line",()=>{
        commitPhotoName();
        const {lines}=photo();
        if(lines[selectedLine].link&&!confirm(`寸法線 ${selectedLine+1} を外します。実測値の割り当ても外れます（実測値は平面図に残ります）。`))return;
        remember();
        lines.splice(selectedLine,1);
        selectedLine=Math.max(0,Math.min(selectedLine,lines.length-1));
        marking=null;report();persist();render();
      });
      change("#line-select",event=>{commitPhotoName();selectedLine=Number(event.target.value);marking=null;grabbed=photo().lines[selectedLine];report();render();find("#line-select")?.focus();});
      attachAxis();
      click("#link-line",()=>{
        const value=find("#line-target").value;
        if(!value){report("測定対象を選んでください。");return;}
        const [id,field]=value.split(":");
        commitPhotoName();
        remember();
        photo().lines[selectedLine].link={id,field};marking=null;report();persist();render();
      });
      return;
    }
    click("#json",()=>{
      try {deliver(new Blob([JSON.stringify(Model.toBackup(site,images))],{type:"application/json"}),Model.fileName(site,"バックアップ","json"));}
      catch(e){report(e.message);}
    });
    click("#csv",()=>deliver(new Blob(["\uFEFF",Model.csv(site)],{type:"text/csv;charset=utf-8"}),Model.fileName(site,"実測","csv")));
    click("#svg",()=>deliver(new Blob([Model.planSvg(site,{caption:true})],{type:"image/svg+xml;charset=utf-8"}),Model.fileName(site,"平面図","svg")));
    change("#png-photo",event=>{photoIndex=Number(event.target.value);selectedLine=0;});
    attachAxis();
    click("#png",exportPhoto);
    change("#restore",restoreBackup);
  }

  function attachSite() {
    find("#site-form").onchange=()=>{
      report(commitSite());
      const label=find(`[data-site="${site.id}"]`);
      if(label){label.querySelector("strong").textContent=site.name;label.querySelector("span").textContent=`測定日 ${printDate(site.date)} · 部材 ${site.objects.length} · 写真 ${site.photos.length}`;}
    };
    find("#site-form").onsubmit=event=>{event.preventDefault();report(commitSite());render();};
    main.querySelectorAll("[data-site]").forEach(btn=>btn.onclick=()=>{
      const id=btn.dataset.site;
      if(id===site.id){navigate("plan");return;}
      runAsync(async()=>{await settle();await openSite(id);view="plan";});
    });
    find("#new-site").onsubmit=event=>{
      event.preventDefault();
      const name=event.target.elements.name.value;
      runAsync(async()=>{
        await settle();
        setSite(Model.newSite(name),new Map());
        persist();
        view="plan";
      });
    };
    click("#delete-site",()=>{
      commitForms();
      const target=site, values=site.objects.reduce((n,o)=>n+Object.keys(o.dims).length,0);
      if(!confirm(`「${target.name}」を削除します。実測値 ${values} 件と写真 ${target.photos.length} 枚がこの端末から消え、元に戻せません。`)){render();return;}
      runAsync(async()=>{
        await saving;
        if(usable)await Store.removeSite(target.id);
        unsaved=false;
        Drafts.drop(o=>o.site===target.id);
        memory.delete(target.id);
        sites.delete(target.id);
        const rest=[...sites.values()].filter(o=>!o.broken).sort((a,b)=>b.updated-a.updated)[0];
        if(rest)await openSite(rest.id);
        else {setSite(Model.newSite(),new Map());persist();}
        status.textContent="現場を削除しました";
      });
    });
  }

  async function runAsync(task) {
    if(busy)return;
    const message=commitForms();
    busy=true;
    report(message);
    render();
    try {await task();}
    catch(e){report(e.message||"処理できませんでした。");}
    finally{busy=false;commitPhotoName();render();}
  }
  function takePhoto(event) {
    const files=[...event.target.files];
    event.target.value="";
    if(!files.length)return;
    runAsync(async()=>{
      // 見えている写真は、全部終わるまで変えない（途中で変えると、別の写真の線を操作してしまう）
      let added=0, firstReason="";
      const failures=[];
      for(const file of files){
        if(site.photos.length>=LIMIT.photos){failures.push("上限");firstReason||=`写真は 1 現場 ${LIMIT.photos} 枚までです。`;continue;}
        let prepared;
        try {prepared=await PhotoTools.prepare(file);}
        catch(e){failures.push("読めない");firstReason||=e.message;continue;}
        const {src,width,height}=prepared;
        const item={id:Model.uid(),name:"",width,height,lines:[]};
        site.photos.push(item);
        images.set(item.id,src);
        const saved=await track(()=>Store.saveWith(site,[[item.id,src]]));
        if(!saved&&usable){
          // 写真の中身を置けなかったら、記録からも外して食い違いを残さない
          site.photos.splice(site.photos.indexOf(item),1);
          images.delete(item.id);
          persist();
          failures.push("保存できない");
          firstReason||="写真を端末に保存できません。空き容量を確認してください。";
          break;
        }
        added++;
      }
      if(added){photoIndex=site.photos.length-1;selectedLine=0;marking=null;grabbed=null;dropGuides();}
      if(added<files.length)report(files.length===1?firstReason:`${files.length} 枚のうち ${added} 枚を入れました。${files.length-added} 枚は入っていません。${firstReason}`);
    });
  }
  async function showGuides() {
    const current=photo();
    const list=Lines.candidates(await analyzed(current),12);
    const same=(g,l)=>Math.min(distance(g.a,l.a)+distance(g.b,l.b),distance(g.a,l.b)+distance(g.b,l.a))<.06;
    guidesFor=current.id;
    guides=list.filter(g=>!current.lines.some(l=>same(g,l)));
    guideNote=guides.length?"":"この写真では候補が見つかりません。2点で引いてください。";
  }
  function placePoint(point) {
    if(!marking||busy||!validPoint(point))return;
    commitPhotoName();
    const {lines}=photo();
    if(!marking.first){marking.first=point;report();render();return;}
    if(distance(marking.first,point)<.005){report("始点と離れた点を選んでください。");drawOverlay();return;}
    const line={a:marking.first,b:point};
    if(marking.replace!==undefined){remember();lines[marking.replace]=line;}
    else {
      if(lines.length>=LIMIT.lines){report(`寸法線は${LIMIT.lines}本まで登録できます。`);return;}
      remember();
      selectedLine=lines.push(line)-1;
    }
    grabbed=line;
    show[axis(line)]=true;
    marking=null;report();persist();render();
  }
  // iPhone では共有シートを開き、「"ファイル"に保存」・AirDrop・メールへ渡す。使えないときは普通のダウンロード。
  async function deliver(blob,name) {
    const file=new File([blob],name,{type:blob.type.split(";")[0]});
    if(matchMedia("(pointer: coarse)").matches&&navigator.canShare?.({files:[file]})){
      try {await navigator.share({files:[file]});offerShare(null);return;}
      catch(e){
        if(e.name==="AbortError")return;
        // 押してから時間がたつと（写真の書き出しなど）開けないことがある。作ったファイルを持っておき、押し直してもらう。
        if(["NotAllowedError","InvalidStateError"].includes(e.name)){offerShare({blob,name,file});return;}
      }
    }
    download(blob,name);
  }
  let waiting=null;
  function offerShare(item) {
    const box=document.querySelector("#share-again");
    waiting=item;
    box.hidden=!item;
    box.querySelector("span").textContent=item?`「${item.name}」はまだ保存していません。`:"";
  }
  document.querySelector("#share-again button").onclick=async()=>{
    const item=waiting;
    if(!item)return;
    offerShare(null);
    // ここでもだめなら行き止まりにせず、普通の保存に切り替える
    try {await navigator.share({files:[item.file]});}
    catch(e){if(e.name!=="AbortError")download(item.blob,item.name);}
  };
  function download(blob,name) {
    const url=URL.createObjectURL(blob),anchor=document.createElement("a");
    anchor.href=url;anchor.download=name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  function exportPhoto() {
    // 表示用のオーバーレイを同じ写真寸法で描画して PNG にする。
    const canvas=document.createElement("canvas");
    const {id,width,height}=photo(), src=images.get(id), name=Model.fileName(site,photoTitle(site,photo()),"png");
    if(!src){report("写真を読み出せませんでした。");return;}
    canvas.width=width;canvas.height=height;
    const context=canvas.getContext("2d");
    if(!context){report("画像を出力するメモリを確保できません。");return;}
    const image=new Image();
    const scale=width/stageWidth;
    const lines=layoutLines(photo(),width,height,scale,text=>measureText(text,14*scale));
    image.onload=()=>{
      context.drawImage(image,0,0,width,height);
      context.font=`600 ${14*scale}px sans-serif`;
      context.textAlign="center";
      const stroke=(x1,y1,x2,y2,color,w)=>{context.beginPath();context.moveTo(x1,y1);context.lineTo(x2,y2);context.strokeStyle=color;context.lineWidth=w*scale;context.stroke();};
      const bars=(o,color,w)=>{for(const [x,y] of [[o.x1,o.y1],[o.x2,o.y2]])stroke(x-o.nx*7*scale,y-o.ny*7*scale,x+o.nx*7*scale,y+o.ny*7*scale,color,w);};
      lines.forEach(o=>{
        stroke(o.x1,o.y1,o.x2,o.y2,"#132a20",5);bars(o,"#132a20",5);
        // 画面と同じく、実測値の無い線は破線
        if(o.value===undefined)context.setLineDash([6*scale,4*scale]);
        stroke(o.x1,o.y1,o.x2,o.y2,"#a8f2ce",2);
        context.setLineDash([]);
        bars(o,"#a8f2ce",2);
        context.fillStyle="rgba(19,42,32,.86)";
        context.fillRect(o.box.x,o.box.y,o.box.w,o.box.h);
        context.fillStyle="#ffffff";
        context.fillText(o.text,o.box.x+o.box.w/2,o.box.y+o.box.h/2+5*scale);
      });
      canvas.toBlob(blob=>{if(blob)deliver(blob,name);else report("写真を出力できませんでした。");},"image/png");
    };
    image.onerror=()=>report("写真を読み出せませんでした。");
    image.src=src;
  }
  function restoreBackup(event) {
    const file=event.target.files[0];
    event.target.value="";
    if(!file)return;
    runAsync(async()=>{
      if(file.size>100*1024*1024)throw new Error("バックアップファイルが大きすぎます。");
      let raw;
      try {raw=JSON.parse(await file.text());}
      catch {throw new Error("JSON ファイルを読み取れません。");}
      const next=Model.readBackup(raw);
      for(const item of next.site.photos){
        // decode() は画面が裏にあると終わらないことがあるので、読み込みの完了で見る。
        let image;
        try {image=await PhotoTools.image(next.images.get(item.id));}
        catch {throw new Error("バックアップ内の写真を読み取れません。");}
        if(image.naturalWidth!==item.width||image.naturalHeight!==item.height)throw new Error("写真のサイズ情報が一致しません。");
      }
      // 今ある現場は書き換えない。同じ現場があれば別の現場として加える。
      if(sites.has(next.site.id)){
        next.site.id=Model.uid();
        next.site.name=Model.cleanName(next.site.name.slice(0,LIMIT.name-4)+"（復元）");
      }
      await settle();
      const before=[site,images];
      setSite(next.site,next.images);
      const saved=await track(()=>Store.saveWith(site,[...images]));
      if(!saved&&usable){
        sites.delete(next.site.id);
        setSite(...before);
        throw new Error("バックアップを端末に保存できません。空き容量を確認してください。");
      }
      view="plan";
    });
  }

  document.querySelectorAll("[data-view]").forEach(button=>button.onclick=()=>navigate(button.dataset.view));
  // ---- 電波なしで開けるようにする（Mac の確認用サーバーでは古い部品が残ると困るので、?sw を付けたときだけ使う）
  // 準備ができたかどうかを見出しに出す（現場へ行く前に分かるように）。
  const offlineMark=document.querySelector("#offline"), offlineWarn=document.querySelector("#offline-warn");
  function showOffline(state,detail="") {
    offlineMark.dataset.state=state;
    offlineMark.textContent={ready:"電波なしで使えます",pending:"電波なしの準備中…",failed:"電波なしでは使えません",off:""}[state];
    offlineWarn.hidden=state!=="failed";
    offlineWarn.textContent=state==="failed"?`電波なしの準備ができていません。${detail}`:"";
  }
  // 部品が本当に端末に入っているかを見る（ブラウザが消すことがあるので、登録の有無だけで決めない）
  async function offlineReady() {
    const registration=await navigator.serviceWorker.getRegistration();
    if(!registration?.active)return false;
    for(const key of await caches.keys()){
      if(key.startsWith("genba-sunpo-")&&await (await caches.open(key)).match("./"))return true;
    }
    return false;
  }
  let installFailed=false;
  async function watchOffline() {
    showOffline("pending");
    for(let i=0;i<30&&!installFailed;i++){
      if(await offlineReady().catch(()=>false)){showOffline("ready");return;}
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    showOffline("failed","電波のある所でアプリを開き直してください。何度開いても直らないときは、公開した部品が書き換わっていないかを確かめます。");
  }
  async function setupOffline() {
    const local=location.hostname==="127.0.0.1"||/(^|\.)localhost$/.test(location.hostname);
    if(local&&!new URLSearchParams(location.search).has("sw")){showOffline("off");return;}
    if(!("serviceWorker" in navigator)){
      showOffline("failed",location.protocol==="https:"?"このブラウザでは、電波なし用の部品を入れられません。":"この住所は https ではないので、電波なし用の部品を入れられません（試し用の住所です）。");
      return;
    }
    let registration;
    try {registration=await navigator.serviceWorker.register("sw.js");}
    catch {showOffline("failed","電波のある所でアプリを開き直してください。");return;}
    const offer=()=>{if(registration.waiting&&navigator.serviceWorker.controller)document.querySelector("#update").hidden=false;};
    // 部品を入れ損ねたら知らせる（途中で電波が切れた・公開した部品が書き換わっていた）
    const tracked=new WeakSet();
    const track=(worker)=>{
      if(!worker||tracked.has(worker))return;
      tracked.add(worker);
      let installed=worker.state!=="installing";
      worker.addEventListener("statechange",()=>{
        if(worker.state==="installed")installed=true;
        if(worker.state==="redundant"&&!installed){
          if(registration.active)report("新しい版を入れられませんでした（今の版はそのまま使えます）。電波のある所で開き直すと、もう一度試します。");
          else installFailed=true;
        }
        offer();
      });
    };
    track(registration.installing);
    registration.addEventListener("updatefound",()=>track(registration.installing));
    offer();
    watchOffline();
    let accepted=false;
    navigator.serviceWorker.addEventListener("controllerchange",()=>{if(accepted)location.reload();});
    document.querySelector("#use-update").onclick=async()=>{
      // 起動で止まった画面では記録を開いていないので、そのまま更新できる（直した版を入れられるように）
      if(!stopped){
        if(busy||main.getAttribute("aria-busy")==="true"){report("処理が終わってから、もう一度「更新する」を押してください。");return;}
        const message=commitForms();
        if(message){report(message);return;}
        if(!usable){
          if(!confirm("端末に保存していない記録は、更新すると消えます。\n先に「出力」でバックアップ (JSON) を保存しましたか？（OK で更新します）"))return;
        } else {
          try {await settle();}
          catch(e){report(e.message);return;}
        }
      }
      accepted=true;
      registration.waiting?.postMessage("use-new-version");
    };
  }
  function setupInstallHint() {
    if(navigator.standalone!==false)return;
    const box=document.querySelector("#install");
    box.textContent="Safari の「共有」→「ホーム画面に追加」で入れて、そのアイコンから使ってください。Safari の記録はアイコン側に移らないので、移すときは JSON を使います。";
    box.hidden=false;
  }
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&usable&&unsaved&&!busy)persist();});
  window.addEventListener("resize",()=>{if(view==="photo"&&!stopped)drawOverlay();});
  setupInstallHint();
  setupOffline().catch(()=>showOffline("failed","電波のある所でアプリを開き直してください。"));
  navigator.storage?.persist?.().catch(()=>{});
  // このアプリの部品で起きたエラーだけを知らせる。Safari の共有や拡張機能が画面に差し込む script のエラー
  // （ファイル名の無い "Script error."）は、アプリとは無関係なので出さない（iOS の Safari で共有を開くと必ず起きる）。
  const own=(text)=>String(text||"").includes(location.origin+"/");
  const crashed=(detail)=>report(`画面でエラーが発生しました。記録を確認し、可能なら「出力」で JSON を保存してください。（${String(detail||"").slice(0,80)}）`);
  window.addEventListener("error",event=>{if(own(event.filename))crashed(event.message);});
  window.addEventListener("unhandledrejection",event=>{if(own(event.reason?.stack))crashed(event.reason?.message);});
  // 同じ記録を二つの画面で開くと、後から書いた方が相手の値を消す。使う画面は 1 つにする。
  // ページが終わるまで鍵を持ち続け、開き直しの入れ替わりの間は少し待つ。
  function claim(steal) {
    if(!navigator.locks)return Promise.resolve(true);
    return new Promise(resolve=>{
      const abort=new AbortController(), timer=steal?0:setTimeout(()=>abort.abort(),2000);
      let held=false;
      navigator.locks.request("genba-sunpo",steal?{steal:true}:{signal:abort.signal},()=>{
        clearTimeout(timer);
        held=true;
        resolve(true);
        return new Promise(()=>{});
      }).catch(e=>{
        // 鍵を持った後の失敗＝別の画面が「この画面で使う」を押した。こちらは書くのをやめる。
        if(held){
          usable=false;
          stop("別の画面に切り替わりました","この画面はもう使えません。使う画面は 1 つにしてください。");
          return;
        }
        // 待ち切れ（AbortError）だけを「別の画面で開いている」とみなす。ほかの理由なら鍵なしで進む。
        resolve(e?.name!=="AbortError");
      });
    });
  }
  // 記録を読めないまま空の現場で入力させない（閉じると消えるため）。
  function stop(title,detail,{temporary=false,steal=false}={}) {
    stopped=true;
    main.inert=false;
    main.setAttribute("aria-busy","false");
    status.textContent="";
    report();
    document.querySelector("#draft").hidden=true;
    main.innerHTML=`<section class="panel"><h2>${escape(title)}</h2><p class="hint">${escape(detail)}</p>
      <button type="button" class="primary" id="retry">もう一度読み込む</button>
      ${steal?'<button type="button" id="steal">この画面で使う</button><p class="hint">もう一方の画面は使えなくなります。そちらで入力の途中なら、先に終わらせてください。</p>':""}
      ${temporary?'<button type="button" id="temporary">今回だけ、端末に保存せずに使う</button><p class="hint">保存せずに使うと、閉じたときに消えます。「出力」の JSON で控えを保存してください。</p>':""}</section>`;
    click("#retry",()=>location.reload());
    click("#steal",()=>{if(confirm("この画面で使います。もう一方の画面は使えなくなります。"))boot(true);});
    click("#temporary",()=>{
      usable=false;
      sites.clear();
      setSite(Model.newSite(),new Map());
      memory.set(site.id,{site,images});
      status.textContent=FAILED;
      begin();
    });
  }
  function begin(message="") {
    stopped=false;
    main.setAttribute("aria-busy","false");
    report(message);
    render();
  }
  async function boot(steal=false) {
    stopped=false;
    main.setAttribute("aria-busy","true");
    main.textContent="";
    if(!await claim(steal)){
      stop("別の画面で開いています","同じ記録を二つの画面で開くと値が消えることがあります。もう一方の画面（タブ）を閉じて読み込み直すか、「この画面で使う」を押してください。",{steal:true});
      return;
    }
    let message="";
    sites.clear();
    try{
      await Store.open();
      usable=true;
      const legacy=await Store.legacy();
      if(legacy){
        // 引き継げなくても、今ある現場は開く（印は書き込みと同じ 1 回で付くので、次に開いたときやり直せる）
        try{
          const moved=Model.readBackup(legacy);
          moved.site.name="以前の記録";
          await Store.saveWith(moved.site,[...moved.images],{migrated:true});
        } catch {message="以前の記録を引き継げませんでした（消していません。次に開いたときにやり直します）。";}
      }
      for(const raw of await Store.sites()){
        try{summarize(Model.checkSite(raw));}
        catch{sites.set(raw.id,{id:String(raw.id).replace(/[^a-z0-9]/g,""),name:"読み取れない記録",updated:0,broken:true});}
      }
      const last=await Store.last();
      const pick=sites.get(last)&&!sites.get(last).broken?last:[...sites.values()].filter(o=>!o.broken).sort((a,b)=>b.updated-a.updated)[0]?.id;
      if(pick)await openSite(pick); else setSite(site,images);
      status.textContent=pick?"端末内の記録を復元しました":"端末内に自動保存";
    } catch(e) {
      stop("端末の記録を読み込めません",`記録は消していません。${e?.message||""}`,{temporary:true});
      return;
    }
    begin(message);
  }
  boot();
})();
