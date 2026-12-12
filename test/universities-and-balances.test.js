'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const sharp = require('sharp');

const img = (seed) => {
  let x = seed * 2654435761;
  const px = Buffer.alloc(60 * 120 * 3).map(() => ((x = (x * 1103515245 + 12345) >>> 0) >>> 16) & 255);
  return sharp(px, { raw: { width: 60, height: 120, channels: 3 } }).png().toBuffer();
};

function makeMultiCatalog() {
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'catalog.json'), 'utf8'));
  base.packageTemplates.KLAUSUR = {
    name: 'Klausurvorbereitung',
    label: { de: 'Klausurvorbereitung', en: 'Exam prep' },
    keywords: ['klausur'],
    defaultPrice: 45,
    trialTestPrice: 5,
    isTrial: false,
    creditsTrial: false,
    grantsGroupAccess: true,
  };
  base.universities = [
    {
      id: 'UNI_A',
      name: 'Uni Mainz (Chemie)',
      shortName: 'Mainz',
      triggers: ['812'],
      keywords: ['mainz'],
      referencePrefix: 'Mainz Chemie',
      groupLink: 'https://chat.whatsapp.com/TEST-UNI-A',
      packages: ['PROBE', 'KOMPLETT', 'H1', 'H2'],
      prices: { PROBE: 5, KOMPLETT: 100, H1: 50, H2: 50 },
    },
    {
      id: 'UNI_B',
      name: 'Uni Heidelberg (Chemie)',
      shortName: 'Heidelberg',
      triggers: ['813'],
      keywords: ['heidelberg'],
      referencePrefix: 'Heidelberg Chemie',
      groupLink: 'https://chat.whatsapp.com/TEST-UNI-B',
      packages: ['PROBE', 'KOMPLETT', 'H1', 'H2', 'KLAUSUR'],
      prices: { PROBE: 10, KOMPLETT: 120, H1: 65, H2: 65, KLAUSUR: 55 },
    },
    {
      id: 'UNI_C',
      name: 'Uni Köln (Chemie)',
      shortName: 'Köln',
      triggers: ['814'],
      keywords: ['koeln'],
      referencePrefix: 'Köln Chemie',
      groupLink: 'https://chat.whatsapp.com/TEST-UNI-C',
      packages: ['PROBE', 'KOMPLETT', 'H1', 'H2'],
      prices: { PROBE: 5, KOMPLETT: 90, H1: 45, H2: 45 },
    },
  ];
  return base;
}

