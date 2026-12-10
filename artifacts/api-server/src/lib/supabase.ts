import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { logger } from "./logger";
import type { ActivityEventRecord, ParkingSpotRecord, ReservationRecord } from "./parkStore";

let cachedClient: SupabaseClient | null = null;

export function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.trim() || "";
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_ANON_KEY?.trim() ||
    "";
  return {
    configured: url.length > 0 && key.length > 0,
    url,
    key,
  };
}

function getClient(): SupabaseClient | null {
  const { configured, url, key } = getSupabaseConfig();
  if (!configured) return null;
  if (!cachedClient) {
    cachedClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedClient;
}

export async function saveBookingToSupabase(
  reservation: ReservationRecord,
  spot: ParkingSpotRecord,
): Promise<void> {
  const client = getClient();
  if (!client) return;

  try {
    const { error } = await client.from("parking_bookings").upsert(
      {
        id: reservation.id,
        spot_id: reservation.spotId,
        spot_code: spot.code,
        spot_name: reservation.spotName,
        location_label: reservation.locationLabel,
        address: spot.address,
        lat: spot.lat,
        lng: spot.lng,
        guest_name: reservation.guestName,
        vehicle_note: reservation.vehicleNote,
        duration_minutes: reservation.durationMinutes,
        demo_total_cad: reservation.demoTotalCad,
        status: reservation.status,
        authorized: reservation.authorized,
        created_at: reservation.createdAt,
        checked_in_at: reservation.checkedInAt,
        released_at: reservation.releasedAt,
        expires_at: reservation.expiresAt,
      },
      { onConflict: "id" },
    );

    if (error) {
      logger.warn({ err: error.message, reservationId: reservation.id }, "Supabase booking upsert failed");
    }
  } catch (err) {
    logger.warn({ err, reservationId: reservation.id }, "Supabase booking upsert threw");
  }
}

export async function saveActivityToSupabase(entry: ActivityEventRecord): Promise<void> {
  const client = getClient();
  if (!client) return;

  try {
    const { error } = await client.from("parking_activity_logs").insert({
      id: entry.id,
      type: entry.type,
      spot_id: entry.spotId,
      title: entry.title,
      message: entry.message,
      severity: entry.severity,
      timestamp: entry.timestamp,
      metadata: entry.metadata,
    });

    if (error) {
      logger.warn({ err: error.message, activityId: entry.id }, "Supabase activity insert failed");
    }
  } catch (err) {
    logger.warn({ err, activityId: entry.id }, "Supabase activity insert threw");
  }
}

export async function loadInitialStateFromSupabase(): Promise<{
  bookings: ReservationRecord[];
  activities: ActivityEventRecord[];
}> {
  const client = getClient();
  if (!client) return { bookings: [], activities: [] };

  try {
    const [bookingsRes, activityRes] = await Promise.all([
      client
        .from("parking_bookings")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50),
      client
        .from("parking_activity_logs")
        .select("*")
        .order("timestamp", { ascending: false })
        .limit(80),
    ]);

    const bookings: ReservationRecord[] = [];
    if (bookingsRes.error) {
      logger.warn({ err: bookingsRes.error.message }, "Supabase bookings load failed");
    } else if (bookingsRes.data) {
      for (const row of bookingsRes.data) {
        bookings.push({
          id: String(row.id),
          spotId: String(row.spot_id),
          spotName: String(row.spot_name),
          locationLabel: String(row.location_label),
          guestName: String(row.guest_name),
          vehicleNote: row.vehicle_note ? String(row.vehicle_note) : null,
          durationMinutes: Number(row.duration_minutes),
          demoTotalCad: Number(row.demo_total_cad),
          status: row.status as ReservationRecord["status"],
          authorized: Boolean(row.authorized),
          createdAt: String(row.created_at),
          checkedInAt: row.checked_in_at ? String(row.checked_in_at) : null,
          releasedAt: row.released_at ? String(row.released_at) : null,
          expiresAt: String(row.expires_at),
        });
      }
    }

    const activities: ActivityEventRecord[] = [];
    if (activityRes.error) {
      logger.warn({ err: activityRes.error.message }, "Supabase activity load failed");
    } else if (activityRes.data) {
      for (const row of activityRes.data) {
        activities.push({
          id: String(row.id),
          type: row.type as ActivityEventRecord["type"],
          spotId: String(row.spot_id),
          title: String(row.title),
          message: String(row.message),
          severity: row.severity as ActivityEventRecord["severity"],
          timestamp: String(row.timestamp),
          metadata: (row.metadata as Record<string, unknown> | null) ?? null,
        });
      }
    }

    logger.info(
      { bookingsLoaded: bookings.length, activitiesLoaded: activities.length },
      "Loaded initial PARK BOUNCER state from Supabase",
    );
    return { bookings, activities };
  } catch (err) {
    logger.warn({ err }, "Failed to load initial state from Supabase");
    return { bookings: [], activities: [] };
  }
}
