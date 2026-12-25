import { createHash, randomBytes } from "node:crypto";

// Operator-side only. The activation code never reaches Wrangler. No real seed
// exists until a verified staff login also proves possession of the local code.
export function ownerMaterial(owner,origin,now=Date.now()) {
  const hash=value=>createHash("sha256").update(value).digest("base64url");
  const code=randomBytes(18).toString("base64url");
  const until=now+7*86400000;
  const binding=JSON.stringify({
    key:randomBytes(32).toString("base64url"), owner:hash(owner.trim().toLowerCase()),
    origin, setup:hash(code), until,
  });
  return {code,until,binding};
}
