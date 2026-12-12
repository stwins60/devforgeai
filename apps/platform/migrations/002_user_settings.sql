-- Per-user model preferences chosen on /settings and applied by `devforge sync`.
-- API keys are never stored here: they stay in environment variables on the user's machine.
CREATE TABLE user_settings (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider   text NOT NULL CHECK (provider IN ('anthropic', 'openai', 'azure', 'groq', 'gemini')),
  model      text NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
  base_url   text CHECK (base_url IS NULL OR (provider = 'azure' AND base_url LIKE 'https://%')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
