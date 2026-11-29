"use client";

import { use } from "react";
import { CheckInStation } from "@/components/checkin/CheckInStation";

export default function CheckInStationPage({ params }: { params: Promise<{ distributionId: string }> }) {
  const { distributionId } = use(params);
  return <CheckInStation distributionId={distributionId} />;
}