async function setupMultiHarness(catalogObj, receiptQueue) {
  const tmpFile = path.join(os.tmpdir(), `catalog-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(catalogObj));
  process.env.CATALOG_FILE = tmpFile;
  process.env.PAYMENT_MODE = 'live';
  delete process.env.COACHINGS_FILE;
  delete process.env.MENUS_FILE;

  const { createHarness } = require('./helpers/harness');
  let qIdx = 0;
  const h = await createHarness({
    receipts: {
      next: () => {
        const item = receiptQueue[qIdx++];
        if (!item) throw new Error('No receipt queued at index ' + (qIdx - 1));
        return item;
      },
    },
  });

  const config = require('../src/config');
  const participants = require('../src/participants');
  const dashboard = require('../src/dashboard');
  const bot = require('../src/bot');

  const app = express();
  app.use(express.json());
  dashboard.mount(app);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const getJson = async (p) => (await fetch(baseUrl + p)).json();
  const postJson = async (p, body) =>
    (await fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const getText = async (p) => (await fetch(baseUrl + p)).text();

  return {
    h,
    config,
    participants,
    bot,
    getJson,
    postJson,
    getText,
    cleanup: async () => {
      await new Promise((r) => server.close(r));
      fs.rmSync(tmpFile, { force: true });
      delete process.env.CATALOG_FILE;
    },
  };
}

const receipt = (amount, ref, extra = {}) => {
  const { BANK } = require('../src/config');
  return {
    isPaymentReceipt: true,
    recipientName: BANK.recipient,
    recipientIban: BANK.account,
    amount,
    currency: 'EUR',
    date: 'Heute',
    time: null,
    senderName: 'Lena Schwarz',
    reference: ref,
    bankApp: 'Sparkasse',
    ...extra,
  };
};

test('strict per-university isolation, trial session credit (5 € / 10 €), partial payments, and overall summary', async () => {
  const receipts = [
    // 1. Student 1 pays 5 € trial in UNI_A
    receipt(5, 'Mainz Chemie Packet 1 R1'),
    // 2. Student 1 pays 10 € trial in UNI_B
    receipt(10, 'Heidelberg Chemie Packet 1 R2'),
    // 3. Student 1 books Komplett in UNI_B (120 - 10 trial = 110 € due) and pays in 2 transfers: 50 € + 60 €
    receipt(50, 'Heidelberg Chemie Packet 2 R3'),
    receipt(60, 'Heidelberg Chemie Packet 2 R4'),
    // 4. Student 1 books Komplett in UNI_A (100 - 5 trial = 95 € due) and pays 95 €
    receipt(95, 'Mainz Chemie Packet 2 R5'),
    // 5. Student 2 books Komplett in UNI_A (100 €) and sends partial 40 € (stays Open / Partial)
    receipt(40, 'Mainz Chemie Packet 2 S2-R1'),
    // 6. Student 3 books Klausur course (5th option, 55 €) in UNI_B
    receipt(55, 'Heidelberg Chemie Packet 5 S3-R1'),
  ];

  const env = await setupMultiHarness(makeMultiCatalog(), receipts);
  try {
    const { h, participants, getJson, getText } = env;
    const jid1 = h.phoneJid(101);
    const jid2 = h.phoneJid(102);
    const jid3 = h.phoneJid(103);

    // --- Student 1: UNI_A trial (5 €) ---
    await h.say(h.textMsg(jid1, '812'));
    await h.say(h.textMsg(jid1, '1'));
    const [aTrialOut] = await h.say(h.imageMsg(jid1, await img(1)));
    assert.match(aTrialOut, /Zoom Link/);

    // --- Student 1: UNI_B trial (10 €) ---
    const [bMenu] = await h.say(h.textMsg(jid1, '813'));
    assert.ok(bMenu.includes('1–5') || bMenu.includes('1-5'), 'UNI_B has 5 packages dynamically');
    assert.ok(bMenu.includes('10 €'), 'UNI_B trial price is 10 €');
    assert.ok(bMenu.includes('120 €'), 'UNI_B full package price is 120 €');
    assert.ok(bMenu.includes('Klausurvorbereitung – 55 €'), 'new 5th course appears in menu');
    await h.say(h.textMsg(jid1, '1'));
    await h.say(h.imageMsg(jid1, await img(2)));

    // --- Student 1: UNI_B Komplett (120 € - 10 € UNI_B trial = 110 € due; UNI_A's 5 € MUST NOT leak!) ---
    await h.say(h.textMsg(jid1, '813'));
    const [bAsk] = await h.say(h.textMsg(jid1, '2'));
    assert.match(bAsk, /10 €.*angerechnet/, 'UNI_B trial 10 € credited');
    assert.match(bAsk, /110 €/, 'remaining 110 € shown (not 105 €!)');

    // Transfer 1: 50 € partial -> PARTIAL, remaining 60 €, NO group link yet
    const [bPart1] = await h.say(h.imageMsg(jid1, await img(3)));
    assert.match(bPart1, /Teilzahlung über 50 € erhalten/);
    assert.match(bPart1, /Bisher bezahlt: 60 € \(inkl\. 10 € Probetermin-Anrechnung\)/);
    assert.match(bPart1, /Noch offen: 60 €/);
    assert.ok(!bPart1.includes('chat.whatsapp.com'), 'no group link on partial payment');
    assert.strictEqual(h.payments.verifiedFor(jid1, 'UNI_B_KOMPLETT'), null);

    // Check participant state while partial
    const ptBPartial = participants.get('UNI_B', jid1);
    assert.strictEqual(ptBPartial.paymentStatus, 'PARTIAL');
    assert.strictEqual(ptBPartial.trialCredited, 10);
    assert.strictEqual(ptBPartial.directPaid, 50);
    assert.strictEqual(ptBPartial.totalPaid, 60);
    assert.strictEqual(ptBPartial.remainingAmount, 60);

    // Transfer 2: 60 € -> fulfills 10 + 50 + 60 = 120 € -> PAID + UNI_B link
    const [bDone] = await h.say(h.imageMsg(jid1, await img(4)));
    assert.ok(bDone.includes('TEST-UNI-B'), 'UNI_B group link sent after full balance paid');
    const ptBPaid = participants.get('UNI_B', jid1);
    assert.strictEqual(ptBPaid.paymentStatus, 'PAID');
    assert.strictEqual(ptBPaid.remainingAmount, 0);
    assert.strictEqual(ptBPaid.totalPaid, 120);

    // --- Student 1: UNI_A Komplett (100 € - 5 € UNI_A trial = 95 €) ---
    await h.say(h.textMsg(jid1, '812'));
    const [aAsk] = await h.say(h.textMsg(jid1, '2'));
    assert.match(aAsk, /5 €.*angerechnet/);
    assert.match(aAsk, /95 €/);
    const [aDone] = await h.say(h.imageMsg(jid1, await img(5)));
    assert.ok(aDone.includes('TEST-UNI-A'), 'UNI_A group link sent after 5 + 95 = 100 €');

    // --- Student 2: UNI_A Komplett partial 40 € ---
    await h.say(h.textMsg(jid2, '812'));
    await h.say(h.textMsg(jid2, '2'));
    const [s2Part] = await h.say(h.imageMsg(jid2, await img(6)));
    assert.match(s2Part, /Teilzahlung über 40 € erhalten/);
    assert.match(s2Part, /Noch offen: 60 €/);

    // --- Student 3: UNI_B new course KLAUSUR (55 €) ---
    await h.say(h.textMsg(jid3, '813'));
    await h.say(h.textMsg(jid3, '5'));
    const [s3Done] = await h.say(h.imageMsg(jid3, await img(7)));
    assert.ok(s3Done.includes('TEST-UNI-B'));

    // --- Verify API Isolation & Overall Summary ---
    const uniA = await getJson('/api/universities/UNI_A');
    assert.strictEqual(uniA.kpis.totalParticipants, 2); // Student 1 (PAID) + Student 2 (PARTIAL)
    assert.strictEqual(uniA.kpis.paidParticipants, 1);
    assert.strictEqual(uniA.kpis.openPartialParticipants, 1);
    assert.strictEqual(uniA.kpis.revenue, 140); // Student 1 (5+95=100) + Student 2 (40)
    assert.strictEqual(uniA.kpis.openAmount, 60); // Student 2 remaining 60

    const uniB = await getJson('/api/universities/UNI_B');
    assert.strictEqual(uniB.kpis.totalParticipants, 2); // Student 1 (PAID) + Student 3 (PAID)
    assert.strictEqual(uniB.kpis.paidParticipants, 2);
    assert.strictEqual(uniB.kpis.openPartialParticipants, 0);
    assert.strictEqual(uniB.kpis.revenue, 175); // Student 1 (10+50+60=120) + Student 3 (55)
    assert.strictEqual(uniB.kpis.openAmount, 0);

    const uniC = await getJson('/api/universities/UNI_C');
    assert.strictEqual(uniC.kpis.totalParticipants, 0);
    assert.strictEqual(uniC.kpis.revenue, 0);

    const overview = await getJson('/api/overview');
    assert.strictEqual(overview.kpis.universityCount, 3);
    assert.strictEqual(overview.kpis.totalParticipants, 4); // 2 in UNI_A + 2 in UNI_B
    assert.strictEqual(overview.kpis.paidParticipants, 3);
    assert.strictEqual(overview.kpis.openPartialParticipants, 1);
    assert.strictEqual(overview.kpis.revenue, 315); // 140 + 175
    assert.strictEqual(overview.kpis.openAmount, 60);

    // CSV export for UNI_A must only contain UNI_A participants, never Student 3 from UNI_B
    const csvA = await getText('/api/universities/UNI_A/export.csv');
    assert.ok(csvA.includes('491700000101') && csvA.includes('491700000102'));
    assert.ok(!csvA.includes('491700000103'), 'UNI_B student must not leak into UNI_A CSV');
  } finally {
    await env.cleanup();
  }
});

test('central configurable pricing updates live without code changes and rejects overpayment to review', async () => {
  const receipts = [
    receipt(115, 'Köln Chemie Packet 2 P1'),
    receipt(5, 'Mainz Chemie Packet 1 P2'),
    receipt(100, 'Mainz Chemie Packet 2 OVERPAY'), // 5 € trial already paid, 100 € > 95 € due -> NEEDS_REVIEW
  ];
  const env = await setupMultiHarness(makeMultiCatalog(), receipts);
  try {
    const { h, getJson, postJson } = env;

    // Update UNI_C_KOMPLETT price centrally from 90 € to 115 €
    const updated = await postJson('/api/pricing', { prices: { UNI_C_KOMPLETT: 115 } });
    assert.strictEqual(updated.ok, true);
    const pricing = await getJson('/api/pricing');
    const uniC = pricing.universities.find((u) => u.id === 'UNI_C');
    assert.strictEqual(uniC.packages.find((p) => p.id === 'UNI_C_KOMPLETT').effectivePrice, 115);

    const jid = h.phoneJid(201);
    const [menu] = await h.say(h.textMsg(jid, '814'));
    assert.ok(menu.includes('115 €'), 'menu reflects updated central price 115 €');
    await h.say(h.textMsg(jid, '2'));
    const [done] = await h.say(h.imageMsg(jid, await img(11)));
    assert.ok(done.includes('TEST-UNI-C'), '115 € receipt verified against updated price');

    // Overpayment after trial credit goes to NEEDS_REVIEW
    const jid2 = h.phoneJid(202);
    await h.say(h.textMsg(jid2, '812'));
    await h.say(h.textMsg(jid2, '1'));
    await h.say(h.imageMsg(jid2, await img(12)));
    await h.say(h.textMsg(jid2, '812'));
    await h.say(h.textMsg(jid2, '2'));
    const [over] = await h.say(h.imageMsg(jid2, await img(13)));
    assert.match(over, /wird kurz geprüft/, 'overpayment must go to review');
    assert.strictEqual(h.payments.forCustomer(jid2, 'UNI_A')[0].status, 'NEEDS_REVIEW');
  } finally {
    await env.cleanup();
  }
});

test('scales effortlessly to 20 universities and 2 new courses with unique triggers & isolated tabs', async () => {
  const cat = makeMultiCatalog();
  cat.packageTemplates.INTENSIV = {
    name: 'Intensivkurs',
    label: { de: 'Intensivkurs', en: 'Intensive course' },
    keywords: ['intensiv'],
    defaultPrice: 70,
    trialTestPrice: 6,
    isTrial: false,
    creditsTrial: false,
    grantsGroupAccess: true,
  };
  cat.universities = [];
  for (let i = 1; i <= 20; i++) {
    cat.universities.push({
      id: `UNI_${i}`,
      name: `Universität ${i} (Chemie)`,
      shortName: `Uni ${i}`,
      triggers: [String(900 + i)],
      keywords: [],
      referencePrefix: `Uni${i}`,
      groupLink: `https://chat.whatsapp.com/TEST-UNI-${i}`,
      packages: ['PROBE', 'KOMPLETT', 'H1', 'H2', 'KLAUSUR', 'INTENSIV'],
      prices: {
        PROBE: i % 2 === 0 ? 10 : 5,
        KOMPLETT: 90 + i,
        H1: 45 + i,
        H2: 45 + i,
        KLAUSUR: 40 + i,
        INTENSIV: 60 + i,
      },
    });
  }

  const receipts = [
    receipt(10, 'Uni20 Packet 1'),
    receipt(100, 'Uni20 Packet 2'), // 110 € - 10 € trial = 100 €
    receipt(61, 'Uni1 Packet 6'),   // INTENSIV at Uni 1 = 60 + 1 = 61 €
  ];
  const env = await setupMultiHarness(cat, receipts);
  try {
    const { h, config, getJson } = env;
    assert.strictEqual(config.universities.length, 20);
    assert.strictEqual(config.coachings.length, 120);

    // Book Uni 20 (trigger 920): 10 € trial + 100 € remaining = 110 €
    const j20 = h.phoneJid(320);
    const [m20] = await h.say(h.textMsg(j20, '920'));
    assert.ok(m20.includes('1-6') || m20.includes('1–6'));
    assert.ok(m20.includes('110 €'));
    await h.say(h.textMsg(j20, '1'));
    await h.say(h.imageMsg(j20, await img(201)));
    await h.say(h.textMsg(j20, '920'));
    await h.say(h.textMsg(j20, '2'));
    const [done20] = await h.say(h.imageMsg(j20, await img(202)));
    assert.ok(done20.includes('TEST-UNI-20'));

    // Book Uni 1 (trigger 901): 6th course INTENSIV (61 €)
    const j1 = h.phoneJid(301);
    await h.say(h.textMsg(j1, '901'));
    await h.say(h.textMsg(j1, '6'));
    const [done1] = await h.say(h.imageMsg(j1, await img(203)));
    assert.ok(done1.includes('TEST-UNI-1'));

    const overview = await getJson('/api/overview');
    assert.strictEqual(overview.universities.length, 20);
    assert.strictEqual(overview.kpis.totalParticipants, 2);
    assert.strictEqual(overview.kpis.revenue, 171); // 110 + 61
    assert.strictEqual(overview.kpis.openAmount, 0);

    const u20 = await getJson('/api/universities/UNI_20');
    assert.strictEqual(u20.kpis.revenue, 110);
    assert.strictEqual(u20.packages.length, 6);
    const u2 = await getJson('/api/universities/UNI_2');
    assert.strictEqual(u2.kpis.revenue, 0);
    assert.strictEqual(u2.kpis.totalParticipants, 0);
  } finally {
    await env.cleanup();
  }
});

