-- Undo 20261203140000: Create text has no number to read, and the card goes
-- back to Create email and Send in the app.
drop function if exists public.admin_member_phone(uuid);
