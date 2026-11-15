import type { Metadata } from "next";
import { TeamManager } from "@/components/team-manager";

export const metadata: Metadata = { title: "Team · Agent Creator" };

export default function TeamPage() { return <TeamManager />; }
