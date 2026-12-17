// Dashboard language switch (Deutsch / English).
// The pages are written in German; in English mode every German text on the page
// (static, rendered later, alerts/confirms, server messages) is translated in place.
(function () {
  const KEY = 'dashboard-lang';
  let lang = 'de';
  try { lang = localStorage.getItem(KEY) || 'de'; } catch (_) {}

  // Exact phrases (German → English)
  const EXACT = {
    'Coaching-Dashboard': 'Coaching Dashboard',
    'Übersicht': 'Overview', '← Übersicht': '← Overview',
    'Offene Prüfungen': 'Open reviews', 'WhatsApp-Status': 'WhatsApp status', 'Beleg testen': 'Test receipt',
    'Abmelden': 'Log out', 'Anmelden': 'Log in', 'Passwort': 'Password', 'Falsches Passwort.': 'Wrong password.',
    'Bitte melde dich mit dem Dashboard-Passwort an.': 'Please log in with the dashboard password.',
    'Lade…': 'Loading…', 'Schließen': 'Close',
    // overview
    'Bestätigte Mitglieder gesamt': 'Confirmed members (total)', 'Umsatz diesen Monat': 'Revenue this month',
    'Umsatz gesamt': 'Total revenue', 'Umsatz': 'Revenue', 'Mitglieder': 'Members', 'Coachings': 'Coachings',
    'Mitglieder & Umsatz pro': 'Members & revenue per', '⚠ Kein Gruppenlink eingetragen': '⚠ No group link set', 'Ohne Gruppenlink – Zugang per PN': 'No group link – access by DM', 'Dieses Paket wird bewusst ohne Gruppenlink verkauft – der Zugang wird per PN geschickt.': 'This package is deliberately sold without a group link – access is sent by direct message.',
    // category page
    'Zahlungen': 'Payments', 'CSV exportieren': 'Export CSV', 'Status:': 'Status:', '· Zeile anklicken für Details': '· click a row for details',
    'Für dieses Coaching ist noch kein Gruppenlink in config/catalog.json eingetragen.': 'No group link has been set for this coaching in config/catalog.json yet.',
    'Suche nach Name, ID oder Telefon…': 'Search by name, ID or phone…',
    'ID': 'ID', 'Name': 'Name', 'Telefon': 'Phone', 'Coaching': 'Coaching', 'Betrag': 'Amount', 'Zahlungsdatum': 'Payment date', 'Status': 'Status',
    'Keine Einträge.': 'No entries.', 'Nicht gefunden': 'Not found',
    'bestätigt': 'confirmed', 'Teilzahlung': 'partial payment', 'in Prüfung': 'in review', 'abgelehnt': 'rejected', 'ersetzt': 'replaced',
    'Bezahlt': 'Paid', 'Offen / Teilzahlung': 'Open / Partial', 'Offen': 'Open', 'Offen (0 €)': 'Open (0 €)',
    'Gesamtübersicht': 'Overall Summary', 'Alle': 'All', 'Universität': 'University', 'Universität:': 'University:',
    'Alle Universitäten': 'All universities', 'Universität öffnen →': 'Open university →', 'Universität suchen…': 'Search university…',
    'Teilnehmer gesamt': 'Total participants', 'Umsatz bezahlt (gesamt)': 'Paid revenue (total)', 'Umsatz bezahlt': 'Paid revenue',
    'Teilnehmer': 'Participants', 'Pakete & Kurse': 'Packages & courses', 'Preise aus der zentralen Konfiguration': 'Prices from central config',
    'Teilnehmer-Saldo': 'Participant balance', 'Paket': 'Package', 'Paketpreis': 'Package price',
    'Probetermin-Anrechnung': 'Trial credit', 'Probetermin-Anr.': 'Trial credit', 'Direkt bezahlt': 'Direct paid',
    'Bezahlt gesamt': 'Total paid', 'Noch offen': 'Remaining', 'Zahlungsstatus': 'Payment status',
    'Vollständig freischalten': 'Mark fully paid', 'Vollständig freischalten?': 'Mark fully paid?', 'Ja, freischalten': 'Yes, unlock',
    '💶 Zahlungsdaten & zentrale Preise': '💶 Payment details & central prices', 'Preise speichern': 'Save prices',
    'Auf Standardpreise zurücksetzen': 'Reset to default prices', 'Standardpreis': 'Default price',
    'Paket / Kurs': 'Package / course', 'Typ': 'Type', 'eingetragen': 'configured',
    'wählt Paket': 'choosing package',
    'Freigeschaltet': 'Unlocked', 'Paket-Zahlungen →': 'Package payments →',
    '⬇ Teilnehmer & Salden (CSV)': '⬇ Participants & balances (CSV)',
    'Teilnehmer suchen (Name, Telefon, Paket)…': 'Search participants (name, phone, package)…',
    'Klicke auf eine Universität für strikt getrennte Teilnehmer & Zahlungen': 'Click a university for strictly isolated participants & payments',
    'Teilnehmer & Umsatz pro Universität': 'Participants & revenue per university',
    'Aggregierte Auswertung über alle Universitäten – jede Universität bleibt intern strikt getrennt.': 'Aggregated summary across all universities – each university remains strictly isolated internally.',
    'Direkt': 'Direct', 'Teilnehmer (bez.)': 'Participants (paid)', 'Diesen Monat': 'This month',
    'Offen / Teilz.': 'Open / Partial',
    'Alle Chats': 'All chats', 'Ohne Codewort': 'No codeword',
    'Alle WhatsApp-Gespräche mit Kunden – inklusive geschickter Bilder. Oben nach Universität/Codewort filtern und links einen Kunden auswählen.': 'All WhatsApp conversations with customers – including images they sent. Filter by university/codeword above and select a customer on the left.',
    // dynamic catalog UI
    '🎓 Universitäten, Codewörter & Kurse': '🎓 Universities, codewords & courses',
    '+ Neue Universität hinzufügen': '+ Add university',
    '+ Neuen Kurs / Pakettyp hinzufügen': '+ Add course / package type',
    'Lege hier neue Universitäten, Codewörter (z. B. 291), Gruppenlinks, Kurse und Preise direkt im Dashboard an. Änderungen werden dauerhaft gespeichert und gelten sofort für den WhatsApp-Bot.': 'Create new universities, codewords (e.g. 291), group links, courses and prices directly in the dashboard. Changes are saved permanently and apply to the WhatsApp bot immediately.',
    'Neue Universität anlegen': 'Add new university',
    'Name der Universität / des Fachs': 'University / subject name',
    'Kurzname (für Tab & Pakete)': 'Short name (for tab & packages)',
    'Codewort(e) (mit Komma trennen)': 'Codeword(s) (comma-separated)',
    'WhatsApp-Gruppenlink (für freigeschaltete Pakete)': 'WhatsApp group link (for unlocked packages)',
    'Aktive Pakete & Preise für diese Universität': 'Active packages & prices for this university',
    'Universität speichern': 'Save university', 'Abbrechen': 'Cancel',
    'Neuen Kurs / Pakettyp anlegen': 'Add new course / package type',
    'Kurs- / Paketname (Deutsch)': 'Course / package name (German)',
    'Name auf Englisch (optional)': 'English name (optional)',
    'Standardpreis (€)': 'Default price (€)', 'Pakettyp': 'Package type',
    'Standard-Paket (mit Gruppenlink)': 'Standard package (with group link)',
    'Komplettpaket (rechnet Probestunde an)': 'Full package (credits trial session)',
    'Probestunde (Zoom-Link per PN, wird angerechnet)': 'Trial session (Zoom link via DM, credited later)',
    'Kurze Zusatzinfo im WhatsApp-Menü (optional)': 'Short note in WhatsApp menu (optional)',
    'Zu bestehenden Universitäten hinzufügen': 'Add to existing universities',
    'Kurs speichern': 'Save course',
    'Universität / Fach': 'University / subject', 'Codewort': 'Codeword',
    'Aktive Pakete & Preise': 'Active packages & prices', 'Gruppenlink': 'Group link',
    'Bearbeiten': 'Edit', 'Löschen': 'Delete',
    'Auf Standard-Konfiguration zurücksetzen': 'Reset to default configuration',
    'Dashboard-Anpassungen aktiv': 'Dashboard customizations active',
    'Universität gespeichert – Codewort ist ab sofort auf WhatsApp aktiv!': 'University saved – codeword is now active on WhatsApp!',
    'Neuer Kurs gespeichert – sofort im WhatsApp-Menü & Dashboard sichtbar!': 'New course saved – visible in WhatsApp menu & dashboard immediately!',
    'Universität entfernt.': 'University removed.',
    'Standard-Konfiguration wiederhergestellt.': 'Default configuration restored.',
    // invoices UI
    'Rechnungen': 'Invoices',
    'PDF-Rechnungen': 'PDF invoices',
    'automatisch erstellt': 'auto-generated',
    'Automatisch erstellte PDF-Rechnungen & Zahlungsbestätigungen – strikt nach Universität getrennt.': 'Automatically generated PDF invoices & payment receipts – strictly isolated per university.',
    '⚙ Absender & Logo anpassen': '⚙ Sender details & logo',
    'Suche nach Rechnungsnr., Name, Telefon, Paket…': 'Search by invoice no., name, phone, package…',
    'Gesendet': 'Sent', 'Ausstehend / Fehler': 'Pending / Failed',
    'Rechnungsnr.': 'Invoice no.', 'Datum': 'Date', 'WhatsApp-Versand': 'WhatsApp delivery', 'Aktionen': 'Actions',
    'gesendet': 'sent', 'fehlgeschlagen': 'failed', 'ausstehend': 'pending',
    'Erneut senden': 'Resend', 'Per WhatsApp senden': 'Send via WhatsApp',
    'Noch keine Rechnungen erstellt.': 'No invoices generated yet.',
    'Noch keine Rechnungen für diese Universität erstellt.': 'No invoices generated for this university yet.',
    'Alle Rechnungen verwalten →': 'Manage all invoices →',
    'Rechnung': 'Invoice',
    'Rechnung per WhatsApp senden': 'Send invoice via WhatsApp',
    'PDF-Rechnung erstellen & senden': 'Generate & send PDF invoice',
    '🧾 Rechnungen & Absenderdaten (PDF)': '🧾 Invoices & sender details (PDF)',
    'Firmenname / Absender': 'Company / sender name',
    'E-Mail / Kontakt (optional)': 'Email / contact (optional)',
    'Rechnungsnummer-Präfix': 'Invoice number prefix',
    'Adresse / Anschrift (optional, mehrzeilig)': 'Address (optional, multiline)',
    'Steuerhinweis / Fußzeile 1': 'Tax note / footer line 1',
    'Dankestext / Fußzeile 2': 'Thank-you note / footer line 2',
    'Logo (optional, PNG oder JPG)': 'Logo (optional, PNG or JPG)',
    'Logo entfernen': 'Remove logo',
    'Rechnungseinstellungen speichern': 'Save invoice settings',
    'Rechnungseinstellungen gespeichert.': 'Invoice settings saved.',
    'Alle Rechnungen ansehen →': 'View all invoices →',
    'Invoicing starten': 'Start Invoicing',
    'Invoicing stoppen': 'Stop Invoicing',
    'Invoicing starten?': 'Start Invoicing?',
    'Invoicing stoppen?': 'Stop Invoicing?',
    'Invoicing gestartet.': 'Invoicing started.',
    'Invoicing gestoppt – restliches System läuft weiter.': 'Invoicing stopped – rest of system continues normally.',
    'Automatische PDF-Rechnungen werden bei bezahlten Teilnehmern wieder erstellt und per WhatsApp verschickt.': 'Automatic PDF invoices will resume for paid participants and be sent via WhatsApp.',
    'Automatische PDF-Rechnungen werden gestoppt. Zahlungsprüfung, Gruppenlinks und WhatsApp-Bot laufen normal weiter.': 'Automatic PDF invoices will be stopped. Payment checks, group links, and WhatsApp bot continue normally.',
    'Automatisches Invoicing aktiv': 'Automatic invoicing active',
    'Wenn deaktiviert (Stop Invoicing), laufen Zahlungsprüfung, Gruppenlinks und WhatsApp-Bot normal weiter – nur automatische PDF-Rechnungen pausieren.': 'When turned off (Stop Invoicing), payment checks, group links, and WhatsApp bot continue normally – only automatic PDF invoices pause.',
    'Invoicing gestoppt': 'Invoicing stopped',
    '– automatische PDF-Rechnungen sind aus; Zahlungsprüfung, Gruppenlinks und WhatsApp-Bot laufen ganz normal weiter.': '– automatic PDF invoices are paused; payment verification, group links, and WhatsApp bot keep running normally.',
    'Automatische PDF-Rechnungen aktiv – klicken zum Stoppen': 'Automatic PDF invoices active – click to stop',
    'Automatische PDF-Rechnungen gestoppt – klicken zum Starten': 'Automatic PDF invoices stopped – click to start',
    // review page
    'Alle Belege, die nicht automatisch bestätigt werden konnten – über alle Coachings. Älteste zuerst.':
      'All receipts that could not be confirmed automatically – across all coachings. Oldest first.',
    // detail
    'Gründe für die Prüfung:': 'Reasons for review:', 'Bestätigen': 'Confirm', 'Ablehnen': 'Reject', 'Link erneut senden': 'Send link again',
    'Erkannte Daten': 'Extracted data', 'Zahlungsbeleg': 'Payment receipt', 'Empfänger': 'Recipient', 'Empfänger-IBAN': 'Recipient IBAN',
    'Erwartet': 'Expected', 'Datum (Beleg)': 'Date (receipt)', 'Absender': 'Sender', 'Verwendungszweck': 'Reference', 'Bank / App': 'Bank / app',
    'WhatsApp-Name': 'WhatsApp name', 'Gruppenlink gesendet': 'Group link sent', 'ja': 'yes', 'nein': 'no',
    'Prüfungen': 'Checks', 'Keine automatischen Prüfungen.': 'No automatic checks.', 'Weitere Belege dieses Kunden': 'Other receipts from this customer',
    'Chatverlauf': 'Chat history', 'Kein Verlauf.': 'No history.', 'Kein Screenshot gespeichert.': 'No screenshot stored.', 'PDF öffnen': 'Open PDF',
    'Unbekannt': 'Unknown', 'Wird ausgeführt… (Tippen-Anzeige 2–3 Sek.)': 'Working… (typing indicator 2–3 s)',
    'Zahlung bestätigen? Der Kunde bekommt automatisch den Gruppenlink.': 'Confirm payment? The customer automatically receives the group link.',
    'Zahlung ablehnen? Der Kunde wird gebeten, einen gültigen Beleg zu schicken.': 'Reject payment? The customer will be asked to send a valid receipt.',
    'Gruppenlink erneut an den Kunden senden?': 'Send the group link to the customer again?',
    'Uhrzeit passt zur Anfrage': 'Time fits the request', 'KI-Einschätzung': 'AI assessment', 'KI-Hinweis': 'AI note', 'nicht abgeschlossen': 'not completed', 'ausgeführt': 'completed',
    'Empfänger passt nicht': 'recipient does not match', 'Empfänger passt': 'recipient matches', 'verdächtig': 'suspicious',
    'KI-Prüfung Empfänger': 'AI recipient check', 'Überweisung ausgeführt': 'Transfer completed', 'Beleg unauffällig': 'Receipt looks genuine',
    'Überweisung nicht abgeschlossen (z. B. ausstehend oder fehlgeschlagen)': 'Transfer not completed (e.g. pending or failed)',
    // check labels
    'Zahlungsbeleg erkannt': 'Payment receipt recognised', 'Kein Duplikat': 'No duplicate', 'Datum innerhalb von 7 Tagen': 'Date within 7 days',
    // whatsapp page
    'Verbunden': 'Connected', 'Getrennt': 'Disconnected', 'Nicht verbunden – QR-Code scannen': 'Not connected – scan the QR code',
    'Verbindung wird aufgebaut…': 'Connecting…', 'Verbindung unterbrochen – neuer Versuch läuft…': 'Connection lost – retrying…',
    'Von einer anderen Instanz übernommen': 'Taken over by another instance',
    'Mit QR-Code': 'With QR code', 'WhatsApp auf dem Bot-Handy →': 'WhatsApp on the bot phone →',
    'Einstellungen → Verknüpfte Geräte → Gerät hinzufügen': 'Settings → Linked devices → Link a device', '→ Code scannen:': '→ scan the code:',
    'QR-Code wird geladen…': 'Loading QR code…', 'Der Code erneuert sich automatisch.': 'The code refreshes automatically.',
    'Kopplungscode aktiv – QR-Code ausgeblendet.': 'Pairing code active – QR code hidden.',
    'Mit Telefonnummer (Kopplungscode)': 'With phone number (pairing code)', 'Nummer des Bot-Handys mit Ländervorwahl:': "Bot phone number with country code:",
    'z. B. 49 170 1234567': 'e.g. 49 170 1234567', 'Code anfordern': 'Request code', 'Wird angefordert…': 'Requesting…',
    'Auf dem Bot-Handy:': 'On the bot phone:',
    'Einstellungen → Verknüpfte Geräte → Gerät hinzufügen → „Stattdessen mit Telefonnummer verknüpfen“': 'Settings → Linked devices → Link a device → "Link with phone number instead"',
    'und diesen Code eingeben. Der Code gilt ca. 2 Minuten – sonst neu anfordern.': 'and enter this code. It is valid for about 2 minutes – otherwise request a new one.',
    'Verbinden': 'Connect', 'Abmelden & neu verknüpfen': 'Log out & link again',
    'Die Anmeldung wird im Google Sheet gespeichert. Nach Neustarts oder neuen Deploys verbindet sich der Bot automatisch – ohne neuen QR-Code.':
      'The login is stored in the Google Sheet. After restarts or new deploys the bot reconnects automatically – no new QR code needed.',
    'Google Sheet verbunden': 'Google Sheet connected', 'Google Sheet: Fehler (siehe oben)': 'Google Sheet: error (see above)',
    'Kein Google Sheet – Daten nur im Arbeitsspeicher': 'No Google Sheet – data kept in memory only',
    'verbunden': 'connected', 'nicht verbunden': 'not connected',
    'Die aktuelle WhatsApp-Verknüpfung wird getrennt. Danach musst du einen neuen QR-Code scannen. Fortfahren?':
      'The current WhatsApp link will be removed. You will then need to scan a new QR code. Continue?',
    'SHEET_WEBHOOK_URL ist nicht gesetzt – Daten werden nur im Arbeitsspeicher gehalten und gehen beim Neustart verloren.':
      'SHEET_WEBHOOK_URL is not set – data is only kept in memory and is lost on restart.',
    'Bot-Sprache': 'Bot language', 'Gespeichert ✓': 'Saved ✓',
    '● Bot an': '● Bot on', '■ Bot pausiert': '■ Bot paused',
    'Klicken, um den Bot zu pausieren': 'Click to pause the bot', 'Klicken, um den Bot wieder einzuschalten': 'Click to turn the bot back on',
    'Bot pausiert – der Bot antwortet niemandem. Nachrichten werden gespeichert (siehe Chats) und bleiben auf dem Handy ungelesen.':
      'Bot paused – the bot replies to no one. Messages are saved (see Chats) and stay unread on the phone.',
    'Bot wieder einschalten? Er antwortet ab jetzt wieder automatisch auf neue Nachrichten.': 'Turn the bot back on? It will reply automatically to new messages again.',
    'Bot pausieren? Er antwortet dann niemandem mehr, bis du ihn wieder einschaltest. WhatsApp bleibt verbunden.': 'Pause the bot? It will reply to no one until you turn it back on. WhatsApp stays connected.',
    'Chats': 'Chats', 'Chat löschen': 'Delete chat', 'Chat gelöscht.': 'Chat deleted.',
    'Chat, Kundendaten und Zahlungen dieser Nummer löschen? Die Nummer startet danach komplett neu (wie ein neuer Kunde). Das kann nicht rückgängig gemacht werden.':
      "Delete this number's chat, customer data and payments? The number then starts completely fresh (like a new customer). This cannot be undone.", 'Wähle links einen Chat aus.': 'Select a chat on the left.', 'Keine Chats.': 'No chats.', 'Keine Datei': 'No file',
    '📄 PDF öffnen': '📄 Open PDF', 'Bild': 'Image',
    'neu': 'new', 'wählt Coaching': 'choosing coaching', 'bestätigt Coaching': 'confirming coaching', 'wartet auf Beleg': 'waiting for receipt', 'freigeschaltet': 'unlocked',
    'Admin-Benachrichtigungen': 'Admin alerts',
    'Der Bot schreibt diesen Nummern auf WhatsApp, wenn etwas passiert. Mehrere Nummern mit Komma trennen. Tipp: vorher einmal vom Admin-Handy an den Bot schreiben. Nachrichten von Admin-Nummern werden nicht als Kunde behandelt.':
      'The bot messages these numbers on WhatsApp when something happens. Separate several numbers with commas. Tip: write to the bot once from the admin phone first. Messages from admin numbers are not treated as customers.',
    'z. B. 49 170 1234567, 92 300 1234567': 'e.g. 49 170 1234567, 92 300 1234567',
    'Beleg muss geprüft werden (Offene Prüfung)': 'Receipt needs review (open review)',
    'Zahlung automatisch bestätigt – Link gesendet': 'Payment confirmed automatically – link sent',
    'Speichern': 'Save', 'Testnachricht senden': 'Send test message', 'Wird gesendet…': 'Sending…',
    'Keine Admin-Nummer eingetragen.': 'No admin number set.', 'WhatsApp ist nicht verbunden.': 'WhatsApp is not connected.',
    'Sprache, in der der Bot den Kunden auf WhatsApp antwortet. Gilt sofort für alle neuen Nachrichten.':
      'Language the bot uses to reply to customers on WhatsApp. Applies immediately to all new messages.',
    // receipt test page
    'Prüft einen Beleg genau wie der Bot (OpenAI-Auslesung + alle Prüfungen) – es wird': 'Checks a receipt exactly like the bot (OpenAI reading + all checks) – ',
    'nichts gespeichert': 'nothing is saved', 'und': 'and', 'keine Nachricht': 'no message',
    'gesendet. Duplikate werden gegen echte, bereits eingereichte Belege geprüft.': 'is sent. Duplicates are checked against real receipts already submitted.',
    'Prüfen': 'Check', 'Bitte Datei auswählen': 'Please choose a file', 'Wird geprüft…': 'Checking…',
    'Datum': 'Date', '→ Zahlungsdatum': '→ Payment date', 'IBAN': 'IBAN',
    // server messages
    'Nicht angemeldet': 'Not logged in', 'Zahlung nicht gefunden': 'Payment not found', 'Kunde nicht gefunden': 'Customer not found',
    'Diese Zahlung ist bereits bestätigt.': 'This payment is already confirmed.',
    'Bestätigte Zahlungen können nicht abgelehnt werden.': 'Confirmed payments cannot be rejected.',
    'Nur für bestätigte Zahlungen möglich.': 'Only possible for confirmed payments.',
    'Für dieses Coaching ist noch kein Gruppenlink eingetragen.': 'No group link has been set for this coaching yet.',
    'Für dieses Coaching ist noch kein Gruppenlink eingetragen – der Kunde wurde informiert, dass der Link folgt.': 'No group link has been set for this coaching yet – the customer was told the link will follow.',
    'Kunde nicht gefunden – Link nicht gesendet.': 'Customer not found – link not sent.',
    'WhatsApp ist nicht verbunden – bitte zuerst unter „WhatsApp verbinden“ die Verbindung herstellen.': 'WhatsApp is not connected – please connect first on the "Connect WhatsApp" page.',
    'WhatsApp ist bereits verbunden.': 'WhatsApp is already connected.', 'Ungültige Telefonnummer.': 'Invalid phone number.',
    'Bitte die Nummer mit Ländervorwahl eingeben, z. B. 49 170 1234567.': 'Please enter the number with country code, e.g. 49 170 1234567.',
    'Verbindung zu WhatsApp noch nicht bereit – bitte in ein paar Sekunden erneut versuchen.': 'Connection to WhatsApp not ready yet – please try again in a few seconds.',
    'Bereits verbunden.': 'Already connected.', 'Verbindung wird aufgebaut.': 'Connecting.', 'Keine Datei': 'No file',
    'Kein Zahlungsbeleg erkannt': 'Not recognised as a payment receipt', 'Empfänger nicht erkennbar': 'Recipient not readable',
    'Betrag nicht erkennbar': 'Amount not readable', 'Datum nicht erkennbar': 'Date not readable',

    // ---- new layout / pages ----
    'Einstellungen': 'Settings', 'WhatsApp verbinden': 'Connect WhatsApp', 'WhatsApp-Verbindung': 'WhatsApp connection', 'Menü': 'Menu',
    'WhatsApp verbunden': 'WhatsApp connected', 'WhatsApp verbindet…': 'WhatsApp connecting…', 'WhatsApp nicht verbunden – hier verbinden': 'WhatsApp not connected – connect here',
    'Bot an': 'Bot on', 'Bot pausiert': 'Bot paused', 'Deutsch': 'Deutsch', 'English': 'English',
    '⏸ Bot pausiert – er antwortet niemandem. Nachrichten werden gespeichert (siehe Chats).': '⏸ Bot paused – it replies to no one. Messages are saved (see Chats).',
    'Bot einschalten': 'Turn bot on', 'Bot einschalten?': 'Turn bot on?', 'Bot pausieren?': 'Pause the bot?', 'Ja, einschalten': 'Yes, turn on', 'Ja, pausieren': 'Yes, pause',
    'Der Bot antwortet ab jetzt wieder automatisch auf neue Nachrichten.': 'From now on the bot replies automatically to new messages again.',
    'Der Bot antwortet dann niemandem mehr, bis du ihn wieder einschaltest. WhatsApp bleibt verbunden, Nachrichten werden weiter gespeichert.': 'The bot will reply to no one until you turn it back on. WhatsApp stays connected, messages are still saved.',
    'Der Bot antwortet wieder automatisch auf neue Nachrichten.': 'The bot replies automatically to new messages again.',
    'Der Bot antwortet niemandem mehr, bis du ihn wieder einschaltest.': 'The bot will reply to no one until you turn it back on.',
    'Bot ist wieder an.': 'Bot is on again.', 'Bot ist pausiert.': 'Bot is paused.',
    'Bist du sicher?': 'Are you sure?', 'Ja, fortfahren': 'Yes, continue', 'Abbrechen': 'Cancel',
    'Hier siehst du auf einen Blick, wie viele Kunden bezahlt haben und was noch zu tun ist.': 'See at a glance how many customers have paid and what is left to do.',
    'Die Kunden warten auf ihren Gruppenlink.': 'The customers are waiting for their group link.', 'Jetzt prüfen': 'Review now', 'Jetzt verbinden': 'Connect now',
    'Der Bot kann gerade keine Nachrichten beantworten.': 'The bot cannot answer messages right now.', 'WhatsApp ist nicht verbunden.': 'WhatsApp is not connected.',
    'Tipp: Trag deine Handynummer ein, dann bekommst du bei neuen Prüfungen eine WhatsApp-Nachricht.': 'Tip: enter your phone number to get a WhatsApp message for new reviews.',
    'Bestätigte Mitglieder': 'Confirmed members', 'alle Coachings': 'all coachings', 'warten auf dich': 'waiting for you', 'alles erledigt ✓': 'all done ✓',
    'Klicke auf ein Coaching für alle Zahlungen': 'Click a coaching to see all its payments', 'Zahlungen ansehen →': 'View payments →',
    'So funktioniert der Bot': 'How the bot works',
    'Ein Kunde schreibt dem Bot auf WhatsApp und nennt das Coaching.': 'A customer writes to the bot on WhatsApp and names the coaching.',
    'Der Bot schickt Preis und Bankdaten. Der Kunde überweist und schickt einen Screenshot.': 'The bot sends price and bank details. The customer pays and sends a screenshot.',
    'Der Bot prüft den Beleg automatisch. Passt alles, bekommt der Kunde sofort den Gruppenlink.': 'The bot checks the receipt automatically. If everything matches, the customer gets the group link right away.',
    'Passt etwas nicht, landet der Beleg unter': 'If something does not match, the receipt goes to',
    '. Dort klickst du auf': '. There you click',
    'oder': 'or', '– der Kunde wird automatisch informiert.': '– the customer is informed automatically.',
    '← Zurück zur Übersicht': '← Back to overview',
    'Alle Zahlungen für dieses Coaching. Klicke auf eine Zeile, um Screenshot, erkannte Daten und Chat zu sehen.': 'All payments for this coaching. Click a row to see the screenshot, extracted data and chat.',
    '⬇ Als Excel/CSV herunterladen': '⬇ Download as Excel/CSV', 'Ampel:': 'Status:',
    'Diese Belege konnte der Bot nicht automatisch bestätigen (z. B. falscher Betrag, altes Datum, Duplikat). Öffne einen Eintrag, schau dir den Screenshot an und klicke auf':
      'The bot could not confirm these receipts automatically (e.g. wrong amount, old date, duplicate). Open an entry, look at the screenshot and click',
    '(Kunde bekommt den Link)': '(customer gets the link)', '(Kunde wird um einen gültigen Beleg gebeten).': '(customer is asked for a valid receipt).',
    'Alles erledigt!': 'All done!', 'Gerade wartet keine Zahlung auf eine Prüfung.': 'No payment is waiting for review right now.',
    'Alle WhatsApp-Gespräche mit Kunden – inklusive geschickter Bilder. Wähle links einen Kunden aus.': 'All WhatsApp conversations with customers – including images they sent. Select a customer on the left.',
    'Chat löschen?': 'Delete chat?', 'Ja, löschen': 'Yes, delete',
    'Chat, Kundendaten und Zahlungen dieser Nummer werden gelöscht. Die Nummer startet danach komplett neu (wie ein neuer Kunde). Das kann nicht rückgängig gemacht werden.':
      "This number's chat, customer data and payments will be deleted. The number then starts completely fresh (like a new customer). This cannot be undone.",
    'Chat gelöscht – die Nummer startet beim nächsten „Hallo“ neu.': 'Chat deleted – the number starts fresh with the next "Hello".',
    'Der Bot nutzt die WhatsApp-Nummer, die du hier einmal verbindest. Die Verbindung bleibt gespeichert – auch nach Neustarts.': 'The bot uses the WhatsApp number you connect here once. The connection stays saved – even after restarts.',
    'Verbunden – der Bot ist bereit': 'Connected – the bot is ready', 'Nicht verbunden – bitte unten verbinden': 'Not connected – please connect below',
    'Möglichkeit 1: QR-Code scannen': 'Option 1: scan the QR code', 'Möglichkeit 2: Mit Telefonnummer': 'Option 2: with phone number',
    'WhatsApp auf dem': 'Open WhatsApp on the', 'Bot-Handy': 'bot phone', 'öffnen': '',
    'Diesen Code scannen:': 'Scan this code:', 'Diesen Code eingeben (gilt ca. 2 Minuten)': 'Enter this code (valid for about 2 minutes)',
    'Praktisch, wenn du den QR-Code nicht scannen kannst (z. B. Dashboard auf demselben Handy).': 'Useful if you cannot scan the QR code (e.g. dashboard on the same phone).',
    'Nummer des Bot-Handys mit Ländervorwahl': 'Bot phone number with country code',
    'WhatsApp auf dem Bot-Handy:': 'WhatsApp on the bot phone:', 'Unten auf': 'Tap', '„Stattdessen mit Telefonnummer verknüpfen“': '"Link with phone number instead"', 'tippen': 'at the bottom',
    'Probleme?': 'Problems?', 'Neu verbinden': 'Reconnect', 'Abmelden & anderes Handy verbinden': 'Log out & connect another phone',
    '„Neu verbinden“ hilft, wenn die Verbindung hängt. „Abmelden“ trennt das aktuelle Handy – danach musst du neu scannen.': '"Reconnect" helps when the connection is stuck. "Log out" disconnects the current phone – you then have to scan again.',
    'WhatsApp abmelden?': 'Log out of WhatsApp?', 'Ja, abmelden': 'Yes, log out',
    'Die aktuelle WhatsApp-Verknüpfung wird getrennt. Danach musst du einen neuen QR-Code scannen oder einen Code anfordern.': 'The current WhatsApp link will be removed. You will then need to scan a new QR code or request a code.',
    'Verbindung wird neu aufgebaut…': 'Reconnecting…', 'Abgemeldet – bitte neu verbinden.': 'Logged out – please connect again.',
    'Lade hier einen Überweisungs-Screenshot hoch, um zu sehen, was der Bot erkennt und ob er ihn akzeptieren würde. Es wird': 'Upload a transfer screenshot to see what the bot reads and whether it would accept it.',
    'gesendet.': 'is sent.', '1. Für welches Coaching?': '1. Which coaching?', '2. Screenshot oder PDF auswählen': '2. Choose a screenshot or PDF',
    'Beleg prüfen': 'Check receipt', 'Bitte zuerst eine Datei auswählen.': 'Please choose a file first.',
    'Würde automatisch bestätigt': 'Would be confirmed automatically', '✅ Würde automatisch bestätigt': '✅ Would be confirmed automatically',
    '– der Kunde bekäme sofort den Gruppenlink.': '– the customer would get the group link right away.',
    '🟡 Würde zur Prüfung gehen': '🟡 Would go to review', '– siehe rote Punkte unten.': '– see the red items below.',
    'Alles, was du ohne Programmierkenntnisse ändern kannst. Änderungen gelten sofort.': 'Everything you can change without programming. Changes apply immediately.',
    '🤖 Bot': '🤖 Bot', 'Bot ist an': 'Bot is on',
    'Ausschalten, wenn du selbst mit den Kunden schreiben willst. WhatsApp bleibt verbunden, Nachrichten werden weiter gespeichert.': 'Turn off if you want to chat with customers yourself. WhatsApp stays connected, messages are still saved.',
    'Sprache der Bot-Nachrichten an Kunden': 'Language of the bot messages to customers',
    '🔔 Benachrichtigungen an dich (WhatsApp)': '🔔 Alerts to you (WhatsApp)',
    'Der Bot schreibt diesen Nummern, wenn etwas passiert. Mehrere Nummern mit Komma trennen. Wichtig: Schreib dem Bot vorher einmal von diesem Handy aus. Nachrichten von diesen Nummern werden nicht als Kunde behandelt – nimm also nicht dein Test-Handy.':
      'The bot messages these numbers when something happens. Separate several numbers with commas. Important: write to the bot once from this phone first. Messages from these numbers are not treated as customers – so do not use your test phone.',
    'Deine Handynummer(n) mit Ländervorwahl': 'Your phone number(s) with country code',
    'Nachricht, wenn ein Beleg': 'Message when a receipt', 'geprüft werden muss': 'needs review',
    'Nachricht, wenn eine Zahlung': 'Message when a payment was', 'automatisch bestätigt': 'confirmed automatically', 'wurde (Kunde hat den Link)': '(customer has the link)',
    'Benachrichtigungen gespeichert.': 'Alerts saved.',
    '🔒 Dashboard-Passwort ändern': '🔒 Change dashboard password', 'Aktuelles Passwort': 'Current password', 'Neues Passwort (mind. 8 Zeichen)': 'New password (min. 8 characters)',
    'Neues Passwort wiederholen': 'Repeat new password', 'Passwort ändern': 'Change password',
    'Aktuell gilt das Start-Passwort aus Render (DASHBOARD_PASSWORD). Hier kannst du ein eigenes festlegen.': 'The start password from Render (DASHBOARD_PASSWORD) is active. You can set your own here.',
    'Passwort vergessen? Im Google Sheet im Tab': 'Forgot the password? In the Google Sheet, tab', 'die Zeile': 'delete the row',
    'löschen und den Dienst neu starten – dann gilt wieder das Start-Passwort (DASHBOARD_PASSWORD bei Render).': 'and restart the service – the start password (DASHBOARD_PASSWORD on Render) works again.',
    'Passwort geändert. Andere angemeldete Geräte wurden abgemeldet.': 'Password changed. Other logged-in devices were logged out.',
    'Das aktuelle Passwort ist falsch.': 'The current password is wrong.', 'Das neue Passwort muss mindestens 8 Zeichen haben.': 'The new password must have at least 8 characters.',
    'Die beiden neuen Passwörter stimmen nicht überein.': 'The two new passwords do not match.',
    '💶 Zahlungsdaten & Preise': '💶 Payment details & prices', 'Testmodus': 'Test mode', 'Testpreise': 'Test prices','Live-Modus': 'Live mode', '· Währung': '· Currency',
    'Konto (sehen die Kunden)': 'Account (shown to customers)', 'Ebenfalls akzeptiert': 'Also accepted', 'kein Gruppenlink': 'no group link',
    'Preise, Stichwörter und Gruppenlinks stehen in': 'Prices, keywords and group links are in', ', die Bankdaten in': ', the bank details in',
    '(auf GitHub ändern – Render übernimmt es automatisch in 2–3 Minuten).': '(change on GitHub – Render applies it automatically in 2–3 minutes).',
    'Der Bot schreibt jetzt auf Deutsch.': 'The bot now writes in German.', 'Der Bot schreibt jetzt auf Englisch.': 'The bot now writes in English.',
    'Willkommen zurück': 'Welcome back', 'Melde dich mit dem Dashboard-Passwort an.': 'Log in with the dashboard password.',
    'Falsches Passwort. Bitte versuche es noch einmal.': 'Wrong password. Please try again.',
    'Zu viele falsche Versuche. Aus Sicherheitsgründen ist die Anmeldung für 15 Minuten gesperrt.': 'Too many wrong attempts. For security, login is blocked for 15 minutes.',
    'Klicken, um den Bot zu pausieren': 'Click to pause the bot', 'Klicken, um den Bot wieder einzuschalten': 'Click to turn the bot back on',
    'Zahlung bestätigen?': 'Confirm payment?', 'Zahlung ablehnen?': 'Reject payment?', 'Link erneut senden?': 'Send link again?',
    'Ja, bestätigen': 'Yes, confirm', 'Ja, ablehnen': 'Yes, reject', 'Ja, senden': 'Yes, send',
    'Der Kunde bekommt automatisch den Gruppenlink per WhatsApp.': 'The customer automatically gets the group link on WhatsApp.',
    'Der Kunde wird per WhatsApp gebeten, einen gültigen Beleg zu schicken.': 'The customer is asked on WhatsApp to send a valid receipt.',
    'Der Kunde bekommt den Gruppenlink noch einmal per WhatsApp.': 'The customer gets the group link again on WhatsApp.',
    'Bestätigt – der Kunde hat den Gruppenlink bekommen.': 'Confirmed – the customer received the group link.',
    'Abgelehnt – der Kunde wurde informiert.': 'Rejected – the customer was informed.', 'Link wurde erneut gesendet.': 'Link was sent again.',
    'WhatsApp ist nicht verbunden – bitte zuerst unter „WhatsApp verbinden“ die Verbindung herstellen.': 'WhatsApp is not connected – please connect first under "Connect WhatsApp".',
  };

  // Text with variable parts (applied in order; $1… are kept)
  const PATTERNS = [
    [/^Empfänger = (.+)$/, 'Recipient = $1'],
    [/^Betrag = (.+)$/, 'Amount = $1'],
    [/^Falscher Betrag: (.+) statt (.+)$/, 'Wrong amount: $1 instead of $2'],
    [/^Falsche Währung \((.+)\)$/, 'Wrong currency ($1)'],
    [/^Zu alt: Zahlung vom (.+) \((\d+) Tage\)$/, 'Too old: payment from $1 ($2 days)'],
    [/^Datum liegt in der Zukunft \((.+)\)$/, 'Date is in the future ($1)'],
    [/^Empfänger-IBAN stimmt nicht \((.+)\)$/, 'Recipient IBAN does not match ($1)'],
    [/^Empfänger-Konto stimmt nicht \((.+)\)$/, 'Recipient account does not match ($1)'],
    [/^TESTMODUS – Kunden sehen das Testkonto \((.+)\) und Testpreise in (\w+)\. Vor dem Livegang in config\/payment.json "mode": "live" setzen\.$/,
      'TEST MODE – customers see the test account ($1) and test prices in $2. Set "mode": "live" in config/payment.json before going live.'],
    [/^Empfänger stimmt nicht \((.+)\)$/, 'Recipient does not match ($1)'],
    [/^Duplikat: gleicher Beleg wurde bereits am (.+) eingereicht \((.+)\)$/, 'Duplicate: same receipt was already submitted on $1 ($2)'],
    [/^Beleg konnte nicht automatisch gelesen werden \((.+)\)$/, 'Receipt could not be read automatically ($1)'],
    [/^Zahlung um (.+) war vor der Anfrage beim Bot \(Bankdaten gesendet (.+)\) – möglicherweise ein alter Beleg$/, 'Payment at $1 was before the request to the bot (bank details sent $2) – possibly an old receipt'],
    [/^Uhrzeit liegt in der Zukunft \((.+), Beleg erhalten (.+)\)$/, 'Time is in the future ($1, receipt received $2)'],
    [/^KI: Empfänger passt nicht zum erwarteten Konto(.*)$/, 'AI: recipient does not match the expected account$1'],
    [/^KI-Hinweis: Beleg wirkt verdächtig(.*)$/, 'AI note: receipt looks suspicious$1'],
    [/^Bestätigt, aber Nachricht nicht gesendet: (.+)$/, 'Confirmed, but message not sent: $1'],
    [/^Abgelehnt, aber Nachricht nicht gesendet: (.+)$/, 'Rejected, but message not sent: $1'],
    [/^Google Sheet nicht erreichbar: (.+)$/, 'Google Sheet not reachable: $1'],
    [/^Speichern im Google Sheet fehlgeschlagen: (.+)$/, 'Saving to Google Sheet failed: $1'],
    [/^Google Sheet verbunden · zuletzt gespeichert (.+)$/, 'Google Sheet connected · last saved $1'],
    [/^(\d+) von (\d+)$/, '$1 of $2'],
    [/^Beleg (Z-\d+) öffnen$/, 'Open receipt $1'],
    [/^Gesendet an (.+) ✓$/, 'Sent to $1 ✓'],
    [/^Ungültige Admin-Nummer: (\S+) \(bitte mit Ländervorwahl, z\. B\. 49 170 1234567\)$/, 'Invalid admin number: $1 (please with country code, e.g. 49 170 1234567)'],
    [/^(\d+) offen$/, '$1 open'],
    [/^(\d+) Zahlungen warten auf deine Prüfung\.$/, '$1 payments are waiting for your review.'],
    [/^(\d+) Zahlung wartet auf deine Prüfung\.$/, '1 payment is waiting for your review.'],
    [/^TESTMODUS – Kunden sehen das Testkonto \((.+)\) und Testpreise in (\w+)\.$/, 'TEST MODE – customers see the test account ($1) and test prices in $2.'],
    [/^TESTPREISE – echtes Konto \((.+)\), aber Testpreise in (\w+) aktiv\. Für echte Preise in config\/payment.json "mode": "live" setzen\.$/,
      'TEST PRICES – real account ($1) but test prices in $2 active. For real prices set "mode": "live" in config/payment.json.'],
    [/^Google Sheet: Fehler – (.+)$/, 'Google Sheet: error – $1'],
    [/^Google Sheet: (.+)$/, 'Google Sheet: $1'],
    [/^Testnachricht gesendet an (.+)$/, 'Test message sent to $1'],
    [/^Eigenes Passwort aktiv \(geändert am (.+)\)\.$/, 'Custom password active (changed on $1).'],
    [/^Einstellung (\S+) kann hier nicht geändert werden\.$/, 'Setting $1 cannot be changed here.'],
    [/^\(soll (.+)\)$/, '(expected $1)'],
    [/^Bitte (.+) wählen$/, 'Please choose a $1'],
    [/^(.+) nicht gefunden$/, '$1 not found'],
    [/^Unbekanntes Coaching (.+)$/, 'Unknown coaching $1'],
    [/^(.+) – Coaching-Dashboard$/, (m, a) => translate(a) + ' – Coaching Dashboard'],
    [/^Codewort: (.+) · Streng getrennte Ansicht für (.+)\.$/, 'Codeword: $1 · Strictly isolated view for $2.'],
    [/^Streng getrennte Ansicht für (.+)\.$/, 'Strictly isolated view for $1.'],
    [/^Codewort: (.+)$/, 'Codeword: $1'],
    [/^(\d+) bezahlt · (\d+) offen \/ Teilzahlung$/, '$1 paid · $2 open / partial'],
    [/^diesen Monat: (.+)$/, 'this month: $1'],
    [/^(\d+) Teilnehmer mit Restbetrag$/, '$1 participants with open balance'],
    [/^Teilnehmer & Zahlungsstatus \((\d+)\)$/, 'Participants & payment status ($1)'],
    [/^Einzelne Zahlungsbelege \((\d+)\)$/, 'Individual payment receipts ($1)'],
    [/^Universitäten \((\d+)\)$/, 'Universities ($1)'],
    [/^(\d+) Teilnehmer \((\d+) bezahlt\)$/, '$1 participants ($2 paid)'],
    [/^Bezahlt: (.+)$/, 'Paid: $1'],
    [/^Offen: (.+)$/, 'Open: $1'],
    [/^Codewort: (.+) · (\d+) Pakete$/, 'Codeword: $1 · $2 packages'],
    [/^Alle Universitäten \((\d+)\)$/, 'All universities ($1)'],
    [/^Ohne Codewort \((\d+)\)$/, 'No codeword ($1)'],
    [/^Universität bearbeiten \((.+)\)$/, 'Edit university ($1)'],
    [/^Universität "(.+)" \((.+)\) wirklich entfernen\? Bestehende Zahlungsdaten bleiben erhalten\.$/, 'Really remove university "$1" ($2)? Existing payment records will be kept.'],
    [/^🧾 Rechnungen \((\d+)\)$/, '🧾 Invoices ($1)'],
    [/^Rechnungen \((\d+)\)$/, 'Invoices ($1)'],
    [/^📄 Rechnung (.+)$/, '📄 Invoice $1'],
    [/^PDF-Rechnung (.+) per WhatsApp (?:an den Teilnehmer )?senden\?$/, 'Send PDF invoice $1 to participant via WhatsApp?'],
    [/^Rechnung (.+) (?:per WhatsApp )?gesendet\.$/, 'Invoice $1 sent via WhatsApp.'],
  ];
  // Words inside longer generated lines ("Zahlung Z-1004 · Kunde K-1004 · eingegangen …")
  const WORDS = [
    [/\bZahlung (Z-\d+)/g, 'Payment $1'], [/\bKunde (K-\d+)/g, 'Customer $1'], [/\beingegangen\b/g, 'received'],
    [/\bentschieden\b/g, 'decided'], [/\(automatisch\)/g, '(automatic)'], [/\bersetzt durch\b/g, 'replaced by'],
    [/^Nummer: /g, 'Number: '], [/\bverbunden seit\b/g, 'connected since'], [/\bletzte Trennung\b/g, 'last disconnect'],
  ];

  function translate(text) {
    if (lang === 'de' || text == null) return text;
    const s = String(text);
    const raw = s.trim();
    if (!raw) return s;
    const trimmed = raw.replace(/\u00a0/g, ' '); // "z.&nbsp;B." etc.
    const lead = s.slice(0, s.indexOf(raw));
    const trail = s.slice(s.indexOf(raw) + raw.length);
    if (Object.prototype.hasOwnProperty.call(EXACT, trimmed)) return lead + EXACT[trimmed] + trail;
    // "reason · reason" lists: translate each part
    if (trimmed.includes(' · ') && !/\bZahlung Z-|\bKunde K-/.test(trimmed)) return lead + trimmed.split(' · ').map(translate).join(' · ') + trail;
    // "✓ label –" (check lists): keep the symbol and dash, translate the label
    const sym = trimmed.match(/^([✓✗⚠]\s*)(.*?)(\s*–)?$/);
    if (sym && (sym[1] || sym[3])) return lead + sym[1] + translate(sym[2]) + (sym[3] || '') + trail;
    for (const [re, rep] of PATTERNS) if (re.test(trimmed)) return lead + trimmed.replace(re, rep) + trail;
    let out = trimmed;
    for (const [re, rep] of WORDS) out = out.replace(re, rep);
    return lead + out + trail;
  }

  function translateNode(root) {
    if (lang === 'de' || !root) return;
    if (root.nodeType === 3) {
      const t = translate(root.nodeValue);
      if (t !== root.nodeValue) root.nodeValue = t;
      return;
    }
    if (root.nodeType !== 1 || root.tagName === 'SCRIPT' || root.tagName === 'STYLE' || root.closest?.('.chat')) return; // chat = customer conversation, keep original
    for (const attr of ['placeholder', 'title', 'aria-label', 'alt']) {
      if (root.hasAttribute?.(attr)) {
        const t = translate(root.getAttribute(attr));
        if (t !== root.getAttribute(attr)) root.setAttribute(attr, t);
      }
    }
    for (const child of Array.from(root.childNodes)) translateNode(child);
  }

  // Translate alerts / confirms too
  const origAlert = window.alert.bind(window);
  const origConfirm = window.confirm.bind(window);
  window.alert = (m) => origAlert(translate(m));
  window.confirm = (m) => origConfirm(translate(m));
  window.T = translate;

  function setLang(l) {
    try { localStorage.setItem(KEY, l); } catch (_) {}
    location.reload();
  }
  window.setDashboardLang = setLang;
  window.dashboardLang = lang;

  function start() {
    document.documentElement.lang = lang;
    document.title = translate(document.title);
    translateNode(document.body);
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'characterData') translateNode(m.target);
        else m.addedNodes.forEach(translateNode);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
