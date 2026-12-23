import { MarketplaceError, requireCondition as need } from "./errors.mjs";

const types = {
  photo: { table: "mp_profile_photos", prefix: "profile-photos/" },
  intro: { table: "mp_intro_media", prefix: "host-intros/" },
};
const abandonedAfter = 30 * 60_000;

// Only an uncommitted upload can fail. A lost D1 response after a successful
// commit must never result in removing an object that is already in review.
async function discardFailed(db, bucket, table, id, key) {
  await bucket.delete(key);
  await db.prepare(`UPDATE ${table} SET object_key='erased/'||id
    WHERE id=? AND status='FAILED' AND object_key=?`).bind(id, key).run();
}

export async function storeUpload({ db, bucket, kind, actor, check, clock, id, key, bytes, contentType }) {
  const { table } = types[kind];
  try {
    await bucket.put(key, bytes, { httpMetadata: { contentType } });
    await check(actor);
    const result = await db.prepare(`UPDATE ${table} SET status='PENDING',updated_at=?
      WHERE id=? AND host_id=? AND status='UPLOADING' AND object_key=?
      AND EXISTS(SELECT 1 FROM mp_host_profiles h JOIN mp_users u ON u.id=h.user_id
        WHERE h.user_id=? AND h.status!='SUSPENDED' AND u.status='ACTIVE')`)
      .bind(clock(), id, actor.id, key, actor.id).run();
    if (result.meta.changes === 1) return;
  } catch {
    // Resolve ambiguous writes against D1 before considering a compensating delete.
  }
  const failed = await db.prepare(`UPDATE ${table} SET status='FAILED',updated_at=?
    WHERE id=? AND status='UPLOADING' AND object_key=?`).bind(clock(), id, key).run();
  if (failed.meta.changes === 1) {
    // A failed cleanup remains discoverable by its original object key.
    try { await discardFailed(db, bucket, table, id, key); } catch { /* scheduled retry */ }
  } else {
    const row = await db.prepare(`SELECT status FROM ${table} WHERE id=? AND host_id=?`).bind(id, actor.id).first();
    if (row?.status === "PENDING") return;
    if (row?.status === "FAILED") {
      // A late put can complete after the sweeper has already closed the reservation.
      try { await bucket.delete(key); } catch {
        await db.prepare(`UPDATE ${table} SET object_key=? WHERE id=? AND status='FAILED' AND object_key='erased/'||id AND byte_length>0`).bind(key, id).run();
      }
    }
  }
  throw new MarketplaceError("UPLOAD_FAILED", "The upload could not be completed. Try again.", 503);
}

export async function recoverUploads(db, bucket, now) {
  let failures = 0;
  for (const { table, prefix } of Object.values(types)) {
    const rows = await db.prepare(`SELECT id,object_key,host_id FROM ${table}
      WHERE ((status='UPLOADING' AND updated_at<?) OR status='FAILED')
      AND object_key=?||host_id||'/v2/'||id AND byte_length>0
      AND NOT EXISTS(SELECT 1 FROM mp_privacy_holds h WHERE h.user_id=${table}.host_id AND h.status='ACTIVE')
      ORDER BY updated_at,id LIMIT 5`)
      .bind(now - abandonedAfter, prefix).all();
    for (const row of rows.results) {
      try {
        const claimed = await db.prepare(`UPDATE ${table} SET status='FAILED',updated_at=?
          WHERE id=? AND object_key=? AND ((status='UPLOADING' AND updated_at<?) OR status='FAILED')
          AND NOT EXISTS(SELECT 1 FROM mp_privacy_holds h WHERE h.user_id=${table}.host_id AND h.status='ACTIVE')`)
          .bind(now, row.id, row.object_key, now - abandonedAfter).run();
        if (claimed.meta.changes) await discardFailed(db, bucket, table, row.id, row.object_key);
      } catch { failures++; }
    }
  }
  if (failures) throw Error("Unfinished upload cleanup needs another attempt");
}

export function mediaResponse(media, headers) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Security-Policy", "sandbox; default-src 'none'");
  if (media.size !== undefined) responseHeaders.set("Accept-Ranges", "bytes");
  if (media.unsatisfied) {
    responseHeaders.set("Content-Range", "bytes */" + media.size);
    return new Response(null, { status: 416, headers: responseHeaders });
  }
  responseHeaders.set("Content-Type", media.contentType);
  responseHeaders.set("Content-Length", String(media.byteLength));
  if (media.part) {
    const { offset, length } = media.part;
    responseHeaders.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${media.size}`);
  }
  return new Response(media.body, { status: media.part ? 206 : 200, headers: responseHeaders });
}

// Called only after access checks. Ignore unsupported multi-range requests and
// If-Range validators, serving the full representation as permitted by HTTP.
export async function readClip(bucket, row, range) {
  let part;
  const size = row.byte_length;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range?.trim() || "");
  if (match && (match[1] || match[2])) {
    const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (!Number.isSafeInteger(offset) || offset >= size || end < offset)
      return { unsatisfied: true, size };
    part = { offset, length: end - offset + 1 };
  }
  const object = await bucket.get(row.object_key, part ? { range: part } : undefined);
  need(object, "NOT_FOUND", "Introduction is unavailable.", 404);
  need(object.size === undefined || object.size === size, "MEDIA_UNAVAILABLE", "Introduction is temporarily unavailable.", 503);
  return { body: object.body, byteLength: part?.length ?? size, size, part };
}
