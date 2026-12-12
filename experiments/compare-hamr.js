// Usage: node experiments/compare-hamr.js BASELINE_ROOT PREVIOUS_PROTOTYPE TRAINING_URLS ADA_TXT HN_DIR [OTHER_HN_DIR ...]
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, join, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { buildDataset } from "../src/dataset.js";
import { buildHoldoutDataset, buildUnseenDataset } from "../src/validation-datasets.js";
import { publicUrls } from "../src/suffix-datasets.js";
import { createCompressionResult as encode } from "../src/web/url-service.js";
import { resolvePayloadFragment as decode } from "../src/web/redirect.js";
import { compress, decompress } from "../vendor/ha.mr/docs/compress.js";
import { outputAlphabetASCII } from "../vendor/ha.mr/docs/alphabets.js";
import { cpus } from "node:os";
const [root, prior, manifest, ada, ...folders] = process.argv.slice(2);
const base = "https://uf.do#";
const load = name => import(pathToFileURL(resolve(root, "src/web", name)));
const { createCompressionResult: baseline } = await load("url-service.js");
const { resolvePayloadFragment: oldDecode } = await load("redirect.js");
const read = file => readFileSync(file, "utf8");
const hash = data => createHash("sha256").update(data).digest("hex");
const train = new Set(publicUrls(read(manifest)).map(u => u.href));
const hosts = new Set([...train].map(x => new URL(x).hostname));
const fixture = new URL("../test/fixtures/hacker-news-2026-11-23.txt", import.meta.url);
const samples = { repository: [
  ...buildDataset(10), ...buildHoldoutDataset(10), ...buildUnseenDataset(10),
  ...publicUrls(read(fixture)).map(u => ({url: u.href}))
].map(x => new URL(x.url).href) };
const used = new Set(samples.repository);
function accept(u) {
  if (train.has(u.href) || used.has(u.href) || u.href.length > 8192) return false;
  used.add(u.href);
  return true;
}
for (const dir of folders) {
  const values = [];
  for (const f of readdirSync(dir).filter(x => x.endsWith(".json")).sort()) {
    const {hits} = JSON.parse(read(join(dir, f)));
    for (const url of publicUrls(hits.map(item => item.url).filter(Boolean).join("\n"))) {
      if (accept(url)) values.push(url.href);
    }
  }
  samples[basename(dir)] = values;
}
const holdout = publicUrls(read(ada)).map(u => [hash(u.href),u.href]).sort().slice(0,10000);
samples.adaFirst = holdout.slice(0,2500).map(([,s]) => new URL(s)).filter(accept).map(u=>u.href);
samples.adaFresh = holdout.slice(2500).map(([,s]) => new URL(s)).filter(accept).map(u=>u.href);


