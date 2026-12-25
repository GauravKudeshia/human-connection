import { CompactEncrypt, compactDecrypt } from "jose";
import { Secret, TOTP } from "otpauth";
import { requireCondition as need } from "./errors.mjs";

const bytes = new TextEncoder();
const encode = value => Buffer.from(value).toString("base64url");
const digest = async text => encode(await crypto.subtle.digest("SHA-256",bytes.encode(text)));
const fresh = () => encode(crypto.getRandomValues(new Uint8Array(18)));
const stale = () => need(false,"MFA_EXPIRED","Start staff sign-in again.",401);
const fiveMinutes = 300000;
const limit = 6;

export function localMfa(config) {
  return config.MARKETPLACE_STAFF_MFA === "totp" || !!config.MARKETPLACE_OWNER_MFA;
}

export function isOwner(config, claims) {
  return typeof claims.email === "string" && claims.email.trim().toLowerCase() ===
    config.MARKETPLACE_BETA_OWNER_EMAIL?.trim().toLowerCase();
}

async function settings(config) {
  let data;
  try { data = JSON.parse(config.MARKETPLACE_OWNER_MFA); } catch { /* fail closed below */ }
  const owner = config.MARKETPLACE_BETA_OWNER_EMAIL?.trim().toLowerCase();
  need(config.MARKETPLACE_MODE==="staging" && config.MARKETPLACE_BETA_ACCESS==="invite" &&
    config.MARKETPLACE_STAFF_MFA==="totp" && owner && /^[\w-]{43}$/.test(data?.key) &&
    /^[\w-]{43}$/.test(data?.setup) && Number.isSafeInteger(data?.until) &&
    data.owner === await digest(owner) && data.origin === config.MARKETPLACE_APP_ORIGIN,
    "MFA_CONFIGURATION","Staff verification needs configuration.",503);
  return {key:Buffer.from(data.key,"base64url"),slot:await digest(data.key),setup:data.setup,until:data.until};
}

function authenticator(secret) {
  return new TOTP({issuer:"Stay a Sec",label:"Beta admin",period:30,digits:6,algorithm:"SHA1",secret});
}

export async function ownerPaired(db,config) {
  const {slot}=await settings(config);
  return !!await db.prepare(`SELECT 1 FROM mp_owner_mfa f JOIN mp_beta_access b ON b.subject_hash=f.subject_hash
    WHERE b.id='owner' AND b.revoked_at IS NULL AND f.slot=? AND f.generation IS NOT NULL`).bind(slot).first();
}

export async function activeFactor(db,config,subjectHash,generation) {
  if (!generation) return false;
  const {slot}=await settings(config);
  return !!await db.prepare("SELECT 1 FROM mp_owner_mfa WHERE slot=? AND subject_hash=? AND generation=?")
    .bind(slot,subjectHash,generation).first();
}

