'use strict';
/**
 * Abandoned bookings must not keep the bot talking.
 *
 * The bug this guards against: a customer sends the code, picks a package, then never pays
 * and walks away. Their stage stays ASK_PACKAGE / AWAITING_SCREENSHOT with no expiry, so the
 * "stay quiet unless triggered" rule treats them as mid-booking forever and the bot answers
 * (and marks read) every message they send afterwards, about anything. The owner sees the bot
 * talking to people who were not booking anything.
 *
 * Runs against the REAL config/ files, where every package sits behind the "812" menu.
 */
const test = require('node:test');
const assert = require('node:assert');
const { createHarness } = require('../helpers/harness');
const { detectableCoachings } = require('../../src/config');

assert.strictEqual(detectableCoachings.length, 0,
  'this file must run against the real menu-only config, not the fixtures');

const TTL_H = Number(process.env.BOOKING_TTL_HOURS ?? 24);

/** Pushes the customer's stage timestamp back, as if they walked away that many hours ago. */
function ageBooking(h, jid, hours) {
  const c = h.db.get('customers', jid);
  assert.ok(c, 'customer should exist');
  c.stageAt = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  h.db.put('customers', c);
}

async function abandonAfterPicking(h, jid, hours) {
  await h.say(h.textMsg(jid, '812'));
  await h.say(h.textMsg(jid, '2'));
  ageBooking(h, jid, hours);
}

test('a booking abandoned past the timeout gets no reply and stays unread', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(77);
  await abandonAfterPicking(h, jid, TTL_H + 1);
  const readBefore = h.readChats.length;
  assert.deepStrictEqual(await h.say(h.textMsg(jid, 'Hallo, bist du der Ilyas vom Fussball?')), [],
    'the bot must not answer someone whose booking went stale');
  assert.strictEqual(h.readChats.length, readBefore,
    'and the chat must stay unread so the owner sees it');
});

test('abandoning at the menu stage also goes quiet', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(78);
  await h.say(h.textMsg(jid, '812'));
  ageBooking(h, jid, TTL_H + 1);
  assert.deepStrictEqual(await h.say(h.textMsg(jid, 'Guten Tag, ganz andere Frage')), []);
});

test('a booking still inside the timeout is answered as before', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(79);
  await abandonAfterPicking(h, jid, Math.max(1, TTL_H - 2));
  assert.ok((await h.say(h.textMsg(jid, 'wie lange dauert das?'))).length > 0,
    'a customer who is genuinely mid-booking must not be cut off');
});

test('an expired customer can simply start again with the code', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(80);
  await abandonAfterPicking(h, jid, TTL_H * 2);
  await h.say(h.textMsg(jid, 'irgendwas'));
  const [out] = await h.say(h.textMsg(jid, '812'));
  assert.ok(out.includes('welches Paket'), 'the code must still open the menu');
});

test('messages after expiry are still logged for the dashboard', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(81);
  await abandonAfterPicking(h, jid, TTL_H + 6);
  await h.say(h.textMsg(jid, 'Hallo andere Sache'));
  const logged = h.db.all('chat').filter((c) => c.jid === jid && c.text === 'Hallo andere Sache');
  assert.strictEqual(logged.length, 1, 'the owner must still see it under Chats');
});

test('a customer waiting on OUR review is never expired', async () => {
  // in_review means they already paid and are waiting on the owner — the delay is on our side
  const h = await createHarness({ receipts: { next: () => ({
    isPaymentReceipt: true, recipientName: 'Ilyas Lang',
    recipientIban: require('../../src/config').BANK.account,
    amount: 7, currency: 'EUR', date: 'Heute', time: null, senderName: 'Max Muster',
    reference: 'Chemie Packet 2', bankApp: 'Sparkasse',
  }) } });
  const jid = h.phoneJid(82);
  await h.say(h.textMsg(jid, '812'));
  await h.say(h.textMsg(jid, '2'));
  const c = h.db.get('customers', jid);
  c.stage = require('../../src/customers').STAGES.IN_REVIEW;
  c.stageAt = new Date(Date.now() - TTL_H * 10 * 3600 * 1000).toISOString();
  h.db.put('customers', c);
  assert.ok((await h.say(h.textMsg(jid, 'und jetzt?'))).length > 0,
    'someone waiting on our review must still get an answer');
});
