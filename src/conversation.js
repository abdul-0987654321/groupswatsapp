'use strict';
/**
 * Conversation flow (German, plain text, never lists the coachings):
 *
 *   new / ask_coaching ── coaching recognised ──► awaiting_screenshot (price + bank details sent)
 *   any stage ── menu trigger ("812") ──► ask_package (numbered packages 1–5)
 *   ask_package ── package picked ──► awaiting_screenshot (receipt requested, no bank details:
 *                                     price and IBAN were in the group announcement)
 *   awaiting_screenshot ── receipt ──► VERIFIED → link sent          (stage verified)
 *                                   └► NEEDS_REVIEW → "wird geprüft"  (stage in_review)
 *   in_review ── admin "Bestätigen" ──► link sent (verified) / "Ablehnen" ──► awaiting_screenshot
 *   verified ── any message ──► group link sent again
 */

const log = require('./log');
const msgs = require('./messages');
const customers = require('./customers');
const payments = require('./payments');
const participants = require('./participants');
const invoices = require('./invoices');
const { getCoaching, getMenuEntry, getMenu, detectableCoachings } = require('./config');
const { detectCoaching, detectMenu, detectPackage, classifyPaidCustomer, keywordMatches, isOnlyGreeting, isPureGreeting, isOnlyThanks, isYes, isNo, isConfirm, wantsChange } = require('./coaching-detect');
const alerts = require('./alerts');
const settings = require('./settings');
const db = require('./storage/db');

const { STAGES } = customers;
let bot = null;

// ---------- message parsing ----------

function unwrap(m) {
  for (let i = 0; i < 4 && m; i++) {
    const inner =
      m.ephemeralMessage?.message ||
      m.viewOnceMessage?.message ||
      m.viewOnceMessageV2?.message ||
      m.viewOnceMessageV2Extension?.message ||
      m.documentWithCaptionMessage?.message ||
      m.editedMessage?.message;
    if (!inner) break;
    m = inner;
  }
  return m || {};
}

function getText(m) {
  return (m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.documentMessage?.caption || '').trim();
}

/** Receipt files we accept: images, and PDFs/images sent as documents. */
function getMedia(m) {
  if (m.imageMessage) return { mimeType: m.imageMessage.mimetype || 'image/jpeg', label: 'Bild' };
  const doc = m.documentMessage;
  if (doc && (doc.mimetype === 'application/pdf' || String(doc.mimetype).startsWith('image/'))) {
    return { mimeType: doc.mimetype, label: doc.mimetype === 'application/pdf' ? 'PDF' : 'Bild' };
  }
  return null;
}

/**
 * Stages where a booking is under way, so the bot keeps answering. Anything else (a brand
 * new chat, or a finished booking) needs the trigger code before the bot says a word.
 */
const ACTIVE_STAGES = [STAGES.ASK_PACKAGE, STAGES.AWAITING_SCREENSHOT, STAGES.IN_REVIEW];

/*
 * Stages that go stale on their own. Someone sends the code, picks a package, then never
 * pays and disappears -- without this they stay "mid-booking" FOREVER, so every later
 * message they send about anything at all gets a bot reply and is marked read. That is
 * exactly the complaint about the bot talking to the wrong people: the silence rule was
 * working for new chats, but abandoned bookings piled up and kept the bot talking.
 *
 * IN_REVIEW is deliberately NOT in here. That customer has already paid and is waiting on
 * the owner, so the delay is on our side -- dropping them would be punishing them for it.
 */
const EXPIRING_STAGES = [STAGES.ASK_PACKAGE, STAGES.AWAITING_SCREENSHOT];
const BOOKING_TTL_MS = Number(process.env.BOOKING_TTL_HOURS ?? 24) * 60 * 60 * 1000;

/** True when an unfinished booking has been sitting untouched longer than the timeout. */
function bookingExpired(customer) {
  if (!EXPIRING_STAGES.includes(customer.stage)) return false;
  const since = Date.parse(customer.stageAt || customer.updatedAt || customer.createdAt || '');
  return Number.isFinite(since) && Date.now() - since > BOOKING_TTL_MS;
}

