import { useState } from "react";
export function OriginalImage({ src, original, alt }: { src: string; original: string; alt: string }) {
  const [failed, setFailed] = useState(false), [revision, setRevision] = useState(0);
  const source = revision && !src.startsWith("data:") ? src + (src.includes("?") ? "&" : "?") + "image_retry=" + revision : src;
  return <div className="original-image"><a href={src} target="_blank" rel="noreferrer"><img className="material-image" style={failed ? { display: "none" } : undefined} src={source} alt={alt} onLoad={() => setFailed(false)} onError={() => setFailed(true)}/></a>{failed && <div role="alert"><p>原图加载失败，校正内容已保留。</p><div className="content-actions"><button type="button" onClick={() => { setFailed(false); setRevision(v => v + 1); }}>重新加载原图</button><a className="button" href={original} target="_blank" rel="noreferrer">打开原文件</a></div></div>}</div>;
}
