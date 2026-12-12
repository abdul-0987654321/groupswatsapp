'use strict';
/**
 * Dashboard API + pages:
 * - Overall Summary (/) aggregates across all configured universities without mixing their data.
 * - Dynamic per-university tabs (/uni/:id) isolate participants, balances, and revenue strictly per university.
 * - Central pricing endpoint (/api/pricing) lets admins view/update prices per university & package.
 */

const path = require('path');
const { coachings, universities, getCoaching, getUniversity, getMenuEntry, CURRENCY, MODE, TIMEZONE } = require('./config');
const payments = require('./payments');
const participants = require('./participants');
const customers = require('./customers');
const conversation = require('./conversation');
const db = require('./storage/db');
const { berlinDate } = require('./verify');
const settings = require('./settings');

const CATEGORY_LABEL = process.env.CATEGORY_LABEL || 'Coaching';
const { STATUS } = payments;
const { round, effectivePaidOf, isConfirmedMoney, universityOfPayment } = participants;

const STATUS_INFO = {
  VERIFIED: { color: 'green', label: 'bestätigt' },
  PARTIAL: { color: 'yellow', label: 'Teilzahlung' },
  NEEDS_REVIEW: { color: 'yellow', label: 'in Prüfung' },
  REJECTED: { color: 'red', label: 'abgelehnt' },
  SUPERSEDED: { color: 'grey', label: 'ersetzt' },
};

const PARTICIPANT_STATUS_INFO = {
  PAID: { color: 'green', label: 'Bezahlt' },
  PARTIAL: { color: 'yellow', label: 'Offen / Teilzahlung' },
  OPEN: { color: 'red', label: 'Offen' },
};

const monthOf = (p) => (p.paymentDate || berlinDate(new Date(p.receivedAt))).slice(0, 7);

function linkState(c) {
  const linkConfigured = Boolean(c.groupLink);
  return { linkConfigured, linkIntentionallyNone: !linkConfigured && Boolean(getMenuEntry(c.id)) };
}

function categoryStats(list, id) {
  const c = getCoaching(id);
  const ps = list.filter((p) => p.coachingId === id);
  const confirmed = ps.filter(isConfirmedMoney);
  const thisMonth = berlinDate(new Date()).slice(0, 7);
  const uniParticipants = c ? participants.forUniversity(c.universityId) : [];
  const members = uniParticipants.filter((pt) => (pt.ownedPackages || []).includes(id)).length;
  return {
    members,
    revenue: round(confirmed.reduce((s, p) => s + effectivePaidOf(p), 0)),
    revenueMonth: round(confirmed.filter((p) => monthOf(p) === thisMonth).reduce((s, p) => s + effectivePaidOf(p), 0)),
    openReviews: ps.filter((p) => p.status === STATUS.NEEDS_REVIEW).length,
    partialCount: ps.filter((p) => p.status === STATUS.PARTIAL).length,
    rejected: ps.filter((p) => p.status === STATUS.REJECTED).length,
  };
}

/** Computes strictly isolated metrics for ONE university. */
function universityStats(universityId) {
  const uni = getUniversity(universityId);
  const uniPayments = payments.forUniversity(universityId);
  const confirmed = uniPayments.filter(isConfirmedMoney);
  const thisMonth = berlinDate(new Date()).slice(0, 7);
  const uniParticipants = participants.forUniversity(universityId);

  const paidParticipants = uniParticipants.filter((pt) => pt.paymentStatus === 'PAID').length;
  const partialParticipants = uniParticipants.filter((pt) => pt.paymentStatus === 'PARTIAL').length;
  const openParticipants = uniParticipants.filter((pt) => pt.paymentStatus === 'OPEN').length;
  const openPartialParticipants = partialParticipants + openParticipants;
  const openAmount = round(uniParticipants.reduce((s, pt) => s + (pt.remainingAmount || 0), 0));

  const packages = (uni?.packages || []).map((c) => ({
    id: c.id,
    name: c.name,
    templateKey: c.templateKey,
    price: c.price,
    basePrice: c._basePrice,
    isTrial: c.isTrial,
    creditsTrial: c.creditsTrial,
    ...linkState(c),
    ...categoryStats(uniPayments, c.id),
  }));

  return {
    totalParticipants: uniParticipants.length,
    paidParticipants,
    partialParticipants,
    openParticipants,
    openPartialParticipants,
    members: paidParticipants,
    revenue: round(confirmed.reduce((s, p) => s + effectivePaidOf(p), 0)),
    revenueMonth: round(confirmed.filter((p) => monthOf(p) === thisMonth).reduce((s, p) => s + effectivePaidOf(p), 0)),
    openAmount,
    openReviews: uniPayments.filter((p) => p.status === STATUS.NEEDS_REVIEW).length,
    packages,
  };
}

