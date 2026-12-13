-- Google Analytics for Booking statistics, fetched by hand (plan 6.7), until
-- Oral Care Database fetches it automatically. Run in Neon's SQL Editor as the
-- owner. Fill in the period, the day the numbers were fetched and the counts
-- for the event booking_completed in GA4: patient_type (new, existing),
-- booking_origin (public_site, my_pages) and the session's default channel group,
-- and for Clinic overview patient_type per clinic_id (Muntra's clinic id), one
-- line per clinic in "clinics". Leave "clinics" out if it wasn't fetched.
-- The page shows shares only, since GA4 only sees visitors who accepted cookies.
INSERT INTO core.config_version (key, value, note)
VALUES (
  'ga_bookings',
  '{
    "from": "<<YYYY-MM-DD first day>>",
    "to": "<<YYYY-MM-DD last day>>",
    "fetched": "<<YYYY-MM-DD fetched>>",
    "patients": { "new": 0, "existing": 0 },
    "origin": { "site": 0, "myPages": 0 },
    "channels": [
      { "name": "Direct", "count": 0 },
      { "name": "Organic Search", "count": 0 },
      { "name": "Paid Search", "count": 0 },
      { "name": "Referral", "count": 0 },
      { "name": "Other", "count": 0 }
    ],
    "clinics": {
      "<<Muntra clinic id>>": { "new": 0, "existing": 0 }
    }
  }'::jsonb,
  'GA4 fetched by hand'
);
