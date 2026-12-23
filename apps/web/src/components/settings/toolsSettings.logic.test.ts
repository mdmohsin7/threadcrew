import {
  ProjectId,
  suggestMcpServerName,
  type AgentMcpServer,
  type McpServerConfig,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { isAgentMcpServerInT3, switchEnvironmentServerPatch } from "./toolsSettings.logic";

const transport = { type: "http", url: "https://tracker.example/mcp", headers: [] } as const;
const agentServer = (name: string): AgentMcpServer => ({
  name,
  transport,
  valuesToEnter: [],
  dropped: [],
  sources: [],
});
const saved: McpServerConfig = { enabled: true, transport };

describe("isAgentMcpServerInT3", () => {
  it("recognizes the numbered name an import picks for a long or reserved name", () => {
    for (const [name, taken] of [
      ["a".repeat(60), new Set(["a".repeat(48)])],
      ["t3-code", new Set(["t3-code-2"])],
    ] as const) {
      const server = agentServer(name);
      const imported = suggestMcpServerName(name, taken);
      expect(isAgentMcpServerInT3(server, { [imported]: saved })).toBe(true);
      expect(
        isAgentMcpServerInT3(server, {
          [imported]: { ...saved, transport: { ...transport, url: "https://other.example/mcp" } },
        }),
      ).toBe(false);
    }
  });
});

describe("switchEnvironmentServerPatch", () => {
  it("keeps a project's other overrides and its own server of the same name", () => {
    const own = ProjectId.make("own");
    const inherits = ProjectId.make("inherits");
    const settings = {
      projectSettingsOverrides: {
        [own]: { mcpServers: { tracker: saved } },
        [inherits]: { disabledSkills: { review: true }, mcpServers: { local: saved } },
      },
    };
    const patch = (enabled: boolean) =>
      switchEnvironmentServerPatch(settings, [own, inherits], "tracker", saved, enabled);
    expect(patch(false).projectSettingsOverrides).toEqual({
      [inherits]: {
        disabledSkills: { review: true },
        mcpServers: { local: saved, tracker: { enabled: false } },
      },
    });
    expect(patch(true).projectSettingsOverrides).toEqual({
      [inherits]: { disabledSkills: { review: true }, mcpServers: { local: saved } },
    });
  });
});
