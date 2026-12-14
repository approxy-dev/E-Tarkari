-- =====================================================================
-- 0023 — Category system default images (Boss request, 2026-12-15).
--
-- The system ships a default-image library (apps/api/assets/
-- default-images, docs/default-images.md) so owners/admins can pick
-- an image by item name instead of uploading. The eight platform
-- categories seeded by 0001 get their matching category default here,
-- so existing databases stop showing letter placeholders on the home
-- screen. Only rows with no image are touched — an admin-uploaded
-- category photo is never overwritten. The stored value is the
-- relative API path, resolved by clients against the API origin.
-- =====================================================================

UPDATE categories
   SET image_url = '/api/v1/default-images/categories/' || slug || '.webp'
 WHERE image_url IS NULL
   AND slug IN ('leafy-greens', 'root-vegetables', 'gourds-squash',
                'beans-peas', 'tomato-chili', 'fruits',
                'herbs-spices', 'eggs-dairy');
