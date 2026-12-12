/**
 * Coaching-Bot – Speicher-API (Google Apps Script)
 *
 * Diese Datei kommt in ein Apps-Script-Projekt, das an DEINE Google-Tabelle gebunden ist
 * (Tabelle öffnen → Erweiterungen → Apps Script). Einrichtung siehe README.md.
 *
 * Der Bot speichert hier alles, was einen Neustart auf Render überleben muss:
 *   - session   : WhatsApp-Anmeldung (Baileys), damit kein neuer QR-Code nötig ist
 *   - customers : Kunden
 *   - payments  : Zahlungen / Belege
 *   - chat      : Chatverlauf
 * Screenshots landen als Dateien in einem Google-Drive-Ordner (nicht öffentlich geteilt).
 *
 * Jede Anfrage muss das Geheimnis aus der Skripteigenschaft SECRET mitschicken.
 */

var FOLDER_NAME = 'Coaching-Bot Belege';

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var secret = String(PropertiesService.getScriptProperties().getProperty('SECRET') || '').trim();
    if (!secret) {
      out = { ok: false, error: 'unauthorized: script property SECRET is not set (Project Settings > Script properties)' };
    } else if (String(req.secret || '').trim() !== secret) {
      out = { ok: false, error: 'unauthorized: SHEET_SECRET does not match the SECRET script property' };
    } else {
      out = handle_(req);
    }
  } catch (err) {
    out = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, service: 'coaching-bot-storage' }))
    .setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  switch (req.action) {
    case 'ping':
      return { ok: true };
    case 'load':
      return { ok: true, data: load_(req.tables || []) };
    case 'write':
      return withLock_(function () {
        (req.ops || []).forEach(function (op) {
          if (op.upsert && op.upsert.length) upsert_(op.table, op.key, op.upsert);
          if (op.remove && op.remove.length) remove_(op.table, op.key, op.remove);
        });
        return { ok: true };
      });
    case 'putFile':
      return { ok: true, id: putFile_(req.name, req.mimeType, req.base64) };
    case 'getFile':
      return getFile_(req.id);
    default:
      return { ok: false, error: 'unknown action ' + req.action };
  }
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function sheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function headers_(sh) {
  var lastCol = sh.getLastColumn();
  if (lastCol === 0) return [];
  return sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
}

/** Ensures every column used by rows exists in the header row; returns the header list. */
function ensureHeaders_(sh, rows, key) {
  var headers = headers_(sh);
  var wanted = [key];
  rows.forEach(function (r) {
    Object.keys(r).forEach(function (k) {
      if (wanted.indexOf(k) === -1) wanted.push(k);
    });
  });
  var missing = wanted.filter(function (k) { return headers.indexOf(k) === -1; });
  if (missing.length) {
    sh.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    sh.setFrozenRows(1);
    headers = headers.concat(missing);
  }
  return headers;
}

function load_(tables) {
  var result = {};
  tables.forEach(function (name) {
    var sh = sheet_(name);
    var lastRow = sh.getLastRow();
    var lastCol = sh.getLastColumn();
    if (lastRow < 2 || lastCol === 0) { result[name] = []; return; }
    var values = sh.getRange(1, 1, lastRow, lastCol).getDisplayValues();
    var headers = values[0];
    var rows = [];
    for (var i = 1; i < values.length; i++) {
      var row = {};
      var empty = true;
      for (var c = 0; c < headers.length; c++) {
        if (!headers[c]) continue;
        row[headers[c]] = values[i][c];
        if (values[i][c] !== '') empty = false;
      }
      if (!empty) rows.push(row);
    }
    result[name] = rows;
  });
  return result;
}

function upsert_(table, key, rows) {
  var sh = sheet_(table);
  var headers = ensureHeaders_(sh, rows, key);
  var keyCol = headers.indexOf(key);
  var lastRow = sh.getLastRow();
  var index = {};
  if (lastRow >= 2) {
    var keys = sh.getRange(2, keyCol + 1, lastRow - 1, 1).getDisplayValues();
    for (var i = 0; i < keys.length; i++) index[keys[i][0]] = i + 2;
  }
  var toAppend = [];
  rows.forEach(function (r) {
    var line = headers.map(function (h) { return r[h] === undefined || r[h] === null ? '' : String(r[h]); });
    var rowNum = index[String(r[key])];
    if (rowNum) {
      var range = sh.getRange(rowNum, 1, 1, headers.length);
      range.setNumberFormat('@');
      range.setValues([line]);
    } else {
      toAppend.push(line);
    }
  });
  if (toAppend.length) {
    var start = sh.getLastRow() + 1;
    var range = sh.getRange(start, 1, toAppend.length, headers.length);
    range.setNumberFormat('@'); // plain text: no auto-conversion of phone numbers, dates, IBANs
    range.setValues(toAppend);
  }
}

function remove_(table, key, keys) {
  var sh = sheet_(table);
  var headers = headers_(sh);
  var keyCol = headers.indexOf(key);
  var lastRow = sh.getLastRow();
  if (keyCol === -1 || lastRow < 2) return;
  var wanted = {};
  keys.forEach(function (k) { wanted[String(k)] = true; });
  var values = sh.getRange(2, keyCol + 1, lastRow - 1, 1).getDisplayValues();
  // Google refuses to delete ALL non-frozen rows of a tab ("Sorry, it is not possible to delete
  // all non-frozen rows"). That happens when e.g. the whole WhatsApp session is wiped and the tab
  // has no spare empty rows below the data. Keep a few empty rows at the bottom so it never happens.
  if (sh.getMaxRows() - lastRow < 5) sh.insertRowsAfter(sh.getMaxRows(), 5);
  // Delete from the bottom up, whole blocks at once (much faster than row by row).
  var i = values.length - 1;
  while (i >= 0) {
    if (!wanted[values[i][0]]) { i--; continue; }
    var end = i;
    while (i - 1 >= 0 && wanted[values[i - 1][0]]) i--;
    sh.deleteRows(i + 2, end - i + 1);
    i--;
  }
}

function folder_() {
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function putFile_(name, mimeType, base64) {
  var blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType || 'image/jpeg', name || 'beleg.jpg');
  return folder_().createFile(blob).getId();
}

function getFile_(id) {
  var file = DriveApp.getFileById(id);
  var blob = file.getBlob();
  return { ok: true, mimeType: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
}

/**
 * Optional UptimeRobot replacement: set APP_URL (e.g. https://your-bot.onrender.com)
 * in Script Properties and add a 5-minute time-driven trigger for pingRender.
 */
function pingRender() {
  var url = String(PropertiesService.getScriptProperties().getProperty('APP_URL') || '').trim().replace(/\/+$/, '');
  if (!url) return;
  UrlFetchApp.fetch(url + '/health', { muteHttpExceptions: true });
}
