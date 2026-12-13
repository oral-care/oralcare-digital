import type { Client } from "pg";

// A made-up copy of oralcare.se's booking log and visit list (plan 6.7 and
// 15), with the columns the app reads and a few it must never read, filled
// with invented values. Days count back from today, so the tests always have
// a last 30 days. The clinics' Muntra ids match tests/support/availability-seed.ts
// (9000 and up); 9999 is a clinic the app doesn't know.

export const SEED_CLINICS = ["9000", "9001", "9002"] as const;

const DDL = `
CREATE TABLE IF NOT EXISTS event_log (
  id bigserial PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  event_type text NOT NULL,
  outcome text NOT NULL,
  country text,
  clinic_epr_id text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS nps_request (
  id bigserial PRIMARY KEY,
  status text NOT NULL,
  country text NOT NULL,
  booking_id text NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  clinic_epr_id text NOT NULL,
  clinic_name text,
  caregiver_name text,
  type_id text,
  type_label text,
  phone_hash text,
  message_id text,
  sent_at timestamptz,
  error_code text,
  response_at timestamptz,
  score smallint,
  response_body text,
  followup_kind text,
  feedback_body text,
  feedback_at timestamptz,
  patient_uuid uuid
);`;

/** Creates the tables and fills them. `days` days back from today, both included. */
export async function seedBookingLog(client: Client, days = 40): Promise<void> {
  // The times below are UTC, as in the real database.
  await client.query("SET TIME ZONE 'UTC'");
  await client.query(DDL);
  await client.query("TRUNCATE event_log, nps_request");
  // Every day at noon UTC: clinic 9000 gets 3 new bookings (2 Basundersökning,
  // 1 Akut), 1 reschedule and 1 cancellation; 9001 gets 1 new booking; 9002 has
  // 2 failed new bookings and no successful one; 9999 isn't in the app.
  await client.query(
    `INSERT INTO event_log (occurred_at, event_type, outcome, country, clinic_epr_id, data)
     SELECT d::date + time '12:00', e.type, e.outcome, 'se', e.clinic, e.data
     FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') d,
     (VALUES
       ('booking.create', 'success', '9000', '{"booking_type_id": "default-procedure-1"}'::jsonb),
       ('booking.create', 'success', '9000', '{"booking_type_id": "default-procedure-1"}'::jsonb),
       ('booking.create', 'success', '9000', '{"booking_type_id": "default-procedure-23"}'::jsonb),
       ('booking.reschedule', 'success', '9000', '{"booking_type_id": "9000-bookingtype-59"}'::jsonb),
       ('booking.cancel', 'success', '9000', '{"booking_type_id": "9000-bookingtype-62"}'::jsonb),
       ('booking.create', 'success', '9001', '{"booking_type_id": "default-procedure-11"}'::jsonb),
       ('booking.create', 'failure', '9002', '{"error_code": "muntra_422"}'::jsonb),
       ('booking.create', 'failure', '9002', '{"error_code": "muntra_422"}'::jsonb),
       ('booking.create', 'success', '9999', '{"booking_type_id": "default-procedure-1"}'::jsonb)
     ) AS e(type, outcome, clinic, data)`,
    [days],
  );
  // A failed reschedule today, an SMS error that must not count, and a booking in another market.
  await client.query(
    `INSERT INTO event_log (occurred_at, event_type, outcome, country, clinic_epr_id, data) VALUES
       (current_date + time '09:15', 'booking.reschedule', 'failure', 'se', '9000', '{"error_code": "muntra_422"}'),
       (current_date + time '09:20', 'sms.nps', 'failure', 'se', '9000', '{"reason": "no_phone"}'),
       (current_date + time '10:00', 'booking.create', 'success', 'no', '9000', '{"booking_type_id": "default-procedure-1"}')`,
  );
  // Visits: 20 a day at 9000 and 10 at 9001. At 9000 half get the SMS, and of
  // those every other answers: scores 10, 10, 9, 8 and 3 in turn. Most answers
  // are the score alone, as in the real database; three write more, and the 3
  // gets the follow-up and replies an hour later. The texts carry a phone
  // number and an e-mail address that must never be shown.
  await client.query(
    `INSERT INTO nps_request (status, country, booking_id, start_at, end_at, clinic_epr_id, clinic_name,
       caregiver_name, type_id, type_label, phone_hash, message_id, sent_at, error_code, response_at, score,
       response_body, followup_kind, feedback_body, feedback_at)
     SELECT
       CASE WHEN n % 2 = 1 THEN 'skipped' WHEN n % 4 = 0 THEN 'responded' ELSE 'sent' END,
       'se', c || '-' || d::date || '-' || n, d::date + time '09:00' + n * interval '15 minutes',
       d::date + time '09:30' + n * interval '15 minutes', c, 'Made-up clinic', 'Made-up caregiver',
       CASE WHEN n % 3 = 0 THEN 'default-procedure-1' WHEN n % 3 = 1 THEN c || '-bookingtype-59' ELSE NULL END,
       CASE WHEN n % 3 = 0 THEN 'Basundersökning av tandläkare' WHEN n % 3 = 1 THEN 'Hygienistbesök' ELSE NULL END,
       'hash-' || n, CASE WHEN n % 2 = 0 THEN 'message-' || c || '-' || d::date || '-' || n END,
       CASE WHEN n % 2 = 0 THEN d::date + time '16:00' END,
       CASE WHEN n % 2 = 1 THEN (CASE WHEN n % 5 = 0 THEN 'no_phone' ELSE 'suppressed_recent' END) END,
       CASE WHEN n % 4 = 0 THEN d::date + time '16:10' END,
       CASE WHEN n % 4 = 0 THEN (ARRAY[10, 10, 9, 8, 3])[(n / 4) % 5 + 1] END,
       CASE WHEN n % 4 = 0 THEN (ARRAY['10', '10 Trevlig personal och kort väntetid', '9',
         '8. Bra, men svårt att hitta parkering', '3 Fick vänta 40 minuter. Ring mig på 070-123 45 67'])[(n / 4) % 5 + 1] END,
       CASE WHEN n % 4 = 0 AND (ARRAY[10, 10, 9, 8, 3])[(n / 4) % 5 + 1] >= 9 THEN 'promoter'
            WHEN n % 4 = 0 AND (ARRAY[10, 10, 9, 8, 3])[(n / 4) % 5 + 1] <= 6 THEN 'detractor' END,
       CASE WHEN n = 16 THEN 'Mejla mig hellre på patient@example.com' END,
       CASE WHEN n = 16 THEN d::date + time '17:10' END
     FROM generate_series(current_date - ($1::int - 1), current_date - 1, interval '1 day') d,
          (VALUES ('9000', 20), ('9001', 10)) AS cl(c, visits),
          generate_series(0, 19) n
     WHERE n < cl.visits`,
    [days],
  );
}
