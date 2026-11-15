import type { Metadata } from "next";
import { BillingManager } from "@/components/billing-manager";

export const metadata: Metadata = { title: "Plan and usage · Agent Creator" };

export default function BillingPage() { return <BillingManager />; }
