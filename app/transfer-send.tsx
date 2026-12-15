import { NoAccountOnly } from '@/features/transfer/components/NoAccountOnly';
import { TransferSendScreen } from '@/features/transfer/screens/TransferSendScreen';

export default function TransferSendRoute() {
  return (
    <NoAccountOnly title="Envoyer vers un autre appareil">
      <TransferSendScreen />
    </NoAccountOnly>
  );
}
