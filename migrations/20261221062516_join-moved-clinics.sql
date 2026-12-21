-- Until this release a clinic that oralcare.se listed under a new Muntra id was
-- saved as a removed and an added clinic (plan 6.5), so its history stayed on
-- the old one. Each such pair is joined into the old clinic, which keeps its id:
-- the new clinic's ids, names, region, offerings, procedures, measurements and
-- changes move to it, and its own Muntra id and procedures end at the move.
-- What the old clinic measured under its old Muntra id after the move goes,
-- since the clinic is measured under the new one from then on, and so do the
-- changes the move itself made (removed and added, and a pair's change that the
-- other clinic undid). A pair is found by its slug: ended on the old clinic in
-- the transaction that created the new clinic with it. Data only, so the
-- previous release works on against it, and a second run finds nothing.
DO $$
DECLARE
  m record;
  runs bigint[];
  t text;
BEGIN
  FOR m IN
    SELECT old_w.clinic_id AS old_id, new_w.clinic_id AS new_id, lower(new_w.valid_during) AS moved_at
    FROM core.clinic_external_id old_w
    JOIN core.source_system s ON s.id = old_w.source_system_id AND s.role = 'web'
    JOIN core.clinic_external_id new_w ON new_w.source_system_id = old_w.source_system_id
      AND new_w.external_id = old_w.external_id AND new_w.clinic_id <> old_w.clinic_id
      AND lower(new_w.valid_during) = upper(old_w.valid_during)
    JOIN core.clinic c ON c.id = new_w.clinic_id AND c.created_at = lower(new_w.valid_during)
    ORDER BY lower(new_w.valid_during)
  LOOP
    runs := ARRAY(SELECT DISTINCT job_run_id FROM availability.measurement WHERE clinic_id = m.new_id);
    DELETE FROM availability.comparison WHERE clinic_id = m.old_id AND job_run_id = ANY (runs);
    DELETE FROM availability.slot_list WHERE clinic_id = m.old_id AND job_run_id = ANY (runs);
    DELETE FROM availability.measurement WHERE clinic_id = m.old_id AND job_run_id = ANY (runs);
    DELETE FROM availability.daily_slot_list l
      USING availability.daily_value o, availability.daily_value n
      WHERE l.daily_value_id = o.id AND o.clinic_id = m.old_id AND n.clinic_id = m.new_id
        AND n.day = o.day AND n.treatment_id = o.treatment_id AND n.source_system_id = o.source_system_id;
    DELETE FROM availability.daily_value o
      USING availability.daily_value n
      WHERE o.clinic_id = m.old_id AND n.clinic_id = m.new_id
        AND n.day = o.day AND n.treatment_id = o.treatment_id AND n.source_system_id = o.source_system_id;

    WITH undone AS (
      SELECT o.id AS old_event, n.id AS new_event
      FROM availability.change_event o
      JOIN availability.change_event n ON n.clinic_id = m.new_id AND n.created_at = m.moved_at
        AND n.kind = o.kind AND n.treatment_id = o.treatment_id
        AND n.before = o.after AND n.after = o.before
      WHERE o.clinic_id = m.old_id AND o.created_at = m.moved_at
    )
    DELETE FROM availability.change_event
      WHERE id IN (SELECT old_event FROM undone UNION ALL SELECT new_event FROM undone);
    DELETE FROM availability.change_event
      WHERE (clinic_id = m.old_id AND created_at = m.moved_at AND kind = 'clinic_removed')
         OR (clinic_id = m.new_id AND created_at = m.moved_at AND kind = 'clinic_added')
         OR (clinic_id = m.old_id AND created_at > m.moved_at);

    FOREACH t IN ARRAY ARRAY['clinic_external_id', 'clinic_name', 'clinic_region',
                             'clinic_treatment_offering', 'treatment_epr_procedure'] LOOP
      EXECUTE format('DELETE FROM core.%I WHERE clinic_id = $1 AND lower(valid_during) >= $2', t)
        USING m.old_id, m.moved_at;
      EXECUTE format('UPDATE core.%I SET valid_during = tstzrange(lower(valid_during), $2)
                      WHERE clinic_id = $1 AND (upper_inf(valid_during) OR upper(valid_during) > $2)', t)
        USING m.old_id, m.moved_at;
      EXECUTE format('UPDATE core.%I SET clinic_id = $1 WHERE clinic_id = $2', t) USING m.old_id, m.new_id;
    END LOOP;

    UPDATE availability.measurement SET clinic_id = m.old_id WHERE clinic_id = m.new_id;
    UPDATE availability.comparison SET clinic_id = m.old_id WHERE clinic_id = m.new_id;
    UPDATE availability.slot_list SET clinic_id = m.old_id WHERE clinic_id = m.new_id;
    UPDATE availability.daily_value SET clinic_id = m.old_id WHERE clinic_id = m.new_id;
    UPDATE availability.change_event SET clinic_id = m.old_id WHERE clinic_id = m.new_id;
    DELETE FROM core.clinic WHERE id = m.new_id;
  END LOOP;
END $$;
