import crypto from "node:crypto";
import type { Response } from "express";
import {
  loadInitialStateFromSupabase,
  saveActivityToSupabase,
  saveBookingToSupabase,
} from "./supabase";

export type SpotStatus = "AVAILABLE" | "RESERVED" | "OCCUPIED" | "UNAUTHORIZED";
export type OccupancyState = "free" | "occupied" | "uncertain";
export type ReservationStatus = "RESERVED" | "AUTHORIZED" | "RELEASED";
export type ActivityEventType =
  | "SPOT_BOOKED"
  | "SENSOR_CONNECTED"
  | "SENSOR_DISCONNECTED"
  | "SPACE_OCCUPIED"
  | "SPACE_CLEARED"
  | "UNAUTHORIZED_DETECTED"
  | "BOUNCER_ARMED"
  | "BOUNCER_DISARMED"
  | "BOUNCER_ACTIVATED"
  | "WARNING_PLAYED"
  | "OWNER_CHECKED_IN"
  | "SPACE_RELEASED";

export interface ReservationRecord {
  id: string;
  spotId: string;
  spotName: string;
  locationLabel: string;
  guestName: string;
  vehicleNote: string | null;
  durationMinutes: number;
  demoTotalCad: number;
  status: ReservationStatus;
  authorized: boolean;
  createdAt: string;
  checkedInAt: string | null;
  releasedAt: string | null;
  expiresAt: string;
}

export interface ParkingSpotRecord {
  id: string;
  code: string;
  name: string;
  locationLabel: string;
  address: string;
  disclaimer: string;
  lat: number;
  lng: number;
  hourlyRateCad: number;
  status: SpotStatus;
  occupancy: OccupancyState;
  sensorConnected: boolean;
  sensorArmed: boolean;
  sensorDeviceLabel: string | null;
  lastDetectionAt: string | null;
  lastDetectionConfidence: number | null;
  lastDetectionRawStatus: string | null;
  activeReservationId: string | null;
  activeReservation: ReservationRecord | null;
  bouncerAlertActive: boolean;
  lastWarningLine: string | null;
  lastWarningAt: string | null;
}

export interface SensorSessionRecord {
  sessionId: string;
  spotId: string;
  token: string;
  connectUrl: string;
  qrDataUrl: string;
  expiresAt: string;
  connected: boolean;
  armed: boolean;
  profanityMode: boolean;
  muted: boolean;
  volume: number;
  deviceLabel: string | null;
}

export interface ActivityEventRecord {
  id: string;
  type: ActivityEventType;
  spotId: string;
  title: string;
  message: string;
  severity: "info" | "success" | "warning" | "danger";
  timestamp: string;
  metadata: Record<string, unknown> | null;
}

interface SpotDetectionTracker {
  confirmedOccupancy: "free" | "occupied";
  pendingStatus: "free" | "occupied" | null;
  consecutiveCount: number;
  lastAlarmTriggeredAt: number;
}

const ALARM_COOLDOWN_MS = 18_000;
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_ACTIVITY_ITEMS = 120;

const spots = new Map<string, ParkingSpotRecord>();
const reservations = new Map<string, ReservationRecord>();
const sensorSessionsByToken = new Map<string, SensorSessionRecord>();
const activeSessionBySpot = new Map<string, SensorSessionRecord>();
const detectionTrackers = new Map<string, SpotDetectionTracker>();
const activityLog: ActivityEventRecord[] = [];
const sseClients = new Set<Response>();

let nextSpotNumber = 1;

function registerSpot(spot: ParkingSpotRecord): void {
  spots.set(spot.id, spot);
  detectionTrackers.set(spot.id, {
    confirmedOccupancy: "free",
    pendingStatus: null,
    consecutiveCount: 0,
    lastAlarmTriggeredAt: 0,
  });
}

