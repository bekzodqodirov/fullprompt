-- BHM is 440 000 so'm from 2026-09-01 (UP-115 of 23.06.2026). The customs fee
-- is counted in BHMs, so at 412 000 every fee came out 6.4 % short.
--
-- Only a row still on the OLD default moves; any other value was typed on the
-- settings page and stands. A missing row needs nothing: the code's default
-- answers for it.
UPDATE settings
SET value = '440000'::jsonb
WHERE key = 'bhm_uzs'
  AND value = '412000'::jsonb;
