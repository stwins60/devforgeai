-- Organisations: shared assistance policy and privacy-preserving aggregate insights.
CREATE TABLE organizations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- Validated against the CLI's OrgPolicySchema before saving; the CLI validates it again on sync.
  policy            jsonb NOT NULL DEFAULT '{"version": 1}',
  policy_text       text NOT NULL DEFAULT 'version: 1' CHECK (length(policy_text) <= 20000),
  policy_updated_at timestamptz
);

-- MVP: a user belongs to at most one organisation (one policy to apply on sync).
CREATE TABLE org_members (
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  role           text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  -- Opt-in: include this member's verified results in anonymous aggregates (k >= 3).
  share_insights boolean NOT NULL DEFAULT false,
  joined_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

-- Invite codes are stored as sha256 only.
CREATE TABLE org_invites (
  code_hash  text PRIMARY KEY,
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  max_uses   int NOT NULL DEFAULT 25 CHECK (max_uses BETWEEN 1 AND 500),
  uses       int NOT NULL DEFAULT 0,
  revoked_at timestamptz
);
CREATE INDEX org_invites_org ON org_invites(org_id);