function participantRow(pt) {
  const uniPayments = payments.forCustomer(pt.jid, pt.universityId);
  const latestPayment = uniPayments.find((p) => p.status !== STATUS.SUPERSEDED) || uniPayments[0] || null;
  const st = PARTICIPANT_STATUS_INFO[pt.paymentStatus] || PARTICIPANT_STATUS_INFO.OPEN;
  return {
    key: pt.key,
    id: pt.id,
    customerId: pt.customerId || '',
    universityId: pt.universityId,
    universityName: getUniversity(pt.universityId)?.name || pt.universityId,
    jid: pt.jid,
    name: pt.name || pt.pushName || pt.phone || pt.jid,
    phone: pt.phone || '',
    coachingId: pt.coachingId,
    packageName: pt.packageName || getCoaching(pt.coachingId)?.name || pt.coachingId,
    packagePrice: pt.packagePrice,
    trialCredited: pt.trialCredited || 0,
    directPaid: pt.directPaid || 0,
    totalPaid: pt.totalPaid || 0,
    totalUniversityPaid: pt.totalUniversityPaid ?? pt.totalPaid ?? 0,
    remainingAmount: pt.remainingAmount || 0,
    paymentStatus: pt.paymentStatus,
    statusColor: st.color,
    statusLabel: st.label,
    transferCount: pt.transferCount || 0,
    pendingReviewAmount: pt.pendingReviewAmount || 0,
    ownedPackages: pt.ownedPackages || [],
    latestPaymentId: latestPayment?.id || null,
    updatedAt: pt.updatedAt,
  };
}

function row(p) {
  const c = customers.get(p.jid);
  const uniId = universityOfPayment(p);
  const uni = getUniversity(uniId);
  return {
    id: p.id,
    customerId: p.customerId || c?.id || '',
    universityId: uniId,
    universityName: uni?.name || p.universityName || uniId,
    name: p.name || customers.displayName(c),
    whatsappName: c?.pushName || '',
    phone: p.phone || c?.phone || '',
    coachingId: p.coachingId,
    coachingName: getCoaching(p.coachingId)?.name || p.coachingName || p.coachingId,
    amount: p.amount,
    confirmedAmount: p.confirmedAmount ?? null,
    expectedAmount: p.expectedAmount,
    packagePrice: p.packagePrice ?? getCoaching(p.coachingId)?.price ?? p.expectedAmount,
    trialCreditApplied: p.trialCreditApplied || 0,
    remainingAfter: p.remainingAfter ?? null,
    totalPaidAfter: p.totalPaidAfter ?? null,
    paymentStatusAfter: p.paymentStatusAfter || null,
    currency: p.expectedCurrency || 'EUR',
    paymentDate: p.paymentDate,
    receivedAt: p.receivedAt,
    status: p.status,
    statusColor: STATUS_INFO[p.status]?.color || 'grey',
    statusLabel: STATUS_INFO[p.status]?.label || p.status,
    reasons: p.reasons || [],
    linkSent: Boolean(p.linkSent),
  };
}

