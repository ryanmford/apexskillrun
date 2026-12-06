/**
 * APEX SKILL RUN — Google Apps Script Intake & Single-Action Approval Bridge
 *
 * Setup (5 steps inside your Apex Skill Run Google Sheet):
 * 1. Open Extensions → Apps Script inside your Apex Skill Run Google Sheet.
 *    Open IntakeWebhook.gs (or create "+" → Script → IntakeWebhook), paste this
 *    entire file, and hit Save (Cmd/Ctrl+S).
 * 2. Open Project Settings (gear icon) → Script Properties and optionally add:
 *      - APPS_SCRIPT_SECRET   : ONLY set if relaying through server.ts (Cloud Run / Render). Leave BLANK for direct GitHub Pages mode!
 *      - ADMIN_REFRESH_TOKEN  : optional (for server.ts cache busting on approval)
 *      - SITE_ORIGIN          : optional API server origin (default: https://apexskillrun.com)
 *      - ADMIN_NOTIFY_EMAIL   : optional email for instant submission pings (100/day free Gmail cap)
 *      - DISCORD_WEBHOOK_URL  : optional Discord webhook URL for instant pings (no daily cap)
 * 3. Select "verifySetup" in the toolbar dropdown and click Run to verify sheet binding & tabs.
 * 4. Click Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy
 *    (or New deployment → Web app → Execute as: Me, Who has access: Anyone).
 * 5. Installable On-Edit Trigger (powers single-action Challenge approval + instant cache refresh):
 *    Triggers (clock icon) → Add Trigger:
 *      - Function: onApprovalEdit
 *      - Event source: From spreadsheet
 *      - Event type: On edit
 *
 * How Approvals Work:
 * - Repeat Sends on existing Challenges: flip LIVE FEED Col E from ⏳ → ✅ (or ❌ + optional Review Note in Col Q).
 * - Brand-New Challenges (CHL-*): review the amber-highlighted PENDING row right below your last
 *   real challenge in CHALLENGE STATS (check pin, LVL, rules), then flip Col Q (All-time?) to YES.
 *   The script automatically assigns the next sequential # and CITY N name (ignoring test/rejected rows),
 *   syncs the final name + ✅ into LIVE FEED, clears the highlight, and refreshes the live app!
 */

var EXPECTED_SPREADSHEET_ID = "19qI0mQJc4iW_tz-OycA1atgAM4qMzrS_diChMAbrobo";
var LIVE_SHEET_GID = 623600169;
var SETS_SHEET_GID = 1961325686;
var MENS_SHEET_GID = 595214914;
var WOMENS_SHEET_GID = 566627843;
var LIVE_SHEET_NAME = "LIVE FEED";
var SETS_SHEET_NAME = "CHALLENGE STATS";
var PENDING_ROW_BG = "#FEF3C7";
var DEFAULT_SETS_SEND_ID_COL = 21; // Column U (immediately after Col T: Sponsor link)

var US_CA_REGION_MAP_ = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri",
  MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio",
  OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
  VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  DC: "District of Columbia",
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick",
  NL: "Newfoundland and Labrador", NS: "Nova Scotia", NT: "Northwest Territories",
  NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec",
  SK: "Saskatchewan", YT: "Yukon",
};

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

