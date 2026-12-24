import { and, asc, desc, eq } from "drizzle-orm";
import { conversations, messages, type Database } from "@twiggy/database";
import { createId } from "../auth/crypto.js";
import { AppError } from "../errors.js";
import { emptyConversationState, type ConversationState, type ConversationStatus } from "./state.js";

export async function getOrCreateConversation(
  db: Database,
  userId: string,
  conversationId?: string,
) {
  if (conversationId) {
    const rows = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)));
    const conversation = rows[0];
    if (!conversation) {
      throw new AppError(404, "CONVERSATION_NOT_FOUND", "That conversation was not found.");
    }
    return conversation;
  }

  const created = {
    id: createId("cnv"),
    userId,
    status: "UNDERSTANDING",
    state: emptyConversationState(),
  };
  await db.insert(conversations).values(created);
  return {
    ...created,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

export async function saveConversationState(
  db: Database,
  conversationId: string,
  status: ConversationStatus,
  state: ConversationState,
) {
  await db
    .update(conversations)
    .set({ status, state, updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));
}

export async function appendMessage(
  db: Database,
  conversationId: string,
  role: string,
  content: string,
  toolActivity?: unknown,
) {
  await db.insert(messages).values({
    id: createId("msg"),
    conversationId,
    role,
    content,
    toolActivity: toolActivity ?? null,
  });
}

export async function listConversationMessages(db: Database, conversationId: string) {
  return db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.createdAt));
}

export async function listUserConversations(db: Database, userId: string) {
  return db
    .select({
      id: conversations.id,
      status: conversations.status,
      updatedAt: conversations.updatedAt,
    })
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt));
}

export function readState(value: unknown): ConversationState {
  const state = (value ?? {}) as Partial<ConversationState>;
  return {
    ...emptyConversationState(),
    ...state,
    constraints: state.constraints ?? {},
    previewApproved: Boolean(state.previewApproved),
    highValueApproved: Boolean(state.highValueApproved),
  };
}