function csvEscape(v) {
  const s = v == null ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const fileCache = new Map();
async function getScreenshot(fileId) {
  if (fileCache.has(fileId)) return fileCache.get(fileId);
  const f = await db.getFile(fileId);
  fileCache.set(fileId, f);
  if (fileCache.size > 30) fileCache.delete(fileCache.keys().next().value);
  return f;
}

function mount(app) {
  const page = (file) => (req, res) => res.sendFile(path.join(__dirname, '..', 'public', file));
  app.get('/', page('index.html'));
  app.get('/uni/:id', page('index.html'));
  app.get('/kategorie/:id', page('kategorie.html'));
  app.get('/pruefungen', page('pruefungen.html'));
  app.get('/chats', page('chats.html'));

  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' && !req.is('application/json')) return res.status(415).json({ ok: false, error: 'JSON erwartet' });
    next();
  });

  const wrap = (fn) => async (req, res) => {
    try {
      res.json({ currency: CURRENCY, mode: MODE, ...(await fn(req, res)) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  };

  app.get('/api/zoom', wrap(() => {
    const zoom = require('./zoom-reminder');
    const mtg = zoom.meeting();
    const ids = zoom.reminderPackageIds();
    const record = settings.get('zoomSent') || { at: '', jids: [] };
    const done = new Set(record.at === (mtg?.at || '') ? record.jids : []);
    const booked = [...new Map(payments.all()
      .filter((p) => p.status === STATUS.VERIFIED && ids.includes(p.coachingId))
      .map((p) => [p.jid, p])).values()];
    return {
      ok: true,
      timeZone: TIMEZONE,
      link: settings.get('zoomLink'),
      meetingAt: settings.get('zoomMeetingAt'),
      opensAt: mtg ? mtg.opensAt.toISOString() : null,
      startsAt: mtg ? mtg.starts.toISOString() : null,
      packages: ids.map((id) => getCoaching(id)?.name).filter(Boolean),
      recipients: booked.map((p) => ({ name: p.name, phone: p.phone, sent: done.has(p.jid) })),
      pending: booked.filter((p) => !done.has(p.jid)).length,
    };
  }));

  app.post('/api/zoom/send-now', wrap(async () => {
    if (!botIsConnected()) throw new Error('WhatsApp ist nicht verbunden.');
    return { ok: true, ...(await require('./zoom-reminder').run({ force: true })) };
  }));

  function botIsConnected() {
    return require('./bot').isConnected();
  }

  /** Aggregated Overall Summary across all configured universities (zero cross-uni mixing). */
  app.get('/api/overview', wrap(() => {
    const uniSummaries = universities.map((u) => {
      const stats = universityStats(u.id);
      return {
        id: u.id,
        name: u.name,
        shortName: u.shortName,
        triggers: u.triggers,
        keywords: u.keywords,
        referencePrefix: u.referencePrefix,
        ...stats,
      };
    });
    const sum = (k) => round(uniSummaries.reduce((s, u) => s + (u[k] || 0), 0));
    const list = payments.all();
    const categories = coachings.map((c) => ({
      id: c.id,
      name: c.name,
      universityId: c.universityId,
      universityName: c.universityName,
      price: c.price,
      ...linkState(c),
      ...categoryStats(list, c.id),
    }));
    return {
      ok: true,
      categoryLabel: CATEGORY_LABEL,
      kpis: {
        universityCount: uniSummaries.length,
        totalParticipants: sum('totalParticipants'),
        paidParticipants: sum('paidParticipants'),
        partialParticipants: sum('partialParticipants'),
        openParticipants: sum('openParticipants'),
        openPartialParticipants: sum('openPartialParticipants'),
        members: sum('paidParticipants'),
        revenue: sum('revenue'),
        revenueMonth: sum('revenueMonth'),
        openAmount: sum('openAmount'),
        openReviews: sum('openReviews'),
      },
      universities: uniSummaries,
      categories,
    };
  }));

  /** Strictly isolated single-university view (participants, balances, packages, payments). */
  app.get('/api/universities/:id', wrap((req) => {
    const uni = getUniversity(req.params.id);
    if (!uni) throw new Error('Universität nicht gefunden');
    const stats = universityStats(uni.id);
    const uniParticipants = participants.forUniversity(uni.id).map(participantRow);
    const uniRows = payments
      .forUniversity(uni.id)
      .filter((p) => p.status !== STATUS.SUPERSEDED)
      .map(row);
    return {
      ok: true,
      university: {
        id: uni.id,
        name: uni.name,
        shortName: uni.shortName,
        triggers: uni.triggers,
        keywords: uni.keywords,
        referencePrefix: uni.referencePrefix,
        groupLink: uni.groupLink,
      },
      kpis: stats,
      packages: stats.packages,
      participants: uniParticipants,
      rows: uniRows,
    };
  }));

  /** CSV export strictly for ONE university. */
  app.get('/api/universities/:id/export.csv', (req, res) => {
    const uni = getUniversity(req.params.id);
    if (!uni) return res.status(404).send('Nicht gefunden');
    const header = [
      'Teilnehmer-ID', 'Kunden-ID', 'Name', 'Telefon', 'Paket',
      `Paketpreis (${CURRENCY})`, `Probetermin-Anrechnung (${CURRENCY})`,
      `Direkt bezahlt (${CURRENCY})`, `Bezahlt gesamt (${CURRENCY})`,
      `Offen (${CURRENCY})`, 'Zahlungsstatus', 'Überweisungen',
    ];
    const fmtNum = (n) => (n == null ? '' : String(n).replace('.', ','));
    const lines = participants
      .forUniversity(uni.id)
      .map(participantRow)
      .map((pt) =>
        [
          pt.id, pt.customerId, pt.name, pt.phone, pt.packageName,
          fmtNum(pt.packagePrice), fmtNum(pt.trialCredited),
          fmtNum(pt.directPaid), fmtNum(pt.totalPaid),
          fmtNum(pt.remainingAmount), pt.statusLabel, pt.transferCount,
        ].map(csvEscape).join(';')
      );
    const file = `${uni.name.replace(/[^A-Za-z0-9]+/g, '_')}_${berlinDate(new Date())}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.send('﻿' + [header.join(';'), ...lines].join('\r\n'));
  });

  app.get('/api/categories/:id', wrap((req) => {
    const c = getCoaching(req.params.id);
    if (!c) throw new Error(`${CATEGORY_LABEL} nicht gefunden`);
    const list = payments.forUniversity(c.universityId);
    return {
      ok: true,
      categoryLabel: CATEGORY_LABEL,
      category: {
        id: c.id,
        name: c.name,
        universityId: c.universityId,
        universityName: c.universityName,
        price: c.price,
        keywords: c.keywords,
        ...linkState(c),
      },
      kpis: categoryStats(list, c.id),
      rows: list.filter((p) => p.coachingId === c.id && p.status !== STATUS.SUPERSEDED).map(row),
    };
  }));

  app.get('/api/categories/:id/export.csv', (req, res) => {
    const c = getCoaching(req.params.id);
    if (!c) return res.status(404).send('Nicht gefunden');
    const header = ['Zahlungs-ID', 'Universität', 'Kunden-ID', 'Name', 'Telefon', `Betrag (${CURRENCY})`, `Erwartet (${CURRENCY})`, 'Zahlungsdatum', 'Eingang', 'Status', 'Gründe', 'Link gesendet'];
    const lines = payments
      .forUniversity(c.universityId)
      .filter((p) => p.coachingId === c.id && p.status !== STATUS.SUPERSEDED)
      .map(row)
      .map((r) =>
        [
          r.id, r.universityName, r.customerId, r.name, r.phone,
          r.amount == null ? '' : String(r.amount).replace('.', ','), String(r.expectedAmount ?? '').replace('.', ','),
          r.paymentDate ? r.paymentDate.split('-').reverse().join('.') : '', r.receivedAt ? new Date(r.receivedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }) : '',
          r.statusLabel, r.reasons.join(' | '), r.linkSent ? 'ja' : 'nein',
        ].map(csvEscape).join(';')
      );
    const file = `${c.name.replace(/[^A-Za-z0-9]+/g, '_')}_${berlinDate(new Date())}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.send('﻿' + [header.join(';'), ...lines].join('\r\n'));
  });

  app.get('/api/reviews', wrap((req) => {
    const uniFilter = req.query.universityId || '';
    const rows = payments
      .all()
      .filter((p) => p.status === STATUS.NEEDS_REVIEW && (!uniFilter || universityOfPayment(p) === uniFilter))
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
      .map(row);
    return {
      ok: true,
      universities: universities.map((u) => ({ id: u.id, name: u.name, shortName: u.shortName })),
      rows,
    };
  }));

  app.get('/api/payments/:id', wrap((req) => {
    const p = payments.get(req.params.id);
    if (!p) throw new Error('Zahlung nicht gefunden');
    const c = customers.get(p.jid);
    const uniId = universityOfPayment(p);
    const bal = participants.getPackageBalance(uniId, p.jid, p.coachingId);
    const pt = participants.forUniversity(uniId).find((x) => x.jid === p.jid) || null;
    return {
      ok: true,
      payment: {
        ...row(p),
        extracted: p.extracted,
        checks: p.checks || [],
        decidedAt: p.decidedAt,
        decidedBy: p.decidedBy,
        duplicateOf: p.duplicateOf,
        hasScreenshot: Boolean(p.screenshotFileId),
        mimeType: p.mimeType,
        supersededBy: p.supersededBy || null,
      },
      balance: bal,
      participant: pt ? participantRow(pt) : null,
      customer: c ? { id: c.id, name: customers.displayName(c), pushName: c.pushName, phone: c.phone, stage: c.stage, createdAt: c.createdAt } : null,
      otherPayments: payments.forCustomer(p.jid, uniId).filter((x) => x.id !== p.id).map(row),
      chat: customers.chatHistory(p.jid).slice(-200).map(chatView),
    };
  }));

  app.get('/api/payments/:id/screenshot', async (req, res) => {
    const p = payments.get(req.params.id);
    if (!p?.screenshotFileId) return res.status(404).send('Kein Screenshot gespeichert');
    try {
      const f = await getScreenshot(p.screenshotFileId);
      res.setHeader('Content-Type', f.mimeType || p.mimeType || 'image/jpeg');
      res.setHeader('Cache-Control', 'private, no-cache');
      res.setHeader('ETag', `"${p.screenshotFileId}"`);
      res.send(f.buffer);
    } catch (err) {
      res.status(502).send(`Screenshot konnte nicht geladen werden: ${err.message}`);
    }
  });

  app.post('/api/payments/:id/approve', wrap((req) =>
    conversation.approvePayment(req.params.id, {
      markFullPaid: Boolean(req.body?.markFullPaid),
      confirmedAmount: typeof req.body?.confirmedAmount === 'number' ? req.body.confirmedAmount : undefined,
    })
  ));
  app.post('/api/payments/:id/reject', wrap((req) => conversation.rejectPayment(req.params.id)));
  app.post('/api/payments/:id/resend-link', wrap((req) => conversation.resendLink(req.params.id)));

  /** Central pricing API: view and dynamically update prices per university/course. */
  app.get('/api/pricing', wrap(() => {
    const overrides = settings.get('pricingOverrides') || {};
    return {
      ok: true,
      editable: MODE === 'live',
      universities: universities.map((u) => ({
        id: u.id,
        name: u.name,
        shortName: u.shortName,
        triggers: u.triggers,
        packages: u.packages.map((c) => ({
          id: c.id,
          name: c.name,
          templateKey: c.templateKey,
          isTrial: c.isTrial,
          creditsTrial: c.creditsTrial,
          basePrice: c._basePrice,
          overridePrice: overrides[c.id] ?? null,
          effectivePrice: c.price,
          hasLink: Boolean(c.groupLink),
        })),
      })),
    };
  }));

  app.post('/api/pricing', wrap((req) => {
    if (MODE !== 'live') {
      throw new Error('Im Test-/Trial-Modus werden Testpreise aus config/payment.json verwendet.');
    }
    const incoming = req.body?.prices;
    if (!incoming || typeof incoming !== 'object') throw new Error('Ungültige Preisdaten');
    const next = { ...(settings.get('pricingOverrides') || {}) };
    for (const [id, val] of Object.entries(incoming)) {
      const c = getCoaching(id);
      if (!c) throw new Error(`Unbekanntes Paket: ${id}`);
      if (val == null || val === '' || Number(val) === c._basePrice) {
        delete next[id];
      } else {
        const num = Number(val);
        if (!Number.isFinite(num) || num <= 0) throw new Error(`Ungültiger Preis für ${c.name}`);
        next[id] = round(num);
      }
    }
    settings.set('pricingOverrides', next);
    return { ok: true, pricingOverrides: settings.get('pricingOverrides') };
  }));

  // ---- Chats ----
  const STAGE_INFO = {
    new: 'neu', ask_coaching: 'wählt Coaching', confirm_coaching: 'bestätigt Coaching', ask_package: 'wählt Paket', awaiting_screenshot: 'wartet auf Beleg', in_review: 'in Prüfung', verified: 'freigeschaltet',
  };
  const chatView = (m) => ({
    id: m.id, at: m.at, direction: m.direction, text: m.text,
    hasFile: Boolean(m.fileId), mimeType: m.mimeType || null, paymentId: m.paymentId || null,
  });

  app.get('/api/chats', wrap((req) => {
    const uniFilter = req.query.universityId || '';
    const byJid = new Map();
    for (const m of db.all('chat')) {
      const c = customers.get(m.jid) || customers.all().find((x) => x.lid === m.jid || x.replyJid === m.jid);
      const key = c?.jid || m.jid;
      const cur = byJid.get(key) || { jid: key, customer: c, last: null, count: 0, incoming: 0 };
      cur.count++;
      if (m.direction === 'in') cur.incoming++;
      if (!cur.last || m.at > cur.last.at) cur.last = m;
      byJid.set(key, cur);
    }
    const allRows = Array.from(byJid.values()).map(({ jid, customer: c, last, count, incoming }) => {
      const custPayments = payments.forCustomer(jid);
      const latest = custPayments[0];
      const uniIdSet = new Set(Array.isArray(c?.universityIds) ? c.universityIds : []);
      if (c?.universityId) uniIdSet.add(c.universityId);
      if (c?.coachingId && getCoaching(c.coachingId)?.universityId) uniIdSet.add(getCoaching(c.coachingId).universityId);
      for (const p of custPayments) {
        const pUni = universityOfPayment(p);
        if (pUni && pUni !== 'DEFAULT') uniIdSet.add(pUni);
      }
      const universityIds = Array.from(uniIdSet);
      const uniId = c?.universityId || (latest ? universityOfPayment(latest) : '') || getCoaching(c?.coachingId)?.universityId || universityIds[0] || '';
      const uni = uniId ? getUniversity(uniId) : null;
      return {
        jid,
        customerId: c?.id || '',
        universityId: uniId,
        universityIds,
        universityName: uni?.name || '',
        name: customers.displayName(c) || jid,
        phone: c?.phone || '',
        stage: c?.stage || '',
        stageLabel: STAGE_INFO[c?.stage] || '',
        coachingName: getCoaching(c?.coachingId)?.name || '',
        lastText: last?.text || '',
        lastDirection: last?.direction,
        lastAt: last?.at,
        count,
        incoming,
        paymentStatus: latest?.status || null,
        paymentId: latest?.id || null,
      };
    });
    allRows.sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
    const uniCounts = {};
    for (const u of universities) uniCounts[u.id] = 0;
    let uncategorizedCount = 0;
    for (const r of allRows) {
      if (!r.universityIds.length) uncategorizedCount++;
      for (const id of r.universityIds) {
        if (id in uniCounts) uniCounts[id]++;
      }
    }
    const rows = !uniFilter
      ? allRows
      : uniFilter === '__NONE__'
        ? allRows.filter((r) => r.universityIds.length === 0)
        : allRows.filter((r) => r.universityIds.includes(uniFilter));
    return {
      ok: true,
      universities: universities.map((u) => ({
        id: u.id,
        name: u.name,
        shortName: u.shortName,
        triggers: u.triggers,
        chatCount: uniCounts[u.id] || 0,
      })),
      totalChats: allRows.length,
      uncategorizedCount,
      rows,
    };
  }));

  app.get('/api/chats/:jid', wrap((req) => {
    const jid = req.params.jid;
    const c = customers.get(jid);
    const ps = payments.forCustomer(jid);
    return {
      ok: true,
      customer: c
        ? { jid: c.jid, id: c.id, name: customers.displayName(c), pushName: c.pushName, phone: c.phone, stage: c.stage, stageLabel: STAGE_INFO[c.stage] || c.stage, universityId: c.universityId || '', coachingName: getCoaching(c.coachingId)?.name || '', createdAt: c.createdAt }
        : { jid, name: jid },
      payments: ps.map(row),
      messages: customers.chatHistory(jid).map(chatView),
    };
  }));

  app.get('/api/chat-media/:id', async (req, res) => {
    const m = db.get('chat', req.params.id);
    if (!m?.fileId) return res.status(404).send('Keine Datei');
    try {
      const f = await getScreenshot(m.fileId);
      res.setHeader('Content-Type', f.mimeType || m.mimeType || 'image/jpeg');
      res.setHeader('Cache-Control', 'private, no-cache');
      res.setHeader('ETag', `"${m.fileId}"`);
      res.send(f.buffer);
    } catch (err) {
      res.status(502).send(`Datei konnte nicht geladen werden: ${err.message}`);
    }
  });

  app.post('/api/chats/:jid/delete', wrap(async (req) => {
    const removed = customers.deleteCustomer(req.params.jid);
    await db.flush();
    return { ok: true, removed };
  }));

  app.post('/api/alerts/test', wrap(() => require('./alerts').sendTest()));
}

module.exports = { mount, STATUS_INFO, PARTICIPANT_STATUS_INFO, universityStats, categoryStats };
