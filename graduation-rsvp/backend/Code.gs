/**
 * Code.gs — Google Apps Script backend for the Graduation RSVP card.
 *
 * Sheet columns (row 1 = header):
 *   A: ID | B: Full Name | C: Status | D: Responded At | E: Wish | F: Wished At | G: Ticket |
 *   H: Updated At | I: Checked In
 *
 * Updated At = the guest's latest visit: RSVP (also a repeat RSVP with the same name) or wish.
 * Sheets made before this column existed are migrated on the next request (see ensureLayout).
 *
 * Open registration: any name can RSVP.
 * - New name      -> append a new row
 * - Existing name -> nothing is written (first response is kept), but the guest can still send wishes
 *
 * Actions (POST body JSON):
 * - { action: 'rsvp', name, status: 'Accepted' | 'Declined' }
 * - { action: 'wish', name, message }  -> appends a wish to the guest's row; a name not in the sheet
 *   gets a new row with Status "Wish only" (wishes sent from the starry-sky page after the ceremony)
 * - { action: 'wishes' } -> public list of { name, message } for every guest who sent a wish
 *   (shown as floating names in the starry sky after the ceremony; nothing else from the row is returned)
 * - { action: 'ticket', name, passId, image } -> saves the ticket image (JPEG data URL) to Drive
 *   and writes its link in column G. Only for Accepted guests; the first ticket per guest is kept.
 *
 * Tickets go to the Drive folder named TICKET_FOLDER_NAME (created on first use, private to the owner).
 *
 * Admin (admin.html), all checked against Script properties -> ADMIN_PASSWORD:
 * - { action: 'adminAuth', password } -> every guest with status, wish, ticket pass id and check-in time
 * - { action: 'checkin', password, passId, name } -> writes the check-in time in column I
 *   (found by the ticket's pass id, else by name; only Accepted guests; the first check-in is kept)
 * - { action: 'uncheckin', password, passId, name } -> clears that guest's check-in time
 * - { action: 'regenTicket', password, passId, name, image } -> replaces a guest's saved ticket
 *   with a freshly rendered one (same pass id, so the QR stays valid; the old file goes to Drive trash)
 *
 * Status cells are read leniently (case, spaces, accents, "Tham dự" / "Từ chối"), see canonicalStatus().
 * Check-ins and errors are logged as JSON lines: Apps Script editor -> Executions.
 *
 * Deploy as Web app: Execute as "Me", Who has access "Anyone".
 * The sheet itself can stay private (Restricted).
 */

// Remove accents, lowercase, collapse spaces: "Nguyễn  Văn A" == "nguyen van a"
function normalize(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .trim().replace(/\s+/g, ' ').toLowerCase();
}

// Trim, collapse spaces, limit length
function cleanName(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').slice(0, 100);
}

// Status typed by hand may differ in case, spacing, accents or language:
// "accepted ", "Tham dự", "TU CHOI"... -> 'Accepted' / 'Declined' (anything else is returned trimmed)
const ACCEPTED_WORDS = ['accepted', 'accept', 'attending', 'yes', 'tham du', 'co', 'co tham du'];
const DECLINED_WORDS = ['declined', 'decline', 'not attending', 'no', 'tu choi', 'khong', 'khong tham du'];

function canonicalStatus(value) {
  const key = normalize(value);
  if (ACCEPTED_WORDS.includes(key)) return 'Accepted';
  if (DECLINED_WORDS.includes(key)) return 'Declined';
  return String(value == null ? '' : value).trim();
}

// One JSON line per event in Apps Script > Executions (never logs passwords or ticket images)
function logEvent(event, details) {
  console.log(JSON.stringify(Object.assign({ event: event }, details || {})));
}

// Guest list = the tab with "Full Name" in B1, so other tabs (e.g. a summary) can sit in front of it
function guestSheet() {
  const sheets = SpreadsheetApp.getActiveSpreadsheet().getSheets();
  return sheets.find(s => normalize(s.getRange(1, 2).getDisplayValue()) === 'full name') || sheets[0];
}

// Prevent a name like "=HYPERLINK(...)" from being stored as a formula
function safeCell(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function findGuestRow(sheet, name) {
  const target = normalize(name);
  if (!target || sheet.getLastRow() < 2) return -1;

  const names = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < names.length; i++) {
    if (normalize(names[i][0]) === target) return i + 2; // actual sheet row
  }
  return -1;
}

// Highest ID in column A + 1, so deleted or inserted rows never cause duplicate IDs
function nextGuestId(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 1;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues()
    .map(r => Number(r[0]))
    .filter(n => Number.isFinite(n));
  return (ids.length ? Math.max.apply(null, ids) : 0) + 1;
}

