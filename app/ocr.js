import {extract} from './parser.js';
import {detectScreen,rectify} from './vision.js';
import {readScreen} from './screen-ocr.js';
export async function recognize(file,signal,onProgress,onDecoded=()=>{}) {
 let worker,objectURL,timeout,finished=false;
 const cancelled=()=>{if(signal.aborted||finished){worker?.terminate().catch(()=>{});throw new DOMException('中止しました','AbortError');}};
 const stop=()=>{worker?.terminate().catch(()=>{});};
 signal.addEventListener('abort',stop,{once:true});
 const started=performance.now();
 try {
 cancelled();
 objectURL=URL.createObjectURL(file);const image=new Image(); image.src=objectURL;await image.decode();cancelled();onDecoded();
 const scale=Math.min(1,2200/Math.max(image.naturalWidth,image.naturalHeight));const canvas=document.createElement('canvas');canvas.width=Math.round(image.naturalWidth*scale);canvas.height=Math.round(image.naturalHeight*scale);const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0,canvas.width,canvas.height);image.src='';
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');cancelled();
 const task=(async()=>{
 const base=new URL('./vendor/',location.href).href;
 worker=await Tesseract.createWorker(['jpn','eng'],1,{workerPath:base+'worker.min.js',corePath:base+'core/',langPath:base+'lang/',workerBlobURL:false,cacheMethod:'none',logger:m=>onProgress(m.status)});cancelled();
 const pixels=context.getImageData(0,0,canvas.width,canvas.height),corners=detectScreen(pixels);
 let values;
 if(corners){const encode=im=>{const c=document.createElement('canvas');c.width=im.width;c.height=im.height;c.getContext('2d').putImageData(new ImageData(im.data,im.width,im.height),0,0);return c;};values=await readScreen(worker,rectify(pixels,corners),encode,onProgress,cancelled);}
 else{await worker.setParameters({tessedit_pageseg_mode:'11'});const {data}=await worker.recognize(canvas,{}, {text:true,blocks:true});values=extract(data,canvas.width,canvas.height);}
 cancelled();return {...values,sourceHash:hash,elapsedMs:Math.round(performance.now()-started)};
 })();
 return await Promise.race([task,new Promise((resolve,reject)=>{timeout=setTimeout(()=>{finished=true;stop();resolve({title:'',artist:'',date:'',score:'',unknown:true,sourceHash:hash,parserVersion:'experimental-0.1',elapsedMs:Math.round(performance.now()-started),timedOut:true});},Math.max(1,30000-(performance.now()-started)));signal.addEventListener('abort',()=>reject(new DOMException('中止しました','AbortError')),{once:true});})]);
 } finally {finished=true;clearTimeout(timeout);signal.removeEventListener('abort',stop);stop();if(objectURL)URL.revokeObjectURL(objectURL);}
}
