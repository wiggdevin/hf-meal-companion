-- JADAS social schema (`social.*`): completely private from `anon` and `authenticated`; accessed
-- exclusively via `service_role` in gated Next.js API handlers after adult verification.
--
-- Down: supabase/migrations/down/20270114090100_jadas_social_schema.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create schema if not exists social;
revoke all on schema social from public, anon, authenticated;
grant usage on schema social to service_role;

create table if not exists social.profiles (
  public_profile_id uuid primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 50),
  bio text not null default '' check (char_length(bio) <= 240),
  avatar_path text,
  tribe text not null default 'sweet' check (tribe in ('sweet', 'salty')),
  city text check (city is null or char_length(city) <= 60),
  is_adult boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists social.circles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  tribe text check (tribe is null or tribe in ('sweet', 'salty')),
  city text,
  description text not null default '',
  created_at timestamptz not null default now()
);

insert into social.circles (slug, name, tribe, city, description)
values
  ('sugar', 'Just A Dash Of Sugar', 'sweet', null, 'Sweet tooth swaps, dessert hacks, fruit-forward bowls & cozy fuel.'),
  ('salt', 'Just A Dash Of Salt', 'salty', null, 'Savory bowls, crispy proteins, spicy street swaps & bold macros.'),
  ('la-lunches', 'Healthy Lunches in LA', null, 'Los Angeles', 'LA spots, $12-and-under lunch finds, macro hacks & local recs.'),
  ('under-8-meals', 'Under $8 Meals', null, null, 'Low-cost high-protein grocery flips & budget meal prep.'),
  ('fitness-routines', 'Fitness Routines', null, null, 'Lifting splits, Zone 2 cardio, mobility & Liquid Dynamic fuel.'),
  ('high-protein-recipes', 'High-Protein Recipes', null, null, 'Fast 30g+ protein recipes you can save right into JADAS.')
on conflict (slug) do nothing;

create table if not exists social.circle_members (
  circle_id uuid not null references social.circles(id) on delete cascade,
  public_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (circle_id, public_profile_id)
);

create table if not exists social.profile_badges (
  public_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  metric text not null check (metric in ('weight_milestone', 'avg_meal_cost', 'active_streak')),
  label text not null,
  display_value text not null,
  window_label text not null,
  as_of date not null,
  consent_version integer not null,
  updated_at timestamptz not null default now(),
  primary key (public_profile_id, metric)
);

create table if not exists social.posts (
  id uuid primary key default gen_random_uuid(),
  author_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  kind text not null check (kind in ('photo', 'video', 'recipe', 'routine', 'tip')),
  caption text not null check (char_length(caption) between 1 and 800),
  media_path text,
  poster_path text,
  mime_type text,
  duration_sec integer check (duration_sec is null or (duration_sec >= 0 and duration_sec <= 65)),
  tribe text not null check (tribe in ('sweet', 'salty')),
  city text,
  tags text[] not null default '{}'::text[],
  recipe_payload jsonb,
  meal_cost_cents integer check (meal_cost_cents is null or (meal_cost_cents >= 0 and meal_cost_cents <= 50000)),
  status text not null default 'published' check (status in ('pending_review', 'published', 'rejected', 'removed')),
  spectrum_score integer not null check (spectrum_score between 0 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists social.follows (
  follower_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  following_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_profile_id, following_profile_id),
  check (follower_profile_id <> following_profile_id)
);

create table if not exists social.post_reactions (
  post_id uuid not null references social.posts(id) on delete cascade,
  viewer_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  kind text not null check (kind in ('like', 'save_recipe', 'not_interested', 'report')),
  reason text,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_profile_id, kind)
);

create table if not exists social.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references social.posts(id) on delete cascade,
  author_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  spectrum_score integer not null check (spectrum_score between 0 and 100),
  status text not null default 'published' check (status in ('published', 'removed')),
  created_at timestamptz not null default now()
);

create table if not exists social.blocks (
  blocker_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  blocked_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_profile_id, blocked_profile_id),
  check (blocker_profile_id <> blocked_profile_id)
);

create table if not exists social.conversations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists social.conversation_members (
  conversation_id uuid not null references social.conversations(id) on delete cascade,
  profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  last_read_at timestamptz,
  primary key (conversation_id, profile_id)
);

create table if not exists social.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references social.conversations(id) on delete cascade,
  sender_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  shared_post_id uuid references social.posts(id) on delete set null,
  spectrum_score integer not null check (spectrum_score between 0 and 100),
  created_at timestamptz not null default now()
);

create table if not exists social.feed_events (
  id uuid primary key default gen_random_uuid(),
  viewer_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  post_id uuid not null references social.posts(id) on delete cascade,
  event_type text not null check (event_type in (
    'impression', 'watch', 'complete', 'quick_skip', 'like', 'save_recipe', 'comment', 'follow', 'dm_share', 'not_interested'
  )),
  watch_ms integer not null default 0 check (watch_ms >= 0),
  created_at timestamptz not null default now()
);

create table if not exists social.moderation_audit (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('profile', 'post', 'media', 'comment', 'message')),
  subject_id text not null,
  spectrum_score integer check (spectrum_score is null or spectrum_score between 0 and 100),
  passed boolean not null,
  domain_ok boolean not null,
  visual_ok boolean not null,
  reason_codes text[] not null default '{}'::text[],
  policy_version text not null default 'jadas-1',
  created_at timestamptz not null default now()
);

create index if not exists social_posts_status_created_idx
  on social.posts (status, created_at desc);
create index if not exists social_posts_author_created_idx
  on social.posts (author_profile_id, created_at desc);
create index if not exists social_comments_post_created_idx
  on social.comments (post_id, created_at asc);
create index if not exists social_messages_conv_created_idx
  on social.messages (conversation_id, created_at asc);
create index if not exists social_feed_events_viewer_post_idx
  on social.feed_events (viewer_profile_id, post_id, event_type);
create index if not exists social_circle_members_profile_idx
  on social.circle_members (public_profile_id);
create index if not exists social_follows_following_idx
  on social.follows (following_profile_id);
create index if not exists social_post_reactions_viewer_idx
  on social.post_reactions (viewer_profile_id);
create index if not exists social_comments_author_idx
  on social.comments (author_profile_id);
create index if not exists social_blocks_blocked_idx
  on social.blocks (blocked_profile_id);
create index if not exists social_conversation_members_profile_idx
  on social.conversation_members (profile_id);
create index if not exists social_messages_sender_idx
  on social.messages (sender_profile_id);
create index if not exists social_messages_shared_post_idx
  on social.messages (shared_post_id) where shared_post_id is not null;
create index if not exists social_feed_events_post_idx
  on social.feed_events (post_id);

revoke all on all tables in schema social from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema social to service_role;