function makeSpot(input: {
  id: string;
  code: string;
  name: string;
  locationLabel: string;
  address: string;
  disclaimer: string;
  lat: number;
  lng: number;
  hourlyRateCad: number;
}): ParkingSpotRecord {
  return {
    ...input,
    status: "AVAILABLE",
    occupancy: "free",
    sensorConnected: false,
    sensorArmed: false,
    sensorDeviceLabel: null,
    lastDetectionAt: null,
    lastDetectionConfidence: null,
    lastDetectionRawStatus: null,
    activeReservationId: null,
    activeReservation: null,
    bouncerAlertActive: false,
    lastWarningLine: null,
    lastWarningAt: null,
  };
}

function initDemoSpot(): void {
  const initialSpots: ParkingSpotRecord[] = [
    makeSpot({
      id: "001",
      code: "001",
      name: "Parking Spot #001",
      locationLabel: "Near Northeastern University, Toronto",
      address: "375 Queen Street West, Toronto, Ontario, M5V 2A5, Canada",
      disclaimer:
        "Demonstration spot near Northeastern University — Toronto Campus. Not officially operated by Northeastern University.",
      // Exact OpenStreetMap Nominatim geocoded coordinates for 375 Queen Street West, Toronto, ON
      lat: 43.6489564,
      lng: -79.3937897,
      hourlyRateCad: 4.5,
    }),
    makeSpot({
      id: "002",
      code: "002",
      name: "Spadina & King Courtyard Lot",
      locationLabel: "Entertainment District, Toronto",
      address: "420 King Street West, Toronto, ON",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 43.6458,
      lng: -79.3949,
      hourlyRateCad: 5.0,
    }),
    makeSpot({
      id: "003",
      code: "003",
      name: "Kensington Market Edge Bay",
      locationLabel: "Chinatown / Kensington, Toronto",
      address: "218 Baldwin Street, Toronto, ON",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 43.6542,
      lng: -79.3998,
      hourlyRateCad: 3.75,
    }),
    makeSpot({
      id: "004",
      code: "004",
      name: "Sainte-Catherine Ouest Deck",
      locationLabel: "Downtown Montréal, QC",
      address: "1155 Rue Sainte-Catherine Ouest, Montréal, QC",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 45.5008,
      lng: -73.5712,
      hourlyRateCad: 4.25,
    }),
    makeSpot({
      id: "005",
      code: "005",
      name: "Old Port Promenade Lot",
      locationLabel: "Vieux-Montréal, QC",
      address: "333 Rue de la Commune Ouest, Montréal, QC",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 45.4995,
      lng: -73.5535,
      hourlyRateCad: 5.5,
    }),
    makeSpot({
      id: "006",
      code: "006",
      name: "Plateau Saint-Denis Stall",
      locationLabel: "Plateau-Mont-Royal, Montréal",
      address: "4120 Rue Saint-Denis, Montréal, QC",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 45.5214,
      lng: -73.5754,
      hourlyRateCad: 3.5,
    }),
    makeSpot({
      id: "007",
      code: "007",
      name: "Gastown Water Street Lot",
      locationLabel: "Gastown, Vancouver, BC",
      address: "160 Water Street, Vancouver, BC",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 49.2841,
      lng: -123.1086,
      hourlyRateCad: 5.25,
    }),
    makeSpot({
      id: "008",
      code: "008",
      name: "Coal Harbour West Deck",
      locationLabel: "Downtown Vancouver, BC",
      address: "1055 West Hastings Street, Vancouver, BC",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 49.2877,
      lng: -123.1188,
      hourlyRateCad: 6.0,
    }),
    makeSpot({
      id: "009",
      code: "009",
      name: "Stephen Avenue Parkade",
      locationLabel: "Downtown Calgary, AB",
      address: "225 8 Avenue SW, Calgary, AB",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 51.0458,
      lng: -114.0669,
      hourlyRateCad: 4.0,
    }),
    makeSpot({
      id: "010",
      code: "010",
      name: "ByWard Market Lot",
      locationLabel: "ByWard Market, Ottawa, ON",
      address: "70 Clarence Street, Ottawa, ON",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 45.4285,
      lng: -75.6926,
      hourlyRateCad: 3.75,
    }),
    makeSpot({
      id: "011",
      code: "011",
      name: "Spring Garden Road Lot",
      locationLabel: "Downtown Halifax, NS",
      address: "5640 Spring Garden Road, Halifax, NS",
      disclaimer: "Demonstration parking lot for PARK BOUNCER hackathon preview.",
      lat: 44.6426,
      lng: -63.5781,
      hourlyRateCad: 3.25,
    }),
  ];

  for (const spot of initialSpots) {
    registerSpot(spot);
  }
  nextSpotNumber = initialSpots.length + 1;
}