/** Ends a stale booking so the customer falls back under the normal silence rule. */
function endStaleBooking(customer) {
  log.info(`Booking for ${customer.phone || customer.jid} expired after ${BOOKING_TTL_MS / 3600000}h (stage ${customer.stage}) - reset, bot goes quiet again.`);
  customer.stage = STAGES.NEW;
  customer.coachingId = null;
  customer.menuId = null;
  customer.universityId = null;
  customers.save(customer);
}

/*
 * True when every coaching sits behind a menu, so there is nothing a customer could name.
 * Then the trigger code is the only way in and the bot stays silent until it sees one.
 * With coachings that have keywords, the bot is the front door of the business and greets
 * whoever writes, which is the behaviour those setups want.
 */
const isTriggerOnly = () => detectableCoachings.length === 0;

/** Messages that carry nothing a customer "said" (reactions, receipts, protocol updates). */
function isSilent(m) {
  return Boolean(m.reactionMessage || m.protocolMessage || m.pollUpdateMessage || m.senderKeyDistributionMessage && Object.keys(m).length === 1);
}

// ---------- sending ----------

/** Marks the chat read, but only once the bot has decided to answer. */
async function markRead(msg) {
  try {
    await bot.markRead?.(msg);
  } catch (err) {
    log.warn(`Could not mark chat as read: ${err.message}`);
  }
}

async function reply(customer, text) {
  await bot.sendText(customer.replyJid || customer.jid, text);
  customers.logChat(customer, 'out', text);
}

async function sendGroupLink(customer, payment, { again = false } = {}) {
  const coaching = getCoaching(payment.coachingId);
  // Packages booked through a menu use that menu's own confirmation wording (client-specified).
  // A package with no groupLink is deliberate, not a gap: for Chemie only the Komplettpaket
  // leads into the group, the other packages are arranged with the student directly. So the
  // confirmation is sent without a link, and never promises one "shortly".
  const entry = coaching && getMenuEntry(coaching.id);
  if (entry) {
    await reply(customer, msgs.packageVerified(entry, coaching));
    if (coaching.groupLink) payments.markLinkSent(payment.id);
    return true;
  }
  if (!coaching?.groupLink) {
    log.warn(`No group link configured for ${payment.coachingId} — told ${customer.phone || customer.jid} it follows shortly.`);
    await reply(customer, msgs.verifiedLinkPending());
    return false;
  }
  await reply(customer, again ? msgs.alreadyVerified(coaching) : msgs.verified(coaching));
  payments.markLinkSent(payment.id);
  return true;
}

async function issueAndSendInvoice(customer, payment) {
  if (settings.get('invoicingEnabled') === false) return null;
  try {
    const coaching = getCoaching(payment.coachingId);
    const res = await invoices.ensureInvoiceForFulfilledPayment({ payment, customer, coaching });
    if (!res.invoice) return null;
    if (res.created || res.invoice.deliveryStatus !== 'sent') {
      await invoices.deliverInvoiceByWhatsApp(res.invoice.id, bot, {
        pdfBuffer: res.pdfBuffer || null,
        swallowErrors: true,
      });
    }
    return res.invoice;
  } catch (err) {
    log.warn(`Automatic invoice generation failed for ${payment?.id}: ${err.message}`);
    return null;
  }
}

// ---------- flow ----------

/** The AI (not a keyword) recognised a coaching: ask the customer to confirm before sending the price. */
async function confirmGuess(customer, coachingId) {
  customer.stage = STAGES.CONFIRM_COACHING;
  customer.pendingCoachingId = coachingId;
  customers.save(customer);
  return reply(customer, msgs.confirmCoaching(getCoaching(coachingId)));
}

/** Customer picked a coaching: their own one again → link; a new one → price. */
function chooseCoaching(customer, id) {
  const owned = payments.verifiedFor(customer.jid, id);
  if (owned) {
    customer.stage = STAGES.VERIFIED;
    customers.save(customer);
    return sendGroupLink(customer, owned, { again: true });
  }
  return startCoaching(customer, getCoaching(id));
}

function addCustomerUniversity(customer, uniId) {
  if (!uniId) return;
  customer.universityId = uniId;
  const list = Array.isArray(customer.universityIds) ? customer.universityIds : [];
  if (!list.includes(uniId)) customer.universityIds = [...list, uniId];
}

