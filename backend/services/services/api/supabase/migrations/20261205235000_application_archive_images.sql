-- Accept original application photos in the existing private document bucket.
update storage.buckets
set allowed_mime_types = array(
  select distinct mime from unnest(coalesce(allowed_mime_types, array[
    'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword', 'text/plain'
  ]::text[]) || array['image/jpeg', 'image/png']) as mime
)
where id = 'cv-files';
