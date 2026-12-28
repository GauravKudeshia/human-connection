// Bounded, in-process exercise. Never accepts a remote origin or credentials.
import assert from "node:assert/strict";
import { marketplaceFixture } from "../tests/marketplace-fixture.mjs";
import { seedStaffQueueHistory } from "../tests/marketplace-queue-fixture.mjs";
import { createMarketplaceHttp } from "../lib/marketplace/http-router.mjs";

const f = await marketplaceFixture({ hostCount: 30, walletSimulation: true });
try {
  // Four reviewer decisions per host consume the fixture minute's 120 actions.
  await assert.rejects(f.act(f.reviewer,"certify",{hostId:f.hosts[0].id,experience:"laugh"}),
    {code:"RATE_LIMITED",status:429});
  seedStaffQueueHistory(f);
  const config = { MARKETPLACE_MODE:"staging", MARKETPLACE_WALLET_SIMULATION:"true" };
  const handler = actor => createMarketplaceHttp({ clock:f.clock, logger:()=>{},
    contextFor: async () => ({db:f.db, service:f.service, actor, clock:f.clock, config}) });
  const guest = handler(f.customer), owner = handler(f.admin), host = handler(f.hosts[0]);
  const cases = [
    [guest,"languages&experience=laugh&format=video&duration=15",data=>data[0]?.availableNow],
    [guest,"hosts&experience=laugh&format=video&duration=15&language=en",data=>data.length===30],
    [guest,"bookings",data=>data.length===100],
    [host,"application",data=>data.status==="APPROVED"],
    [owner,"operations-summary",data=>data.counts.applications===3],
    [owner,"applications",data=>data.length===100],
    [owner,"analytics",data=>data.wallet!==undefined],
    [owner,"privacy",data=>data.length===100],
  ];
  const number = value => Number(value.toFixed(2));
  async function measure(concurrency, rounds) {
    const observed = cases.map(()=>[]);
    let sequence=0;
    const start=performance.now();
    async function next() {
      while (sequence < cases.length*rounds) {
        const i = sequence++ % cases.length;
        const [route,resource,valid]=cases[i];
        const then=performance.now();
        const response=await route(new Request("https://fixture.example.test/api/marketplace?resource="+resource));
        assert.equal(response.status,200,resource);
        assert.match(response.headers.get("cache-control"),/no-store/);
        const bytes=await response.arrayBuffer();
        observed[i].push(performance.now()-then);
        assert.ok(valid(JSON.parse(new TextDecoder().decode(bytes)).data),resource);
      }
    }
    await Promise.all(Array.from({length:concurrency},next));
    const elapsed=performance.now()-start;
    return {concurrency, requests:sequence, elapsedMs:number(elapsed), requestsPerSecond:number(sequence*1000/elapsed),
      timingsMs:observed.map((list,i)=>{
        list.sort((a,b)=>a-b);
        const percentile = q => number(list[Math.ceil(q*list.length)-1]);
        return {resource:cases[i][1].split("&")[0], samples:list.length, p50:percentile(.5), p95:percentile(.95), p99:percentile(.99)};
      })};
  }
  await measure(1,3);
  const runs=[await measure(1,25),await measure(16,100)];
  assert.deepEqual(f.db.sqlite.prepare("PRAGMA foreign_key_check").all(),[]);
  assert.equal(f.db.sqlite.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  console.log(JSON.stringify({environment:"in-process SQLite, synthetic identities",runs},null,2));
} finally { f.db.close(); }
