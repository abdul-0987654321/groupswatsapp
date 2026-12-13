'use strict';
/**
 * Tests dashboard catalog management (/api/catalog*):
 * - Non-technical client creates universities, codewords (e.g. 291), group links, courses, and prices via UI/API.
 * - WhatsApp bot immediately detects the new codeword and keeps unrelated messages silent.
 * - Duplicate codewords and invalid group links are rejected.
 * - Changes persist via settings.catalogData and survive reloadCatalog() after DB init.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const express = require('express');
const { createHarness } = require('../helpers/harness');

function startDashboardServer(dashboard) {
  const app = express();
  app.use(express.json());
  dashboard.mount(app);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((res) => server.close(res)),
      });
    });
  });
}

async function reqJson(baseUrl, path, method = 'GET', body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('create university with codeword 291 and new course directly from dashboard', async () => {
  const h = await createHarness();
  const dashboard = require('../../src/dashboard');
  const config = require('../../src/config');
  const db = require('../../src/storage/db');
  const settings = require('../../src/settings');
  const srv = await startDashboardServer(dashboard);

  try {
    // 1. Initial catalog from config/catalog.json
    const initRes = await reqJson(srv.baseUrl, '/api/catalog');
    assert.strictEqual(initRes.status, 200);
    assert.strictEqual(initRes.data.isCustomized, false);
    assert.strictEqual(initRes.data.universities.length, 1);
    assert.deepStrictEqual(initRes.data.universities[0].triggers, ['812']);

    // 2. Reject invalid group link and duplicate trigger
    const badLink = await reqJson(srv.baseUrl, '/api/catalog/university', 'POST', {
      name: 'Uni Berlin',
      triggers: '291',
      groupLink: 'not-a-valid-url',
      packages: ['PROBE', 'KOMPLETT'],
      prices: { PROBE: 5, KOMPLETT: 100 },
    });
    assert.strictEqual(badLink.status, 400);

    const dupTrig = await reqJson(srv.baseUrl, '/api/catalog/university', 'POST', {
      name: 'Uni Doppel',
      triggers: '812',
      packages: ['PROBE', 'KOMPLETT'],
      prices: { PROBE: 5, KOMPLETT: 100 },
    });
    assert.strictEqual(dupTrig.status, 400);
    assert.match(dupTrig.data.error, /812/);

    // 3. Create new university with codeword 291
    const created = await reqJson(srv.baseUrl, '/api/catalog/university', 'POST', {
      name: 'Biochemie Uni München',
      shortName: 'Biochemie',
      triggers: '291',
      groupLink: 'https://chat.whatsapp.com/Biochemie291Test',
      packages: ['PROBE', 'KOMPLETT'],
      prices: { PROBE: 10, KOMPLETT: 120 },
    });
    assert.strictEqual(created.status, 200);
    assert.strictEqual(created.data.ok, true);
    assert.strictEqual(created.data.catalog.isCustomized, true);
    assert.strictEqual(created.data.catalog.universities.length, 2);

    const newUniId = created.data.universityId;
    assert.strictEqual(config.universities.length, 2);
    assert.ok(config.getUniversity(newUniId));

    // 4. WhatsApp bot immediately handles codeword 291 and keeps off-topic messages silent (greetings ask for codeword only)
    const offTopic = await h.say(h.textMsg(h.phoneJid(701), 'Hallo, kurze Frage zu etwas anderem'));
    assert.deepStrictEqual(offTopic, [], 'off-topic message without codeword must stay unanswered');
    const greetReply = await h.say(h.textMsg(h.phoneJid(706), 'Hi'));
    assert.deepStrictEqual(greetReply, ['Hallo! Bitte gib dein Codewort ein.']);

    const jid291 = h.phoneJid(702);
    const menuReply = await h.say(h.textMsg(jid291, '291'));
    assert.strictEqual(menuReply.length, 1);
    assert.match(menuReply[0], /1\. Probestunde.*10 €/);
    assert.match(menuReply[0], /2\. Komplettpaket.*120 €/);
    assert.ok(!menuReply[0].includes('3.'), 'only the 2 selected packages appear');

    // "Code 291" also works
    const jidCode291 = h.phoneJid(703);
    const codeReply = await h.say(h.textMsg(jidCode291, 'Code 291'));
    assert.strictEqual(codeReply.length, 1);
    assert.match(codeReply[0], /120 €/);

    // 5. Add a brand-new course template from dashboard & attach only to the new university
    const pkgRes = await reqJson(srv.baseUrl, '/api/catalog/package', 'POST', {
      name: 'Intensiv-Crashkurs',
      nameEn: 'Intensive crash course',
      defaultPrice: 75,
      type: 'normal',
      note: 'inkl. Altklausuren',
      applyToUniversities: [newUniId],
    });
    assert.strictEqual(pkgRes.status, 200);
    assert.strictEqual(pkgRes.data.ok, true);

    const updatedReply = await h.say(h.textMsg(h.phoneJid(704), '291'));
    assert.strictEqual(updatedReply.length, 1);
    assert.match(updatedReply[0], /3\. Intensiv-Crashkurs.*75 €/);
    assert.match(updatedReply[0], /inkl\. Altklausuren/);

    // Original university CHEMIE (812) stays untouched with 4 packages and original CHEM_* IDs
    assert.strictEqual(config.getUniversity('CHEMIE').packages.length, 4);
    assert.ok(config.getCoaching('CHEM_PROBE'));
    const chemReply = await h.say(h.textMsg(h.phoneJid(705), '812'));
    assert.ok(!chemReply[0].includes('Intensiv-Crashkurs'));

    // 6. Overview & Uni API reflect the dynamically added university
    const ov = await reqJson(srv.baseUrl, '/api/overview');
    assert.strictEqual(ov.status, 200);
    assert.strictEqual(ov.data.universities.length, 2);
    assert.ok(ov.data.universities.some((u) => u.id === newUniId && u.triggers.includes('291')));

    // 7. Persistence across restart: re-load DB from saved sheet state and reloadCatalog()
    const savedRaw = settings.get('catalogData');
    assert.ok(savedRaw && Array.isArray(savedRaw.universities));
    // Simulate boot sequence reload
    config.reloadCatalog();
    assert.strictEqual(config.universities.length, 2);
    assert.ok(config.getUniversity(newUniId).packages.some((p) => p.price === 75));

    // 8. Delete the newly added university, then reset catalog
    const delRes = await reqJson(srv.baseUrl, '/api/catalog/university/delete', 'POST', { id: newUniId });
    assert.strictEqual(delRes.status, 200);
    assert.strictEqual(config.universities.length, 1);

    const resetRes = await reqJson(srv.baseUrl, '/api/catalog/reset', 'POST', {});
    assert.strictEqual(resetRes.status, 200);
    assert.strictEqual(resetRes.data.catalog.isCustomized, false);
    assert.strictEqual(config.universities.length, 1);
    await db.flush();
  } finally {
    settings.set('catalogData', null);
    config.reloadCatalog();
    await srv.close();
  }
});
