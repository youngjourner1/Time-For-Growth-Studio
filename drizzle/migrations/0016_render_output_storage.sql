-- Durable render workers store completed MP4 files in the private assets bucket.
UPDATE storage.buckets
SET allowed_mime_types = CASE
  WHEN allowed_mime_types IS NULL THEN ARRAY['video/mp4']::text[]
  WHEN 'video/mp4' = ANY(allowed_mime_types) THEN allowed_mime_types
  ELSE array_append(allowed_mime_types, 'video/mp4')
END
WHERE id = 'generated-assets';
