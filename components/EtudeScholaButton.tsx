"use client";
import { ScholaButton } from "./ScholaButton";
import { syncProgressToSchola } from "@/lib/progress";

/** Schola sign-in button that also merges this browser's saved Etude progress into the account. */
export function EtudeScholaButton() {
  return <ScholaButton onUser={syncProgressToSchola} />;
}
