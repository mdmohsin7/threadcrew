import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useProjects } from "~/state/entities";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function ProjectSelect({
  environmentId,
  value,
  emptyLabel,
  allowEmpty = false,
  disabled = false,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly value: ProjectId | null;
  /** Shown while no project is chosen. */
  readonly emptyLabel: string;
  readonly allowEmpty?: boolean;
  readonly disabled?: boolean;
  readonly onChange: (projectId: ProjectId | null) => void;
}) {
  const gt = useGT();
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && !project.archivedAt,
  );
  const title = projects.find((project) => project.id === value)?.title ?? emptyLabel;
  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => onChange(next)}>
      <SelectTrigger size="sm" aria-label={gt`Project`}>
        <SelectValue>{title}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {allowEmpty ? <SelectItem value={null}>{emptyLabel}</SelectItem> : null}
        {projects.map((project) => (
          <SelectItem key={project.id} value={project.id}>
            {project.title}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
