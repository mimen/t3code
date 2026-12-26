import type { AuthSessionState } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

import { PairingRouteSurface } from "./PairingRouteSurface";

const auth = {
  policy: "remote-reachable",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["browser-session-cookie"],
  sessionCookieName: "t3_session",
} as unknown as AuthSessionState["auth"];

export function testPairingHash(submit: ReturnType<typeof vi.fn>) {
  it("pairs from a link opened in a tab that is already on the pairing page", async () => {
    submit.mockReset().mockResolvedValue(undefined);
    const before = window.location.href;
    await using _screen = await render(
      <PairingRouteSurface auth={auth} onAuthenticated={() => undefined} />,
    );
    expect(submit).not.toHaveBeenCalled();
    // The same page with another hash: the browser changes the address and loads nothing.
    window.location.hash = "#token=one-time-from-link";
    await vi.waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith("one-time-from-link"));
    // The one-time token must not stay in the address bar or the history.
    await vi.waitFor(() => expect(window.location.href).not.toContain("one-time-from-link"));
    window.history.replaceState(null, "", before);
  });
}
