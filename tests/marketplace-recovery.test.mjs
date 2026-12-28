import test from "node:test";
import assert from "node:assert/strict";
import { backup } from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { marketplaceFixture } from "./marketplace-fixture.mjs";
import { sqliteD1 } from "./marketplace-db.mjs";
import { createMarketplace } from "../lib/marketplace/store.mjs";
import { createExperienceService } from "../lib/marketplace/experience.mjs";
import { createOnboarding } from "../lib/marketplace/onboarding.mjs";
import { createPrivacy, assertIdentityAvailable } from "../lib/marketplace/privacy.mjs";
import { withdrawMedia } from "../lib/marketplace/media-storage.mjs";

const policy = { approved:true, version:"local-rehearsal-only", deletionDelayMs:0, financialRetentionMs:0,
  safetyRetentionMs:0, operationalRetentionMs:0, telemetryRetentionMs:0, authenticationRetentionMs:0 };
const photo = {consent:true, altText:"Synthetic portrait", bytes: Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==","base64")};
function storage(objects) {
  return {
    async put(key, bytes) { objects.set(key, Uint8Array.from(bytes)); },
    async get(key) { return objects.has(key) ? {body:objects.get(key)} : null; },
    async delete(key) { objects.delete(key); },
  };
}

test("withdrawal is scoped, stale-safe and cannot expose a previous approved photo", async t => {
  const f = await marketplaceFixture();
  t.after(()=>f.db.close());
  const objects = new Map();
  const x = createExperienceService(f.db, {clock:f.clock,authorize:f.service.authorize,bucket:storage(objects)});
  const [host,other] = f.hosts;
  const first = await x.uploadPhoto(host,photo,"first");
  await x.photoReview(f.reviewer,{photoId:first.photoId,status:"APPROVED",reason:"Synthetic approval"});
  const otherPhoto = await x.uploadPhoto(other,photo,"unrelated");
  const latest = await x.uploadPhoto(host,photo,"new");
  const withdraw = (overrides={}) => withdrawMedia(f.db,host,{kind:"photo",latestId:latest.photoId,confirm:true,...overrides},f.clock);
  for (const latestId of [first.photoId,otherPhoto.photoId]) await assert.rejects(withdraw({latestId}),{code:"STALE_MEDIA"});
  await assert.rejects(withdraw({confirm:false}),{status:400});
  assert.ok(await x.photo(f.customer,first.photoId));
  assert.equal((await withdraw()).changed,2);
  assert.equal((await withdraw()).changed,0);
  assert.ok((await x.photos(host)).every(row=>row.status==="WITHDRAWN" && !row.alt_text));
  await assert.rejects(x.photo(f.customer,first.photoId),{status:404});
  await assert.rejects(x.photoReview(f.reviewer,{photoId:latest.photoId,status:"APPROVED",reason:"Stale"}),{status:409});
  assert.equal((await x.photos(f.reviewer,true)).length,1);
  assert.equal((await x.uploadPhoto(host,photo,"new")).status,"WITHDRAWN");
  assert.equal(objects.size,3);
  assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM mp_audit_events WHERE action='media-withdrawn'").get().n,1);
});

test("isolated backup restores held private media, closed-account restrictions, receipt and subsequent erasure", async t => {
  const dir = await mkdtemp(join(tmpdir(),"stayasec-rehearsal-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const f = await marketplaceFixture({hostCount:1});
  t.after(()=>f.db.close());
  const [host] = f.hosts;
  const objects = new Map();
  const settings = {clock:f.clock, authorize:f.service.authorize, bucket:storage(objects), policy};
  const x = createExperienceService(f.db, settings);
  await x.uploadPhoto(host,photo,"snapshot");
  await createOnboarding(f.db,settings).uploadIntro(host,{
    consent:true,durationSeconds:20,contentType:"audio/mp4",transcript:"Synthetic voice",
    bytes:Uint8Array.from([0,0,0,0,102,116,121,112,109,112,52,50]),
  },"clip");
  const privacy = createPrivacy(f.db,settings);
  const {requestId, receiptToken} = await privacy.request(host,{confirm:true},"close");
  const hold = await privacy.hold(f.admin,{requestId,action:"PLACE",scope:"ALL",reason:"Rehearsal"},"hold");
  assert.equal(objects.size,2);

  // Restore independently from a consistent point without reapplying any schema.
  const file = join(dir,"synthetic.sqlite");
  await backup(f.db.sqlite,file);
  const restored = sqliteD1(file,{migrate:false});
  t.after(()=>restored.close());
  const copy = structuredClone(objects);
  const market = createMarketplace(restored,{clock:f.clock});
  const verify = createPrivacy(restored,{...settings,authorize:market.authorize,bucket:storage(copy)});
  assert.deepEqual(restored.sqlite.prepare("PRAGMA foreign_key_check").all(),[]);
  assert.equal(restored.sqlite.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  const keys = restored.sqlite.prepare("SELECT object_key FROM mp_intro_media UNION ALL SELECT object_key FROM mp_profile_photos").all();
  assert.equal(keys.length,2);
  for (const {object_key:key} of keys) assert.deepEqual(copy.get(key),objects.get(key));
  const restoredAdmin = await market.provisionIdentity({subject:"test-admin",stepUp:true});
  await assert.rejects(assertIdentityAvailable(restored,"test-host-0"),{status:403});
  assert.equal((await verify.run()).waiting,1);
  assert.equal(copy.size,2);
  assert.equal((await verify.receipt(receiptToken)).status,"WAITING");
  await verify.hold(restoredAdmin,{action:"RELEASE",requestId,holdId:hold.holdId,reason:"End test"},"release");
  assert.equal((await verify.run()).erased,1);
  assert.equal((await verify.receipt(receiptToken)).status,"COMPLETED");
  assert.equal(copy.size,0);
  assert.equal(objects.size,2);
  assert.equal((await verify.run()).erased,0);
  assert.equal(restored.sqlite.prepare("SELECT transcript FROM mp_intro_media").get().transcript,"");
  assert.equal(restored.sqlite.prepare("SELECT alt_text FROM mp_profile_photos").get().alt_text,"");
  assert.deepEqual(restored.sqlite.prepare("PRAGMA foreign_key_check").all(),[]);
  await assert.rejects(assertIdentityAvailable(restored,"test-host-0"),{status:403});
});
