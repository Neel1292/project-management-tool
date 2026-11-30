"use client";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { projectService } from "@/lib/services";
import { cn, normalizeIsoDate } from "@/lib/utils";
import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * There is no "Team" step.
 *
 * It used to collect Project Manager, Team Lead and Members as free-text comma
 * strings that `finish` then discarded entirely — the create call only ever sent
 * name, key, description, dates and status. It was dead weight that looked like
 * a real step.
 *
 * Membership is assigned from Project Settings instead, against the actual
 * organization directory. The API already makes the creator and the project
 * manager members automatically (`services/projects.ts` seeds
 * `memberIds: [actor.id, managerId]`), so nothing is lost by not asking here.
 */
const steps = [
  "Basic Information",
  "Roles & Permissions",
  "Integrations",
  "Project Setup",
];

export function CreateProjectWizard() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    key: "",
    description: "",
    type: "software",
    startDate: "",
    targetDate: "",
  });

  async function finish() {
    setSubmitting(true);
    const project = await projectService.create({
      name: form.name || "Untitled Project",
      key: (form.key || "NEW").toUpperCase(),
      description: form.description,
      startDate: form.startDate || undefined,
      targetDate: form.targetDate || undefined,
      status: "planning",
    });
    setCreatedId(project.id);
    setSubmitting(false);
    setStep(steps.length);
  }

  if (step >= steps.length && createdId) {
    return (
      <Card className="mx-auto max-w-xl py-10 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-success-bg text-success">
          <Check className="size-6" />
        </div>
        <h1 className="text-xl font-semibold text-text">Project created successfully</h1>
        <p className="mt-2 text-sm text-text-muted">
          {form.name || "Your project"} is ready. Open the workspace to continue setup.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button onClick={() => router.push(`/projects/${createdId}/overview`)}>
            Open workspace
          </Button>
          <Button variant="secondary" onClick={() => router.push("/projects")}>
            Back to projects
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-[28px] font-semibold tracking-tight text-text">
        Create project
      </h1>
      <p className="mt-1 text-sm text-text-muted">
        A guided setup for your WorkSphere workspace.
      </p>

      <ol className="mt-6 flex flex-wrap gap-2">
        {steps.map((label, index) => (
          <li
            key={label}
            className={cn(
              "rounded-[6px] border px-2.5 py-1.5 text-xs font-medium",
              index === step
                ? "border-primary bg-primary-soft text-primary"
                : index < step
                  ? "border-success/30 bg-success-bg text-success"
                  : "border-border bg-surface text-text-muted",
            )}
          >
            {index + 1}. {label}
          </li>
        ))}
      </ol>

      <Card className="mt-6 space-y-4">
        {step === 0 ? (
          <>
            <Input
              label="Project name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Cloud Vault & HSM"
            />
            <Input
              label="Project key"
              value={form.key}
              onChange={(e) =>
                setForm({ ...form, key: e.target.value.toUpperCase() })
              }
              placeholder="CVH"
              hint="Short uppercase identifier used in task IDs"
            />
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-text-secondary">Description</span>
              <textarea
                className="min-h-24 rounded-[6px] border border-border-strong bg-surface px-3 py-2 text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Start date"
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                onBlur={() =>
                  setForm((f) => {
                    // The browser can mangle a typed year ("2026" surfaces
                    // as "0026"); repair it once the field settles instead
                    // of fighting the caret mid-keystroke.
                    const startDate = normalizeIsoDate(f.startDate);
                    return startDate === f.startDate ? f : { ...f, startDate };
                  })
                }
              />
              <Input
                label="Target date"
                type="date"
                value={form.targetDate}
                onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
                onBlur={() =>
                  setForm((f) => {
                    const targetDate = normalizeIsoDate(f.targetDate);
                    return targetDate === f.targetDate ? f : { ...f, targetDate };
                  })
                }
              />
            </div>
          </>
        ) : null}

        {step === 1 ? (
          <div className="space-y-2 text-sm text-text-secondary">
            {[
              "Project Manager",
              "Team Lead",
              "Developer",
              "Designer",
              "QA",
              "Viewer",
              "Custom Role",
            ].map((role) => (
              <label
                key={role}
                className="flex items-center gap-2 rounded-[6px] border border-border px-3 py-2"
              >
                <input type="checkbox" defaultChecked={role !== "Custom Role"} />
                {role}
              </label>
            ))}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {["GitHub", "GitLab", "Jira", "Miro"].map((name) => (
              <label
                key={name}
                className="flex items-center gap-2 rounded-[8px] border border-border px-3 py-3 text-sm"
              >
                <input type="checkbox" />
                Connect {name} (optional)
              </label>
            ))}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-2 text-sm text-text-secondary">
            {[
              "Kanban workflow (Backlog → Done)",
              "Default task statuses",
              "Documents folder",
              "Project Vault",
              "Setup guide template",
            ].map((item) => (
              <label
                key={item}
                className="flex items-center gap-2 rounded-[6px] border border-border px-3 py-2"
              >
                <input type="checkbox" defaultChecked />
                {item}
              </label>
            ))}
          </div>
        ) : null}

        <div className="flex justify-between pt-2">
          <Button
            variant="secondary"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
          >
            Back
          </Button>
          {step < steps.length - 1 ? (
            <Button onClick={() => setStep((s) => s + 1)}>Continue</Button>
          ) : (
            <Button onClick={finish} disabled={submitting}>
              {submitting ? "Creating…" : "Create project"}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
