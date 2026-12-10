# PARK BOUNCER

    **Book your spot. We'll guard it.**

    PARK BOUNCER is a real-time AI smart parking booking platform built as a hackathon demo:

    - **Interactive Map of Canada (Leaflet + OpenStreetMap)**: Browse demonstration parking spots across Canada, use live GPS location to find nearby spots, or search any Canadian city/address to dynamically discover bookable lots.
    - **Instant Guest Booking & Check-In**: Reserve spots without login, check in to authorize your vehicle, and persist bookings and activity logs in **Supabase**.
    - **QR-Paired Smartphone Camera Sensor**: Generate a secure QR code to turn any smartphone browser into a live rear-camera parking sensor with draggable ROI rectangle framing and Screen Wake Lock.
    - **OpenRouter AI Vision & Voice Bouncer**: Analyzes cropped camera frames with `deepseek/deepseek-v4.1-flash` and plays cached, deep-voiced comedic security guard announcements via `openai/gpt-audio-mini` when an unauthorized vehicle enters a reserved spot.
    - **Real-Time Multi-Device Sync**: Server-Sent Events synchronize laptop dashboards and paired phone sensors instantaneously.

    ## Environment Variables / Secrets

    Configure these on your backend environment:
    - `OPENROUTER_API_KEY`
    - `OPENROUTER_VISION_MODEL` (default: `deepseek/deepseek-v4.1-flash`)
    - `OPENROUTER_TTS_MODEL` (default: `openai/gpt-audio-mini`)
    - `SUPABASE_URL`
    - `SUPABASE_SERVICE_ROLE_KEY`
    