-- Generated audio shares the private project-asset bucket with generated images.
-- Expand the bucket's limit and accepted MIME types for bounded voiceover files.
UPDATE storage.buckets
SET file_size_limit = 52428800,
    allowed_mime_types = ARRAY[
      'image/png',
      'image/jpeg',
      'image/webp',
      'audio/wav',
      'audio/mpeg',
      'audio/ogg',
      'audio/mp4',
      'audio/aac'
    ]::text[]
WHERE id = 'generated-assets';
