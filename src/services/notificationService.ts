import { writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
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

function emitNotificationsChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('assesspro:notifications-changed'));
  }
}

export function isNotificationUnread(notification: Partial<NotificationRecord> | null | undefined): boolean {
  if (!notification) return false;
  return notification.isRead !== true && notification.read !== true;
}

async function fetchUserUnreadNotifications(userId: string): Promise<NotificationRecord[]> {
  try {
    const rows = await firestoreService.getCollection<NotificationRecord>('notifications', [
      where('userId', '==', userId),
      where('isRead', '==', false)
    ]);
    return rows.filter(isNotificationUnread);
  } catch (err: any) {
    // Fallback if composite index on (userId, isRead) isn't built yet
    const rows = await firestoreService.getCollection<NotificationRecord>('notifications', [
      where('userId', '==', userId)
    ]);
    return rows.filter(isNotificationUnread);
  }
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
        const unreadNotifs = await fetchUserUnreadNotifications(userId);

        const alreadyUnread = unreadNotifs.find((n) => {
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
        const createdId = await firestoreService.createDocument('notifications', {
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
        emitNotificationsChanged();
        return createdId;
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
    emitNotificationsChanged();
  },

  async markAllAsRead(notificationIds: string[], readerUid: string): Promise<void> {
    if (!readerUid || notificationIds.length === 0) return;
    const nowIso = new Date().toISOString();
    const uniqueIds = Array.from(new Set(notificationIds.filter(Boolean)));
    for (let i = 0; i < uniqueIds.length; i += 450) {
      const batch = writeBatch(db);
      for (const id of uniqueIds.slice(i, i + 450)) {
        batch.update(firestoreService.resolveDocRef('notifications', id), {
          read: true,
          isRead: true,
          readAt: nowIso,
          readBy: readerUid,
          updatedAt: nowIso
        });
      }
      await batch.commit();
    }
    firestoreService.invalidateCache('notifications');
    emitNotificationsChanged();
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
    let resolvedAny = false;

    await Promise.all(
      candidateUserIds.map(async (uid) => {
        try {
          const unreadNotifs = await fetchUserUnreadNotifications(uid);

          const matchingUnread = unreadNotifs.filter((n) => {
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

          for (let i = 0; i < matchingUnread.length; i += 450) {
            const batch = writeBatch(db);
            for (const n of matchingUnread.slice(i, i + 450)) {
              batch.update(firestoreService.resolveDocRef('notifications', n.id), {
                read: true,
                isRead: true,
                readAt: nowIso,
                readBy: params.resolvedBy || uid,
                resolvedAt: nowIso,
                updatedAt: nowIso
              });
            }
            await batch.commit();
          }
          resolvedAny = true;
        } catch (err) {
          console.warn(`Failed resolving notifications for user ${uid} on record ${targetRecordId}:`, err);
        }
      })
    );

    if (resolvedAny) {
      firestoreService.invalidateCache('notifications');
      emitNotificationsChanged();
    }
  }
};