// Cap for all wishes stacked on one row (a Sheets cell holds up to 50,000 chars)
const MAX_WISHES_LENGTH = 5000;

// Trim and limit wish length (keeps line breaks)
function cleanWish(s) {
  return String(s || '').trim().slice(0, 500);
}

function nowText() {
  // Leading apostrophe keeps it as text so Sheets doesn't reparse dd/MM as MM/dd
  return "'" + Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm:ss');
}

// dd/MM/yyyy HH:mm:ss text -> sortable "yyyyMMddHHmmss" ('' when not a timestamp)
function timeKey(text) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(text || '').trim());
  return m ? m[3] + m[2] + m[1] + m[4] + m[5] + m[6] : '';
}

const COL_UPDATED = 8;  // H: Updated At
const COL_CHECKIN = 9;  // I: Checked In

function touchUpdated(sheet, row, now) {
  if (!sheet.getRange(1, COL_UPDATED).getValue()) sheet.getRange(1, COL_UPDATED).setValue('Updated At');
  sheet.getRange(row, COL_UPDATED).setValue(now);
}

// Older sheets have Checked In in column H: insert Updated At before it and
// fill it with the later of Responded At / Wished At for every existing guest.
function ensureLayout(sheet) {
  if (normalize(sheet.getRange(1, 8).getDisplayValue()) !== 'checked in') return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (normalize(sheet.getRange(1, 8).getDisplayValue()) !== 'checked in') return; // done by another request
    sheet.insertColumnBefore(8);
    sheet.getRange(1, 8).setValue('Updated At');
    const lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      const values = sheet.getRange(2, 4, lastRow - 1, 3).getDisplayValues(); // D..F
      const updated = values.map(r => {
        const latest = timeKey(r[2]) > timeKey(r[0]) ? r[2] : r[0];
        return [latest ? "'" + latest : ''];
      });
      sheet.getRange(2, 8, lastRow - 1, 1).setValues(updated);
    }
    logEvent('layout_migrated', { rows: Math.max(0, lastRow - 1) });
  } finally {
    lock.releaseLock();
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Admin (password-protected) ---------- */

// Returns an error response for a missing/wrong password, or null when the password is correct
function checkAdminPassword(data) {
  const expected = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
  if (!expected) return json({ error: 'ADMIN_PASSWORD is not configured' });
  if (String(data.password || '') !== expected) {
    logEvent('admin_auth_failed', { action: data.action });
    Utilities.sleep(1500); // slow down password guessing
    return json({ ok: false, auth: false });
  }
  return null;
}

// Every guest row with wish, ticket pass id (column G note), last update (H) and check-in time (I)
function listGuests(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  // Columns A..I: ID | Full Name | Status | Responded At | Wish | Wished At | Ticket | Updated At | Checked In
  const values = sheet.getRange(2, 1, lastRow - 1, 9).getDisplayValues();
  const passIds = sheet.getRange(2, 7, lastRow - 1, 1).getNotes();
  return values
    .map((r, i) => ({
      id: r[0] || String(i + 1),
      row: i + 2,
      name: r[1],
      status: canonicalStatus(r[2]),
      rawStatus: r[2],
      respondedAt: r[3],
      wish: r[4],
      wishedAt: r[5],
      hasTicket: !!r[6],
      passId: passIds[i][0] || '',
      updatedAt: r[7],
      checkedInAt: r[8]
    }))
    .filter(g => g.name);
}

// Public: only name + wish text of guests who wrote a wish (no status, times or ticket data)
function publicWishes(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, 2, lastRow - 1, 4).getDisplayValues() // B..E: Full Name | Status | Responded At | Wish
    .map(r => ({ name: String(r[0]).trim(), message: String(r[3]).trim() }))
    .filter(w => w.name && w.message);
}

function handleAdminAuth(data) {
  const denied = checkAdminPassword(data);
  if (denied) return denied;
  const sheet = guestSheet();
  return json({ ok: true, guests: listGuests(sheet) });
}

// Guest row for check-in: by the pass id in their ticket QR (column G note), else by name
function findCheckInRow(sheet, data) {
  const passId = String(data.passId || '').replace(/[^A-Z0-9-]/gi, '').slice(0, 40);
  const lastRow = sheet.getLastRow();
  if (passId && lastRow >= 2) {
    const notes = sheet.getRange(2, 7, lastRow - 1, 1).getNotes();
    const i = notes.findIndex(n => n[0] === passId);
    if (i !== -1) return i + 2;
  }
  const name = cleanName(data.name);
  return name ? findGuestRow(sheet, name) : -1;
}

