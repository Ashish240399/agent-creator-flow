import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";

export const feedbackInputSchema = z.object({
  chatflowid: z.string().min(1).max(120),
  chatId: z.string().min(1).max(160),
  messageId: z.string().min(1).max(120),
  rating: z.enum(["THUMBS_UP", "THUMBS_DOWN"]),
  content: z.string().trim().max(2000).optional(),
});

type FeedbackRecord = z.infer<typeof feedbackInputSchema> & { id: string; workspaceId: string; createdDate: Date; updatedDate: Date };

/** Stores one rating per assistant message; rating again replaces the earlier one. */
export async function saveFeedback(workspaceId: string, input: z.infer<typeof feedbackInputSchema>): Promise<FeedbackRecord> {
  const db = await getDatabase();
  const message = await db.collection("chat_messages").findOne({ workspaceId, id: input.messageId, chatflowid: input.chatflowid, chatId: input.chatId, role: "apiMessage" });
  if (!message) throw new AppError("Message not found", 404);
  const now = new Date();
  const feedback = db.collection<FeedbackRecord>("chat_feedback");
  await feedback.createIndex({ workspaceId: 1, messageId: 1 }, { unique: true });
  const result = await feedback.findOneAndUpdate(
    { workspaceId, messageId: input.messageId },
    { $set: { ...input, updatedDate: now }, $setOnInsert: { id: randomUUID(), workspaceId, createdDate: now } },
    { upsert: true, returnDocument: "after", projection: { _id: 0 } },
  );
  return result!;
}
