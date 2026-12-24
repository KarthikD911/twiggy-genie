import { and, eq, isNull } from "drizzle-orm";
import { orderConfirmations, type Database } from "@twiggy/database";

export async function invalidateUserConfirmations(db: Database, userId: string) {
  await db
    .update(orderConfirmations)
    .set({ invalidatedAt: new Date() })
    .where(
      and(
        eq(orderConfirmations.userId, userId),
        isNull(orderConfirmations.consumedAt),
        isNull(orderConfirmations.invalidatedAt),
      ),
    );
}
