import { z } from "zod";
import { feedPostInput } from "./feed";

export const managedAccountCredentials = z.object({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(12).max(72),
});

export const managedAccountCommand = z.discriminatedUnion("action", [
  managedAccountCredentials.extend({ action: z.literal("create") }),
  z.object({ action: z.literal("grant"), accountId: z.uuid() }),
  z.object({ action: z.literal("revoke"), accountId: z.uuid() }),
]);

export type ManagedAccountCommand = z.infer<typeof managedAccountCommand>;

export const managedAccount = z.object({
  id: z.uuid(),
  email: z.email(),
  grantedAt: z.iso.datetime({ offset: true }).nullable(),
});

export const managedAccountGrant = z.object({
  token: z.string().regex(/^diskari_[0-9a-f]{64}$/).nullable(),
  grantedAt: z.iso.datetime({ offset: true }).nullable(),
});

export const codexBotRevision = z.object({
  botId: feedPostInput.shape.botId,
  revisionNumber: feedPostInput.shape.revisionNumber,
});
export const codexPublication = codexBotRevision.extend({
  body: feedPostInput.shape.body.min(1),
  requestId: z.uuid(),
});
