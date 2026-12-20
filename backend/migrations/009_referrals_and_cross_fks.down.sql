-- 009_referrals_and_cross_fks.down.sql
ALTER TABLE incidents DROP CONSTRAINT IF EXISTS fk_incidents_selected_referral;
DROP TABLE IF EXISTS referral_events;
DROP TABLE IF EXISTS referrals;
