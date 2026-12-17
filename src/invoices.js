'use strict';
/**
 * Built-in German PDF invoice / payment receipt generator & delivery ledger.
 *
 * - Automatically generates a sequential unique PDF invoice (e.g. INV-2026-0001)
 *   whenever a participant booking becomes fully PAID (including trial credits + partial transfers).
 * - Persists invoice metadata in the `invoices` table and PDF bytes via `db.putFile`.
 * - Strictly isolated per `universityId`.
 */

const PDFDocument = require('pdfkit');
const db = require('./storage/db');
const log = require('./log');
const settings = require('./settings');
const { getCoaching, getUniversity, BANK, CURRENCY, TIMEZONE } = require('./config');
const { berlinDate } = require('./verify');
const participants = require('./participants');
const payments = require('./payments');
const customers = require('./customers');

const now = () => new Date().toISOString();
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Removes non-WinAnsi glyphs (e.g. emojis in WhatsApp display names) so Helvetica never breaks. */
function pdfSafe(str) {
  return String(str ?? '')
    .replace(/[^\u0009\u000A\u000D\u0020-\u00FF€–—„“”‘’•]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function formatMoneyDE(amount, currency = CURRENCY) {
  const n = Number(amount) || 0;
  const formatted = n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'EUR' ? `${formatted} €` : `${formatted} ${currency}`;
}

function formatDateDE(dateOrIso) {
  if (!dateOrIso) return '–';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(dateOrIso))) {
    const [y, m, d] = String(dateOrIso).split('-');
    return `${d}.${m}.${y}`;
  }
  const dt = new Date(dateOrIso);
  if (Number.isNaN(dt.getTime())) return '–';
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

function all() {
  return db
    .all('invoices')
    .sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)) || String(b.invoiceNumber).localeCompare(String(a.invoiceNumber)));
}

function get(id) {
  return db.get('invoices', id);
}

function forUniversity(universityId) {
  return all().filter((inv) => inv.universityId === universityId);
}

function findForParticipantPackage(universityId, jid, coachingId) {
  return all().find(
    (inv) => inv.universityId === universityId && inv.jid === jid && inv.coachingId === coachingId && inv.status === 'PAID'
  ) || null;
}

function findForPayment(paymentId) {
  const byId = all().find(
    (inv) => inv.paymentId === paymentId || (Array.isArray(inv.paymentIds) && inv.paymentIds.includes(paymentId))
  );
  if (byId) return byId;
  const p = payments.get(paymentId);
  if (!p) return null;
  return findForParticipantPackage(participants.universityOfPayment(p), p.jid, p.coachingId);
}

/** Allocates a sequential, non-repeating invoice number like INV-2026-0001. */
function allocateInvoiceNumber(prefixOverride = null) {
  const cfg = settings.get('invoiceConfig') || settings.DEFAULTS.invoiceConfig;
  const prefix = String(prefixOverride || cfg.invoicePrefix || 'INV').trim().toUpperCase() || 'INV';
  const year = berlinDate(new Date()).slice(0, 4);

  let maxSeq = 0;
  for (const inv of db.all('invoices')) {
    const m = String(inv.invoiceNumber || '').match(new RegExp(`-${year}-(\\d+)$`));
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]) || 0);
  }
  const counters = { K: 0, Z: 0, P: 0, invByYear: {}, ...(settings.get('counters') || {}) };
  const prevYearSeq = Number(counters.invByYear?.[year]) || 0;
  const seq = Math.max(prevYearSeq, maxSeq) + 1;
  settings.set('counters', {
    ...counters,
    invByYear: { ...(counters.invByYear || {}), [year]: seq },
  });
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

function initialsOf(name) {
  const parts = pdfSafe(name).split(/\s+/).filter(Boolean);
  if (!parts.length) return 'CN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function parseLogoBuffer(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return null;
  try {
    return Buffer.from(m[2], 'base64');
  } catch {
    return null;
  }
}

