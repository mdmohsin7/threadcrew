import { ThreadId, type TeamDashboard } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { Dashboard } from "./TeamDashboard";
import { TeamViewer } from "./TeamViewer";

const threadId = ThreadId.make("release");
const memberId = "d3124099-8d10-4a8a-99b2-80ff685b7b32";
const invite = "tc_invite_" + "i".repeat(43);
const updatedAt = "2026-12-19T10:00:00Z";
const thread = {
  threadId,
  title: "Release checklist",
  updatedAt,
  provider: "devReplay",
  mode: "supervised",
  model: "test",
  createdAt: updatedAt,
  archived: false,
};

it("shows the saved audience and clears individual grants when made private", async () => {
  await page.viewport(1000, 740);
  let data: TeamDashboard = {
    threads: [
      thread,
      { ...thread, title: "Personal project", threadId: ThreadId.make("personal") },
    ],
    audit: [],
    devices: [],
    satellite: false,
    connected: true,
    hosts: [],
    proposals: [],
    oidc: false,
    members: [],
    shares: [],
  };
  await using _screen = await render(
    <Dashboard
      initialThread={undefined}
      host="Studio Mac mini"
      onClose={() => {}}
      execute={async (input) => {
        switch (input.type) {
          case "dashboard":
            return data;
          case "invite":
            data = {
              ...data,
              members: [
                {
                  memberId,
                  name: input.name,
                  status: "pending",
                  contributor: false,
                  roleId: null,
                  expiresAt: Date.parse("2026-12-20T10:00:00Z"),
                },
              ],
            };
            return { memberId, invite, expiresAt: Date.parse("2026-12-20T10:00:00Z") };
          case "share":
            expect(input.threadId).toBe(threadId);
            if (input.audience.type === "selected")
              expect(input.audience.memberIds).toEqual([memberId]);
            data = {
              ...data,
              shares:
                input.audience.type === "selected"
                  ? [{ memberId, audience: "selected", threadId }]
                  : [],
            };
            return { updated: true };
          case "role":
            data = {
              ...data,
              members: data.members.map((m) => ({ ...m, contributor: input.contributor })),
            };
            return { updated: true };
          case "review":
            expect(input.proposalId).toBe(memberId);
            expect(input.approve).toBe(true);
            data = { ...data, proposals: [] };
            return { updated: true };
          case "remove":
            expect(input.memberId).toBe(memberId);
            data = { ...data, members: [] };
            return { updated: true };
          default:
            return null;
        }
      }}
    />,
  );
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /Members/ }).click();
  await page.getByLabelText("Viewer name").fill("Alex");
  await button("Invite").click();
  await expect.element(page.getByLabelText("Invitation code")).toHaveValue(invite);
  await button("Done").click();
  await page.getByText(/Viewer · Devices/).click();
  await page.getByText("Allow prompt proposals with owner approval").click();
  await expect.element(page.getByText(/Contributor · Devices/)).toBeVisible();
  await page.getByRole("button", { name: /Threads/ }).click();
  await button("Private").first().click();
  await page.getByText("Selected people").click();
  await page.getByText("Alex").click();
  await button("Save changes").click();
  await expect.element(button("Selected people")).toBeVisible();
  data = {
    ...data,
    proposals: [
      {
        proposalId: memberId,
        memberId,
        threadId,
        createdAt: Date.parse(updatedAt),
        text: "Check the release notes",
      },
    ],
  };
  await button("Refresh").click();
  await page.getByRole("button", { name: /Review.*1/ }).click();
  await expect.element(page.getByText("Check the release notes")).toBeVisible();
  await expect.element(button("Approve and run")).not.toBeInTheDocument();
  await button("Review").click();
  await expect.element(page.getByText(/devReplay · test · supervised/)).toBeVisible();
  await button("Approve and run").click();
  await expect.element(page.getByText("No pending proposals")).toBeVisible();
  await page.getByRole("button", { name: /Threads/ }).click();
  await button("Selected people").click();
  await page.getByText("Private", { exact: true }).click();
  await button("Make private").click();
  await expect.element(button("Private").first()).toBeVisible();
  expect(data.shares).toHaveLength(0);
  await page.getByRole("button", { name: /Members/ }).click();
  await button("Remove").click();
  await button("Revoke access").click();
  await expect.element(page.getByText("Alex")).not.toBeInTheDocument();
  expect(data.members).toHaveLength(0);
});

it("uses only viewer authorization and removes withdrawn content on refresh", async () => {
  await page.viewport(390, 844);
  const token = "tc_viewer_" + "v".repeat(43);
  let visible = true;
  let revoked = false;
  let operator = true;
  const fetcher = vi.spyOn(window, "fetch").mockImplementation(async (path, options) => {
    expect(options?.credentials).toBe("omit");
    expect(options?.cache).toBe("no-store");
    if (path === "/api/team/options") return Response.json({ oidc: false });
    if (path === "/api/team/redeem") {
      expect(options?.body).toBe(JSON.stringify({ invite }));
      return Response.json({ token, expiresAt: Date.parse("2026-12-20T10:00:00Z") });
    }
    if (path === "/api/team/write") {
      expect(options?.body).toBe(
        JSON.stringify({
          query: { type: "release", threadId, revision: memberId },
          hostId: memberId,
        }),
      );
      operator = false;
      return Response.json({ updated: true });
    }
    expect(path).toBe("/api/team/read");
    expect(new Headers(options?.headers).get("authorization")).toBe("Bearer " + token);
    if (revoked) return new Response(null, { status: 403 });
    if (options?.body === JSON.stringify({ workspace: true }))
      return Response.json({
        threads: visible
          ? [{ ...thread, hostId: memberId, ...(operator ? { controlRevision: memberId } : {}) }]
          : [],
        canPropose: true,
      });
    return Response.json({
      control: operator
        ? {
            threadId,
            memberId,
            revision: memberId,
            expiresAt: Date.parse(updatedAt),
            state: "ready",
            prompt: "",
            output: "",
          }
        : null,
      messages: [
        { role: "user", text: "What is left before release?", createdAt: updatedAt },
        {
          role: "assistant",
          text: "The build passed. Review the changelog and confirm the release window.",
          createdAt: updatedAt,
        },
      ],
    });
  });
  try {
    await using screen = await render(<TeamViewer />);
    await screen.getByLabelText("Invitation code or viewer token").fill(invite);
    await screen.getByText("View threads").click();
    await screen.getByText("Release checklist").click();
    await expect.element(screen.getByText("What is left before release?")).toBeVisible();
    await screen.getByRole("button", { name: "Stop and release" }).click();
    await expect
      .element(screen.getByRole("button", { name: "Run in sandbox" }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Send for review" })).toBeVisible();
    visible = false;
    await screen.getByRole("button", { name: "Refresh" }).click();
    await expect
      .element(screen.getByText("No threads have been shared with you yet."))
      .toBeVisible();
    await expect.element(screen.getByText("What is left before release?")).not.toBeInTheDocument();
    revoked = true;
    await screen.getByRole("button", { name: "Refresh" }).click();
    await expect.element(screen.getByRole("alert")).toBeVisible();
    expect(sessionStorage.getItem("threadcrew.viewer")).toBeNull();
  } finally {
    fetcher.mockRestore();
    sessionStorage.removeItem("threadcrew.viewer");
  }
});
