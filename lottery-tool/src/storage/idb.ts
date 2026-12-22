// Copyright (c) 2026 26eg
// SPDX-License-Identifier: AGPL-3.0-only

import type { EventSession } from '../core/types';

const DB_NAME = 'aioz-gift-lottery-db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';
const ACTIVE_KEY = 'active';
const SYNC_CHANNEL = 'aioz-gift-lottery-sync';

interface StoredSessionRecord {
  readonly id: string;
  readonly session: EventSession;
}

export class StorageError extends Error {
  readonly code: 'UNAVAILABLE' | 'CONFLICT' | 'IO_ERROR';

  constructor(code: 'UNAVAILABLE' | 'CONFLICT' | 'IO_ERROR', message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

export interface SessionStorageAdapter {
  loadActive(): Promise<EventSession | null>;
  saveNewActive(session: EventSession): Promise<void>;
  replaceActive(
    expectedSessionId: string,
    expectedVersion: number,
    nextSession: EventSession,
  ): Promise<void>;
  commitTransition(
    expectedSessionId: string,
    expectedVersion: number,
    expectedRoundIndex: number,
    nextSession: EventSession,
  ): Promise<void>;
  clearActive(
    expectedSessionId?: string,
    expectedVersion?: number,
  ): Promise<void>;
  subscribeExternalChange(listener: (sessionId: string | null) => void): () => void;
}

function errorMessageOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.length > 0) return msg;
  }
  return '未知错误';
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new StorageError('UNAVAILABLE', '当前浏览器环境不支持 IndexedDB 本地保存。'),
    );
  }
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(
        new StorageError('IO_ERROR', `打开本地数据库失败：${errorMessageOf(err)}`),
      );
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onblocked = () =>
      reject(
        new StorageError(
          'IO_ERROR',
          '本地数据库正被其他标签页占用，请关闭其他标签页后重试。',
        ),
      );
    req.onerror = () =>
      reject(
        new StorageError(
          'IO_ERROR',
          `打开本地数据库失败：${errorMessageOf(req.error)}`,
        ),
      );
  });
}

