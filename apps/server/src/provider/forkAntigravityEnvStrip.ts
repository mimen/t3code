const credentialEnvironmentKeyPattern =
  /(?:^|_)(?:TOKEN|KEY|SECRET|PASS|PASSWORD|AUTH|CRED|CREDS|CREDENTIALS|PAT)(?:_|$)/u;

// Matches ClaudeConfig/hooks/secret_redact.py word boundaries so agy tool shells never inherit
// ambient credential variables (including empty-string values). SSH_AUTH_SOCK stays for git/ssh.
export function isStrippedAntigravityCredentialEnvKey(upperKey: string): boolean {
  if (upperKey === "SSH_AUTH_SOCK") return false;
  return credentialEnvironmentKeyPattern.test(upperKey);
}
