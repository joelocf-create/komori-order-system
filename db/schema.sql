-- 小森食堂 點餐系統：建表語法
-- 用法：在 Supabase 的 SQL Editor 貼上整份內容，按 Run。
-- 可以重複執行：資料表已存在就略過，菜單有資料就不重複放入。
-- 所有資料都是虛構的。

-- ── 1. 菜單 ──
create table if not exists public.menu_items (
  id          integer primary key,
  name        text    not null,
  price       integer not null check (price > 0),
  sort_order  integer not null
);

-- 五筆示範菜單（只在菜單是空的時候放入）
insert into public.menu_items (id, name, price, sort_order)
select * from (values
  (1, '牛肉麵', 180, 1),
  (2, '餛飩湯',  90, 2),
  (3, '滷肉飯',  60, 3),
  (4, '燙青菜',  50, 4),
  (5, '紅茶',    30, 5)
) as v(id, name, price, sort_order)
where not exists (select 1 from public.menu_items);

-- ── 2. 訂單 ──
-- 狀態：pending 待接單、preparing 準備中、completed 已完成、returned 已退回
create table if not exists public.orders (
  id             bigint generated always as identity primary key,
  table_no       smallint    not null check (table_no between 1 and 10),
  status         text        not null default 'pending'
                   check (status in ('pending', 'preparing', 'completed', 'returned')),
  total          integer     not null check (total >= 0),
  created_at     timestamptz not null default now(),
  accepted_at    timestamptz,
  completed_at   timestamptz,
  returned_at    timestamptz,
  return_reason  text check (return_reason is null or char_length(return_reason) between 1 and 50),
  -- 已退回的訂單一定要有原因
  check (status <> 'returned' or return_reason is not null)
);

create index if not exists orders_status_created_idx on public.orders (status, created_at);

-- ── 3. 訂單品項 ──
-- 名稱與單價在送出時抄一份，之後菜單改價不影響舊訂單
create table if not exists public.order_items (
  id            bigint generated always as identity primary key,
  order_id      bigint  not null references public.orders (id) on delete cascade,
  menu_item_id  integer not null references public.menu_items (id),
  name          text    not null,
  unit_price    integer not null check (unit_price > 0),
  qty           integer not null check (qty between 1 and 20)
);

create index if not exists order_items_order_idx on public.order_items (order_id);

-- ── 4. 建立訂單的函數 ──
-- 把「新增訂單」和「新增品項」包成一次完成：中途失敗就整筆不存。
-- 檢查和算錢由後端先做好，這裡只負責寫入。
create or replace function public.create_order(p_table_no integer, p_total integer, p_items jsonb)
returns bigint
language plpgsql
set search_path = public
as $$
declare
  v_id bigint;
begin
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception '請至少選一項餐點';
  end if;

  insert into public.orders (table_no, status, total)
  values (p_table_no, 'pending', p_total)
  returning id into v_id;

  insert into public.order_items (order_id, menu_item_id, name, unit_price, qty)
  select v_id,
         (x ->> 'menu_item_id')::integer,
         x ->> 'name',
         (x ->> 'unit_price')::integer,
         (x ->> 'qty')::integer
  from jsonb_array_elements(p_items) as x;

  return v_id;
end;
$$;

-- ── 5. 權限 ──
-- 每張資料表都開啟 Row Level Security，而且不建立任何 policy：
-- 用公開金鑰的人什麼都讀不到、寫不進去，只有後端用 secret key 才能存取。
alter table public.menu_items  enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;

-- 建立訂單的函數只給後端（service_role）用，其他人不能直接呼叫
revoke all on function public.create_order(integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.create_order(integer, integer, jsonb) to service_role;

-- 確保後端身分可以存取這三張表
grant select, insert, update, delete on public.menu_items, public.orders, public.order_items to service_role;
grant usage, select on all sequences in schema public to service_role;
