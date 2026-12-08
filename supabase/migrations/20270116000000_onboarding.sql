-- The user setup guide (docs/USER-ONBOARDING-BUILD-PLAN.md stage 1): where each person got to, so it resumes on any
-- device. Null until the guide starts; { types, step, skipped, finishedAt, dismissedAt }. People write their own row
-- (the "own profile" policy already covers it).
alter table profiles add column onboarding jsonb;
