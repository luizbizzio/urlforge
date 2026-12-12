import {createCompressionResult as old} from 'file:///C:/Users/Luiz/Desktop/GitHub/urlforge/src/web/url-service.js';
import {createCompressionResult as next} from './src/web/url-service.js';
import {resolvePayloadFragment as open} from './src/web/redirect.js';
import {buildDataset} from './src/dataset.js';
import {buildHoldoutDataset, buildUnseenDataset} from './src/validation-datasets.js';
import {publicUrls} from './src/suffix-datasets.js';
import {readFileSync as read} from 'node:fs';
import assert from 'node:assert/strict';
const all=[...buildDataset(10),...buildHoldoutDataset(10),...buildUnseenDataset(10),...publicUrls(read('test/fixtures/hacker-news-2026-11-23.txt','utf8')).map(u=>({url:u.href}))];
const modes=[(x,b)=>old(x,b),(x,b)=>next(x,b),(x,b)=>next(x,b,'fast')],base='https://uf.do#';
const times=[[],[],[]],total=[0,0,0];let ties=0;
for(let run=-1;run<3;run++){
for(const [i,{url}] of all.entries()){
const lens=[];
for(let j=0;j<3;j++){
const id=(i+j+run+3)%3;
const start=performance.now();const a=modes[id](url,base);const ms=performance.now()-start;
if(run>=0)times[id].push(ms);
if(run===0){assert.equal(open(new URL(a.shortUrl).hash).destination,new URL(url).href);total[id]+=a.shortUrl.length;lens[id]=a.shortUrl.length;}
}
if(run===0&&lens[1]===lens[2])ties++;
}}
console.log(process.version,total.map(v=>v/all.length),ties,times.map(a=>a.sort((x,y)=>x-y)[807]));
for(const x of ['https://example.com/articles/550e8400-e29b-41d4-a716-446655440000','https://github.com/mikuta0407/win4wine','https://pastecn.com/']) console.log(x,modes.map(f=>[f(x,base).shortUrl.length,f(x,base).selectedRepresentation]));