async function startCoaching(customer, coaching) {
  addCustomerUniversity(customer, coaching.universityId);
  customer.coachingId = coaching.id;
  customer.askCount = 0;
  customer.priceSentAt = new Date().toISOString(); // a matching payment can't be older than this
  customer.stage = STAGES.AWAITING_SCREENSHOT;
  customers.save(customer);
  participants.reconcile(coaching.universityId, customer.jid, { coachingId: coaching.id, customer });
  const bal = participants.getPackageBalance(coaching.universityId, customer.jid, coaching.id);
  // Menu packages: the price and bank details were already in the group announcement,
  // so the bot only asks for the receipt (client-specified wording), plus any trial/partial balance note.
  const entry = getMenuEntry(coaching.id);
  await reply(customer, entry ? msgs.packageRequestReceipt(entry, bal) : msgs.price(coaching, bal));
}

/** A trigger code like "812" was recognised: show that menu's numbered packages. */
async function startMenu(customer, menu) {
  customer.stage = STAGES.ASK_PACKAGE;
  addCustomerUniversity(customer, menu.universityId || menu.id);
  customer.menuId = menu.id;
  customer.coachingId = null;
  customer.askCount = 0;
  customers.save(customer);
  await reply(customer, msgs.packageMenu(menu));
}

async function handleReceipt(customer, msg, media, chatEntry) {
  const coaching = getCoaching(customer.coachingId);
  let buffer;
  try {
    buffer = await bot.downloadImage(msg);
  } catch (err) {
    log.warn(`Downloading receipt from ${customer.jid} failed: ${err.message}`);
    await reply(customer, msgs.imageUnreadable());
    return;
  }
  customer.stage = STAGES.IN_REVIEW;
  customer.inReviewNotified = false;
  customers.save(customer);

  const receivedAt = new Date(Number(msg.messageTimestamp || Date.now() / 1000) * 1000).toISOString();
  const payment = await payments.processReceipt({ customer, coaching, buffer, mimeType: media.mimeType, receivedAt });
  if (chatEntry) customers.updateChat(chatEntry, { fileId: payment.screenshotFileId, mimeType: media.mimeType, paymentId: payment.id });

  if (payment.status === payments.STATUS.VERIFIED) {
    customer.stage = STAGES.VERIFIED;
    customer.universityId = coaching.universityId;
    customer.coachingId = coaching.id;
    customers.save(customer);
    await sendGroupLink(customer, payment);
    await issueAndSendInvoice(customer, payment);
    alerts.notify('verified', payments.get(payment.id), customer);
  } else if (payment.status === payments.STATUS.PARTIAL) {
    customer.stage = STAGES.AWAITING_SCREENSHOT;
    customer.universityId = coaching.universityId;
    customer.coachingId = coaching.id;
    customers.save(customer);
    const bal = participants.getPackageBalance(coaching.universityId, customer.jid, coaching.id);
    await reply(customer, msgs.partialPayment(coaching, bal, payment.amount));
  } else {
    await reply(customer, msgs.inReview());
    alerts.notify('review', payment, customer);
  }
}

/** Images sent outside the payment step are still saved, so the dashboard chat can show them. */
function storeChatMedia(customer, msg, media, chatEntry) {
  void (async () => {
    try {
      const buffer = await bot.downloadImage(msg);
      const ext = media.mimeType === 'application/pdf' ? 'pdf' : 'jpg';
      const fileId = await db.putFile(`chat_${customer.phone || customer.id}_${chatEntry.id}.${ext}`, media.mimeType, buffer);
      customers.updateChat(chatEntry, { fileId, mimeType: media.mimeType });
    } catch (err) {
      log.warn(`Saving chat media from ${customer.jid} failed: ${err.message}`);
    }
  })();
}

