// Server-only switches for the Client Knowledge Agent, in knowledgeConfig/*
// (no rules match, so only server code or an admin with project access can
// write them).
//
//   knowledgeConfig/access   { clientAccess: true } releases the agent to clients
//   knowledgeConfig/reports  { weeklyEmail, recipients } the weekly usage email

import type { Firestore } from "firebase-admin/firestore";

export const CONFIG_COLLECTION = "knowledgeConfig";

/**
 * Release switch for clients: knowledgeConfig/access { clientAccess: true }.
 * Releasing the agent to clients needs no redeploy. Missing = off.
 */
export async function readClientAccess(db: Firestore): Promise<boolean> {
  const snap = await db.collection(CONFIG_COLLECTION).doc("access").get();
  return snap.exists && snap.get("clientAccess") === true;
}
