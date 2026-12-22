// Restrictions an administrator places on a role or on one person. A row only ever takes something away from what the server
// already allows that role; there is no "grant" row, so these tables can never widen anyone's access.
export const permissionSchemaSQL = `
    CREATE TABLE IF NOT EXISTS permission_restrictions (
        id BIGSERIAL PRIMARY KEY,
        role VARCHAR(40),
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        permission_key VARCHAR(60) NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CHECK ((role IS NULL) <> (user_id IS NULL)),
        CHECK (role IS DISTINCT FROM 'admin')
    );
    CREATE UNIQUE INDEX IF NOT EXISTS permission_restrictions_role_key ON permission_restrictions (role, permission_key) WHERE role IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS permission_restrictions_user_key ON permission_restrictions (user_id, permission_key) WHERE user_id IS NOT NULL;
`;