export class IndexedDbSessionStorage implements SessionStorageAdapter {
  private readonly tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  private channel: BroadcastChannel | null = null;

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(SYNC_CHANNEL);
      } catch {
        this.channel = null;
      }
    }
  }

  private broadcast(sessionId: string | null): void {
    try {
      this.channel?.postMessage({ sender: this.tabId, sessionId });
    } catch {
      // Ignore broadcast errors in restricted contexts
    }
  }

  subscribeExternalChange(listener: (sessionId: string | null) => void): () => void {
    if (!this.channel) return () => {};
    const handler = (ev: MessageEvent<{ sender?: string; sessionId?: string | null }>) => {
      if (ev.data && ev.data.sender !== this.tabId) {
        listener(ev.data.sessionId ?? null);
      }
    };
    this.channel.addEventListener('message', handler);
    return () => {
      this.channel?.removeEventListener('message', handler);
    };
  }

  async loadActive(): Promise<EventSession | null> {
    const db = await openDatabase();
    try {
      return await new Promise<EventSession | null>((resolve, reject) => {
        let settled = false;
        let result: EventSession | null = null;
        const fail = (err: StorageError) => {
          if (settled) return;
          settled = true;
          reject(err);
        };

        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(ACTIVE_KEY);
          req.onsuccess = () => {
            const rec = req.result as StoredSessionRecord | undefined;
            result = rec?.session ?? null;
          };
          req.onerror = () => {
            fail(
              new StorageError(
                'IO_ERROR',
                `读取本场进度失败：${errorMessageOf(req.error)}`,
              ),
            );
          };
          tx.oncomplete = () => {
            if (!settled) {
              settled = true;
              resolve(result);
            }
          };
          tx.onabort = () => {
            fail(
              new StorageError(
                'IO_ERROR',
                `读取本场进度事务中止：${errorMessageOf(tx.error)}`,
              ),
            );
          };
          tx.onerror = () => {
            fail(
              new StorageError(
                'IO_ERROR',
                `读取本场进度事务失败：${errorMessageOf(tx.error)}`,
              ),
            );
          };
        } catch (err) {
          fail(
            new StorageError(
              'IO_ERROR',
              `启动读取事务失败：${errorMessageOf(err)}`,
            ),
          );
        }
      });
    } finally {
      db.close();
    }
  }

  /**
   * Single atomic IndexedDB transaction that refuses to overwrite any existing
   * active session.
   */
  async saveNewActive(session: EventSession): Promise<void> {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let conflictError: StorageError | null = null;
        let requestError: StorageError | null = null;

        const fail = (err: StorageError) => {
          if (settled) return;
          settled = true;
          reject(err);
        };

        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const getReq = store.get(ACTIVE_KEY);

          getReq.onsuccess = () => {
            const existing = getReq.result as StoredSessionRecord | undefined;
            if (existing?.session) {
              conflictError = new StorageError(
                'CONFLICT',
                '已存在进行中的活动场次，无法直接覆盖。请先同步或结束当前场次后再新建。',
              );
              try {
                tx.abort();
              } catch {
                // tx.onabort will handle rejection
              }
              return;
            }
            const record: StoredSessionRecord = { id: ACTIVE_KEY, session };
            const putReq = store.put(record);
            putReq.onerror = () => {
              requestError = new StorageError(
                'IO_ERROR',
                `写入新场次失败：${errorMessageOf(putReq.error)}`,
              );
            };
          };

          getReq.onerror = () => {
            requestError = new StorageError(
              'IO_ERROR',
              `检查已有场次失败：${errorMessageOf(getReq.error)}`,
            );
          };

          tx.oncomplete = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          tx.onabort = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `保存新场次事务中止：${errorMessageOf(tx.error)}`,
                ),
            );
          };
          tx.onerror = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `保存新场次事务失败：${errorMessageOf(tx.error)}`,
                ),
            );
          };
        } catch (err) {
          fail(
            new StorageError(
              'IO_ERROR',
              `启动保存新场次事务失败：${errorMessageOf(err)}`,
            ),
          );
        }
      });
      this.broadcast(session.sessionId);
    } finally {
      db.close();
    }
  }

  /**
   * Single atomic IndexedDB transaction that verifies expectedSessionId and
   * expectedVersion before replacing the active session with a new one.
   */
  async replaceActive(
    expectedSessionId: string,
    expectedVersion: number,
    nextSession: EventSession,
  ): Promise<void> {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let conflictError: StorageError | null = null;
        let requestError: StorageError | null = null;

        const fail = (err: StorageError) => {
          if (settled) return;
          settled = true;
          reject(err);
        };

        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const getReq = store.get(ACTIVE_KEY);

          getReq.onsuccess = () => {
            const existing = getReq.result as StoredSessionRecord | undefined;
            const current = existing?.session;
            if (
              !current ||
              current.sessionId !== expectedSessionId ||
              current.version !== expectedVersion
            ) {
              conflictError = new StorageError(
                'CONFLICT',
                '检测到已有活动场次在其他标签页或操作中更新，本次覆盖已取消。请先同步最新进度后重试。',
              );
              try {
                tx.abort();
              } catch {
                // tx.onabort will handle rejection
              }
              return;
            }
            const record: StoredSessionRecord = {
              id: ACTIVE_KEY,
              session: nextSession,
            };
            const putReq = store.put(record);
            putReq.onerror = () => {
              requestError = new StorageError(
                'IO_ERROR',
                `覆盖写入新场次失败：${errorMessageOf(putReq.error)}`,
              );
            };
          };

          getReq.onerror = () => {
            requestError = new StorageError(
              'IO_ERROR',
              `校验已有场次失败：${errorMessageOf(getReq.error)}`,
            );
          };

          tx.oncomplete = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          tx.onabort = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `覆盖新场次事务中止：${errorMessageOf(tx.error)}`,
                ),
            );
          };
          tx.onerror = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `覆盖新场次事务失败：${errorMessageOf(tx.error)}`,
                ),
            );
          };
        } catch (err) {
          fail(
            new StorageError(
              'IO_ERROR',
              `启动覆盖新场次事务失败：${errorMessageOf(err)}`,
            ),
          );
        }
      });
      this.broadcast(nextSession.sessionId);
    } finally {
      db.close();
    }
  }

  /**
   * Single atomic IndexedDB transaction that verifies sessionId, version,
   * and currentRoundIndex before committing the next state.
   */
  async commitTransition(
    expectedSessionId: string,
    expectedVersion: number,
    expectedRoundIndex: number,
    nextSession: EventSession,
  ): Promise<void> {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let conflictError: StorageError | null = null;
        let requestError: StorageError | null = null;

        const fail = (err: StorageError) => {
          if (settled) return;
          settled = true;
          reject(err);
        };

        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const getReq = store.get(ACTIVE_KEY);

          getReq.onsuccess = () => {
            const existing = getReq.result as StoredSessionRecord | undefined;
            const current = existing?.session;
            if (
              !current ||
              current.sessionId !== expectedSessionId ||
              current.version !== expectedVersion ||
              current.currentRoundIndex !== expectedRoundIndex
            ) {
              conflictError = new StorageError(
                'CONFLICT',
                '检测到本场状态已在其他标签页或操作中更新，本次提交已取消。请刷新或同步最新进度。',
              );
              try {
                tx.abort();
              } catch {
                // tx.onabort will handle rejection
              }
              return;
            }
            const updated: StoredSessionRecord = {
              id: ACTIVE_KEY,
              session: nextSession,
            };
            const putReq = store.put(updated);
            putReq.onerror = () => {
              requestError = new StorageError(
                'IO_ERROR',
                `提交本场状态写入失败：${errorMessageOf(putReq.error)}`,
              );
            };
          };

          getReq.onerror = () => {
            requestError = new StorageError(
              'IO_ERROR',
              `校验本场状态失败：${errorMessageOf(getReq.error)}`,
            );
          };

          tx.oncomplete = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          tx.onabort = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `提交本场状态事务中止：${errorMessageOf(tx.error)}`,
                ),
            );
          };
          tx.onerror = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `提交本场状态事务失败：${errorMessageOf(tx.error)}`,
                ),
            );
          };
        } catch (err) {
          fail(
            new StorageError(
              'IO_ERROR',
              `启动状态提交事务失败：${errorMessageOf(err)}`,
            ),
          );
        }
      });
      this.broadcast(nextSession.sessionId);
    } finally {
      db.close();
    }
  }

  /**
   * Clears the active session. When expectedSessionId and/or expectedVersion
   * are provided, verifies them inside the same atomic transaction to prevent
   * unintended cross-tab clearing.
   */
  async clearActive(
    expectedSessionId?: string,
    expectedVersion?: number,
  ): Promise<void> {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let conflictError: StorageError | null = null;
        let requestError: StorageError | null = null;
        const hasGuard =
          expectedSessionId !== undefined || expectedVersion !== undefined;

        const fail = (err: StorageError) => {
          if (settled) return;
          settled = true;
          reject(err);
        };

        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);

          const performDelete = () => {
            const delReq = store.delete(ACTIVE_KEY);
            delReq.onerror = () => {
              requestError = new StorageError(
                'IO_ERROR',
                `删除本场数据失败：${errorMessageOf(delReq.error)}`,
              );
            };
          };

          if (hasGuard) {
            const getReq = store.get(ACTIVE_KEY);
            getReq.onsuccess = () => {
              const existing = getReq.result as StoredSessionRecord | undefined;
              const current = existing?.session;
              if (
                !current ||
                (expectedSessionId !== undefined &&
                  current.sessionId !== expectedSessionId) ||
                (expectedVersion !== undefined &&
                  current.version !== expectedVersion)
              ) {
                conflictError = new StorageError(
                  'CONFLICT',
                  '检测到本场状态已在其他标签页或操作中变更，已阻止清除当前场次。请先同步最新进度。',
                );
                try {
                  tx.abort();
                } catch {
                  // tx.onabort will handle rejection
                }
                return;
              }
              performDelete();
            };
            getReq.onerror = () => {
              requestError = new StorageError(
                'IO_ERROR',
                `校验待清除场次失败：${errorMessageOf(getReq.error)}`,
              );
            };
          } else {
            performDelete();
          }

          tx.oncomplete = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          tx.onabort = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `清除本场数据事务中止：${errorMessageOf(tx.error)}`,
                ),
            );
          };
          tx.onerror = () => {
            fail(
              conflictError ??
                requestError ??
                new StorageError(
                  'IO_ERROR',
                  `清除本场数据事务失败：${errorMessageOf(tx.error)}`,
                ),
            );
          };
        } catch (err) {
          fail(
            new StorageError(
              'IO_ERROR',
              `启动清除事务失败：${errorMessageOf(err)}`,
            ),
          );
        }
      });
      this.broadcast(null);
    } finally {
      db.close();
    }
  }
}

