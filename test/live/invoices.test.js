'use strict';
/**
 * End-to-end tests for built-in automatic PDF invoice generation & WhatsApp delivery:
 * - Auto-triggers when payment reaches PAID (including trial credit + partial transfers)
 * - Sequential non-duplicating invoice numbers (INV-YYYY-0001, INV-YYYY-0002, ...)
 * - Configurable business details, prefix, and optional PNG logo in settings
 * - Graceful WhatsApp send-failure handling (never blocks group link or verification)
 * - Strict per-university filtering and PDF download/resend endpoints
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const express = require('express');
const sharp = require('sharp');
const { createHarness } = require('../helpers/harness');
const { BANK } = require('../../src/config');

const img = (seed) => {
  let x = seed * 2654435761;
  const px = Buffer.alloc(60 * 120 * 3).map(() => ((x = (x * 1103515245 + 12345) >>> 0) >>> 16) & 255);
  return sharp(px, { raw: { width: 60, height: 120, channels: 3 } }).png().toBuffer();
};

const receipt = (amount, extra = {}) => ({
  isPaymentReceipt: true,
  recipientName: 'Ilyas Lang',
  recipientIban: BANK.account,
  amount,
  currency: 'EUR',
  date: 'Heute',
  time: null,
  senderName: 'Sarah 🍋',
  reference: 'Chemie Nachhilfe',
  bankApp: 'Sparkasse',
  ...extra,
});

function startDashboardServer(dashboard) {
  const app = express();
  app.use(express.json());
  app.post('/api/settings', (req, res) => {
    const settings = require('../../src/settings');
    try {
      for (const [k, v] of Object.entries(req.body || {})) settings.set(k, v);
      res.json({ ok: true, settings: settings.all() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });
  dashboard.mount(app);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('automatic PDF invoice generation on trial + partial -> paid, sequential numbering, config, and WhatsApp delivery', async () => {
  const receiptsQueue = [
    receipt(5, { reference: 'Chemie Probestunde' }),
    receipt(50, { reference: 'Chemie Teil 1' }),
    receipt(45, { reference: 'Chemie Teil 2' }),
    receipt(100, { senderName: 'Tim Beispiel', suspicious: true }),
  ];
  const h = await createHarness({ receipts: { next: () => receiptsQueue.shift() } });
  const dashboard = require('../../src/dashboard');
  const invoices = require('../../src/invoices');
  const srv = await startDashboardServer(dashboard);

  try {
    const jid1 = h.phoneJid(801);
    // 1. Customer books Probestunde (5 EUR) -> auto-verified -> gets Invoice #1
    await h.say(h.textMsg(jid1, '812'));
    await h.say(h.textMsg(jid1, '1'));
    await h.say(h.imageMsg(jid1, await img(1)));

    assert.strictEqual(h.sentDocuments.length, 1);
    const inv1 = invoices.all()[0];
    assert.match(inv1.invoiceNumber, /^INV-\d{4}-0001$/);
    assert.strictEqual(inv1.totalPaid, 5);
    assert.strictEqual(inv1.deliveryStatus, 'sent');
    assert.strictEqual(h.sentDocuments[0].fileName, `${inv1.invoiceNumber}.pdf`);
    assert.strictEqual(h.sentDocuments[0].mimetype, 'application/pdf');
    assert.ok(h.sentDocuments[0].buffer.subarray(0, 5).toString('utf8') === '%PDF-');

    // 2. Same customer books Komplettpaket (100 EUR): 5 EUR trial credited -> remaining 95 EUR.
    // First partial transfer (50 EUR): NOT Paid yet -> NO new invoice!
    await h.say(h.textMsg(jid1, '812'));
    await h.say(h.textMsg(jid1, '2'));
    await h.say(h.imageMsg(jid1, await img(2)));
    assert.strictEqual(invoices.all().length, 1, 'partial transfer must not issue invoice yet');
    assert.strictEqual(h.sentDocuments.length, 1);

    // Second transfer (45 EUR): fulfills 5 + 50 + 45 = 100 -> PAID -> Invoice #2 generated & sent!
    const doneMsgs = await h.say(h.imageMsg(jid1, await img(3)));
    assert.ok(doneMsgs.some((t) => t.includes('chat.whatsapp.com')));
    assert.strictEqual(h.sentDocuments.length, 2);
    const inv2 = invoices.findForParticipantPackage('CHEMIE', jid1, 'CHEM_KOMPLETT');
    assert.ok(inv2);
    assert.match(inv2.invoiceNumber, /^INV-\d{4}-0002$/);
    assert.strictEqual(inv2.packagePrice, 100);
    assert.strictEqual(inv2.trialCredited, 5);
    assert.strictEqual(inv2.directPaid, 95);
    assert.strictEqual(inv2.totalPaid, 100);
    assert.strictEqual(inv2.transfers.length, 2);
    assert.strictEqual(inv2.deliveryStatus, 'sent');

    // Re-requesting link must NOT duplicate invoice or resend PDF spam
    await h.say(h.textMsg(jid1, '812'));
    await h.say(h.textMsg(jid1, '2'));
    assert.strictEqual(invoices.all().length, 2);
    assert.strictEqual(h.sentDocuments.length, 2);

    // 3. Configure custom company header, logo, tax note, and custom prefix ("RE") in settings
    const tinyPng = await sharp({ create: { width: 24, height: 24, channels: 4, background: { r: 37, g: 99, b: 235, alpha: 1 } } }).png().toBuffer();
    const cfgRes = await fetch(`${srv.baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceConfig: {
          companyName: 'MedPrep Akademie GmbH',
          address: 'Friedrichstr. 10\n10117 Berlin',
          email: 'billing@medprep.de',
          taxNote: 'Kleinunternehmer nach § 19 UStG',
          footerText: 'Danke fürs Lernen!',
          invoicePrefix: 'RE',
          logoDataUrl: `data:image/png;base64,${tinyPng.toString('base64')}`,
        },
      }),
    });
    assert.strictEqual(cfgRes.status, 200);

    // 4. Customer 2 payment lands in NEEDS_REVIEW, and WhatsApp sendDocument temporarily fails.
    // Admin approve MUST still verify payment & send group link without throwing!
    const jid2 = h.phoneJid(802);
    await h.say(h.textMsg(jid2, '812'));
    await h.say(h.textMsg(jid2, '2'));
    await h.say(h.imageMsg(jid2, await img(4)));
    const pPending = h.payments.forCustomer(jid2)[0];
    assert.strictEqual(pPending.status, h.payments.STATUS.NEEDS_REVIEW);

    const origSendDoc = h.fakeBot.sendDocument;
    h.fakeBot.sendDocument = async () => {
      throw new Error('temporary WhatsApp media glitch');
    };
    const beforeTexts = h.sent.length;
    const approveRes = await h.conversation.approvePayment(pPending.id);
    assert.strictEqual(approveRes.ok, true);
    assert.ok(!approveRes.warning, 'PDF failure must not emit warning or block group link');
    assert.ok(h.sent.slice(beforeTexts).some((m) => m.text.includes('chat.whatsapp.com')), 'group link still sent');

    const inv3 = invoices.findForPayment(pPending.id);
    assert.ok(inv3);
    assert.match(inv3.invoiceNumber, /^RE-\d{4}-0003$/);
    assert.strictEqual(inv3.deliveryStatus, 'failed');
    assert.match(inv3.deliveryError, /temporary WhatsApp media glitch/);

    // 5. Recover sendDocument and manually resend from dashboard API
    h.fakeBot.sendDocument = origSendDoc;
    const resendRes = await fetch(`${srv.baseUrl}/api/invoices/${encodeURIComponent(inv3.id)}/resend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const resendData = await resendRes.json();
    assert.strictEqual(resendData.ok, true);
    assert.strictEqual(resendData.invoice.deliveryStatus, 'sent');
    assert.strictEqual(h.sentDocuments.length, 3);
    assert.strictEqual(h.sentDocuments[2].fileName, `${inv3.invoiceNumber}.pdf`);

    // 6. Verify Dashboard API endpoints (/api/invoices, /api/invoices/:id/pdf, /api/universities/:id)
    const listRes = await (await fetch(`${srv.baseUrl}/api/invoices?universityId=CHEMIE`)).json();
    assert.strictEqual(listRes.ok, true);
    assert.strictEqual(listRes.rows.length, 3);
    const otherUniList = await (await fetch(`${srv.baseUrl}/api/invoices?universityId=DOES_NOT_EXIST`)).json();
    assert.strictEqual(otherUniList.rows.length, 0, 'strictly isolated by universityId');

    const pdfRes = await fetch(`${srv.baseUrl}/api/invoices/${encodeURIComponent(inv2.id)}/pdf`);
    assert.strictEqual(pdfRes.status, 200);
    assert.strictEqual(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    assert.ok(pdfBytes.length > 500 && pdfBytes.subarray(0, 5).toString('utf8') === '%PDF-');

    const uniData = await (await fetch(`${srv.baseUrl}/api/universities/CHEMIE`)).json();
    assert.strictEqual(uniData.invoices.length, 3);
    const ptWithInv = uniData.participants.find((pt) => pt.jid === jid1);
    assert.strictEqual(ptWithInv.invoice.invoiceNumber, inv2.invoiceNumber);
  } finally {
    await srv.close();
  }
});

test('Stop Invoicing pauses auto PDF invoices while bot, verification, and group links keep working', async () => {
  let n = 0;
  const h = await createHarness({
    receipts: { next: () => receipt(50, { senderName: `Kunde ${++n}`, reference: `Chemie Erste Hälfte ${n}` }) },
  });
  h.settings.set('invoicingEnabled', false);
  const invoices = require('../../src/invoices');

  const jid1 = h.phoneJid(810);
  await h.say(h.textMsg(jid1, '812'));
  await h.say(h.textMsg(jid1, '3'));
  const replies = await h.say(h.imageMsg(jid1, await img(10)));

  assert.ok(replies.some((t) => t.includes('chat.whatsapp.com')), 'group link still sent when invoicing is stopped');
  assert.strictEqual(h.payments.latestVerified(jid1).coachingId, 'CHEM_H1');
  assert.strictEqual(invoices.all().length, 0, 'no automatic invoice generated while invoicingEnabled is false');
  assert.strictEqual(h.sentDocuments.length, 0, 'no PDF sent via WhatsApp while invoicingEnabled is false');

  // Start Invoicing again -> next paid booking generates & sends PDF normally
  h.settings.set('invoicingEnabled', true);
  const jid2 = h.phoneJid(811);
  await h.say(h.textMsg(jid2, '812'));
  await h.say(h.textMsg(jid2, '3'));
  await h.say(h.imageMsg(jid2, await img(11)));
  assert.strictEqual(invoices.all().length, 1);
  assert.strictEqual(h.sentDocuments.length, 1);

  // Deleting test customer removes their test chat, payments, participant record, and test invoice cleanly
  h.customers.deleteCustomer(jid2);
  assert.strictEqual(invoices.all().length, 0, 'deleteCustomer removes test invoices too');
});