function toSmartTitleCase_(raw) {
  var s = String(raw || "").trim();
  if (!s) return "";
  var hasLower = /[a-z]/.test(s);
  var hasUpper = /[A-Z]/.test(s);
  // Preserve intentional mixed casing like "McLean" or "Joinville-le-Pont"
  if (hasLower && hasUpper) return s;
  return s.toLowerCase().replace(/(^|[\s\-'/])([a-z\u00c0-\u024f])/g, function (_m, sep, ch) {
    return sep + ch.toUpperCase();
  });
}

function normalizeLocationFields_(city, state, country) {
  var cleanCity = toSmartTitleCase_(sanitizeCell_(city, 60));
  var rawState = sanitizeCell_(state, 60);
  var cleanState = rawState;
  if (rawState) {
    var upperState = rawState.toUpperCase();
    if (US_CA_REGION_MAP_[upperState]) {
      cleanState = US_CA_REGION_MAP_[upperState];
    } else {
      cleanState = toSmartTitleCase_(rawState);
    }
  }
  var rawCountry = sanitizeCell_(country, 60);
  var cleanCountry = rawCountry;
  if (rawCountry) {
    var upperCountry = rawCountry.toUpperCase();
    if (
      upperCountry === "USA" ||
      upperCountry === "US" ||
      upperCountry === "UNITED STATES" ||
      upperCountry === "UNITED STATES OF AMERICA"
    ) {
      cleanCountry = "USA";
    } else if (upperCountry === "UK" || upperCountry === "UNITED KINGDOM") {
      cleanCountry = "UK";
    } else if (upperCountry === "UAE") {
      cleanCountry = "UAE";
    } else {
      cleanCountry = toSmartTitleCase_(rawCountry);
    }
  }
  return {
    city: cleanCity,
    state: cleanState,
    country: cleanCountry,
  };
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

function findChallengeSendIdCol_(setsSheet, headerRow, createIfMissing) {
  var scanCols = Math.max(DEFAULT_SETS_SEND_ID_COL, setsSheet.getLastColumn());
  var headerVals = setsSheet.getRange(headerRow, 1, 1, scanCols).getDisplayValues()[0];
  for (var c = 0; c < headerVals.length; c++) {
    var h = String(headerVals[c] || "").trim().toLowerCase();
    if (h === "send id" || h === "submission id") {
      return c + 1;
    }
  }
  if (!createIfMissing) return DEFAULT_SETS_SEND_ID_COL;
  var targetCol = DEFAULT_SETS_SEND_ID_COL;
  if (targetCol <= headerVals.length && String(headerVals[targetCol - 1] || "").trim()) {
    targetCol = headerVals.length + 1;
  }
  setsSheet.getRange(headerRow, targetCol).setValue("Send ID");
  return targetCol;
}

function isApprovedDivisionFlag_(val) {
  var s = String(val || "").trim().toUpperCase();
  return s === "YES" || s === "TRUE";
}

function isRejectedDivisionFlag_(val) {
  var s = String(val || "").trim().toUpperCase();
  return s === "NO" || s === "FALSE" || s === "REJECTED";
}

function isProvisionalChallengeName_(name) {
  var s = String(name || "").trim();
  if (!s) return true;
  return /\(PENDING\)$/i.test(s) || /#\?$/i.test(s);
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

/**
 * Inserts a new PENDING challenge row immediately below the last populated Course (Col C)
 * in CHALLENGE STATS — never trapped below blank pre-numbered placeholder rows (#103..#110).
 */
function insertIntoChallengeStats_(setsSheet, rowValues, sendId) {
  var headerRow = findHeaderRow_(setsSheet, 3, "course"); // Col C = "Course"
  var sendIdCol = findChallengeSendIdCol_(setsSheet, headerRow, true);
  var lastSheetRow = setsSheet.getLastRow();
  var lastPopulatedCourseRow = headerRow;

  if (lastSheetRow > headerRow) {
    var courseColVals = setsSheet
      .getRange(headerRow + 1, 3, lastSheetRow - headerRow, 1)
      .getDisplayValues();
    for (var i = courseColVals.length - 1; i >= 0; i--) {
      if (String(courseColVals[i][0] || "").trim()) {
        lastPopulatedCourseRow = headerRow + 1 + i;
        break;
      }
    }
  }

  var targetRow = lastPopulatedCourseRow + 1;
  var canReuseRow = false;

  if (targetRow <= setsSheet.getMaxRows()) {
    // Reuse an empty pre-numbered placeholder row (only Col B "#" filled, Cols C..T empty)
    var probeWidth = Math.max(18, rowValues.length - 2);
    var probeVals = setsSheet.getRange(targetRow, 3, 1, probeWidth).getDisplayValues()[0];
    var hasAnyData = false;
    for (var p = 0; p < probeVals.length; p++) {
      if (String(probeVals[p] || "").trim()) {
        hasAnyData = true;
        break;
      }
    }
    canReuseRow = !hasAnyData;
  }

  if (!canReuseRow) {
    setsSheet.insertRowAfter(lastPopulatedCourseRow);
  }

  if (lastPopulatedCourseRow > headerRow) {
    var formatWidth = Math.max(rowValues.length, sendIdCol);
    var templateRange = setsSheet.getRange(lastPopulatedCourseRow, 1, 1, formatWidth);
    var destRange = setsSheet.getRange(targetRow, 1, 1, formatWidth);
    templateRange.copyTo(destRange, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    templateRange.copyTo(destRange, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  }

  setsSheet.getRange(targetRow, 1, 1, rowValues.length).setValues([rowValues]);
  if (sendId) {
    setsSheet.getRange(targetRow, sendIdCol).setValue(sendId);
  }
  // Highlight pending row across Cols B–R so it stands out unmistakably until approved
  setsSheet.getRange(targetRow, 2, 1, 17).setBackground(PENDING_ROW_BG);
  return targetRow;
}

/**
 * Computes the next sequential `<CITY> <N>` strictly from APPROVED challenges
 * (All-time? or 2026? === YES/TRUE) so test/pending/rejected rows never pollute numbering.
 */
function computeNextApprovedCityChallengeName_(setsSheet, city, excludeRow) {
  var cleanCity = String(city || "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .toUpperCase();
  if (!cleanCity) return "NEW CHALLENGE";

  var headerRow = findHeaderRow_(setsSheet, 3, "course");
  var lastRow = setsSheet.getLastRow();
  var maxNum = 0;
  var escaped = cleanCity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  var regex = new RegExp("^" + escaped + "\\s+(\\d+)$", "i");

  if (lastRow > headerRow) {
    // Read Cols C (3) through R (18): offset 0 = Course, offset 14 = All-time?, offset 15 = 2026?
    var vals = setsSheet
      .getRange(headerRow + 1, 3, lastRow - headerRow, 16)
      .getDisplayValues();
    for (var i = 0; i < vals.length; i++) {
      var rowNum = headerRow + 1 + i;
      if (excludeRow && rowNum === excludeRow) continue;
      var course = String(vals[i][0] || "").trim();
      if (!course) continue;
      if (!isApprovedDivisionFlag_(vals[i][14]) && !isApprovedDivisionFlag_(vals[i][15])) {
        continue;
      }
      var m = course.match(regex);
      if (m && m[1]) {
        var n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
    }
  }
  return cleanCity + " " + (maxNum + 1);
}

/**
 * Computes the next sequential integer `#` (Col B) strictly from rows with a real Course
 * AND approved status, ignoring blank pre-numbered template rows.
 */
function computeNextApprovedChallengeNumber_(setsSheet, excludeRow) {
  var headerRow = findHeaderRow_(setsSheet, 3, "course");
  var lastRow = setsSheet.getLastRow();
  var maxNum = 0;

  if (lastRow > headerRow) {
    // Read Cols B (2) through R (18): 0 = #, 1 = Course, 15 = All-time?, 16 = 2026?
    var vals = setsSheet
      .getRange(headerRow + 1, 2, lastRow - headerRow, 17)
      .getDisplayValues();
    for (var i = 0; i < vals.length; i++) {
      var rowNum = headerRow + 1 + i;
      if (excludeRow && rowNum === excludeRow) continue;
      var course = String(vals[i][1] || "").trim();
      if (!course) continue;
      if (!isApprovedDivisionFlag_(vals[i][15]) && !isApprovedDivisionFlag_(vals[i][16])) {
        continue;
      }
      var n = parseInt(String(vals[i][0] || "").trim(), 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

function findLiveFeedRowBySendIdOrCourse_(feedSheet, sendId, fallbackCourseName) {
  var headerRow = findHeaderRow_(feedSheet, 2, "date");
  var lastRow = feedSheet.getLastRow();
  if (lastRow <= headerRow) return -1;

  var targetId = String(sendId || "").trim().toUpperCase();
  var targetCourse = String(fallbackCourseName || "").trim().toUpperCase();
  // Cols C (3) through N (14): 0 = Challenge, 2 = Status (✅/❌/⏳), 11 = Send ID
  var vals = feedSheet
    .getRange(headerRow + 1, 3, lastRow - headerRow, 12)
    .getDisplayValues();

  if (targetId) {
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][11] || "").trim().toUpperCase() === targetId) {
        return headerRow + 1 + i;
      }
    }
  }

  if (targetCourse) {
    for (var j = 0; j < vals.length; j++) {
      var cName = String(vals[j][0] || "").trim().toUpperCase();
      var status = String(vals[j][2] || "").trim();
      var rowSendId = String(vals[j][11] || "").trim().toUpperCase();
      if (cName === targetCourse && (status === "⏳" || rowSendId.indexOf("CHL-") === 0)) {
        return headerRow + 1 + j;
      }
    }
  }
  return -1;
}

function findChallengeRowBySendIdOrCourse_(setsSheet, sendId, fallbackCourseName) {
  var headerRow = findHeaderRow_(setsSheet, 3, "course");
  var lastRow = setsSheet.getLastRow();
  if (lastRow <= headerRow) return -1;

  var targetId = String(sendId || "").trim().toUpperCase();
  var targetCourse = String(fallbackCourseName || "").trim().toUpperCase();
  var sendIdCol = findChallengeSendIdCol_(setsSheet, headerRow, false);

  if (targetId && sendIdCol <= setsSheet.getLastColumn()) {
    var idVals = setsSheet
      .getRange(headerRow + 1, sendIdCol, lastRow - headerRow, 1)
      .getDisplayValues();
    for (var i = 0; i < idVals.length; i++) {
      if (String(idVals[i][0] || "").trim().toUpperCase() === targetId) {
        return headerRow + 1 + i;
      }
    }
  }

  if (targetCourse) {
    var courseVals = setsSheet
      .getRange(headerRow + 1, 3, lastRow - headerRow, 1)
      .getDisplayValues();
    for (var j = courseVals.length - 1; j >= 0; j--) {
      if (String(courseVals[j][0] || "").trim().toUpperCase() === targetCourse) {
        return headerRow + 1 + j;
      }
    }
  }
  return -1;
}

function bustSnapshotCache_() {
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
    var insertedSetsRow = -1;
    var suggestedFinalName = "";
    var normLoc = normalizeLocationFields_(payload.city, payload.state, payload.country);

    // 1. New Challenge: insert amber PENDING row immediately below last real Course in CHALLENGE STATS
    if (submissionType === "new_challenge") {
      var sets = getSheetByIdOrName_(ss, SETS_SHEET_GID, SETS_SHEET_NAME);
      if (!sets) {
        return jsonResponse_({
          status: "error",
          message: "Sheet tab '" + SETS_SHEET_NAME + "' (gid=" + SETS_SHEET_GID + ") not found.",
        });
      }

      var upperCity = (normLoc.city || "NEW CHALLENGE").toUpperCase();
      // Provisional name on intake — final sequential number is assigned on approval so test/rejected rows never create gaps
      assignedChallengeName = upperCity + " (PENDING)";
      suggestedFinalName = computeNextApprovedCityChallengeName_(sets, normLoc.city, -1);

      insertedSetsRow = insertIntoChallengeStats_(
        sets,
        [
          "",                                          // A: blank spacer
          "",                                          // B: # (auto-assigned on approval)
          assignedChallengeName,                       // C: Course (provisional until approved)
          sanitizeCell_(payload.description, 260),     // D: Description
          sanitizeCell_(payload.proposedLvl, 10),      // E: Points (proposed LVL 1-100)
          sanitizeCell_(payload.type, 40),             // F: Type
          sanitizeCell_(payload.textures, 120),        // G: Textures
          normLoc.city,                                // H: City
          normLoc.state,                               // I: State/Province
          normLoc.country,                             // J: Country
          sanitizeCell_(payload.flag, 12),             // K: Flag
          String(payload.coordinates || "").trim(),    // L: Coordinates
          sanitizeCell_(payload.googleMapsUrl, 220),   // M: Google Maps
          sanitizeCell_(payload.date, 20),             // N: Date set
          sanitizeCell_(payload.leadSetters, 120),     // O: Leads
          sanitizeCell_(payload.assistantSetters, 120),// P: Assistants
          "PENDING",                                   // Q: All-time? (flip to YES to publish + auto-approve LIVE FEED)
          "PENDING",                                   // R: 2026? (auto-flips to YES on approval)
          "",                                          // S: Sponsor
          "",                                          // T: Sponsor link
        ],
        sendId
      );
    }

    // 2. Insert Send row at the very top of LIVE FEED (Cols A–Q)
    var liveRow = [
      "",                                            // A: blank spacer
      sanitizeCell_(payload.date, 20),               // B: Date (YYYY-MM-DD)
      assignedChallengeName,                         // C: Challenge
      sanitizeCell_(payload.player, 80),             // D: Player
      "⏳",                                          // E: ✅ / ❌ (Admin flips to ✅ or ❌; auto-flips for new challenges)
      sanitizeCell_(payload.division, 4),            // F: Division (M / F)
      sanitizeCell_(payload.event, 40),              // G: Event
      String(payload.videoUrl || "").trim(),         // H: Video proof
      sanitizeCell_(payload.filmer, 80),             // I: Filmer
      sanitizeCell_(payload.camera, 60),             // J: Camera
      sanitizeCell_(payload.shoes, 60),              // K: Shoes
      "",                                            // L: Challenge ID
      "",                                            // M: Player ID
      sendId,                                        // N: Send ID
      normLoc.country || sanitizeCell_(payload.country, 60), // O: Country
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
      var locDisplay = [normLoc.city, normLoc.state, normLoc.country].filter(Boolean).join(", ");
      notifyAdmin_(
        "ASR New Challenge Queued: " + (suggestedFinalName || assignedChallengeName),
        "ID: " + sendId +
          "\nCHALLENGE STATS Row: #" + insertedSetsRow + " (flip Col Q All-time? → YES to publish & auto-approve LIVE FEED)" +
          "\nNext Auto Name on Approval: " + suggestedFinalName +
          "\nLead Setter(s): " + sanitizeCell_(payload.leadSetters, 120) +
          "\n1st Send Player: " + submittedPlayer +
          newPlayerFlag +
          "\nLocation: " + locDisplay +
          "\nGPS: " + String(payload.coordinates || "") +
          "\nProposed LVL: " + sanitizeCell_(payload.proposedLvl, 10) +
          "\nLine: " + sanitizeCell_(payload.description, 260) +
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
      suggestedName: suggestedFinalName || assignedChallengeName,
      setsRow: insertedSetsRow > 0 ? insertedSetsRow : undefined,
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
 * 1. CHALLENGE STATS Col Q (All-time?) or Col R (2026?) → YES:
 *    - Auto-assigns next sequential # (Col B) & real CITY N name if still "(PENDING)"
 *    - Flips the paired PENDING division col to YES (unless explicitly NO)
 *    - Clears amber highlight
 *    - Auto-syncs final Challenge Name + ✅ to the matching CHL-* row in LIVE FEED
 *    - Busts /api/snapshot?refresh=1
 * 2. CHALLENGE STATS Col Q/R → NO / REJECTED:
 *    - Clears highlight and flips matching CHL-* row in LIVE FEED to ❌
 * 3. CHALLENGE STATS Col C (Course) manual rename:
 *    - Auto-syncs the new name to the matching CHL-* row in LIVE FEED
 * 4. LIVE FEED Col E → ✅:
 *    - Guards against half-approved new challenges (reverts to ⏳ with a toast if still PENDING in CHALLENGE STATS)
 *    - Busts /api/snapshot?refresh=1 for valid sends/rejections
 */
function onApprovalEdit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var ss = sheet.getParent();
  var sheetId = sheet.getSheetId();
  var nameLower = String(sheet.getName() || "").trim().toLowerCase();
  var row = e.range.getRow();
  var col = e.range.getColumn();
  var val = String(e.value !== undefined ? e.value : e.range.getDisplayValue() || "").trim().toUpperCase();

  var isLiveSheet = sheetId === LIVE_SHEET_GID || nameLower === LIVE_SHEET_NAME.toLowerCase();
  var isSetsSheet = sheetId === SETS_SHEET_GID || nameLower === SETS_SHEET_NAME.toLowerCase();
  if (!isLiveSheet && !isSetsSheet) return;

  // --- CASE 1: CHALLENGE STATS EDIT ---
  if (isSetsSheet) {
    var setsHeaderRow = findHeaderRow_(sheet, 3, "course");
    if (row <= setsHeaderRow) return;
    if (col !== 3 && col !== 17 && col !== 18) return;

    var lock = LockService.getScriptLock();
    var locked = lock.tryLock(6000);
    try {
      var sendIdCol = findChallengeSendIdCol_(sheet, setsHeaderRow, false);
      var rowSendId =
        sendIdCol <= sheet.getLastColumn()
          ? String(sheet.getRange(row, sendIdCol).getDisplayValue() || "").trim().toUpperCase()
          : "";
      var rowNumCell = String(sheet.getRange(row, 2).getDisplayValue() || "").trim();
      var courseCell = String(sheet.getRange(row, 3).getDisplayValue() || "").trim();
      var cityCell = String(sheet.getRange(row, 8).getDisplayValue() || "").trim();
      var allTimeVal = String(sheet.getRange(row, 17).getDisplayValue() || "").trim().toUpperCase();
      var y2026Val = String(sheet.getRange(row, 18).getDisplayValue() || "").trim().toUpperCase();
      var feed = getSheetByIdOrName_(ss, LIVE_SHEET_GID, LIVE_SHEET_NAME);

      // 1A. Admin manually renamed Course (Col C) -> keep LIVE FEED linked via Send ID
      if (col === 3) {
        if (courseCell && rowSendId && feed) {
          var renamedUpper = courseCell.toUpperCase();
          if (renamedUpper !== courseCell) {
            sheet.getRange(row, 3).setValue(renamedUpper);
          }
          var liveRowForRename = findLiveFeedRowBySendIdOrCourse_(feed, rowSendId, "");
          if (liveRowForRename > 0) {
            feed.getRange(liveRowForRename, 3).setValue(renamedUpper);
          }
        }
        if (isApprovedDivisionFlag_(allTimeVal) || isApprovedDivisionFlag_(y2026Val)) {
          bustSnapshotCache_();
        }
        return;
      }

      // 1B. Admin approved Challenge (Col Q All-time? or Col R 2026? → YES/TRUE)
      if (isApprovedDivisionFlag_(val)) {
        // Flip paired PENDING/blank division flag to YES so 1 flip publishes to both All-Time & 2026
        var otherCol = col === 17 ? 18 : 17;
        var otherVal = otherCol === 18 ? y2026Val : allTimeVal;
        if (!otherVal || otherVal === "PENDING") {
          sheet.getRange(row, otherCol).setValue("YES");
        }

        // Assign sequential # in Col B if blank
        var assignedNum = rowNumCell;
        if (!assignedNum) {
          assignedNum = String(computeNextApprovedChallengeNumber_(sheet, row));
          sheet.getRange(row, 2).setValue(Number(assignedNum));
        }

        // Resolve provisional "CITY (PENDING)" into the real sequential "CITY N"
        var finalCourseName = courseCell.toUpperCase();
        if (isProvisionalChallengeName_(courseCell) && cityCell) {
          finalCourseName = computeNextApprovedCityChallengeName_(sheet, cityCell, row);
          sheet.getRange(row, 3).setValue(finalCourseName);
        } else if (finalCourseName && finalCourseName !== courseCell) {
          sheet.getRange(row, 3).setValue(finalCourseName);
        }

        // Clear amber pending highlight
        sheet.getRange(row, 2, 1, 17).setBackground(null);

        // Sync final name + ✅ into the matching CHL-* row in LIVE FEED
        var syncedLive = false;
        if (feed && (rowSendId || courseCell)) {
          var liveRowIdx = findLiveFeedRowBySendIdOrCourse_(feed, rowSendId, courseCell);
          if (liveRowIdx > 0) {
            if (finalCourseName) {
              feed.getRange(liveRowIdx, 3).setValue(finalCourseName);
            }
            var currentLiveStatus = String(feed.getRange(liveRowIdx, 5).getDisplayValue() || "").trim();
            if (!currentLiveStatus || currentLiveStatus === "⏳") {
              feed.getRange(liveRowIdx, 5).setValue("✅");
            }
            syncedLive = true;
          }
        }

        try {
          ss.toast(
            "Published " +
              finalCourseName +
              " (#" +
              assignedNum +
              ")" +
              (syncedLive ? " & auto-approved 1st send in LIVE FEED." : "."),
            "Challenge Published",
            6
          );
        } catch (_toastErr) {
          // ignore mobile/headless toast errors
        }

        bustSnapshotCache_();
        return;
      }

      // 1C. Admin rejected Challenge (Col Q or R → NO / REJECTED)
      if (isRejectedDivisionFlag_(val)) {
        var pairedCol = col === 17 ? 18 : 17;
        var pairedVal = pairedCol === 18 ? y2026Val : allTimeVal;
        if (!pairedVal || pairedVal === "PENDING") {
          sheet.getRange(row, pairedCol).setValue("NO");
        }
        // Only reject the LIVE FEED 1st send if BOTH division flags are non-YES
        var nowQ = String(sheet.getRange(row, 17).getDisplayValue() || "").trim().toUpperCase();
        var nowR = String(sheet.getRange(row, 18).getDisplayValue() || "").trim().toUpperCase();
        if (!isApprovedDivisionFlag_(nowQ) && !isApprovedDivisionFlag_(nowR)) {
          sheet.getRange(row, 2, 1, 17).setBackground(null);
          if (feed && (rowSendId || courseCell)) {
            var rejLiveRow = findLiveFeedRowBySendIdOrCourse_(feed, rowSendId, courseCell);
            if (rejLiveRow > 0) {
              var curSt = String(feed.getRange(rejLiveRow, 5).getDisplayValue() || "").trim();
              if (!curSt || curSt === "⏳") {
                feed.getRange(rejLiveRow, 5).setValue("❌");
              }
            }
          }
        }
        bustSnapshotCache_();
      }
    } finally {
      if (locked) lock.releaseLock();
    }
    return;
  }

  // --- CASE 2: LIVE FEED EDIT ---
  if (isLiveSheet && col === 5) {
    var liveHeaderRow = findHeaderRow_(sheet, 2, "date");
    if (row <= liveHeaderRow) return;

    // Guardrail: prevent approving a CHL-* 1st send while its Challenge is still PENDING in CHALLENGE STATS
    if (val.indexOf("✅") !== -1) {
      var liveSendId = String(sheet.getRange(row, 14).getDisplayValue() || "").trim().toUpperCase();
      var liveCourse = String(sheet.getRange(row, 3).getDisplayValue() || "").trim();
      if (liveSendId.indexOf("CHL-") === 0 || isProvisionalChallengeName_(liveCourse)) {
        var setsSheet = getSheetByIdOrName_(ss, SETS_SHEET_GID, SETS_SHEET_NAME);
        if (setsSheet) {
          var matchRow = findChallengeRowBySendIdOrCourse_(setsSheet, liveSendId, liveCourse);
          if (matchRow > 0) {
            var qVal = String(setsSheet.getRange(matchRow, 17).getDisplayValue() || "").trim();
            var rVal = String(setsSheet.getRange(matchRow, 18).getDisplayValue() || "").trim();
            if (!isApprovedDivisionFlag_(qVal) && !isApprovedDivisionFlag_(rVal)) {
              sheet.getRange(row, 5).setValue("⏳");
              try {
                ss.toast(
                  "New challenge is still PENDING on CHALLENGE STATS row " +
                    matchRow +
                    ". Review it there & flip Col Q (All-time?) to YES — LIVE FEED will auto-approve!",
                  "Approve Challenge First",
                  9
                );
              } catch (_toastErr) {
                // ignore
              }
              return;
            }
          }
        }
      }
      bustSnapshotCache_();
      return;
    }

    if (val.indexOf("❌") !== -1) {
      bustSnapshotCache_();
    }
  }
}

/**
 * Read-only self-check. Select "verifySetup" in the Apps Script toolbar and click Run
 * BEFORE deploying to confirm workbook binding, tabs, Send ID column, and pending rows.
 */
function verifySetup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ssId = ss.getId();
  var isExpectedWorkbook = ssId === EXPECTED_SPREADSHEET_ID;
  var feed = getSheetByIdOrName_(ss, LIVE_SHEET_GID, LIVE_SHEET_NAME);
  var sets = getSheetByIdOrName_(ss, SETS_SHEET_GID, SETS_SHEET_NAME);
  var secretConfigured = Boolean(getProp_("APPS_SCRIPT_SECRET", ""));

  Logger.log("Workbook Name: " + ss.getName());
  Logger.log(
    "Workbook ID: " +
      ssId +
      (isExpectedWorkbook
        ? " (OK: matches Apex Skill Run)"
        : " (WARNING: does NOT match expected Apex Skill Run ID " + EXPECTED_SPREADSHEET_ID + ")")
  );
  Logger.log(
    "LIVE tab: " +
      (feed
        ? "'" + feed.getName() + "' (gid=" + feed.getSheetId() + ", headerRow=" + findHeaderRow_(feed, 2, "date") + ")"
        : "NOT FOUND")
  );
  if (sets) {
    var setsHeaderRow = findHeaderRow_(sets, 3, "course");
    var sendIdCol = findChallengeSendIdCol_(sets, setsHeaderRow, false);
    var sendIdHeader = String(sets.getRange(setsHeaderRow, sendIdCol).getDisplayValue() || "").trim();
    Logger.log(
      "SETS tab: '" +
        sets.getName() +
        "' (gid=" +
        sets.getSheetId() +
        ", headerRow=" +
        setsHeaderRow +
        ", Send ID col=" +
        sendIdCol +
        (sendIdHeader ? " '" + sendIdHeader + "'" : " (will auto-create 'Send ID' header on first submit or applyApprovalDropdowns)") +
        ")"
    );
  } else {
    Logger.log("SETS tab: NOT FOUND");
  }
  if (feed) {
    var liveHeaderRow = findHeaderRow_(feed, 2, "date");
    var colQ = String(feed.getRange(liveHeaderRow, 17).getDisplayValue() || "").trim();
    Logger.log(
      "LIVE tab Col Q header: " +
        (colQ ? "'" + colQ + "'" : "(empty — add 'Review Note' to surface rejection reasons in-app)")
    );
  }
  Logger.log(
    "APPS_SCRIPT_SECRET set: " +
      (secretConfigured ? "YES" : "NO — leave blank ONLY for direct GitHub Pages mode")
  );
}

/**
 * Optional 1-click setup helper: adds mobile-friendly approval dropdowns
 * (⏳ / ✅ / ❌ on LIVE FEED Col E, and PENDING / YES / NO on CHALLENGE STATS Cols Q–R)
 * and ensures the Send ID column header exists on CHALLENGE STATS Col U.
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
    var sendIdCol = findChallengeSendIdCol_(sets, setsHeaderRow, true);
    var setsRows = Math.max(250, sets.getMaxRows() - setsHeaderRow);
    var setsRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(["PENDING", "YES", "NO"], true)
      .setAllowInvalid(true)
      .build();
    sets.getRange(setsHeaderRow + 1, 17, setsRows, 2).setDataValidation(setsRule);
    Logger.log(
      "Applied PENDING/YES/NO dropdown to " +
        sets.getName() +
        " Cols Q–R and verified 'Send ID' header at Col " +
        sendIdCol +
        "."
    );
  }
}
