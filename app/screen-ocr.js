import {cropRegion,normalizeScore} from './vision.js';
import {validDate} from './domain.js';
const letters='\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー';
export const cleanJapanese=text=>text.trim().replace(new RegExp(`(?<=[${letters}])\\s+(?=[${letters}])`,'gu'),'');
const linesOf=data=>(data.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>p.lines||[]));
function parsedDate(text){const m=text.match(/(20\d{2})\s*[/年.-]\s*(\d{1,2})\s*[/月.-]\s*(\d{1,2})/);if(!m)return '';const v=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;return validDate(v)?v:'';}
export async function readScreen(worker,image,encode,progress=()=>{},check=()=>{}) {
 await worker.setParameters({tessedit_pageseg_mode:'11',tessedit_char_whitelist:'',user_defined_dpi:'150'});check();
 const {data:scan}=await worker.recognize(await encode(image),{},{text:true,blocks:true});check();
 const lines=linesOf(scan),dateLines=lines.filter(l=>parsedDate(l.text)&&l.bbox.x0>image.width*.30&&l.bbox.x0<image.width*.60&&l.bbox.y0>image.height*.4&&l.bbox.y0<image.height*.6);
 if(dateLines.length!==1)return {title:'',artist:'',date:'',score:'',unknown:true,parserVersion:'screen-0.3'};
 const anchor=dateLines[0].bbox.y0,date=parsedDate(dateLines[0].text),supported=/全国\s*平均/.test(scan.text);
 const band=(start,end)=>lines.filter(l=>l.bbox.y0>=anchor+start&&l.bbox.y0<anchor+end&&l.bbox.x0<image.width*.5&&(l.bbox.y1-l.bbox.y0)<=image.height*.08&&(l.bbox.x0+l.bbox.x1)/2>=image.width*.18&&(l.bbox.x0+l.bbox.x1)/2<=image.width*.42).sort((a,b)=>b.confidence-a.confidence)[0];
 const fullTitle=band(40,110),fullArtist=band(110,190);const artist=fullArtist?cleanJapanese(fullArtist.text):'';
 const scores=[],titles=[];for(const cutoff of [35,45]){
 progress('総合点を読み取り中');const scoreImage=normalizeScore(cropRegion(image,[.05,(anchor-350)/900,.405,270/900],cutoff));
 if(scoreImage){await worker.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:'0123456789.',user_defined_dpi:'150'});const {data}=await worker.recognize(await encode(scoreImage));check();const text=data.text.trim(),digits=text.replace('.','');if(/^\d{2,3}\.?\d{3}$/.test(text)&&digits.length===scoreImage.decimalIndex+3){const value=digits.slice(0,scoreImage.decimalIndex)+'.'+digits.slice(scoreImage.decimalIndex);if(Number(value)<=100)scores.push(value);}}
 progress('曲名を読み取り中');await worker.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:'',user_defined_dpi:'150'});const {data}=await worker.recognize(await encode(cropRegion(image,[.10,(anchor+68)/900,.37,49/900],cutoff)));check();titles.push({text:cleanJapanese(data.text),confidence:data.confidence});
 }
 const fromFull=fullTitle?cleanJapanese(fullTitle.text):'',agree=titles.length===2&&titles[0].text===titles[1].text&&titles.every(t=>t.confidence>=40),matching=titles.find(t=>t.text===fromFull&&t.confidence>=40);
 const title=agree?titles[0].text:matching?.text||fromFull||titles[0]?.text||'';
 // Preserve ambiguous punctuation for manual review instead of silently changing the title.
 const ambiguousPunctuation=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]\s+[!！?？。、]/u.test(title);
 const score=scores[0]||'',scoreStable=scores.length===2&&scores[0]===scores[1];
 return {title,artist,date,score,unknown:!supported||ambiguousPunctuation||!scoreStable||!(agree||matching)||!title||!artist||(fullArtist?.confidence||0)<60,parserVersion:'screen-0.3'};
}