const prev = await import(pathToFileURL(resolve(prior, "src/web/url-service.js")));
const prevR = await import(pathToFileURL(resolve(prior, "src/web/redirect.js")));
const baseHamr = "https://ha.mr#";
assert.equal(base.length, baseHamr.length);
const algorithms = {
  hamr: { enc: x => compress(x, outputAlphabetASCII), dec: s => new URL(decompress(s,outputAlphabetASCII)).href },
  current: { enc: x => baseline(x,base).payload, dec: s => oldDecode("#"+s).destination },
  dense87: { enc: x => prev.createCompressionResult(x,base).payload, dec: s => prevR.resolvePayloadFragment("#"+s).destination },
  dense7: { enc: x => encode(x,base).payload, dec: s => decode("#"+s).destination },
  fast: { enc: x => encode(x,base,"fast").payload, dec: s => decode("#"+s).destination }
};
const keys=Object.keys(algorithms);
function measure(id,x) {
  const {enc,dec}=algorithms[id];
  let p, t, ms, reason="encode";
  try {
    t=performance.now();
    p=enc(x);
    ms=performance.now()-t;
    if(!p)throw Error(reason);
    reason="fragment";
    const parsed=new URL((id==="hamr"?baseHamr:base)+p);
    const body=parsed.hash.slice(1);
    if(body!==p)throw Error(reason);
    reason="decode";
    t=performance.now();
    const href=dec(body);
    const open=performance.now()-t;
    reason="mismatch";
    if(href!==x){
      const normalize = value => value.replace(/%[0-9a-f]{2}/gi, v=>v.toUpperCase());
      if(normalize(href)===normalize(x)) reason="percentCase";
      throw Error(reason);
    }
    return {n:p.length+base.length,ms,open};
  } catch(e) {
    if(id!=="hamr") throw e;
    return {reason};
  }
}
function run(href,i) {
  const row={original:href.length, host:new URL(href).hostname};
  for(let k=0;k<keys.length;k++){
    const id=keys[(i+k)%keys.length];
    row[id]=measure(id,href);
  }
  assert.ok(row.dense7.n<=row.fast.n);
  return row;
}
const stats=values=>{
  const v=values.sort((a,b)=>a-b), n=v.length, total=v.reduce((a,b)=>a+b,0);
  return {mean:total/n,median:v[Math.ceil(n/2)-1],p95:v[Math.ceil(n*.95)-1],max:v.at(-1),total};
};
function summary(rows) {
  const data={count:rows.length, hosts:new Set(rows.map(r=>r.host)).size, original:stats(rows.map(r=>r.original))};
  for(const id of keys){
    const valid=rows.filter(r=>!r[id].reason);
    data[id]={count:valid.length, link:stats(valid.map(r=>r[id].n)),encodeMs:stats(valid.map(r=>r[id].ms)),
      decodeMs:stats(valid.map(r=>r[id].open)), longerThanInput:valid.filter(r=>r[id].n>r.original).length};
  }
  return data;
}
function compare(rows,first,second){
  const valid=rows.filter(r=>!r[first].reason&&!r[second].reason);
  const old=valid.reduce((a,r)=>a+r[first].n,0), now=valid.reduce((a,r)=>a+r[second].n,0);
  const gains=valid.map(r=>r[first].n-r[second].n);
  return {count:gains.length, firstMean:old/gains.length,secondMean:now/gains.length,
    saved:old-now,linkReduction:(old-now)/old,payloadReduction:(old-now)/(old-base.length*gains.length),
    shorter:gains.filter(x=>x>0).length,equal:gains.filter(x=>x===0).length,longer:gains.filter(x=>x<0).length,
    maxLoss:-Math.min(...gains),maxWin:Math.max(...gains)};
}
function report(rows) {
  const errors={};
  for(const {hamr} of rows) if(hamr.reason)errors[hamr.reason]=(errors[hamr.reason]??0)+1;
  return {all:summary(rows), errors, common:summary(rows.filter(r=>!r.hamr.reason)),
    vsHamr:compare(rows,"hamr","dense7"),fastVsHamr:compare(rows,"hamr","fast"),vsCurrent:compare(rows,"current","dense7"),
    vsPrevious:compare(rows,"dense87","dense7"),fastVsPrevious:compare(rows,"dense87","fast"),vsFast:compare(rows,"fast","dense7")};
}
const result={node:process.version,cpu:cpus()[0].model,base,baseHamr,alphabet:outputAlphabetASCII.length,
  hamrSHA:hash(read(new URL("../vendor/ha.mr/docs/compress.js",import.meta.url))),trainingSHA:hash([...train].join("\n")),
  adaSHA:hash(read(ada)),groups:{}};
const all=[];
for(const [i,x] of samples.repository.slice(0,40).entries())run(x,i);
const start=performance.now();
for(const name of ["repository","final-hn","adaFresh"]) {
  const urls=samples[name];
  assert.equal(urls.filter(u=>train.has(u)).length,0);
  const rows=urls.map(run);
  result.groups[name]={sha256:hash(urls.join("\n")),...report(rows)};
  if(name!=="repository")all.push(...rows);
  console.error(name,rows.length,"verified",Math.round((performance.now()-start)/1000));
}
result.wallSeconds=(performance.now()-start)/1000;
result.fresh=report(all);
result.unseen=report(all.filter(r=>!hosts.has(r.host)));
console.log(JSON.stringify(result,null,2));
