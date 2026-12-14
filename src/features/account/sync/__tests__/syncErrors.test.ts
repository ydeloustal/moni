/** Sorting of sync failures: what is retried, what stops the automatic sync. */
import { SyncApiError } from '@/features/sync/services/apiClient';
import { SyncClientError } from '@/features/sync/services/syncClient';
import { WireFormatError } from '@/features/sync/domain/api';
import { SyncCryptoError, SyncFormatError } from '@/features/sync/domain/crypto/errors';
import { SchemaMismatchError } from '@/features/sync/domain/merge';
import { classifySyncError } from '../syncErrors';

const transient = { kind: 'transient' };
const fatal = (error: string, blocking: boolean) => ({ kind: 'fatal', error, blocking });

describe('classifySyncError', () => {
  it.each([
    ['React Native without network', new TypeError('Network request failed')],
    ['Chrome without network', new TypeError('Failed to fetch')],
    ['Safari without network', new TypeError('Load failed')],
    ['Firefox without network', new TypeError('NetworkError when attempting to fetch resource.')],
    [
      'sign-in check offline',
      new Error('Pas de connexion à Internet. Réessaie quand tu es en ligne.'),
    ],
    ['server unavailable', new SyncApiError(503, { error: 'unavailable' })],
    ['server error', new SyncApiError(500, { error: 'bad-request' })],
    ['too many requests', new SyncApiError(429, {})],
    ['another device kept writing', new SyncClientError('busy')],
    ['captive portal answer', new WireFormatError('token')],
    ['aborted request', Object.assign(new Error('aborted'), { name: 'AbortError' })],
  ])('retries later: %s', (_, error) => {
    expect(classifySyncError(error)).toEqual(transient);
  });

  it.each([
    ['revoked device', new SyncClientError('revoked'), fatal('revoked', true)],
    ['device unknown to the server', new SyncApiError(404, {}), fatal('revoked', true)],
    ['server went back in time', new SyncClientError('rollback'), fatal('invalid-data', true)],
    ['forged data', new SyncCryptoError(), fatal('invalid-data', true)],
    ['damaged data', new SyncFormatError('truncated'), fatal('invalid-data', true)],
    ['newer format', new SyncFormatError('version'), fatal('update-required', true)],
    ['newer budget schema', new SchemaMismatchError(), fatal('update-required', true)],
    ['session refused', new SyncApiError(401, {}), fatal('signed-out', false)],
    ['upload refused', new SyncApiError(402, {}), fatal('refused', false)],
    ['local save failed', new Error('Impossible d’enregistrer'), fatal('unknown', false)],
    ['not an error', 'oops', fatal('unknown', false)],
  ])('stops the automatic retries: %s', (_, error, expected) => {
    expect(classifySyncError(error)).toEqual(expected);
  });

  it('recognises a device forgotten during the sync', () => {
    expect(classifySyncError(new SyncClientError('not-linked'))).toEqual({ kind: 'not-linked' });
  });
});
