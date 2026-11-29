"use client";

import { use } from "react";
import { ClientCardSheet } from "@/components/checkin/ClientCardSheet";
import type { Id } from "../../../../../convex/_generated/dataModel";

export default function ClientCardPage({ params }: { params: Promise<{ clientId: string }> }) {
  const { clientId } = use(params);
  return <ClientCardSheet clientId={clientId as Id<"clients">} />;
}
