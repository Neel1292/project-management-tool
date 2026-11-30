import { EmptyState } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

export function ProjectStub({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <EmptyState
      title={title}
      description={description}
      action={<Button variant="secondary">Coming in a later phase</Button>}
    />
  );
}
