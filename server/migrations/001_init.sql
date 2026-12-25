-- Money is stored in centimes, as integers. 350.00 MAD is 35000.

create table users (
  id            serial primary key,
  email         text not null unique check (email = lower(email)),
  name          text not null,
  role          text not null check (role in ('dispatcher', 'driver')),
  password_hash text not null,
  created_at    timestamptz not null default now()
);

-- Only a hash of the session token is stored, so a leaked table opens no session.
create table sessions (
  token_hash text primary key,
  user_id    integer not null references users (id) on delete cascade,
  expires_at timestamptz not null
);

create table parcels (
  id             serial primary key,
  ref            text generated always as ('RD-' || lpad(id::text, greatest(5, length(id::text)), '0')) stored,
  tracking_token text not null unique,
  customer       text not null,
  phone          text not null,
  address        text not null,
  lat            double precision not null check (lat between -90 and 90),
  lng            double precision not null check (lng between -180 and 180),
  cod_amount     integer not null check (cod_amount >= 0),
  status         text not null default 'ready'
                 check (status in ('ready', 'planned', 'out', 'delivered', 'to_return', 'returned')),
  attempts       integer not null default 0,
  created_at     timestamptz not null default now()
);
create index parcels_status on parcels (status);

create table rounds (
  id            serial primary key,
  driver_id     integer not null references users (id),
  day           date not null,
  status        text not null default 'planned'
                check (status in ('planned', 'active', 'done', 'settled', 'cancelled')),
  km            double precision not null,
  km_unplanned  double precision not null,
  started_at    timestamptz,
  finished_at   timestamptz,
  settled_at    timestamptz,
  settled_by    integer references users (id),
  cash_counted  integer check (cash_counted >= 0),
  cash_note     text,
  check ((status = 'settled') = (cash_counted is not null))
);
-- A driver runs one round at a time.
create unique index one_active_round_per_driver on rounds (driver_id) where status = 'active';

create table stops (
  round_id  integer not null references rounds (id),
  parcel_id integer not null references parcels (id),
  position  integer not null,
  result    text check (result in ('delivered', 'failed')),
  reason    text,
  cash      integer not null default 0 check (cash >= 0),
  done_at   timestamptz,
  primary key (round_id, parcel_id),
  unique (round_id, position),
  check ((result is null) = (done_at is null)),
  check (result = 'delivered' or cash = 0)
);
-- A parcel can wait in one round only. The service checks this too; this is the guarantee.
create unique index one_open_stop_per_parcel on stops (parcel_id) where result is null;

create table parcel_events (
  id        serial primary key,
  parcel_id integer not null references parcels (id),
  round_id  integer references rounds (id),
  user_id   integer references users (id),
  type      text not null check (type in ('created', 'planned', 'unplanned', 'out', 'delivered', 'failed', 'returned')),
  detail    text,
  at        timestamptz not null default now()
);
create index parcel_events_parcel on parcel_events (parcel_id, id);

-- The history is append-only, whoever is asking.
create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception 'parcel_events is append-only';
end $$;
create trigger parcel_events_append_only
  before update or delete on parcel_events
  for each row execute function refuse_change();
