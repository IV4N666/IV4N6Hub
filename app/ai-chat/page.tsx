"use client";

import React from "react";
import { AiChat } from "@/components/ai/AiChat";
import { useApp } from "@/components/providers/AppProvider";

export default function AiChatPage() {
  const { currency } = useApp();
  return <AiChat currency={currency} />;
}
