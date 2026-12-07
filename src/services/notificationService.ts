import { firestoreService, where } from './firestoreService';

export interface NotificationRecord {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'success' | 'warning' | 'info';
  notificationType?: string;
  relatedRecordId?: string;
  link?: string;
  read: boolean;
  isRead: boolean;
  readAt: string | null;
  readBy: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface CreateNotificationInput {
  userId: string;
  title: string;
  message: string;
  type: 'success' | 'warning' | 'info';
  notificationType: string;
  relatedRecordId: string;
  link?: string;
}

const pendingCreateKeys = new Map<string, Promise<string>>();

export function isNotificationUnread(notification: Partial<NotificationRecord> | null | undefined): boolean {
  if (!notification) return false;
  return notification.isRead !== true && notification.read !== true;
}

export const notificationService = {
  /**
   * Creates a notification only if an unread notification with the same
   * (type + recipient + relatedRecordId) does not already exist.
   */
  async createNotificationIfNotExists(input: CreateNotificationInput): Promise<string> {
    const userId = (input.userId || '').trim();
    if (!userId) return '';

    const notificationType = (input.notificationType || input.title || 'general').trim();
    const relatedRecordId = (input.relatedRecordId || input.link || '').trim();
    const dedupKey = `${userId.toLowerCase()}|${notificationType.toLowerCase()}|${relatedRecordId.toLowerCase()}`;

    const existingPromise = pendingCreateKeys.get(dedupKey);
    if (existingPromise) {
      return existingPromise;
    }

    const work = (async () => {
      try {
        const userNotifs = await firestoreService.getCollection<NotificationRecord>('notifications', [
          where('userId', '==', userId)
        ]);

        const alreadyUnread = userNotifs.find((n) => {
          if (!isNotificationUnread(n)) return false;

          const sameType =
            (n.notificationType && n.notificationType.toLowerCase() === notificationType.toLowerCase()) ||
            n.title?.trim().toLowerCase() === input.title.trim().toLowerCase();

          const sameRecord =
            (n.relatedRecordId && relatedRecordId && n.relatedRecordId.trim() === relatedRecordId) ||
            (n.link && input.link && n.link.trim() === input.link.trim());

          return Boolean(sameType && sameRecord);
        });

        if (alreadyUnread) {
          return alreadyUnread.id;
        }

        const nowIso = new Date().toISOString();
        return await firestoreService.createDocument('notifications', {
          userId,
          title: input.title,
          message: input.message,
          type: input.type,
          notificationType,
          relatedRecordId,
          ...(input.link ? { link: input.link } : {}),
          read: false,
          isRead: false,
          readAt: null,
          readBy: null,
          createdAt: nowIso
        });
      } finally {
        pendingCreateKeys.delete(dedupKey);
      }
    })();

    pendingCreateKeys.set(dedupKey, work);
    return work;
  },

  async markAsRead(notificationId: string, readerUid: string): Promise<void> {
    if (!notificationId || !readerUid) return;
    const nowIso = new Date().toISOString();
    await firestoreService.updateDocument('notifications', notificationId, {
      read: true,
      isRead: true,
      readAt: nowIso,
      readBy: readerUid
    });
  },

  async markAllAsRead(notificationIds: string[], readerUid: string): Promise<void> {
    if (!readerUid || notificationIds.length === 0) return;
    const nowIso = new Date().toISOString();
    const uniqueIds = Array.from(new Set(notificationIds.filter(Boolean)));
    await Promise.all(
      uniqueIds.map((id) =>
        firestoreService.updateDocument('notifications', id, {
          read: true,
          isRead: true,
          readAt: nowIso,
          readBy: readerUid
        })
      )
    );
  },

  /**
   * Automatically marks unread notifications for a specific user + related record as read/resolved
   * when the pending action is completed (e.g., signing a register, submitting/evaluating an assessment).
   * Strictly scoped to the specified userId(s) so other users' notifications are untouched.
   */
  async resolveForUserAndRecord(params: {
    userIds: Array<string | undefined | null>;
    relatedRecordId: string;
    linkPrefix?: string;
    notificationTypes?: string[];
    resolvedBy?: string;
  }): Promise<void> {
    const candidateUserIds = Array.from(
      new Set(params.userIds.map((u) => (u || '').trim()).filter(Boolean))
    );
    const targetRecordId = (params.relatedRecordId || '').trim();
    if (candidateUserIds.length === 0 || !targetRecordId) return;

    const nowIso = new Date().toISOString();
    const typeFilter = params.notificationTypes?.map((t) => t.toLowerCase());

    await Promise.all(
      candidateUserIds.map(async (uid) => {
        try {
          const userNotifs = await firestoreService.getCollection<NotificationRecord>('notifications', [
            where('userId', '==', uid)
          ]);

          const matchingUnread = userNotifs.filter((n) => {
            if (!isNotificationUnread(n)) return false;

            if (typeFilter && typeFilter.length > 0) {
              const nType = (n.notificationType || '').toLowerCase();
              const matchesType = nType ? typeFilter.includes(nType) : false;
              const matchesLegacyByLink =
                Boolean(params.linkPrefix && n.link && n.link.startsWith(params.linkPrefix));
              if (!matchesType && !matchesLegacyByLink) return false;
            }

            const matchesRecord = n.relatedRecordId?.trim() === targetRecordId;
            const matchesLink = Boolean(
              params.linkPrefix && n.link && n.link.startsWith(params.linkPrefix)
            );
            return matchesRecord || matchesLink;
          });

          if (matchingUnread.length === 0) return;

          await Promise.all(
            matchingUnread.map((n) =>
              firestoreService.updateDocument('notifications', n.id, {
                read: true,
                isRead: true,
                readAt: nowIso,
                readBy: params.resolvedBy || uid,
                resolvedAt: nowIso
              })
            )
          );
        } catch (err) {
          console.warn(`Failed resolving notifications for user ${uid} on record ${targetRecordId}:`, err);
        }
      })
    );
  }
};
