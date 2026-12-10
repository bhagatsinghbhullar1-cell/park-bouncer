import crypto from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import QRCode from "qrcode";
import {
  AnalyzeSensorFrameBody,
  AnalyzeSensorFrameParams,
  BookSpotBody,
  BookSpotParams,
  CheckInReservationParams,
  ConnectSensorBody,
  CreateSensorSessionBody,
  DisconnectSensorBody,
  DisconnectSensorParams,
  DiscoverNearbySpotsBody,
  GenerateBouncerSpeechBody,
  GetSpotParams,
  ReleaseReservationParams,
  UpdateBouncerStateBody,
  UpdateBouncerStateParams,
} from "@workspace/api-zod";
import {
  addSseClient,
  applyDetectionObservation,
  bookParkingSpot,
  checkInGuestReservation,
  connectSensorByToken,
  createPairingSessionRecord,
  disconnectSpotSensor,
  discoverOrCreateNearbySpots,
  getParkingSpot,
  getSystemSummary,
  listActivityEvents,
  listAllReservations,
  listParkingSpots,
  recordWarningPlayed,
  releaseGuestReservation,
  removeSseClient,
  updateSpotBouncerConfig,
  validateSensorTokenForSpot,
} from "../lib/parkStore";
import {
  analyzeParkingImageWithOpenRouter,
  getOpenRouterConfig,
  pickRandomBouncerLine,
  synthesizeBouncerSpeech,
} from "../lib/openrouter";

const router: IRouter = Router();

function resolvePublicOrigin(req: Request, requestedOrigin?: string): string {
  if (requestedOrigin && /^https?:\/\//i.test(requestedOrigin)) {
    return requestedOrigin.replace(/\/$/, "");
  }
  const forwardedHost = req.header("x-forwarded-host") || req.header("host");
  const forwardedProto = req.header("x-forwarded-proto") || "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`.replace(/\/$/, "");
  }
  if (process.env.REPLIT_DEV_DOMAIN) {
    return `https://${process.env.REPLIT_DEV_DOMAIN}`.replace(/\/$/, "");
  }
  return "https://localhost";
}

// Real-time Server-Sent Events stream for laptop <-> phone sync
router.get("/events", (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  addSseClient(res);

  res.write(
    `event: connected\ndata: ${JSON.stringify({
      serverTime: new Date().toISOString(),
      spots: listParkingSpots(),
    })}\n\n`,
  );

  const heartbeat = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      clearInterval(heartbeat);
      removeSseClient(res);
    }
  }, 20_000);

  req.on("close", () => {
    clearInterval(heartbeat);
    removeSseClient(res);
  });
});

// System & OpenRouter status
router.get("/system/status", (_req: Request, res: Response) => {
  const orConfig = getOpenRouterConfig();
  const summary = getSystemSummary();

  res.json({
    openrouterConfigured: orConfig.configured,
    visionModel: orConfig.visionModel,
    ttsModel: orConfig.ttsModel,
    missingSecrets: orConfig.missingSecrets,
    serverTime: new Date().toISOString(),
    ...summary,
  });
});

// Parking spots
router.get("/spots", (_req: Request, res: Response) => {
  res.json(listParkingSpots());
});

router.post("/spots/discover", (req: Request, res: Response) => {
  const parsed = DiscoverNearbySpotsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Valid lat and lng coordinates are required." });
    return;
  }

  const nearby = discoverOrCreateNearbySpots(
    parsed.data.lat,
    parsed.data.lng,
    parsed.data.label,
    parsed.data.count ?? 3,
  );

  res.json(nearby);
});

router.get("/spots/:spotId", (req: Request, res: Response) => {
  const parsed = GetSpotParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid spot ID." });
    return;
  }

  const spot = getParkingSpot(parsed.data.spotId);
  if (!spot) {
    res.status(404).json({ error: "Parking spot not found." });
    return;
  }

  res.json(spot);
});

router.post("/spots/:spotId/book", (req: Request, res: Response) => {
  const paramsResult = BookSpotParams.safeParse(req.params);
  const bodyResult = BookSpotBody.safeParse(req.body);
  if (!paramsResult.success || !bodyResult.success) {
    res.status(400).json({ error: "Please provide a guest name and valid duration (15-720 minutes)." });
    return;
  }

  const result = bookParkingSpot(
    paramsResult.data.spotId,
    bodyResult.data.guestName,
    bodyResult.data.durationMinutes,
    bodyResult.data.vehicleNote,
  );

  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.status(201).json(result);
});

// Reservations
router.get("/reservations", (_req: Request, res: Response) => {
  res.json(listAllReservations());
});

router.post("/reservations/:reservationId/check-in", (req: Request, res: Response) => {
  const parsed = CheckInReservationParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid reservation ID." });
    return;
  }

  const result = checkInGuestReservation(parsed.data.reservationId);
  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.json(result);
});

router.post("/reservations/:reservationId/release", (req: Request, res: Response) => {
  const parsed = ReleaseReservationParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid reservation ID." });
    return;
  }

  const result = releaseGuestReservation(parsed.data.reservationId);
  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.json(result);
});

