// Observe the existing operational journey only on its disposable CI stack.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';

const url = new URL(process.env.DATABASE_URL);
assert.ok(process.env.NODE_ENV === 'test' && process.env.IRON_RUNTIME_ENV === 'HOMOLOG' &&
  ['localhost','127.0.0.1'].includes(url.hostname) && url.pathname === '/iron_ci');
const pid = readFileSync('/tmp/iron-b6-backend.pid','utf8').trim();
assert.match(pid,/^\d+$/);
const hz=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
const db = new PrismaClient();
const dir = mkdtempSync(join(tmpdir(),'iron-journey-'));
const trace = join(dir,'http.ndjson');
const samples = [];
async function sample() {
  const stat = readFileSync('/proc/'+pid+'/stat','utf8').split(') ').at(-1).split(' ');
  const rss = Number(readFileSync('/proc/'+pid+'/status','utf8').match(/VmRSS:\s+(\d+)/)[1]);
  const [row]=await db.$queryRaw`SELECT
    (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database()) AS connections,
    (SELECT count(*)::int FROM "CommunicationMessage" WHERE status='QUEUED') AS queued`;
  samples.push({ticks:Number(stat[11])+Number(stat[12]),rssKiB:rss,...row});
}
try {
  await sample();
  const start=performance.now();
  const proc=spawn(process.execPath,['--test','test/iron-p-module-mutation-flows.e2e.mjs'],{
    stdio:'inherit',env:{...process.env,IRON_CI_HTTP_METRICS:trace}});
  let running=true;
  const done=once(proc,'exit').then(([code])=>{running=false;return code;});
  while(running) {
    await Promise.race([done,new Promise(resolve=>setTimeout(resolve,300))]);
    await sample();
  }
  const wall=performance.now()-start;
  assert.equal(await done,0);
  const http=readFileSync(trace,'utf8').trim().split('\n').map(s=>JSON.parse(s));
  const metrics={};
  for (const kind of ['read','write']) {
    const requests=http.filter(r=>r.kind===kind);
    assert.ok(requests.length>0);
    const times=requests.map(r=>r.ms).sort((a,b)=>a-b);
    const percentile=n=>Math.round(times[Math.ceil(times.length*n/100)-1]*100)/100;
    metrics[kind]={requests:times.length,p50Ms:percentile(50),p95Ms:percentile(95),p99Ms:percentile(99),
      unexpectedResponses:requests.filter(r=>!r.expected).length};
  }
  const peak=key=>Math.max(...samples.map(s=>s[key]));
  const summary={environment:'isolated CI',journey:'communication, consent, automation, privacy',
    durationMs:Math.round(wall),samples:samples.length,http:metrics,
    apiCpuSeconds:(samples.at(-1).ticks-samples[0].ticks)/hz,peakApiRssKiB:peak('rssKiB'),
    peakPostgresConnections:peak('connections'),peakQueuedMessages:peak('queued')};
  writeFileSync('/tmp/iron-operational-journey.json',JSON.stringify(summary,null,2));
  console.log(JSON.stringify(summary));
} finally { await db.$disconnect(); rmSync(dir,{recursive:true,force:true}); }