// Check a guest in at the ceremony
function handleCheckIn(data) {
  const denied = checkAdminPassword(data);
  if (denied) return denied;

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = guestSheet();
    const row = findCheckInRow(sheet, data);
    if (row === -1) {
      logEvent('checkin_not_found', { passId: data.passId || '', name: cleanName(data.name) });
      return json({ ok: false, error: 'Guest not found' });
    }

    const guestName = sheet.getRange(row, 2).getValue();
    const rawStatus = sheet.getRange(row, 3).getDisplayValue();
    if (canonicalStatus(rawStatus) !== 'Accepted') {
      logEvent('checkin_not_attending', { row: row, name: guestName, status: rawStatus });
      return json({ ok: false, error: 'Not attending', name: guestName, status: rawStatus });
    }

    const cell = sheet.getRange(row, COL_CHECKIN);
    const existing = cell.getDisplayValue();
    if (existing) {
      logEvent('checkin_repeat', { row: row, name: guestName, checkedInAt: existing });
      return json({ ok: true, already: true, name: guestName, checkedInAt: existing });
    }

    if (!sheet.getRange(1, COL_CHECKIN).getValue()) sheet.getRange(1, COL_CHECKIN).setValue('Checked In');
    cell.setValue(nowText());
    const checkedInAt = cell.getDisplayValue();
    logEvent('checkin_ok', { row: row, name: guestName, via: data.passId ? 'qr' : 'manual', checkedInAt: checkedInAt });
    return json({ ok: true, already: false, name: guestName, checkedInAt: checkedInAt });
  } finally {
    lock.releaseLock();
  }
}

// Undo a check-in (e.g. a test scan): clears the guest's Checked In cell
function handleUndoCheckIn(data) {
  const denied = checkAdminPassword(data);
  if (denied) return denied;

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = guestSheet();
    const row = findCheckInRow(sheet, data);
    if (row === -1) {
      logEvent('uncheckin_not_found', { passId: data.passId || '', name: cleanName(data.name) });
      return json({ ok: false, error: 'Guest not found' });
    }
    const cell = sheet.getRange(row, COL_CHECKIN);
    const previous = cell.getDisplayValue();
    cell.clearContent();
    const guestName = sheet.getRange(row, 2).getValue();
    logEvent('uncheckin_ok', { row: row, name: guestName, previous: previous });
    return json({ ok: true, name: guestName });
  } finally {
    lock.releaseLock();
  }
}

// Admin: swap a guest's Drive ticket for one in the current design
function handleRegenTicket(data) {
  const denied = checkAdminPassword(data);
  if (denied) return denied;
  const passId = String(data.passId || '').replace(/[^A-Z0-9-]/gi, '').slice(0, 40);
  const match = /^data:image\/(jpeg|png);base64,(.+)$/.exec(String(data.image || ''));
  if (!passId || !match || match[2].length > MAX_TICKET_BASE64) return json({ error: 'Invalid ticket' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = guestSheet();
    const row = findCheckInRow(sheet, { passId: passId });
    const cell = row === -1 ? null : sheet.getRange(row, 7);
    // Only replaces an existing ticket, never issues a new pass id
    if (!cell || cell.getNote() !== passId) return json({ error: 'Ticket not found' });

    const oldId = (/\/d\/([\w-]+)/.exec(String(cell.getValue())) || [])[1];
    cell.setValue(createTicketFile(sheet, row, passId, match).getUrl());
    if (oldId) {
      try { DriveApp.getFileById(oldId).setTrashed(true); } catch (e) { /* already gone */ }
    }
    logEvent('ticket_regenerated', { row: row, name: sheet.getRange(row, 2).getValue() });
    return json({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  let action = 'unknown';
  try {
    const data = JSON.parse(e.postData.contents);
    action = String(data.action || 'rsvp');
    ensureLayout(guestSheet());
    if (data.action === 'adminAuth') return handleAdminAuth(data);
    if (data.action === 'checkin') return handleCheckIn(data);
    if (data.action === 'uncheckin') return handleUndoCheckIn(data);
    if (data.action === 'regenTicket') return handleRegenTicket(data);
    if (data.action === 'wishes') return json({ ok: true, wishes: publicWishes(guestSheet()) });

    const name = cleanName(data.name);

    if (name.length < 2) return json({ error: 'Invalid name' });

    if (data.action === 'wish') return saveWish(name, cleanWish(data.message));
    if (data.action === 'ticket') return saveTicket(name, data.passId, data.image);

    if (!['Accepted', 'Declined'].includes(data.status)) return json({ error: 'Invalid status' });

    // Lock covers lookup + write so two guests submitting the same name can't create duplicates
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sheet = guestSheet();
      const row = findGuestRow(sheet, name);
      const now = nowText();

      if (row === -1) {
        const newRow = sheet.getLastRow() + 1;
        sheet.getRange(newRow, 1, 1, 4).setValues([[nextGuestId(sheet), safeCell(name), data.status, now]]);
        touchUpdated(sheet, newRow, now);
        return json({ saved: true, isNew: true, name: name });
      }

      // Duplicate name: keep the first response untouched, but let the guest continue (e.g. to send a wish).
      // passId of the ticket already on Drive (if any), so the page shows the same pass.
      touchUpdated(sheet, row, now);
      const passId = sheet.getRange(row, 7).getNote();
      return json({ saved: true, isNew: false, name: sheet.getRange(row, 2).getValue(), passId: passId || undefined });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'error', action: action, error: String(err), stack: err && err.stack }));
    return json({ error: String(err) });
  }
}

// Status for people who only sent a wish (from the starry-sky page) without ever RSVPing
const WISH_ONLY_STATUS = 'Wish only';

// A wish from a known guest is appended to their row; an unknown name gets a new "Wish only" row
function saveWish(name, message) {
  if (!message) return json({ error: 'Empty wish' });

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = guestSheet();
    const row = findGuestRow(sheet, name);
    if (row === -1) {
      const newRow = sheet.getLastRow() + 1;
      const now = nowText();
      // A..F: ID | Full Name | Status | Responded At | Wish | Wished At
      sheet.getRange(newRow, 1, 1, 6).setValues([[nextGuestId(sheet), safeCell(name), WISH_ONLY_STATUS, '', safeCell(message), now]]);
      touchUpdated(sheet, newRow, now);
      return json({ saved: true, isNew: true });
    }

    // Append to any earlier wish on this row instead of overwriting it
    const previous = String(sheet.getRange(row, 5).getValue() || '');
    // Same wish already at the end = a retried request whose first attempt was saved
    if (previous === message || previous.endsWith('\n\n' + message)) return json({ saved: true });
    const wish = previous ? (previous + '\n\n' + message).slice(0, MAX_WISHES_LENGTH) : message;
    const now = nowText();
    sheet.getRange(row, 5, 1, 2).setValues([[safeCell(wish), now]]);
    touchUpdated(sheet, row, now);
    return json({ saved: true });
  } finally {
    lock.releaseLock();
  }
}