test('admin approval of flagged partial receipt updates balance without leaking group link prematurely', async () => {
  const receipts = [
    receipt(40, 'Mainz Packet 2', { suspicious: true, aiNotes: 'Unscharf' }), // flagged partial
    receipt(60, 'Mainz Packet 2 Rest'),
  ];
  const env = await setupMultiHarness(makeMultiCatalog(), receipts);
  try {
    const { h, participants } = env;
    const jid = h.phoneJid(401);
    await h.say(h.textMsg(jid, '812'));
    await h.say(h.textMsg(jid, '2'));
    const [revOut] = await h.say(h.imageMsg(jid, await img(401)));
    assert.match(revOut, /wird kurz geprüft/);

    const [p1] = h.payments.forCustomer(jid, 'UNI_A');
    assert.strictEqual(p1.status, 'NEEDS_REVIEW');

    // Admin confirms the 40 € receipt: must NOT send group link because 60 € is still open
    const before = h.sent.length;
    const res = await h.conversation.approvePayment(p1.id);
    assert.strictEqual(res.partial, true);
    assert.strictEqual(res.remaining, 60);
    const msgsSent = h.sent.slice(before).map((s) => s.text);
    assert.match(msgsSent[0], /Teilzahlung über 40 € erhalten/);
    assert.match(msgsSent[0], /Noch offen: 60 €/);
    assert.ok(!msgsSent[0].includes('chat.whatsapp.com'));

    const pt = participants.get('UNI_A', jid);
    assert.strictEqual(pt.paymentStatus, 'PARTIAL');
    assert.strictEqual(pt.remainingAmount, 60);

    // Customer sends remaining 60 € -> auto-verified + group link sent
    const [doneOut] = await h.say(h.imageMsg(jid, await img(402)));
    assert.ok(doneOut.includes('TEST-UNI-A'));
    assert.strictEqual(participants.get('UNI_A', jid).paymentStatus, 'PAID');
    assert.strictEqual(participants.get('UNI_A', jid).remainingAmount, 0);
  } finally {
    await env.cleanup();
  }
});

