'use strict';
/**
 * Payment records: created from a receipt, decided automatically (VERIFIED / PARTIAL)
 * or by an admin (VERIFIED / PARTIAL / REJECTED). NEEDS_REVIEW = waiting for an admin.
 *
 * Strictly isolated per universityId: trial credits, partial transfer sums, and
 * remaining balance calculations never cross university boundaries.
 */

const db = require('./storage/db');
const log = require('./log');
const { getCoaching, CURRENCY, MODE, ACCOUNTS } = require('./config');
const customers = require('./customers');
const participants = require('./participants');
const { readReceipt } = require('./receipt-reader');
const { verify } = require('./verify');
const { fingerprints } = require('./image-hash');
const { normalizeCurrency } = require('./money');

const STATUS = {
  VERIFIED: 'VERIFIED',
  PARTIAL: 'PARTIAL',
  NEEDS_REVIEW: 'NEEDS_REVIEW',
  REJECTED: 'REJECTED',
  SUPERSEDED: 'SUPERSEDED', // an older pending receipt replaced by a newer one for the same booking
};

const now = () => new Date().toISOString();

function nextPaymentId() {
  let max = 0;
  for (const p of db.all('payments')) max = Math.max(max, Number(String(p.id).replace(/\D/g, '')) || 0);
  return 'Z-' + require('./settings').nextNumber('Z', max);
}

function all() {
  return db
    .all('payments')
    .sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt)) || String(b.id).localeCompare(String(a.id)));
}

function get(id) {
  return db.get('payments', id);
}

function forCustomer(jid, universityId = null) {
  return all().filter(
    (p) => p.jid === jid && (!universityId || participants.universityOfPayment(p) === universityId)
  );
}

function forUniversity(universityId) {
  return all().filter((p) => participants.universityOfPayment(p) === universityId);
}

/**
 * Reads + checks a receipt (does not message anyone).
 * Automatically factors in per-university trial credits and prior partial payments.
 */
