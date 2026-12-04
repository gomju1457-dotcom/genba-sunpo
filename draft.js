"use strict";
// 打っている途中の寸法（書きかけ）。実測値とは別に置き、勝手に実測値へ入れない。
// アプリが突然終わっても残るよう、打つたびにその場で書き終わる localStorage を使う。
window.Drafts = (() => {
  const KEY="genba-sunpo-draft";
  function all() {
    try {
      const raw=JSON.parse(localStorage.getItem(KEY)||"[]");
      return Array.isArray(raw)?raw.filter(o=>o&&[o.site,o.object,o.field,o.text].every(v=>typeof v==="string")&&o.text.length<=30):[];
    } catch {return [];}
  }
  function write(list) {
    try {
      if(list.length)localStorage.setItem(KEY,JSON.stringify(list.slice(-50)));
      else localStorage.removeItem(KEY);
    } catch {}
  }
  const same=(o,site,object,field)=>o.site===site&&o.object===object&&o.field===field;
  return {
    list:(site)=>all().filter(o=>o.site===site),
    set(site,object,field,text) {write([...all().filter(o=>!same(o,site,object,field)),{site,object,field,text:String(text).slice(0,30)}]);},
    // 条件に合う書きかけだけを捨てる
    drop(test) {
      const before=all(), after=before.filter(o=>!test(o));
      if(after.length!==before.length)write(after);
    }
  };
})();
