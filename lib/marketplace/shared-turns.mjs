import { requireCondition as need } from "./errors.mjs";
import { pickRounds, paceOptions } from "../conversation-cards.mjs";
import { version } from "./beta-access.mjs";

const lifetime = 5 * 60_000;

// The enclosing service authenticates the participant and enforces the request quota.
// Re-check presence and account status at the database mutation, including both invitations.
function active(privateBeta) {
  return ` FROM mp_bookings b JOIN mp_wallet_calls w ON w.booking_id=b.id
    JOIN mp_users guest ON guest.id=b.customer_id AND guest.status='ACTIVE'
    JOIN mp_users host ON host.id=b.host_id AND host.status='ACTIVE'
    JOIN mp_host_profiles h ON h.user_id=b.host_id AND h.status='APPROVED'
    LEFT JOIN mp_activity_sessions a ON a.booking_id=b.id
    WHERE b.id=? AND b.status='LIVE' AND w.status='RUNNING'
    AND MIN(w.customer_until,w.host_until,w.ends_at)>?
    AND NOT EXISTS(SELECT 1 FROM mp_blocks WHERE
      (owner_id=b.customer_id AND blocked_id=b.host_id) OR (owner_id=b.host_id AND blocked_id=b.customer_id))
    ${privateBeta ? `AND (SELECT COUNT(DISTINCT user_id) FROM mp_beta_access
      WHERE user_id IN (b.customer_id,b.host_id) AND revoked_at IS NULL AND accepted_at IS NOT NULL
        AND policy_version='${version}')=2` : ""}`;
}

export async function readTurn(db, booking, actor, state, now, privateBeta) {
  const guest = actor.id === booking.customer_id;
  const pace = booking.experience === "hear";
  if (booking.status !== "LIVE" || (!pace && (!pickRounds(state?.activity_id) || state.completed))) return state;
  const revision = pace ? 0 : state.revision;
  const row = await db.prepare(`SELECT t.guest_choice,t.host_choice FROM mp_shared_turns t
    WHERE t.booking_id=? AND t.kind=? AND t.revision=? AND t.expires_at>?
    AND EXISTS(SELECT 1 ${active(privateBeta)} AND (t.kind='pace' OR a.revision=t.revision))`)
    .bind(booking.id,pace ? "pace" : "pick",revision,now,booking.id,now).first();
  if (pace) return { ...state, revision: state?.revision ?? 0, pace: row?.guest_choice ?? null };
  const own = guest ? row?.guest_choice : row?.host_choice;
  const other = guest ? row?.host_choice : row?.guest_choice;
  // Do not expose the peer's selection or even which side they picked through metadata.
  return { ...state, turn: { own: own ?? null, other: own == null ? null : other ?? null } };
}

export async function recordTurn(db, booking, actor, payload, now, privateBeta) {
  const {operation, choice, revision} = payload;
  const guest = actor.id === booking.customer_id;
  const pace = operation === "pace";
  if (pace) {
    need(guest, "FORBIDDEN", "Only the guest can set the pace.", 403);
    need(booking.experience === "hear" && (choice === null ||
      (Number.isSafeInteger(choice) && choice >= 0 && choice < paceOptions.length)),
      "VALIDATION", "Choose a listening preference or clear it.", 400);
  } else {
    need(operation === "pick" && [0,1].includes(choice) && ["laugh","distract"].includes(booking.experience),
      "VALIDATION", "Choose one of the two answers.", 400);
  }
  const activity = booking.experience === "laugh" ? "laugh-banter" : "distract-games";
  const side = guest ? "guest_choice" : "host_choice";
  const other = guest ? "host_choice" : "guest_choice";
  const different = "mp_shared_turns.revision<>excluded.revision OR mp_shared_turns.expires_at<=?";
  const guestChoice = guest ? choice : null;
  const hostChoice = guest ? null : choice;
  const result = await db.prepare(`INSERT INTO mp_shared_turns(booking_id,revision,kind,guest_choice,host_choice,expires_at)
      SELECT b.id,?,?,?,?,MIN(w.ends_at,?) ${active(privateBeta)}
      ${pace ? "" : "AND a.activity_id=? AND a.completed=0 AND a.revision=? AND a.prompt_index BETWEEN 0 AND ?"}
      ON CONFLICT(booking_id) DO UPDATE SET
        revision=excluded.revision,kind=excluded.kind,${side}=excluded.${side},
        ${other}=CASE WHEN ${different} THEN NULL ELSE mp_shared_turns.${other} END,
        expires_at=excluded.expires_at
      ${pace ? "" : `WHERE ${different} OR mp_shared_turns.${side} IS NULL OR mp_shared_turns.${side}=excluded.${side}`}`)
    .bind(pace ? 0 : revision,operation,guestChoice,hostChoice,now+lifetime,booking.id,now,
      ...(pace ? [] : [activity,revision,pickRounds(activity).length-1]),now,...(pace ? [] : [now])).run();
  need(result.meta.changes === 1, "TURN_CHANGED", "This choice is no longer available. Check the current card.", 409);
  return { saved: true };
}

export function pruneTurns(db, now) {
  return db.prepare(`DELETE FROM mp_shared_turns WHERE booking_id IN (
    SELECT booking_id FROM mp_shared_turns WHERE expires_at<=? ORDER BY expires_at LIMIT 100
  )`).bind(now);
}