const TICKET_FOLDER_NAME = 'Graduation Tickets';

// match = /^data:image\/(jpeg|png);base64,(.+)$/ result
function createTicketFile(sheet, row, passId, match) {
  const ext = match[1] === 'png' ? 'png' : 'jpg';
  const guest = String(sheet.getRange(row, 2).getValue()).replace(/[\\/:*?"<>|]/g, '');
  const fileName = (row - 1) + ' - ' + guest + ' - ' + passId + '.' + ext;
  const blob = Utilities.newBlob(Utilities.base64Decode(match[2]), 'image/' + match[1], fileName);
  return ticketFolder().createFile(blob);
}
const MAX_TICKET_BASE64 = 4 * 1024 * 1024; // ~3 MB image

function ticketFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('TICKET_FOLDER_ID');
  if (id) {
    try {
      const folder = DriveApp.getFolderById(id);
      if (!folder.isTrashed()) return folder;
    } catch (e) { /* folder deleted: create a new one below */ }
  }
  const folder = DriveApp.createFolder(TICKET_FOLDER_NAME);
  props.setProperty('TICKET_FOLDER_ID', folder.getId());
  return folder;
}

// Save the guest's ticket image to Drive once and link it in column G (passId kept as the cell note)
function saveTicket(name, passId, image) {
  passId = String(passId || '').replace(/[^A-Z0-9-]/gi, '').slice(0, 40);
  const match = /^data:image\/(jpeg|png);base64,(.+)$/.exec(String(image || ''));
  if (!passId || !match || match[2].length > MAX_TICKET_BASE64) return json({ error: 'Invalid ticket' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = guestSheet();
    const row = findGuestRow(sheet, name);
    if (row === -1) return json({ error: 'Guest not found' });
    if (canonicalStatus(sheet.getRange(row, 3).getDisplayValue()) !== 'Accepted') return json({ error: 'Not attending' });

    const cell = sheet.getRange(row, 7);
    // Already saved (earlier visit, other device, or a retried request): keep the first ticket
    if (cell.getValue()) return json({ saved: true, existed: true, passId: cell.getNote() });

    if (!sheet.getRange(1, 7).getValue()) sheet.getRange(1, 7).setValue('Ticket');

    cell.setValue(createTicketFile(sheet, row, passId, match).getUrl()).setNote(passId);
    return json({ saved: true, existed: false, passId: passId });
  } finally {
    lock.releaseLock();
  }
}