async function processReceipt({ customer, coaching, buffer, mimeType, receivedAt }) {
  const universityId = coaching.universityId || 'DEFAULT';
  const balBefore = participants.getPackageBalance(universityId, customer.jid, coaching.id) || {
    packagePrice: coaching.price,
    trialCredited: 0,
    directPaid: 0,
    totalPaid: 0,
    remainingAmount: coaching.price,
  };
  const expectedAmount = balBefore.remainingAmount > 0 ? balBefore.remainingAmount : coaching.price;

  const fp = await fingerprints(buffer, mimeType);
  const id = nextPaymentId();
  const ext = mimeType === 'application/pdf' ? 'pdf' : (mimeType.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const [readRes, fileRes] = await Promise.allSettled([
    readReceipt(buffer, mimeType, { accounts: ACCOUNTS, amount: expectedAmount, currency: CURRENCY }),
    db.putFile(`${id}_${customer.phone || customer.id}.${ext}`, mimeType, buffer),
  ]);
  if (fileRes.status === 'rejected') log.error(`Saving screenshot ${id} to Drive failed: ${fileRes.reason?.message}`);

  const previousPayments = db.all('payments');
  let result;
  let extracted = null;
  if (readRes.status === 'fulfilled') {
    extracted = readRes.value;
    result = verify(extracted, {
      coaching,
      expectedAmount,
      allowPartial: true,
      receivedAt,
      priceSentAt: customer.priceSentAt,
      imageHash: fp.imageHash,
      thumbnail: fp.thumbnail,
      previousPayments,
    });
  } else {
    log.error(`Reading receipt ${id} failed: ${readRes.reason?.message}`);
    result = {
      status: STATUS.NEEDS_REVIEW,
      isPartial: false,
      reasons: [`Beleg konnte nicht automatisch gelesen werden (${readRes.reason?.message || 'Fehler'})`],
      checks: [],
      paymentDate: null,
      senderName: null,
      duplicateOf: null,
    };
  }

  // Only supersede an older NEEDS_REVIEW receipt for the exact same customer, university, and coaching.
  for (const p of previousPayments) {
    if (
      p.jid === customer.jid &&
      p.status === STATUS.NEEDS_REVIEW &&
      participants.universityOfPayment(p) === universityId &&
      p.coachingId === coaching.id
    ) {
      db.put('payments', { ...p, status: STATUS.SUPERSEDED, supersededBy: id, decidedAt: now() });
    }
  }

  const autoDecided = result.status === STATUS.VERIFIED || result.status === STATUS.PARTIAL;
  let payment = {
    id,
    universityId,
    universityName: coaching.universityName || universityId,
    jid: customer.jid,
    customerId: customer.id,
    phone: customer.phone,
    name: result.senderName || customer.pushName || null,
    coachingId: coaching.id,
    coachingName: coaching.name,
    packagePrice: balBefore.packagePrice,
    trialCreditApplied: balBefore.trialCredited,
    expectedAmount,
    expectedCurrency: CURRENCY,
    mode: MODE,
    amount: extracted?.amount ?? null,
    currency: extracted?.currency ?? null,
    paymentDate: result.paymentDate,
    status: result.status,
    reasons: result.reasons,
    checks: result.checks,
    senderName: result.senderName,
    duplicateOf: result.duplicateOf,
    extracted,
    imageHash: fp.imageHash,
    thumbnail: fp.thumbnail,
    screenshotFileId: fileRes.status === 'fulfilled' ? fileRes.value : null,
    mimeType,
    receivedAt,
    decidedAt: autoDecided ? now() : null,
    decidedBy: autoDecided ? 'auto' : null,
    linkSent: false,
  };
  db.put('payments', payment);

  const participant = participants.reconcile(universityId, customer.jid, { coachingId: coaching.id, customer });
  if (participant) {
    payment = {
      ...payment,
      remainingAfter: participant.remainingAmount,
      totalPaidAfter: participant.totalPaid,
      paymentStatusAfter: participant.paymentStatus,
    };
    db.put('payments', payment);
  }

  log.info(
    `Receipt ${id} (${universityId}) from ${customer.phone || customer.jid} for ${coaching.id}: ${payment.status}` +
      `${payment.reasons.length ? ' – ' + payment.reasons.join('; ') : ''}`
  );
  return payment;
}

function decide(id, status, by = 'admin', note = '', { confirmedAmount, markFullPaid = false } = {}) {
  const p = get(id);
  if (!p) throw new Error('Zahlung nicht gefunden');
  const coaching = getCoaching(p.coachingId);
  const universityId = participants.universityOfPayment(p);
  const customer = customers.get(p.jid);

  if (status === STATUS.VERIFIED || status === STATUS.PARTIAL) {
    // Compute balance BEFORE including this payment so markFullPaid knows exact remaining amount
    const withoutThis = { ...p, status: STATUS.REJECTED };
    db.put('payments', withoutThis);
    const balBefore = participants.getPackageBalance(universityId, p.jid, p.coachingId) || {
      remainingAmount: p.expectedAmount || coaching?.price || 0,
    };

    const sameCurrency = !p.currency || normalizeCurrency(p.currency) === (p.expectedCurrency || CURRENCY);
    const rawAmount = sameCurrency && typeof p.amount === 'number' ? p.amount : null;
    const defaultAdminAmount =
      rawAmount != null
        ? coaching?.isTrial && rawAmount > coaching.price
          ? coaching.price
          : rawAmount
        : balBefore.remainingAmount || p.expectedAmount || 0;

    const resolvedAmount = markFullPaid
      ? Math.max(rawAmount ?? 0, balBefore.remainingAmount)
      : typeof confirmedAmount === 'number' && Number.isFinite(confirmedAmount)
        ? confirmedAmount
        : defaultAdminAmount;

    let updated = {
      ...p,
      status: STATUS.PARTIAL,
      confirmedAmount: resolvedAmount,
      decidedAt: now(),
      decidedBy: by,
      note: note || p.note || '',
    };
    db.put('payments', updated);

    const bal = participants.getPackageBalance(universityId, p.jid, p.coachingId);
    const fulfilled = bal ? bal.isFulfilled : true;
    updated = {
      ...updated,
      status: fulfilled ? STATUS.VERIFIED : STATUS.PARTIAL,
      remainingAfter: bal ? bal.remainingAmount : 0,
      totalPaidAfter: bal ? bal.totalPaid : resolvedAmount,
      paymentStatusAfter: bal ? bal.paymentStatus : 'PAID',
    };
    db.put('payments', updated);

    const participant = participants.reconcile(universityId, p.jid, { coachingId: p.coachingId, customer });
    if (customer) {
      customer.universityId = universityId;
      customer.coachingId = p.coachingId;
      customer.stage = fulfilled ? customers.STAGES.VERIFIED : customers.STAGES.AWAITING_SCREENSHOT;
      customers.save(customer);
    }
    return { payment: updated, customer, coaching, balance: bal, participant };
  }

  const updated = { ...p, status, decidedAt: now(), decidedBy: by, note: note || p.note || '' };
  db.put('payments', updated);
  const participant = participants.reconcile(universityId, p.jid, { coachingId: p.coachingId, customer });
  if (customer) {
    if (status === STATUS.REJECTED && customer.stage !== customers.STAGES.VERIFIED) {
      customer.stage = customers.STAGES.AWAITING_SCREENSHOT;
      customer.universityId = universityId;
      customer.coachingId = p.coachingId;
    }
    customers.save(customer);
  }
  const bal = participants.getPackageBalance(universityId, p.jid, p.coachingId);
  return { payment: updated, customer, coaching, balance: bal, participant };
}

function markLinkSent(id) {
  const p = get(id);
  if (p) db.put('payments', { ...p, linkSent: true, linkSentAt: now() });
}

/** The latest VERIFIED payment of a customer (optionally scoped to one university). */
function latestVerified(jid, universityId = null) {
  return (
    forCustomer(jid, universityId).find((p) => {
      if (p.status !== STATUS.VERIFIED) return false;
      const uni = participants.universityOfPayment(p);
      const bal = participants.getPackageBalance(uni, jid, p.coachingId);
      return bal ? bal.isFulfilled : true;
    }) || null
  );
}

/** The customer's verified payment for one specific coaching inside its university (strictly isolated). */
function verifiedFor(jid, coachingId, universityId = null) {
  const coaching = getCoaching(coachingId);
  const uni = universityId || coaching?.universityId;
  if (!uni) return null;
  const bal = participants.getPackageBalance(uni, jid, coachingId);
  if (!bal || !bal.isFulfilled) return null;
  return (
    forCustomer(jid, uni).find(
      (p) => (p.status === STATUS.VERIFIED || p.status === STATUS.PARTIAL) && p.coachingId === coachingId
    ) || null
  );
}

module.exports = {
  STATUS,
  all,
  get,
  forCustomer,
  forUniversity,
  processReceipt,
  decide,
  markLinkSent,
  latestVerified,
  verifiedFor,
};