async function handleMessage(msg) {
  const m = unwrap(msg.message);
  if (isSilent(m)) return;
  const { pnJid, replyJid } = customers.identify(msg);
  if (alerts.isAdmin(pnJid || replyJid)) {
    log.info(`Message from admin number ${pnJid || replyJid} ignored (admins get alerts, not the customer flow).`);
    return;
  }
  const customer = customers.getOrCreate(msg);
  const media = getMedia(m);
  const text = getText(m);
  const chatEntry = customers.logChat(customer, 'in', media ? `[${media.label}]${text ? ' ' + text : ''}` : text || '[Nachricht ohne Text]', media ? { mimeType: media.mimeType } : {});
  const isReceiptStep = customer.stage === STAGES.AWAITING_SCREENSHOT || customer.stage === STAGES.IN_REVIEW;
  // Bot paused from the dashboard: keep the message (and image) in the chat, but don't reply.
  if (settings.get('botEnabled') === false) {
    if (media) storeChatMedia(customer, msg, media, chatEntry);
    return;
  }
  if (media && !isReceiptStep) storeChatMedia(customer, msg, media, chatEntry);

  // A menu trigger ("812") opens that menu from any stage — except while a receipt is being
  // checked, and never instead of handling a receipt the customer just sent.
  const trigger = text && !media && customer.stage !== STAGES.IN_REVIEW ? detectMenu(text) : null;

  /*
   * The bot only takes part in a booking. Someone writing about anything else — a question,
   * a different subject, a wrong number — gets no reply AND no read receipt, so the chat
   * still shows up unread on the phone and the owner answers it himself. The message is
   * still logged (and its image stored), so it is visible under "Chats" in the dashboard.
   *
   * It stays engaged while a booking is actually running, so a customer who has picked a
   * package or is waiting for a review always gets an answer. Once the booking is confirmed
   * the bot goes quiet again — the client's own spec ends the flow there. A customer who
   * needs their link again just sends the code once more.
   */
  if (bookingExpired(customer)) endStaleBooking(customer);

  if (isTriggerOnly() && !trigger && !media && customer.stage !== STAGES.IN_REVIEW && isPureGreeting(text)) {
    await markRead(msg);
    return reply(customer, msgs.askCodeword());
  }
  if (isTriggerOnly() && !trigger && !ACTIVE_STAGES.includes(customer.stage)) {
    log.info(`No reply to ${customer.phone || customer.jid} (stage ${customer.stage}, no trigger) — left unread for the owner.`);
    return false;
  }
  if (customer.stage === STAGES.IN_REVIEW && !media && customer.inReviewNotified) {
    log.info(`No reply to ${customer.phone || customer.jid} (stage in_review, already notified) — left unread for the owner.`);
    return false;
  }
  await markRead(msg);

  if (trigger) return startMenu(customer, trigger);

  switch (customer.stage) {
    case STAGES.VERIFIED: {
      const paid = payments.latestVerified(customer.jid);
      if (!paid) {
        // Verified flag without a payment (e.g. record edited by hand): start over.
        customer.stage = STAGES.ASK_COACHING;
        customers.save(customer);
        return reply(customer, msgs.askCoaching());
      }
      if (media) return sendGroupLink(customer, paid, { again: true });
      const askAnother = () => {
        customer.stage = STAGES.ASK_COACHING;
        customer.coachingId = null;
        customers.save(customer);
        return reply(customer, msgs.askAnotherCoaching());
      };
      // 1. rules first: a coaching name, "new group"/"another", "yes" (answer to our offer), "thanks"
      const hits = keywordMatches(text);
      if (hits.length === 1) return chooseCoaching(customer, hits[0]);
      if (wantsChange(text) || isYes(text)) return askAnother();
      if (isOnlyThanks(text)) return reply(customer, msgs.youreWelcome());
      if (isOnlyGreeting(text)) return sendGroupLink(customer, paid, { again: true });
      // 2. AI fallback for everything else — it may only return a code, the reply stays a fixed text
      const owned = payments.forCustomer(customer.jid).filter((p) => p.status === payments.STATUS.VERIFIED).map((p) => getCoaching(p.coachingId)?.name).filter(Boolean);
      const intent = await classifyPaidCustomer(text, [...new Set(owned)]);
      if (getCoaching(intent)) return payments.verifiedFor(customer.jid, intent) ? chooseCoaching(customer, intent) : confirmGuess(customer, intent);
      if (intent === 'NEW') return askAnother();
      return sendGroupLink(customer, paid, { again: true });
    }

    case STAGES.IN_REVIEW:
      if (media) return handleReceipt(customer, msg, media, chatEntry);
      customer.inReviewNotified = true;
      customers.save(customer);
      return reply(customer, msgs.stillInReview());

    case STAGES.AWAITING_SCREENSHOT: {
      if (media) return handleReceipt(customer, msg, media, chatEntry);
      const current = getCoaching(customer.coachingId);
      // Clear keyword: switch to that coaching (or repeat the details for the same one).
      const hits = keywordMatches(text);
      if (hits.length === 1) return startCoaching(customer, getCoaching(hits[0]));
      // "I want to change group" → ask again which coaching.
      if (wantsChange(text) || !current) {
        customer.stage = STAGES.ASK_COACHING;
        customer.coachingId = null;
        customers.save(customer);
        return reply(customer, msgs.changeCoaching());
      }
      // "Hi" again → repeat price + bank details, they may have lost them.
      const bal = participants.getPackageBalance(current.universityId, customer.jid, current.id);
      if (isOnlyGreeting(text)) {
        const entry = getMenuEntry(current.id);
        return reply(customer, entry ? msgs.packageRequestReceipt(entry, bal) : msgs.price(current, bal));
      }
      return reply(customer, msgs.remindScreenshot(current, bal));
    }

    case STAGES.ASK_PACKAGE: {
      const menu = getMenu(customer.menuId);
      if (!menu) { // menu removed from config while someone was mid-flow
        customer.stage = STAGES.ASK_COACHING;
        customer.menuId = null;
        customers.save(customer);
        return reply(customer, msgs.askCoaching());
      }
      // A receipt before a package was chosen: we don't know the amount to check against.
      if (media) return reply(customer, msgs.packageMenuRetry(menu));
      const picked = detectPackage(menu, text);
      if (picked) {
        const owned = payments.verifiedFor(customer.jid, picked.id);
        if (owned) {
          customer.stage = STAGES.VERIFIED;
          customers.save(customer);
          return sendGroupLink(customer, owned, { again: true });
        }
        return startCoaching(customer, picked.coaching);
      }
      if (wantsChange(text)) {
        customer.stage = STAGES.ASK_COACHING;
        customer.menuId = null;
        customers.save(customer);
        return reply(customer, msgs.changeCoaching());
      }
      return reply(customer, msgs.packageMenuRetry(menu));
    }

    case STAGES.CONFIRM_COACHING: {
      const pending = getCoaching(customer.pendingCoachingId);
      const hits = keywordMatches(text);
      if (hits.length === 1) return chooseCoaching(customer, hits[0]); // names a coaching clearly
      if (pending && isConfirm(text)) return chooseCoaching(customer, pending.id);
      customer.stage = STAGES.ASK_COACHING;
      customer.pendingCoachingId = null;
      customers.save(customer);
      if (!text || isNo(text)) return reply(customer, msgs.afterNo());
      return handleAskStage(customer, text, false); // something else → treat as a new answer
    }

    case STAGES.NEW:
    case STAGES.ASK_COACHING:
    default:
      return handleAskStage(customer, text, customer.stage === STAGES.NEW);
  }
}

