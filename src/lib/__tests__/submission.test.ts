import { describe, expect, it, vi } from "vitest";
import {
  __resetSubmitCapabilitiesCacheForTests,
  buildPostSubmitSkoolTemplate,
  extractCoordsFromMapsUrl,
  extractFirstUrlFromText,
  extractGoogleDriveFileId,
  findClosestPlayerMatch,
  getCachedSubmitCapabilities,
  hasCommaSeparatedToken,
  isAllowedAppsScriptWebhookUrl,
  isAllowedGoogleMapsUrl,
  isAllowedSocialRedirectUrl,
  isLikelyGoogleMapsLink,
  isValidSubmissionDate,
  loadLastSubmitter,
  normalizeLocationFields,
  parseAndFormatCoordinates,
  parseCommaSeparatedTokens,
  prefetchSubmitCapabilities,
  resolveReceiptStatus,
  sanitizeSheetCell,
  saveLastSubmitter,
  SESSION_FILMER_TTL_MS,
  suggestNextCityChallengeName,
  summarizeReceipts,
  toggleCommaSeparatedToken,
  validateAndNormalizeVideoUrl,
  type LocalSubmissionReceipt,
} from "../submission-utils";
import { useAppStore } from "../../store/useAppStore";
import {
  createR2PresignedPutUrl,
  getDirectUploadCapabilities,
  initiateDirectVideoUpload,
  issueDriveUploadToken,
  parseAndVerifyDriveUploadToken,
  renameGoogleDriveUploadedFile,
  resolveVideoMimeAndExt,
} from "../direct-upload";
import {
  extractVideoFileMetadata,
  hasValidVideoMagicBytes,
  isIsoDateArtifactOceanCoords,
  isLikelyVideoFile,
  parseIso6709Coords,
  parseMp4MoovMetadata,
  snapDetectedVideoFps,
} from "../video-metadata";
import {
  COARSE_HOME_ANCHOR_STORAGE_KEY,
  getSoftProximityAnchor,
  loadCoarseHomeAnchor,
  saveCoarseHomeAnchor,
} from "../../components/views/map/map-utils";
import { processLiveFeedData, processSetListData } from "../asr-data";
import { hydrateSnapshot, serializeDirectorySnapshot } from "../asr-snapshot";
import { parseMapboxReverseFeatures, type PersonSuggestion } from "../../components/common/submit/types";
import {
  canAddCustomPersonName,
  mergeCommittedPeople,
  parseCommittedPeople,
} from "../../components/common/submit/PersonAutocompleteInput";
import {
  parseDriveChunkResponse,
  waitForForegroundAndOnline,
} from "../use-direct-video-upload";
import type { ASRDataContext, PlayerProfile, SkillData } from "../../types";

