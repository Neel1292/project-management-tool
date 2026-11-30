import { CreateProjectWizard } from "@/components/projects/CreateProjectWizard";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "New project",
  description: "Set up a new project with a name, team, and timeline.",
};

export default function NewProjectPage() {
  return <CreateProjectWizard />;
}
