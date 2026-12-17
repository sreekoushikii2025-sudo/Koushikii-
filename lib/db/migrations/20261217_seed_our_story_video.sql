CREATE UNIQUE INDEX IF NOT EXISTS site_content_single_our_story_video_idx
  ON site_content_items (placement)
  WHERE kind = 'video_post' AND placement = 'our_story_video';

INSERT INTO site_content_items (
  kind,
  placement,
  title,
  body,
  image_url,
  media_url,
  sort_order,
  published,
  approved
)
SELECT
  'video_post',
  'our_story_video',
  'A moment at the loom',
  'One weaving moment; methods vary across makers and regions.',
  '/images/koushikii-home-weaver-poster.jpg',
  '/media/chenetha-weaver-story.mp4',
  0,
  true,
  false
WHERE NOT EXISTS (
  SELECT 1
  FROM site_content_items
  WHERE kind = 'video_post' AND placement = 'our_story_video'
);
