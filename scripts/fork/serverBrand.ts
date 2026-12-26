import type { Rolldown } from "vite-plus/pack";
import { brandModule } from "./brand.cjs";

// Only presentation modules in the bundled CLI. Peer prefixes, Git identities,
// provider prompts, policy identifiers and gateway protocols must stay stable.
export const serverBrand: Rolldown.Plugin = {
  name: "sproutcode:server",
  transform: {
    filter: {
      id: [
        /\/apps\/server\/src\/(?:binCli|startupAccess|serverRuntimeStartup|desktopUpdate\/DesktopAppUpdate|orchestration-v2\/UserFacingErrors)\.ts$/,
        /\/apps\/server\/src\/cli\/(?!feedback|triage|update)[^/]+\.ts$/,
        /\/apps\/server\/src\/(?:cloud\/(?:cliAuthHtml|selfUpdate|ConnectReachability)|provider\/CodexAuthCallbackPage|speech\/http|auth\/(?:McpOAuth|EnvironmentAuth))\.ts$/,
        /\/packages\/shared\/src\/codexAuthCallback\.ts$/,
      ],
      code: /T3 Code/,
    },
    handler(source, id) {
      return { code: brandModule(source, id), map: null };
    },
  },
};
