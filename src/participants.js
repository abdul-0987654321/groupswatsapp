'use strict';
/**
 * Strictly isolated per-university participant ledger & balance calculator.
 *
 * Every participant record is keyed by `${universityId}::${jid}` so data, trial credits,
 * partial transfers, remaining balances, and revenue NEVER mix across universities.
 */

const db = require('./storage/db');
const settings = require('./settings');
const { getCoaching, getUniversity } = require('./config');

const PAYMENT_STATUS = {
  OPEN: 'OPEN',
  PARTIAL: 'PARTIAL',
  PAID: 'PAID',
};

const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const now = () => new Date().toISOString();
const keyOf = (universityId, jid) => `${universityId}::${jid}`;

function universityOfPayment(p) {
  return p.universityId || getCoaching(p.coachingId)?.universityId || 'DEFAULT';
}

function effectivePaidOf(p) {
  if (typeof p.confirmedAmount === 'number' && Number.isFinite(p.confirmedAmount)) return p.confirmedAmount;
  if (typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount > 0) return p.amount;
  return Number(p.expectedAmount) || 0;
}

function isConfirmedMoney(p) {
  return p.status === 'VERIFIED' || p.status === 'PARTIAL';
}

function nextParticipantNumber() {
  let max = 0;
  for (const pt of db.all('participants')) {
    max = Math.max(max, Number(String(pt.id || '').replace(/\D/g, '')) || 0);
  }
  return 'P-' + settings.nextNumber('P', max);
}

function get(universityId, jid) {
  if (!universityId || !jid) return null;
  return db.get('participants', keyOf(universityId, jid));
}

function paymentsForUniversityAndJid(universityId, jid) {
  return db
    .all('payments')
    .filter((p) => p.jid === jid && universityOfPayment(p) === universityId)
    .sort((a, b) => String(a.receivedAt || '').localeCompare(String(b.receivedAt || '')));
}

/**
 * Computes the exact balance for one participant + package inside ONE university.
 * Trial credits ("Probetermin-Anrechnung") and partial transfers are strictly scoped
 * to this `universityId` and `jid`.
 */
function getPackageBalance(universityId, jid, coachingId) {
  const coaching = getCoaching(coachingId);
  if (!coaching || coaching.universityId !== universityId) return null;

  const packagePrice = round(coaching.price);
  const uniPayments = paymentsForUniversityAndJid(universityId, jid);
  const confirmed = uniPayments.filter(isConfirmedMoney);

  const directPaid = round(
    confirmed.filter((p) => p.coachingId === coachingId).reduce((s, p) => s + effectivePaidOf(p), 0)
  );

  let trialCredited = 0;
  if (coaching.creditsTrial) {
    const trialPaidTotal = round(
      confirmed.filter((p) => getCoaching(p.coachingId)?.isTrial).reduce((s, p) => s + effectivePaidOf(p), 0)
    );
    if (trialPaidTotal > 0) {
      // Ensure a trial payment is never credited twice across two different full packages in the same uni.
      const existing = get(universityId, jid);
      const consumedByOther =
        existing?.trialConsumedBy &&
        existing.trialConsumedBy !== coachingId &&
        confirmed.some((p) => p.coachingId === existing.trialConsumedBy);
      if (!consumedByOther) {
        trialCredited = Math.min(packagePrice, trialPaidTotal);
      }
    }
  }

  const totalPaid = round(trialCredited + directPaid);
  const rawRemaining = round(packagePrice - totalPaid);
  const isFulfilled = rawRemaining <= 0.009;
  const remainingAmount = isFulfilled ? 0 : Math.max(0, rawRemaining);
  const paymentStatus = isFulfilled
    ? PAYMENT_STATUS.PAID
    : totalPaid > 0
      ? PAYMENT_STATUS.PARTIAL
      : PAYMENT_STATUS.OPEN;

  const pendingReviewAmount = round(
    uniPayments
      .filter((p) => p.coachingId === coachingId && p.status === 'NEEDS_REVIEW' && typeof p.amount === 'number')
      .reduce((s, p) => s + p.amount, 0)
  );
  const transferCount = confirmed.filter((p) => p.coachingId === coachingId).length;

  return {
    universityId,
    jid,
    coachingId,
    packageName: coaching.name,
    packagePrice,
    trialCredited,
    directPaid,
    totalPaid,
    remainingAmount,
    isFulfilled,
    paymentStatus,
    pendingReviewAmount,
    transferCount,
  };
}