/**
 * In-memory implementation for unit tests and rehearsal mode isolation.
 */
export class MemorySessionStorage implements SessionStorageAdapter {
  private active: EventSession | null = null;

  async loadActive(): Promise<EventSession | null> {
    return this.active ? structuredClone(this.active) : null;
  }

  async saveNewActive(session: EventSession): Promise<void> {
    if (this.active !== null) {
      throw new StorageError(
        'CONFLICT',
        '已存在进行中的活动场次，无法直接覆盖。请先同步或结束当前场次后再新建。',
      );
    }
    this.active = structuredClone(session);
  }

  async replaceActive(
    expectedSessionId: string,
    expectedVersion: number,
    nextSession: EventSession,
  ): Promise<void> {
    if (
      !this.active ||
      this.active.sessionId !== expectedSessionId ||
      this.active.version !== expectedVersion
    ) {
      throw new StorageError(
        'CONFLICT',
        '检测到已有活动场次状态变更，本次覆盖已阻止。',
      );
    }
    this.active = structuredClone(nextSession);
  }

  async commitTransition(
    expectedSessionId: string,
    expectedVersion: number,
    expectedRoundIndex: number,
    nextSession: EventSession,
  ): Promise<void> {
    if (
      !this.active ||
      this.active.sessionId !== expectedSessionId ||
      this.active.version !== expectedVersion ||
      this.active.currentRoundIndex !== expectedRoundIndex
    ) {
      throw new StorageError(
        'CONFLICT',
        '状态版本不一致，本次提交已阻止。',
      );
    }
    this.active = structuredClone(nextSession);
  }

  async clearActive(
    expectedSessionId?: string,
    expectedVersion?: number,
  ): Promise<void> {
    if (expectedSessionId !== undefined || expectedVersion !== undefined) {
      if (
        !this.active ||
        (expectedSessionId !== undefined &&
          this.active.sessionId !== expectedSessionId) ||
        (expectedVersion !== undefined &&
          this.active.version !== expectedVersion)
      ) {
        throw new StorageError(
          'CONFLICT',
          '检测到本场状态已变更，已阻止清除当前场次。',
        );
      }
    }
    this.active = null;
  }

  subscribeExternalChange(): () => void {
    return () => {};
  }
}
