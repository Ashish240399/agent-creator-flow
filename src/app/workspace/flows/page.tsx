import type { Metadata } from "next";
import { FlowsManager } from "@/components/flows-manager";

export const metadata: Metadata = { title: "Flows · Agent Creator" };

export default function FlowsPage() { return <FlowsManager />; }
