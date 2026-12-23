import { AuthSettingsWriteScope, type EnvironmentId, type ProjectAreas } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type SubmitEvent, useState } from "react";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useProjects } from "../../state/entities";
import { useProjectAreas } from "../../state/projectAreas";
import { useEnvironmentScope } from "../../state/session";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const NO_AREA = "";

export function ProjectAreasSettings() {
  const { environment } = useSettingsScope();
  const { byEnvironment } = useProjectAreas();
  const areas = environment ? byEnvironment.get(environment.environmentId) : undefined;
  if (!environment || !areas) return null;
  return <AreaList environmentId={environment.environmentId} areas={areas} />;
}

function AreaList({ environmentId, areas }: { environmentId: EnvironmentId; areas: ProjectAreas }) {
  const gt = useGT();
  const { saveAreas } = useProjectAreas();
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const canEdit = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const isTaken = (name: string, except?: string) => {
    const taken = areas.some(
      (area) => area.name !== except && area.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      toastManager.add({ type: "warning", title: gt`There is already an area with this name` });
    }
    return taken;
  };
  const rename = (from: string, value: string) => {
    const name = value.trim();
    if (name && isTaken(name, from)) return;
    setRenaming(null);
    if (!name || name === from) return;
    void saveAreas(
      environmentId,
      areas.map((area) => (area.name === from ? { ...area, name } : area)),
    );
  };
  const add = async (event: SubmitEvent) => {
    event.preventDefault();
    const name = draft.trim();
    if (!name || isTaken(name)) return;
    const result = await saveAreas(environmentId, [...areas, { name, projectIds: [] }]);
    if (result._tag === "Success") setDraft("");
  };

  return (
    <SettingsSection
      id="project-areas"
      title={gt`Areas`}
      description={
        <T>
          Areas group projects in the sidebar for everyone on the team. They do not limit who can
          open a project.
        </T>
      }
    >
      {areas.map((area) => {
        const names = projects
          .filter((project) => area.projectIds.includes(project.id))
          .map((project) => project.title);
        return (
          <SettingsRow
            key={area.name}
            title={
              renaming === area.name ? (
                <Input
                  size="sm"
                  autoFocus
                  dir="auto"
                  aria-label={gt`Area name`}
                  defaultValue={area.name}
                  onBlur={(event) => rename(area.name, event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") {
                      // Settings closes on an Escape nothing else handled.
                      event.preventDefault();
                      event.stopPropagation();
                      setRenaming(null);
                    }
                  }}
                />
              ) : (
                <span dir={textDirection(area.name)}>{area.name}</span>
              )
            }
            description={names.length > 0 ? names.join(", ") : gt`No projects yet`}
            control={
              <div className="flex items-center gap-1">
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Rename ${{ area: area.name }}`}
                  disabled={!canEdit}
                  onClick={() => setRenaming(area.name)}
                >
                  <PencilIcon />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Delete ${{ area: area.name }}`}
                  disabled={!canEdit}
                  onClick={() =>
                    void saveAreas(
                      environmentId,
                      areas.filter((candidate) => candidate !== area),
                    )
                  }
                >
                  <Trash2Icon />
                </Button>
              </div>
            }
          />
        );
      })}
      <SettingsRow
        title={gt`New area`}
        description={gt`Deleting an area keeps its projects.`}
        control={
          <form className="flex w-full items-center gap-2 sm:w-64" onSubmit={add}>
            <Input
              size="sm"
              dir="auto"
              aria-label={gt`New area name`}
              placeholder={gt`Area name`}
              disabled={!canEdit}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <Button
              size="sm"
              variant="outline"
              type="submit"
              disabled={!canEdit || draft.trim() === ""}
            >
              <PlusIcon />
              <T context="verb, creates an area">Add</T>
            </Button>
          </form>
        }
      />
    </SettingsSection>
  );
}

export function ProjectAreaRow({ members }: { members: ReadonlyArray<SidebarProjectGroupMember> }) {
  const gt = useGT();
  const { byEnvironment, names, areaOf, moveToArea } = useProjectAreas();
  const teamMember = members.find((member) => byEnvironment.has(member.environmentId));
  const canEdit = useEnvironmentScope(teamMember?.environmentId ?? null, AuthSettingsWriteScope);
  if (!teamMember) return null;
  const area = areaOf(members) ?? NO_AREA;
  return (
    <SettingsRow
      title={gt`Area`}
      description={gt`The group this project sits under in the sidebar. Add areas on the Projects page.`}
      control={
        <Select
          value={area}
          disabled={!canEdit || names.length === 0}
          onValueChange={(value) => void moveToArea(members, value || null)}
        >
          <SelectTrigger size="sm" className="w-full sm:w-48" aria-label={gt`Area`}>
            <SelectValue>{area || gt`No area`}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value={NO_AREA}>
              <T>No area</T>
            </SelectItem>
            {names.map((name) => (
              <SelectItem key={name} hideIndicator value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
