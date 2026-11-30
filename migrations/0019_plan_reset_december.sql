-- One-time December 2026 plan reset.
--
-- The family's study calendar is being rebuilt to begin on 1 December 2026,
-- with 30 November 2026 reserved as a warmup day (no scheduled chapters, light
-- revision/preview exercises instead). To make sure every learner picks up the
-- new calendar on their next dashboard load, mark any currently active plans
-- inactive so ensureFreshPlan treats them as uninitialised and reschedules
-- with the new floor date. Inactive plans and their entries remain in the
-- table for history; queries already filter by active = 1.
UPDATE study_plans SET active = 0 WHERE active = 1;
