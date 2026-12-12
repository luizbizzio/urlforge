import {createCompressionResult as old} from 'file:///C:/Users/Luiz/Desktop/GitHub/urlforge/src/web/url-service.js';
import {createCompressionResult as next} from './src/web/url-service.js';
import {resolvePayloadFragment as open} from './src/web/redirect.js';
import {buildDataset} from './src/dataset.js';
import {buildHoldoutDataset, buildUnseenDataset} from './src/validation-datasets.js';
import {publicUrls} from './src/suffix-datasets.js';
import {readFileSync as read} from 'node:fs';
import assert from 'node:assert/strict';
const all=[...buildDataset(10),...buildHoldoutDataset(10),...buildUnseenDataset(10),...publicUrls(read('test/fixtures/hacker-news-2026-11-23.txt','utf8')).map(u=>({url:u.href}))];
let sum=[0,0,0],better=0,same=0,worse=0;
for(const {url} of all){
const args=[url,'https://uf.do#'],a=old(...args),b=next(...args),f=next(...args,'fast');
for(const c of [a,b,f])for(const mark of ['#','#:']){
 const res=open(new URL('https://uf.do'+mark+c.payload).hash);
 assert.equal(res.destination,new URL(url).href);assert.equal(res.askBeforeOpening,mark==='#:');
}
const x=a.shortUrl.length,y=b.shortUrl.length;
sum[0]+=url.length;sum[1]+=x;sum[2]+=y;
if(x>y)better++;else if(x===y)same++;else worse++;
}
console.log(all.length,sum,sum.map(n=>n/all.length),better,same,worse,100*(1-sum[2]/sum[1]))