// Sensor QR pairing
router.post("/sensors/pair", async (req: Request, res: Response) => {
  const parsed = CreateSensorSessionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "spotId is required to create a sensor pairing session." });
    return;
  }

  const spot = getParkingSpot(parsed.data.spotId);
  if (!spot) {
    res.status(404).json({ error: "Parking spot not found." });
    return;
  }

  const token = crypto.randomBytes(20).toString("hex");
  const origin = resolvePublicOrigin(req, parsed.data.origin);
  const connectUrl = `${origin}/sensor/connect?spotId=${encodeURIComponent(spot.id)}&token=${encodeURIComponent(token)}`;

  try {
    const qrDataUrl = await QRCode.toDataURL(connectUrl, {
      width: 340,
      margin: 2,
      color: {
        dark: "#0b0d0a",
        light: "#ffffff",
      },
    });

    const session = createPairingSessionRecord(spot.id, origin, qrDataUrl, token, connectUrl);
    if (!session) {
      res.status(404).json({ error: "Parking spot not found." });
      return;
    }

    res.status(201).json(session);
  } catch (err) {
    req.log.error({ err }, "Failed to generate QR code");
    res.status(500).json({ error: "Failed to generate QR code." });
  }
});

router.post("/sensors/connect", (req: Request, res: Response) => {
  const parsed = ConnectSensorBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "spotId and token are required." });
    return;
  }

  const result = connectSensorByToken(
    parsed.data.spotId,
    parsed.data.token,
    parsed.data.deviceLabel,
  );
  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.json({
    sessionId: result.session.sessionId,
    spotId: result.session.spotId,
    connected: result.session.connected,
    armed: result.session.armed,
    profanityMode: result.session.profanityMode,
    muted: result.session.muted,
    volume: result.session.volume,
    spot: result.spot,
  });
});

router.post("/sensors/:spotId/disconnect", (req: Request, res: Response) => {
  const paramsResult = DisconnectSensorParams.safeParse(req.params);
  DisconnectSensorBody.safeParse(req.body ?? {});
  if (!paramsResult.success) {
    res.status(400).json({ error: "Invalid spot ID." });
    return;
  }

  const spot = disconnectSpotSensor(paramsResult.data.spotId);
  if (!spot) {
    res.status(404).json({ error: "Parking spot not found." });
    return;
  }

  res.json(spot);
});

router.patch("/sensors/:spotId/bouncer", (req: Request, res: Response) => {
  const paramsResult = UpdateBouncerStateParams.safeParse(req.params);
  const bodyResult = UpdateBouncerStateBody.safeParse(req.body);
  if (!paramsResult.success || !bodyResult.success) {
    res.status(400).json({ error: "Invalid bouncer configuration." });
    return;
  }

  const result = updateSpotBouncerConfig(paramsResult.data.spotId, bodyResult.data);
  if ("error" in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.json({
    sessionId: result.session.sessionId,
    spotId: result.session.spotId,
    connected: result.session.connected,
    armed: result.session.armed,
    profanityMode: result.session.profanityMode,
    muted: result.session.muted,
    volume: result.session.volume,
    spot: result.spot,
  });
});

// AI Camera Vision Analysis
router.post("/sensors/:spotId/analyze", async (req: Request, res: Response) => {
  const paramsResult = AnalyzeSensorFrameParams.safeParse(req.params);
  const bodyResult = AnalyzeSensorFrameBody.safeParse(req.body);
  if (!paramsResult.success || !bodyResult.success) {
    res.status(400).json({ error: "Valid spotId, token, and imageBase64 are required." });
    return;
  }

  const { spotId } = paramsResult.data;
  const { token, imageBase64 } = bodyResult.data;

  const spot = getParkingSpot(spotId);
  if (!spot) {
    res.status(404).json({ error: "Parking spot not found." });
    return;
  }

  const session = validateSensorTokenForSpot(spotId, token);
  if (!session) {
    res.status(400).json({ error: "Sensor session is invalid or disconnected. Re-scan QR code." });
    return;
  }

  const vision = await analyzeParkingImageWithOpenRouter(imageBase64);
  const candidateLine = pickRandomBouncerLine(session.profanityMode);

  const outcome = applyDetectionObservation(
    spotId,
    vision.rawStatus,
    vision.confidence,
    candidateLine,
  );

  res.json({
    rawStatus: vision.rawStatus,
    confidence: vision.confidence,
    consecutiveCount: outcome.consecutiveCount,
    stateChanged: outcome.stateChanged,
    confirmedOccupancy: outcome.confirmedOccupancy,
    unauthorized: outcome.unauthorized,
    shouldTriggerAlarm: outcome.shouldTriggerAlarm,
    warningLine: outcome.warningLine,
    cooldownRemainingSec: outcome.cooldownRemainingSec,
    spot: outcome.spot,
    error: vision.error,
    missingApiKey: vision.missingApiKey,
  });
});

// AI Parking Bouncer Speech (OpenRouter TTS + server cache)
router.post("/bouncer/speak", async (req: Request, res: Response) => {
  const parsed = GenerateBouncerSpeechBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "spotId and profanityMode are required." });
    return;
  }

  const speech = await synthesizeBouncerSpeech(
    parsed.data.profanityMode,
    parsed.data.customLine,
  );

  recordWarningPlayed(parsed.data.spotId, speech.line, Boolean(parsed.data.isTest));
  res.json(speech);
});

// Live Activity Feed
router.get("/activity", (_req: Request, res: Response) => {
  res.json(listActivityEvents());
});

export default router;
