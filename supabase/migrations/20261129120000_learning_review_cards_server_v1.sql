-- Study OS: máy chủ giữ trạng thái ôn ngắt quãng theo từng thẻ; chuỗi ngày và điểm do máy chủ tính.
-- Chủ dự án duyệt 2026-11-29 (điểm 1 báo cáo audit Study OS).
--
-- Vấn đề: thẻ ôn chỉ nằm trong localStorage và trong snapshot mã hóa ghi cả gói, nên học trên
-- nhiều máy có thể mất tiến độ; streak/XP do trình duyệt tự cộng.
--
-- Thay đổi (CHỈ THÊM, không DROP/DELETE/TRUNCATE, không sửa dữ liệu cũ):
-- 1) public.learning_review_cards: trạng thái lập lịch của từng thẻ (không lưu nội dung câu hỏi/đáp án;
--    nội dung vẫn nằm trong snapshot mã hóa như trước).
-- 2) public.learning_review_events: nhật ký mỗi lần ôn (một dòng cho mỗi attempt), chỉ ghi qua RPC.
-- 3) public.learning_review_cards_merge_v1(jsonb): gộp theo thẻ, bản có reviewed_at mới hơn thắng.
-- 4) public.learning_review_cards_list_v1(): đọc trạng thái thẻ của chính mình.
-- 5) public.learning_progress_v1(): chuỗi ngày, số ngày học, số lượt ôn và điểm xác thực
--    (cùng công thức với learning_competition_leaderboard_v1, tính trên toàn bộ lịch sử) do máy chủ tính.
-- Snapshot cũ (learning_sync_snapshots, Edge Function learning-sync) không đổi và vẫn chạy.

create table if not exists public.learning_review_cards (
  member_id uuid not null references public.club_members(id) on delete cascade,
  card_id text not null check (char_length(card_id) between 1 and 200),
  subject text check (subject is null or char_length(subject) <= 200),
  due_at timestamptz not null,
  interval_days integer not null default 0 check (interval_days between 0 and 3650),
  streak integer not null default 0 check (streak between 0 and 100000),
  last_attempt text not null default '' check (char_length(last_attempt) <= 200),
  reviewed_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (member_id, card_id)
);

create index if not exists learning_review_cards_member_reviewed_idx
on public.learning_review_cards(member_id, reviewed_at desc);

alter table public.learning_review_cards enable row level security;
revoke all on public.learning_review_cards from anon;
revoke all on public.learning_review_cards from authenticated;
grant select on public.learning_review_cards to authenticated;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'learning_review_cards' and policyname = 'learning_review_cards_owner_read') then
    create policy learning_review_cards_owner_read
    on public.learning_review_cards
for select to authenticated
using (member_id = private.current_member_id());
  end if;
end
$$;

create table if not exists public.learning_review_events (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.club_members(id) on delete cascade,
  card_id text not null check (char_length(card_id) between 1 and 200),
  attempt text not null check (char_length(attempt) between 1 and 200),
  correct boolean,
  reviewed_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (member_id, card_id, attempt)
);

create index if not exists learning_review_events_member_reviewed_idx
on public.learning_review_events(member_id, reviewed_at desc);

alter table public.learning_review_events enable row level security;
revoke all on public.learning_review_events from anon;
revoke all on public.learning_review_events from authenticated;
grant select on public.learning_review_events to authenticated;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'learning_review_events' and policyname = 'learning_review_events_owner_read') then
    create policy learning_review_events_owner_read
    on public.learning_review_events
for select to authenticated
using (member_id = private.current_member_id());
  end if;
end
$$;

create or replace function public.learning_review_cards_list_v1(p_limit integer default 1000)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  mid uuid := private.current_member_id();
  lim integer := greatest(1, least(coalesce(p_limit, 1000), 2000));
