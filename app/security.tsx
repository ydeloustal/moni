// TEMPORARY (agent A): minimal Security page so the route exists on this branch. Agent B's app/security.tsx
// replaces this file at integration.
import { Screen } from '@/components';
import { LockSettings } from '@/features/lock/components/LockSettings';

export default function SecurityRoute() {
  return (
    <Screen>
      <LockSettings />
    </Screen>
  );
}