test('admin confirmation of foreign-currency or oversized test receipt for trial credits the trial price, not raw PKR/100', async () => {
  const receipts = [
    receipt(500, 'NayaPay Test', { currency: 'PKR', recipientName: 'Abdul', recipientIban: '03371456781' }),
    receipt(95, 'Mainz Packet 2 Rest'),
  ];
  const env = await setupMultiHarness(makeMultiCatalog(), receipts);
  try {
    const { h, participants } = env;
    const jid = h.phoneJid(402);
    await h.say(h.textMsg(jid, '812'));
    await h.say(h.textMsg(jid, '1'));
    await h.say(h.imageMsg(jid, await img(403)));
    const [pTrial] = h.payments.forCustomer(jid, 'UNI_A');
    assert.strictEqual(pTrial.status, 'NEEDS_REVIEW');

    await h.conversation.approvePayment(pTrial.id);
    assert.strictEqual(participants.get('UNI_A', jid).totalPaid, 5);

    await h.say(h.textMsg(jid, '812'));
    const [ask] = await h.say(h.textMsg(jid, '2'));
    assert.match(ask, /5 €.*angerechnet/);
    assert.match(ask, /95 €/);

    const [done] = await h.say(h.imageMsg(jid, await img(404)));
    assert.ok(done.includes('TEST-UNI-A'));
    assert.strictEqual(participants.get('UNI_A', jid).totalPaid, 100);
  } finally {
    await env.cleanup();
  }
});

