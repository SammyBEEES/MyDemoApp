import { Alert as RNAlert, Platform } from 'react-native';

// react-native-web ships `Alert` as a no-op (`static alert() {}`), so every
// dialog in the app silently did nothing on web — including "Change Server"
// and destructive confirmations. This exposes the same API, backed by the
// browser's own confirm/alert on web and the real Alert elsewhere.
const isWeb = () => Platform.OS === 'web' && typeof window !== 'undefined';

const joinText = (title, message) => [title, message].filter(Boolean).join('\n\n');

export const Alert = {
  alert: (title, message, buttons) => {
    if (!isWeb()) {
      RNAlert.alert(title, message, buttons);
      return;
    }

    const text = joinText(title, message);

    if (!Array.isArray(buttons) || buttons.length === 0) {
      window.alert(text);
      return;
    }

    const cancelButton = buttons.find((button) => button.style === 'cancel');
    const confirmButton = buttons.find((button) => button.style !== 'cancel') || buttons[0];

    // A single button is purely informational.
    if (buttons.length === 1) {
      window.alert(text);
      buttons[0].onPress?.();
      return;
    }

    if (window.confirm(text)) {
      confirmButton?.onPress?.();
    } else {
      cancelButton?.onPress?.();
    }
  },
};
