import { prisma } from "@srmall/database";

/** Has `blockerId` blocked `blockedId` from messaging them? */
export async function isChatBlocked(blockerId: string, blockedId: string): Promise<boolean> {
  try {
    if (!blockerId || !blockedId) return false;
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT id FROM "BlockedChatUser" WHERE "blockerId" = $1 AND "blockedId" = $2 LIMIT 1`,
      blockerId,
      blockedId
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch (error) {
    return false;
  }
}

/**
 * Why `senderId` can't message `recipientId`, or null when they can: the
 * recipient blocked them, or they blocked the recipient (unblock first).
 */
export async function chatBlockError(senderId: string, recipientId: string): Promise<string | null> {
  if (!senderId || !recipientId) return null;
  const rows = await prisma.blockedChatUser
    .findMany({
      where: {
        OR: [
          { blockerId: recipientId, blockedId: senderId },
          { blockerId: senderId, blockedId: recipientId },
        ],
      },
      select: { blockerId: true },
    })
    .catch(() => []);
  if (rows.some((r) => r.blockerId === recipientId)) return "They aren't accepting your messages. You can't send messages in this chat.";
  if (rows.some((r) => r.blockerId === senderId)) return "You blocked them. Unblock them to send a message.";
  return null;
}
