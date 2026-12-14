/**
 * What a face and a byline need, read alone or embedded in another read.
 * Its own module so a read that embeds authors (threads.ts) does not load
 * authors.ts, which many screens' tests stand in for.
 */
export const AUTHOR_COLUMNS =
  'id, display_name, username, photo_path, photo_alt, avatar_color, level_range, exact_level, injury_type, condition_name, injury_stage, injury_band, is_admin, has_profile';
