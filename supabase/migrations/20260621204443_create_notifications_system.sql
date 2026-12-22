-- Copied into the repo on 2026-12-22 from the live project, where it was applied
-- on 2026-06-21. Nothing here is new. The app does not read these tables, but
-- send-email uses biz_notifications to record that a join-request email went
-- out (row id 'join-request:<user id>'), so it is sent only once.

-- Notifications themselves: one row per event (sale created, low stock, etc),
-- following the exact same shape as every other biz_* table so the existing
-- syncFromCloud()/_push() machinery (and its pagination fix) works for free.
-- The "for_roles" array inside data determines who SHOULD see it; actual
-- enforcement happens client-side same as every other Perms.can() check in
-- this app — RLS still only scopes by business_id, consistent with how
-- role-based UI restrictions already work everywhere else here.
CREATE TABLE IF NOT EXISTS biz_notifications (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (id, business_id)
);

ALTER TABLE biz_notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY own_biz_select ON biz_notifications FOR SELECT USING (business_id = my_business_id());
CREATE POLICY own_biz_insert ON biz_notifications FOR INSERT WITH CHECK (business_id = my_business_id());
CREATE POLICY own_biz_update ON biz_notifications FOR UPDATE USING (business_id = my_business_id()) WITH CHECK (business_id = my_business_id());
CREATE POLICY own_biz_delete ON biz_notifications FOR DELETE USING (business_id = my_business_id());

CREATE INDEX idx_biz_notifications_business_deleted ON biz_notifications (business_id, deleted);

-- Per-user read-state: "has user X read notification Y". Separate table
-- because one notification can be read by the Owner and still unread by
-- the Manager — a single boolean on the notification itself can't express
-- that, but a row-per-(user, notification) pair can.
CREATE TABLE IF NOT EXISTS biz_notification_reads (
  notification_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);

ALTER TABLE biz_notification_reads ENABLE ROW LEVEL SECURITY;

-- Users can only ever mark things read AS THEMSELVES, and only see their
-- own read-state — not because read-state is sensitive, but because
-- letting user A mark things read on user B's behalf is a meaningless
-- and confusing operation with no legitimate use case.
CREATE POLICY own_reads_select ON biz_notification_reads
  FOR SELECT USING (business_id = my_business_id() AND user_id = (auth.uid())::text);
CREATE POLICY own_reads_insert ON biz_notification_reads
  FOR INSERT WITH CHECK (business_id = my_business_id() AND user_id = (auth.uid())::text);
CREATE POLICY own_reads_delete ON biz_notification_reads
  FOR DELETE USING (business_id = my_business_id() AND user_id = (auth.uid())::text);

CREATE INDEX idx_biz_notification_reads_user ON biz_notification_reads (business_id, user_id);

NOTIFY pgrst, 'reload schema';