/** Customer hasn't chosen a coaching yet. Never lists the coachings. */
async function handleAskStage(customer, text, isFirst) {
  const { id, notOffered, source } = text ? await detectCoaching(text) : { id: null };
  // Already paid for that coaching → just send that link again (no second payment).
  if (id && payments.verifiedFor(customer.jid, id)) return chooseCoaching(customer, id);
  if (id && source === 'ai') return confirmGuess(customer, id); // AI guess → "Do you mean …?"
  if (id) return startCoaching(customer, getCoaching(id));
  // Not recognised: never list the coachings, but don't repeat the exact same question either.
  customer.stage = STAGES.ASK_COACHING;
  customer.askCount = isFirst ? 0 : (customer.askCount || 0) + 1;
  customers.save(customer);
  if (isFirst) return reply(customer, msgs.welcome());
  if (notOffered) return reply(customer, msgs.notOffered());
  const variants = [msgs.askCoaching, msgs.askCoachingHint, msgs.askCoachingHelp];
  return reply(customer, variants[(customer.askCount - 1) % variants.length]());
}

// Messages from the same person are handled strictly one after another.
const queues = new Map();
function enqueue(msg) {
  const key = msg.key.remoteJid;
  const prev = queues.get(key) || Promise.resolve();
  const next = prev
    .then(() => handleMessage(msg))
    .catch((err) => log.error(`Conversation error for ${key}: ${err.stack || err.message}`))
    .finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  queues.set(key, next);
  return next;
}

// ---------- admin actions (dashboard) ----------

