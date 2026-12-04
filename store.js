"use strict";
// 端末内の保存（IndexedDB）。現場の記録と写真の中身を分けて置き、寸法を直すたびに写真を書き直さない。
// work：旧版の記録（current。読むだけで消さない）・引き継ぎの印（migrated）・最後に開いた現場（last）
window.Store = (() => {
  const NAME="field-survey-kit-ja", VERSION=2;
  let db=null;

  function connect() {
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open(NAME,VERSION);
      req.onupgradeneeded=()=>{
        const names=req.result.objectStoreNames;
        if(!names.contains("work"))req.result.createObjectStore("work");
        if(!names.contains("sites"))req.result.createObjectStore("sites",{keyPath:"id"});
        if(!names.contains("photos"))req.result.createObjectStore("photos",{keyPath:"id"}).createIndex("site","siteId");
      };
      req.onsuccess=()=>{
        db=req.result;
        db.onversionchange=()=>{db?.close();db=null;};
        db.onclose=()=>{db=null;};
        resolve();
      };
      req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(new Error("別のタブを閉じてください。"));
    });
  }
  // iPhone では裏に回っている間に接続が切れることがある。切れていたら 1 回だけつなぎ直す。
  async function run(stores,mode,work) {
    const attempt=()=>new Promise((resolve,reject)=>{
      let result;
      const tx=db.transaction(stores,mode);
      tx.oncomplete=()=>resolve(result);
      // リクエストのエラーが届く時点では tx.error がまだ空のことがあるので、届いた側も見る
      tx.onabort=tx.onerror=event=>reject(tx.error||event.target?.error||new Error("端末に保存できません。"));
      const req=work(tx);
      if(req)req.onsuccess=()=>{result=req.result;};
    });
    if(!db)await connect();
    try {return await attempt();}
    catch(e){
      if(!["InvalidStateError","UnknownError"].includes(e?.name))throw e;
      try{db?.close();}catch{}
      db=null;
      await connect();
      return attempt();
    }
  }
  const read=(store,key)=>run([store],"readonly",tx=>tx.objectStore(store).get(key));

  return {
    open:connect,
    sites:()=>run(["sites"],"readonly",tx=>tx.objectStore("sites").getAll()),
    site:(id)=>read("sites",id),
    last:()=>read("work","last"),
    legacy:async()=>(await read("work","migrated"))?undefined:read("work","current"),
    async images(siteId) {
      const list=await run(["photos"],"readonly",tx=>tx.objectStore("photos").index("site").getAll(siteId));
      return new Map(list.map(photo=>[photo.id,photo.src]));
    },
    setLast:(id)=>run(["work"],"readwrite",tx=>{tx.objectStore("work").put(id,"last");}),
    save:(site)=>run(["sites"],"readwrite",tx=>{tx.objectStore("sites").put(site);}),
    // 記録と写真を 1 回でまとめて書く（片方だけ残ることがない）
    saveWith:(site,images,{migrated=false}={})=>run(["sites","photos","work"],"readwrite",tx=>{
      tx.objectStore("sites").put(site);
      for(const [id,src] of images)tx.objectStore("photos").put({id,siteId:site.id,src});
      if(migrated)tx.objectStore("work").put(site.id,"migrated");
    }),
    removePhoto:(site,photoId)=>run(["sites","photos"],"readwrite",tx=>{
      tx.objectStore("sites").put(site);
      tx.objectStore("photos").delete(photoId);
    }),
    removeSite:(id)=>run(["sites","photos"],"readwrite",tx=>{
      tx.objectStore("sites").delete(id);
      const cursor=tx.objectStore("photos").index("site").openKeyCursor(id);
      cursor.addEventListener("success",()=>{
        if(!cursor.result)return;
        tx.objectStore("photos").delete(cursor.result.primaryKey);
        cursor.result.continue();
      });
    })
  };
})();
