'use strict';
/**
 * Abandoned bookings must not keep the bot talking.
 *
 * The bug this guards against: a customer sends the code, picks a package, then never pays
 * and walks away. Their stage stays ASK_PACKAGE / AWAITING_SCREENSHOT with no expiry, so the
 * "stay quiet unless triggered" rule treats them as mid-booking forever and the bot answers
 * (and marks read) every message they send afterwards, about anything.
 *
 * These tests drive the REAL stage transitions and let real time pass against a tiny
 * timeout. They deliberately do NOT write stageAt by hand: an earlier version of this file
 * did, and that hid a bug where stageAt was never refreshed on a stage change, so a customer
 * who restarted with the code was cut off one message later.
 *
 * Runs against the REAL config/ files, where every package sits behind the "812" menu.
 */
process.env.BOOKING_TTL_HOURS = process.env.BOOKING_TTL_HOURS || '0.0006'; // ~2.2 seconds

const test = require('node:test');
const assert = require('node:assert');
const { createHarness } = require('../helpers/harness');
const { detectableCoachings } = require('../../src/config');

assert.strictEqual(detectableCoachings.length, 0,
  'this file must run against the real menu-only config, not the fixtures');

const TTL_MS = Number(process.env.BOOKING_TTL_HOURS) * 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitPastTimeout = () => sleep(TTL_MS + 800);

test('a booking abandoned past the timeout gets no reply and stays unread', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(77);
  await h.say(h.textMsg(jid, '812'));
  await h.say(h.textMsg(jid, '2'));
  await waitPastTimeout();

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
  await waitPastTimeout();
  assert.deepStrictEqual(await h.say(h.textMsg(jid, 'Guten Tag, ganz andere Frage')), []);
});

test('a booking still inside the timeout is answered as before', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(79);
  await h.say(h.textMsg(jid, '812'));
  await h.say(h.textMsg(jid, '2'));
  assert.ok((await h.say(h.textMsg(jid, 'wie lange dauert das?'))).length > 0,
    'a customer who is genuinely mid-booking must not be cut off');
});

/*
 * The regression that reached the client: after a booking had expired, the code reopened
 * the menu but picking a package got no answer at all, because the stage timestamp was
 * never refreshed and the new booking counted as already stale.
 */
test('after expiring, the whole booking works again from the code', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(80);
  await h.say(h.textMsg(jid, '812'));
  await h.say(h.textMsg(jid, '2'));
  await waitPastTimeout();
  assert.deepStrictEqual(await h.say(h.textMsg(jid, 'irgendwas')), [], 'stale message ignored');

  const [menu] = await h.say(h.textMsg(jid, '812'));
  assert.ok(menu && menu.includes('welches Paket'), 'the code must reopen the menu');
  const [picked] = await h.say(h.textMsg(jid, '2'));
  assert.ok(picked && picked.includes('IBAN'),
    'picking a package right after restarting must still be answered');
});

test('the stage timestamp actually moves when the stage changes', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(83);
  await h.say(h.textMsg(jid, '812'));
  const afterMenu = h.db.get('customers', jid).stageAt;
  await sleep(50);
  await h.say(h.textMsg(jid, '2'));
  const afterPick = h.db.get('customers', jid).stageAt;
  assert.notStrictEqual(afterPick, afterMenu,
    'stageAt must be refreshed on a real stage change, or every restart expires instantly');
});

test('messages after expiry are still logged for the dashboard', async () => {
  const h = await createHarness({});
  const jid = h.phoneJid(81);
  await h.say(h.textMsg(jid, '812'));
  await h.say(h.textMsg(jid, '2'));
  await waitPastTimeout();
  await h.say(h.textMsg(jid, 'Hallo andere Sache'));
  const logged = h.db.all('chat').filter((c) => c.jid === jid && c.text === 'Hallo andere Sache');
  assert.strictEqual(logged.length, 1, 'the owner must still see it under Chats');
});

test('a customer waiting on OUR review is never expired', async () => {
  // in_review means they already paid and are waiting on the owner — the delay is on our side
  const h = await createHarness({});
  const jid = h.phoneJid(82);
  await h.say(h.textMsg(jid, '812'));
  await h.say(h.textMsg(jid, '2'));
  const c = h.db.get('customers', jid);
  c.stage = require('../../src/customers').STAGES.IN_REVIEW;
  require('../../src/customers').save(c);
  await waitPastTimeout();
  assert.ok((await h.say(h.textMsg(jid, 'und jetzt?'))).length > 0,
    'someone waiting on our review must still get an answer');
});