describe("submission-utils validation & security helpers", () => {
  it("normalizes YouTube, Vimeo, Instagram, TikTok, and Google Drive links while rejecting unsupported hosts", () => {
    const ytShort = validateAndNormalizeVideoUrl("https://youtube.com/shorts/LS8PR7rTSxk?si=abc123");
    expect(ytShort.ok).toBe(true);
    if (ytShort.ok) {
      expect(ytShort.platform).toBe("youtube");
      expect(ytShort.tier).toBe("recommended");
      expect(ytShort.normalizedUrl).toBe("https://youtube.com/shorts/LS8PR7rTSxk");
      expect(ytShort.youtubeId).toBe("LS8PR7rTSxk");
    }

    const ytTimed = validateAndNormalizeVideoUrl("https://youtu.be/dQw4w9WgXcQ?t=45", 90);
    expect(ytTimed.ok).toBe(true);
    if (ytTimed.ok) {
      expect(ytTimed.normalizedUrl).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s");
    }

    const ig = validateAndNormalizeVideoUrl("https://www.instagram.com/reels/Df0ouDbPsb9/?igsh=xyz");
    expect(ig.ok).toBe(true);
    if (ig.ok) {
      expect(ig.platform).toBe("instagram");
      expect(ig.normalizedUrl).toBe("https://www.instagram.com/reel/Df0ouDbPsb9/");
      expect(ig.notice).toContain("Public");
    }

    // Mobile Instagram username-prefixed & /share/ links
    const igUserReel = validateAndNormalizeVideoUrl("https://www.instagram.com/apexskillrun/reel/Df0ouDbPsb9/?igsh=abc");
    expect(igUserReel.ok).toBe(true);
    if (igUserReel.ok) {
      expect(igUserReel.normalizedUrl).toBe("https://www.instagram.com/reel/Df0ouDbPsb9/");
    }

    const igShare = validateAndNormalizeVideoUrl("https://www.instagram.com/share/reel/BAKl98XyZ1/");
    expect(igShare.ok).toBe(true);
    if (igShare.ok) {
      expect(igShare.platform).toBe("instagram");
      expect(igShare.needsCanonicalExpand).toBe(true);
    }

    // TikTok links must be rejected cleanly
    const tkFull = validateAndNormalizeVideoUrl("https://www.tiktok.com/@athlete/video/7123456789012345678");
    expect(tkFull.ok).toBe(false);
    const tkShort = validateAndNormalizeVideoUrl("https://vm.tiktok.com/ZMr9k2X1A/");
    expect(tkShort.ok).toBe(false);
    const tkMobileT = validateAndNormalizeVideoUrl("https://www.tiktok.com/t/ZT8abc123/");
    expect(tkMobileT.ok).toBe(false);

    expect(isAllowedSocialRedirectUrl("https://vm.tiktok.com/ZMr9k2X1A/")).toBe(false);
    expect(isAllowedSocialRedirectUrl("https://www.instagram.com/share/reel/abc123/")).toBe(true);
    expect(isAllowedSocialRedirectUrl("https://127.0.0.1/share")).toBe(false);

    const drive = validateAndNormalizeVideoUrl("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing");
    expect(drive.ok).toBe(true);
    if (drive.ok) {
      expect(drive.platform).toBe("gdrive");
      expect(drive.normalizedUrl).toBe("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view");
    }

    const badHost = validateAndNormalizeVideoUrl("https://evil.example.com/clip.mp4");
    expect(badHost.ok).toBe(false);

    const jsScheme = validateAndNormalizeVideoUrl("javascript:alert(1)");
    expect(jsScheme.ok).toBe(false);
  });

  it("neutralizes spreadsheet formula injection and collapses newlines", () => {
    expect(sanitizeSheetCell("=IMPORTXML(\"http://x\",\"//a\")")).toBe(
      "'=IMPORTXML(\"http://x\",\"//a\")",
    );
    expect(sanitizeSheetCell("+1-303-555-0100")).toBe("'+1-303-555-0100");
    expect(sanitizeSheetCell("@SUM(A1:A5)")).toBe("'@SUM(A1:A5)");
    expect(sanitizeSheetCell("line one\nline two\r\nline three")).toBe("line one line two line three");
  });

  it("extracts coordinates from raw pairs and Google Maps URLs while strictly allowlisting Maps hosts", () => {
    expect(parseAndFormatCoordinates("40.0072756, -105.2694398")?.formatted).toBe(
      "40.007276, -105.269440",
    );
    expect(parseAndFormatCoordinates("99.5, -105.2")).toBeNull();

    const bangUrl =
      "https://www.google.com/maps/place/Test/@40.007,-105.269,17z/data=!3m1!4b1!4m5!3m4!1s0x0:0x0!8m2!3d39.744739!4d-105.005045";
    expect(extractCoordsFromMapsUrl(bangUrl)?.formatted).toBe("39.744739, -105.005045");

    expect(isAllowedGoogleMapsUrl("https://maps.app.goo.gl/abc123XYZ")).toBe(true);
    expect(isAllowedGoogleMapsUrl("https://www.google.com/maps/place/Denver")).toBe(true);
    expect(isAllowedGoogleMapsUrl("http://127.0.0.1/maps")).toBe(false);
    expect(isAllowedGoogleMapsUrl("https://evil.example.com/maps")).toBe(false);
  });

  it("suggests sequential next city challenge numbers and validates dates", () => {
    const mockSkills = [
      { name: "DENVER 1" },
      { name: "DENVER 14" },
      { name: "BOULDER 6" },
    ] as SkillData[];
    expect(suggestNextCityChallengeName("Denver", mockSkills)).toBe("DENVER 15");
    expect(suggestNextCityChallengeName("Tokyo", mockSkills)).toBe("TOKYO 1");

    expect(isValidSubmissionDate("2026-11-20")).toBe(true);
    expect(isValidSubmissionDate("2026-02-30")).toBe(false);
    expect(isValidSubmissionDate("2010-01-01")).toBe(false);
  });

  it("normalizes lowercase/abbreviated cities, US/CA states/provinces, and country casing", () => {
    expect(
      normalizeLocationFields({ city: "golden", state: "co", country: "united states" }),
    ).toEqual({
      city: "Golden",
      state: "Colorado",
      country: "USA",
    });

    expect(
      normalizeLocationFields({ city: "VANCOUVER", state: "BC", country: "canada" }),
    ).toEqual({
      city: "Vancouver",
      state: "British Columbia",
      country: "Canada",
    });

    expect(
      normalizeLocationFields({ city: "san francisco", state: "CA", country: "us" }),
    ).toEqual({
      city: "San Francisco",
      state: "California",
      country: "USA",
    });

    expect(
      normalizeLocationFields({ city: "st. louis", state: "mo", country: "usa" }),
    ).toEqual({
      city: "St. Louis",
      state: "Missouri",
      country: "USA",
    });

    expect(
      normalizeLocationFields({ city: "McLean", state: "VA", country: "United Kingdom" }),
    ).toEqual({
      city: "McLean",
      state: "Virginia",
      country: "UK",
    });

    // Mapbox v5 reverse-geocode feature parser: prioritizes place over locality/ward
    expect(
      parseMapboxReverseFeatures([
        {
          place_type: ["place"],
          text: "Seattle",
          context: [
            { id: "region.66796", text: "Washington" },
            { id: "country.8940", text: "United States" },
          ],
        },
        { place_type: ["region"], text: "Washington" },
        { place_type: ["country"], text: "United States" },
      ]),
    ).toEqual({
      city: "Seattle",
      state: "Washington",
      country: "USA",
    });

    expect(
      parseMapboxReverseFeatures([
        { place_type: ["locality"], text: "Westminster" },
        { place_type: ["place"], text: "London" },
        { place_type: ["region"], text: "England" },
        { place_type: ["country"], text: "United Kingdom" },
      ]),
    ).toEqual({
      city: "London",
      state: "England",
      country: "UK",
    });

    expect(
      parseMapboxReverseFeatures([
        { place_type: ["locality"], text: "Small Village" },
        { place_type: ["region"], text: "Colorado" },
        { place_type: ["country"], text: "United States" },
      ]),
    ).toEqual({
      city: "Small Village",
      state: "Colorado",
      country: "USA",
    });

    // District / neighborhood fallback when neither place nor locality exists
    expect(
      parseMapboxReverseFeatures([
        {
          place_type: ["neighborhood"],
          text: "Shibuya",
          context: [
            { id: "district.123", text: "Tokyo" },
            { id: "country.888", text: "Japan" },
          ],
        },
      ]),
    ).toEqual({
      city: "Tokyo",
      state: "",
      country: "Japan",
    });

    // Unicode diacritic smart title-casing (preserves intentional mixed-case, fixes ALL-CAPS & lowercase)
    expect(
      normalizeLocationFields({ city: "ÉVRY", state: "ÎLE-DE-FRANCE", country: "FRANCE" }),
    ).toEqual({
      city: "Évry",
      state: "Île-De-France",
      country: "France",
    });
    expect(
      normalizeLocationFields({ city: "münchen", state: "bayern", country: "germany" }),
    ).toEqual({
      city: "München",
      state: "Bayern",
      country: "Germany",
    });
    expect(
      normalizeLocationFields({ city: "ŁÓDŹ", state: "", country: "POLAND" }),
    ).toEqual({
      city: "Łódź",
      state: "",
      country: "Poland",
    });
    expect(
      normalizeLocationFields({ city: "Évry-Courcouronnes", state: "", country: "France" }),
    ).toEqual({
      city: "Évry-Courcouronnes",
      state: "",
      country: "France",
    });
  });

  it("extracts URLs from dirty Instagram/YouTube mobile share strings and validates configured R2 upload origins", () => {
    expect(
      extractFirstUrlFromText(
        "Check out this sick line! https://www.instagram.com/share/reel/BAKl98XyZ1/ #parkour #apex",
      ),
    ).toBe("https://www.instagram.com/share/reel/BAKl98XyZ1/");

    expect(
      extractFirstUrlFromText("(https://youtube.com/shorts/LS8PR7rTSxk?si=xyz)."),
    ).toBe("https://youtube.com/shorts/LS8PR7rTSxk?si=xyz");

    expect(extractFirstUrlFromText("no link here")).toBe("");

    // Dirty share text passed straight into validateAndNormalizeVideoUrl
    const dirtyIg = validateAndNormalizeVideoUrl(
      "Look at my send!! https://www.instagram.com/share/reel/BAKl98XyZ1/ via Instagram",
    );
    expect(dirtyIg.ok).toBe(true);
    if (dirtyIg.ok) {
      expect(dirtyIg.platform).toBe("instagram");
      expect(dirtyIg.normalizedUrl).toBe("https://www.instagram.com/share/reel/BAKl98XyZ1/");
      expect(dirtyIg.needsCanonicalExpand).toBe(true);
    }

    // Configured R2 upload origin validation
    const allowedOrigin = "https://uploads.apexskillrun.com";
    const r2Ok = validateAndNormalizeVideoUrl(
      "https://uploads.apexskillrun.com/submissions/2026-12/denver-1_alex_a1b2c3.mp4",
      undefined,
      allowedOrigin,
    );
    expect(r2Ok.ok).toBe(true);
    if (r2Ok.ok) {
      expect(r2Ok.platform).toBe("upload");
      expect(r2Ok.tier).toBe("recommended");
    }

    // Wrong host or non-video extension must fail
    const r2WrongExt = validateAndNormalizeVideoUrl(
      "https://uploads.apexskillrun.com/submissions/2026-12/evil.html",
      undefined,
      allowedOrigin,
    );
    expect(r2WrongExt.ok).toBe(false);

    const r2WrongHost = validateAndNormalizeVideoUrl(
      "https://evil.example.com/submissions/clip.mp4",
      undefined,
      allowedOrigin,
    );
    expect(r2WrongHost.ok).toBe(false);
  });

  it("summarizes local receipt counts across submissionStatuses, skillRunsHistory, and lbAT", () => {
    const receipts: LocalSubmissionReceipt[] = [
      {
        sendId: "SND-1",
        kind: "send",
        challengeName: "DENVER 1",
        playerName: "Pending Player",
        division: "M",
        date: "2026-12-03",
        videoUrl: "https://youtube.com/shorts/LS8PR7rTSxk",
        submittedAt: Date.now(),
      },
      {
        sendId: "SND-2",
        kind: "send",
        challengeName: "DENVER 1",
        playerName: "Approved Via Status",
        division: "F",
        date: "2026-12-03",
        videoUrl: "https://youtube.com/shorts/LS8PR7rTSxk",
        submittedAt: Date.now(),
      },
      {
        sendId: "SND-3",
        kind: "send",
        challengeName: "BOULDER 2",
        playerName: "Approved Via Lb",
        division: "M",
        date: "2026-12-03",
        videoUrl: "https://youtube.com/shorts/LS8PR7rTSxk",
        submittedAt: Date.now(),
      },
      {
        sendId: "SND-4",
        kind: "send",
        challengeName: "DENVER 1",
        playerName: "Rejected Player",
        division: "M",
        date: "2026-12-03",
        videoUrl: "https://youtube.com/shorts/LS8PR7rTSxk",
        submittedAt: Date.now(),
      },
    ];

    const summary = summarizeReceipts(
      receipts,
      {
        "SND-1": { status: "pending" },
        "SND-2": { status: "approved" },
        "SND-4": { status: "rejected", note: "Blurry clip" },
      },
      {},
      { M: { "BOULDER 2": { approvedvialb: 1 } }, F: {} },
    );

    expect(summary).toEqual({
      total: 4,
      pending: 1,
      approved: 2,
      rejected: 1,
      latestDisplayName: "DENVER 1",
      latestApprovedName: "DENVER 1",
      latestPendingName: "DENVER 1",
    });

    // Regression: re-submission for an already-sent challenge must stay PENDING even when
    // player already appears in historical skill records!
    const resubReceipt: LocalSubmissionReceipt = {
      sendId: "SND-RESUB1",
      kind: "send",
      challengeName: "DENVER 1",
      playerName: "Returning Athlete",
      division: "M",
      date: "2026-12-04",
      videoUrl: "https://youtube.com/shorts/LS8PR7rTSxk",
      submittedAt: Date.now(),
      hadPriorSend: true,
    };
    expect(
      resolveReceiptStatus(resubReceipt, { "SND-RESUB1": { status: "pending" } }, true),
    ).toEqual({ state: "pending" });
    expect(resolveReceiptStatus(resubReceipt, {}, true)).toEqual({ state: "pending" });
    expect(
      resolveReceiptStatus(resubReceipt, { "SND-RESUB1": { status: "approved" } }, true),
    ).toEqual({ state: "approved" });
    expect(
      resolveReceiptStatus(
        { ...resubReceipt, hadPriorSend: undefined },
        { "SND-RESUB1": { status: "pending" } },
        true,
      ),
    ).toEqual({ state: "pending" });

    // Provisional challenge receipt should upgrade to the live approved challenge name once published
    const pendingChallengeReceipt: LocalSubmissionReceipt = {
      sendId: "CHL-DEN999",
      kind: "challenge",
      challengeName: "DENVER (PENDING)",
      playerName: "Zach Wiegert",
      division: "M",
      date: "2026-12-05",
      videoUrl: "https://youtube.com/shorts/LS8PR7rTSxk",
      submittedAt: Date.now(),
    };
    expect(
      resolveReceiptStatus(
        pendingChallengeReceipt,
        { "CHL-DEN999": { status: "pending", challenge: "DENVER (PENDING)" } },
        false,
      ),
    ).toEqual({ state: "pending" });
    expect(
      resolveReceiptStatus(
        pendingChallengeReceipt,
        { "CHL-DEN999": { status: "approved", challenge: "DENVER 15" } },
        false,
      ),
    ).toEqual({ state: "approved", challengeName: "DENVER 15" });

    const challengeSummary = summarizeReceipts(
      [pendingChallengeReceipt],
      { "CHL-DEN999": { status: "approved", challenge: "DENVER 15" } },
      {},
      { M: { "DENVER 15": { zachwiegert: 1 } }, F: {} },
    );
    expect(challengeSummary.approved).toBe(1);
    expect(challengeSummary.latestApprovedName).toBe("DENVER 15");
    expect(challengeSummary.latestDisplayName).toBe("DENVER 15");
  });

  it("generates AWS SigV4 presigned R2 PUT URLs, rejects invalid MIME/size, and validates HMAC Drive tokens", async () => {
    const presigned = createR2PresignedPutUrl({
      accountId: "abc123account",
      accessKeyId: "AKIAEXAMPLE",
      secretAccessKey: "secret-example-key",
      bucket: "asr-sends",
      objectKey: "submissions/2026-12/denver-1_alex_12345.mp4",
      contentType: "video/mp4",
      expiresSec: 600,
      now: new Date("2026-12-03T18:00:00.000Z"),
    });
    const parsed = new URL(presigned);
    expect(parsed.hostname).toBe("abc123account.r2.cloudflarestorage.com");
    expect(parsed.pathname).toBe("/asr-sends/submissions/2026-12/denver-1_alex_12345.mp4");
    expect(parsed.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsed.searchParams.get("X-Amz-Date")).toBe("20261203T180000Z");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(parsed.searchParams.get("X-Amz-SignedHeaders")).toBe("content-type;host");
    expect(parsed.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/);

    // Invalid MIME and oversized file must be rejected before touching providers
    const badMime = await initiateDirectVideoUpload({
      contentType: "text/html",
      sizeBytes: 1024,
    });
    expect(badMime.ok).toBe(false);

    const tooBig = await initiateDirectVideoUpload({
      contentType: "video/mp4",
      sizeBytes: 300 * 1024 * 1024,
    });
    expect(tooBig.ok).toBe(false);

    // HMAC Drive upload token verification & sessionId extraction
    const validToken = issueDriveUploadToken("sess12345");
    expect(parseAndVerifyDriveUploadToken(validToken)).toEqual({ sessionId: "sess12345" });
    expect(parseAndVerifyDriveUploadToken(`${validToken}tamper`)).toBeNull();
    expect(parseAndVerifyDriveUploadToken("bad.token")).toBeNull();

    // Capabilities always expose publicOrigin field cleanly
    const caps = getDirectUploadCapabilities();
    expect(caps).toHaveProperty("publicOrigin");
    expect(caps.maxMb).toBeGreaterThan(0);
  });

  it("resolves Android empty/octet-stream video pickers safely by extension and rejects non-videos", async () => {
    expect(resolveVideoMimeAndExt("video/quicktime", "IMG_1234.MOV")).toEqual({
      mime: "video/quicktime",
      ext: "mov",
    });
    expect(resolveVideoMimeAndExt("", "PXL_20261203.mp4")).toEqual({
      mime: "video/mp4",
      ext: "mp4",
    });
    expect(resolveVideoMimeAndExt("application/octet-stream", "clip.MOV")).toEqual({
      mime: "video/quicktime",
      ext: "mov",
    });
    expect(resolveVideoMimeAndExt("application/octet-stream", "payload.html")).toBeNull();
    expect(resolveVideoMimeAndExt("image/png", "photo.mp4")).toBeNull();

    expect(isLikelyVideoFile({ type: "", name: "send.mov" })).toBe(true);
    expect(isLikelyVideoFile({ type: "application/octet-stream", name: "send.mp4" })).toBe(true);
    expect(isLikelyVideoFile({ type: "application/octet-stream", name: "doc.pdf" })).toBe(false);
    expect(isLikelyVideoFile({ type: "image/jpeg", name: "photo.jpg" })).toBe(false);

    // Container magic-byte sniffing catches disguised HTML/EXE payloads renamed to .mp4
    expect(
      hasValidVideoMagicBytes(
        new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
      ),
    ).toBe(true); // MP4 ftyp
    expect(
      hasValidVideoMagicBytes(
        new Uint8Array([0x00, 0x00, 0x00, 0x08, 0x77, 0x69, 0x64, 0x65, 0x00, 0x00, 0x00, 0x00]),
      ),
    ).toBe(true); // QuickTime MOV wide
    expect(
      hasValidVideoMagicBytes(
        new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81]),
      ),
    ).toBe(true); // WebM EBML
    expect(
      hasValidVideoMagicBytes(new TextEncoder().encode("<!DOCTYPE html><html><body>xss</body>")),
    ).toBe(false);
    expect(
      hasValidVideoMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00])),
    ).toBe(false); // PE/EXE

    // Drive rename fails closed without a valid HMAC uploadToken or configured Drive env
    await expect(
      renameGoogleDriveUploadedFile({
        fileId: "1AbCdEfGhIjKlMnOpQrSt",
        uploadToken: "invalid.token",
        challenge: "DENVER 1",
        player: "Ryan Ford",
      }),
    ).resolves.toBe(false);
  });

  it("detects Google Maps share links and catches close player name typos", () => {
    expect(isLikelyGoogleMapsLink("https://maps.app.goo.gl/abc123XYZ")).toBe(true);
    expect(isLikelyGoogleMapsLink("https://www.google.com/maps/place/Denver")).toBe(true);
    expect(isLikelyGoogleMapsLink("https://youtube.com/shorts/LS8PR7rTSxk")).toBe(false);
    expect(isLikelyGoogleMapsLink("https://www.instagram.com/reel/Df0ouDbPsb9/")).toBe(false);

    const mockPlayers = [
      { name: "Ryan Ford", sends: 42, gender: "M" },
      { name: "Alex Rivera", sends: 18, gender: "F" },
      { name: "Olof Wood", sends: 25, gender: "M" },
    ] as PlayerProfile[];

    expect(findClosestPlayerMatch("Ryn Ford", mockPlayers)?.name).toBe("Ryan Ford");
    expect(findClosestPlayerMatch("Alex River", mockPlayers)?.name).toBe("Alex Rivera");
    expect(findClosestPlayerMatch("Completely Different", mockPlayers)).toBeNull();
    expect(findClosestPlayerMatch("Al", mockPlayers)).toBeNull();
  });

  it("extracts recording date (mvhd) and ISO 6709 GPS coords from synthetic MP4/MOV atoms", () => {
    expect(parseIso6709Coords("+39.7392-104.9903+1609.000/")).toEqual({
      lat: 39.7392,
      lng: -104.9903,
    });
    expect(parseIso6709Coords("+0.0000+0.0000/")).toBeNull();

    // Build a minimal MP4 `moov` box containing `mvhd` (version 0) + `udta` -> `©xyz`
    const encoder = new TextEncoder();
    const makeAtom = (fourccBytes: number[], body: Uint8Array): Uint8Array => {
      const out = new Uint8Array(8 + body.length);
      const view = new DataView(out.buffer);
      view.setUint32(0, out.length, false);
      out.set(fourccBytes, 4);
      out.set(body, 8);
      return out;
    };

    const mvhdBody = new Uint8Array(24);
    const mvhdView = new DataView(mvhdBody.buffer);
    // 2026-06-15T12:00:00Z in Mac epoch seconds (1904-01-01 + 2082844800)
    const unixSec = Math.floor(Date.UTC(2026, 5, 15, 12, 0, 0) / 1000);
    mvhdView.setUint32(4, unixSec + 2082844800, false);
    const mvhdAtom = makeAtom([0x6d, 0x76, 0x68, 0x64], mvhdBody);

    const xyzPayload = encoder.encode("\x00\x16\x15\xc7+40.0073-105.2694/");
    const xyzAtom = makeAtom([0xa9, 0x78, 0x79, 0x7a], xyzPayload);
    const udtaAtom = makeAtom([0x75, 0x64, 0x74, 0x61], xyzAtom);

    const moovBody = new Uint8Array(mvhdAtom.length + udtaAtom.length);
    moovBody.set(mvhdAtom, 0);
    moovBody.set(udtaAtom, mvhdAtom.length);
    const moovAtom = makeAtom([0x6d, 0x6f, 0x6f, 0x76], moovBody);

    const parsed = parseMp4MoovMetadata(moovAtom.buffer);
    expect(parsed.recordedDate).toBe("2026-06-15");
    expect(parsed.coords).toEqual({ lat: 40.0073, lng: -105.2694 });

    // Regression (iPhone 18 Pro .MOV Bug): ISO-8601 `com.apple.quicktime.creationdate`
    // ("2026-12-22T11:01:05-0700") inside `meta -> keys -> ilst` item #1 -> `data` MUST NEVER
    // be mis-parsed as South Atlantic Ocean coordinates (-12, -22)!
    expect(parseIso6709Coords("2026-12-22T11:01:05-0700")).toBeNull();
    expect(parseIso6709Coords("2026-12-23T01:04:13.450-08:00")).toBeNull();
    expect(parseIso6709Coords("-12-22")).toBeNull();

    const makeKeyEntry = (name: string): Uint8Array => {
      const nameBytes = encoder.encode(name);
      const entry = new Uint8Array(8 + nameBytes.byteLength);
      new DataView(entry.buffer).setUint32(0, entry.byteLength, false);
      entry.set(encoder.encode("mdta"), 4);
      entry.set(nameBytes, 8);
      return entry;
    };
    const concatBytes = (...parts: Uint8Array[]): Uint8Array => {
      const out = new Uint8Array(parts.reduce((sum, p) => sum + p.byteLength, 0));
      let offset = 0;
      for (const p of parts) {
        out.set(p, offset);
        offset += p.byteLength;
      }
      return out;
    };
    const makeDataItem = (index1Based: number, utf8Value: string): Uint8Array => {
      const valBytes = encoder.encode(utf8Value);
      // QuickTime `data` atom body: 4B type(1=UTF-8) + 4B locale(0) + value
      const dataBody = concatBytes(
        new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0]),
        valBytes,
      );
      const dataAtom = makeAtom([0x64, 0x61, 0x74, 0x61], dataBody);
      return makeAtom([0, 0, 0, index1Based], dataAtom);
    };

    const key1 = makeKeyEntry("com.apple.quicktime.make");
    const key2 = makeKeyEntry("com.apple.quicktime.model");
    const key3 = makeKeyEntry("com.apple.quicktime.creationdate");
    const key4 = makeKeyEntry("com.apple.quicktime.location.ISO6709");

    // Case A: iPhone .MOV with Location Services OFF (has creationdate, no location key)
    const keysHeaderNoGps = new Uint8Array(8);
    new DataView(keysHeaderNoGps.buffer).setUint32(4, 3, false);
    const keysAtomNoGps = makeAtom(
      [0x6b, 0x65, 0x79, 0x73],
      concatBytes(keysHeaderNoGps, key1, key2, key3),
    );
    const ilstNoGps = makeAtom(
      [0x69, 0x6c, 0x73, 0x74],
      concatBytes(
        makeDataItem(1, "Apple"),
        makeDataItem(2, "iPhone 18,1"),
        makeDataItem(3, "2026-12-22T11:01:05-0700"),
      ),
    );
    const hdlrMdta = makeAtom(
      [0x68, 0x64, 0x6c, 0x72],
      concatBytes(new Uint8Array(4), encoder.encode("mdta"), new Uint8Array(12)),
    );
    const metaNoGps = makeAtom(
      [0x6d, 0x65, 0x74, 0x61],
      concatBytes(hdlrMdta, keysAtomNoGps, ilstNoGps),
    );
    const moovNoGps = makeAtom([0x6d, 0x6f, 0x6f, 0x76], metaNoGps);
    expect(parseMp4MoovMetadata(moovNoGps.buffer).coords).toBeUndefined();

    // Case B: iPhone .MOV with creationdate BEFORE location.ISO6709 -> skips key #3 and extracts key #4!
    const keysHeaderWithGps = new Uint8Array(8);
    new DataView(keysHeaderWithGps.buffer).setUint32(4, 4, false);
    const keysAtomWithGps = makeAtom(
      [0x6b, 0x65, 0x79, 0x73],
      concatBytes(keysHeaderWithGps, key1, key2, key3, key4),
    );
    const ilstWithGps = makeAtom(
      [0x69, 0x6c, 0x73, 0x74],
      concatBytes(
        makeDataItem(1, "Apple"),
        makeDataItem(2, "iPhone 18,1"),
        makeDataItem(3, "2026-12-22T11:01:05-0700"),
        makeDataItem(4, "+39.7392-104.9903+1609.000/"),
      ),
    );
    const metaWithGps = makeAtom(
      [0x6d, 0x65, 0x74, 0x61],
      concatBytes(hdlrMdta, keysAtomWithGps, ilstWithGps),
    );
    const moovWithGps = makeAtom([0x6d, 0x6f, 0x6f, 0x76], metaWithGps);
    expect(parseMp4MoovMetadata(moovWithGps.buffer).coords).toEqual({
      lat: 39.7392,
      lng: -104.9903,
    });

    // Self-heal guard for poisoned (-12, -22) South Atlantic Ocean coarse home anchors
    expect(isIsoDateArtifactOceanCoords(-12, -22)).toBe(true);
    expect(isIsoDateArtifactOceanCoords(-12, -23)).toBe(true);
    expect(isIsoDateArtifactOceanCoords(-22.9068, -43.1729)).toBe(false); // Rio de Janeiro
    expect(isIsoDateArtifactOceanCoords(-12.0464, -77.0428)).toBe(false); // Lima
    expect(isIsoDateArtifactOceanCoords(-7.9467, -14.3559)).toBe(false); // Ascension Island

    const mem = new Map<string, string>();
    const mockLS = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    };
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { localStorage: mockLS };
    try {
      mem.set(
        COARSE_HOME_ANCHOR_STORAGE_KEY,
        JSON.stringify({ lat: -12, lng: -22, savedAt: Date.now() }),
      );
      expect(loadCoarseHomeAnchor()).toBeNull();
      expect(mem.has(COARSE_HOME_ANCHOR_STORAGE_KEY)).toBe(false);

      saveCoarseHomeAnchor([-12, -22]);
      expect(mem.has(COARSE_HOME_ANCHOR_STORAGE_KEY)).toBe(false);

      const fallbackAnchor = getSoftProximityAnchor([-12, -22]);
      expect(fallbackAnchor.source).toBe("region");
    } finally {
      if (prevWin === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWin;
      }
    }
  });

  it("strictly allowlists HTTPS Google Apps Script webhook hosts", () => {
    expect(
      isAllowedAppsScriptWebhookUrl("https://script.google.com/macros/s/AKfycb123456789/exec"),
    ).toBe(true);
    expect(
      isAllowedAppsScriptWebhookUrl("https://script.googleusercontent.com/macros/echo?user_content_key=abc"),
    ).toBe(true);
    expect(
      isAllowedAppsScriptWebhookUrl("http://script.google.com/macros/s/AKfycb123456789/exec"),
    ).toBe(false);
    expect(
      isAllowedAppsScriptWebhookUrl("https://evil.example.com/script.google.com/exec"),
    ).toBe(false);
    expect(isAllowedAppsScriptWebhookUrl("")).toBe(false);
  });

  it("extracts Google Drive file IDs strictly while rejecting folders and non-Drive hosts", () => {
    expect(
      extractGoogleDriveFileId("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view?usp=sharing"),
    ).toBe("1AbCdEfGhIjKlMnOpQrSt");
    expect(
      extractGoogleDriveFileId("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrSt"),
    ).toBe("1AbCdEfGhIjKlMnOpQrSt");
    expect(
      extractGoogleDriveFileId("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrSt"),
    ).toBeNull();
    expect(
      extractGoogleDriveFileId("https://evil.example.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view"),
    ).toBeNull();
    expect(extractGoogleDriveFileId("")).toBeNull();

    // Capabilities cache renders camera-roll upload optimistically on frame 0 on non-static hosts
    __resetSubmitCapabilitiesCacheForTests();
    const cachedCaps = getCachedSubmitCapabilities();
    expect(cachedCaps.isHydrated).toBe(false);
    expect(cachedCaps.capabilities.directUpload).toBe(true);
    expect(cachedCaps.capabilities.maxMb).toBe(250);

    // Pure static deploys without VITE_API_ORIGIN deterministically disable directUpload
    vi.stubEnv("VITE_STATIC_DEPLOY", "true");
    try {
      __resetSubmitCapabilitiesCacheForTests();
      const staticCaps = getCachedSubmitCapabilities();
      expect(staticCaps.isHydrated).toBe(true);
      expect(staticCaps.capabilities.directUpload).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      __resetSubmitCapabilitiesCacheForTests();
    }
  });

  it("renders camera-roll upload optimistically on external-API builds and retries cold-starting capability fetches", async () => {
    __resetSubmitCapabilitiesCacheForTests();
    vi.stubEnv("VITE_API_ORIGIN", "https://apexskillrun.onrender.com");
    const origFetch = globalThis.fetch;

    try {
      const optimistic = getCachedSubmitCapabilities();
      expect(optimistic.isHydrated).toBe(false);
      expect(optimistic.capabilities.directUpload).toBe(true);

      let calls = 0;
      globalThis.fetch = vi.fn(async () => {
        calls++;
        if (calls === 1) {
          return new Response("Service waking up", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            webhookConfigured: true,
            directUpload: true,
            provider: "gdrive",
            maxBytes: 262144000,
            maxMb: 250,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as unknown as typeof fetch;

      const hydrated = await prefetchSubmitCapabilities(true);
      expect(calls).toBe(2);
      expect(hydrated?.directUpload).toBe(true);
      expect(hydrated?.provider).toBe("gdrive");
      expect(getCachedSubmitCapabilities().isHydrated).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      vi.unstubAllEnvs();
      __resetSubmitCapabilitiesCacheForTests();
    }
  });

  it("toggles and deduplicates comma-separated Surface Textures tokens within the 120-char cap", () => {
    expect(parseCommaSeparatedTokens("Concrete, Brick, concrete ,  Rail ")).toEqual([
      "Concrete",
      "Brick",
      "Rail",
    ]);
    expect(hasCommaSeparatedToken("Concrete, Brick", "brick")).toBe(true);
    expect(hasCommaSeparatedToken("Concrete, Brick", "Metal")).toBe(false);

    let value = "";
    value = toggleCommaSeparatedToken(value, "Concrete");
    value = toggleCommaSeparatedToken(value, "Rail");
    expect(value).toBe("Concrete, Rail");
    expect(toggleCommaSeparatedToken(value, "concrete")).toBe("Rail");

    // Rejects additions that exceed maxLength
    const nearLimit = "Concrete, Brick, Metal, Rail, Stone, Wood, Painted, Sandstone, Granite";
    expect(toggleCommaSeparatedToken(nearLimit, "Brushed Stainless Handrail", 80)).toBe(nearLimit);
  });

  it("extracts native video track FPS from MP4 mdhd + hdlr('vide') + stts atoms while ignoring audio tracks", () => {
    expect(snapDetectedVideoFps(23.976)).toBe(24);
    expect(snapDetectedVideoFps(29.97)).toBe(30);
    expect(snapDetectedVideoFps(59.94)).toBe(60);
    expect(snapDetectedVideoFps(119.88)).toBe(120);
    expect(snapDetectedVideoFps(0)).toBeUndefined();
    expect(snapDetectedVideoFps(999)).toBeUndefined();

    const makeAtom = (type: string, payload: Uint8Array): Uint8Array => {
      const box = new Uint8Array(8 + payload.byteLength);
      const dv = new DataView(box.buffer);
      dv.setUint32(0, box.byteLength, false);
      for (let i = 0; i < 4; i++) box[4 + i] = type.charCodeAt(i);
      box.set(payload, 8);
      return box;
    };
    const concatAtoms = (...boxes: Uint8Array[]): Uint8Array => {
      const total = boxes.reduce((acc, b) => acc + b.byteLength, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const b of boxes) {
        out.set(b, offset);
        offset += b.byteLength;
      }
      return out;
    };
    const makeTrak = (handler: "soun" | "vide", timescale: number, count: number, delta: number) => {
      // mdhd v0: 4B ver/flags + 4B create + 4B mod + 4B timescale + 4B duration = 20B
      const mdhdBody = new Uint8Array(20);
      new DataView(mdhdBody.buffer).setUint32(12, timescale, false);
      // hdlr: 4B ver/flags + 4B pre_defined + 4B handler_type + 12B reserved = 24B
      const hdlrBody = new Uint8Array(24);
      for (let i = 0; i < 4; i++) hdlrBody[8 + i] = handler.charCodeAt(i);
      // stts: 4B ver/flags + 4B entry_count(1) + 4B sample_count + 4B sample_delta = 16B
      const sttsBody = new Uint8Array(16);
      const sttsDv = new DataView(sttsBody.buffer);
      sttsDv.setUint32(4, 1, false);
      sttsDv.setUint32(8, count, false);
      sttsDv.setUint32(12, delta, false);

      const stbl = makeAtom("stbl", makeAtom("stts", sttsBody));
      const minf = makeAtom("minf", stbl);
      const mdia = makeAtom(
        "mdia",
        concatAtoms(makeAtom("mdhd", mdhdBody), makeAtom("hdlr", hdlrBody), minf),
      );
      return makeAtom("trak", mdia);
    };

    // Audio track first (48kHz, 1024 delta => ~46.875 packets/sec) + NTSC 59.94fps video track (60000 / 1001)
    const audioTrak = makeTrak("soun", 48000, 200, 1024);
    const videoTrak = makeTrak("vide", 60000, 180, 1001);
    const moov = makeAtom("moov", concatAtoms(audioTrak, videoTrak));

    const parsed = parseMp4MoovMetadata(moov.buffer);
    expect(parsed.fps).toBe(60);
  });
});

describe("CSV parser pending approval gates & snapshot sync", () => {
  it("hides PENDING Challenges in processSetListData while publishing approved ones", () => {
    const setsCsv = [
      '"","#","Course","Description","CHALLENGE STATS Points","Type","Textures","City","State/Province","Country","Flag","Coordinates","Google Maps","Date set","CHALLENGE SETTERS Leads","Assistants","GAME MODE All-time?","2026?"',
      '"","1","DENVER 1","running jump","80","Campus","Concrete","Denver","Colorado","USA","🇺🇸","39.74,-105.00","","2023-04-09","Olof Wood","","YES","YES"',
      '"","","DENVER 15","unapproved test","65","Street","Brick","Denver","Colorado","USA","🇺🇸","39.75,-105.01","","2026-12-03","New Setter","","PENDING","PENDING"',
    ].join("\n");

    const parsed = processSetListData(setsCsv);
    expect(parsed["DENVER 1"]).toBeDefined();
    expect(parsed["DENVER 1"].textures).toBe("Concrete");
    expect(parsed["DENVER 15"]).toBeUndefined();
  });

  it("excludes pending ⏳ and rejected ❌ rows from both rankings AND recentFeed while tracking Send ID status", () => {
    const liveCsv = [
      '"","Date ","Challenge ","Player ","✅ / ❌ ","Division ","Event ","Video proof ","Filmer ","Camera ","Shoes ","Challenge ID ","Player ID ","Send ID ","Country ","🏴 ","Review Note"',
      '"","2026-12-03","DENVER 1","Pending Athlete","⏳","M","","https://youtube.com/shorts/LS8PR7rTSxk","","","","","","SND-PEND01","Canada","🇨🇦",""',
      '"","2026-12-03","DENVER 1","Rejected Athlete","❌","M","","https://youtube.com/shorts/ulEYOcFRJuY","","","","","","SND-REJ002","USA","🇺🇸","Cut off landing"',
      '"","2026-12-03","DENVER 1","Approved Athlete","✅","F","","https://youtube.com/shorts/VS84a7Bhui4","","","","","","SND-OK0003","Japan","🇯🇵",""',
    ].join("\n");

    const sets = processSetListData(
      '"","#","Course","CHALLENGE STATS Points","City","Country","Flag","GAME MODE All-time?","2026?"\n"","1","DENVER 1","80","Denver","USA","🇺🇸","YES","YES"',
    );
    const live = processLiveFeedData(liveCsv, {}, sets, { seasonYear: 2026 });

    expect(live.allTimeRankings.map((p) => p.name)).toEqual(["Approved Athlete"]);
    // Critical regression check: recentFeed must NEVER leak pending/rejected rows to Home or Live Ticker
    expect(live.recentFeed.map((f) => f.name)).toEqual(["Approved Athlete"]);
    expect(live.athleteMetadata["approvedathlete"]?.region).toBe("🇯🇵");
    expect(live.athleteMetadata["approvedathlete"]?.countryName).toBe("Japan");

    expect(live.submissionStatuses?.["SND-PEND01"]).toEqual({ status: "pending" });
    expect(live.submissionStatuses?.["SND-REJ002"]).toEqual({
      status: "rejected",
      note: "Cut off landing",
    });
    expect(live.submissionStatuses?.["SND-OK0003"]).toEqual({ status: "approved" });

    // Directory snapshot serialization & hydration must preserve submissionStatuses
    const dirWire = serializeDirectorySnapshot({
      data: [],
      season26Data: [],
      lbAT: { M: {}, F: {} },
      atMet: {},
      recentFeed: [],
      masterSkillList: [],
      settersWithImpact: [],
      teamsAggregated: [],
      submissionStatuses: live.submissionStatuses,
    } as unknown as ASRDataContext);
    const hydrated = hydrateSnapshot(dirWire);
    expect(hydrated.submissionStatuses?.["SND-REJ002"]).toEqual({
      status: "rejected",
      note: "Cut off landing",
    });
  });

  it("suppresses unpublished CHL-* / (PENDING) LIVE FEED rows to prevent UNKNOWN/LVL 0 ghost challenges until published in CHALLENGE STATS", () => {
    const setsCsv = [
      '"","#","Course","CHALLENGE STATS Points","City","Country","Flag","GAME MODE All-time?","2026?"',
      '"","1","DENVER 1","80","Denver","USA","🇺🇸","YES","YES"',
      '"","","GOLDEN 8","55","Golden","USA","🇺🇸","PENDING","PENDING"',
    ].join("\n");

    const liveCsv = [
      '"","Date ","Challenge ","Player ","✅ / ❌ ","Division ","Event ","Video proof ","Filmer ","Camera ","Shoes ","Challenge ID ","Player ID ","Send ID ","Country ","🏴 ","Review Note"',
      '"","2026-12-05","GOLDEN 8","Zach Wiegert","✅","M","","https://youtube.com/shorts/LS8PR7rTSxk","","","","","","CHL-GHOST1","USA","🇺🇸",""',
      '"","2026-12-05","DENVER (PENDING)","Zach Wiegert","✅","M","","https://youtube.com/shorts/ulEYOcFRJuY","","","","","","CHL-PEND02","USA","🇺🇸",""',
      '"","2026-12-05","DENVER 1","Zach Wiegert","✅","M","","https://youtube.com/shorts/VS84a7Bhui4","","","","","","CHL-LIVE03","USA","🇺🇸",""',
    ].join("\n");

    const sets = processSetListData(setsCsv);
    expect(sets["GOLDEN 8"]).toBeUndefined();

    const live = processLiveFeedData(liveCsv, {}, sets, { seasonYear: 2026 });

    // Only the published DENVER 1 send should enter rankings & recentFeed
    expect(live.allTimeRankings.map((p) => p.name)).toEqual(["Zach Wiegert"]);
    expect(live.allTimeRankings[0].sends).toBe(1);
    expect(live.recentFeed).toHaveLength(1);
    expect(live.recentFeed[0].skillName).toBe("DENVER 1");

    // Half-approved CHL-* rows must stay pending in submissionStatuses until CHALLENGE STATS publishes them
    expect(live.submissionStatuses?.["CHL-GHOST1"]).toEqual({
      status: "pending",
      challenge: "GOLDEN 8",
    });
    expect(live.submissionStatuses?.["CHL-PEND02"]).toEqual({
      status: "pending",
    });
    expect(live.submissionStatuses?.["CHL-LIVE03"]).toEqual({
      status: "approved",
      challenge: "DENVER 1",
    });
  });

  it("parses optional Felt LVL repeater grade votes (1..100) on LIVE FEED sends and formats Skool fallback templates", () => {
    const sets = processSetListData(
      '"","#","Course","CHALLENGE STATS Points","City","Country","Flag","GAME MODE All-time?","2026?"\n"","1","DENVER 1","80","Denver","USA","🇺🇸","YES","YES"',
    );
    const liveCsv = [
      '"","Date ","Challenge ","Player ","✅ / ❌ ","Division ","Event ","Video proof ","Filmer ","Camera ","Shoes ","Challenge ID ","Player ID ","Send ID ","Country ","🏴 ","Review Note","Felt LVL"',
      '"","2026-12-06","DENVER 1","Olof Wood","✅","M","","https://youtube.com/shorts/LS8PR7rTSxk","","","","","","SND-VOTE01","USA","🇺🇸","","85"',
      '"","2026-12-07","DENVER 1","Alex Rivera","✅","F","","https://youtube.com/shorts/VS84a7Bhui4","","","","","","SND-VOTE02","USA","🇺🇸","","999"',
    ].join("\n");

    const live = processLiveFeedData(liveCsv, {}, sets, { seasonYear: 2026 });
    const runs = live.skillRunsHistory["DENVER 1"] || [];
    expect(runs).toHaveLength(2);
    expect(runs.find((r) => r.name === "Olof Wood")?.feltLvl).toBe(85);
    // Out-of-range value (999) is cleanly rejected and omitted
    expect(runs.find((r) => r.name === "Alex Rivera")?.feltLvl).toBeUndefined();

    const skoolWithVote = buildPostSubmitSkoolTemplate({
      kind: "send",
      sendId: "SND-VOTE01",
      playerName: "Olof Wood",
      challengeName: "DENVER 1",
      lvl: 80,
      feltLvl: 85,
      location: "Denver, USA",
      date: "2026-12-06",
      videoUrl: "https://youtube.com/shorts/LS8PR7rTSxk",
    });
    expect(skoolWithVote).toContain("Repeater LVL Vote: LVL 85");
  });

  it("persists shoes/camera indefinitely while expiring session filmer after 12h and syncs division on pin", () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevLS = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
    (globalThis as { localStorage?: unknown }).localStorage = mockStorage;
    try {
      const now = Date.now();
      saveLastSubmitter({
        playerName: "Alex Rivera",
        division: "F",
        country: "USA",
        shoes: "Ollo Alpha",
        camera: "iPhone 16 Pro",
        filmer: "Jordan Lee",
      });

      const fresh = loadLastSubmitter(now + 60_000);
      expect(fresh?.playerName).toBe("Alex Rivera");
      expect(fresh?.shoes).toBe("Ollo Alpha");
      expect(fresh?.camera).toBe("iPhone 16 Pro");
      expect(fresh?.filmer).toBe("Jordan Lee");

      const afterSession = loadLastSubmitter(now + SESSION_FILMER_TTL_MS + 60_000);
      expect(afterSession?.playerName).toBe("Alex Rivera");
      expect(afterSession?.shoes).toBe("Ollo Alpha");
      expect(afterSession?.camera).toBe("iPhone 16 Pro");
      expect(afterSession?.filmer).toBeUndefined();

      // Pinning a player with explicit gender auto-syncs global division gen
      useAppStore.getState().setGen("M");
      useAppStore.getState().setPinnedPlayerKey("alexrivera", "F");
      expect(useAppStore.getState().pinnedPlayerKey).toBe("alexrivera");
      expect(useAppStore.getState().gen).toBe("F");

      useAppStore.getState().setPinnedPlayerKey("ryanford", "M");
      expect(useAppStore.getState().gen).toBe("M");
      useAppStore.getState().setPinnedPlayerKey(null);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      if (prevLS === undefined) {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      } else {
        (globalThis as { localStorage?: unknown }).localStorage = prevLS;
      }
    }
  });

  it("enforces max-1 person cap for single fields while allowing multiple deduped setters and new custom names", () => {
    const samplePeople: PersonSuggestion[] = [
      {
        key: "taylorcarpenter",
        name: "Taylor Carpenter",
        gender: "M",
        subtitle: "MEN / 12 SENDS",
        weight: 13,
        searchKey: "taylor carpenter usa",
      },
      {
        key: "ryanford",
        name: "Ryan Ford",
        gender: "M",
        subtitle: "MEN / 30 SENDS",
        weight: 31,
        searchKey: "ryan ford usa",
      },
    ];

    // Single-name cap (Player & Filmer) strictly maxes out at 1 person
    expect(parseCommittedPeople("Taylor Carpenter, Ryan Ford", 1)).toEqual([
      "Taylor Carpenter",
    ]);
    expect(mergeCommittedPeople(["Taylor Carpenter"], ["Ryan Ford"], 1)).toEqual([
      "Taylor Carpenter",
    ]);
    expect(mergeCommittedPeople([], ["New Athlete", "Second Name"], 1)).toEqual([
      "New Athlete",
    ]);

    // Multi-name mode (Lead & Assistant Setters) allows multiple unique names
    expect(
      parseCommittedPeople(
        "Taylor Carpenter, Ryan Ford, taylor carpenter, Jordan Blake",
        Number.POSITIVE_INFINITY,
      ),
    ).toEqual(["Taylor Carpenter", "Ryan Ford", "Jordan Blake"]);
    expect(
      mergeCommittedPeople(
        ["Taylor Carpenter"],
        ["Ryan Ford", "Taylor Carpenter"],
        Number.POSITIVE_INFINITY,
      ),
    ).toEqual(["Taylor Carpenter", "Ryan Ford"]);

    // New player detection works for both single and multi modes
    expect(canAddCustomPersonName("Jordan Blake", new Set(), samplePeople)).toBe(true);
    expect(canAddCustomPersonName("J", new Set(), samplePeople)).toBe(false);
    expect(canAddCustomPersonName("taylor carpenter", new Set(), samplePeople)).toBe(false);
    expect(
      canAddCustomPersonName("Jordan Blake", new Set(["jordanblake"]), samplePeople),
    ).toBe(false);
  });

  it("unwraps both HTTP-200 JSON-enveloped relay chunks and raw direct Google Drive chunk responses", () => {
    // Relay HTTP-200 JSON envelope carrying Google Drive 308 + Range
    expect(
      parseDriveChunkResponse({
        status: 200,
        responseText: JSON.stringify({
          ok: true,
          driveStatus: 308,
          rangeHeader: "bytes=0-2097151",
        }),
        rangeHeader: null,
      }),
    ).toEqual({
      driveStatus: 308,
      rangeHeader: "bytes=0-2097151",
      fileId: "",
    });

    // Relay HTTP-200 JSON envelope carrying final Google Drive 200 + fileId
    expect(
      parseDriveChunkResponse({
        status: 200,
        responseText: JSON.stringify({
          ok: true,
          driveStatus: 200,
          rangeHeader: null,
          fileId: "1AbCdEfGhIjKlMnOpQrSt",
        }),
        rangeHeader: null,
      }),
    ).toEqual({
      driveStatus: 200,
      rangeHeader: null,
      fileId: "1AbCdEfGhIjKlMnOpQrSt",
    });

    // Relay HTTP-200 JSON envelope falling back to inner JSON body for fileId
    expect(
      parseDriveChunkResponse({
        status: 200,
        responseText: JSON.stringify({
          ok: true,
          driveStatus: 200,
          rangeHeader: null,
          body: JSON.stringify({ id: "1ZyXwVuTsRqPoNmLkJiHg" }),
        }),
        rangeHeader: null,
      }),
    ).toEqual({
      driveStatus: 200,
      rangeHeader: null,
      fileId: "1ZyXwVuTsRqPoNmLkJiHg",
    });

    // Relay HTTP-200 JSON envelope surfacing upstream Drive 503 error cleanly
    expect(
      parseDriveChunkResponse({
        status: 200,
        responseText: JSON.stringify({
          ok: false,
          driveStatus: 503,
          rangeHeader: null,
        }),
        rangeHeader: null,
      }),
    ).toEqual({
      driveStatus: 503,
      rangeHeader: null,
      fileId: "",
    });

    // Direct / legacy raw Google Drive 308 + Range header
    expect(
      parseDriveChunkResponse({
        status: 308,
        responseText: "",
        rangeHeader: "bytes=0-8388607",
      }),
    ).toEqual({
      driveStatus: 308,
      rangeHeader: "bytes=0-8388607",
      fileId: "",
    });

    // Direct / legacy raw Google Drive final 200/201 JSON { id }
    expect(
      parseDriveChunkResponse({
        status: 201,
        responseText: JSON.stringify({ id: "1DirectFileId987654321" }),
        rangeHeader: null,
      }),
    ).toEqual({
      driveStatus: 201,
      rangeHeader: null,
      fileId: "1DirectFileId987654321",
    });

    // Expired Google Drive resumable sessions (404 / 410) in both envelope and raw modes
    expect(
      parseDriveChunkResponse({
        status: 200,
        responseText: JSON.stringify({
          ok: false,
          driveStatus: 410,
          rangeHeader: null,
        }),
        rangeHeader: null,
      }),
    ).toEqual({
      driveStatus: 410,
      rangeHeader: null,
      fileId: "",
    });
    expect(
      parseDriveChunkResponse({
        status: 404,
        responseText: "Not Found",
        rangeHeader: null,
      }),
    ).toEqual({
      driveStatus: 404,
      rangeHeader: null,
      fileId: "",
    });
  });

  it("extracts date, GPS, and FPS when tail moov exceeds 1 MB via top-level 16B box hopping", async () => {
    const enc = new TextEncoder();
    const makeBox = (type: string, body: Uint8Array): Uint8Array => {
      const out = new Uint8Array(8 + body.byteLength);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, out.byteLength, false);
      for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
      out.set(body, 8);
      return out;
    };
    const concat = (...parts: Uint8Array[]): Uint8Array => {
      const out = new Uint8Array(parts.reduce((s, p) => s + p.byteLength, 0));
      let off = 0;
      for (const p of parts) {
        out.set(p, off);
        off += p.byteLength;
      }
      return out;
    };

    const ftyp = makeBox("ftyp", enc.encode("qt  \x00\x00\x02\x00qt  "));
    // 2 MB mdat payload ahead of a >1.4 MB tail moov (mvhd + udta sit >1.4 MB before EOF!)
    const mdat = makeBox("mdat", new Uint8Array(2 * 1024 * 1024));

    const mvhdBody = new Uint8Array(100);
    const unixSec = Math.floor(Date.UTC(2026, 7, 19, 15, 0, 0) / 1000);
    new DataView(mvhdBody.buffer).setUint32(4, unixSec + 2082844800, false);
    const mvhd = makeBox("mvhd", mvhdBody);
    const udta = makeBox("udta", makeBox("\u00a9xyz", enc.encode("+39.7392-104.9903+1609/")));

    // Video trak + 1.45 MB trailing sample-table padding so moov header is >1.45 MB from EOF
    const mdhdBody = new Uint8Array(20);
    const mdhdDv = new DataView(mdhdBody.buffer);
    mdhdDv.setUint32(12, 60000, false);
    mdhdDv.setUint32(16, 120 * 1001, false); // 120 frames @ 59.94fps
    const hdlrBody = new Uint8Array(24);
    hdlrBody.set(enc.encode("vide"), 8);
    const stszBody = new Uint8Array(12);
    new DataView(stszBody.buffer).setUint32(8, 120, false);
    const stbl = makeBox("stbl", makeBox("stsz", stszBody));
    const trak = makeBox(
      "trak",
      makeBox(
        "mdia",
        concat(makeBox("mdhd", mdhdBody), makeBox("hdlr", hdlrBody), makeBox("minf", stbl)),
      ),
    );
    const hugeFreeTail = makeBox("free", new Uint8Array(1500 * 1024));
    const moov = makeBox("moov", concat(mvhd, udta, trak, hugeFreeTail));

    const fullFile = new Blob([ftyp, mdat, moov], { type: "video/quicktime" });
    const meta = await extractVideoFileMetadata(fullFile);
    expect(meta.recordedDate).toBe("2026-08-19");
    expect(meta.coords).toEqual({ lat: 39.7392, lng: -104.9903 });
    expect(meta.fps).toBe(60);
  });

  it("parses ISO-BMFF FullBox meta with non-hdlr first child, UTF-16BE GPS, 3GPP binary loci, and VFR/Slo-Mo mdhd+stsz FPS", () => {
    const enc = new TextEncoder();
    const makeBox = (typeOrId: string | number[], body: Uint8Array): Uint8Array => {
      const out = new Uint8Array(8 + body.byteLength);
      new DataView(out.buffer).setUint32(0, out.byteLength, false);
      if (typeof typeOrId === "string") {
        for (let i = 0; i < 4; i++) out[4 + i] = typeOrId.charCodeAt(i);
      } else {
        out.set(typeOrId, 4);
      }
      out.set(body, 8);
      return out;
    };
    const concat = (...parts: Uint8Array[]): Uint8Array => {
      const out = new Uint8Array(parts.reduce((s, p) => s + p.byteLength, 0));
      let off = 0;
      for (const p of parts) {
        out.set(p, off);
        off += p.byteLength;
      }
      return out;
    };
    const encodeUtf16Be = (s: string): Uint8Array => {
      const out = new Uint8Array(s.length * 2);
      const dv = new DataView(out.buffer);
      for (let i = 0; i < s.length; i++) dv.setUint16(i * 2, s.charCodeAt(i), false);
      return out;
    };
    const makeKeyEntry = (name: string): Uint8Array => {
      const nb = enc.encode(name);
      const entry = new Uint8Array(8 + nb.byteLength);
      new DataView(entry.buffer).setUint32(0, entry.byteLength, false);
      entry.set(enc.encode("mdta"), 4);
      entry.set(nb, 8);
      return entry;
    };

    // 1) FullBox `meta` (4B 0x00000000) whose first child is `free` (not `hdlr`), where `ilst` precedes `keys`,
    // item #1 contains >5KB of calibration text with a decoy float pair "+12.3456-78.9012" (no trailing '/'),
    // and item #2 stores the real UTF-16BE (`typeIndicator === 2`) location string.
    const keysHdr = new Uint8Array(8);
    new DataView(keysHdr.buffer).setUint32(4, 2, false);
    const keysBox = makeBox(
      "keys",
      concat(
        keysHdr,
        makeKeyEntry("com.apple.quicktime.camera.calibration"),
        makeKeyEntry("com.apple.quicktime.location.ISO6709"),
      ),
    );
    const decoyText = `+12.3456-78.9012 ${"x".repeat(5200)}`;
    const item1 = makeBox(
      [0, 0, 0, 1],
      makeBox("data", concat(new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0]), enc.encode(decoyText))),
    );
    const item2 = makeBox(
      [0, 0, 0, 2],
      makeBox(
        "data",
        concat(
          new Uint8Array([0, 0, 0, 2, 0, 0, 0, 0]), // typeIndicator = 2 (UTF-16BE)
          encodeUtf16Be("+35.6762+139.6503+040.0/"),
        ),
      ),
    );
    const ilstBox = makeBox("ilst", concat(item1, item2));
    const fullBoxMeta = makeBox(
      "meta",
      concat(
        new Uint8Array([0, 0, 0, 0]), // FullBox version=0, flags=0
        makeBox("free", new Uint8Array(8)), // First child is `free`, NOT `hdlr`/`keys`/`ilst`!
        ilstBox, // `ilst` placed BEFORE `keys`
        keysBox,
      ),
    );
    const moovFullBox = makeBox("moov", fullBoxMeta);
    expect(parseMp4MoovMetadata(moovFullBox.buffer).coords).toEqual({
      lat: 35.6762,
      lng: 139.6503,
    });

    // 2) 3GPP TS 26.244 binary `loci` FullBox (longitude 16.16 first, latitude 16.16 second)
    const lociBody = new Uint8Array(4 + 2 + 5 + 1 + 12 + 6);
    const lociDv = new DataView(lociBody.buffer);
    lociBody.set(enc.encode("spot\0"), 6); // 5B null-terminated name at offset 6..10
    lociDv.setUint8(11, 0); // role = 0 (shooting location)
    lociDv.setInt32(12, Math.round(-105.2705 * 65536), false); // longitude first
    lociDv.setInt32(16, Math.round(40.015 * 65536), false); // latitude second
    lociDv.setInt32(20, Math.round(1655 * 65536), false); // altitude
    lociBody.set(enc.encode("earth\0"), 24);
    const moovLoci = makeBox("moov", makeBox("udta", makeBox("loci", lociBody)));
    const parsedLoci = parseMp4MoovMetadata(moovLoci.buffer);
    expect(parsedLoci.coords?.lat).toBeCloseTo(40.015, 3);
    expect(parsedLoci.coords?.lng).toBeCloseTo(-105.2705, 3);

    // 3) VFR / Slo-Mo clip with 1-frame poster `vide` track + main `vide` track whose first 600 stts entries
    // are a 30fps intro ramp while full-track mdhd + stsz average 240fps
    const makePosterTrak = () => {
      const mdhd = new Uint8Array(20);
      const dv = new DataView(mdhd.buffer);
      dv.setUint32(12, 600, false);
      dv.setUint32(16, 600, false);
      const hdlr = new Uint8Array(24);
      hdlr.set(enc.encode("vide"), 8);
      const stsz = new Uint8Array(12);
      new DataView(stsz.buffer).setUint32(8, 1, false);
      return makeBox(
        "trak",
        makeBox(
          "mdia",
          concat(makeBox("mdhd", mdhd), makeBox("hdlr", hdlr), makeBox("minf", makeBox("stbl", makeBox("stsz", stsz)))),
        ),
      );
    };
    const makeSloMoTrak = () => {
      const mdhd = new Uint8Array(20);
      const dv = new DataView(mdhd.buffer);
      dv.setUint32(12, 24000, false); // timescale = 24000
      dv.setUint32(16, 24000 * 10, false); // 10.0s total duration
      const hdlr = new Uint8Array(24);
      hdlr.set(enc.encode("vide"), 8);
      const stsz = new Uint8Array(12);
      new DataView(stsz.buffer).setUint32(8, 2400, false); // 2400 total frames => 240 fps

      // 600 single-frame VFR stts entries at 30fps (delta=800) followed by 1800 frames at high rate
      const entryCount = 601;
      const stts = new Uint8Array(8 + entryCount * 8);
      const sDv = new DataView(stts.buffer);
      sDv.setUint32(4, entryCount, false);
      for (let i = 0; i < 600; i++) {
        sDv.setUint32(8 + i * 8, 1, false);
        sDv.setUint32(12 + i * 8, 800, false); // 24000 / 800 = 30fps intro
      }
      sDv.setUint32(8 + 600 * 8, 1800, false);
      sDv.setUint32(12 + 600 * 8, 60, false);

      return makeBox(
        "trak",
        makeBox(
          "mdia",
          concat(
            makeBox("mdhd", mdhd),
            makeBox("hdlr", hdlr),
            makeBox("minf", makeBox("stbl", concat(makeBox("stsz", stsz), makeBox("stts", stts)))),
          ),
        ),
      );
    };
    const sloMoMoov = makeBox("moov", concat(makePosterTrak(), makeSloMoTrak()));
    expect(parseMp4MoovMetadata(sloMoMoov.buffer).fps).toBe(240);
  });

  it("preserves submitModalContext when re-opening a minimized modal via generic openSubmitModal() and pauses upload retries while hidden", async () => {
    const initialCtx = { mode: "send" as const, challengeName: "BOULDER 1", challengeLvl: 55 };
    useAppStore.getState().openSubmitModal(initialCtx);
    useAppStore.getState().setIsSubmitMinimized(true);

    // Tapping generic "+ Submit" (null/undefined context) while minimized re-expands without clobbering context
    useAppStore.getState().openSubmitModal();
    expect(useAppStore.getState().isSubmitModalOpen).toBe(true);
    expect(useAppStore.getState().isSubmitMinimized).toBe(false);
    expect(useAppStore.getState().submitModalContext).toEqual(initialCtx);
    useAppStore.getState().setIsSubmitModalOpen(false);

    // waitForForegroundAndOnline returns immediately when visible + online
    expect(await waitForForegroundAndOnline({ aborted: false }, 500, 0)).toBe(false);

    // And exits cleanly without hanging if task is aborted while hidden
    const task = { aborted: true };
    expect(await waitForForegroundAndOnline(task, 500, 0)).toBe(false);
  });
});