begin
  if mid is null then raise exception 'Member required'; end if;
  return jsonb_build_object(
    'cards', coalesce((
      -- Định dạng khớp ReviewCard ở src/services/adaptiveReview.ts (mốc thời gian theo ms).
      select jsonb_agg(jsonb_build_object(
        'id', c.card_id,
        'subject', c.subject,
        'due', (extract(epoch from c.due_at) * 1000)::bigint,
        'interval', c.interval_days,
        'streak', c.streak,
        'lastAttempt', c.last_attempt,
        'reviewedAt', (extract(epoch from c.reviewed_at) * 1000)::bigint
      ) order by c.reviewed_at desc)
      from (
        select * from public.learning_review_cards
        where member_id = mid
        order by reviewed_at desc
        limit lim
      ) c
    ), '[]'::jsonb),
    'serverTime', (extract(epoch from now()) * 1000)::bigint
  );
end
$$;

revoke all on function public.learning_review_cards_list_v1(integer) from public, anon;
grant execute on function public.learning_review_cards_list_v1(integer) to authenticated;

-- Gộp theo thẻ: mỗi card_id giữ bản có reviewed_at mới hơn. reviewed_at không được ở tương lai
-- quá 5 phút (chặn ghi đè bằng mốc giả). Mỗi attempt mới được ghi một dòng nhật ký (trùng thì bỏ qua).
create or replace function public.learning_review_cards_merge_v1(p_cards jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  mid uuid := private.current_member_id();
  item jsonb;
  v_id text;
  v_subject text;
  v_due timestamptz;
  v_interval integer;
  v_streak integer;
  v_attempt text;
  v_reviewed timestamptz;
  v_correct boolean;
  accepted integer := 0;
  skipped integer := 0;
  max_future timestamptz := now() + interval '5 minutes';
begin
  if mid is null or not private.is_approved() then raise exception 'Approved member required'; end if;
  if jsonb_typeof(p_cards) is distinct from 'array' then raise exception 'Cards must be an array'; end if;
  if jsonb_array_length(p_cards) > 500 then raise exception 'At most 500 cards per request'; end if;

  for item in select value from jsonb_array_elements(p_cards) loop
    begin
      v_id := nullif(btrim(item->>'id'), '');
      v_reviewed := to_timestamp(((item->>'reviewedAt')::numeric) / 1000.0);
      v_due := to_timestamp(((item->>'due')::numeric) / 1000.0);
      v_interval := greatest(0, least(coalesce((item->>'interval')::numeric, 0)::integer, 3650));
      v_streak := greatest(0, least(coalesce((item->>'streak')::integer, 0), 100000));
      v_attempt := left(coalesce(item->>'lastAttempt', ''), 200);
      v_subject := nullif(left(btrim(coalesce(item->>'subject', '')), 200), '');
      v_correct := case when item ? 'correct' and jsonb_typeof(item->'correct') = 'boolean' then (item->>'correct')::boolean else null end;
    exception when others then
      skipped := skipped + 1;
      continue;
    end;

    if v_id is null or char_length(v_id) > 200 or v_reviewed is null or v_due is null
       or v_reviewed > max_future or v_reviewed < timestamptz '2020-01-01' then
      skipped := skipped + 1;
      continue;
    end if;

    insert into public.learning_review_cards as c
      (member_id, card_id, subject, due_at, interval_days, streak, last_attempt, reviewed_at, updated_at)
    values (mid, v_id, v_subject, v_due, v_interval, v_streak, v_attempt, v_reviewed, now())
    on conflict (member_id, card_id) do update
      set subject = coalesce(excluded.subject, c.subject),
          due_at = excluded.due_at,
          interval_days = excluded.interval_days,
          streak = excluded.streak,
          last_attempt = excluded.last_attempt,
          reviewed_at = excluded.reviewed_at,
          updated_at = now()
      where excluded.reviewed_at > c.reviewed_at;

    if v_attempt <> '' then
      insert into public.learning_review_events (member_id, card_id, attempt, correct, reviewed_at)
      values (mid, v_id, v_attempt, v_correct, least(v_reviewed, now()))
      on conflict (member_id, card_id, attempt) do nothing;
    end if;

    accepted := accepted + 1;
  end loop;

  return public.learning_review_cards_list_v1(1000)
    || jsonb_build_object('accepted', accepted, 'skipped', skipped);
end
$$;

revoke all on function public.learning_review_cards_merge_v1(jsonb) from public, anon;
grant execute on function public.learning_review_cards_merge_v1(jsonb) to authenticated;

-- Tiến độ do máy chủ tính cho chính người gọi.
-- Ngày hoạt động (giờ Việt Nam) = ngày có bài quiz đã chấm (practice.quiz.submit) hoặc có lượt ôn thẻ.
-- streakDays: số ngày liên tiếp có hoạt động, tính lùi từ hôm nay (hoặc hôm qua nếu hôm nay chưa học).
-- verifiedPoints: cùng công thức với learning_competition_leaderboard_v1, trên toàn bộ lịch sử quiz.
create or replace function public.learning_progress_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  mid uuid := private.current_member_id();
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_anchor date;
  v_streak integer := 0;
  v_active_days integer := 0;
  v_reviews bigint := 0;
  v_questions bigint := 0;
  v_correct bigint := 0;
  v_submissions bigint := 0;
  v_quiz_days bigint := 0;
begin
  if mid is null then raise exception 'Member required'; end if;

  with days as (
    select (l.created_at at time zone 'Asia/Ho_Chi_Minh')::date as day
    from public.system_audit_logs l
    where l.action = 'practice.quiz.submit' and l.actor_member_id = mid
    union
    select (e.reviewed_at at time zone 'Asia/Ho_Chi_Minh')::date
    from public.learning_review_events e
    where e.member_id = mid
  )
  select count(*)::integer,
         case when bool_or(day = today) then today
              when bool_or(day = today - 1) then today - 1
              else null end
  into v_active_days, v_anchor
  from days;

  -- Ngày giảm dần: trong chuỗi liền mạch từ v_anchor, day + rn - 1 luôn bằng v_anchor;
  -- sau khoảng trống đầu tiên giá trị này nhỏ hơn hẳn, nên chỉ đếm đúng chuỗi hiện tại.
  if v_anchor is not null then
    with days as (
      select (l.created_at at time zone 'Asia/Ho_Chi_Minh')::date as day
      from public.system_audit_logs l
      where l.action = 'practice.quiz.submit' and l.actor_member_id = mid
      union
      select (e.reviewed_at at time zone 'Asia/Ho_Chi_Minh')::date
      from public.learning_review_events e
      where e.member_id = mid
    ), ranked as (
      select day, row_number() over (order by day desc) as rn
      from days where day <= v_anchor
    )
    select count(*)::integer into v_streak from ranked where day + (rn - 1)::integer = v_anchor;
  end if;

  select count(*) into v_reviews from public.learning_review_events where member_id = mid;

  select
    coalesce(sum(greatest(0, least(coalesce((l.metadata->>'total')::integer, 0), 500))), 0),
    coalesce(sum(greatest(0, least(coalesce((l.metadata->>'correct')::integer, 0), 500))), 0),
    count(*),
    count(distinct (l.created_at at time zone 'Asia/Ho_Chi_Minh')::date)
  into v_questions, v_correct, v_submissions, v_quiz_days
  from public.system_audit_logs l
  where l.action = 'practice.quiz.submit' and l.actor_member_id = mid;

  return jsonb_build_object(
    'streakDays', v_streak,
    'activeDays', v_active_days,
    'reviewEvents', v_reviews,
    'verifiedQuestions', v_questions,
    'verifiedCorrect', v_correct,
    'verifiedPoints', (v_correct * 4 + greatest(v_questions - v_correct, 0) + v_submissions * 2 + v_quiz_days * 5),
    'computedAt', now()
  );
end
$$;

revoke all on function public.learning_progress_v1() from public, anon;
grant execute on function public.learning_progress_v1() to authenticated;
