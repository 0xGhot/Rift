-- Prediction markets moved from World to Jupiter's Prediction API.
-- New participations and prediction callouts are recorded under provider 'jupiter'.
alter table public.predictions alter column provider set default 'jupiter';
