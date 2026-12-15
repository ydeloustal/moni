-- Device requests: when the approving device reserved the request ('approving'). A reservation older than
-- one minute lapses (the function stopped midway): the request can be cancelled or approved again
-- (QA audit n°3, F-c). Additive: one nullable column.
--
-- Rollback:
--   alter table sync.device_requests drop column if exists reserved_at;
alter table sync.device_requests add column if not exists reserved_at timestamptz;