initDemoSpot();

// Hydrate any saved bookings & activity from Supabase on server startup
void loadInitialStateFromSupabase().then(({ bookings, activities }) => {
  for (const b of bookings) {
    if (!reservations.has(b.id)) {
      reservations.set(b.id, b);
    }
    const spot = spots.get(b.spotId);
    if (spot && !spot.activeReservationId && b.status !== "RELEASED") {
      spot.activeReservationId = b.id;
      recomputeSpotStatus(spot);
    }
  }
  if (activities.length > 0 && activityLog.length === 0) {
    activityLog.push(...activities.slice(0, MAX_ACTIVITY_ITEMS));
  }
});

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const RANDOM_LOT_PREFIXES = [
  "Northside",
  "Central",
  "Cornerstone",
  "Metro",
  "Harbour",
  "Foundry",
  "Maple",
  "Midtown",
  "Laneway",
  "Civic",
  "Plaza",
  "Avenue",
];

const RANDOM_LOT_TYPES = [
  "Surface Lot",
  "Courtyard Bay",
  "Parkade Deck",
  "Curbside Stall",
  "Express Lot",
  "Private Bay",
];

export function discoverOrCreateNearbySpots(
  lat: number,
  lng: number,
  label?: string,
  desiredCount = 3,
): ParkingSpotRecord[] {
  const radiusKm = 2.5;
  const existingNearby = Array.from(spots.values()).filter(
    (s) => haversineKm(lat, lng, s.lat, s.lng) <= radiusKm,
  );

  const toCreate = Math.max(0, Math.min(desiredCount, 6) - existingNearby.length);
  const cleanLabel = label?.trim() || "Nearby Location";
  const created: ParkingSpotRecord[] = [];

  for (let i = 0; i < toCreate; i += 1) {
    const num = nextSpotNumber++;
    const code = String(num).padStart(3, "0");
    // Spread spots 120m - 550m around the target coordinates at varied angles
    const angle = (i * 2.1 + Math.random() * 1.1) % (Math.PI * 2);
    const distKm = 0.12 + Math.random() * 0.42;
    const dLat = (distKm / 111.32) * Math.cos(angle);
    const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    const dLng = (distKm / (111.32 * cosLat)) * Math.sin(angle);

    const prefix = RANDOM_LOT_PREFIXES[Math.floor(Math.random() * RANDOM_LOT_PREFIXES.length)];
    const kind = RANDOM_LOT_TYPES[Math.floor(Math.random() * RANDOM_LOT_TYPES.length)];
    const rate = Number((3 + Math.floor(Math.random() * 8) * 0.5).toFixed(2));

    const newSpot = makeSpot({
      id: code,
      code,
      name: `${prefix} ${kind} #${code}`,
      locationLabel: cleanLabel,
      address: `${cleanLabel} (${(lat + dLat).toFixed(4)}, ${(lng + dLng).toFixed(4)})`,
      disclaimer: "Random demonstration parking spot generated for PARK BOUNCER live discovery.",
      lat: Number((lat + dLat).toFixed(6)),
      lng: Number((lng + dLng).toFixed(6)),
      hourlyRateCad: rate,
    });

    registerSpot(newSpot);
    const hydrated = hydrateSpot(newSpot);
    created.push(hydrated);
    broadcastSse("spot_updated", hydrated);
  }

  return Array.from(spots.values())
    .filter((s) => haversineKm(lat, lng, s.lat, s.lng) <= radiusKm + 1)
    .sort((a, b) => haversineKm(lat, lng, a.lat, a.lng) - haversineKm(lat, lng, b.lat, b.lng))
    .map(hydrateSpot);
}

