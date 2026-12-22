import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { PERSONAL_WORKSPACE, resolveWorkspaces } from "./workspaces";

const laptop = EnvironmentId.make("laptop");
const vps = EnvironmentId.make("vps");
const mini = EnvironmentId.make("mini");
const machines = new Map([
  [laptop, PERSONAL_WORKSPACE],
  [vps, "Acme"],
  [mini, "Acme"],
]);

describe("resolveWorkspaces", () => {
  it("shows only the selected workspace's machines and groups servers by team name", () => {
    expect(resolveWorkspaces(machines, "Acme")).toEqual({
      workspaces: [PERSONAL_WORKSPACE, "Acme"],
      selected: "Acme",
      excludedEnvironmentIds: new Set([laptop]),
    });
    expect(resolveWorkspaces(machines, PERSONAL_WORKSPACE).excludedEnvironmentIds).toEqual(
      new Set([vps, mini]),
    );
  });

  it("hides nothing when the saved workspace is gone or is the only one left", () => {
    const none = new Set();
    expect(resolveWorkspaces(machines, "Former team").excludedEnvironmentIds).toEqual(none);
    expect(resolveWorkspaces(new Map([[laptop, PERSONAL_WORKSPACE]]), "Acme")).toEqual({
      workspaces: [],
      selected: null,
      excludedEnvironmentIds: none,
    });
  });
});
