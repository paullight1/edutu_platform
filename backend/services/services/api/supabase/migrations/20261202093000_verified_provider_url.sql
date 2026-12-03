-- Only the admin create/edit flow attests that this URL belongs to the provider.
-- Scraped source and candidate URLs continue to live in their original columns.
alter table public.opportunities add column if not exists verified_provider_url text;