/** Which packages in this university has this participant completely paid for? */
function ownedPackagesFor(universityId, jid) {
  const uni = getUniversity(universityId);
  if (!uni) return [];
  const owned = [];
  for (const pkg of uni.packages) {
    const bal = getPackageBalance(universityId, jid, pkg.id);
    if (bal && bal.isFulfilled && (bal.directPaid > 0 || bal.trialCredited >= bal.packagePrice)) {
      owned.push(pkg.id);
    }
  }
  return owned;
}

/**
 * Reconciles and persists the participant ledger record for (universityId, jid).
 * Called when a package is chosen or a payment is received/decided.
 */
function reconcile(universityId, jid, { coachingId, customer, persist = true } = {}) {
  if (!universityId || !jid) return null;
  const existing = get(universityId, jid);
  const uniPayments = paymentsForUniversityAndJid(universityId, jid);
  const nonRejected = uniPayments.filter((p) => p.status !== 'REJECTED' && p.status !== 'SUPERSEDED');
  const latestPay = nonRejected[nonRejected.length - 1] || uniPayments[uniPayments.length - 1] || null;
  const activeCoachingId = coachingId || existing?.coachingId || latestPay?.coachingId || null;
  if (!activeCoachingId) return existing;

  const bal = getPackageBalance(universityId, jid, activeCoachingId);
  if (!bal) return existing;

  const c = customer || db.get('customers', jid);
  const ownedPackages = ownedPackagesFor(universityId, jid);

  // Mark trial credit as consumed once a creditsTrial package has received a confirmed direct payment or been fulfilled.
  let trialConsumedBy = existing?.trialConsumedBy || null;
  if (bal.trialCredited > 0 && (bal.directPaid > 0 || bal.isFulfilled)) {
    trialConsumedBy = activeCoachingId;
  }

  const confirmedPayments = uniPayments.filter(isConfirmedMoney);
  const totalUniversityPaid = round(confirmedPayments.reduce((s, p) => s + effectivePaidOf(p), 0));

  const record = {
    key: keyOf(universityId, jid),
    id: existing?.id || nextParticipantNumber(),
    universityId,
    jid,
    customerId: c?.id || existing?.customerId || '',
    phone: c?.phone || latestPay?.phone || existing?.phone || '',
    name: latestPay?.senderName || latestPay?.name || c?.name || c?.pushName || existing?.name || '',
    pushName: c?.pushName || existing?.pushName || '',
    coachingId: activeCoachingId,
    packageName: bal.packageName,
    packagePrice: bal.packagePrice,
    trialCredited: bal.trialCredited,
    directPaid: bal.directPaid,
    totalPaid: bal.totalPaid,
    totalUniversityPaid,
    remainingAmount: bal.remainingAmount,
    paymentStatus: bal.paymentStatus,
    pendingReviewAmount: bal.pendingReviewAmount,
    transferCount: bal.transferCount,
    ownedPackages,
    trialConsumedBy,
    createdAt: existing?.createdAt || latestPay?.receivedAt || now(),
    updatedAt: now(),
  };

  if (persist) db.put('participants', record);
  return record;
}

/** Lists all participants for ONE university (never mixes across universities). */
function forUniversity(universityId) {
  const map = new Map();
  for (const pt of db.all('participants')) {
    if (pt.universityId !== universityId) continue;
    const fresh = reconcile(universityId, pt.jid, { coachingId: pt.coachingId, persist: false });
    if (fresh) map.set(pt.jid, fresh);
  }
  // Include any legacy payment-only jids that don't have a persisted participant row yet.
  for (const p of db.all('payments')) {
    if (universityOfPayment(p) !== universityId) continue;
    if (!map.has(p.jid)) {
      const fresh = reconcile(universityId, p.jid, { persist: false });
      if (fresh) map.set(p.jid, fresh);
    }
  }
  return Array.from(map.values()).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

/** Re-keys participant records when a LID-only WhatsApp contact gains a phone JID. */
function rekeyJid(oldJid, newJid, phone) {
  for (const pt of db.all('participants')) {
    if (pt.jid !== oldJid) continue;
    db.remove('participants', pt.key);
    const updated = { ...pt, key: keyOf(pt.universityId, newJid), jid: newJid, phone: phone || pt.phone };
    db.put('participants', updated);
  }
}

/** Deletes all participant records for a jid (used when deleting a chat/customer). */
function removeByJid(jid) {
  let count = 0;
  for (const pt of db.all('participants')) {
    if (pt.jid === jid) {
      db.remove('participants', pt.key);
      count++;
    }
  }
  return count;
}

module.exports = {
  PAYMENT_STATUS,
  round,
  keyOf,
  universityOfPayment,
  effectivePaidOf,
  isConfirmedMoney,
  get,
  getPackageBalance,
  ownedPackagesFor,
  reconcile,
  forUniversity,
  rekeyJid,
  removeByJid,
};
