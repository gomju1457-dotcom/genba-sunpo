"use strict";
// 写真の中の直線を見つけ、指で指した点を角や辺に吸い付ける。実寸の推定には使わない。
// 考え方は LSD（Grompone von Gioi ほか, IPOL 2012）：明るさの変わる向きがそろった画素を集め、細長い四角に当てはめ、
// 偶然では起きにくい物だけを残す。細かい縮尺（辺）と粗い縮尺（弱い壁の角）の 2 つで探し、切れ切れの線をつなぐ。
(function (root) {
  const TAU=Math.PI*2, deg=(d)=>d*Math.PI/180;
  const angleDiff=(a,b)=>{let d=Math.abs(a-b)%TAU;return d>Math.PI?TAU-d:d;};
  const lineDiff=(a,b)=>{let d=Math.abs(a-b)%Math.PI;return d>Math.PI/2?Math.PI-d:d;};

  // 面積平均で縮める（画素の間引きで細い模様が偽の線になるのを防ぐ）
  function shrink(gray,w,h,tw,th) {
    const out=new Float32Array(tw*th), sx=w/tw, sy=h/th;
    for(let y=0;y<th;y++){
      const y0=y*sy,y1=Math.min(h,(y+1)*sy);
      for(let x=0;x<tw;x++){
        const x0=x*sx,x1=Math.min(w,(x+1)*sx);
        let sum=0,area=0;
        for(let j=Math.floor(y0);j<y1;j++){
          const wy=Math.min(j+1,y1)-Math.max(j,y0);
          for(let i=Math.floor(x0);i<x1;i++){
            const a=wy*(Math.min(i+1,x1)-Math.max(i,x0));
            sum+=gray[j*w+i]*a;area+=a;
          }
        }
        out[y*tw+x]=sum/area;
      }
    }
    return out;
  }
  function blur(gray,w,h,sigma) {
    const r=Math.max(1,Math.ceil(sigma*2.5)), k=[];
    let total=0;
    for(let i=-r;i<=r;i++){const v=Math.exp(-i*i/(2*sigma*sigma));k.push(v);total+=v;}
    const tmp=new Float32Array(w*h), out=new Float32Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      let s=0;for(let i=-r;i<=r;i++)s+=k[i+r]*gray[y*w+Math.min(w-1,Math.max(0,x+i))];
      tmp[y*w+x]=s/total;
    }
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      let s=0;for(let i=-r;i<=r;i++)s+=k[i+r]*tmp[Math.min(h-1,Math.max(0,y+i))*w+x];
      out[y*w+x]=s/total;
    }
    return out;
  }

  // 偶然にこれだけ向きがそろう確からしさ（小さいほど本物）。-log10 で返す。
  const LG=[76.18009172947146,-86.50532032941677,24.01409824083091,-1.231739572450155,.1208650973866179e-2,-.5395239384953e-5];
  function lgamma(x) {
    let t=x+5.5;t-=(x+.5)*Math.log(t);
    let s=1.000000000190015,y=x;
    for(const c of LG)s+=c/++y;
    return -t+Math.log(2.5066282746310005*s/x);
  }
  function meaningful(n,k,p,logNT) {
    if(k<=0)return -logNT;
    let log=lgamma(n+1)-lgamma(k+1)-lgamma(n-k+1)+k*Math.log(p)+(n-k)*Math.log(1-p);
    let sum=1,term=1;
    for(let i=k+1;i<=n;i++){
      term*=(n-i+1)/i*p/(1-p);
      sum+=term;
      if(term<sum*1e-6)break;
    }
    return -(log+Math.log(sum))/Math.LN10-logNT;
  }

  // 1 つの縮尺で直線を探す。座標は渡した画像の画素。
  function detect(gray,w,h,{minMag=5.2,tol=deg(22.5),minLength=12}={}) {
    const n=w*h, mag=new Float32Array(n), ang=new Float32Array(n), used=new Uint8Array(n);
    let top=0;
    for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++){
      const i=y*w+x,a=gray[i],b=gray[i+1],c=gray[i+w],d=gray[i+w+1];
      const gx=(b+d-a-c)/2,gy=(c+d-a-b)/2,m=Math.hypot(gx,gy);
      mag[i]=m;ang[i]=Math.atan2(gx,-gy);
      if(m>top)top=m;
    }
    const seeds=[];
    for(let i=0;i<n;i++)if(mag[i]>=minMag)seeds.push(i);else used[i]=1;
    seeds.sort((p,q)=>mag[q]-mag[p]);
    const p=tol/Math.PI, logNT=2.5*(Math.log10(w)+Math.log10(h))+Math.log10(11);
    const minSize=Math.max(6,Math.ceil(-logNT/Math.log10(p)));
    const out=[];
    function grow(seed,t,release) {
      if(release)for(const i of release)used[i]=0;
      const region=[seed];
      let angle=ang[seed],sx=Math.cos(angle),sy=Math.sin(angle);
      used[seed]=1;
      for(let q=0;q<region.length;q++){
        const x=region[q]%w,y=(region[q]-x)/w;
        for(let j=Math.max(0,y-1);j<=Math.min(h-1,y+1);j++)for(let i=Math.max(0,x-1);i<=Math.min(w-1,x+1);i++){
          const k=j*w+i;
          if(used[k]||angleDiff(ang[k],angle)>t)continue;
          used[k]=1;region.push(k);
          sx+=Math.cos(ang[k]);sy+=Math.sin(ang[k]);
          angle=Math.atan2(sy,sx);
        }
      }
      return {region,angle};
    }
    function fit(region,angle) {
      let m=0,cx=0,cy=0;
      for(const i of region){const x=i%w,y=(i-x)/w;m+=mag[i];cx+=x*mag[i];cy+=y*mag[i];}
      cx/=m;cy/=m;
      let xx=0,yy=0,xy=0;
      for(const i of region){const dx=i%w-cx,dy=(i-i%w)/w-cy;xx+=dy*dy*mag[i];yy+=dx*dx*mag[i];xy-=dx*dy*mag[i];}
      const l=(xx+yy-Math.sqrt((xx-yy)**2+4*xy*xy))/2;
      let theta=Math.abs(xx)>Math.abs(yy)?Math.atan2(l-xx,xy):Math.atan2(xy,l-yy);
      if(angleDiff(theta,angle)>Math.PI/2)theta+=Math.PI;
      const ux=Math.cos(theta),uy=Math.sin(theta);
      let l0=0,l1=0,w0=0,w1=0;
      for(const i of region){
        const dx=i%w-cx,dy=(i-i%w)/w-cy,a=dx*ux+dy*uy,b=-dx*uy+dy*ux;
        if(a<l0)l0=a;if(a>l1)l1=a;if(b<w0)w0=b;if(b>w1)w1=b;
      }
      return {cx,cy,theta,ux,uy,l0,l1,w0,w1,length:l1-l0,width:Math.max(1,w1-w0),mean:m/region.length};
    }
    const density=(g,r)=>g.length/(Math.max(1,r.length)*r.width);
    for(const seed of seeds){
      if(used[seed])continue;
      let {region,angle}=grow(seed,tol);
      if(region.length<minSize)continue;
      let r=fit(region,angle);
      if(density(region,r)<.7){
        // 曲がった集まり：種の近くの向きのばらつきに合わせて狭め、もう一度集める
        const x0=seed%w,y0=(seed-x0)/w;
        let s=0,c=0;
        for(const i of region)if(Math.hypot(i%w-x0,(i-i%w)/w-y0)<r.width){const d=angleDiff(ang[i],ang[seed]);s+=d*d;c++;}
        const t=Math.max(deg(5),Math.min(tol,2*Math.sqrt(s/Math.max(1,c))));
        const again=grow(seed,t,region);
        region=again.region;angle=again.angle;
        if(region.length<minSize)continue;
        r=fit(region,angle);
        let radius=Math.max(Math.hypot(r.cx+r.ux*r.l0-x0,r.cy+r.uy*r.l0-y0),Math.hypot(r.cx+r.ux*r.l1-x0,r.cy+r.uy*r.l1-y0));
        while(density(region,r)<.7&&region.length>=minSize){
          radius*=.75;
          const keep=[];
          for(const i of region){if(Math.hypot(i%w-x0,(i-i%w)/w-y0)<=radius)keep.push(i);else used[i]=0;}
          region=keep;
          if(region.length<minSize)break;
          r=fit(region,angle);
        }
        if(region.length<minSize||density(region,r)<.7)continue;
      }
      if(r.length<minLength)continue;
      const total=Math.max(region.length,Math.ceil(r.length*r.width));
      if(meaningful(total,region.length,p,logNT)<0)continue;
      out.push({x1:r.cx+r.ux*r.l0+1,y1:r.cy+r.uy*r.l0+1,x2:r.cx+r.ux*r.l1+1,y2:r.cy+r.uy*r.l1+1,contrast:r.mean,width:r.width});
    }
    return out;
  }

  const length=(s)=>Math.hypot(s.x2-s.x1,s.y2-s.y1);
  const direction=(s)=>Math.atan2(s.y2-s.y1,s.x2-s.x1);
  // 点から、線分 s を含む直線までの距離と、線分に沿った位置（始点 0・終点 長さ）
  function project(s,x,y) {
    const L=length(s)||1,ux=(s.x2-s.x1)/L,uy=(s.y2-s.y1)/L,dx=x-s.x1,dy=y-s.y1;
    return {along:dx*ux+dy*uy,off:Math.abs(-dx*uy+dy*ux),L,ux,uy};
  }
  // 同じ直線の上にある切れ切れをつなぐ。長い物から順に、向き・ずれ・すき間が小さい物だけ。
  // hidden(a, t0, t1)：線 a の延長の t0〜t1 が、手前の物に隠れていそうか。無ければ広いすき間はつながない。
  function merge(list,unit,hidden) {
    const segs=list.map(s=>({...s})).sort((a,b)=>length(b)-length(a));
    for(let changed=true,round=0;changed&&round<4;round++){
      changed=false;
      for(let i=0;i<segs.length;i++){
        const a=segs[i];
        if(!a)continue;
        for(let j=i+1;j<segs.length;j++){
          const b=segs[j];
          if(!b)continue;
          const la=length(a),lb=length(b);
          if(lineDiff(direction(a),direction(b))>deg(lb<unit*.05?7:3.5))continue;
          // 明暗が逆：背景が途中で変わる 1 本の辺ならつなぎ、帯の両側の辺（線に沿って重なる）ならつながない
          const flip=Math.cos(direction(a)-direction(b))<0;
          const p=project(a,b.x1,b.y1),q=project(a,b.x2,b.y2);
          const far=Math.max(p.off,q.off);
          if(far>(Math.min(la,lb)>unit*.08?1.6:2.2))continue;
          const lo=Math.min(p.along,q.along),hi=Math.max(p.along,q.along);
          const gap=Math.max(0,lo-la,-hi);
          if(gap>Math.max(unit*.02,(la+lb)*.22)||gap>unit*.14)continue;
          // C すき間があれば、物に隠れたのか初めから無いのかを見る
          if(hidden?gap>unit*.02&&!flip&&!hidden(a,hi<0?hi:la,hi<0?0:lo):gap>unit*.05)continue;
          if(flip&&(far>1.6||gap>unit*.05||Math.min(hi,la)-Math.max(lo,0)>6))continue;
          // 長さを重みにして、つないだ直線の向きを決め直す
          const wa=la/(la+lb),wb=lb/(la+lb);
          const tx=Math.cos(direction(a))*wa+Math.cos(direction(b)+(flip?Math.PI:0))*wb;
          const ty=Math.sin(direction(a))*wa+Math.sin(direction(b)+(flip?Math.PI:0))*wb;
          // 長い方の向きを主に使う（短い切れ端の向きは当てにならない）
          const base=la>lb*3?direction(a):Math.atan2(ty,tx);
          const ux=Math.cos(base),uy=Math.sin(base);
          const cx=(a.x1+a.x2)/2*wa+(b.x1+b.x2)/2*wb,cy=(a.y1+a.y2)/2*wa+(b.y1+b.y2)/2*wb;
          const t=[[a.x1,a.y1],[a.x2,a.y2],[b.x1,b.y1],[b.x2,b.y2]].map(([x,y])=>(x-cx)*ux+(y-cy)*uy);
          const t0=Math.min(...t),t1=Math.max(...t);
          a.x1=cx+ux*t0;a.y1=cy+uy*t0;a.x2=cx+ux*t1;a.y2=cy+uy*t1;
          a.contrast=a.contrast*wa+b.contrast*wb;
          segs[j]=null;changed=true;
        }
      }
    }
    return segs.filter(Boolean);
  }
  // ふちの鋭さ（0〜1）：線のすぐ両側の明るさの差が、少し離れた両側の差の何割か。影のふちはぼけて小さくなる。
  function sharpness(img,w,h,s) {
    const L=length(s)||1,ux=(s.x2-s.x1)/L,uy=(s.y2-s.y1)/L;
    const at=(t,k)=>{const x=Math.round(s.x1+ux*t-uy*k-.5),y=Math.round(s.y1+uy*t+ux*k-.5);return x<0||y<0||x>=w||y>=h?NaN:img[y*w+x];};
    let near=0,far=0;
    for(let t=L*.05;t<=L*.95;t+=Math.max(1,L/80)){
      const n=at(t,2)-at(t,-2),f=at(t,5)-at(t,-5);
      if(Number.isFinite(n)&&Number.isFinite(f)){near+=n;far+=f;}
    }
    return far&&Math.sign(near)===Math.sign(far)?Math.min(1,Math.abs(near/far)):near?1:0;
  }
  // 線の延長が、物に隠れているのか、初めから線が無いのかを見分ける。
  // 初めから無ければ（並んだ 2 つの窓の間の壁など）、すき間の両側は同じ明るさで、線のどちらか一方の側の続きになる。
  function occlusion(img,w,h) {
    const at=(x,y)=>{const i=Math.min(w-1,Math.max(0,Math.round(x))),j=Math.min(h-1,Math.max(0,Math.round(y)));return img[j*w+i];};
    return (s,t0,t1)=>{
      const L=length(s)||1,ux=(s.x2-s.x1)/L,uy=(s.y2-s.y1)/L;
      const side=(t,k)=>{let v=0;for(const d of [4,5,6])v+=at(s.x1+ux*t-uy*k*d-.5,s.y1+uy*t+ux*k*d-.5);return v/3;};
      // 基準：すき間の手前の、線の両側の明るさ
      const inner=t0>=L?[L-6,L-10,L-14,L-18]:[6,10,14,18];
      const mean=(k)=>inner.reduce((v,t)=>v+side(Math.min(L,Math.max(0,t)),k),0)/inner.length;
      const A=mean(1),B=mean(-1),c=Math.max(4,Math.abs(A-B));
      let plain=0,n=0;
      for(let t=t0+3;t<t1-3;t+=2){
        const p=side(t,1),q=side(t,-1);
        n++;
        if(Math.abs(p-q)<Math.max(5,c*.3)&&Math.min(Math.abs((p+q)/2-A),Math.abs((p+q)/2-B))<Math.max(5,c*.16))plain++;
      }
      return n>0&&plain/n<.4;
    };
  }
  // a が b にほぼ重なっている割合（0〜1）
  function covered(a,b,off) {
    if(lineDiff(direction(a),direction(b))>deg(6))return 0;
    const p=project(b,a.x1,a.y1),q=project(b,a.x2,a.y2);
    if(Math.max(p.off,q.off)>off)return 0;
    const lo=Math.max(0,Math.min(p.along,q.along)),hi=Math.min(p.L,Math.max(p.along,q.along));
    return Math.max(0,hi-lo)/Math.max(1,length(a));
  }

  // 写真（明るさの配列）から直線を探す。返す座標は 0〜1。unit＝長辺の画素数。
  function find(gray,w,h) {
    const long=Math.max(w,h), scale=(size)=>{
      const r=Math.min(1,size/long),tw=Math.max(8,Math.round(w*r)),th=Math.max(8,Math.round(h*r));
      return {tw,th,img:r<1?shrink(gray,w,h,tw,th):Float32Array.from(gray)};
    };
    const fine=scale(640), coarse=scale(224);
    const W=fine.tw,H=fine.th,unit=Math.max(W,H);
    // 暗い写真は全体を明るくしてから探す（明るい方の 5% を基準に、最大 4 倍。普通の明るさの写真は変えない）
    const bright=Float32Array.from(coarse.img).sort()[Math.floor(coarse.img.length*.95)];
    const gain=bright<120?Math.min(4,160/Math.max(1,bright)):1;
    if(gain>1)for(const part of [fine.img,coarse.img])for(let i=0;i<part.length;i++)part[i]*=gain;
    const soft=blur(fine.img,W,H,.8);
    const a=merge(detect(soft,W,H,{minMag:5.2}),unit,occlusion(soft,W,H));
    // 粗い縮尺：弱い明るさの差でも、長ければ壁の角として拾う
    const k=W/coarse.tw;
    const b=merge(detect(blur(coarse.img,coarse.tw,coarse.th,1),coarse.tw,coarse.th,{minMag:1.6,minLength:22})
      .map(s=>({...s,x1:s.x1*k,y1:s.y1*k,x2:s.x2*k,y2:s.y2*k})),unit,occlusion(soft,W,H));
    const all=[...a];
    for(const s of b)if(a.reduce((v,o)=>v+covered(s,o,unit*.014),0)<=.6)all.push(s);
    // 写真のふちに沿った線は使わない
    const edge=unit*.008;
    const inside=all.filter(s=>!((s.x1<edge&&s.x2<edge)||(s.y1<edge&&s.y2<edge)||(s.x1>W-edge&&s.x2>W-edge)||(s.y1>H-edge&&s.y2>H-edge)));
    const list=inside.filter(s=>length(s)>=unit*.03).sort((p,q)=>length(q)-length(p)).slice(0,220);
    for(const s of list)s.sharp=sharpness(soft,W,H,s);
    return {width:W,height:H,unit,segments:list};
  }

  // 2 本の直線の交わる点（どちらの線からも、はみ出しが reach 以内）
  function cross(a,b,reach) {
    if(lineDiff(direction(a),direction(b))<deg(15))return null;
    const d=(a.x1-a.x2)*(b.y1-b.y2)-(a.y1-a.y2)*(b.x1-b.x2);
    if(Math.abs(d)<1e-6)return null;
    const p=a.x1*a.y2-a.y1*a.x2,q=b.x1*b.y2-b.y1*b.x2;
    const x=(p*(b.x1-b.x2)-(a.x1-a.x2)*q)/d,y=(p*(b.y1-b.y2)-(a.y1-a.y2)*q)/d;
    for(const s of [a,b]){const r=project(s,x,y);if(r.along<-reach||r.along>r.L+reach)return null;}
    return [x,y];
  }
  function corners(found) {
    const {segments,unit,width:W,height:H}=found, list=[], reach=unit*.03;
    const strong=segments.filter(s=>length(s)>=unit*.05).slice(0,120);
    for(let i=0;i<strong.length;i++)for(let j=i+1;j<strong.length;j++){
      const c=cross(strong[i],strong[j],reach);
      if(c&&c[0]>=0&&c[1]>=0&&c[0]<=W&&c[1]<=H)list.push({x:c[0],y:c[1],weight:Math.min(length(strong[i]),length(strong[j]))});
    }
    return list;
  }

  // 寸法線の候補：長い線から、似た線を省いて count 本。端が別の長い線の近くなら、そこまで伸ばす。
  function candidates(found,count=10) {
    const {segments,unit,width:W,height:H}=found, picked=[];
    // ぼけたふち（影など）は、はっきりした辺の後に回す（消しはしない）
    const order=[...segments].sort((a,b)=>length(b)*((b.sharp??1)<.48?.3:1)-length(a)*((a.sharp??1)<.48?.3:1));
    for(const s of order){
      if(picked.length>=count)break;
      if(length(s)<unit*.10)continue;
      if(picked.some(o=>covered(s,o,unit*.03)>.6))continue;
      picked.push(s);
    }
    return picked.map(s=>{
      const L=length(s), ends=[[s.x1,s.y1],[s.x2,s.y2]];
      const fixed=ends.map(([x,y],n)=>{
        let best=null;
        for(const o of segments.slice(0,60)){
          if(o===s||length(o)<unit*.10)continue;
          const c=cross(s,o,unit*.05);
          if(!c)continue;
          const r=project(s,c[0],c[1]), out=n===0?-r.along:r.along-L, move=Math.hypot(c[0]-x,c[1]-y);
          if(out<-unit*.02||move>unit*.06)continue;
          if(!best||move<best.move)best={move,c};
        }
        const [px,py]=best?best.c:[x,y];
        return [Math.min(1,Math.max(0,px/W)),Math.min(1,Math.max(0,py/H))];
      });
      return {a:fixed[0],b:fixed[1]};
    });
  }

  // 指した点（0〜1）を、近くの角か辺に吸い付ける。radius は写真の長辺に対する割合。
  // 角は辺より少し遠くても優先する。強い線ほど少しだけ遠くから引く。
  function snap(found,point,radius) {
    if(!found)return {point,kind:null};
    const {unit,width:W,height:H}=found, x=point[0]*W,y=point[1]*H,r=radius*unit;
    if(!found.corners)found.corners=corners(found);
    let best=null;
    for(const c of found.corners){
      const d=Math.hypot(c.x-x,c.y-y);
      if(d>r)continue;
      const cost=d-Math.min(r*.35,c.weight*.02);
      if(!best||cost<best.cost)best={cost,x:c.x,y:c.y,kind:"corner"};
    }
    if(!best){
      for(const s of found.segments){
        const p=project(s,x,y), t=Math.min(p.L,Math.max(0,p.along));
        const px=s.x1+p.ux*t,py=s.y1+p.uy*t,d=Math.hypot(px-x,py-y);
        if(d>r*.7)continue;
        const cost=d-Math.min(r*.2,p.L*.01);
        if(!best||cost<best.cost)best={cost,x:px,y:py,kind:"edge"};
      }
    }
    return best?{point:[Math.min(1,Math.max(0,best.x/W)),Math.min(1,Math.max(0,best.y/H))],kind:best.kind}:{point,kind:null};
  }

  const Lines={find,candidates,snap,corners,detect,merge,length,project,direction,lineDiff,shrink,blur};
  if(typeof module!=="undefined"&&module.exports)module.exports=Lines;
  else root.Lines=Lines;
})(globalThis);
