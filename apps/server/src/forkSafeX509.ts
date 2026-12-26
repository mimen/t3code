// oxlint-disable effecttsgo/node-builtin-import -- runs synchronously during CLI startup before Effect layers
// fork: live-turn-guard — tolerate unparseable OS certificates when trusting system CAs.
import * as NodeCrypto from "node:crypto";

export function forkIsValidSystemCertificate(cert: string, now: number): boolean {
  try {
    return new NodeCrypto.X509Certificate(cert).validToDate.getTime() > now;
  } catch {
    return false;
  }
}
