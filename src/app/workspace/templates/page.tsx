import type { Metadata } from "next";
import { TemplatesGallery } from "@/components/templates-gallery";

export const metadata: Metadata = { title: "Templates · Agent Creator" };

export default function TemplatesPage() { return <TemplatesGallery />; }
