import { DailySummaryView } from "@/components/reports/DailySummaryView";
import { authService, dailySummaryService } from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Reports",
  description: "Daily delivery summaries and project status reports.",
};

export default async function ReportsPage() {
  const user = await authService.getCurrentUser();
  const { report, tasks, projects } = await dailySummaryService.getToday();

  return (
    <DailySummaryView
      user={user}
      initialReport={report}
      tasks={tasks}
      projects={projects}
    />
  );
}