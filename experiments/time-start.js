// Usage: node experiments/time-start.js ORIGINAL_ROOT PREVIOUS_PROTOTYPE
import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {cpus} from "node:os";
import assert from "node:assert/strict";
const [orig,prior,method]=process.argv.slice(2);
const url="https://elementdigital.com.au/blog/brake-check-trailer-brakes-over-bluetooth/";
const names=["hamr","current","dense87","dense7","fast"];
const root=fileURLToPath(new URL("../",import.meta.url));
if(method){
  const dir=method==="current"?orig:method==="dense87"?prior:root;
  const load=f=>import(pathToFileURL(resolve(dir,f)));
  let enc,dec;
  const t0=performance.now();
  if(method==="hamr"){
    const {outputAlphabetASCII:a}=await load("vendor/ha.mr/docs/alphabets.js");
    const {compress,decompress}=await load("vendor/ha.mr/docs/compress.js");
    enc=()=>compress(url,a);
    dec=p=>new URL(decompress(p,a)).href;
  } else {
    const {createCompressionResult}=await load("src/web/url-service.js");
    const {resolvePayloadFragment}=await load("src/web/redirect.js");
    enc=()=>createCompressionResult(url,"https://uf.do#",method==="fast"?"fast":"auto").payload;
    dec=p=>resolvePayloadFragment("#"+p).destination;
  }
  const t1=performance.now(),p=enc(),t2=performance.now(),dest=dec(p),t3=performance.now();
  assert.equal(dest,url);
  console.log(JSON.stringify({modules:t1-t0,encode:t2-t1,modulesAndEncode:t2-t0,readAfterEncode:t3-t2,chars:14+p.length}));
}else{
  const result={url,cpu:cpus()[0].model,node:process.version,ms:{},raw:{}};
  for(let i=0;i<7;i++)for(let j=0;j<names.length;j++){
    const name=names[(i+j)%names.length];
    const x=JSON.parse(execFileSync(process.execPath,[fileURLToPath(import.meta.url),orig,prior,name],{encoding:"utf8"}));
    (result.raw[name]??=[]).push(x);
  }
  for(const name of names) {
    result.ms[name]={};
    for(const k of Object.keys(result.raw[name][0]))result.ms[name][k]=result.raw[name].map(x=>x[k]).sort((a,b)=>a-b)[3];
  }
  console.log(JSON.stringify(result,null,2));
}
