-- Personal preferences chosen on /settings and applied by `devforge sync` to the user config.
-- NULL = not chosen on the web (the CLI leaves its local value alone). Org policy still caps mode/level.
CREATE TABLE user_preferences (
  user_id                uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  default_mode           text CHECK (default_mode IN ('learning', 'guided', 'pair', 'independent', 'production', 'architect', 'incident', 'interview')),
  default_level          smallint CHECK (default_level BETWEEN 0 AND 6),
  verification           text CHECK (verification IN ('off', 'on_request', 'adaptive')),
  session_retention_days integer CHECK (session_retention_days BETWEEN 1 AND 3650),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
