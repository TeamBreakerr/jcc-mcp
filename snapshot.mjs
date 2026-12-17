import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {rankRows,tierValue} from './friends.mjs';

const tierStart = /(?:坚韧)?黑铁|(?:英勇)?黄铜|青铜|(?:不屈)?白银|(?:荣耀)?黄金|(?:华贵)?铂金|白金|(?:流光)?翡翠|(?:璀璨)?钻石|(?:超凡)?大师|(?:傲[世视])?宗师|(?:最强)?王者|未定级|暂无段位|未排位/gu;
const clean = s=>s.normalize('NFKC').trim().replace(/\s+/gu,' ');

// One visible name and one tier on a horizontal row. Refuse ambiguous pairings.
function parseRow(cells) {
  const text = cells.map(c=>clean(c.text)).join(' ');
  const markers = [...text.matchAll(tierStart)];
  if (!markers.length) return;
  if (markers.length>1) return {review:text};
  const pos = markers[0].index;
  const rawTier = text.slice(pos).replace(/\s/g,'');
  // Vision often reads a Roman numeral as a vertical bar or repeated ones.
  const tier = rawTier.replace(/(铁|铜|银|金|翠|石)([|lI1]{1,3}|[|lI1]V)$/,(_,end,division)=>
    end + division.replace(/[|l1]/g,'I'));
  if (!tierValue(tier) && !/^(未定级|暂无段位|未排位)$/.test(tier)) return {review:text};
  const prefix = text.slice(0,pos).trim().replace(/^(?:第?\d{1,3}[名.、]?|#\d+)\s+/,'');
  if (!prefix || /^\d{1,3}$|^(好友|游戏昵称|段位|排名|我的排名|好友排名|段位排名|段位排行榜)$/.test(prefix)) return {review:text};
  const fields=cells.filter(c=>!/^#?\d{1,3}[名.、]?$/.test(clean(c.text)));
  if (!fields.length || !clean(fields[0].text).includes(prefix) || fields.some(c=>c.confidence<0.25)) return {review:text};
  const verify = rawTier!==tier || fields.some(c=>c.confidence<0.4);
  return {nickname:prefix,tier,...(verify ? {verify:text} : {})};
}

export function snapshot(pages) {
  const rows=[], review=[], seen=new Map();
  let duplicates=0;
  for (const [i,boxes] of pages.entries()) {
    const lines=[];
    for (const box of [...boxes].sort((a,b)=>a.y-b.y)) {
      const last=lines.at(-1);
      if (last && Math.abs(box.y-last[0].y)<0.55*Math.max(box.height,last[0].height)) last.push(box);
      else lines.push([box]);
    }
    for (const line of lines) {
      const row=parseRow(line.sort((a,b)=>a.x-b.x));
      if (!row) continue;
      if (row.review) { review.push({page:i+1,text:row.review}); continue; }
      const prev=seen.get(row.nickname);
      if (prev) {
        if (prev.tier===row.tier && prev.page!==i+1 && !prev.conflict) { duplicates++; continue; }
        if (!prev.conflict) review.push({page:prev.page,text:prev.nickname+' '+prev.tier});
        prev.conflict=true;
        review.push({page:i+1,text:row.nickname+' '+row.tier});
        continue;
      }
      row.page=i+1;
      seen.set(row.nickname,row);
      rows.push(row);
    }
  }
  return {source:'本机截图识别，未联网',pages:pages.length,duplicates,...rankRows(rows.filter(x=>!x.conflict)),review,
    note:'仅按截图中识别到的横向行排序，跨页同名同段位按重叠行合并。缺少胜点时同段同级并列。verify 保留需核对的原文，review 中的行未参与排名。未写入好友名单。'};
}

async function scan(files) {
  if (!files.length) throw Error('请指定一张或多张好友榜截图。');
  if (process.platform!=='darwin') throw Error('截图识别使用 macOS Vision。');
  const swift = fileURLToPath(new URL('./vision.swift', import.meta.url));
  const {stdout}=await promisify(execFile)('/usr/bin/swift',[
    '-module-cache-path',path.join(tmpdir(),'jcc-module-cache'),swift,...files.map(f=>path.resolve(f))
  ],{maxBuffer:16*1024*1024}).catch(()=>{throw Error('本地识别失败。请核对图片可读性、Swift 命令行工具和 macOS Vision 权限。');});
  return snapshot(stdout.trim().split('\n').map(line=>JSON.parse(line)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    const output=await scan(process.argv.slice(2));
    if (!output.standings.length && !output.unranked.length) {
      console.error('没有可靠配对的昵称与段位，请检查截图是否横向分行或查看 review。');
      process.exitCode=1;
    }
    console.log(JSON.stringify(output,null,2));
  } catch (e) {
    console.error(e.message);
    process.exitCode=1;
  }
}
