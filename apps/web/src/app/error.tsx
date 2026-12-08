"use client";

import { ErrorView, type ErrorProps } from "@/components/error-view";

export default function Error(props: ErrorProps) {
  return <ErrorView {...props} />;
}
