/** Never a dead end: with an empty history (web link, reload), going back leads to the dashboard. */
import { fireEvent, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderWithProviders } from '@/test/render';
import { HeaderHomeBack } from '../HeaderAction';
import { closeModal, goBack, goHome } from '../ModalScreen';

const mockCanGoBack = jest.fn(() => false);
jest.mock('expo-router', () => ({
  router: {
    back: jest.fn(),
    replace: jest.fn(),
    dismissTo: jest.fn(),
    canGoBack: () => mockCanGoBack(),
  },
}));

beforeEach(() => jest.clearAllMocks());

describe('navigation fallbacks', () => {
  it('goes back when there is a previous page', () => {
    mockCanGoBack.mockReturnValue(true);
    goBack();
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('goes to the dashboard when the history is empty', () => {
    mockCanGoBack.mockReturnValue(false);
    goBack();
    expect(router.replace).toHaveBeenCalledWith('/');
    closeModal('/settings');
    expect(router.replace).toHaveBeenLastCalledWith('/settings');
    expect(router.back).not.toHaveBeenCalled();
  });

  it('"Accueil" goes back to the dashboard, removing the pages above it', async () => {
    goHome();
    expect(router.dismissTo).toHaveBeenCalledWith('/');
    await renderWithProviders(<HeaderHomeBack />);
    await fireEvent.press(screen.getByRole('button', { name: 'Accueil' }));
    expect(router.dismissTo).toHaveBeenCalledTimes(2);
  });
});
