'use strict';
/**
 * All texts the bot sends, in German (default) and English. The language is chosen in the
 * dashboard (WhatsApp page → "Bot-Sprache"). Prices, bank details and links are filled in by
 * code from central config — AI never writes any of these.
 */

const { BANK, CURRENCY } = require('./config');
const settings = require('./settings');
const { formatMoney } = require('./money');

const price = (c) => formatMoney(c.price, CURRENCY);
const money = (n) => formatMoney(n, CURRENCY);

// Account line: IBAN for the live account, account number (+ bank) for e.g. a test account
const accountLines = (lang) =>
  BANK.accountType === 'iban'
    ? `IBAN: ${BANK.account}\n`
    : `${lang === 'de' ? 'Kontonummer' : 'Account number'}: ${BANK.account}\n` + (BANK.bankName ? `Bank: ${BANK.bankName}\n` : '');

/** "1. Probestunde – 5 €" plus an optional note line. Prices always come from central config. */
const menuOptions = (menu, lang) =>
  menu.options
    .map((o, i) => `${i + 1}. ${o.label[lang]} – ${price(o.coaching)}` + (o.note?.[lang] ? `\n   (${o.note[lang]})` : ''))
    .join('\n');

const fillVars = (raw, vars) => String(raw || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

const menuVars = (menu) => ({
  count: String(menu.options.length),
  referencePrefix: menu.referencePrefix || menu.shortName || menu.name || '',
  university: menu.name || '',
});

const packageText = (entry, lang, key, extra = {}) => {
  const raw = entry.option.texts[lang]?.[key] || entry.menu.texts[lang]?.[key] || '';
  const vars = {
    recipient: BANK.recipient,
    iban: BANK.account,
    account: BANK.account,
    bic: BANK.bic || '',
    bank: BANK.bankName || '',
    paket: String(entry.option.number),
    preis: price(entry.option.coaching),
    price: price(entry.option.coaching),
    ...menuVars(entry.menu),
    ...extra,
  };
  return fillVars(raw, vars);
};

function balanceNote(bal, lang) {
  if (!bal || bal.totalPaid <= 0 || bal.remainingAmount <= 0) return '';
  if (lang === 'en') {
    if (bal.trialCredited > 0 && bal.directPaid === 0) {
      return `\n\nNote: Your previously paid trial session (${money(bal.trialCredited)}) has been credited toward the package price (${money(bal.packagePrice)}). Remaining amount to transfer: ${money(bal.remainingAmount)}.`;
    }
    return `\n\nNote: Paid so far: ${money(bal.totalPaid)} of ${money(bal.packagePrice)}${bal.trialCredited > 0 ? ` (incl. ${money(bal.trialCredited)} trial credit)` : ''}. Remaining balance: ${money(bal.remainingAmount)}.`;
  }
  if (bal.trialCredited > 0 && bal.directPaid === 0) {
    return `\n\nHinweis: Deine bereits bezahlte Probestunde (${money(bal.trialCredited)}) wurde auf den Paketpreis (${money(bal.packagePrice)}) angerechnet. Noch zu überweisender Restbetrag: ${money(bal.remainingAmount)}.`;
  }
  return `\n\nHinweis: Bisher bezahlt: ${money(bal.totalPaid)} von ${money(bal.packagePrice)}${bal.trialCredited > 0 ? ` (inkl. ${money(bal.trialCredited)} Probetermin-Anrechnung)` : ''}. Noch offener Restbetrag: ${money(bal.remainingAmount)}.`;
}

const TEXTS = {
  de: {
    welcome: () => 'Willkommen! Für welches Coaching interessierst du dich?',
    askCodeword: () => 'Hallo! Bitte gib dein Codewort ein.',
    askCoaching: () => 'Für welches Coaching interessierst du dich?',
    price: (c, bal = null) => {
      const due = bal && bal.totalPaid > 0 ? bal.remainingAmount : c.price;
      return (
        `Das ${c.name} kostet ${money(c.price)}.${bal && bal.totalPaid > 0 ? ` Noch offen: ${money(due)}.` : ''} Bitte überweise an:\n` +
        `Empfänger: ${BANK.recipient}\n` +
        accountLines('de') +
        `Verwendungszweck: Dein Name + ${c.name}\n` +
        `Schick mir danach einen Screenshot deiner Überweisung.` +
        balanceNote(bal, 'de')
      );
    },
    remindScreenshot: (c, bal = null) => {
      const due = bal && bal.totalPaid > 0 ? bal.remainingAmount : c.price;
      const amountInfo = bal && bal.totalPaid > 0 ? `noch ${money(due)} offen von ${money(c.price)}` : price(c);
      return (
        `Du hast das ${c.name} gewählt (${amountInfo}). Bitte schick mir einen Screenshot deiner Überweisung (als Bild oder PDF), damit ich die Zahlung prüfen kann.\n` +
        'Möchtest du ein anderes Coaching? Schreib mir einfach, welches.'
      );
    },
    changeCoaching: () => 'Kein Problem! Für welches Coaching interessierst du dich?',
    confirmCoaching: (c) => `Meinst du das ${c.name}? Antworte bitte mit Ja oder Nein.`,
    afterNo: () => 'Alles klar! Für welches Coaching interessierst du dich dann?',
    notOffered: () => 'Dieses Coaching bieten wir leider nicht an. 🙏 Schreib mir bitte den Namen des Coachings, für das du dich interessierst.',
    askCoachingHint: () => 'Schreib mir einfach den Namen des Coachings, so wie er in der Anzeige oder in der Gruppe stand. 😊',
    askCoachingHelp: () => 'Ich habe leider noch nicht verstanden, welches Coaching du meinst. Wie hieß das Coaching in der Anzeige?',
    askAnotherCoaching: () => 'Gerne! Für welches weitere Coaching interessierst du dich? (Dein bisheriger Gruppenlink bleibt gültig.)',
    youreWelcome: () => 'Gerne! 😊 Wenn du noch etwas brauchst, schreib mir einfach.',
    verified: (c) => `Zahlung bestätigt ✅ Hier ist dein Link zur Coaching-Gruppe: ${c.groupLink}`,
    verifiedLinkPending: () => 'Zahlung bestätigt ✅ Den Link zur Coaching-Gruppe bekommst du in Kürze.',
    alreadyVerified: (c) =>
      `Du bist bereits für das ${c.name} freigeschaltet ✅ Hier ist dein Link zur Coaching-Gruppe: ${c.groupLink}\n` +
      'Möchtest du ein weiteres Coaching? Schreib mir einfach, welches.',
    partialPayment: (c, bal, paidNow) => {
      const creditPart = bal.trialCredited > 0 ? ` (inkl. ${money(bal.trialCredited)} Probetermin-Anrechnung)` : '';
      return (
        `Teilzahlung über ${money(paidNow)} erhalten ✅\n` +
        `Paket: ${c.name} (${money(bal.packagePrice)})\n` +
        `Bisher bezahlt: ${money(bal.totalPaid)}${creditPart}\n` +
        `Noch offen: ${money(bal.remainingAmount)}\n\n` +
        `Bitte überweise den Restbetrag von ${money(bal.remainingAmount)} an dasselbe Konto und schick mir dann den nächsten Zahlungsbeleg.`
      );
    },
    inReview: () => 'Danke! Deine Zahlung wird kurz geprüft. Du bekommst gleich Bescheid.',
    stillInReview: () => 'Deine Zahlung wird gerade noch geprüft. Du bekommst gleich Bescheid.',
    rejected: () => 'Leider konnten wir deine Zahlung nicht bestätigen. Bitte schick uns einen gültigen Überweisungsbeleg.',
    imageUnreadable: () => 'Ich konnte die Datei leider nicht öffnen. Bitte schick den Screenshot noch einmal.',
    // Package menus (config/catalog.json): wording comes from config, numbered list and prices from code.
    packageMenu: (menu) => `${fillVars(menu.texts.de.intro, menuVars(menu))}\n\n${menuOptions(menu, 'de')}`,
    packageMenuRetry: (menu) => `${fillVars(menu.texts.de.retry || menu.texts.de.intro, menuVars(menu))}\n\n${menuOptions(menu, 'de')}`,
    packageRequestReceipt: (entry, bal = null) =>
      packageText(entry, 'de', 'requestReceipt', bal && bal.totalPaid > 0 ? { preis: money(bal.remainingAmount), price: money(bal.remainingAmount) } : {}) +
      balanceNote(bal, 'de'),
    packageVerified: (entry, c) => `${packageText(entry, 'de', 'verified')}${c.groupLink ? `\n\n${c.groupLink}` : ''}`,
    packageReminder: (entry, extra) => packageText(entry, 'de', 'reminder', extra),
  },
  en: {
    welcome: () => 'Welcome! Which coaching are you interested in?',
    askCodeword: () => 'Hi! Please enter your codeword.',
    askCoaching: () => 'Which coaching are you interested in?',
    price: (c, bal = null) => {
      const due = bal && bal.totalPaid > 0 ? bal.remainingAmount : c.price;
      return (
        `The ${c.name} costs ${money(c.price)}.${bal && bal.totalPaid > 0 ? ` Remaining: ${money(due)}.` : ''} Please transfer to:\n` +
        `Recipient: ${BANK.recipient}\n` +
        accountLines('en') +
        `Reference: Your name + ${c.name}\n` +
        `Then send me a screenshot of your transfer.` +
        balanceNote(bal, 'en')
      );
    },
    remindScreenshot: (c, bal = null) => {
      const due = bal && bal.totalPaid > 0 ? bal.remainingAmount : c.price;
      const amountInfo = bal && bal.totalPaid > 0 ? `${money(due)} remaining of ${money(c.price)}` : price(c);
      return (
        `You chose the ${c.name} (${amountInfo}). Please send me a screenshot of your transfer (as an image or PDF) so I can check the payment.\n` +
        'Would you like a different coaching? Just tell me which one.'
      );
    },
    changeCoaching: () => 'No problem! Which coaching are you interested in?',
    confirmCoaching: (c) => `Do you mean the ${c.name}? Please answer Yes or No.`,
    afterNo: () => 'Alright! Which coaching are you interested in then?',
    notOffered: () => "Sorry, we don't offer that coaching. 🙏 Please tell me the name of the coaching you are interested in.",
    askCoachingHint: () => 'Just write me the name of the coaching as it was shown in the ad or in the group. 😊',
    askCoachingHelp: () => "Sorry, I didn't quite get which coaching you mean yet. What was the coaching called in the ad?",
    askAnotherCoaching: () => 'Sure! Which other coaching are you interested in? (Your current group link stays valid.)',
    youreWelcome: () => "You're welcome! 😊 If you need anything else, just write me.",
    verified: (c) => `Payment confirmed ✅ Here is your link to the coaching group: ${c.groupLink}`,
    verifiedLinkPending: () => 'Payment confirmed ✅ You will receive the link to the coaching group shortly.',
    alreadyVerified: (c) =>
      `You are already unlocked for the ${c.name} ✅ Here is your link to the coaching group: ${c.groupLink}\n` +
      'Would you like another coaching? Just tell me which one.',
    partialPayment: (c, bal, paidNow) => {
      const creditPart = bal.trialCredited > 0 ? ` (incl. ${money(bal.trialCredited)} trial credit)` : '';
      return (
        `Partial payment of ${money(paidNow)} received ✅\n` +
        `Package: ${c.name} (${money(bal.packagePrice)})\n` +
        `Paid so far: ${money(bal.totalPaid)}${creditPart}\n` +
        `Remaining balance: ${money(bal.remainingAmount)}\n\n` +
        `Please transfer the remaining ${money(bal.remainingAmount)} to the same account and send me the next receipt.`
      );
    },
    inReview: () => 'Thank you! Your payment is being checked. You will hear from us shortly.',
    stillInReview: () => 'Your payment is still being checked. You will hear from us shortly.',
    rejected: () => 'Unfortunately we could not confirm your payment. Please send us a valid transfer receipt.',
    imageUnreadable: () => 'Sorry, I could not open the file. Please send the screenshot again.',
    packageMenu: (menu) => `${fillVars(menu.texts.en.intro, menuVars(menu))}\n\n${menuOptions(menu, 'en')}`,
    packageMenuRetry: (menu) => `${fillVars(menu.texts.en.retry || menu.texts.en.intro, menuVars(menu))}\n\n${menuOptions(menu, 'en')}`,
    packageRequestReceipt: (entry, bal = null) =>
      packageText(entry, 'en', 'requestReceipt', bal && bal.totalPaid > 0 ? { preis: money(bal.remainingAmount), price: money(bal.remainingAmount) } : {}) +
      balanceNote(bal, 'en'),
    packageVerified: (entry, c) => `${packageText(entry, 'en', 'verified')}${c.groupLink ? `\n\n${c.groupLink}` : ''}`,
    packageReminder: (entry, extra) => packageText(entry, 'en', 'reminder', extra),
  },
};

// Each message is looked up in the current bot language at the moment it is sent.
module.exports = Object.fromEntries(
  Object.keys(TEXTS.de).map((name) => [name, (...args) => (TEXTS[settings.get('botLanguage')] || TEXTS.de)[name](...args)])
);
module.exports.TEXTS = TEXTS;
