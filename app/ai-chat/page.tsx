"use client";

import React, { useEffect, useState } from "react";
import { AiChat } from "@/components/ai/AiChat";

export default function AiChatPage() {
  const [currency, setCurrency] = useState("MYR");

  useEffect(() => {
    fetch("/api/config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && data.config?.defaultCurrency) {
          setCurrency(data.config.defaultCurrency);
        }
      })
      .catch(() => {});
  }, []);

  return <AiChat currency={currency} />;
}
