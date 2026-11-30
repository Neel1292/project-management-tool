import { ProjectStub } from "@/components/projects/ProjectStub";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Activity",
  description: "Chronological history of changes in this project.",
};

export default function Page() {
  return (
    <ProjectStub
      title="Activity"
      description="Project activity feed will expand in later phases."
    />
  );
}
