import { OrgSettingsView } from "@/components/settings/OrgSettingsView";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Organization",
  description: "Organization profile and workspace-wide settings.",
};

export default function SettingsPage() {
  return <OrgSettingsView />;
}