test('chats API filters strictly by university codeword and separates uncategorized chats, while Code 812 triggers', async () => {
  const receipts = [
    receipt(5, 'Mainz Packet 1'),
    receipt(10, 'Heidelberg Packet 1'),
  ];
  const env = await setupMultiHarness(makeMultiCatalog(), receipts);
  try {
    const { h, getJson } = env;
    const j1 = h.phoneJid(501); // UNI_A + UNI_B
    const j2 = h.phoneJid(502); // UNI_A only via "Code 812"
    const j3 = h.phoneJid(503); // no codeword

    await h.say(h.textMsg(j1, '812'));
    await h.say(h.textMsg(j1, '1'));
    await h.say(h.imageMsg(j1, await img(501)));
    await h.say(h.textMsg(j1, '813'));
    await h.say(h.textMsg(j1, '1'));
    await h.say(h.imageMsg(j1, await img(502)));

    const [m2] = await h.say(h.textMsg(j2, 'Code 812'));
    assert.ok(m2.includes('Probestunde'), '"Code 812" opens the menu');

    await h.say(h.textMsg(j3, 'Hallo allgemeine Frage'));

    const allChats = await getJson('/api/chats');
    assert.strictEqual(allChats.totalChats, 3);
    assert.strictEqual(allChats.uncategorizedCount, 1);

    const uniAChats = await getJson('/api/chats?universityId=UNI_A');
    assert.deepStrictEqual(uniAChats.rows.map((r) => r.jid).sort(), [j1, j2].sort());

    const uniBChats = await getJson('/api/chats?universityId=UNI_B');
    assert.deepStrictEqual(uniBChats.rows.map((r) => r.jid), [j1]);

    const noneChats = await getJson('/api/chats?universityId=__NONE__');
    assert.deepStrictEqual(noneChats.rows.map((r) => r.jid), [j3]);
  } finally {
    await env.cleanup();
  }
});
