/**
 * APEX SKILL RUN — Google Apps Script Intake & Approval Bridge
 *
 * Setup (5 steps inside your Apex Skill Run Google Sheet):
 * 1. Open Extensions → Apps Script inside your Apex Skill Run Google Sheet.
 *    Click "+" next to Files → Script → name it IntakeWebhook (keeps existing Code.gs intact),
 *    then paste this entire file into IntakeWebhook.gs and hit Save (Cmd/Ctrl+S).
 * 2. Open Project Settings (gear icon) → Script Properties and optionally add:
 *      - APPS_SCRIPT_SECRET   : ONLY set if relaying through server.ts (Cloud Run). Leave BLANK for direct GitHub Pages mode!
 *      - ADMIN_REFRESH_TOKEN  : optional (only for server.ts cache busting on approval)
 *      - SITE_ORIGIN          : optional API server origin (default: https://apexskillrun.com)
 *      - ADMIN_NOTIFY_EMAIL   : optional email for instant submission pings (100/day free Gmail cap)
 *      - DISCORD_WEBHOOK_URL  : optional Discord webhook URL for instant pings (no daily cap)
 * 3. Select "verifySetup" in the toolbar dropdown and click Run to verify sheet binding & tabs.
 * 4. Click Deploy → New deployment → Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 *    Copy the Web App URL into GitHub Secrets as VITE_APPS_SCRIPT_WEBHOOK_URL (zero-server mode)
 *    or into your server environment as APPS_SCRIPT_WEBHOOK_URL (Cloud Run mode).
 * 5. For instant live refresh when you approve from desktop OR the Sheets mobile app:
 *    Triggers (clock icon) → Add Trigger:
 *      - Function: onApprovalEdit
 *      - Event source: From spreadsheet
 *      - Event type: On edit
 * 6. Optional Rejection Reason column: Add a column header named "Review Note" (Col Q) in
 *    LIVE FEED. When you reject a row (❌ in Col E), type a short reason in Review Note
 *    (e.g. "Landing cut off") so the athlete sees why inside the app.
 * 7. Note on top-insertion: Make sure row 2 (the first data row) of LIVE FEED does not
 *    contain an ARRAYFORMULA that would shift down on insert. If you use ARRAYFORMULAs,
 *    place them in the header row itself (e.g. ={"Country"; ARRAYFORMULA(...)}).
 */

var EXPECTED_SPREADSHEET_ID = "19qI0mQJc4iW_tz-OycA1atgAM4qMzrS_diChMAbrobo";
var LIVE_SHEET_GID = 623600169;
var SETS_SHEET_GID = 1961325686;
var MENS_SHEET_GID = 595214914;
var WOMENS_SHEET_GID = 566627843;
var LIVE_SHEET_NAME = "LIVE FEED";
var SETS_SHEET_NAME = "CHALLENGE STATS";

function getSheetByIdOrName_(ss, gid, fallbackName) {
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getSheetId() === gid) return sheets[i];
  }
  var targetLower = String(fallbackName || "").trim().toLowerCase();
  for (var j = 0; j < sheets.length; j++) {
    if (String(sheets[j].getName() || "").trim().toLowerCase() === targetLower) {
      return sheets[j];
    }
  }
  return null;
}

function getProp_(key, fallback) {
  var val = PropertiesService.getScriptProperties().getProperty(key);
  return val && String(val).trim() ? String(val).trim() : (fallback || "");
}

function sanitizeCell_(val, maxLen) {
  if (val === null || val === undefined) return "";
  var s = String(val)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  if (/^[=+\-@]/.test(s)) return "'" + s;
  return s;
}

function findHeaderRow_(sheet, matchColIndex, matchLower) {
  var maxScan = Math.min(12, Math.max(1, sheet.getLastRow()));
  var colVals = sheet.getRange(1, matchColIndex, maxScan, 1).getDisplayValues();
  for (var i = 0; i < colVals.length; i++) {
    if (String(colVals[i][0] || "").trim().toLowerCase() === matchLower) {
      return i + 1;
    }
  }
  return 1;
}

function hasExistingSendId_(sheet, headerRow, sendId) {
  if (!sendId) return false;
  var lastRow = sheet.getLastRow();
  if (lastRow <= headerRow) return false;
  // Column N (14) is Send ID in LIVE FEED
  var vals = sheet
    .getRange(headerRow + 1, 14, lastRow - headerRow, 1)
    .getDisplayValues();
  var target = String(sendId).trim().toUpperCase();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim().toUpperCase() === target) return true;
  }
  return false;
}

