"use strict";
// 写真の向きをブラウザで解釈し、表示・保存用に長辺を縮小する。
window.PhotoTools = (() => {
  function image(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("写真を開けません。JPEG または PNG を選んでください。"));
      img.src = src;
    });
  }

  async function prepare(file) {
    if (!file.size || file.size > 30 * 1024 * 1024) {
      throw new Error("30 MB 以下の写真を選んでください。");
    }
    const source = URL.createObjectURL(file);
    try {
      const img = await image(source);
      const ratio = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("写真を処理するためのメモリを確保できません。");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL("image/jpeg", 0.86);
      if (!src.startsWith("data:image/jpeg;base64,")) throw new Error("写真を変換できません。");
      return {src, width: canvas.width, height: canvas.height};
    } finally {
      URL.revokeObjectURL(source);
    }
  }

  // 写真の中の直線を探す（lines.js）。寸法線の候補と、指した点の吸い付きに使う。実寸の推定には使わない。
  async function analyze(photo) {
    const img = await image(photo.src);
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 1280 / Math.max(photo.width, photo.height));
    const w = canvas.width = Math.max(1, Math.round(photo.width * ratio));
    const h = canvas.height = Math.max(1, Math.round(photo.height * ratio));
    const ctx = canvas.getContext("2d", {willReadFrequently:true});
    if (!ctx) throw new Error("写真を処理するためのメモリを確保できません。");
    ctx.drawImage(img, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w*h);
    for (let i=0; i<gray.length; i++) gray[i] = 0.299*pixels[i*4] + 0.587*pixels[i*4+1] + 0.114*pixels[i*4+2];
    return Lines.find(gray, w, h);
  }
  return {image, prepare, analyze};
})();
