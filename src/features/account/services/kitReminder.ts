/**
 * Whether the user confirmed noting the current recovery kit (« Je l'ai noté »). A Google-only account has
 * no password lock: without the kit, losing every device loses the synced budget. The account screen keeps
 * reminding it (without blocking) until it is confirmed; a new kit (creation, migration, revocation,
 * renewal) asks again. Not a secret: a flag of this device, forgotten with its sync state.
 */
import { secureStorage } from '@/services/secure/secureStorage';

const KEY = 'moni.account.kit-noted';

export async function isKitNoted(): Promise<boolean> {
  return (await secureStorage.get(KEY).catch(() => null)) === '1';
}

export async function markKitNoted(noted: boolean): Promise<void> {
  await (noted ? secureStorage.set(KEY, '1') : secureStorage.remove(KEY)).catch(() => undefined);
}