// Decisions always notify the customer, so they are only allowed while WhatsApp is connected.
function requireConnected() {
  if (!bot?.isConnected?.()) throw new Error('WhatsApp ist nicht verbunden – bitte zuerst unter „WhatsApp verbinden“ die Verbindung herstellen.');
}

async function approvePayment(id, opts = {}) {
  requireConnected();
  const p = payments.get(id);
  if (!p) throw new Error('Zahlung nicht gefunden');
  const allowed = [payments.STATUS.NEEDS_REVIEW, payments.STATUS.REJECTED, payments.STATUS.SUPERSEDED];
  if (opts.markFullPaid) allowed.push(payments.STATUS.PARTIAL);
  if (!allowed.includes(p.status)) {
    throw new Error('Diese Zahlung ist bereits bestätigt.');
  }
  const { payment, customer, coaching, balance } = payments.decide(id, payments.STATUS.VERIFIED, 'admin', '', opts);
  if (!customer) return { ok: true, warning: 'Kunde nicht gefunden – Link nicht gesendet.' };
  try {
    if (payment.status === payments.STATUS.PARTIAL && balance && !balance.isFulfilled) {
      await reply(customer, msgs.partialPayment(coaching, balance, payment.confirmedAmount ?? payment.amount));
      return { ok: true, partial: true, remaining: balance.remainingAmount };
    }
    const sent = await sendGroupLink(customer, payment);
    await issueAndSendInvoice(customer, payment);
    return sent ? { ok: true } : { ok: true, warning: 'Für dieses Coaching ist noch kein Gruppenlink eingetragen – der Kunde wurde informiert, dass der Link folgt.' };
  } catch (err) {
    return { ok: true, warning: `Bestätigt, aber Nachricht nicht gesendet: ${err.message}. Bitte später „Link erneut senden“.` };
  }
}

async function rejectPayment(id) {
  requireConnected();
  const p = payments.get(id);
  if (!p) throw new Error('Zahlung nicht gefunden');
  if (p.status === payments.STATUS.VERIFIED) throw new Error('Bestätigte Zahlungen können nicht abgelehnt werden.');
  const isLatest = payments.forCustomer(p.jid)[0]?.id === id;
  const { customer } = payments.decide(id, payments.STATUS.REJECTED, 'admin');
  if (!customer || !isLatest || p.status === payments.STATUS.SUPERSEDED) return { ok: true };
  try {
    await reply(customer, msgs.rejected());
    return { ok: true };
  } catch (err) {
    return { ok: true, warning: `Abgelehnt, aber Nachricht nicht gesendet: ${err.message}` };
  }
}

async function resendLink(id) {
  requireConnected();
  const p = payments.get(id);
  if (!p || p.status !== payments.STATUS.VERIFIED) throw new Error('Nur für bestätigte Zahlungen möglich.');
  const customer = customers.get(p.jid);
  if (!customer) throw new Error('Kunde nicht gefunden');
  const sent = await sendGroupLink(customer, p);
  return sent ? { ok: true } : { ok: true, warning: 'Für dieses Coaching ist noch kein Gruppenlink eingetragen.' };
}

async function resendInvoice(invoiceId) {
  requireConnected();
  const res = await invoices.deliverInvoiceByWhatsApp(invoiceId, bot, { swallowErrors: false });
  return res.invoice;
}

async function generatePaymentInvoice(paymentId, { sendWhatsApp = false } = {}) {
  const p = payments.get(paymentId);
  if (!p) throw new Error('Zahlung nicht gefunden');
  const { invoice, created, pdfBuffer } = await invoices.ensureInvoiceForFulfilledPayment({ payment: p });
  if (!invoice) throw new Error('Rechnung wird erst erstellt, wenn das Paket vollständig bezahlt ist.');
  let finalInv = invoice;
  if (sendWhatsApp) {
    requireConnected();
    const delivery = await invoices.deliverInvoiceByWhatsApp(invoice.id, bot, { pdfBuffer: pdfBuffer || null, swallowErrors: false });
    finalInv = delivery.invoice;
  }
  return { created, invoice: finalInv };
}

function attach(b) {
  bot = b;
  alerts.setBot(b);
  require('./zoom-reminder').attach(b);
  bot.onMessage(enqueue);
}

module.exports = { attach, handleMessage: enqueue, approvePayment, rejectPayment, resendLink, resendInvoice, generatePaymentInvoice, _unwrap: unwrap, _getMedia: getMedia };