export function addSseClient(res: Response): void {
  sseClients.add(res);
}

export function removeSseClient(res: Response): void {
  sseClients.delete(res);
}

export function getSseClientCount(): number {
  return sseClients.size;
}

export function broadcastSse(event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

export function recordActivity(
  type: ActivityEventType,
  spotId: string,
  title: string,
  message: string,
  severity: "info" | "success" | "warning" | "danger",
  metadata: Record<string, unknown> | null = null,
): ActivityEventRecord {
  const entry: ActivityEventRecord = {
    id: `act_${crypto.randomBytes(6).toString("hex")}`,
    type,
    spotId,
    title,
    message,
    severity,
    timestamp: new Date().toISOString(),
    metadata,
  };
  activityLog.unshift(entry);
  if (activityLog.length > MAX_ACTIVITY_ITEMS) {
    activityLog.length = MAX_ACTIVITY_ITEMS;
  }
  void saveActivityToSupabase(entry);
  broadcastSse("activity_added", entry);
  return entry;
}

export function listActivityEvents(): ActivityEventRecord[] {
  return [...activityLog];
}

function hydrateSpot(spot: ParkingSpotRecord): ParkingSpotRecord {
  const activeReservation = spot.activeReservationId
    ? (reservations.get(spot.activeReservationId) ?? null)
    : null;
  return {
    ...spot,
    activeReservation: activeReservation ? { ...activeReservation } : null,
  };
}

export function recomputeSpotStatus(spot: ParkingSpotRecord): void {
  const tracker = detectionTrackers.get(spot.id);
  const occupied = tracker?.confirmedOccupancy === "occupied";
  const activeReservation = spot.activeReservationId
    ? reservations.get(spot.activeReservationId)
    : undefined;

  spot.occupancy = occupied ? "occupied" : "free";

  if (occupied) {
    if (activeReservation && activeReservation.status !== "RELEASED" && !activeReservation.authorized) {
      spot.status = "UNAUTHORIZED";
      spot.bouncerAlertActive = true;
    } else {
      spot.status = "OCCUPIED";
      spot.bouncerAlertActive = false;
    }
  } else {
    spot.bouncerAlertActive = false;
    if (activeReservation && activeReservation.status !== "RELEASED") {
      spot.status = "RESERVED";
    } else {
      spot.status = "AVAILABLE";
    }
  }
}

export function listParkingSpots(): ParkingSpotRecord[] {
  return Array.from(spots.values()).map(hydrateSpot);
}

export function getParkingSpot(spotId: string): ParkingSpotRecord | null {
  const spot = spots.get(spotId);
  return spot ? hydrateSpot(spot) : null;
}

export function listAllReservations(): ReservationRecord[] {
  return Array.from(reservations.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((r) => ({ ...r }));
}

export function bookParkingSpot(
  spotId: string,
  guestName: string,
  durationMinutes: number,
  vehicleNote?: string,
): { spot: ParkingSpotRecord; reservation: ReservationRecord } | { error: string; status: number } {
  const spot = spots.get(spotId);
  if (!spot) {
    return { error: "Parking spot not found.", status: 404 };
  }

  if (spot.activeReservationId) {
    const existing = reservations.get(spot.activeReservationId);
    if (existing && existing.status !== "RELEASED") {
      return {
        error: "This parking spot already has an active reservation. Release it first to rebook.",
        status: 409,
      };
    }
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + durationMinutes * 60 * 1000);
  const demoTotalCad = Number(((spot.hourlyRateCad * durationMinutes) / 60).toFixed(2));
  const reservationId = `PB-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const reservation: ReservationRecord = {
    id: reservationId,
    spotId: spot.id,
    spotName: spot.name,
    locationLabel: spot.locationLabel,
    guestName: guestName.trim(),
    vehicleNote: vehicleNote?.trim() ? vehicleNote.trim() : null,
    durationMinutes,
    demoTotalCad,
    status: "RESERVED",
    authorized: false,
    createdAt: now.toISOString(),
    checkedInAt: null,
    releasedAt: null,
    expiresAt: expiresAt.toISOString(),
  };

  reservations.set(reservation.id, reservation);
  spot.activeReservationId = reservation.id;
  recomputeSpotStatus(spot);

  const hydrated = hydrateSpot(spot);
  void saveBookingToSupabase(reservation, hydrated);
  recordActivity(
    "SPOT_BOOKED",
    spot.id,
    `Spot ${spot.code} Reserved`,
    `${reservation.guestName} booked ${spot.name} for ${durationMinutes} min (Ref ${reservation.id}, demo CA$${demoTotalCad.toFixed(2)}).`,
    "warning",
    { reservationId: reservation.id, guestName: reservation.guestName, durationMinutes },
  );

  broadcastSse("booking_created", { spot: hydrated, reservation });
  broadcastSse("spot_updated", hydrated);

  return { spot: hydrated, reservation: { ...reservation } };
}

export function checkInGuestReservation(
  reservationId: string,
): { spot: ParkingSpotRecord; reservation: ReservationRecord } | { error: string; status: number } {
  const reservation = reservations.get(reservationId);
  if (!reservation) {
    return { error: "Reservation not found.", status: 404 };
  }
  const spot = spots.get(reservation.spotId);
  if (!spot) {
    return { error: "Associated parking spot not found.", status: 404 };
  }
  if (reservation.status === "RELEASED") {
    return { error: "This reservation has already been released.", status: 400 };
  }

  reservation.authorized = true;
  reservation.status = "AUTHORIZED";
  reservation.checkedInAt = new Date().toISOString();

  recomputeSpotStatus(spot);
  const hydrated = hydrateSpot(spot);
  void saveBookingToSupabase(reservation, hydrated);

  recordActivity(
    "OWNER_CHECKED_IN",
    spot.id,
    "Owner Checked In",
    `${reservation.guestName} checked in (${reservation.id}). Vehicle is now authorized — AI Bouncer standing down for this session.`,
    "success",
    { reservationId: reservation.id },
  );

  broadcastSse("booking_updated", { spot: hydrated, reservation });
  broadcastSse("spot_updated", hydrated);

  return { spot: hydrated, reservation: { ...reservation } };
}

export function releaseGuestReservation(
  reservationId: string,
): { spot: ParkingSpotRecord; reservation: ReservationRecord } | { error: string; status: number } {
  const reservation = reservations.get(reservationId);
  if (!reservation) {
    return { error: "Reservation not found.", status: 404 };
  }
  const spot = spots.get(reservation.spotId);
  if (!spot) {
    return { error: "Associated parking spot not found.", status: 404 };
  }

  reservation.status = "RELEASED";
  reservation.releasedAt = new Date().toISOString();

  if (spot.activeReservationId === reservation.id) {
    spot.activeReservationId = null;
  }

  const tracker = detectionTrackers.get(spot.id);
  if (tracker) {
    tracker.lastAlarmTriggeredAt = 0;
  }

  recomputeSpotStatus(spot);
  const hydrated = hydrateSpot(spot);
  void saveBookingToSupabase(reservation, hydrated);

  recordActivity(
    "SPACE_RELEASED",
    spot.id,
    "Parking Space Released",
    `${reservation.guestName} released ${spot.name} (${reservation.id}). Status is now ${hydrated.status}.`,
    "info",
    { reservationId: reservation.id },
  );

  broadcastSse("booking_updated", { spot: hydrated, reservation });
  broadcastSse("spot_updated", hydrated);

  return { spot: hydrated, reservation: { ...reservation } };
}

export function createPairingSessionRecord(
  spotId: string,
  origin: string,
  qrDataUrl: string,
  token: string,
  connectUrl: string,
): SensorSessionRecord | null {
  const spot = spots.get(spotId);
  if (!spot) return null;

  const session: SensorSessionRecord = {
    sessionId: `sns_${crypto.randomBytes(6).toString("hex")}`,
    spotId: spot.id,
    token,
    connectUrl,
    qrDataUrl,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    connected: false,
    armed: false,
    profanityMode: true,
    muted: false,
    volume: 1,
    deviceLabel: null,
  };

  sensorSessionsByToken.set(token, session);
  return { ...session };
}

export function connectSensorByToken(
  spotId: string,
  token: string,
  deviceLabel?: string,
):
  | {
      session: SensorSessionRecord;
      spot: ParkingSpotRecord;
    }
  | { error: string; status: number } {
  const session = sensorSessionsByToken.get(token);
  if (!session || session.spotId !== spotId) {
    return { error: "Invalid sensor pairing token for this parking spot.", status: 400 };
  }

  if (new Date(session.expiresAt).getTime() < Date.now() && !session.connected) {
    return { error: "This QR pairing code has expired. Generate a new one on the dashboard.", status: 400 };
  }

  const spot = spots.get(spotId);
  if (!spot) {
    return { error: "Parking spot not found.", status: 404 };
  }

  session.connected = true;
  session.deviceLabel = deviceLabel?.trim() || "Smartphone Camera Sensor";
  activeSessionBySpot.set(spot.id, session);

  spot.sensorConnected = true;
  spot.sensorArmed = session.armed;
  spot.sensorDeviceLabel = session.deviceLabel;

  const hydrated = hydrateSpot(spot);
  recordActivity(
    "SENSOR_CONNECTED",
    spot.id,
    "Phone Sensor Connected",
    `${session.deviceLabel} paired with ${spot.name}. Ready to start camera monitoring.`,
    "success",
    { sessionId: session.sessionId },
  );

  broadcastSse("sensor_connected", { sessionId: session.sessionId, spot: hydrated });
  broadcastSse("spot_updated", hydrated);

  return { session: { ...session }, spot: hydrated };
}

export function disconnectSpotSensor(spotId: string): ParkingSpotRecord | null {
  const spot = spots.get(spotId);
  if (!spot) return null;

  const activeSession = activeSessionBySpot.get(spot.id);
  if (activeSession) {
    activeSession.connected = false;
    activeSession.armed = false;
    activeSessionBySpot.delete(spot.id);
  }

  spot.sensorConnected = false;
  spot.sensorArmed = false;
  spot.sensorDeviceLabel = null;

  const hydrated = hydrateSpot(spot);
  recordActivity(
    "SENSOR_DISCONNECTED",
    spot.id,
    "Sensor Disconnected",
    `Smartphone camera disconnected from ${spot.name}.`,
    "info",
  );

  broadcastSse("sensor_disconnected", { spot: hydrated });
  broadcastSse("spot_updated", hydrated);

  return hydrated;
}

export function updateSpotBouncerConfig(
  spotId: string,
  updates: {
    token?: string;
    armed?: boolean;
    profanityMode?: boolean;
    muted?: boolean;
    volume?: number;
  },
): { session: SensorSessionRecord; spot: ParkingSpotRecord } | { error: string; status: number } {
  const spot = spots.get(spotId);
  if (!spot) {
    return { error: "Parking spot not found.", status: 404 };
  }

  let session = updates.token
    ? sensorSessionsByToken.get(updates.token)
    : activeSessionBySpot.get(spotId);

  if (!session) {
    // Allow configuring even if accessed directly in demo mode
    session = {
      sessionId: `sns_local_${spotId}`,
      spotId,
      token: updates.token || "local-demo",
      connectUrl: "",
      qrDataUrl: "",
      expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      connected: true,
      armed: false,
      profanityMode: true,
      muted: false,
      volume: 1,
      deviceLabel: "Smartphone Camera Sensor",
    };
    activeSessionBySpot.set(spotId, session);
    spot.sensorConnected = true;
    spot.sensorDeviceLabel = session.deviceLabel;
  }

  const prevArmed = session.armed;

  if (typeof updates.armed === "boolean") session.armed = updates.armed;
  if (typeof updates.profanityMode === "boolean") session.profanityMode = updates.profanityMode;
  if (typeof updates.muted === "boolean") session.muted = updates.muted;
  if (typeof updates.volume === "number") session.volume = updates.volume;

  spot.sensorArmed = session.armed;
  const hydrated = hydrateSpot(spot);

  if (typeof updates.armed === "boolean" && updates.armed !== prevArmed) {
    recordActivity(
      updates.armed ? "BOUNCER_ARMED" : "BOUNCER_DISARMED",
      spot.id,
      updates.armed ? "AI Bouncer Armed" : "AI Bouncer Disarmed",
      updates.armed
        ? `Phone speaker armed on ${spot.name}. Unauthorized vehicles will trigger voice warnings.`
        : `AI Bouncer disarmed on ${spot.name}.`,
      updates.armed ? "warning" : "info",
    );
  }

  broadcastSse("bouncer_updated", {
    spotId: spot.id,
    armed: session.armed,
    profanityMode: session.profanityMode,
    muted: session.muted,
    volume: session.volume,
    spot: hydrated,
  });
  broadcastSse("spot_updated", hydrated);

  return { session: { ...session }, spot: hydrated };
}

export function validateSensorTokenForSpot(spotId: string, token: string): SensorSessionRecord | null {
  const session = sensorSessionsByToken.get(token);
  if (session && session.spotId === spotId) {
    return session;
  }
  const active = activeSessionBySpot.get(spotId);
  if (active && active.token === token) {
    return active;
  }
  return null;
}

export function applyDetectionObservation(
  spotId: string,
  rawStatus: OccupancyState,
  confidence: number,
  warningLineCandidate: string | null,
): {
  consecutiveCount: number;
  stateChanged: boolean;
  confirmedOccupancy: OccupancyState;
  unauthorized: boolean;
  shouldTriggerAlarm: boolean;
  warningLine: string | null;
  cooldownRemainingSec: number;
  spot: ParkingSpotRecord;
} {
  const spot = spots.get(spotId)!;
  let tracker = detectionTrackers.get(spotId);
  if (!tracker) {
    tracker = {
      confirmedOccupancy: "free",
      pendingStatus: null,
      consecutiveCount: 0,
      lastAlarmTriggeredAt: 0,
    };
    detectionTrackers.set(spotId, tracker);
  }

  const nowMs = Date.now();
  spot.lastDetectionAt = new Date(nowMs).toISOString();
  spot.lastDetectionConfidence = confidence;
  spot.lastDetectionRawStatus = rawStatus;

  let stateChanged = false;

  if (rawStatus === "uncertain") {
    // Do not change parking state when uncertain
    tracker.pendingStatus = null;
    tracker.consecutiveCount = 0;
  } else if (rawStatus === tracker.confirmedOccupancy) {
    tracker.pendingStatus = null;
    tracker.consecutiveCount = 2;
  } else {
    if (tracker.pendingStatus === rawStatus) {
      tracker.consecutiveCount += 1;
    } else {
      tracker.pendingStatus = rawStatus;
      tracker.consecutiveCount = 1;
    }

    // Require 2 consecutive consistent detections before confirming an occupancy change
    if (tracker.consecutiveCount >= 2) {
      tracker.confirmedOccupancy = rawStatus;
      tracker.pendingStatus = null;
      stateChanged = true;

      if (rawStatus === "free") {
        // Vehicle left: reset cooldown so next intruder triggers immediately
        tracker.lastAlarmTriggeredAt = 0;
      }
    }
  }

  recomputeSpotStatus(spot);
  const hydrated = hydrateSpot(spot);

  const unauthorized = hydrated.status === "UNAUTHORIZED";
  const cooldownRemainingMs = Math.max(0, ALARM_COOLDOWN_MS - (nowMs - tracker.lastAlarmTriggeredAt));
  const cooldownRemainingSec = Math.ceil(cooldownRemainingMs / 1000);

  let shouldTriggerAlarm = false;
  let warningLine: string | null = null;

  if (stateChanged) {
    if (tracker.confirmedOccupancy === "occupied") {
      if (unauthorized) {
        recordActivity(
          "UNAUTHORIZED_DETECTED",
          spot.id,
          "UNAUTHORIZED VEHICLE DETECTED",
          `Vehicle entered reserved ${spot.name} without check-in (AI confidence ${Math.round(confidence * 100)}%).`,
          "danger",
          { confidence, reservationId: hydrated.activeReservationId },
        );
      } else {
        recordActivity(
          "SPACE_OCCUPIED",
          spot.id,
          "Parking Space Occupied",
          hydrated.activeReservation?.authorized
            ? `Authorized vehicle parked in ${spot.name} (${hydrated.activeReservation.guestName}).`
            : `Vehicle detected in ${spot.name} (AI confidence ${Math.round(confidence * 100)}%).`,
          "info",
          { confidence },
        );
      }
    } else {
      recordActivity(
        "SPACE_CLEARED",
        spot.id,
        "Vehicle Departed",
        `${spot.name} is now clear. Status returned to ${hydrated.status}.`,
        "success",
        { confidence, status: hydrated.status },
      );
    }
  }

  const session = activeSessionBySpot.get(spotId);
  const isArmed = Boolean(session?.armed ?? spot.sensorArmed);
  const isMuted = Boolean(session?.muted ?? false);

  if (unauthorized && isArmed && !isMuted && cooldownRemainingMs === 0) {
    shouldTriggerAlarm = true;
    tracker.lastAlarmTriggeredAt = nowMs;
    warningLine = warningLineCandidate;
    spot.lastWarningLine = warningLineCandidate;
    spot.lastWarningAt = new Date(nowMs).toISOString();

    recordActivity(
      "BOUNCER_ACTIVATED",
      spot.id,
      "AI Bouncer Activated",
      warningLineCandidate
        ? `Deploying dramatic voice warning: "${warningLineCandidate}"`
        : `Deploying dramatic voice warning on ${spot.name}.`,
      "danger",
      { warningLine: warningLineCandidate },
    );

    broadcastSse("unauthorized_alert", {
      spot: hydrateSpot(spot),
      warningLine: warningLineCandidate,
      confidence,
    });
  }

  broadcastSse("spot_updated", hydrateSpot(spot));

  return {
    consecutiveCount: tracker.consecutiveCount,
    stateChanged,
    confirmedOccupancy: tracker.confirmedOccupancy,
    unauthorized,
    shouldTriggerAlarm,
    warningLine,
    cooldownRemainingSec: shouldTriggerAlarm ? Math.ceil(ALARM_COOLDOWN_MS / 1000) : cooldownRemainingSec,
    spot: hydrateSpot(spot),
  };
}

export function recordWarningPlayed(spotId: string, line: string, isTest: boolean): void {
  const spot = spots.get(spotId);
  if (spot) {
    spot.lastWarningLine = line;
    spot.lastWarningAt = new Date().toISOString();
    broadcastSse("spot_updated", hydrateSpot(spot));
  }
  recordActivity(
    "WARNING_PLAYED",
    spotId,
    isTest ? "Test Alarm Played" : "Warning Audio Played",
    `"${line}"`,
    isTest ? "warning" : "danger",
    { isTest, line },
  );
}

export function getSystemSummary() {
  const allSpots = listParkingSpots();
  return {
    activeSseClients: sseClients.size,
    connectedSensors: allSpots.filter((s) => s.sensorConnected).length,
    totalSpots: allSpots.length,
    availableSpots: allSpots.filter((s) => s.status === "AVAILABLE").length,
    reservedSpots: allSpots.filter((s) => s.status === "RESERVED").length,
    unauthorizedAlerts: allSpots.filter((s) => s.status === "UNAUTHORIZED").length,
  };
}
