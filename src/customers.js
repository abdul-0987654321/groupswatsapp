'use strict';
/**
 * Customer records + chat history.
 *
 * WhatsApp may address the same person by phone JID (…@s.whatsapp.net) or by LID (…@lid).
 * Customers are keyed by the phone JID when known, and the LID is kept as an alias so
 * the conversation state is never split in two.
 */

const crypto = require('crypto');
const db = require('./storage/db');

const STAGES = {
  NEW: 'new',
  ASK_COACHING: 'ask_coaching',
  CONFIRM_COACHING: 'confirm_coaching', // AI guessed a coaching → customer must say yes first
  ASK_PACKAGE: 'ask_package', // a menu trigger (e.g. "812") was sent → customer picks a package 1–5
  AWAITING_SCREENSHOT: 'awaiting_screenshot',
  IN_REVIEW: 'in_review',
  VERIFIED: 'verified',
};

const now = () => new Date().toISOString();

function phoneFromJid(jid) {
  if (!jid || !jid.endsWith('@s.whatsapp.net')) return null;
  return '+' + jid.split('@')[0].split(':')[0];
}

/** Resolves the identity of the sender of an incoming message. */
function identify(msg) {
  const remote = msg.key.remoteJid;
  const alt = msg.key.remoteJidAlt || null;
  const pnJid = remote.endsWith('@s.whatsapp.net') ? remote : alt?.endsWith('@s.whatsapp.net') ? alt : null;
  const lid = remote.endsWith('@lid') ? remote : alt?.endsWith('@lid') ? alt : null;
  return { replyJid: remote, pnJid, lid };
}

function findByLid(lid) {
  return lid ? db.all('customers').find((c) => c.lid === lid) || null : null;
}

function nextCustomerNumber() {
  let max = 0;
  for (const c of db.all('customers')) max = Math.max(max, Number(String(c.id || '').replace(/\D/g, '')) || 0);
  return 'K-' + require('./settings').nextNumber('K', max);
}

/** Returns the (possibly new) customer for an incoming message and records name/addressing changes. */
function getOrCreate(msg) {
  const { replyJid, pnJid, lid } = identify(msg);
  let c = (pnJid && db.get('customers', pnJid)) || findByLid(lid) || db.get('customers', replyJid);
  if (c && pnJid && c.jid !== pnJid) {
    // First time we learn the phone number for a LID-only customer: re-key the record.
    const oldJid = c.jid;
    db.remove('customers', oldJid);
    c = { ...c, jid: pnJid, phone: phoneFromJid(pnJid) };
    for (const p of db.all('payments')) if (p.jid === oldJid) db.put('payments', { ...p, jid: pnJid, phone: c.phone });
    for (const inv of db.all('invoices')) if (inv.jid === oldJid) db.put('invoices', { ...inv, jid: pnJid, phone: c.phone });
    require('./participants').rekeyJid(oldJid, pnJid, c.phone);
  }
  if (!c) {
    const jid = pnJid || replyJid;
    c = {
      jid,
      id: nextCustomerNumber(),
      phone: phoneFromJid(jid),
      lid,
      name: null,
      pushName: null,
      replyJid,
      stage: STAGES.NEW,
      universityId: null,
      coachingId: null,
      createdAt: now(),
      updatedAt: now(),
    };
  }
  c.replyJid = replyJid;
  if (lid) c.lid = lid;
  if (msg.pushName) c.pushName = msg.pushName;
  return save(c);
}

/*
 * stageAt = when the customer last MOVED to a different stage, and stageAtFor = the stage
 * that timestamp belongs to. The timeout in conversation.js measures against stageAt.
 *
 * updatedAt cannot be used for this: it is refreshed on every incoming message (getOrCreate
 * saves the record before the stage is even looked at), so a customer who keeps writing
 * would never look idle.
 *
 * The previous stage has to be carried on the record itself. Reading it back with
 * db.get() does NOT work: the store hands out the same cached object we are about to
 * save, so the "old" stage is already the new one and a change can never be detected.
 */
function save(c) {
  if (c.stageAtFor !== c.stage) {
    // A record written before stageAt existed keeps whatever timestamps it already has,
    // so an old abandoned booking does not look freshly active the first time we see it.
    c.stageAt = c.stageAtFor === undefined ? (c.stageAt || c.updatedAt || c.createdAt || now()) : now();
    c.stageAtFor = c.stage;
  }
  c.updatedAt = now();
  return db.put('customers', c);
}

function get(jid) {
  return db.get('customers', jid);
}

function all() {
  return db.all('customers');
}

function displayName(c) {
  return c?.name || c?.pushName || c?.phone || c?.jid || '';
}

/** extra: { fileId, mimeType, paymentId } for images/PDFs shown in the dashboard chat */
function logChat(c, direction, text, extra = {}) {
  return db.put('chat', {
    id: Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
    at: now(),
    jid: c.jid,
    direction, // 'in' | 'out'
    text: String(text || ''),
    ...extra,
  });
}

function updateChat(entry, fields) {
  return db.put('chat', { ...entry, ...fields });
}

function chatHistory(jid) {
  const c = get(jid);
  const ids = new Set([jid, c?.lid, c?.replyJid].filter(Boolean));
  return db.all('chat').filter((m) => ids.has(m.jid)).sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Deletes a customer completely (record, chat, payments) so the number starts fresh.
 * Screenshots stay in Drive. Returns what was removed.
 */
function deleteCustomer(jid) {
  const c = get(jid);
  const ids = new Set([jid, c?.lid, c?.replyJid].filter(Boolean));
  let chat = 0;
  let pays = 0;
  for (const m of db.all('chat')) if (ids.has(m.jid)) { db.remove('chat', m.id); chat++; }
  for (const p of db.all('payments')) if (ids.has(p.jid)) { db.remove('payments', p.id); pays++; }
  for (const inv of db.all('invoices')) if (ids.has(inv.jid)) db.remove('invoices', inv.id);
  const participantsRemoved = require('./participants').removeByJid(jid);
  if (c) db.remove('customers', c.jid);
  return { customer: Boolean(c), chat, payments: pays, participants: participantsRemoved };
}

module.exports = { deleteCustomer, STAGES, identify, getOrCreate, save, get, all, displayName, logChat, updateChat, chatHistory, phoneFromJid };
