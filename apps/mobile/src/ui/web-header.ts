import { Platform } from 'react-native';

/**
 * The tab stacks' header in a browser: expo-router draws the web tab bar as a fixed pill 24 px from the top and 40 px tall, over
 * the page, so the header starts below it (as if the pill were a status bar). Native builds are unchanged. The web header takes these
 * options from the stack's options (react-navigation's Header); the native-stack types do not list them, hence the cast.
 */
export const webHeaderOptions: object = Platform.OS === 'web' ? { headerStatusBarHeight: 72 } : {};
