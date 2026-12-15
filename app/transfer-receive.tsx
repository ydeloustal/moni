import { NoAccountOnly } from '@/features/transfer/components/NoAccountOnly';
import { TransferReceiveScreen } from '@/features/transfer/screens/TransferReceiveScreen';

export default function TransferReceiveRoute() {
  return (
    <NoAccountOnly title="Recevoir depuis un autre appareil">
      <TransferReceiveScreen />
    </NoAccountOnly>
  );
}