export async function ownerChallenge(db,config,claims,challenge,now) {
  const {slot,key,setup,until}=await settings(config);
  need(isOwner(config,claims) && claims.email_verified === true && claims.sub?.startsWith("auth0|") &&
    Number.isSafeInteger(claims.auth_time) && claims.auth_time*1000 >= now-fiveMinutes &&
    claims.auth_time*1000 <= now+30000 && claims.exp*1000 > now,
    "OWNER_MFA_REQUIRED","Use your verified staff email and password.",403);
  const subject=await digest("stay-a-sec:beta:subject:"+claims.sub);
  const binding=await digest(challenge);
  const expires=Math.min(now+fiveMinutes,claims.exp*1000,(claims.auth_time+600)*1000);
  const match="slot=? AND subject_hash=? AND challenge_hash=? AND challenge_until>?";
  const sql=(q,...params)=>db.prepare(q).bind(...params);
  const bound=(q,...params)=>sql(q,...params,slot,subject,binding,now);
  const context=bytes.encode(slot+":"+subject);

  async function begin() {
    const owner=await sql("SELECT subject_hash,revoked_at FROM mp_beta_access WHERE id='owner'").first();
    need(!owner || (!owner.revoked_at && owner.subject_hash===subject),
      "OWNER_MFA_REQUIRED","Use the original verified staff identity.",403);
    // A new password login replaces any unfinished challenge, never the rate limit.
    const r=await sql(`INSERT INTO mp_owner_mfa(slot,subject_hash,challenge_hash,challenge_until,window_start)
      VALUES(?,?,?,?,?) ON CONFLICT(slot) DO UPDATE SET
      subject_hash=excluded.subject_hash, challenge_hash=excluded.challenge_hash,
      challenge_until=excluded.challenge_until,pending_cipher=NULL
      WHERE subject_hash=excluded.subject_hash OR active_cipher IS NULL`,slot,subject,binding,expires,now).run();
    if (!r.meta.changes) stale();
    return expires;
  }

  async function read() {
    const row=await bound("SELECT * FROM mp_owner_mfa WHERE "+match).first();
    if (!row) stale();
    return row;
  }
  async function open(cipher) {
    const {plaintext,protectedHeader}=await compactDecrypt(cipher,key,
      {keyManagementAlgorithms:["dir"],contentEncryptionAlgorithms:["A256GCM"]});
    if (protectedHeader.kid !== encode(context)) stale();
    return authenticator(Secret.fromBase32(new TextDecoder().decode(plaintext)));
  }
  async function state() {
    const row=await read();
    if(row.pending_cipher) return {stage:"pair",otp:await open(row.pending_cipher)};
    need(row.active_cipher || now<until,"MFA_SETUP_EXPIRED","Request a new setup code from the site operator.",410);
    return {stage:row.active_cipher?"verify":"setup"};
  }

  async function verify(action,value) {
    // This counter is shared across devices, callback restarts and recovery attempts.
    const cut=now-fiveMinutes;
    const row=await bound(`UPDATE mp_owner_mfa SET attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,
      window_start=CASE WHEN window_start<=? THEN ? ELSE window_start END
      WHERE (attempts<? OR window_start<=?) AND `+match+" RETURNING *",cut,cut,now,limit,cut).first();
    if (!row) {
      await read();
      need(false,"MFA_THROTTLED","Too many tries. Wait five minutes and sign in again.",429);
    }
    const bad=()=>need(false,"MFA_INVALID","That code didn’t work. Check the code and try again.",400);
    if(action==="setup" || action==="recover") {
      if (row.pending_cipher) stale();
      const recovery=JSON.parse(row.recovery_hashes);
      const hash=await digest(value);
      if (action==="setup") {
        need(row.active_cipher || now<until,"MFA_SETUP_EXPIRED","Request a new setup code from the site operator.",410);
        if (row.active_cipher || hash!==setup) bad();
      } else {
        const index=recovery.indexOf(hash);
        if (!row.active_cipher || index<0) bad();
        recovery.splice(index,1);
      }
      const otp=authenticator(new Secret({size:20}));
      const cipher=await new CompactEncrypt(bytes.encode(otp.secret.base32))
        .setProtectedHeader({alg:"dir",enc:"A256GCM",kid:encode(context)}).encrypt(key);
      const r=await bound(`UPDATE mp_owner_mfa SET pending_cipher=?, recovery_hashes=?
        WHERE pending_cipher IS NULL AND recovery_hashes=? AND `+match,
        cipher,JSON.stringify(recovery),row.recovery_hashes).run();
      if (!r.meta.changes) stale();
      return {pair:true};
    }
    const pairing=!!row.pending_cipher;
    if (action!=="verify" || !/^\d{6}$/.test(value) || !(row.pending_cipher || row.active_cipher)) bad();
    const otp=await open(row.pending_cipher || row.active_cipher);
    const delta=otp.validate({token:value,timestamp:now,window:1});
    if (delta===null) bad();
    const step=Math.floor(now/30000)+delta;
    const generation=pairing?fresh():row.generation;
    const codes=pairing?Array.from({length:6},fresh):[];
    const hashes=pairing?JSON.stringify(await Promise.all(codes.map(digest))):row.recovery_hashes;
    // One atomic winner per challenge and time step, including two different browsers.
    const r=await bound(`UPDATE mp_owner_mfa SET generation=?,active_cipher=?,last_step=?,recovery_hashes=?,
      challenge_hash=NULL,challenge_until=NULL,pending_cipher=NULL,attempts=0,window_start=?
      WHERE pending_cipher IS ? AND (pending_cipher IS NOT NULL OR last_step<?) AND `+match,
      generation,row.pending_cipher || row.active_cipher,step,hashes,now,row.pending_cipher,step).run();
    if (!r.meta.changes) bad();
    return {generation,codes};
  }
  async function cancel() {
    await bound("UPDATE mp_owner_mfa SET pending_cipher=NULL,challenge_hash=NULL,challenge_until=NULL WHERE "+match).run();
  }
  return {begin,state,verify,cancel};
}
