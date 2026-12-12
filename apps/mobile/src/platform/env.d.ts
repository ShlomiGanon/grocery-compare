// Expo inlines EXPO_PUBLIC_* variables at build time when they are read as process.env.EXPO_PUBLIC_<NAME> (a literal member access).
declare const process: { env: Record<string, string | undefined> };
