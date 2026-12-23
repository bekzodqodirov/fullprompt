import { isRightKey, LOCKED_RIGHTS, type LockedKey, type RightKey } from '@/modules/wms/agent/right-list';

/** One action's label key under `agentAi` — a right of 3b's list, or an entry of the act registry (`acts.<labelKey>`). */
export const rightLabelKey = (key: RightKey | LockedKey) => `huquq.${key}` as 'huquq.talk';

export const isListed = (key: string): key is RightKey | LockedKey =>
  isRightKey(key) || Object.prototype.hasOwnProperty.call(LOCKED_RIGHTS, key);

/** What an action answers beside «ok»: codes, each its sentence here — never printed as a code. */
export const NOTE_KEYS: Record<string, 'huquqOpened' | 'huquqOpenedHeld' | 'huquqDisarmed'> = {
  right_opened: 'huquqOpened',
  right_opened_held: 'huquqOpenedHeld',
  auto_disarmed: 'huquqDisarmed',
};