function insertAtTopOfLiveFeed_(sheet, rowValues) {
  var headerRow = findHeaderRow_(sheet, 2, "date"); // Col B = "Date"
  var targetRow = headerRow + 1;

  sheet.insertRowAfter(headerRow);

  // Copy formatting & data validation from the existing top data row below it
  // (avoids inheriting bold header formatting)
  var lastCol = Math.max(rowValues.length, sheet.getLastColumn());
  if (sheet.getLastRow() >= targetRow + 1) {
    var templateRange = sheet.getRange(targetRow + 1, 1, 1, lastCol);
    var destRange = sheet.getRange(targetRow, 1, 1, lastCol);
    templateRange.copyTo(destRange, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    templateRange.copyTo(destRange, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  }

  sheet.getRange(targetRow, 1, 1, rowValues.length).setValues([rowValues]);
  return targetRow;
}

function computeNextCityChallengeName_(setsSheet, city) {
  var cleanCity = String(city || "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .toUpperCase();
  if (!cleanCity) return "NEW CHALLENGE";

  var headerRow = findHeaderRow_(setsSheet, 3, "course"); // Col C = "Course"
  var lastRow = setsSheet.getLastRow();
  var maxNum = 0;
  var escaped = cleanCity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  var regex = new RegExp("^" + escaped + "\\s+(\\d+)$", "i");

  if (lastRow > headerRow) {
    var names = setsSheet
      .getRange(headerRow + 1, 3, lastRow - headerRow, 1)
      .getDisplayValues();
    for (var i = 0; i < names.length; i++) {
      var m = String(names[i][0] || "").trim().match(regex);
      if (m && m[1]) {
        var n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
    }
  }
  return cleanCity + " " + (maxNum + 1);
}

function notifyAdmin_(subject, message) {
  var discordUrl = getProp_("DISCORD_WEBHOOK_URL", "");
  if (discordUrl) {
    try {
      UrlFetchApp.fetch(discordUrl, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({ content: "**" + subject + "**\n" + message }),
        muteHttpExceptions: true,
      });
    } catch (_err) {
      // ignore webhook notification failure
    }
  }

  var email = getProp_("ADMIN_NOTIFY_EMAIL", "");
  if (email) {
    try {
      MailApp.sendEmail(email, subject, message);
    } catch (_err) {
      // ignore Gmail quota failure
    }
  }
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function normalizeKey_(str) {
  var raw = String(str || "");
  if (typeof raw.normalize === "function") {
    raw = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isKnownRosterPlayer_(ss, playerName) {
  var target = normalizeKey_(playerName);
  if (!target) return true;

  var cacheKey = "asr_roster_keys_v1";
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var cached = cache.get(cacheKey);
    if (cached) {
      return cached.indexOf("|" + target + "|") !== -1;
    }
  } catch (_err) {
    cache = null;
  }

  var seen = {};
  var keys = [];
  var gids = [MENS_SHEET_GID, WOMENS_SHEET_GID];
  for (var g = 0; g < gids.length; g++) {
    var sheet = getSheetByIdOrName_(ss, gids[g], g === 0 ? "MENS" : "WOMENS");
    if (!sheet) continue;
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) continue;
    // Scan first 5 columns to locate player names regardless of spacer/rank columns
    var maxCols = Math.min(5, sheet.getLastColumn());
    var vals = sheet.getRange(2, 1, lastRow - 1, maxCols).getDisplayValues();
    for (var r = 0; r < vals.length; r++) {
      for (var c = 0; c < vals[r].length; c++) {
        var norm = normalizeKey_(vals[r][c]);
        if (norm && !seen[norm]) {
          seen[norm] = true;
          keys.push(norm);
        }
      }
    }
  }

  if (cache && keys.length > 0) {
    try {
      var serialized = "|" + keys.join("|") + "|";
      // Apps Script CacheService has a 100KB per-value cap
      if (serialized.length < 90000) {
        cache.put(cacheKey, serialized, 600);
      }
    } catch (_err) {
      // ignore cache put errors
    }
  }

  return Boolean(seen[target]);
}

function isAllowedVideoUrl_(rawUrl) {
  var u = String(rawUrl || "").trim();
  if (!/^https:\/\//i.test(u) || u.length > 500) return false;
  var hostMatch = u.match(/^https:\/\/([^/?#]+)/i);
  if (!hostMatch || !hostMatch[1]) return false;
  var host = hostMatch[1].toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  if (
    host === "youtube.com" ||
    host === "youtu.be" ||
    host === "youtube-nocookie.com" ||
    host === "vimeo.com" ||
    host === "player.vimeo.com" ||
    host === "instagram.com" ||
    host === "drive.google.com"
  ) {
    return true;
  }

  // Optional direct-upload public origin (e.g., Cloudflare R2 custom domain)
  var uploadOrigin = getProp_("UPLOAD_PUBLIC_ORIGIN", "").replace(/\/+$/, "").toLowerCase();
  if (uploadOrigin && /^https:\/\//i.test(uploadOrigin)) {
    var lowerUrl = u.toLowerCase();
    if (
      lowerUrl.indexOf(uploadOrigin + "/") === 0 &&
      /\.(mp4|mov|webm|m4v)(\?.*)?$/i.test(lowerUrl)
    ) {
      return true;
    }
  }

  return false;
}

function checkGlobalRateLimit_() {
  try {
    var cache = CacheService.getScriptCache();
    var bucket = "asr_rl_" + Math.floor(Date.now() / (10 * 60 * 1000));
    var count = parseInt(cache.get(bucket) || "0", 10);
    if (count >= 25) return false;
    cache.put(bucket, String(count + 1), 660);
    return true;
  } catch (_err) {
    return true;
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(12000)) {
    return jsonResponse_({ status: "error", message: "Sheet busy. Retry in a moment." });
  }
  var lockHeld = true;

  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");

    // Silent honeypot trap for bots
    if (payload.website && String(payload.website).trim()) {
      return jsonResponse_({
        status: "ok",
        sendId: sanitizeCell_(payload.sendId, 24) || "SND-OK",
        challengeName: sanitizeCell_(payload.challenge, 100),
      });
    }

    var expectedSecret = getProp_("APPS_SCRIPT_SECRET", "");
    if (expectedSecret && String(payload.secret || "") !== expectedSecret) {
      return jsonResponse_({ status: "error", message: "Unauthorized" });
    }

    // Direct-browser safeguard: throttle bursts & validate video host before touching Sheet
    if (!expectedSecret) {
      if (!checkGlobalRateLimit_()) {
        return jsonResponse_({
          status: "error",
          message: "Submission queue is busy. Wait a couple minutes and try again.",
        });
      }
      if (!isAllowedVideoUrl_(payload.videoUrl)) {
        return jsonResponse_({
          status: "error",
          message: "Use a valid YouTube, Instagram, Vimeo, or Google Drive link.",
        });
      }
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var feed = getSheetByIdOrName_(ss, LIVE_SHEET_GID, LIVE_SHEET_NAME);
    if (!feed) {
      return jsonResponse_({
        status: "error",
        message: "Sheet tab '" + LIVE_SHEET_NAME + "' (gid=" + LIVE_SHEET_GID + ") not found.",
      });
    }

    var sendId = sanitizeCell_(payload.sendId, 24).toUpperCase();
    var feedHeaderRow = findHeaderRow_(feed, 2, "date");

    // Idempotent duplicate protection (retry-safe)
    if (sendId && hasExistingSendId_(feed, feedHeaderRow, sendId)) {
      return jsonResponse_({
        status: "ok",
        duplicate: true,
        sendId: sendId,
        challengeName: sanitizeCell_(payload.challenge || payload.fallbackChallengeName, 100),
      });
    }

    var submissionType = String(payload.submissionType || "send").toLowerCase();
    var assignedChallengeName = sanitizeCell_(payload.challenge, 100).toUpperCase();

    // 1. New Challenge: insert pending row into CHALLENGE STATS (Cols A–R)
    if (submissionType === "new_challenge") {
      var sets = getSheetByIdOrName_(ss, SETS_SHEET_GID, SETS_SHEET_NAME);
      if (!sets) {
        return jsonResponse_({
          status: "error",
          message: "Sheet tab '" + SETS_SHEET_NAME + "' (gid=" + SETS_SHEET_GID + ") not found.",
        });
      }

      assignedChallengeName = computeNextCityChallengeName_(sets, payload.city);

      sets.appendRow([
        "",                                          // A: blank spacer
        "",                                          // B: # (assign on approval)
        assignedChallengeName,                       // C: Course
        sanitizeCell_(payload.description, 260),     // D: Description
        sanitizeCell_(payload.proposedLvl, 10),      // E: Points (proposed LVL 1-100)
        sanitizeCell_(payload.type, 40),             // F: Type
        sanitizeCell_(payload.textures, 120),        // G: Textures
        sanitizeCell_(payload.city, 60),             // H: City
        sanitizeCell_(payload.state, 60),            // I: State/Province
        sanitizeCell_(payload.country, 60),          // J: Country
        sanitizeCell_(payload.flag, 12),             // K: Flag
        String(payload.coordinates || "").trim(),    // L: Coordinates (validated numeric lat, lng)
        sanitizeCell_(payload.googleMapsUrl, 220),   // M: Google Maps
        sanitizeCell_(payload.date, 20),             // N: Date set
        sanitizeCell_(payload.leadSetters, 120),     // O: Leads
        sanitizeCell_(payload.assistantSetters, 120),// P: Assistants
        "PENDING",                                   // Q: All-time? (flip to YES to publish)
        "PENDING",                                   // R: 2026? (flip to YES to publish)
      ]);
    }

    // 2. Insert Send row at the very top of LIVE FEED (Cols A–P)
    var liveRow = [
      "",                                            // A: blank spacer
      sanitizeCell_(payload.date, 20),               // B: Date (YYYY-MM-DD)
      assignedChallengeName,                         // C: Challenge
      sanitizeCell_(payload.player, 80),             // D: Player
      "⏳",                                          // E: ✅ / ❌ (Admin flips to ✅ or ❌)
      sanitizeCell_(payload.division, 4),            // F: Division (M / F)
      sanitizeCell_(payload.event, 40),              // G: Event
      String(payload.videoUrl || "").trim(),         // H: Video proof
      sanitizeCell_(payload.filmer, 80),             // I: Filmer
      sanitizeCell_(payload.camera, 60),             // J: Camera
      sanitizeCell_(payload.shoes, 60),              // K: Shoes
      "",                                            // L: Challenge ID
      "",                                            // M: Player ID
      sendId,                                        // N: Send ID
      sanitizeCell_(payload.country, 60),            // O: Country
      sanitizeCell_(payload.flag, 12),               // P: 🏴
      "",                                            // Q: Review Note (optional admin rejection reason)
    ];
    insertAtTopOfLiveFeed_(feed, liveRow);

    // Compute roster lookup & sheet URL before releasing the write lock
    var sheetUrl = ss.getUrl();
    var submittedPlayer = sanitizeCell_(payload.player, 80);
    var isNewPlayer = submittedPlayer && !isKnownRosterPlayer_(ss, submittedPlayer);
    var newPlayerFlag = isNewPlayer
      ? "\n⚠️ NEW PLAYER — add '" + submittedPlayer + "' (" + sanitizeCell_(payload.division, 4) + ") to MENS/WOMENS roster"
      : "";

    // Release Sheet lock BEFORE external Discord/Gmail calls so slow webhooks never block concurrent jam submissions
    lock.releaseLock();
    lockHeld = false;

    if (submissionType === "new_challenge") {
      notifyAdmin_(
        "ASR New Challenge Queued: " + assignedChallengeName,
        "ID: " + sendId +
          "\nLead Setter(s): " + sanitizeCell_(payload.leadSetters, 120) +
          "\n1st Send Player: " + submittedPlayer +
          newPlayerFlag +
          "\nLocation: " + sanitizeCell_(payload.city, 60) + ", " + sanitizeCell_(payload.country, 60) +
          "\nProposed LVL: " + sanitizeCell_(payload.proposedLvl, 10) +
          "\nVideo: " + String(payload.videoUrl || "") +
          "\nSheet: " + sheetUrl
      );
    } else {
      notifyAdmin_(
        "ASR Send Queued: " + submittedPlayer + " — " + assignedChallengeName,
        "ID: " + sendId +
          newPlayerFlag +
          "\nDate: " + sanitizeCell_(payload.date, 20) +
          "\nVideo: " + String(payload.videoUrl || "") +
          "\nSheet: " + sheetUrl
      );
    }

    return jsonResponse_({
      status: "ok",
      sendId: sendId,
      challengeName: assignedChallengeName,
    });
  } catch (err) {
    return jsonResponse_({
      status: "error",
      message: err && err.message ? String(err.message) : String(err),
    });
  } finally {
    if (lockHeld) {
      lock.releaseLock();
    }
  }
}

/**
 * Installable On-Edit Trigger:
 * Automatically busts the live server snapshot cache (/api/snapshot?refresh=1)
 * the moment an admin approves a Send (✅ in LIVE FEED Col E) or publishes a
 * Challenge (YES in CHALLENGE STATS Col Q or R) from desktop OR mobile Sheets.
 */
function onApprovalEdit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var sheetId = sheet.getSheetId();
  var nameLower = String(sheet.getName() || "").trim().toLowerCase();
  var col = e.range.getColumn();
  var val = String(e.value || e.range.getDisplayValue() || "").trim().toUpperCase();

  var isLiveSheet = sheetId === LIVE_SHEET_GID || nameLower === LIVE_SHEET_NAME.toLowerCase();
  var isSetsSheet = sheetId === SETS_SHEET_GID || nameLower === SETS_SHEET_NAME.toLowerCase();

  var shouldRefresh = false;
  if (isLiveSheet && col === 5 && (val.indexOf("✅") !== -1 || val.indexOf("❌") !== -1)) {
    shouldRefresh = true;
  } else if (isSetsSheet && (col === 17 || col === 18) && (val === "YES" || val === "TRUE")) {
    shouldRefresh = true;
  }

  if (!shouldRefresh) return;

  var origin = getProp_("SITE_ORIGIN", "https://apexskillrun.com").replace(/\/+$/, "");
  var token = getProp_("ADMIN_REFRESH_TOKEN", "");
  var headers = token ? { Authorization: "Bearer " + token } : {};

  try {
    UrlFetchApp.fetch(origin + "/api/snapshot?refresh=1", {
      method: "get",
      headers: headers,
      muteHttpExceptions: true,
    });
  } catch (_err) {
    // non-fatal; snapshot refreshes on normal TTL
  }
}

/**
 * Read-only self-check. Select "verifySetup" in the Apps Script toolbar and click Run
 * BEFORE deploying to confirm you are inside the right workbook, tabs resolve, and
 * APPS_SCRIPT_SECRET is configured.
 */
function verifySetup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ssId = ss.getId();
  var isExpectedWorkbook = ssId === EXPECTED_SPREADSHEET_ID;
  var feed = getSheetByIdOrName_(ss, LIVE_SHEET_GID, LIVE_SHEET_NAME);
  var sets = getSheetByIdOrName_(ss, SETS_SHEET_GID, SETS_SHEET_NAME);
  var secretConfigured = Boolean(getProp_("APPS_SCRIPT_SECRET", ""));

  Logger.log("Workbook Name: " + ss.getName());
  Logger.log("Workbook ID: " + ssId + (isExpectedWorkbook ? " (OK: matches Apex Skill Run)" : " (WARNING: does NOT match expected Apex Skill Run ID " + EXPECTED_SPREADSHEET_ID + ")"));
  Logger.log("LIVE tab: " + (feed ? "'" + feed.getName() + "' (gid=" + feed.getSheetId() + ", headerRow=" + findHeaderRow_(feed, 2, "date") + ")" : "NOT FOUND"));
  Logger.log("SETS tab: " + (sets ? "'" + sets.getName() + "' (gid=" + sets.getSheetId() + ", headerRow=" + findHeaderRow_(sets, 3, "course") + ")" : "NOT FOUND"));
  if (feed) {
    var liveHeaderRow = findHeaderRow_(feed, 2, "date");
    var colQ = String(feed.getRange(liveHeaderRow, 17).getDisplayValue() || "").trim();
    Logger.log("LIVE tab Col Q header: " + (colQ ? "'" + colQ + "'" : "(empty — add 'Review Note' to surface rejection reasons in-app)"));
  }
  Logger.log("APPS_SCRIPT_SECRET set: " + (secretConfigured ? "YES" : "NO — add it in Project Settings → Script Properties"));
}

/**
 * Optional 1-click setup helper: adds mobile-friendly approval dropdowns
 * (⏳ / ✅ / ❌ on LIVE FEED Col E, and PENDING / YES / NO on CHALLENGE STATS Cols Q–R).
 * Uses setAllowInvalid(true) so existing values are never rejected.
 */
function applyApprovalDropdowns() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var feed = getSheetByIdOrName_(ss, LIVE_SHEET_GID, LIVE_SHEET_NAME);
  if (feed) {
    var feedHeaderRow = findHeaderRow_(feed, 2, "date");
    var feedRows = Math.max(500, feed.getMaxRows() - feedHeaderRow);
    var feedRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(["⏳", "✅", "❌"], true)
      .setAllowInvalid(true)
      .build();
    feed.getRange(feedHeaderRow + 1, 5, feedRows, 1).setDataValidation(feedRule);
    Logger.log("Applied ⏳/✅/❌ dropdown to " + feed.getName() + " Col E.");
  }

  var sets = getSheetByIdOrName_(ss, SETS_SHEET_GID, SETS_SHEET_NAME);
  if (sets) {
    var setsHeaderRow = findHeaderRow_(sets, 3, "course");
    var setsRows = Math.max(250, sets.getMaxRows() - setsHeaderRow);
    var setsRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(["PENDING", "YES", "NO"], true)
      .setAllowInvalid(true)
      .build();
    sets.getRange(setsHeaderRow + 1, 17, setsRows, 2).setDataValidation(setsRule);
    Logger.log("Applied PENDING/YES/NO dropdown to " + sets.getName() + " Cols Q–R.");
  }
}