/** Builds a clean German A4 PDF invoice / payment receipt buffer using PDFKit. */
function generateInvoicePdf(invoice, configOverride = null) {
  const cfg = { ...(settings.get('invoiceConfig') || settings.DEFAULTS.invoiceConfig), ...(configOverride || {}) };
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Rechnung ${invoice.invoiceNumber}`, Author: pdfSafe(cfg.companyName) } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width;
    const left = 48;
    const right = pageW - 48;
    const contentW = right - left;
    const accent = '#2563EB';
    const textDark = '#18202F';
    const textMuted = '#667085';
    const borderCol = '#E4E7EC';
    const softBg = '#F8FAFC';

    // Top accent bar
    doc.rect(0, 0, pageW, 7).fill(accent);

    // Header Left: Logo / placeholder + Business details
    const topY = 38;
    const logoBuf = parseLogoBuffer(cfg.logoDataUrl);
    let companyX = left;
    let logoLoaded = false;
    if (logoBuf) {
      try {
        doc.image(logoBuf, left, topY, { fit: [48, 48] });
        companyX = left + 60;
        logoLoaded = true;
      } catch {
        logoLoaded = false;
      }
    }
    if (!logoLoaded) {
      doc.roundedRect(left, topY, 46, 46, 8).fillAndStroke('#E8EFFF', '#C9D8FF');
      doc.fillColor(accent).font('Helvetica-Bold').fontSize(15).text(initialsOf(cfg.companyName), left, topY + 15, { width: 46, align: 'center' });
      companyX = left + 58;
    }

    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(15).text(pdfSafe(cfg.companyName || 'Coaching Nachhilfe'), companyX, topY + 1, { width: 250 });
    let addrY = doc.y + 2;
    if (cfg.address) {
      doc.fillColor(textMuted).font('Helvetica').fontSize(9.5).text(pdfSafe(cfg.address), companyX, addrY, { width: 250 });
      addrY = doc.y + 2;
    }
    if (cfg.email) {
      doc.fillColor(textMuted).font('Helvetica').fontSize(9.5).text(pdfSafe(cfg.email), companyX, addrY, { width: 250 });
    }

    // Header Right: Invoice Title + Number + Date + Paid Badge
    const metaX = right - 210;
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(18).text('RECHNUNG', metaX, topY, { width: 210, align: 'right' });
    doc.fillColor(textMuted).font('Helvetica').fontSize(9).text('Zahlungsbestätigung', metaX, doc.y, { width: 210, align: 'right' });
    const metaDetailsY = doc.y + 6;
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(10).text(`Rechnungsnr.: ${pdfSafe(invoice.invoiceNumber)}`, metaX, metaDetailsY, { width: 210, align: 'right' });
    doc.fillColor(textMuted).font('Helvetica').fontSize(9.5).text(`Rechnungsdatum: ${formatDateDE(invoice.issuedAt)}`, metaX, doc.y + 2, { width: 210, align: 'right' });

    const badgeW = 98;
    const badgeY = doc.y + 6;
    doc.roundedRect(right - badgeW, badgeY, badgeW, 20, 10).fill('#E7F6EC');
    doc.fillColor('#11602E').font('Helvetica-Bold').fontSize(9).text('Bezahlt / Paid', right - badgeW, badgeY + 5, { width: badgeW, align: 'center' });

    const afterHeaderY = Math.max(topY + 62, badgeY + 28) + 14;
    doc.moveTo(left, afterHeaderY).lineTo(right, afterHeaderY).lineWidth(1).stroke(borderCol);

    // Recipient + Course Info Columns
    const infoY = afterHeaderY + 16;
    const colW = (contentW - 20) / 2;

    doc.roundedRect(left, infoY, colW, 86, 6).fillAndStroke(softBg, borderCol);
    doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(8.5).text('TEILNEHMER / EMPFÄNGER', left + 12, infoY + 10);
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(11).text(pdfSafe(invoice.customerName || invoice.phone || 'Teilnehmer'), left + 12, infoY + 24, { width: colW - 24 });
    doc.fillColor(textMuted).font('Helvetica').fontSize(9.5);
    if (invoice.phone) doc.text(`WhatsApp: ${pdfSafe(invoice.phone)}`, left + 12, doc.y + 3, { width: colW - 24 });
    const idParts = [invoice.participantId ? `Teilnehmer-ID: ${invoice.participantId}` : '', invoice.customerId ? `Kunde: ${invoice.customerId}` : ''].filter(Boolean);
    if (idParts.length) doc.text(pdfSafe(idParts.join(' · ')), left + 12, doc.y + 2, { width: colW - 24 });

    const rightBoxX = left + colW + 20;
    doc.roundedRect(rightBoxX, infoY, colW, 86, 6).fillAndStroke(softBg, borderCol);
    doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(8.5).text('KURS- & UNIVERSITÄTSDATEN', rightBoxX + 12, infoY + 10);
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(10.5).text(pdfSafe(invoice.universityName || invoice.universityId), rightBoxX + 12, infoY + 24, { width: colW - 24 });
    doc.fillColor(textMuted).font('Helvetica').fontSize(9.5);
    doc.text(`Paket / Kurs: ${pdfSafe(invoice.packageName || invoice.coachingId)}`, rightBoxX + 12, doc.y + 3, { width: colW - 24 });
    if (invoice.codeword) doc.text(`Codewort: ${pdfSafe(invoice.codeword)}`, rightBoxX + 12, doc.y + 2, { width: colW - 24 });

    // Line items table
    let y = infoY + 106;
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(11).text('Leistungs- & Zahlungsübersicht', left, y);
    y = doc.y + 8;

    doc.roundedRect(left, y, contentW, 24, 4).fill('#EEF2F7');
    doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(8.5);
    doc.text('POS.', left + 10, y + 7, { width: 32 });
    doc.text('BESCHREIBUNG', left + 46, y + 7, { width: contentW - 155 });
    doc.text('BETRAG', right - 105, y + 7, { width: 95, align: 'right' });
    y += 28;

    const drawRow = (pos, title, subtitle, amountText, highlight = false) => {
      const startY = y;
      doc.fillColor(textDark).font(highlight ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
      doc.text(pos, left + 10, startY + 6, { width: 32 });
      doc.text(pdfSafe(title), left + 46, startY + 6, { width: contentW - 160 });
      let endY = doc.y;
      if (subtitle) {
        doc.fillColor(textMuted).font('Helvetica').fontSize(8.5).text(pdfSafe(subtitle), left + 46, endY + 2, { width: contentW - 160 });
        endY = doc.y;
      }
      doc.fillColor(textDark).font(highlight ? 'Helvetica-Bold' : 'Helvetica').fontSize(10)
        .text(pdfSafe(amountText), right - 105, startY + 6, { width: 95, align: 'right' });
      y = Math.max(endY + 8, startY + 28);
      doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).stroke(borderCol);
    };

    drawRow(
      '1',
      invoice.packageName || invoice.coachingId,
      `Universität: ${invoice.universityName || invoice.universityId}${invoice.codeword ? ` · Codewort: ${invoice.codeword}` : ''}`,
      formatMoneyDE(invoice.packagePrice, invoice.currency),
      true
    );

    if (Number(invoice.trialCredited) > 0) {
      const trialList = Array.isArray(invoice.trialPayments) ? invoice.trialPayments : [];
      const trialRef = trialList.length
        ? `Beleg(e): ${trialList.map((t) => `${t.paymentId} (${formatDateDE(t.date || t.receivedAt)})`).join(', ')}`
        : 'Bereits bezahlte Probestunde aus derselben Universität angerechnet';
      drawRow('2', 'Abzgl. Probetermin-Anrechnung', trialRef, `-${formatMoneyDE(invoice.trialCredited, invoice.currency)}`);
    }

    // Confirmed transfers breakdown
    const transfers = Array.isArray(invoice.transfers) ? invoice.transfers : [];
    if (transfers.length) {
      y += 12;
      doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(8.5).text('EINGEGANGENE ÜBERWEISUNGEN', left, y);
      y = doc.y + 4;
      for (const tr of transfers) {
        const dtLabel = formatDateDE(tr.paymentDate || tr.receivedAt);
        const refLabel = tr.reference ? ` · ${tr.reference}` : '';
        drawRow(
          '•',
          `Zahlung ${tr.paymentId || ''}${tr.bankApp ? ` (${tr.bankApp})` : ''}`,
          `Eingang / Datum: ${dtLabel}${refLabel}`,
          formatMoneyDE(tr.amount, invoice.currency)
        );
      }
    }

    // Totals summary box
    y += 16;
    const sumW = 245;
    const sumX = right - sumW;
    const drawSumLine = (label, value, bold = false) => {
      doc.fillColor(bold ? textDark : textMuted).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9.5);
      doc.text(pdfSafe(label), sumX, y, { width: 145 });
      doc.text(pdfSafe(value), sumX + 145, y, { width: 100, align: 'right' });
      y += bold ? 20 : 16;
    };

    drawSumLine('Paketpreis:', formatMoneyDE(invoice.packagePrice, invoice.currency));
    if (Number(invoice.trialCredited) > 0) {
      drawSumLine('Probetermin-Anrechnung:', `-${formatMoneyDE(invoice.trialCredited, invoice.currency)}`);
    }
    drawSumLine('Direkt bezahlt:', formatMoneyDE(invoice.directPaid, invoice.currency));
    doc.moveTo(sumX, y).lineTo(right, y).lineWidth(1).stroke(borderCol);
    y += 8;
    doc.roundedRect(sumX - 8, y - 4, sumW + 8, 26, 4).fill('#E8EFFF');
    doc.fillColor('#1D4ED8').font('Helvetica-Bold').fontSize(11);
    doc.text('Gesamt bezahlt:', sumX, y + 3, { width: 145 });
    doc.text(pdfSafe(formatMoneyDE(invoice.totalPaid, invoice.currency)), sumX + 145, y + 3, { width: 100, align: 'right' });
    y += 30;
    drawSumLine('Offener Restbetrag:', `${formatMoneyDE(0, invoice.currency)} (Bezahlt)`);

    // Footer & tax note near bottom
    const footerY = Math.max(y + 24, doc.page.height - 115);
    doc.moveTo(left, footerY).lineTo(right, footerY).lineWidth(0.5).stroke(borderCol);
    doc.fillColor(textMuted).font('Helvetica').fontSize(8.5);
    let fy = footerY + 10;
    if (cfg.taxNote) {
      doc.text(pdfSafe(cfg.taxNote), left, fy, { width: contentW });
      fy = doc.y + 4;
    }
    const acctLabel = BANK.accountType === 'iban' ? `IBAN: ${BANK.account}` : `Konto: ${BANK.account}`;
    doc.text(pdfSafe(`Zahlungsempfänger: ${BANK.recipient} · ${acctLabel}${BANK.bankName ? ` · ${BANK.bankName}` : ''}`), left, fy, { width: contentW });
    if (cfg.footerText) {
      doc.fillColor(textDark).font('Helvetica-Bold').fontSize(9).text(pdfSafe(cfg.footerText), left, doc.y + 6, { width: contentW });
    }

    doc.end();
  });
}

function collectBreakdown(universityId, jid, coachingId) {
  const uniPayments = payments.forCustomer(jid, universityId);
  const confirmed = uniPayments
    .filter((p) => participants.isConfirmedMoney(p))
    .slice()
    .sort((a, b) => String(a.receivedAt || '').localeCompare(String(b.receivedAt || '')));

  const transfers = confirmed
    .filter((p) => p.coachingId === coachingId)
    .map((p) => ({
      paymentId: p.id,
      amount: round(participants.effectivePaidOf(p)),
      paymentDate: p.paymentDate || null,
      receivedAt: p.receivedAt || null,
      reference: p.extracted?.reference || '',
      bankApp: p.extracted?.bankApp || '',
    }));

  const trialPayments = confirmed
    .filter((p) => getCoaching(p.coachingId)?.isTrial)
    .map((p) => ({
      paymentId: p.id,
      coachingName: getCoaching(p.coachingId)?.name || p.coachingId,
      amount: round(participants.effectivePaidOf(p)),
      date: p.paymentDate || p.receivedAt || null,
    }));

  return { transfers, trialPayments };
}

/**
 * Ensures an invoice exists for a fully PAID participant booking (idempotent per university + jid + coachingId).
 * Never duplicates an invoice number if the booking already has one.
 */
async function ensureInvoiceForFulfilledPayment({ payment, customer, coaching, balance, participant } = {}) {
  if (!payment) return { invoice: null, created: false };
  const resolvedCoaching = coaching || getCoaching(payment.coachingId);
  const universityId = participants.universityOfPayment(payment);
  const bal = balance || (resolvedCoaching ? participants.getPackageBalance(universityId, payment.jid, resolvedCoaching.id) : null);

  if (bal && !bal.isFulfilled) return { invoice: null, created: false };
  if (!bal && payment.status !== payments.STATUS.VERIFIED) return { invoice: null, created: false };

  const existing = findForParticipantPackage(universityId, payment.jid, payment.coachingId);
  if (existing) {
    // Link latest payment ID if a partial transfer wasn't listed yet, keeping invoiceNumber untouched.
    const ids = Array.isArray(existing.paymentIds) ? [...existing.paymentIds] : [];
    if (!ids.includes(payment.id)) {
      ids.push(payment.id);
      const updated = { ...existing, paymentIds: ids };
      db.put('invoices', updated);
      return { invoice: updated, created: false };
    }
    return { invoice: existing, created: false };
  }

  const uni = getUniversity(universityId);
  const pt = participant || participants.reconcile(universityId, payment.jid, { coachingId: payment.coachingId, customer });
  const cust = customer || customers.get(payment.jid);
  const { transfers, trialPayments } = collectBreakdown(universityId, payment.jid, payment.coachingId);

  const invoiceNumber = allocateInvoiceNumber();
  const issuedAt = now();
  const packagePrice = round(bal?.packagePrice ?? payment.packagePrice ?? resolvedCoaching?.price ?? payment.expectedAmount ?? 0);
  const trialCredited = round(bal?.trialCredited ?? payment.trialCreditApplied ?? 0);
  const directPaid = round(bal?.directPaid ?? transfers.reduce((s, t) => s + t.amount, 0));
  const totalPaid = round(bal?.totalPaid ?? trialCredited + directPaid);

  const customerName =
    pt?.name ||
    (cust ? customers.displayName(cust) : null) ||
    payment.name ||
    cust?.pushName ||
    payment.phone ||
    payment.jid;

  const record = {
    id: invoiceNumber,
    invoiceNumber,
    universityId,
    universityName: uni?.name || payment.universityName || universityId,
    codeword: (uni?.triggers && uni.triggers[0]) || '',
    participantKey: pt?.key || `${universityId}::${payment.jid}`,
    participantId: pt?.id || '',
    customerId: cust?.id || payment.customerId || '',
    jid: payment.jid,
    phone: cust?.phone || payment.phone || '',
    customerName,
    coachingId: payment.coachingId,
    packageName: resolvedCoaching?.name || payment.coachingName || payment.coachingId,
    packagePrice,
    trialCredited,
    directPaid,
    totalPaid,
    currency: payment.expectedCurrency || CURRENCY,
    status: 'PAID',
    paymentId: payment.id,
    paymentIds: transfers.map((t) => t.paymentId).length ? transfers.map((t) => t.paymentId) : [payment.id],
    transfers,
    trialPayments: trialCredited > 0 ? trialPayments : [],
    issuedAt,
    deliveryStatus: 'pending',
    deliveredAt: null,
    deliveryError: null,
    fileId: null,
  };

  // Persist record synchronously first so concurrent checks see it immediately.
  db.put('invoices', record);

  const pdfBuffer = await generateInvoicePdf(record);
  const fileId = await db.putFile(`${invoiceNumber}.pdf`, 'application/pdf', pdfBuffer);
  const saved = { ...record, fileId };
  db.put('invoices', saved);
  await db.flush().catch((err) => log.warn(`Flushing invoice ${invoiceNumber} failed: ${err.message}`));

  log.info(`Generated PDF invoice ${invoiceNumber} (${universityId}) for ${saved.customerName} – ${formatMoneyDE(saved.totalPaid, saved.currency)}`);
  return { invoice: saved, created: true, pdfBuffer };
}

async function getPdfBuffer(invoice) {
  if (!invoice) throw new Error('Rechnung nicht gefunden');
  if (invoice.fileId) {
    try {
      const f = await db.getFile(invoice.fileId);
      if (f?.buffer) return f.buffer;
    } catch (err) {
      log.warn(`Stored PDF for ${invoice.invoiceNumber} unavailable (${err.message}), regenerating…`);
    }
  }
  const pdfBuffer = await generateInvoicePdf(invoice);
  const fileId = await db.putFile(`${invoice.invoiceNumber}.pdf`, 'application/pdf', pdfBuffer);
  db.put('invoices', { ...invoice, fileId });
  await db.flush().catch(() => {});
  return pdfBuffer;
}

/** Sends an invoice PDF over WhatsApp without throwing if swallowErrors is true. */
async function deliverInvoiceByWhatsApp(invoiceId, bot, { pdfBuffer = null, swallowErrors = true } = {}) {
  const inv = get(invoiceId);
  if (!inv) throw new Error('Rechnung nicht gefunden');
  const cust = customers.get(inv.jid);
  const targetJid = cust?.replyJid || inv.jid;

  try {
    if (!bot?.isConnected?.()) throw new Error('WhatsApp ist nicht verbunden');
    if (typeof bot.sendDocument !== 'function') throw new Error('Dokumentversand nicht verfügbar');
    const buf = pdfBuffer || (await getPdfBuffer(inv));
    const lang = settings.get('botLanguage') === 'en' ? 'en' : 'de';
    const caption =
      lang === 'en'
        ? `Here is your payment receipt / invoice (${inv.invoiceNumber}) for ${inv.packageName}.`
        : `Hier ist deine Rechnung / Zahlungsbestätigung (${inv.invoiceNumber}) für ${inv.packageName}.`;

    await bot.sendDocument(targetJid, buf, {
      fileName: `${inv.invoiceNumber}.pdf`,
      mimetype: 'application/pdf',
      caption,
    });
    if (cust) {
      customers.logChat(cust, 'out', `[PDF] ${inv.invoiceNumber}.pdf – ${caption}`);
    }
    const updated = { ...inv, deliveryStatus: 'sent', deliveredAt: now(), deliveryError: null };
    db.put('invoices', updated);
    await db.flush().catch(() => {});
    log.info(`Delivered invoice ${inv.invoiceNumber} via WhatsApp to ${inv.phone || targetJid}`);
    return { ok: true, invoice: updated };
  } catch (err) {
    const updated = { ...inv, deliveryStatus: 'failed', deliveryError: err.message };
    db.put('invoices', updated);
    await db.flush().catch(() => {});
    log.warn(`WhatsApp delivery of invoice ${inv.invoiceNumber} failed: ${err.message}`);
    if (!swallowErrors) throw err;
    return { ok: false, error: err.message, invoice: updated };
  }
}

module.exports = {
  all,
  get,
  forUniversity,
  findForParticipantPackage,
  findForPayment,
  allocateInvoiceNumber,
  generateInvoicePdf,
  ensureInvoiceForFulfilledPayment,
  getPdfBuffer,
  deliverInvoiceByWhatsApp,
  pdfSafe,
  formatMoneyDE,
  formatDateDE,
};
