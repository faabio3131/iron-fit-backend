import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer,request as httpRequest} from 'node:http';
const require=createRequire(import.meta.url);
const express=require('express');
const {HttpAdmissionBudget,HTTP_ADMISSION_POLICY,createHttpAdmissionMiddleware}=require('../dist/src/common/security/http-admission.js');
const {resolveTrustedProxy}=require('../dist/src/config/runtime-environment.js');

function listen(server){return new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',()=>resolve(server.address().port));
});}
function close(server){return new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));}

test('N02 real loopback HTTP proxy replaces client-supplied forwarding and enforces the admission pool',async()=>{
  const app=express();
  app.set('trust proxy',resolveTrustedProxy({IRON_RUNTIME_ENV:'HOMOLOG',NODE_ENV:'production',
    TRUST_PROXY_HOPS:'1',TRUST_PROXY_IPS:'127.0.0.2'}));
  const budget=new HttpAdmissionBudget();
  const seen=[];
  // Fixed admission clock: deterministic token accounting while transport and
  // Express proxy resolution are real. The S0 live gate separately tests load.
  app.use(createHttpAdmissionMiddleware({allow(ip,sensitive,_now,health){
    seen.push({ip,sensitive,health});
    return budget.allow(ip,sensitive,1000,health);
  }}));
  app.post('/api/v1/auth/login',(_req,res)=>res.status(204).end());
  app.get('/api/v1/health/ready',(_req,res)=>res.status(204).end());
  const backend=createServer(app);
  let proxy;
  try{
    const backendPort=await listen(backend);
    // Separate loopback address represents another container sharing the
    // internal network, not the pinned proxy. Its forged XFF must be ignored.
    await new Promise((resolve,reject)=>{
      const req=httpRequest({host:'127.0.0.1',port:backendPort,localAddress:'127.0.0.3',
        path:'/api/v1/health/ready',headers:{'X-Forwarded-For':'203.0.113.88'}},res=>{
        assert.equal(res.statusCode,204);res.resume();res.on('end',resolve);
      });req.on('error',reject);req.end();
    });
    assert.equal(seen[0].ip,'127.0.0.3');
    proxy=createServer((req,res)=>{
      const upstream=httpRequest({host:'127.0.0.1',port:backendPort,localAddress:'127.0.0.2',path:req.url,method:req.method,
        headers:{'X-Forwarded-For':req.socket.remoteAddress}},response=>{
        res.writeHead(response.statusCode,response.headers);response.pipe(res);
      });
      upstream.on('error',()=>{res.writeHead(502);res.end();});
      req.pipe(upstream);
    });
    const proxyPort=await listen(proxy);
    const root='http://127.0.0.1:'+proxyPort;
    for(let i=0;i<HTTP_ADMISSION_POLICY.authBurst;i++){
      const res=await fetch(root+'/api/v1/auth/login',{method:'POST',headers:{'X-Forwarded-For':'203.0.113.'+(i+1)}});
      assert.equal(res.status,204);await res.arrayBuffer();
    }
    const rejected=await fetch(root+'/api/v1/auth/login',{method:'POST',headers:{'X-Forwarded-For':'198.51.100.77'}});
    assert.equal(rejected.status,429);
    assert.equal(rejected.headers.get('retry-after'),'1');await rejected.arrayBuffer();
    const health=await fetch(root+'/api/v1/health/ready',{headers:{'X-Forwarded-For':'198.51.100.88'}});
    assert.equal(health.status,204);await health.arrayBuffer();
    assert.equal(new Set(seen.slice(1).map(x=>x.ip)).size,1);
    assert.equal(seen[1].ip,'127.0.0.1');
    assert.equal(seen.at(-1).health,true);
    assert.equal(seen.at(-1).sensitive,false);
  }finally{
    if(proxy?.listening)await close(proxy);
    if(backend.listening)await close(backend);
  }
},{timeout:30000});
