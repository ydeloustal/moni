-- Device requests: the approving device reserves the request ('approving') before appending its statement,
-- so that a cancellation can no longer slip in between (QA audit n°2, N5). Additive: the allowed statuses
-- are widened, nothing is removed or rewritten.
--
-- Rollback:
--   update sync.device_requests set status = 'pending' where status = 'approving';
--   alter table sync.device_requests drop constraint device_requests_status_check;
--   alter table sync.device_requests add constraint device_requests_status_check
--     check (status in ('pending', 'approved', 'declined'));
alter table sync.device_requests drop constraint if exists device_requests_status_check;
alter table sync.device_requests add constraint device_requests_status_check
  check (status in ('pending', 'approving', 'approved', 'declined'));
