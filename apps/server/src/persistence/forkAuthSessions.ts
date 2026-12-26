// fork: live-turn-guard
import type { AuthSessionId } from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";

/** Revokes all other active sessions while preserving the caller's own proof-key renewal chain. */
export const forkRevokeOtherSessions = (
  sql: SqlClient.SqlClient,
  currentSessionId: string,
  revokedAt: string,
) =>
  sql<{ readonly sessionId: AuthSessionId }>`
    UPDATE auth_sessions
    SET revoked_at = ${revokedAt}
    WHERE session_id <> ${currentSessionId}
      AND revoked_at IS NULL
      AND (
        proof_key_thumbprint IS NULL
        OR proof_key_thumbprint <> COALESCE(
          (SELECT proof_key_thumbprint FROM auth_sessions WHERE session_id = ${currentSessionId}),
          ''
        )
      )
    RETURNING session_id AS "sessionId"
  `;
